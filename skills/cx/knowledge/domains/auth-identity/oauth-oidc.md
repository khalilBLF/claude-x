# OAuth 2 and OpenID Connect in practice

> Read when: adding "Sign in with Google/Apple/Microsoft/GitHub", building an API that accepts access tokens, connecting a SPA or mobile app to an IdP, or adding enterprise SSO (OIDC, SAML, SCIM).

Status check (verified 2026-12-21): OAuth 2.1 is an IETF Internet-Draft (draft-ietf-oauth-v2-1-18, 2026-12-11), not yet an RFC. It folds in today's best practice: PKCE for every client using the authorization code flow, no implicit grant, no resource owner password grant, exact redirect URI matching (a loopback redirect may vary its port), and no tokens in query strings. RFC 9700 (OAuth 2.0 Security Best Current Practice) is the published guidance. Cite the draft as a draft.

## Pick the flow
| Client | Flow | Token storage |
|---|---|---|
| Server-rendered web app | Authorization code + PKCE, confidential client (client secret or private_key_jwt) | Server session; tokens stay on the server |
| SPA | Backend-for-frontend (BFF): the backend runs the code flow and gives the browser a session cookie | No tokens in the browser |
| SPA without a backend | Authorization code + PKCE, public client, short access tokens, rotating refresh tokens | Memory only; accept the XSS risk explicitly |
| Native / mobile | Authorization code + PKCE via the system browser (ASWebAuthenticationSession, Android Custom Tabs), claimed https redirect or loopback | Keychain / Keystore |
| Service to service | Client credentials (or workload identity / mTLS) | Process memory, short TTL |
| TV / CLI without a browser | Device authorization grant (RFC 8628) | OS secure store |

Never use an embedded WebView for login: the app can read the password and IdPs block it.

