# Recommender systems

> Load when: "recommended for you", "similar items", "customers also bought", feeds, home-page ranking, next-basket, re-ranking; collaborative filtering, matrix factorization, ALS, EASE, item-kNN, two-tower / dual encoder, SASRec and sequential or generative recommenders, candidate generation + ranking, implicit feedback, cold start, popularity bias, recsys offline metrics (Recall@K, NDCG@K, coverage), recommender A/B tests; libraries `implicit`, `torchrec`, `recbole`, `lightfm`, `faiss` for item vectors; tables like `interactions`, `events`, `impressions`. Skip when: a search box with a typed query (`../search-retrieval/MODULE.md`), generic tabular ML (`../data-ml/MODULE.md`), LLM RAG (`../ai-llm-apps/MODULE.md`). Pairs with: `../data-ml/MODULE.md`, `../data-engineering/MODULE.md`, `../search-retrieval/MODULE.md`, `../privacy-compliance/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. The decision the list drives and its surface: home feed, item page "similar", cart add-ons, email. Each surface has its own objective and its own metric; one model for all is a smell.
2. What is logged: impressions (what was shown, position, surface, model version) or only clicks/purchases. Without impressions you cannot compute CTR, learn negatives, or debias later. Missing impression logging is the first ticket.
3. Interaction table shape: `user_id, item_id, ts, event_type, value`; counts of users, items, events; median events per user; share of items with < 5 events (the long tail); dedupe rule.
4. How the current split works: random rows (leaks the future), per-user leave-last-out, or a global time cutoff.
5. Catalogue churn: how many new items per day and how long items live (news hours, fashion weeks, groceries years). This decides whether content features are mandatory.
6. Business filters applied after the model: out of stock, region, age-gated, already bought, blocked sellers. Filtering after a top-10 cut empties lists.
7. Serving path and latency budget (p99), batch vs online, how fresh user state must be.
8. Sandbox reality: no production logs, no GPU. Prove logic on a public or synthetic dataset; online results are `NOT_RUN(unavailable)`.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| First baseline | Popularity in a recent window (last 7-30 days) per segment, then item-item co-occurrence | always ship and keep these as the bar to beat |
| Implicit CF | `implicit` 0.7.3 (verified 2026-12) ALS or BPR on a users x items CSR matrix with BM25 or log weighting | GPU build only on a CUDA host |
| Strong linear model | EASE (closed form, item x item) when items <= ~50k | ALS/two-tower when the item Gram matrix will not fit in RAM |
| Large catalogues / content features | Two-tower retrieval (PyTorch; TorchRec 1.10.0 verified 2026-12 for sharded embeddings) + ANN (`faiss`, pgvector) | stay with CF while there is no cold-start pain |
| Sequential (next item, next basket, sessions) | co-visitation, then SASRec trained with full-catalogue cross-entropy (or gBCE + many negatives) | generative (HSTU, Semantic IDs) only with very large traffic and GPU serving |
| Ranking stage | Gradient-boosted ranker (LightGBM `lambdarank` / XGBoost `rank:ndcg`) over 100-1000 candidates | deep ranker only with a lot of traffic and features |
| Offline metric | Recall@K and NDCG@K on full catalogue ranking, time-based split, plus coverage and popularity lift | sampled metrics never |
| Online test | A/B with user-level randomization, pre-registered primary metric, guardrails | interleaving for fast ranker comparison |
| Research framework | RecBole 1.2.1 (last release 2025-02) for quick comparisons only | not a production dependency |
| Avoid | LightFM 1.17 (last release 2023-03), NVIDIA merlin-models / Transformers4Rec (last 2024-01), hnswlib for new code (last 2023-12) | legacy code only; RecTools 0.19 / Cornac 3.4 are maintained toolkits (PyPI 2026-12-21) |

## Rules
1. Beat popularity and item-kNN before anything else, on the same split and metric, because published neural recommenders often lose to tuned simple baselines (Dacrema et al.: 6 of 7 reproducible neural methods lost to kNN or graph heuristics).
2. Split by time: train on events before a cutoff, test on users' events after it; never random rows, because co-occurrence with future events inflates every metric.
3. Rank against the whole catalogue (minus items the user already consumed when the product hides them), never 100 sampled negatives, because sampled metrics can reverse model order and collapse towards AUC (Krichene and Rendle, KDD 2020).
4. Log impressions with position, surface, model version and request id; join outcomes to impressions, because clicks without exposure cannot tell "disliked" from "never shown".
5. Treat implicit feedback as confidence, not ratings: weight by BM25, `log1p(count)` or recency decay; cap power users (one bot with 50k plays dominates factors).
6. Apply hard business filters before the final cut and over-fetch (ask the retriever for 3-5x K), because post-filtering a top-K list ships 2-item carousels.
7. Every candidate source has a fallback chain: personal -> segment popular -> global popular, so a cold or unknown user never gets an empty list.
8. Measure what the model does to the catalogue: coverage (share of items ever recommended), Gini of exposure, average item popularity of recs vs of consumption. A model that only re-sells the top 1% is a popularity model with a GPU bill.
9. Break feedback loops on purpose: keep a small exploration slice (epsilon or Thompson on a few slots) and log propensities, because training only on your own recommendations narrows taste every retrain.
10. Retrain and evaluate on a schedule tied to catalogue churn, and compare against the previous model on the latest time window before swapping.
11. Online wins are judged on the business metric over at least one full weekly cycle with user-level randomization; offline lift is a filter, not a verdict.
12. Keep user ids out of item-side features and personal data out of item embeddings shared with other tenants; honour "do not personalise" and deletion requests in features and retrained models.

**Expert moves**
- Choose K by the surface: evaluate @K equal to what the user can see (mobile carousel 4-6, email 3-5, feed 20).
- Two-stage budgets: retrieval recall@500 decides the ceiling; ranking quality decides order. Measure both separately before tuning either.
- In-batch softmax for two-tower needs logQ correction (subtract log sampling probability of each item), or popular items are over-penalised.
- Use a time-decay half-life matched to the domain (news hours, fashion 2-4 weeks, groceries months) instead of all-time counts.
- Repeat consumption is a feature, not a bug, in grocery, music and food: decide per surface whether to filter seen items.
- Smooth every ratio you rank by (CTR, conversion) with a Bayesian prior; raw 1/1 beats 900/1000.
- Debug with three users you understand (heavy, light, new) and eyeball lists before trusting any metric.
- A sequential baseline trained with BCE and one negative per positive is crippled (overconfidence): train SASRec with softmax CE over the catalogue before claiming a new architecture wins (Klenitskiy and Vasilev 2023; gSASRec, RecSys 2023).

## Patterns
**Leak-free time split and full-ranking Recall@K (pandas + implicit).**
```python
cut = events.ts.quantile(0.9)                      # global cutoff, no future in train
train, test = events[events.ts < cut], events[events.ts >= cut]
test = test[test.user_id.isin(train.user_id) & test.item_id.isin(train.item_id)]
uix = {u: i for i, u in enumerate(train.user_id.unique())}
iix = {t: i for i, t in enumerate(train.item_id.unique())}
X = sp.csr_matrix((np.log1p(train.value), (train.user_id.map(uix), train.item_id.map(iix))),
                  shape=(len(uix), len(iix)))      # users x items (implicit >= 0.5)
