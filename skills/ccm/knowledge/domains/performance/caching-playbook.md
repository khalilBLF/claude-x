# Caching playbook: HTTP, CDN and application caches that stay correct

> Read when: adding or debugging any cache (HTTP headers, CDN, Redis/Valkey, in-process LRU, memoization), stale or cross-user data, low hit ratio, thundering herd after a deploy or expiry, Redis memory full, choosing TTLs and invalidation. Next.js `'use cache'` and Cache Components specifics: `../frontend/react-next.md`; edge KV consistency: `../serverless-edge/edge-data-and-state.md`; timeouts and retries around caches: `../backend/resilience-and-overload.md`.

## 1. Decide with arithmetic, not hope
- Expected latency = `h * t_hit + (1 - h) * t_miss`. With `t_hit` 1 ms and `t_miss` 200 ms, h = 0.5 gives 100 ms; h = 0.95 gives 11 ms. Below about 0.6 hit ratio a cache rarely pays for its complexity and consistency risk.
- A cache only hits when the same key repeats within its TTL. Estimate first: requests per TTL window / distinct keys per window. Per-user keys with a 60 s TTL and one request per user per minute give a hit ratio near zero.
- Fix the slow thing first when it is cheap (index, N+1, payload size). A cache in front of a 2 s query hides a problem that returns on every miss, cold start and flush.
- Every cache must survive its own absence: when it is empty, down or flushed, the origin still handles the full miss load (or sheds load deliberately). Test with the cache disabled.

## 2. HTTP caching semantics (the misreadings that cause incidents)
| Directive | Real meaning | Common mistake |
|---|---|---|
| `no-cache` | may be stored, must revalidate with the origin before every reuse | used when the intent was "never store": that is `no-store` |
| `no-store` | no cache of any kind may store it | applied to static assets, killing performance |
| `private` | only the browser (private cache) may store it | forgotten on personalized HTML/JSON behind a CDN |
| `public` | shared caches may store it, even for requests with `Authorization` | added to per-user responses: one user's data served to others |
| `max-age=N` | fresh for N s from generation at the origin (minus `Age`) | assumed to count from receipt |
| `s-maxage=N` | shared caches only; overrides `max-age` there | omitted, so CDN and browser share one TTL |
| `stale-while-revalidate=N` | serve stale up to N s while revalidating in the background | expecting it to work where the CDN or browser ignores it: check your CDN docs |
| `stale-if-error=N` | reuse stale for N s on 500/502/503/504 | not set, so an origin blip becomes a full outage |
| `immutable` | never revalidate while fresh, even on reload | used on URLs without a content hash |

Defaults that work:
- Hashed build assets (`app.3f9a1c.js`): `public, max-age=31536000, immutable`.
- HTML documents: `no-cache` plus `ETag`/`Last-Modified` (cheap 304s), or at the CDN `s-maxage=60, stale-while-revalidate=600` with purge on deploy.
- Public API reads: `public, s-maxage=30..300, stale-while-revalidate=..., stale-if-error=86400`.
- Personalized responses: `private, no-cache`; secrets, tokens, health or payment data: `no-store`.
- Responses to requests with `Authorization` are not stored by shared caches unless `public`, `s-maxage` or `must-revalidate` allows it: adding `s-maxage` to an authenticated endpoint opens it to the CDN.

`Vary`: every header listed multiplies the variants. `Vary: Cookie` or `Vary: User-Agent` collapses hit ratio; `Vary: Accept-Encoding` is fine. Normalize what the CDN keys on (sorted query params, dropped tracking params like `utm_*`). Headers that change the response but are not part of the key (`X-Forwarded-Host`, `X-Original-URL`) enable cache poisoning: strip them at the edge or include them in the key.

## 3. Application cache patterns
- Cache-aside (read: get -> miss -> load -> set; write: update DB -> delete key) is the default. Delete, do not set, on write: two writers racing with "set" can leave the older value cached indefinitely.
- The delete race: reader misses, loads old row, writer commits and deletes, reader sets the old value. Mitigations, cheapest first: short TTL as the safety net (always); delete after commit, then delete again after a short delay (double delete); versioned keys (`product:42:v{row_version}`) so old values are never read; leases or a compare-and-set token on fill.
- Invalidate after the transaction commits (outbox or post-commit hook), never inside it: a rollback would leave the cache deleted or, worse, filled with uncommitted data.
- Write-through (write cache and DB together) only when reads must see writes immediately and you own every writer; write-behind (cache first, DB later) risks data loss and needs a durable queue.
- Tag or group invalidation for fan-out (all pages showing product 42): keep a tag -> keys index, or bump a namespace version (`catalog:v17:*`) and let old keys expire.
- Two layers (in-process L1 + Redis L2): L1 TTL must be short (seconds) or invalidated by pub/sub, otherwise each instance serves its own stale copy for the whole TTL.

