# Token-Efficient Software Engineering

> Read when: context is heavy, a session or skill costs too many tokens, deciding between reading, searching and delegating, or tuning compaction and handoffs.

Use this playbook on every non-trivial task. The objective is lower total model input/output and tool-output volume **without lowering correctness, security, or verification**. Do not optimize for the smallest prompt at the expense of missing evidence.

## 0. What the harness does automatically (6.3)

Cost model: every request re-sends the whole conversation (mostly as cache reads), so a session costs roughly the sum of its context sizes. Two levers matter most: keep things out of context, and reset context at task boundaries.

| Mechanism | Where | Effect |
|---|---|---|
| Squeezed command output | PostToolUse hook, `q.mjs`, `gate.mjs` | test/diagnostic/lint/install/build output grouped with every failing test and file:line kept; full redacted log on disk |
| Failed commands | PostToolUseFailure hook | cannot be rewritten after the fact: one note per kind per session to use `q.mjs` |
| Large-file reads | PreToolUse Read | files over 700 lines or 40 KB return an outline; read the range; the same Read again goes through |
| Compaction | PreCompact hook | state-only summary that names repository files instead of copying them |
| Context cap | `init.mjs` | `autoCompactWindow: 150000` unless the project sets one (1M-window models default to ~400k) |
| Context notice | Stop hook | tells the user (no model tokens) when context passes 120k, then every +60k |
| Measurement | `tokens.mjs`, `tokens.mjs --savings`, `scripts/token-bench.mjs` | real per-session usage, what the hooks kept out, reproducible per-output numbers |

What stays the agent's job: search before reading, read ranges, batch independent calls, keep chat output short, update PROGRESS.md per verified feature so a `/clear` loses nothing. In cloud sessions without `init`, set `CLAUDE_CODE_AUTO_COMPACT_WINDOW=150000` in the environment's variables for the same cap.

## 1. Know what can and cannot be controlled

- A skill can control its own instruction footprint, which references are requested, the breadth of repository reads, command output, delegation, and handoff quality.
- A skill cannot directly control Claude Code's hidden system prompt, tool schemas, context-window policy, model tokenizer, subscription accounting, or provider cache implementation.
- Do not claim a fixed multiplier (10x/100x) or guaranteed quota increase. Measure the workflow in the actual Claude Code version and account.
- Prompt caching is a provider/runtime feature, not something a Markdown skill can turn on. It can reduce repeated-input processing cost for stable prefixes, but cached content still occupies context-window capacity. For direct Anthropic API clients, follow the current official cache documentation and keep stable prefixes byte-for-byte/order-stable; do not inject dynamic timestamps or changing content before cacheable prefixes.

## 2. Progressive disclosure is the primary control

1. Load this root `SKILL.md` only as the router.
2. Select one task mode.
3. Select the smallest set of specialist references that cover changed boundaries.
4. Open only the relevant sections or line ranges. Do not read the entire knowledge tree “for completeness”.
5. For UI tasks, load `design/DESIGN.md`; then open only the design references named by the uncertainty or surface.
6. Do not load language guides unrelated to the repository's detected stack.

A reference is justified only when it changes a decision, prevents a likely defect, or supplies a needed procedure. If two references overlap, prefer the narrower and more authoritative one; do not paste both into the working context.

## 3. Repository reconnaissance ladder

Use the cheapest adequate operation, escalating only when the answer remains uncertain:

1. `git status --short` and root instructions.
2. `node "${CLAUDE_SKILL_DIR}/scripts/repo-intel.mjs" .` for unfamiliar repository shape (metadata only).
3. `rg -n "symbol|route|error text" src tests` or equivalent targeted search.
4. Read a narrow range around relevant matches (`sed -n '120,190p' path`).
5. Trace callers/callees and tests only where needed.
6. Read a complete file only when it is genuinely small or the logic cannot be understood in excerpts.

Never dump `node_modules`, vendor trees, lockfiles, minified bundles, generated output, coverage, binaries, or whole repositories into context. Read lockfiles only to answer a specific dependency-resolution question. Prefer manifests and installed `.d.ts`/package docs for API/version questions.

For large/uncertain repositories, use `scripts/context-pack.mjs` to produce a bounded, redacted lexical context pack. Prefer `--query` for discovery and `--files path --lines 40-80` for exact follow-up. The packer enforces both estimated-token and hard character caps, caps total scan bytes, rejects symlinked path components, skips common lockfiles by default, and redacts recognized secrets. Add `--include-lockfiles` only when investigating dependency resolution. Treat results as a lexical locator, not semantic understanding; verify every important result in source. Use `scripts/context-audit.mjs` to separate always/activation/deferred package footprint; actual runtime context and tokenization are not observable from this script.

## 4. Read and output budgets

Choose a budget based on task risk, not a fixed universal number:

| Task | Initial context target (heuristic) | Escalate when |
|---|---:|---|
| Tiny localized fix | 1–3 relevant files | callers/contracts/tests are unclear |
| Normal feature | 3–8 relevant files | cross-boundary behavior or hidden coupling appears |
| Architecture/security/migration | no hard cap | broad evidence is required; summarize between phases |
| UI change | affected route/components + selected design references | responsive/state/accessibility evidence requires more |

These are workflow targets, not model limits. Do not stop reading at a numeric cap when correctness needs more evidence.

