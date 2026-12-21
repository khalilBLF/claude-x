# Runner upgrades 2025-2026: what silently changes, and how to upgrade without losing tests

> Read when: bumping Vitest 4 -> 5, Jest 29 -> 30, pytest 8 -> 9, pytest-asyncio 0.x -> 1.x, Playwright to 1.62-1.66, fast-check 4 -> 5 or Go to 1.27; a suite turned red (or suspiciously green) after a dependency bump; CI reports went missing; a per-worker database name is off by one. Verified 2026-12-21 against the migration guides and changelogs in Sources (versions: Vitest 5.1.2, Jest 30.5, pytest 9.2.0, pytest-asyncio 1.5.0, Playwright 1.66.1, fast-check 5.0.1, Go 1.27).

## 0. The upgrade procedure that catches silent loss
1. Before the bump, record the baseline with the exact CI flags: total, passed, skipped, todo per project. Save the JUnit or JSON report.
2. One runner per PR. Read the official migration guide in full; grep the repo for each removed API (tables below give the patterns).
3. After the bump compare totals, not just exit codes. A falling **total** (tests no longer collected) or rising **skipped** is the classic silent regression: config lookup, include globs, name patterns and coverage globs all changed meaning in this cycle.
4. Compare coverage file lists too: Vitest 5 matches coverage globs differently, so "coverage went up" can mean files left the report.
5. Re-run the flaky detector on the changed areas (`--repeats` / `--repeat-each`): stricter timeouts and async checks surface latent races as new failures. They are real bugs, not upgrade noise.

## 1. Vitest 4 -> 5 (Node ^22.12 / ^24 / >=26; peer `vite` ^6.4 || ^7 || ^8)
| Change | What breaks | Do |
|---|---|---|
| `clearMocks` defaults to `true` | Call **history** is cleared before each test; implementations stay. Assertions on calls made in `beforeAll`, at module top level or in a setup file now see 0 calls | Make the call inside the test (or `beforeEach`); `clearMocks: false` only as a stopgap |
| `vi.mock` / `vi.unmock` / `vi.hoisted` inside a block, function or `describe` now **throw** | Nested mocks that only warned before | Move to top level; `vi.doMock` for per-test variants (probe `vi-mock-not-top-level`) |
| Unawaited `resolves`/`rejects`/`toMatchFileSnapshot` fail the test | Tests that passed with a warning | `await` them |
| `expect.poll` rejects when the callback or assertion does not settle within `timeout`; callback receives `{ signal }` | Polls that "passed late" | Raise `timeout` honestly or fix the slowness; pass `signal` to `fetch` |
| `VITEST_POOL_ID` / `VITEST_WORKER_ID` are 1-based (1..maxWorkers) | Per-worker DB names (`app_test_${id}`) and array indexes shift by one | Recompute names; create DBs for ids 1..N |
| `toThrow('')` matches any message | `not.toThrow('')` checks | Use `/^$/` for an empty message |
| `test.sequential`, `describe.sequential`, `{ sequential: true }` removed | Import errors | `{ concurrent: false }` |
| `-t` matches the `' > '`-joined full name | `-t 'math adds'` selects nothing | `-t 'math > adds'` or one segment |
| No config lookup in parent directories | Running from a subfolder finds **0 tests** | `--config ../vitest.config.ts --dir .` |
| Inline `projects` inherit the root config (`extends` defaults to true) | Root plugins/aliases now apply to every project | Set `extends: false` where a project must stay bare |
| Coverage `include`/`exclude` match relative paths, no `contains`; glob thresholds no longer inherit `perFile` | File set changes; thresholds stop being per file | Review the covered-file list; set `perFile` per glob |
| Artifacts under `.vitest/` (blob, attachments, HTML `outputDir`); `json` and `junit` reporters write files by default, not stdout | `vitest --reporter=json \| jq` and CI upload paths get nothing | Read `.vitest/json/output.json`, `.vitest/junit/output.xml`, or set `{ stdout: true }`; gitignore `.vitest` |
| Fake timers and `setSystemTime` also mock `Temporal` (when present) | Code that used `Temporal.Now` as a real clock under fake timers | `toNotFake: ['Temporal']` if needed |
| Browser mode: locators exact by default; `toHaveTextContent` is strict equality (partial/regex moved to `toMatchTextContent`); `render` async in `vitest-browser-vue`/`-svelte` | Text assertions and locators fail | `toMatchTextContent`, `exact: false` deliberately, `await render(...)` |
| `bench` is a test-context fixture, not a top-level import | Benchmark files fail to load | `test('x', async ({ bench }) => { await bench('x', fn).run() })` |
| UI needs the printed token URL; `vite` is a required peer (Yarn must add it) | `--ui` 401; Yarn resolution error | Open the tokenized URL; `yarn add -D vite` |
| Removed entry points `vitest/coverage`, `vitest/reporters`, `vitest/environments`, `vitest/snapshot`, `vitest/runners`, `vitest/suite` | Custom reporters/environments fail to import | `vitest/node`, `vitest/runtime`, `TestRunner` |

