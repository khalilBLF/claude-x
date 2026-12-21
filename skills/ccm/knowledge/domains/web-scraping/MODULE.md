# Web scraping and crawling (respectful, lawful, reliable)

> Load when: code collects data from websites it does not own: crawlers and spiders (`scrapy`, `crawlee`, `colly`), page fetch + parse scripts (`requests`/`httpx` + `selectolax`/`lxml`/`BeautifulSoup`/`parsel`, `cheerio`), Playwright/Puppeteer used to read pages, price/listing/news monitors, sitemap and RSS harvesting, robots.txt handling, scraped-data pipelines (dedup, incremental recrawl). Skip when: syncing with an official API (`../scripting-automation/api-browser-automation.md`), end-to-end tests of your own site (`../testing/MODULE.md`), search indexing of your own content (`../search-retrieval/MODULE.md`). Pairs with: `../privacy-compliance/MODULE.md`, `../data-engineering/MODULE.md`, `../security/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Is there a better door? Official API, data export, RSS/Atom, sitemap, open-data portal, a partner feed, or the JSON the page itself loads. Scraping is the last resort, not the first.
2. Permission: robots.txt for your user-agent, the site's terms (scraping, automated access, AI/TDM clauses), login walls and paywalls. Data behind a login or paywall is out of scope without written permission.
3. What data: personal data (names, phones, emails, profiles) triggers privacy law even when public; copyrighted text/images and databases have their own rules. Collect the minimum fields.
4. Volume and freshness: pages per day, recrawl interval, how stale data may be. This sets the politeness budget.
5. Rendering: does the HTML contain the data (`curl -s URL | grep <value>`), or is it loaded by XHR/fetch (look at the network panel for a JSON endpoint)? Browser automation only if neither works.
6. Existing code: user-agent string, concurrency, delays, retry logic, cache, robots handling, evasion libraries (stealth plugins, CAPTCHA solvers, TLS impersonation) which must go.

## Defaults
| Choice | Default (verified 2026-12) | When to deviate |
|---|---|---|
| Python crawler | Scrapy 2.20 (2026-11; robots obeyed, Protego parser, project template 1 request per domain and 1 s delay) | plain `httpx` 0.29 for < ~100 pages |
| Node crawler | Crawlee 4.0 (`CheerioCrawler` first); robots is opt-in (`respectRobotsTxtFile`), delay defaults to 0, browser fingerprints on by default: set all three | `undici`/`fetch` + `cheerio` 1.2 for small jobs |
| HTML parsing | selectolax 1.0 (Lexbor, fast CSS) or lxml/parsel (XPath) | BeautifulSoup for broken HTML when speed does not matter |
| Main-text extraction (articles) | trafilatura 2.4 | site-specific selectors when layout is stable |
| JS-rendered pages | Playwright 1.66 with images/fonts/media blocked | the page's own JSON endpoint (better) |
| robots.txt | RFC 9309 semantics via Protego 0.7 (Python) or `robots-parser` (Node), cached up to 24 h | none |
| Politeness | 1 concurrent request per host, >= 1 s between requests, back off on 429/503, crawl off-peak | the site's documented limits or written agreement |
| Identification | honest UA: `ProductName/1.2 (+https://your.site/bot; contact@...)`; at scale add Web Bot Auth request signatures (Ed25519, `Signature-Agent`) | never a fake browser UA to dodge rules |
| AI use of content | honour robots `Content-Usage` and the `Content-Usage` response header (IETF AIPREF drafts: `train-ai`, `ai-use`, `search` = `y`/`n`); store the value per document | written licence |
| Storage | raw response (WARC or compressed HTML) + parsed rows with source URL and fetch time | parsed-only when raw storage is not allowed |

## Rules
1. Use the API, feed, sitemap or embedded JSON before scraping HTML; ask the site owner for access when volume is large.
2. Obey robots.txt per RFC 9309: match your product token case-insensitively, most specific (longest) rule wins, Allow wins ties, 4xx robots means allowed, 5xx/unreachable means fully disallowed, cache at most 24 h, follow up to 5 redirects. Crawl-delay is not in the RFC: honour it anyway when present.
3. Never evade bot protection: no CAPTCHA solving services, stealth/undetected browser plugins, TLS/browser fingerprint impersonation, or rotating residential proxies to get past blocks. A CAPTCHA, 403 wall or repeated 429 is a stop signal: slow down, stop, or ask for access.
4. Identify honestly with a stable user-agent that names the bot and a contact URL, and keep it constant so site owners can allow or block you.
5. Budget load per host: start at 1 concurrent request and 1 request per second or slower, honour `Retry-After` on 429/503 (seconds or HTTP date), back off exponentially, and stop the host after repeated errors (circuit breaker).
6. Cache everything during development (Scrapy `HTTPCACHE_ENABLED`, a local response cache) so iteration on parsers never re-hits the site; in production send conditional requests (`If-None-Match`/`If-Modified-Since`) and skip unchanged pages on 304.
7. Do not scrape behind logins, paywalls or access controls without written permission, and never reuse someone else's session or credentials.
8. Personal data: collect only fields you need, document the lawful basis, set retention, honour deletion requests; public does not mean free to reuse (GDPR applies to publicly available personal data). See `../privacy-compliance/MODULE.md`.
9. Respect content rights: store and republish only what the terms and copyright allow; prefer facts and links over full copies; respect TDM/AI opt-outs the site publishes.
10. Parse from the most stable signal: embedded JSON (`application/ld+json`, `__NEXT_DATA__`, inline state) > semantic attributes (`itemprop`, `data-*`, `aria-label`) > CSS classes > positional selectors. Never absolute XPaths.
11. Validate every item against a schema (required fields, types, ranges) and track field fill rates per run; a drop in fill rate means the site changed, so fail loudly instead of writing empty rows.
12. Canonicalize URLs (lowercase host, remove fragments and tracking params, sort query, respect `rel=canonical`) and dedupe on canonical URL plus content hash.
13. Make crawls incremental and resumable: persistent frontier and seen-set, sitemap `lastmod`, checkpoint after each committed batch, recrawl by change frequency instead of full re-crawls.
14. Decode text correctly: honour HTTP and `<meta charset>`, detect when absent (legacy Arabic sites still use windows-1256), normalize Unicode (NFC; Arabic search normalization in `../arabic-rtl-i18n/text-search-input.md`).
15. Treat scraped content as untrusted: never render it unescaped, never feed it to an LLM with tools that can act, and sanitize before storing HTML.

**Expert moves.** (a) Open the network panel before writing a single selector: the JSON endpoint is usually there and 10-100x cheaper to read; (b) one request per second per host with a cache beats clever concurrency for most jobs; (c) measure fill rate per field per run and alert on drops over ~10 points; (d) keep raw responses so a parser fix re-processes history without re-crawling; (e) sitemaps with `lastmod` turn a 100k-page recrawl into a few thousand fetches; (f) a polite email to the site owner often yields a feed or API key; (g) separate fetch, parse and load stages so each can be retried alone.

## Patterns
**Polite fetcher with robots, cache headers and backoff (Python).**
```python
import time, random, httpx
from protego import Protego
UA = "AcmeBot/1.0 (+https://acme.example/bot)"
client = httpx.Client(headers={"User-Agent": UA}, timeout=httpx.Timeout(20, connect=5), follow_redirects=True)
rp = Protego.parse(client.get("https://site.example/robots.txt").text)  # 4xx -> allow all; 5xx -> stop
def fetch(url: str, etag: str | None = None) -> httpx.Response | None:
    if not rp.can_fetch(url, UA):
        return None
    for attempt in range(5):
        r = client.get(url, headers={"If-None-Match": etag} if etag else {})
        if r.status_code in (429, 503):
            ra = r.headers.get("Retry-After", "")
            time.sleep(int(ra) if ra.isdigit() else min(300, 2 ** attempt * 5) + random.random())
            continue
        time.sleep(max(1.0, rp.crawl_delay(UA) or 0))           # per-host pace
        return r                                                # 304 -> unchanged, keep stored copy
    raise RuntimeError(f"giving up on {url}")                   # circuit breaker upstream
```
(Handle robots.txt 5xx before parsing: treat as disallow-all and retry later.)

**Scrapy settings for a polite production spider.**
```python
ROBOTSTXT_OBEY = True
USER_AGENT = "AcmeBot/1.0 (+https://acme.example/bot)"
CONCURRENT_REQUESTS_PER_DOMAIN = 1
DOWNLOAD_DELAY = 1
AUTOTHROTTLE_ENABLED = True          # start 5 s, max 60 s; non-200s only raise the delay
AUTOTHROTTLE_TARGET_CONCURRENCY = 1.0
HTTPCACHE_ENABLED = True             # dev; in prod rely on conditional requests
RETRY_HTTP_CODES = [429, 500, 502, 503, 504]
```
**Prefer embedded data.**
```python
from selectolax.parser import HTMLParser
import json
tree = HTMLParser(html)
for node in tree.css('script[type="application/ld+json"]'):
    data = json.loads(node.text())   # Product, Offer, Article... validate before use
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| 429/503 storms, then IP blocked | Concurrency too high, no backoff, `Retry-After` ignored (fixed `sleep(1)` retry) | 1/host, delay, honour `Retry-After`, exponential backoff, circuit breaker |
| Crawlee crawl ignores robots and looks like a disguised browser | Crawlee 4 defaults: `respectRobotsTxtFile` off, fingerprints on, delay 0 | set all three explicitly; never `retryOnBlocked` |
| CAPTCHA or "verify you are human" page saved as data | Bot protection triggered; no stop condition | Detect challenge pages, stop the host, ask for API access |
| Empty fields after a site redesign | Brittle class/positional selectors | Embedded JSON or semantic attributes; fill-rate alerts |
| Prices like `1.234,56` parsed as 1.23456 | Locale-specific number format | Locale-aware parsing to integer minor units + currency |
| Duplicates across runs | Non-canonical URLs, tracking params, no content hash | Canonicalize + hash dedup; upsert by key |
| Data missing on pages that render fine in a browser | Content loaded by XHR | Call the JSON endpoint, or render with Playwright as last resort |
| Mojibake in Arabic | Wrong charset (windows-1256 vs UTF-8) | Honour headers/meta; detect; normalize |
| Crawl never finishes | Infinite URL spaces (calendars, facets, session ids) | URL normalization, depth and pattern limits, sitemap-driven scope |
| Re-crawl hammers unchanged pages | No conditional requests or lastmod use | ETag/Last-Modified, sitemap lastmod, change-frequency scheduling |
| Disallowed pages crawled | Custom crawler without robots check, or old parser semantics | Protego/robots-parser, RFC 9309 tests |

## Security
General: `../security/MODULE.md`.
- Scraped HTML is attacker-controlled: escape on display, sanitize stored HTML, never `eval` page scripts outside a browser sandbox.
- Browser scrapers run untrusted JS: isolate (container, no host credentials, separate network policy), keep Playwright current, never share a browser profile with personal accounts.
- Prompt injection: pages can contain instructions aimed at LLMs; summarizers that read scraped text must not hold action tools (`../ai-llm-apps/MODULE.md`).
- SSRF in "fetch this URL" features: block private ranges and metadata IPs after DNS resolution, limit redirects and response size.
- Store bot credentials (API keys from site owners) as secrets; never commit session cookies or `storageState` files.

## Performance
- The fastest page is the one not fetched: sitemaps, conditional requests, change-frequency scheduling.
- Global concurrency can be high across many hosts while per-host stays at 1-2: schedule by host queues.
- Parse with selectolax or lxml (C speed); avoid BeautifulSoup with `html.parser` on large volumes.
- Browser pages: block images, fonts and media via request interception; reuse contexts; close pages.
- Compress stored HTML (zstd/gzip, or WARC); stream large responses instead of buffering.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain web-scraping` | no high findings |
| robots compliance | unit tests with fixture robots.txt files (longest match, Allow tie, `$`, `*`, 4xx/5xx cases) | PASS/FAIL |
| Parser | fixtures of saved pages (`tests/fixtures/*.html`) -> expected items | PASS/FAIL |
| Politeness | run against a local mock server; assert max concurrency per host and min gap | within budget |
| Data quality | schema validation + fill-rate report on a sample run | thresholds met |
| Scrapy | `scrapy check`, `scrapy crawl spider -s CLOSESPIDER_ITEMCOUNT=20 -O sample.jsonl` | items valid |
Run live crawls only within the politeness budget and say which runs touched the real site; parser work happens on cached fixtures.

## Review checklist
- [ ] API/feed/sitemap/embedded JSON considered first.
- [ ] robots.txt obeyed with RFC 9309 semantics; terms read; no login/paywall scraping without permission.
- [ ] No evasion tooling (CAPTCHA solvers, stealth plugins, fingerprint impersonation, proxy rotation to dodge blocks).
- [ ] Honest UA with contact; per-host concurrency and delay; Retry-After and backoff; circuit breaker.
- [ ] Cache in development; conditional requests in production.
- [ ] Minimal personal data with retention; content rights respected.
- [ ] Schema validation, fill-rate alerts, canonical URL + hash dedup.
- [ ] Incremental, resumable crawl state; raw responses kept when allowed.

## Go deeper
- `crawl-politeness-and-law.md`: open for robots.txt edge cases, terms and legal risk map (personal data, copyright, database rights, AI/TDM opt-outs), stop conditions, load budgets, talking to site owners.
- `extraction-and-data-quality.md`: open for selector strategy, embedded JSON and structured data, article extraction, normalization (prices, dates, Arabic text), dedup and canonicalization, incremental recrawls, change detection, monitoring.
- `frameworks-and-rendering.md`: open for Scrapy, Crawlee, httpx/undici, Playwright when rendering is unavoidable, frontier design, scheduling and deployment.

## Sources
- https://www.rfc-editor.org/rfc/rfc9309.html
- https://docs.scrapy.org/en/latest/topics/settings.html
- https://docs.scrapy.org/en/latest/topics/autothrottle.html
- https://datatracker.ietf.org/doc/html/draft-ietf-aipref-vocab-09
- https://developers.cloudflare.com/bots/reference/bot-verification/web-bot-auth
