# API design

> Load when: designing or changing an API contract: REST/HTTP endpoints, status codes, errors, pagination, versioning, OpenAPI, webhooks, idempotency, rate limits, GraphQL schemas, `.proto` files; files `openapi.*`, `swagger.*`, `*.proto`, `schema.graphql`, route definitions. Skip when: handler internals (`../backend/MODULE.md`); calling someone else's API (`../api-integrations/MODULE.md`). Verified: 2026-12-21.

## Inspect first
- The contract source: `openapi.(json|yaml)`, served spec (`/openapi.json`, FastAPI `/docs`), `*.proto` + `buf.yaml`, `schema.graphql`. Is it generated from code or hand-written? Which OpenAPI version (`openapi: 3.0.x|3.1.x|3.2.x`)?
- Existing conventions: error body shape, pagination style, id format, casing, date format, auth scheme, versioning (path, header, date). Match them unless broken.
- Consumers: web, mobile (old versions live for months), partners, webhook receivers. Who breaks if a field changes?
- Gateway/edge: rate limits, CORS, body limits, auth middleware.
- `.ultron` config `api` block for `kit/api.mjs` (spec path, headers, skipped ops).

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Style | JSON over HTTPS, resource-oriented REST | Internal service mesh with codegen: gRPC; many clients composing a graph: GraphQL (`graphql-grpc.md`) |
| Spec | OpenAPI 3.1 (3.1.2), committed, diffed in CI | 3.2 (3.2.1) once every tool accepts it: Redocly CLI 2.x does; Spectral and openapi-typescript changelogs show no 3.2 support (2026-12-21); ASP.NET Core 11 emits 3.2 |
| Errors | RFC 9457 `application/problem+json` | Existing public error format: keep, document |
| Lists | Opaque cursor over keyset, `limit` default 20-50, hard max 100-200 | Small admin tables: offset + total is fine |
| IDs | Opaque strings (UUIDv7 or prefixed ids like `ord_...`) | Internal-only: whatever the DB uses |
| Time / money | RFC 3339 UTC strings; integer minor units + ISO 4217 code (`DZD`) | |
| Versioning | Additive evolution inside `/v1`; new major only for real breaks | Many breaking changes per year: date-based version header (Stripe-style) |
| Retry safety | `Idempotency-Key` header on value-creating POSTs | |
| Throttling | 429 + `Retry-After`; IETF `RateLimit-Policy`/`RateLimit` fields (still an Internet-Draft: -12, 2026-11-20) | Existing `X-RateLimit-*`: keep for compatibility |
| Webhooks | Standard Webhooks: `webhook-id`, `webhook-timestamp`, `webhook-signature` (HMAC-SHA256) | Provider-defined scheme when consuming |
| Auth | First-party web: session cookie; third parties: OAuth 2 / OIDC bearer; server-to-server: prefixed API keys (`acme_live_...`, detectable by secret scanners), hashed at rest, shown once | |
| Casing | One casing everywhere (snake_case or camelCase), never mixed | |

## Rules
1. Make method semantics real: GET/HEAD safe, PUT/DELETE idempotent, POST needs an idempotency key to be retried safely. No state change on GET.
2. Use precise status codes: 201 + `Location` on create, 202 + status resource for async work, 204 for empty success, 400 malformed, 401 unauthenticated, 403 forbidden, 404 also for another tenant's object, 409 state conflict, 412 failed `If-Match`, 415, 422 validation, 429 throttled. Never 200 with an error body.
3. Every error is problem details with a stable `type` URI (or `code`) clients can switch on, plus field errors for 422; no stack traces, SQL, or internal hosts.
4. Never break a published version: no removed/renamed fields, type or nullability changes, new required request fields, tighter validation, or new meanings for enum values. Document that clients ignore unknown fields and that enum values may be added.
5. Every list endpoint is paginated with a max page size and a deterministic order with a unique tiebreaker (`created_at, id`).
6. Authorize every object (BOLA) and every readable/writable property (BOPLA): explicit request and response DTOs; never serialize ORM entities.
7. Bound consumption per principal: page, body, file size, query depth/cost, rate limits, quotas on expensive operations.
8. Optimistic concurrency for shared mutable resources: `ETag` on GET, `If-Match` on PUT/PATCH, 412 on mismatch (or a `version` field).
9. Long work returns 202 with an operation resource to poll or a webhook; do not hold a request open for minutes.
10. The spec is the source of truth: generated or hand-written, it is validated against the running implementation (`api.mjs`) and diffed for breaking changes on every PR.
11. Deprecate with notice: `Deprecation` (RFC 9745) and `Sunset` (RFC 8594) headers, changelog, and usage metrics before removal.
12. CORS is not authorization; never combine `Access-Control-Allow-Origin: *` with credentials; allowlist origins.

