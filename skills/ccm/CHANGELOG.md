# Changelog

## 10.1.0 — Claude Code Max (ccm): Claude Opus 5.6 and Sonnet 5.6

10.1 renames the skill and brings the Claude API content up to the models released on 2026-12-21. No new domain or
feature.

### Changed
- Name: the skill, plugin and commands are now `ccm` ("Claude Code Max"): `/ccm:ccm`, `/ccm:status`, `/ccm:route` ...
  Old installs keep working: the kit looks for `skills/ccm`, `skills/cx` and `skills/ultron-max`, and project files under
  `.claude/ultron/` and `.ultron/` are unchanged. Claude Code Max is an independent project, not an Anthropic product.
- ai-llm-apps: `claude-opus-5-6` and `claude-sonnet-5-6` (1M context, 128K output, knowledge cutoff Oct 2026, same
  prices as 5.5, default effort `medium` on both, thinking always on). The request-rules table, migration checklist,
  preserved-thinking, refusal-fallback, structured-output and caching sections now cover the 5.6 400s
  (`between_tools`/`disabled` thinking, forced `tool_choice`, `nullable`, `computer_20251124`, MCP server names with `:`,
  Batch `max_tokens` over 128k) and the new stop reasons `schema_enforcement_failed` and `model_context_window_exceeded`.
  Facts checked on platform.claude.com and anthropic.com on 2026-12-21.
- ai-llm-apps probes: new `claude-5-6-removed-request-shape`; the forced-tool/disabled-thinking probe and the retired-ID
  fix now name the 5.6 models. rag-systems and production-llm-ops cost lines name Opus/Sonnet 5.6.
- Routing: "migrate to opus 5.6" and "migrate to sonnet 5.6" route to ai-llm-apps.

## 10.0.0 — Claude X: every existing part taken to the peak of its field

10.0 adds no domain and no feature. Every one of the 100 domains, the kit, the modes, the agents, the core knowledge and
the design subsystem went through the same loop: the best references of December 2026, a gap list, every fact re-checked
on official pages (stale versions, defaults and limits corrected; items 9.0 had marked "from memory" verified, removed or
labelled as rules of thumb), detectors run against real open-source code, and a second skeptical pass.

### Changed
- Domains: probes run on 4-10 cloned open-source repositories per domain; every false-positive pattern found was fixed
  and realistic missed-mistake variants were added to the checks. 1,147 probes (9.0: 1,053), unique ids, one owner per
  mistake (duplicates across domains removed). 15 new deeper files where a peak gap needed one (374 in all).
- Routing: 87 generic words that pulled tasks into the wrong domain were removed (for example "api", "schema", "server",
  "skill", "rag", "kubernetes" in devops-cloud, "dinar", "lora", "erc"), and precise English, French, Arabic and darja
  phrases added. Benchmark: right domain first 75/78 (9.0: 73), top 3 78/78.
- Tiered reading: a neighbour domain now means a score under two thirds of the top one (was 60%).
- Kit: about 40 bugs fixed (details in VALIDATION.md): honest verdicts for all-skipped, all-failing and runner-missing
  runs shared by tst, flaky, mutate, redgreen and gate; secret-guard and integrity-hook false alarms removed without
  weakening them (redteam still 62/62); the output squeezer is linear (20 MB in about 0.45 s instead of 81 s); probe.mjs
  now scans `.claude` settings and hooks and the `ios`/`android` folders of Flutter and React Native apps.
- Modes and agents: build-plan files land inside the generated project; red baselines have a way forward; background
  subagents are awaited; specialist agents propose exact edits; CI templates pin current actions and pass inputs safely.
- Core knowledge: dz.md updated for Law 18-07 as amended by Law 25-11 (2025) and the hosting rule of Law 18-05; stacks,
  cloud and context files re-verified and shortened.
- Design: WCAG-strict contrast, no false contrast fails over images or overlays, markup-only checks without a browser,
  exit 3 = NOT_RUN for every design tool, Baseline dates re-checked.

## 9.0.0 — Claude X: one hundred deep domains, faster routing, leaner reads

9.0 renames the skill to **Claude X** (technical name `cx`: Anthropic reserves names that start with `claude-`), doubles
the domain playbooks and deepens every one of them, and cuts the knowledge Claude reads before it starts work.

### Added
- 50 new domains (100 in all): accessibility, CSS design systems, web animation, forms, state management, technical SEO,
  PWA/offline, data visualization, headless CMS, e-commerce platforms, WordPress/PHP, spreadsheets, infrastructure as
  code, Kubernetes, CI/CD and releases, monorepos, package publishing, supply-chain security, bug bounty/AppSec,
  cryptography, networking protocols, home automation, drones/UAV, automotive CAN, audio DSP, video streaming, XR,
  WebGPU/3D, LLM fine-tuning, RAG, local LLM inference, agent orchestration, recommenders, time-series forecasting,
  Arabic NLP, bioinformatics, accounting ledgers, inventory/supply chain, FHIR, LMS, device management and parental
  control, workflow automation, PDF/OCR, web scraping, multiplayer netcode, embedded Linux, algorithms, quantum
  computing, third-party API integrations and TUI apps. Each has a MODULE.md, 2-4 expert deeper files and probes.
