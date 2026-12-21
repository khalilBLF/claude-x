# Technical SEO

> Load when: pages must be found in Google, Bing or AI answer engines: crawling, indexing, `robots.txt`, `X-Robots-Tag`, canonical, `hreflang` (`ar-DZ`, `fr-DZ`), sitemaps, JSON-LD, rendering mode for indexable pages, Next `generateMetadata`/`sitemap.ts`, Search Console, Core Web Vitals as ranking input, AI Overviews / ChatGPT search / Claude visibility, URL or domain migrations. Skip when: keyword research and copywriting (marketing), speed work itself (`../performance/MODULE.md`), locale routing internals (`../arabic-rtl-i18n/locale-routing-and-translation.md`). Verified: 2026-12-21.

## Inspect first
1. What a crawler gets without JavaScript: `curl -sL -A "Googlebot/2.1" URL | grep -iE '<title|rel="canonical"|name="robots"|hreflang|ld\+json|<h1'`. Main content and links missing from that HTML = rendering problem.
2. Status and redirects: `curl -sIL URL` (chains, 302 where 301 is meant, 200 on a "not found" page). Request a nonsense path: it must return 404, not 200.
3. `curl -s https://host/robots.txt`: blocked JS/CSS/API used for rendering, a staging `Disallow: /` shipped to production, `Sitemap:` lines.
4. Search Console Page indexing report (not-indexed reasons by count) and URL Inspection (rendered HTML, Google-selected canonical). No access: NOT_RUN, use curl + a local crawl.
5. URL inventory: templates x parameters (filters, sort, page, tracking). Count possible URLs per template; facets multiply into millions.
6. Framework SEO surface: Next `generateMetadata`, `app/sitemap.ts`, `app/robots.ts`; Nuxt `useSeoMeta`; SvelteKit `<svelte:head>`; Astro `@astrojs/sitemap`.
7. JSON-LD on each template: types used, whether values match visible content, `@id` graph.
8. Server logs: Googlebot and AI bot hits per template and status (verify Googlebot by reverse DNS).

## Defaults
| Choice | Default | Deviate when |
|---|---|---|
| Rendering of indexable pages | SSG or ISR; SSR for fresh or per-request content | CSR only behind login; "dynamic rendering" for bots is a workaround, not a design |
| Canonical | Absolute, self-referencing, one per page, in initial HTML | Duplicates (print, sort, tracking params) point to the main URL |
| Status codes | 200 / 301 or 308 / 404 or 410 / 503 + `Retry-After` for maintenance | never 200 for missing pages, never 404 for outages |
| hreflang | One method (HTML `link` or sitemap `xhtml:link`), reciprocal, self-included, plus `x-default` | HTTP `Link` header for PDFs |
| Sitemaps | Generated from the database: canonical 200 URLs only, accurate `lastmod`, split at 50,000 URLs or 50 MB uncompressed, sitemap index | Google ignores `priority` and `changefreq`: omit them |
| Structured data | JSON-LD `@graph` with `@id`s, only types in Google's current gallery (Article, Breadcrumb, Product, Organization, LocalBusiness, Event, JobPosting, Video...) | FAQ rich results stopped showing on 2026-05-07; HowTo and Sitelinks Search Box are gone too |
| Typed JSON-LD | `schema-dts` 2.1 types (verified 2026-12) | - |
| AI answer engines | Allow search/answer bots (`OAI-SearchBot`, `Claude-SearchBot`, `Claude-User`, Googlebot); decide training bots (`GPTBot`, `ClaudeBot`, `Google-Extended`) separately | Legal or licensing policy says block all |
| Google AI Overviews / AI Mode | No special file or markup; controlled by the Search Console generative-AI setting, `nosnippet`, `max-snippet`, `data-nosnippet` | `llms.txt` is ignored by Google Search |
| Bing, Yandex, Naver, Seznam freshness | IndexNow ping on publish/update/delete | Google does not use IndexNow; rely on sitemaps |

