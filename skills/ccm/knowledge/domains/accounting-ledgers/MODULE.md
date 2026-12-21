# Accounting ledgers in software

> Load when: code records money owed, held or earned: double-entry journal, postings, chart of accounts, account balances, wallets and holds, invoices, credit notes, invoice numbering, VAT/TVA lines, multi-currency with DZD, FX gains, bank/PSP reconciliation, period close, trial balance, accountant exports, audit trail; tables `journal_entries`, `postings`, `ledger`, `accounts`, `invoices`, `credit_notes`; `tigerbeetle-node`, Formance, beancount, `dinero.js`, `Decimal`. Skip when: taking the payment itself (`payments-commerce`), stock quantities (`inventory-supply-chain`), generic schema migration (`databases`). Pairs with: `payments-commerce`, `databases`. Engineering, not tax advice. Verified: 2026-12-19.

## Inspect first
1. Mutable balances: `grep -rnE "balance\s*[-+]?=|SET\s+balance\s*=|\.increment\(['\"]balance" src`. A balance changed without a journal row is the first bug.
2. Journal shape: is there an entry header + postings? Do postings of one entry sum to zero per currency? Can rows be `UPDATE`d or `DELETE`d (grants, ORM `save()` on posted rows, soft-delete plugins)?
3. Amount types: `float`, `double`, JS `number` on money, `numeric` without scale, currency assumed instead of stored per row.
4. Dates: is there an accounting `effective_date` separate from `created_at`, and in whose time zone is the business day cut (`Africa/Algiers` for DZ entities)?
5. Invoice numbers: where assigned (draft or issue?), per series and year?, generated with `MAX()+1` or a sequence (gaps) or a locked counter?
6. Tax: rate source (hard-coded `0.19`?), effective dates, tax-inclusive vs exclusive prices, where rounding happens (line or document).
7. Period locks: can a posting land in a closed month? Who can reopen?
8. Reconciliation: provider payout ids, bank statement imports, a suspense account, matched/unmatched states.
9. Market: Algeria → read `invoicing-tax-dz.md` and `../../dz.md`.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Store | Postgres: `journal_entries` header + `postings` lines, append-only, `account_balances` cache updated in the same transaction | TigerBeetle (`tigerbeetle-node` 0.18.1, verified 2026-12) when hot-account write contention dominates; keep the business journal in SQL beside it |
| Amount | `bigint` minor units + ISO 4217 code on every posting; exponent from a currency table, never a hard-coded `100` (TND, KWD, LYD, JOD, OMR, BHD, IQD = 3; JPY, KRW, XOF, XAF = 0; DZD, MAD, EGP = 2) | asset scale > currency exponent for usage metering (micro-units), fixed per ledger forever |
| Sign | One signed `amount` per posting: debit `+`, credit `-`; entry sums to 0 per currency | separate `debit`/`credit` columns only in exports |
| Account balance | Derived: `sum(amount)`; normal side from account type (asset/expense debit, liability/equity/revenue credit) | |
| Ids | Time-ordered id (UUIDv7: built-in `uuidv7()` since Postgres 18) + unique `idempotency_key` from the source event | TigerBeetle: 128-bit ids, 48-bit ms timestamp + 80 random bits |
| Corrections | Reversing entry + new entry, linked by `reverses_id` | never edit a posted row |
| Holds/wallets | Two-phase: post to `holds:<user>` then capture or void | |
| Rates (tax, FX) | `numeric` with explicit scale, stored on the entry that used them | |
| Rounding | Tax: the jurisdiction's stated mode (commonly half-up, away from zero) once, at the level the invoice states; FX/allocation residues: half-even or largest remainder, to a rounding account | never let the language default decide (`Math.round(-2.5)` = -2, Python `round` is half-even) |
| Invoice numbering | Gapless per (legal entity, series, fiscal year), assigned at issue from a locked counter row | |
| Functional currency | One per legal entity (DZD for Algerian entities); store txn amount, functional amount and rate | |
| Money libs | JS `dinero.js` 2.0.2, `decimal.js` 10.6.0 for rates; Python `decimal.Decimal` with an explicit rounding mode | |

