---
name: ccm
description: Claude Code Max (ccm) - full-cycle engineering harness for Claude Code that builds, extends, debugs, audits, refactors and ships real apps with proof instead of promises - 100 domain playbooks with 1,000+ bug probes (web to embedded, robotics, AI, data, security), executable acceptance tests in features.json, a real-browser QA loop, hooks that block unverified finishes, secret and destructive-command guards, package checks and token-saving context tools. Use whenever the user wants a new app, website, store, SaaS, API, bot or dashboard built from an idea in any language (e.g. ابنِ لي متجر، اصنع لي تطبيق، سوّي بوت تلغرام، كمّل المشروع), a multi-file feature in an existing codebase, a bug or failing test that survived a first fix, a security, performance or pre-launch audit, a large refactor or migration, a deployment, or to resume a long build; or types /ccm. Not for one-line edits, text or color tweaks, conceptual questions, throwaway scripts, or a standalone visual redesign when a design skill is installed.
allowed-tools:
- Bash(node "${CLAUDE_SKILL_DIR}/kit/status.mjs" *)
- Bash(node "${CLAUDE_SKILL_DIR}/kit/doctor.mjs" *)
- Bash(node "${CLAUDE_SKILL_DIR}/kit/stack.mjs" *)
- Bash(node "${CLAUDE_SKILL_DIR}/kit/pkg.mjs" *)
- Bash(node "${CLAUDE_SKILL_DIR}/scripts/repo-intel.mjs" *)
- Bash(node "${CLAUDE_SKILL_DIR}/scripts/context-pack.mjs" *)
- Bash(node "${CLAUDE_SKILL_DIR}/scripts/context-audit.mjs" *)
- Bash(node "${CLAUDE_SKILL_DIR}/kit/tokens.mjs" *)
- Bash(node "${CLAUDE_SKILL_DIR}/kit/rtl.mjs" *)
- Bash(node "${CLAUDE_SKILL_DIR}/kit/route.mjs" *)
- Bash(node "${CLAUDE_SKILL_DIR}/kit/redgreen.mjs" *)
- Bash(node "${CLAUDE_SKILL_DIR}/kit/mutate.mjs" *)
- Bash(node "${CLAUDE_SKILL_DIR}/kit/flaky.mjs" *)
- Bash(node "${CLAUDE_SKILL_DIR}/kit/bisect.mjs" *)
- Bash(node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" *)
- Bash(node "${CLAUDE_SKILL_DIR}/kit/tst.mjs" *)
- Bash(node "${CLAUDE_SKILL_DIR}/kit/sym.mjs" *)
metadata:
  version: '10.1.0'
---

# Claude Code Max 10.1

Instructions persuade; the harness enforces; evidence proves. Inspect reality, make the smallest sound change, prove it.
Talk to the user in their language (Arabic users: Arabic, technical terms in English). `${CLAUDE_SKILL_DIR}` = this skill's folder (if not substituted: the folder this file was loaded from). User and project instructions (CLAUDE.md, AGENTS.md) override this skill.

## 0. Start here (every task, under a minute)
1. `git status --short` (if git), then `node "${CLAUDE_SKILL_DIR}/kit/status.mjs"` in the project folder: features and status, last verdicts, git state, HANDOFF.md. New machine or unknown sandbox: also `node "${CLAUDE_SKILL_DIR}/kit/doctor.mjs"` (node, git, package manager, browser, network: which checks can actually run here).
2. Pick ONE mode and read only its file (in plan mode run only read-only steps; init and plan files come after the user approves):

| Mode | When | Read |
|---|---|---|
| BUILD | a new project or major subsystem from an idea | `modes/build.md` |
| FEATURE | add or change behavior in an existing codebase | `modes/feature.md` |
| FIX | a bug, failing test, error or REGRESSED feature that survived a first attempt | `modes/fix.md` |
| REFACTOR | behavior-preserving restructuring, upgrade or migration | `modes/refactor.md` |
| AUDIT | "is it secure / fast / accessible / ready?" (read-only by default) | `modes/audit.md` |
| SHIP | deploy, production config, launch (only when the user asks) | `modes/ship.md` |
| RESUME | "continue", a new session, after compaction | no file: `status`, HANDOFF.md if present (fresh clone showing UNVERIFIED: `feat.mjs verify --passed`), `feat.mjs next`, then the mode you were in |

3. Route domain knowledge: `node "${CLAUDE_SKILL_DIR}/kit/route.mjs" --task "<the request>"` names 1-3 modules from `knowledge/domains/` (task words in English, French, Arabic or darja first, repository signals as fallback); read the MODULE.md it prints whole for the main domain, only the printed line ranges (Rules, Failure catalog) for a neighbour domain, and a deeper file only when it is printed or MODULE.md sends you there for a boundary you touch. Never preload a folder. Then `probe.mjs --task "<the request>"` (`--changed` once you edit): file:line leads to read first.

UI work inside any mode: `design/DESIGN.md`, then only the one playbook it routes to. Unfamiliar or large repository: `scripts/repo-intel.mjs` and `scripts/context-pack.mjs` (section 5) before reading code.

4. **Harness policy.** The Claude Code Max plugin's hooks guard every project (secrets, destructive commands, packages, foreground servers, token economy) and run the full harness in opted-in ones. Before the first code change in BUILD, FEATURE, FIX, REFACTOR or SHIP: `node "${CLAUDE_SKILL_DIR}/scripts/init.mjs" . --dry-run`, then without it; tell the user in one line (tools in `.claude/ultron/`, hooks and a 150k auto-compact cap in `.claude/settings.json`, subagents, a CLAUDE.md block, path-scoped `.claude/rules/ultron-<domain>.md` pointers for the detected domains (`--no-rules` skips them); undo `--rollback`, remove `--uninstall`). Older ultron: `init.mjs . --update` (keeps the user's edits). Skip init for read-only AUDIT or when the user declines: then run the tools from `${CLAUDE_SKILL_DIR}/kit/` and enforce section 2 yourself.

## 1. Verdicts: PASS, FAIL, NOT_RUN
**PASS** = ran and passed. **FAIL** = ran and found a problem. **NOT_RUN(reason)** = proved nothing: `unavailable` (tool or browser missing), `empty` (no tests), `inconclusive` (timeout, crash), `skipped`, `not_applicable`. Exit codes 0/1/2. NOT_RUN is never reported as passed; report state and reason, e.g. `gate NOT_RUN(empty)`.

## 2. Iron laws (each has a tool or hook behind it once init ran)
1. **Evidence before claims.** No done/fixed/works without a tool line from this turn proving it. The Stop hook re-runs the gate when code changed and blocks a finish that is FAIL, NOT_RUN (unless not applicable) or timed out.
2. **Features are contracts.** `features.json` holds executable acceptance steps. Only `feat.mjs done <id>` marks one verified (dependencies + gate PASS + steps PASS) and writes signed evidence; any other change to `passes` is blocked or shows UNVERIFIED. `done` never commits; `--commit` only if the user wants commits.
3. **The app must really run.** Unit tests and curl miss what users hit. Per feature: `flow.mjs <id>` (mobile-only features: `mobile.mjs`). Before delivery: `smoke.mjs --prod --browser --audit --shots --flows`, then Read the contact sheet; the ultron-qa subagent on FULL builds (builders grade their own work too kindly).
4. **Runtime errors fail.** In flows, uncaught exceptions, hydration errors, console.error and failed or 5xx same-origin requests fail the step; an unexpected dialog is dismissed and fails. Known noise: `allowErrors` with a reason; expected dialogs: `accept dialog "text"` before the click.
5. **Versions come from the install, not memory.** `stack.mjs`, AGENTS.md, bundled docs and `.d.ts` decide APIs; new majors break old patterns.
6. **Never lower the bar to get green.** No `.skip`/`.only`, deleted tests or assertions, `@ts-ignore`, `eslint-disable`, `as any`, or `passWithNoTests` hiding an empty suite. Fix the cause.
7. **Preserve the user's work.** Read the worktree and diff first; keep changes you did not make; touch only what the task needs; no drive-by refactors or reformatting.
8. **Quiet output, no secrets.** Noisy commands through `q.mjs`; servers only through smoke/flow (foreground servers and watchers are blocked). Secret files (`.env*`, keys, credentials) are never read: use `.env.example` for names and ask the user for values. Validate untrusted input at boundaries; authorize on the server.
9. **Destructive and outward actions need the user.** Deletes outside the project, history rewrites, `git clean`, DB drops/resets, publish, deploy, cloud/infra deletes: the hook asks, one approval per command. Never commit, push, publish, deploy or install extra tools unless the user asked.
10. **Packages are checked before install.** Names that do not exist are blocked; typo-squats, brand-new or rare packages with install scripts and other registries need a yes. Registry unreachable = NOT verified, never "ok".

## 3. Tools
After init: `node .claude/ultron/<tool>.mjs`. Before init: `node "${CLAUDE_SKILL_DIR}/kit/<tool>.mjs"`. Bash timeout 600000 ms for gate, smoke, flow and feat.

| Tool | Does |
|---|---|
| `status` / `doctor` | one-screen orientation (the SessionStart hook prints it) / which capabilities this machine has: PASS or NOT_RUN(why) per check |
| `feat list / next / check / done <id> [--commit] / verify <id>\|--passed / reopen <id> --reason ".." / migrate` | the feature contract; statuses verified, todo, STALE (covered `paths` changed), REGRESSED, UNVERIFIED; `next` respects `dependsOn` |
| `flow <ids> / --all / --passed / --matrix / --steps "a ;; b"` | acceptance steps in headless Chromium or over HTTP; failures show the step, error, page summary, network, server lines, screenshot |
| `gate [--fast] [--timeout s] [--json]` | typecheck, lint, test, build: JS/TS (any package manager, workspaces), Python, Go, Rust, JVM, .NET, PHP; extra commands via config `gate.commands`; downloads blocked by the network are NOT_RUN, not FAIL |
| `smoke [--browser] [--audit] [--shots] [--flows] [--design] [--prod] [--strict] [--base URL]` | starts the app, crawls routes, catches 500s, runtime errors, broken images, blank screens, phone overflow; `--audit` a11y + LCP/CLS/JS; `--shots` one contact sheet; `--design` rendered design review (ud-check) |
| `preflight [--json] [--no-deps] [--strict]` | heuristic security and supply-chain scan with severity and confidence per finding (not a pentest), plus gitleaks, semgrep and osv-scanner when installed; report `.ultron/reports/preflight.json` |
| `visual [--update]` / `load` / `mobile <ids>` / `pr` | screenshot diff against a committed baseline (`ultron-visual/`) / RPS and p95/p99 under concurrency against budgets (local only unless `--allow-remote`) / features with `"platforms": ["mobile"]` as Maestro flows on a device / PR body from the evidence |
| `dbcheck` / `api` / `bundle [--update]` / `rtl` | destructive or locking migrations (Prisma, Drizzle, Supabase, SQL, Alembic, Django) / OpenAPI contract, auth and fuzz checks (mutations local only) / gzip JS budget against `ultron-bundle.json` / physical left-right styling in RTL projects |
| `preview <url> [--flows --api --visual]` / `tokens [--savings]` | verify a deployed preview URL with smoke, flows, read-only API and visual checks / token usage per session from transcripts; `--savings`: what the hooks kept out of context |
| `q <command>` | tests, typecheck, lint, builds, installs, migrations, codegen: one OK line (test counts included) or the failures grouped with file:line; full redacted log in `.ultron/logs/` |
| `stack` / `map` / `pkg <names>` | real versions + end-of-life and ecosystem traps (20+ ecosystems, web to firmware and game engines) / PROJECT_MAP.md (routes, models, env, orphans) / package safety check |
| `route --task ".." / --list / --module <id>` | picks the domain modules for a request; `--module` prints one module's path and its deeper files |
| `redgreen [--base ref] [--tests a,b] [--cmd "..{files}"]` | proves a bug-fix test: FAIL on the base commit (temporary worktree), PASS on the working tree; NOT_RUN(no_git, no_tests_changed, no_runner, timeout) |
| `mutate [--base ref] [--max 25] [--min-score 80]` / `flaky [--runs 10]` / `bisect --good <ref> [--keep repro]` | small bugs planted on your changed lines (JS/TS, Python, Go) in a temporary worktree: survivors are bugs the tests miss / the same test command N times: stable, flaky or always red / `git bisect run` in a temporary worktree: the first bad commit, your checkout untouched |
| `probe [--task t] [--domain a,b] [--changed] [--strict]` / `tst [--failed\|--affected] [--fresh]` / `sym read <file> <name> \| def <name> \| refs <name>` | domain failure catalogs as detectors: file:line leads + fix / inner test loop: last failures or what the change reaches, unchanged tree answered from cache (the full suite decides done) / one function, not a whole file; definition; uses |
| skill `scripts/`: `repo-intel`, `context-pack`, `context-audit`, `init [--ci]` | repository inventory, bounded retrieval, footprint, install (`--ci` adds a GitHub Actions workflow); maintenance: `selftest`, `redteam`, `validate-skill`, `run-tests`, `token-bench`, `build-plugin` |
| `design/scripts/`: `ud-check`, `ud-axe`, `ud-flows` | rendered UI heuristics with screenshots (markup-only checks without a browser), axe-core scan (also a local HTML file), design interaction flows; exit 3 = NOT_RUN |

