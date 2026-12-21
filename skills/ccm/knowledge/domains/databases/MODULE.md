# Databases

> Load when: schema design, SQL, indexes, slow queries, transactions, locking, migrations, ORMs (Prisma, Drizzle, SQLAlchemy, Django ORM, EF Core), Postgres/SQLite/MySQL/Redis, Supabase/RLS, pooling, backups; files `schema.prisma`, `drizzle/`, `migrations/`, `alembic/`, `*.sql`, `supabase/`. Skip when: no persistence involved. Verified: 2026-12-21.

## Inspect first
- `node "${CLAUDE_SKILL_DIR}/kit/stack.mjs"` for ORM/driver versions; server version with `SELECT version();` (or `sqlite3 --version`). Managed hosts often run an older major than the latest release.
- ORM schema and migration history: `prisma/schema.prisma` + `prisma.config.ts`, `drizzle.config.*`, `alembic/versions`, `*/migrations/`, `supabase/migrations`. Never edit an applied migration.
- `node .../kit/dbcheck.mjs --all` to see risky past migrations and the dialect.
- Connection setup: pool size, pooler vs direct URL (read variable names from `.env.example`, never print values), SSL mode, statement/lock timeouts.
- Table shape for the code you touch: columns, constraints, indexes (`\d+ table` in psql), approximate row counts (`SELECT reltuples FROM pg_class WHERE relname='t'`).
- Slow-query evidence: `pg_stat_statements`, ORM query logs, APM traces. Measure before indexing.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| OLTP database | PostgreSQL; 19 released 2026-11-19, 18 widely available (verified 2026-12). Use the newest major your host supports | Host lacks it: a supported major >= 16 is fine |
| Embedded / offline / POS terminal | SQLite 3.55 (verified 2026-12) in WAL mode, one writer | Multi-writer server: Postgres |
| MySQL | 8.4 LTS or 9.7 LTS (both patched Oct 2026, verified); 26.x are Innovation releases | Existing MariaDB: stay, check feature gaps |
| Cache / ephemeral queue | Redis 8.x (8.10 GA July 2026, verified); Redis 8 added an AGPLv3 license option | License concerns: Valkey (BSD fork), check compatibility |
| TS ORM | Prisma 7.10 stable (verified npm); Drizzle 0.45 stable, 1.0 at RC (verified npm) | Heavy SQL: Drizzle or SQL builder; Prisma 8 only after GA |
| Python | SQLAlchemy 2.1 + Alembic 1.20; Django ORM 6.1 (verified PyPI) | |
| .NET | EF Core matching the runtime (10 LTS, 11 STS) | |
| Primary keys | `bigint generated always as identity` internally; UUIDv7 (`uuidv7()` built in since PG18) when ids are public or generated client-side | Random UUIDv4 keys on huge write-heavy tables: avoid (index locality) |
| Money | `bigint` minor units (or `numeric(p,s)`), never float | |
| Time | `timestamptz` stored UTC | Pure dates: `date` |
| JSON | `jsonb` (not `json`) for queried documents; real columns for fields you filter/join on | |
| Pooling | Long-lived servers: driver pool sized to the budget; serverless: transaction pooler, pool 1 (prepared statements work on PgBouncer >= 1.21, not on Supabase `:6543`) | Migrations and `LISTEN`: direct connection |
| Migrations | Versioned files, expand/contract, run by deploy | |

