# API integrations and SDKs

> Load when: code calls someone else's API or wraps it in an SDK: provider clients (GitHub, Google, Shopify, Chargily, Yalidine, ZR Express), OAuth client token refresh, 429/`Retry-After`, paginating or syncing provider data, consuming provider webhooks, pinning provider API versions, OpenAPI client codegen, cassettes (vcrpy, Polly.JS, nock), sandbox vs live; dirs `integrations/`, `clients/`, `sdk/`, `cassettes/`. Skip when: designing your own API (`../api-design/MODULE.md`), server internals (`../backend/MODULE.md`), money flows (`../payments-commerce/MODULE.md`), user login (`../auth-identity/MODULE.md`), chat/SMS/push channels (`../messaging-notifications/MODULE.md`). Verified: 2026-12-21.

## Inspect first
1. Inventory provider hosts (`grep -rnE "https://api\.|baseURL|base_url" src`) and SDKs in the lockfile: one adapter per provider?
2. Per provider: auth, pinned version, limits, pagination, sandbox host, webhook signature: the provider sheet (Patterns).
3. HTTP client: shared or per call, timeouts, retry middleware (axios-retry, tenacity, stamina, `p-retry`) and whether it retries POST.
4. Tokens: storage and encryption, who refreshes, can two workers refresh at once, handling of `invalid_grant`.
5. Sync jobs: checkpoints stored? overlap window? reconciliation besides webhooks?
6. Tests: mock layer, cassettes scrubbed?, any test hitting live.
7. Algeria providers (Chargily, Yalidine, ZR Express): read `../../dz.md` and `dz-providers.md` first.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Structure | One adapter per provider behind your interface | Throwaway script |
| HTTP (TS) | `fetch`/undici 8 with `AbortSignal.timeout`, or ky 2 (verified 2026-12) | Official SDK when it is maintained and pins a version |
| HTTP (Py) | One `httpx.Client`/`AsyncClient` 0.29 per process, `Timeout(10, connect=3)` (verified 2026-12) | `requests` in legacy code, with explicit timeouts |
| Retries (Py) | stamina 26.2 (tenacity 9.2 with bounded defaults) (verified 2026-12) | tenacity with explicit `stop=`/`wait=` |
| Retry policy | Max 3 attempts, full jitter, 0.5 s base, 30 s cap, total deadline | Background sync: more attempts via the job queue |
| OAuth client (TS) | `openid-client` 6.9 / `oauth4webapi` 3.8 (verified 2026-12) | Provider SDK that owns refresh |
| OAuth client (Py) | Authlib 1.9 with an `update_token` callback (verified 2026-12) | |
| Codegen (TS) | `openapi-typescript` 7.13 + `openapi-fetch` 0.17 (types only, tiny runtime); `@hey-api/openapi-ts` 0.99 pinned exactly (pre-1.0) (verified 2026-12) | orval 8 for TanStack Query hooks; Kiota for multi-language |
| Codegen (Py) | `openapi-python-client` 0.30 (verified 2026-12) | Hand-written client under ~10 endpoints |
| Tests | Network-layer mocks (MSW 3, nock 15, respx 0.23, `httptest`) + scrubbed cassettes (vcrpy 10 + pytest-recording 0.15; JS: nock back; Polly.JS has had no release since 2023-07) | Hand-written fixtures when no sandbox exists |
| Version pin | Explicit everywhere: GitHub `X-GitHub-Api-Version: 2026-03-10`; Shopify latest stable `2026-10` (quarterly, ≥ 12 months support; 2025-10 already unsupported) | |

