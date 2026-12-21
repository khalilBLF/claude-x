# Migrations and international SEO

> Read when: changing domain, URL structure, framework or CMS, merging sites, moving HTTP->HTTPS or www, launching ar/fr/en versions for Algeria or the Maghreb, choosing ccTLD vs subfolder vs subdomain, encoding Arabic URLs, or monitoring after a launch. Locale negotiation and translation workflow live in `../arabic-rtl-i18n/locale-routing-and-translation.md`. Verified: 2026-12-19.

## 1. Migration types and what each needs
| Change | Redirects | Change of Address tool | Risk |
|---|---|---|---|
| HTTP -> HTTPS, www <-> non-www | host-level 301/308 | no | low if one hop |
| Path restructure (same domain) | 1:1 URL map | no | medium: mapping errors |
| Domain change | 1:1 map for every URL | yes, for every verified variant of the old domain | medium-high |
| Platform/framework change, URLs kept | none if URLs, titles, canonicals and content stay identical | no | hidden: rendering, metadata, status codes, internal links change silently |
| Merge sites / consolidate content | map each old page to the closest equivalent | if domain disappears | high: content lost = rankings lost |
Google: server-side permanent redirects (301/308), keep them at least one year (longer is better for users), avoid chains (if unavoidable, under 5 hops, ideally 3 or fewer), and expect weeks of fluctuation for small and medium sites, longer for large ones.

## 2. The migration runbook
**Before (2-4 weeks).**
1. Inventory old URLs from sitemaps, server logs (12 months if available), CMS export, analytics landing pages, backlinks report, and include images, PDFs, JS and CSS that are linked.
2. Crawl the old site and store per URL: status, title, meta description, canonical, hreflang, H1, word count, JSON-LD types, internal link count.
3. Build the redirect map as data (CSV/DB table): `old_url, new_url, type, reason`. Every row points to the final URL. No many-to-one to the home page; truly gone content -> 410 or the nearest parent with equivalent intent.
4. Benchmark: Search Console clicks/impressions per top 200 landing pages, Core Web Vitals, indexed counts.
5. Staging crawl of the new site with `noindex` via header (not robots.txt, so you can crawl it): compare titles, canonicals, content parity, internal links pointing to new URLs.

**Launch day.**
1. Deploy redirects together with the new site; remove staging `X-Robots-Tag`; ship production `robots.txt`.
2. Run the redirect test: every old URL -> one hop -> 200 at the expected new URL (script below).
3. Submit the new sitemap; keep the old sitemap a few weeks so Google recrawls old URLs and sees redirects (redirect warnings there are expected).
4. Domain move: submit Change of Address.
5. Update canonicals, hreflang, structured data URLs, internal links (no internal link through a redirect), Open Graph URLs, paid ads, email templates, Business Profile.

**After (8-12 weeks).**
- Daily for two weeks: 404s and 5xx in logs, Search Console Page indexing and crawl stats, top landing pages traffic vs benchmark.
- Fix mapping misses from 404 logs within days; traffic recovers only after Google recrawls.

```bash
# redirect map check: old_url,new_url per line
while IFS=, read -r old new; do
  out=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$old")
  code=${out%% *}; loc=${out#* }
  final=$(curl -s -o /dev/null -w '%{http_code}' "$new")
  [ "$code" = 301 -o "$code" = 308 ] && [ "$loc" = "$new" ] && [ "$final" = 200 ] || echo "FAIL $old -> $code $loc ($final)"
done < redirects.csv
```

## 3. Redirects at scale
- Thousands of rules: a lookup table (nginx `map` with `map_hash_bucket_size` tuned, a KV store at the edge, or a DB-backed handler) instead of one regex per URL.
- Next.js: `redirects()` in `next.config` for patterns; large 1:1 maps in `proxy.ts` reading a prebuilt JSON/KV lookup (keep the lookup O(1)).
- Normalize before lookup: lowercase host, strip tracking params, decide trailing-slash policy once and redirect the other form.
- Query strings: keep meaningful params on redirect (`?page=2`), drop tracking ones.
- Never redirect with JavaScript or meta refresh when a server redirect is possible.

