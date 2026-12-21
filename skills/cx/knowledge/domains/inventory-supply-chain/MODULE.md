# Inventory and supply chain

> Load when: code tracks physical stock: products/variants/SKUs, units of measure, lots/batches and expiry (FEFO), serial numbers, warehouses/locations/bins, transfers, receiving, picking, stock counts, purchase orders, suppliers, landed cost, stock valuation (FIFO, weighted average), reorder points/safety stock/min-max, barcodes and QR (EAN-13, GS1-128, GS1 DataMatrix, Digital Link), scanner input, offline POS stock sync; tables `stock_moves`, `stock_levels`, `lots`, `purchase_orders`, `warehouses`. Skip when: checkout reservation and oversell at payment time (`payments-commerce`), money postings for stock value (`accounting-ledgers`), courier/COD (`../../dz.md`). Pairs with: `accounting-ledgers`, `databases`, `mobile`. Verified: 2026-12-21.

## Inspect first
1. Source of truth: a `quantity`/`stock` column edited in place, or a movement ledger? `grep -rnE "(stock|quantity|qty|on_hand)\s*(=|\+=|-=)" src`.
2. Locations: one global number, per warehouse, per bin? Is there an in-transit location for transfers?
3. Units: base unit per product, pack sizes (box of 12, carton of 48), weight/volume items; any `float` quantities?
4. Lots and expiry: tracked per receipt? Is picking ordered by expiry (FEFO) or by arrival (FIFO)?
5. Identity: product vs variant vs SKU vs barcode; can one SKU have several GTINs (unit, pack, carton)?
6. Valuation: where unit cost comes from; is landed cost (freight, duties) included; FIFO layers or moving average?
7. Replenishment: is there any reorder logic; which demand history and lead-time data exist?
8. Devices: offline POS or handheld scanners; what they sync (absolute stock or moves?).
9. Integrations: marketplaces, e-shop, ERP; who is authoritative for available stock?

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Truth | Append-only `stock_moves` (from location → to location, qty always > 0) + `stock_levels` cache in the same transaction | tiny catalog without audit needs: still keep moves |
| Virtual locations | `supplier`, `customer`, `adjustment`, `scrap`, `in_transit`, `production` | |
| Quantity type | Integer in the product's base unit (piece, gram, millilitre) | decimal only for true continuous goods, with fixed scale |
| UoM | `uom_conversions(product, uom, factor_to_base)`; purchase, stock and sale UoM per product | |
| Product model | product (shared content) → variant = SKU (sellable, stocked) → barcodes (many per SKU, one per packaging level) | |
| Lots | `lots(sku, lot_code, expiry_date, received_at)`; quantity lives on (sku, location, lot) | non-perishables: lot optional |
| Allocation | FEFO when the SKU has expiry; FIFO otherwise; respect minimum remaining shelf life per channel | |
| Reservation | soft reservation with expiry at order; hard allocation (lot + bin) at pick | |
| Valuation | Weighted average cost recomputed on receipt, landed cost included | FIFO layers when the accountant requires; specific identification for serials |
| Replenishment | ROP + safety stock from demand and lead-time variability; periodic order-up-to for weekly ordering | min/max for slow movers; Croston-type for intermittent demand |
| Barcodes | GTIN-13/EAN-13 on retail units; GS1-128 or GS1 DataMatrix with AIs (01) (10) (17) (21) for lot/expiry/serial | in-store items without GTIN: restricted circulation numbers (prefix 2x) |
| GS1 reference | General Specifications Release 26.0 (Jan 2026, still current 2026-12-21); parser library `biip` 5.2.0 (Apache-2.0, Python) | |
| Offline devices | sync moves as deltas with client ids; counts as count events | |