## Rules
1. Encode invariants as constraints: PK, FK, `UNIQUE`, `CHECK`, `NOT NULL`. App validation gives nice errors; constraints give correctness under concurrency.
2. Index every FK used in joins/deletes and the filter+sort of hot queries. Composite order: equality columns, then range, then sort. Prove each index with `EXPLAIN (ANALYZE, BUFFERS)` on realistic data; drop unused ones (writes pay for every index).
3. No N+1: one query per list, not per row. Use joins/`IN`/`= ANY($1)` or the ORM's eager loading.
4. Keep transactions short and free of network calls. Retry the whole transaction on serialization failure (`40001`) and deadlock (`40P01`) with backoff.
5. Concurrent state changes use atomic conditional writes (`UPDATE ... WHERE id=$1 AND status='pending'`, check row count), `SELECT ... FOR UPDATE`, or `INSERT ... ON CONFLICT`; never read-modify-write without one.
6. Every migration is backward compatible with the code currently running (expand -> migrate -> contract). Renames and type changes are multi-deploy operations.
7. In Postgres migrations: `SET lock_timeout` (seconds, not minutes), `CREATE INDEX CONCURRENTLY` on existing tables, `ADD CONSTRAINT ... NOT VALID` then `VALIDATE CONSTRAINT`, backfill in batches outside the DDL transaction. Details: `migrations.md`.
8. Never run destructive operations (`DROP`, `TRUNCATE`, `prisma migrate reset`, `db push --force-reset`, `DELETE` without `WHERE`) on shared or production data without a verified backup and explicit user approval.
9. Paginate large tables with keyset (`WHERE (created_at, id) < ($1, $2) ORDER BY created_at DESC, id DESC LIMIT 50`), not deep `OFFSET`.
10. Connection budget: instances x pool size < server `max_connections` minus admin headroom. Serverless needs a pooler.
11. Least privilege: app role has DML only; migrations run as a separate role; tenant isolation via scoped queries or RLS, tested with two tenants.
12. Production has automated backups with point-in-time recovery and a restore that has actually been tested.
13. Text: Postgres `UTF8`; MySQL `utf8mb4` (plain `utf8` cannot store emoji). Arabic search/sort needs explicit collation (ICU) and normalization decisions (alef/hamza forms, tatweel) made once.

**Expert moves**:
- `EXPLAIN (ANALYZE, BUFFERS)` on production-sized data before and after every index; estimates off by 10x mean statistics, not a missing index.
- Cap the app role: `statement_timeout`, `idle_in_transaction_session_timeout`, PG17+ `transaction_timeout`; migrations get their own role and `lock_timeout`.
- Watch the xmin horizon (old transactions, inactive slots, replica feedback): it causes most "mystery bloat" and "disk full" incidents (`postgres.md`).
- Redis in request paths: never `KEYS pattern`; `SCAN` with `COUNT`.
- SQLite: WAL, per-connection `foreign_keys=ON`, `BEGIN IMMEDIATE` for writes, one writer (`sqlite-in-production.md`).

## Patterns
**Read a plan**: `EXPLAIN (ANALYZE, BUFFERS) <query>` (PG19 adds an `IO` option). Look for: Seq Scan on big tables in hot paths, row estimate vs actual off by 10x+ (run `ANALYZE`, extended statistics), Sort spilling to disk, Nested Loop over many outer rows, high shared read buffers. Fix query or index, re-run, compare.

**Upsert and idempotent insert**
```sql
INSERT INTO payments (provider_event_id, order_id, amount_minor)
VALUES ($1, $2, $3)
ON CONFLICT (provider_event_id) DO NOTHING
RETURNING id;            -- no row returned = duplicate delivery
```
PG19: `ON CONFLICT DO SELECT` returns the existing conflicting row.

**Job claim** (Postgres as a queue)
```sql
UPDATE jobs SET status='running', locked_until = now() + interval '5 min'
WHERE id IN (SELECT id FROM jobs
             WHERE status='queued' AND run_at <= now()
             ORDER BY run_at LIMIT 10 FOR UPDATE SKIP LOCKED)
RETURNING *;
```

**N+1 fixes by ORM**
| ORM | Eager load | Check emitted SQL |
|---|---|---|
| Prisma 7 | `include`/`select` nested; `relationLoadStrategy: 'join'` where supported | `log: ['query']` |
| Drizzle | relational queries `with: {...}` or explicit joins | `logger: true` |
| SQLAlchemy 2.x | `selectinload()` for collections, `joinedload()` for many-to-one | `echo=True` |
| Django | `select_related` (FK), `prefetch_related` (many) | `connection.queries`, django-debug-toolbar |
| EF Core | `Include`/`ThenInclude`, `AsSplitQuery()` for wide graphs | `LogTo(Console.WriteLine)` |

**Supabase RLS policy shape**
```sql
alter table orders enable row level security;
create policy "own orders read" on orders for select to authenticated
  using (tenant_id = (select auth.jwt() -> 'app_metadata' ->> 'tenant_id')::uuid);
create index on orders (tenant_id);
```
One policy per operation; `with check` on writes; `(select auth.*())` runs once per statement; never trust `user_metadata` (user-editable). More: `postgres.md`, `../auth-identity/MODULE.md`.

