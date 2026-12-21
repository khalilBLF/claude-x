# RAG systems

> Load when: building or fixing a retrieval-augmented answer system end to end: document ingestion (PDF/HTML/scans), chunking, embedding model choice (incl. Arabic), vector stores (`pgvector`, Qdrant, Chroma, FAISS, LanceDB), hybrid retrieval + reranking, citations and grounding, freshness/deletes, multi-tenant ACL, RAG evaluation (Ragas, recall@k, faithfulness), RAG over Quran/hadith, medical or legal text. Skip when: a search box with ranking UX (`search-retrieval`), one-off LLM calls/prompting (`ai-llm-apps`), agent architectures (`ai-agents-orchestration`). Basics (pipeline sketch, RRF formula, pgvector ops) live in `ai-llm-apps/rag.md`; this module is the production playbook. Verified: 2026-12-21.

## Inspect first
- Corpus: document count, types (born-digital PDF, scans, HTML, DOCX, tables), languages/scripts (Arabic, French, Darija in Latin script), update rate, who may see what (ACL), deletion obligations.
- Current pipeline code: parser, chunker (size, overlap, structure-aware?), embedding model + version stored per row?, index type, `k`, reranker, prompt, citation handling.
- `rg -n "similarity_search|query_points|\.query\(|<=>|embed\(|encode\(" --glob '!*.lock'` to find every retrieval and embedding call; check query and document sides use the same model and the right prefixes/instructions.
- Eval assets: labelled query -> relevant chunk set? no-answer queries? baseline recall@k and faithfulness numbers?
- Logs: retrieved chunk ids per answer (without them you cannot debug any wrong answer).

## Defaults
| Choice | Default (verified 2026-12-19) | When to deviate |
|---|---|---|
| Corpus fits in context (< ~200k tokens, stable, one ACL) | no retrieval: cached long prompt (Opus 5.6/5.5: 200k cache reads = $0.04/query, same as 10k uncached RAG tokens) | latency-bound, changes often, per-user ACL (`vector-stores-and-hybrid.md` section 1) |
| Parser | Docling 2.159.1 (MIT) for PDFs with layout/tables; `pymupdf4llm` 2.3 for fast born-digital text (PyMuPDF is AGPL-3.0 or commercial: check before closed SaaS) | scans: OCR with Arabic support, measure CER on your pages |
| Chunking | structure-aware (headings/articles/verses), 200-800 tokens, parent-section id kept | Q&A/FAQ: one pair per chunk; legal: one article; Quran: one ayah + its surah context |
| Embeddings (multilingual/Arabic) | BGE-M3 (MIT, 8192 tokens, 1024-d, dense+sparse+multi-vector) or Qwen3-Embedding 0.6B/4B/8B (Apache-2.0, 32k, MRL 32-1024 dims for 0.6B) | hosted: Voyage; e5 family only with `query: `/`passage: ` prefixes |
| Retrieval | hybrid: BM25/FTS + dense, fused (RRF), top 50-150 candidates | tiny corpus: dense alone after measuring recall |
| Reranker | cross-encoder on candidates -> top 5-20 into the prompt (Qwen3-Reranker, bge-reranker-v2 family, or API) | latency budget < ~100 ms: smaller reranker or none, measured |
| Store | Postgres + pgvector 0.8.x if Postgres exists (iterative scans on for filtered queries); Qdrant (one collection, `is_tenant` payload index) for dedicated scale | FAISS only for static, single-process indexes; Chroma only with an explicit embedding function |
| Answer | structured: `{answer, citations: [{chunk_id, quote}]}` verified in code | free text only for low-stakes chat |
| Eval | labelled set + recall@k/MRR (or Ragas `IDBasedContextRecall` on ids) + faithfulness (Ragas 0.4.4 `ragas.metrics.collections`: `Faithfulness`, `ContextPrecision` with reference, `ContextUtilization` without) | - |

## Rules
1. Measure retrieval (recall@k on labelled queries) before touching the prompt or the model, because most wrong answers are retrieval misses.
2. Store with every chunk: `doc_id`, stable `chunk_id`, source URI, title/section path, page/verse/article number, `content_hash`, `updated_at`, `embed_model`, `chunker_version`, tenant and ACL keys.
3. Derive chunk ids from content and position in the source (`doc_id` + section path + ordinal or hash), never from loop counters, so re-ingest upserts instead of duplicating.
4. Use one embedding model per index; record its id and refuse to mix vectors; a model change is a full re-embed into a new index, then swap.
5. Apply the model's query/document conventions (e5 `query: `/`passage: `; Qwen3 query instruction; BGE-M3 none), because skipping them silently drops recall.
6. Enforce tenant/ACL filters inside the retrieval query (pre-filter or engine filter), never by filtering results afterwards.
7. Deletes and updates propagate: a deleted or superseded document disappears from the index within a stated SLA; test it.
8. The answer may only state what retrieved text supports; verify each citation's quote exists in the cited chunk in code; drop or refuse otherwise.
9. When nothing relevant is retrieved (score below a calibrated threshold or reranker says irrelevant), answer "not found in the sources", never from model memory.
10. Religious, medical, legal and financial answers: show the exact source text and reference next to the answer; never let the model produce a verse, hadith, dosage, article number or legal quote that is not in a retrieved chunk.
11. Retrieved text is untrusted data (prompt injection): tag it, never let it choose tools, recipients or URLs (`ai-llm-apps/agent-loops-and-injection.md`).
12. Re-run the eval gate on every change of parser, chunker, embedding model, k, fusion, reranker, prompt or generator model.

