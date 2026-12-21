# Search and retrieval

> Load when: a product needs a search box, autocomplete, "did you mean", filters/facets, ranking or relevance tuning, hybrid keyword + vector search, reranking, or a search index kept in sync: Postgres FTS (`tsvector`, `websearch_to_tsquery`, `pg_trgm`), `pgvector`, Meilisearch, Typesense, OpenSearch/Elasticsearch, BM25, RRF, nDCG/recall@k, Arabic/French/darja search. Skip when: LLM answers over retrieved chunks (`rag-systems`), Arabic text normalization only (`arabic-nlp`), plain SQL tuning (`databases`). Verified: 2026-12-21.

## Inspect first
1. What users search for: pull 200 real queries (search logs, support tickets, analytics). No logs = write 50 from the catalogue with a domain expert. Classify: exact id/SKU, name, descriptive, misspelt, Arabic/French/Latin-Arabic (arabizi), empty-result.
2. Current engine and version: `SELECT extversion FROM pg_extension WHERE extname IN ('pg_trgm','vector','pg_search','pg_textsearch')`; `GET /version` (Meilisearch), `GET /debug` (Typesense), `GET /` (OpenSearch/ES). Managed hosts lag.
3. Where the index text comes from and how it stays fresh: triggers, outbox, CDC, nightly batch, dual writes in request handlers (the usual source of drift).
4. How tenants/ACL are enforced at query time: filter inside the engine query, or post-filtering in app code (leaks and short pages).
5. Ranking today: `ORDER BY ts_rank`, `similarity()`, engine defaults, hand-written `CASE` boosts. Is there any offline metric or only "it feels better"?
6. Query plan for the slow path: `EXPLAIN (ANALYZE, BUFFERS)` on a frequent and a zero-result query; engine-side `showRankingScoreDetails` / `explain` / `profile`.
7. Languages and analyzers per field: one `simple`/`english` config applied to Arabic text is the classic silent miss.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Under ~1-5M docs, already on Postgres | Postgres: `tsvector` GIN for words + `pg_trgm` GIN/GiST for names/typos + optional `pgvector` | Typo-tolerant instant search UX, heavy faceting, or search load hurting OLTP: a search engine |
| Instant/site search engine | Meilisearch (MIT community edition; v1.60 on 2026-12-07) or Typesense (GPL-3.0; 30.x) | Log/analytics scale, custom analyzers, aggregations: OpenSearch (Apache-2.0) |
| Elasticsearch | Only if already licensed/run: AGPL/SSPL/ELv2 options, check what your use needs | |
| BM25 inside Postgres | Built-in FTS is TF-style ranking, not BM25: `pg_textsearch` (PostgreSQL licence, v1.0 2026-04) or ParadeDB `pg_search` (AGPL-3.0) | |
| Query parsing (Postgres) | `websearch_to_tsquery` (never raises on user input) | Prefix autocomplete: `to_tsquery` built from sanitized tokens + `:*` |
| Hybrid fusion | RRF, k = 60, each list 50-200 deep, fuse on a stable id; engine constants differ (ES/OpenSearch `rank_constant` 60, Qdrant `rrf` k = 2 zero-based, Typesense rank blend alpha 0.3) | Well-calibrated scores and an eval set: weighted score fusion |
| Reranking | Cross-encoder/rerank API on top 50-150 | Latency budget < 100 ms: skip, tune fusion |
| Relevance metric | nDCG@10 on graded judgments + recall@50 before rerank + zero-result rate | Navigational/known-item search: MRR |
| Sync to engine | Transactional outbox or CDC -> idempotent upserts by id, with version | Tiny catalogue: full rebuild + alias swap nightly |
| Arabic | One normalization function at index and query time (see `../arabic-rtl-i18n/MODULE.md`), keep original for display | |