## Rules
1. Every quantity change is a move between two locations with a reason and a reference (PO line, order line, transfer, count); stock levels are a projection, because "where did 12 units go" must have an answer.
2. Never write absolute quantities from a client, device or marketplace into `on_hand`; convert to a delta move or a count event, because last-writer-wins erases concurrent sales.
3. Store quantities as integers in a base unit and convert UoM only at the edges, because `0.1 + 0.2` boxes and rounding of packs create phantom stock.
4. A stock count is an event: `counted_qty` at `counted_at`; the system posts `adjustment` = counted − system quantity as of the count snapshot, because moves that happen during counting must not be overwritten.
5. Transfers are two moves: `A → in_transit` at dispatch and `in_transit → B` at receipt, with discrepancy handling, because goods on a truck belong to neither warehouse.
6. For expiring goods, allocate FEFO by default and block expired lots from allocation in the query itself, because a UI warning does not stop a picker.
7. Keep `available = on_hand − reserved − quarantined` and expose only `available` to sales channels, with a safety buffer for channels that sync slowly.
8. Receiving updates cost: weighted average `(q_on_hand × avg + q_in × landed_unit) / (q_on_hand + q_in)` on receipt only; sales never change average cost.
9. Allocate landed costs to receipt lines on a documented basis (value for duties and insurance, weight or volume for freight) and post them before the goods are sold, because later allocation distorts margins of already-sold units.
10. Purchase orders have states (`draft → sent → partially_received → received → closed/cancelled`) and receipts reference PO lines; over-receipt beyond tolerance needs approval.
11. Validate every scanned GTIN check digit and parse GS1 element strings by AI tables, never by fixed offsets or parentheses, because scanners transmit FNC1 as the GS character (ASCII 29), not `(…)`.
12. Store barcodes as strings, never numbers, because leading zeros are significant (UPC-A in GTIN-14 form starts with zeros).
13. Interpret AI (17) day `00` as the last day of the month, except regulated healthcare products, where `00` is not allowed since 2025-01-01, because a wrong expiry ships expired goods or wastes good ones.
14. Every negative stock situation from offline sales becomes a reconciliation task, never a silent clamp to zero.
15. Resolve two-digit GS1 years with the GenSpecs 7.12 sliding window (YY − current YY in 51..99 → previous century, −99..−50 → next), never `2000 + YY`.
16. EU deforestation rules (EUDR) apply from 2026-12-30 (micro/small operators for most products 2027-06-30) to cattle, cocoa, coffee, oil palm, rubber, soya and wood products: receipts and lots of these goods carry the supplier's due-diligence statement reference number, and supplier/customer records are kept 5 years.

**Expert moves.**
- Treat quantities as double-entry: the sum over all locations including virtual ones is zero per SKU (and per lot). This one invariant catches most stock bugs.
- In import-dependent markets lead-time variance dominates: with mean demand 40/day (σ 12), lead time 14 days (σ 4), 95% service, safety stock is 74 units if you ignore lead-time variance and 274 if you include it (`replenishment-math.md`).
- Set service levels by ABC class (e.g. A 98-99%, B 95%, C 90%), not one global number; the last points of service level cost exponentially more stock. Ask whether "95%" means cycle service level or fill rate: in the same example a 98.6% fill rate needs only z = 1.28 (SS 213, not 274) because fill rate = 1 − σ_LT·G(z)/Q.
- Count cycle: A items monthly, B quarterly, C yearly, plus count-on-zero and count-on-negative triggers.
- Minimum remaining shelf life per channel (for example ≥ 2/3 of total life for retailers) is an allocation constraint, not a report.
- Keep a "quarantine" location for receipts awaiting QC, returns awaiting inspection and recalled lots; recalls query moves by lot to find every customer.
- Price stock to marketplaces at `available − buffer` where the buffer covers their sync lag × sales rate.

