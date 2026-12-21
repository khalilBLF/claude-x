# Embeddings and reranking (multilingual and Arabic)

> Read when: choosing an embedding model or reranker, adding Arabic/French/Darija support, wiring query vs document prefixes or instructions, picking dimensions, quantizing vectors, or calibrating a "no relevant result" threshold. Verified: 2026-12-19 on model cards (BGE-M3, Qwen3-Embedding, multilingual-e5-large) and PyPI (sentence-transformers 6.3.0, FlagEmbedding 1.4.2).

## 1. Candidate models (shortlist, then measure on your data)
| Model | Licence | Max tokens | Dims | Notes |
|---|---|---|---|---|
| BAAI/bge-m3 | MIT | 8192 | 1024 | 100+ languages; dense, sparse and multi-vector (ColBERT-style) from one model; no query prefix needed |
| Qwen3-Embedding 0.6B / 4B / 8B | Apache-2.0 | 32k | up to 1024 (0.6B), MRL from 32 | 100+ languages; queries need a task instruction `Instruct: {task}\nQuery:{q}`, documents none; write instructions in English even for Arabic queries; 8B ranked first on MTEB multilingual (June 2025) |
| intfloat/multilingual-e5-large | MIT | 512 | 1024 | every input must start with `query: ` or `passage: `; omitting them degrades results; 512-token cap forces small chunks |
| Voyage `voyage-4` family (hosted) | commercial API | see provider | see provider | the provider Anthropic's docs point to; input_type query/document |
| Qwen3-Reranker 0.6B/4B/8B | Apache-2.0 | - | - | pairs with Qwen3-Embedding |
| bge-reranker (v2 family) | see card | - | - | cross-encoders recommended by BGE-M3 card after hybrid retrieval |

Leaderboards rank averages over many tasks; your corpus (Arabic legal text, Darija chat, French manuals) can reorder them. Decide with your own labelled queries: recall@20 and MRR per language.

## 2. Query/document conventions (the silent recall killer)
```python
from sentence_transformers import SentenceTransformer
# e5: prefixes on both sides
e5 = SentenceTransformer("intfloat/multilingual-e5-large")
q = e5.encode(["query: ما هي مدة الإشعار قبل الفسخ؟"], normalize_embeddings=True)
d = e5.encode(["passage: " + t for t in docs], normalize_embeddings=True)

# Qwen3-Embedding: instruction on queries only (the model ships a "query" prompt)
qw = SentenceTransformer("Qwen/Qwen3-Embedding-0.6B")
q = qw.encode(queries, prompt_name="query")
d = qw.encode(docs)
```
- Use the same normalization (`normalize_embeddings=True`) for documents and queries and the matching distance (cosine or inner product on normalized vectors).
- Custom instruction per task for Qwen3 (`prompt="Instruct: Given a legal question, retrieve the article that answers it\nQuery:"`): measure against the default.
- Symmetric tasks (dedup, clustering) with e5: `query: ` on both sides.

## 3. Arabic and mixed-script specifics
- Normalize for matching (alef forms, taa marbuta, alef maqsura, tatweel, optional diacritics) identically at index and query time for the lexical path; for the dense path test both raw and normalized text on your eval, models were trained mostly on raw text.
- Darija in Latin script (Arabizi: "3lach", "kifach") and code-switching with French: add such queries to the eval; dense multilingual models handle them unevenly; a lexical path with transliteration variants or query rewriting (LLM converts Arabizi to Arabic script) can close the gap.
- Quran/classical text with full diacritics vs user queries without: index a diacritics-stripped search copy, display the original.
- Tokens per word are higher for Arabic: a 512-token model (e5) truncates Arabic chunks earlier than English ones of the same character length.

## 4. Dimensions and vector storage
- Start with the model's full dimension; with MRL models (Qwen3-Embedding) try 512/256 and keep the smallest that holds recall within ~1 point.
- pgvector: `vector` indexes up to 2,000 dims, `halfvec` up to 4,000 (see `ai-llm-apps/rag.md`); half precision usually costs nothing measurable.
- Binary or int8 quantization of vectors with a full-precision rescoring step on the top few hundred cuts memory 4-32x; measure recall@k after rescoring.
- Store `embed_model` (repo + revision) and `dims` per row; refuse queries against an index built by another model.

## 5. Reranking and thresholds
- Rerank 50-150 fused candidates, keep 5-20. Batch pairs; on CPU a large cross-encoder over 150 pairs can take seconds: measure p95.
- Score threshold for "not found": collect reranker scores for gold chunks of answerable queries and for top results of no-answer queries; pick the threshold that meets your false-answer target (for sensitive domains, favour refusals) and re-check after any model change.
- Rerankers are language-sensitive too: evaluate Arabic and French separately.
- LLM-as-reranker (listwise) is accurate but slow and costly; keep it for low-volume, high-stakes queries.

## 6. Running embeddings in production
- Local: `sentence-transformers` 6.3.0 or a serving engine with an embeddings endpoint (vLLM `/v1/embeddings`, llama.cpp embeddings, Ollama `/api/embed`); batch at ingest, single at query.
- Load the model once per process (not per request); warm it up at start.
- Pin model revision; a silently updated model card weights file changes every vector.
- Hosted: respect input-type flags, batch limits and rate limits; store which provider model and date produced each vector.

## 7. Symptom -> first three checks
| Symptom | Check first |
|---|---|
| Arabic queries return French/English docs | no language filter when user expects same-language answers; model weak on Arabic; query instruction missing |
| Good on short queries, bad on long ones | model max tokens truncating queries/chunks; chunk too long |
| Scores all ~0.8, no separation | missing prefixes/instructions; unnormalized vectors with cosine; wrong pooling |
| Recall fine, answers wrong | reranker or context assembly; see grounding file |
| Index rebuild changed results unexpectedly | model revision not pinned; normalization changed |

## Sources
- BGE-M3 - https://huggingface.co/BAAI/bge-m3
- Qwen3-Embedding-0.6B - https://huggingface.co/Qwen/Qwen3-Embedding-0.6B
- multilingual-e5-large - https://huggingface.co/intfloat/multilingual-e5-large
- sentence-transformers on PyPI - https://pypi.org/project/sentence-transformers/
