# Schema migrations without downtime

Open before writing or reviewing any migration that touches a table with real data or live traffic. Postgres-first; MySQL notes at the end. Lock behaviour below follows the PostgreSQL ALTER TABLE and CREATE INDEX docs; re-check on the exact major you run.

## The two rules
1. Old code and new code run at the same time during a deploy. Every migration must be compatible with both (expand -> deploy -> contract).
2. A statement that waits for a lock blocks everything queued behind it. Always cap the wait.

```sql
-- top of every migration on a live table
SET lock_timeout = '3s';
SET statement_timeout = '15min';  -- generous for backfills, never unlimited
```
On lock timeout the migration fails cleanly; retry later with backoff instead of raising the timeout.

## Lock cost of common DDL (Postgres)
| Operation | Lock / cost | Safe recipe |
|---|---|---|
| `ADD COLUMN` nullable, no default | ACCESS EXCLUSIVE, instant | Fine with lock_timeout |
| `ADD COLUMN ... DEFAULT <constant>` | Instant (no rewrite since PG11) | Volatile defaults (`now()` is stable, `random()`/`gen_random_uuid()` are volatile) rewrite the table: add nullable, backfill |
| `ALTER COLUMN TYPE` | Usually full rewrite + ACCESS EXCLUSIVE | New column, dual write, backfill, swap |
| `SET NOT NULL` | Full scan under ACCESS EXCLUSIVE | Add `CHECK (col IS NOT NULL) NOT VALID`, `VALIDATE`, then `SET NOT NULL` (skips scan, PG12+), drop the check |
| `ADD FOREIGN KEY` | Locks both tables while scanning | `NOT VALID` then `VALIDATE CONSTRAINT` |
| `ADD CHECK` | Scan under lock | `NOT VALID` then `VALIDATE` |
| `CREATE INDEX` | Blocks writes for the build | `CREATE INDEX CONCURRENTLY` |
| `ADD UNIQUE` / PK | Index build under lock | Build unique index concurrently, then `ADD CONSTRAINT ... USING INDEX` |
| `DROP COLUMN` | Instant (no rewrite) | Only after no deployed code reads or writes it |
| `RENAME COLUMN/TABLE` | Instant, but breaks old code | Expand/contract or a view; never in one step |
| `DROP TABLE`, `TRUNCATE` | Irreversible | Backup check + explicit approval |

## Recipes
NOT NULL on a big table:
```sql
ALTER TABLE orders ADD CONSTRAINT orders_customer_nn
  CHECK (customer_id IS NOT NULL) NOT VALID;
ALTER TABLE orders VALIDATE CONSTRAINT orders_customer_nn;  -- light lock
ALTER TABLE orders ALTER COLUMN customer_id SET NOT NULL;   -- uses the check
ALTER TABLE orders DROP CONSTRAINT orders_customer_nn;
```

Foreign key:
```sql
ALTER TABLE orders ADD CONSTRAINT orders_customer_fk
  FOREIGN KEY (customer_id) REFERENCES customers(id) NOT VALID;
ALTER TABLE orders VALIDATE CONSTRAINT orders_customer_fk;
```
Index the referencing column too (Postgres does not do it for you).

Index and unique constraint:
```sql
-- must run outside a transaction block
CREATE INDEX CONCURRENTLY IF NOT EXISTS orders_customer_idx ON orders (customer_id);
CREATE UNIQUE INDEX CONCURRENTLY users_email_key ON users (lower(email));
-- for a plain-column unique index you can attach it as a constraint:
-- ALTER TABLE t ADD CONSTRAINT t_col_key UNIQUE USING INDEX t_col_idx;
```
If a concurrent build fails it leaves an INVALID index: find it (`pg_index.indisvalid = false`), `DROP INDEX CONCURRENTLY`, retry. Most migration runners wrap each file in a transaction; mark these files non-transactional (see per-tool notes).

Rename a column (expand/contract):
1. Add the new column; app writes both, reads old.
2. Backfill in batches.
3. App reads new, still writes both. Deploy.
4. App stops writing old. Deploy.
5. Drop the old column in a later release.

Change a type: same as rename, with a new column of the new type.

## Batched backfill
```sql
-- repeat until 0 rows; commit between batches
UPDATE orders SET status_v2 = status
WHERE id IN (
  SELECT id FROM orders
  WHERE status_v2 IS NULL
  ORDER BY id LIMIT 5000
  FOR UPDATE SKIP LOCKED
);
```
- Run from a job or script, not inside the schema migration transaction.
- Sleep briefly between batches; watch replication lag and autovacuum.
- Make it idempotent (the `IS NULL` filter) so it can resume after a crash.
- New rows must already be written correctly by the app before the backfill starts.

