# Multi-tenancy: isolation models, Postgres RLS done right, noisy neighbours, tenant lifecycle

> Read when: SaaS with several customers/shops/schools in one system, `tenant_id`/`org_id`/`workspace_id` columns, Postgres row-level security (RLS) policies, Supabase/Neon multi-tenant apps, per-tenant limits and fairness in queues, tenant export/deletion, moving a big tenant to its own database, B2B plans with isolation tiers. Verified 2026-12-19 (PostgreSQL 19 docs).

## Choose the isolation model per tier, not once for everyone
| Model | Isolation | Cost and ops | Choose when |
|---|---|---|---|
| Shared tables + `tenant_id` + RLS (pool) | logical, enforced by the DB | cheapest, one migration path | default for SMB SaaS, thousands of small tenants |
| Schema per tenant | namespace | migrations x N schemas, catalog bloat past a few thousand schemas | tens to hundreds of mid-size tenants needing per-tenant extensions or restores |
| Database per tenant (silo) | strong, per-tenant backup/restore and region | connections, migrations and monitoring x N | regulated or very large tenants, data residency, contract-mandated isolation |
| Hybrid (pool + silo for top tier) | per tier | routing layer: `tenant -> shard/DB` map | the usual end state: 95% pooled, a few whales siloed |
Design the routing seam on day one even if everyone is pooled: every data access goes through `db_for(tenant)`, so moving one tenant to its own database later is a data copy plus a map change, not a rewrite.

## Postgres RLS: the rules that actually hold
1. `ALTER TABLE t ENABLE ROW LEVEL SECURITY` on every tenant table; with no policy that is default deny. Add `FORCE ROW LEVEL SECURITY` when the application connects as the table owner: owners bypass RLS otherwise.
2. Superusers and roles with `BYPASSRLS` always bypass. The application role must be neither; keep a separate migration/admin role, and never let the web app use it.
3. Tenant context per transaction, never per session: `SELECT set_config('app.tenant_id', $1, true)` (or `SET LOCAL app.tenant_id = ...`) inside the request's transaction. A session-level `SET` survives on a pooled connection (PgBouncer/Supavisor transaction mode, any app-side pool) and the next request, from another tenant, inherits it.
4. Policies read it with `current_setting('app.tenant_id', true)` (missing_ok -> NULL -> no rows) and cast once: `USING (tenant_id = current_setting('app.tenant_id', true)::uuid)`. A missing context must mean zero rows, never all rows.
5. `USING` filters what a command sees; `WITH CHECK` constrains rows written. If `WITH CHECK` is omitted it equals `USING`. Write it explicitly on INSERT/UPDATE policies so a tenant cannot move a row to another tenant by updating `tenant_id`.
6. Permissive policies OR together; restrictive (`AS RESTRICTIVE`) AND. Put tenant isolation in a restrictive policy so a later permissive "public rows" policy cannot widen it by accident.
7. Views run with the view owner's privileges and RLS policies by default: a view over tenant tables leaks every tenant's rows to whoever can select it. Create them `WITH (security_invoker = true)` (PostgreSQL 15+), or keep them out of exposed schemas.
8. `SECURITY DEFINER` functions run as their owner: they bypass RLS when the owner does. Set `search_path` explicitly and filter by tenant inside them.
9. Referential integrity checks (unique, primary key, foreign keys) always bypass RLS: a unique constraint on `email` alone tells tenant A that tenant B already has that email (covert channel). Make tenant-scoped uniques composite: `UNIQUE (tenant_id, email)`; foreign keys include `tenant_id` too (`FOREIGN KEY (tenant_id, order_id) REFERENCES orders (tenant_id, id)`), which also blocks cross-tenant references.
10. `TRUNCATE` and `REFERENCES` are not subject to RLS. `row_security = off` makes queries error instead of bypassing: use it for backups to prove nothing is filtered.
11. Policy sub-selects (membership lookups) can see stale data under READ COMMITTED; for authorization-critical lookups use a security-definer function with care or lock appropriately.
12. Performance: index every policy column (`tenant_id` leading in composite indexes); keep policy expressions simple and stable so the planner evaluates them once (Supabase-documented: wrap `auth.uid()` as `(select auth.uid())` so it runs once as an initPlan, valid only when the value does not depend on the row; name the role with `TO authenticated` so `anon` requests skip the policy; a column is indexed only when it leads a btree index); test plans with `EXPLAIN` as the app role, not as a superuser (superusers skip RLS and show different plans).