## Rules
1. Every call has a connect timeout and a total deadline, because a provider stall otherwise eats your workers.
2. Retry only transient failures (network errors, 408, 429, 500, 502, 503, 504) and only idempotent operations or ones carrying an idempotency key, because a retried POST creates the thing twice.
3. On 429/503 honour `Retry-After` (seconds or HTTP-date, RFC 9110 §10.2.3) and reset headers; if the wait exceeds your deadline, fail fast with a typed error and reschedule, because blocking 60 s is worse than a clean retry later.
4. Throttle yourself below the published limit with one limiter per credential, shared across processes (Redis) when you run more than one worker, because N workers each "respecting" the limit exceed it N times.
5. Refresh tokens single-flight (one refresh per credential at a time, others await it) and before expiry with skew (60 s or 10% of lifetime), because parallel refreshes with rotation revoke each other.
6. Persist a rotated refresh token atomically before using the new access token, because a crash in between loses the only valid refresh token and forces the user to reconnect.
7. Follow the provider's pagination token or `Link: rel="next"` exactly; never build the next URL or assume page size, because providers cap, change or ignore `per_page`.
8. Pin the API version explicitly and log the version the provider says it served (`X-Shopify-API-Version`), because defaults move: GitHub without the header serves `2022-11-28` (supported until 2028-03-10, then 410); Shopify silently falls forward to the oldest supported version.
9. Parse as a tolerant reader: validate fields you use, ignore unknown ones, map unknown enums to `unknown`, because providers add fields and states without a version bump.
10. Treat provider webhooks as hints: verify, dedupe by delivery id, enqueue, 2xx fast (GitHub 10 s; Shopify 5 s, then 8 retries over 4 h and the subscription is removed), re-fetch the object; run a reconciliation poll and re-register subscriptions on deploy, because deliveries and subscriptions get lost.
11. One sandbox/live switch sets base URL and credentials together; refuse to boot on a mismatched pair, because a test key on a live URL fails in confusing ways.
12. Never put access tokens in URLs or logs; send `Authorization` headers, redact by allowlist, and log the provider's request id instead, because URLs land in proxy logs and analytics.
13. Tests never hit live providers; recorded fixtures are scrubbed of tokens, cookies and personal data before commit.

**Expert moves.**
- Write the one-screen provider sheet first: most integration bugs are an unwritten fact.
- Retry budget apart from the deadline: at most 3 attempts and ~10% extra traffic per provider; when spent, open a circuit for 30-60 s.
- Alert on `remaining / limit < 0.2`, not on 429s: GitHub warns that retrying while limited can get an integration banned.
- For providers without idempotency keys, send your own reference (order id, `merchant_reference`) and after a timeout look it up before re-creating.
- Incremental sync = `updated_since = last_checkpoint - overlap` (5-15 min) + upsert by provider id; store the checkpoint only after the page commits.
- Generated clients stay internal; the public SDK surface is hand-written (paging iterators, typed errors, retry config), so regeneration never breaks users.
- Contract drift: replay cassettes in CI (`record_mode=none`) and re-record against the sandbox on a schedule; a diff in the re-record is your early warning.
- Treat `ECONNRESET`/"socket hang up" on the first call after an idle gap as a keep-alive race (the provider closed the pooled socket first): retry idempotent calls once immediately; for writes, look up by reference.

## Patterns
**Provider sheet** (`docs/integrations/<provider>.md`): live/sandbox URLs | auth + token lifetime | version + support window | limits + headers | pagination | idempotency | webhook signature | error shape | request-id header | status page.

**Retry with deadline and `Retry-After`**: one wrapper per adapter (TypeScript reference implementation in `limits-retries-pagination.md`): retryable set {network error, 408, 429, 500, 502, 503, 504}; wait = `Retry-After` (seconds or HTTP-date, converted to ms) else full jitter; if the wait passes the deadline, throw a typed `RateLimitedError` and reschedule. Only for GET/PUT/DELETE or POSTs carrying an idempotency key.