## Rules
1. Everything a search engine must see is in the first HTML response: `<title>`, meta description, canonical, robots, hreflang, main content, and internal links as `<a href>`. Google renders JavaScript later in a queue, and other crawlers and AI fetchers often do not render at all.
2. Never ship `noindex` in the initial HTML expecting JavaScript to remove it: Google may skip rendering a `noindex` page entirely.
3. Return real status codes. SPA routes for missing content must produce a server 404 (`notFound()`, `error(404)`) or at least `noindex`; a 200 "not found" page is a soft 404 and wastes crawl.
4. `robots.txt` controls crawling, not indexing: a disallowed URL can still be indexed from links. To remove a page, allow crawling and serve `noindex` (or 404/410). Never block JS/CSS/APIs the page needs to render.
5. One absolute canonical per page, and every signal agrees with it: internal links, sitemap, hreflang, redirects, structured data `url`. Canonical is a hint; conflicting signals make Google pick its own.
6. A JavaScript-set canonical must equal the HTML one. Build canonicals from a configured base URL, never from the request `Host` header (host header injection rewrites them).
7. Decide which parameter combinations deserve to rank; the rest get canonical to the parent listing, are not linked with crawlable `<a>` in combinatorial menus, and on very large sites are kept out of the crawl with `robots.txt` patterns. Sort, view, session and tracking parameters are never indexable.
8. hreflang: every language version lists all versions including itself, absolute URLs, valid codes (`ar`, `ar-DZ`, `fr-DZ`, `en`; language first, region optional; `UK`, `EU` and `es-419` are not accepted), each version self-canonical. A canonical across languages tells Google to drop the translation.
9. Sitemaps contain only canonical, indexable, 200 URLs; `lastmod` changes only when main content, structured data or links change. A `lastmod` that moves on every deploy (next-sitemap's default `autoLastmod: true`, `new Date()` in `sitemap.ts`) teaches Google to ignore it.
10. Structured data describes what the page visibly shows (price, availability, rating, author, dates); markup for hidden or invented content risks a manual action. Validate each template.
11. Pagination: each page has its own crawlable URL (`?page=2`) linked with `<a href>`, self-canonical (not to page 1). Infinite scroll needs these paginated URLs behind it.
12. Important pages within about 3 clicks of home, descriptive anchors, no orphan URLs.
13. Migrations: map every old URL 1:1 to its final URL, server-side 301/308, no chains, keep redirects at least one year, update canonicals, hreflang, internal links and sitemaps, use the Change of Address tool for domain moves. Redirecting everything to the home page is a soft 404.
14. Staging and previews are behind auth or send `X-Robots-Tag: noindex`; a `Disallow: /` in a shared `robots.txt` is how production gets deindexed.
15. Treat AI search as two decisions: being cited (allow search/answer bots, keep content in HTML, clear facts near the top) and being trained on (training-bot directives). Neither depends on special files.

**Expert moves.** (a) Read the Page indexing report by template, not by URL: "Crawled - currently not indexed" on a template is a quality or duplication problem, not a technical one. (b) Crawl budget matters only for very large or fast-changing sites (Google's guide: about 1M+ pages changing weekly, or 10k+ changing daily); everyone else fixes discovery and duplication instead. (c) Use `X-Robots-Tag` headers for PDFs, feeds and JSON endpoints. (d) Redirect > canonical > sitemap inclusion in strength: fix with the strongest signal you control. (e) Arabic and French slugs are fine; write them as UTF-8, percent-encoded identically in canonical, hreflang, sitemap and links, or Google sees two URLs. (f) Planned downtime: 503 + `Retry-After` for hours, not days. (g) Before a migration, crawl and save the old site's URLs, titles, canonicals and status codes; after launch, diff the new crawl against it the same day. (h) Answer engines cite text they can fetch: state answers in HTML, not only in images or click-loaded tabs.

## Patterns
**Next.js 16 App Router metadata, hreflang and sitemap.**
```ts
// app/[lang]/products/[slug]/page.tsx
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang, slug } = await params;
  const p = await getProduct(slug, lang);
  if (!p) notFound();                                   // real 404
  const path = (l: string) => `${SITE}/${l}/products/${p.slugs[l]}`;
  return {
    title: p.title, description: p.summary,
    alternates: { canonical: path(lang),
      languages: { ar: path('ar'), fr: path('fr'), en: path('en'), 'x-default': path('fr') } },
    robots: p.discontinued ? { index: false, follow: true } : undefined,
  };
}
// app/sitemap.ts
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const rows = await db.product.findMany({ where: { indexable: true }, select: { slugs: true, contentUpdatedAt: true } });
  return rows.map((r) => ({ url: `${SITE}/fr/products/${r.slugs.fr}`, lastModified: r.contentUpdatedAt,
    alternates: { languages: { ar: `${SITE}/ar/products/${r.slugs.ar}`, en: `${SITE}/en/products/${r.slugs.en}` } } }));
}
```
`SITE` comes from config, never request headers; split big sitemaps with `generateSitemaps()`. Slow `generateMetadata` streams tags after the UI (Next 15.2+); only `htmlLimitedBots` get them in `<head>`, and AI answer fetchers are not in that default list (`rendering-and-crawl-control.md`).

**XSS-safe JSON-LD.**
```tsx
const ld = { '@context': 'https://schema.org', '@graph': [
  { '@type': 'Organization', '@id': `${SITE}/#org`, name: 'Shop DZ', url: SITE, logo: `${SITE}/logo.png` },
  { '@type': 'Product', '@id': `${url}#product`, name: p.title, image: p.images, sku: p.sku,
    offers: { '@type': 'Offer', price: p.price, priceCurrency: 'DZD', availability: 'https://schema.org/InStock', url } } ] };
