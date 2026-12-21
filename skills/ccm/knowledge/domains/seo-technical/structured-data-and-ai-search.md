# Structured data and AI search visibility

> Read when: adding or fixing schema.org JSON-LD (Product, Organization, LocalBusiness, Article, BreadcrumbList, Event, JobPosting, VideoObject, ProfilePage), a rich result disappeared, choosing which types still matter in 2026, or deciding how a site appears in (or is excluded from) Google AI Overviews / AI Mode, ChatGPT search, Claude and other answer engines. Verified: 2026-12-19.

## 1. What structured data does in 2026
- It makes pages eligible for rich results of the types in Google's search gallery; it is not a ranking boost by itself, and it is not required for AI features.
- Google's gallery (checked 2026-12-19) lists: Article, Breadcrumb, Carousel, Course list, Dataset, Discussion forum, Education Q&A, Employer aggregate rating, Event, Image metadata, Job posting, Local business, Math solver, Movie, Organization, Product, Profile page, Q&A, Recipe, Review snippet, Software app, Speakable, Subscription and paywalled content, Vacation rental, Video.
- Retired: FAQ rich results stopped appearing on 2026-05-07 (docs removed 2026-06-15); HowTo and FAQ were restricted in 2023 and HowTo is gone; Sitelinks Search Box was retired in 2024. Leaving retired markup is harmless but costs bytes and maintenance; do not add new FAQPage markup expecting a SERP feature.
- Other consumers (Bing, social previews, AI systems, merchant feeds) read schema.org too, so accurate Organization, Product and Article data still pays off beyond Google rich results.

## 2. One graph per page
Emit one `<script type="application/ld+json">` with `@graph`, stable `@id`s (`https://example.com/#org`, `<url>#product`) and references between nodes, instead of many disconnected blobs:
```json
{ "@context": "https://schema.org", "@graph": [
  { "@type": "Organization", "@id": "https://example.dz/#org", "name": "Example DZ", "url": "https://example.dz/",
    "logo": "https://example.dz/logo.png", "sameAs": ["https://www.facebook.com/exampledz"] },
  { "@type": "WebSite", "@id": "https://example.dz/#site", "url": "https://example.dz/", "publisher": { "@id": "https://example.dz/#org" }, "inLanguage": ["ar", "fr"] },
  { "@type": "BreadcrumbList", "@id": "https://example.dz/fr/chaussures/x#bc", "itemListElement": [
    { "@type": "ListItem", "position": 1, "name": "Chaussures", "item": "https://example.dz/fr/chaussures" },
    { "@type": "ListItem", "position": 2, "name": "Basket X" } ] } ] }
```
Rules: absolute URLs; values identical to visible text; dates in ISO 8601 with offset; one entity per real thing; escape `<` when injecting into HTML (`JSON.stringify(x).replace(/</g, '\\u003c')`).

## 3. Page-type recipes (minimum that is worth shipping)
| Page | Types | Must match the page |
|---|---|---|
| Product detail | `Product` + `Offer` (`price`, `priceCurrency`, `availability`, `url`), `brand`, `sku`/`gtin`, `image`, `aggregateRating`/`review` only if shown | price and stock in HTML; currency code (`DZD`, `EUR`); one Offer per variant or `ProductGroup` with `hasVariant` for variants |
| Merchant listing extras | `shippingDetails`, `hasMerchantReturnPolicy` (or set them once in Merchant Center / Organization) | real policy text |
| Local shop / clinic / restaurant | `LocalBusiness` subtype, `address` (`PostalAddress`), `geo`, `openingHoursSpecification`, `telephone` | same NAP (name, address, phone) everywhere, incl. Google Business Profile |
| Article / blog / news | `Article`/`NewsArticle`/`BlogPosting`, `headline`, `datePublished`, `dateModified`, `author` (`Person` with `url`), `image` | dates as shown; author page exists |
| Category / listing | `BreadcrumbList`; `ItemList` only for summary-page carousels in supported verticals | visible breadcrumb |
| Event | `Event` with `startDate` (offset), `location`, `eventStatus`, `offers` | cancelled/moved status updated |
| Job | `JobPosting` with `datePosted`, `validThrough`, `hiringOrganization`, `jobLocation` or `jobLocationType: TELECOMMUTE` | remove or expire filled jobs fast |
| Video page | `VideoObject` with `thumbnailUrl`, `uploadDate`, `contentUrl`/`embedUrl`, `duration` | video is the main content |
| Profile / author | `ProfilePage` with `mainEntity` `Person` | - |
| Forum / UGC | `DiscussionForumPosting` | - |
Review markup: only first-party reviews collected on your site for your own items; self-serving `LocalBusiness`/`Organization` review stars are not shown.