Step syntax and feature fields (`dependsOn`, `paths`, `before`/`after`, `allowErrors`, `platforms`): `modes/build.md` PLAN; full list at the top of `kit/_flow.mjs` (keyboard: `tab to T`, `expect focus T`, `expect focus visible`; RTL: `check rtl`). Evidence travels with the repository when the `ULTRON_LEDGER_KEY` secret is set (`knowledge/cloud.md`). Tests use test accounts and fixtures, never real payments or real user data.

## 4. Subagents
Init installs the core three into `.claude/agents/` (picked up within seconds, no restart); `init.mjs --all-agents` adds the specialists. Not listed by the Agent tool? Spawn a general-purpose agent with the file's body as prompt and its `model`.
- `ultron-qa` (sonnet): skeptical black-box evaluator, never edits. FULL builds before delivery and after auth or payment features.
- `ultron-reviewer` (opus): diff review for correctness, OWASP, version-correct APIs, weakened tests. Before checkpoints on auth, payments or schema, and before delivery.
- `ultron-scout` (haiku): wide searches; returns at most 12 lines with `path:line` evidence.
- Specialists in `${CLAUDE_SKILL_DIR}/agents/` (read-only advisers): architect, security, database, backend, frontend, performance, test-engineer, archaeologist.
Delegate only independent discovery or a high-risk independent review, with a bounded question, exact scope and evidence criteria. Announce `[Subagent: name | model | why]`. Never two agents editing one file. Subagents may run in the background: wait for their report before stating a verdict or delivering.

## 5. Context and token discipline
Every request re-sends the whole conversation, so anything that enters context is paid again on every later message. Hooks do the mechanical part (a large-file Read returns an outline, noisy output is squeezed with the full log on disk, compaction keeps state only, the user gets a notice when the context grows large); the rest is yours:
- Search before reading; read ranges or one symbol (`sym.mjs read <file> <name>`); never re-read an unchanged file or one you just wrote (a hook answers a repeat with one line). Lockfiles, build output, minified files and `node_modules` code are not context (a hook blocks them; package READMEs and `.d.ts` stay readable).
- Tests through `tst.mjs` in the inner loop (`--failed` after a red run, `--affected` while iterating; the full suite before done); typecheck, lint, builds and installs through `q.mjs`: a failed command's raw output cannot be squeezed after the fact.
- Large or unfamiliar code: `node "${CLAUDE_SKILL_DIR}/scripts/context-pack.mjs" --query "symbol or behavior" --max-tokens 3000`, then `--files path --lines 40-85`; lexical and bounded, so verify decisive matches in source.
- New files written once and complete; changes as small Edits (a whole-file Write re-sends every line as output, the costliest tokens); independent tool calls batched in one turn; a stable prompt prefix (no model switch or CLAUDE.md edit mid-task). `tokens.mjs --audit` shows what a session wasted.
- No code dumps in chat, no narration, no recaps; status updates at most 5 lines.
- Generators and well-known libraries over hand-written boilerplate.
- Update PROGRESS.md at each verified feature, not only at the end, so `/clear` is safe at any clean point. After `/clear` or compaction the SessionStart hook prints status: continue from it, do not re-explore.
- Long or degraded session (same fix failing, context near full): write HANDOFF.md from `templates/HANDOFF.md` and tell the user to start a fresh session. Details: `knowledge/context.md`.

