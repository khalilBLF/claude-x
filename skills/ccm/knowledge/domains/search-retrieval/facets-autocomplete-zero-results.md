# Product search UX mechanics: facets, autocomplete, zero results, variants, merchandising

> Read when: building catalogue/marketplace/listing search (shop, classifieds, real estate, jobs, courses): facet counts that look wrong, multi-select filters, price ranges, sorting and pagination, product variants appearing as duplicates, autocomplete/suggestions design, "no results" pages, synonyms, pinned/boosted items, or Arabic/French/arabizi shoppers. Ranking evaluation: `relevance-evaluation.md`; engine settings: `engines.md`; Postgres SQL: `postgres-search.md`. Verified 2026-12-19 (Meilisearch faceting docs; Elasticsearch/OpenSearch request semantics).

## 1. Facet counts users can trust
- Disjunctive vs conjunctive: values inside one facet are OR (brand = A or B), different facets are AND (brand AND size). The counts shown for a facet must be computed with every other facet's filters applied but not its own, or selecting "A" makes "B" show 0 and users cannot add it.
  - Elasticsearch/OpenSearch: put facet-own filters in `post_filter` and compute each facet's aggregation inside a `filter` agg that applies the other facets' filters.
  - Meilisearch/Typesense: one query for hits with all filters + one query per selected facet without its own filter (multi-search in one round trip); Algolia-style clients do this under the hood.
  - Postgres: `GROUP BY` per facet over the filtered set minus that facet's own predicate; cache by (query, other filters) and cap to top N values.
- Counts are computed after tenant/ACL/availability filters, never before (facet counts are an enumeration channel for hidden records).
- Show top 10-20 values per facet sorted by count, a "more" expander with facet-value search (Meilisearch `/indexes/{uid}/facet-search`), and keep selected values visible even when their count drops to 0.
- Numeric facets: ranges from `facetStats`/min-max aggregations; let users type bounds; bucket prices on round numbers in the shop's currency (DZD steps differ from EUR).
- Facet fields are `keyword`/exact, normalized for display ("Samsung" vs "SAMSUNG" vs "سامسونج" mapped to one canonical value at index time).

## 2. Variants and duplicates
- Index one document per sellable unit if filters apply to variant attributes (size, colour, stock); collapse to the parent at query time (`collapse` field in ES/OpenSearch, `distinct` attribute in Meilisearch, `group_by` in Typesense, `DISTINCT ON (parent_id)` in Postgres) so the grid shows one card per product with the matching variant's image/price.
- Counts: decide and state whether facet counts are products or variants; mixing gives "Red (12)" that opens 5 cards.
- Out-of-stock: filter or demote by a stock flag kept fresh by the sync pipeline; never by a live inventory call per hit.

## 3. Sorting and pagination
- Every sort gets a unique tie-breaker (`price asc, id asc`), or pages repeat/skip items as scores tie.
- "Relevance" is the default only when there is a query; browse pages without text default to a business sort (popularity, newest) defined with merchandising.
- Pagination: offset for the first few pages; cursors (`search_after` + point-in-time in ES/OpenSearch, keyset `WHERE (price, id) > ($1, $2)` in Postgres) for infinite scroll and anything past page ~50. Cap max page for anonymous traffic (scraping).
- Keep the result set stable while paginating: same index version (alias resolved once per session) and same personalization seed.

## 4. Autocomplete that helps
| Layer | Source | Latency budget |
|---|---|---|
| Query suggestions ("iphone 15 case") | past successful queries (result count > 0, clicked), normalized, deduped, popularity-ranked, profanity-filtered | < 50 ms server |
| Instant results (top 3-5 items) | the main index with a prefix-capable field | < 100 ms server |
| Categories/brands | facet values matching the prefix | < 50 ms |
- Prefix matching on the last token only, full match on earlier tokens; edge n-grams (min 2, max ~15) or the engine's prefix search; Postgres: `text_pattern_ops` btree for leading prefix, trigram for infix.
- Minimum 2 characters (1 for CJK); debounce 150-250 ms; abort stale requests; render only the response for the latest input.
- Suggestions only from queries with results and enough distinct users (e.g. >= 3 users) so one person cannot inject text into everyone's dropdown; normalize away PII-looking strings (emails, phones).
- Arabic/French/arabizi: index suggestions in normalized form, display the most common original spelling; map arabizi transliterations ("7anout", "hanout") to the same suggestion when your logs show both (normalization: domain `arabic-nlp`).
- Keyboard and screen readers: combobox pattern (domain `accessibility-a11y`).

