# API sync jobs, browser automation and cloud schedules

> Read when: writing a job that pulls from or pushes to an HTTP API (sync, export, backup, report, bot), paginates, must survive crashes and rate limits, automates a website with Playwright, or runs on a schedule in the cloud (GitHub Actions cron, platform cron jobs) instead of a local machine. Verified: 2026-12-21 (GitHub Actions schedule docs incl. `timezone`; client defaults from library docs).

## 1. Pick the integration path
API with scoped token > official export/feed/webhook > headless browser > never: scraping behind a login against the site's terms. A browser flow is much slower, breaks on redesigns and trips bot detection; use it only for steps no API offers, and stop at CAPTCHAs instead of working around them.

## 2. HTTP client defaults that cause hangs
| Client | Default timeout | Set |
|---|---|---|
| Python `requests` | none (waits forever) | `timeout=(5, 30)` on every call (probe `http-call-without-timeout`) |
| Python `httpx` | 5 s | raise per call for slow endpoints: `httpx.Client(timeout=httpx.Timeout(30, connect=5))` |
| Node `fetch` (undici) | no overall deadline | `fetch(url, { signal: AbortSignal.timeout(30_000) })` |
| `curl` | none | `--connect-timeout 5 --max-time 60 --fail --retry 3` |
| PowerShell `Invoke-RestMethod` | no overall deadline (`-TimeoutSec` 0) | `-TimeoutSec 60` (see `powershell.md`) |
requests timeouts are per phase, not wall-clock: enforce a job deadline separately. Cap response size you read into memory; stream downloads to a temp file and rename when complete.

## 3. Retries, rate limits and concurrency
- Retry only: timeouts, connection resets, 429, 502, 503, 504; never 400/401/403/404/422. POST/PATCH only with an idempotency key the API honors.
- `Retry-After` is either seconds or an HTTP date: parse both, add jitter, cap the total wait; if the wait exceeds the job's deadline, stop and checkpoint.
- Exponential backoff with full jitter: `sleep = random(0, min(cap, base * 2**attempt))`; max attempts 4-6; one retry layer only (SDK or yours, not both).
- Read the provider's quota headers when present (names vary: `X-RateLimit-Remaining`/`-Reset`, `RateLimit-*`; GitHub's reset is epoch seconds) and slow down before hitting zero.
- Bound concurrency explicitly: `asyncio.Semaphore(n)` / `p-limit(n)` / `xargs -P n`; start small (4-8), measure 429 rate, raise. Unbounded `gather` over 10,000 URLs gets the token banned.
- Circuit-break: after N consecutive failures of the same kind, stop the run with a clear error instead of hammering.

## 4. Pagination and incremental sync without gaps or duplicates
- Prefer cursor/`next` links over `offset`: offset pages skip or repeat rows when data changes during the run. With offset, sort by a stable unique key.
- Loop until the API says there is no next page, not until a page is "short" (some APIs return short pages mid-stream).
- Checkpoint after every committed page: store `{cursor or last_seen_id, updated_at_high_water}` atomically (temp + rename, or a DB row). A crash resumes from the checkpoint instead of restarting or double-writing.
- Incremental: `updated_since = high_water - overlap` (overlap covers clock skew and late commits, e.g. a few minutes), then dedupe by primary key and keep the newest `updated_at`.
- Writes are upserts keyed by the source id (natural key), so replays are harmless. Deletions need a separate signal (tombstones, `deleted` events, or a periodic full reconcile).
- Record counts per run (fetched, inserted, updated, skipped) and fail the run when a count is impossible (zero rows from a source that always has data).

## 5. Webhooks instead of polling
Verify the signature over the raw body; answer 2xx fast and queue the work; dedupe by event id (providers redeliver); process out-of-order events by comparing versions/timestamps; keep a slow reconcile poll as a safety net for missed deliveries.

## 6. Credentials in automation
- Least scope and expiry: fine-grained tokens per job, service accounts over personal tokens, separate tokens for read and write jobs.
- OAuth refresh tokens may rotate on use: persist the new refresh token atomically before using the access token, or the next run is locked out.
- Inject from CI secrets/env; never print, never pass as CLI args (`ps` shows them), mask in logs; rotate after any log leak.

