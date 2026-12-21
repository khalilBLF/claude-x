# AUDIT: is it secure, fast, accessible and ready?

Report first, change nothing unless the user asks. An audit that silently edits code is a review nobody can trust.

## Run (collect evidence with tools, not impressions)
1. `stack.mjs` (outdated or pre-release versions, mismatched siblings), `map.mjs` (routes, models, env vars, orphans).
2. `doctor.mjs` first (which checks can run here), then `preflight.mjs` (heuristic rules mapped to `knowledge/checks.md`; folds in gitleaks, semgrep and osv-scanner when installed). Every finding has severity and confidence: confirm each one in the code before reporting it as a vulnerability. Full report: `.ultron/reports/preflight.json`.
3. `gate.mjs` (does it even build and pass its own tests).
4. `smoke.mjs --prod --audit --shots --design`. Add `--flows` if features.json exists. For a deployed site: `smoke.mjs --base https://...`. API with a spec: `api.mjs` (read-only against anything not local). RTL products: `rtl.mjs` plus a `check rtl` flow. JS weight: `bundle.mjs`. Migrations: `dbcheck.mjs --all`. Performance under load, when asked: `load.mjs` against the local production build (never against a live site without the owner's consent and `--allow-remote`).
5. ultron-reviewer on the security-critical areas (auth, sessions, payments, data access, file uploads, admin): give it the file list from PROJECT_MAP.md and the OWASP 2025 list in `knowledge/checks.md`.
6. Walk `knowledge/checks.md` ids that apply; mark each PASS / FAIL / NOT_APPLICABLE(why) / NOT_RUN(why). Tools assist; they never replace reading the code for auth, authorization and data access.
7. Domain checklists: `route.mjs --task "audit <what the app is>"` (with no clear task, `route.mjs` falls back to repository signals); walk the Security and Review checklist sections of the modules it names (embedded, mobile, extension, AI app, game...), where `checks.md` is web-centric. Run `probe.mjs --task "audit <what the app is>"` first (`--all` for a wide audit): every lead is a file:line to confirm by reading, never a finding until you have read it.
8. Reviewed false positives go into `.claude/ultron/suppressions.json` with a reason (and an expiry for temporary ones) so the next run stays quiet; never a blanket suppression.

## Report (write AUDIT.md in the project, then summarize in the user's language in chat)
```
# Audit - <project> - <date>
Verdict: ready / ready with fixes / not ready
Critical (fix before launch): [id] file:line - problem - evidence (tool line) - fix
High / Medium / Low: same format
Performance: LCP, CLS, JS per page (from smoke --audit) and the top 3 wins
Accessibility: serious vs info findings from smoke --audit (heuristics, not a WCAG conformance claim)
Supply chain: lockfile, unusual install scripts, registries, hallucinated or deprecated deps, audit results or NOT_RUN(why)
Not checked (NOT_RUN): what and why
```
Severity: critical = exploitable now by an anonymous user, or loses money or data; high = needs an ordinary account or one precondition; medium = a missing defence layer or a likely outage; low = hygiene. Order by risk to users and money, not by how easy the fix is. Then offer to fix in that order (FIX or FEATURE mode).
