# Choosing and evaluating Arabic embeddings and LLMs

> Read when: picking an embedding model or LLM for Arabic or darja, comparing models, building an Arabic evaluation set, reading Arabic leaderboards, estimating Arabic token costs, deciding between prompting and fine-tuning for Arabic.

## Public benchmarks and what they tell you
| Benchmark | Covers | Use it for | Blind spots |
|---|---|---|---|
| Open Arabic LLM Leaderboard v2 (Hugging Face, OALL) | native Arabic tasks: Arabic MMLU (about 15k MSA school-exam questions, 40 tasks), human-translated MMLU (57 tasks), MadinahQA (language/grammar), AraTrust (522 safety/truthfulness questions), ALRAGE (RAG over 40 Arabic books, LLM-judged), plus kept AlGhafa, Belebele (MSA and dialects), EXAMS | shortlist open models | mostly MSA; one dialect task; multiple choice dominates |
| HELM Arabic (Stanford CRFM, Dec 2025) | AlGhafa, ArabicMMLU, Arabic EXAMS, MadinahQA, AraTrust, ALRAGE, ArbMMLU-HT | comparing closed and open models with one harness | same MSA bias; v1.0.0 had a context bug fixed in v2.0.0 |
| QIMMA (TII, Apr 2026) | 14 source benchmarks, 109 subsets, 52k+ items across culture, STEM, legal, medical, safety, poetry, coding; items screened by two LLM judges then native speakers | shortlisting with fewer broken items | dropped 3.1% of ArabicMMLU (436/14,163); 88% of Arabic HumanEval+ prompts needed rewording: older scores on those sets are noisy |
| DialectalArabicMMLU (arXiv 2510.27543) | ~3k MMLU-style questions in Syrian, Egyptian, Emirati, Saudi, Moroccan (+ MSA, English) | measuring dialect drop vs MSA | no Algerian; Moroccan is the only Maghrebi proxy |
| ArabicMTEB (Swan paper) | 94 datasets, 8 embedding tasks; cross-lingual, multi-dialect, multi-domain, cultural | shortlisting embedding models | your domain and darja still need your own test |

Findings worth knowing (from the pages above):
- OALL v2 removed machine-translated tasks because translations distort meaning and miss morphology; it kept the human-translated MMLU.
- An answer-matching bug in one benchmark lowered weaker models' scores by up to 20 points: always inspect a sample of scored outputs.
- HELM Arabic: recent multilingual open-weight models (e.g. Qwen3 235B) led the open models; the older Arabic-specific open models tested (AceGPT-v2, ALLaM, JAIS, SILMA) trailed, possibly because of their age.
- QIMMA (April 2026 table): Arabic-specialised models led several cultural and language tasks, multilingual models led coding; top-3 average was Qwen3.5-397B-A17B, Karnak, Jais-2-70B-Chat. Treat as a shortlist, not a verdict.
- DialectalArabicMMLU has no Algerian split and QIMMA is not dialect-based: read any benchmark's dialect list before citing it for darja; for an Algerian product your own frozen darja set decides.
- Swan-Large (Arabic-centric) reported beating Multilingual-E5-large on most ArabicMTEB tasks; check on your data before switching.
Leaderboards move monthly; read the current table and its date, never a remembered ranking.

## In-house evaluation set (do this before choosing)
1. Collect 200-500 real items per task and variety (MSA, darja Arabic script, Arabizi, French-mixed), from the product's own traffic, with consent and PII removed.
2. For retrieval/embeddings: queries with graded relevant documents (0/1/2), including near-duplicate traps and cross-script pairs (`mli7` vs `مليح`).
3. For generation: prompts with reference answers or rubric items (correctness, variety/script match, politeness norms, no MSA drift when darja was asked).
4. Freeze the set, version it, keep it out of any training or prompt examples.
5. Score with automatic metrics where valid (exact match, Recall@k, nDCG) and native-speaker review for generation (two raters, agreement reported).
6. Report per variety and per task; a model can win MSA and lose darja.

## Embeddings
- Candidates: multilingual models (multilingual-e5 family, BGE-M3) and Arabic-centric ones (Swan); evaluate all on your set with the same normalization level and the same chunking.
- Check what the model expects: some need prefixes (`query: ` / `passage: ` for e5), others instruction strings; missing prefixes lose several points silently.
- Normalization: test raw text vs `norm_model` input; models trained on raw web text may prefer raw input.
- English-only sentence-transformers models (`all-MiniLM-L6-v2`, `all-mpnet-base-v2`) do not handle Arabic; do not use them for Arabic.
- For RAG pipelines (chunking, hybrid search, reranking, grounding) use domain `rag-systems`; this file only covers model choice for Arabic.

## LLMs
- Shortlist from current leaderboards, then run your in-house set; include at least one strong multilingual model and one Arabic-focused model.
- Measure tokens per word (fertility) for each candidate's tokenizer on your text: Arabic often needs more tokens per word than English, which changes cost and effective context length.
- Prompting tips that matter for Arabic:
  - State variety and script explicitly; give a two-line example in the target variety.
  - Ask for Western digits or Arabic-Indic digits explicitly (Algeria uses Western digits).
  - For structured output, keep JSON keys in English and values in Arabic; validate the JSON.
  - Put Arabic content in delimited blocks; bidi marks inside model output can break parsers, strip them before parsing.
- Fine-tuning: when prompting cannot fix variety drift or domain terms, fine-tune on a few thousand high-quality pairs in the target variety (process in domain `llm-finetuning` if present, else `../ai-llm-apps/MODULE.md`); evaluate on the frozen set before and after.
- Safety: test refusals and harmful content in Arabic and darja too; safety tuning is often weaker outside English (AraTrust exists for this reason).

## Classical models still win sometimes
- Short-text classification with a few thousand labels: fine-tuned Arabic BERT or DziriBERT is cheaper and often as accurate as an LLM; compare on the frozen set.
- Char n-gram linear models (TF-IDF 2-5 chars + logistic regression) are a strong, fast baseline for darja and Arabizi; always report one.

## Cost and latency
- Cost per request = tokens x price; Arabic fertility can double tokens vs an English prompt of the same meaning. Budget with measured numbers.
- Cache embeddings by normalized text hash plus model version.
- Batch embedding calls; shorten prompts by removing diacritics and tatweel where meaning allows (models usually do not need tashkeel).

## Reporting template
"Retrieval, 320 queries (MSA 120, darja-Arabic 110, Arabizi 50, French-mixed 40), nDCG@10: model A 0.71 / 0.58 / 0.33 / 0.62; model B 0.69 / 0.64 / 0.47 / 0.60. Chose B for darja and Arabizi gains; MSA loss within noise (bootstrap 95 % CI overlaps). Tokens per word on our corpus: A 1.9, B 2.6."

## Sources
- https://huggingface.co/blog/leaderboard-arabic-v2
- https://crfm.stanford.edu/2025/12/18/helm-arabic.html
- https://arxiv.org/abs/2411.01192v3
- https://huggingface.co/blog/tiiuae/qimma-arabic-leaderboard (Apr 2026)
- https://arxiv.org/abs/2510.27543v1 (DialectalArabicMMLU)
- sentence-transformers version from https://pypi.org/pypi/sentence-transformers/json (6.3.0, checked 2026-12-19)
