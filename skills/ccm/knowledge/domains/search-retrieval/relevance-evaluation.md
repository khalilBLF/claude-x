# Relevance: judgments, metrics, online signals, tuning loop

> Read when: someone says "search results are bad", before changing ranking, synonyms, analyzers, fusion weights or embedding models; when adding a CI gate for search quality. Verified: 2026-12-19.

## The loop
```text
collect queries -> judge (graded) -> baseline metrics -> one change -> re-measure -> ship behind flag -> online check -> keep or revert
```
One change at a time; record config hash, index version and metrics in a results file committed with the change.

## Build the query set
- Sample from logs by frequency band: ~40% head (top queries), ~40% torso, ~20% tail, plus every zero-result query class. Head queries dominate traffic, tail queries dominate complaints.
- Add designed cases: exact code/SKU, misspelling (1 and 2 edits), plural/singular, Arabic with and without tashkeel, alef variants (`أحمد`/`احمد`), `ة`/`ه`, Western vs Arabic-Indic digits, French with and without accents, arabizi, brand + attribute ("samsung 128"), filter-heavy queries, and queries whose correct answer is "nothing".
- 50-200 queries are enough to detect large regressions; 300+ for fine tuning. Freeze a holdout slice you never tune on.

## Judge
- Graded relevance 0-3: 3 exact/perfect, 2 relevant, 1 marginal, 0 irrelevant. Write a one-page guideline with examples per grade; ambiguous queries get a note on the intent you judge for.
- Pool candidates from every system you compare (top 20 of each) so a new system is not punished for finding unjudged good documents. Treat unjudged results as unknown and report the judged fraction at k.
- Two judges on 20% of queries; if agreement is poor, fix the guideline before judging more.
- LLM-as-judge can pre-label at scale; validate against human labels on a sample and keep human labels as the gate (see the ai-llm-apps evals notes).
- Store judgments as `query_id, doc_id, grade, judge, date`; documents change, so re-judge when the catalogue changes a lot.

## Offline metrics
| Metric | Answers | Use for |
|---|---|---|
| nDCG@10 | are the best documents near the top (graded) | main ranking metric |
| recall@k (k = 50-200) | did the candidate stage find the relevant docs at all | before reranking/fusion; a reranker cannot fix a miss |
| MRR | rank of the first relevant result | known-item/navigational search, autocomplete |
| precision@k | how much junk on the first page | facets/filters pages |
| zero-result rate | how often nothing comes back | analyzers, typos, synonyms |

nDCG@k with graded gains:
```python
import math
def dcg(grades): return sum((2**g - 1) / math.log2(i + 2) for i, g in enumerate(grades))
def ndcg_at_k(ranked_ids, judgments, k=10):          # judgments: {doc_id: grade}
    got = [judgments.get(d, 0) for d in ranked_ids[:k]]
    ideal = sorted(judgments.values(), reverse=True)[:k]
    return dcg(got) / dcg(ideal) if dcg(ideal) > 0 else None   # None: query has no relevant docs
def recall_at_k(ranked_ids, judgments, k=50, min_grade=1):
    rel = {d for d, g in judgments.items() if g >= min_grade}
    return len(rel & set(ranked_ids[:k])) / len(rel) if rel else None
```
- Average per query, then report the mean and the per-class breakdown (exact, typo, Arabic, descriptive, no-answer). A mean can hide a whole class falling to zero.
- No-answer queries are scored separately: correct when the engine returns nothing or the UI shows a confident "no results" message.
- Compare systems with a paired test over queries (paired bootstrap or sign test); report how many queries improved, regressed, unchanged. A +0.01 nDCG on 60 queries is noise.

## CI gate
- Store `baseline.json` (`metric -> value` per class) next to the eval script; fail when any class drops more than a tolerance (e.g. 0.02 nDCG@10 or 0.03 recall@50) or the zero-result rate rises.
- Run the gate when analyzers, synonyms, stop words, normalization, embedding model, fusion weights, ranking rules or the engine version change.
- The eval talks to a fixture index built from a fixed catalogue snapshot, so results are reproducible.

## Online signals
- Log per search: query (normalized), filters, result ids shown with ranks, latency, result count, index version, session id (pseudonymous). Per click: rank, dwell, add-to-cart/contact.
- Watch: zero-result rate, click-through rate at 1/3/10, mean reciprocal rank of clicks, reformulation rate (new query within 30 s), abandonment, search-to-conversion.
- Clicks are biased by position: do not train or judge directly on raw CTR. Use interleaving (team-draft) to compare two rankers with far less traffic than an A/B test, or randomize the top few slots on a small traffic slice to estimate position bias.
- Weekly triage: top 50 zero-result queries -> fix by synonym, normalization, content gap (nothing to sell), or spelling.

## Query understanding before ranking tweaks
- Normalization parity: the same function at index and query time; test strings with tashkeel, tatweel, presentation forms (copy-paste from PDF), zero-width and bidi marks.
- Spelling: engine typo tolerance for words; a curated "did you mean" from your own vocabulary (query logs + catalogue terms), not a generic dictionary, for brand names and darja.
- Synonyms: one-way for hyponyms (`phone -> smartphone`), two-way only for true equivalents (`tél ↔ téléphone`, `هاتف ↔ تليفون ↔ portable`). Every synonym is a ranking change: add with a test query, version the list.
- Code detection: route SKU/phone/order-id shaped input to exact lookup first.
- Intent filters: "samsung under 30000" -> brand filter + price filter only when confident; otherwise keep it as text.

## Tuning levers in order of payoff
1. Fix data: missing titles, wrong categories, missing Arabic/French names, out-of-stock items ranked first.
2. Field weights and which fields are searchable (title >> tags >> description).
3. Normalization, analyzers, typo settings per field.
4. Synonyms and spelling from logs.
5. Hybrid with RRF (adds paraphrase recall), then fusion weights.
6. Business boosts (in stock, popularity) as small multiplicative factors.
7. Reranker on the top 50-150 when latency allows.
8. Learning-to-rank only with thousands of judged or debiased-click queries and the infrastructure to retrain.

## Reporting a change
```text
change: Arabic key folds ة->ه in name_key (analyzer v4)
judged: 180 queries (holdout 40), judged fraction @10: 0.94
nDCG@10: 0.612 -> 0.655 (+0.043; 31 up, 9 down, 140 same; paired bootstrap p<0.01)
recall@50: 0.81 -> 0.86 | zero-result: 7.2% -> 5.1%
regressions: 9 queries, all ة vs ه homographs in names -> accepted / mitigated by exact-name boost
```

## Sources
- https://www.meilisearch.com/docs/capabilities/hybrid_search/advanced/custom_hybrid_ranking.md (tuning semanticRatio on representative query sets)
- https://www.elastic.co/docs/reference/elasticsearch/rest-apis/retrievers/rrf-retriever
- https://www.postgresql.org/docs/current/textsearch-controls.html