**Expert moves**:
- Judge compatibility by the strictest real client (closed enums, strict deserializers, generated SDK names), not by the JSON bytes (`evolution-and-sdks.md`).
- Declare enums open and large integers as strings before v1 ships; both are impossible to fix later.
- Design the list, error, idempotency and pagination contract once for the whole API; per-endpoint creativity is a tax on every client.
- Put a contract diff (`oasdiff --fail-on ERR`, `buf breaking`) in CI; breaking changes need a label and a reviewer.
- Remove nothing without per-key usage data of the deprecated operation, headers, outreach and a brownout.
- Return 404, not 403, for objects of another tenant; test it with two principals.
- Never put a total count in list responses of growing tables (`COUNT(*)` scans); `has_more` + cursor scales, totals become a separate cached endpoint.
- Moving `.proto` files from proto3 to Editions flips field presence to explicit and changes generated code: migrate deliberately (`graphql-grpc.md`).

## Patterns
**Problem details (RFC 9457)**
```json
{ "type": "https://api.example.dz/errors/validation",
  "title": "Request validation failed", "status": 422,
  "detail": "2 fields are invalid", "instance": "/v1/orders",
  "errors": [{ "pointer": "/items/0/qty", "detail": "must be >= 1" }],
  "request_id": "req_01J..." }
```
Content-Type `application/problem+json`. `title` is stable per `type`; `detail` is per occurrence.

**Cursor pagination**: `GET /v1/orders?limit=50&cursor=eyJ...` -> `{ "data": [...], "next_cursor": "eyJ..." | null }`. Cursor encodes the last row's sort key (`created_at`, `id`), is opaque (base64 or signed), and is bound to the same filters; reject a cursor used with different filters. Backed by a keyset query and an index matching the order (`../databases/MODULE.md`).

**Idempotency-Key (IETF draft-09 of 2026-11-21, Stripe practice)**
- Client sends a unique key (UUID) per logical operation and reuses it on retries. Store a request fingerprint: without one, a reused key with a different payload silently replays the first result.
- Missing key on an operation that requires it: 400. Same key, different payload: 422. Same key while the first is still running: 409. Same key, finished: replay the stored status and body.
- Scope keys per account/tenant; expire after a window (Stripe: keys at least 24 h old are removed; max 255 chars; v1 replays even stored 500s). Storage shape: `../backend/MODULE.md`.

**Conditional update**: `GET` returns `ETag: "v7"`; `PATCH` with `If-Match: "v7"`; server updates `WHERE id=$1 AND version=7`; 0 rows -> 412.

**Webhooks (producer)**: event `{id, type, created, data}`; sign `msg_id.timestamp.body` with HMAC-SHA256 (Standard Webhooks `v1,<base64>`), several signatures during key rotation; retry with backoff + jitter over days; only 2xx is success; 410 disables the endpoint; send through an egress proxy that blocks internal addresses (SSRF).
**Webhooks (consumer)**: verify signature over raw bytes with constant-time compare; reject timestamps outside a tolerance (minutes); dedupe on `webhook-id`; enqueue and return 2xx quickly; re-fetch authoritative state for money events.

