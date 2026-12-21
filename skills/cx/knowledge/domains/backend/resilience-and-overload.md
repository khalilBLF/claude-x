# Resilience under load: deadlines, retry budgets, pool sizing, load shedding

> Read when: choosing timeout or retry values, sizing connection pools or worker concurrency, intermittent 502/504s behind a load balancer, a short dependency blip became a long outage, latency rises while CPU stays low, cron or cache expiry causes spikes, or designing for traffic bursts. Verified: 2026-12-19.

MODULE.md says "timeouts on everything, retry with jitter". This file gives the numbers and the order of decisions that make those rules safe instead of dangerous.

## 1. Deadlines, not just timeouts
- The edge (API gateway or first handler) sets one total deadline for the request (for example 3 s for an interactive call). Every hop gets "time left minus a margin", never a fresh fixed timeout. A fresh 5 s timeout at each of 4 hops lets a request live 20 s after the user gave up.
- Carry it: Go `context.WithTimeout` passed down; Node `AbortSignal.any([req.signal, AbortSignal.timeout(left)])`; gRPC deadlines propagate natively; Python `asyncio.timeout(left)` / `httpx` per-call timeout computed from the remaining budget.
- Stop work whose caller is gone: check the signal/context before each expensive step; a cancelled request that still runs its DB queries is pure waste during overload.
- Pick each dependency timeout from its latency distribution: choose an acceptable false-timeout rate (for example 0.1%) and use that percentile (p99.9) of the dependency's latency, plus connection setup time. Re-check after the dependency changes; a timeout below its p99 turns a small slowdown into a retry storm.

## 2. Timeouts that must be ordered
| Layer | Rule | Typical trap |
|---|---|---|
| Load balancer idle timeout vs app keep-alive | App keep-alive must be **longer** than the LB idle timeout | Node's `server.keepAliveTimeout` default is 5 s; a cloud LB idle timeout is often 60 s: the app closes a socket the LB reuses, giving random 502s. Set keepAliveTimeout above the LB value (e.g. 65 s) and `headersTimeout` above keepAliveTimeout |
| Client > server > DB | Each inner timeout shorter than the one outside it | A DB `statement_timeout` longer than the HTTP deadline keeps queries running after the 504 |
| DB server side | `statement_timeout` (per role or per transaction), `idle_in_transaction_session_timeout`, `lock_timeout` for migrations | A forgotten open transaction holds locks and blocks vacuum for hours |
| Node server | `requestTimeout` default 300 s, `headersTimeout` default min(60 s, requestTimeout) | Long uploads cut at 5 min; slowloris on proxies without header timeouts |
| Go `http.Server` | Zero means no timeout: set `ReadHeaderTimeout` at least | Default server accepts connections that never finish headers |

Exact defaults for every common client and server (undici, axios, requests/httpx/aiohttp, Go, Java, .NET, Fastify, uvicorn, gunicorn, Kestrel, HikariCP) and the LB values they must exceed: `production-defaults-and-shutdown.md`.

## 3. Retry budgets (where most cascading failures start)
- Retries multiply across layers: 5 layers × 3 attempts each = 3^5 = 243× load on the failing bottom service. Retry at exactly one layer: the one directly above the component that failed. Everything above passes the error up.
- Per request: at most 3 attempts total. Per client process: retries ≤ 10% of requests over a sliding window (a token bucket refilled by successes does this); beyond that, fail fast.
- Client-side adaptive throttling (Google SRE): track `requests` and `accepts` over ~2 minutes; reject locally with probability `max(0, (requests − K·accepts) / (requests + 1))`, K = 2. The client stops sending work the backend will reject anyway.
- Never retry: 4xx except 408/429, non-idempotent calls without an idempotency key, or errors that say "overloaded, do not retry" in your own protocol. Honour `Retry-After`.
- Jitter: full jitter (`sleep = random(0, min(cap, base·2^attempt))`) for retries. For scheduled jobs (cron on many hosts, cache TTLs), use a deterministic per-host or per-key offset so spikes are spread but reproducible.