## Patterns
**Schema core (Postgres).** Full model in `stock-ledger-model.md`.
```sql
CREATE TABLE stock_moves (
  id uuid PRIMARY KEY, client_id text UNIQUE,              -- device-generated id for offline idempotency
  sku_id bigint NOT NULL, lot_id bigint, qty bigint NOT NULL CHECK (qty > 0),  -- base units
  from_loc bigint NOT NULL, to_loc bigint NOT NULL CHECK (from_loc <> to_loc),
  reason text NOT NULL, ref_type text, ref_id text,
  happened_at timestamptz NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(), actor text NOT NULL);
CREATE TABLE stock_levels (sku_id bigint, loc_id bigint, lot_id bigint NOT NULL DEFAULT 0,
  on_hand bigint NOT NULL DEFAULT 0, reserved bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (sku_id, loc_id, lot_id));
```

**FEFO allocation with shelf-life floor.**
```sql
SELECT l.id, s.on_hand - s.reserved AS free, l.expiry_date
FROM stock_levels s JOIN lots l ON l.id = s.lot_id
WHERE s.sku_id = $1 AND s.loc_id = ANY($2) AND s.on_hand - s.reserved > 0
  AND l.expiry_date >= current_date + $3::int        -- min remaining days for this channel
  AND l.status = 'released'
ORDER BY l.expiry_date, l.received_at, l.id
FOR UPDATE OF s SKIP LOCKED;                         -- concurrent pickers take different rows
```
Allocate greedily across the returned lots until the line is covered; insert reservations in the same transaction.

**GTIN check digit (TypeScript).**
```ts
export function gtinValid(code: string): boolean {
  if (!/^\d{8}$|^\d{12,14}$/.test(code)) return false;
  const d = [...code].map(Number), check = d.pop()!;
  const sum = d.reverse().reduce((s, n, i) => s + n * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;          // 4006381333931 -> true
}
export const toGtin14 = (c: string) => c.padStart(14, '0'); // store one canonical form
```

