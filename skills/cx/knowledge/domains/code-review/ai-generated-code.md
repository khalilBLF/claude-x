# Reviewing AI-generated code (deep file)

Open when the diff came from an AI agent (another session, a subagent, Copilot-style tools, Playwright healer, a codemod written by a model) or from you. AI diffs fail differently from human diffs: they look complete and confident, compile more often than they work, and fix tests rather than code when stuck.

## The failure modes to hunt, in priority order
| Failure | What it looks like | How to catch it |
|---|---|---|
| Weakened tests | assertion deleted or loosened, `expect(x).toBeTruthy()` replacing a value check, `.skip`, snapshot regenerated, test rewritten to match new (wrong) behavior, timeout raised | Read the test diff before the code diff; revert the code change and run the tests: they must fail |
| Silent behavior change | defaults changed, validation removed "to simplify", error swallowed, sort order or rounding changed, retries added, fields dropped from responses | Hidden-behavior hunt (MODULE.md Patterns); compare old and new function by function |
| Hallucinated API | method/option that does not exist in the installed version, mixed versions (e.g. an option from a newer major), invented CLI flags | Typecheck; open the installed `.d.ts`/docs; `stack.mjs` versions; run the code path |
| Hallucinated or squatted package | import of a package that does not exist or is a look-alike; a 2024 study found >= 5.2% hallucinated packages for commercial models and >= 21.7% for open models, with 205k unique fake names | `pkg.mjs <name>` (blocks non-existent names, flags typo-squats and new packages with install scripts) |
| Fake completeness | `TODO` stubs, `return true`, hard-coded sample data, mocked service left in production path, `catch {}` around the hard part, "for now" comments | grep for TODO/FIXME/placeholder/mock/dummy/sample in non-test code; run the feature end to end (`flow.mjs`) |
| Plausible wrong edge cases | off-by-one in pagination, time zones, money in floats, Unicode/RTL breakage, empty list paths | Boundary matrix tests (`../testing/MODULE.md`) |
| Scope creep | reformatting, renamed variables, "improved" unrelated files, new abstractions | `git diff --stat`; reject unrelated hunks (iron law 7) |
| Over-engineering | interfaces with one implementation, config for things that never vary, generic helpers for one call site | Ask "what breaks if this is inlined?" |
| Stale patterns | code written for an older major (old router APIs, removed config keys, deprecated hooks) | Versions from the install, framework migration guides |
| Insecure shortcuts | `verify=False`, `rejectUnauthorized: false`, CORS `*` with credentials, SQL by string concatenation, secrets inline, `dangerouslySetInnerHTML` with model or user text | `preflight.mjs`; grep the patterns |
| Claims without evidence | "all tests pass", "fixed", "verified" with no command output | Re-run the checks yourself; iron law 1 |
| Duplicate logic | the agent re-implemented an existing helper instead of finding it | grep for similar function names; prefer the existing one |

## Review procedure for an AI diff
1. Read the task/spec, then the agent's own summary as a claim to verify, not a fact.
2. `git diff --stat`: unexpected files are findings.
3. Test diff first: weakened or rewritten tests block the review until explained.
4. Run the evidence: `gate.mjs`, the feature's `flow.mjs`, and the specific reproduction if it was a fix. Revert-check one key test (it must fail without the change).
5. Read the code diff with the hidden-behavior hunt and the table above.
6. Check every new import and dependency (`pkg.mjs`, installed types).
7. Write findings with severity; for an AI author, include the exact fix expected and the test that proves it, because vague comments produce new guesses.

## When you are the AI being reviewed (self-review)
- Before claiming done, re-read the whole diff once as a hostile reviewer; delete debug output, stubs and unrelated edits.
- List in your report: what changed, what evidence ran (verdicts), what did not run and why, and any behavior that changed on purpose.
- Never modify a test to make it pass unless the requirement changed; when it did, say so and point to the requirement.
- If you could not make it work after three hypotheses, say so (`modes/fix.md` step 7) instead of shipping a weakened version.

## When an AI reviewer gives you findings
- Reviewers asked to find problems always find something. Verify each finding against the code; classify as confirmed, wrong (reply with evidence), or optional.
- Fix confirmed correctness/security/data findings; do not add abstractions or tests for impossible cases just to satisfy a reviewer.
- Prefer a reviewer that did not write the code and has read-only tools (ultron-reviewer, or a `.claude/agents/` reviewer with `tools: Read, Grep, Glob`), pointed at the spec with "skip style".
- A second model or fresh context catches different mistakes than the author; it does not replace running the checks.

## Healed and generated tests
Playwright's healer agent, snapshot updaters and codemods can "fix" a failing test by changing what it asserts. A test that started passing after an automated heal must be checked against the requirement: if the feature is broken and the test was relaxed, that is a FAIL of the feature, not a fixed test.

## Sources
- Spracklen et al., We Have a Package for You! (USENIX Security 2025): https://arxiv.org/abs/2406.10279v3 , https://www.usenix.org/conference/usenixsecurity25/presentation/spracklen
- Anthropic, Claude Code best practices (review by a fresh subagent, read-only reviewer, evidence over claims): https://code.claude.com/docs/en/best-practices
- obra/superpowers receiving-code-review and verification-before-completion skills (MIT, ideas adapted): https://github.com/obra/superpowers
- Playwright test agents (healer behavior): https://playwright.dev/docs/test-agents
- Google eng-practices, What to look for in a code review (CC-BY 3.0): https://google.github.io/eng-practices/review/reviewer/looking-for.html