**ORM version traps**: Prisma 7 needs a driver adapter, generator `prisma-client` with `output`, `prisma.config.ts`, explicit `prisma generate`, dotenv for `.env` (`../../stacks/data.md`). SQLAlchemy 2.1 autoflushes before `text()` too. Django 6 defaults new models to `BigAutoField`.

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| `npm i prisma` installs 8.0.0-rc and mismatches the client | npm `latest` tag of `prisma` CLI points at 8.0 RC (`@prisma/client` latest is 7.10.1), verified 2026-12-18 | Pin both to the same exact 7.x version |
| Prisma 7 `P1010` / SSL error after upgrade | Invalid certs now rejected | Provide CA (`NODE_EXTRA_CA_CERTS`); do not disable verification in prod |
| "prepared statement already exists" / `26000` | Pooler without prepared-statement tracking (PgBouncer < 1.21 or `max_prepared_statements = 0`, Supabase `:6543`) | Upgrade PgBouncer, or `prepare: false` / Prisma `pgbouncer=true`, or session mode |
| Disk full, WAL keeps growing | Inactive replication slot (CDC tool gone) | Drop or fix the slot; `max_slot_wal_keep_size`; PG18 `idle_replication_slot_timeout` |
| `too many connections` | Pool per request/instance | Shared client, pooler, smaller pools |
| Migration hangs, app stalls behind it | DDL waiting on `ACCESS EXCLUSIVE` queues all queries | `lock_timeout`, retry; no long transactions during deploy |
| `CREATE INDEX` blocks writes for minutes | Non-concurrent index on large table | `CREATE INDEX CONCURRENTLY` (outside a txn block) |
| `CONCURRENTLY` index left `INVALID` | Build failed (duplicate for unique, deadlock) | Drop invalid index, fix data, recreate |
| Old app errors mid-deploy | Column renamed/dropped while code still used it | Expand/contract |
| Lost update / oversold stock | Read-modify-write | Conditional UPDATE, `FOR UPDATE`, constraint |
| Seq scan despite index | Function on column, type mismatch, low selectivity, stale stats, column order | Expression index, matching types, `ANALYZE` |
| Offset pages slow | Deep `OFFSET` | Keyset pagination |
| RLS returns nothing / everything | No policy (deny all) / `service_role` key or view bypassing RLS | Policies per op; `security_invoker = true` views; secret keys server-only |
| Arabic text as `???` | MySQL `utf8` (3-byte) or client charset | `utf8mb4` incl. connection |
| SQLite `database is locked` | Deferred txn upgrading to write, many writers, no WAL | `sqlite-in-production.md` |
| DB tests NOT_RUN in sandbox | No Docker/DB server | Local Postgres if installed, else NOT_RUN |

## Security
- SQL injection: parameters everywhere; ORMs' raw APIs (`$queryRawUnsafe`, `text()` with f-strings, `extra()`, `FromSqlRaw` with interpolation) are injection points. Dynamic identifiers (sort column) via allowlist only.
- Tenant isolation: scope every query or enforce with RLS; test cross-tenant reads/writes return nothing.
- Secret/service keys (Supabase secret/`service_role`) bypass RLS: server-only, never in mobile/web bundles.
- Least-privilege roles; no superuser app connections; `SECURITY DEFINER` functions set `search_path = ''` and stay out of exposed schemas.
- TLS to the database (`sslmode=verify-full` where possible); MD5 password auth is deprecated (PG18) and warns in PG19: use SCRAM.
- Backups and dumps hold all PII: encrypt, restrict, set retention; hash tokens at rest. General: `../security/MODULE.md`.

