# Data modeling decisions that are expensive to reverse

> Read when: designing new tables or a new product's schema, choosing a multi-tenancy layout, adding soft delete, history/audit, status fields, enums, hierarchies (categories, org charts, comments), polymorphic links (attachments, comments on anything), JSONB vs columns, counters, or deciding whether to partition. Verified: 2026-12-19 against PostgreSQL 19 docs.

`migrations.md` explains how to change a schema safely; `postgres.md` covers indexes and locks. This file is about choosing the shape so that the painful migrations never become necessary. Each section: the default, then the trap that strong generalists still hit.

## 1. Multi-tenancy layout (decide on day one)
| Layout | Pick when | Costs |
|---|---|---|
| Shared tables + `tenant_id` column (default) | Many small/medium tenants, one app | Every query, index and unique key must include `tenant_id`; enforce with RLS or a scoped repository, test with two tenants |
| Schema per tenant | Tens to low hundreds of tenants needing per-tenant customization or easy per-tenant restore | Migrations run N times; catalog bloat; pooler `search_path` games |
| Database per tenant | Regulatory isolation, very large tenants, per-tenant regions | Fleet operations, cross-tenant reporting needs a separate pipeline |
Shared-table rules: `tenant_id NOT NULL` on every tenant-owned table, including join tables; composite uniques `UNIQUE (tenant_id, email)` (a global `UNIQUE (email)` leaks existence across tenants and blocks the same user in two tenants); FKs that include `tenant_id` (`FOREIGN KEY (tenant_id, project_id) REFERENCES projects (tenant_id, id)`) so a row can never point into another tenant; lead composite indexes with `tenant_id`.

## 2. Soft delete
- Default: do not soft-delete everything. Hard delete plus an audit/history record (section 3) is simpler and keeps constraints honest. Use soft delete only where users expect "trash/restore" or law requires retention.
- If you soft-delete: `deleted_at timestamptz NULL`; every unique constraint becomes a **partial unique index** `CREATE UNIQUE INDEX ON users (tenant_id, lower(email)) WHERE deleted_at IS NULL`, otherwise a deleted user blocks re-registration; hot indexes get the same `WHERE deleted_at IS NULL` predicate.
- FKs do not know about soft delete: children of a soft-deleted parent stay "alive". Decide cascade rules in code and test them.
- Hide deleted rows in one place (view with `security_invoker`, RLS policy, or ORM global filter) rather than in every query; a forgotten `WHERE` resurrects data in exports.
- Personal data deletion (GDPR-style erasure requests) needs real deletion or anonymization; soft delete does not satisfy it.

## 3. History and audit
| Need | Shape |
|---|---|
| "Who changed what, when" for compliance | Append-only `audit_log (id, tenant_id, actor_id, entity, entity_id, action, before jsonb, after jsonb, at)` written in the same transaction (PG18+: `RETURNING OLD.*, NEW.*` gives both images in one statement) |
| Query the state of a row at a past time | History table with `valid_from/valid_to` (`tstzrange`) and an exclusion constraint, or PG18 temporal keys `WITHOUT OVERLAPS` |
| Feed other systems | Outbox or logical decoding/CDC, not triggers that call out |
Traps: trigger-based audit that records `current_user` records the pooled app role, not the human: pass the actor with `SET LOCAL app.actor_id = ...` inside the transaction and read it in the trigger; audit tables grow fastest of all, so plan retention and partition by time early; never `UPDATE` audit rows (grant INSERT only).

## 4. Status, enums and lookup tables
| Option | Pick when | Watch out |
|---|---|---|
| `text` + `CHECK (status IN (...))` (default) | Values change with code releases | Changing the list is a quick constraint swap (`NOT VALID` then `VALIDATE`) |
| Native `ENUM` type | Small, truly stable sets | Values can be added (`ADD VALUE`, not usable until the transaction commits) or renamed, but never dropped: removal means a new type and a column rewrite |
| Lookup table + FK | Values carry data (labels, sort order, per-tenant values) or are edited by admins | One more join; cache it |
Model transitions, not just states: keep `status` plus the timestamps that matter (`paid_at`, `shipped_at`, `cancelled_at`) and guard transitions with conditional updates (`UPDATE ... WHERE status = 'pending'`). Never store a boolean pair that can contradict (`is_active` and `is_deleted`): one column with a closed set of values.