## Rules
1. Build the judgment set before touching ranking: 50-200 queries with graded relevant ids, including exact-id, misspelt, Arabic, no-answer and filter-heavy queries, because untested ranking changes trade one fixed query for three broken ones.
2. Never interpolate the query into SQL or engine filter strings; bind parameters and escape filter values, because search boxes are the most fuzzed input you have.
3. Parse user text with `websearch_to_tsquery`/`plainto_tsquery`, never raw `to_tsquery`, because `to_tsquery('a & (')` raises and turns a typo into a 500.
4. Always pass the text-search config explicitly (`to_tsvector('arabic', body)`), because the 1-argument form depends on `default_text_search_config`, is not IMMUTABLE and cannot back an expression index.
5. Store a precomputed `tsvector` (generated column or trigger) with weights (title A, tags B, body C/D), because computing it per row at query time defeats the index and weights are your cheapest relevance lever.
6. Apply tenant, ACL, language and availability filters inside the engine query of every retriever, because post-filtering leaks rows and returns short pages.
7. Fuse hybrid results by rank (RRF) unless you have calibrated scores, because BM25, cosine and engine scores live on different scales and drift per query.
8. Make each retriever's window deep enough (50-200) before fusion, because RRF can only promote documents some list returned (Elasticsearch's `rank_window_size` defaults to 10).
9. Treat highlights and snippets as untrusted HTML: escape the source text, then insert your own marks, because `ts_headline`, Meilisearch `_formatted` and Elasticsearch/OpenSearch highlights (unless `encoder: "html"`) carry the document's markup; App Search escapes snippets except `<em>`, still allowlist tags.
10. Keep search keys out of browsers except search-only, index-scoped, filter-embedded keys, because admin/master keys can delete or dump the index.
11. Index from a single source of truth with ids and versions, idempotent upserts and deletes, because dual writes from request handlers drift silently and deleted rows keep appearing.
12. Reindex into a new index and swap an alias/name atomically, because in-place reindexing serves half-built results and cannot roll back.
13. Version analyzers, synonyms and embedding models with the index (`embed_model`, `analyzer_v` per index), because mixing vectors or analyzers from two versions corrupts scores.
14. Log every query with result count, latency, clicked rank and filters (hashed user id, no raw PII), because zero-result and reformulation rates are your free relevance backlog.
15. Debounce autocomplete (150-250 ms) and cancel stale requests, because out-of-order responses show results for a previous prefix.

**Expert moves**
- No ranking change without the frozen judgment set: report nDCG@10, recall@50 before rerank and zero-result rate, before vs after, per query class.
- Disjunctive facets: each facet's counts use every other filter but not its own (`post_filter` + filter aggs, or one query per selected facet), after ACL filters.
- Every sort has a unique tie-breaker; cursor pagination beyond the first pages; one index version per session.
- Zero results run a cascade (spelling -> normalization -> one-way synonyms -> relaxation -> vector fallback -> honest empty page), each step labelled to the user.
- Autocomplete suggestions come only from queries with results and several distinct users, never raw logs.
- Boosts small and multiplicative after text relevance; pins per query with owner and expiry.
- Exact identifiers (SKU, code) get their own unstemmed path; vectors never replace it.

## Patterns
**Postgres hybrid in one statement (FTS + trigram + vector, RRF).**
```sql
WITH fts AS (SELECT id, row_number() OVER (ORDER BY s DESC) r FROM (
        SELECT id, ts_rank_cd(tsv, websearch_to_tsquery('simple', $1), 32) s FROM docs
        WHERE tenant_id = $3 AND tsv @@ websearch_to_tsquery('simple', $1) ORDER BY s DESC LIMIT 100) x),
trg AS (SELECT id, row_number() OVER (ORDER BY d) r FROM (                -- GiST trigram KNN
        SELECT id, name_key <-> $4 d FROM docs
        WHERE tenant_id = $3 AND name_key % $4 ORDER BY name_key <-> $4 LIMIT 100) x),
vec AS (SELECT id, row_number() OVER (ORDER BY d) r FROM (                -- HNSW; params, not a joined CTE
        SELECT id, embedding <=> $2::vector d FROM docs
        WHERE tenant_id = $3 ORDER BY embedding <=> $2::vector LIMIT 100) x)
SELECT id, sum(1.0 / (60 + r)) AS score
FROM (SELECT * FROM fts UNION ALL SELECT * FROM trg UNION ALL SELECT * FROM vec) u
GROUP BY id ORDER BY score DESC LIMIT 20;
```
`$4` is the normalized key of the raw query (same function as indexing). Details, indexes and Arabic configs: `postgres-search.md`.