For shell commands:
- Prefer quiet/summary flags (`--silent`, `--reporter=dot`, `--no-fund`, tool-specific equivalents) when they preserve actionable diagnostics.
- Capture full logs to a temporary/project report file when needed; print the summary plus relevant error windows, not the entire log.
- Run noisy commands through `q.mjs` (it uses `kit/_squeeze.mjs`). Preserve every failing test, root-cause lines, locations and the final exit status; never discard the only useful diagnostic.
- Avoid repeated status/build/test commands when inputs have not changed. Re-run the smallest invalidated check after each edit, then the broader gate at the end.
- Do not run expensive full suites after a documentation-only change unless the docs affect executable behavior or validation rules.

## 5. File-reading and editing discipline

- Search for exact symbols before opening files.
- Prefer line ranges and relevant hunks over whole-file reads.
- Do not reread a file that has not changed and whose relevant contents are already in the active context; re-read after an external/agent edit or when the on-disk version may differ.
- When a file is large, inspect headings, exports, declarations, and call sites first; then read only the implementation window.
- Ask tools to return `path:line` evidence and concise findings, not duplicated source excerpts.
- Do not ask agents to summarize files that the parent already has in context. Give each agent a narrow independent question.

## 6. Subagent economics

Delegation is not automatically cheaper. Each agent has its own prompt/context and the parent must consume its result.

Spawn an agent only if at least one is true:
- It can investigate an independent subsystem in parallel.
- It provides a genuinely independent review (security, architecture, QA) that reduces meaningful risk.
- It can search a large repository and return a compact path/line map instead of the parent reading many files.

Do not spawn agents for trivial edits, sequential work, overlapping scopes, or tasks where setup/aggregation costs exceed likely savings. One scout is often enough for discovery. Use one reviewer for high-risk final review, not a committee by default.

Agent contract:
- State exact question, paths/scope, read-only vs edit permission, exclusions, and acceptance criteria.
- Return conclusion first; maximum 10–20 bullets unless the task truly warrants more.
- Include only decisive `path:line` evidence, risks, and next action.
- Do not repeat the task, paste full files, narrate searches, or return generic best practices.
- If evidence is inconclusive, say so rather than expanding scope silently.

## 7. Context persistence and compaction

For work likely to cross a context boundary, maintain one compact `HANDOFF.md` (template `templates/HANDOFF.md`) containing:

- Goal and explicit non-goals.
- Current branch/worktree status and files changed.
- Decisions/invariants that must survive compaction.
- Commands already run and exact PASS/FAIL/NOT_RUN results.
- Failed hypotheses (so they are not repeated).
- Remaining tasks and the next exact command/action.

Update it at meaningful checkpoints, not after every tool call. Keep durable project facts in project instructions only when they are broadly reusable; do not turn `CLAUDE.md` into a transcript. Keep temporary task state out of permanent instructions.

In Claude Code, use `/clear` when switching to an unrelated task; use `/compact` when continuing the same task and the history has become noisy. Mention file paths and narrow symbols rather than pasting whole files; avoid `@file` when its full content is unnecessary. Keep command output concise, but retain error messages, stack locations, exit codes, and test evidence. Before compaction, preserve decisions, exact test evidence, and pending work. Check `/context` when context use is unexpectedly high. Command availability/behavior may vary by Claude Code version; verify locally.

## 8. Prompt-cache hygiene (API clients only)

When this codebase itself calls a model API and the provider supports prompt caching:

- Keep stable system instructions, tool definitions, and reusable static context in a stable prefix.
- Put per-request variables, timestamps, user-specific state, and changing retrieved snippets after the stable prefix.
- Reuse exact serialized prefix order; avoid nondeterministic key ordering and needless whitespace/version churn.
- Place cache breakpoints only at meaningful reusable boundaries and respect provider limits/TTL/pricing.
- Track `input_tokens`, cache-read tokens, cache-creation tokens, output tokens, and latency separately. A cache hit reduces repeated-input cost; it does not mean the model receives no context.
- Confirm current model/provider docs before implementation. Never assume API prompt-cache settings affect Claude Code's own interface usage.

## 9. Output compression without evidence loss

- Do not echo entire files, diffs, command transcripts, or agent reports unless explicitly requested.
- Review `git diff --stat` first, then inspect changed hunks; open surrounding source only where semantics require it.
- For test output, retain exit status, totals, failed test identifiers, the first causal error, and relevant stack frames. Never discard the only useful diagnostic.
- For repository maps, return the entrypoint, direct call path, affected contracts, and relevant tests—not every discovered file.
- Do not reprint unchanged generated code in prose. The repository is the artifact; summarize behavior and evidence.
- Keep handoffs as deltas: decisions, facts, evidence, and pending work not cheaply recoverable from the repository.

## 10. Measure rather than promise

For a repeatable task sample, record:

- Task type and repository state.
- Model/runtime/version and relevant settings.
- Input/output tokens when the runtime exposes them; cache reads/writes separately where applicable.
- Tool calls, bytes/lines read, agent count, elapsed time.
- Acceptance tests and review findings.

Compare baseline and optimized runs on equivalent tasks. Report median across several runs when stochastic variation matters. Do not infer actual tokens from character count or package size. `context-pack` and `context-audit` explicitly label their estimates as heuristics.

## 11. Never use these false economies

- Do not skip tests, omit security checks, ignore migrations, or truncate diagnostics just to save tokens.
- Do not ask the model to guess unseen code or API behavior.
- Do not replace source evidence with summaries when exact semantics matter.
- Do not over-compress agent instructions until scope and constraints become ambiguous.
- Do not keep a long session alive merely to avoid reloading context; irrelevant history can cost more than a clean start.
- Do not generate giant repository maps, duplicated docs, or speculative files “for future use”.

**Success criterion:** minimum sufficient context for a correct, verified change—not minimum context at any cost.
