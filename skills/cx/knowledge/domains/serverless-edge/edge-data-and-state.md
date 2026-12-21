# Data and state from functions and the edge

> Read when: a function talks to Postgres/MySQL, you must pick between KV, Durable Objects, D1, R2 or an external database, you need coordination (counters, rate limits, rooms, locks) at the edge, or you add cron, queues or WebSockets to a serverless app. Verified: 2026-12-19.

## 1. Database connections: one rule per platform
| Platform | Use | Avoid |
|---|---|---|
| Cloudflare Workers | Hyperdrive binding: `new Client({ connectionString: env.HYPERDRIVE.connectionString })` per request (Hyperdrive keeps the real pool and caches popular reads); mysql2 needs `disableEval: true`; or HTTP drivers (Neon serverless, PlanetScale) | a `pg` Pool in global scope (I/O objects cannot cross requests) |
| Vercel Node (Fluid) | one module-scope pool per instance with a small `max` (instances serve many concurrent requests); a managed pooler in front; close idle connections | `max: 20` per instance x 100 instances against a 100-connection database |
| AWS Lambda | client at init scope, `max: 1`-2 per environment; RDS Proxy (or a pooler) in front; Aurora Data API/HTTP drivers for very spiky loads | opening and closing a connection per invocation; huge pools per environment |
| Supabase Edge Functions | `supabase-js` (recommended; RLS-aware user client, admin client only server-side), or postgres.js/Drizzle on `SUPABASE_DB_URL` with `prepare: false`, or a one-connection pool released in `finally` | prepared statements through the transaction pooler |

Transaction-mode poolers (PgBouncer, Supavisor transaction mode) reassign the server connection after each transaction, so session features break: prepared statements (driver-level), `SET` without `LOCAL`, advisory session locks, `LISTEN/NOTIFY`, temp tables. Turn off prepared statements in the driver (postgres.js `prepare: false`, Prisma `?pgbouncer=true`, asyncpg `statement_cache_size=0`) and run migrations over a direct/session connection.

Connection math: `max_connections` of the DB minus admin/reserve = budget. Divide by the maximum number of concurrent function instances you allow (reserved concurrency / scaling cap) to get the per-instance pool size. If that is below 1, you need a pooler or an HTTP driver, not a bigger database.

Latency: an edge function in Singapore querying a database in Virginia pays a cross-ocean round trip per query. Either run the function near the database (regional placement, Smart Placement), cache (Hyperdrive caching, CDN), or move data to the edge (D1 read replication, KV for config).

## 2. Cloudflare storage: pick by consistency and access pattern
| Need | Use | Why |
|---|---|---|
| Config, feature flags, cached HTML/JSON, read-mostly lookups | KV | fast global reads; eventually consistent (up to 60 s+, negative lookups cached); low write rate per key |
| Per-entity strong consistency: counters, rate limits, carts, rooms, locks, sequencing | Durable Objects | one single-threaded object per id; transactional SQLite storage up to 10 GB per object; about 1,000 req/s soft limit per object |
| Relational app data, SQL queries | D1 (SQLite) | SQL with migrations; size and throughput limits per database: shard per tenant if large |
| Files, blobs, user uploads, backups | R2 | S3-compatible API, no egress fees |
| Existing Postgres/MySQL | Hyperdrive | pooling + caching without moving data |
| Async work, retries, batching | Queues | consumers with batches and retries; DLQ |
| Multi-step durable processes | Workflows | steps persist results and retry; sleep for hours or days |

KV anti-patterns: counters (`get` then `put` loses updates and lags), sessions that must be revoked immediately, anything read right after a write from another region.

## 3. Durable Objects design
```ts
export class RateLimiter extends DurableObject<Env> {
  async hit(limit: number, windowMs: number): Promise<boolean> {
    const now = Date.now();
    const row = this.ctx.storage.sql.exec<{ c: number; start: number }>('SELECT c, start FROM w LIMIT 1').toArray()[0];
    if (!row || now - row.start > windowMs) { this.ctx.storage.sql.exec('DELETE FROM w'); this.ctx.storage.sql.exec('INSERT INTO w VALUES (1, ?)', now); return true; }
    if (row.c >= limit) return false;
    this.ctx.storage.sql.exec('UPDATE w SET c = c + 1');
    return true;
  }
}
// Worker: const stub = env.LIMITER.get(env.LIMITER.idFromName(`ip:${ip}`)); if (!(await stub.hit(100, 60_000))) return new Response('slow down', { status: 429 });
```
(Create the `w` table in the constructor or a migration; check the current DO SQL API names against your `@cloudflare/workers-types` version.)
- **One object per natural key** (user, room, document, tenant-shard). One global object is a single-threaded bottleneck at about 1,000 req/s.
- Requests to one object are serialised at await points by input/output gates, which makes read-modify-write safe inside the object; do not call out to slow `fetch()` in the middle of a critical section expecting the state to stay untouched by other requests.
- **Alarms** (`ctx.storage.setAlarm`) for per-object timers: expiring carts, debounced flushes, saga timeouts; handlers must be idempotent (retried on failure, up to 15 min wall time).
- **WebSockets**: use the Hibernation API so idle connections do not keep the object (and its billing) awake.
- Location: objects are created near the first request; latency for far users is a round trip to the object; shard by region if needed.