Grep before bumping: `rg -n "describe\.sequential|test\.sequential|sequential:|from 'vitest/(coverage|reporters|environments|snapshot|runners|suite)'|import \{[^}]*bench|VITEST_(POOL|WORKER)_ID|--reporter[= ]json"`.
New in 5.1 worth adopting: `--repeats <n>` (run every test n extra times; any failure fails the test) and `--retry.condition <regex>` (retry only matching errors). Vitest 5.2 (beta in December 2026) adds seeded tests (`context.random`, replay command, shrinking, `fakeRandom`); do not depend on it until it is stable.

## 2. Jest 29 -> 30 (Node >= 18 except 19/21; TypeScript >= 5.4; jsdom 26)
| Change | Do |
|---|---|
| Alias matchers removed: `toBeCalled`, `toBeCalledTimes`, `toBeCalledWith`, `lastCalledWith`, `nthCalledWith`, `toReturn`, `toReturnTimes`, `toReturnWith`, `lastReturnedWith`, `nthReturnedWith`, `toThrowError` | Use the `toHaveBeen...`/`toHaveReturned...`/`toThrow` names (`eslint-plugin-jest` `no-alias-methods --fix`) |
| `--testPathPattern` -> `--testPathPatterns` (takes several) | Fix scripts and CI, then confirm the selected test count |
| `jest.genMockFromModule` removed; `jest.SpyInstance` type removed | `jest.createMockFromModule`; `jest.Spied` |
| `jest.mock()` paths are case-sensitive | Fix casing (macOS dev machines hid it) |
| Non-enumerable properties ignored by object equality; stricter `CalledWith` types | Expect new type errors and a few equality changes |
| Unhandled rejections: waits one extra event-loop turn before failing (`waitForUnhandledRejections`) | Fewer false failures; do not disable to hide real ones |
| Snapshots: error `cause` serialized, `ArrayBuffer`/`DataView` readable, empty React string children omitted | Review each changed snapshot; never blanket `-u` |
| Value-requiring flags (`--maxWorkers`) error without a value; `--init` removed | Fix scripts |

## 3. pytest 8 -> 9.x and pytest-asyncio 0.x -> 1.x
pytest 9.0 (2025-11-05): Python >= 3.10; `PytestRemovedIn9Warning` is an error; duplicate paths (`pytest a/ a/b`) collapse (`--keep-duplicates` to keep); native TOML in `[tool.pytest]` (cannot be combined with `[tool.pytest.ini_options]`) or `pytest.toml`; built-in subtests (experimental); `strict = true` turns on `strict_config`, `strict_markers`, `strict_parametrization_ids`, `strict_xfail`.
pytest 9.1 (2026-06-13): `--max-warnings N` / `max_warnings` fails a run above a warning budget; `pytest.register_fixture()`; `pytest.approx` handles `datetime`/`timedelta`; deprecations for class-scoped fixtures as instance methods and `--pastebin`.
pytest 9.2 (2026-10-27): `indirect`, `ids`, `scope` in `parametrize` are keyword-only; `-c` with a missing path is a usage error; plugin import failures exit 4/3 instead of a traceback; `strict_markers` now also validates names used in `-m`; `yield_fixture` deprecated.
Expert config for a new or upgraded project:
```toml
[tool.pytest]
strict = true            # unknown markers, typo'd config keys and XPASS all fail
addopts = ["-ra", "--import-mode=importlib"]
max_warnings = 0         # pytest >= 9.1: deprecations cannot pile up silently
```
pytest-asyncio 1.0 (2025-05-26) **removed the `event_loop` fixture**. Choose the loop with `@pytest.mark.asyncio(loop_scope="module"|"session")` and the ini options `asyncio_default_fixture_loop_scope` / `asyncio_default_test_loop_scope`; a session-scoped async fixture needs a session-scoped loop or it fails with a different-loop error. 1.4 deprecates overriding `event_loop_policy` in favour of the `pytest_asyncio_loop_factories` hook; 1.5 adds the `fixture-scope` value for the default fixture loop scope. Probe: `pytest-asyncio-event-loop-fixture`.

