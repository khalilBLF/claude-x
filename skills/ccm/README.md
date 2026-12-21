# Claude Code Max 10.1.0

An evidence-enforcing software engineering harness for Claude Code, with an interface-design subsystem. It builds, extends, debugs, refactors, audits and ships real applications, and it refuses to call anything done without proof from this turn.

**Principle:** instructions persuade; the harness enforces; evidence proves.

## What it is
6.0.0 reunited the 5.x harness (executable feature contracts, real-browser flows, hooks that block unverified finishes, secret/destructive/package guards) with the 3.1 context-efficiency branch, and made the package uploadable. 6.1.0 adds a Claude Code plugin with layered hooks, a `claude plugin eval` suite with a no-plugin baseline, gates for Go/Rust/Java/.NET/PHP and monorepos, visual regression, load testing, Maestro mobile flows, PR bodies from evidence, optional gitleaks/semgrep/osv-scanner, a CI workflow and cross-OS self-test. 6.2.0 adds evidence that travels with the repository (signed with a shared secret), migration safety checks, OpenAPI contract/auth/fuzz testing, JS bundle budgets, keyboard and RTL acceptance steps, an RTL source lint, verification of deployed preview URLs, token usage reports and re-verified Algeria knowledge. 6.3.0 is a token economy: family-aware output squeezing that keeps every failing test and diagnostic location, outlines instead of whole large-file reads, state-only compaction, a 150k auto-compact cap, a context-size notice for the user, `tokens --savings` and a reproducible `scripts/token-bench.mjs`. 7.0.0 makes every programming area as deep as its own skill: 27 on-demand domain modules (frontend to embedded, AI apps to Arabic/RTL) routed by `route.mjs` from the task's words and the repository, red-green proof for fixes (`redgreen.mjs`), dangerous-sink warnings on edits, a loop guard, hardware-safety guards and path-scoped project rules. See `CHANGELOG.md` and `CREDITS.md`. 7.1.0 adds 11 more domain playbooks (38 in all: payments, auth, web3, realtime, speech, observability, Linux servers, data engineering, numerical/GPU, graphics, compilers) and three proof tools: mutation testing on changed lines, flaky-test detection and automated bisect. 8.0.0 grows the playbooks to 50 (robotics/ROS 2, electronics/PCB, PLC/industrial, CAD/3D printing, FPGA/HDL, computer vision, search, maps, privacy/Law 18-07, messaging, queues, serverless/edge), gives every domain a `probes.json` of detectors run by `probe.mjs` (428 probes, each proven on a bad and a good example), and adds token tools that also make Claude sharper: read deduplication, a syntax check after every edit, Edit-over-Write advice, `tst.mjs` (rerun only failures or affected tests, cached verdicts), `sym.mjs` (read one function) and `tokens.mjs --audit`. 9.0.0 (Claude Code Max, slug `cx`) doubles the playbooks to 100 (a11y, design systems, IaC, Kubernetes, CI/CD, supply chain, RAG, fine-tuning, local LLMs, agents, drones, CAN bus, audio, streaming, XR, WebGPU, ledgers, FHIR, LMS, scraping, netcode, quantum and more), deepens every old domain with new expert files and "Expert moves", grows the probes to 1,054 behind a watchdog that stops a runaway detector, routes about 13x faster than 8.0, reads neighbour domains by section only, and adds an anti-generic art-direction layer to the design subsystem. 10.0.0 adds nothing new and takes every existing part to the peak of its field: each domain re-checked against December 2026 sources, its detectors tested on real open-source code, generic routing words removed, about 40 kit bugs fixed, and the modes, agents and design tools sharpened.

## Install (pick one or both)
Step-by-step guide in Arabic, phone- and cloud-friendly: `SETUP.md`.

- **Skill on claude.ai (synced to Claude Code):** upload the zip whose root folder is `ccm/` where you manage your skills in claude.ai (replace the previous version). Passes the official upload rules.
- **Plugin for Claude Code (recommended for enforcement everywhere):** `node scripts/build-plugin.mjs <outDir>` produces `ccm-plugin/`, which is both a plugin and a one-plugin marketplace. For Claude Code cloud sessions upload the plugin zip at claude.ai/customize/plugins (Add → Upload plugin) and remove the standalone skill; in a terminal, push it to a git repository, then `/plugin marketplace add <owner>/<repo>` and `/plugin install ccm@ccm`. Its hooks guard every project from the first message and run the full harness in opted-in projects; projects that ran `init.mjs` keep their own hooks (no double run).
- **On disk:** copy the folder to `~/.claude/skills/ccm/` or `<repo>/.claude/skills/ccm/`.
- Requires Node.js 20+. Optional: Playwright + Chromium, axe-core, the language toolchains your projects use, Maestro, gitleaks/semgrep/osv-scanner. `kit/doctor.mjs` tells you what is available.

