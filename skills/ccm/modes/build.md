# BUILD: a new project or major subsystem from an idea

Pick a tier and log it in DECISIONS.md:
- **LITE**: one purpose (landing page, bot, small API or CLI, prototype) or the user said quick/simple/MVP (سريع، بسيط). 4-10 features, no QA subagent.
- **FULL**: accounts + data, payments, multi-user, store, SaaS, money or personal data. 10-30 features, QA and reviewer subagents.
A major subsystem inside an existing codebase follows FEATURE section 1 (ADOPT) first, then this file from PLAN.

## 1. PLAN (product-level, not code-level)
Write two files before any code.

**SPEC.md** (template `templates/SPEC.md`, max 40 lines): product in one sentence; users; scope; non-goals; top 3 risks and the worst failure; trust boundaries (who can call what); data model sketch; pages or endpoints; what abuse would cost (paid APIs, uploads, SMS).

**features.json**: the contract. Each feature is a user-visible capability with executable acceptance steps.
```json
{ "project": "Souq", "features": [
  { "id": "F1", "title": "Catalog shows products with DZD prices", "priority": 1,
    "steps": ["goto /", "expect \"قميص قطني\"", "expect \"د.ج\""], "passes": false, "evidence": null },
  { "id": "F2", "title": "Order is created once even if Confirm is clicked twice", "priority": 2, "dependsOn": ["F1"],
    "steps": ["goto /order", "fill \"رقم الهاتف\" = 0555123456", "click \"تأكيد الطلب\"", "expect \"تم تأكيد الطلب\""], "passes": false, "evidence": null },
  { "id": "F3", "title": "Orders API recomputes totals and is idempotent", "priority": 3,
    "steps": ["header Idempotency-Key: k-$rand", "POST /api/orders {\"items\":[{\"id\":\"p1\",\"qty\":2}]} -> 201 contains \"total\"",
              "POST /api/orders {\"items\":[{\"id\":\"p1\",\"qty\":2}]} -> 200 contains \"$last.id\""], "passes": false, "evidence": null }
]}
```
Rules for good features:
- Main path first (priority 1 = what the product is for). A beautiful UI that cannot do its central task is the most common failure.
- 3-8 steps each, written as a user acts: visible labels and button text, not CSS classes. Use `testid:` only when text is ambiguous.
- Every form gets a negative feature (invalid input shows the error and creates nothing).
- The main path is also proven by keyboard (`tab to "Confirm"`, `press Enter`, `expect focus visible`), and RTL products add `check rtl` to one feature per main screen.
- FULL builds include features for: auth (sign up, log in, log out, protected page redirects), ownership (another user's id returns 403/404 via an HTTP step), payments or orders (idempotency, server-side totals), admin, empty and error states.
- Step syntax (full reference at the top of `kit/_flow.mjs`): `goto`, `click`, `fill X = v`, `select X = v`, `check`, `press Enter`, `submit`, `upload X = file`, `download X`, `expect "text"`, `expect exact "text"`, `expect /regex/`, `expect no "text"`, `expect visible|hidden|enabled|disabled X`, `expect url /^\/x\/\d+/`, `expect count css:.row = 2`, `expect request POST /api/x -> 201`, `accept dialog "x"` (before the click that opens it), `expect dialog "x"`, `storage local k = v`, `cookie set k = v`, `reload`, `back`, `open tab /x`, `viewport phone|tablet|desktop`, `theme dark`, `locale en`, `expect dir rtl`; HTTP: `METHOD /path {json} -> 201 contains "x"`, `header K: v`, `expect json $.items.length = 2`, `expect header content-type contains json`; values `$rand`, `$last.field`. Prefer event-based expects over `wait`.
- Optional fields: `dependsOn: ["F1"]` (order and blocking), `paths: ["src/app/order/**"]` (the feature becomes STALE when these change), `before` / `after` steps (test account login, cleanup), `allowErrors: [{"pattern": "...", "reason": "..."}]` for known third-party noise.
- Test data: dedicated test accounts and fixtures, `$rand` for unique values, steps that can run twice (idempotent). Never real payments: sandbox keys or a stubbed provider.
- Run `feat.mjs check` after writing it.
- **Contract review before code.** Read SPEC.md and features.json once as a skeptic: does every SPEC scope item have a feature, every risk a check or a negative feature, every trust boundary an ownership or auth step? Is any step untestable ("looks good", "is fast") or does it hide two behaviors? Fix the contract now; it is the cheapest place to find a wrong product. FULL builds may hand both files to ultron-reviewer with the question "what would a user or an attacker hit that no feature covers?".
- **Domains.** `route.mjs --task "<the idea>"` names the domain modules (web, mobile, embedded, game, bot, AI app...). Read their Defaults and Failure catalog before choosing the stack; log the choice in DECISIONS.md with its "Cost if wrong".

Ask your single question now if one is needed; otherwise decide, log, and state assumptions in one line.

Long builds: offer the user a `/goal` line to type (only they can set it; its evaluator reads only the transcript, so name the commands whose output proves it, and bound it): `/goal feat.mjs list shows every feature verified and smoke.mjs --prod prints PASS, or stop after 80 turns`.

## 2. SCAFFOLD (only what is needed)
1. Generator through q, non-interactive (verified commands in `knowledge/stacks/<stack>.md`). If a flag is rejected: `q.mjs <generator> --help` and adapt. Generators refuse a non-empty folder and the kit's root is the folder with package.json/pyproject: generate into `<name>/`, `mv SPEC.md features.json DECISIONS.md <name>/`, and work inside it (plan files left in a parent are invisible to `feat`).
2. `node "${CLAUDE_SKILL_DIR}/scripts/init.mjs" .` (preview with `--dry-run`).
3. One `q.mjs npm i -E ...` (or `pip install`) with every dependency you already know you need, pinned, siblings on one version. UI projects also add `playwright` (flow and smoke drive a real browser; a preinstalled Chromium is reused, else `q.mjs npx playwright install chromium`). The package hook verifies each name. No placeholder layers or speculative abstractions.
4. `stack.mjs`. If AGENTS.md exists, read it: it is the framework authors' guidance and beats your memory.
5. Fill the project lines of CLAUDE.md above the ultron block (max 15 lines): run/test commands, stack with versions, where shared schemas live, conventions (money as integers, UTC dates, RTL logical classes).
6. Commits only if the user wants them in this project (said so, or the session delivers through a branch: `knowledge/cloud.md`): then `git add -A && git commit -m "scaffold"` as a local checkpoint; never push without a separate yes.

## 3. LOOP (one feature at a time, vertical slices)
```
feat.mjs next  ->  code (tests first for pure logic: money, permissions, stock, dates)
               ->  gate.mjs --fast   (fix until green)
               ->  flow.mjs <id>     (fix until green; read the printed page snapshot before guessing)
               ->  smoke.mjs --browser   (when pages or routes changed)
               ->  feat.mjs done <id>    (deps verified + gate + steps -> evidence; add --commit if the user wants commits)
```
- Each slice goes end to end: interface or transport -> domain logic -> persistence or integration -> user feedback. Validate at trust boundaries; external calls get timeouts, bounded retries and idempotency.
- Before the first screen: `knowledge/design.md`, then `design/DESIGN.md` for substantial UI. Data model and first screen first.
- Every 3-4 features: `smoke.mjs --flows` (regression of everything passing) and `map.mjs`. A failing passing feature is recorded as REGRESSED (evidence kept, likely changed files listed): fix it before new work (`modes/fix.md`), then `feat.mjs done <id>`.
- After auth, payments or schema features: ultron-reviewer on that diff.
- Every few features, one line in PROGRESS.md: done, evidence, next.
- Stuck on one feature after 3 hypotheses: `modes/fix.md`.

## 4. VERIFY (all features pass)
1. `gate.mjs` (full, with build), `preflight.mjs`, `dbcheck.mjs --all` when the project has migrations, `api.mjs` when it has an OpenAPI spec, `rtl.mjs` for RTL products, `bundle.mjs --update` to record the first JS budget.
2. `smoke.mjs --prod --shots --audit --flows --design`, then Read `.ultron/shots/sheet.png` and the design screenshots: RTL, dark mode, phone and desktop each look intentional. Fix contrast, labels and tap targets the audit lists. When the UI is approved, record a visual baseline with `visual.mjs --update` (commit `ultron-visual/`) so later changes are caught. Mobile-only features: `mobile.mjs` (Maestro) or report them NOT_RUN.
3. Checks: LITE = B1 double submit, B4 server-side input limits, B14 loading/empty/error states, S1 secrets, S3 validation and safe queries, plus S5 with payments and S11 with a paid AI API. FULL = every applicable id in `knowledge/checks.md`, each marked PASS, FAIL, NOT_APPLICABLE(why) or NOT_RUN(why).
4. FULL: ultron-qa on the whole app, then ultron-reviewer on `git diff <baseline>` (baseline sha is in `.ultron/state.json`); both may run in the background, so deliver only after their reports arrive. Fix, re-run what failed, until QA says PASS.

## 5. DELIVER
README from `templates/README.template.md` (run, change name and prices, env vars, deploy, limits, backups), `init.mjs . --ci` if the project lives on GitHub (the same checks on every pull request), `pr.mjs` for the PR body when delivering through a branch, PROGRESS.md entry, `map.mjs`, `feat.mjs list` (all verified, none STALE or UNVERIFIED), a final commit if the user wants commits, then the delivery message from SKILL.md. No production-ready claim without production-like evidence (SHIP mode).
