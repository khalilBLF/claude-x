# Replenishment math: safety stock, reorder points, order quantities

> Read when: computing reorder points, safety stock, order-up-to levels, EOQ or min/max; choosing service levels; classifying SKUs (ABC/XYZ); handling slow or intermittent demand; measuring supplier lead time; building purchase-order suggestions.

## Inputs, measured correctly
| Input | Definition | Pitfall |
|---|---|---|
| Demand `d` | units per day (or per week), from moves to `customer` (not orders, not shipments delayed by stockouts) | stockout days understate demand: exclude them or mark as censored |
| `σ_d` | standard deviation of daily demand over the same window | computed on weekly buckets then divided by √7 is smoother for retail |
| Lead time `L` | days from PO sent to goods available for sale (received + QC + putaway) | using supplier-promised lead time instead of measured |
| `σ_L` | standard deviation of measured lead times per supplier (and route) | ignoring it; for imports (customs, shipping) it often dominates |
| Review period `R` | days between order decisions in periodic review | 0 for continuous review |
| Service level | cycle service level (probability of no stockout per cycle) | confusing with fill rate (share of demand served) |

Use 13-26 weeks of history for stable items; weight recent weeks more (exponential smoothing α 0.1-0.3) when trends exist. Remove one-off bulk orders (B2B outliers) from the statistics and plan them separately.

## z values (normal approximation)
| Cycle service level | z |
|---|---|
| 90% | 1.28 |
| 95% | 1.645 |
| 97.5% | 1.96 |
| 98% | 2.054 |
| 99% | 2.326 |
| 99.5% | 2.576 |
| 99.9% | 3.09 |
Going from 95% to 99% raises safety stock by about 41% (2.326/1.645); from 99% to 99.9% by another 33%. Spend service level on A items.

## Formulas
**Continuous review (s, Q): reorder when inventory position ≤ ROP.**
```
inventory position = on_hand + on_order − backorders − reserved
SS  = z × sqrt(L × σ_d² + d² × σ_L²)          (demand and lead-time variability)
SS  = z × σ_d × sqrt(L)                        (lead time fixed: special case)
ROP = d × L + SS
```
Use inventory position, not on-hand: otherwise every day below ROP triggers another PO.

**Periodic review (R, S): every R days order up to S.**
```
S     = d × (R + L) + z × sqrt((R + L) × σ_d² + d² × σ_L²)
order = S − inventory position   (round up to pack size / MOQ)
```
Weekly supplier ordering is periodic: R = 7.

**Worked example.** d = 40/day, σ_d = 12, L = 14 days, σ_L = 4 days, 95% (z = 1.645):
```
demand-only SS = 1.645 × 12 × √14            ≈ 74
full SS        = 1.645 × √(14×144 + 1600×16) = 1.645 × √27616 ≈ 274
ROP            = 40 × 14 + 274               = 834
```
The lead-time term (25,600) is twelve times the demand term (2,016). Cutting σ_L from 4 to 2 days drops SS to about 151: supplier reliability is worth more than forecast tuning here.

**Fill rate instead of cycle service level.** Customers feel fill rate (share of demand served from stock), and with large orders it is much higher than CSL. Expected units short per cycle `ESC = σ_LT × G(z)` with the standard normal loss `G(z) = φ(z) − z(1 − Φ(z))` and `σ_LT = √(L σ_d² + d² σ_L²)`; fill rate `= 1 − ESC / Q`. Same example (σ_LT ≈ 166.2), order Q = 560 (14 days):
| z (CSL) | G(z) | ESC units | fill rate | SS |
|---|---|---|---|---|
| 1.28 (90%) | 0.0475 | 7.9 | 98.6% | 213 |
| 1.645 (95%) | 0.0209 | 3.5 | 99.4% | 274 |
| 2.326 (99%) | 0.0034 | 0.6 | 99.9% | 387 |
A 98.5% fill-rate target needs only z ≈ 1.28: 61 fewer units of safety stock (−22%) than a "95% service" setting that was really meant as fill rate. Ask which one the business means before sizing stock; solve `G(z) = (1 − target) × Q / σ_LT` for z when fill rate is the target.

