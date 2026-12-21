# Sessions at scale, account lifecycle, recovery and auth migrations

> Read when: designing session lifetimes and revocation ("sign out everywhere", device list, remember-me), choosing timeouts per assurance level, handling email/phone change, account recovery and support-desk resets, account deletion and re-registration, sign-up abuse and credential stuffing, or migrating auth stacks (Auth.js/Lucia/Firebase/Cognito to another, password-hash upgrades). OAuth/OIDC mechanics: `oauth-oidc.md`; factors and NIST authenticator numbers: `passkeys-mfa.md`; generic cookie/CSRF/hash parameters: domain `security`; crypto primitives: domain `cryptography-engineering`. Verified: 2026-12-19 (NIST SP 800-63B-4 session and AAL pages).

## Session lifetimes: pick by assurance, not by habit
NIST SP 800-63B-4 reauthentication limits:
| Level (typical app) | Overall limit | Inactivity limit | Reauth after inactivity |
|---|---|---|---|
| AAL1 (content, low-risk consumer) | 30 days recommended | optional | any factor |
| AAL2 (accounts with money, personal data, B2B SaaS) | 24 h recommended | 1 h recommended | password or biometric + the session secret allowed |
| AAL3 (admin consoles, high-value) | 12 h required | 15 min recommended | full authentication again |
Consumer apps that want "stay signed in for months" are choosing AAL1 for the session: then gate sensitive actions with step-up (fresh passkey/MFA within the last 5-15 minutes) instead of shortening every session.

Session secret rules from the same document that change code: at least 64 bits from an approved RNG, generated at the authentication event, invalidated at logout, never in Local Storage; cookies `Secure`, `HttpOnly`, `__Host-` prefix with `Path=/`, `SameSite=Lax` or `Strict`, opaque id only; cookie `Expires` must not be the timeout mechanism (enforce timeouts server-side); a session never claims a higher AAL than the authentication that created it.

## Session store design
| Need | Design |
|---|---|
| Revocation within seconds | Server-side sessions (opaque id -> row/Redis key); every request checks the store; cache positive lookups for at most a few seconds |
| Stateless API tokens | Access JWT 5-15 min + rotating refresh token; revoke by deleting the refresh family; per-user `tokens_valid_after` timestamp checked against `iat` for emergency "kill all" |
| Device list / "sign out everywhere" | Session row holds `user_id`, `created_at`, `last_seen_at`, `aal`, `amr` (methods used), coarse device/UA label, IP region; never full IP history in the UI |
| Remember-me | A separate long-lived device token that can only *restart* an AAL1 session or satisfy AAL2 reauth after inactivity, never bypass the overall limit or step-up |
| Concurrent session cap | Count active rows per user; evict oldest or prompt; required for some licensing models, rarely for security |
Write `last_seen_at` at most once per minute per session (debounce) or the session table becomes your hottest write path. Index `(user_id)` and `(expires_at)` for sweeps; store only a hash of the session id if the table could leak (then a DB dump cannot hijack sessions).

Events that must revoke: password change or reset (all other sessions), MFA reset, email change confirmation (others), role demotion (sessions of that user re-evaluated), SSO/SCIM deprovisioning (all), account deletion (all), suspected compromise (all + refresh families). Rotate the session id (keep the session) at login, privilege elevation and step-up.

## Credential stuffing and sign-up abuse
- Check new and changed passwords against breached corpora: Have I Been Pwned's range API takes the first 5 hex chars of the SHA-1 and returns suffixes (k-anonymity), send `Add-Padding: true`; block or warn, never log the password or the hash prefix with the user id.
- Throttle by account *and* by IP/ASN/device; stuffing spreads across residential proxies, so per-account failure counters plus global anomaly alerts (failure ratio spikes) beat per-IP limits alone.
- Make the failure path as expensive as success (same hashing work, same response, same timing) so attackers cannot cheaply validate usernames.
- Sign-up abuse (free-tier farming, spam): bot challenge (Turnstile/hCaptcha/reCAPTCHA) on sign-up, disposable-domain list as a risk signal (not a hard block), email verification before granting resources, per-IP/device velocity, and delayed quotas for unverified accounts.
- Passkeys and magic links remove passwords from stuffing entirely; prompt passkey enrolment right after a successful password login.

