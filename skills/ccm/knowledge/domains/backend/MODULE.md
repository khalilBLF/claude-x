# Backend services

> Load when: server code: HTTP handlers, services, workers, queues, cron, webhooks, auth integration, config, logging, graceful shutdown; Node (Express/Fastify/Hono), Python (FastAPI/Django), Go, Java/Spring, .NET; files like `server.ts`, `main.py`, `main.go`, `Program.cs`, `*Application.java`, `routes/`, `workers/`. Skip when: only API contract (`../api-design/MODULE.md`), only schema/queries (`../databases/MODULE.md`), only calling a third-party API (`../api-integrations/MODULE.md`). Verified: 2026-12-21.

## Inspect first
- `node "${CLAUDE_SKILL_DIR}/kit/stack.mjs"`, then the runtime: `node -v`, `python -V`, `go version`, `java -version`, `dotnet --info`. Installed versions beat memory.
- Entrypoint: middleware order, error handler, body limits, CORS, proxy trust.
- Config: `.env.example`, settings module, boot-time validation. Never print real `.env` values.
- Every outbound client (HTTP, DB pool, Redis, SDKs): which timeouts and pool sizes are set, and which defaults apply (`production-defaults-and-shutdown.md` §1).
- What fronts the app (ALB, Cloud LB, nginx, platform router) and its idle timeout vs the app's keep-alive; the container `CMD` form; SIGTERM handling and grace period.
- Background work: workers, cron, queue library, lease/visibility, retry policy.
- Observability: logger, request id, OpenTelemetry, liveness vs readiness endpoints.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Node runtime | Node 26 LTS (26.15, 2026-12); 24 and 22 in maintenance; 20 EOL. From 27 (Apr 2027) one major a year, all LTS | Host pins an older LTS |
| Node HTTP | Fastify 5.12 (schemas, speed) or Hono 5.0 (multi-runtime, ESM only, Node 22.12+) | Existing Express app: Express 5.3 |
| Python API | FastAPI 0.168 + Pydantic 2.14 + SQLAlchemy 2.1 + uvicorn 0.58 (Python 3.11+) | Admin/CRUD-heavy, auth, forms: Django 6.1 (Python 3.12+) |
| Go | Go 1.27, `net/http` ServeMux method patterns, `log/slog`, pgx | Heavy middleware needs: chi-class router |
| JVM | Spring Boot 4.2 (GA; Java 17-27, Framework 7.1) on the latest LTS JDK | Existing Boot 3: upgrade as its own project |
| .NET | .NET 10 LTS for long-lived services; .NET 11 is STS (GA 2026-11-10, 2 years) | Need 11-only features (OpenAPI 3.2 default, async validation, C# 15) |
| Validation | Zod 4 / Pydantic 2 / framework binder, at the edge, into typed DTOs | |
| Jobs | Postgres-backed queue (`FOR UPDATE SKIP LOCKED`) when Postgres already exists; BullMQ 6 (Redis) or Celery 5.7 when Redis is already run | High fan-out streaming: a real broker (`../distributed-messaging/MODULE.md`) |
| Logging / telemetry | JSON logs (pino 10, structlog, slog) with request id; OpenTelemetry traces + RED metrics | Tiny app: logs + uptime |
| Money / time | Integer minor units or exact Decimal; UTC `timestamptz` | |
Versions read 2026-12-21 (npm, PyPI, nodejs.org, spring.io, Microsoft).

## Rules
1. Every outbound call has a connect timeout and a total deadline derived from the request's remaining budget. Never trust client defaults: Node `fetch`, axios, `requests`, Go `http.Client{}`, Java `HttpClient` have no total deadline.
2. Bound every resource: body size (Go and uvicorn have no body limit), upload size, pool size, queue concurrency, page size, in-memory caches (max entries + TTL).
3. App keep-alive idle timeout > the proxy/LB idle timeout (ALB 60 s, Google Cloud ALB 600 s). Node (5 s), uvicorn (5 s) and gunicorn (2 s) defaults are all below: random 502s.
4. Never hold a DB transaction or row lock across a network call (payment API, email, S3). Commit, then call; or call first and record.
5. Do not dual-write. State change + message go through a transactional outbox in the same transaction; a relay publishes it.
6. Assume at-least-once everywhere: job, webhook and retried request handlers are idempotent (unique key + upsert, or a processed-ids table).
7. Retry only transient failures (timeouts, resets, 429, 502/503/504) at one layer, ≤ 3 attempts, full jitter, inside the overall deadline, honouring `Retry-After`. Never retry a non-idempotent call without an idempotency key.
8. Identity and tenant come from the authenticated principal, never body/query; every tenant query is scoped (or enforced by RLS); authorize at object level in the service layer.
9. Validate config at boot with a schema; refuse to start on missing security-critical values. One module reads env.
10. Map errors to a stable contract (problem details, `../api-design/MODULE.md`); log the cause with request id; never return stack traces, SQL, or internal hosts.
11. Shutdown: exec-form `CMD` so SIGTERM reaches the app; fail readiness, drain in-flight work within a budget below the grace period, release job leases, close pools, hard-exit timer as backstop. Liveness never checks dependencies.
12. Never block the event loop: no sync crypto/fs/CPU loops in Node handlers; no sync drivers, `requests` or `httpx.get` inside FastAPI `async def` (use `def` endpoints or async clients).
13. Payment webhooks: signature on the raw body, dedupe by event id, 2xx fast, process async, fetch authoritative state before granting value.
14. Log no secrets, tokens, card data, or full bodies; redact by an allowlist of fields.

**Expert moves**:
- One deadline from the edge; each hop gets "time left minus margin", never a fresh fixed timeout (`resilience-and-overload.md`).
- Size pools with Little's law (rate × hold time): 400 q/s × 20 ms = 8 connections; total across replicas near the DB's `cores × 2`, behind a pooler.
- Fail pool starvation fast: acquire timeout 2-5 s (HikariCP ships 30 s); export acquire-wait time.
- Go: raise `MaxIdleConnsPerHost` (default 2) to peak per-host concurrency or every burst reopens TLS connections.
- Every state change is a guarded conditional write (`... WHERE status = 'pending'`) with a row-count check.
- Limits keyed by account/tenant and cost unit, not only IP; spend caps reserve before the call (`rate-limits-and-quotas.md`).
- Prove idempotency with duplicate-delivery and kill-mid-job tests; prove shutdown with SIGTERM under load (count non-2xx).
- Kubernetes: `preStop` `sleep` 5-10 s (stable 1.34) because endpoint removal races SIGTERM; grace (30 s default) > sleep + p99 drain.

## Patterns
**Request lifecycle**: size-limit -> authenticate -> parse/validate -> authorize object + tenant -> idempotency check -> transaction (state + outbox) -> response -> structured log/metrics. Untrusted input never reaches a privileged effect first.

**Transactional outbox**
```sql
BEGIN;
UPDATE orders SET status = 'paid' WHERE id = $1 AND status = 'pending';
INSERT INTO outbox (id, topic, payload) VALUES (gen_random_uuid(), 'order.paid', $2);
COMMIT;
-- relay: SELECT ... FROM outbox WHERE sent_at IS NULL
--        ORDER BY created_at LIMIT 100 FOR UPDATE SKIP LOCKED; publish; mark sent_at
```
Consumers dedupe on outbox `id`. 0 rows from the guarded UPDATE: another actor moved the state; insert no event.

**Idempotency key storage** (contract in `../api-design/MODULE.md`)
```sql
CREATE TABLE idempotency_keys (
  tenant_id uuid NOT NULL, key text NOT NULL,
  request_hash text NOT NULL, status text NOT NULL,      -- 'in_progress' | 'done'
  response_code int, response_body jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, key));
```
Insert `in_progress` first (conflict: same hash and done -> replay stored response; in_progress -> 409; different hash -> 422). Store the response in the same transaction as the work where possible. Expire after a window (Stripe keeps keys at least 24 h).

**Outbound call with deadline**
- Node: `fetch(url, { signal: AbortSignal.any([req.signal, AbortSignal.timeout(left)]) })`; axios: `timeout` + `maxContentLength`.
- Python: one `httpx.AsyncClient(timeout=httpx.Timeout(5.0, connect=2.0))` per process (lifespan-managed).
- Go: shared `&http.Client{Timeout: 5 * time.Second, Transport: t}` with `t.MaxIdleConnsPerHost` set, plus `ctx` deadlines.
- Java: `HttpClient.newBuilder().connectTimeout(...)` + per-request `.timeout(...)`; .NET: `IHttpClientFactory` typed clients.

**Cache-aside**: key includes tenant and version; TTL ± 10-20% jitter; single-flight on hot misses; invalidate on write; never share authorization decisions across users.

**Job design**: payload carries ids, not objects; handler re-reads current state; idempotent; lease/visibility timeout > p99 run time; DLQ after N attempts with the error stored; alert on queue age, not only depth.

**Recent changes (old -> new)**: Node 26 (`Temporal` on, `res.writeHeader()` removed, undici 8, addons rebuild); Express 5 path syntax (`/*splat`, `{:x}`) and async errors; Hono 5 (ESM only, signed-cookie format change forces re-login); Go 1.27 json v2 strictness (`GOEXPERIMENT=nojsonv2` temporary) and `Response.Body.Close` draining; Django 6.0 Tasks ship no worker; SQLAlchemy 2.1 needs `sqlalchemy[asyncio]`. Details and fixes: `runtimes.md`.

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| Random 502s behind LB, app logs clean | App keep-alive (Node/uvicorn 5 s, gunicorn 2 s) < LB idle (60 s / 600 s) | Raise app keep-alive above LB idle (e.g. 65 s for ALB) |
| Latency climbs then everything times out | No outbound deadline; pool exhausted by one slow dependency | Deadlines + pool limits + bulkhead + breaker |
| 502/503 burst on every deploy | Shell-form `CMD` (no SIGTERM), no readiness flip, no preStop delay | Exec form/init, readiness fails first, preStop sleep, drain budget |
| Duplicate orders/charges | Client or job retry without idempotency | Idempotency key + unique constraint; idempotent handler |
| Event sent but row missing (or reverse) | Dual write across DB and broker | Transactional outbox |
| FastAPI throughput collapses under load | Blocking call inside `async def` | `def` endpoint (threadpool) or async driver/client |
| Webhook signature always invalid | Body parsed/re-serialized before HMAC | Verify on raw bytes; framework raw-body option |
| Jobs run twice / lost | Lease shorter than job; ack before work; worker killed | Lease > p99, ack after commit, idempotent handler, DLQ |
| "too many connections" after scale-out | Pool per invocation/replica; Go `MaxOpenConns` 0; Django persistent conns under ASGI | Bounded pools, pooler, Django native pool (`../databases/MODULE.md`) |
| OOM on upload or large JSON | No body cap (Go `io.ReadAll(r.Body)`, uvicorn) | `http.MaxBytesReader` / proxy limit; stream instead of buffering |
| Off-by-hours dates | Naive datetimes / server TZ | UTC `timestamptz`; convert at the edge (Algiers: UTC+1, no DST) |
| Memory grows until OOM | Unbounded cache, listener or goroutine leak | Bounded LRU; Go `/debug/pprof/goroutineleak` (GA 1.27, never public) |

## Security
- SSRF on any user-influenced URL (webhook targets, image fetch, import-by-URL): scheme allowlist, resolve then block private/link-local/metadata ranges, re-check after redirects, egress proxy. Spring Boot 4.1+ `InetAddressFilter` for HTTP clients.
- Mass assignment: validated DTOs mapped to explicit fields; never pass or spread `req.body` into a write.
- IDOR / tenant bleed: object + tenant check per query; tests with two tenants.
- Client IP: trust only your proxies (Express `trust proxy` hop count/CIDR, uvicorn `--forwarded-allow-ips`); a spoofed `X-Forwarded-For` otherwise resets every IP limit.
- AuthN: argon2id/bcrypt; short-lived access tokens; validate JWT `alg`, `iss`, `aud`, `exp`; rotate refresh tokens; rate-limit login and OTP (`../auth-identity/MODULE.md`).
- Uploads: size limit, content sniffing, random names, object storage, scan if user-shared.
- Never Flask/Werkzeug `debug=True` or public pprof/actuator endpoints in production. Static scan: `preflight.mjs`; general: `../security/MODULE.md`.

## Performance
Measure first: `load.mjs` (p95/p99/RPS); profile (`node --cpu-prof`, `py-spy record`, `go tool pprof`, `dotnet-trace`, async-profiler). Order of wins: (1) DB: N+1, missing index, over-fetching (`../databases/MODULE.md`); (2) connection reuse (keep-alive, per-host idle pools, pooled DB clients); (3) move slow side effects to jobs; (4) cache hot reads with stampede protection; (5) compress and paginate large responses; (6) only then horizontal scale. "p99 up, CPU low" is almost always pool wait or one slow dependency, not compute.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Types, lint, unit tests, build | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` | PASS / FAIL; empty suite = NOT_RUN(empty) |
| App boots and routes answer | `node .../kit/smoke.mjs --routes /api/health,/api/x=401` | FAIL on 5xx or server errors |
| Contract, auth, fuzz | `node .../kit/api.mjs` (OpenAPI spec) | FAIL on schema mismatch, anonymous 2xx, 5xx on hostile input |
| Load budgets | `node .../kit/load.mjs --p95 800 --errors 1` | FAIL over budget |
| Domain probes | `node .../kit/probe.mjs --domain backend` | Leads to read (timeouts, body caps, mass assignment, tenant source) |
| Static risk, migrations | `node .../kit/preflight.mjs`; `node .../kit/dbcheck.mjs` | WARN/FAIL to triage; FAIL on destructive changes |
Integration tests need a real DB: use a local Postgres/SQLite if present, else report NOT_RUN(unavailable) and keep fakes at adapter boundaries. Shutdown check: SIGTERM during a slow request; it must complete and the process exit 0 within budget.

## Review checklist
- [ ] Every new outbound call has connect + total deadline and bounded, jittered retries at one layer.
- [ ] Body, page, queue and cache sizes bounded; keep-alive above the LB idle timeout.
- [ ] No network call inside a DB transaction; state + event via outbox.
- [ ] Handlers/jobs idempotent; duplicate-delivery and kill-mid-job tests exist.
- [ ] Tenant and object authorization in the service/query layer; tenant never from body/query.
- [ ] Input validated into typed DTOs; unknown fields rejected on writes.
- [ ] Stable error codes, no stack/SQL leaks, request id logged; config validated at boot; proxy trust explicit.
- [ ] SIGTERM reaches the app; readiness flips first; drain fits the grace period.
- [ ] Event loop not blocked; new dependencies pinned, license and CVE checked.

## Go deeper
- `production-defaults-and-shutdown.md`: open for the default timeouts, body limits and pool sizes of each client and server (Node/undici, axios, requests/httpx/aiohttp, Go, Java, .NET, Fastify, uvicorn, gunicorn, Django, Kestrel, HikariCP), the LB keep-alive chain, and a Kubernetes-safe shutdown sequence.
- `runtimes.md`: open for runtime setup and upgrade traps (Node 26 and its new release model, Express/Fastify/Hono 5, FastAPI/Django, Go 1.27, Spring Boot 4.2, .NET 10/11).
- `resilience-and-overload.md`: open for deadline propagation, retry budgets, pool sizing math, load shedding, circuit breakers, thundering herds.
- `rate-limits-and-quotas.md`: open for login/OTP/AI/upload limits, algorithm and store choice, proxy/IPv6/NAT keys, quotas and spend caps, tenant fairness.
- Siblings: `api-design`, `api-integrations`, `databases`, `distributed-messaging` (queues, DLQ), `auth-identity`, `observability-sre`, `security`, `architecture`; `../../stacks/python.md`.

## Sources
- Node.js 26.0.0 release: https://nodejs.org/en/blog/release/v26.0.0 ; HTTP docs: https://nodejs.org/api/http.html
- Go 1.27 release notes: https://go.dev/doc/go1.27
- Announcing .NET 11: https://devblogs.microsoft.com/dotnet/?p=61205
- Spring Boot 4.2 system requirements: https://docs.spring.io/spring-boot/4.2/system-requirements.html
- AWS ALB attributes (idle timeout, 502 note): https://docs.aws.amazon.com/elasticloadbalancing/latest/application/edit-load-balancer-attributes.html
- Stripe idempotent requests: https://docs.stripe.com/api/idempotent_requests
- Standard Webhooks spec (Apache-2.0, ideas adapted): https://github.com/standard-webhooks/standard-webhooks
- Runtime-specific sources (Express, Hono, Django, SQLAlchemy, Go 1.26): `runtimes.md`; default values: `production-defaults-and-shutdown.md`.
