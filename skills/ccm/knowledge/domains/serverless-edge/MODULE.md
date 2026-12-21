# Serverless and edge functions

> Load when: code runs as functions on Cloudflare Workers (`wrangler.toml`/`wrangler.jsonc`, Durable Objects, KV, D1, R2, Queues, Hyperdrive, Cron Triggers), Vercel Functions (Fluid compute, `runtime = 'edge'`, `maxDuration`, `waitUntil`), AWS Lambda (`serverless.yml`, SAM `template.yaml`, CDK, SST, event source mappings), Supabase Edge Functions (`supabase/functions/*`), Deno Deploy, Netlify Functions; Cloudflare Workflows, Lambda durable functions, Vercel Workflow; cold starts, timeouts, connection exhaustion, serverless bills. Skip when: containers/VMs (`../devops-cloud/MODULE.md`), Kubernetes (`../kubernetes-platform/MODULE.md`), queue semantics (`../distributed-messaging/MODULE.md`). Pairs with: `../databases/MODULE.md`, `../backend/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Platform and runtime per entry point: `wrangler.*` (`compatibility_date`, flags, bindings), route `runtime`/`maxDuration`, `serverless.yml`/`template.yaml` (runtime, memory, timeout, concurrency), `supabase/config.toml`.
2. Per request vs per instance: clients and caches at module scope; mutable module state (shared by concurrent requests on Fluid and Workers isolates).
3. DB path: direct TCP per invocation (storm) or a pooler (Hyperdrive, RDS Proxy, Supavisor transaction mode, serverless drivers)?
4. Work after the response: un-awaited promises, `setTimeout`, loops; `waitUntil`, queue or durable workflow?
5. Durations: slowest path vs platform limit (CPU vs wall clock), upstream timeouts, streaming responses.
6. Node APIs on edge runtimes: `fs`, `child_process`, `net`, native addons, `eval`/`new Function` in dependencies.
7. Triggers: cron schedules (UTC), queue consumers, S3/SNS/SQS events that could loop back into themselves.
8. Bills: invocations, CPU/GB-s, provisioned concurrency, logs, egress, KV/DO/workflow ops; budgets and alerts?

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Global low-latency HTTP, light compute | Cloudflare Workers (V8 isolates, 128 MB, CPU-time billed) | heavy native deps -> Lambda/containers |
| Next.js on Vercel | Node.js runtime on Fluid compute (default for new projects since 2025-04-23) | Edge runtime: deprecated for standalone functions; `runtime = 'edge'` deprecated from Next.js 16.3 (verified 2026-12) |
| AWS event processing | Lambda + SQS/EventBridge, arm64, bundled with esbuild, SDK v3 clients created at init | containers for > 30 min jobs |
| Supabase projects | Edge Functions for webhooks and glue; `supabase-js` (RLS-aware) for data | heavy CPU (> 2 s CPU) -> a worker service |
| Deno Deploy | Do not start new projects: Deno Deploy sunsets in April 2027 (verified 2026-12) | migrate to Workers/other |
| DB from functions | A pooler: Hyperdrive (Workers), RDS Proxy (Lambda), Supavisor transaction mode with prepared statements off, or HTTP drivers | long-lived server: normal pool |
| Coordination/state at edge | Durable Objects (one object per entity, SQLite storage) | KV only for read-mostly config/cache |
| Background work | Queue (Cloudflare Queues, SQS) or durable workflow; `waitUntil` only for short best-effort tasks | |
| Long or multi-step jobs | Durable execution: Cloudflare Workflows, Lambda durable functions (runs up to 1 year), Vercel Workflow, Step Functions | single short job: queue |
| Secrets | Platform secrets (`wrangler secret put`, Vercel env, SSM/Secrets Manager) | never in `[vars]` or committed config |

## Rules
1. Respect the platform's two clocks: CPU time (Workers 10 ms free / 30 s default paid, Supabase 2 s) and wall time (Vercel 300 s default, Lambda up to 1,800 s, Supabase 150/400 s), because a function can be killed by either while waiting on I/O looks free.
2. Create SDK clients and config at module/init scope on Lambda and Vercel Node (reused across warm invocations), but create per-request I/O objects (sockets, streams, DB clients without a pooler binding) inside the handler on Workers, because Workers forbids I/O objects crossing requests.
3. Never let functions open raw database connections at scale without a pooler, because each instance holds its own and a traffic spike exhausts `max_connections`.
4. Do not mutate module-level state with per-request data, because Fluid compute and isolates run concurrent requests in the same instance (cross-user data leaks).
5. Finish or hand off work before returning: `await` it, `ctx.waitUntil(p)` / `waitUntil(p)` for short best-effort tasks, a queue for anything that must happen, because the runtime may freeze or kill the instance after the response.
6. Make every scheduled and event-triggered function idempotent and overlap-safe, because cron and event sources deliver at least once and runs can overlap.
7. Guard against recursive triggers (function writes to the bucket/queue/topic that triggers it), because a loop scales to your concurrency limit and bills per invocation.
8. Bound fan-out per invocation (Workers subrequests 50 free / 10,000 paid; at most 6 connections waiting for headers at once), because extra calls queue or fail.
9. Keep payloads under the platform limits (Vercel 4.5 MB request and response bodies unless streamed; Lambda 6 MB sync, 1 MB async) and send large files to object storage with signed URLs, because proxying bytes through functions fails and costs.
10. Use edge runtimes only for code that needs no Node-only APIs, native addons or dynamic code evaluation; prefer the Node runtime when unsure, because "works locally" in Node fails at deploy on edge.
11. Pin `compatibility_date` (Workers) and runtime versions, and upgrade deliberately, because behaviour changes with them (e.g. Node compat on by default from compatibility date 2026-08-04).
12. Set timeouts on every outbound call below the function's own limit and propagate deadlines, because the platform kill gives no cleanup.
13. Put budgets, concurrency caps and alerts in place before launch (reserved concurrency, spend alerts), because serverless scales your bill as fast as your traffic.

**Expert moves.**
- Decide placement by data, not users: one region next to the database beats 300 edge locations each paying a cross-ocean query.
- Count connections, not requests: instances x pool size must stay under the DB limit; poolers or HTTP drivers by default.
- Split work by guarantee: response path (await), best effort (`waitUntil`), must happen (queue), multi-step or waits (durable workflow).
- In durable workflows, every side effect and every `Date.now()`/random lives in a named, idempotent step; replays re-run everything else. Sagas on Cloudflare: per-step `rollback` handlers run in reverse order on failure.
- Fluid compute shares 1,024 file descriptors per instance across concurrent invocations: one DB/HTTP client per instance, never per request.
- Pin runtimes and compatibility dates, and invoke durable Lambdas by version or alias, never `$LATEST`, so in-flight runs replay on their own code.
- Measure cold and warm apart (p99 is the cold path) and optimise init first; Lambda bills INIT.

## Patterns
**Worker with Hyperdrive, waitUntil, cron (TypeScript).**
```ts
import { Client } from 'pg';
export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext) {
    const db = new Client({ connectionString: env.HYPERDRIVE.connectionString }); // per request; Hyperdrive pools
    await db.connect();
    try {
      const { rows } = await db.query('SELECT id, name FROM products WHERE id = $1', [new URL(req.url).searchParams.get('id')]);
      ctx.waitUntil(logView(env, rows[0]?.id));             // best effort, after the response
      return Response.json(rows[0] ?? null);
    } finally { ctx.waitUntil(db.end()); }
  },
  async scheduled(evt: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runNightly(env, evt.scheduledTime)); // idempotent per scheduledTime
  },
} satisfies ExportedHandler<Env>;
```

**Lambda handler with init-scope clients (Node, SDK v3).**
```ts
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
const ddb = new DynamoDBClient({});                   // created once per execution environment
export const handler = async (event: APIGatewayProxyEventV2) => {
  const ac = AbortSignal.timeout(2_000);              // below the function timeout
  const out = await ddb.send(new GetItemCommand({ TableName: T, Key: { pk: { S: event.pathParameters!.id! } } }), { abortSignal: ac });
  return { statusCode: 200, body: JSON.stringify(out.Item ?? null) };
};
```

**Vercel (Node, Fluid).** `import { waitUntil } from '@vercel/functions'`; `export const maxDuration = 60`; in the handler `waitUntil(trackEvent('order_created', order.id))` for best effort, a queue or workflow for must-happen work.

**Supabase Edge Function to Postgres (Deno + postgres.js).**
```ts
import postgres from 'npm:postgres';
const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 1 }); // transaction pooler: no prepared statements
Deno.serve(async (req) => Response.json(await sql`select now()`));
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Workers `Cannot perform I/O on behalf of a different request` | Socket/stream/DB client created in global scope and reused | Create per request; use Hyperdrive/bindings for pooling |
| Workers CPU time limit exceeded | Heavy JSON/crypto/regex on free 10 ms or above configured CPU | Raise `limits.cpu_ms` (paid), move work to a queue, stream |
| `too many connections` on Postgres after launch | Each function instance opens its own connection | Pooler (Hyperdrive, RDS Proxy, Supavisor 6543 transaction mode), `max: 1` per instance |
| `prepared statement "s1" already exists` | Prepared statements through a transaction-mode pooler | `prepare: false` (postgres.js), `?pgbouncer=true` (Prisma), driver equivalent |
| Vercel `FUNCTION_INVOCATION_TIMEOUT` (504) | Work above `maxDuration` | Stream, raise `maxDuration`, or move to a queue/workflow |
| Vercel 413 `FUNCTION_PAYLOAD_TOO_LARGE` | Upload through a function | Client upload to Blob/S3 with a signed URL |
| Edge build `Module not found: fs` / dynamic code error | Node-only API or `eval` in a dependency on the edge runtime | Node runtime, or a web-standard alternative |
| Data from user A in user B's response | Mutable module-level state with Fluid/isolate concurrency | Request-scoped state (`AsyncLocalStorage`, parameters) |
| Analytics/emails missing after response | Un-awaited promise after `return` | `waitUntil` or a queue |
| Lambda cold starts 1-3 s | Big bundle, SDK v2, heavy init code | esbuild bundle, SDK v3 modular clients, SnapStart (Java/.NET/Python), provisioned concurrency for steady load |
| Lambda bill up after 2025-08-01 with no traffic change | INIT phase now billed for managed-runtime ZIP functions | Smaller init, lazy imports, SnapStart, check `Init Duration` in REPORT lines |
| Bill explodes overnight | Recursive trigger (S3 put -> Lambda -> S3 put), retry storm | Separate prefixes/buckets, loop guards, reserved concurrency, budgets |
| Supabase function cannot send mail via SMTP | Ports 25 and 587 blocked | Use the mail provider's HTTPS API |
| Supabase function 504 at 150 s | Request idle timeout / wall clock | Respond early, enqueue the rest |
| KV read returns old value for a minute | KV is eventually consistent (up to 60 s+, negative lookups cached) | Durable Object or D1 for read-after-write |

