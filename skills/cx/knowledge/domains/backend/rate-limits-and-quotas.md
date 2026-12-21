# Rate limits, quotas and tenant fairness

> Read when: adding limits to login, OTP/SMS, signup, password reset, AI, upload or export endpoints; picking a limiting algorithm or store; limits behave oddly behind a proxy, CDN or carrier NAT; several instances share one limit; a plan needs monthly quotas or spend caps; one tenant's burst slows everyone ("noisy neighbour"). Client-side handling of 429 lives in `../api-integrations/MODULE.md`; header contract in `../api-design/MODULE.md`. Verified: 2026-12-19 (express-rate-limit configuration reference, nginx `limit_req` docs, Redis `EXPIRE` docs).

## 1. Decide what is protected; it picks the key and the unit
| Threat | Key (combine, never one alone) | Unit counted | Note |
|---|---|---|---|
| Credential stuffing on login | normalized account id + client IP (or IPv6 /56) | failed attempts | Count failures only; success resets the account counter. Same generic error either way |
| OTP / SMS pumping (toll fraud) | destination number, account, IP, destination country | messages sent | Add a global daily spend cap; block premium-rate prefixes and countries you do not serve |
| Signup / reset abuse | IP, email domain, device id if any | creations | Velocity limits plus a challenge only where justified |
| Scraping, API abuse | API key or tenant | requests | Publish the limit per plan |
| Expensive work (LLM, export, render) | tenant + user | cost: tokens, CPU-seconds, rows | Requests are the wrong unit: one call can cost 1000x another |
| Overload protection | none (global) | in-flight requests | A concurrency cap, not a rate (`resilience-and-overload.md`) |

Expert default: a cheap per-IP leaky bucket at the edge, plus per-account/per-tenant limits in the app, plus cost budgets for anything that spends money. IP-only limits fail twice: attackers rotate IPs, and carrier-grade NAT puts thousands of real mobile users (common on Algerian and other mobile networks) behind one IPv4 address.

## 2. Algorithms: choose by behaviour at the edges
| Algorithm | State per key | Allows bursts? | Weak spot | Use for |
|---|---|---|---|---|
| Fixed window counter | 1 counter + TTL | Up to 2x the limit across a window boundary | Boundary burst | Daily/monthly quotas, coarse limits |
| Sliding window log | every timestamp | Exact | Memory grows with the limit | Small limits that must be exact (OTP: 3 per 10 min) |
| Sliding window counter | 2 counters | ~smooth (weights the previous window) | Approximate | General API limits |
| Token bucket / GCRA | tokens + last refill (GCRA: one timestamp) | Yes, up to bucket size, at a sustained rate | Burst size must be chosen | Per-key API limits with burst tolerance |
| Leaky bucket (nginx `limit_req`) | queue position | Smooths; `burst` queues, `nodelay` serves the burst at once | Added latency if delayed | Edge protection per IP |
| Concurrency limiter (semaphore) | in-flight count | n/a | Needs reliable release (lease/TTL) | Slow dependencies, AI calls, exports |

nginx facts worth knowing: `limit_req_zone $binary_remote_addr zone=api:10m rate=10r/s;` then `limit_req zone=api burst=20 nodelay;`. Rates are `r/s` or `r/m`; without `burst` any excess is rejected; rejected requests get **503 by default**: set `limit_req_status 429;`.

