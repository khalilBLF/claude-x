# Rendering and crawl control

> Read when: choosing a rendering mode for indexable routes, debugging pages that Google renders differently than browsers, soft 404s in SPAs, robots.txt and meta robots precedence, faceted navigation and parameter explosions, pagination and infinite scroll, crawl budget, server log analysis, or turning a Search Console "not indexed" reason into a fix. Verified: 2026-12-19 against Google Search Central docs.

## 1. How Google processes a URL
Crawl (fetch HTML) -> render (headless Chromium, queued; can take longer than a few seconds) -> index. Pages returning 200 are queued for rendering whether or not they use JavaScript. Consequences:
- Links are discovered from `<a href>` elements only, in the HTML and the rendered DOM; `onClick` navigation, `<span>` links and `href="#"` hide pages.
- Resources blocked by `robots.txt` are not fetched for rendering: blocking `/api/` or `/_next/` can blank the rendered page.
- A `noindex` in the raw HTML can stop rendering; JavaScript that removes it later does nothing.
- Shadow DOM is flattened: only what appears in the rendered output is indexed.
- Googlebot caches aggressively and may ignore your cache headers: content-hash asset filenames.
- Other crawlers (Bing renders, many AI fetchers and social previews do not) see only the raw HTML: put title, meta, Open Graph and main text there.

## 2. Rendering mode per route
| Route type | Mode | Notes |
|---|---|---|
| Marketing, docs, blog, category pages | SSG / ISR (revalidate minutes-hours, or on-demand by tag) | best TTFB and crawl efficiency |
| Product detail with price/stock | ISR with on-demand revalidation on price/stock change, or SSR with CDN caching | stale price in HTML vs JSON-LD is a mismatch |
| Search results, user-specific pages | SSR + `noindex` for internal search; behind login: CSR | internal search pages are thin duplicates |
| App behind auth | CSR is fine | nothing to index |
Framework notes:
- Next.js App Router (streaming metadata since 15.2): when `generateMetadata` is slow, its tags stream after the initial UI instead of sitting in `<head>`. User agents matching `htmlLimitedBots` get a blocking render with tags in `<head>`. The default regex (read 2026-12-21) covers Bingbot, DuckDuckBot, Yandex, Baidu, Applebot, Google's `-Google`/`Google-` tools, social previewers (facebookexternalhit, Twitterbot, LinkedInBot, Slackbot, Discordbot, WhatsApp); Googlebot is deliberately absent because Next verified it reads streamed metadata. AI answer fetchers (`OAI-SearchBot`, `ChatGPT-User`, `Claude-SearchBot`, `Claude-User`, `PerplexityBot`) are not in it: if their citations matter, set `htmlLimitedBots` to the default pattern plus those names (the option replaces the list, it does not merge) and keep `generateMetadata` fast. Confirm with curl per user agent that title, canonical and robots sit in `<head>`.
- Nuxt: `useSeoMeta`/`useHead` in pages render server-side; `routeRules` for prerender/ISR/SWR per path.
- SvelteKit: `<svelte:head>` in `+page.svelte`, `export const prerender = true` for static routes; `error(404)` from `load` for real 404s.
- Astro: static by default; `output: 'server'` routes need explicit cache headers.
- Angular SSR: `Meta`/`Title` services during server render; hydration with event replay.
- Plain SPA (Vite + React) that must rank: prerender the indexable routes at build (static HTML per route) or move those routes to a framework; "dynamic rendering" (bot-only prerender) is a legacy workaround and risks serving different content.

## 3. Status codes and soft 404s
| Situation | Return |
|---|---|
| Item deleted for good | 410 (or 404) |
| Item temporarily unavailable but coming back (out of stock) | 200 with clear availability; keep it indexable if users search for it |
| URL moved | 301/308 to the final URL (one hop) |
| Login required | 401/403, or a redirect to login with `noindex` on the login page variants |
| Planned maintenance | 503 + `Retry-After`; short windows only |
| Empty listing/filter with zero results | 200 + `noindex`, or 404 if the combination is invalid |
SPAs: either route unknown paths to the server's 404 (Next `notFound()`, Kit `error(404)`, Nuxt `createError({ statusCode: 404 })`) or set `noindex` client-side as a last resort.

## 4. robots.txt, meta robots, X-Robots-Tag
- `robots.txt` = crawl permission. Meta robots / `X-Robots-Tag` = indexing and snippet directives, which Google can only see if it may crawl the URL. So: to deindex, allow crawling and serve `noindex`; once gone, you may disallow.
- Group matching: a crawler obeys the most specific `User-agent` group that names it and ignores `*`; rules inside a group are matched by longest path, and `Allow` wins ties.
- Wildcards `*` and end anchor `$` are supported by Google (`Disallow: /*?sessionid=`, `Disallow: /*.pdf$`).
- `X-Robots-Tag: noindex` for PDFs, images, JSON, feeds, staging hosts (set at the proxy for the whole host).
- `nofollow` on a link is a hint, not a crawl block. `nosnippet`, `max-snippet:N`, `data-nosnippet` (on an element) control snippets and AI feature inputs (`structured-data-and-ai-search.md`).
- Keep `robots.txt` small (Google reads only the first 500 KiB), served 200 as `text/plain`, at most a few redirect hops (Google follows at least 5, then treats it as 404). Error handling (Google docs, read 2026-12-21): 4xx except 429 = "no robots.txt", everything allowed; 5xx or 429 = Google stops crawling the site for the first 12 hours while retrying, then may use the last good copy for up to 30 days; DNS/network errors also stop crawling, usually without the cached fallback. So a WAF that 403s or rate-limits robots.txt for bots silently changes what is allowed. Google caches robots.txt up to 24 h.
- Precedence: the most specific (longest) matching path wins; on a tie, including wildcards, the least restrictive rule (Allow) wins.

## 5. Faceted navigation and parameters
Decide per facet, in a table the team owns:
| Facet | Example | Indexable? | Mechanism |
|---|---|---|---|
| Category + one high-demand attribute | `/shoes/women/` , `/shoes?brand=nike` | yes, if real search demand | static path, own title/H1/text, self-canonical, in sitemap |
| Multi-select, ranges, price | `?color=red&color=blue&price=10-50` | no | canonical to the base listing; links rendered as buttons or `rel=nofollow`; robots pattern on large sites |
| Sort, view, page size | `?sort=price` | no | canonical to unsorted; never linked crawlably |
| Tracking | `?utm_source=` `?fbclid=` | no | canonical strips them; consider stripping at the edge with a 301 |
Order parameters consistently (`?brand=x&color=y`, never both orders) so equal states have one URL.

## 6. Pagination and infinite scroll
- `?page=N` URLs, each self-canonical, linked with `<a href>` (next/previous and some numbered pages). Google does not use `rel=prev/next` for indexing; it does no harm for other engines.
- Title can carry "Page N"; keep unique content enough that page 2+ is not a duplicate of page 1.
- Infinite scroll: load pages from the same `?page=N` URLs and update the address with `history.replaceState` as the user scrolls past boundaries, so every chunk is reachable without JavaScript.
- "View all" page: canonical the parts to it only if it loads fast and is what you want ranked.

## 7. Crawl budget: when it matters and what to do
Matters for very large sites (on the order of 1M+ URLs changing weekly) or medium sites (10k+) changing daily. Levers, strongest first:
1. Stop generating junk URLs (facets, calendars, session ids, infinite parameter spaces).
2. Return fast 200s; fix 5xx and timeouts (Google slows crawling when the server struggles).
3. Remove redirect chains; link to final URLs internally.
4. Serve `304 Not Modified` for unchanged pages (`If-Modified-Since`/`ETag`).
5. Keep sitemaps to canonical URLs with honest `lastmod` so changed pages are found first.
Crawl rate cannot be raised by a setting; temporary overload relief is 503/429 for a short time.

## 8. Log analysis (the only ground truth for crawling)
```bash
# Googlebot hits by status and top paths (combined log format)
grep -E 'Googlebot' access.log | awk '{print $9}' | sort | uniq -c | sort -rn
grep -E 'Googlebot' access.log | awk '{print $7}' | sed 's/?.*//' | sort | uniq -c | sort -rn | head -30
# verify an IP really is Googlebot: reverse then forward lookup
host 66.249.66.1 && host crawl-66-249-66-1.googlebot.com
```
Look for: share of crawl on parameter URLs, 404/5xx rate, templates never crawled, AI bots volume (`OAI-SearchBot`, `GPTBot`, `ClaudeBot`, `Claude-SearchBot`, `PerplexityBot`) and whether your WAF blocks them.

## 9. Search Console "not indexed" reason -> first fix
| Reason | Usually means | First fix |
|---|---|---|
| Discovered - currently not indexed | Google knows the URL but has not crawled it (low priority or server capacity) | internal links from strong pages; fewer junk URLs |
| Crawled - currently not indexed | Crawled and judged not worth indexing (thin, duplicate, low value) | improve or merge content; remove from sitemap if not valuable |
| Duplicate without user-selected canonical | No canonical, Google picked another | add canonical; consolidate |
| Duplicate, Google chose different canonical than user | Your canonical contradicted by links/redirects/content | align signals or accept Google's choice |
| Alternate page with proper canonical | Working as intended (e.g. parameter URLs) | nothing |
| Soft 404 | 200 status on an error/empty page | 404/410, or real content |
| Page with redirect | Redirecting URLs in sitemap or links | link to final URLs; clean sitemap |
| Blocked by robots.txt / Excluded by noindex | Directives doing what you set | verify intent |
| Server error (5xx) | Timeouts or crashes under bot load | capacity, caching, error logs |

## 10. Pre-release SEO smoke (scriptable)
1. For each template URL: status 200, `<title>` non-empty and unique, one canonical equal to the expected absolute URL, no `noindex` unless intended, `<h1>` present, main text length above a floor.
2. A random nonexistent path returns 404.
3. `robots.txt` of the target environment matches expectations; staging host sends `X-Robots-Tag: noindex`.
4. Sitemap fetches, parses, and sampled entries pass step 1.
5. JSON-LD parses (`JSON.parse`) and has the expected `@type`s.
Write it as a Playwright or node test so it runs in CI against preview deployments.

## Sources
- https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics
- https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap
- https://developers.google.com/search/docs/crawling-indexing/site-move-with-url-changes
