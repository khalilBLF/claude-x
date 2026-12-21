# Checks (one list, no duplicates)

OWASP Top 10:2025 map: A01 Broken Access Control (incl. SSRF) -> S10, B15, S3.ssrf · A02 Security Misconfiguration -> S4, S9 · A03 Software Supply Chain -> S6, pkg hook · A04 Cryptographic Failures -> S1, S2 · A05 Injection -> S3 · A06 Insecure Design -> B1, S5, S11, S12, C1-C11 · A07 Authentication Failures -> S2, C10 · A08 Software or Data Integrity -> S5, S8, S13, I1 · A09 Logging & Alerting -> S15 · A10 Mishandling of Exceptional Conditions -> B8, B14, S4.leak.
Automation: `[P]` preflight.mjs (rule ids like `S3.sql` match the ids here), `[SM]` smoke.mjs, `[F]` a features.json acceptance step (write one!), `[H]` a hook. Tools assist; a check with no automation is verified by reading the code or a manual test, and says which.

**Outcome for every applicable item: PASS / FAIL / NOT_APPLICABLE(why) / NOT_RUN(why).** PASS needs evidence (a tool line, a test, or file:line you read). A heuristic finding is a lead, not a verdict: confirm it in the code first. Real-device or third-party checks you could not do are NOT_RUN, never PASS.
Report `Break x/n Security x/n Cost x/n Launch x/n` (n = applicable only), then each FAIL and NOT_RUN with its reason.
Flags: A all, UI, W web, M mobile, API, iOS. Local instance only; safe proof inputs only.

## BREAK (B)
- B1 A [F]: double-submit any mutation (Sign Up twice, Pay x10) -> button disabled while pending + server idempotency key; one record, one charge, one subscription.
- B2 W,M: back/refresh in checkout -> cart survives, state read from server.
- B3 W,M: network drops after payment -> order created from verified webhook only, never from the success page.
- B4 A: empty/whitespace fields, 5000-word paste -> trim, reject with field message, max length on client AND server, counter. Same rules both sides.
- B5 A: `Ali@Mail.com ` -> trimmed lowercase before store and lookup. Emoji/Arabic/`O'Neill` -> UTF-8 end to end, parameterized queries.
- B6 W,M: quit onboarding halfway -> progress saved, no `undefined` Home.
- B7 M(W): deny all permissions -> still works, explains before asking.
- B8 A: airplane mode / slow network mid-upload; external calls -> retry with backoff once, timeout ~10 s, clear message.
- B9 M(W): rotate/resize with half-filled form -> data survives.
- B10 UI [SM]: 200% zoom or huge OS text -> no overflow. Arabic -> layout mirrors, numbers/prices/dates correct. Dark mode readable. Phone/desktop/wide each intentional. smoke --shots covers phone/desktop x light/dark and flags phone overflow; zoom and language switch stay manual.
- B11 A: change device timezone / book across zones -> store UTC, display local, times do not shift.
- B12 A: same account on two devices -> state syncs, session policy enforced.
- B13 A: delete account in Settings then re-sign-up same email works; banned user re-signup blocked by normalized email (+ device id on mobile).
- B14 A [SM]: slow/empty/failing data source and brand-new account -> loading, empty (with next action) and error states; no white screen or endless spinner.
- B15 W,API [F]: edit price or another user's ID in DevTools/body/URL -> server recomputes totals; ownership checked on every read and write (403/404).
- B16 W,M: HEIC or oversized photo -> converted server-side to JPEG/WebP, size limit enforced before upload.
- B17 A: reset email in spam -> SPF, DKIM, DMARC documented in README (mark "documented").
- B18 iOS: Sign in with Apple "Hide My Email" -> sending domain registered with Apple's relay. Account creation means in-app account deletion (5.1.1(v)); no sensitive data in push, marketing push only after in-app opt-in (4.5.4); a third-party social login as the primary account also offers an equivalent login that limits data to name and email and lets the user hide the email (4.8; Sign in with Apple qualifies). Re-check the current guidelines before submission.