## 3. Implementation correctness (where most limiters are wrong)
- **One shared store across instances.** express-rate-limit uses an in-memory store by default: N instances multiply the limit by N and every deploy resets it. Use Redis/Valkey, the database, or the edge platform's limiter.
- **Atomic counting.** `INCR` then `EXPIRE` as two calls leaves a key without TTL if the process dies in between: the user is blocked forever. Use a Lua script, `SET k 0 EX <w> NX` then `INCR`, or `INCR` followed by `EXPIRE k <w> NX` (expiry only if none; Redis 7.0+, Valkey too). Take time from Redis (`TIME` in the script), not from N app clocks.
- **Read-then-check races.** `GET`, compare, then `INCR` lets parallel requests all pass. Increment first and compare the returned value, or do both in one script.
- **Client IP behind proxies.** Trust exactly the proxies you run (Express `app.set('trust proxy', <hop count or CIDR list>)`, never `true` on a public edge), or the CDN's verified client-IP header. Otherwise `X-Forwarded-For: 1.2.3.4` resets every limit (see `../bug-bounty-appsec/MODULE.md` probe `trust-proxy-any-hop`).
- **IPv6.** Key by prefix, not full address: one host gets a /64 or larger. express-rate-limit's `ipKeyGenerator` applies `ipv6Subnet`, default 56; a custom `keyGenerator` that returns raw `req.ip` silently drops that protection.
- **Normalize keys.** Lowercase and trim emails, strip `+tag` only if your product treats them as the same account, E.164 phone numbers. Otherwise `A@x.com` and `a@x.com ` are two buckets.
- **Fail mode is a decision.** Store down: login, OTP, spend caps fail closed (or fall back to a strict local limiter); read APIs fail open with a local backstop. Log and alert either way.
- **Return a usable answer.** 429 with `Retry-After` (seconds); optional `RateLimit`/`RateLimit-Policy` draft fields (express-rate-limit `standardHeaders: 'draft-6' | 'draft-7' | 'draft-8'`). Do not reveal whether an account exists through different limit behaviour.
- **Multiple windows** (10/min and 1000/day) are separate limiters; check the cheapest first.

## 4. Quotas, plans and spend caps
- Rate limits are ephemeral; **quotas are billing data**. Monthly quotas live in the database as a usage ledger (append rows, sum per period), with Redis only as a cache. A Redis flush must not reset a customer's month.
- **Reserve then settle** for variable-cost work: before an LLM call reserve the maximum (`max_tokens` x price), call, then settle the actual usage and release the rest. Prevents concurrent requests from overspending a remaining balance. Same for SMS batches and exports.
- Hard cap plus soft thresholds: notify at 80% and 100%, block or degrade (smaller model, queued export) at the cap. Make the cap per tenant and global (protects your own bill from a compromised key).
- Count on the server after authentication; a quota keyed by a client-supplied tenant id is a bypass.

## 5. Fairness between tenants
- FIFO queues let one tenant's 50,000-job import delay everyone. Options in order of effort: per-tenant concurrency cap on workers (at most k jobs per tenant in flight); round-robin dequeue across tenants (one queue per tenant or a `tenant_id` rotation in the claim query); a dedicated queue/worker pool for the largest tenants.
- Apply limits by tenant and by user inside the tenant, so one script inside a big customer does not lock out its colleagues.
- Expose usage to tenants (headers or a usage endpoint); invisible limits generate support tickets.

## 6. Tests that prove a limiter
- Unit-test the algorithm with an injected clock: exactly `limit` pass, `limit+1` fails, the window rolls over at the right instant.
- Concurrency test: fire `limit x 3` requests in parallel against a real Redis; assert exactly `limit` succeed (catches non-atomic code).
- Spoof test: send `X-Forwarded-For` from an untrusted hop; the key must not change.
- Restart test: restart the app mid-window; the count survives (shared store).

## 7. Symptom -> first three checks
| Symptom | Check first |
|---|---|
| Limit never triggers in production | Memory store with N instances? Key from spoofable `X-Forwarded-For`? Limiter mounted after the route? |
| Whole office/carrier locked out | IP-only key behind NAT; IPv6 not prefix-keyed; limit counts successes instead of failures |
| Some users blocked forever | Counter key without TTL (non-atomic `INCR`/`EXPIRE`); clock skew between instances |
| 503s from nginx under bursts | `limit_req` without `burst` or `limit_req_status 429` |
| Monthly usage reset unexpectedly | Quota kept only in Redis with eviction or a flush |
| AI bill spike from one key | No cost unit, no per-tenant and global spend cap, no reserve-then-settle |

## Sources
- express-rate-limit configuration (store, `ipv6Subnet`, `standardHeaders`): https://express-rate-limit.mintlify.app/reference/configuration
- nginx `ngx_http_limit_req_module`: https://nginx.org/en/docs/http/ngx_http_limit_req_module.html
- Redis `EXPIRE` options (NX/XX/GT/LT): https://redis.io/docs/latest/commands/expire/