Invoke with `/ccm` (plugin: `/ccm:ccm`, plus `/ccm:status`, `:doctor`, `:verify`, `:pr`), or let Claude select it from the description ("ابنِ لي متجر", "add login to this app", "this test still fails", "is it ready to launch?").

## How a task runs
1. `status` (and `doctor` on an unknown machine) → pick one mode: BUILD, FEATURE, FIX, REFACTOR, AUDIT, SHIP, RESUME.
2. Before the first code change, `scripts/init.mjs .` installs the harness into the project: tools in `.claude/ultron/`, hooks merged into `.claude/settings.json`, three core subagents, a managed CLAUDE.md block. Reversible with `--rollback` / `--uninstall`.
3. Work is driven by `features.json`: each feature has executable acceptance steps; only `feat.mjs done <id>` marks it verified (gate + steps + signed evidence).
4. Delivery reports PASS / FAIL / NOT_RUN(reason) per check. NOT_RUN is never reported as passed.

## Package map
- `SKILL.md` — router, verdicts, iron laws, tools, delivery contract (~4.5k tokens; fits the 5k re-attach budget after compaction).
- `modes/` — build, feature, fix, refactor, audit, ship workflows.
- `kit/` — the harness: status, doctor, feat, flow, gate (JS/TS, Python, Go, Rust, JVM, .NET, PHP, workspaces), smoke, visual, load, mobile, api, dbcheck, bundle, rtl, preview, tokens, pr, preflight, q, stack, map, pkg, route, probe, redgreen, mutate, flaky, bisect, tst, sym, hook (+ shared libraries).
- `scripts/` — init (install/update/rollback/uninstall, `--ci`, `--no-compact-cap`), build-plugin, validate-skill, run-tests, token-bench, repo-intel, context-pack, context-audit, selftest, redteam.
- `agents/` — qa, reviewer, scout (core) + architect, security, database, backend, frontend, performance, test-engineer, archaeologist (specialists, read-only).
- `knowledge/` — checks (security and launch checklist), design baseline, Algeria/Arab defaults, cloud sessions, stack recipes, `context.md` (token economy) and `domains/`: 100 domain modules, each with deeper files and a `probes.json` of detectors, `INDEX.md` and `routes.json`.
- `design/` — `DESIGN.md` router, 13 playbooks, specialist references, browser tools (ud-check, ud-axe, ud-flows) and their tests.
- `templates/` — SPEC, DECISIONS, PROGRESS, HANDOFF, README, CLAUDE block, `ci/` (project workflow, cross-OS skill self-test).
- `evals/` — `claude plugin eval` suite: 15 cases (triggering, near-misses, guards, outcomes) scored with and without the plugin.
- `assets/` — plugin icon.
- `tests/` — package, extensions (ecosystems, workspaces, mobile, PR, load, visual, scanners, plugin hooks and build, evals), v62 (shared ledger, dbcheck, api, bundle, tokens, rtl, keyboard/RTL steps, preview), tokens (squeezer, outlines, token-economy hooks, compact cap, savings, benchmark; fixtures in `tests/fixtures/tokens/`), v7 (routing, domain checks, init rules, redgreen, loop guard, sinks, stacks), v71 (new domains and routes, Arabic/Latin normalisation, mutate, flaky, bisect), context-tool and repository-inventory tests; v8 (50 domains and routing, probes, read dedup, syntax check on edit, write advice, tst, sym, tokens --audit, node:test squeezing); v9 (100 domains, routing benchmark, tiered reads, probe watchdog, rename compatibility).
- `CREDITS.md` — every adapted source and its licence.

## Validate the package
From the package root:

```bash
node scripts/validate-skill.mjs            # upload rules, references, versions, agents, syntax, checksums
node scripts/run-tests.mjs                 # all node:test suites (package, extensions, context tools, design)
node scripts/selftest.mjs                  # harness: core, gate, hooks, map, flow, features, preflight, smoke, install, browser
node scripts/redteam.mjs                   # 54 guard bypass scenarios
node design/scripts/ud-validate.mjs
node scripts/build-plugin.mjs /tmp/out && claude plugin validate /tmp/out/ccm-plugin
cd /tmp/out/ccm-plugin && claude plugin eval . --scaffold --trust-plugin --allow-tools Bash Write Edit   # needs a Claude login; costs usage
```

After a reviewed change: `node scripts/validate-skill.mjs --write-checksums`. Browser checks need Playwright/Chromium and report NOT_RUN without them. Results for this release: `VALIDATION.md`.

## Scope and limits
Software engineering and interface design only; no product management, marketing or business strategy. Static security checks are heuristic, not a penetration test; automated accessibility checks do not prove WCAG conformance; retrieval is lexical and bounded; token figures are estimates. No skill can guarantee zero defects or change subscription limits.
