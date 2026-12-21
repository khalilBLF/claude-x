# Ledger schema in Postgres: DDL, triggers, posting function

> Read when: creating or fixing the journal tables, enforcing balanced entries in the database, adding holds/wallets, reversals, balance caches, period locks, tamper-evident hashing, or mapping the model onto TigerBeetle.

## Tables
```sql
CREATE TYPE account_type AS ENUM ('asset','liability','equity','revenue','expense');

CREATE TABLE accounts (
  id bigserial PRIMARY KEY,
  entity_id bigint NOT NULL,                 -- legal entity (books are per entity)
  code text NOT NULL,                        -- '411000', 'psp_clearing', 'wallet:8f3c...'
  type account_type NOT NULL,
  currency char(3) NOT NULL,                 -- one currency per account keeps balances simple
  parent_id bigint REFERENCES accounts(id),  -- chart-of-accounts tree for reports
  allow_negative boolean NOT NULL DEFAULT true,
  closed_at timestamptz,
  UNIQUE (entity_id, code, currency)
);

CREATE TABLE periods (
  entity_id bigint NOT NULL, starts date NOT NULL, ends date NOT NULL,
  status text NOT NULL CHECK (status IN ('open','closing','closed')),
  closed_by text, closed_at timestamptz,
  PRIMARY KEY (entity_id, starts)
);

CREATE TABLE journal_entries (
  id uuid PRIMARY KEY DEFAULT uuidv7(),      -- PG 18 built-in; older: generate UUIDv7 in the app
  entity_id bigint NOT NULL,
  idempotency_key text NOT NULL,
  effective_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL,                        -- 'order_paid','refund','payout','manual','fx_reval'
  template_version int NOT NULL,
  source_ref text,                           -- 'stripe:evt_...', 'invoice:F-2026-000041'
  memo text,
  reverses_id uuid REFERENCES journal_entries(id),
  created_by text NOT NULL,
  approved_by text,                          -- required for kind='manual' above threshold
  prev_hash bytea, hash bytea,               -- tamper-evident chain, see below
  UNIQUE (entity_id, idempotency_key)
);

CREATE TABLE postings (
  id bigserial PRIMARY KEY,
  entry_id uuid NOT NULL REFERENCES journal_entries(id),
  account_id bigint NOT NULL REFERENCES accounts(id),
  currency char(3) NOT NULL,
  amount bigint NOT NULL CHECK (amount <> 0),  -- + debit, - credit, minor units
  functional_amount bigint,                    -- in entity currency when currency differs
  rate numeric(24,12)                          -- rate used, stored, never re-fetched
);
CREATE INDEX ON postings (account_id, entry_id);
CREATE INDEX ON postings (entry_id);

CREATE TABLE account_balances (
  account_id bigint PRIMARY KEY REFERENCES accounts(id),
  balance bigint NOT NULL DEFAULT 0,          -- signed: debit-positive
  version bigint NOT NULL DEFAULT 0
);

CREATE TABLE period_balances (                -- snapshot written at close
  entity_id bigint, period_start date, account_id bigint, balance bigint,
  PRIMARY KEY (entity_id, period_start, account_id)
);
```
Why one currency per account: a balance in one number is cheap to check and lock. Multi-currency customers get one account per currency (`receivable:42:EUR`, `receivable:42:DZD`).

Displayed balance = `balance` for debit-normal types (asset, expense) and `-balance` for credit-normal types (liability, equity, revenue). Do the flip only in the presentation layer.

## Enforce balance in the database
A row-level trigger cannot see the whole entry. Use a deferred constraint trigger that runs at commit:
```sql
CREATE FUNCTION check_entry_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE bad record;
BEGIN
  SELECT currency, sum(amount) s INTO bad FROM postings
   WHERE entry_id = NEW.entry_id GROUP BY currency HAVING sum(amount) <> 0 LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'entry % unbalanced in % by %', NEW.entry_id, bad.currency, bad.s;
  END IF;
  IF (SELECT count(*) FROM postings WHERE entry_id = NEW.entry_id) < 2 THEN
    RAISE EXCEPTION 'entry % needs at least two postings', NEW.entry_id;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER postings_balanced AFTER INSERT ON postings
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_entry_balanced();

-- posting currency must equal the account currency
CREATE FUNCTION check_posting_currency() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.currency <> (SELECT currency FROM accounts WHERE id = NEW.account_id) THEN
    RAISE EXCEPTION 'currency mismatch on account %', NEW.account_id;
  END IF; RETURN NEW;
END $$;
CREATE TRIGGER postings_currency BEFORE INSERT ON postings FOR EACH ROW EXECUTE FUNCTION check_posting_currency();
```
The deferred trigger fires once per posting row; for entries with many legs that is fine (each check is an index scan on `entry_id`). For bulk imports, post through the function below, which checks once.

Immutability:
```sql
REVOKE UPDATE, DELETE, TRUNCATE ON journal_entries, postings FROM app_rw;
CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'ledger rows are append-only'; END $$;
CREATE TRIGGER postings_ro BEFORE UPDATE OR DELETE ON postings FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER entries_ro  BEFORE UPDATE OR DELETE ON journal_entries FOR EACH ROW EXECUTE FUNCTION forbid_change();
```
ORMs: mark ledger models read-only after insert (Django `save()` override raising on `pk` set; Prisma: expose only `create` through a repository). Soft-delete plugins must not be enabled on these tables.

## Posting function (one transaction, one check, locks in fixed order)
```sql
CREATE FUNCTION post_entry(p_entry jsonb, p_legs jsonb) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid; v_date date := (p_entry->>'effective_date')::date; leg jsonb;
BEGIN
  -- idempotent: same key returns the existing entry
  SELECT id INTO v_id FROM journal_entries
   WHERE entity_id = (p_entry->>'entity_id')::bigint AND idempotency_key = p_entry->>'idempotency_key';
  IF FOUND THEN RETURN v_id; END IF;

  IF NOT EXISTS (SELECT 1 FROM periods WHERE entity_id = (p_entry->>'entity_id')::bigint
                  AND v_date BETWEEN starts AND ends AND status = 'open') THEN
    RAISE EXCEPTION 'period closed for %', v_date;
  END IF;

  INSERT INTO journal_entries (id, entity_id, idempotency_key, effective_date, kind, template_version, source_ref, memo, created_by)
  VALUES ((p_entry->>'id')::uuid, (p_entry->>'entity_id')::bigint, p_entry->>'idempotency_key', v_date,
          p_entry->>'kind', (p_entry->>'template_version')::int, p_entry->>'source_ref', p_entry->>'memo', p_entry->>'created_by')
  RETURNING id INTO v_id;

  -- lock balance rows in account-id order: no deadlocks between concurrent entries
  PERFORM 1 FROM account_balances WHERE account_id IN
    (SELECT (l->>'account_id')::bigint FROM jsonb_array_elements(p_legs) l) ORDER BY account_id FOR UPDATE;

  FOR leg IN SELECT * FROM jsonb_array_elements(p_legs) LOOP
    INSERT INTO postings (entry_id, account_id, currency, amount, functional_amount, rate)
    VALUES (v_id, (leg->>'account_id')::bigint, leg->>'currency', (leg->>'amount')::bigint,
            (leg->>'functional_amount')::bigint, (leg->>'rate')::numeric);
    UPDATE account_balances SET balance = balance + (leg->>'amount')::bigint, version = version + 1
     WHERE account_id = (leg->>'account_id')::bigint;
  END LOOP;

  -- non-negative accounts (wallets, holds): checked after all legs
  IF EXISTS (SELECT 1 FROM account_balances b JOIN accounts a ON a.id = b.account_id
              WHERE NOT a.allow_negative AND b.account_id IN
                (SELECT (l->>'account_id')::bigint FROM jsonb_array_elements(p_legs) l)
                AND ((a.type IN ('liability','equity','revenue') AND b.balance > 0)
                  OR (a.type IN ('asset','expense') AND b.balance < 0))) THEN
    RAISE EXCEPTION 'insufficient balance';
  END IF;
  RETURN v_id;
END $$;
```
Concurrency note: two callers with the same idempotency key both miss the `SELECT`; the unique constraint makes the second `INSERT` fail. Catch `unique_violation` (SQLSTATE `23505`) in the caller and re-read the existing entry.

