# Search engines: Meilisearch, Typesense, OpenSearch/Elasticsearch

> Read when: choosing, configuring or debugging a dedicated search engine; hybrid/semantic settings; Arabic analyzers in engines; scoped client keys; keeping the index in sync; zero-downtime reindex. Verified: 2026-12-19 (Meilisearch v1.60, Typesense 30.x docs, OpenSearch 2.19+/3.x, Elasticsearch 9.x docs).

## Choose
| Need | Pick | Watch |
|---|---|---|
| Instant search, typo tolerance, facets, small ops team | Meilisearch or Typesense | both keep the index RAM/mmap-heavy; size the box from a real import |
| Simple self-host, permissive licence | Meilisearch community (MIT) | some newer features (e.g. dynamic search rules) are Enterprise Edition only |
| Built-in auto-embedding, joins across collections, curation | Typesense (GPL-3.0 server) | GPL concerns only if you distribute a modified server |
| Custom analyzers, aggregations, logs + search, huge corpora | OpenSearch (Apache-2.0) | cluster ops: shards, heap, snapshots |
| Already on Elastic | Elasticsearch | licence (AGPL/SSPL/ELv2) and subscription features per use |
| < 1-5M rows, Postgres already there | stay in Postgres (`postgres-search.md`) | move when search load hurts OLTP or UX needs typo-tolerant instant search |

Release cadence is fast (Meilisearch shipped weekly versions v1.56-v1.60 between Oct and Dec 2026; Typesense 30.0 reworked synonyms/curation into global sets). Pin the server version in Docker/infra, read the changelog before upgrades, and snapshot before migrations that rewrite settings.

## Meilisearch essentials
- Writes are asynchronous tasks. Every `addDocuments`/settings call returns a `taskUid`; tests and scripts must wait for the task (`waitForTask` in SDKs) and check `status: failed`, or they read stale results and swallow errors.
- Settings to set explicitly: `searchableAttributes` (ordered: earlier = more important), `filterableAttributes`, `sortableAttributes`, `displayedAttributes`, `rankingRules`, `typoTolerance` (disable on SKU/code fields), `pagination.maxTotalHits` (default 1000 caps deep pagination and counts), `faceting.maxValuesPerFacet` (default 100 values per facet in `facetDistribution`; keep it low, show the top 5-10, sort high-cardinality facets by count via `sortFacetValuesBy`, and let users find the rest with facet search; disable `facetSearch` on low-cardinality attributes to cut indexing time).
- Changing `searchableAttributes`/`filterableAttributes` reindexes everything: schedule it, do not toggle per request.
- Hybrid: `"hybrid": {"embedder": "default", "semanticRatio": 0.5}` (0 = keyword only, 1 = semantic only, default 0.5). Docs suggest per-context ratios (about 0.2 autocomplete, 0.5 results page, 0.8 related items) tuned on 50-100 representative queries. Embedders are configured in index settings; record the model name with the index.
- `rankingScoreThreshold` cuts weak matches (since v1.55 search stops at the first document under it, which can change results); `showRankingScoreDetails` explains ordering.
- Languages: Arabic normalization in Meilisearch removes nonspacing marks (diacritics) and converts digits; the docs do not promise alef-variant folding, so keep your own normalized key field. `localizedAttributes` assigns languages per attribute; pair it with a multilingual embedder for cross-language recall.
- Multi-tenancy: tenant tokens (JWT signed with a search API key, carrying `searchRules` with a forced `filter` and an expiry). The client never sees the parent key.
- Zero-downtime rebuild: build `products_new`, wait for all tasks, then swap indexes (`POST /swap-indexes`), keep the old one until checks pass.

## Typesense essentials
- Schema is explicit; set `facet`, `optional`, `locale` per field, and `token_separators`/`symbols_to_index` for codes like `A-1042`.
- Query: `q`, `query_by` (ordered fields), `query_by_weights`, `filter_by`, `sort_by`, `num_typos`, `prefix`, `drop_tokens_threshold`, `typo_tokens_threshold`. Exact-code fields: `num_typos: 0` for that field and `prefix: false`.
- Hybrid: add an embedding field (`"embed": {"from": ["name","categories"], "model_config": {...}}`) and query with `vector_query`. Fusion is rank-based: `0.7 * keyword_rank_score + 0.3 * vector_rank_score` by default; change with `alpha` (vector weight), e.g. `"vector_query": "embedding:([], alpha: 0.5, k: 200)"`. `k` caps nearest neighbours; `distance_threshold` drops far vectors in pure vector search. `rerank_hybrid_matches: true` returns both text and vector scores for debugging.
- The auto-embedding is regenerated only when a `from` field changes; a model change needs a new collection.
- Scoped API keys: generate from a search-only parent key with an embedded `filter_by` (tenant/ACL) and `expires_at`; the embedded filter cannot be overridden by the client.
- Zero-downtime rebuild: collection aliases. Write to `products_20261219`, then upsert the alias `products` to point at it.
- Typesense 30: synonyms and curation rules are global sets attachable to collections; existing per-collection sets migrate on upgrade: snapshot first.