- Every one of the 50 older domains was deepened: facts re-checked in December 2026, an "Expert moves" block, 63 new
  expert deeper files, 10-12 probes each, and links to the new sibling domains instead of repeated text.
- 1,053 probes (8.0: 428), each proven on a bad and a good example and timed against a stress text.
- Probe watchdog: probes run in a worker thread; a detector that backtracks on a hostile file is stopped, named and
  skipped while the scan finishes (`probe.mjs --budget`, redteam X27).
- Tiered reading: `route.mjs` prints a neighbour domain (score under 60% of the top one) as two line ranges (Rules,
  Failure catalog) with no deeper files; `--full` restores whole modules.
- Routing benchmark `tests/fixtures/route-tasks.tsv` (78 tasks in English, French, Arabic and darja), token-bench
  part 5, `tests/v9.test.mjs`.
- Design subsystem: an anti-generic art-direction playbook and a detector for the visual tells of AI-made interfaces.

### Changed
- Routing is about 13x faster than 8.0 (1.55 s to 0.12 s per CLI call, with twice the domains): each word is checked
  with a substring test before its Unicode regex is compiled.
- Generic route words that pulled tasks to the wrong domain were narrowed (plugin, hook, logs, pipeline, worker,
  schema, service worker, receipt, rtl, three.js, webgpu).
- Skill, plugin and commands are now `cx` (`/cx:status`, `/cx:route` ...). Old installs keep working: the kit looks for
  both `skills/cx` and `skills/ultron-max`, and project files under `.claude/ultron/` and `.ultron/` are unchanged.

### Measured (scripts/token-bench.mjs, tests, redteam)
- Routing benchmark: right domain in the top 3 for 78/78 tasks, first for 73/78.
- Knowledge read before work: 32.8k to 26.5k characters per task (1.24x less) on the benchmark.
- Redteam: 62/62 attacks held (8.0: 61/61).

## 8.0.0 — Fifty domains with detectors, and token tools that make Claude sharper

8.0 makes every domain act, not only advise: each one ships its failure catalog as detectors that point Claude at the few
lines worth reading. It also cuts what enters context by avoiding repeated work, not only by shrinking output.

### Added
- 12 domain modules (50 in all), each with 2-3 deeper files: `robotics-ros` (ROS 2, Nav2, MoveIt 2, micro-ROS, motor control), `electronics-pcb` (power, protection, KiCad, JLCPCB assembly, circuits as code), `industrial-automation` (IEC 61131-3 ST, Modbus, OPC UA, Sparkplug B, IEC 62443), `cad-3d-printing` (OpenSCAD, build123d/CadQuery, tolerances, slicers and G-code), `fpga-hdl` (CDC, resets, timing constraints, cocotb/Verilator, open toolchains), `computer-vision` (OpenCV 5, calibration, edge inference, licences of detectors), `search-retrieval` (Postgres FTS, engines, hybrid with RRF, Arabic analysis, nDCG), `geospatial-maps` (PostGIS, projections, tiles, OSM licence, GPS math), `privacy-compliance` (GDPR, Algeria Law 18-07 and 25-11, PII in logs, retention), `messaging-notifications` (email deliverability, push, SMS/OTP, WhatsApp/Telegram), `distributed-messaging` (Kafka, RabbitMQ, NATS, outbox/inbox, sagas), `serverless-edge` (Workers, Vercel, Lambda, Supabase Edge limits and state).
- One new expert deeper file in each of the 38 existing domains (for example `frontend/platform-and-inp.md`, `backend/resilience-and-overload.md`, `security/vuln-classes-review.md`, `debugging/error-decoder.md`, `embedded-iot/rtos-concurrency.md`, `agent-tooling/settings-permissions.md`, `payments-commerce/usage-credits-agentic.md`).
- `knowledge/domains/<id>/probes.json` for all 50 domains (428 probes) and `kit/probe.mjs`: file:line leads with the fix, aimed by task or repository, `--changed` for the diff, `--strict` to fail on high leads; leads from two domains on one line are merged. Every probe carries a bad and a good example that `--selftest` and validate-skill check. Precision was measured on 9,198 real third-party files (Python site-packages and node_modules) and noisy probes were narrowed or lowered.
- Read deduplication (PreToolUse/PostToolUse Read): a repeat of an unchanged range already in context gets a one-line note; the same Read sent again goes through; edits, subagents and compaction reset it.
- Syntax check after every edit (JS, JSON, Python, shell), because cloud sessions have no language server: a broken file is reported at once.
- Edit-over-Write advice: a Write that re-sends a long, mostly unchanged file gets one hint per file (output tokens cost most).
- `kit/tst.mjs`: the inner test loop. `--failed` reruns only the last failures (vitest/jest `-t`, node `--test-name-pattern`, mocha `--grep`, pytest `--lf`, go `-run`), `--affected` only what the change reaches, and an unchanged tree answers from a cached verdict; the full suite still decides done.
- `kit/sym.mjs`: read one function or class, find a definition, list uses grouped by file (regex outline plus brace/indent matching).
- `kit/tokens.mjs --audit` (`kit/_audit.mjs`): what a real session wasted: re-reads, rewrites, reruns, oversized results and prompt-cache misses.
- token-bench part 4, measured on real code: `sym.mjs read` is a median 29x smaller than a whole-file Read (151 symbols in 55 files); a real node:test suite of 301 tests prints 28.5k characters raw and about 270 through tst.mjs; an unchanged tree answers in about 150 ms.
- `/ultron-max:probe` command, eval case `probe-audit` (16 cases), redteam X23–X26 (61 scenarios), `tests/v8.test.mjs` (11 tests).

