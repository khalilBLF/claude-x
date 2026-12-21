# Debugging

> Load when: a bug, crash, hang, wrong output, failing test you cannot explain, regression ("it worked last week"), intermittent failure, memory growth, production incident; stack traces, core dumps, `Error:`/`Traceback`/`panic:` in output. Skip when: the error message already names the exact fix (typo, missing import) or the failure is environmental (proxy 403, missing browser: report NOT_RUN). Pairs with: `../../../modes/fix.md` (the FIX procedure; this module is its toolbox), domains `testing`, `performance`. Verified: 2026-12-21.

## Inspect first
1. The complete error, not the summary: full log in `.ultron/logs/` or the server log path smoke/flow printed. Find the FIRST error in time order; later ones are usually fallout.
2. What changed: `git status --short`, `git diff`, `git log --oneline -15`, lockfile diff (`git diff HEAD~5 -- package-lock.json | head`), recent env/config edits. Most regressions are in the last change.
3. Real versions: `node "${CLAUDE_SKILL_DIR}/kit/stack.mjs"`; runtime (`node -v`, `python -V`, `go version`). An upgrade plus a 500 usually means API drift: read the installed `.d.ts`/docs.
4. Is it reproducible on command? Which input, route, test, seed, user, time? Deterministic or 1-in-N?
5. Environment deltas between working and failing: env vars (names only, never read `.env`), OS, TZ/locale, Node/Python version, data, feature flags, build mode (dev vs prod build).
6. Last known good: a tag, a commit, a deployed version. If it exists, bisect is cheaper than reasoning.
7. Existing observability: log lines around the failure, request ids, traces, metrics. Read before adding more.

## Defaults
| Situation | Default tool | Deviate when |
|---|---|---|
| Regression with a known good commit | `node "${CLAUDE_SKILL_DIR}/kit/bisect.mjs" --good <ref> --cmd ./repro.sh` (temporary worktree) or `git bisect run ./repro.sh` | repro needs manual steps: manual bisect with `good/bad` |
| Logic bug, local, reproducible | failing test + targeted logging at boundaries | state is complex: interactive debugger |
| Node.js | `node --inspect-brk` + DevTools, or CLI `node inspect` in a headless sandbox; `--enable-source-maps` | serverless/edge: logs + local emulation |
| Python | `breakpoint()`/`pytest --pdb`; hang: `py-spy dump --pid`; 3.14+: attach to a live process `python -m pdb -p PID` | stuck asyncio (3.14+): `python -m asyncio pstree PID` (prints await cycles) |
| Go | `dlv test`/`dlv debug`; goroutine dump via `SIGQUIT` or `/debug/pprof/goroutine?debug=2`; `-race` | leaks: `goroutineleak` profile (GA 1.27); rare prod events: `trace.FlightRecorder` (1.25+) snapshots the last seconds |
| C/C++/Rust native | rebuild with `-g -fsanitize=address,undefined`, then gdb/lldb | nondeterministic crash on Linux: `rr record` (check `rr` works on the VM) |
| JVM / .NET | `jcmd <pid> Thread.print`, heap dump / `dotnet-dump`, `dotnet-stack` | - |
| Browser/UI | Playwright trace (`--trace on`) or `flow.mjs` screenshot + console/network | needs live stepping: DevTools (needs a display) |
| Production | logs + traces by request id, metrics; read-only | never attach a stopping debugger to a serving prod process |