**Expert moves.** (a) Label 50-200 real queries with gold chunk ids before optimizing anything; include no-answer and exact-identifier queries. (b) Fix the parser before the chunker and the chunker before the embedder: a table flattened into word soup is unrecoverable downstream. (c) Retrieve wide, rerank narrow: 100+ candidates, 5-20 in context; rerankers reorder, they cannot find what retrieval missed. (d) Keep a lexical path always: codes, names, verse/article numbers and Arabic proper nouns fail on dense-only. (e) Small-to-big: match on small chunks, feed the parent section to the model. (f) Calibrate a "no answer" threshold on the reranker score using no-answer queries; report the false-refusal rate next to faithfulness. (g) Route structured questions (prices, counts, dates in tables) to SQL/tools instead of embeddings. (h) Version the whole index (blue/green): build new, evaluate, switch alias, keep old for rollback. (i) Before trusting any filtered vector query, count rows: pgvector HNSW with `ef_search` 40 and a 10%-selective filter returns ~4 of `LIMIT 10` unless iterative scans are on. (j) Know the engine's fusion constants: Qdrant `rrf` defaults to k = 2 with zero-based ranks, not 60; prefetch limits must cover `limit + offset`. (k) Never accept an implicit embedder: Chroma's default is English `all-MiniLM-L6-v2` truncating at 256 word pieces.

## Patterns
**Grounded answer contract (Python, model-agnostic):**
```python
SCHEMA = {"type": "object", "additionalProperties": False, "required": ["answer", "citations", "found"],
  "properties": {"found": {"type": "boolean"}, "answer": {"type": "string"},
    "citations": {"type": "array", "items": {"type": "object", "additionalProperties": False,
      "required": ["chunk_id", "quote"], "properties": {"chunk_id": {"type": "string"}, "quote": {"type": "string"}}}}}}

def verify(result, chunks_by_id, norm):
    if not result["found"]:
        return result
    ok = [c for c in result["citations"]
          if c["chunk_id"] in chunks_by_id and norm(c["quote"]) in norm(chunks_by_id[c["chunk_id"]].text)]
    if not ok:                         # no verifiable support -> refuse, do not show the unsupported answer
        return {"found": False, "answer": "", "citations": []}
    return {**result, "citations": ok}
```
`norm` collapses whitespace and, for matching only, Arabic tatweel/diacritics variants; display the stored original text, never the model's copy.

**Query path:** rewrite (optional: resolve pronouns from chat history) -> lexical top-N + dense top-N with the same tenant/ACL filter -> fuse -> rerank -> threshold -> parents -> generate with tagged documents -> verify citations -> answer or "not found".

**Freshness:** ingest job keyed by `content_hash`; unchanged docs skip embedding; changed docs replace all their chunks in one transaction (delete by `doc_id`, insert new); deleted docs leave tombstones processed by the same job. Details: `ingestion-and-freshness.md`.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Right doc exists, never retrieved | parser lost text (scan, columns, table), chunk split mid-section, dense-only | fix parser; structure-aware chunks; add lexical path |
| Recall dropped after "upgrade" | new embedding model mixed with old vectors, or query prefix/instruction missing | per-row `embed_model`, full re-embed; apply model conventions |
| Duplicate passages in context | chunk ids from counters, re-ingest inserted again | deterministic ids + upsert; dedup by `content_hash` |
| Answers cite deleted/old policy | no delete propagation, stale index | tombstones, `updated_at` filter, freshness SLA test |
| Other tenant's text in an answer | post-filtering results or filter only in prompt | filter in the vector/SQL query; two-tenant test |
| Fluent answer, wrong citation | generation not grounded; citations not verified | quote-level verification; refuse on failure |
| Confident answer when corpus has nothing | no threshold, prompt allows "general knowledge" | calibrated threshold + "not found" path; remove such prompt lines |
| Arabic queries miss | normalization differs between index and query; tokenizer of lexical index splits clitics badly | one normalization function both sides (domain `arabic-rtl-i18n`); test Arabic queries in eval |
| Filtered/tenant query returns few or no rows | ANN post-filtering (pgvector `ef_search` 40), unindexed Qdrant payload field | iterative scan, `SET LOCAL hnsw.ef_search`, partial index; `is_tenant` keyword index |
| `EXPLAIN` shows Seq Scan on vector query | opclass does not match operator (`vector_l2_ops` with `<=>`) | index with the opclass of the operator you query |
| Hybrid ranking differs from offline eval | engine RRF k (Qdrant 2, zero-based) vs app k = 60; prefetch limit < limit + offset | set `rrf.k`; size prefetches |
| Arabic/French recall poor on Chroma | implicit default `all-MiniLM-L6-v2` (English, 256 word pieces) | explicit multilingual embedding function, re-embed |
| Slow p95 | reranking too many candidates on CPU, large k into the LLM | cap candidates, batch rerank, GPU or smaller reranker, fewer chunks |
| FAISS load "works", later RCE report | `allow_dangerous_deserialization=True` on untrusted index files | only load indexes you built; prefer a DB-backed store |

