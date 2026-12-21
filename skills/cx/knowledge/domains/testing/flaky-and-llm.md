# Flaky tests and nondeterministic/LLM code (deep file)

Open when a test passes and fails without code changes, or when the code under test calls an LLM, an agent loop, randomness or time.

## Flaky test hunt
A flaky test is a bug in the test, the system under test, or the environment until proven otherwise. Retries hide it; they never fix it.

1. **Prove flakiness and measure the rate.** Repeat the single test many times with the CI flags.
   - Playwright: `npx playwright test spec.ts:42 --repeat-each=50 --workers=4 --fail-on-flaky-tests`
   - Vitest 5.1+: `npx vitest run file --repeats=50` (any failed repeat fails the test; a test's own `repeats` option wins over the flag); older Vitest: a shell loop
   - pytest: `pytest path::test -p randomly -n 4` in a loop, or `--count=50` with pytest-repeat; `pytest-flakefinder` if installed
   - Go: `go test -run TestX -count=200 -race ./pkg/...`
2. **Classify by layer** (Google Testing Blog's four sources):
   | Layer | Typical causes |
   |---|---|
   | Test | missing await, fixed sleep, shared data, order dependence, wall-clock boundary (midnight, month end, DST), unordered collection assertion |
   | Framework/runner | too many workers for the machine, shared port, per-worker DB not isolated, timeouts too tight for CI CPU |
   | System under test | real race condition, unflushed write, eventual consistency, cache TTL, retry jitter, memory leak slowing later tests |
   | OS/hardware/network | DNS, real network calls, disk, noisy neighbors, proxy in cloud sandboxes |
3. **Find order dependence.** Run the file alone (passes?) then with random order (pytest-randomly prints its seed; replay with `--randomly-seed=N` or `--randomly-seed=last`; Playwright 1.64+ `--shuffle` with its printed seed, Vitest `sequence.shuffle`); bisect the preceding tests to the polluter. A failure that appears only from the 2nd or 3rd repeat onward means the test leaks state into its own next run (a session or row it never removes).
4. **Fix the cause.** Replace sleeps with condition waits; isolate data; control the clock; sort before comparing; await every promise; make the SUT's async completion observable (return a promise, emit an event) instead of guessing.
5. **Prove the fix.** The same repeat command now passes all runs. Quote the before/after counts (for example 7/50 failed -> 0/200).
6. **Quarantine only with a ticket.** If the fix is out of scope, mark it with the runner's mechanism, a reason and an owner, and tell the user; a silent `skip` breaks iron law 6.

Real races found this way go to `../debugging/hard-bugs.md`.

## Time, randomness, concurrency
- Time: inject a clock or use fake timers; test the boundaries explicitly (23:59:59 -> 00:00, Feb 29, DST change in the user's zone; Algeria is UTC+1 without DST, but servers and users abroad are not).
- Randomness: seed it and log the seed on failure; property-based tools already print a replayable seed.
- Concurrency: Go `testing/synctest` makes goroutine timing deterministic (`synctest.Test`, `synctest.Wait`, and `synctest.Sleep` in Go 1.27); in JS, control the order of resolved promises with deferreds rather than timers; always run Go tests with `-race` in CI.

## Testing code that calls an LLM
Separate three layers and test each differently:

| Layer | What to test | How |
|---|---|---|
| Deterministic glue | prompt assembly, tool schema, output parsing, retries, timeouts, cost/token limits, fallback when the model errors | ordinary unit tests with a fake client that returns recorded or hand-written responses (including malformed JSON, refusal, timeout, 429) |
| Contract with the provider | request shape, model id, streaming handling | a few recorded integration tests (cassettes scrubbed of keys); run live only on demand with a budget |
| Model behavior/quality | does the output solve the task | an eval set, not unit tests |

Eval practice (from Anthropic's eval guidance; full eval pipelines, judges and CI gates live in `../ai-llm-apps/evals.md`):
- Mirror the real input distribution, include edge cases: empty or irrelevant input, very long input, hostile input (prompt injection), mixed Arabic/French/English (Algerian darja), ambiguous cases.
- Grade with code first (schema valid, exact label, regex, contains required fields, tool called with right args); use an LLM grader only for nuance, with an explicit scale, a constrained output (`only "yes" or "no"`), parsed and validated strictly; prefer a different model than the one being graded; calibrate on a human-graded sample.
- Volume over hand-polish: many automated cases with slightly noisy grading beat a few perfect ones.
- Run each case several times; report pass@k when one success is enough and pass^k when users need consistency (75% per trial is about 42% for all of 3).
- Isolate trials (fresh state per run); read transcripts of failures before trusting the score; grade outcomes, not the exact path an agent took.
- Track evals as a regression suite in CI with a threshold, and treat a drop as a FAIL with the failing cases listed.

What NOT to do: snapshot raw model text; assert exact wording; run live model calls in the default unit suite (slow, costly, flaky, needs network: in a sandbox they are NOT_RUN(unavailable)); let the model grade itself with no calibration.

## Agent-written tests (you)
- A test written in the same turn as the code tends to mirror the code's bugs. Write the test from the requirement, watch it fail, then implement.
- Never edit a failing test to match new behavior unless the requirement changed; say so explicitly when it did.
- A reviewer that did not write the code (ultron-reviewer, or a fresh subagent with only the diff and the spec) catches tests that assert nothing.

## Sources
- https://testing.googleblog.com/2020/12/test-flakiness-one-of-main-challenges.html
- https://docs.pytest.org/en/latest/flaky.html
- https://playwright.dev/docs/test-cli
- https://platform.claude.com/docs/en/test-and-evaluate/develop-tests
- https://anthropic.com/engineering/demystifying-evals-for-ai-agents
- https://go.dev/doc/go1.27