## Rules
1. Every change to money owed or held is a balanced journal entry; balances are a projection of postings, because a free-standing balance cannot be audited or rebuilt.
2. Enforce "sum of postings = 0 per entry per currency" in the database (deferred constraint trigger), not only in app code, because one buggy job or manual SQL breaks the books silently.
3. Posted rows are immutable: revoke `UPDATE`/`DELETE` on journal tables from the app role and fix mistakes with reversing entries, because auditors and your own reconciliation need history as it was.
4. One idempotency key per source event (webhook id, payout id, invoice id + action) under a unique constraint, because retries double-post.
5. Never post across currencies in one leg: an FX conversion is two balanced legs through an FX clearing account per currency, plus a gain/loss posting, because a mixed-currency entry cannot balance.
6. Keep `effective_date` (accounting date) and `created_at` (system time); periods, reports and locks use `effective_date` in the entity's zone.
7. Reject postings into a closed period; post the correction into the open period with a reference, because closed reports were already filed.
8. Compute tax from stored net amounts and versioned rates (effective-from/to), round once at the documented level, and store rate, base and tax per rate on the invoice, because rates change and old invoices must re-render identically.
9. Issued invoices are never edited or deleted: cancel with a credit note (full or partial) that references the original, and keep the number; drafts have no legal number.
10. Assign gapless numbers inside the issuing transaction from `SELECT ... FOR UPDATE` on a counter row, never `MAX()+1` and never a Postgres sequence (sequences skip on rollback).
11. Reconcile every external balance (bank, PSP, courier COD remittance) to a ledger account daily; unknown money goes to `suspense`, never to revenue.
12. Revenue is not cash: post `receivable` at invoice, `cash` at settlement, and deferred revenue for prepaid SaaS periods, because dashboards that mix them lie to owners.
13. Never let user-facing code choose accounts or amounts directly: map business events (`order.paid`, `refund.created`) to posting templates on the server.
14. Manual entries, period reopen and large refunds need author, reason, attachment ref and, above a threshold, a second approver (maker-checker, audit-logged).

**Expert moves.**
- Model *who owes whom* first (receivable, payable, customer wallet liability, PSP clearing), then revenue; most bugs are missing clearing accounts.
- A customer wallet is a liability on your books: credit `wallet:<id>` on top-up, never "revenue".
- PSP money is not yours until payout: `psp_clearing` receives the charge, fees post to `fees_expense`, payout moves clearing → bank. Clearing must reach 0 per payout id.
- Daily invariant job: trial balance per currency = 0, every clearing/suspense account under its alert threshold, `account_balances` = `sum(postings)` on a sample.
- Store the posting template version on each entry so old entries still explain themselves after chart changes.
- Credit notes reverse tax at the original invoice's rate, not today's rate; compute on positive bases and negate, so credit and invoice round identically.
- Overdraft guard in one statement: `UPDATE account_balances SET balance = balance + $d WHERE account_id = $1 AND balance + $d >= 0 RETURNING balance` (debit-normal; a credit-normal wallet uses `balance + $d <= 0`); zero rows = insufficient funds, no read-check-write race.
- Tax-rate tables cannot overlap: `EXCLUDE USING gist (code WITH =, daterange(valid_from, valid_to) WITH &&)` (needs `btree_gist`); Postgres 18 temporal keys (`WITHOUT OVERLAPS`) are the newer alternative.
- Invoicing mandates move the schema: France requires e-invoice reception from 2026-09-01 (issuing: large/mid-size now, SMEs 2027-09-01) with new mentions (client SIREN, goods/services category, VAT-on-debits option, delivery address); EU ViDA digital reporting for cross-border B2B starts 2030-07-01. Keep structured invoice data (EN 16931-shaped lines) as the source and render PDF from it.

## Patterns
**Core schema (Postgres).** Full DDL with triggers in `ledger-schema-postgres.md`.
```sql
CREATE TABLE journal_entries (
  id uuid PRIMARY KEY, idempotency_key text NOT NULL UNIQUE,
  effective_date date NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL, template_version int NOT NULL, memo text,
  reverses_id uuid REFERENCES journal_entries(id), created_by text NOT NULL);
CREATE TABLE postings (
  id bigserial PRIMARY KEY, entry_id uuid NOT NULL REFERENCES journal_entries(id),
  account_id bigint NOT NULL REFERENCES accounts(id),
  currency char(3) NOT NULL, amount bigint NOT NULL CHECK (amount <> 0));
REVOKE UPDATE, DELETE ON journal_entries, postings FROM app_rw;
```

**Posting template (TypeScript).**
```ts
type Leg = { account: string; currency: string; amount: bigint }; // + debit, - credit
export function orderPaid(o: { id: string; grossMinor: bigint; taxMinor: bigint; cur: string }): Leg[] {
  return [
    { account: 'psp_clearing',  currency: o.cur, amount: o.grossMinor },
    { account: 'revenue:sales', currency: o.cur, amount: -(o.grossMinor - o.taxMinor) },
    { account: 'tva_collected', currency: o.cur, amount: -o.taxMinor },
  ];
}
export function assertBalanced(legs: Leg[]) {
  const by = new Map<string, bigint>();
  for (const l of legs) by.set(l.currency, (by.get(l.currency) ?? 0n) + l.amount);
  for (const [c, s] of by) if (s !== 0n) throw new Error(`unbalanced ${c}: ${s}`);
}
```

**FX payment (EUR invoice settled, functional DZD).** Four legs, two currencies, each balanced:
```
EUR: bank_eur +10000 | fx_clearing_eur -10000
DZD: fx_clearing_dzd +<10000 x rate_today> | receivable -<booked DZD at invoice rate> | fx_gain_loss ±difference
```
Store `rate` and `rate_source` on the entry. Period-end revaluation of open foreign receivables is its own entry, reversed on day 1 of the next period.