## 4. Request-scoped state and concurrency
- Workers isolates and Vercel Fluid instances serve several requests at once; Lambda serves one request per environment at a time, but module state survives to the next invocation.
- Module scope is for immutable config and reusable clients. Per-request data (user, tenant, locale, trace) goes in parameters or `AsyncLocalStorage` (Workers: `nodejs_compat` or `nodejs_als`; Vercel edge supports the WinterCG subset).
- In-memory caches at module scope are per instance, not global: they disagree across instances and vanish on recycle. Key by tenant and user; set TTLs; never cache authorisation decisions without the user in the key.

## 5. Work after the response
| Platform | API | Guarantee |
|---|---|---|
| Workers | `ctx.waitUntil(promise)` | runs after the response within the invocation's limits; best effort |
| Vercel | `waitUntil` from `@vercel/functions`; Next.js `after()` | best effort within `maxDuration` |
| Lambda | none: the environment freezes when the handler returns | use async invoke, SQS, EventBridge |
| Supabase Edge | `EdgeRuntime.waitUntil(promise)` | best effort within the wall-clock limit |
Must-happen work (emails, payments follow-up, webhooks to partners) goes to a queue with retries and idempotency, not to `waitUntil`.

## 6. Cron and scheduled jobs
- Schedules run in UTC. Translate business times (Algeria UTC+1, no DST; Europe with DST) explicitly, or store schedules per tenant and dispatch from an hourly cron.
- Idempotent per run: key the work by `scheduledTime` (Workers `controller.scheduledTime`) or the window it covers; record completed windows.
- Overlap: a slow run can overlap the next; take a lease (DO, DB advisory lock with timeout, a `runs` row with unique window) before starting.
- Long jobs: cron enqueues batches to a queue; consumers process with retries; the cron itself finishes in seconds (Workers cron CPU 30 s default on paid, 15 min for hourly+ intervals; wall 15 min).
- Free plans cap cron counts (Workers 5 per account): multiplex several jobs behind one schedule with a dispatch table.

## 7. Queues from functions (shape only; semantics in `../distributed-messaging/MODULE.md`)
- Cloudflare Queues: producer binding `env.Q.send(msg)`/`sendBatch`; consumer `queue(batch, env, ctx)` handler with per-message `ack()`/`retry()`; configure `max_retries` and a dead-letter queue in `wrangler.*`; consumer wall time 15 min.
- Lambda + SQS: partial batch responses, visibility timeout at least 6x function timeout, `maxReceiveCount` at least 5, max concurrency per event source mapping to protect the database.
- Vercel: a request handler is not a queue consumer; use Vercel Workflows for durable multi-step work, or an external queue (SQS, Upstash QStash) that calls back a signed endpoint.

## 8. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| DB `too many connections` after a deploy | pool `max` per instance x instance count | pooler in front? transaction mode? | connections leaked on error paths (no `finally`) |
| Random 500s only under load on Workers | global-scope client reused across requests | subrequest count per invocation | 6 concurrent open connections limit |
| Stale reads right after writes | KV used for strongly consistent data | CDN/Cache API caching the response | read replica lag |
| Counter or quota off under concurrency | KV/DB read-modify-write | no atomic increment / no DO | retries double-counting (no idempotency key) |
| Cron did its job twice | overlapping runs | retry after partial failure | two deployments (preview + prod) both scheduled |

## Sources
- https://developers.cloudflare.com/hyperdrive/
- https://developers.cloudflare.com/kv/concepts/how-kv-works/
- https://developers.cloudflare.com/durable-objects/platform/limits/
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/workers/runtime-apis/nodejs/
- https://vercel.com/docs/fluid-compute
- https://supabase.com/docs/guides/functions/connect-to-postgres
- https://supabase.com/docs/guides/functions/limits
- https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-configure.html