<script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, '\\u003c') }} />
```

**robots.txt with deliberate AI choices.**
```
User-agent: *
Disallow: /cart
Disallow: /*?*sort=
User-agent: GPTBot
Disallow: /
User-agent: OAI-SearchBot
Allow: /
Sitemap: https://example.com/sitemap.xml
```
A bot matching a named group ignores `*`: repeat shared rules there.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Pages "Discovered - currently not indexed" for months | Weak internal linking, too many low-value URLs | Link from hubs; cut facet/param URLs; sitemap of canonicals only |
| "Duplicate, Google chose different canonical" | Canonical contradicts links, sitemap or redirects; near-identical content | Align all signals; consolidate content |
| Whole site deindexed after deploy | Staging `noindex`, `Disallow: /` or a site-wide `X-Robots-Tag` in `vercel.json`/`_headers` shipped | Env-specific robots and headers; post-deploy `curl -sI` check |
| Crawling stops site-wide | `robots.txt` answers 5xx/429 (WAF, rate limit): Google halts crawl ~12 h, then uses the last copy up to 30 days | Serve robots.txt 200 to every bot, exempt it from WAF rules |
| SPA pages indexed with empty or wrong title | Title/meta set only after client fetch | SSR/SSG the head; test with curl |
| Soft 404 report grows | 200 status on missing items or empty search pages | 404/410; `noindex` empty internal search |
| Translations not shown in the right country | hreflang not reciprocal, invalid code, cross-language canonical | Generate from one route table; self-canonical per language |
| Rich result vanished | Type retired (FAQ 2026-05-07, HowTo) or markup no longer matches page | Check the gallery; remove dead types; fix data |
| Traffic drop after migration | Redirect chains, 302s, many-to-one to home, old sitemap kept | 1:1 301 map; fix chains; new sitemap |
| `?page=2+` not indexed | Canonical to page 1 or links via JS buttons | Self-canonical; `<a href>` |
| Not cited in ChatGPT search | `OAI-SearchBot` blocked or WAF blocks its IPs | Allow in robots and WAF |
| Crawl spikes | Facet or calendar URL traps | Robots patterns, canonical |
| Canonical shows attacker domain | Built from `Host`/`X-Forwarded-Host` | Fixed base URL from config |

## Security
- User links: `rel="ugc nofollow"` + moderation; injected spam triggers manual actions.
- Cloaking (different content for bots) violates policy; serve bots and users the same.
- JSON-LD from user data must be escaped (`<` -> `\u003c`); see `../security/MODULE.md`.
- Verify search bots by reverse DNS before granting them exceptions (paywall bypass, rate-limit exemptions); user agents are trivially spoofed.
- Open redirect parameters get indexed and abused for phishing: allow-list targets (`../frontend/MODULE.md`).

## Performance
- Core Web Vitals at p75 from field data (LCP <= 2.5 s, INP < 200 ms, CLS < 0.1) are what Google's page experience uses; diagnosis is in `../performance/web-vitals.md`.
- Fast 200s and `304` support raise crawl throughput; chains and 5xx cut it.
- Googlebot may ignore caching headers: fingerprint asset filenames.
- Cache rendered HTML (ISR/CDN) for indexable templates instead of rendering per bot hit.

## Verify
| Check | Command / tool | Verdict |
|---|---|---|
| Crawler HTML | curl with a Googlebot UA: title, canonical, robots, hreflang, main text present | PASS/FAIL |
| Status | `curl -sIL` on live, moved and missing URLs: 200 / single 301 / 404 | PASS/FAIL |
| robots | `curl -s <host>/robots.txt` per environment; test URLs with Search Console robots report | PASS/FAIL |
| hreflang | crawl script: every alternate returns 200, is self-canonical and links back | PASS/FAIL |
| Sitemap | fetch, XML-validate, sample 100 URLs: 200 + self-canonical + indexable | PASS/FAIL |
| Structured data | Rich Results Test / Schema Markup Validator per template | needs network, else NOT_RUN(unavailable) |
| Lighthouse SEO + vitals | `npx lighthouse <url> --only-categories=seo,performance` (lab) | label as lab |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain seo-technical` | leads to review |
Search Console and ranking effects need the owner's account and weeks: report NOT_RUN, never claim ranking gains.

## Review checklist
- [ ] Indexable templates render title, canonical, content and links server-side.
- [ ] Missing content returns 404/410; maintenance 503; moved 301/308 without chains.
- [ ] One absolute canonical from config, consistent with sitemap, links and hreflang.
- [ ] hreflang reciprocal, self-included, valid codes, `x-default`.
- [ ] Sitemap only canonical 200 URLs, honest `lastmod`, split under limits.
- [ ] JSON-LD matches visible content, escaped, current types only.
- [ ] Facets and parameters have an indexing decision.
- [ ] Staging/preview not indexable; production robots and headers reviewed; AI bot policy written down.
- [ ] Migration: URL map, redirect tests, before/after crawl diff.

## Go deeper
- `rendering-and-crawl-control.md`: open for rendering modes per framework, JavaScript SEO traps, status codes, robots rules and precedence, faceted navigation, pagination, crawl budget, log analysis, Search Console report to fix mapping.
- `structured-data-and-ai-search.md`: open for JSON-LD graphs per page type (Product, Organization, LocalBusiness, Article, Breadcrumb, Event, Job), retired rich results, merchant listings, AI Overviews/AI Mode controls, OpenAI and Anthropic bots, `llms.txt`, measuring AI traffic.
- `migrations-and-international.md`: open for domain/URL/platform migrations without traffic loss, redirect maps at scale, ar/fr/en hreflang for Maghreb sites, ccTLD vs subfolder, Arabic URL encoding, post-launch monitoring.

## Sources
- Google Search Central (JS SEO, robots.txt, AI features; hreflang, sitemap, gallery and site-move pages in the deeper files): https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics , https://developers.google.com/search/docs/crawling-indexing/robots/robots_txt , https://developers.google.com/search/docs/appearance/ai-features
- Next.js `htmlLimitedBots`: https://nextjs.org/docs/app/api-reference/config/next-config-js/htmlLimitedBots
- https://developers.openai.com/api/docs/bots
- https://support.claude.com/en/articles/8896518-robots-txt-controls