## Rules
1. Reproduce first. No reproduction = gather evidence (logs, traces, dumps), not code changes.
2. No fix without a root cause you can state in one sentence: "X is wrong because Y set it to Z when W". A fix you cannot explain is a guess.
3. One hypothesis, one change, one re-run of the reproduction. Write the hypothesis and its prediction before running.
4. Revert every experiment that did not confirm its hypothesis before trying the next; never stack changes.
5. Three failed hypotheses on one bug: stop patching, follow `modes/fix.md` step 7 (stash attempts, re-model the system, change approach or ask).
6. Fix where the bad value is created, not where it explodes. A null-check at the crash site is a symptom patch unless null is legitimately allowed there.
7. Never hide the error: no empty `catch`, no broad `except Exception: pass`, no default value that masks bad data, no longer timeout or retry loop unless the evidence says the cause is transient.
8. Prove causality: the regression test fails with the fix reverted and passes with it applied.
9. Instrument, do not guess: log the actual values at each boundary (input, after parse, after DB, before render) with a unique tag; remove the tags before finishing.
10. Read the whole stack trace: the topmost frame in YOUR code is the start, the `Caused by`/`The above exception was the direct cause`/wrapped errors are the real origin.
11. Environment failures (blocked download, proxy 403, missing browser/Docker, no device) are not code bugs: NOT_RUN(unavailable), no code edits.
12. Clear derived state only after evidence is captured, and only the derived kind (build caches, `.next`, `__pycache__`, `dist`); never wipe user data or DBs to "see if it helps" without the user.

**Expert moves (what separates the top 1%).**
- Read the failure's shape before the code: the number (2^31 ms, 2^53, exactly 30 s), the time (midnight UTC, DST, last week of December), the population (Arabic names, old accounts), the place (one of N instances, CI only). `bug-fingerprints.md` maps each shape to its first three checks.
- Spend 5 minutes making the repro fast (< 10 s) and scripted before any hypothesis; a 2-minute repro caps you at ~20 experiments an hour.
- Bisect anything with a known good state: 1000 commits need about 10 steps (log2 n); bisect data, config and dependency versions the same way.
- Make 1-in-N failures frequent before fixing: loop 100-1000 runs, add load or `stress`, shrink timeouts, fix the seed; measure the failure rate before and after (0/500 vs 7/500 is evidence, 0/5 is not).
- Prefer the observation that splits the hypothesis space in half over the one that confirms your favourite.
- Keep the evidence: copy the offending row, request, core dump or log slice before restarts, wipes or redeploys destroy it.
- Ask "why did no test or alert catch this?" and fix that too (test, assertion, log field, alert).
- For a bug you cannot trigger on demand, arm a recorder instead of adding logs: Go `trace.FlightRecorder`, an in-memory ring buffer dumped on the bad event, `rr` for native code. The capture costs nothing until the event fires.

## Patterns
**Hypothesis log** (PROGRESS.md "Tried:"), one line each:
`H2: cart total wrong because discount applied twice in applyPromo + checkout | predict: log shows 2 calls per request | result: 1 call -> rejected`

**Minimize.** Halve the input, the data set, the steps or the code path until the failure disappears; the last half removed contains the trigger (delta debugging). For a failing e2e, replay as an API call; for a failing API call, as a unit test.

**Boundary instrumentation (multi-component).** When the data crosses layers (UI -> API -> service -> DB -> queue), log the value at every boundary in one run, then look for the first boundary where it is wrong. Only debug that layer.

**Trace backwards.** From the bad value, ask "who wrote this?" (grep assignments, `git log -S'symbol'`, `git blame -L`), then "who called that with this input?", until you reach the first wrong step.

**Differential debugging.** Working vs failing: same test on two commits, two env configs, two datasets, two machines. Diff configs and logs side by side; change one difference at a time toward the failing side.

**Automated bisect.**
```bash
git bisect start <bad> <good>
git bisect run ./repro.sh   # exit 0 good, 1-127 bad, 125 skip (does not build), >127 aborts
git bisect log > bisect.log && git bisect reset
```
`repro.sh` must build and run only the minimal check, with its own timeout. Merges with broken side branches: `git bisect start --first-parent`. Bisect is read-only history navigation, but it checks out commits: stash or commit the user's work first (ask before stashing their changes).

