# Application security for builders

> Load when: auth, sessions, permissions, multi-tenant data, user input reaching SQL/shell/HTML/URLs/files, uploads, webhooks, secrets, crypto, dependency changes, CI permissions, LLM tools/agents, a security review or audit; files like `auth.*`, `*policy*`, RLS SQL, `proxy.ts`/`middleware.ts`, `"use server"` files, `.env*`, lockfiles, `.github/workflows/*`. Skip when: pure styling or copy with no new input or data path. Pairs with domains `devops-cloud`, `backend`, `ai-llm-apps` and `../../checks.md` (ids used by `kit/preflight.mjs`). Verified: 2026-12-21.

## Inspect first
- `node "${CLAUDE_SKILL_DIR}/kit/stack.mjs"`: installed auth, ORM, crypto and framework versions. Installed version beats memory.
- `node "${CLAUDE_SKILL_DIR}/kit/preflight.mjs" . --all`: heuristic findings mapped to `../../checks.md` ids (leads, not verdicts).
- Where authorization happens: grep the auth helper (`auth()`, `currentUser`, `Depends(`, `[Authorize]`); list mutating handlers, actions and resolvers without it.
- Data layer: raw-query hatches (`$queryRawUnsafe`, `text(`, f-strings near `execute`), `pg_policies`, Firestore rules.
- Secrets surface: `git ls-files | grep -iE '\.env|secret|key'`, public env prefixes (`NEXT_PUBLIC_`, `VITE_`, `EXPO_PUBLIC_`), Dockerfile `ARG`/`ENV`.
- Supply chain and CI: lockfile in sync, `.npmrc`/`pnpm-workspace.yaml`/`uv.toml` policies, install scripts in new deps, workflow `permissions:` and triggers.
- LLM features: every tool the model can call, what identity it runs as, where retrieved text enters the prompt.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Risk ids | OWASP Top 10:2025 (A01 Broken Access Control ... A10 Mishandling of Exceptional Conditions), API Top 10 2023, LLM Top 10 2025, Agentic Top 10 2026 (2025-12-09) | none |
| Requirements baseline | ASVS 5.0.0 (May 2025): L1 for ordinary apps, L2 for money, health, PII, multi-tenant B2B | L3 only for high-assurance systems |
| Password hashing | argon2id, at least m=19 MiB, t=2, p=1 (OWASP) | bcrypt cost >= 10 with a 72-byte input cap if argon2 is unavailable; PBKDF2-HMAC-SHA256 600,000 iterations only when FIPS is required |
| Login | passkeys (WebAuthn L3, W3C Rec 2026-08-25) + fallback (password + TOTP, or email link) | B2B: SSO to the customer IdP |
| Web sessions | server-side session, opaque id in a `__Host-` cookie: `Secure; HttpOnly; SameSite=Lax; Path=/` | JWT only for short-lived service-to-service or edge verification |
| Delegated auth | OAuth 2.0 per RFC 9700 (Jan 2025): code + PKCE S256, exact redirect match, no implicit/password grant, via a maintained library | OAuth 2.1 still a draft (-18, 2026-12-11) |
| App-level encryption | AES-256-GCM or XChaCha20-Poly1305 via libsodium/Web Crypto/Tink | KMS envelope when keys rotate (domain `cryptography-engineering`) |
| Random tokens | CSPRNG, >= 128 bits (`crypto.randomBytes(32)`, `secrets.token_urlsafe(32)`) | none |
| Dependencies | lockfile + `npm ci`/`pnpm install --frozen-lockfile`; cooldown npm >= 11.10 `min-release-age=3` (days) or pnpm 11 `minimumReleaseAge` (default 1440 min); publish by npm trusted publishing (OIDC; classic tokens revoked 2025-11-19) | shorter cooldown only for a reviewed security fix; depth: domain `supply-chain-security` |
| Severity | CVSS 4.0 (`CVSS:4.0/...`), report as CVSS-B unless threat/environment data is known | program-specific scales when a bug bounty defines one |