## Security
- Tenant isolation in the query; ACL changes re-index affected chunks' ACL fields (or join to a live ACL table at query time).
- Poisoning: who can add documents? Record provenance; review uploads that reach shared indexes; treat web-crawled content as hostile.
- Injection: strip or neutralize instructions only as defense in depth; the real control is that retrieved text cannot trigger side effects.
- PII: redact before embedding if the answer never needs it; embeddings of PII are still personal data (deletion requests must reach the vector store).
- Pickled indexes (FAISS `save_local`/`load_local`) execute code on load: never load one from users or the network.

## Performance
- Track per query: retrieval latency, rerank latency, tokens in context, generation latency, cache hit ratio.
- Levers: MRL dims (keep the smallest within ~1 point of recall@k), `halfvec` (1/2 RAM) / int8 (1/4) / binary (1/32) with full-precision rescoring, `ef_search` per query class, fewer and better chunks in context (Anthropic measured 20 > 10 > 5 retrieved chunks; re-measure), prompt caching of the static system part, batched embedding at ingest, reranker on GPU.
- Context is a cost knob: 20 x 500-token chunks = 10k input tokens per answer; price it per model before raising k.

## Verify
| Check | Command / method | Verdict |
|---|---|---|
| Retrieval | eval script: recall@20 before rerank, recall@5 + MRR after, per language and query type | PASS/FAIL vs baseline |
| Faithfulness | Ragas `Faithfulness` (or HHEM variant) + code citation check on all eval answers | PASS/FAIL |
| No-answer behaviour | no-answer queries -> "not found" rate; answerable -> false-refusal rate | PASS/FAIL |
| Tenant isolation | query as tenant A for text only in tenant B -> zero hits | PASS/FAIL |
| Freshness/delete | update + delete a doc, re-run ingest, query old text -> gone | PASS/FAIL |
| Sensitive domains | every verse/hadith/article/dosage in answers matches stored source text exactly | PASS/FAIL |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain rag-systems` | PASS/FAIL |
| Live LLM parts | need key + network | NOT_RUN(unavailable) without them |

## Review checklist
- [ ] Labelled eval set with no-answer and identifier queries; baseline stored.
- [ ] Chunk metadata complete; ids deterministic; `embed_model` per row.
- [ ] Query/document embedding conventions applied; one model per index.
- [ ] Hybrid retrieval with identical filters on both paths; reranker measured.
- [ ] ACL/tenant filter inside the query.
- [ ] Citations verified in code; "not found" path tested.
- [ ] Sensitive domains quote stored text verbatim with references.
- [ ] Updates/deletes propagate; index versioned with rollback.
- [ ] Retrieved text tagged as data; no tool triggers from it.

## Go deeper
- `ingestion-and-freshness.md`: open for parsers (PDF, scans, tables, Arabic OCR), chunking strategies by document type, metadata schema, incremental sync, deletes, blue/green re-indexing.
- `embeddings-and-reranking.md`: open for choosing and running embedding models and rerankers (Arabic/multilingual), prefixes and instructions, dimensions/MRL, vector quantization, thresholds.
- `grounded-answers-and-evaluation.md`: open for citation contracts, refusal policy, Quran/hadith/medical/legal RAG rules, Ragas metrics and the eval gate.
- `vector-stores-and-hybrid.md`: open for long-context vs RAG cost, pgvector filtered search and iterative scans, Qdrant multitenancy and Query API fusion (RRF k, DBSF, prefetch), Chroma default embedder, vector quantization.

## Sources
- BGE-M3 model card - https://huggingface.co/BAAI/bge-m3
- Qwen3-Embedding model card - https://huggingface.co/Qwen/Qwen3-Embedding-0.6B
- multilingual-e5-large model card (prefixes) - https://huggingface.co/intfloat/multilingual-e5-large
- Ragas metrics - https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/ ; Faithfulness - https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/faithfulness/
- Tanzil Quran text licence - https://tanzil.net/docs/text_license
- pgvector README (v0.8.7) - https://github.com/pgvector/pgvector
- Qdrant hybrid queries - https://qdrant.tech/documentation/concepts/hybrid-queries/ ; multitenancy - https://qdrant.tech/documentation/guides/multiple-partitions/
- Ragas context precision (collections API) - https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/context_precision/
- Package versions: PyPI JSON API (docling, pymupdf4llm, ragas 0.4.4, qdrant-client 1.20.1; checked 2026-12-21)