**Generated weighted vector.**
```sql
ALTER TABLE docs ADD COLUMN tsv tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('simple', coalesce(title_key,'')), 'A') ||
  setweight(to_tsvector('simple', coalesce(tags_key,'')),  'B') ||
  setweight(to_tsvector('simple', coalesce(body_key,'')),  'D')) STORED;
CREATE INDEX docs_tsv ON docs USING gin (tsv);
```

**Safe highlight (TypeScript).**
```ts
const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const mark = (text: string, terms: string[]) =>              // terms already normalized + escaped for regex
  esc(text).replace(new RegExp(`(${terms.join('|')})`, 'giu'), '<mark>$1</mark>');
```

**Index sync worker (outbox).** `INSERT INTO search_outbox(entity, id, version, op)` in the same transaction as the write; a worker reads in id order, upserts/deletes by `id` with `version` guard, marks done; a nightly job compares counts and checksums per tenant and repairs.

**Autocomplete.** Separate prefix field (edge n-grams in engines; `name_key LIKE $1 || '%'` with a `text_pattern_ops` btree or trigram in Postgres), top 5-8, popularity as tie-break, debounced + `AbortController`.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| 500 on queries with `&`, `(`, `'` | Raw input to `to_tsquery` | `websearch_to_tsquery`; tokenise yourself for prefix |
| FTS index unused, seq scan | `to_tsvector(col)` without config, or config differs from the index | Explicit config, stored `tsv` column |
| Arabic query misses obvious items | `english` stemming on Arabic, no alef/ta-marbuta/diacritic folding | One normalization at both ends; `simple` or `arabic` config; trigram on keys |
| SKU/error code not found | Vector-only or stemmed search | Exact/keyword path: btree equality or `simple` config field |
| Hybrid worse than keyword alone | Score-sum fusion of uncalibrated scores, shallow windows | RRF, windows 50-200, eval before/after |
| Results from another tenant | Post-filter in app, or filter only on one retriever | Same filters inside every retriever; two-tenant test |
| Fewer results than requested with filters | ANN index then filter | pgvector iterative scan, engine pre-filter, larger `k`/`ef` |
| Deleted product still shows | Upsert-only sync, no delete events | Outbox carries deletes; tombstones; nightly diff |
| Reindex shows empty/partial index | Rebuild in place | Build new index, swap alias/name |
| Ranking slow on broad terms | `ts_rank` reads every matching `tsvector` | Rank a LIMITed candidate set, or BM25 extension/engine |
| Typo search returns noise | `similarity` threshold 0.3 on short strings, trigram on long text | `word_similarity`/`strict_word_similarity` on names only; minimum query length |
| XSS through search results | Highlight HTML inserted raw | Escape then mark; sanitize |
| Autocomplete shows stale results | Responses race | Debounce + abort previous request |
| Relevance "improves" then regresses | No fixed judgment set | Frozen eval set + CI gate on nDCG@10/recall@50 |

## Security
Baseline in `../security/MODULE.md`. Search-specific:
- Injection: SQL (`ILIKE '%${q}%'`), engine filter strings (Meilisearch `filter`, Typesense `filter_by`, ES `query_string`), regex (`~` with user patterns = ReDoS and full scans). Prefer structured filters; escape values; cap query length (e.g. 200 chars) and term count.
- Keys: Meilisearch tenant tokens / search-only keys, Typesense scoped keys with embedded `filter_by`, OpenSearch fine-grained roles. Never ship master/admin keys with `NEXT_PUBLIC_`/`VITE_` names.
- Data exposure: index only fields you would show; emails, phones and internal notes in a searchable index are discoverable by prefix guessing. Deleting a user must delete from every index (see `../privacy-compliance/MODULE.md`).
- Enumeration: rate-limit search per IP/account; facet counts can reveal hidden records unless filtered by ACL first.
- Query logs hold personal data: retention limit, hashed user ids.

