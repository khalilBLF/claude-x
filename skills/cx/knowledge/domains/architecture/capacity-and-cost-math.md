# Capacity, latency and cost math (back-of-envelope that decides architecture)

> Read when: sizing pools, workers, queues or instances; "will it scale", "do we need Redis/Kafka/replicas", SLO or availability targets, latency budgets, retry storms, cache value, monthly cost of a design; before writing an ADR that claims a number.

Architecture choices are arguments about numbers. Do the arithmetic in the ADR, state each assumption, and replace
assumptions with measurements as soon as they exist. Rules of thumb below are labelled as such.

## 1. Load from users
- Average rps = daily active users x requests per user per day / 86,400.
- Peak rps = average x peak factor. Consumer apps commonly see 3-10x evening/promo peaks (rule of thumb; measure your own from access logs: max 1-minute rate / daily average).
- Write rate and read rate separately: most commerce traffic is reads (catalog), writes are orders, carts, events.
- Example (COD shop): 20,000 DAU x 30 requests = 600,000/day = 6.9 rps average; x5 peak = ~35 rps. One modest instance serves this; the design question is correctness and cost, not scale.

## 2. Little's law: concurrency = arrival rate x time in system (L = lambda x W)
| Use | Formula | Example |
|---|---|---|
| In-flight requests | rps x mean latency | 35 rps x 0.2 s = 7 concurrent |
| DB connections busy | rps x DB time per request | 35 x 0.02 s = 0.7 busy on average: a pool of 5-10 per instance is plenty |
| Workers for a queue | job rate x job duration / target utilization | 2 jobs/s x 3 s / 0.7 = 8.6 -> 9 workers |
| External API concurrency | calls/s x call latency | 10/s x 1.5 s = 15 open connections; check the provider's concurrency limit |
- A pool much bigger than L x 2 buys nothing but contention and DB memory.
- Postgres `max_connections` defaults to 100 with 3 reserved for superusers; each connection is a backend process. Budget: instances x pool size per instance + workers + cron + migrations + admin <= max_connections - reserved. Serverless functions multiply instances: use a transaction-mode pooler (PgBouncer/Supavisor) in front.

## 3. Utilization and queueing: why 90% busy means slow
For a single queue with random arrivals (M/M/1), mean response time = service time / (1 - utilization):
| Utilization | Response time vs. idle | Waiting time vs. service time |
|---|---|---|
| 50% | 2x | 1x |
| 70% | 3.3x | 2.3x |
| 80% | 5x | 4x |
| 90% | 10x | 9x |
| 95% | 20x | 19x |
- Latency-sensitive resources (CPU of web nodes, DB, a worker pool behind a user-facing step) should run at <= 60-75% at peak. Batch workers can run hotter.
- A queue whose consumers run near 100% has unbounded growth: any burst never drains. Drain time = backlog / (consume rate - produce rate); if the denominator is <= 0, it never drains.
- Alert on queue age (oldest message), not only depth: depth means nothing without the drain rate.

## 4. Tails and fan-out
- If one call is slow with probability p, a request that waits on n parallel calls is slow with probability 1 - (1 - p)^n. With p = 1% (the p99): n = 10 -> 9.6%, n = 50 -> 39.5%, n = 100 -> 63.4%. Fan-out turns rare backend tails into the common user experience.
- Mitigate: fewer hops, batch endpoints, deadlines with partial results, hedged requests for idempotent reads (send a second copy after the p95 delay), caching the slow dependency.
- Serial calls add latencies and multiply availabilities.

## 5. Availability and error budgets
| Target | Downtime per year | Per 30-day month |
|---|---|---|
| 99% | 3.65 days | 7.2 h |
| 99.5% | 1.83 days | 3.6 h |
| 99.9% | 8.76 h | 43.2 min |
| 99.95% | 4.38 h | 21.6 min |
| 99.99% | 52.56 min | 4.3 min |
- Hard serial dependencies multiply: app 99.9% x DB 99.9% x payment provider 99.9% x courier API 99.9% x SMS 99.9% = 99.5% before your own bugs. Every synchronous dependency you add lowers the ceiling; making a step async (queue + retry) removes it from the request path's product.
- Redundant parallel copies: 1 - (1 - A)^k, only if failures are independent (same region, same deploy, same config push are not independent).
- Error budget = 1 - SLO, measured as request success rate over a window. A 99.9% monthly SLO on 1M requests allows 1,000 failed requests; spend it on releases, stop risky releases when it is gone.
- Do not promise more nines than your least reliable required dependency, your deploy process and a one-person on-call can deliver.