## 5. Zero results: a cascade, not a dead end
Track zero-result rate per query class daily; then, in order, stopping at the first step that returns hits:
1. Spelling: typo tolerance or "did you mean" from the suggestion dictionary (trigram/edit distance on known terms), auto-applied only when the corrected query has many more results and the original has none; always say "Showing results for X; search instead for Y".
2. Normalization gaps: Arabic letter variants, diacritics, French accents, plural/singular, units ("1tb" vs "1 To"): fix at index time, not per query.
3. Synonyms: one-way for hypernyms (`phone -> smartphone`), two-way only for true equivalents (`tv <-> television`, `frigo <-> réfrigérateur <-> ثلاجة`); maintain them from zero-result logs with an owner; never chain synonyms transitively.
4. Relaxation: drop the least important term (or switch AND to "most terms should match", e.g. 75%) and label it ("results matching some of your words").
5. Semantic fallback: vector retrieval when keyword finds nothing, filtered by the same facets.
6. Honest empty page: suggest popular categories and remove-filter chips ("0 results with 'size 46'; 18 without it").
- Never fill an empty page with unrelated bestsellers without saying so: it trains users that search is broken.

## 6. Merchandising without breaking relevance
- Pins/curation (fixed item at position N for a query) are per query, with an expiry date and an owner; review them monthly, they rot.
- Boosts are small and multiplicative (in-stock x1.2, margin x1.05), applied after text relevance, and evaluated on the judgment set (`relevance-evaluation.md`); a large additive boost turns every query into "our bestsellers".
- Sponsored items are labelled, separated from organic rank, and excluded from relevance metrics.
- Personalization: rerank the top 50-100 by user affinity, never filter out results; keep a non-personalized path for logged-out users and for evaluation (domain `recommender-systems` for the models).

## 7. Measuring the search page
- Per query class (navigational, category, descriptive, misspelt, Arabic, zero-result): CTR@3, reformulation within 30 s, zero-result rate, filter usage, search-to-cart/purchase.
- Facet correctness tests: for random queries, assert each shown count equals the hit count after clicking it (with the other filters active).
- Pagination tests: walk 20 pages with a tied sort; assert no duplicates and no gaps.
- Autocomplete tests: out-of-order responses (delay the first) must not overwrite the second.

## 8. Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Selecting one brand hides all other brands | facet counts computed with the facet's own filter | disjunctive faceting (post_filter / per-facet queries) |
| Count says 12, page shows 5 | variants counted, products shown | decide unit; collapse consistently |
| Same item on page 2 and 3 | sort ties without id tie-breaker; index swapped mid-session | add tie-breaker; pin index version |
| Suggestions show a stranger's email or a slur | raw query log as suggestion source | min distinct users, PII filter, blocklist |
| "No results" for plural or accented forms | index/query normalization mismatch | one normalizer both sides; plural/stemming per language |
| Every query returns the bestsellers | large additive popularity boost | small multiplicative boosts after relevance; eval |
| Deep pages time out | offset pagination at page 500 | cursor pagination; cap pages |
| Hidden items discoverable through facet counts | counts before ACL filter | ACL filter first, inside the engine query |

## Sources
- Meilisearch, search with facet filters (facetDistribution, facetStats, facet-search) - https://www.meilisearch.com/docs/learn/filtering_and_sorting/search_with_facet_filters
- Elasticsearch, filter search results (post_filter runs after aggregations) - https://www.elastic.co/docs/reference/elasticsearch/rest-apis/filter-search-results
