# Code review

> Load when: reviewing a diff, PR or branch (yours or someone else's), self-review before handing off, acting on review comments, judging AI-generated code, "is this safe to merge?"; signals `git diff`, PR links, `/code-review`, ultron-reviewer runs. Skip when: the task is writing new code with no diff to judge yet, or a pure security audit (`../security/MODULE.md`). Pairs with: domains `testing`, `security`, `performance`, `refactoring-migration`. Verified: 2026-12-21.

## Inspect first
1. The intent: PR description, task, spec, `features.json` acceptance steps, linked issue. You review the diff against what it should do, not in a vacuum.
2. Shape of the change: `git diff --stat <base>...HEAD`, then `git diff -M -w --color-moved <base>...HEAD` (renames, whitespace and moved blocks separated from real edits).
3. Rules of the repo: CLAUDE.md, AGENTS.md, lint config, style guide, CODEOWNERS. Style is settled by these, not by taste.
4. High-risk files first: auth/permissions, payments/money, migrations and schema, public API types/OpenAPI, config/env, dependency manifests and lockfiles, CI workflows.
5. Tests in the diff: added, changed, deleted, skipped, snapshots updated.
6. Evidence already produced: CI status, `gate.mjs`, `preflight.mjs`, `dbcheck.mjs`, `feat.mjs` verdicts. NOT_RUN is not PASS.
7. Callers of anything whose signature, default, error or return shape changed: `grep -rn "symbol(" src` or `context-pack.mjs --query symbol`.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Who reviews | a fresh read-only reviewer (ultron-reviewer, or Claude Code `/code-review`) plus your own self-review | trivial docs/typo diffs: self-review only |
| Claude Code review tools (Dec 2026) | `/code-review [low\|medium\|high\|xhigh] [PR number\|branch\|path]` hunts correctness bugs (from medium up it also flags broken CLAUDE.md rules; higher levels report more findings, some uncertain); `--comment` posts inline PR comments, `--fix` applies findings to the working tree, `--max-findings <n\|all>`, `--stack` for a branch stack; `/simplify` for reuse and cleanup (not bugs); `/security-review` for the security pass | `max` level only when the user or project instructions ask: it is the costliest and starts many reviewer subagents |
| Order of attention | correctness > security > data loss/integrity > concurrency > API/contract compatibility > tests > performance > simplicity > naming/docs > style | a security-only or perf-only request narrows the pass |
| Approval bar | approve when the change clearly improves overall code health, even if not perfect (Google standard) | reject unwanted features or anything that worsens code health |
| Severity | Critical / High / Medium / Low; non-blocking labeled `Nit:` / `Optional:` / `FYI:` | - |
| Finding format | `[sev] path:line - condition - impact - fix - test that proves it` | - |
| Diff size | review in one sitting only if focused; ask to split mixed refactor+feature or >~500 changed logic lines | generated code, lockfiles, renames reviewed by spot check |
| AI reviewer prompt | "report gaps that affect correctness against SPEC; skip style" | explicit style pass requested |

## Rules
1. Read the description and the core file first; send design-level objections before line comments, because they may make the rest moot.
2. Every finding cites `path:line`, the triggering input or state, and the concrete impact. Confirm it by reading the surrounding code or running a test; label anything unconfirmed as a question, not a bug.
3. Severity follows impact and exploitability: Critical = exploitable data/access compromise, irreversible data loss, outage; High = major feature broken, privilege bypass, corruption; Medium = bounded defect or missing recovery; Low = edge case or maintainability.
4. Review tests as production code: would each test fail if the change were reverted? Flag deleted assertions, `.skip`/`.only`, loosened matchers, blanket snapshot updates, mocks of the unit under test.
5. Look outside the diff: changed function -> all callers; new column -> migration + backfill + readers; new env var -> `.env.example`, deploy config, docs; new endpoint -> authz and rate limit.
6. New dependency: exists on the registry, maintained, license compatible, not a typo-squat (`pkg.mjs <name>`), justified vs a few lines of code.
7. Verify every API, flag and import against the installed version (`stack.mjs`, `.d.ts`, docs), especially in AI-written code.
8. Style issues the linter does not catch are `Nit:` at most; never block on preference. Consistency with surrounding code wins where the style guide is silent.
9. Comments explain why, point at the problem and a direction, and are about the code, not the author. Do not rewrite the change inside the review.
10. A behavior change not mentioned in the description is a finding even if it looks like an improvement.
11. State what you checked and what you did not (files skimmed, tests not run); never claim "no issues" for unread parts.
12. Self-review your own diff before handing off: read it top to bottom as a stranger, run the self-review grep, and fix before asking anyone else.
13. When receiving review: verify each claim against the code before changing anything; push back with evidence when it is wrong; never apply a suggestion you cannot explain.

**Expert moves.**
- Spend attention by blast radius, not by line count: auth, money, migrations, serialized formats and config get line-by-line reading; generated code gets a review of its generator (`risk-and-compat-review.md` triage table).
- Review across versions: old and new code run side by side during a rolling deploy and after a rollback; ask what each reads of the other's writes.
- Read the tests first and mutate them in your head: if flipping `<` to `<=` or deleting the changed line fails no test, the PR is untested whatever the coverage says.
- Read outside the diff: callers, other writers of the same table/cache/queue, alerts and dashboards on renamed metrics.
- Treat config diffs (timeouts, limits, flags, retries) as code; config pushes cause a large share of outages.
- Above ~400-500 changed logic lines confidence collapses: ask for a split or stack instead of approving unread parts.
- One finding per root cause, severity-labelled, with the smallest acceptable fix; no more than a handful of blocking comments per review.
- Treat an AI reviewer's output as leads: confirm each against the code before posting, because a model asked for problems always reports some. Run a different reviewer (fresh context, read-only tools) than the one that wrote the code.
- Permission checks must survive optimization flags: Python `assert` vanishes under `-O`; a check that only lives in an `assert` or a client-side guard is not a check.

## Patterns
**Two-pass review.** Pass 1 (5 minutes): intent, file list, risky files, test files, design fit; stop here if the approach is wrong. Pass 2: line by line in the order of attention above, tests first when they clarify intent.

**Hidden behavior change hunt.** In every modified function compare old vs new: default values, null/undefined handling, error type and message (callers may match on it), ordering of results, side-effect timing (before/after commit), rounding and time zone, public types/exports, HTTP status codes, log/metric names others alert on.

**Data-loss checks.** Migrations that drop/rename/alter type (needs expand/contract, `dbcheck.mjs`); `DELETE`/`UPDATE` without a tight `WHERE`; cascades; overwriting user files or settings; changed serialization of persisted data (old rows still readable?); cache/queue format changes during rolling deploys.

**Concurrency checks.** Check-then-act on shared state or DB rows; read-modify-write without lock/atomic update; non-idempotent handlers behind retries or queues; shared mutable module state in a server; missing `await`; parallel `Promise.all` that should be sequential (rate limits, transactions).

**Contract checks.** Removed or renamed fields, tightened validation, new required params, enum values added (old clients' `switch` with no default), pagination/sort changes, status code changes, OpenAPI drift (`api.mjs`), generated client regenerated.

**Self-review grep (before handoff).**
```bash
git diff <base>...HEAD | grep -nE '^\+.*(console\.log|debugger|print\(|breakpoint\(|TODO|FIXME|XXX|\.only\(|\.skip\(|@ts-ignore|eslint-disable|as any|# type: ignore|verify=False|rejectUnauthorized: false)'
git diff --stat <base>...HEAD   # unexpected files? lockfile churn? generated files?
```

**Comment templates.**
- Blocking: `[High] api/orders.ts:88 - refund amount not checked against captured amount - a client can refund more than paid - clamp or reject when amount > captured - add test "rejects refund above captured".`
- Question: `Q: payments/webhook.ts:40 - is this handler idempotent if the provider retries? I could not find a dedupe on event id.`
- Non-blocking: `Nit: name total -> totalCents to make the unit explicit.`

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| Bug shipped that was visible in the diff | reviewer skimmed a large diff; nit storm buried the real issue | Split the PR; review risky files first; findings sorted by severity |
| Caller broke after "safe" refactor | reviewed only changed lines | Grep callers of every changed signature/default/error |
| Review full of false positives | findings not confirmed against context (AI reviewer especially) | Require path:line + trigger + impact; verify before posting |
| Over-engineered result after review | author applied every suggestion, including speculative ones | Label Optional/Nit; reviewer asks for correctness gaps, skips style |
| Edits hidden inside a move/rename | default diff shows whole-file add/delete | `git diff -M --color-moved`, review moves separately |
| Whitespace/format churn hides logic change | formatter run in a feature PR | `git diff -w`; ask to split formatting into its own change |
| "Tests pass" but tests were weakened | assertions deleted or snapshots regenerated in the same PR | Review test diff first; demand the test fail on the old code |
| Approved migration locks production table | `ALTER` with rewrite or index without `CONCURRENTLY` | `dbcheck.mjs`; expand/contract plan |
| Reviewing against a stale base | branch behind main; conflicts resolved silently later | Review against the merge base of current main; re-review after big rebases |
| Secrets committed | keys in config, tests, fixtures | `preflight.mjs` (gitleaks when installed); rotate, do not just delete the line |
| Hallucinated package or API passes review | looks plausible, CI not run, no types | `pkg.mjs`, typecheck, open the installed `.d.ts` |

## Security
Review every diff for: authorization on each new endpoint/action (owner and tenant checks server-side), input validation at the boundary, injection (SQL/NoSQL/command/template/HTML), SSRF in user-supplied URLs, path traversal in file names, secrets in code or logs, weakened TLS/CORS/CSP, new dependencies and install scripts, PII in logs/analytics, and for AI features: untrusted content reaching tool calls or system prompts (prompt injection) and model output rendered as HTML. Deep checks and severity guidance: `../security/MODULE.md`; run `preflight.mjs`.

## Performance
Flag only with a plausible cost: queries inside loops (N+1), unbounded queries/lists, missing pagination, sync I/O on a request path, heavy client dependency for a small feature (`bundle.mjs`), caches without key/TTL/tenant scope, missing timeouts on outbound calls. Ask for a measurement instead of arguing; details in `../performance/MODULE.md`.

## Verify
| Claim | Command / evidence | Verdict |
|---|---|---|
| Change works | `gate.mjs`; `feat.mjs verify <ids>` for touched features; `flow.mjs <id>` | PASS / FAIL |
| Nothing else regressed | `feat.mjs verify --passed`; `smoke.mjs --flows` for shared/UI code | PASS / FAIL |
| No security regression | `preflight.mjs`; `api.mjs` for API diffs | PASS / FAIL / NOT_RUN(unavailable) for missing scanners |
| Migration safe | `dbcheck.mjs` | PASS / FAIL |
| Review done | findings list sorted by severity + "checked: ..., not checked: ..." | stated explicitly |
A review verdict is never PASS while a required check is NOT_RUN; say "approve pending <check>" instead. A reviewer subagent never edits; the author fixes and re-runs the checks.

## Review checklist
- [ ] Diff matches the stated intent; no unrelated changes or drive-by refactors
- [ ] Edge cases: null/empty, boundaries, Unicode/RTL text, time zones, money in integer minor units
- [ ] Authorization and tenant isolation on every new or changed entry point
- [ ] Input validated at the boundary; no injection paths
- [ ] No data loss: migrations reversible or expand/contract; writes scoped
- [ ] Concurrency/idempotency safe under retries and parallel requests
- [ ] Public contracts unchanged or versioned; all callers updated
- [ ] Tests cover the change, would fail without it, and were not weakened
- [ ] Errors handled with cause preserved; nothing swallowed
- [ ] New dependencies justified, real, maintained, license-compatible
- [ ] APIs and flags exist in the installed versions
- [ ] No secrets, debug leftovers, `@ts-ignore`/`eslint-disable`/`as any` without reason
- [ ] Docs, `.env.example`, config updated for new behavior
- [ ] Simpler alternative considered; no speculative abstraction

## Go deeper
- `ai-generated-code.md`: open when the diff was written by an AI agent (including your own), or when Playwright healer/codemods produced changes, or when acting on AI review findings.
- `language-bug-patterns.md`: open for the per-language constructs that pass happy-path tests and still ship bugs (JS/TS, Python, Go, SQL, Java/Kotlin, Rust, shell), each with its breaking input.
- `risk-and-compat-review.md`: open to size review depth by blast radius, for changes crossing API/event/DB/cache/config/client boundaries (compatibility matrix, strict JSON readers, protobuf), deploy-order and rollback questions, judging test strength (mutation thinking), large or stacked PRs, comment labels.
- Siblings: `../testing/MODULE.md` (judging test quality), `../security/MODULE.md`, `../refactoring-migration/MODULE.md` (behavior-preserving diffs), `../databases/migrations.md` (migration review), `../git/MODULE.md`.

## Sources
- Google Engineering Practices, The Standard of Code Review (CC-BY 3.0, ideas adapted): https://google.github.io/eng-practices/review/reviewer/standard.html
- Google eng-practices, What to look for / Navigating a CL / How to write comments (CC-BY 3.0): https://google.github.io/eng-practices/review/reviewer/looking-for.html , https://google.github.io/eng-practices/review/reviewer/navigate.html , https://google.github.io/eng-practices/review/reviewer/comments.html
- google/eng-practices repository and license: https://github.com/google/eng-practices
- Anthropic, Claude Code best practices (fresh-context reviewer, "skip style", ask for evidence): https://code.claude.com/docs/en/best-practices
- obra/superpowers requesting-code-review and receiving-code-review skills (MIT, ideas adapted): https://github.com/obra/superpowers
- Spracklen et al., package hallucinations by code LLMs (USENIX Security 2025): https://arxiv.org/abs/2406.10279v3
- Conventional Comments (CC BY 3.0, labels adapted in `risk-and-compat-review.md`): https://conventionalcomments.org/
- Claude Code built-in `/code-review`, `/simplify`, `/security-review` skill descriptions (as shipped in December 2026 sessions; check `/help` in yours)
