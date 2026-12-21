# Generated clients, SDK design and integration tests

> Read when: generating a client from a provider's OpenAPI spec, publishing an SDK for your own API, recording HTTP fixtures, writing contract or drift tests, or deciding what runs against a sandbox. Test tooling in general: `../testing/MODULE.md`; spec authoring: `../api-design/MODULE.md`.

## Pick a generator
| Tool (verified 2026-12) | Output | Use when | Watch out |
|---|---|---|---|
| `openapi-typescript` 7.13 + `openapi-fetch` 0.17 | Types only + tiny typed `fetch` wrapper | TS app consuming one or two APIs | No runtime validation: add zod at the boundary for fields you depend on |
| `@hey-api/openapi-ts` 0.99 | Full SDK, plugins (Fetch client, Zod, TanStack Query) | You want an SDK-like client with validators | Pre-1.0: the docs say pin an exact version (`-E`) and read migration notes on each bump |
| orval 8.54 | Clients plus React Query/SWR hooks, MSW mock handlers | Frontend data layer from a spec | Many output modes: fix one in config and commit it |
| Kiota | Multi-language clients (C#, Go, Java, TS, Python, PHP) | Same API from several languages | Builder-style API, larger output |
| openapi-generator (CLI wrapper 2.44, Apache-2.0) | 50+ languages via templates | A language nothing else covers | Needs a JVM; template quality varies per language |
| `openapi-python-client` 0.30 | attrs models + httpx sync/async | Python consumers | Regenerate rather than hand-edit |

**Spec problems that become client bugs.**
- Missing or unstable `operationId`: method names change on every regeneration. Add them via an OpenAPI Overlay file applied before generation; never hand-edit a vendored provider spec.
- Closed enums: generated enum types reject a value the provider adds next month. Configure open enums (string union plus `string`) or post-process to a tolerant type.
- `oneOf` without `discriminator`: generators emit weak unions; add the discriminator in the overlay.
- 3.0 `nullable` vs 3.1 `type: [T, "null"]`: check the generator handles the spec's version; a mis-read makes every field optional or none.
- Date-times as `string`: convert at the adapter edge, not in 40 call sites.
- Vendor the provider spec with its date or version (`specs/github-2026-03-10.json`), regenerate in CI and fail on diff, so a spec update is a reviewed PR.

## SDK surface (when you publish one)
- Constructor options: `apiKey`, `baseURL` or `environment` (`sandbox`|`live`), `timeout`, `maxRetries` (default 2), injectable `fetch`/transport, `defaultHeaders`, logger hook. No globals, no env reads except a documented fallback for the key.
- Resource namespaces (`client.orders.create`), one method per operation, keyword/options objects for anything optional so new params are non-breaking.
- Typed error hierarchy: `APIError` (status, code, request id, body) with `AuthenticationError`, `PermissionDeniedError`, `NotFoundError`, `ConflictError`, `UnprocessableEntityError`, `RateLimitError` (with `retryAfter`), `InternalServerError`, plus `APIConnectionError` and `APITimeoutError` for no-response cases. Callers branch on types, not message strings.
- Idempotency: generate a key per logical call and reuse it across the SDK's own retries; let callers pass their own.
- Pagination: `for await (const o of client.orders.list())` auto-pages; `.page()` for manual control.
- Raw access: `withResponse()` or `.raw` for headers and request id; tests and support need it.
- User-Agent `my-sdk-node/1.4.2` (+ runtime) so the API team can see which SDK versions call them.
- Runtimes: fetch-based core runs on Node 22+, Bun, Deno and edge; Python ships sync and async clients sharing models and `py.typed`; Go takes `context.Context` first and uses functional options.
- Versioning: SDK semver is about the SDK surface; it pins one API version and says so. A new API version that breaks shapes is a new SDK major.
- Never log bodies by default; the debug logger redacts `Authorization` and known secret fields.

## Test pyramid for integrations
1. **Network-layer mocks** (MSW 3 / nock 15 for JS, respx 0.23 for httpx, `httptest.Server` in Go): real client code runs, so headers, timeouts, retries and error mapping are tested. Cover: 200, 201, 204, 400 with provider error body, 401 then refresh, 404, 409, 422, 429 with `Retry-After`, 500, 503, timeout, malformed JSON, a page with a new enum value.
2. **Recorded fixtures** for realistic payloads: record once against the sandbox, scrub, commit, replay offline.
   - vcrpy 10.0 (2026-12-20) upgrade: before 10, `filter_post_data_parameters` left fields in JSON bodies sent as `application/json; charset=utf-8`, so grep existing cassettes for secrets now; default matchers also stopped treating `/items?x=` as `/items` and keep blank form fields, so some old cassettes need re-recording; threads without their own cassette now raise while another thread's cassettes are open.
   - Python: pytest-recording 0.15 + vcrpy 10; `@pytest.mark.vcr`, a `vcr_config` fixture with `filter_headers=["authorization", "cookie", "x-api-key"]`, `filter_query_parameters=["access_token", "api_key"]`, `decode_compressed_response=True`, `before_record_response` to drop `Set-Cookie` and personal fields. CI runs `--record-mode=none` so a missing cassette fails instead of calling out.
   - JS: nock back 15 (`lockdown` in CI, `record` locally) with an `afterRecord` scrubber. Polly.JS 6 (`mode: 'replay'`, `recordIfMissing: false`, scrub in `beforePersist`) still works but has had no release since 2023-07: do not start new suites on it.
   - Match on method + path + query + body hash; ignore volatile headers, timestamps and nonces, or replays miss.
3. **Drift detection**: validate recorded responses against the provider's published schema in CI, and run a scheduled job (nightly or weekly) that re-records against the sandbox and opens a PR when payloads change.
4. **Contracts**: Pact only where both consumer and provider are yours (`../testing/MODULE.md`); third-party providers will not run your pacts, so schema validation plus drift jobs replace it.
5. **Sandbox end-to-end**: a few flows per provider with test credentials, run on demand or nightly, never blocking every PR on a third party's uptime.
6. **Live**: read-only smoke after deploy (e.g. "fetch account info"), nothing that creates objects.

## Sandbox realities
- Different hosts, keys and sometimes features (some sandbox endpoints are missing or behave differently); Chargily switches mode by base URL and key; PayPal by host.
- Sandbox data resets or expires: fixtures must create what they need.
- Limits differ: a load test against a sandbox measures their sandbox, and may get your account throttled.
- Webhooks need a public HTTPS URL: use a tunnel locally, and a provider CLI forwarder where one exists.
- Some providers have no sandbox (several Algerian couriers): use hand-written fixtures from their documentation, a feature flag, and a first live run with one internal order.

## Fixture hygiene checklist
- [ ] No `Authorization`, cookies, API keys, refresh tokens or signed URLs in any cassette (`grep` in CI).
- [ ] No customer personal data: replace names, phones, addresses with fakes before commit.
- [ ] Token-endpoint calls are never recorded; hand-write them.
- [ ] Cassettes named per test, small, re-recorded on purpose (date in the PR).
- [ ] Replay mode is the CI default; recording requires an explicit flag.

## Sources
- https://heyapi.dev/openapi-ts/get-started
- https://vcrpy.readthedocs.io/en/latest/advanced.html
- https://dev.chargily.com/pay-v2/api-reference/introduction.md (mode chosen by base URL and key)
- vcrpy changelog (10.0.0): https://github.com/kevin1024/vcrpy/blob/master/docs/changelog.rst
- Registries read 2026-12-21: npm (`openapi-typescript`, `openapi-fetch`, `@hey-api/openapi-ts`, `orval`, `@openapitools/openapi-generator-cli`, `msw`, `nock`, `@pollyjs/core`), PyPI (`openapi-python-client`, `vcrpy`, `pytest-recording`, `respx`)
