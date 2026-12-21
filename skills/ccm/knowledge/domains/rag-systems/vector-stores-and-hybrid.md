# Vector stores, filtering, multitenancy and hybrid fusion

> Read when: choosing or tuning the vector store (pgvector, Qdrant, Chroma, FAISS), filtered or multi-tenant vector search returns too few or wrong rows, wiring hybrid (sparse + dense) fusion inside the engine, quantizing vectors, or deciding between whole-corpus long context and retrieval. Verified 2026-12-21: pgvector README v0.8.7, Qdrant docs (multitenancy, hybrid queries), Chroma embedding-function docs, Claude pricing.

## 1. Long context or retrieval? Decide with numbers
| Corpus | Per-query cost (Opus 5.6 or 5.5, $4/MTok input, cache read $0.20/MTok) | Choose |
|---|---|---|
| <= ~200k tokens, stable, one ACL | 200k cached = $0.04 in cache reads (+ $1.00 per cache write at 1.25x, refreshed when the 5-min TTL lapses; 1 h TTL writes at 2x) | whole corpus in a cached prompt; no retrieval bugs to own |
| Any size, per-user ACL or frequent edits | each edit or ACL variant is a new cache prefix | retrieval |
| > ~200k tokens or latency-sensitive | 20 chunks x 500 tokens = 10k uncached = $0.04 | retrieval: same price as the cached 200k prompt, far lower TTFT and no TTL refresh traffic |
The two cost the same per query at Opus 5.6/5.5 prices; the decision is latency (200k input per call), freshness (any edit rewrites the cache), ACL and citation precision. Re-run the arithmetic per model: Fable 5.2 cache reads are 0.025x, most older models 0.1x.

## 2. pgvector (Postgres): the filter trap and its fixes
- Approximate indexes filter after the index scan. With HNSW and default `hnsw.ef_search` 40, a `WHERE` that keeps 10% of rows returns ~4 rows on average for `LIMIT 10`. This is the most common "RAG returns nothing for this tenant" bug.
- Fixes in order: (1) `SET hnsw.iterative_scan = strict_order` (exact order) or `relaxed_order` (faster, re-sort in an outer query); bounded by `hnsw.max_scan_tuples` (20,000) and `hnsw.scan_mem_multiplier` (1 x `work_mem`). (2) Raise `ef_search` with `SET LOCAL` inside the transaction. (3) Partial index per hot tenant/category, or list partitioning by tenant for few large tenants. (4) B-tree on the filter column when the filter is very selective: Postgres may then skip the vector index and scan exactly.
- Opclass must match the operator: `vector_l2_ops` with `<->`, `vector_cosine_ops` with `<=>`, `vector_ip_ops` with `<#>` (returns negative inner product). A mismatch silently falls back to a sequential scan: `EXPLAIN` must show the index.
- Limits per indexed type: `vector` 2,000 dims, `halfvec` 4,000, `bit` 64,000, `sparsevec` 1,000 non-zero elements. 3,072-d models need `halfvec` (or MRL truncation) to be indexed.
- Binary quantization with rescoring: `CREATE INDEX ON items USING hnsw ((binary_quantize(embedding)::bit(1024)) bit_hamming_ops);` then order the top few hundred candidates by the full vector distance in an outer query. Measure recall@k after rescoring; 1-bit works best on high-dimensional, normalized embeddings.
- HNSW build defaults `m` 16, `ef_construction` 64; the build is fast only while the graph fits in `maintenance_work_mem` (watch for the notice); raise `max_parallel_maintenance_workers` for big builds.
- Check the server's version before using iterative scans: `SELECT extversion FROM pg_extension WHERE extname = 'vector';` (managed providers lag).

## 3. Qdrant: multitenancy and the Query API
| Tenant shape | Layout |
|---|---|
| Many small, similar tenants | one collection; tenant field in payload with a keyword index `is_tenant: true` (v1.11+); every query filters on it |
| Few large tenants needing isolation | `sharding_method: "custom"` with one shard key per tenant (v1.7+) |
| Mixed and changing sizes | tiered multitenancy (v1.16+): `default` fallback shard + dedicated shards; promote a tenant around ~20,000 points; keep dedicated shards under ~1,000 per cluster |
| A handful needing strict isolation | separate collections (each adds overhead: never one per user) |
- Per-tenant HNSW: `hnsw_config.payload_m: 16` with `m: 0` builds per-tenant graphs (faster indexing); then queries without the tenant filter are slow, and `m: 0` is not exact search.
- Index every payload field you filter on: unindexed filters degrade both speed and recall of filtered HNSW search.
- BM25/sparse IDF statistics are shard-wide by default; scope them per tenant with `params.idf.corpus` (v1.19+), or one tenant's vocabulary skews another's scores.
- Hybrid in one call (v1.10+): `prefetch` a sparse and a dense query, then fuse in the outer `query`:
  - RRF: `{"rrf": {}}` uses **k = 2 with zero-based ranks**, not the k = 60 convention; set `{"rrf": {"k": 60}}` (v1.16+) when you want results comparable to an app-side RRF or to papers; `weights` per prefetch from v1.17.
  - DBSF (`"fusion": "dbsf"`, v1.11+): normalizes each list by mean and 3 standard deviations; use when score distributions are stable, RRF when they are not.
  - `offset` applies only to the outer query: every prefetch `limit` must be >= `limit + offset` or later pages come back empty.
