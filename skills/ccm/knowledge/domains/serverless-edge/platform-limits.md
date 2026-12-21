# Platform limits, pricing traps and deprecations

> Read when: choosing between Workers, Vercel Functions, Lambda, Supabase Edge Functions or Deno Deploy; a function hits a timeout, size or payload limit; a serverless bill surprises; or migrating off a deprecated runtime. All numbers verified on the vendors' docs in December 2026; re-check before quoting them to a customer. Verified: 2026-12-19.

## 1. Cloudflare Workers
| Limit | Free | Paid |
|---|---|---|
| CPU time per HTTP request | 10 ms | default 30 s, configurable up to 5 min (`limits.cpu_ms`) |
| CPU per Cron Trigger | 10 ms | 30 s default, 5 min max for intervals under 1 h; 15 min for intervals of 1 h or more |
| Wall time | no limit for HTTP requests; 15 min for Cron, Durable Object alarms, Queue consumers | same |
| Memory | 128 MB per isolate | 128 MB |
| Subrequests per invocation | 50 (1,000 to internal services) | 10,000 default (up to 10M) |
| Connections waiting for response headers at once | 6 | 6 |
| Script size | 64 MiB uncompressed | same |
| Env vars + secrets | 64 per Worker, 5 KB each | 128, 5 KB each |
| Startup (global scope) | 1 s | 1 s |
| Cron Triggers per account | 5 | 1,000 |
| Requests/day | 100,000 | unlimited |
| Incoming body | by the zone's plan: Free/Pro 100 MB, Business 200 MB, Enterprise more | same |

Node compatibility: from `compatibility_date` 2026-08-04 `nodejs_compat` (and v2) are on by default; between 2024-09-23 and 2026-08-03 add `nodejs_compat`. Natively supported modules include `crypto`, `buffer`, `net`, `fs`, `path`, `process`, `url`, `util`, `zlib`, `events`, `timers`, `http(s)`, `stream`; `dns`, `os`, `tls`, `perf_hooks` are partial; `child_process`, `vm`, `worker_threads` are non-functional stubs (import works, calls do nothing or throw `[unenv] ... is not implemented yet!`). So "it imports" does not mean "it works": run the code path in `wrangler dev`/vitest-pool-workers.