## 4. Keys
- Include everything that changes the output: tenant, user or role, locale and currency (Arabic vs French pages), feature flag or experiment variant, API version, serialization or schema version.
- Normalize: lowercase where case-insensitive, sorted params, canonical numbers. Hash long keys; memcached keys are limited to 250 bytes and items to 1 MB by default.
- Never use unbounded user input as a key prefix without limits (memory exhaustion, key-space scans).
- Version the payload format in the key so a deploy that changes the shape never reads old-shaped values during a rolling deploy.

## 5. Stampedes, penetration, avalanches
| Problem | Shape | Fix |
|---|---|---|
| Stampede (dog-pile) | hot key expires, hundreds of requests recompute at once | single-flight per key (in-process promise map, or a Redis `SET key NX PX` lock with timeout); serve stale while one worker refreshes (soft TTL inside the value, hard TTL on the key) |
| Synchronized expiry (avalanche) | many keys set at deploy or by a batch expire together | TTL jitter of 10-20% (`ttl * (0.9 + 0.2 * random)`); warm gradually |
| Penetration | lookups for keys that do not exist always miss and hit the DB (often abuse) | cache negative results briefly (30-60 s), validate ids first, Bloom filter for large id spaces |
| Cold start after flush or deploy | origin melts with 100% misses | pre-warm top keys, rate-limit fills, keep stale-if-error, never flush everything during peak |

Probabilistic early refresh: recompute before expiry with a probability that rises as expiry nears (refresh when `now - recompute_time * beta * ln(random()) >= expiry`, beta about 1). It spreads refreshes without locks.

## 6. Memory and eviction
- In-process caches always have a max size (entries or bytes) and a TTL; an unbounded `Map` is a memory leak with good intentions.
- Redis/Valkey: set `maxmemory` explicitly (64-bit builds default to no limit) and a policy. The shipped default policy `noeviction` returns errors on writes once full: right for a data store, wrong for a cache. For a pure cache use `allkeys-lru` (Redis docs call it a good default) or `allkeys-lfu` for skewed popularity. `volatile-*` policies behave like `noeviction` when no key has a TTL. Do not mix a cache and durable data in one instance.
- Watch evictions, used memory, key count and big keys (`redis-cli --bigkeys`, `MEMORY USAGE key`); a single multi-megabyte key blocks the event loop on read and delete (`UNLINK` frees memory in the background).

## 7. What not to cache
- Authorization decisions with long TTLs (a revoked user keeps access); if you must, TTL in seconds and invalidate on role change.
- Anything with `Set-Cookie` in a shared cache.
- Results of non-idempotent operations, and money balances used for decisions (read from the source of truth inside the transaction).
- Per-request data at a layer shared across users (module-level variables in serverless or SSR code).

## 8. Measure the cache itself
Hit ratio (requests) and byte hit ratio; origin offload; latency p50/p95 split by hit and miss; evictions per second; fill errors; key cardinality; stale-served count. CDN: read `Age` and the provider's cache-status header on real responses (`curl -sI`), not the dashboard average. A cache with no hit-ratio metric is a guess.

## 9. Symptom -> first three checks
| Symptom | Checks |
|---|---|
| User sees another user's data | `Cache-Control` on that response (`public`/`s-maxage`?); key includes user/tenant; module-level variable in SSR/serverless code |
| Edits take minutes to appear | TTL vs expectation; invalidation runs after commit; L1 per-instance cache not invalidated; CDN purge on deploy |
| Hit ratio low | `Vary` headers; unnormalized query params; per-user keys; TTL shorter than reuse interval |
| Latency spikes every N minutes | synchronized expiry (add jitter); stampede on a hot key (single-flight); big key reads |
| Redis write errors "OOM command not allowed" | `maxmemory` reached under `noeviction` or `volatile-*` with keys lacking TTL; set `allkeys-lru` for cache instances |
| Origin overload right after deploy | cache key versioned by deploy (all misses); flush in the deploy script; no stale-if-error |

## Sources
- MDN Cache-Control reference: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cache-Control
- Redis key eviction: https://redis.io/docs/latest/develop/reference/eviction/
- RFC 9111 HTTP Caching (cited): https://www.rfc-editor.org/rfc/rfc9111
- Vattani, Chierichetti, Lowenstein, Optimal Probabilistic Cache Stampede Prevention (VLDB 2015, cited): https://www.vldb.org/pvldb/vol8/p886-vattani.pdf
