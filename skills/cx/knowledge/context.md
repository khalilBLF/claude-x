# Token-efficient engineering

Goal: the minimum context that still yields a correct, verified change. Never trade away tests, security checks, migrations or the one diagnostic line that explains a failure.

## 0. Cost model and what the harness already does
Every request re-sends the whole conversation (mostly as cache reads), so a session costs roughly the sum of its context sizes over all turns. Two levers dominate: keep things out of context, and reset context at task boundaries.

| Mechanism | Where | Effect |
|---|---|---|
| Squeezed command output | PostToolUse hook, `q.mjs`, `gate.mjs`, `tst.mjs` | failing tests and file:line kept, the rest summarized; full redacted log on disk |
| Failed commands | PostToolUseFailure hook | raw output of a failed command cannot be rewritten afterwards: one note per kind per session to use `q.mjs` |
| Large-file reads | PreToolUse Read | files over 700 lines or 40 KB return an outline; read the range; the same Read again goes through |
| Repeat reads | PreToolUse Read | an unchanged range read twice costs a one-line note |
| Compaction | PreCompact hook | state-only summary that names repository files instead of copying them |
| Context cap | `init.mjs` | `autoCompactWindow: 150000` in `.claude/settings.json` unless the project sets one |
| Context notice | Stop hook | tells the user (no model tokens) when context passes 120k, then every +60k |
| Measurement | `tokens.mjs` (`--audit`, `--savings`), `scripts/token-bench.mjs` | real per-session usage, what the hooks kept out, reproducible per-output numbers |

Claude Code facts this relies on (code.claude.com, 2026-12): on models with a native 1M window the default `auto` window compacts near 400K (about 367K); a smaller window means smaller later requests. Ways to set it: `autoCompactWindow` in settings, `/autocompact 150k` (saved per model), `--autocompact`, or `CLAUDE_CODE_AUTO_COMPACT_WINDOW=150000` (environment wins; a bare number means tokens, so `150` would be clamped to the 100K minimum). Cloud sessions without `init`: set that variable in the environment's variables.

## 1. Progressive disclosure
1. SKILL.md is the router; read one mode file.
2. `route.mjs --task "..."` names the domain modules: the main one whole, neighbours only at the printed line ranges, deeper files only when printed or pointed to for the boundary you touch.
3. UI: `design/DESIGN.md`, then the one playbook it routes to.
A reference is justified only when it changes a decision, prevents a likely defect, or supplies a needed procedure. Two overlapping references: read the narrower, more authoritative one.

## 2. Reconnaissance ladder (stop at the first rung that answers)
1. `git status --short`, root instructions (CLAUDE.md, AGENTS.md).
2. `scripts/repo-intel.mjs .` for an unfamiliar repository (metadata only).
3. `rg -n "symbol|route|error text" src tests`.
4. `sym.mjs read <file> <name>` for one function, or a narrow range around a match.
5. Callers, callees and tests only where the change reaches (`sym.mjs refs <name>`).
6. A whole file only when it is small or the logic cannot be followed in excerpts.

Never read `node_modules`, vendor trees, lockfiles (grep one package instead), minified bundles, build output, coverage or binaries. For API and version questions read manifests, installed `.d.ts` and bundled docs (Next.js: `node_modules/next/dist/docs/`).
Large or uncertain repositories: `scripts/context-pack.mjs --query "..." --max-tokens 3000`, then `--files path --lines 40-80`. It is lexical, redacted and hard-capped (scan bytes, tokens, characters; no symlinked paths; lockfiles only with `--include-lockfiles`): verify every decisive hit in source. `scripts/context-audit.mjs` splits the skill's own footprint into always, activation and deferred; it does not see runtime tokens.

## 3. Read and output budgets (heuristics, not limits)
| Task | Initial reading | Escalate when |
|---|---:|---|
| Localized fix | 1-3 files | callers, contracts or tests are unclear |
| Normal feature | 3-8 files | cross-boundary behavior or hidden coupling appears |
| Architecture, security, migration | no cap | summarize between phases |
| UI change | the route, its components, the chosen design reference | state, responsive or a11y evidence needs more |

Commands: quiet flags that keep diagnostics (`--reporter=dot`, `--silent`, `--no-fund`); noisy ones through `q.mjs`; never re-run a check whose inputs did not change; after each edit the smallest invalidated check (`tst.mjs --affected`, `--failed` after red), the full gate before done. A documentation-only change does not need the full suite unless the docs are executable or validated.

Edits: new files written once and complete; changes as small Edits (a whole-file rewrite re-sends every line as output, the costliest tokens); independent tool calls batched in one turn. Keep the prompt prefix stable: no model switch or CLAUDE.md edit mid-task, since either breaks the cache.

## 4. Subagents: when they save context and when they cost it
A non-fork subagent starts fresh (its own system prompt, CLAUDE.md, your delegation message) and its whole report lands in your context; one that starts from the main conversation runs in the background by default and reports in a later turn. Spawn one only when at least one holds:
- an independent subsystem can be investigated in parallel;
- an independent review (security, QA, architecture) lowers real risk;
- a wide search would otherwise pull many files into your context (ultron-scout returns a 12-line map).
Not for trivial or sequential work, overlapping scopes, or a question about something already in context (the user can use `/btw` for side questions).
Contract for every delegation: exact question, paths in and out of scope, read-only or edit, acceptance criteria, output cap. Ask for conclusion first, decisive `path:line` evidence, no pasted files and no narration. Wait for the report before acting on what it will decide.

## 5. Persistence across `/clear` and compaction
- PROGRESS.md: one line per verified feature (done, evidence, next), so `/clear` is safe at any clean point; after it, the SessionStart hook prints status: continue from it, do not re-explore.
- HANDOFF.md (`templates/HANDOFF.md`) when a session is long or degraded (the same fix failing, context near full): goal and non-goals, branch and changed files, invariants, commands with exact verdicts, failed hypotheses, the next startable action. Then a fresh session.
- `/clear` between unrelated tasks; `/compact <what to keep>` to continue the same task with less history; `/context` when usage is unexpectedly high; `/rewind` to drop a wrong turn of code and conversation together. Durable project facts go in CLAUDE.md only when broadly reusable; task state never does.

## 6. Output without evidence loss
- No echoed files, diffs, transcripts or agent reports; `git diff --stat` first, then the hunks that matter.
- Test output keeps the exit status, totals, failing test ids, the first causal error and its stack frames.
- Repository maps give the entrypoint, the call path, the contracts touched and the relevant tests, not every file found.
- Status updates at most 5 lines; no recaps of code the repository already holds.

## 7. Prompt-cache hygiene (only when this codebase calls a model API)
- Stable system text and tool definitions first, byte-identical across requests (deterministic key order, no timestamps); per-request data after the last cache breakpoint.
- Track input, cache-read, cache-write and output tokens separately; a cache hit lowers cost and latency but still fills the context window.
- Take breakpoints, TTLs and minimum cacheable sizes from the provider's current docs (for Claude, the prompt-caching page of the Claude API docs); never assume API cache settings affect Claude Code's own usage.

## 8. Measure, do not promise
Compare equivalent tasks on the same Claude Code version: input/output and cache tokens where exposed, tool calls, bytes read, agent count, elapsed time, and the acceptance results. Report medians over several runs. No fixed multiplier claims; `context-pack` and `context-audit` estimates are labelled as estimates.

False economies: skipping tests or security checks, truncating the only diagnostic, guessing unseen code, over-compressing a delegation until scope is ambiguous, keeping a long noisy session alive instead of a clean restart, generating maps or docs "for later".