model = AlternatingLeastSquares(factors=64, regularization=0.05, iterations=20, random_state=0)
model.fit(bm25_weight(X, K1=100, B=0.8).tocsr())
truth = test.groupby("user_id").item_id.apply(lambda s: {iix[i] for i in s})
users = np.array([uix[u] for u in truth.index])
ids, _ = model.recommend(users, X[users], N=20, filter_already_liked_items=True)
recall = np.mean([len(set(r) & t) / min(len(t), 20) for r, t in zip(ids, truth)])
```
Set `OPENBLAS_NUM_THREADS=1` (implicit warns: BLAS threads fight its own). Report popularity's recall on the same users next to it.

**Smoothed CTR for "trending".** `score = (clicks + a) / (impressions + a + b)` with `a/(a+b)` = global CTR and `a+b` = 20-100 pseudo-impressions; time-decay both counts.

**Candidate generation + ranking.** Sources (co-visitation, ALS, two-tower ANN, recent popular, same-category) -> union with source tags -> filters -> ranker with features (source scores, item age, price, user-item affinity, position-debiased CTR) -> diversity re-rank (MMR or per-category caps) -> exploration slots -> log impressions.

**Item-to-item "also bought".** Co-occurrence within session or 24 h window, normalised (`cooc / sqrt(n_i * n_j)` or lift), minimum support (>= 3 co-buyers), excluding the item itself and its exact variants.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Offline NDCG great, A/B flat or negative | random split leak, sampled negatives, or metric @K not what users see | time split, full ranking, K = visible slots; compare to popularity |
| Same 20 bestsellers for everyone | popularity bias, no regularization on item bias, implicit weights unscaled | BM25/log weighting, coverage metric, diversity re-rank, exploration |
| Recommends what the user just bought | no seen-filter for non-repeat categories | filter by category repeatability; `filter_already_liked_items` |
| Empty or 2-item carousels | business filters after the top-K cut | over-fetch 3-5x, filter, then cut; fallback chain |
| New items never appear | pure CF, no content features, no exploration | content tower or metadata kNN; boosted exploration slots for new items |
| implicit results nonsense after upgrade | matrix passed items x users (pre-0.5 orientation) | fit on users x items CSR; recommend with the user's row |
| ALS training slow and erratic on CPU | BLAS threadpool contending | `OPENBLAS_NUM_THREADS=1` / `threadpoolctl` |
| Two-tower favours niche items or kills popular ones | in-batch negatives without logQ, or over-corrected | logQ correction with estimated item frequency; mixed negatives |
| Cosine scores out of range / ANN order wrong | inner-product index on unnormalised vectors | L2-normalise both towers or use an L2 index consistently |
| Metrics drift down each retrain | feedback loop: training only on own exposures | exploration slice, propensity logging, IPS-weighted evaluation |
| "Trending" shows items with 1 view | unsmoothed CTR | Bayesian smoothing, minimum impressions |
| New sequential model "beats SASRec" by 20 %+ | SASRec baseline trained with one-negative BCE | retrain SASRec with full CE or gBCE + many negatives, same split |
| A/B "significant" every day then gone | peeking, session-level units, novelty effect | fixed horizon or sequential test, user-level unit, run >= 1-2 weeks |

## Security
- Shilling/fake engagement: rate-limit and dedupe events per user/device/IP, discount new accounts, cap per-user weight, monitor sudden co-occurrence spikes between unrelated items.
- Personal data: interaction logs are personal data under GDPR and Algeria's Law 18-07 (`../privacy-compliance/MODULE.md`); minimise retention, honour deletion in training snapshots, never expose "people who viewed X also viewed Y" for sensitive categories (health, religion) without review.
- Recommendations can leak: a user's own history shown on shared screens, or rare co-occurrence revealing another user's purchases; require minimum support before showing item-to-item pairs.
- Vector stores and feature stores: tenant id in every key and filter (`../security/MODULE.md`).
- Do not load untrusted pickled models (`../data-ml/MODULE.md`).

## Performance
- Precompute: nightly top-N per user for heavy users, on-the-fly for others from item vectors; cache per (user, surface, model version) with short TTL.
- ANN: HNSW or IVF in faiss/pgvector over item vectors; recall@100 of ANN vs exact >= 0.95 on a sample before trusting it.
- EASE needs an items x items dense inverse: memory 8 x I^2 bytes (50k items = 20 GB): above that, prune to items with support or switch to ALS.
- Batch `recommend` calls (pass arrays of users) instead of a Python loop.
- Ranker latency: budget features; precompute item features; p99 under the surface budget (usually 50-150 ms server side).

## Verify
| Check | Command | Verdict |
|---|---|---|
| Split is temporal | assert `train.ts.max() < test.ts.min()` (or per-user last-N) in a test | PASS/FAIL |
| Baselines | popularity and item-kNN Recall@K/NDCG@K on the same split, printed with the model | PASS/FAIL |
| Full ranking | metric code ranks all items (no negative sampling) | PASS/FAIL |
| Beyond accuracy | coverage, exposure Gini, mean popularity of recs | reported |
| Filters and fallback | unit tests: cold user, user with all items bought, out-of-stock item | PASS/FAIL |
| Smoke train | `python train.py --sample 0.05` on CPU, seeds fixed, run twice | metrics equal within tolerance |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain recommender-systems` | no high findings |
| Online | A/B on production traffic | `NOT_RUN(unavailable)` with the analysis plan |

