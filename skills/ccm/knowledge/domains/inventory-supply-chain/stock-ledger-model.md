# Stock ledger model: moves, levels, lots, counts, valuation

> Read when: designing or repairing the stock tables, writing the move/reserve/transfer/count functions, adding lots or serials, choosing a valuation method, allocating landed cost, or deciding what to do with negative stock.

## Locations as a tree, including virtual ones
```sql
CREATE TABLE locations (
  id bigserial PRIMARY KEY, warehouse_id bigint, parent_id bigint REFERENCES locations(id),
  code text NOT NULL,                      -- 'ALG-01/A-03-2' (aisle-rack-level)
  kind text NOT NULL CHECK (kind IN ('internal','supplier','customer','adjustment','scrap','in_transit','production','quarantine')),
  sellable boolean NOT NULL DEFAULT true    -- quarantine/returns: false
);
```
Virtual locations (`supplier`, `customer`, `adjustment`, `scrap`) have no physical place; they make every quantity change a move between two locations. Then per SKU (and lot): Σ quantity over all locations = 0. Internal locations hold positive stock; virtual ones mirror it negatively.

## Products, variants, units
```sql
CREATE TABLE products (id bigserial PRIMARY KEY, name text, base_uom text NOT NULL,   -- 'unit','g','ml'
  tracking text NOT NULL DEFAULT 'none' CHECK (tracking IN ('none','lot','serial')),
  shelf_life_days int);                                                            -- null = not perishable
CREATE TABLE skus (id bigserial PRIMARY KEY, product_id bigint NOT NULL REFERENCES products(id),
  code text NOT NULL UNIQUE,               -- 'TSHIRT-RED-M', never reused
  attributes jsonb NOT NULL);              -- {"color":"red","size":"M"}
CREATE TABLE uom_conversions (sku_id bigint, uom text, factor bigint NOT NULL CHECK (factor > 0),  -- base units per uom
  PRIMARY KEY (sku_id, uom));             -- ('box', 12), ('carton', 48)
CREATE TABLE barcodes (code text PRIMARY KEY,           -- canonical GTIN-14 or internal code, TEXT
  sku_id bigint NOT NULL, uom text NOT NULL DEFAULT 'unit');   -- carton GTIN maps to uom 'carton'
```
- Scanning a carton barcode adds `factor` base units: the barcode row tells you which.
- Weighed goods: base unit gram, integer. Price-embedded scale labels (restricted circulation numbers) are decoded at the POS edge into (sku, grams).
- Never let a sale UoM factor be fractional: "half box" is a separate UoM with its own factor in base units.

## Lots and serials
```sql
CREATE TABLE lots (id bigserial PRIMARY KEY, sku_id bigint NOT NULL, lot_code text NOT NULL,
  expiry_date date, best_before date, received_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'released' CHECK (status IN ('quarantine','released','blocked','recalled')),
  supplier_id bigint, UNIQUE (sku_id, lot_code));
CREATE TABLE serials (sku_id bigint, serial text, lot_id bigint, current_loc bigint, status text,
  PRIMARY KEY (sku_id, serial));
```
- `lot_id = 0` in `stock_levels` for untracked SKUs keeps the primary key simple.
- Serial-tracked SKUs: one move per serial (or a `move_serials` child table); `stock_levels` still counts them.
- A recall = `UPDATE lots SET status='recalled'` + query `stock_moves` by lot to customers + quarantine all internal stock of the lot.

## The move function
```sql
CREATE FUNCTION move_stock(p_client_id text, p_sku bigint, p_lot bigint, p_qty bigint,
                           p_from bigint, p_to bigint, p_reason text, p_ref_type text, p_ref_id text,
                           p_happened timestamptz, p_actor text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM stock_moves WHERE client_id = p_client_id;     -- idempotent replay
  IF FOUND THEN RETURN v_id; END IF;
  INSERT INTO stock_moves (id, client_id, sku_id, lot_id, qty, from_loc, to_loc, reason, ref_type, ref_id, happened_at, actor)
  VALUES (gen_random_uuid(), p_client_id, p_sku, p_lot, p_qty, p_from, p_to, p_reason, p_ref_type, p_ref_id, p_happened, p_actor)
  RETURNING id INTO v_id;
  -- fixed lock order: lower location id first
  INSERT INTO stock_levels (sku_id, loc_id, lot_id, on_hand) VALUES (p_sku, least(p_from,p_to), coalesce(p_lot,0), 0),
                                                                    (p_sku, greatest(p_from,p_to), coalesce(p_lot,0), 0)
  ON CONFLICT DO NOTHING;
  UPDATE stock_levels SET on_hand = on_hand - p_qty WHERE sku_id = p_sku AND loc_id = p_from AND lot_id = coalesce(p_lot,0);
  UPDATE stock_levels SET on_hand = on_hand + p_qty WHERE sku_id = p_sku AND loc_id = p_to   AND lot_id = coalesce(p_lot,0);
  RETURN v_id;
END $$;
```
- Whether a move may drive an internal location negative is a policy per reason: online sales: no (check `on_hand - reserved >= qty` in the same statement); offline POS sync: yes, then a reconciliation task.
- Moves are never updated or deleted; a wrong move is corrected by the opposite move with `reason='correction'` and a reference.

