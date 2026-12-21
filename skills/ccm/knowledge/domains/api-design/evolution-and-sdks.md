# API evolution: breaking-change control, deprecation and generated SDKs

> Read when: changing or removing anything in a published API, adding enum values, renaming parameters or operationIds, choosing a versioning scheme, deprecating an endpoint or field, keeping old mobile apps working, wiring a contract diff into CI, or generating client SDKs from OpenAPI. GraphQL and protobuf specifics: `graphql-grpc.md`. Verified: 2026-12-21 (RFC 9745; oasdiff breaking-changes docs; spec.openapis.org versions).

## 1. The breaking changes people do not see
"Additive is safe" is true only for clients that read tolerantly. Classify every change by what the strictest real client does:
| Change | Wire break? | Who breaks |
|---|---|---|
| Add an optional response field | No | Strict deserializers: kotlinx.serialization (`ignoreUnknownKeys` is false by default), a plain Jackson `ObjectMapper` (fails on unknown properties unless configured; Spring Boot turns it off), JSON Schema with `additionalProperties: false` in a client test |
| Add a value to a response enum | Yes, in practice | Generated clients with closed enums (Swift, Kotlin, TS unions with exhaustive `switch`). Declare open enums (`x-extensible-enum`, or document "unknown values may appear") before the first release |
| Add a required request field, or make an optional one required | Yes | Every existing caller (oasdiff level ERR) |
| Make a response field nullable or optional | Yes | Clients that dereference it |
| Tighten validation (shorter `maxLength`, new pattern, smaller max page) | Yes | Callers whose valid data is now rejected |
| Change a default (page size, sort order, currency, time zone) | Behavioural | Anyone who relied on it without sending it |
| Change the status code or problem `type` of an error | Yes | Clients that switch on it (retry logic, UX) |
| Rename a path parameter or `operationId` | Not on the wire | Generated SDKs: method and argument names change, compile errors |
| int64 ids or amounts as JSON numbers | Silent corruption | JavaScript clients above 2^53; send large integers as strings from day one |
| Split a resource, change pagination style, move a field into a sub-object | Yes | Everyone |

Rule of thumb: if a generated client must be regenerated *and* its callers edited, it is breaking, even if the HTTP bytes look compatible.

## 2. Versioning schemes and their real cost
| Scheme | Fits | Cost you sign up for |
|---|---|---|
| Additive only inside `/v1` (default) | Most products, first-party clients | Discipline + contract diff in CI; removals wait for a major |
| Path major `/v2` side by side | Rare, deep redesigns | Two implementations, two docs, migration support for years |
| Date-pinned version header (Stripe style: account pinned to a version, per-request override) | Public APIs with many breaking changes per year | A chain of response/request transformers, one per version change, tested forever |
| Media-type versioning (`Accept: application/vnd.x.v2+json`) | Rarely worth it | Caching and tooling friction |
| No versions (GraphQL) | GraphQL | Field-level `@deprecated` and usage tracking instead |
| Package versions (`acme.orders.v1` in protobuf) | gRPC | Never reuse field numbers; `reserved` removed numbers and names |

Pick one per API and write it in the API guidelines; mixing schemes is the expensive option.

## 3. Deprecation lifecycle that actually removes things
1. **Announce** in changelog and docs with a date.
2. **Signal in-band** on every response of the deprecated operation: `Deprecation: @1767225599` (RFC 9745: a structured-field Date, Unix seconds), `Sunset: Thu, 31 Dec 2026 23:59:59 GMT` (RFC 8594, HTTP-date, never earlier than the deprecation date), `Link: <https://api.example.com/docs/migrate-v1-orders>; rel="deprecation"`. Mark it `deprecated: true` in OpenAPI.
3. **Measure who still calls it**: log the API key/tenant, SDK name and version (`User-Agent: acme-ts/1.4.0`) and mobile app version for each deprecated call. Removal is decided by this list, not by the calendar.
4. **Reach out** to the remaining callers directly.
5. **Brownouts**: announced short windows where the old operation returns its future error (e.g. 410 with a problem body pointing to the migration guide). They flush out forgotten integrations before the final date.
6. **Remove** only in the next major (or after the sunset date for date-versioned APIs).

Mobile apps stay installed for months: keep a `minimum_supported_version` the app checks at launch with a force-update screen, and keep deprecated fields until the share of active old app versions is below what the business accepts losing.

## 4. CI guardrails
- The spec is committed. Every PR runs a contract diff against the base branch: `oasdiff breaking base.yaml head.yaml --fail-on ERR` (ERR = definite break, WARN = possible break that oasdiff cannot confirm; `--fail-on WARN` is stricter). `oasdiff changelog` produces consumer-facing release notes. Deprecating an endpoint does not raise an error; removing it does.
- Lint the spec (Spectral or Redocly CLI ruleset) for house rules: every operation has a stable `operationId` and tags, errors use `application/problem+json`, list operations declare `limit` with a maximum, casing is consistent, examples exist.
- Protobuf: `buf breaking --against '.git#branch=main'`. GraphQL: a schema diff (e.g. GraphQL Inspector) in the PR.
- An intentional break needs an explicit override (PR label plus a second reviewer) and a migration note, never a silently edited baseline.
- Test the implementation against the spec (`kit/api.mjs`), otherwise the diff guards a document nobody serves.

