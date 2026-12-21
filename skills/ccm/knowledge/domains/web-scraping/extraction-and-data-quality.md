# Extraction, normalization and data quality for scraped data

> Read when: writing selectors or parsers, extracting from embedded JSON or structured data, cleaning prices/dates/Arabic text, deduplicating pages and items, building incremental recrawls and change detection, or monitoring a scraper so site changes do not silently corrupt data. Verified: 2026-12-19 (PyPI metadata: selectolax 1.0.2 MIT, trafilatura 2.4.0 Apache-2.0, extruct 0.18.0, Protego 0.7.0; npm cheerio 1.2.0).

## 1. Where the data really is (check in this order)
| Source in the page | How to read it | Stability |
|---|---|---|
| XHR/fetch JSON the page calls | network panel; call the same URL with the same query | high (it is an API) |
| `<script type="application/ld+json">` (schema.org Product, Offer, Article, Event, JobPosting) | parse JSON; `extruct` also reads microdata, RDFa, OpenGraph | high (SEO depends on it) |
| Framework state: `__NEXT_DATA__` (Next.js pages router), `__NUXT__`/`__NUXT_DATA__`, `window.__INITIAL_STATE__`, inline `self.__next_f` chunks (App Router flight data, harder) | locate the script, parse JSON | medium-high |
| Semantic HTML: `itemprop`, `data-*`, `aria-label`, `<time datetime>`, `<meta>` | CSS selectors | medium |
| CSS classes and structure | CSS selectors anchored on nearby labels | low (redesigns, hashed class names) |
| Positional XPath (`/html/body/div[3]/...`) | never | breaks on any change |
Hashed utility classes (`css-1x2y3z`, Tailwind soup) change every deploy: anchor on text labels ("Prix", "السعر") or attributes instead.

## 2. Parsers
- selectolax 1.0 (Lexbor engine): very fast CSS selection, good default for volume.
- lxml / parsel: XPath when you need axes ("the td after the th containing 'Price'"): `//th[contains(., "Price")]/following-sibling::td[1]`.
- BeautifulSoup: forgiving and readable; slow; use with the `lxml` parser if at all.
- cheerio 1.2 (Node): jQuery-like API over parse5/htmlparser2; no JS execution.
- trafilatura 2.4: main-text extraction for articles (boilerplate removal, metadata); evaluate on your sites before trusting it.
- Regex on HTML: only for tiny, fixed fragments after parsing, never as the parser.

## 3. Normalization
- **Prices**: parse with the page locale: `1.234,56 €` (fr/de), `1,234.56` (en), `2 500,00 DA` / `2500 د.ج` (DZ). Remove narrow no-break spaces (U+202F) and no-break spaces (U+00A0) used as thousands separators. Store integer minor units plus ISO 4217 currency (see `../payments-commerce/MODULE.md`). Keep the raw string too.
- **Dates**: prefer machine-readable `datetime` attributes or JSON-LD ISO dates; otherwise parse with an explicit locale and time zone; store UTC plus the source's zone; relative dates ("il y a 3 heures", "منذ 3 ساعات") resolve against the fetch time.
- **Arabic text**: NFC; strip tatweel and optionally tashkeel for search keys only; convert Arabic-Indic digits (U+0660-0669) and Eastern Arabic-Indic (U+06F0-06F9) to ASCII for numeric fields; normalize alef/yeh/teh marbuta variants for matching keys (details in `../arabic-rtl-i18n/text-search-input.md`).
- **Whitespace and entities**: unescape HTML entities once; collapse whitespace; trim zero-width characters (U+200B-U+200F) except where they carry meaning in Persian/Arabic text.
- **URLs**: resolve relative links against the final URL after redirects (and `<base href>`), not the requested URL.

## 4. Validation and quality gates
- Schema per item type (Pydantic/Zod/JSON Schema): required fields, types, ranges (price > 0, rating 0-5), enums, URL format.
- Per-run metrics: pages fetched, items produced, items per page, field fill rate per field, validation failure rate, duplicate rate, HTTP status mix, challenge-page count.
- Gates: fail the run (and do not overwrite good data) when items drop > ~30% versus the trailing median, a required field's fill rate drops > ~10 points, or validation failures exceed a few percent. Thresholds depend on the site; start strict and loosen with evidence.
- Golden fixtures: save representative pages (list, detail, empty, out-of-stock, Arabic, error page) and assert parser output in CI. When a site changes, add the new page as a fixture before fixing the parser.

## 5. Deduplication and canonical identity
- Canonical URL: lowercase scheme/host, drop fragments, drop tracking params (`utm_*`, `gclid`, `fbclid`, session ids), sort remaining query params, normalize trailing slashes consistently, prefer `<link rel="canonical">` when it points to the same site. Scrapy's `w3lib.url.canonicalize_url` covers the mechanical part.
- Item identity: the site's own id (SKU, listing id in JSON) beats URL; fall back to canonical URL; content hash of normalized key fields catches the same item under several URLs.
- Near-duplicates (syndicated articles, mirrored listings): MinHash/SimHash on shingles of the main text; threshold tuned on a labelled sample.
- Upsert by identity with `first_seen`, `last_seen`, `last_changed`; never append blindly.

## 6. Incremental crawling and change detection
- Discover with sitemaps (`<lastmod>`) and feeds first; follow links only to fill gaps. Sitemap indexes can list millions of URLs: stream-parse them.
- Conditional requests: store `ETag` and `Last-Modified`, send `If-None-Match` / `If-Modified-Since`, count 304s as "unchanged" (cheap for both sides).
- Change detection on extracted fields, not raw HTML (ads, CSRF tokens and timestamps change every fetch): hash the normalized item.
- Adaptive recrawl: if unchanged, double the interval (cap, for example 30 days); if changed, halve it (floor, for example 1 day). Priority for pages users actually query.
- Tombstones: a 404/410 twice in a row (or removal from the sitemap) marks the item gone; keep history.
- Keep raw responses (WARC or compressed HTML with headers and fetch time) when terms allow: a parser fix becomes a re-parse, not a re-crawl.

## 7. Pipeline shape
`frontier -> fetch (politeness, cache) -> store raw -> parse -> validate -> normalize -> dedupe/upsert -> publish`, each stage idempotent and retryable on its own; failures land in a dead-letter table with the URL, stage and error. Fetching and parsing in separate processes lets you re-parse at full speed without touching the site.

## 8. Symptom -> first three checks
| Symptom | Check |
|---|---|
| Fill rate of one field fell to 0 | class names changed; field moved into JSON; A/B test variant |
| Items doubled overnight | tracking params in URLs; pagination variant URLs; id field changed format |
| Prices 100x off | decimal comma vs point; minor-unit conversion; currency missing |
| Arabic text unsearchable | presentation forms or tatweel; mixed digits; wrong charset |
| Changes never detected | hashing raw HTML; 304s mishandled as errors; recrawl interval too long |

## Sources
- RFC 9309 (crawl scope and robots): https://www.rfc-editor.org/rfc/rfc9309.html (facts)
- Scrapy settings: https://docs.scrapy.org/en/latest/topics/settings.html (facts)
