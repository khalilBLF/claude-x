# Playwright e2e (deep file)

Open when writing, stabilizing or debugging browser tests. Versions: Playwright Test 1.66 (verified 2026-12, npm 1.66.1 on 2026-12-17). Check the installed one: `npx playwright --version`. ULTRON's `flow.mjs` already drives headless Chromium for acceptance steps; write Playwright specs when the project owns an e2e suite or the journey needs code-level control.

## Setup facts
- Node 22, 24 or 26 (Node 20 no longer tested since 1.65). Docker images ship Node 26.
- Install only what CI needs: `npx playwright install chromium --with-deps`. In a cloud sandbox the browser download may be blocked by the proxy: report e2e NOT_RUN(unavailable), do not edit app code for it.
- `webServer` in config starts the app; since 1.66 `testProject.webServer` can start servers only for selected projects. Set `reuseExistingServer: !process.env.CI`.
- Test locks (1.63+, configurable in `test.describe.configure()` since 1.64) stop named tests from running concurrently across files; use them for tests that share one external resource instead of forcing `workers: 1`.

## Locators (priority order)
1. `page.getByRole('button', { name: 'Pay' })` - matches what users and screen readers see.
2. `getByLabel`, `getByPlaceholder`, `getByText` for form fields and copy.
3. `getByTestId` when no accessible name is stable (icons, canvas, repeated rows).
4. CSS/XPath only as a last resort; never Tailwind/generated class names.
Narrow with chaining and `filter`: `page.getByRole('row').filter({ hasText: 'INV-12' }).getByRole('button', { name: 'Refund' })`.
Recent changes: `locator.visible()` (1.63) replaces the `:visible` pseudo-class; `locator.within()` and `page.getByRef()` (1.64); `locateOnlyVisible` (1.66) makes `first()/last()/nth()` count only visible matches. Since 1.65 actions wait until the element is not `inert`, and text not rendered by the browser no longer contributes to accessible names, which can change `getByRole` results after an upgrade.
RTL/Arabic: role and label locators work unchanged; assert `dir="rtl"` on `html` and use `check rtl` in `flow.mjs`; never locate by left/right position.

## Assertions
- Web-first, auto-retrying: `await expect(locator).toBeVisible()`, `toHaveText`, `toHaveURL`, `toHaveCount`. Never `expect(await locator.isVisible()).toBe(true)` (no retry, flaky).
- `expect.soft()` to collect several checks in one journey; `expect.poll(fn)` for non-DOM state (API, DB).
- Aria snapshots (`toMatchAriaSnapshot`) assert structure without pixels; 1.66 adds `[required]` and `<option>` names from `label`, so regenerate and review after upgrading.
- Visual: `toHaveScreenshot()` only with fixed viewport, fonts and disabled animations; ULTRON's `visual.mjs` keeps baselines in `ultron-visual/`.
- Every Playwright call is awaited; enable `@typescript-eslint/no-floating-promises`.

## Isolation and auth
- Each test gets a fresh browser context. Log in once in a setup project, save `storageState` to a file, and depend on it from other projects; do not log in through the UI in every test.
- One user per worker when tests mutate account state (`test.info().parallelIndex` to pick the account).
- Create data through the API or DB in fixtures, not by clicking through the UI; clean up in fixture teardown.
- Third-party services (payments, maps, OAuth, analytics): stub with `page.route()`; never drive a real gateway.
```ts
test.beforeEach(async ({ page }) => {
  await page.route('**/api.payment-provider.example/**', (r) =>
    r.fulfill({ status: 200, json: { status: 'succeeded', id: 'pi_test_1' } }));
});
```

## Debugging a red e2e
1. `npx playwright test path/spec.ts:42 --trace on` then `npx playwright show-trace test-results/.../trace.zip` (DOM snapshots, network, console per step). In CI keep `trace: 'on-first-retry'` or `retain-on-failure`, not `on`.
2. `--debug` opens the inspector (needs a display: NOT_RUN in a headless sandbox; use traces).
3. Read console errors and failed requests in the trace before touching selectors: most "selector" failures are app errors or a slow API.
4. `--last-failed` re-runs only failures; `--repeat-each=20 --fail-on-flaky-tests` proves a fix.
5. `--shuffle [seed]` (1.64+) exposes order dependence; the seed is printed so the order can be replayed.

## CI
- `--forbid-only` always in CI. `retries` 1-2 in CI only; report flaky tests (do not hide them). 1.66 `retryStrategy: 'deferred'` runs retries in parallel at the end; retries can be limited to matching error messages.
- Shard: `--shard=1/4`; merge blob reports. 1.65: sharded runs fail when no tests match across all shards.
- `--only-changed=origin/main` for fast PR feedback; full suite on main.
- Artifacts: HTML report, traces and screenshots on failure; never upload `storageState` files (they hold session cookies).

## Playwright test agents (AI)
`npx playwright init-agents --loop=claude` writes planner, generator and healer agent definitions into `.claude/agents/` (`--loop=vscode` for VS Code; check `npx playwright init-agents --help`). Planner writes Markdown plans in `specs/`, generator writes tests in `tests/` from `tests/seed.spec.ts`, healer re-runs failing tests and patches them. Treat healer output like any AI diff: it may relax an assertion or skip a test when the feature itself is broken. Review with `../code-review/ai-generated-code.md`; a healed test that now passes against a broken feature is a FAIL.

## Anti-patterns
- `page.waitForTimeout(ms)` as synchronization.
- Asserting on implementation (Redux store, CSS classes, function names).
- One mega-test for the whole app; split per journey with API-created preconditions.
- Testing against a shared staging DB other people use.
- Installing all browsers in CI when the matrix only uses Chromium.

## Sources
- https://playwright.dev/docs/release-notes
- https://playwright.dev/docs/best-practices
- https://playwright.dev/docs/test-cli
- https://playwright.dev/docs/test-agents
- https://dev.classmethod.jp/en/articles/claude-code-playwright-test-agents/ (init-agents `--loop=claude` writes `.claude/agents/`)