## Holds and wallets (two-phase)
```
authorize 500: wallet:42 +500 (debit, reduces liability) | holds:42 -500
capture 300:   holds:42 +300 | revenue:usage -300   ... and release the rest:
void 200:      holds:42 +200 | wallet:42 -200
```
Each step is its own entry with its own idempotency key (`hold:<id>:capture`). A sweeper voids holds past `expires_at`. TigerBeetle offers the same as pending transfers with a timeout; in SQL you own the sweeper.

## Reversals
```sql
-- reverse entry E: same accounts, negated amounts, today's effective date (or E's if its period is open)
INSERT INTO journal_entries (..., kind, reverses_id, idempotency_key) VALUES (..., 'reversal', :e, 'reverse:' || :e);
INSERT INTO postings (entry_id, account_id, currency, amount)
SELECT :new_id, account_id, currency, -amount FROM postings WHERE entry_id = :e;
```
`UNIQUE(entity_id, idempotency_key)` stops double reversal. Reports can hide reversed pairs; the audit view never does.

## Balance cache and rebuild
- The cache is an optimization; keep a rebuild script and run it in CI against fixtures:
```sql
INSERT INTO account_balances (account_id, balance)
SELECT account_id, sum(amount) FROM postings GROUP BY account_id
ON CONFLICT (account_id) DO UPDATE SET balance = EXCLUDED.balance;
```
- Point-in-time balance: `period_balances` of the last closed period + `sum(postings)` with `effective_date` after it.
- Hot accounts: split `psp_clearing` into `psp_clearing#0..#7` chosen by hash of the order id; reports sum the family. Or append postings without touching the cache for those accounts and roll the cache up every few seconds from a watermark.

## Tamper-evident chain
```
hash_n = sha256(hash_{n-1} || entry_id || effective_date || canonical_json(sorted postings))
```
- Compute in the posting function under a single advisory lock per entity (`pg_advisory_xact_lock(entity_id)`), or per day in a batch job if throughput matters more than immediacy.
- Each night, publish the last hash outside the database (object storage with retention lock, or an email to the finance mailbox). A rewrite of history then breaks the chain against an external anchor.
- Canonical JSON: sorted keys, integers as strings, no whitespace; version the canonicalization.

## Mapping to TigerBeetle (when contention wins)
| SQL concept | TigerBeetle |
|---|---|
| account currency | `ledger` (numeric id per currency/asset); only same-ledger accounts transact |
| account type / why | `code` (u16) on accounts and transfers |
| `allow_negative = false` | flags `debits_must_not_exceed_credits` / `credits_must_not_exceed_debits` |
| idempotency key | transfer `id` (u128); generate time-based ids, retry with the same id |
| multi-leg entry | linked transfers (all-or-nothing chain) |
| holds | pending transfer + post/void, with timeout |
| FX | two linked transfers on two ledgers through liquidity accounts; spread as a third linked transfer |
| asset scale | fixed per ledger; changing it means a new ledger |
Ids (docs, Dec 2026, client 0.18.1): 128-bit, high 48 bits a millisecond timestamp, low 80 bits random; fully random ids are discouraged because they defeat the LSM tree's locality. `user_data_128/64/32` are indexed: put the business object id, a real-world date and a location/tenant there for lookups. Pick the asset scale for the finest unit you will *ever* need before the first account: accounts and transfers are immutable, so a scale change means a new ledger number and a copy.
Keep invoices, tax, periods and reporting in SQL; TigerBeetle holds balances and transfers. Join them by storing the transfer id on the business row.

## Tests worth writing
| Test | Expectation |
|---|---|
| Insert one leg then commit | commit fails (deferred trigger) |
| Two legs, different currencies, each unbalanced | fails |
| 100 concurrent `post_entry` on the same two accounts | all succeed, cache = sum(postings), no deadlock |
| Same idempotency key twice concurrently | one entry, second caller gets its id |
| Wallet spend beyond balance | `insufficient balance`, nothing written |
| Post with `effective_date` in a closed period | rejected |
| `UPDATE postings` as app role | permission denied |
| Recompute hash chain | matches stored hashes and last anchor |