## 7. Data handling recipes
- `jq` with data as arguments, never string-built filters: `jq -r --arg id "$ID" '.items[] | select(.id == $id) | [.id, .name] | @tsv'`.
- Large JSON: NDJSON/JSON Lines streaming (`jq -c '.items[]'`, `ijson` in Python) instead of loading the whole document.
- CSV for Excel users with Arabic text: write UTF-8 with BOM (`encoding="utf-8-sig"` in Python) or Excel shows mojibake; use the `csv` module (quoting) not string joins; consider `;` delimiter for French-locale Excel.
- Dates: parse with zone (`datetime.fromisoformat`, aware datetimes), store UTC, render in `Africa/Algiers` for reports.

## 8. Playwright automation (non-test)
- Locators by role/label/text (`getByRole('button', { name: 'Export' })`), not CSS chains; Playwright auto-waits for actionability, so remove `waitForTimeout` sleeps and wait for a concrete state (`expect(locator).toBeVisible()`, `page.waitForResponse(...)`).
- Prefer the site's own JSON calls: watch `page.on('response')` or the Network panel, then call that endpoint with the same auth instead of clicking through tables.
- Auth reuse: `context.storageState({ path })` once, reuse for later runs; that file is a credential (cookies/tokens): keep it out of git and artifacts, encrypt or store as a secret, refresh when expired.
- Downloads: `const d = await page.waitForEvent('download')` registered before the click, then `d.saveAs(path)`.
- Debuggability: `trace: 'retain-on-failure'` (or `context.tracing.start/stop`) and a screenshot on every failure; upload them as CI artifacts.
- Politeness: one context, low concurrency, real waits between pages, identify via the site's API terms; a CAPTCHA or bot wall is a stop condition, not a puzzle.

## 9. Schedules in the cloud
GitHub Actions `schedule` facts (docs, 2026):
- Shortest interval: every 5 minutes. Runs can be delayed under load, especially at the start of every hour, and queued jobs can be dropped: avoid minute `0`, pick an odd minute (`17 * * * *`), and make the job tolerate a skipped run (catch up from the checkpoint).
- Runs only on the default branch, using its latest commit; UTC by default, or an IANA zone in a `timezone:` key in the same list item as `cron:` (`- cron: '30 6 * * *'` then `timezone: "Africa/Algiers"`). In zones with DST, a time skipped by the spring-forward change runs at the next valid time.
- Public repos: scheduled workflows are disabled after 60 days without repository activity; a commit that edits the cron by a user with write access re-enables it (that user becomes the actor). Add a monthly keep-alive only if policy allows; otherwise monitor for silence.
- No overlap: `concurrency: { group: nightly-sync, cancel-in-progress: false }`.
- Add `workflow_dispatch` so the job can be run by hand (phone-friendly from the GitHub app/web).
- Secrets via `secrets.*`; `permissions:` minimal (`contents: read` unless the job commits).
Platform cron jobs (Render, Fly, cloud schedulers) follow the same rules: idempotent job, checkpoint, lock, deadline shorter than the interval, logs and an alert.

## 10. Know when a job silently stopped
- Heartbeat at the end of a successful run (a "dead man's switch" URL ping or a row in a `job_runs` table); alert when the expected heartbeat is missing, not only when a run fails, because skipped/disabled schedules produce no failure.
- Summary line per run on stderr/log: start, end, duration, counts, checkpoint, exit code.
- Exit non-zero on partial failure so the platform marks the run red; keep failed item ids for a retry run.

## Symptom -> first three checks
| Symptom | Check |
|---|---|
| Job hangs forever | missing timeout (requests/fetch/curl); waiting on a lock; interactive prompt in CI |
| Duplicates after a crash | checkpoint written before the page was committed; inserts instead of upserts; offset paging |
| Rows missing in incremental sync | no overlap window; `updated_at` not indexed/updated by the source; deletes never synced |
| 429 storms / token banned | unbounded concurrency; ignoring `Retry-After`; two retry layers |
| Cron "never ran" on GitHub | not on default branch; repo inactive 60 days; delayed/dropped at :00 |
| Arabic garbled in Excel | CSV without BOM; wrong delimiter for the locale |

## Sources
- GitHub Docs, Events that trigger workflows (schedule): https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows (CC-BY-4.0; facts)
- Requests docs, timeouts: https://requests.readthedocs.io/en/latest/user/advanced/#timeouts (facts)
- HTTPX docs, timeouts: https://www.python-httpx.org/advanced/timeouts/ (facts)
- Playwright docs (auth, downloads, tracing): https://playwright.dev/docs/auth (Apache-2.0; ideas adapted)
