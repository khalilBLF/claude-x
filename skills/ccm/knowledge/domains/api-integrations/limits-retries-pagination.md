# Rate limits, retries and pagination against providers

> Read when: a provider returns 429/403-rate-limited, you size workers or concurrency for an integration, write a sync job, page through a provider list, or choose retry numbers. Your own API's limits and pagination contract: `../api-design/MODULE.md`; server-side overload: `../backend/resilience-and-overload.md`.

## Read the limit, do not guess it
| Provider | Signal | Gotcha |
|---|---|---|
| GitHub REST | `x-ratelimit-limit/remaining/used/reset` (reset = UTC epoch seconds), `x-ratelimit-resource`; secondary limits answer 403 or 429 with `retry-after` | Secondary limits: 100 concurrent requests, 900 REST points/min (GET 1 point, writes 5), 80 content-creating requests/min; no header tells you how close you are. Without `retry-after` and with remaining > 0, wait at least 60 s, then back off exponentially |
| GitHub GraphQL | Point budget per query | 2,000 points/min secondary limit |
| Shopify | Leaky bucket per app and store; GraphQL bills calculated query cost | Recommended backoff 1 s; input arrays max 250 items; paginated arrays stop at 25,000 objects |
| Yalidine | Separate per-second, per-minute, per-hour and per-day quotas | The day quota is the one that hurts: a full resync at noon can block label creation until midnight |
| IETF draft | `RateLimit-Policy`, `RateLimit` (still a draft) | Parameters changed between revisions |
| Unknown provider | `X-RateLimit-Reset` | May be epoch seconds, seconds-until-reset or milliseconds: check one real response before writing the parser |

Rule of thumb for the reset value: if it is larger than 10^9 it is an epoch timestamp (seconds; larger than 10^12 means milliseconds), otherwise a delta.