## Authorization code + PKCE, step by step
1. Generate `code_verifier` (43-128 chars, high entropy) and `code_challenge = BASE64URL(SHA256(verifier))`, method `S256`.
2. Generate `state` (CSRF protection, bound to the user's pre-login session) and, for OIDC, `nonce`.
3. Redirect to the authorization endpoint with `response_type=code`, `client_id`, exact `redirect_uri`, `scope` (`openid email profile` for OIDC), `state`, `nonce`, `code_challenge`, `code_challenge_method=S256`.
4. On callback: compare `state` with the stored value (constant time), reject on mismatch or missing; reject if `error` is present.
5. Exchange `code` + `code_verifier` at the token endpoint (server side for confidential clients).
6. Validate the ID token (below), then create your own session. Throw away the IdP access token unless you call the IdP's APIs.

Use a maintained library for this: `openid-client` (Node), Authlib (Python), `omniauth` with `omniauth_openid_connect` (Ruby), `Microsoft.AspNetCore.Authentication.OpenIdConnect` (.NET), or your auth framework's provider plugin. Hand-written flows miss checks.

## ID token validation (OIDC)
- Signature with a key from the issuer's JWKS (discovered via `/.well-known/openid-configuration`), algorithm from an allowlist.
- `iss` equals the expected issuer exactly; `aud` contains your client id; `azp` equals your client id when there are several audiences.
- `exp` in the future, `iat` reasonable, `nonce` equals the one you sent.
- Identify the user by `(iss, sub)`, never by email: email can change or be reassigned.
- Trust `email` for linking only when `email_verified` is true and the IdP is authoritative for that domain (for example Google for gmail.com). Multi-tenant Microsoft Entra ID: validate the tenant (`tid`) against your allowed list.

## Access tokens for your API
- Resource servers validate: signature, `iss`, `aud` (your API identifier), `exp`, scopes/permissions. Reject tokens meant for another audience even if signed by the same IdP.
- Prefer short lifetimes (minutes) and refresh tokens over long-lived access tokens.
- Opaque tokens need introspection (RFC 7662) with caching; JWT access tokens (RFC 9068 profile) can be validated locally.
- Sender-constrained tokens (DPoP, RFC 9449, or mTLS) stop replay of stolen tokens; worth it for high-value APIs and public clients.

## Refresh tokens
- Rotate on every use: the old refresh token becomes invalid when a new one is issued.
- Detect reuse: if an already-used refresh token arrives, revoke the whole token family and force sign-in.
- Bind refresh tokens to the client and, for public clients, to DPoP keys where supported.
- Absolute lifetime cap (for example 30-90 days) plus idle timeout.
- On logout, revoke at the IdP (RFC 7009) and clear your session.

## BFF pattern (recommended for SPAs)
```
Browser --(cookie: __Host-sid, HttpOnly, Secure, SameSite=Lax)--> BFF --(access token)--> APIs
```
- The BFF stores tokens server-side keyed by the session, refreshes them, and proxies API calls or mints its own internal tokens.
- CSRF protection on BFF endpoints that change state (SameSite plus a custom header or token; see `../security/MODULE.md`).
- The SPA never sees tokens, so XSS can act as the user while the page is open but cannot steal long-lived credentials.

## Account linking and social login
| Case | Action |
|---|---|
| New `(iss, sub)`, email not in DB | Create user |
| New `(iss, sub)`, email exists, `email_verified` true and trusted IdP | Ask the user to sign in to the existing account (or confirm via email link) before linking |
| `email_verified` false or missing | Never auto-link; treat as a separate account |
| Apple "Hide My Email" relay address | Store as-is; it is stable per app; do not expect a real address |
| User removes a provider | Keep at least one sign-in method; require re-auth |

## Pushed authorization requests and other hardening
- PAR (RFC 9126): the client posts the authorization parameters to the IdP first and gets a `request_uri`, so parameters cannot be tampered with in the browser. Use it when the IdP supports it.
- `iss` parameter in the authorization response (RFC 9207) defends against mix-up attacks when you support several IdPs.
- Register redirect URIs per environment; never wildcard; never accept a `redirect_uri` from your own app's query string without an allowlist (open redirect).
- Keep client secrets in a secret store; for public clients there is no secret, which is why PKCE is mandatory.

## Enterprise SSO
- OIDC first; SAML 2.0 when the customer's IdP requires it. Use a maintained SAML library and validate signatures on the assertion, audience, recipient, `NotOnOrAfter`, and `InResponseTo`; reject unsigned assertions and XML with DTDs.
- Map the customer's domain to the connection (home realm discovery); do not let users choose a connection by free text.
- SCIM 2.0 for provisioning: deactivate users and end their sessions when the IdP sends `active: false`.
- Just-in-time provisioning: create the user on first SSO login inside the tenant bound to the connection, never by email domain alone.
- Logout and revocation across apps: OIDC Back-Channel Logout (IdP POSTs a signed `logout_token` with `sid`/`sub` to your endpoint; verify it like an ID token, then kill every local session for that `sid`). For continuous revocation, the OpenID Shared Signals Framework, CAEP and RISC became final specs on 2025-09-02: receive CAEP `session-revoked`, `credential-change`, `assurance-level-change` or `device-compliance-change` events and end or step up sessions in seconds instead of waiting for token expiry.
- High-assurance APIs (open banking, payments): FAPI 2.0 Security Profile, final since 2025-02-19 (PAR, PKCE, sender-constrained tokens, confidential clients): use a certified IdP rather than hand-rolling it.

## Hosted provider notes (verified 2026-12-21)
- Clerk Core 3 (2026-03-03): needs Node 20.9+, `@clerk/clerk-react` became `@clerk/react` and `@clerk/clerk-expo` became `@clerk/expo`, `<Show>` replaces `SignedIn`/`SignedOut`/`Protect`, Clerk Elements is deprecated. Check the upgrade guide for framework minimums.
- Supabase Auth: asymmetric signing keys (ES256 recommended, RS256 available; HS256 shared secret not recommended for production), JWKS at `/auth/v1/.well-known/jwks.json`; verify server-side with `getClaims()` rather than trusting a client session object.
- Firebase Auth: Dynamic Links shut down on 2025-08-25; email link sign-in uses a Firebase Hosting domain set through `linkDomain` in `ActionCodeSettings`.
- Keycloak 26.8.x is the current line (26.8.4 on 2026-12-21 carried 18 CVE fixes, after 26.8.3 earlier in December): a self-hosted IdP is your most exposed server; patch within days, not quarters.
- Sign in with Google on the web runs One Tap and automatic sign-in through the browser's FedCM API (Chrome 117+). If you set a CSP, allow the GIS endpoints or the prompt silently never shows (console: refused connection to `accounts.google.com/gsi/fedcm.json`); in cross-origin iframes add `allow="identity-credentials-get"` on every parent frame; the browser, not your CSS, positions the prompt; `isDisplayMoment()`-style callbacks are gone.

## Debugging table
| Error | Likely cause |
|---|---|
| `redirect_uri_mismatch` | Trailing slash, scheme, host or port differs from the registered value |
| `invalid_grant` on code exchange | Code reused, expired, PKCE verifier mismatch, or different redirect URI than step 3 |
| `invalid_client` | Wrong secret, wrong auth method (basic vs post vs private_key_jwt) |
| ID token `nonce` mismatch | Nonce not stored per attempt, or two tabs racing |
| Token valid but API says 401 | Wrong `aud`, clock skew, JWKS not refreshed after key rotation |
| Works in dev, fails behind proxy | App builds callback URL from internal host/scheme; set trusted proxy headers |

Sources: https://developers.google.com/identity/gsi/web/guides/fedcm-migration , https://openid.net/three-shared-signals-final-specifications-approved/ , https://openid.net/specs/openid-caep-1_0-final.html , https://openid.net/fapi-2-security-profile-attacker-model-final-specifications-approved/ , https://www.keycloak.org/2026/12/keycloak-2684-released , https://datatracker.ietf.org/doc/draft-ietf-oauth-v2-1/ , https://clerk.com/changelog/2026-03-03-core-3 , https://supabase.com/docs/guides/auth/signing-keys , https://firebase.google.com/docs/auth/android/email-link-migration , https://www.keycloak.org/2026/11/keycloak-2682-released