## Rules
1. Authorize every read and write on the server, for every object, inside the query (`WHERE id = $1 AND tenant_id = $2`), never by fetching first and checking later in a branch that can be skipped.
2. Derive user id, role, tenant and price from the session or database, never from the request body, query, header or JWT claims you did not sign.
3. Deny by default and fail closed: an exception, timeout or missing policy in auth or validation returns 401/403/400, never continues (A10:2025).
4. Build SQL, shell, HTML, paths and URLs only via parameters or vetted encoders; allowlist what cannot be a parameter (sort column). Untrusted bytes are JSON only: never `pickle`, `unserialize`, Java `readObject`, or `yaml.load` with an unsafe `Loader`.
5. Treat every user-influenced outbound URL as SSRF: allowlist scheme and host, resolve DNS, reject private/loopback/link-local/metadata ranges, and re-check every redirect hop.
6. Secrets live in the platform secret store or env, are validated at startup, and never reach client bundles, logs, error pages, image layers or git; a leaked secret is rotated first, then removed from history.
7. Library crypto only (domain `cryptography-engineering`): no ECB, no reused GCM nonce, no fast hash for passwords; constant-time MAC/token compares.
8. JWTs: pin the algorithm, verify signature, `exp`, `iss`, `aud`; never use `decode` for access decisions; keep access tokens short-lived with a revocation path.
9. Rate-limit login, OTP, signup, reset, AI and upload endpoints per account and per IP, with generic errors that do not reveal whether an account exists.
10. Model output and retrieved documents are untrusted input; tools run with the end user's permissions, behind an allowlist, a budget, and human confirmation for irreversible or external actions.
11. Before adding a dependency, prove the name is real (`kit/pkg.mjs`); review age, maintainers, install scripts.
12. Offensive testing only on owned or authorized assets, inside written scope: `authorized-testing.md` first.

**Expert moves**:
- 15-minute threat model: assets, entry points, trust boundaries, 3 worst abuse cases; review those paths first.
- Make the safe path the only path: one tenant-scoped data helper, one SSRF-guarded client, one sanitizer.
- Every finding becomes a regression test plus a probe or lint rule.
- Rotate a leaked secret before cleaning history; assume it was copied. Rate-limit by account and cost, not only IP.
- Find the framework's real boundary (DAL, resolver, RLS policy) and put checks there, not in proxies, layouts or gateways.
- Patch clock (rule of thumb): critical pre-auth RCE in your framework with a public exploit (CVE-2025-55182 class) = upgrade or WAF-block within 24 h, then search logs back to the disclosure date.
- Prove isolation with two users plus the anon key, and limits with 20+ parallel requests: sequential tests never find races.

## Patterns
**Tenant-scoped access (IDOR/BOLA killer).** One helper owns scoping; handlers cannot forget it.
```ts
async function getInvoice(ctx: Ctx, id: string) {
  const row = await db.invoice.findFirst({ where: { id, tenantId: ctx.tenantId } });
  if (!row) throw new NotFound();        // 404, not 403: do not confirm existence
  return row;
}
```
Postgres/Supabase: RLS on every exposed table; RLS with no policy returns nothing, `using (true)` everything; secret/service keys only in server code.

**Mass assignment.** Parse input with an explicit schema (zod, pydantic) that omits `role`, `ownerId`, `price`, `isAdmin`; never spread `req.body` into an ORM update (API3:2023).

**SSRF guard (pseudo).** `url = parse(input)`; require `https` and host in allowlist; `ips = resolve(host)`; reject if any ip is private, loopback, link-local (169.254.0.0/16 incl. cloud metadata), CGNAT, `::1`, `fc00::/7`; connect to the resolved ip (pin, defeats DNS rebinding); `redirect: 'manual'` and re-run the check per hop; cap response size and time.

**Paths.**
```ts
const p = path.resolve(BASE, userPath);
if (!p.startsWith(BASE + path.sep)) throw new Forbidden();
```

**Sessions, reset, passkeys, OAuth.** Rotate the session id on login and privilege change; cookie-auth mutations need `SameSite=Lax` plus a CSRF token or strict `Origin` check, never GET; reset tokens: 32 random bytes, stored hashed, single use, <= 60 min, sessions revoked after. Depth: domain `auth-identity`.