## 4. Platform migration traps (URLs unchanged)
- New framework renders content client-side only -> indexed pages lose text. Compare raw HTML word counts old vs new.
- Trailing slash or case policy changed -> every URL is now a redirect or a duplicate.
- 404 handler returns 200, or error pages lose `noindex`.
- Titles/descriptions templated differently; headings lost in a redesign; internal links replaced by buttons.
- Pagination switched to infinite scroll without paginated URLs.
- Image URLs changed without redirects (image search traffic lost).
- Structured data dropped because it lived in a plugin of the old CMS.
- `lastmod` reset to deploy date for every URL.

## 5. International structure for Algeria and the Maghreb
| Structure | Example | When |
|---|---|---|
| Subfolders on one domain | `example.com/ar/`, `/fr/`, `/en/` | default: one authority, simplest ops |
| ccTLD | `example.dz` | strong local signal and trust; `.dz` registration rules and hosting constraints apply; separate authority per domain |
| Subdomains | `ar.example.com` | only when separate infrastructure or teams require it |
- Language targeting: `hreflang="ar"` (all Arabic speakers) and `hreflang="fr"`; add region codes (`ar-DZ`, `fr-DZ`, `fr-FR`) only when content really differs by country (prices in DZD vs EUR, delivery, legal text). Valid format: ISO 639-1 language, optional ISO 3166-1 alpha-2 region; codes are case-insensitive.
- `x-default`: the language picker or the main market version.
- Google detects language from content, not from `hreflang` or `lang`: an `/ar/` page with French body text is a French page. Machine-translated boilerplate with untranslated main content is treated as duplicate.
- Do not auto-redirect by IP or `Accept-Language` without a way to reach other versions: Googlebot crawls mostly from US IPs without `Accept-Language` and would only ever see one version. Suggest a banner instead, and keep each version reachable at its own URL.
- Currency and region: show prices in the visitor's market but keep the indexable page's currency fixed per URL (`/fr-dz/` in DZD), matching its JSON-LD `priceCurrency`.

## 6. Arabic (and French) URLs
- Readable slugs in Arabic script are valid (IRIs); on the wire they are UTF-8 percent-encoded (`/ar/%D8%AD%D8%B0%D8%A7%D8%A1`). Generate the encoded form once and use it identically in canonical, hreflang, sitemap and internal links; mixing raw and encoded forms or different Unicode normalizations (NFC vs NFD) creates duplicates.
- Normalize Arabic slugs: remove tatweel and diacritics, unify alef forms, collapse spaces to `-`, keep it short. French slugs: decide whether to keep accents (`/fr/chaussures-été`) or transliterate (`/fr/chaussures-ete`) and never change it later without redirects.
- Share links on social and messaging often show percent-encoded Arabic URLs; a short Latin slug plus an id is a valid alternative when links are shared a lot. Decide once.
- Sitemaps must be UTF-8 and contain the percent-encoded URL exactly as served.

## 7. Monitoring that catches regressions early
- CI on every deploy: SEO smoke (status, title, canonical, noindex, hreflang reciprocity on a sample) against the preview URL; fail the build on `noindex` or `Disallow: /` in production config.
- Weekly: sitemap URL count vs indexed count; 404 and 5xx trends; average response time for bots.
- Alert: production `robots.txt` content hash changed; canonical host differs from configured base URL; sudden drop of Googlebot hits.

## 8. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Traffic -40% after relaunch | old URLs 404 or chain-redirect? | new pages lost content in raw HTML? | `noindex`/robots from staging? |
| New domain not ranking after a month | Change of Address submitted for all variants? | old domain still serving 200 copies? | internal links/canonicals still on old domain |
| Arabic pages indexed twice | encoded vs raw slugs | trailing slash variants | canonical missing on one form |
| French version shown to Arabic searchers | hreflang reciprocity | language of main content | `x-default` and region codes misuse |
| Redirects slow the site | regex rule list evaluated per request | redirect lookups hitting a DB per request | chains |

## Sources
- https://developers.google.com/search/docs/crawling-indexing/site-move-with-url-changes
- https://developers.google.com/search/docs/specialty/international/localized-versions
- https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap
