# Machine, API-key and AI-agent identity

> Read when: issuing API keys or personal access tokens, service-to-service auth, CI deploying to a cloud without stored secrets, building or calling an MCP server that needs OAuth, letting an AI agent act for a user, or defending sessions against stolen cookies. Facts verified 2026-12-21; own words.

Most auth bugs in 2025-2026 are not in the login form: they are long-lived keys, tokens accepted for the wrong audience, and agents that forward a user's token to places it was never meant for.

## Pick the credential
| Caller | Credential | Lifetime | Never |
|---|---|---|---|
| Person in your browser app | Server session cookie (or BFF) | sliding hours, absolute days | token in `localStorage` |
| Third-party app acting for a user | OAuth code + PKCE, scoped access token + rotating refresh | access minutes | password sharing, implicit flow |
| Customer script / integration | API key with scopes, expiry, owner | months, rotatable | one global key per account |
| Your service -> your service | Workload identity (cloud IAM, SPIFFE mTLS) or client credentials with `private_key_jwt` | minutes | a shared static secret in every service |
| CI job -> cloud | OIDC federation (job token exchanged for cloud credentials) | one job | cloud keys stored as CI secrets |
| AI agent / MCP client -> your API | OAuth with `resource` indicator and narrow scopes | minutes | the user's own session cookie or a pasted key |
| Agent -> downstream API on the user's behalf | Token exchange (RFC 8693) for a new, audience-bound token | minutes | passing the inbound token through |