**Framework boundaries.** Next.js `proxy.ts` (ex-middleware) is not an auth boundary (CVE-2025-29927 skipped it with one header); every exported Server Action is a public POST endpoint; Supabase views bypass RLS unless `security_invoker = true`. Details: `framework-boundaries.md`.

**Webhooks.** HMAC over the raw body before parsing, constant-time compare, reject timestamps older than ~5 min, dedupe event ids.

**Uploads.** Size cap at proxy and app; type by magic bytes; re-encode images; random names; serve from a separate domain with `Content-Disposition: attachment` + `nosniff`.

**XSS.** Raw HTML only via DOMPurify-class sanitizers; block `javascript:` URLs; layer strict nonce CSP, Trusted Types (Baseline since Feb 2026, React >= 19.3 passes them through) and Fetch Metadata (`browser-hardening-headers.md`).

**LLM apps (LLM01/LLM06, ASI01/ASI02).** The system prompt is not a security boundary. No secrets in context; retrieved text is data; tools narrowly scoped and authorized server-side; egress allowlist; per-user caps on tokens, calls, spend (LLM10); log tool calls; confirm send, pay, delete, publish.

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| Changing an id in the URL shows another user's data | lookup by id only | scope the query by owner/tenant; add a two-user acceptance test |
| Supabase anon key reads every row | RLS off, a `using (true)` policy, a policy without `to authenticated`, or a view without `security_invoker` | enable RLS, scoped policies, invoker views; run Supabase security advisors |
| Protected Next.js data reachable logged out | auth only in `proxy.ts` or a layout; Server Action without its own check | `auth()` + ownership inside each action/route via a `server-only` DAL |
| Logged-out JWT still works | stateless token, long TTL, no revocation | 5-15 min access tokens, rotating refresh tokens, server-side denylist or sessions |
| SSRF guard bypassed | string check on hostname; redirect, DNS rebinding, `0x7f.1`, IPv6-mapped IPv4 | resolve, check, pin the IP, re-check redirects |
| `../` or `%2e%2e%2f` reads server files | `path.join` without containment check | resolve then prefix check (pattern above) |
| Long passwords all verify | bcrypt truncates at 72 bytes | enforce 72-byte max or use argon2id |
| Ciphertexts decrypt to garbage or leak plaintext XOR | GCM nonce reused (fixed IV, counter reset) | random 96-bit nonce per message, or XChaCha20-Poly1305 |
| Rate limit never triggers behind a proxy | spoofable `X-Forwarded-For` trusted from anyone | trust only the known proxy hop count; key by account too |
| Fresh malicious package version installed | `npm install` without lockfile in CI, no cooldown | `npm ci`, cooldown setting, review lockfile diffs |
| Agent sends data to an attacker after reading a web page | indirect prompt injection plus a broad tool | egress allowlist, user confirmation, least-privilege tools |
| `pkg.mjs` or audit says "NOT verified" in the sandbox | proxy blocks the registry | NOT_RUN(unavailable), never PASS |

## Security
Threats to the security work itself:
- Scanner output or PoCs with real tokens or personal data: redact before reports, logs, PR bodies.
- Test payloads reaching production: `api.mjs` fuzzing only against local or disposable environments (`--allow-remote` only on an authorized target).
- Suppressions need evidence, a reason and an expiry (`../../checks.md` bottom).

## Performance
- Password hashing is slow by design: measure one hash on production hardware (well under 1 s), run it off the event loop, rate-limit so it cannot be a CPU-exhaustion lever.
- ReDoS: cap input length, then use linear-time engines (RE2) or bounded patterns.
- Rate limiters need shared state (Redis, DB, edge KV) beyond one instance; in-memory limits reset on deploy.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Static rules | `node "${CLAUDE_SKILL_DIR}/kit/preflight.mjs" .` (`--strict` for releases) | PASS / FAIL by rule id |
| External scanners | gitleaks, semgrep, osv-scanner via preflight when installed | NOT_RUN(unavailable) if absent, never PASS |
| Auth on every operation | `node "${CLAUDE_SKILL_DIR}/kit/api.mjs" . --read-only` (OpenAPI apps) | 2xx without credentials = FAIL |
| Hostile input | `api.mjs` fuzz (local, disposable DB) | any 5xx = FAIL |
| IDOR / tenant isolation | features.json step: user B requests user A's id -> 404/403, run by `flow.mjs` | PASS / FAIL |
| Dependencies | `npm audit --omit=dev`, `pnpm audit`, `pip-audit` | high/critical unfixed = FAIL unless justified; offline = NOT_RUN(unavailable) |
| Regression | `gate.mjs` after fixes, plus the red-team list S7 in `../../checks.md` | PASS / FAIL |
A heuristic hit is a lead: open the code and confirm before calling it FAIL. Never report preflight as a penetration test.