## Client-side limiter
- Token bucket (or GCRA) per credential, sized at 80-90% of the published rate, plus a concurrency cap. Libraries: `p-queue` 10 (`concurrency`, `intervalCap`, `interval`), `aiolimiter` 1.3 or `pyrate-limiter` 4.6, Go `golang.org/x/time/rate` (verified 2026-12). `bottleneck` has had no release since 2019.
- More than one process: the bucket lives in Redis (atomic Lua script or a maintained Redis-backed limiter) or all calls go through one integration worker per provider.
- Adaptive pacing from headers: when `remaining < 20%`, space calls as `(reset - now) / remaining`; when `remaining == 0`, sleep until reset (cap it, then reschedule the job).
- Priority lanes: interactive user actions get their own reserved share; a backfill must not starve "create shipping label" for a customer waiting on the page.
- Concurrency sizing: needed concurrency = target rate x p50 latency (Little's law). 10 req/s at 300 ms needs ~3 in flight; 50 parallel requests only trip secondary limits.

## Retry math
- Retry: network errors before a response, 408, 429, 500, 502, 503, 504. Do not retry: 400, 401 (refresh once instead), 403 without a rate-limit marker, 404, 409, 422.
- Full jitter: `sleep = random(0, min(cap, base * 2^attempt))`, base 0.5 s, cap 30 s; take the max of that and `Retry-After`.
- 3 attempts for request paths with a 10-20 s deadline; background jobs retry through the queue with longer gaps (minutes to hours) and a dead-letter after N.
- Non-idempotent call that timed out has an unknown outcome: retry only with an idempotency key; without one, look up by your own reference before re-creating.
- Never stack retries: an SDK with built-in retries inside your retry wrapper inside a queue retry gives 3 x 3 x 5 = 45 calls. Pick one layer per concern and turn the others off (`maxRetries: 0`).
- Python: stamina 26 gives bounded, jittered retries out of the box; tenacity's bare `@retry` retries forever on any exception, so always pass `stop=` and `retry=`.
- Keep-alive races: a pooled socket the provider already closed fails the next request with `ECONNRESET`/"socket hang up" (Node), `RemoteProtocolError` (httpx) or `EOF` (Go). undici's client keep-alive is 4 s unless the server's `Keep-Alive` hint says otherwise; httpx and Go pools have their own idle expiry. Retry such errors once without delay on idempotent calls; they say nothing about the provider's health.

**Reference wrapper (TypeScript).**
```ts
const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);
export async function call(req: () => Promise<Response>, { attempts = 3, deadlineMs = 20_000 } = {}) {
  const end = Date.now() + deadlineMs;
  for (let i = 1; ; i++) {
    let res: Response | undefined;
    try { res = await req(); } catch (e) { if (i >= attempts) throw e; } // network error
    if (res && !RETRYABLE.has(res.status)) return res;
    if (i >= attempts) return res!;                    // caller maps to a typed error
    const ra = res?.headers.get('retry-after');
    const raMs = ra == null ? NaN : /^\d+$/.test(ra) ? Number(ra) * 1000 : Date.parse(ra) - Date.now();
    const wait = Number.isFinite(raMs) ? raMs : Math.random() * Math.min(30_000, 500 * 2 ** i);
    if (Date.now() + wait > end) throw new RateLimitedError(wait); // reschedule
    await new Promise(r => setTimeout(r, wait));
  }
}
```

## Timeouts
- Connect 2-5 s; read per endpoint (reports and exports get longer, or use async export APIs); one total deadline per operation that covers all attempts.
- A timeout is not a failure of the remote operation. For writes, record `unknown` and reconcile (lookup by reference) instead of assuming it did not happen.

## Pagination styles
| Style | Shape | Traps |
|---|---|---|
| Offset/page | `page=3&per_page=100` | Rows shift while you read: duplicates and gaps. Use a stable sort, upsert by id, and run a reconciliation pass |
| Link header (RFC 8288) | `Link: <...>; rel="next"` | Follow it verbatim; GitHub says never construct page URLs or parse returned URLs |
| Opaque cursor / page token | `next_cursor`, `nextPageToken` | Cursors can expire: persist the last safe checkpoint, not only the cursor |
| `has_more` + `starting_after` | Stripe-style | End only on `has_more == false`; an empty page with `has_more == true` can happen with filters |
| Keyset by id/time | `since_id`, `updated_at_min` | Ties on equal timestamps: use `(updated_at, id)` or an overlap window |

Caps: providers clamp page size silently and some stop at a total (Shopify 25,000 objects): use bulk/export endpoints or narrower time windows for large stores.

**Iterator (TypeScript, Link header).**
```ts
export async function* pages<T>(first: string, get: (u: string) => Promise<Response>) {
  for (let url: string | null = first; url; ) {
    const res = await get(url);
    if (!res.ok) throw await toProviderError(res);
    yield (await res.json()) as T[];
    url = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get('link') ?? '')?.[1] ?? null;
  }
}
```
Python `httpx`/`requests` parse Link for you (`response.links["next"]["url"]`). Go 1.23+: expose `iter.Seq2[Item, error]` from the SDK so callers `for item, err := range client.Items(ctx)`.

## Incremental sync that does not lose rows
1. Checkpoint table per (tenant, provider, resource): `last_synced_until`, `cursor`, `status`, `updated_at`.
2. Each run requests `updated_since = last_synced_until - overlap` (5-15 min, more if the provider is eventually consistent), ordered ascending.
3. Upsert by provider id with `provider_updated_at`; ignore rows older than what you hold (out-of-order pages).
4. Commit the page, then move the checkpoint to the max `updated_at` seen. Crash = replay of one page, harmless.
5. Deletes are invisible to `updated_since`: consume a deletion feed or webhook, or run a weekly full id scan and tombstone what disappeared.
6. Backfill and incremental run in separate lanes with separate limiter shares.
7. Webhooks only shorten latency; the sync job stays the source of truth.

## Polling
- Honour `x-poll-interval` (GitHub) or the provider's documented interval; use `ETag`/`If-None-Match` so unchanged polls are cheap (GitHub does not count authenticated 304s against the primary limit).
- Poll with jitter across tenants so 5,000 tenants do not hit the provider at the top of the minute.

## Observability per provider
- Metrics: request count by endpoint and status, latency p50/p95, retries, 429s, `remaining/limit` gauge, token refreshes, sync lag (`now - last_synced_until`).
- Logs: provider request id (`x-github-request-id` and similar), attempt number, wait applied. Never the token.
- Alert on sync lag and on remaining quota, not on single errors.

## Sources
- https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
- https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api
- https://shopify.dev/docs/api/usage/limits
- https://packagist.org/packages/terminaldz/laravel-yalidine (Yalidine quota periods, MIT community client)
- Registries read 2026-12-19: npm (`p-queue`, `bottleneck`), PyPI (`aiolimiter`, `pyrate-limiter`, `stamina`, `tenacity`), proxy.golang.org (`golang.org/x/time`)