## API keys done like GitHub does
GitHub's token format (2021, still the model to copy) shows the design: a type prefix plus `_` (`ghp_`, `gho_`, `ghs_`...), about 178 bits of random body, and a CRC32 checksum in the last 6 characters, base62. The prefix lets secret scanners find leaks with few false positives; the checksum lets them discard random look-alikes offline.
1. Format `<product>_<type>_<random>` with 32+ random bytes from a CSPRNG and a short checksum. Never derive keys from user ids or timestamps.
2. Store only a hash. A high-entropy key does not need bcrypt/argon2: SHA-256 (or HMAC-SHA-256 with a server pepper) is fine and keeps lookup O(1) by an indexed hash column. Low-entropy secrets (passwords, 6-digit codes) are the opposite case.
3. Show the key once at creation. Keep a non-secret display id (prefix + last 4) for the UI and logs.
4. Every key has an owner (user or service account, not "the org"), scopes, an expiry, `last_used_at`, and optional IP/origin restrictions. Default expiry exists; "never expires" is an explicit choice.
5. Rotation = two keys valid at once: create new, deploy, watch `last_used_at` of the old one drop to zero, revoke.
6. Rate-limit per key and alert on use from a new ASN/country for high-privilege keys.
7. Publish your prefix to secret scanners (GitHub's secret scanning partner program) so leaked keys are reported and revoked automatically.
8. Keys are bearer secrets: send them in a header (`Authorization: Bearer` or a custom header), never in a URL; compare hashes, not plaintext.

## Service to service
- Prefer platform identity: cloud IAM roles for workloads, Kubernetes service account tokens projected with an audience, or SPIFFE/SPIRE mTLS identities. The platform rotates them; you never see a long-lived secret.
- When you run your own authorization server: client credentials with `private_key_jwt` (RFC 7523) instead of a client secret, so the secret never travels.
- One audience per downstream service; a token minted for `billing` must be rejected by `email`. Validate `aud` on every service, not only at the gateway.
- Propagate the end-user identity separately from the service identity (a signed internal header or an exchanged token). "Internal network = trusted" turns one SSRF into full access.

## CI to cloud without stored keys (OIDC federation)
- GitHub Actions: the job needs `permissions: id-token: write`; the token issuer is `https://token.actions.githubusercontent.com`. The cloud trust policy exchanges it for short-lived credentials.
- The trust policy is the security boundary. Pin `aud` and the full `sub` (repository plus branch, tag or environment, for example `repo:org/app:environment:production`). A wildcard on the repository or a check on the owner alone lets any repo or branch of that org deploy.
- Gate production with a protected environment so `sub` carries the environment name and reviewers apply.
- Delete the old static cloud keys after the switch; a leftover key keeps the risk you removed.

## MCP servers and clients (spec 2026-07-28; 2025-11-25 differences noted)
MCP authorization applies to HTTP transports; stdio servers take credentials from the environment instead. 2026-07-28 made the protocol stateless (no `initialize` handshake, no `Mcp-Session-Id`): never treat a transport session as an auth session; authorize every request from its bearer token. What the spec requires, in short:
**Server (resource server)**
- Publish OAuth Protected Resource Metadata (RFC 9728) listing at least one `authorization_servers` entry, at `/.well-known/oauth-protected-resource` (root) or with the MCP path appended, and/or point to it from a `401` with `WWW-Authenticate: Bearer resource_metadata="...", scope="..."`.
- Validate every token: signature, expiry and that it was issued for this server (audience = the server's canonical URI, RFC 8707). Invalid or expired -> `401`.
- Missing scope at runtime -> `403` with `error="insufficient_scope"`, the needed `scope`, and `resource_metadata`; include scopes the client already has so step-up does not drop them.
- Never accept tokens meant for another resource and never forward the client's token upstream; call upstream APIs with their own token (token passthrough is explicitly forbidden).
- Keep `scopes_supported` minimal (what basic use needs); ask for more via step-up.
**Client**
- Send `resource=<canonical server URI>` on both the authorization and token request, whether or not the AS supports it. Canonical form: scheme + host (+ port/path when needed), lowercase, no fragment, no trailing slash.
- PKCE with `S256`; refuse to proceed when the AS metadata lacks `code_challenge_methods_supported`.
- Record the AS `issuer` with the PKCE verifier; on the callback validate `iss` per RFC 9207 before redeeming the code (new MUST in 2026-07-28): exact string compare, reject when the AS advertises `authorization_response_iss_parameter_supported` and `iss` is missing, never display a mismatched response's `error_description`.
- Registration: Client ID Metadata Documents (HTTPS URL as `client_id`, AS advertises `client_id_metadata_document_supported`) is the SHOULD; pre-registration where it exists; Dynamic Client Registration is deprecated as of 2026-07-28 (kept for older ASes; if used, send a correct `application_type`).
- Key stored client credentials by issuer; never reuse them with another AS; re-register when the AS changes.
- Scope selection: the `scope` in the 401 challenge first, else `scopes_supported`; on `insufficient_scope` request the union of old and new scopes, retry a few times at most. `offline_access` is a client choice, not a resource requirement.
- Tokens only in the `Authorization` header on every request, never in the query string; refresh tokens rotate for public clients.
**Authorization server accepting metadata-document clients**
- Fetching a client-supplied URL is an SSRF vector: block private ranges, cap size and time, cache by HTTP headers.
- A `localhost` redirect cannot prove which client it is: anyone can present a real client's metadata URL and listen on a local port. Show the redirect host on the consent screen and warn on localhost-only clients.
- MCP proxies that use one static client id upstream must get user consent per dynamically registered client before forwarding (confused deputy).

## Agents acting for a user
- Separate identities: the agent has its own client id; the user grants it scopes. Audit logs record both (`sub` = user, `act`/client = agent), so "who did this" has an answer.
- Downstream calls use token exchange (RFC 8693: `grant_type=urn:ietf:params:oauth:grant-type:token-exchange`, `subject_token` = user's token, optional `actor_token` = agent, `audience`/`resource` = target). The new token is narrower and shorter-lived than the inbound one and carries an `act` claim.
- Scope tools, not just APIs: `calendar.read` for summaries, a separate scope for sending invites. Destructive or money-moving tools need a fresh human confirmation, not a standing grant.
- Treat everything the agent reads (pages, mails, tool output) as untrusted input that may try to make it call tools; authorization is checked at the API on every call, never inferred from the prompt.
- Revoke per agent: the user must be able to see and cut one agent's grant without logging out everywhere.

## Stolen session cookies (infostealers)
Malware that copies browser cookies bypasses passwords, passkeys and MFA; the session is the target.
- Device Bound Session Credentials (DBSC): per Google (2026-04-09), public for Windows users in Chrome 146, macOS to follow. The browser holds a TPM/Secure Enclave key; your backend adds a registration endpoint and a refresh endpoint, and issues short-lived cookies that are renewed only when the browser proves key possession, so a copied cookie dies quickly. Designed in the W3C WebAppSec WG; Okta took part in the trials.
- Without DBSC: short idle timeouts for high-value apps, re-auth or step-up for sensitive actions (`MODULE.md` rule 12), a "your sessions" page with per-device revoke, alerts on a session suddenly used from a new country/ASN, and invalidate all sessions on password or MFA change.
- Never treat a session as stronger than how it started: store `amr`/`acr` and `auth_time` on the session and check them before sensitive actions.

## Symptom -> first three checks
| Symptom | Check first |
|---|---|
| API key leaked in a public repo | revoke now; search logs by key id for use since commit time; is the prefix registered with secret scanning? |
| Service B accepts tokens meant for service A | `aud` validated in B?; one shared signing key with no audience?; gateway-only validation? |
| CI can deploy from any branch | trust policy `sub` wildcard?; environment protection?; leftover static keys in secrets? |
| MCP client loops on 401 | `WWW-Authenticate` has `resource_metadata`?; token `aud` equals canonical URI (trailing slash, port)?; PKCE methods in AS metadata? |
| MCP client gets 403 after granting | `insufficient_scope` lists all needed scopes?; client retries step-up a bounded number of times? |
| Agent did something the user never asked | tool scopes too broad?; confirmation step missing?; was the instruction inside fetched content? |
| User logged in from two countries at once | cookie theft: revoke sessions, check device list, offer passkey + DBSC-backed sessions |

## Sources
- https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization ; changelog https://modelcontextprotocol.io/specification/2026-07-28/changelog
- https://github.blog/engineering/platform-security/behind-githubs-new-authentication-token-formats/
- https://blog.google/security/protecting-cookies-with-device-bound-session-credentials/
- https://www.rfc-editor.org/rfc/rfc8693 (token exchange), https://www.rfc-editor.org/rfc/rfc8707 (resource indicators), https://datatracker.ietf.org/doc/html/rfc9728 (protected resource metadata)