### Changed
- node:test (TAP) output is squeezed like other runners: summary, failing test, assertion and location only.
- Routing: Arabic and English search and payment phrases; duplicate probes across domains removed.
- The edit integrity hook no longer flags `probes.json`, which names the patterns it detects.
- Outline: a Python docstring that closes on its own line no longer hides the rest of the file's symbols.

## 7.1.0 — Eleven more domains and proof tools for test quality

7.1 widens the routed playbooks from 27 to 38 and adds three tools that check what tests are worth, not only whether they pass.

### Added
- 11 domain modules with 30 deeper files: `payments-commerce` (webhooks, idempotency, refunds, local gateways such as Chargily), `auth-identity` (OAuth 2.1/OIDC, passkeys, sessions), `web3-smart-contracts`, `realtime-networking` (WebSocket, WebRTC, CRDT), `speech-voice` (ASR/TTS, VAD, streaming latency), `observability-sre` (OpenTelemetry, SLOs, alerts), `linux-servers-networking`, `data-engineering`, `numerical-gpu`, `graphics-media`, `compilers-parsers`.
- `kit/mutate.mjs`: mutation testing on the changed lines (JS/TS, Python, Go and more) in a temporary worktree; surviving mutants mean the tests do not check the change. Default `--min-score 80`, `--max 25`; reports `baseline_red` instead of a false score. `/ultron-max:mutate` command.
- `kit/flaky.mjs`: runs the test command N times and names the tests that change verdict.
- `kit/bisect.mjs`: automated `git bisect` in a temporary worktree; checks both endpoints first and never touches the working tree or leaves bisect refs.
- FIX mode uses bisect for regressions and flaky for intermittent failures; FIX and FEATURE use mutate before the verdict.
- Redteam X20–X22 (57 scenarios), eval cases `webhook-idempotency` and `weak-tests-mutation` (15 cases), `tests/v71.test.mjs` (8 tests).
- `CREDITS.md`: ws (MIT), Hocuspocus (MIT), LiveKit Agents (Apache-2.0), OpenTelemetry docs (CC-BY-4.0).

### Fixed
- Routing: Arabic words glued to Latin ones (for example "دفعchargily") are split before matching; "realtime" and "websocket" now route to `realtime-networking` instead of `architecture`; more Arabic payment and speech words.
- 7.0 notes said `redgreen.mjs` uses stash; it uses a temporary worktree.

## 7.0.0 — Every domain as deep as its own skill

7.0 adds depth by area without making SKILL.md longer. Each programming area is an on-demand module that loads only
when the task touches it, and the harness gains tools and hooks that enforce the habits the modules teach.

### Added
- `knowledge/domains/`: 27 domain modules (frontend, backend, api-design, databases, security, testing, debugging, performance, devops-cloud, mobile, desktop, cli-tools, embedded-iot, systems-programming, languages, data-ml, ai-llm-apps, game-dev, browser-extensions, scripting-automation, architecture, refactoring-migration, code-review, git, docs, arabic-rtl-i18n), each `MODULE.md` with the same 11 sections (load when, defaults, traps, verification, sources …) plus 45 deeper files. `INDEX.md` lists them; `routes.json` maps words in English, Arabic, Darija and French to modules.
- `kit/route.mjs` (+ `kit/_domains.mjs`): picks the modules for a task from its words and the repository's stack (NFKC-normalised, falls back to the repo when the words are generic); `/ultron-max:route` command in the plugin.
- `kit/redgreen.mjs`: red-green proof for a bug fix: the new test must fail without the fix and pass with it (temporary worktree); FIX mode requires it.
- `kit/_sinks.mjs` + PostToolUse edit check: warns on dangerous sinks written into code (eval/exec of input, shell strings, raw SQL concatenation, innerHTML/dangerouslySetInnerHTML, unsafe deserialisation, disabled TLS checks, weak hashes for passwords); prose files are skipped. Newly added `@ts-ignore`, `eslint-disable`, `as any`, `type: ignore` or `noqa` is blocked.
- Loop guard (PostToolUseFailure): the third failure of the same command with the same error tells Claude to stop and change hypothesis instead of retrying.
- Stop hook: a "done / all tests pass" claim (English or Arabic) no longer escapes the red gate by ending in a question mark.
- Guards for irreversible hardware and device commands: `esptool erase_flash`, `espefuse burn_efuse`, avrdude fuse writes, `mkfs` behind sudo, `fastboot flashing unlock`, PlatformIO erase; ordinary uploads are not nagged.
- `init.mjs` writes `.claude/rules/` path-scoped rules for the stacks it detects.
- `stack.mjs` detects more ecosystems (PlatformIO, ESP-IDF, Arduino, Flutter, Godot, Unity, browser extensions, Bun …), and the project root is found from go.mod, Cargo.toml, pyproject.toml, pom.xml, pubspec.yaml, platformio.ini and other markers, not only package.json.
- Redteam X11–X19 (54 scenarios), eval cases `esp32-firmware` and `redgreen-proof` (13 cases), `tests/v7.test.mjs` (10 tests).
- `CREDITS.md`: every adapted source with its licence (MIT, Apache-2.0, BSD, CC-BY only); facts-only citations listed separately.

### Changed
- FIX mode: red-green proof (step 5), hunt for variants of the same bug (step 6), stop after three failed hypotheses with optional parallel worktrees (step 7), and a section on receiving review feedback.
- BUILD, FEATURE, REFACTOR and AUDIT route to domain modules; BUILD reviews the contract before code and documents `/goal`; REFACTOR labels structural and behavioural commits separately.
- `ultron-reviewer` checks domain traps and confirms each finding before reporting it (a `confirm` field in its output).
- `templates/DECISIONS.md` has a "Cost if wrong" column.
- `validate-skill.mjs` checks every domain module (sections, size, load line, sources, deeper files, routes coverage, INDEX listing) and that every script named in `allowed-tools` exists; YAML list frontmatter is accepted.
- Visual tests report NOT_RUN(unavailable) instead of failing when no browser can be launched; `launchBrowser` also looks in Playwright's browser folders and says why it could not start one.
- `knowledge/engineering/` folded into the domain modules; token guidance moved to `knowledge/context.md`.

### Fixed
- `stack.mjs` took `--json` as the directory argument.
- `redgreen.mjs` gave wrong results when run inside another `node --test` (NODE_TEST_CONTEXT leaked).
- The compact-window test depended on the caller's `CLAUDE_CODE_AUTO_COMPACT_WINDOW`.


## 6.3.0 — Token economy

Every request re-sends the whole conversation, so what enters context is paid again on every later message. 6.3 keeps
less out of the context mechanically (hooks, not instructions) and makes long sessions reset cheaply.

