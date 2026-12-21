# Capacity, queueing and tail latency

> Read when: p99 much worse than p50, latency jumps at a certain load, "works with 10 users, dies with 200", pool or worker sizing, timeouts and retries, Node event-loop or threadpool stalls, containers throttled or OOM-killed, GC pauses, sizing instances before a launch. Verified: 2026-12-19.

The profilers and load tools are in `profilers.md` and `load-and-benchmarks.md`. This file is the arithmetic and the runtime limits that decide where latency comes from once a system is under load.

## 1. Three formulas to do before any tuning
| Formula | Use | Example |
|---|---|---|
| Little's law: in-flight = arrival rate x time in system | Size pools, workers, connection limits | 500 req/s x 0.2 s = 100 requests in flight; a pool of 20 DB connections at 40 ms per query serves at most 20 / 0.04 = 500 queries/s |
| Queue wait grows like 1 / (1 - utilization) (single-server approximation) | Pick a utilization target | 50 % busy: wait ~ 2x service time; 80 %: ~ 5x; 90 %: ~ 10x. Plan resources so the busiest component stays under about 70 % at peak |
| Fan-out tail: P(request is slow) = 1 - (1 - p)^N | Any request that calls N backends and waits for all | Each backend is slow 1 % of the time; with N = 100 the user request is slow 1 - 0.99^100 ~ 63 % of the time |

Consequences experts act on:
- Latency "cliffs" at a load level are queueing, not code: find the resource whose utilization crossed ~ 80 % (CPU, pool, threadpool, disk queue, one partition).
- Adding servers does not fix a single shared bottleneck (one DB primary, one lock, one hot key). Find it with the USE method first.
- Fan-out services must be measured at p99/p99.9 of each backend, not p50; cut N (batch, cache, precompute) before tuning backends.

## 2. Tail-latency levers, in order of cost
1. Remove the slow path: cache, precompute, smaller payload, index (see `MODULE.md#patterns`).
2. Bound queues: reject or shed load early (HTTP 503 + `Retry-After`) instead of letting a queue grow; a bounded queue keeps p99 meaningful.
3. Deadlines, not just timeouts: pass the remaining budget downstream (gRPC deadline, `AbortSignal.timeout(ms)`, context with deadline in Go) so work for an abandoned request stops.
4. Hedged requests for idempotent reads: send a second request to another replica after the first has waited longer than about its p95, use the first answer and cancel the other. Costs a few % extra load; never for writes.
5. Isolate: separate pools or bulkheads for slow and fast work (report exports must not take the connections that logins need).

## 3. Timeouts and retries that do not cause outages
- Every outbound call has a timeout shorter than the caller's own deadline. A timeout above the upstream's is dead code.
- Retry at one layer only. Three layers that each retry 3 times turn one failure into 27 calls under load.
- Exponential backoff with full jitter and a cap; retry only idempotent operations or those with an idempotency key.
- Retry budget: allow retries to add at most about 10 % extra traffic (count retries / requests per client); beyond that fail fast. Without a budget, retries amplify an overload into a full outage.
- Circuit breaker on dependencies that fail slowly; a slow failure costs more than a fast one because it holds a connection.

## 4. Pools: database, HTTP, threads
- Database pool starting point (HikariCP "About Pool Sizing"): connections = (physical cores x 2) + effective spindle count (0 when the working set is cached). Load-test around it. A small pool with a queue in front usually beats a large one: the same page reports response times dropping from about 100 ms to about 2 ms when an Oracle pool was cut from 2048 to 96.
- Total connections = pool size x instances x processes per instance. Keep it under the server limit (Postgres `max_connections` defaults to 100, some reserved for superusers). Serverless and autoscaled apps go through a pooler (PgBouncer in transaction mode, a cloud proxy) or they exhaust the server at the first scale-out.
- Deadlock-free minimum when one task holds several connections at once: threads x (connections per task - 1) + 1 (same page). Better: never hold two.
- Split pools for long jobs and short queries rather than one large pool.
- HTTP clients: reuse connections (keep-alive agent, one `httpx.AsyncClient`/`requests.Session` per process). A new TLS handshake per call adds one or more round trips.

