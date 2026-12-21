# PostgreSQL in applications: depth

> Read when: query tuning, index choice, isolation/locking questions, vacuum and bloat, version-specific features (PG17-PG19), pooling and prepared statements, an incident (disk full, CPU, lock pile-up, plan flip), or Supabase RLS. Verified 2026-12-21 against the PG18/PG19 announcements, PostgreSQL docs source (release-17/18 notes, config.sgml), PgBouncer config and changelog, Supabase docs.

## Version facts that change code
| Version | Feature | Use it for |
|---|---|---|
| 18 (2025-09-25) | `uuidv7()` built in (`uuidv4()` alias for `gen_random_uuid()`) | Time-ordered public ids without an extension |
| 18 | Virtual generated columns are the default (`STORED` must be explicit) | Computed columns without storage; index needs STORED |
| 18 | `OLD`/`NEW` in `RETURNING` for INSERT/UPDATE/DELETE/MERGE | Audit and "before/after" in one statement |
| 18 | Temporal constraints `WITHOUT OVERLAPS` on PK/UNIQUE, `PERIOD` FKs | Booking/rental systems (no double booking) |
| 18 | Skip scan on multicolumn B-tree | Queries missing a leading equality column may still use the index |
| 18 | Async I/O (`io_method`), `pg_upgrade` keeps planner stats, data checksums on by default in `initdb` | Ops; upgrading a non-checksum cluster needs `--no-data-checksums` on the new one |
| 18 | MD5 password auth deprecated; OAuth auth method | Move to SCRAM |
| 19 (2026-11-19) | `REPACK [CONCURRENTLY]` replaces `VACUUM FULL`/`CLUSTER` | Remove bloat without blocking |
| 19 | `INSERT ... ON CONFLICT DO SELECT` | Get-or-create returning the existing row |
| 19 | `WAIT FOR LSN` on standbys | Read-your-writes on replicas |
| 19 | `EXPLAIN (ANALYZE, IO)`, `pg_stat_lock`, `pg_stat_autovacuum_scores` | Diagnosis |
| 19 | `COPY ... JSON` output; `IGNORE NULLS` in `lead/lag/first_value/last_value/nth_value` | Exports, analytics |
| 19 | Faster FK checks, `NOT IN` -> anti-join when no NULLs, eager aggregation | Free speedups |
| 19 | JIT off by default; `io_workers` replaced by `io_min_workers`/`io_max_workers`; RADIUS auth removed; MD5 logins warn | Config review on upgrade |
| 19 | Logical replication: `wal_level` rises to logical automatically with the first slot; `FOR ALL SEQUENCES` | CDC setups |
| 19 | `pg_plan_advice` / `pg_stash_advice` extensions | Pin a known-good plan without changing app SQL |
| 19 | LISTEN/NOTIFY scales better across many channels; LZ4 default TOAST compression (when built with LZ4); `random()` over date/timestamp ranges | Fewer reasons to avoid NOTIFY; test data |
| 18 | `idle_replication_slot_timeout` (0 = off) invalidates idle slots at checkpoint | Stop an abandoned CDC slot from filling the disk |
| 17 | `transaction_timeout` caps a whole transaction (statement and idle timeouts do not) | Hard ceiling per role |
Managed providers adopt majors months later: check `SELECT version();` before using any of these.

## Index choice
| Need | Index |
|---|---|
| Equality/range/sort on scalar | B-tree (default); composite in order equality -> range -> sort |
| Only a subset is queried (`WHERE deleted_at IS NULL`, `status='open'`) | Partial index with the same predicate as the query |
| Index-only scan | Covering: `CREATE INDEX ... (a, b) INCLUDE (c)` |
| `jsonb` containment `@>`, arrays, full-text `tsvector` | GIN |
| Ranges, geometry, exclusion constraints | GiST |
| Huge append-only time series filtered by time | BRIN |
| Case-insensitive lookup | Expression index `lower(email)` or `citext`; query must use the same expression |
| Text `LIKE 'abc%'` under non-C collation | `text_pattern_ops` operator class |
| Similarity / contains search | `pg_trgm` GIN index (extension) |
Arabic full-text: list configs with `\dF` and use the `arabic` Snowball config where present (recent majors ship it); either way normalize first (strip tashkeel/tatweel, unify alef/yaa/taa marbuta forms) in a STORED generated column, and add `pg_trgm` for fuzzy matching. Test with real queries; stemming quality for dialect text is limited.