Durable Objects: SQLite-backed objects up to 10 GB each (Free accounts 5 GB total; the docs' FAQ mentions 1 GB per object on Free); soft limit about 1,000 requests/s per object (single-threaded; overloaded objects return errors); CPU 30 s per request by default, up to 5 min; SQLite key+value combined at most 8 MB; alarm handlers up to 15 min wall time. Free plan only offers SQLite-backed objects; new namespaces use SQLite.

KV: eventually consistent: visible at once in the writing location, elsewhere "up to 60 seconds or more"; negative lookups are cached too, so a new key appears as late as a changed one; default `cacheTtl` 60 s; avoid writing one key tens or hundreds of times per second.

## 2. Vercel Functions (Fluid compute)
| Limit | Hobby | Pro / Enterprise |
|---|---|---|
| Max duration (Node, Bun, Python) | 300 s default and max | 300 s default, 800 s max; 1,800 s extended (beta, per-function config, specific runtime versions) |
| Memory / CPU | 2 GB / 1 vCPU | default 2 GB / 1 vCPU, max 4 GB / 2 vCPU |
| Bundle (uncompressed) | 250 MB (Python 500 MB); "large functions" beta up to 5 GB | same |
| Request body | 4.5 MB (20 MiB beta on Node/Python/Bun with Performance memory and an env opt-in) | same |
| Response body | 4.5 MB unless streamed | same |
| File descriptors | 1,024 shared by concurrent executions in an instance | same |
| Default region | `iad1`; set the region next to your database | multi-region on Pro (up to 3) and Enterprise |
| Edge runtime | must start the response within 25 s, may stream up to 300 s; code 1 MB (Hobby) / 2 MB (Pro) / 4 MB (Enterprise) after gzip; no `fs`, no `require`, no `eval`/`new Function`/runtime WebAssembly compile | |

Billing: Active CPU (time the code computes, not I/O wait) + provisioned memory x instance time + invocations. Fluid runs many invocations in one instance concurrently (Node and Python): cheaper for I/O-bound AI and DB calls, but module-level mutable state is now shared between users. An uncaught error is logged and concurrent requests are allowed to finish before the process stops.

Find what makes a function big: set `VERCEL_ANALYZE_BUILD_OUTPUT=1` and redeploy; logs list sizes and the largest files. Puppeteer: use `puppeteer-core` + `@sparticuz/chromium` (about 1,600 MB memory recommended) or `-min` with a hosted archive.

## 3. AWS Lambda
| Limit | Value |
|---|---|
| Timeout | up to 1,800 s (30 min) (raised from the long-standing 900 s; Lambda Managed Instances async and most event source mapping invocations up to 5,400 s) |
| Memory | 128 to 10,240 MB in 1 MB steps; 1,769 MB = one vCPU |
| `/tmp` | 512 to 10,240 MB |
| ZIP package | 50 MB zipped upload (larger via S3); 250 MB unzipped including layers |
| Container image | 10 GB uncompressed |
| Payload | 6 MB sync request and response; 1 MB async; streamed responses up to 200 MB (first 6 MB uncapped, then 2 MBps) |
| Concurrency | 1,000 per Region by default (new accounts lower, raised automatically); scaling up to 1,000 execution environments every 10 s per function |
| Env vars | 4 KB total |
| Layers | 5 |

INIT billing: since 2025-08-01, the INIT phase of on-demand invocations of ZIP functions on managed runtimes is billed (it already was for custom runtimes, containers and provisioned concurrency). AWS's example: 250 ms invoke with 100 ms init goes from 251 to 351 ms billed. Watch `Init Duration` in REPORT lines; shrink bundles, move reusable setup to init (it runs once per environment), SnapStart for Java, .NET and Python, provisioned concurrency for sustained high utilisation.

Node.js runtimes ship only AWS SDK v3; `require('aws-sdk')` (v2) must be bundled and is end-of-support: migrate to modular `@aws-sdk/client-*`.

## 4. Supabase Edge Functions (Deno)
| Limit | Value |
|---|---|
| Memory | 256 MB |
| Wall clock | 150 s Free, 400 s paid |
| CPU | 2 s per request (async I/O not counted) |
| Request idle timeout | 150 s, then 504 |
| Size | 20 MB bundled with the CLI, 5 MB bundled server-side |
| Functions per project | Free 100, Pro 1,000, Team 2,000 |
| Recursion | 30 nested calls per trace per 60 s |
| Outbound | ports 25 and 587 blocked (no SMTP: use the mail provider's HTTPS API) |
| Not available | Web Worker API, Node `vm`, multithreaded native libs (e.g. `sharp`/libvips) |
| HTML | served only on custom domains; otherwise `text/html` GET responses become `text/plain` |
| Secrets | 100 per project, names cannot start with `SUPABASE_` |

## 5. Deno Deploy
Deno's docs state that Deno Deploy will be sunset in April 2027 and existing apps keep running until then (Deno announced joining Cloudflare). Do not start new projects there. Migration targets: Cloudflare Workers is closest (web-standard `fetch` handler); map Deno KV to Durable Objects/D1/KV by consistency need, `Deno.cron` to Cron Triggers, queues to Cloudflare Queues; replace `Deno.env` with bindings; test with `wrangler dev`.

## 6. Cost traps (and the guard)
| Trap | Guard |
|---|---|
| Recursive trigger (S3 put -> function -> same bucket; SQS consumer re-enqueues itself) | separate source and destination, loop counters in message attributes, reserved concurrency, budget alarms |
| Retry storms: an async invoke or queue consumer that fails retries with full cost each time | bounded retries, DLQ, idempotency, alert on error rate |
| Proxying large files or video through functions (bandwidth + duration) | signed URLs to object storage/Blob/R2 |
| Waiting on slow upstreams on wall-time billed platforms (Lambda GB-s) | timeouts, async patterns, platforms that bill CPU only for I/O-heavy work |
| Provisioned concurrency / always-warm left on in dev and preview | IaC per stage; turn off outside prod |
| Logs: verbose JSON per request at high volume | sample, set retention, avoid logging payloads |
| Fan-out per request (N API calls per page view) | cache at the edge, batch, KV/Hyperdrive caching |
| Durable Objects kept awake by open WebSockets | WebSocket Hibernation API |
| Cron that scans the whole DB every minute | incremental cursors, right schedule, idempotent batches |
| Unbounded public endpoints (denial of wallet) | rate limits/WAF at the edge, auth, per-key quotas |

## 7. Choosing quickly
- Needs native binaries, > 4 GB memory, or > 30 min: containers (Cloud Run, Fargate, Fly, Render) or Lambda containers within limits.
- Global read-heavy API with small compute: Workers + cache + Hyperdrive/D1.
- Next.js app on Vercel: Node runtime functions; put the DB region next to the function region.
- AWS-native event pipelines: Lambda + SQS/EventBridge + Step Functions.
- Supabase-centric app: Edge Functions for glue and webhooks; heavy jobs elsewhere.

## Sources
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/workers/runtime-apis/nodejs/
- https://developers.cloudflare.com/durable-objects/platform/limits/
- https://developers.cloudflare.com/kv/concepts/how-kv-works/
- https://vercel.com/docs/functions/limitations
- https://vercel.com/docs/functions/runtimes/edge
- https://vercel.com/docs/fluid-compute
- https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html
- https://aws.amazon.com/blogs/compute/aws-lambda-standardizes-billing-for-init-phase
- https://supabase.com/docs/guides/functions/limits
- https://docs.deno.com/deploy/migration_guide/
