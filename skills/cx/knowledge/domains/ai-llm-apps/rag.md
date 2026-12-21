# RAG: retrieval that can be measured (verified 2026-12-18)

Open when building or debugging retrieval-augmented generation. Most "the model hallucinates" bugs in RAG are
retrieval misses: measure retrieval separately from generation before touching the prompt.

## Decide whether you need RAG at all
- Knowledge base under ~200k tokens: put it all in a cached prompt first (Anthropic's Contextual Retrieval post); with
  1M context models the bar is higher, but cost and latency per call still argue for retrieval beyond a few hundred k.
- Structured questions (prices, stock, orders): SQL/tool call, not embeddings.
- Exact identifiers (part numbers, error codes, article numbers): keyword search (BM25 / Postgres FTS) must be in the mix.

## Pipeline (default)
```text
ingest: parse -> clean -> chunk (structure-aware) -> contextualize (optional) -> embed + BM25 index -> store with metadata
query:  rewrite (optional) -> BM25 top-k  +  vector top-k  -> fuse (RRF) -> rerank top ~150 -> top ~20 -> generate with citations
```
Anthropic's measured results (top-20 retrieval failure rate): contextual embeddings -35%, + contextual BM25 -49%,
+ reranking -67%; 20 chunks beat 10 or 5 in their tests. Treat these as direction, re-measure on your corpus.

## Chunking
- Split on document structure (headings, articles, sections, functions), then cap size; never fixed character
  windows across headings. Keep a small overlap only when sentences straddle boundaries.
- Store with every chunk: `doc_id`, `chunk_id`, source URL/path, title, section path, page, `updated_at`, tenant,
  language, and an access-control key. Citations and deletes depend on these.
- Contextual retrieval: prepend a 50-100 token LLM-written note situating the chunk in its document, before both
  embedding and BM25 indexing. Use prompt caching on the full document while generating notes for its chunks.
- Re-chunk and re-embed when the chunker or embedding model changes: store `embed_model` and `chunker_version` per
  row and refuse to mix vectors from different models in one index.
- Arabic: normalize consistently at index and query time (alef variants, taa marbuta/haa, yaa/alef maqsura, strip
  tatweel and, for search only, diacritics). Keep the original text for display and citation. Whether your Postgres ships
  an Arabic text-search config depends on version/build: list them (`\dF`) and test; a `simple` config plus
  normalization is a predictable baseline. Mixed Darija/French/Arabic corpora need multilingual embeddings: evaluate
  on your own queries.

## Embeddings
- Anthropic has no embedding model; its docs point to Voyage (`voyage-4`, `voyage-4-large`, `voyage-4-lite`,
  `voyage-code-4` for code; `voyage-4-nano` is open weights, Apache-2.0). Local option: a sentence-transformers model
  (`sentence-transformers` 6.3.0 on PyPI, 2026-11).
- Use the model's query vs document input types where it has them. Normalize vectors if you use inner product.
- Dimensions: pick the smallest that holds recall on your eval; pgvector indexes `vector` up to 2,000 dims and
  `halfvec` up to 4,000.

## Hybrid search and fusion
Reciprocal Rank Fusion is robust and needs no score calibration:
```text
score(d) = sum over lists L of 1 / (k + rank_L(d))     # k = 60 is the common default; tune on evals
```
Run both retrievers with the same filters (tenant, language, ACL). Fuse on `chunk_id`. Then rerank with a
cross-encoder or a reranking API; rerankers fix ordering, they cannot recover documents neither retriever found.

## pgvector (Postgres) - current README v0.8.7
```sql
CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE chunks (id bigserial PRIMARY KEY, tenant_id bigint NOT NULL, body text NOT NULL,
  embedding vector(1024) NOT NULL, tsv tsvector GENERATED ALWAYS AS (to_tsvector('simple', body)) STORED);
CREATE INDEX ON chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX ON chunks USING gin (tsv);
SELECT id FROM chunks WHERE tenant_id = $1 ORDER BY embedding <=> $2 LIMIT 50;
```
- Operators: `<->` L2, `<=>` cosine distance, `<#>` negative inner product (multiply by -1). The ops class must match
  the operator or the index is not used (`EXPLAIN` shows a Seq Scan).
- HNSW defaults: `m` 16, `ef_construction` 64, `hnsw.ef_search` 40. Raise `ef_search` for recall
  (`SET LOCAL hnsw.ef_search = 100` inside the transaction).
- Filtered queries: the filter applies after the approximate scan, so `LIMIT 50` with a selective `WHERE` can
  return fewer rows. Enable `SET hnsw.iterative_scan = relaxed_order` (or `strict_order`); bounded by
  `hnsw.max_scan_tuples` (default 20,000). For very selective tenants, a partial index or partitioning per tenant.
- IVFFlat: build after loading data; `lists` about rows/1000 up to 1M rows, sqrt(rows) above; `ivfflat.probes`
  start at sqrt(lists).
- Build speed: HNSW builds fast only when the graph fits in `maintenance_work_mem`; watch for the notice.
- Managed Postgres (Supabase, Neon, RDS) ship pgvector but the version varies: `SELECT extversion FROM pg_extension
  WHERE extname = 'vector';` before using iterative scans or newer types.

## sqlite-vec (local, single file)
- `sqlite-vec` 0.1.9 on PyPI (released 2026-03-31; still pre-1.0, so pin it and re-check the API on upgrade).
- Good for desktop/offline apps, tests, and small corpora; combine with SQLite FTS5 for the BM25 side.
- Brute-force or small-index search: fine to tens/hundreds of thousands of vectors; measure query time on target
  hardware (a cheap laptop or a Raspberry-class device, not your dev machine).

## Generation with citations
- Pass chunks as tagged documents with IDs: `<document index="n"><source>...</source><document_content>...`.
- Ask for an answer that cites chunk IDs, or use the Citations API (`cited_text` costs no output tokens; not
  combinable with structured outputs). Verify in code that every cited ID was in the context.
- Instruct the fallback explicitly: when the documents do not contain the answer, say so. Test it with questions
  whose answers are absent.
- Religious/medical/legal corpora: show the source passage and reference next to the answer; never let the model
  supply a reference (verse, hadith, article, dosage) that is not in the retrieved text.

## Evaluation (do this before tuning prompts)
- Build 50-200 real queries with the IDs of the chunks that answer them (labelled by a human, or generated from
  chunks then reviewed). Include no-answer queries and exact-identifier queries.
- Retrieval metrics per configuration: recall@k (did any gold chunk appear in top k), MRR (rank of first gold),
  nDCG@k when grades exist. Track recall@20 before rerank and recall@5 after rerank.
- Generation metrics: faithfulness (every claim supported by cited chunks), answer correctness vs reference,
  citation validity (cited IDs exist and contain the claim), correct refusal on no-answer queries. Use binary
  judgments, validated against human labels (`evals.md`).
- Regression gate: store the metrics as a baseline file; fail CI when recall@k or faithfulness drops beyond a set
  tolerance. Re-run whenever chunker, embedding model, k, fusion, reranker, or prompt changes.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Correct doc exists, never retrieved | chunk split mid-section, no keyword path, query wording mismatch | structure-aware chunks, add BM25, contextualize chunks |
| Exact codes/numbers not found | vector-only search | hybrid with BM25/FTS |
| Fewer results than LIMIT with filter | post-filtering on ANN index | iterative scan, partial index, or larger candidate pool |
| Index ignored, slow queries | operator/opclass mismatch, cast on column | match `vector_cosine_ops` with `<=>`; check `EXPLAIN` |
| Recall dropped after "small" change | new embedding model mixed with old vectors | per-row `embed_model`; full re-embed |
| Other tenant's data in answers | filter applied after retrieval or in prompt | filter inside the SQL query, test with two tenants |
| Answer cites a source that says otherwise | generation not grounded | quote-first prompting, citation validation in code |
| Arabic queries miss obvious matches | inconsistent normalization between index and query | one normalization function used at both ends |

## Sources
- Contextual Retrieval (Anthropic) - https://www.anthropic.com/engineering/contextual-retrieval
- Embeddings (Claude docs) - https://platform.claude.com/docs/en/build-with-claude/embeddings
- Citations (Claude docs) - https://platform.claude.com/docs/en/build-with-claude/citations
- pgvector README - https://github.com/pgvector/pgvector
- Claude cookbooks, RAG recipes (MIT) - https://github.com/anthropics/claude-cookbooks
- Hamel Husain, AI Evals FAQ (cosine similarity useful for retrieval; generic metrics not) - https://hamel.dev/blog/posts/evals-faq/
- sqlite-vec on PyPI - https://pypi.org/project/sqlite-vec/