## Invariant queries
```sql
-- 1) double-entry on the cache: every SKU/lot sums to zero across ALL locations (virtual included)
SELECT sku_id, lot_id, sum(on_hand) FROM stock_levels
GROUP BY 1,2 HAVING sum(on_hand) <> 0;        -- non-zero = someone wrote stock_levels without a move

-- 2) cache equals ledger
WITH l AS (
  SELECT sku_id, to_loc loc, coalesce(lot_id,0) lot, sum(qty) q FROM stock_moves GROUP BY 1,2,3
  UNION ALL SELECT sku_id, from_loc, coalesce(lot_id,0), -sum(qty) FROM stock_moves GROUP BY 1,2,3)
SELECT s.* FROM stock_levels s
LEFT JOIN (SELECT sku_id, loc, lot, sum(q) q FROM l GROUP BY 1,2,3) x
  ON x.sku_id = s.sku_id AND x.loc = s.loc_id AND x.lot = s.lot_id
WHERE s.on_hand <> coalesce(x.q, 0);

-- 3) nothing physical below zero (outside the offline-sync policy)
SELECT * FROM stock_levels s JOIN locations l ON l.id = s.loc_id WHERE l.kind = 'internal' AND s.on_hand < 0;
```
Run 2 and 3 nightly with alerts; run 2 in CI against seeded scenarios.

## Reservations
- Soft reservation at order creation: `reservations(order_line_id, sku_id, qty, loc_scope, expires_at)`; `stock_levels.reserved` updated in the same transaction; a sweeper releases expired rows.
- Hard allocation at pick: reservation becomes rows with concrete (loc, lot) from the FEFO query, then the pick confirmation posts `internal → customer` (or `→ packing`) moves.
- Checkout-time oversell control belongs to `payments-commerce`; this layer owns where the units physically come from.

## Transfers
```
dispatch: A/stock   → in_transit (ref: transfer T, qty 100, lot L)
receive:  in_transit → B/stock    (qty 97)
variance: in_transit → adjustment (qty 3, reason 'transit_loss', needs approval)
```
`in_transit` balance per transfer must reach 0; alert on transfers open longer than the expected lead time.

## Counts
```
count_sessions(id, loc_scope, snapshot_at, status)    -- freeze point
count_lines(session_id, sku_id, lot_id, loc_id, counted_qty, counted_by, counted_at)
```
1. At `snapshot_at`, record system quantities per line (`expected_qty` = on_hand at snapshot from moves with `happened_at <= snapshot_at`).
2. Adjustment per line = `counted_qty − expected_qty` posted as `internal ↔ adjustment` with `reason='count'`.
3. Moves that happen after `snapshot_at` are untouched. If picking cannot be stopped, count by bin and snapshot each bin when its count starts.
4. Adjustments above a value threshold need a recount before posting.
Blind counts (counter does not see expected quantity) give honest numbers.

## Valuation
**Weighted average (moving average)** per SKU per costing scope (company or warehouse):
```
on receipt:  avg_new = (q_before × avg_before + q_in × landed_unit_cost) / (q_before + q_in)
on issue:    cost_of_goods = q_out × avg_current   (avg unchanged)
```
- Keep `avg_cost` in minor units with extra scale (e.g. `numeric(20,6)`) and round only when posting money.
- If `q_before <= 0` (negative stock from offline sales), set `avg_new = landed_unit_cost` and flag the earlier issues for revaluation; do not divide by tiny or negative quantities.

**FIFO layers** when required:
```sql
CREATE TABLE cost_layers (id bigserial PRIMARY KEY, sku_id bigint, receipt_move uuid,
  qty_in bigint, qty_left bigint, unit_cost numeric(20,6), received_at timestamptz);
```
Issue consumes layers in `received_at` order (`FOR UPDATE`), writes `layer_consumption(move_id, layer_id, qty, unit_cost)`. Physical FEFO picking and FIFO costing are independent: the lot picked need not be the cost layer consumed, unless the accountant asks for specific identification.

Stock value postings (inventory asset ↔ COGS, GRNI on receipt before invoice) belong to `accounting-ledgers`; emit one posting event per move with its cost.

## Landed cost
```
landed_unit_cost = purchase_unit_price × fx_rate
                 + allocated(freight, by weight or volume)
                 + allocated(insurance, by value)
                 + allocated(customs duties, per line from the customs declaration, by customs value)
                 + other attributable costs (port, transit agent) on a documented basis
```
- Recoverable taxes (import VAT that is deductible) are not part of cost; non-recoverable ones are. Ask the accountant which applies.
- Use the largest-remainder allocation so allocated amounts sum exactly to the invoice.
- Late invoices (freight billed after sale): post the difference to the remaining stock and the sold part to COGS, proportionally; record both.

## Tests worth writing
| Test | Expectation |
|---|---|
| Receive 10 @100, 10 @130 | avg 115 |
| Sell 5 offline at qty 0, then receive 10 @120 | avg 120, revaluation task for the 5 |
| Transfer 100, receive 97 | in_transit 3 until variance approved |
| Count during picking | picks after snapshot not overwritten |
| Recall lot L | all customers who received L listed; internal L quarantined |
| Freight 1000 over lines 3 kg / 7 kg | 300 / 700, sum exact |
| Replay the same client_id move | no second move |
