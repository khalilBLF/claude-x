# SMART on FHIR authorization and Bulk Data export

> Read when: implementing an EHR-launched or standalone SMART app, a backend service that calls a FHIR server, choosing scopes, handling token responses and refresh, or running Bulk Data `$export` jobs.

SMART App Launch 2.2.0 (STU 2.2) is the published version (R4-based, usable with R4B). Bulk Data Access 3.0.0 (STU 3) is the published bulk spec (verified 2026-12).

## Discovery first
`GET [fhir-base]/.well-known/smart-configuration` returns the endpoints and features. Read at least:
- `authorization_endpoint`, `token_endpoint` (never hardcode; they differ per environment)
- `code_challenge_methods_supported` (must include `S256`; servers SHALL NOT support `plain`)
- `capabilities` (e.g. `launch-ehr`, `launch-standalone`, `client-public`, `client-confidential-asymmetric`, `context-ehr-patient`, `permission-v2`, `sso-openid-connect`)
- `scopes_supported`, `grant_types_supported`, introspection/revocation endpoints when present
Cache per FHIR base for minutes to hours; refetch on auth errors.

## EHR launch (app opened inside the EHR)
1. EHR opens `https://app.example/launch?iss=<fhir-base>&launch=<opaque>`.
2. Check `iss` against an allowlist of FHIR servers you are registered with. An unchecked `iss` lets anyone point your app at a server they control and harvest your client's authorization flow.
3. Fetch discovery for that `iss`.
4. Redirect to `authorization_endpoint` with: `response_type=code`, `client_id`, `redirect_uri` (exact registered URL), `launch`, `scope`, `state` (≥ 122 bits of randomness, bound to the browser session), `aud=<iss>`, `code_challenge` + `code_challenge_method=S256`.
5. On callback: verify `state`, exchange `code` + `code_verifier` at `token_endpoint`.
6. Token response: `access_token`, `token_type: Bearer`, `scope` (what was actually granted), `expires_in`, optional `id_token`, `refresh_token`, and launch context such as `patient`, `encounter`, `fhirContext`.

## Standalone launch (app opened directly)
Same flow without `launch`; request context with scopes like `launch/patient` (patient picker), plus `openid fhirUser` to know who signed in. The `aud` is the FHIR base the user chose (from your allowlist or a vetted directory).

## Scopes (v2 syntax)
```
patient/Observation.rs             read + search for the in-context patient
patient/Observation.rs?category=http://terminology.hl7.org/CodeSystem/observation-category|laboratory
user/Appointment.cruds             what the signed-in user may access
system/Patient.rs                  backend service, no user
launch  launch/patient  openid fhirUser  offline_access  online_access
```
- Letters `c r u d s` keep that order. v1 equivalents: `.read` = `.rs`, `.write` = `.cud`, `.*` = `.cruds`. Some servers still accept only v1, others both: request what `scopes_supported` lists.
- Request the narrowest set per feature; ask for more later (incremental consent) instead of `patient/*.cruds` up front.
- Always read the granted `scope` in the token response; users and policies can deny parts. Hide features whose scopes were not granted.
- `offline_access`: refresh token works when the user is away (needed for background sync); `online_access`: only while the user's session lives. Prefer `online_access` unless the feature truly runs unattended.

## Client types and token storage
| App | Client type | Token storage |
|---|---|---|
| SPA in the EHR iframe | public + PKCE | memory or `sessionStorage` (the `fhirclient` default); never `localStorage` |
| Web app with server | confidential asymmetric (`private_key_jwt`) via a backend-for-frontend | server session; browser gets an HttpOnly cookie only |
| Native mobile | public + PKCE, claimed HTTPS redirect | OS keychain/keystore |
| Backend service | confidential asymmetric, `client_credentials` | KMS-held key; tokens in memory |
Asymmetric client authentication is SMART's preferred method; shared client secrets are a fallback.