**Tax per rate, document-level rounding (Python).**
```python
from decimal import Decimal, ROUND_HALF_UP  # mode = the jurisdiction's rule, from config
def tax_lines(lines, rates):  # lines: [(net_minor:int, rate_code)], rates: {code: Decimal('0.19')}
    base = {}
    for net, code in lines: base[code] = base.get(code, 0) + net
    return {c: (b, int((Decimal(b) * rates[c]).quantize(Decimal(1), rounding=ROUND_HALF_UP))) for c, b in base.items()}
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Balance disagrees with history | `UPDATE accounts SET balance` outside a journal | Journal-only writes; rebuild cache from postings |
| Trial balance ≠ 0 | Entry inserted leg by leg in separate transactions | One transaction per entry + deferred balance trigger |
| Same payout booked twice | No idempotency key on import | Unique key = source + external id |
| Invoice numbers skip (`F-2026-0041` → `0043`) | Postgres sequence or number on draft | Locked counter at issue |
| Two invoices share a number | `MAX()+1` race | Counter row `FOR UPDATE` |
| Credit note total ≠ original tax | Recomputed with today's rate/rounding | Copy original rate lines, reverse proportionally |
| Totals off by 1 DA/cent | Per-line rounding vs document rounding mismatch | One documented rounding level + rounding line |
| FX gain appears from nothing | Rate re-fetched at report time | Store rate on entry; revaluation entries only |
| Report for closed month changes | Back-dated postings allowed | Period lock check in posting function |
| PSP clearing grows forever | Fees or refunds not posted | Per-payout reconciliation to 0 |
| Wallet top-ups counted as sales | Wallet modeled as revenue | Wallet = liability; revenue at consumption |
| Refund exceeds paid amount | No check against receivable/settled balance | Template checks remaining settled amount |
| Tunisian/Kuwaiti amounts off by 10x | `/ 100` hard-coded for every currency | Exponent per ISO 4217 code |
| Tax off by a cent on some lines | Float math + `round(x,2)`/`toFixed(2)` | Integer minor units, one explicit rounding mode |

## Security
Baseline in `security`. Ledger-specific:
- Separate DB roles: the posting service may `INSERT` only; reporting is read-only; no human has `UPDATE` on journal tables in production.
- Tamper evidence: hash chain per entry (`hash = sha256(prev_hash || canonical_entry)`), anchored daily outside the DB (see `reconciliation-close.md`).
- Exports for accountants carry personal data (names, NIF): see `privacy-compliance` for retention and access.

## Performance
- Hot accounts (`psp_clearing`, `revenue`) serialize on their balance row: batch per second, or shard into N sub-accounts summed at read, or move hot balances to TigerBeetle.
- Index `postings(account_id, currency, entry_id)` and `journal_entries(effective_date)`; partition postings by month once past ~100M rows.
- Reports read `period_balances` snapshots + open-period postings: O(accounts), not O(postings).
- Reconciliation matching runs set-based in SQL (join on amount + date window + reference), not row-by-row in app code.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Balanced | `psql -c "SELECT entry_id, currency, sum(amount) FROM postings GROUP BY 1,2 HAVING sum(amount)<>0"` | 0 rows = PASS |
| Cache true | `SELECT a.account_id FROM account_balances a JOIN (SELECT account_id,currency,sum(amount) s FROM postings GROUP BY 1,2) p USING(account_id,currency) WHERE a.balance<>p.s` | 0 rows |
| Immutable | as app role: `UPDATE postings SET amount=1 WHERE id=1` | permission denied = PASS |
| Idempotent | replay the same webhook/import twice and concurrently | one entry |
| Money math | property tests (fast-check / Hypothesis): random legs → templates always balance; allocation sums to total | PASS/FAIL |
| Numbering | 50 parallel issues → numbers 1..50, no gap, no duplicate | PASS/FAIL |
| Period lock | post into closed period → rejected | PASS/FAIL |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain accounting-ledgers` | no high findings |
State which tax facts were confirmed by an accountant and which are assumptions.

## Review checklist
- [ ] Every money change goes through a posting template into a balanced entry.
- [ ] DB enforces balance per currency and immutability; corrections are reversals.
- [ ] Idempotency key per source event, unique.
- [ ] Integer minor units + currency; rates stored on the entry.
- [ ] `effective_date` + period lock honored.
- [ ] Invoices: number at issue, gapless, credit notes for changes, tax per rate stored.
- [ ] Clearing and suspense accounts reconciled with alerts.
- [ ] Wallets are liabilities; deferred revenue for prepaid periods.
- [ ] Manual entries audited with maker-checker.

## Go deeper
- `ledger-schema-postgres.md`: open for full DDL, the deferred balance trigger, posting function with period lock, holds (two-phase), reversals, balance cache and snapshots, hash chain, TigerBeetle mapping.
- `invoicing-tax-dz.md`: open for invoices, credit notes, numbering, tax-inclusive math, SaaS proration credit notes, Algeria TVA facts (19%/9%, G50, IFU, invoice mentions) and what remains unverified.
- `reconciliation-close.md`: open for bank/PSP/COD reconciliation matching, suspense handling, FX revaluation, period close checklist, trial balance, financial statement queries, accountant exports.

## Sources
- https://docs.tigerbeetle.com/coding/data-modeling/
- https://docs.tigerbeetle.com/coding/recipes/currency-exchange/
- https://www.upgrowth.dz/tva-entreprise-algerie (secondary; TVA facts)
- https://blog.avocats.deloitte.fr/algerie-les-principales-mesures-de-la-loi-de-finances-pour-2026/
- https://legal-doctrine.com/edition/quelles-sont-les-conditions-et-modalites-detablissement-dune-facture-en-algerie
- https://www.impots.gouv.fr/professionnel/questions/partir-de-quand-suis-je-concerne
- https://www.postgresql.org/docs/release/18.0/