## SECURE (S)
- S1 A [P][H] Secrets: only in env vars or a secrets manager; `.env.example` has names only; `.env*` gitignored and never tracked; nothing secret in frontend (`NEXT_PUBLIC_*`, `VITE_*`, `EXPO_PUBLIC_*`); env validated at startup (fail fast); no secrets in logs; git history scanned. Leaked = ROTATE (deleting the commit is not enough). `[P]` S1.secret, S1.public-secret, S1.tracked, S1.history, S1.logged-secret.
- S2 A [P] Authentication and sessions: passwords hashed with argon2id (OWASP minimum m=19456 KiB, t=2, p=1), scrypt (N=2^17, r=8, p=1) or bcrypt (cost >= 10; input capped at 72 bytes, so reject or pre-handle longer passwords), PBKDF2-HMAC-SHA256 only where FIPS demands it (600,000 iterations); never md5/sha1/plain sha256; login rate limit per IP and per account with generic errors; session id rotated on login; cookies HttpOnly + Secure + SameSite=Lax; JWT verified with a fixed algorithm, expiry checked, secret from env (never `decode` for access); password reset tokens single-use and short-lived; logout and account deletion revoke sessions and push tokens; MFA for admins where offered. `[P]` S2.jwt, S2.jwt-secret, S2.hash, S2.cookie, S2.password.
- S3 A [P] Injection and output: one server-side schema per input; ORM or parameterized SQL only (S3.sql); no request objects as NoSQL queries (S3.nosql); no shell with input (S3.cmd); file paths resolved under a base dir (S3.path); outbound URLs allowlisted, private IPs blocked (S3.ssrf); output escaped, raw HTML only when sanitized (S3.xss, S3.reflected); CSRF protection on cookie-auth mutations; server-only modules never imported by client code (S3.client-server).
- S4 W,API [P] Transport, headers and errors: HTTPS + HSTS (max-age >= 31536000; `includeSubDomains` only when every subdomain serves HTTPS); CORS allowlist, never `*` with credentials (S4.cors); TLS verification on (S4.tls); CSP, frame-ancestors, nosniff, Referrer-Policy (S4.headers); errors return a safe message + id, stack traces only in server logs (S4.leak); debug off in production (S4.debug).
- S5 payments [P][F]: prices and totals computed on the server from the DB (S5.payments); orders created only from verified webhooks; idempotency keys on payment and order; amounts as integers; refunds and cancellations authorized; never real payments in tests (sandbox keys).
- S6 A [P][H] Supply chain: lockfile committed and in sync (S6.lockfile, S6.lock-drift); no hallucinated, typo-squatted or brand-new packages without review (pkg hook, S6.dep-missing, S6.dep-suspicious); no unbounded ranges (S6.range) or git/URL deps without a pinned commit (S6.source); only trusted registries, no `--extra-index-url` (S6.registry); unusual install scripts reviewed (S6.install-script); audit high/critical fixed or justified (S6.vuln: npm/pnpm audit, pip-audit when installed; otherwise NOT_RUN); unused deps removed (map.mjs orphans); nothing sensitive served (.env, .git, source maps, backups).
- S7 red-team re-run after fixes: XSS payload in every field/param -> inert text; `' OR '1'='1` -> literal; cross-origin mutation -> rejected; other user's id -> 403/404; rotate `X-Forwarded-For` -> limit still applies; key pattern in built bundle -> none; script renamed `.jpg` / huge file -> rejected; protected API with no/expired session -> 401.
- S8 A [P] Integrity of data and code: no unsafe deserialization (S8.deserialize: pickle, yaml.load, unserialize); no eval/new Function on data (S8.eval); signed data verified (webhooks, JWTs).
- S9 A [P] Database: rules deny by default and check ownership (S9.db: Firebase/Firestore/Supabase RLS on); admin or service-role keys only in server code (S9.service-role); least-privilege DB user; migrations reviewed for data loss; connection strings not in code.
- S10 W,API [P][F] Authorization: every read and write checks role and ownership on the server (S10.authz flags state-changing handlers with no visible auth check: confirm each); admin routes protected server-side; IDs in URLs or bodies never trusted (B15); redirects only to relative paths or an allowlist (S10.redirect).
- S11 AI API integrations [P]: keys server-only, never `dangerouslyAllowBrowser` (S11.ai-browser); per-user quotas and a daily spend cap (C9, C11); model output treated as untrusted (escaped, never executed or used as SQL/shell); user text separated from system instructions; tool calls from the model allowlisted and authorized like user actions; prompts and outputs logged without personal data.
- S12 W,API [P] Rate limiting: every public endpoint, stricter on auth, sign-up, OTP, reset, AI and upload -> 429 (S12.rate-limit flags auth/AI routes with no limiter in the project); limits keyed by user and IP; behind a proxy, the real client IP is read safely.
- S13 webhooks [P]: signature verified on the raw body before parsing (S13.webhook); timestamp tolerance and replay protection (event id stored); handlers idempotent; secrets per environment.
- S14 uploads [P]: size limit before and on the server (S14.upload); type by magic bytes; images re-encoded; random names generated server-side, stored outside the web root or in object storage; signed expiring URLs for private files.
- S15 A Logging and monitoring: logs carry user id, time, action, request id; never passwords, tokens, card data or full personal data; auth failures and permission denials logged; alerts on error spikes (see L1).
- S16 Deployment and backups: production config from env; debug and source maps off; least-privilege deploy credentials; rollback plan; backups scheduled AND restored once into a fresh DB (L5).
- I1 A [P][H]: integrity: no skipped/focused/deleted tests, no removed assertions, no silenced type or lint checks since the ultron baseline, unless DECISIONS.md says why.