## 4. Sizing pools and concurrency (Little's law)
In-flight work = arrival rate × time each unit is held. Use it before guessing:
- DB pool per process ≈ peak queries/s × average connection hold time (s). 400 q/s × 0.02 s = 8 connections. If hold time includes app work done inside a transaction, the pool is too small for the wrong reason: shorten the transaction.
- Database side, total across all processes: start near `(cores × 2) + effective_spindles` (HikariCP's pool-sizing guidance; SSD ≈ small spindle count). By that formula a 4-core SSD server lands near 10 active connections; far more usually adds contention, not throughput. Put a pooler (PgBouncer transaction mode) in front of many app instances.
- Deadlock-free pool when one thread holds several connections: `threads × (connections per thread − 1) + 1`. Better: never hold two.
- Worker/queue concurrency: concurrency = target throughput × p95 job duration; cap below what the downstream (DB, API rate limit) sustains.
- Symptom of an undersized or leaked pool: p99 rises, CPU is low, DB is idle, metrics show time spent waiting to acquire a connection. Always export pool wait time and pool in-use count.

## 5. Shedding load before it sheds you
- Bound every queue (HTTP accept backlog, in-process queues, job queues). An unbounded queue converts overload into memory growth and minutes of latency for requests that already timed out.
- Admission control: cap in-flight requests per instance (a concurrency limiter sized from Little's law or adaptive, Netflix concurrency-limits style); over the cap, answer 503 with `Retry-After` at once instead of queueing (a fast rejection costs almost nothing; a queued request that times out costs its full work).
- Shed by priority: health checks and paying users' critical paths last; batch, analytics and prefetch first. Mark requests with a criticality at the edge.
- Readiness probe fails when the instance is saturated so the LB stops sending more; liveness must not fail on load (restarts under load make it worse).
- Circuit breaker per dependency: open after a failure-rate threshold over a minimum request count (e.g. ≥50% of ≥20 calls in 10 s), fail fast while open, half-open with a few probe requests. Pair with a fallback (cached value, degraded response) or the breaker only changes the error message.
- Bulkheads: separate pools/semaphores per dependency so a slow payments API cannot consume the threads that serve catalogue reads.

## 6. Thundering herds
| Trigger | Fix |
|---|---|
| Many keys with the same TTL expire together | TTL + random jitter (±10-20%); stale-while-revalidate |
| One hot key expires | Single-flight (one recompute, others wait or serve stale); probabilistic early refresh |
| Cron at `0 * * * *` on every tenant | Spread by hash(tenant) over the window |
| Clients reconnect after a deploy or outage | Exponential reconnect with jitter on the client; server-side connection rate limit |
| Cold start after scale-from-zero | Minimum instances for the latency-critical service; warm pools at boot before readiness |

## 7. Symptom → first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Random 502s behind LB, no app errors | App keep-alive < LB idle timeout | Instances killed without draining (SIGTERM handling) | Proxy max request/header size |
| p99 up, CPU low | Pool acquire wait time | Outbound call latency of one dependency | Lock waits in DB (`pg_stat_activity` wait_event) |
| Short blip became long outage | Retry count per layer and retry ratio | Timeouts shorter than dependency p99 | Queue depth growth while instances restart |
| Memory climbs under load | Unbounded in-process queue or buffer | Cache without max size | Requests continuing after client cancel |
| Spikes at fixed times | Cron/TTL alignment | Batch jobs sharing the request pool | Client SDK reconnect without jitter |

## Sources
- Google SRE book, Handling Overload (retry budgets, adaptive throttling, criticality): https://sre.google/sre-book/handling-overload/
- AWS Builders' Library, Timeouts, retries and backoff with jitter: https://builder.aws.com/content/3EumjoZascWd1oZiEgL8ORlv3qE/timeouts-retries-and-backoff-with-jitter
- HikariCP, About Pool Sizing: https://github.com/brettwooldridge/HikariCP/wiki/About-Pool-Sizing
- Node.js HTTP server timeouts: https://nodejs.org/api/http.html