## 5. Runtime limits that create tails
| Runtime | Limit | Symptom | Fix |
|---|---|---|---|
| Node.js | libuv worker pool has 4 threads by default (`UV_THREADPOOL_SIZE`, max 1024, set before start). It runs all async `fs`, `dns.lookup`, `crypto.pbkdf2/scrypt/randomBytes/generateKeyPair` and async zlib | Latency steps up at the 5th concurrent hash/zip/file op; DNS lookups stall behind password hashing | Raise the pool size for that workload; cache DNS or use `dns.resolve*` (network, not the pool); move heavy CPU to `worker_threads` |
| Node.js | One event loop | Every request slows while one handler runs `pbkdf2Sync`, `execSync`, `zlib.*Sync`, sync `fs`, huge `JSON.parse`, or a backtracking regex | Async variants, chunk work and yield, workers; measure with `perf_hooks.monitorEventLoopDelay()` |
| Python asyncio | One event loop per process | `time.sleep`, `requests`, sync DB drivers inside `async def` freeze all tasks | `await asyncio.sleep`, `httpx.AsyncClient`, async drivers, or `asyncio.to_thread` for blocking calls |
| Python (GIL builds) | One thread runs Python bytecode at a time | CPU-bound threads give no speedup | Processes, native extensions, or vectorized libraries |
| Go | GOMAXPROCS | Since Go 1.25 (when `go.mod` says 1.25+), the default follows the container CPU limit, rounded up, and is rechecked when the limit changes; older modules use the host core count and get throttled | Upgrade the `go` line, or set GOMAXPROCS explicitly; requests (not limits) are ignored by design |
| Go | GC | Memory near the container limit causes OOM kills or GC thrash | `GOMEMLIMIT` at about 90 % of the container memory limit, tune `GOGC` after profiling |
| JVM | Heap default is a fraction of container memory | Heap too small for a dedicated container, or GC pauses in p99 | Set `-XX:MaxRAMPercentage` (about 70-80 % for a single-process container); ZGC is generational by default since JDK 23 and the non-generational mode is gone in JDK 24 |

## 6. Containers and CPU limits
- A CPU limit is a quota per scheduling period (typically 100 ms). A process that burns its quota early (GC, many threads) is paused for the rest of the period: p99 gets +tens of ms with average CPU looking fine. Check `nr_throttled` / `throttled_usec` in the container's `cpu.stat`.
- Match thread and worker counts to the CPU limit, not to the host's core count (Gunicorn workers, Node cluster size, thread pools, Go GOMAXPROCS on old toolchains).
- Memory limit: leave headroom for non-heap memory (buffers, native, page cache for files written). Heap at 100 % of the limit means an OOM kill, not a GC.

## 7. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| p99 rises with load, CPU < 50 % | Pool wait time / pending acquires | Event-loop delay or threadpool saturation | Lock waits in the DB (`pg_stat_activity` wait events) |
| Latency sawtooth every few seconds | GC logs / pause times | CPU throttling counters | Cron or batch job on the same host |
| Fine until scale-out, then DB errors | Total connections vs `max_connections` | Pooler present? | Connection storms on deploy (stagger, min idle) |
| One slow dependency takes the whole service down | Missing timeout or timeout > caller deadline | Retries at several layers | Shared pool between slow and fast work |
| Load test good, production bad | Closed-model generator (coordinated omission) | Cache warm in test, cold in prod | Prod data size / fan-out larger than test |

## 8. Capacity plan before a launch (minimum)
1. Expected peak arrival rate (requests/s) and its burst factor (often 2-3x the hourly average for campaigns).
2. Per-request cost from a load test: CPU ms, DB queries and time, memory.
3. Little's law for pools; utilization of the busiest component at peak under ~ 70 %.
4. One open-model load test (`constant-arrival-rate`) at 1.5x expected peak; record p95/p99 and error rate.
5. A shedding plan: what returns 503 first, and which pages are cached or static if the DB is saturated.

## Sources
- Go blog, container-aware GOMAXPROCS: https://go.dev/blog/container-aware-gomaxprocs
- HikariCP wiki, About Pool Sizing: https://github.com/brettwooldridge/HikariCP/wiki/About-Pool-Sizing
- libuv thread pool: https://docs.libuv.org/en/v1.x/threadpool.html
- Node.js, Don't block the event loop: https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop
- JEP 474 (generational ZGC default): https://openjdk.org/jeps/474 ; JEP 490: https://openjdk.org/jeps/490
