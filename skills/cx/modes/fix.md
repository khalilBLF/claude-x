# FIX: systematic debugging

No fix without a root cause. Guess-patching turns one bug into three.

0. **REGRESSED feature?** `feat.mjs list` shows the failed step, the error and the files changed since it was last verified: start there; the failing `flow.mjs <id>` is your reproduction. Worked at an older commit and the cause is not obvious: `bisect.mjs --good <ref> --cmd "<repro>"` names the first bad commit (temporary worktree; `--keep <file>` carries a new repro test into old commits), then read that diff first.
1. **Reproduce (RED).** Make the bug happen on command: a failing unit test, a `flow.mjs --steps "..."` probe, or the exact gate/smoke command. Keep it; it becomes the regression test. Fails only sometimes: `flaky.mjs --cmd "<test command>" --runs 20` measures it (FAIL(flaky) names the tests that differ between runs); hunt the shared state, time, order or seed, never add a retry. Cannot reproduce: gather evidence instead of guessing (grep `.ultron/logs/`, the server log path smoke/flow printed, the failing page snapshot and screenshot).
2. **Read the whole error.** The first line is rarely the cause. Grep the full log for the first error in time order, not the last.
3. **Locate.** Trace the bad value backwards from the symptom to where it was first wrong. Compare what the code expects with what actually exists (a null `addEventListener` usually means the element id differs; a 500 after an upgrade usually means API drift: run `stack.mjs` and check the bundled docs). Cause inside a dependency: prove it with a minimal repro on the installed version, then upgrade to the fixed release, pin, or patch (`patch-package`, `pnpm patch`) with the upstream issue in DECISIONS.md; never edit `node_modules`.
4. **One hypothesis, one change.** Write it down in one line (PROGRESS.md "Tried:"), change one thing, re-run only the reproduction. Revert changes that did not help before trying the next idea.
5. **Fix the cause, then prove it red-green.** The reproduction now passes and stays in the test suite. Prove it catches the bug: `redgreen.mjs` (the changed test must FAIL on the base commit in a temporary worktree and PASS now; NOT_RUN(no_git) in a folder without git, then say so). A test that was green before the fix proves nothing. Money, auth or core logic: also `mutate.mjs` (each survivor on the fixed lines is a bug variant the tests miss). Then `gate.mjs --fast`, and `smoke.mjs --flows` if the fix touched shared code. If the bug was in a passing feature (REGRESSED or reopened): `feat.mjs done <id>` writes fresh evidence.
6. **Hunt the variants.** The same mistake rarely lives in one place. Grep for the pattern you just fixed (the same call, the same missing check, the same copy-pasted block) and fix or list every sibling; `route.mjs --task "<bug>"` names the domain; `probe.mjs --domain <it>` finds its catalogued variants repo-wide. Report the count: "fixed 1, found 3 siblings, fixed 3".
7. **Three failed hypotheses: stop.** Return to the last good state without losing anything: `git stash push -u -m "failed attempt <n>"` (or commit the attempt on a branch `failed/<n>`), and keep only the reproduction test. Write down what was tried and why each attempt failed (`templates/HANDOFF.md`, section "Tried"), then change approach: re-read the system model, a different design, a fresh look from ultron-reviewer, or ask the user. When two or more hypotheses are still plausible and each is cheap to try, offer the user parallel worktrees: a worktree starts from a commit (uncommitted files and `node_modules` are absent), so with their yes commit the reproduction on a local branch, then `git worktree add ../try-<n> HEAD`, one subagent per tree (Agent `isolation: worktree` branches from the default branch unless `worktree.baseRef` is `head`); keep the one that passes red-green, `git worktree remove` the rest. Never stack a fix on a fix.

## Root causes seen in real runs (check these first)
| Symptom | Usual cause |
|---|---|
| "Only plain objects ... can be passed to Client Components" | DB driver rows have a null prototype or are class instances: map to plain objects in the server component |
| Hydration failed / text mismatch | Date.now, Math.random, locale formatting or browser-only APIs during render; move to useEffect or render on the server only |
| "Uncached data was accessed outside of Suspense" / blocking route (Next 16) | request-time data without `<Suspense>` or `'use cache'` while cacheComponents is on |
| tsc errors inside `.next/types` after adding or removing routes | stale generated types: gate regenerates them, do not edit code for it |
| Works locally, undefined in production | env var read at build time (`NEXT_PUBLIC_*` is inlined at build) or missing in the host's settings |
| Fetch blocked, cookies missing | CORS origin or `credentials`, `SameSite`, http vs https |
| Test passes alone, fails in the suite | shared state between tests (DB, module singletons, timers) |
| flow: "unexpected dialog ... was dismissed" | a confirm/alert opened without an armed `accept dialog "text"` step: add it if expected, or remove the dialog |
| gate NOT_RUN(unavailable): command not found | dependencies not installed or the tool is missing: install (with the user's OK), do not edit code |
| gate NOT_RUN(empty) | the test command found no tests: write the tests, do not add passWithNoTests |

## Receiving review feedback
Review comments (from ultron-reviewer, a human, a bot) are claims to check, not orders. For each one: reproduce or verify it against the code; fix it if it holds, with a test where it is a behavior bug; answer it with evidence (`path:line`, a tool line) if it does not hold. Never weaken a test, add a suppression or widen a type just to make a comment go away, and never agree without checking.