## 4. Implementation patterns
- Build JSON-LD on the server from the same data object that renders the page (one source), typed with `schema-dts` (`WithContext<Product>`), and unit-test it: parse, assert required fields, compare price with the rendered price.
- Never fetch JSON-LD client-side after load; non-rendering consumers miss it.
- Multilingual: emit JSON-LD in the page language (`name`, `description` translated, `inLanguage`), URLs pointing to the same-language page.
- Validate per template with the Rich Results Test (Google features) and the Schema Markup Validator (schema.org syntax). Search Console enhancement reports show errors at scale after deployment.

## 5. Google AI Overviews and AI Mode
Facts from Google's docs (2026-12-19):
- Eligibility = indexed + eligible for a snippet + meets technical requirements; no special markup, files, or Markdown versions are needed. Structured data is not required.
- `llms.txt` is ignored by Google Search: it neither helps nor harms.
- Controls: a Search Console setting decides whether content is used for grounding/display in AI Overviews, AI Mode and Discover generative features; Google says it is not a ranking or inclusion signal for the rest of Search. `nosnippet` and `max-snippet` can keep content from being a direct input; `data-nosnippet` excludes a passage; `noindex` removes the page from Search including AI features.
- `Google-Extended` does not control AI Overviews or AI Mode; it limits training and grounding for other Google generative products.
- Reporting: Search Console has a generative AI performance report and query-group insights.
Engineering implications: keep answers in crawlable HTML near the top of the page, use clear headings and tables for facts (specs, prices, hours), keep `dateModified` honest, and do not hide key text behind client-only tabs.

## 6. Other answer engines and their crawlers
| Operator | Agent | Purpose | Note |
|---|---|---|---|
| OpenAI | `OAI-SearchBot` | ChatGPT search results | opt-out = no ChatGPT search answers (navigational links may remain); also allow OpenAI's published IP ranges in WAF; robots changes take about 24 h |
| OpenAI | `GPTBot` | training foundation models | independent from search |
| OpenAI | `ChatGPT-User` | user-initiated fetches | robots rules may not apply |
| OpenAI | `OAI-AdsBot` | checks submitted ad landing pages | only visits submitted pages |
| Anthropic | `ClaudeBot` | training | supports non-standard `Crawl-delay` |
| Anthropic | `Claude-SearchBot` | search indexing for Claude | blocking reduces visibility in Claude answers |
| Anthropic | `Claude-User` | user-initiated retrieval | blocking prevents answering from your pages |
| Google | Googlebot / `Google-Extended` token | Search incl. AI features / other gen-AI products | see section 5 |
Decide with the owner and write it down: "cite us" (allow search and user agents) vs "train on us" (training agents). Blocking by IP is unreliable (Anthropic notes it prevents reading robots.txt). Bot-protection services often block AI agents by default: check WAF rules, not only robots.txt.

`llms.txt`: an informal proposal; Google ignores it. Shipping a small one costs little, but never instead of crawlable HTML, and never with content that differs from the site.

## 7. Measuring AI search traffic
- Referrers: ChatGPT, Perplexity, Copilot, Gemini and Claude send visits with recognizable referrers or `utm_source` tags; segment them in analytics.
- Server logs: hits by `OAI-SearchBot`, `Claude-SearchBot`, `Claude-User`, `ChatGPT-User` show which pages answer engines fetch.
- Google: the Search Console generative AI report; AI Overview clicks also appear in normal Performance data.
- Expect fewer clicks per impression for informational queries; measure conversions per landing page, not just sessions.

## 8. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Product stars/price gone from results | markup still present and valid? | price/availability matches page? | review markup self-serving or type retired? |
| Rich Results Test passes, nothing shows | eligibility is not a guarantee; is the page indexed? | site quality/duplication | wait for recrawl; check Search Console enhancement report |
| Wrong business hours in Google | JSON-LD vs Business Profile mismatch | timezone/offsets | stale cached HTML (ISR) |
| Never cited by ChatGPT search | `OAI-SearchBot` disallowed? | WAF/CDN bot blocking | content only rendered client-side |
| AI answer quotes outdated text | `dateModified` and content stale | cached duplicates on other URLs | snippet controls (`data-nosnippet`) on sensitive passages |

## Sources
- https://developers.google.com/search/docs/appearance/structured-data/search-gallery
- https://developers.google.com/search/docs/appearance/structured-data/faqpage
- https://developers.google.com/search/docs/appearance/ai-features
- https://developers.google.com/search/docs/fundamentals/gen-ai-controls
- https://developers.openai.com/api/docs/bots
- https://support.claude.com/en/articles/8896518-robots-txt-controls