**Rate limit headers (draft-12)**: `RateLimit-Policy: "burst";q=100;w=60, "daily";q=5000;w=86400` (quota, window s; optional `qu` = `requests` | `content-bytes` | `concurrent-requests`) and `RateLimit: "burst";a=50;w=30;c=1` (available, effective window, cost of this request); `RateLimit-Partition: "burst";user_id` names what the quota is keyed by. 429 body: problem type `https://iana.org/assignments/http-problem-types#quota-exceeded` with `violated-policies`. Parameter names changed across revisions (`r` -> `a`): pin a revision; always send `Retry-After`.

**Versioning moves**: add field (safe) -> add endpoint/representation (safe) -> deprecate old (headers + docs) -> observe per-key usage -> brownout -> remove only in the next major.

**Event payloads**: snapshot events (full object) go stale and leak fields to every subscriber; thin events (`id`, `type`, object id, `created`) make the receiver fetch with its own authorization and never act on outdated state. Money and permission events: thin, or snapshot plus mandatory re-fetch.

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| Old mobile app crashes after deploy | Renamed/removed field, new enum value, nullability change | Additive changes only; tolerant clients; contract diff in CI |
| Duplicates/missing rows across pages | Offset pagination on changing data, non-unique order | Keyset cursor with unique tiebreaker |
| Fuzz input returns 500 | Validation missing, unhandled parse error | Schema validation at the edge -> 400/422; `api.mjs` fuzz |
| Double charge on network retry | No idempotency key on POST | Idempotency-Key contract + storage |
| Client cannot tell error kinds apart | Free-text messages, 200 with `success:false` | Problem details with stable `type` |
| Another tenant's data via id swap | Object-level authz missing | Scope queries by principal; 404 on foreign ids; two-tenant tests |
| Sensitive fields in responses | Serializing ORM entities | Explicit response DTOs; response schema (Fastify) strips extras |
| Webhook processed twice / out of order | At-least-once delivery | Dedupe by event id; use `created` and re-fetch state |
| Generated client drifts from server | Spec not tied to implementation | Generate spec from code or test impl against spec on every PR |
| Validator/codegen rejects spec | Spec bumped to 3.2 before the toolchain | Keep 3.1 until every tool accepts 3.2 |
| Mobile clients break on a new error | Status or problem `type` changed for an existing failure | Treat error contract as API surface; diff it |
| CORS errors only in browser | Missing preflight handling, wildcard with credentials | Explicit origin allowlist, handle OPTIONS |
| `api.mjs` NOT_RUN | No spec found, app not startable, or remote base without `--allow-remote` | Point `--spec`, run against local app with test DB |

## Security
OWASP API Security Top 10 (2023 is the latest edition in the project repo, checked 2026-12) mapped to controls:
| Risk | Control |
|---|---|
| API1 BOLA | Object + tenant check on every id; unguessable ids do not replace checks |
| API2 Authentication | Standard auth (OIDC/sessions), login/OTP limits, short tokens, validate `aud`/`iss`/`alg` |
| API3 Property-level authz | Allowlisted input fields; response DTOs per role |
| API4 Resource consumption | Size/page/cost limits, timeouts, quotas on SMS/email/AI calls |
| API5 Function-level authz | Admin routes role-checked in code, deny by default |
| API6 Business flows | Anti-automation on signup/checkout/OTP (velocity, captcha where justified) |
| API7 SSRF | URL allowlist, block private ranges, no redirects, egress proxy |
| API8 Misconfiguration | CORS allowlist, no verbose errors, TLS only |
| API9 Inventory | Every deployed version and host documented; old versions retired |
| API10 Unsafe consumption | Validate third-party responses, timeouts, no blind redirects |
General controls: `../security/MODULE.md`.

