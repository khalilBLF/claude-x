# Testing

> Load when: writing or fixing tests, a red/flaky suite, choosing test strategy, TDD, e2e with Playwright, property/mutation/contract tests, testing LLM output; files `*.test.*`, `*.spec.*`, `test_*.py`, `*_test.go`, `vitest.config.*`, `playwright.config.*`, `conftest.py`, `pytest.ini`. Skip when: the task only needs `gate.mjs` to run an existing green suite. Pairs with: domains `debugging`, `code-review`, `refactoring-migration`, `performance`. Verified: 2026-12-21.

## Inspect first
1. `node "${CLAUDE_SKILL_DIR}/kit/stack.mjs"`: runner and versions actually installed (Vitest 4 vs 5, Jest 29 vs 30, pytest 8 vs 9 differ). The installed version beats memory.
2. The test script and config: `package.json` `scripts.test`, `vitest.config.*` / `jest.config.*`, `pyproject.toml [tool.pytest.ini_options]`, `playwright.config.*`. Note environment (`jsdom`/`happy-dom`/`node`), setup files, globals, workers.
3. Baseline before any edit: `node "${CLAUDE_SKILL_DIR}/kit/q.mjs" <test command>`. Record pass/fail/skip counts; a pre-existing red is reported separately, never "fixed" silently.
4. Read three nearby tests: reuse their fixtures, factories, naming and assertion style.
5. Shared state: DB setup (`globalSetup`, `conftest.py` fixtures, transactions vs truncation), fake timers, env vars, ports, singletons.
6. CI config (`.github/workflows/*`): what CI really runs (shards, retries, `--forbid-only`, OS, TZ). Local green with different flags proves little.
7. `grep -rnE "\.only\(|\.skip\(|xit\(|@pytest\.mark\.skip|t\.Skip\(" <test dirs>`: hidden debt you must not add to.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| JS/TS unit + integration | Vitest 5.1 (verified 2026-12; Node ^22.12/24/26, peer Vite ^6.4-8) | Jest 30 (verified 2026-12) when the repo already uses it; do not migrate as a side quest |
| Python | pytest 9.2 (verified 2026-12) with `[tool.pytest] strict = true` (and `max_warnings`, 9.1+) + pytest-xdist 3.9, pytest-randomly 5.1, pytest-asyncio 1.5 | unittest only in stdlib-only projects |
| Go | `go test` + `testing/synctest` for time/concurrency (Go 1.27, verified 2026-12) | testify only if already used |
| Browser e2e | Playwright Test 1.66 (verified 2026-12; Node 22/24/26) | Cypress only if the repo already has it |
| HTTP mocking (JS) | MSW 3.0 (verified 2026-12) at the network layer | `page.route()` inside Playwright |
| Real dependencies | Testcontainers (node 12.2, verified 2026-12) for DB/queues | SQLite/in-memory fake only when the SQL dialect does not matter; NOT_RUN without Docker |
| Property-based | fast-check 5.0 (verified 2026-12; ESM-only, Node >= 22.12, always async) / Hypothesis 6.177 (verified 2026-12) | example tests are enough for pure glue code |
| Mutation | StrykerJS 10.2 with `--incremental` / mutmut 3.10 (verified 2026-12) | skip on non-critical code; scope with `--mutate` |
| Consumer-driven contracts | Pact JS 17.1 / pact-python 4.3 (verified 2026-12) + `can-i-deploy` | OpenAPI schema validation (`api.mjs`) when one team owns both sides |
| Strategy | Trophy: static types+lint, many integration tests, focused units for logic, few e2e for money/auth journeys | Pyramid for libraries and pure algorithms |