Suppressing a reviewed preflight finding: `.claude/ultron/suppressions.json` `[{"rule": "S10.authz", "path": "src/app/api/orders/**", "reason": "guest checkout is public by design; rate limited", "expires": "2027-06-30"}]` or inline `// ultron-ignore S3.xss: sanitized by DOMPurify in lib/html.ts`. A reason is required (10+ characters; 40+ for a project-wide rule); expired suppressions stop applying.

- X External scanners (folded into preflight only when installed; ultron never installs them): X.gitleaks (secrets in files and git history: rotate, then move to env), X.semgrep (SAST rule hits: confirm in code, fix or suppress with a reason), X.osv (known vulnerabilities in lockfiles: upgrade to fixed versions). Not installed = NOT_RUN in the report, never PASS.

## COST (C) (the bill is an attack surface)
Illustrative only; take real prices from the provider's pricing page or write "unknown". Never present an invented price as fact.
- C1 job/agent loops: max calls per run, timeout per call, global kill switch.
- C2 input cap 5,000 chars enforced on server + counter.
- C3 free trial: one per verified email + device (+ payment method).
- C4 sign-up: CAPTCHA, email verification before paid features, rate limit.
- C5 uploads 2 MB checked before and on server, compress, WebP.
- C6 "Generate" spam: 5/min/user, queue, debounce.
- C7 invites max 20/day/user.
- C8 big files/video: CDN with signed expiring URLs + cache, never from the app server.
- C9 AI/API keys server-only; per-user rate limit.
- C10 login/OTP: 60 s cooldown, max 5 attempts, CAPTCHA after 3 failures.
- C11 every paid API: daily cap, alert at 80%, auto shutoff at 100% (provider limit + own counter); quotas by user id not IP alone; kill switches are config flags, no deploy needed.
Output table: `Feature | cost per user (estimate+source or unknown) | max limit | what happens under attack`.

## LAUNCH (L)
- L1 A [SM]: logs carry user id, time, action; never passwords, tokens, card data (S15). Health endpoint exists; README says how to attach an uptime monitor.
- L2 W,API: list pages run a constant number of queries (no N+1); FKs and filter/sort columns indexed; lists paginated 20-50.
- L3 W: images WebP/AVIF, gzip/brotli; repeated reads cached with sane TTL.
- L4 load: `load.mjs` against the local production build with `--p95`/`--p99` budgets (k6 or autocannon for scripted scenarios); raise concurrency until p95 breaks the budget or errors appear, and report that knee. Remote targets only on staging with the owner's consent (`--allow-remote`). Measured numbers only.
- L5 backup taken AND restored into a fresh DB with data confirmed. Never-restored backup does not count.
- L6 notifications (only if any): one event = one notification (idempotency key); tap opens right screen, never logs out; user timezone + quiet hours; badge clears on read; no private lock-screen content; logout unregisters token; max per user per hour.