## 5. Generated SDKs
- Contract first, generated code second: regenerate in CI and fail when the committed client differs from the regenerated one. Never hand-edit generated files; customize through generator config or a thin wrapper.
- `operationId` and tags are your SDK's public API: `listOrders`, `orders.create`. Renaming them is a major SDK release.
- Choose by need: types only with a thin fetch layer (openapi-typescript + openapi-fetch), full TS client (Hey API openapi-ts), data-fetching hooks (Orval), multi-language from one generator (Kiota, OpenAPI Generator), or hosted SDK pipelines (Stainless, Speakeasy, Fern). Check the generator supports your OpenAPI version (3.1 vs 3.2) before upgrading the spec.
- What a good SDK adds over raw HTTP: automatic `Idempotency-Key` on retried POSTs, retries only on 429/5xx with `Retry-After`, typed errors keyed by problem `type`, pagination iterators that follow `next_cursor`, timeouts by default, and a `User-Agent` carrying SDK name and version.
- SDK versioning follows semver independently of the API: a new optional field is a minor release; a closed enum gaining a value or a renamed method is a major one.

## 6. Spec family in 2026: OpenAPI 3.2, Overlay, Arazzo
Latest published (spec.openapis.org, read 2026-12-21): OpenAPI 3.2.1 (2026-09-10; 3.1.2 is the latest 3.1), Overlay 1.2.0 (2026-09-22), Arazzo 1.1.0 (2026-05-17).
- **OpenAPI 3.2** is backward compatible with 3.1 (bump the version string): `QUERY` method and `additionalOperations` for other methods; `in: querystring`; `itemSchema` for streams (`text/event-stream`, `application/jsonl`, `application/json-seq`); tags with `parent`/`kind`/`summary`; OAuth2 device flow; `$self`. Gate the bump on the whole chain: Redocly CLI 2.x lints and bundles 3.2; Spectral rulesets and openapi-typescript changelogs had no 3.2 entry on 2026-12-21; check your generator, mock server and docs renderer too.
- **Overlay** is a JSON/YAML document of actions (`target` = JSONPath, then `update`, `remove`, or `copy` in 1.2) applied to a spec. Use it to keep the code-generated spec untouched and layer on docs text, examples, `x-` SDK hints or partner-specific trims. Editing a generated spec by hand gets overwritten on the next build; an overlay is reviewed and replayed.
- **Arazzo** describes multi-call workflows (create customer -> attach payment method -> charge) with step outputs feeding later inputs. Use it for onboarding docs and as an executable end-to-end test of the documented flow; it catches a contract change that breaks a sequence while every single operation still validates.

## 7. Tolerant-reader rules to publish for clients
Ignore unknown fields; handle unknown enum values with a default branch; do not depend on field order or on undocumented defaults; treat "absent" and `null` as documented; follow `next_cursor` instead of building page URLs; honour `Retry-After`; read `Deprecation`/`Sunset` and log them.

## 8. Symptom -> first three checks
| Symptom | Check first |
|---|---|
| Android/iOS app crashes after a backend deploy | New enum value or nullable field? Strict deserializer settings? Contract diff skipped? |
| TS build breaks after regenerating the client | `operationId`/parameter renamed? Generator version bumped? Spec version changed to 3.2? |
| Old endpoint cannot be removed: "someone still calls it" | Per-key usage logs on deprecated ops? Deprecation headers sent? Brownout scheduled? |
| Totals wrong only in the web app | int64 serialized as JSON number beyond 2^53 |
| Diff tool flags everything as breaking | Comparing a generated spec with unstable ordering or examples; generate deterministically |

## Sources
- RFC 9745, The Deprecation HTTP Response Header Field: https://www.rfc-editor.org/rfc/rfc9745
- oasdiff (Apache-2.0) and its breaking-changes guide: https://github.com/oasdiff/oasdiff , https://github.com/oasdiff/oasdiff/blob/main/docs/BREAKING-CHANGES.md
- Zalando RESTful API Guidelines (CC-BY-4.0, `x-extensible-enum`, compatibility rules): https://github.com/zalando/restful-api-guidelines
- OpenAPI, Overlay and Arazzo specifications: https://spec.openapis.org/oas/latest.html , https://spec.openapis.org/overlay/latest.html , https://spec.openapis.org/arazzo/latest.html
- Redocly CLI changelog (OpenAPI 3.2 fixes): https://github.com/Redocly/redocly-cli/blob/main/packages/cli/CHANGELOG.md
