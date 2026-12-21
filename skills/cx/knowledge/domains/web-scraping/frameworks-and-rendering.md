# Scraping frameworks, rendering and crawler architecture

> Read when: choosing or configuring Scrapy, Crawlee, a hand-written httpx/undici crawler or Playwright for reading pages; designing a frontier, per-host scheduling, persistence and deployment of a crawler; or cleaning evasion features out of an existing scraper. Verified: 2026-12-19 (Scrapy settings and AutoThrottle docs; Crawlee 4.0.2 type definitions from npm; Protego 0.7.0; PyPI/npm versions: Scrapy 2.20.0, httpx 0.29.0, selectolax 1.0.2, Playwright 1.66.1, Crawlee 4.0.2).

## 1. Choosing
| Situation | Pick |
|---|---|
| One site, < ~100 pages, one-off | httpx/requests (Python) or `fetch`/undici (Node) + parser, with the polite fetcher from MODULE |
| Many pages or sites, Python | Scrapy |
| Many pages, Node/TypeScript | Crawlee (`CheerioCrawler` / `HttpCrawler`; browser crawlers only when required) |
| Data only after JS runs and no JSON endpoint exists | Playwright (or Crawlee `PlaywrightCrawler`) with resources blocked |
| Whole-site archive | a crawler writing WARC (Scrapy + WARC middleware, or dedicated archivers) |

## 2. Scrapy (2.20)
Facts from the settings docs: `ROBOTSTXT_OBEY` is `True` in projects made by `startproject` (the library fallback is `False` "for historical reasons", so spiders run outside a project or via `CrawlerProcess` with bare settings do not obey robots unless you set it). The template sets `CONCURRENT_REQUESTS_PER_DOMAIN = 1` and `DOWNLOAD_DELAY = 1` (fallbacks 8 and 0); `DOWNLOAD_DELAY_JITTER` (default 0.5, added in 2.19) randomizes the delay; `CONCURRENT_REQUESTS` is 16 overall; `DOWNLOAD_TIMEOUT` 180 s; robots parser is Protego.
- AutoThrottle (`AUTOTHROTTLE_ENABLED`, off by default): start delay 5 s, max 60 s, target concurrency 1.0 per site; `DOWNLOAD_DELAY` is its floor and non-200 responses can only increase the delay.
- Always set `USER_AGENT` to your bot name and contact; the default identifies Scrapy without a contact.
- Development: `HTTPCACHE_ENABLED = True` (cache on disk), `scrapy shell URL` to try selectors, `scrapy parse --spider=x URL` to test a callback, spider contracts + `scrapy check`.
- Output with feeds: `scrapy crawl products -O items.jsonl`; item pipelines for validation (drop invalid items with a counted reason) and upserts.
- `CLOSESPIDER_ERRORCOUNT`, `CLOSESPIDER_PAGECOUNT`, `CLOSESPIDER_TIMEOUT` as circuit breakers.
- Job persistence: `-s JOBDIR=state/products` lets a stopped crawl resume with its queue and seen-set.
- Remove from inherited projects: proxy-rotation and UA-rotation middlewares, CAPTCHA services, "stealth" download handlers or impersonation handlers.