## 6. Latency budgets and timeouts
- Start from the user-facing target (e.g. p95 800 ms for checkout) and allocate per hop; each downstream timeout must be smaller than the caller's remaining budget, or the caller gives up while work continues (wasted load).
- Propagate a deadline (absolute time) through calls and queues, not a fixed per-hop timeout.
- Set a hop's timeout from its measured p99 plus margin, not from a round number; a timeout below the p99 fails 1%+ of healthy calls.

## 7. Retry amplification
- Attempts multiply across layers: 3 layers that each try 3 times turn one user action into up to 27 calls on the bottom service exactly when it is struggling.
- Retry at one layer only, with exponential backoff and jitter, and cap retries as a fraction of traffic (retry budget, e.g. retries <= 10% of requests: rule of thumb). Details: `distributed-systems.md`.

## 8. Caching value
- Backend load = (1 - hit rate) x traffic. Hit rate 90% -> 10% of reads reach the DB; 99% -> 1%. The last points of hit rate matter most.
- Effective latency = h x t_cache + (1 - h) x (t_cache_miss_check + t_origin).
- A cache that the system cannot run without (DB cannot take full load on a cold cache) is a hard dependency: plan warm-up, TTL jitter and single-flight, or the first deploy after a flush is an outage.
- Do not cache before measuring: if the DB query is 3 ms with an index, a network cache hop may be slower.

## 9. Storage and growth
- Bytes/day = rows/day x (row bytes + index bytes per row). Postgres adds a 23-byte tuple header plus alignment per row; each index stores the key again plus a pointer. Multiply by retention.
- Example: 3,000 orders/day x ~2 KB (order + items + indexes) = ~6 MB/day = ~2.2 GB/year: no partitioning or sharding conversation needed. Event/log/analytics tables are where growth hides: estimate them separately and give them retention.
- Time-ordered append tables with deletes by age (logs, events, tracking pings) are the usual first partitioning candidates (drop a partition instead of mass DELETE).

## 10. Cost per component (monthly)
- Always-on services: price/hour x ~730 h. Count every environment (prod, staging, preview).
- Per-use costs: unit price x volume. LLM: requests/day x (input tokens x input price + output tokens x output price) x 30; take current prices from the provider's pricing page at estimate time and record the date.
- Egress and managed extras (realtime connections, log ingestion, backups, extra replicas) often exceed compute for small apps; read the free-tier limits (cold starts, connection caps, sleeping instances, expiring free databases) before building on them.
- Put the cost per business unit in the ADR: cost per order, per active user, per tenant. A design that scales cost linearly with traffic while revenue per order is fixed needs a caching or batching story.

## 11. Thresholds that change the design (rules of thumb, verify per system)
| Signal | Consider |
|---|---|
| DB CPU > ~70% at peak after query/index fixes | read replica for heavy reads, cache for hot keys |
| Request path calls a slow/flaky provider | job queue + webhook/poll, respond 202 |
| Writes contend on one row (counters, stock) | atomic conditional UPDATE, sharded counters, or a per-key queue |
| One table dominates size with time-based deletes | partition by time, retention policy |
| Fan-out > ~10 calls per request | batch API, precomputed read model |
| Connection errors with low traffic | pool math in section 2; pooler |
| Monthly bill growing faster than orders | per-component cost table; kill idle; cache/batch per-use calls |

## Symptom -> first three checks
| Symptom | Check first |
|---|---|
| p99 explodes at moderate load, p50 fine | utilization of the busiest resource (> 80%?); fan-out tail; GC or lock pauses |
| "Too many connections" | pool size x instances x workers vs. `max_connections`; leaked connections; serverless without pooler |
| Queue backlog never recovers after a burst | consume rate <= produce rate; poison message retried forever; workers blocked on one slow dependency |
| Outage when a dependency slows (not fails) | missing/too-long timeouts; retries at several layers; no bulkhead per dependency |
| SLO missed though "everything is up" | serial dependency product; partial failures (5xx from one provider) counted as success |
| Bill spike | per-use API loops (retries, polling), log volume, egress, forgotten preview environments |

## Sources
- PostgreSQL connection settings (`max_connections` 100, `superuser_reserved_connections` 3): https://www.postgresql.org/docs/current/runtime-config-connection.html
- Google SRE book, Embracing Risk (error budgets; 99.99% = 52.56 min/year): https://sre.google/sre-book/embracing-risk/
- AWS Builders' Library, Timeouts, retries and backoff with jitter: https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter
