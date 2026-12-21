# Auth and identity

> Load when: sign-up, login, sessions, OAuth/OIDC, SSO, social login, passkeys/WebAuthn, MFA/TOTP, magic links, roles and permissions, multi-tenant access, RLS policies; `better-auth`, `next-auth`/Auth.js, `@clerk/*`, Supabase Auth, Firebase Auth, Keycloak, `django-allauth`, Devise, ASP.NET Core Identity, OpenFGA, Cedar. Skip when: generic web hardening or password hashing parameters only (`../security/MODULE.md` has them), API keys between your own services with no users. Pairs with: `security`, `cryptography-engineering` (keys, token signing), `backend`, `mobile`, `privacy-compliance`. Verified: 2026-12-21.

## Inspect first
1. Who owns identity: a library (Better Auth, Auth.js, allauth, Devise, ASP.NET Identity), a hosted provider (Clerk, Supabase, Firebase, Auth0, Cognito, Keycloak) or custom code. Find its config and version in the lockfile.
2. Session model: server sessions (cookie with opaque id) or tokens (JWT in cookie/header). Where tokens live in browsers and mobile apps; refresh and revocation path.
3. Every place authorization is decided: middleware, route guards, service layer, database (RLS), UI-only checks. List the gaps.
4. Tenancy: how a request's tenant/org is chosen and whether every query filters on it.
5. Account lifecycle: sign-up, email verification, password reset, account linking, MFA enrolment/recovery, deletion. Who can reach each without being signed in.
6. External IdPs: redirect URIs registered, PKCE, `state`/`nonce` handling, which claims are trusted (email verified?).
7. Secrets: OAuth client secrets, signing keys, `service_role`/`sb_secret_` keys; confirm none reach a browser bundle or mobile binary.
8. Tests: is there a test per role that proves denied access, not only allowed access?

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| JS/TS self-hosted auth | Better Auth 1.x (1.7.31 on npm, 2026-12-19) | Existing Auth.js apps: keep (security fixes only since 2025-09); Lucia is deprecated (learning resource) |
| Hosted auth | Clerk (Core 3, Node 20.9+), Supabase Auth, Firebase Auth, Keycloak 26.x (self-host) | Enterprise SSO-heavy B2B: a provider with SAML/SCIM built in |
| Python / Ruby / .NET | django-allauth 65.x, Devise 5.x, ASP.NET Core Identity (.NET 10 has passkeys) (verified 2026-12) | |
| Browser sessions | HttpOnly, Secure, SameSite=Lax cookie with opaque session id, server-side store | Stateless JWT only for API-to-API or when you accept delayed revocation |
| Third-party login | OIDC authorization code + PKCE, exact redirect URIs (OAuth 2.1 draft-18 rules) | none for new code; no implicit, no password grant |
| Primary factor | Passkeys (WebAuthn) + password fallback following NIST SP 800-63B-4 | Passwordless-only for consumer apps that accept recovery by email link |
| MFA | Passkey or TOTP; recovery codes; SMS only as restricted fallback | Regulated apps: phishing-resistant only |
| Authorization | RBAC in code for few roles; ReBAC (OpenFGA, CNCF incubating) or policy engine (Cedar) when sharing/hierarchies grow | Oso OSS library is archived: do not start new projects on it |
| Supabase keys | `sb_publishable_` in clients (RLS applies), `sb_secret_` server only | legacy anon/service_role keys are deprecated (early 2027) |

## Rules
1. Authorize on the server for every request and every object (owner, tenant, role), because UI hiding and route-level checks miss direct API calls (IDOR).
2. Default deny: a new route, policy or table starts closed, because forgotten checks fail open otherwise.
3. Regenerate the session id at login, privilege change and MFA completion, and invalidate sessions on password change and logout, because fixation and stolen sessions outlive the event.
4. Keep browser tokens out of `localStorage`; use HttpOnly cookies or a backend-for-frontend, because any XSS reads storage.
5. Validate every JWT fully: signature with an allowlisted algorithm, `iss`, `aud`, `exp`, `nbf`, key from a pinned JWKS URL, because `alg` confusion and wrong-audience tokens are common bypasses.
6. Use authorization code + PKCE with `state` and (OIDC) `nonce`, exact redirect URI match, because open redirects and code injection steal accounts.
7. Link a social identity to an existing account only when the IdP asserts a verified email and the user proves control of the existing account, because unverified email claims enable takeover.
8. Make reset, magic-link and verification tokens single-use, short-lived, hashed at rest and bound to the user, because a leaked link must not stay valid.
9. Return the same response and timing for "user exists" and "user does not exist" on login, sign-up and reset, because enumeration feeds credential stuffing.
10. Rate-limit and add friction per account and per IP on login, MFA, reset and OTP verification (NIST allows at most 100 consecutive failures), because online guessing is cheap.
11. Store authorization data (roles, tenant) where users cannot write it: Supabase `app_metadata`, not `user_metadata`, because user-editable claims are self-granted privileges.
12. Require re-authentication (or a fresh MFA) for sensitive actions: email/password change, MFA removal, payout details, deleting the account, because a hijacked session should not lock out the owner.
13. Write a deny test per role for each protected resource, because only negative tests prove authorization.
14. Log auth events (login, failure, MFA change, role change, token refresh reuse) without secrets or full tokens, because incident response needs them.

**Expert moves:**
- Pick session limits by assurance level (NIST 63B-4: AAL2 24 h overall / 1 h idle, AAL3 12 h / 15 min) and use step-up for sensitive actions instead of short sessions everywhere.
- Revocation is a design input: server sessions for browsers; for JWT APIs 5-15 min access tokens, rotating refresh families, and a per-user `tokens_valid_after` kill switch.
- Treat account recovery and support-desk resets as the main MFA bypass: delays + notifications on every channel, recovery codes, two-person approval for admins.
- Email change: step-up, confirm the new address, notify the old one with a freeze link.
- Breached-password check (HIBP range API, k-anonymity) on set/change; per-account plus global failure-ratio alerts for stuffing.
- Migrate password hashes lazily (verify old, rehash on login); never force a bulk reset.
- Grow passkeys without prompts: conditional create right after password login, then keep provider lists true with the Signal API (Chrome 132+) on delete and every sign-in.
- Enterprise SSO: subscribe to CAEP `session-revoked`/`credential-change` (final 2025-09) or OIDC back-channel logout, so IdP offboarding kills your sessions in seconds.
- One authorization function per resource type, called from every entry point (HTTP, jobs, webhooks, admin tools), with a deny test per role.

## Patterns
**Better Auth server (TypeScript).**
```ts
import { betterAuth } from 'better-auth';
import { passkey } from '@better-auth/passkey';           // client: passkeyClient from '@better-auth/passkey/client'
export const auth = betterAuth({
  database: pool,                                         // your Postgres pool / adapter
  emailAndPassword: { enabled: true, requireEmailVerification: true },
  socialProviders: { google: { clientId: env.GOOGLE_ID, clientSecret: env.GOOGLE_SECRET } },
  plugins: [passkey({ rpID: 'example.com', rpName: 'Example' })],
});
// app/api/auth/[...all]/route.ts
// import { toNextJsHandler } from 'better-auth/next-js'; export const { GET, POST } = toNextJsHandler(auth);
```
Option names can shift between 1.x minors: check the installed version's types.

**Object-level check in the service layer.**
```ts
async function getInvoice(user: User, id: string) {
  const inv = await db.invoice.findFirst({ where: { id, orgId: user.orgId } }); // tenant in the query
  if (!inv) throw new NotFound();                       // same error for "missing" and "not yours"
  if (!can(user, 'read', inv)) throw new NotFound();
  return inv;
}
```

**Supabase RLS policy shape.**
```sql
alter table documents enable row level security;
create policy "members read org documents" on documents for select to authenticated
using ( org_id in (select org_id from private.memberships where user_id = (select auth.uid())) );
create index on documents (org_id);
```
`(select auth.uid())` is evaluated once per statement; helpers that bypass RLS go in a non-exposed schema as `security definer` with `set search_path = ''`. Server code verifies sessions with `supabase.auth.getClaims()` against the project JWKS (`/auth/v1/.well-known/jwks.json`) when asymmetric signing keys are on.

**JWT verification with jose.**
```ts
import { createRemoteJWKSet, jwtVerify } from 'jose';
const JWKS = createRemoteJWKSet(new URL('https://idp.example.com/.well-known/jwks.json'));
const { payload } = await jwtVerify(token, JWKS, { issuer: 'https://idp.example.com', audience: 'api://orders', algorithms: ['ES256', 'RS256'] });
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| User reads another tenant's records by changing an id | Query filters by id only (IDOR) | Tenant/owner in every query + object check; deny tests |
| Admin page hidden but API works for normal users | Authorization only in UI | Server-side guard on every handler |
| Logged out user still has access | Stateless JWT with long `exp`, no revocation | Short access tokens + refresh rotation, or server sessions |
| `invalid_grant` / redirect mismatch after deploy | Redirect URI not exact (trailing slash, http vs https, port) | Register exact URIs per environment |
| Account takeover via Google/Apple login | Linking on unverified email | Require `email_verified` and proof of the existing account |
| Login CSRF / mixed-up accounts | Missing `state` check | Random `state` bound to the session, compared on callback |
| Supabase table readable by anyone | RLS not enabled or policy `using (true)` | Enable RLS, write per-role policies, run advisors |
| Supabase works locally, 401 from browser in prod | `sb_secret_` used in client | Publishable key in clients, secret key server-only |
| Users escalate role | Role read from `user_metadata` or client-editable claim | `app_metadata`/server table; re-check on server |
| Passkey fails on one domain | RP ID / origin mismatch (subdomain, port, second brand domain) | RP ID = registrable domain; allowed origins list; other domains via `/.well-known/webauthn` related origins (max 5 labels) |
| Deleted passkey still offered, login 404s | Provider never told | `signalUnknownCredential` on failure, `signalAllAcceptedCredentials` after delete |
| Password reset link works twice or forever | Token not single-use or no expiry | Hash, single-use, short TTL, invalidate on use |
| Clerk upgrade breaks imports | Core 3 renamed packages (`@clerk/react`, `@clerk/expo`) and replaced `SignedIn`/`Protect` with `<Show>` | Follow the Core 3 upgrade guide |
| Firebase email link sign-in stops working | Dynamic Links shut down 2025-08-25 | Use a Hosting domain via `linkDomain` in ActionCodeSettings |

## Security
OWASP basics (hashing parameters, cookie prefixes, CSRF, JWT pitfalls, reset flows) live in `../security/MODULE.md`; do not restate them. Identity-specific:
- NIST SP 800-63B-4 (final 2025-07): passwords at least 15 characters when single-factor, 8 with MFA; accept at least 64; no composition rules or forced rotation; check against breached lists; SMS/phone OTP is restricted and email is not an allowed out-of-band channel.
- OAuth 2.1 is still an Internet-Draft (draft-18, 2026-12-11), not an RFC: cite it as a draft; RFC 9700 is the current security BCP.
- Refresh tokens for public clients: rotate on every use and revoke the family on reuse.
- Mobile: system browser (ASWebAuthenticationSession / Custom Tabs) for OAuth, never an embedded WebView; tokens in Keychain/Keystore (`../mobile/MODULE.md`).
- Admin impersonation: explicit, time-limited, logged, visible banner, no access to secrets.
- SCIM/SSO deprovisioning must end active sessions, not only block new logins.

## Performance
- Cache JWKS (Supabase edge-caches it about 10 min); no provider round-trip per request.
- Session lookups: index the id, keep rows small, expire by TTL or sweeper.
- RLS: index columns used in policies, wrap `auth.uid()` in `select`, avoid joins in policies (use `in (select ...)` with indexed membership tables).
- ReBAC checks: batch with ListObjects/ListUsers or check-many instead of N+1 checks in list endpoints.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Fixed an auth bug | `node "${CLAUDE_SKILL_DIR}/kit/redgreen.mjs"` | deny test red before, green after |
| Unauthenticated surface | `node "${CLAUDE_SKILL_DIR}/kit/api.mjs" . --read-only` | anonymous 2xx on protected ops = FAIL |
| Role matrix | integration tests: each role x each resource x each verb, expected allow/deny | PASS/FAIL |
| Cross-tenant | user of org A requests org B ids -> 404 | PASS/FAIL |
| Supabase RLS | `supabase test db` (pgTAP) or SQL run as `authenticated` with a set `request.jwt.claims` | PASS/FAIL |
| Login flow e2e | `node "${CLAUDE_SKILL_DIR}/kit/smoke.mjs"` / Playwright with test IdP | PASS/FAIL |
| Gate | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` | PASS/FAIL |
Report which IdP flows were tested against a real provider and which were mocked.

## Review checklist
- [ ] Server-side authorization with tenant/owner in every query; deny tests per role and cross-tenant.
- [ ] Session id rotated on login/privilege change; sessions revoked on password change/logout; no tokens in `localStorage`.
- [ ] JWT: algorithms, issuer, audience, JWKS URL pinned. OAuth: code + PKCE, `state`, `nonce`, exact redirect URIs.
- [ ] Linking needs verified email + proof of the existing account; reset/magic tokens hashed, single-use, short-lived.
- [ ] No user enumeration; rate limits on login, OTP, reset; authz claims not user-writable.
- [ ] Re-auth for sensitive changes; auth events logged without secrets.

## Go deeper
- `oauth-oidc.md`: authorization code + PKCE flow, OIDC validation, refresh rotation, BFF pattern, mobile/native, SSO/SAML/SCIM notes.
- `passkeys-mfa.md`: WebAuthn with SimpleWebAuthn and ASP.NET Identity, RP ID and related origins, conditional create, Signal API, TOTP, recovery, NIST 800-63B-4 numbers.
- `authorization-models.md`: RBAC vs ABAC vs ReBAC, OpenFGA and Cedar models, multi-tenant patterns, Supabase RLS deep dive, testing a permission matrix.
- `machine-agent-identity.md`: open for API key design (format, hashing, rotation), service-to-service and CI OIDC federation, MCP server/client OAuth (spec 2026-07-28: CIMD over deprecated DCR, RFC 9207 `iss` check), agents acting for users (token exchange), stolen-cookie defence (DBSC).
- `sessions-lifecycle-recovery.md`: open for session timeouts per AAL, session store and revocation design, device lists, credential stuffing and sign-up abuse, email change, account recovery and support resets, deletion/re-registration, B2B invites and domain capture, migrating auth stacks and password hashes.

## Sources
- https://pages.nist.gov/800-63-4/sp800-63b/authenticators , https://pages.nist.gov/800-63-4/sp800-63b/aal/
- https://datatracker.ietf.org/doc/draft-ietf-oauth-v2-1/
- https://better-auth.com/blog/authjs-joins-better-auth
- https://better-auth.com/changelog
- https://www.better-auth.com/docs/plugins/passkey
- https://clerk.com/changelog/2026-03-03-core-3
- https://supabase.com/docs/guides/api/api-keys.md
- https://supabase.com/docs/guides/auth/signing-keys
- https://supabase.com/docs/guides/database/postgres/row-level-security
- https://firebase.google.com/docs/auth/android/email-link-migration
- https://github.com/lucia-auth/lucia
- https://github.com/osohq/oso
- https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization ; https://developer.chrome.com/docs/identity/webauthn-conditional-create ; https://openid.net/specs/openid-caep-1_0-final.html