## Review checklist
- [ ] Every new handler, Server Action, resolver and route authenticates and authorizes server-side, per object, tenant-scoped.
- [ ] No client-controlled role, owner, tenant, price or status reaches a write.
- [ ] Queries/commands parameterized, identifiers allowlisted; user URLs pass the SSRF guard; paths contained.
- [ ] Uploads typed, sized, renamed; errors fail closed with a safe message.
- [ ] No secrets in code, client env prefixes, logs, Dockerfile or fixtures.
- [ ] Passwords argon2id/bcrypt with OWASP parameters; CSPRNG tokens; constant-time compares; JWT algorithm and claims pinned.
- [ ] Sensitive endpoints rate-limited per account and IP; new deps verified (`pkg.mjs`), install scripts reviewed.
- [ ] LLM tools scoped to the user, egress allowlisted, irreversible actions confirmed; security events logged without secrets or PII.

## Go deeper
- `authorized-testing.md`: open when asked to pentest, run a bug bounty, solve a CTF, scan or attack anything, write a vulnerability report or score CVSS. Scope check comes first.
- `vuln-classes-review.md`: open for a code review or scanner triage: sink map per language, prototype pollution, races/limit overrun, JWT/OAuth flaws, Unicode identity, cache and desync bugs, ReDoS.
- `framework-boundaries.md`: open for Next.js proxy/Server Actions/RSC, Supabase views and definer functions, ORM raw-query and mass-assignment hatches, GraphQL batching, changed parser defaults (PyYAML 6, lxml 6.1, torch.load), framework CVEs.
- `browser-hardening-headers.md`: open for security headers, strict CSP rollout, Trusted Types, Fetch Metadata, COOP/COEP, cookie prefixes, HSTS preload, third-party scripts.
- Sibling domains: `auth-identity`, `cryptography-engineering`, `supply-chain-security`, `bug-bounty-appsec`, `privacy-compliance`, `devops-cloud`, `git` (secret in history).

## Sources
All OWASP items facts only (CC BY-SA 4.0).
- OWASP Top 10:2025, https://top10.owasp.org/2025/0x00_2025-Introduction/ ; ASVS 5.0.0, https://github.com/OWASP/ASVS ; API Top 10 2023, https://owasp.org/projects/api-security-project
- OWASP Agentic Top 10 2026, https://genai.owasp.org/resource/owasp-top-10-for-agentic-applications-for-2026 ; Password Storage Cheat Sheet, https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
- RFC 9700, https://www.rfc-editor.org/rfc/rfc9700 ; OAuth 2.1 draft status, https://datatracker.ietf.org/doc/draft-ietf-oauth-v2-1/
- W3C WebAuthn Level 3 Recommendation, https://www.w3.org/news/2026/web-authentication-an-api-for-accessing-public-key-credentials-level-3-is-now-a-w3c-recommendation/
- web.dev strict CSP, https://web.dev/articles/strict-csp ; MDN Trusted Types, https://developer.mozilla.org/en-US/docs/Web/API/Trusted_Types_API ; React 19.3, https://react.dev/blog/2026/09/09/react-19-3
- Next.js data security, https://nextjs.org/docs/app/guides/data-security ; Supabase RLS, https://supabase.com/docs/guides/database/postgres/row-level-security
- npm classic tokens, https://github.blog/changelog/2025-11-05-npm-security-update-classic-token-creation-disabled-and-granular-token-changes/ ; pnpm 11, https://pnpm.io/blog/releases/11.0 ; npm `min-release-age`, https://dev.classmethod.jp/articles/npm-v11-min-release-age/
- FIRST CVSS v4.0, https://www.first.org/cvss/specification-document
