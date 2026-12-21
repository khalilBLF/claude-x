# Provider auth and tokens (client side)

> Read when: your code holds credentials for someone else's API: "connect your Google/GitHub/Shopify account", client credentials for a partner API, API keys, signed requests, token refresh bugs, users getting disconnected. Login for your own users and OAuth server design: `../auth-identity/MODULE.md` (`oauth-oidc.md`, `machine-agent-identity.md`).

## Pick the grant
| Situation | Grant | Notes |
|---|---|---|
| Your server calls a provider as itself | API key or OAuth client credentials | Cache the token until expiry; one token per audience/scope set |
| Your app acts for a user or tenant | Authorization code + PKCE S256, offline access | RFC 9700: PKCE for public clients, recommended for confidential ones; password grant forbidden |
| CLI, TV, device without a browser | Device authorization grant (RFC 8628) | Poll at the server's `interval`; back off on `slow_down` |
| GitHub automation for an org | GitHub App installation token | Short-lived (1 h): mint per job, never store long term |
| Provider offers only long-lived keys | Key in a secret manager, scoped and IP/referrer-restricted where possible | Rotate with two active keys |

Google returns a refresh token only on the first consent for `access_type=offline`; if you lost it, you need `prompt=consent` again. Refresh tokens also die after 6 months unused, on password change when Gmail scopes are granted, after 7 days while the consent screen is in "Testing" (unless only basic profile scopes), and the 101st token for the same account and client silently kills the oldest (Google OAuth docs, read 2026-12). Every one of these looks like "random disconnects" in support tickets.

## Credential storage
```sql
CREATE TABLE provider_credentials (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, provider text NOT NULL,
  external_account_id text NOT NULL,           -- the provider's user/org id, not the email
  granted_scopes text[] NOT NULL,              -- from the token response, may differ from requested
  access_token_enc bytea, refresh_token_enc bytea, key_id text NOT NULL,
  expires_at timestamptz,                      -- received_at + expires_in
  refresh_lease timestamptz,                   -- cross-process single-flight
  status text NOT NULL DEFAULT 'active',       -- active | reconnect_required | revoked
  version int NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, provider, external_account_id));
```
- Encrypt tokens with envelope encryption (data key from KMS, `key_id` stored) so a DB dump is not a set of live sessions.
- Key the row by the provider's account id: emails change and one user can connect two accounts.
- Record granted scopes from the response; check them before calling an endpoint that needs more and ask for incremental consent instead of failing with 403 later.

## Refresh algorithm (multi-process)
1. Read the row. If `expires_at - now() > skew` (60 s, or 10% of the lifetime for short tokens), use the access token.
2. Take the lease: `UPDATE ... SET refresh_lease = now() + interval '30 seconds' WHERE id = $1 AND (refresh_lease IS NULL OR refresh_lease < now()) RETURNING version`. No row: another worker is refreshing; sleep 200-500 ms and go to 1 (bounded loop).
3. Call the token endpoint outside any transaction.
4. Save new access token, new refresh token (if rotated) and `expires_at` with `version = version + 1`, clear the lease, in one statement.
5. On `invalid_grant`: re-read the row first. If `version` moved, a sibling refreshed with the rotated token: use theirs. Only otherwise set `status = 'reconnect_required'`, stop the sync for that tenant, and tell the user.

Classification of token-endpoint answers:
| Answer | Meaning | Action |
|---|---|---|
| `invalid_grant` | Refresh token expired, revoked or already rotated | Step 5; never retry blindly |
| `invalid_client` | Wrong client id/secret, secret rotated | Config incident: page someone; do not mark users disconnected |
| `invalid_scope` | Scope no longer allowed | Re-consent with fewer scopes |
| 5xx, timeout, `temporarily_unavailable` | Provider trouble | Retry with backoff; keep using the old access token until it expires |

API call returning 401 with a fresh token: refresh once and retry once per request, then surface the error; a refresh loop on every 401 hammers the token endpoint (GitHub caps OAuth token requests at 2,000 per hour per app).

## Libraries
- TypeScript: `openid-client` 6 (functional API over `oauth4webapi` 3: discovery, `refreshTokenGrant`, `clientCredentialsGrant`) (verified 2026-12). It refreshes on request only; the single-flight and storage above are yours.
- Python: Authlib 1.9 `OAuth2Session`/`AsyncOAuth2Client` with `token_endpoint` and an `update_token` callback that writes the rotated token; it refreshes when the token is expired but does not coordinate processes (verified 2026-12).
- Go: `golang.org/x/oauth2` `TokenSource` caches and refreshes per process; wrap it with `oauth2.ReuseTokenSource` and persist from a custom `TokenSource` that saves on change.
- Provider SDKs (Google, Octokit, Shopify) often refresh internally: check whether they expose the rotated token to you, or your stored copy goes stale.

## Client credentials and API keys
- Cache the access token in memory per process (or Redis) until `expires_at - skew`; fetching a token per request is the most common cause of token-endpoint rate limits.
- API keys go in a header (`Authorization: Bearer`, `X-API-Key`), not the query string, unless the provider requires query keys (some maps APIs); then restrict the key by referrer or IP in the provider console.
- Two active keys for rotation: deploy the new key, verify traffic on it, revoke the old one.
- One credential per environment and per service; a shared key makes revocation an outage.

## Signed requests
- AWS SigV4 and similar: use the official signer; hand-rolled canonical strings break on header order, encoding and empty query values. Clock skew over a few minutes yields 403 (AWS `RequestTimeTooSkewed`): run NTP.
- HMAC request signing (some fintech and logistics APIs): sign the exact bytes you send; serialise once, sign, send that buffer.
- mTLS (banks, open banking, some government APIs): keep client certs in the secret store, track expiry dates, alert 30 days before.

## Connection lifecycle
- Disconnect: call the provider's revoke endpoint when it has one, then delete tokens; keep the audit row.
- Webhook subscriptions that expire (Microsoft Graph subscriptions, Google Calendar watch channels): store their expiry and renew with a scheduled job well before it lapses.
- Account deletion on the provider side arrives as `invalid_grant` or a webhook; both flip `status` and stop jobs.
- Show "Reconnect" in the UI for `reconnect_required`; silent sync failure for weeks is the usual outcome otherwise.

## Tests
- Concurrency test: 20 parallel calls with an expired token produce exactly one token-endpoint request.
- Rotation test: first refresh returns a new refresh token; the old one then fails with `invalid_grant`; a sibling process must pick up the new one.
- Crash test: kill between token response and save, then assert the next run marks reconnect only when the provider rejects the old refresh token.
- Never record real token-endpoint responses in cassettes; use hand-written fixtures.

## Sources
- https://www.rfc-editor.org/rfc/rfc9700
- https://developers.google.com/identity/protocols/oauth2
- https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
- https://datatracker.ietf.org/doc/draft-ietf-oauth-v2-1/ (OAuth 2.1 still an Internet-Draft: -18, 11 December 2026)
