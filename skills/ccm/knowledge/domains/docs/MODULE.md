# Technical documentation

> Load when: writing or fixing a README, setup/quickstart, how-to, API reference, architecture notes, ADRs, changelog or release notes, code comments, runbooks, or agent instruction files (`AGENTS.md`, `CLAUDE.md`, `.claude/rules/`, `llms.txt`); files `*.md`, `docs/`, `CHANGELOG.md`, `adr/`, `mkdocs.yml`, `docusaurus.config.*`, docstrings. Skip when: the change has no user-, operator- or contributor-visible effect. Pairs with: `../git/MODULE.md` (release tags), `../devops-cloud/MODULE.md` (runbooks), `../security/MODULE.md`, `../agent-tooling/MODULE.md` (skills, hooks, plugin files; this module covers what agent instruction files should say). Verified: 2026-12-21.

## Inspect first
- What exists: `ls docs/ adr/ doc/ 2>/dev/null`, `README*`, `CHANGELOG*`, `CONTRIBUTING*`, `AGENTS.md`, `CLAUDE.md`, `.claude/rules/`, `llms.txt`; the doc site generator and its config.
- The real commands: `package.json` scripts, `Makefile`, `pyproject.toml` scripts, `justfile`, CI workflow steps. Docs must match these, not memory.
- The real config: env vars the code reads (grep `process.env`, `os.environ`, `env::var`) vs `.env.example` vs the README table.
- Runtime/tool versions the project pins (`.nvmrc`, `engines`, `.python-version`, `rust-toolchain.toml`); `node "${CLAUDE_SKILL_DIR}/kit/stack.mjs"` prints installed ones.
- Existing voice and language: English, Arabic or French user docs; RTL needs in rendered docs.
- Which docs CI already checks (link checker, markdownlint, doctests, docs build).

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Structure | Diataxis: tutorials (learning), how-to guides (a task), reference (facts), explanation (why); one page = one type | tiny repos: README holds a short version of each |
| README | what it is (2 lines), quickstart that runs, prerequisites with versions, config table, common commands, where to get help, license | libraries: install + minimal usage example first |
| Decisions | ADR per significant decision in `docs/adr/NNNN-title.md`: context, decision, consequences, status | trivial or easily reversed choices: a PR description is enough |
| API reference | generated from the source of truth: OpenAPI for HTTP, TypeDoc/JSDoc for TS, Sphinx autodoc or pdoc for Python, rustdoc, go doc | hand-written only for concepts and examples around the generated part |
| Changelog | Keep a Changelog format: `## [Unreleased]` at top, sections Added, Changed, Deprecated, Removed, Fixed, Security; ISO dates; `[YANKED]` for pulled releases (1.1.0; a 2.0.0 page from 2026-06-07 keeps the same types and markers) | generated from Conventional Commits when release tooling owns it, then edited for humans |
| Comments | explain why, invariants, units, hazards, links to issues; not what the next line does | public API docstrings also state parameters, errors, and an example |
| Agent instructions | `AGENTS.md` (open format, stewarded by the Linux Foundation's Agentic AI Foundation since 2025-12-09) as the shared file; nearest file to the edited code wins; the user's prompt overrides it | Claude-only repos may use `CLAUDE.md` directly |
| Claude Code wiring | Claude Code reads `AGENTS.md` itself only when no `CLAUDE.md`/`CLAUDE.local.md` exists on the path (v2.1.277+); otherwise put `@AGENTS.md` in `CLAUDE.md` and add Claude-specific notes below it | symlink `CLAUDE.md -> AGENTS.md` only if nobody uses Windows |
| Site docs for LLMs | `/llms.txt`: H1 name (required), blockquote summary, H2 sections of markdown links; serve `.md` versions of pages | skip for private apps |
| Diagrams | Mermaid in Markdown (renders on GitHub, diffable) | complex architecture: one exported image plus its source file |
| Language | code, comments, contributor docs in English; end-user docs in the users' language (Arabic and/or French for Algerian users, RTL checked) | follow the repo's existing language |

## Rules
1. Every command in a README or how-to is copied from a run that worked today, in the order a newcomer runs it; mark untested steps "not verified".
2. The quickstart reaches a visible result (URL, output line, test pass) in as few commands as possible, and states its expected output.
3. Config tables list every variable the code reads: name, required or optional, default, example, which component uses it. Never real values.
4. One page answers one need (Diataxis): do not mix a tutorial with reference tables or a decision essay.
5. Reference docs are generated from the code or schema; hand-maintained duplicates of signatures rot.
6. Update docs in the same change that alters behavior, config, commands or API; a PR that changes behavior without a doc diff needs a reason.
7. Comments state why and constraints; delete comments that restate code or describe history (that is git's job).
8. Write version-specific statements with the version ("since 2.4", "Node 22+"), never "the latest".
9. ADRs are immutable once accepted: supersede with a new ADR that links the old one.
10. Changelog entries are written for users of the project (impact and migration), not as commit lists; breaking changes say exactly what to change.
11. Agent instruction files stay short and factual: commands, layout, conventions, gotchas, prohibitions. Claude Code guidance: under about 200 lines per `CLAUDE.md`; move path-specific rules to `.claude/rules/*.md` with `paths:` frontmatter; imports (`@path`, max depth four hops) organize but do not save context.
12. Docs never contain secrets, private hostnames, customer data, or internal URLs meant to stay private.

**Expert moves.**
- Test the quickstart like code: a clean container or new teammate, timed; time to first success is the docs metric that matters (minutes, not hours).
- Write the expected output after every step; most "it doesn't work" reports are a step whose success the reader could not recognize.
- Condition before instruction, one action per step, task-named headings: readers scan, they do not read.
- Generate what can be generated (reference, CLI help, config tables, env lists) and spend human words on concepts, decisions and failure paths.
- Make docs CI cheap and strict on PRs (markdownlint, offline links, build with warnings as errors) and slow checks nightly (external links); never let flaky checks train people to ignore red.
- Write chunk-safe pages: each section names its subject and version, so search, RAG and agents get the right answer from one chunk.
- Treat zero-result site searches and repeated support questions as the docs backlog.

## Patterns
**README skeleton** (shown indented; headings start at column 0 in the real file).
```md
  # Name
  One-sentence what and for whom.
  ## Quickstart
  Prereqs: Node 22+, Docker (optional)
      cp .env.example .env     # fill DATABASE_URL
      npm ci && npm run dev    # -> http://localhost:3000 shows "Welcome"
  ## Configuration   (table: var | required | default | purpose)
  ## Commands        (test, build, lint, migrate)
  ## Deploy | Troubleshooting | License
```
In cloud sessions where the user cannot open localhost, the "how to run" in delivery messages is the PR link plus preview URL (`../../cloud.md`).

**ADR (`docs/adr/0007-use-opentofu.md`).** Title; Status (proposed, accepted, superseded by 0012); Context (forces, constraints, options considered with one line each); Decision (one paragraph, active voice); Consequences (good, bad, follow-ups). One to two screens.

**Changelog entry.**
```md
  ## [Unreleased]
  ### Changed
  - Sessions now expire after 30 days of inactivity (was: never). Users are signed out once after upgrading.
  ### Security
  - Fixed IDOR on `GET /api/invoices/{id}`; upgrade recommended.
```
On release: rename `Unreleased` to `[1.4.0] - 2026-12-18`, add a new empty `Unreleased`, add compare links at the bottom.

**Comment that earns its place.**
```ts
// Stripe retries webhooks for up to 3 days; dedupe by event.id or refunds double-apply.
```

**AGENTS.md contents (in this order).** Project one-liner; setup and test commands (exact, fast first); repo map (top folders, generated dirs not to edit); conventions that differ from defaults; how to verify a change; things never to do (touch migrations folder by hand, commit `.env`); PR/commit rules. Nested `AGENTS.md` per package in monorepos. Keep it truthful: agents run the commands it lists.

**Doc tests and examples that cannot lie.** Python `doctest` / pytest `--doctest-modules`; Rust doc tests run with `cargo test`; Go `Example...` functions verified by `go test`; TS examples type-checked by compiling a `docs/examples/` folder in CI; README commands smoke-run in a CI job.

**Keeping docs verified in CI.** Link checker (lychee) on Markdown and the built site, markdownlint for structure, Vale for style if the team wants it, docs build with warnings as errors (Sphinx `-W`, MkDocs `--strict`, Docusaurus broken-link setting).

**Runbook entry.** Symptom (what the alert or user sees) -> quick checks with exact commands -> safe mitigations in order (with rollback) -> escalation -> links to dashboards. Written for someone woken at 3 a.m.

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| New contributor cannot run the project | README commands drifted from scripts; missing prerequisite or env var | rerun quickstart from a clean clone or container; fix and add a CI smoke of the steps |
| Docs show options that no longer exist | hand-written reference | generate from code/OpenAPI; delete the manual copy |
| `.env.example` lacks a variable the app requires | var added in code only | startup env validation that lists names; sync the example |
| Broken links after a move | renamed files, no redirects | link checker in CI; redirects in the doc site |
| Agent ignores `AGENTS.md` in Claude Code | a `CLAUDE.md` or `CLAUDE.local.md` exists on the path, or Claude Code older than v2.1.277 | add `@AGENTS.md` to `CLAUDE.md`, or set Project instructions to `claude-md-and-agents-md` |
| Agent follows outdated or contradictory instructions | stale commands, or two rules that conflict (Claude Code may pick either one arbitrarily) | treat these files as code: review in PRs, run their commands in CI; in Claude Code v2.1.283+ run `/doctor prompt-audit` to list stale/conflicting lines across `CLAUDE.md`, `AGENTS.md` and rules |
| Huge `CLAUDE.md` with poor adherence | everything in one file | trim to essentials; path-scoped rules in `.claude/rules/` |
| Changelog unreadable | dumped commit log | rewrite as user impact under the six sections |
| Arabic docs render broken | missing `dir="rtl"`/RTL support in the site theme, mixed-direction code | theme with RTL support; wrap code and Latin terms as LTR spans; check with `kit/rtl.mjs` on the built site |
| Docs build fails only in the cloud sandbox | theme or fonts fetched from the network | environment limit: NOT_RUN(unavailable) for the build, still run link and lint checks offline |

## Security
- No secrets, tokens, real customer data, internal IPs or private dashboards in docs, examples, screenshots or ADRs; use obvious placeholders (`sk_test_...`, `example.com`).
- Security-relevant docs: a `SECURITY.md` with a private reporting channel, and a `security.txt` on deployed sites (RFC 9116).
- Agent instruction files are an injection surface: Claude Code asks before loading imports that point outside the repo; review changes to `AGENTS.md`/`CLAUDE.md` like code, and never put credentials in them. General rules: `../security/MODULE.md`.

## Performance
Not a primary concern. Context cost is: keep agent files and `llms.txt` lean; large reference belongs in generated docs that agents read on demand.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Quickstart works | run the README commands in a clean checkout (or CI job); for web apps `node "${CLAUDE_SKILL_DIR}/kit/smoke.mjs" .` | PASS/FAIL |
| Commands exist | every command in docs appears in scripts/Makefile/CI | FAIL on any missing |
| Env table complete | names read by code == names in `.env.example` == README table | PASS/FAIL |
| Links | `lychee .` (or the site's broken-link check); no network = NOT_RUN(unavailable) for external links | PASS/FAIL |
| Doc tests | `pytest --doctest-modules`, `cargo test --doc`, `go test ./...` | PASS/FAIL |
| Docs build | `mkdocs build --strict` / `sphinx-build -W` / site build | PASS/FAIL |
| Agent files | in Claude Code, `/doctor prompt-audit` (v2.1.283+); every command in them runs | PASS/FAIL |
| Gate | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs" .` after doc-affecting code changes | PASS/FAIL/NOT_RUN |
Claims you could not run are labeled "not verified" in the doc itself, not silently kept.

## Review checklist
- [ ] Quickstart was run from scratch and the expected result is stated.
- [ ] Commands, flags and file paths match the repository today.
- [ ] Every env var read by the code is documented; no real values.
- [ ] Page has one Diataxis type and a clear reader.
- [ ] Reference is generated, not duplicated by hand.
- [ ] Changelog `Unreleased` updated for user-visible changes, breaking changes with migration steps.
- [ ] ADR added for a significant decision; superseded ADRs linked.
- [ ] Comments explain why, not what; no commented-out code.
- [ ] Agent files short, accurate, and consistent with CI commands.
- [ ] Links checked; images have alt text; RTL verified for Arabic pages.
- [ ] No secrets, private URLs or personal data.

## Go deeper
- `reference-docs-and-docstrings.md`: open for doc comments per language (Python, TS, Go, Rust, Java/Kotlin, OpenAPI), deprecation notices, versioned docs, and choosing or migrating a doc site (MkDocs/Material maintenance mode, Zensical, Docusaurus, Starlight, Sphinx).
- `writing-and-docs-ci.md`: open to write or edit user-facing pages (sentence rules, non-native and RTL readers, copy-safe code samples), to set up docs CI (markdownlint-cli2, cspell/typos, Vale, lychee, strict builds, Read the Docs v2 config, previews), to make pages agent- and search-friendly, or to measure whether docs work.
- Related: `../git/MODULE.md` for tagging releases that match the changelog, `../devops-cloud/MODULE.md` for runbooks tied to alerts.

## Sources
- Diataxis, https://diataxis.fr/ (copyright Daniele Procida; ideas cited, no text copied)
- Keep a Changelog 1.1.0 and 2.0.0, https://keepachangelog.com/en/1.1.0/ , https://keepachangelog.com/en/2.0.0/ (MIT; format conventions adapted)
- AGENTS.md, https://agents.md/ ; Agentic AI Foundation announcement (2025-12-09), https://openai.com/index/agentic-ai-foundation/
- Claude Code memory and AGENTS.md handling, https://code.claude.com/docs/en/memory
- llms.txt specification v2.1, https://llmstxt.org/
- RFC 9116 security.txt, https://www.rfc-editor.org/rfc/rfc9116
- Google developer documentation style guide highlights (CC BY 4.0, adapted in `writing-and-docs-ci.md`), https://developers.google.com/style/highlights