## 5. Polymorphic links ("comments on anything")
`commentable_type text, commentable_id bigint` (Rails/Laravel style) has no FK, so orphans and cross-tenant pointers are guaranteed eventually. Prefer, in order:
1. One nullable FK column per target (`post_id`, `photo_id`) plus `CHECK (num_nonnulls(post_id, photo_id) = 1)`: real FKs, cascades work, indexable.
2. A shared parent table (`commentable_entities(id)`) that each target references 1:1, and comments reference the parent.
3. Separate tables per target (`post_comments`, `photo_comments`) when behaviour differs.
Keep the type/id pair only for append-only, loosely coupled data such as activity feeds or audit logs.

## 6. Hierarchies
| Shape | Reads | Writes | Use for |
|---|---|---|---|
| Adjacency list `parent_id` + `WITH RECURSIVE` (default) | Subtree via recursive CTE; fine to thousands of nodes per query | Move = update one row | Comments, categories, org charts |
| Materialized path (`ltree` extension or `text` path) | Subtree = prefix/`<@` with a GiST index; fast | Move rewrites all descendants' paths | Deep read-heavy trees (catalogs) |
| Closure table `(ancestor, descendant, depth)` | Any ancestor/descendant query is a join | Insert adds depth rows; move is heavier | Permissions inheritance, frequent "all ancestors" checks |
Always add a cycle guard (CTE `CYCLE` clause or depth limit) and a `CHECK (parent_id <> id)`.

## 7. JSONB vs columns
- Column when you filter, join, sort, aggregate, constrain or index it routinely; JSONB for sparse, schemaless attributes read as a whole (provider payloads, user preferences, per-product specs).
- Large values: rows over about 2 kB are compressed/moved out of line (TOAST); updating one key of a big JSONB value rewrites the whole value and creates churn. Hot counters or flags inside a large document belong in their own column.
- Constrain what you depend on: `CHECK (jsonb_typeof(attrs->'size') = 'number')`, or validate at the edge and store a `schema_version` key for migrations.
- Index precisely: expression B-tree on `(attrs->>'sku')` for equality, GIN `jsonb_path_ops` for containment `@>`; a default GIN on the whole column is large and often unused.

## 8. Counters and hot rows
- `UPDATE products SET likes = likes + 1` on one popular row serializes every writer on that row's lock and bloats it (each update is a new tuple version). Options: insert events and aggregate (materialized view or periodic rollup); sharded counters (`counter_shards (id, shard smallint, n)` with a random shard per write, `SUM(n)` to read); or batch increments in Redis and flush.
- Denormalized counts (`orders_count`) drift; keep a reconcile job or compute on read when the read path is cheap.

## 9. Partitioning: later than you think
- Postgres docs' rule of thumb: worthwhile when the table would exceed the server's physical memory. Below that, a good index usually wins.
- Primary keys and unique constraints on a partitioned table must include every partition key column: partition `events` by `occurred_at` and `UNIQUE (id)` alone is impossible, so design keys as `(id, occurred_at)` up front or use UUIDv7 ids plus the time column.
- Partition count: the planner copes with up to a few thousand partitions when queries prune to a few; too many partitions cost planning time and per-session memory. Monthly partitions for multi-year retention are typical; daily only for very high volume.
- The real payoff is retention: `DETACH PARTITION ... CONCURRENTLY` + `DROP` removes a month instantly instead of a massive `DELETE`.

## 10. Keys and naming that age well
- Internal `bigint` identity PK; public ids UUIDv7 or prefixed opaque ids (`ord_...`) in a separate unique column if you must not expose sequence values.
- Natural keys (email, phone, national id) are unique constraints, never PKs: they change.
- Identifiers longer than 63 bytes are silently truncated in Postgres: keep generated constraint/index names short and explicit.
- Store money as integer minor units with a currency column; store the price on the order line (copy, not FK to the current price).

## Review questions for a new schema
1. Which uniqueness rules exist per tenant, and do soft-deleted rows count?
2. Which rows can point to rows of another tenant, and what prevents it?
3. What is the retention and erasure story for this table in 3 years?
4. Which column will be updated by many concurrent writers?
5. Which query needs a value that today lives inside JSON?

## Sources
- PostgreSQL 19 docs, Table Partitioning: https://www.postgresql.org/docs/current/ddl-partitioning.html
- PostgreSQL 19 docs, ALTER TYPE (enum ADD VALUE, no drop): https://www.postgresql.org/docs/current/sql-altertype.html
- PostgreSQL 18 release (temporal constraints, OLD/NEW in RETURNING, uuidv7): https://www.postgresql.org/about/news/postgresql-18-released-3142/
