# Fast, trustworthy suites in CI: parallelism, sharding, selection, quarantine

> Read when: the suite or CI job is slow or costly; choosing Vitest pools/isolation, pytest-xdist modes, Go test parallelism or Playwright workers; sharding across CI machines and merging reports or coverage; running only affected tests on PRs; deciding retry and quarantine policy for flaky tests; setting coverage or time gates. Flake diagnosis itself: `flaky-and-llm.md`. Verified: 2026-12-19 (Vitest 5.1 performance guide, Playwright sharding and CLI docs, pytest-xdist distribution docs).

## 1. Measure before tuning
- Per-file and per-test durations: Vitest JSON/verbose reporter, `pytest --durations=20`, Playwright HTML report (slowest tests), `go test -json` (through `gotestsum --jsonfile` if installed).
- Split wall time into **startup** (transform, environment like jsdom, app/DB boot, browser launch) and **test bodies**. Most slow JS suites are startup-bound: 2,000 files x 300 ms of setup is 10 minutes before a single assertion.
- Keep a baseline (duration per job on `main`) and alert when it grows week over week; suites rot slowly.

## 2. Parallelism inside one machine
| Runner | Knob | When it pays | Trap |
|---|---|---|---|
| Vitest 5 | `pool: 'forks'` is the default; `'threads'` can be faster on large projects | CPU-bound unit suites | Native modules and some globals need `forks` |
| Vitest | `isolate: false` (globally or per `projects` entry) | Big startup savings for pure tests | Only when tests do not leak module state, mocks or globals; not possible with `vmThreads` |
| Vitest | `--no-file-parallelism` / `fileParallelism: false` | DB-bound suites sharing one database | Serializes everything: prefer a DB per worker named from `VITEST_POOL_ID` (1..maxWorkers in Vitest 5; 0-based before) |
| Vitest | `environment: 'node'` for non-DOM files (via `projects`) | jsdom setup is expensive per file | Component tests still need a DOM env |
| pytest-xdist | `-n auto` + `--dist loadscope` (group by module/class) or `loadfile` | Expensive module/class fixtures reused in one worker | Session fixtures run once per worker: name per-worker DBs with the `worker_id` fixture (`gw0`, `gw1`) |
| pytest-xdist | `--dist worksteal` | Very uneven test durations | Same isolation rules as `load` |
| pytest-xdist | `--dist loadgroup` + `@pytest.mark.xdist_group("name")` | A few tests must share one worker (one external sandbox) | Overuse recreates serial runs |
| Go | packages run in parallel (`-p`), tests inside a package only with `t.Parallel()` | I/O-heavy tests | `t.Parallel()` tests share package globals; `-shuffle=on` exposes order dependence |
| Playwright | `fullyParallel: true`, `workers` | Independent tests | Shared accounts or DB rows across tests become flaky: one account per worker |

Go caches passing test results; `-count=1` forces a real run (use it in CI when tests touch external state, and when timing a suite).

## 3. Sharding across machines
- **Vitest**: `vitest run --reporter=blob --shard=1/3` on each machine; results land in `.vitest/blob/`; collect them and run `vitest --merge-reports`. Vitest shards by **files**, so one giant file limits balance: split it. `VITEST_BLOB_LABEL` keeps runs from different environments apart.
- **Playwright**: `npx playwright test --shard=1/4` with the `blob` reporter on CI, then `npx playwright merge-reports --reporter html ./all-blob-reports`. With `fullyParallel: true` it shards by test (balanced); without it, by file. Statically skipped tests do not count for balance. Since 1.65 a sharded run fails with "No tests found" when no test matches across all shards; keep that failure (it catches a broken glob or filter) and do not paper over it with `--pass-with-no-tests`.
- **pytest**: shard with a duration-based split plugin, or by directory in the CI matrix; keep stored durations fresh or shards drift.
- **Coverage across shards**: merge raw coverage first, apply thresholds once on the merged result. A threshold checked per shard fails at random.
- Pick shard count from the slowest shard, not the average: target the slowest shard under your PR feedback budget (for example 10 minutes) and stop adding shards when machine startup dominates.