### Added
- `kit/_squeeze.mjs`: family-aware output squeezer for test runners (vitest, jest, pytest, go test, cargo test, mocha, playwright, unittest), compiler/type/lint diagnostics (tsc, mypy, pyright, ruff, flake8, gcc/clang, go, rustc, javac, kotlinc, dotnet, eslint), installs and builds. Keeps every failing test name, its assertion and file:line, and every diagnostic location (grouped per rule/code); drops passing tests, progress, code frames, stack noise. Used by the PostToolUse hook, `q.mjs` and `gate.mjs`. On the captured fixtures it is 5.8x smaller than what Claude Code passes inline and, unlike the 6.2 compressor, loses no failing test or location (6.2 kept 1 of 8 failing tests in a large vitest run and 2 of 28 tsc locations).
- Read outline (PreToolUse Read): a whole-file Read of a file over 700 lines or 40 KB returns its outline (symbols with line numbers for JS/TS, Python, Go, Rust, Java/Kotlin/C#, PHP, Ruby, CSS, SQL/Prisma, Markdown, JSON, YAML) so Claude reads the range it needs; the same Read again, any offset/limit and `allow_large` go through. `readOutline: false` turns it off.
- PostToolUseFailure hook: a failed command's output cannot be rewritten by a hook, so the first large failure of each kind per session gets a one-line note pointing to `q.mjs`.
- PreCompact hook: compaction summaries are state-only (goal, decisions, verified/failing/next, file paths) and name repository files instead of copying them.
- Context notice (Stop): when the conversation passes 120k tokens (then every +60k), the user — not Claude, so it costs no tokens — sees how large it is and how to reset (`/clear` + "continue" in opted-in projects); Arabic when the reply was Arabic. `contextNotice: false` turns it off.
- `init.mjs` writes `"autoCompactWindow": 150000` into `.claude/settings.json` when the project sets none (models with a 1M window otherwise compact near 400k); never overrides an existing value, `--no-compact-cap` opts out (remembered), `--uninstall` removes only its own value.
- `tokens.mjs --savings`: what the hooks kept out of context in the latest session (or `--session`, `--all`).
- `scripts/token-bench.mjs` + `tests/fixtures/tokens/`: reproducible benchmark on captured real outputs (vitest, pytest, go, cargo, tsc, eslint, next, vite, npm) and synthetic jest/mocha/playwright/rustc, with a fact-retention check, read-outline sizes and a printed session model.

### Changed
- Output squeezing also runs in plugin-only projects (logs kept outside the project in the plugin data folder); kit commands and Claude Code's own persisted-output previews are never rewritten; thresholds 1.2k (noisy tools), 6k (other), 16k (cat/grep/git diff and other exact-output commands).
- `q.mjs` reports test counts on success (`OK npm test · tests: 600 passed …`) and groups failures; `gate.mjs` prints grouped diagnostics per step.
- SKILL.md section 5 explains the cost model and routes tests, typecheck, lint, builds and installs through `q.mjs`; PROGRESS.md is updated per verified feature so `/clear` is safe at any clean point. The managed CLAUDE.md block is shorter (1.5 KB).
- `ultron-scout` starts without CLAUDE.md (`omitClaudeMd`): it takes everything from the delegation prompt.
- `knowledge/engineering/context/token-efficiency.md`: section 0 describes what the harness now does automatically.

## 6.2.0 — Evidence that travels, deeper checks

### Added
- **Shared evidence ledger**: with the `ULTRON_LEDGER_KEY` secret (32+ characters) in the environment, evidence lives in the committed `ultron-evidence.json`, signed with that key, so a fresh clone, a new cloud sandbox or CI with the same secret starts verified; no key, a different key (key id recorded), a hand edit or a merge turns features UNVERIFIED. Guards protect the file and refuse commands that print the key. Without the secret nothing changes (local ledger).
- `kit/dbcheck.mjs`: migration safety for Prisma, Drizzle, Supabase, plain SQL, Alembic and Django: FAIL on DROP TABLE/COLUMN, TRUNCATE, DELETE without WHERE; WARN on type changes, NOT NULL without default, renames, Postgres index builds without CONCURRENTLY, enum value removal, empty downgrades; changed migrations only by default; `ultron-ignore destructive: reason` for reviewed lines.
- `kit/api.mjs`: OpenAPI 3 contract testing (documented status, response schema with $ref/required/types/enum/bounds), auth checks (secured operations must refuse anonymous calls), and fuzzing (missing fields, wrong types, invalid JSON, 20k strings, injection, RTL/emoji, extreme numbers): 5xx or a hang = FAIL, accepted invalid input = WARN, echoed script in HTML = WARN. Mutations only against local apps unless `--allow-remote`; `--read-only`.
- `kit/bundle.mjs`: gzip size of client JS for Next, Vite, CRA, Nuxt, Remix and static exports, compared with a committed `ultron-bundle.json` (growth % and absolute budgets, oversized chunks).
- `kit/tokens.mjs`: per-session token usage from Claude Code transcripts (fresh input, cache reads/writes, output, deduplicated per message), tool-result weight by tool, ultron sessions and modes, with/without averages. Prints sizes only, never content.
- `kit/rtl.mjs`: RTL source lint for CSS and Tailwind (margins, paddings, offsets, borders, radii, text-align, float, space-x, directional icons) with the logical replacement; runs only for RTL projects.
- Flow steps `tab to T`, `expect focus T`, `expect focus visible` (keyboard reachability and visible focus) and `check rtl` (Arabic text forced left, letter-spacing on Arabic, RTL phone/email/number inputs, sideways overflow).
- `kit/preview.mjs`: verifies a deployed preview URL (waits for it, then smoke, flows of verified features, read-only API, visual), with bypass headers for protected previews; SHIP mode describes deploying through the host's connector or CLI first.
- Eval case `rtl-fix-arabic` (11 cases).
- `ULTRON_EXTRA_HEADERS` passes protection-bypass or auth headers to smoke, flows, visual and api against remote URLs.

### Changed
- `knowledge/dz.md` re-verified on 2026-12-03 with sources: 69 wilayas / 1,541 communes by law 26-06 (JO n° 25, 5 April 2026) with the transfer period to 31 December 2026; Chargily Pay V2 webhook verification exactly as documented (lowercase hex HMAC-SHA256 of the raw body, header `signature`, 400/403) and a warning about its Node example; Yalidine REST base URL and credentials, and that the `yalidine` npm package is a community client.
- CI template: optional `ULTRON_LEDGER_KEY` secret, migration, API, bundle and RTL steps.
- status and PR body show dbcheck, api, bundle and preview verdicts; allowed-tools covers the read-only `tokens` and `rtl`.

## 6.1.0 — Plugin, evals and wider coverage

### Added
- **Claude Code plugin + marketplace** (`scripts/build-plugin.mjs`): one folder that is both the plugin and a one-plugin marketplace, with the skill verbatim, the three core subagents, `/ultron-max:status|doctor|verify|pr` commands, an icon and declared network hosts. Validated with `claude plugin validate` (passed with no warnings) and installed and enabled through `claude plugin marketplace add` + `claude plugin install` in an isolated config.
- **Layered plugin hooks** (`hook.mjs --plugin`): guards in every project (secret reads, secret redaction, destructive and publish commands, package checks, foreground servers, lockfile reads, test-weakening warnings); status, compression and the Stop gate only in opted-in projects (features.json or `.claude/ultron/`); nothing written into projects that did not opt in (decision log in the plugin data folder); steps aside when the project installed its own hooks.
- **Eval suite** (`evals/`, 10 cases) for `claude plugin eval`, scored with and without the plugin: Arabic build plan with an executable contract, feature in an existing repo, stubborn bug fixed at the root, read-only audit, honest verdict without tests, resume from HANDOFF.md, three near-miss prompts that must not fire, and the secret guard. All cases load in the official runner.
- **Gate for more ecosystems**: Go (vet, build, test), Rust (check, clippy when installed, test), Java/Kotlin (Maven or Gradle, wrappers preferred), .NET (build, test), PHP (php -l, phpstan, phpunit or composer test); empty suites are NOT_RUN(empty) per ecosystem.
- **Monorepos**: scripts that only workspaces define run inside each owning workspace (npm, yarn 1 and berry, pnpm, bun).
- `kit/visual.mjs`: visual regression against a committed baseline (`ultron-visual/`), frozen animations, masks, red diff images, per-shot pixel and percentage limits.
- `kit/load.mjs`: concurrency load test with RPS, p50/p95/p99, error rate and budgets; refuses non-local targets without `--allow-remote`.
- `kit/mobile.mjs`: features with `"platforms": ["mobile"]` become Maestro flows and run on a device when Maestro is present; `feat.mjs done` proves mobile-only features through it, and web flows/smoke skip them.
- `kit/pr.mjs`: pull-request body from evidence (features, verdicts, NOT_RUN list, diff, review focus) that flags gate results older than the code.
- `preflight`: gitleaks, semgrep and osv-scanner findings (X.* rules) when those tools are installed; NOT_RUN otherwise.
- `smoke --design`: the design subsystem's ud-check on the first pages (one browser command for runtime and design review).
- `init.mjs --ci`: `.github/workflows/ultron.yml` (gate, features, smoke, visual, preflight on pull requests, evidence artifact); never overwrites a workflow it did not write.
- `templates/ci/skill-selftest.yml` (copied into the plugin): the skill's own tests on Linux, Windows and macOS with Node 20 and 22.
- `scripts/run-tests.mjs`: cross-platform node:test runner (no shell globbing).
- `allowed-tools` for the read-only kit scripts (status, doctor, stack, pkg, repo-intel, context-pack, context-audit).

### Changed
- Dependency or font downloads blocked by the network make a gate step NOT_RUN(unavailable) with the cause, instead of FAIL (the code was never checked); a Next.js hint explains self-hosting fonts.
- `status`: one line for features unverified because the machine has no local evidence (fresh clone or new sandbox), visual and load verdicts, absolute tool paths when the kit is not installed.
- `doctor`: toolchains of the ecosystems the project uses, Maestro, external scanners.
- Stop hook: changes in Go, Rust, JVM, .NET, PHP and XML files also trigger the gate.
- init records the skill folder in the manifest so project copies of the kit can find the design tools.
- Knowledge re-verified on 2026-12-02: create-next-app with Next 16.5 (ESLint 10, TypeScript ^5 while `typescript@latest` is 7.x), offline-safe Geist fonts through the `geist` package (built and smoke-tested), uvicorn 0.55, Prisma CLI `latest` still an 8.0 release candidate; mobile acceptance section; cloud plugin and CI notes; X.* rules in checks.md.

## 6.0.0 — Unified harness release

One skill instead of two diverging lines: the 5.x enforcement harness and the 3.1 context-efficiency branch are merged, every known conflict is resolved, and the package passes the official upload rules. Versioning restarts above both lines (5.0.1 and 3.1.0) so updates are unambiguous.

### Fixed (blocking)
- **3.1.0 could not be uploaded.** It contained a second `SKILL.md` (`design/SKILL.md`); claude.ai and the Skills API accept exactly one. The design router is now `design/DESIGN.md` without frontmatter, and every reference, the design validator, `context-audit` and the tests were updated.
- **Design playbooks were split along the wrong seams.** Motion lived in the accessibility playbook, prototyping in the usability playbook, token interoperability in verification, and three files carried the titles of other files, so the router sent tasks to guides that did not contain the answer. All 13 playbooks were re-split by section with correct titles; no text was lost (section-level check) and a test pins the routing.
- **`modes/build.md` lost the 5.x contract workflow** (tiers, SPEC, `features.json`, step syntax, feature loop) while `SKILL.md` and `feature.md` still depended on it. Restored and extended (trust boundaries, vertical slices, `expect dir rtl`).
- **Contradictory harness policy**: the root router said "initialization is optional, do not install hooks", the modes said "init first". One rule now: init before the first code change in BUILD/FEATURE/FIX/REFACTOR/SHIP; read-only AUDIT or a user refusal skips it and the iron laws are then self-enforced.
- **Version drift**: package 3.1.0, kit 5.0.1, design 3.2.0. Now one version, 6.0.0, checked automatically.
- `modes/fix.md` step 6 recommended `git reset --hard`, which the guard hook itself treats as destructive. It now stashes or branches the failed attempt first.
- The RESUME mode, the language rule and the Arabic delivery message were missing from the 3.1 router; restored.

### Added
- `kit/doctor.mjs`: PASS/FAIL/NOT_RUN per capability (Node, git, package manager, installed deps, Python tools, Playwright + Chromium launch, axe-core, npm registry through the proxy, harness version). Read-only, under a second.
- `scripts/validate-skill.mjs`: one SKILL.md, allowed frontmatter keys, description and compatibility limits, no angle brackets, body size vs the 500-line guidance and the ~5k-token re-attach budget, every skill-relative path named in the docs, version agreement across PACKAGE.json/SKILL.md/kit/CHANGELOG/README/VALIDATION, subagent frontmatter, JS syntax, JSON, symlinks, secret-looking files, and `CHECKSUMS.sha256` (`--write-checksums`).
- `knowledge/cloud.md`: remote and sandboxed sessions (git as the delivery channel, evidence re-verification on a fresh clone, proxy policy errors, preinstalled browsers, showing results without localhost, secrets in environment settings).
- `tests/package.test.mjs`: upload-rule regressions, broken references, version drift, design routing, doctor, installer agent policy.
- Optional-module resolution for Playwright and axe-core now also searches `ULTRON_MODULES_DIR` and `NODE_PATH` (kit `launchBrowser`, `design/scripts/lib/resolve-module.mjs` shared by ud-check, ud-axe and ud-flows), so preinstalled browsers in cloud sandboxes are found without installs.

### Changed
- Description rewritten for triggering: what it does, when to use it (with Arabic phrasings), and when not to (including standalone visual redesign when a design skill is installed). 944/1024 characters.
- `SKILL.md`: 10 iron laws (adds "preserve the user's work"), REFACTOR in the mode table, knowledge map, cloud pointer, residual-risk line in the delivery message; ~3.8k tokens so it survives compaction intact.
- `init.mjs` installs the three core subagents by default (each installed agent's description costs context in every session); `--all-agents` adds the eight specialists; specialists already present are kept updated. Unknown or contradictory flags are refused before anything is written. The message about restarting for new agents was outdated (Claude Code now picks them up within seconds) and was replaced.
- `ultron-archaeologist` runs on sonnet (legacy reasoning was too much for haiku).
- `modes/refactor.md` now uses the harness: characterization features verified before the first edit, `feat.mjs verify --passed` after, slice-level revert.
- `templates/HANDOFF.md` merges the former HANDOFF and CONTEXT_HANDOFF templates (one handoff format).
- Design release notes and validation moved into the root CHANGELOG and VALIDATION; the design validator now checks routed paths, unrouted playbooks, nested SKILL.md and the package version.

### Removed
- `upstream/` snapshots (5.0.1 SKILL/README/CHANGELOG and the 68 KB Ultimate Design 3.0.0 monolith). They contained instructions that contradicted the current ones and could be surfaced by search or retrieval. Their content survives in the merged files; history is recorded here.
- `templates/CONTEXT_HANDOFF.md`, `design/CHANGELOG.md`, `design/VALIDATION.md` (merged).

## 3.1.0 — Measured context-efficiency release

- Hardened bounded context retrieval against symlinked parent paths and paths resolving outside the repository.
- Added explicit line-range retrieval (`--lines`) to prevent unnecessary whole-file context loading.
- Added hard output-character and total scan-byte caps in addition to the approximate token budget.
- Skipped common dependency lockfiles during lexical scans by default; they remain available through explicit opt-in when dependency resolution is the task.
- Added clear scan accounting for files, bytes, skipped secrets, skipped lockfiles, and truncation.
- Reworked context audit to distinguish skill activation router, optional design router, deferred knowledge, and preserved upstream snapshots.
- Fixed the design package validator to match the current 13-playbook progressive-disclosure structure.
- Added regression tests for symlink traversal, line-range selection, lockfile exclusion, output caps, and context-stage reporting.
- Updated Anthropic guidance references and clarified that prompt caching reduces repeated processing cost, not context-window occupancy.

## 3.0.0 — Context-efficient engineering release

- Replaced the oversized always-read engineering router with a compact task router and selective playbook map.
- Added token/context-efficiency guidance, bounded repository retrieval, and package-footprint auditing.
- Split the design instruction into task-specific playbooks while preserving the complete upstream source snapshot.
- Tightened specialist-agent reporting contracts and clarified provider-controlled limits.

---

History of the 5.x harness line (merged into 6.0.0):

## 5.0.1 (2026-11-28)

- Fix: `feat.mjs done` refused every feature that had `dependsOn` ("depends on unknown feature"), because it validated the feature alone. It now validates the whole list and keeps only the errors of the feature being verified.

## 5.0.0 (2026-11-27)

Principle: instructions persuade; the harness enforces; evidence proves.

### Behavior changes (read before upgrading)
| Area | Before (4.x) | Now (5.0) | What to do |
|---|---|---|---|
| Verdicts | OK / FAIL; skipped or empty checks could read as OK | PASS / FAIL / NOT_RUN(reason); exit 0 / 1 / 2 | Scripts that treated any non-zero as failure keep working; treat exit 2 as "not verified" |
| gate | no tests found, missing tool or timeout could pass | NOT_RUN(empty / unavailable / inconclusive); a project with nothing to check exits 2 | Write tests or set `"allowNoTests": true` in config when a project truly has none |
| gate output | one line per step | one summary line on PASS; separate lines only for FAIL and NOT_RUN (`--verbose` for all) | none |
| Stop hook | a gate timeout or crash allowed the finish | blocks with an explicit "NOT verified" message; also blocks while a feature is passing without evidence | none |
| feat done | committed the whole tree automatically | never commits; `--commit` to opt in; writes signed evidence | Commit yourself, or add `--commit` |
| feat done --skip-gate | marked passing silently | still allowed (compatibility) but recorded as gate NOT_RUN(skipped) and shown in `feat list` | Prefer running the gate |
| features.json | integrity checked only for Edit/Write | evidence ledger `.ultron/evidence.json` (HMAC) detects any edit; statuses verified / todo / STALE / REGRESSED / UNVERIFIED | After upgrading, `feat.mjs verify --passed` for full evidence (init migrates old evidence as "legacy") |
| flow: dialogs | accepted automatically | an unexpected dialog is dismissed and fails the step | Add `accept dialog "text"` (or `dismiss dialog`) before the click that opens it |
| flow: runtime errors | warnings | uncaught exceptions, hydration errors, console.error, failed or 5xx same-origin requests fail the step | Fix them, or `allowErrors: [{pattern, reason}]` per feature or in config `flow.allowErrors` |
| flow output | `FAIL F3 step 1 "..."` | `FAIL F3 at step 1: ...` plus network and server lines | none |
| smoke | could not start = FAIL | could not start because of a missing command or no start script = NOT_RUN; protected routes reported as PROTECTED, not FAIL; dynamic routes listed as NOT_RUN unless `smoke.routes.params` | Add test values for dynamic routes |
| preflight ids | S1..S8 | dotted rule ids (`S3.sql`, `S10.authz`) aligned with `knowledge/checks.md`; S2 = auth, S5 = payments, S10 = authorization | Update any notes that cite old ids |
| pkg | registry unreachable = ok | = NOT verified (asks by default; config `pkgUnknown`) | none |
| init | merged settings.json with comments by dropping them | refuses unless `--force`; backs up, writes atomically, rolls back on error | Use `--dry-run` first |

### Added
- `kit/_shell.mjs`: shell-aware command parser (quotes, escapes, chaining, pipes, background, env prefixes, wrappers such as sudo/timeout/nohup/xargs, `sh -c`, `pwsh -Command`, `cmd /c`, eval, cd tracking, heredocs, PowerShell and cmd quoting).
- `kit/_guard.mjs`: classification for servers/watchers, destructive operations (git history, git clean, DB drop/reset/truncate/unbounded DELETE, publish, deploy, cloud and infra deletes, recursive deletes outside the project), protected files, and secret reads through any command, script, copy, glob or redirect. Approvals are scoped to one command.
- `kit/_secrets.mjs`: shared secret detection and redaction for tool output, logs, hook diagnostics and reports; sensitive path detection (env variants, keys, credentials, cloud configs, symlinks, Windows paths).
- `kit/_features.mjs`: contract validation (ids, duplicates, steps, priority, passes, evidence, dependencies, cycles, paths, allowErrors), signed evidence ledger with history, content-based staleness for `paths`, regression records with likely changed files, v4 migration.
- flow: ~25 new steps (exact text, regex, URL regex, JSON path, response headers, cookies, local/session storage, request assertions, attributes, visible/hidden/enabled/disabled/checked, submit, upload, download, open/switch/close tab, reload/back/forward, theme, locale, armed dialogs), `before`/`after` per feature, event-based settling instead of fixed sleeps, `--matrix` and `--profile`, failure diagnostics with network and server log lines.
- smoke: route classes, config for include/exclude/params/max/headers, broken images, blank screens, client and server redirects, keyboard reach and focus visibility, ARIA misuse, heading order, landmarks, serious vs info with `--strict`, perf `n/a` instead of 0, configurable budgets, large and slow assets, capped contact sheet with extra views from config, failure screenshots.
- preflight: structured findings (severity, confidence, redacted evidence, remediation) for path traversal, SSRF, open redirect, NoSQL, reflected input, JWT misuse, weak hashing, cookies, hard-coded passwords, debug and error leaks, DB rules, service-role keys, payments from the client, AI SDKs in the browser, webhooks without signatures, missing rate limits, uploads, security headers, missing auth on state-changing handlers; supply chain report (lockfile drift, ranges, registries, install scripts, hallucinated/suspicious/deprecated deps, npm/pnpm audit, pip-audit when installed); suppressions with required reasons and expiry; `--json` and `.ultron/reports/preflight.json`.
- init: `--dry-run`, `--rollback`, `--uninstall`, manifest with hashes, user-edited files kept on update.
- `scripts/redteam.mjs`: 35 pre-registered bypass scenarios + 10 added after v5 was written (reported separately).
- selftest: 109 checks including 6 real-browser checks (NOT_RUN without Playwright, never counted as passed).

### Fixed during the v5 review
- Phone and tablet profiles in flow and smoke now set the real viewport (Playwright ignores top-level width/height). Found by looking at the contact sheet; now covered by a browser test that fails on the old code.
- Inline `password=...` secrets in the middle of a log line are redacted; type annotations like `password: string` are left readable.
- PowerShell commands are parsed with PowerShell quoting (backslash is a path separator), and globs such as `.env*` are checked against secret names.

### Measured (same machine, same inputs)
- Red team, 35 pre-registered scenarios: v4 4/35 held, v5 35/35. Added 10: v4 5/10, v5 10/10.
- Browser cases that must fail (unexpected confirm, exception, 500, console.error): v4 1/4, v5 4/4.
- Planted-problem fixture (23 problems; built with knowledge of the v5 rules, so it measures coverage): v4 7/23, v5 23/23.