## OpenSearch / Elasticsearch essentials
- Mapping is the contract: `keyword` for exact/facets/sort, `text` with an analyzer for search, multi-fields (`name.raw`, `name.ar`, `name.fr`) for both. Mapping changes on existing fields need a reindex.
- Arabic: the built-in `arabic` analyzer applies Lucene's Arabic normalization (alef with hamza -> bare alef, teh marbuta -> heh, alef maksura -> yeh, removes harakat and tatweel) and a light stemmer. Rebuild it as a custom analyzer when you need to remove the stemmer for names or add `icu_folding` (analysis-icu plugin) for mixed scripts.
- Hybrid with RRF:
  - OpenSearch (2.19+): search pipeline with `score-ranker-processor`, `"combination": {"technique": "rrf", "rank_constant": 60}`, then `hybrid` query with sub-queries and `?search_pipeline=...`.
  - Elasticsearch: `retriever.rrf` with child `standard` and `knn` retrievers; `rank_constant` default 60, `rank_window_size` default 10. Set `rank_window_size` to 50-200 or fusion only sees each list's top 10.
- Never expose the cluster to browsers. Put a thin search API in front that builds the query from allow-listed parameters; `query_string` with user input allows field and wildcard abuse (prefer `multi_match`/`simple_query_string`).
- Zero-downtime: index per version (`products_v7`), reindex, then one atomic `_aliases` call removing `products` from v6 and adding it to v7. Writes during reindex: dual-write to both or replay from the outbox by timestamp.
- Deep pagination: `search_after` + point-in-time, not `from` beyond the 10k default window.
- Refresh: bulk loads with `refresh_interval: -1` and replicas 0, restore after; never `refresh=true` per document in request handlers.

## Keeping any engine in sync
```text
write tx: UPDATE products ...; INSERT INTO search_outbox(entity,id,version,op) ...
worker:   SELECT ... FROM search_outbox WHERE done_at IS NULL ORDER BY seq LIMIT 500 FOR UPDATE SKIP LOCKED
          -> batch upsert (id, version) / delete by id -> mark done
nightly:  per tenant compare count + checksum(id,version) DB vs engine -> enqueue repairs
```
- Upserts carry the full document built from the DB, not the diff from the request, so reordering cannot lose fields.
- Deletes and unpublishes are events too; soft-deleted rows must leave the index.
- Engines accept stale writes: guard with a `version` field or always re-read the row in the worker.
- CDC (Debezium/logical replication) instead of an outbox when many services write the table (`../data-engineering/MODULE.md`).
- Backfill and live sync share the same document builder function.

## Debug a bad result in an engine
1. Get the document as indexed (`GET /indexes/x/documents/:id`, `GET /collections/x/documents/:id`, `GET index/_doc/id`): is the field there and normalized?
2. Explain the score: Meilisearch `showRankingScoreDetails`, Typesense `text_match_info` (+ `rerank_hybrid_matches`), ES/OpenSearch `explain: true` or the `_explain` API.
3. Analyze the text: ES/OpenSearch `_analyze` with the field's analyzer on both the query and the document text.
4. Check filters and tenant rules applied by the key/token, not only the client request.
5. Re-run the judgment set for the query class before shipping a fix.

## Sources
- https://www.meilisearch.com/docs/capabilities/hybrid_search/advanced/custom_hybrid_ranking.md
- https://www.meilisearch.com/docs/resources/help/language.md
- https://www.meilisearch.com/docs/capabilities/filtering_sorting_faceting/how_to/handle_large_facet_cardinality
- https://www.elastic.co/guide/en/app-search/current/sanitization-guide.html
- https://github.com/meilisearch/meilisearch/releases/latest
- https://typesense.org/docs/30.2/api/vector-search.html
- https://heise.de/-11159109 (Typesense 30.0 changes)
- https://opensearch.org/blog/introducing-reciprocal-rank-fusion-hybrid-search/
- https://www.elastic.co/docs/reference/elasticsearch/rest-apis/retrievers/rrf-retriever
- https://lucene.apache.org/core/8_5_1/analyzers-common/org/apache/lucene/analysis/ar/ArabicNormalizer.html
