# Grounded answers, sensitive domains and the RAG eval gate

> Read when: designing citations, refusal ("not found") behaviour, RAG over Quran/hadith/tafsir, medical or legal content, or building the evaluation set and CI gate (recall@k, faithfulness, Ragas). Verified: 2026-12-19 (Ragas 0.4.4 docs, Tanzil licence page).

## 1. The grounding contract
1. Retrieval returns chunks with ids and stored original text.
2. The model returns structured output: `found`, `answer`, `citations[{chunk_id, quote}]` (domain `ai-llm-apps` for structured outputs on Claude).
3. Code verifies: every `chunk_id` was in the context; every `quote` is a substring of that chunk after a matching-only normalization; the answer is non-empty only if at least one citation survives.
4. UI renders the stored source text (not the model's quote) with its reference and a link to the source.
5. Failed verification -> "not found in the sources" (and log it as an eval case).

Prompt lines that make this work: say the documents are the only allowed source; say what to output when they do not contain the answer; ask for quotes before the answer on long contexts; forbid adding references that are not in the documents. Remove any line inviting "use your general knowledge" for grounded features.

Citations APIs (Claude Citations) give `cited_text` spans tied to provided documents; still check in code that the cited document is the one you expect, and note Claude citations cannot be combined with structured outputs.

## 2. Refusal policy (decide it explicitly, test both directions)
| Case | Behaviour |
|---|---|
| No chunk above threshold | "not found in the sources" + suggest rephrasing or where to look |
| Chunks found but they do not answer | same; never stitch a plausible answer from near-misses |
| Sources conflict | show both with references and dates; do not pick silently |
| Question outside scope (medical diagnosis, fatwa, legal advice for a specific case) | give sourced general information if allowed, then direct to a qualified person |
| Emergency signals (self-harm, overdose, chest pain) | emergency guidance first, no retrieval needed |
Track two numbers: false-answer rate on no-answer queries (must be near 0 for sensitive domains) and false-refusal rate on answerable queries (product quality).

## 3. Quran, hadith and religious text
- Source text: a verified digital text with a clear licence. Tanzil's Quran text may be copied and distributed verbatim, "CHANGING IT IS NOT ALLOWED", with the source credited and a link to tanzil.net; keep its copyright notice with the data.
- Key every ayah by `surah:ayah`; store the full diacritized text for display and a stripped copy for search. The model never writes ayah text or numbers: the app inserts them from the store by key.
- Translations and tafsir are separate sources with their own authors and licences; label which translation is shown.
- Hadith: store collection, edition, book/chapter and the number as that edition numbers it (numbering differs between editions and websites), and the grading only if your source states it, with who graded it. Never let the model assign authenticity.
- Rulings (fatwa) questions: show relevant sourced texts and scholarly sources you hold; state that rulings depend on qualified scholars; do not generate rulings.
- Verification test: for every eval answer, each displayed verse/hadith must byte-match the stored text for its key.

## 4. Medical content
- Sources: dated guidelines and product labels with version; store `published_at` and jurisdiction.
- Dosages, contraindications and interactions only as quoted text from a source, with the source and date; no arithmetic on doses by the model (weight-based dosing etc. goes to validated code or a clinician).
- Patient-specific questions: general sourced information plus "consult a clinician"; emergencies first.
- Keep personal health data out of prompts and logs unless the product is built and contracted for it.

## 5. Legal content
- Store jurisdiction, law name, article number, version/effective date, and the repeal/amendment status; answer with the version in force at the date the user asks about (default today) and say which.
- Article numbers and quotations come from chunks only; cross-references ("see article 12") should trigger retrieval of that article, not the model's memory.
- Laws change: freshness SLA and a source-of-truth feed; mark answers with the consolidation date of the text used.
- Not legal advice for a specific case: provide the texts and suggest a qualified lawyer.

## 6. Building the eval set
- 50-200 real or realistic queries per language, each labelled with gold `chunk_id`s (or `doc_id` + section) and the expected key facts.
- Mix: direct lookups, paraphrases, exact identifiers (article 42, 2:255, error codes), multi-hop (needs two chunks), comparisons, no-answer queries (10-20%), adversarial (instructions planted in documents), Arabic without diacritics, Darija/Arabizi, French.
- Generate candidates from chunks with an LLM, then have a human fix and approve; synthetic-only sets overestimate quality.
- Freeze a held-out subset you do not look at while tuning.

## 7. Metrics and tools
| Layer | Metric | Tool |
|---|---|---|
| Retrieval | recall@k (k=20 pre-rerank, 5 post), MRR, nDCG when graded | plain script over the labelled set |
| Grounding | citation validity (code), faithfulness = supported claims / claims | code + Ragas `Faithfulness` |
| Answer | key facts present, correct refusal | code checks + validated judge |
| Context quality | context precision / recall | Ragas `ContextPrecision` and `ContextRecall` (need `reference`); `ContextUtilization` scores precision against the response when no reference exists |
| Retrieval, no LLM | recall on ids | Ragas `IDBasedContextRecall` (`retrieved_context_ids` vs `reference_context_ids`), legacy `ragas.metrics` API, deterministic and free |
| Robustness | noise sensitivity (wrong claims induced by irrelevant chunks) | Ragas noise-sensitivity metric; check the class path in your installed version |

Ragas 0.4 API (collections, recommended; the older `SingleTurnSample` + `single_turn_ascore` API is deprecated in 0.4 and removed in 1.0):
```python
from ragas.llms import llm_factory
from ragas.metrics.collections import Faithfulness
scorer = Faithfulness(llm=llm_factory("<judge-model>", client=async_client))
r = await scorer.ascore(user_input=q, response=answer, retrieved_contexts=[c.text for c in ctx])
print(r.value)
```
`FaithfulnesswithHHEM` swaps the LLM claim check for Vectara's open HHEM-2.1 classifier (cheap, CPU-capable). Judge-based metrics are themselves models: validate them on 50-100 human-labelled answers per language before gating on them; Arabic judgments need an Arabic-capable judge and Arabic-speaking labellers.

## 8. The gate
```text
evals/rag/queries.jsonl      {id, query, lang, gold_chunks, expect: {facts, refuse}}
evals/rag/run.py             retrieval metrics + answers + verification -> results/<ts>.json
evals/rag/baseline.json      accepted metrics per language and query type
fail if: recall@20 drops > 2 pts, faithfulness drops, false-answer on no-answer > target,
         any sensitive-domain quote mismatch, or p95 latency/cost over budget
```
No key or network in CI: run retrieval metrics (local models or recorded embeddings) and report generation metrics as NOT_RUN(unavailable), never PASS.

## Sources
- Ragas available metrics - https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/
- Ragas Faithfulness (collections API, HHEM variant, legacy deprecation) - https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/faithfulness/
- Tanzil Quran text licence - https://tanzil.net/docs/text_license
- Claude citations - https://platform.claude.com/docs/en/build-with-claude/citations