**Single-flight refresh with rotation (Python, async).**
```python
_locks: dict[str, asyncio.Lock] = defaultdict(asyncio.Lock)
async def access_token(cred_id: str) -> str:
    tok = await store.get(cred_id)
    if tok.expires_at - time.time() > 60: return tok.access
    async with _locks[cred_id]:                      # one refresh per credential per process
        tok = await store.get(cred_id)               # someone may have refreshed meanwhile
        if tok.expires_at - time.time() > 60: return tok.access
        new = await oauth.refresh(tok.refresh)       # invalid_grant -> mark credential "reconnect needed"
        await store.save_atomic(cred_id, new)        # rotated refresh token saved before use
        return new.access
```
Several processes: take a lease instead of the in-process lock, `UPDATE credentials SET refresh_lease = now() + interval '30 s' WHERE id = $1 AND (refresh_lease IS NULL OR refresh_lease < now())`; the one row-winner refreshes (outside any transaction), the others re-read the row after a short wait. A Redis `SET NX PX` lock works the same way.

**Pagination**: the SDK exposes one async/sync iterator per list and hides the style (Link header, cursor, page token); code in `limits-retries-pagination.md`.

**Webhook consumer shape**: raw body -> verify (GitHub `X-Hub-Signature-256` = `sha256=` + hex HMAC; Shopify base64 HMAC header; Standard Webhooks `webhook-signature`) with a constant-time compare -> insert delivery id (`X-GitHub-Delivery`, `X-Shopify-Webhook-Id`; Shopify's `X-Shopify-Event-Id` is shared across deliveries, never dedupe on it) under a unique constraint -> enqueue -> 2xx. Worker re-fetches. Signature schemes for payment providers: `../payments-commerce/MODULE.md`.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Users randomly "disconnected", `invalid_grant` | Parallel refreshes with rotation; rotated token not saved; Google project in Testing (7-day tokens); over 100 tokens per Google account | Single-flight refresh, atomic save, publish the OAuth app, reuse tokens |
| 401 bursts every hour | Expiry checked without skew; clock drift | Refresh at `expires_at - 60s`; trust `expires_in`, not local guesses |
| 429 storm, then integration banned | Retries without `Retry-After`; per-process limiter | Honour headers, shared limiter, circuit breaker |
| `Retry-After: 30` waits 30 ms | Seconds passed to `setTimeout` as ms | Multiply by 1000; parse HTTP-date form |
| Sync misses rows | Checkpoint = max(updated_at) without overlap; clock skew; cursor saved before commit | Overlap window + upsert; checkpoint after commit |
| Duplicates after timeout | POST retried without idempotency key | Key from your operation id; lookup-by-reference before re-create |
| Fields suddenly missing/renamed | Unpinned version or provider fell forward | Pin, log served version, alert on mismatch |
| Crash on new enum value | Exhaustive parsing of provider enums | Tolerant reader with `unknown` branch |
| Python worker hangs forever | `requests` without timeout; tenacity `@retry` with no `stop` | Timeouts; `stop_after_attempt`/`stop_after_delay` |
| Go service runs out of sockets | `resp.Body` not closed | `defer resp.Body.Close()` (Go 1.27 drains unread bodies on Close up to a limit; older Go: `io.Copy(io.Discard, resp.Body)` first) |
| Shopify webhooks silently stop | Handler slower than 5 s or failing: subscription removed after 8 tries | 2xx after enqueue; reconcile; re-register on deploy; dedupe on `X-Shopify-Webhook-Id` |
| Token leaked in Git | Cassette recorded `Authorization` | Filter headers/query/body at record time; rotate the token |
| Works in sandbox, fails live | URL, limits or features differ per mode | One switch sets both; read-only live smoke |
| `fetch` "succeeds" on error | `fetch` resolves on 4xx/5xx; `.json()` read without `res.ok` | Check status, map to typed errors |

## Security
- Tokens and API keys: envelope-encrypted per tenant, least scopes, one credential per environment, rotation runbook; log request ids, never tokens.
- Provider responses are untrusted (API10:2023): validate, size-limit, sanitise HTML, never follow provider URLs to internal hosts (SSRF, `../security/MODULE.md`).
- OAuth client side: authorization code + PKCE S256, exact redirect URIs, `state` bound to the session; no password grant (RFC 9700). Flow details: `../auth-identity/MODULE.md`.

## Performance
- One client per process (keep-alive, HTTP/2 where supported); a client per request pays a TLS handshake each time.
- Batch and bulk endpoints first (Shopify caps input arrays at 250 items); GraphQL providers bill by query cost, so request fewer fields.
- Concurrency per provider = limiter rate x p50 latency; more just queues inside the provider and trips secondary limits (GitHub: 100 concurrent, 900 REST points/min).
- Conditional requests (`ETag` + `If-None-Match`) where offered; GitHub does not count an authenticated 304 against the primary limit, asks for serial requests, at least 1 s between mutative calls, and `x-poll-interval` when polling.
- Cache reference data (wilayas, communes, currencies) daily.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Adapter unit tests with network mocks | `pytest` + respx / vitest + MSW / `go test` + `httptest` | PASS/FAIL |
| Replay fixtures, no network | `pytest --record-mode=none` (pytest-recording); Polly `mode: 'replay'` | PASS/FAIL; missing cassette = FAIL |
| Retry behaviour | Test server returns 429 with `Retry-After: 2`, then 200: assert one wait of ~2 s and 2 calls; POST without key is not retried | PASS/FAIL |
| Refresh race | 20 concurrent calls with an expired token: exactly one refresh request | PASS/FAIL |
| Secret scrub | `grep -rniE "authorization|bearer |access_token|api[_-]?key" tests/cassettes` returns nothing real | PASS/FAIL |
| Probes, gate | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain api-integrations`; `kit/gate.mjs` | leads to read; PASS/FAIL |
| Sandbox e2e | Provider sandbox flow with test credentials | `NOT_RUN(unavailable)` without credentials or network; never live keys |

## Review checklist
- [ ] One adapter per provider; provider types do not leak into domain code.
- [ ] Timeouts on every call; retries bounded, jittered, deadline-aware, idempotent-only.
- [ ] `Retry-After` and reset headers honoured; shared limiter for multi-worker deploys.
- [ ] Token refresh single-flight, skewed, rotation saved atomically, `invalid_grant` surfaces "reconnect".
- [ ] Version pinned, served version logged; tolerant parsing with unknown enums.
- [ ] Pagination follows provider tokens; sync checkpoints after commit with overlap.
- [ ] Webhooks verified, deduped, re-fetched, reconciled.
- [ ] Sandbox/live switch sets URL and keys together; cassettes scrubbed; tests offline.

## Go deeper
- `auth-and-tokens.md`: open for OAuth client flows (code+PKCE, client credentials, device), token storage and refresh races, provider token quirks (Google, GitHub Apps, Shopify), API keys and signed requests.
- `limits-retries-pagination.md`: open for rate-limit header zoo, client-side limiters, cost-based GraphQL limits, retry math, pagination styles and incremental sync.
- `sdk-codegen-and-testing.md`: open for OpenAPI codegen choice and traps, SDK surface design and versioning, recorded fixtures, contract tests, sandbox strategy.
- `dz-providers.md`: open for Chargily Pay V2 client side, Yalidine and ZR Express (new platform and Procolis) shipping APIs, territory sync after the 69-wilaya reform.

## Sources
- GitHub REST rate limits, API versions, webhook and REST best practices: https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api , https://docs.github.com/en/rest/about-the-rest-api/api-versions , https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks
- Shopify versioning, limits, webhook delivery: https://shopify.dev/docs/api/usage/versioning , https://shopify.dev/docs/api/usage/limits , https://shopify.dev/docs/apps/build/webhooks/verify-deliveries
- https://www.rfc-editor.org/rfc/rfc9700
- https://developers.google.com/identity/protocols/oauth2
- https://heyapi.dev/openapi-ts/get-started
- https://vcrpy.readthedocs.io/en/latest/advanced.html
- https://dev.chargily.com/pay-v2/api-reference/introduction.md
- Registries read 2026-12-19: https://registry.npmjs.org/ , https://pypi.org/