## 4. Playwright 1.62 -> 1.66
- 1.62: `retryStrategy: 'isolated'` (retry in a fresh worker); `signal` option on actions, waits and web-first assertions.
- 1.63: `locator.visible()`; test `lock` option (tests sharing one external resource never run concurrently); Ubuntu 20.04 dropped.
- 1.64: `--shuffle` (order-dependence finder; seed printed); `--update-snapshots=missing` now passes the run; elements in hidden iframes count as hidden; `lock` in `test.describe.configure()`.
- 1.65: Node 20 no longer tested (use 22/24/26); `test.skip()/fixme()/fail()/slow()` take only a description; **a sharded run fails with "No tests found" when no test matches across all shards** (`--pass-with-no-tests` allows it; keep the failure, it catches broken filters); runs under Bun (`bunx --bun playwright test`) have no watch mode and their `--only-changed` does not follow imports; actions wait for non-`inert` elements; unrendered text no longer feeds accessible names (recheck `getByRole` and aria snapshots); `.css/.less/.scss` imports load empty.
- 1.66: `retries` accepts rules (`count` + `condition` on the error message); `retryStrategy: 'deferred'`; `testProject.webServer`; `locateOnlyVisible`; aria snapshots add `[required]`; `locator.waitForFunction()` awaits the predicate's promise.
After any bump: regenerate and review aria snapshots, run `--repeat-each=10 --fail-on-flaky-tests` on the changed specs, and update the cached browser key.

## 5. fast-check 4 -> 5 and Go 1.27
- fast-check 5: ESM only, Node >= 22.12, `import * as fc`, every property async (`await fc.assert`), statistics via `logStatistics`; see `techniques.md`.
- Go 1.27: `testing/synctest.Sleep` (sleep + `Wait`), `httptest.NewTestServer` (in-memory network for synctest), `go test` runs the `stdversion` vet check by default (std symbols newer than the `go.mod` version fail the test build), `go test -json` output lines carry `OutputType`.

## 6. Symptom after a bump -> first checks
| Symptom | Check |
|---|---|
| Fewer tests ran, exit 0 | Config lookup (Vitest parent dirs), `-t` separator, Jest `--testPathPatterns`, pytest duplicate-path collapse |
| Many "expected 1 call, got 0" | Vitest 5 `clearMocks` + calls recorded in `beforeAll`/top level |
| CI artifacts or report upload empty | Vitest JSON/JUnit now write `.vitest/...` files; blob dir moved |
| Second worker uses a missing DB | 1-based `VITEST_POOL_ID` |
| `fixture 'event_loop' not found` | pytest-asyncio >= 1.0 |
| Playwright sharded run red with "No tests found" | 1.65+: nothing matched in any shard; fix the filter, `grep` or project name instead of adding `--pass-with-no-tests` |

## Sources
- Vitest 5.0 migration guide (vitest-dev/vitest `docs/guide/migration/index.md`, main branch read 2026-12-21 in a clone of https://github.com/vitest-dev/vitest), checked against the vitest 5.1.2 npm package
- Jest 30 upgrade guide: https://jestjs.io/docs/upgrading-to-jest30
- pytest changelog: https://docs.pytest.org/en/stable/changelog.html
- pytest-asyncio changelog: https://pytest-asyncio.readthedocs.io/en/stable/reference/changelog.html
- Playwright release notes: https://playwright.dev/docs/release-notes
- Go 1.27 release notes: https://go.dev/doc/go1.27
