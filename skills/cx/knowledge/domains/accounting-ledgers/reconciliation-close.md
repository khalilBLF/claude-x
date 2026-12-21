# Reconciliation, period close and reports

> Read when: matching bank statements, PSP payouts or courier COD remittances to the ledger; handling unknown money; month-end close; FX revaluation; trial balance, P&L, balance sheet queries; exporting to an accountant.

## What gets reconciled
| External source | Ledger account | Unit of match | Should net to |
|---|---|---|---|
| PSP (Stripe, Chargily) charges/fees/refunds | `psp_clearing:<psp>` | payout id (Stripe `balance_transaction.payout`) | 0 per payout after the payout posting |
| Bank statement lines | `bank:<iban/rib>` | statement line id + date + amount | statement closing balance = ledger balance at statement date |
| Courier COD remittance | `courier_clearing:<courier>` | remittance statement line = tracking id | 0 per remittance |
| Card terminal batches | `card_clearing` | batch id | 0 per settled batch |
| Customer wallets | `wallet:*` family | wallet provider balance (if external) | equal |

## Import, then match, then post
1. Import raw statements unchanged into `ext_lines(source, ext_id, date, amount_minor, currency, ref_text, raw jsonb)` with `UNIQUE(source, ext_id)`. Bank CSV/MT940/CAMT files get a file hash too; re-importing the same file is a no-op.
2. Match in passes, most certain first, set-based in SQL:
   - exact reference: `ref_text` contains the payout id / invoice number / tracking id;
   - amount + date window (±3 days) + counterparty, only if exactly one candidate on each side;
   - many-to-one: a payout = sum of N charges − fees − refunds (use the PSP's itemized report, never guess subsets);
   - leftovers → human queue with suggestions.
3. Posting happens on match: `bank +X | psp_clearing -X` with idempotency key `match:<source>:<ext_id>`.
4. Unmatched money in: `bank +X | suspense -X` (key `suspense:<ext_id>`). Later classification moves suspense to the right account; suspense older than N days alerts.
5. Never "plug" a difference into revenue or expense silently; a difference is its own posting with a reason (`bank_fees`, `fx_rounding`, `under_investigation`).

```sql
-- pass 1: exact payout id
WITH m AS (
  SELECT e.id ext_id, p.payout_id FROM ext_lines e
  JOIN psp_payouts p ON e.ref_text ILIKE '%' || p.payout_id || '%' AND e.amount_minor = p.amount_minor
  WHERE e.source = 'bank:main' AND e.matched_at IS NULL)
UPDATE ext_lines SET matched_at = now(), match_ref = m.payout_id FROM m WHERE ext_lines.id = m.ext_id;
```
Guard every pass with "exactly one candidate" (`HAVING count(*) = 1`) or the matcher will marry the wrong twins (two equal-amount payouts the same day).

## Health metrics to alert on
- Clearing family balance per source older than its settlement window (e.g. PSP T+2 to T+7 by country; courier remittance cycle as contracted).
- Suspense count and amount, oldest age.
- Unmatched external lines > 0 after the daily run.
- `account_balances` vs `sum(postings)` drift on a sample (must be 0).
- Trial balance per currency (must be 0).

## FX revaluation (multi-currency, functional DZD)
- Monetary items in foreign currency (bank EUR, receivables/payables in EUR) are revalued at period end at the closing rate; non-monetary items (prepaid expenses, fixed assets) are not.
- Entry: `receivable:EUR` functional delta vs `fx_unrealized_gain_loss`. Reverse it on the first day of the next period (`fx_reval:<period>` and `fx_reval_rev:<period>` keys), so realized gains at settlement stay correct.
- Rate source and timestamp stored on the entry (e.g. official central-bank rate of the closing date). Which source is required is an accounting policy question: ask, then configure.
- Rounding residue from conversions posts to `fx_rounding`, never spread silently.

## Period close (monthly)
```
1. Freeze: periods.status = 'closing' (new postings for that period need the close role)
2. Run: all imports + matchers; recurring entries (deferred revenue, depreciation, accruals)
3. Reconcile: every bank/clearing/suspense account → signed off with evidence link
4. Revalue FX; post tax summary entries if the tax account policy needs them
5. Check: trial balance = 0 per currency; cache = postings; hash chain verified
6. Snapshot: INSERT INTO period_balances ... ; render reports from the snapshot
7. Close: status = 'closed', closed_by, closed_at; audit event
8. Late items: post into the open period with reference to the closed one ("prior-period adjustment")
```
Reopening is a privileged, audited action with a reason, and it invalidates exported reports (store a report version and mark old exports superseded).

## Reports as queries
```sql
-- trial balance at a date (debit-positive signed sums)
SELECT a.code, a.type, a.currency, sum(p.amount) AS balance
FROM postings p JOIN journal_entries j ON j.id = p.entry_id JOIN accounts a ON a.id = p.account_id
WHERE j.entity_id = $1 AND j.effective_date <= $2
GROUP BY 1,2,3 ORDER BY 1;

-- P&L for a range: revenue is credit-normal, show positive
SELECT a.type, a.code, -sum(p.amount) AS amount
FROM postings p JOIN journal_entries j ON j.id = p.entry_id JOIN accounts a ON a.id = p.account_id
WHERE j.entity_id = $1 AND j.effective_date BETWEEN $2 AND $3 AND a.type IN ('revenue','expense')
GROUP BY 1,2;
```
- Balance sheet = assets = liabilities + equity + (revenue − expense of the year to date, i.e. current earnings). If it does not balance, the trial balance is not 0 or an account has the wrong type.
- Multi-currency reports: report in functional currency using `functional_amount`, never by converting balances at today's rate.
- Cash vs accrual views: cash view filters postings on cash/bank accounts; accrual view uses receivable/revenue. Label dashboards with which one.

## Exports to the accountant
- Journal export: one row per posting with entry id, effective date, account code (their chart of accounts, mapped via `account_map(our_code, their_code, valid_from)`), label, debit, credit (split from the sign), currency, functional amount, document number, counterparty id.
- Algerian accountants typically work from the national chart of accounts (SCF); keep the mapping table versioned and ask them for the codes instead of guessing.
- Exports are immutable artifacts per period version with a checksum; regeneration produces the same bytes unless the period was reopened.
- Exports contain personal and tax ids: send through the access-controlled channel, keep per retention policy (see `privacy-compliance`).

## Audit trail beyond the journal
- `audit_events(actor, action, object, before_hash, after_hash, reason, at, ip)` for: manual entries, approvals, period close/reopen, rate table edits, account map edits, reconciliation overrides.
- Read access to ledger exports and customer financial data is logged with a reason when the data is sensitive.
- Keep records for the legal retention period of the jurisdiction (ask the accountant; ten years is common for commercial books in civil-law countries): design partitions and archival for that horizon.

## Tests worth writing
| Test | Expectation |
|---|---|
| Re-import same bank file | 0 new lines |
| Two equal payouts same day, one bank line | not auto-matched; goes to queue |
| Payout = charges − fees − refunds | clearing nets to 0 for that payout |
| Unknown deposit | posted to suspense, alert after N days |
| FX reval at month end then settlement next month | realized + unrealized = total difference; reval reversed on day 1 |
| Close then late posting | lands in open period, references closed period |
| Trial balance after close | 0 per currency; snapshot equals live sums |