## Performance
Measure with `load.mjs` against real routes at the expected DB size. Levers: bounded pages and field selection; no `COUNT(*)` totals on big tables; compression for JSON over ~1 KB; `ETag` + `If-None-Match` -> 304 and `Cache-Control: private` on user GETs; batch endpoints instead of chatty mobile calls; 202 for heavy work. GraphQL: DataLoader and cost limits.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Contract + auth + hostile input | `node "${CLAUDE_SKILL_DIR}/kit/api.mjs" [--spec openapi.json]` | FAIL on status/schema mismatch, anonymous 2xx on secured ops, any 5xx; WARN on 2xx for invalid input; NOT_RUN(empty) without a spec |
| Routes answer with expected codes | `node .../kit/smoke.mjs --routes /v1/orders=401,/v1/health` | PASS / FAIL |
| Load | `node .../kit/load.mjs --routes /v1/orders --p95 500` | FAIL over budget |
| Spec lint + breaking-change diff | An OpenAPI linter (Spectral/Redocly CLI) and a diff tool (oasdiff) if installed; `buf lint` / `buf breaking` for proto | NOT_RUN(unavailable) when not installed; never install silently |
| Gate, probes | `node .../kit/gate.mjs`; `node .../kit/probe.mjs --domain api-design` | PASS / FAIL; leads to read |
Use a disposable database (fuzzing creates records); mutating checks hit local apps only unless `--allow-remote` is approved.

## Review checklist
- [ ] Change is additive within the version, or a new version with a migration note.
- [ ] Status codes match semantics; errors are problem details with stable types.
- [ ] Lists paginated, bounded, deterministically ordered.
- [ ] Object-level and property-level authorization covered by tests with two principals/tenants.
- [ ] Request DTOs reject unknown fields on writes; response DTOs are explicit.
- [ ] Value-creating POSTs accept `Idempotency-Key`; retries are safe.
- [ ] Concurrency control (ETag/version) where lost updates are possible.
- [ ] Rate limits and size limits exist for new endpoints; 429 includes `Retry-After`.
- [ ] Webhooks signed, timestamped, deduped; consumer verifies raw body.
- [ ] Spec updated in the same PR; `api.mjs` passes.
- [ ] Money, time, ids in documented formats; deprecations carry headers and a sunset date.

## Go deeper
- `graphql-grpc.md`: open when the API is GraphQL or gRPC/protobuf (schema evolution, N+1, complexity limits, deadlines, status codes, buf).
- `mutations-lro-streaming.md`: open for PATCH formats, state-transition actions, bulk endpoints, long-running operations, the QUERY method (RFC 10008), SSE/JSONL streaming.
- `evolution-and-sdks.md`: open before changing a published contract: hidden breaking changes, versioning schemes, deprecation lifecycle (RFC 9745/8594), CI contract diffs, OpenAPI 3.2 / Overlay / Arazzo, generated SDKs.
- `../backend/MODULE.md` (idempotency storage, retries, rate-limit implementation in `../backend/rate-limits-and-quotas.md`), `../api-integrations/MODULE.md` (consuming third-party APIs), `../security/MODULE.md`, `../databases/MODULE.md` (keyset queries).

## Sources
- RFC 9110 HTTP Semantics: https://www.rfc-editor.org/rfc/rfc9110
- RFC 9457 Problem Details for HTTP APIs: https://www.rfc-editor.org/rfc/rfc9457
- OpenAPI 3.1 to 3.2 upgrade notes: https://learn.openapis.org/upgrading/v3.1-to-v3.2.html
- IETF Idempotency-Key draft (cited): https://github.com/ietf-wg-httpapi/idempotency
- IETF RateLimit fields draft (cited): https://github.com/ietf-wg-httpapi/ratelimit-headers
- Stripe idempotent requests: https://docs.stripe.com/api/idempotent_requests
- Standard Webhooks spec (Apache-2.0, ideas adapted): https://github.com/standard-webhooks/standard-webhooks
- OWASP API Security Top 10 2023 (CC-BY-SA-4.0, cited only): https://github.com/OWASP/API-Security
- Zalando (https://github.com/zalando/restful-api-guidelines) and Microsoft (https://github.com/microsoft/api-guidelines) API guidelines (CC-BY-4.0, ideas adapted)
- OpenAPI 3.2.1 and Overlay 1.2 specs: https://spec.openapis.org/oas/latest.html , https://spec.openapis.org/overlay/latest.html
- RFC 9745 Deprecation header: https://www.rfc-editor.org/rfc/rfc9745