- Multi-stage rescoring: prefetch with a cheap vector (binary, MRL-truncated, or byte), rescore with the full vector or a ColBERT multi-vector; set `m: 0` on vectors used only for rescoring to save RAM.

## 4. Chroma, FAISS, LanceDB in practice
- Chroma: a collection created without `embedding_function` silently gets `DefaultEmbeddingFunction` = `all-MiniLM-L6-v2` (384-d, English model card, truncates input past 256 word pieces). Arabic, French or long chunks lose recall with no error. Pass an explicit multilingual embedding function (or your own `embeddings=`) on both add and query, and record it.
- FAISS: in-process library, no filters, no deletes worth the name (IDMap removals), pickled LangChain wrappers execute code on load. Use it for static, single-process indexes you build yourself.
- LanceDB: embedded columnar store with versioned tables: good for local/desktop and object-storage RAG; still measure filtered recall like any ANN index.
- Whatever the engine: tenant/ACL filter in the query, deterministic ids, `embed_model` stored, alias swap for rebuilds (MODULE rules 2-7).

## 5. Fusion and candidate sizes that hold up
- App-side RRF: `score = sum 1/(k + rank)`, k = 60 (1-based ranks) is the usual baseline; fuse on `chunk_id` after applying identical filters to both lists. Engine-side fusion (Qdrant RRF, Elasticsearch/OpenSearch retrievers) follows its own k and rank base: check before comparing numbers across systems.
- Candidate window: 50-150 per retriever into fusion; a fused list shorter than the reranker's input wastes the reranker (domain `search-retrieval` has a probe for shallow RRF windows).
- Weighted fusion only after measuring: tune weights on the labelled set per language; Arabic and identifier-heavy queries usually want more lexical weight.
- Dense-only is acceptable only when recall@20 on identifier and Arabic proper-noun queries matches hybrid on your eval.

## 6. Vector quantization decision
| Method | Memory vs float32 | Use when |
|---|---|---|
| `halfvec` / float16 | 1/2 | default for > 2,000 dims in pgvector; recall loss usually unmeasurable |
| int8 / scalar | 1/4 | large collections in RAM; rescore top candidates |
| binary (1-bit) | 1/32 | > 1M vectors, high-dim normalized embeddings, always with full-precision rescoring |
| MRL truncation (e.g. 1024 -> 256) | proportional | MRL-trained models only (Qwen3-Embedding); keep the smallest dim within ~1 point of recall@k |
Always compare recall@k against the float32 baseline on the same labelled set; report the loss next to the RAM saved.

## 7. Symptom -> first three checks
| Symptom | Check first |
|---|---|
| Filtered query returns fewer than `LIMIT` rows | post-filtering on HNSW (pgvector iterative scan off); filter field not indexed (Qdrant); `ef_search` 40 |
| Vector query slow, `EXPLAIN` shows Seq Scan | opclass vs operator mismatch; casting the column; dims over the index limit |
| One tenant's results look like another's vocabulary | shard-wide IDF for sparse/BM25; tenant filter missing on one retriever of the hybrid pair |
| Hybrid scores differ from the paper/app | engine RRF k (Qdrant 2, zero-based) vs your k = 60; DBSF vs RRF |
| Page 2 of hybrid results empty | prefetch `limit` < `limit + offset` |
| Arabic/French recall poor on Chroma | implicit `all-MiniLM-L6-v2` default embedding |

## Sources
- pgvector README (v0.8.7: defaults, iterative scans, limits, binary quantization) - https://github.com/pgvector/pgvector
- Qdrant multitenancy guide - https://qdrant.tech/documentation/guides/multiple-partitions/
- Qdrant hybrid and multi-stage queries - https://qdrant.tech/documentation/concepts/hybrid-queries/
- Chroma embedding functions (default model) - https://docs.trychroma.com/docs/embeddings/embedding-functions
- all-MiniLM-L6-v2 model card (256 word pieces, 384-d) - https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2
- Claude pricing (cache read multipliers) - https://platform.claude.com/docs/en/about-claude/pricing