**Reading traces quickly.**
- Node: async frames appear with `at async`; `--enable-source-maps` maps `dist/*.js` back to TS; `--trace-uncaught`, `--trace-warnings` show where a throw or warning originated.
- Python: read bottom-up; chained exceptions show the original cause above "During handling of the above exception".
- Go: the panicking goroutine is first; `GOTRACEBACK=all` prints all goroutines; Go 1.27 adds pprof labels to traceback headers.
- Java/Kotlin: `Caused by:` at the bottom is the root; `... N more` frames are shared with the trace above.
- Minified browser errors: map them with the build's source maps, never guess from `a.b is not a function`.

**Rubber duck in writing.** Before a fourth hypothesis, write the full chain from input to symptom in five lines; the gap in the chain is where you have not looked.

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| "Fixed" bug comes back | repro was not deterministic; fix addressed a symptom | Repeat the repro 20x before and after; demand a causal explanation |
| Bug disappears when logging is added | timing (race) or the log forces evaluation (lazy getter, promise) | Treat as concurrency bug: `hard-bugs.md` |
| Breakpoints never hit | running `dist/` not `src/`, stale build, wrong process, missing source maps | Check the executed path (`ps`, `node -p "require.resolve(...)"`), rebuild, `--enable-source-maps` |
| Change has no effect | cached build (`.next`, Vite cache, `__pycache__`), old server still on the port, edited the wrong copy | Restart through smoke/flow, clear derived caches, grep for duplicates |
| Works in dev, fails in prod build | env inlined at build time, minification renamed functions, tree-shaking, different default flags | Reproduce with the prod build locally (`smoke.mjs --prod`) |
| Works on my machine | TZ/locale, file system case sensitivity, OS line endings, Node/Python minor version, missing env var | Differential debugging over env; pin versions |
| `py-spy`: permission denied | ptrace blocked (container, Linux `ptrace_scope`) | Launch under py-spy (`py-spy record -- python app.py`) or add `SYS_PTRACE`; else NOT_RUN(unavailable) |
| `rr record` fails | no hardware perf counters in the VM/container | Use logging + sanitizers; report rr NOT_RUN(unavailable) |
| Bisect blames an unrelated commit | flaky repro, or build failures marked bad | Make repro deterministic; exit 125 when the build fails |
| Error swallowed, only "something went wrong" | catch-all handler drops the cause | Temporarily log `err` with stack and `cause`; then fix the handler to preserve `cause` |
| Inspector cannot open in sandbox | no browser/display | `node inspect` CLI, `pytest --pdb`, `dlv` terminal UI, or logs |
| Hang with no output | deadlock, awaited promise never settles, blocking I/O, infinite retry | Dump stacks (py-spy dump, SIGQUIT for Go, `jcmd Thread.print`, Node `--cpu-prof` or inspector pause) |

## Security
- Never print secrets while debugging: log `Object.keys(config)` or masked values, not tokens; scrub request dumps of `Authorization` and cookies; remove debug logs before finishing.
- Debug ports are remote code execution: `--inspect` binds 127.0.0.1:9229 by default, never `--inspect=0.0.0.0` on a reachable host; same for JDWP, delve headless, pprof (`go tool trace -http=:port` binds localhost since 1.27). Python 3.14 lets any user allowed to inspect the process inject code (`sys.remote_exec`, `pdb -p`): production images set `PYTHON_DISABLE_REMOTE_DEBUG=1` or run with `-X disable-remote-debug`.
- Debug endpoints (`/debug/pprof`, `/__debug`, verbose error pages, `DEBUG=True` in Django) must not ship enabled to production.
- Heap dumps, core dumps and HAR files contain secrets and personal data: keep them out of the repo and chat, delete after use.
- Production: read-only investigation; any state-changing fix or data repair needs the user's yes. General controls: `../security/MODULE.md`.

## Performance
Not a primary concern of debugging itself. Slowness, CPU or memory complaints go to `../performance/MODULE.md`; a hang or deadlock is debugging (stack dumps above). Keep debug instrumentation out of hot paths and remove it before finishing.