## Review checklist
- [ ] Impressions logged with position, surface, model version
- [ ] Time-based split; no random row split of interactions
- [ ] Full-catalogue metrics at the visible K; baselines reported
- [ ] Implicit weighting and power-user caps
- [ ] Filters before the cut, over-fetch, fallback chain
- [ ] Coverage/popularity metrics tracked
- [ ] Exploration slice with logged propensities
- [ ] CTR-like scores smoothed
- [ ] ANN vectors normalised consistently with the metric
- [ ] Deletion and do-not-personalise honoured in training data

## Go deeper
- `evaluation-and-experiments.md`: open for offline protocol details, metric formulas, sampled-metric trap, counterfactual (IPS/SNIPS) evaluation, A/B design, interleaving, guardrails and power.
- `retrieval-and-ranking.md`: open for two-tower training (negatives, logQ, normalisation), SASRec loss choice, generative recommenders (HSTU, Semantic IDs), ANN serving, EASE/ALS/BPR choices, LTR rankers, feature design, diversity re-ranking.
- `cold-start-and-feedback-loops.md`: open for new users and items, content and metadata features, exploration (bandits), popularity bias mitigation, repeat consumption, seasonal and Ramadan catalogues.

## Sources
- https://research.google/pubs/on-sampled-metrics-for-item-recommendation/
- https://arxiv.org/abs/1907.06902
- https://arxiv.org/abs/2309.07602
- https://arxiv.org/abs/2308.07192
- https://arxiv.org/abs/1905.03375
- https://arxiv.org/abs/2507.09331
- https://benfred.github.io/implicit/tutorial_lastfm.html
- Package versions: PyPI JSON API `https://pypi.org/pypi/{package}/json` (implicit 0.7.3, torchrec 1.10.0, recbole 1.2.1, lightfm 1.17, merlin-models 23.12.0, rectools 0.19.0, cornac 3.4.0, faiss-cpu 1.16.1, hnswlib 0.8.0; checked 2026-12-21); implicit 0.7.3 API checked by running it.