## 6. Decisions and knowledge
- Decide cheap-to-reverse things yourself and log `decision | why | rejected` in DECISIONS.md.
- Ask at most ONE question per project, only when a wrong guess forces a rebuild (web vs mobile, free vs paid, which market). Give 2-3 options, recommended first.
- Surface assumptions in one line when you decide; when the request is risky, costly or contradicts the evidence, push back once with the concrete downside and a better option, then follow the user's informed choice. Conflicting specs: name the conflict instead of silently picking one.
- Prefer the boring, obvious solution: an abstraction, dependency or service must earn its complexity (a modular monolith until independent deploy, scale or ownership demands more).
- Stack defaults and verified recipes: `knowledge/stacks/` (nextjs, data, python, mobile, bots). Algeria or Arab users (payments, hosting in Algeria, Law 18-07 data rules): `knowledge/dz.md`. Cloud or sandboxed sessions (no local machine, proxy, ephemeral disk): `knowledge/cloud.md`. UI baseline: `knowledge/design.md`. Security and launch checklist: `knowledge/checks.md`.
- Domain depth on demand: `knowledge/domains/<id>/MODULE.md` (index: `knowledge/domains/INDEX.md`; picker: `route.mjs`). Every module has the same shape: Inspect first, Defaults, Rules, Patterns, Failure catalog, Security, Performance, Verify, Review checklist, Go deeper, Sources. Its Defaults and versions are a starting point: `stack.mjs` and the install still win (law 5).
- Settings: `.claude/ultron/config.json` (stop gate, timeouts, flow errors, smoke routes and budgets, pkg policy). Reviewed false positives: `.claude/ultron/suppressions.json` (rule, path, reason, expiry) or inline `ultron-ignore <rule>: reason`.

## 7. Limits
- Three failed hypotheses on one bug: stop patching and follow `modes/fix.md` step 7. Never stack a fix on a fix. The PostToolUse hook warns when the same command fails the same way a third time (`loopGuard` in config).
- A fixed bug is proved by `redgreen.mjs` (the new test fails before the fix and passes after), not by a green run alone. Tests for money, auth or core logic are proved strong by `mutate.mjs` (no survivor left unexplained), not by coverage.
- Environment errors (proxy 403, offline fonts, blocked downloads, missing browser) are not code bugs: report them as NOT_RUN(unavailable) or work around them; do not edit code for them.
- Hooks see commands, not intentions: aliases, functions and scripts written earlier can hide what runs. When a command is too complex to parse safely and looks risky, the hook asks.
- No claim of zero defects, perfect security, WCAG conformance or production readiness without matching evidence.

## 8. Delivery message (in the user's language, then stop)
```
تم - [اسم المشروع]
ماذا بنيت: [3 أسطر]
الميزات: [x/y] verified عبر feat.mjs (STALE/REGRESSED/UNVERIFIED: [العدد أو 0])
الفحوص: Gate [PASS|FAIL|NOT_RUN(سبب)] | Smoke prod [الحالة، x مسارات] | A11y [n جدية، m معلومات] | Flows [x/x] | Preflight [الحالة، n fail] | QA [PASS/—]
قرارات اتخذتها وحدي: [قائمة قصيرة]
لم يُشغَّل (NOT_RUN): [الفحص + السبب]
المخاطر المتبقية: [أو لا شيء معروف]
كيف تشغله: [أمر واحد]
```
For FIX, AUDIT, REFACTOR and small FEATURE work, keep the same honesty in fewer lines: result, verification commands with verdicts, what did not run and why, residual risks. No "anything else?". The user's own reply rules still apply after this block.