**Safety stock and ROP (Python).**
```python
from math import sqrt, ceil
def reorder_point(d_mean, d_sd, lt_mean, lt_sd, z):        # days, units/day
    ss = z * sqrt(lt_mean * d_sd**2 + d_mean**2 * lt_sd**2)
    return ceil(d_mean * lt_mean + ss), ceil(ss)
reorder_point(40, 12, 14, 4, 1.645)   # (834, 274)
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Stock jumps back after offline sync | device pushed absolute `stock` (last writer wins) | sync moves with client ids; counts as events |
| Can't explain a shortage | quantity column edited in place | movement ledger with reasons and refs |
| `0.30000000000000004` boxes | float quantities, UoM math in floats | integer base units, conversion table |
| Expired lot shipped | FIFO by arrival, or expiry only shown in UI | FEFO in the allocation query, expired lots excluded |
| Expiry one month early | AI (17) day `00` parsed as day 0 (previous month end) | `00` → last day of that month |
| Lot/expiry mangled from scanner | parsing by parentheses or fixed positions | AI table parser, GS (ASCII 29) separators, symbology id |
| GTIN `0012345678905` becomes `12345678905` | barcode stored as integer | text column, canonical GTIN-14 |
| Transfer stock vanishes | decrement at A, increment at B only on arrival, no in-transit | two moves via `in_transit` |
| Count wipes sales made during count | `on_hand = counted` | adjustment against snapshot at `counted_at` |
| Margin wrong after import | freight and duties not in unit cost, or allocated after sale | landed cost allocation at receipt |
| Average cost explodes | receipt into negative on-hand | treat negative on-hand specially (cost = receipt cost), flag |
| Stockouts despite ROP | safety stock ignores lead-time variance; stale lead times | both variances; lead time measured from PO sent to receipt |
| Marketplace oversells | pushed `on_hand`, no buffer, sync lag | push `available − buffer` |
| 1990s production dates read as 2090s | `2000 + YY` | GenSpecs 7.12 century window |
| Shortages vanish from reports | `on_hand = max(0, on_hand − qty)` | record negative, open reconciliation |
| Same serial received twice | no unique (sku, serial) | unique constraint, serial row owns its location |

## Security
Baseline in `security`. Inventory-specific:
- Adjustments, scrap and count approvals are role-gated with thresholds (quantity × cost) and audited; shrinkage fraud hides in adjustments.
- Handheld/POS devices authenticate per device; revoke lost devices; sync endpoints accept moves only for the device's locations.
- Supplier portals see only their own POs and SKUs (tenant check on every query).
- Barcode/QR content is untrusted input: a GS1 Digital Link URL from a label is data, never followed blindly by a server (SSRF) or rendered as HTML.
- Recall queries (lot → customers) touch personal data: access-controlled and logged (`privacy-compliance`).

## Performance
- Hot SKUs serialize on `stock_levels` rows: lock in a fixed (sku, loc, lot) order; `SKIP LOCKED` for pick allocation.
- Index `stock_moves(sku_id, happened_at)`, `stock_moves(ref_type, ref_id)`, `lots(sku_id, expiry_date)`; partition moves by month at scale.
- Point-in-time stock (`as of` date) = snapshot of last closed period + moves after it; never sum all history per request.
- Replenishment runs nightly in batch over daily demand aggregates, not per order.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Ledger invariant | `SELECT sku_id, sum(CASE WHEN ... ) ...` per `stock-ledger-model.md`: Σ over all locations = 0 | PASS/FAIL |
| Cache true | `stock_levels.on_hand` = moves in − out per (sku, loc, lot) | 0 diffs |
| Concurrency | 20 parallel allocations for 5 units | 5 allocated, no negative `available` |
| FEFO | lots expiring sooner picked first; expired never picked | PASS/FAIL |
| GS1 parsing | fixtures: GS1-128 with GS separators, day `00`, healthcare `00` rejected, GTIN check digit | PASS/FAIL |
| Offline | two devices sell the last unit offline, then sync twice | 2 sales, stock −1, task created, no duplicates |
| Math | `reorder_point(40,12,14,4,1.645) == (834, 274)`; fill rate at Q=560 ≈ 99.4% | PASS/FAIL |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain inventory-supply-chain` | no high findings |
| Gate | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` | PASS/FAIL |

## Review checklist
- [ ] Every stock change is a move with from/to location, reason, reference and actor.
- [ ] Integer base units; UoM conversions in one table.
- [ ] Lots with expiry where needed; FEFO + shelf-life floor in the allocation query.
- [ ] Transfers via in-transit; counts as events producing adjustments.
- [ ] Devices sync deltas with client ids; no absolute overwrites.
- [ ] Barcodes stored as text, check digits validated, GS1 parsed by AI tables.
- [ ] Landed cost allocated at receipt; average cost updated on receipt only.
- [ ] ROP/safety stock use demand and lead-time variability per ABC class.
- [ ] Adjustments role-gated and audited; serials unique per SKU.
- [ ] EUDR goods (from 2026-12-30): DDS reference on receipts/lots, 5-year supplier and customer records.

## Go deeper
- `stock-ledger-model.md`: open for the full movement-ledger schema, invariants SQL, reservations, transfers, counts, serials, valuation (weighted average, FIFO layers), landed cost allocation, negative stock policy.
- `replenishment-math.md`: open for safety stock and ROP formulas with z table and worked numbers, periodic review, EOQ, min/max, ABC/XYZ, intermittent demand, lead-time measurement, PO lifecycle and supplier metrics.
- `barcodes-gs1-offline-sync.md`: open for GTIN/EAN rules, GS1 AIs and FNC1, DataMatrix/QR/Digital Link, restricted circulation numbers, scanner input handling, and offline POS/handheld stock sync conflicts.

## Sources
- https://ref.gs1.org/standards/genspecs
- https://www.gs1.org/docs/barcodes/GSCN_21-040_HealthcareExpDate.pdf
- https://trade.ec.europa.eu/access-to-markets/en/news/delay-until-december-2026-and-other-developments-implementation-eudr-regulation
- https://convenience.org/stay-current/news/2026/october/5/setting-up-for-sunrise-2027