## Order of operations in a release
| Step | Where |
|---|---|
| Additive schema (new tables, nullable columns, concurrent indexes, NOT VALID constraints) | Migration before deploy |
| App code using new schema, tolerant of old | Deploy |
| Backfill | Background job |
| Validate constraints, SET NOT NULL | Migration after backfill |
| Remove old reads/writes | Deploy |
| Drop old columns/tables | Migration in a later release |

## Rollback
- Prefer roll-forward: a new migration that fixes the problem. Down migrations that drop data are not rollbacks.
- Code rollback must work against the new schema; this is why expand/contract matters.
- Before a destructive step: confirm a recent backup/PITR point and test restore at least once per quarter.
- Keep migrations immutable once applied anywhere shared; edit by adding a new one.

## Per-tool notes
Prisma (7.x, verified 2026-12; CLI 8 is in RC):
- Dev: `prisma migrate dev --name add_x` creates SQL in `prisma/migrations`; review and hand-edit it for CONCURRENTLY / NOT VALID.
- Prod/CI: `prisma migrate deploy` only. Never `db push` or `migrate reset` against shared databases.
- In Prisma 7 the connection URL lives in `prisma.config.ts`, and `migrate dev` no longer runs generate/seed for you: run `prisma generate` explicitly.
- Drift and review: `prisma migrate diff` (check `--help`; URL-taking flags changed in 7) and `prisma migrate status`.
- Prisma runs each migration file in a transaction where the database supports it; put `CREATE INDEX CONCURRENTLY` in its own migration and confirm it applies (or apply that statement manually and mark it with `prisma migrate resolve --applied`).

Drizzle (drizzle-kit, drizzle-orm 0.45 stable, 1.0 in RC, verified 2026-12):
- `drizzle-kit generate` writes SQL from schema diffs; `drizzle-kit migrate` applies them; `drizzle-kit check` validates the migration folder.
- `drizzle-kit push` is for local prototyping only.
- Edit generated SQL for safe recipes; split CONCURRENTLY statements into their own file.

Alembic (1.20, verified 2026-12):
- `alembic revision --autogenerate -m "msg"` then read the file: autogenerate misses renames (it emits drop+add), server defaults and some type changes.
- `alembic upgrade head`; `alembic upgrade head --sql` renders SQL for review (offline mode).
- Concurrent index: `op.create_index(..., postgresql_concurrently=True)` inside `with op.get_context().autocommit_block():`.

Django (6.x, verified 2026-12):
- `makemigrations`, then `sqlmigrate app 0042` to read the SQL; CI runs `makemigrations --check --dry-run`.
- `AddIndexConcurrently` / `RemoveIndexConcurrently` from `django.contrib.postgres.operations` with `atomic = False` on the migration.
- `SeparateDatabaseAndState` to split a risky change into safe SQL steps while keeping model state in sync.
- `RunPython` backfills: batch them and set `elidable`/reverse functions deliberately.

EF Core (.NET 10/11):
- `dotnet ef migrations add Name`; review the generated `Up`/`Down`.
- Ship `dotnet ef migrations script --idempotent` or a migration bundle; avoid `Database.Migrate()` at app start in multi-instance deployments (races).
- Use `migrationBuilder.Sql(...)` for CONCURRENTLY and NOT VALID; mark it with `suppressTransaction: true`.

Supabase CLI: `supabase migration new`, `supabase db diff` to draft SQL, `supabase db push` to apply to the linked project; review the diff for the same recipes.

## Linting migrations
- squawk (Postgres migration linter, MIT/Apache-2.0) flags unsafe DDL such as non-concurrent indexes, missing NOT VALID, volatile defaults.
- strong_migrations (Rails, MIT) documents the same patterns; its README is a good checklist even outside Rails.
- sqlfluff (MIT) for SQL style.
- Run the linter in CI on every new migration file.

## MySQL notes
- Check the algorithm: append `ALGORITHM=INSTANT` (or `INPLACE`, `LOCK=NONE`) so the statement fails instead of silently copying the table.
- For changes that need a copy, use an online schema change tool (gh-ost or pt-online-schema-change).
- Metadata locks behave like Postgres lock queues: set `lock_wait_timeout` low for DDL sessions.

## Sources
- squawk: https://github.com/sbdchd/squawk
- strong_migrations: https://github.com/ankane/strong_migrations
- sqlfluff: https://github.com/sqlfluff/sqlfluff
- PostgreSQL ALTER TABLE (cited): https://www.postgresql.org/docs/current/sql-altertable.html
- PostgreSQL CREATE INDEX (cited): https://www.postgresql.org/docs/current/sql-createindex.html
- Prisma upgrade to v7: https://www.prisma.io/docs/orm/more/upgrade-guides/upgrading-versions/upgrading-to-prisma-7
- Alembic operations: https://alembic.sqlalchemy.org/en/latest/ops.html
- Django contrib.postgres operations: https://docs.djangoproject.com/en/stable/ref/contrib/postgres/operations/