## Changing identifiers (email, phone, username)
1. Require a fresh step-up (recent passkey/MFA or password) to start the change.
2. Send a confirmation link to the *new* address; apply only after it is clicked (proves control).
3. Notify the *old* address immediately with a "this wasn't me" link that freezes the change and starts recovery; keep the old address as a recovery contact for a grace period (e.g. 7-30 days).
4. Re-check uniqueness at confirmation time under a unique index on the normalized identifier (case-folded email; domain `arabic-rtl-i18n`/`arabic-nlp` for Arabic usernames and confusables).
5. Update IdP-linked identities carefully: a social login's email changing at the IdP must not silently change your account email.

## Account recovery: the real attack surface
Attackers bypass strong MFA through recovery and support desks. Design it as a product with its own threat model:
- Ladder: (1) another registered passkey/device, (2) recovery codes (10 single-use, hashed, shown once, regenerable), (3) verified email link + waiting period, (4) human support with identity proofing.
- Self-service recovery that removes MFA adds a **delay with notifications** (e.g. 24-72 h, emails/push to every known channel, cancel link) unless another strong factor was presented.
- Support-desk resets: scripted, ticketed, two-person approval for admins/high-value accounts, never on caller-ID or knowledge questions alone, and always revoke all sessions after.
- After any recovery: revoke sessions and refresh tokens, force re-enrolment of a second factor, show the user what changed.
- Track recovery attempts per account; repeated starts are an attack signal.

## Deletion, deactivation, re-registration
- Separate deactivation (reversible, sessions revoked, login blocked) from deletion (PII erased or anonymized after a short grace period; financial records kept per law: domains `privacy-compliance`, `accounting-ledgers`).
- Apple requires in-app account deletion for apps that allow account creation; Sign in with Apple accounts should also revoke the Apple token on deletion.
- Re-registration with a deleted email must create a *new* identity: never resurrect old roles, org memberships or OAuth links keyed by email.
- Keep a hashed tombstone of deleted identifiers only if you need abuse prevention, and document it.

## Organizations and memberships (B2B)
- Invitations: single-use token bound to the invited email; accepting with a different signed-in email requires explicit confirmation; expire in days, not months.
- Domain capture ("everyone at acme.com joins Acme org") only after DNS-verified domain ownership; otherwise anyone can claim a domain.
- Removing a member revokes their sessions' org context immediately (token claims or cached roles must not keep access until expiry).
- Last-owner protection: an org can never drop to zero owners.

## Migrating auth stacks without logging everyone out
| From -> to | Plan |
|---|---|
| Password hashes in another algorithm (bcrypt, PBKDF2, Firebase scrypt variant) | Import hashes with an algorithm tag; verify with the old scheme at login, rehash with the current one, update the tag; never bulk-reset |
| Auth.js (NextAuth) -> Better Auth | Auth.js is in maintenance (security fixes) since joining Better Auth in 2025-09; map `accounts`/`users`/`sessions` tables, keep provider account ids, migrate session cookies by accepting the old cookie once and issuing a new one |
| Lucia (deprecated) -> library or own code | Lucia's session model is simple: keep the table, adopt Better Auth or a minimal own implementation following its docs |
| Hosted IdP (Firebase, Cognito, Auth0) -> another | Export users with hashes where the vendor allows (some do not export hashes: then lazy migration, verifying the password against the old IdP on first login); keep user ids stable via a mapping table |
| Session cookies -> new domain/cookie name | Dual-read for one max-session period, write only the new cookie |
Run old and new verification paths behind a flag, log which path authenticated each login, and remove the old path only when its share is near zero.

## Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| User still active after "sign out everywhere" | JWT access tokens without revocation check | Refresh family not revoked | Cached session lookups too long |
| Account takeover with MFA enabled | Recovery flow removed MFA without delay | Support desk reset | Email change without old-address notice |
| Login success rate drops, failures spike | Credential stuffing (failure ratio by ASN) | Bot challenge broken | Breached-password check rejecting valid users |
| Users logged out after migration | Old cookie not accepted once | Session ids re-hashed differently | Cookie domain/prefix changed |
| Invited user lands in wrong org | Invite not bound to email | Domain capture without DNS proof | Cached org claim |
| Session table hot, DB CPU high | `last_seen_at` written every request | Missing index on `expires_at` sweep | No TTL on expired rows |

## Sources
- NIST SP 800-63B-4, Session management: https://pages.nist.gov/800-63-4/sp800-63b/session/ (facts)
- NIST SP 800-63B-4, Authenticator assurance levels (reauthentication limits): https://pages.nist.gov/800-63-4/sp800-63b/aal/ (facts)
- Better Auth, Auth.js joins Better Auth: https://better-auth.com/blog/authjs-joins-better-auth (facts)
- Have I Been Pwned, Pwned Passwords API (range search, padding): https://haveibeenpwned.com/API/v3 (facts)
