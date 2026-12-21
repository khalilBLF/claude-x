# POS, offline sales and cash on delivery

> Read when: building a point-of-sale app, a shop app that must sell while offline, a COD (cash on delivery) order flow, or receipt/invoice numbering and stock shared across channels.

Mobile offline sync basics (outbox, conflict policy) are in `../mobile/MODULE.md`; Algerian COD, couriers and phone rules are in `../../dz.md`. This file covers the money side.

## Offline POS: the local ledger
A till must keep selling when the network drops. Design it as an append-only local ledger that syncs, never as a cache of server state.

```sql
-- on device (SQLite)
CREATE TABLE local_sales (
  client_id TEXT PRIMARY KEY,          -- UUIDv7 generated on device, sent to server as the idempotency key
  register_id TEXT NOT NULL,
  seq INTEGER NOT NULL,                -- per-register counter, gapless on device
  created_at TEXT NOT NULL,            -- device clock, plus server receive time later
  total_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  tender TEXT NOT NULL,                -- cash | card_offline | card_online | voucher
  lines_json TEXT NOT NULL,
  synced_at TEXT,
  UNIQUE (register_id, seq)
);
```
Rules:
1. Every sale gets a client-generated id that the server stores under a unique constraint, so a resend after a lost response never duplicates the sale.
2. Never edit or delete a synced sale; corrections are new rows (refund, void) that reference the original.
3. Prices and tax rules used offline are a versioned snapshot downloaded to the device; store the snapshot version on each sale so the server can explain any difference.
4. The server accepts offline sales even if prices changed meanwhile: the sale happened at the price the customer paid. Flag, do not reject.
5. Stock goes negative on the server when offline sales oversell; surface it as a reconciliation task rather than blocking sync.
6. Device clocks drift: keep both device time and server receive time; reports use device time for the business day, audit uses server time.

## Offline card payments (facts only, verified 2026-12-21)
- Stripe Terminal can store card payments on the reader or device while offline and forwards them automatically when the connection returns. Magnetic-stripe swipes are not accepted offline, and in the EEA offline card payments need PIN.
- Square offline payments must be uploaded within 72 hours of being taken (Square recommends within 24 hours) or they expire unrecoverably; the seller bears expired, declined and disputed offline payments. The seller sets a per-payment offline maximum (USD 1 to 50,000), and some readers end an offline session after 24 hours.
- Consequence for design: an offline card sale is a promise, not money. Mark it `card_offline_pending`, show the count and total of pending offline payments on the till, cap the total and the per-sale amount you accept offline, and alert when the forward window is close to expiry.
- Cash and vouchers are final at the till; card-offline is final only after the provider confirms.

## Cash handling
- Open a shift with a counted float; close it with a counted drawer. Expected cash = float + cash sales - cash refunds - payouts (petty cash). Record the difference as over/short with the cashier id; never silently adjust.
- Rounding of cash totals (where the smallest coin is larger than the smallest unit) is a separate line on the receipt so line totals and tax stay exact.
- Refunds in cash need a manager role above a threshold and always reference the original sale.

## Cash on delivery (COD) state machine
COD is common in Algeria and the wider region. Money arrives late and through a courier, so the order must model it explicitly.

```
created -> confirmed (phone call/SMS) -> handed_to_courier -> delivered -> cash_collected_by_courier -> remitted_to_merchant -> settled
            \-> cancelled             \-> returned_to_sender (refused, unreachable) -> restocked
```
Rules:
1. Stock is reserved at `created` with an expiry and committed at `confirmed`; release on `cancelled`, re-add on `restocked`.
2. Revenue is recognised at `delivered` for reporting and at `remitted_to_merchant` for cash; dashboards must show both, because courier remittance can lag days or weeks.
3. Store the courier's tracking id and statuses from its API or webhook under a unique constraint; courier status codes map forward-only like payment events.
4. Reconcile courier remittance statements line by line: delivered parcels, COD amount, courier fee, returns fee. Mismatches go to a queue.
5. Return rate is a cost: track per wilaya/region, per product and per customer phone; require confirmation before shipping and block repeat refusers by policy.
6. Courier-specific API details (Yalidine etc.) are verified in `../../dz.md`; do not duplicate them.

## Receipts and invoice numbering
- Receipt numbers: per register, gapless sequence plus register prefix (`R03-000187`). Generated on device so offline sales still get numbers.
- Tax invoices may require gapless numbering per legal entity and year; generate them on the server at sync time from a locked counter row, and keep the device receipt number as a reference.
- Never reuse a number; voids keep their number with a void status.
- Show tax per rate on the receipt. Rates are facts that change: load them from configuration with an effective date, for example Algeria TVA standard 19% and reduced 9% as of 2026-12 (facts only), and confirm with an accountant.
- Electronic invoicing mandates differ by country and are changing fast; check the current rule for each market before promising compliance.

## Stock across channels
- One `inventory` table per location with `on_hand`, `reserved`, `available` (= on_hand - reserved) and a movement ledger (`sale`, `refund`, `transfer`, `adjustment`, `count`).
- Web, marketplace and POS all write movements; `available` is derived or updated in the same transaction as the movement.
- Push availability to marketplaces with a safety buffer, because their sync lag oversells.
- Stocktakes post an `adjustment` movement for the difference; they never overwrite `on_hand` directly.

## Sync protocol sketch
```
POST /sync/sales   body: [{client_id, register_id, seq, ...}]   -> 200 {accepted:[client_id], rejected:[{client_id, reason}]}
GET  /sync/catalog?since=<version>                           -> price/tax snapshot delta
```
- Batch, retry with backoff, idempotent per `client_id`.
- `rejected` is only for malformed data; business conflicts are accepted and flagged.
- The device marks a sale synced only after it sees its `client_id` in `accepted`.

## Tests worth writing
| Test | Expectation |
|---|---|
| Resend the same batch twice | No duplicate sales |
| Sale with old price snapshot | Accepted, flagged with snapshot version |
| Two registers sell last unit offline | Both accepted, stock -1, reconciliation task created |
| Shift close with missing cash | Over/short recorded, not adjusted |
| COD parcel refused | Stock re-added once at `restocked`, revenue reversed |
| Offline card payment past forward window | Sale moves to `card_offline_failed`, alert raised |

Sources: https://docs.stripe.com/terminal/features/operate-offline/overview , https://squareup.com/help/us/en/article/8106-offline-payments-time-limits , https://lookuptax.com/docs/country/algeria-vat-guidelines-indirect-tax (facts only)