## Performance
- Postgres: GIN for `tsvector` and trigram containment; GiST trigram for `ORDER BY name <-> q LIMIT n`; keep `fastupdate` on for write-heavy tables but watch `gin_pending_list_limit` spikes; `ts_headline` only on the final 10-20 rows.
- Candidate-then-rank: retrieve 100-200 by index, rank/rerank those only.
- Engines: set `searchableAttributes`/`query_by` explicitly (all fields = slower, noisier), filterable/facet fields declared ahead, `typoTolerance` off for codes.
- Measure p95 per query class (exact, broad, filtered, zero-result) with `node "${CLAUDE_SKILL_DIR}/kit/load.mjs" --routes /api/search`.
- Cache popular query+filter results with a short TTL keyed by the index version.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Relevance | eval script over the judgment set: nDCG@10, recall@50, MRR, zero-result rate vs baseline file | FAIL if any drops beyond tolerance |
| Hostile input | queries `'`, `&`, `(`, `"`, `-`, `:*`, 10 kB string, emoji, Arabic with tashkeel | no 5xx, bounded latency |
| Index use | `EXPLAIN (ANALYZE, BUFFERS)` shows Bitmap Index Scan on `docs_tsv` / trigram index | PASS/FAIL |
| Tenant isolation | same query as two tenants, intersect result ids | empty = PASS |
| Sync | create, update, delete a record, then search within the SLA | PASS/FAIL |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain search-retrieval` | no high findings |
| Gate | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` | PASS/FAIL |
Report which metrics ran on real logs and which on a synthetic set.

## Review checklist
- [ ] Judgment set exists and the change reports nDCG@10/recall@50 before and after.
- [ ] Query parsing cannot throw on user input; all values bound or escaped.
- [ ] Explicit text-search config; stored weighted `tsvector`; index used per `EXPLAIN`.
- [ ] Same tenant/ACL/language filters in every retriever.
- [ ] RRF (or justified fusion) with deep enough windows.
- [ ] Highlights escaped; no admin key in client bundles.
- [ ] Sync handles deletes, is idempotent, and has a reconciliation job.
- [ ] Reindex via alias swap; analyzer/embedding versions recorded.
- [ ] Arabic and French queries in the eval set; one normalization function both sides.

## Go deeper
- `postgres-search.md`: open for Postgres FTS configs (incl. Arabic), weights and ranking, `pg_trgm` operators and thresholds, BM25 extensions, pgvector in hybrid SQL, index maintenance.
- `engines.md`: open for choosing and configuring Meilisearch, Typesense, OpenSearch/Elasticsearch: hybrid settings, Arabic analyzers, scoped keys, sync and zero-downtime reindex.
- `relevance-evaluation.md`: open for building judgment sets, computing nDCG/recall/MRR, online metrics, synonyms and query understanding, and the tuning loop.
- `facets-autocomplete-zero-results.md`: open for disjunctive facet counts, variants/collapse, sort tie-breakers and cursors, autocomplete layers, zero-result cascade, synonyms, merchandising.
- Siblings: `rag-systems` (retrieval for LLM answers, embeddings, rerankers), `arabic-nlp` (normalization), `recommender-systems` (personalization), `databases`.

## Sources
- https://www.postgresql.org/docs/current/textsearch-controls.html
- https://www.postgresql.org/docs/current/pgtrgm.html
- https://opensearch.org/blog/introducing-reciprocal-rank-fusion-hybrid-search/
- https://www.elastic.co/docs/reference/elasticsearch/rest-apis/retrievers/rrf-retriever
- https://typesense.org/docs/30.2/api/vector-search.html
- https://www.meilisearch.com/docs/capabilities/hybrid_search/advanced/custom_hybrid_ranking.md
- https://www.meilisearch.com/docs/changelog/changelog.md
- https://www.postgresql.org/about/news/pg_textsearch-v10-3264
- https://pgxn.org/dist/pg_search/0.24.3/
