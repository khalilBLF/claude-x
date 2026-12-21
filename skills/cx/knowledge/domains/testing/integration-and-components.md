# Integration tests, test doubles and component tests that keep their value

> Read when: choosing between mocks, stubs and fakes; isolating a real database per test or worker; testing background jobs, queues, webhooks, scheduled tasks or retries; mocking external HTTP; writing React/Vue/Svelte component tests (Testing Library, jsdom vs browser mode); pinning legacy behaviour before a refactor. Verified: 2026-12-19.

MODULE.md sets the rules (mock only at boundaries, deterministic, hermetic). This file is how to do it when the code talks to a database, a queue, a clock and other services.

## 1. Pick the double by what the test must prove
| Double | What it is | Use when | Trap |
|---|---|---|---|
| Fake | Working lightweight implementation (in-memory repo, fake payment gateway with real state) | Many tests exercise the same dependency through several calls | Drifts from the real thing: run one shared contract suite against both fake and real (below) |
| Stub | Returns canned answers, no logic | One call shapes the scenario (rate 429, timeout, malformed body) | Stubbing what the code under test computes itself |
| Mock / spy | Records calls for assertions | The call **is** the observable outcome at a port you own (email sent, event published) | Asserting internal call order: refactors break tests while bugs pass |
| Real (container/local) | The actual database or broker | Queries, transactions, constraints, migrations, locking | Shared instance across workers without isolation |
Contract suite for fakes: write `describe.each([['fake', makeFake], ['real', makeReal]])` (or a pytest fixture parametrized over both) with the behaviours the code relies on (not found, duplicate key, ordering). The real variant runs in CI where the dependency exists; the fake earns trust once it passes the same tests.

## 2. Database isolation strategies
| Strategy | Speed | Works when | Breaks when |
|---|---|---|---|
| Transaction per test, rolled back | Fastest | Code under test uses the same connection/session the test opened | Code commits itself, opens its own connections, runs work in another thread/process, or uses `SAVEPOINT`-unaware libraries |
| Template database per worker (`CREATE DATABASE w1 TEMPLATE app_test_template`) | Fast after one migration run | Parallel workers each need a clean, migrated DB | Template has open connections (copy fails); forgot to rebuild template after a new migration |
| Schema per worker (`search_path`) | Fast | Postgres, code honours `search_path` | Extensions or functions pinned to `public` |
| Truncate all tables between tests | Medium; slows with table count | Code commits; single `TRUNCATE a, b, c RESTART IDENTITY CASCADE` statement, not one per table | Reference/seed tables truncated too: reseed them or exclude |
| Fresh container per test file | Slow | Destructive DDL tests, extension tests | Default for everything (minutes per run) |
Rules: run real migrations to build the schema (never ORM `sync`/`create_all`); refuse to start if the database name does not contain `test`; give every worker its own DB/schema when running in parallel; make factories generate unique values per worker (prefix with the worker id).

## 3. Async work: jobs, queues, webhooks, schedules
- **Jobs**: test the handler as a function with a real DB (idempotency: call it twice, assert one effect); separately test that the request enqueues the right job (payload has ids, not objects). For end-to-end, drain the queue in-process (`await worker.runUntilEmpty()` style helper) instead of sleeping.
- **Eventual state**: poll with a deadline (`expect.poll`, `vi.waitFor`, `tenacity`-style retry in pytest helpers) on the observable state; never `sleep(2)`.
- **Outbox**: assert the outbox row is written in the same transaction as the state change (roll back the transaction and both disappear), then test the relay separately with a fake broker.
- **Webhooks (consumer)**: sign fixtures with a test secret through the real verification code; cases: valid, bad signature, stale timestamp, duplicate event id (processed once), unknown event type (2xx, ignored), out-of-order events.
- **Schedules and time**: inject the clock; test boundaries (midnight in the business time zone, month end, DST transitions where the zone has DST); never run a test that depends on today's date.
- **Retries and timeouts**: a fake transport that fails N times then succeeds; assert attempt count, backoff called with jitter bounds (inject the random source), and that non-retryable errors are not retried.

## 4. External HTTP
- Mock at the network layer (MSW in JS, `respx`/`responses` in Python, `httptest.Server` in Go) so the real client code, headers, serialization and timeouts run.
- Fail on unhandled requests (MSW `onUnhandledRequest: 'error'`) so a new outbound call cannot hit the internet silently.
- Cover the unhappy paths per dependency: timeout, 429 with `Retry-After`, 5xx, malformed JSON, partial/empty list, auth expired (401 then refresh).
- Record/replay (VCR, Polly, cassettes): scrub `Authorization`, cookies, API keys and personal data before committing; give cassettes an owner and refresh them on a schedule, or they test a provider API that no longer exists.
- Provider SDKs: wrap them in your own small adapter and fake the adapter; do not mock SDK internals (`stripe.paymentIntents.create`) deep in business tests.

## 5. Component tests (Testing Library + Vitest)
- Query priority: `getByRole` (with `{ name }`), `getByLabelText`, `getByPlaceholderText`, `getByText`, `getByDisplayValue`; then `getByAltText`/`getByTitle`; `getByTestId` last. A component you cannot query by role or label usually has an accessibility bug: fix the markup, not the test.
- `getBy*` throws when absent (use for "must be there"); `queryBy*` returns null (use only for "must not be there"); `findBy*` waits (default 1000 ms) for async appearance. `expect(queryBy...).toBeNull()` beats `getBy` in a try/catch.
- Interact with `userEvent` (`const user = userEvent.setup()` before render, `await user.click(...)`) rather than `fireEvent`: it produces the real event sequence (focus, keydown, input, change).
- An `act(...)` warning means a state update happened after the test stopped waiting: await the UI change (`findBy*`), do not wrap things in `act` to silence it.
- jsdom has no layout, no real CSS, no `IntersectionObserver`/`ResizeObserver` by default, and partial focus behaviour. When the behaviour depends on any of these (sticky headers, virtualization, focus traps, popovers), use Vitest Browser Mode (stable since Vitest 4.0, runs in a real browser through a provider such as Playwright) or a Playwright component/e2e test.
- Server Components and server actions: test the data function and the action as plain async functions (auth, validation, writes); test the client component with props; leave the full composition to e2e.

## 6. Characterization tests before touching legacy code
1. Find the seams: the public function, HTTP endpoint or CLI the change will touch.
2. Capture current outputs for a set of realistic inputs (including odd ones) into approved files; commit them as the baseline even where the behaviour looks wrong, and mark suspected bugs in a list.
3. Refactor with the baseline green; change behaviour only in a separate commit that updates the approved outputs on purpose.
4. Inputs from production samples must be scrubbed of personal data before they enter the repo.

## 7. Symptom → first three checks (integration tier)
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Passes alone, fails in parallel | Shared DB/schema across workers | Fixed ids/emails in factories | Global singletons (cache, clock, env) |
| Data from a previous test visible | Code committed outside the test transaction | Truncate skipped a table | Background job from the previous test still running |
| Hangs at the end of the run | Open DB pool/server not closed in teardown | Pending timers or intervals | Worker waiting on an empty queue without a deadline |
| Real network call in CI logs | Missing unhandled-request error mode | Client created at import time before mocks install | SDK using its own HTTP agent the mock does not intercept |

## Sources
- Testing Library, About Queries (priority, getBy/queryBy/findBy): https://testing-library.com/docs/queries/about/
- Announcing Vitest 4 (Browser Mode stable): https://voidzero.dev/posts/announcing-vitest-4
- PostgreSQL docs, Template Databases: https://www.postgresql.org/docs/current/manage-ag-templatedbs.html