## Reading EXPLAIN
- Always `EXPLAIN (ANALYZE, BUFFERS)` on a copy with realistic volume; `ANALYZE` executes the query (wrap writes in `BEGIN; ... ROLLBACK;`).
- Compare estimated vs actual rows per node; a big gap means stale or missing statistics: `ANALYZE t`, `CREATE STATISTICS` for correlated columns, raise `default_statistics_target` on skewed columns.
- `Rows Removed by Filter` large: index does not match the predicate.
- `Sort Method: external merge`: raise `work_mem` for that session/query or add an index matching `ORDER BY`.
- Nested Loop with many loops over a Seq Scan inner side: missing index on the join key.
- Generic plans for prepared statements can differ from custom plans; check with the actual parameters (`plan_cache_mode`).

## Transactions, isolation, locks
- Default isolation is Read Committed: each statement sees a fresh snapshot. Check-then-insert races still happen; rely on unique constraints or `SERIALIZABLE`.
- `REPEATABLE READ`/`SERIALIZABLE` raise `40001` on conflicts: the app must retry the whole transaction.
- Row locks: `FOR UPDATE` (exclusive), `FOR NO KEY UPDATE` (lighter, still allows FK inserts), `FOR SHARE`; add `SKIP LOCKED` for queues, `NOWAIT` to fail fast.
- Advisory locks (`pg_advisory_xact_lock(key)`) for app-level mutexes (cron singletons); transaction-level ones release automatically. Session-level ones break under transaction pooling.
- Deadlocks: lock rows in a consistent order (sort ids before `FOR UPDATE`).
- Long-running transactions (including idle-in-transaction sessions) block vacuum and DDL: set `idle_in_transaction_session_timeout` and `statement_timeout` per role.

## Vacuum and bloat
- Autovacuum must keep up: watch dead tuples and `pg_stat_autovacuum_scores` (PG19). Hot update tables may need per-table `autovacuum_vacuum_scale_factor` lowered.
- Transaction ID wraparound protection forces aggressive vacuum; never disable autovacuum.
- Remove existing bloat with `REPACK CONCURRENTLY` (PG19) or the `pg_repack` extension on older versions; `VACUUM FULL` takes an exclusive lock.

## Supabase specifics
- Enable RLS on every table in exposed schemas; revoke default grants then grant per role; one policy per operation; `to authenticated`/`to anon` explicitly (omitting `to` means `public`).
- `(select auth.uid())` instead of `auth.uid()` in policies (evaluated once per statement); index the columns used in policies.
- UPDATE needs a matching SELECT policy; use `with check` on insert/update; never add `or auth.uid() is null`.
- Secret/`service_role` keys bypass RLS; a request carrying a user's JWT runs under that user's RLS even with a secret key.
- Views bypass RLS unless `security_invoker = true` (PG15+).
- Authorization claims belong in `app_metadata` (users can edit `user_metadata`); JWT claims are stale until refresh.
- Connections: direct `db.<ref>.supabase.co:5432` (IPv6; migrations, long-lived servers); shared pooler session mode `:5432` (IPv4, prepared statements OK); transaction mode `:6543` (serverless; no prepared statements, no session state: `SET`, `LISTEN`, temp tables, session advisory locks).
- Test policies with pgTAP (`supabase test db`) for allow and deny per role and operation.