## Beyond the database
- Cache keys, object storage prefixes, search indexes, vector stores, analytics events and log lines all carry the tenant id; isolation that ends at Postgres leaks through Redis or S3. Storage: one prefix per tenant with per-tenant signed URLs; search/vector: tenant filter applied inside the engine query, never after retrieval.
- Background jobs carry `tenant_id` in the payload and set the DB context at job start, exactly like a request. A job that runs "for all tenants" iterates tenants explicitly with a bounded concurrency.
- Webhooks and integrations: map external account ids to tenants in one table; never trust a tenant id inside a third-party payload.
- Admin/back-office access is a distinct role with an audit log row per cross-tenant read; support impersonation is time-boxed and visible to the tenant.

## Noisy neighbours and fairness
- Per-tenant rate limits at the edge (token bucket per tenant + plan), per-tenant concurrency caps in workers, and per-tenant queue partitions or weighted fair dequeue so one tenant's import of 2 million rows does not delay everyone's emails. Plain FIFO across tenants is unfair by construction.
- Statement timeouts per role (`statement_timeout`), and per-tenant result-size caps on list/export endpoints.
- Measure per tenant: p95 latency, DB time, storage, job minutes. The top 1% of tenants usually drive most of the cost: their numbers decide when to silo them.
- Hot-tenant playbook: throttle -> isolate its workers -> move its data to a dedicated database via the routing map -> bill accordingly.

## Tenant lifecycle
| Event | Must happen |
|---|---|
| Signup | create tenant row, default plan limits, first admin membership in one transaction |
| Export | async job producing an archive of only that tenant's rows and files, signed URL with expiry |
| Plan change | limits read from the tenant row at request time (no redeploy), downgrade handling for over-limit data |
| Offboarding/deletion | soft-disable, grace period, then hard delete of rows, files, search/vector entries, caches and backups policy noted; a deletion report (`../privacy-compliance/MODULE.md`) |
| Move to silo | copy with tenant filter, verify counts and checksums, switch routing map, keep the old rows read-only until verified, then delete |

## Tests that prove isolation
- Cross-tenant test per resource: authenticated as tenant A, request tenant B's ids through every endpoint (read, update, delete, list filters, export, search). Expect 404, not 403 (403 confirms existence).
- DB-level test as the app role: without `app.tenant_id` set, every tenant table returns zero rows; with A set, no B rows; `UPDATE ... SET tenant_id = 'B'` fails the `WITH CHECK`.
- Pool-leak test: run request A then request B on the same pooled connection (pool size 1) and assert B sees none of A's context.
- Schema lint in CI: every table with a `tenant_id` column has RLS enabled (and forced if the app owns tables), every view over them has `security_invoker`, every unique index on such a table includes `tenant_id`.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Random user sees another shop's orders under load | session-level `SET app.tenant_id` reused by the pool | `set_config(..., true)` inside the transaction |
| RLS "works" in psql, app sees everything | app connects as table owner or a `BYPASSRLS` role | `FORCE ROW LEVEL SECURITY`, separate non-owner app role |
| Dashboard view shows all tenants | view runs with owner privileges | `WITH (security_invoker = true)` |
| "Email already taken" for a user of another tenant | global unique constraint | `UNIQUE (tenant_id, email)` |
| Policy makes queries 50x slower | non-indexed policy column, volatile function per row | index `tenant_id`, `(select ...)` wrapper, check plan as app role |
| One tenant's import delays all emails | shared FIFO queue | per-tenant concurrency caps, weighted fair dequeue |
| Tenant data still in search results after deletion | deletion covered only Postgres | deletion job covers every store, with a report |

## Sources
- PostgreSQL 19 docs, Row Security Policies: https://www.postgresql.org/docs/current/ddl-rowsecurity.html
- PostgreSQL docs, CREATE VIEW (`security_invoker` and RLS): https://www.postgresql.org/docs/current/sql-createview.html
- PostgreSQL docs, `set_config`/`current_setting`: https://www.postgresql.org/docs/current/functions-admin.html
- Supabase RLS guide (initPlan wrapper, index policy columns, `TO` role): https://supabase.com/docs/guides/database/postgres/row-level-security