**EOQ (order quantity when ordering cost and holding cost are known).**
```
EOQ = sqrt(2 × D × S / H)     D annual demand, S cost per order, H holding cost per unit per year (≈ 20-30% of unit cost is a common planning assumption; ask finance)
```
Then round to pack size, apply MOQ and supplier price breaks (compare total cost at each break). EOQ is flat near the optimum: ±20% off EOQ costs only a few percent more.

**Min/max (simple, for slow movers).** `min = ROP`, `max = ROP + EOQ` (or a days-of-cover target). Order `max − position` when position ≤ min.

## Classification
- **ABC by annual consumption value** (units × cost): A ≈ top 80% of value (often ~20% of SKUs), B next 15%, C last 5%. Recompute quarterly.
- **XYZ by variability**: coefficient of variation `CV = σ_d / d` on weekly buckets: X < 0.5, Y 0.5-1.0, Z > 1.0 (thresholds are conventions; tune them).
- Policy grid: AX → tight continuous review, high service; CZ → make-to-order or min/max with low service; AZ → review manually with sales input.

## Intermittent demand
Many SKUs sell 0 most days. Moving averages and normal-distribution safety stock fail there.
- Croston's method: smooth non-zero demand sizes and the intervals between them separately; forecast rate = size / interval. The Syntetos-Boylan approximation (SBA) multiplies by `(1 − α/2)` to remove Croston's bias.
- For very slow, expensive items use a Poisson or empirical distribution of lead-time demand and choose the smallest stock with P(demand ≤ stock) ≥ target.
- Classify intermittency with average demand interval (ADI) and CV² (cut-offs commonly 1.32 and 0.49).

## Perishables
- Cap order quantity by what sells before expiry: `max_order ≤ d × (shelf_life_days − min_remaining_days_at_sale) − current usable stock`.
- Forecast at the lot level when shelf life < 2 × review period; waste is a cost in the policy choice (newsvendor: critical ratio = underage cost / (underage + overage)).

## Lead time measurement
- Lead time per PO line = `received_at(first or full receipt) − sent_at`; keep both for partial receipts.
- Track per supplier: mean, σ, on-time-in-full (OTIF) %, fill rate, price variance vs PO.
- Separate legs where data exists (supplier dispatch, transit, customs clearance, inbound QC): customs delays need their own buffer.

## Purchase-order suggestions
```
for each sku in scope (nightly):
  position = on_hand + on_order − reserved − backorders
  if position ≤ ROP:
     qty = max(EOQ, ROP + EOQ − position)  → round to pack, ≥ MOQ
     group by supplier → draft PO; buyer approves; send
```
- Suggestions are drafts with the inputs that produced them (d, σ, L, z), so buyers can see why.
- Consolidate to supplier minimums and container fill (volume/weight) before sending; partial containers waste freight.
- Freeze suggestions during stock counts and data imports (positions are unreliable).

## PO lifecycle
```
draft → approved → sent → confirmed (supplier dates) → partially_received → received → closed
                     └→ cancelled (only lines not received)
```
- Receipt lines reference PO lines; over-receipt tolerance (e.g. +5%) configurable; price differences flagged for 3-way match (PO, receipt, supplier invoice) in `accounting-ledgers`.
- `on_order` = Σ(ordered − received) over open lines; cancelled lines leave it immediately.

## Tests worth writing
| Test | Expectation |
|---|---|
| `reorder_point(40,12,14,4,1.645)` | (834, 274) |
| Position counts on-order | no duplicate PO the next day |
| Pack size 12, need 50 | order 60 |
| Supplier MOQ 100 | order ≥ 100 |
| Intermittent series `0,0,3,0,0,0,2` | Croston rate ≈ size / interval, not 5/7 average with normal SS |
| Perishable, shelf life 10 days | order capped by sell-through before expiry |