## Pooling and prepared statements (2025-2026 state)
- PgBouncer >= 1.21 tracks protocol-level named prepared statements in transaction mode (`max_prepared_statements`; default 200 since 1.24, latest 1.26.2 of 2026-12-15). SQL-level `PREPARE`/`EXECUTE` is still not tracked. So "disable prepared statements behind PgBouncer" is only needed on old versions or with `max_prepared_statements = 0`: check the version before paying the re-parse cost.
- Supabase's transaction-mode pooler (`:6543`) is documented as not supporting prepared statements: keep `prepare: false` / Prisma `pgbouncer=true` there.
- Transaction pooling still breaks session state: `SET` (use `SET LOCAL` inside the transaction), `LISTEN`, temp tables, session advisory locks, `WITH HOLD` cursors.
- Generic vs custom plans: after 5 executions a prepared statement may switch to a generic plan; a skewed column then gets one bad plan for every value. Diagnose with the real parameters; `plan_cache_mode = force_custom_plan` per role or query as the fix.

## Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Disk filling, WAL growing | `pg_replication_slots` with `active = false` or large `restart_lsn` lag (cap: `max_slot_wal_keep_size`, default -1 = unlimited; PG18 `idle_replication_slot_timeout`) | Archiving failing (`pg_stat_archiver.failed_count`) | Long transaction pinning the xmin horizon |
| Sudden slowdown of one query, no deploy | Plan flip: stats after a bulk load (`ANALYZE`), generic plan after 5 runs | New data skew; `n_dead_tup` growth | Lock waits (`pg_stat_activity.wait_event_type = 'Lock'`) |
| App freezes during a migration | DDL waiting for `ACCESS EXCLUSIVE` behind a long transaction, with all new queries queued behind the DDL | `lock_timeout` missing | Long-running report or idle-in-transaction session |
| CPU pegged | `pg_stat_statements` by `total_exec_time` (one query usually dominates) | Seq scans on big tables (`pg_stat_user_tables.seq_scan`) | Connection churn without a pooler |
| `remaining connection slots are reserved` | Pool size × replicas vs `max_connections` | Leaked connections (`state = 'idle in transaction'`) | Serverless functions without a pooler |
| Table and index size keep growing | Autovacuum not keeping up (`pg_stat_autovacuum_scores` on PG19) | xmin horizon held by a slot, replica (`hot_standby_feedback`) or old transaction | Updates that cannot be HOT (indexed column changes, `fillfactor` 100 on hot tables) |

## Operational defaults
- Per-role timeouts: `ALTER ROLE app SET statement_timeout = '15s'; ALTER ROLE app SET idle_in_transaction_session_timeout = '60s';` plus `transaction_timeout` (PG17+) as a hard ceiling (tune per workload; migrations and reporting roles get their own values).
- Replication slots: set `max_slot_wal_keep_size` (default unlimited) and, on PG18+, `idle_replication_slot_timeout`, then alert on inactive slots; an abandoned CDC slot is the classic "disk full at 3 a.m.".
- `pg_stat_statements` enabled; review top total-time queries after each feature.
- Connection count: `max_connections` is expensive per connection; keep app pools small (often 5-20 per instance) and use a pooler for many instances.
- Backups: provider PITR window known and tested; logical dumps for portability.

## Sources
- PostgreSQL 19 released: https://postgresql.org/about/news/postgresql-19-released-3449
- PostgreSQL 18 released: https://www.postgresql.org/about/news/postgresql-18-released-3142/
- Supabase Row Level Security: https://supabase.com/docs/guides/database/postgres/row-level-security
- Supabase connecting to Postgres: https://supabase.com/docs/guides/database/connecting-to-postgres
- PgBouncer configuration and changelog: https://www.pgbouncer.org/config.html , https://www.pgbouncer.org/changelog.html
- PostgreSQL docs source (config.sgml, release notes 17/18): https://github.com/postgres/postgres/tree/master/doc/src/sgml
- Use The Index, Luke (cited only): https://use-the-index-luke.com/