## Backend services (no user)
```
POST token_endpoint
  grant_type=client_credentials
  scope=system/Patient.rs system/Observation.rs
  client_assertion_type=urn:ietf:params:oauth:client-assertion-type:jwt-bearer
  client_assertion=<JWT>
JWT header: { alg: "RS384" | "ES384", kid, typ: "JWT", jku?: <your JWKS URL if registered> }
JWT claims: { iss: client_id, sub: client_id, aud: token_endpoint, exp: now + ≤ 5 min, jti: unique }
```
- Register a JWKS URL instead of a static key so you can rotate: publish the new key, wait for caches, switch `kid`, then remove the old key.
- Never reuse `jti`; servers reject replays.
- Access tokens are short; request a new one per job or when `expires_in` is near, not per request.

```python
import time, uuid, jwt, httpx   # PyJWT; key loaded from KMS/secret store, never from the repo
def client_assertion(client_id: str, token_url: str, key, kid: str) -> str:
    now = int(time.time())
    return jwt.encode({"iss": client_id, "sub": client_id, "aud": token_url, "exp": now + 300,
                       "jti": str(uuid.uuid4())}, key, algorithm="ES384", headers={"kid": kid})
```

## Common launch failures
| Symptom | First checks |
|---|---|
| `invalid_request` at authorize | `aud` missing or not equal to the FHIR base; redirect URI not byte-identical to registration |
| `invalid_grant` at token | code reused or expired; `code_verifier` from another tab; clock skew on client assertion |
| `invalid_scope` | v1/v2 mismatch; scope not enabled for this client in the vendor portal |
| Works in sandbox, fails in production | different client id per environment; discovery cached from sandbox |
| Blank app inside EHR iframe | third-party cookies blocked; use the PKCE + sessionStorage flow, avoid cookie-dependent auth in the iframe |
| Patient context missing | no `launch` / `launch/patient` scope, or standalone without picker support |

## Bulk Data `$export`
**Kick-off**
```
GET [base]/Group/[id]/$export?_type=Patient,Observation,Condition&_since=2026-12-01T00:00:00Z
Accept: application/fhir+json
Prefer: respond-async
Authorization: Bearer <system scope token>
→ 202 Accepted, Content-Location: <status-url>
```
Levels: system (`[base]/$export`), all patients (`[base]/Patient/$export`), a cohort (`[base]/Group/[id]/$export`). `_typeFilter` narrows per type with search expressions where the server supports it.

**Poll**
- `GET <status-url>`: `202` while running (respect `Retry-After`, show `X-Progress` if present), `429` when you poll too fast, `200` with the manifest when done, `4xx/5xx` with an OperationOutcome on failure.
- Back off exponentially with a cap (e.g. start 2 s, cap 5 min) and always honor `Retry-After`.
- `DELETE <status-url>` to cancel or to let the server clean up after download.

**Manifest**
```json
{ "transactionTime": "2026-12-19T10:00:00Z", "requiresAccessToken": true,
  "output": [{ "type": "Observation", "url": "https://files.example/abc.ndjson", "count": 120000 }],
  "error": [{ "type": "OperationOutcome", "url": "https://files.example/err.ndjson" }] }
```
- Download each file with the bearer token when `requiresAccessToken` is true; stream line by line (one resource per line); bounded parallelism (2-4 files).
- Store `transactionTime` and use it as the next `_since`: it is the server's consistent cut, unlike your own clock.
- Read the `error` files: partial failures are reported there, not as HTTP errors.
- Make loads idempotent: upsert by resource type + logical id + `meta.versionId`.

## Tests worth writing
| Test | Expectation |
|---|---|
| Launch with `iss` not in allowlist | refused before any redirect |
| Callback with wrong `state` | refused |
| Token response with fewer scopes than requested | dependent features hidden |
| Client assertion with `exp` 10 min ahead | rejected by server (and by your own lint) |
| Export poll receives 429 + Retry-After 30 | next poll ≥ 30 s later |
| Second export | `_since` = previous `transactionTime` |