## 4. Run less on PRs, everything before release
- PR: affected tests plus a fixed smoke set. Tools: `vitest related <files>` / `vitest --changed origin/main`, `jest --changedSince=origin/main`, `playwright test --only-changed=origin/main` (test files changed between HEAD and that ref; under Bun it does not follow imports), pytest-testmon (coverage-based selection), monorepo graph tools (`turbo run test --affected`, Nx affected: see `../monorepo-build-systems/MODULE.md`).
- Escape hatch: changes to lockfiles, test config, setup files, shared fixtures, CI files or env must trigger the full suite; selection tools miss those edges.
- `main` (or merge queue) and nightly run the full suite including slow tiers. Never claim "all green" from a selected subset.

## 5. Retries and quarantine (policy, not hope)
- Retries only in CI and only at the test level (Playwright `retries: process.env.CI ? 2 : 0`); a test that passes on retry is **flaky**, recorded and visible, not "passed". Use `--fail-on-flaky-tests` on the jobs that guard releases.
- Retry only failures that can be environmental: Playwright 1.66 `retries` rules with a `condition` on the error message, Vitest 5.1 `--retry.condition <regex>` (for example timeouts and `ECONNRESET`). An assertion mismatch is never retried. Playwright `retryStrategy: 'isolated'` (1.62) retries in a fresh worker, which separates leaked-state flakes from timing flakes.
- Never retry a whole CI job to get green: it hides every flake in the suite.
- Quarantine: move a known flaky test to a tagged, non-blocking job (`@quarantine`, `pytest -m quarantine`), open a ticket with an owner and an expiry (two weeks is common), then fix or delete. A quarantine without expiry is a deleted test with extra steps.
- Track flake rate per test from CI history; the top 5 flaky tests usually cause most red builds.

## 6. Gates that improve quality instead of gaming it
- **Changed-line coverage** on the PR (diff coverage), not a global percentage that rewards trivial tests.
- **Mutation testing incrementally** on critical modules (`techniques.md`); survived mutants on changed lines block.
- **Time budget per job**: fail or warn when a PR adds more than a set amount of suite time (a new 40 s test needs a reason).
- **Hermetic CI**: `TZ=UTC`, fixed locale, pinned runtime versions, `CI=1`. Forbid focused tests: Playwright `forbidOnly: !!process.env.CI` (or `--forbid-only`); Vitest's `allowOnly` is off when `CI` is set; pytest has no `.only`, but check for stray `-k` filters in CI scripts. pytest 9: `strict = true` (unknown markers, `XPASS` and config typos fail) and, from 9.1, `max_warnings = 0` so deprecation warnings cannot accumulate until the next major breaks the suite.

## 7. Caching that is safe
- Dependency caches keyed by the lockfile hash; Playwright browser cache keyed by the Playwright version; pre-pulled Testcontainers images keyed by image tags.
- Never cache test results across commits unless the tool computes inputs itself (Go test cache, Bazel, Turborepo/Nx with declared inputs). A hand-rolled "skip if cached" key that forgets env or fixtures reports green for code that never ran.

## 8. Symptom -> first three checks
| Symptom | Check first |
|---|---|
| Suite slow though each test is fast | Startup per file (jsdom, transforms, app boot), `isolate`, one huge setup file |
| Parallel run fails, serial passes | Shared DB/rows/ports/accounts; module singletons; per-worker isolation missing |
| One shard always last | Giant test file (Vitest shards files); Playwright without `fullyParallel`; stale pytest durations |
| Coverage gate fails randomly | Threshold checked per shard instead of after merge |
| PR green, main red | Selection missed a config/lockfile change; PR ran a subset; different env (TZ, runtime) |
| Retries keep CI green but users see bugs | Flaky tests not reported as flaky; job-level retries; no quarantine expiry |
| Go tests "pass" instantly after an env change | Cached result: use `-count=1` |

## Sources
- Vitest, Improving performance (pools, isolate, sharding, blob reports): https://vitest.dev/guide/improving-performance
- Playwright, Sharding: https://playwright.dev/docs/test-sharding ; CLI options: https://playwright.dev/docs/test-cli
- pytest-xdist distribution modes: https://pytest-xdist.readthedocs.io/en/stable/distribution.html