## Verify
| Claim | Evidence | Verdict |
|---|---|---|
| Bug reproduced | the failing test or `flow.mjs --steps "..."` output, run via `q.mjs` | FAIL line quoted (expected) |
| Root cause found | one-sentence cause + the observation that confirmed it (log line, debugger value, bisect result) | stated, not "probably" |
| Fix works | same reproduction now passes | PASS |
| Fix is causal | revert the fix (keep the test), re-run: FAIL again; re-apply: PASS | both lines quoted |
| No regression | `gate.mjs --fast`, `smoke.mjs --flows` if shared code; `feat.mjs done <id>` for a REGRESSED feature | PASS / FAIL |
| Intermittent bug fixed | repeat the repro 20-50x (see `../testing/flaky-and-llm.md`) | 0 failures = PASS; any failure = FAIL |
Cannot reproduce in the sandbox (needs device, prod data, real network): NOT_RUN(unavailable) for the repro, state the evidence used instead and the residual risk.

## Review checklist
- [ ] Root cause stated in one sentence and matches the diff
- [ ] Regression test exists, fails without the fix, passes with it
- [ ] Fix at the origin of the bad value, not a guard at the crash site
- [ ] No swallowed errors, broad catches, masking defaults, added retries or raised timeouts without evidence
- [ ] Only one behavioral change; experiments reverted
- [ ] Debug logging, `console.log`, `print`, `breakpoint()`, `debugger;` removed
- [ ] No secrets or PII added to logs
- [ ] Error handling preserves the original cause (`{ cause }`, `raise ... from err`, `%w`)
- [ ] Similar code paths checked for the same bug (grep the pattern)
- [ ] Intermittent fixes proven by repeated runs
- [ ] No debug ports, flags or endpoints left enabled

## Go deeper
- `runtime-tools.md`: open for exact debugger, dump and tracing commands per runtime (Node, Python, Go, native, JVM, .NET, browser).
- `error-decoder.md`: open when a cryptic error or exit code is the main clue (137/143/139, ECONNRESET, ECONNREFUSED ::1, ERR_REQUIRE_ESM, browser "CORS error", asyncio and Go runtime errors, Postgres errors): meaning + first three checks.
- `hard-bugs.md`: open for heisenbugs, race conditions, deadlocks, memory leaks, production-only bugs, distributed failures.
- `bug-fingerprints.md`: open when the shape of the failure is the clue (magic numbers, time of day/year, which users, which hosts, identity bugs from duplicate packages, YAML/env value traps, staleness) or after two rejected hypotheses.
- Siblings: `../testing/MODULE.md` (regression test), `../performance/MODULE.md` (slow, not wrong), `../architecture/concurrency-realtime.md` (concurrency design), `../embedded-iot/esp32.md` (device panics), `../git/MODULE.md` (bisect, reflog).

## Sources
- obra/superpowers systematic-debugging skill (MIT; root cause before fix, boundary instrumentation, stop after 3 failed fixes): https://github.com/obra/superpowers
- git-bisect manual (run exit codes, --first-parent): https://man.archlinux.org/man/git-bisect.1.en
- py-spy README (dump, permissions, SYS_PTRACE): https://raw.githubusercontent.com/benfred/py-spy/master/README.md
- Node.js heap snapshot guide: https://nodejs.org/en/learn/diagnostics/memory/using-heap-snapshot
- Go release notes 1.25 (FlightRecorder), 1.27 (goroutineleak GA, trace on localhost): https://go.dev/doc/go1.25 , https://go.dev/doc/go1.27
- Python 3.14 what's new (PEP 768 remote attach, `pdb -p`, asyncio `ps`/`pstree`): https://docs.python.org/3/whatsnew/3.14.html
- rr record and replay: https://rr-project.org/
- Julia Evans, The Pocket Guide to Debugging (cited, not adapted): https://wizardzines.com/zines/debugging-guide/