## Rules
1. A new test must fail first, for the expected reason (read the failure message), before the code that makes it pass. A test you never saw fail proves nothing.
2. Every bug fix ships a regression test at the lowest layer that reproduces it; it fails on the old code and passes on the new.
3. Never lower the bar: no `.only`/`.skip`, deleted or loosened assertions, `toBeTruthy()` replacing a real value check, `passWithNoTests`, broad `try/catch` in tests, raising timeouts to hide slowness.
4. Assert observable behavior (return values, persisted state, HTTP response, rendered text/role) not private calls. `toHaveBeenCalledWith` is allowed only at a boundary you own (an adapter, a port).
5. Mock only what you do not control or what is slow/costly (network, payment, clock, randomness, email). Never mock the module under test or the database layer of a DB-bound feature.
6. Deterministic by construction: inject or fake the clock, seed randomness, fix TZ and locale (`TZ=UTC`), no real network, no ordering assumptions on maps/sets/SQL without `ORDER BY`.
7. No fixed sleeps. Wait on a condition: web-first assertions in Playwright, `expect.poll`/`vi.waitFor`, `synctest.Wait` in Go.
8. Tests are hermetic and order-independent: each creates its own data (factories with unique ids), cleans up, and passes under random order and parallel workers.
9. Coverage is a signal for untested code, not a target. Never write assertion-free tests to raise it; use mutation score on critical modules instead.
10. Snapshots only for small, stable, reviewed outputs (serialized config, error shape, CLI help). Never snapshot whole pages, timestamps, ids or LLM text; never run `-u` without reading every diff.
11. E2E covers critical user journeys (sign-up, login, checkout, the money path) and their failure recovery; everything else goes lower.
12. Tests never touch production data, real payments, real accounts or shared staging data. Names state behavior and condition (`rejects refund above captured amount`).

**Expert moves**:
- Pick the cheapest layer that fails for the bug's real reason; push e2e down when the browser is not the point.
- Fake what you do not own at its boundary (MSW, Testcontainers, fake clock), never your own modules.
- Treat a flake as a bug with an owner and an expiry; retries report "flaky", never "passed" (`suite-speed-and-ci.md`).
- Gate on changed-line coverage and incremental mutation score, not a global percentage.
- Keep PR feedback under ~10 minutes: per-worker isolation, sharding, affected tests; full suite on main.
- After any runner bump, diff total/skipped counts against the old report: lost collection exits 0.

## Patterns
**Agent TDD loop (red-green-refactor, adapted from obra/superpowers, MIT).**
```
1 write ONE test for the next behavior   -> run it alone
2 RED: confirm it fails with the expected message (not import/syntax errors)
3 GREEN: minimal code to pass             -> run it alone, then the file
4 REFACTOR with the test green            -> run the related suite
5 repeat; code written before its test is deleted or covered by a test you saw fail
```
Quote the red and the green line as evidence.

**Test data builders.** One factory per entity with valid defaults and overrides: `makeOrder({ status: 'paid' })`. Unique values from a counter, not `Math.random()`. Money in integer minor units.

**Fake time.** Vitest: `vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))`, restore in `afterEach`. Python: inject a clock or use a freezing library already in the repo. Go: run inside `synctest.Test(t, func(t *testing.T){...})`; Go 1.27 adds `synctest.Sleep` and `httptest.NewTestServer` (in-memory network).

**DB integration.** Per test: begin transaction, run, roll back (fast) or per-worker schema/database (needed when code commits itself). Run real migrations in setup, never `sync()`/`create_all` that skips them.

**Boundary matrix (pick by risk, not Cartesian).** valid typical; missing/null/wrong type; min/max/just over; unauthorized and cross-tenant; duplicate/replayed request (idempotency); concurrent update; dependency timeout/5xx/malformed; empty, huge, Unicode and RTL Arabic text (`"محمد"`, mixed `"Order #12 للزبون"`); retry/cancel/rollback.

**Property test (fast-check 5, async).**
```ts
import * as fc from 'fast-check';
test('decode(encode(x)) === x', async () => {
  await fc.assert(fc.property(fc.string(), (s) => decode(encode(s)) === s));
});
```
Good properties: round-trip, invariants (total = sum of lines), idempotence, oracle (new vs old implementation), never-throws. Hypothesis: `@given(st.text())`; cache its example database in CI.

**Upgrade traps (full tables: `runner-upgrades.md`).** Vitest 5: `clearMocks` on (call history cleared, implementations kept), nested `vi.mock` throws, unawaited `resolves`/`rejects` fail, `expect.poll` rejects on timeout, `VITEST_POOL_ID` is 1-based, no parent-dir config lookup, JSON/JUnit reporters write `.vitest/` files. Jest 30: `toBeCalled`-style aliases and `--testPathPattern` gone. pytest-asyncio 1.0: no `event_loop` fixture. Playwright 1.65: a sharded run matching no tests fails; `skip()` takes only a description.

**LLM code.** Glue (prompt building, parsing, tool routing) gets unit tests with a fake client; quality gets evals; never assert wording (`flaky-and-llm.md`).

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| Green locally, red in CI | TZ/locale, slower CPU, parallel workers, different Node/Python, missing env | Reproduce with CI's flags (`TZ=UTC`, workers, `CI=1`); pin runtime |
| Passes alone, fails in the suite | shared DB rows, module singleton, leaked fake timers/mocks, global env | Isolate data per test; restore timers/mocks in `afterEach`; run with random order to confirm |
| Fails 1 in N runs | race with UI/network, unawaited promise, `Date.now()` boundary, unordered query | `--repeat-each`/`pytest -p randomly -n auto` to reproduce, then fix the wait or ordering; never just add retries |
| Suite green but feature broken | test asserts mock calls, or never failed first, or wrong file run | Watch it fail; assert outputs; mutation-test the module |
| `0 tests` / pytest exit 5 / Vitest "No test files found" | glob or config path wrong after a move; Vitest 5 no longer reads ancestor configs | Fix include patterns or config location; never add `passWithNoTests` |
| Upgraded to Vitest 5, "expected 1 call, got 0" | `clearMocks` now clears call history before each test (implementations stay) | Make the call inside the test or `beforeEach`, not `beforeAll`/top level |
| After a runner bump, fewer tests ran, exit 0 | Config lookup, `-t` separator, renamed path flag, coverage globs changed | Compare total/skipped counts with the pre-bump report (`runner-upgrades.md`) |
| `fc.assert` never reports failures | fast-check 5 returns a promise that was not awaited | `await fc.assert(...)`; enable no-floating-promises lint |
| Snapshots always "updated" | time, ids, random, or too big to review | Stable fields only; small inline snapshots |
| `browserType.launch: Executable doesn't exist` | Playwright browsers not installed (sandbox, new CI image) | `npx playwright install chromium --with-deps`; else NOT_RUN(unavailable) |
| Testcontainers: "Could not find a working container runtime" | no Docker in the cloud sandbox | NOT_RUN(unavailable); run unit + in-memory fake tier and say what was not covered |
| Tests wipe the dev database | `DATABASE_URL` not overridden | Dedicated test env; refuse if DB name lacks `test` |
| Coverage 95% but bugs escape | weak assertions, happy path only | Boundary matrix; mutation score |

## Security
- Secrets: tests read `.env.test`/CI secrets by name only; never commit real keys; scrub `Authorization`, cookies and keys from fixtures and HTTP recordings.
- Test-only backdoors (`/api/test/reset`, `if (process.env.TEST) skipAuth`) must be compiled out or hard-gated on a non-production env, and covered by a test proving they are absent in prod builds.
- Authorization tests are mandatory for every protected endpoint: anonymous -> 401, other tenant -> 403/404, owner -> 200. A bypass is a FAIL, not a note.
- CI: never run untrusted fork code with secrets (`pull_request_target` + checkout of the PR head). Seeded test users must not exist in production seeds.
- General controls: `../security/MODULE.md`.

## Performance
Measure first (`pytest --durations=20`, Vitest JSON reporter, Playwright report). Levers in order: boot the app once per worker; transaction rollback instead of truncate+reseed; parallel workers; affected tests while iterating (`vitest related`, `pytest --lf`), full suite before claiming done; shard in CI (`suite-speed-and-ci.md`). Never speed up by deleting coverage of a risky path.

## Verify
| Claim | Command | Verdict mapping |
|---|---|---|
| Suite passes | `node .claude/ultron/gate.mjs` (or `kit/gate.mjs`) | PASS / FAIL / NOT_RUN(empty) when no tests found |
| New test is real | run it before the fix via `q.mjs <runner> <file>`: must FAIL; after: PASS | Both lines quoted in the report |
| Not flaky | `node "${CLAUDE_SKILL_DIR}/kit/flaky.mjs" --runs 20` (any runner); `npx vitest run <file> --repeats=20` (5.1+); `npx playwright test <file> --repeat-each=20 --fail-on-flaky-tests`; `pytest -p randomly -n auto` run 5x (or `--count=20` if pytest-repeat is installed) | FAIL on any flake |
| Assertions bite | changed lines: `node "${CLAUDE_SKILL_DIR}/kit/mutate.mjs"`; whole modules: `npx stryker run --incremental --mutate <file>` / `mutmut run "<module>*"` | survived mutants on critical lines = FAIL to address |
| Journey works | `flow.mjs <id>`; `smoke.mjs --flows` | Runtime errors fail the step |
| Contract holds | `pact-broker can-i-deploy --pacticipant X --version $SHA --to-environment production` | exit 0 PASS; broker unreachable NOT_RUN(unavailable) |
Cloud sandbox: no Docker -> Testcontainers NOT_RUN(unavailable); no browser download -> e2e NOT_RUN(unavailable) (substitute: component tests in Vitest browser-less env plus HTTP-level `flow.mjs` steps); say which tier ran.

## Review checklist
- [ ] Each new test seen failing for the right reason; bug fixes carry a regression test at the lowest layer
- [ ] No `.only`/`.skip`, loosened assertions, raised timeouts, `passWithNoTests`, deleted tests
- [ ] Assertions on values/state/roles; mocks only at external boundaries
- [ ] Clock, randomness, TZ, locale, network controlled; no sleeps; data per test; random order and parallel pass
- [ ] Auth/tenant negative cases for protected paths; snapshots small and reviewed
- [ ] E2E only for critical journeys with role/label locators; no real secrets, data or payments

## Go deeper
- `playwright-e2e.md`: open when writing, stabilizing or debugging browser tests, auth state reuse, Playwright agents, CI sharding.
- `techniques.md`: open for property-based, mutation, contract (Pact), snapshot strategy, test data at scale.
- `flaky-and-llm.md`: open for a flaky test hunt, or for testing LLM/agent/nondeterministic code with evals.
- `integration-and-components.md`: open for fakes vs mocks, DB isolation, jobs/webhooks, HTTP mocks, component tests.
- `runner-upgrades.md`: open before or after bumping Vitest 5, Jest 30, pytest 9, pytest-asyncio 1.x, Playwright 1.62-1.66, Go 1.27, or when a bump changed test counts or reports.
- `suite-speed-and-ci.md`: open for slow suites, pools/isolation/xdist modes, sharding and report merging, affected-test selection, retry and quarantine policy, CI gates.
- Siblings: `../debugging/MODULE.md` (a red test you cannot explain), `../code-review/MODULE.md` (weakened tests), `../ai-llm-apps/evals.md` (LLM eval suites), `../frontend/MODULE.md` (component testing).

## Sources
- Playwright release notes and best practices: https://playwright.dev/docs/release-notes , https://playwright.dev/docs/best-practices
- pytest changelog (9.0-9.2): https://docs.pytest.org/en/stable/changelog.html ; Jest 30 upgrade: https://jestjs.io/docs/upgrading-to-jest30
- fast-check 4.x -> 5.x migration guide: https://fast-check.dev/docs/migration-guide/from-4.x-to-5.x/
- StrykerJS incremental mode: https://stryker-mutator.io/docs/stryker-js/incremental/
- Pact can-i-deploy: https://docs.pact.io/can_i_deploy
- Google Testing Blog, sources of flakiness: https://testing.googleblog.com/2020/12/test-flakiness-one-of-main-challenges.html
- Testing trophy: https://kentcdodds.com/blog/the-testing-trophy-and-testing-classifications
- Go 1.27 release notes: https://go.dev/doc/go1.27
- obra/superpowers test-driven-development skill (MIT, ideas adapted): https://github.com/obra/superpowers
- Versions: npm registry and PyPI JSON APIs, queried 2026-12-21: https://registry.npmjs.org , https://pypi.org
