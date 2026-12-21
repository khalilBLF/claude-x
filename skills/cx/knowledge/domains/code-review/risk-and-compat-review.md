# Risk-based review: blast radius, compatibility, deploy order, test strength

> Read when: deciding how deep to review a change, reviewing anything that crosses a process, version or deploy boundary (API, events, DB, cache, config, mobile clients, libraries), a large or stacked PR, or judging whether the tests in a PR would actually catch a regression.

A competent reviewer reads every line with equal care. An expert spends attention where the cost of a miss is highest and asks the questions that only show up across versions and deploys.

## 1. Triage in three minutes
| Signal in the diff | Risk | Review depth |
|---|---|---|
| Auth, permissions, tenant scoping, money, crypto, PII | critical | line by line, run the tests, second reviewer for Critical paths |
| Migrations, serialized formats, queue/event payloads, cache keys, public API types | cross-version | section 2 and 3 checklists |
| Config, flags, timeouts, retries, resource limits, CI/deploy files | outage-prone (config pushes cause many incidents) | read every value change; ask for the rollout plan |
| Concurrency primitives, transactions, retries, idempotency | intermittent | trace two concurrent executions on paper |
| New dependency or major bump | supply chain + behavior | changelog of every skipped major, install scripts, license |
| Pure UI copy, docs, tests-only, generated files | low | spot check; review the generator or codemod, not its output |

Hotspots deserve extra care: files with high churn and recent fixes break again. `git log --since=6.months --format= --name-only | sort | uniq -c | sort -rn | head -20` lists them; `git log --oneline --grep=-i -e revert -e hotfix -- <path>` shows a file's incident history.

## 2. Compatibility matrix (what "breaking" means per surface)
| Surface | Breaking | Usually safe | Check |
|---|---|---|---|
| Function or library API | removed/renamed export, new required param, narrowed param type, widened return type, changed thrown error type | new optional param at the end, new export | grep every caller, including other repos and generated clients |
| JSON over HTTP or events | renamed/removed field, type change (`"12"` -> `12`), new required request field, null where a value was guaranteed, changed date format or units | new optional request field; new response field only for tolerant readers | strict readers break on unknown fields: kotlinx.serialization (default), Jackson (`FAIL_ON_UNKNOWN_PROPERTIES` on by default outside Spring Boot), JSON Schema `additionalProperties: false` clients |
| Enums | new value consumed by exhaustive switches (Swift, Kotlin `when`, TS `never` checks, old mobile apps) | value accepted by readers with a default branch | ship the reader tolerance first, the new value later |
| Protobuf/gRPC | reused field number, changed field type, renumbered fields | new field with a new number; deleted field with `reserved` | `buf breaking` or equivalent in CI |
| Database | dropped/renamed column or table, tightened constraint on existing rows, type change with rewrite | additive nullable column, new table, new index built concurrently | `../databases/migrations.md`; expand/contract |
| Data at rest outside the DB | cache entries, queue messages, files, cookies, localStorage written in the old shape | readers that accept old and new shapes | version the payload; old messages still in the queue after deploy |
| Config, env vars, CLI flags | renamed var, changed default, flag removed | new optional var with safe default | deploy manifests, `.env.example`, docs, scripts that call the CLI |
| Behavior | different ordering, rounding, time zone, pagination size, error message text callers match on, idempotency | - | "Hidden behavior change hunt" in MODULE.md |
| Operations | renamed metrics, log fields or span names that alerts and dashboards query | new metrics | grep alert rules and dashboards for the old name |

## 3. Deploy-order and rollback questions
Ask these of every change that crosses a boundary; each "no" is a finding.
1. During a rolling deploy, old and new versions run together for minutes: can each read what the other writes (DB rows, cache entries, messages, sessions)?
2. If this is rolled back one hour after release, can the old version read the data the new version wrote? If not, the change needs a two-step release.
3. Is the order of deploys stated (schema before code, consumer before producer, server before client)? Mobile and desktop clients stay old for months.
4. Is the new behavior behind a flag that defaults off, with an owner and a removal date?
5. Does the migration or backfill run separately from the deploy, in batches, and can it be stopped?
6. What alerts would fire if this goes wrong, and does anyone know to watch them after merge?

## 4. Is the test strong enough? (mutation thinking)
For each changed condition, constant or branch, ask: if I flipped `<` to `<=`, deleted this line, or returned early, which test would fail? If none, the test is decoration.
- Assertions check outcomes (returned value, persisted row, emitted event), not that a mock was called.
- Boundary values appear: 0, 1, limit, limit+1, empty, null, max length, non-ASCII.
- The test fails on the base branch (ask the author for the red run, or run it: `git stash; run test; git stash pop`).
- No time, randomness or ordering dependence without control (fake clock, seed, sorted results).
- Snapshot updates are read, not accepted in bulk; one changed line in a 400-line snapshot is the real review.
- For critical logic, mutation testing tools (Stryker for JS/TS, mutmut for Python, PIT for Java, cargo-mutants for Rust) turn this into numbers; run them on the changed files only.

## 5. Large and stacked PRs
- Size guidance from Google's practice: about 100 changed lines is usually reasonable, 1000 is usually too large; 200 lines across 50 files is also too large. Refactors go in their own change, tests stay with the logic they cover.
- When a PR is too large to review with confidence, say so and propose the split (by layer, by mechanical vs logical, by reviewer); do not approve with an unread section.
- Stacks: review each layer against its parent, not against `main`; check that the bottom layer stands alone if the rest is abandoned. GitHub stacked pull requests are generally available (2026-10); see `../git/stacks-ci-and-scale.md`.
- Mechanical changes (codemods, renames, regenerated clients): review the script or generator and a sample per directory; ask for the command that reproduces the diff.

## 6. Writing findings people act on
- One comment per root cause, linking the other occurrences, instead of ten copies.
- Label intent so authors can triage: Conventional Comments labels (`issue:`, `suggestion:`, `question:`, `nitpick:`, `praise:`) with `(blocking)`, `(non-blocking)` or `(if-minor)` work well and map onto the MODULE severities.
- Blocking comments state the condition, the impact and the smallest acceptable fix. Non-blocking ones are batched and never hold a merge.
- Say what is good when it is specifically good (a test that pins a tricky edge case); it tells the author what to keep doing.
- Approve with nits when only nits remain; re-review only what changed since (range-diff after a force push).

## 7. Ten questions that find bugs
1. What input did the author not imagine (empty, huge, duplicate, concurrent, Unicode, negative)?
2. What happens on the second call (idempotency, retries, double submit)?
3. What if the dependency is slow, down or returns garbage?
4. Who else reads or writes this data, and did they change too?
5. What does the old version do with what the new version writes?
6. Where is the authorization check, and can it be skipped by another route to the same action?
7. What gets logged, and does it include secrets or personal data?
8. Is there a limit (size, count, time) on everything a user controls?
9. Which test fails if this line is wrong?
10. How would on-call notice and undo this at 3 a.m.?

## Sources
- Google eng-practices, Small CLs (CC-BY 3.0, ideas adapted): https://google.github.io/eng-practices/review/developer/small-cls.html
- Conventional Comments (CC BY 3.0, labels and decorations adapted): https://conventionalcomments.org/
- Protocol Buffers best practices, dos and don'ts: https://protobuf.dev/best-practices/dos-donts/
- Kotlin serialization JSON configuration (unknown keys error by default): https://kotlinlang.org/docs/serialization-json-configuration.html
- GitHub stacked pull requests reference: https://docs.github.com/en/pull-requests/reference/stacked-pull-requests