## Security
Baseline in `../security/MODULE.md`. Serverless-specific:
- Least-privilege execution roles per function (no `*` on S3/Dynamo); separate roles for public and internal functions.
- Secrets via platform secret stores; `[vars]` in `wrangler.*` and `environment` blocks in IaC are plaintext in the repo.
- Lambda function URLs with auth `NONE` and unprotected previews are public: require auth or deployment protection where real data is reachable.
- Validate webhook signatures before doing work; workflow resume tokens are not authentication.
- Cross-tenant leakage through module caches: key caches by tenant and user; never cache authorised responses in shared CDN caches without `Vary`/private headers.
- Set concurrency limits so an attacker cannot run up unbounded cost (denial of wallet); rate-limit at the edge.

## Performance
- Bundle small: tree-shake, ESM, modular `@aws-sdk/client-*`, lazy-import heavy rare modules; Vercel bytecode caching in production on Node 20+.
- Place compute near data (Vercel function region, Workers Smart Placement) or cache; see Expert moves.
- Cache at the edge (Cache API, CDN headers) for public GETs; Hyperdrive caches popular reads by default.
- Lambda: memory buys CPU (1,769 MB = 1 vCPU); test 512/1024/1769 for the cost minimum; arm64 is usually cheaper.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Workers local | `npx wrangler dev` then `curl localhost:8787`; `npx wrangler deploy --dry-run --outdir dist` for bundle size | PASS/FAIL |
| Workers tests | `@cloudflare/vitest-pool-workers` (runs inside workerd) | PASS/FAIL |
| Vercel local | `npx vercel dev`; `npx vercel build` shows function sizes (`VERCEL_ANALYZE_BUILD_OUTPUT=1`) | PASS/FAIL |
| Lambda local | `sam local invoke -e event.json` / `sam build`; unit-test the handler with fixture events | needs Docker for SAM, else unit tests only |
| Supabase local | `supabase functions serve` then `curl` | needs Docker, else `NOT_RUN(unavailable)` |
| Connection storm | load test with `node "${CLAUDE_SKILL_DIR}/kit/load.mjs"`; watch DB connection count stays at the pool size | PASS/FAIL |
| Timeouts | fixture with a slow upstream -> clean error before platform kill | PASS/FAIL |
| Gate | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` | PASS/FAIL |
No prod deploys or paid load tests from the sandbox; report which checks need the platform.

## Review checklist
- [ ] Runtime chosen deliberately (Node vs edge); no Node-only APIs on edge.
- [ ] CPU/wall limits known; outbound timeouts below them; long or multi-step work in a queue or durable workflow.
- [ ] DB through a pooler or HTTP driver; prepared statements off on transaction poolers.
- [ ] No per-request data in module state; Workers I/O objects per request.
- [ ] Cron/event handlers idempotent; recursion guarded; concurrency and budgets capped; payloads within limits.
- [ ] Secrets in secret stores; least-privilege roles; previews protected.
- [ ] Platform deprecations handled (Deno Deploy sunset, Vercel edge runtime, Lambda INIT billing).

## Go deeper
- `platform-limits.md`: open for the verified limits table per platform, pricing models and cost traps, deprecations and migrations (Deno Deploy sunset, Vercel edge to Node, Lambda INIT billing).
- `edge-data-and-state.md`: open for database pooling per platform, Durable Objects design, KV/D1/R2 choice, cron and queues, request-scoped state, WebSockets at the edge.
- `durable-workflows.md`: open for Cloudflare Workflows, Lambda durable functions and Vercel Workflow: replay rules, step idempotency, limits, versioning in-flight runs, human-in-the-loop, cost traps, tests.

## Sources
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/workers/runtime-apis/nodejs/
- https://developers.cloudflare.com/kv/concepts/how-kv-works/
- https://developers.cloudflare.com/durable-objects/platform/limits/
- https://developers.cloudflare.com/hyperdrive/
- https://vercel.com/docs/functions/limitations
- https://vercel.com/docs/functions/runtimes/edge
- https://vercel.com/docs/fluid-compute
- https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html
- https://aws.amazon.com/blogs/compute/aws-lambda-standardizes-billing-for-init-phase
- https://supabase.com/docs/guides/functions/limits
- https://supabase.com/docs/guides/functions/connect-to-postgres
- https://docs.deno.com/deploy/migration_guide/
- https://developers.cloudflare.com/workflows/build/rules-of-workflows/
- https://docs.aws.amazon.com/lambda/latest/dg/durable-invoking.html