## Performance
Measure first: `pg_stat_statements` (total and mean time), `EXPLAIN (ANALYZE, BUFFERS)`, ORM query logs per request, `load.mjs` for end-to-end. Levers in order: remove N+1 and over-fetching (select only needed columns); add the right index (composite/partial/covering `INCLUDE`); fix pagination; batch writes (multi-row insert, `COPY`); cache hot read-mostly data (Redis/HTTP) with invalidation; read replicas for heavy reads (replication lag: PG19 `WAIT FOR LSN` gives read-your-writes on standbys); partition only very large time-series tables. Bloat: autovacuum tuning; PG19 `REPACK CONCURRENTLY` replaces `VACUUM FULL`/`CLUSTER` without blocking.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Migration safety | `node "${CLAUDE_SKILL_DIR}/kit/dbcheck.mjs"` | FAIL on DROP/TRUNCATE/unguarded DELETE; WARN on locking/renames/type changes/non-concurrent index; each FAIL needs backup + rollback note in DECISIONS.md |
| Migrations apply from scratch | `prisma migrate deploy` / `drizzle-kit migrate` / `alembic upgrade head` / `python manage.py migrate` on an empty scratch DB | PASS / FAIL; NOT_RUN(unavailable) with no DB server |
| Down/forward-fix path | `alembic downgrade -1` then upgrade; or documented forward fix | PASS / FAIL |
| Schema drift | `prisma migrate diff --from-config-datasource ...` / `python manage.py makemigrations --check` / `alembic check` | FAIL if models and migrations disagree |
| Query plans | `EXPLAIN (ANALYZE, BUFFERS)` for each new hot query on seeded data | Record plan; FAIL on seq scan of a large table in a hot path |
| SQL lint | `sqlfluff lint` / `squawk` (Postgres migrations) when installed | NOT_RUN(unavailable) when absent; never install silently |
| Gate, probes | `gate.mjs`; `probe.mjs --domain databases` (disposable DB for `api.mjs`) | as defined there |
Restore drills, replicas and PITR cannot be proven in a sandbox: report NOT_RUN(unavailable) for the user.

## Review checklist
- [ ] Right types (timestamptz, bigint money, jsonb) and constraints on new columns.
- [ ] FKs and hot filter/sort columns indexed; plans checked; no N+1 (ORM logs).
- [ ] Concurrent updates are atomic or locked; unique constraints back idempotency.
- [ ] Migration is backward compatible with running code; uses `lock_timeout`, `CONCURRENTLY`, `NOT VALID`; backfill batched.
- [ ] `dbcheck.mjs` clean or each finding justified in DECISIONS.md.
- [ ] Tenant scoping/RLS covers every new table and operation; tested with two tenants.
- [ ] Raw SQL parameterized, identifiers allowlisted; pagination keyset/bounded.
- [ ] Pool/pooler fit the deployment; ORM packages pinned to matching versions; backup impact of destructive steps stated.

## Go deeper
- `postgres.md`: open for index types, isolation and locks, EXPLAIN, vacuum/bloat, PG17-19 features, PgBouncer prepared statements, incident symptom table, Supabase RLS and pooling.
- `migrations.md`: open for any schema change on a table with real data: lock levels, expand/contract recipes, backfills, per-ORM commands, rollback.
- `data-modeling.md`: open when designing tables: tenancy layout, soft delete, audit/history, enums vs checks, polymorphic links, hierarchies, JSONB vs columns, hot counters, partitioning.
- `sqlite-in-production.md`: open when SQLite is the real database (server, desktop, mobile, POS): pragmas, `database is locked`, WAL growth, STRICT tables, rebuild migrations, live backups, Litestream/libSQL/D1.
- Siblings: `../../stacks/data.md` (Prisma/Drizzle install), `backend` (outbox, jobs), `api-design` (pagination contract), `search-retrieval` (full-text), `data-engineering` (warehouses, CDC).

## Sources
- PostgreSQL 19 / 18 announcements: https://postgresql.org/about/news/postgresql-19-released-3449 , https://www.postgresql.org/about/news/postgresql-18-released-3142/
- SQLite releases and WAL: https://sqlite.org/changes.html , https://sqlite.org/wal.html
- MySQL Oct 2026 releases: https://blogs.oracle.com/mysql/mysql-october-2026-ga-releases-now-available ; Redis 8.10 notes: https://redis.io/docs/latest/operate/oss_and_stack/stack-with-enterprise/release-notes/redisce/redisos-8.10-release-notes/
- Prisma 7 upgrade guide: https://www.prisma.io/docs/guides/upgrade-prisma-orm/v7 ; PgBouncer config: https://www.pgbouncer.org/config.html
- Supabase RLS: https://supabase.com/docs/guides/database/postgres/row-level-security ; connecting: https://supabase.com/docs/guides/database/connecting-to-postgres
- strong_migrations (MIT, ideas adapted): https://github.com/ankane/strong_migrations
- Use The Index, Luke (Markus Winand, cited only): https://use-the-index-luke.com/
- sqlfluff (MIT) and squawk (MIT/Apache-2.0) linters: https://github.com/sqlfluff/sqlfluff , https://github.com/sbdchd/squawk