## 3. Crawlee (4.0, Node/TypeScript)
Defaults that matter (from the 4.0.2 type definitions):
- `respectRobotsTxtFile` is opt-in. Set `respectRobotsTxtFile: { userAgent: 'AcmeBot' }`; with `true` alone it checks rules for `*`, not your bot's group.
- `sameDomainDelaySecs` defaults to 0: set it (for example 1-2) together with a low `maxConcurrency` and `maxRequestsPerMinute`.
- Browser crawlers use generated browser fingerprints by default (`browserPoolOptions.useFingerprints`, default `true`): set it to `false`, keep a stable honest user-agent, and do not configure proxy rotation to get past blocks.
- `retryOnBlocked: true` makes the crawler try to bypass detected bot protection (Cloudflare, AWS WAF challenges and others): never enable it. `blockedStatusCodes` (default 401, 403, 429) should end in a stop for that host, not a session swap.
- Use `maxRequestsPerCrawl` as a safety cap in development; `RequestQueue` persists the frontier so runs resume.
```ts
import { CheerioCrawler } from 'crawlee';
const crawler = new CheerioCrawler({
  respectRobotsTxtFile: { userAgent: 'AcmeBot' },
  maxConcurrency: 2, maxRequestsPerMinute: 60, sameDomainDelaySecs: 1,
  additionalMimeTypes: ['application/json'],
  async requestHandler({ $, request, enqueueLinks, pushData }) {
    await pushData({ url: request.loadedUrl, title: $('h1').first().text().trim() });
    await enqueueLinks({ globs: ['https://site.example/products/**'] });   // scope tightly
  },
});
```
(Set the crawler's HTTP user-agent header to the same bot name in its request options.)

## 4. Hand-written async crawler
- Python: one `httpx.AsyncClient` with `httpx.Limits(max_connections=..., max_keepalive_connections=...)`, explicit timeouts, and a per-host `asyncio.Semaphore(1)` plus a per-host "next allowed time". Never `asyncio.gather(*[fetch(u) for u in urls])` over thousands of URLs.
- Node: undici `Agent` with `connections` per origin, `p-limit`/`p-queue` per host, `AbortSignal.timeout(...)` on each request.
- Frontier: per-host FIFO queues, a global scheduler that picks the host whose politeness timer expired, priorities (sitemap-fresh pages first), persisted in Postgres/Redis/SQLite; seen-set by canonical URL (a Bloom filter in front of the DB at tens of millions).
- Scope rules: allowed hosts, path prefixes, max depth, URL pattern denylist (calendars, faceted filters, sort orders, session ids), max pages per host per run.

## 5. Playwright for reading pages (not for evading)
- First check the network: `page.on('response', r => ...)` or `page.waitForResponse(url => url.includes('/api/products'))` to capture the JSON the page loads, then call that endpoint directly next time.
- Block heavy resources: `await page.route('**/*', r => ['image', 'media', 'font'].includes(r.request().resourceType()) ? r.abort() : r.continue())`.
- Wait for state, not time: `await expect(locator).toBeVisible()` / `locator.waitFor()`; no `waitForTimeout` sleeps.
- Open shadow roots are pierced by Playwright CSS locators; closed ones are not readable, which is a signal to look for the API instead.
- One browser, few contexts, close pages; recycle the browser periodically; run in a container without host credentials.
- No stealth plugins, no fingerprint spoofing, no automation-flag patching. A challenge page means stop (see `crawl-politeness-and-law.md`).

## 6. Deployment and operations
- Schedule with a job runner (cron/systemd timer, CI schedule, Kubernetes CronJob, a workflow engine) with no overlapping runs for the same target (`../scripting-automation/MODULE.md`).
- Stable egress IP and UA; publish the bot page at the UA URL with contact, purpose and IPs.
- Metrics per host: requests/min, status mix, 304 ratio, challenge pages, median latency, items/page, fill rates; alerts on block signals and on silence.
- Logs keep URL, status, bytes, duration, cache hit, robots decision; not cookies or auth headers.
- Storage: raw (WARC or zstd HTML + headers) in object storage partitioned by host/date; parsed items in a DB with upserts; retention matching your data-protection plan.

## 7. Symptom -> first three checks
| Symptom | Check |
|---|---|
| Scrapy ignores robots in a script | `CrawlerProcess` with bare settings (fallback `ROBOTSTXT_OBEY=False`); project settings not loaded |
| Crawlee crawls disallowed paths | `respectRobotsTxtFile` not set; checked as `*` instead of your UA |
| Crawl much slower than expected | per-domain concurrency 1 + delay (intended); AutoThrottle raising delay after errors; robots Crawl-delay |
| Memory grows in browser crawls | pages/contexts not closed; images not blocked; browser never recycled |
| Crawl restarts from zero after a crash | no `JOBDIR`/persistent `RequestQueue`; seen-set in memory only |

## Sources
- Scrapy settings: https://docs.scrapy.org/en/latest/topics/settings.html (facts)
- Scrapy AutoThrottle: https://docs.scrapy.org/en/latest/topics/autothrottle.html (facts)
- RFC 9309: https://www.rfc-editor.org/rfc/rfc9309.html (facts)
