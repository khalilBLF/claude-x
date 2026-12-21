# Retrieval and ranking: CF models, two-tower, ANN serving, learning to rank

> Read when: picking between ALS, BPR, EASE, item-kNN, SASRec/sequential, generative (HSTU, Semantic IDs) and two-tower; training a two-tower retriever (negatives, logQ, normalisation); serving item vectors with ANN; building the second-stage ranker and its features; diversity re-ranking.

## Model choice by data shape
| Situation | Start with | Why |
|---|---|---|
| < 1M interactions, items <= 50k, no content | item-kNN (cosine on co-occurrence) and EASE | strong, few knobs, explainable ("because you bought X") |
| Implicit counts (plays, views), millions of events | ALS with BM25 / log1p confidence | fast on CPU, handles confidence weighting natively |
| Pairwise preference, sparse positives | BPR | optimises ranking directly; needs more tuning than ALS |
| Many new items, rich metadata, text/images | two-tower with content features on the item side | embeds unseen items from features |
| Sequences matter (next episode, next basket) | co-visitation with time windows first, then a sequential model (SASRec-style transformer) | order and recency carry the signal |
| Huge sparse id spaces (ads, feeds) | two-tower + sharded embeddings (TorchRec) | embedding tables beyond one GPU |

EASE in one paragraph: with interaction matrix X (users x items), G = X^T X + lambda I, P = G^-1, item weights B = I - P / diag(P) (divide each column by its diagonal entry) with diag(B) = 0; scores = X B. One matrix inverse, a single hyperparameter lambda (tune on a log grid, often hundreds to thousands for count data). Cost O(I^3) time and I^2 memory, so it is for moderate catalogues.

ALS knobs (implicit 0.7.3): `factors` 32-256, `regularization` 0.01-0.1, `iterations` 15-30, `alpha` scales confidence; tune weighting (BM25 K1/B, log1p) before factors, it usually matters more. Fit on users x items CSR; set `random_state`; set `OPENBLAS_NUM_THREADS=1`.

## Two-tower retrievers
Architecture: user tower (recent item ids, user features, context) and item tower (item id embedding + content features) produce d-dimensional vectors (64-256); score = dot product; serve item vectors from an ANN index; compute the user vector at request time.

Training decisions that matter:
1. Loss: sampled softmax over in-batch negatives is the standard. Batch size is a hyperparameter of quality: larger batches give more negatives (thousands typical).
2. logQ correction: popular items appear as in-batch negatives more often and get pushed down. Subtract log(q_i), the estimated probability that item i appears in a batch, from the logit of each candidate. Estimate q_i from streaming item frequency (count-min sketch or a decayed counter). A refined correction that treats the always-present positive separately was published in 2025 (arXiv 2507.09331) and reports consistent gains; try it if logQ is already in place.
3. Mixed negatives: add uniformly sampled catalogue items to in-batch negatives so tail items are seen as negatives too.
4. Hard negatives: impressions that were shown and skipped help, but too many hard negatives early destabilise training; mix in after warm-up.
5. Normalisation and temperature: L2-normalise both tower outputs and divide the dot product by a temperature (0.05-0.1 typical starting point); then cosine = dot and the ANN index can be inner product.
6. Leakage: features of the user tower must be computed only from events before the label event (point-in-time).
7. Item id embeddings for new items are untrained: drop the id embedding (or zero it) for items under a support threshold and rely on content features.

```python
def inbatch_logq_loss(u, v, log_q, temp=0.07):
    u, v = F.normalize(u, dim=-1), F.normalize(v, dim=-1)
    logits = (u @ v.T) / temp - log_q.unsqueeze(0)   # log_q[j]: log sampling prob of item j in batch
    labels = torch.arange(u.size(0), device=u.device)
    return F.cross_entropy(logits, labels)
```
Duplicate items inside a batch create false negatives; mask logits where `item_id[i] == item_id[j]` for i != j.

## Sequential and generative recommenders (what changed 2023-2026)
- **Train SASRec with cross-entropy over the full catalogue** (or many sampled negatives), not binary cross-entropy with one negative per positive. Klenitskiy and Vasilev (2023) show SASRec with BERT4Rec's CE loss beats BERT4Rec in quality and training speed; Petrov and Macdonald (gSASRec, RecSys 2023) trace the gap to overconfidence from negative sampling and fix it with more negatives + gBCE (e.g. +9.47 % NDCG and 73 % less training time vs BERT4Rec on MovieLens-1M, scales past 1M items). Many repositories and papers still ship the one-negative BCE SASRec: a weak baseline that makes any new model look good.
- Rule of thumb: full-catalogue softmax stays affordable up to a few hundred thousand items on one GPU (the logits matrix is batch x items); beyond that use sampled softmax with logQ (section above) or gBCE.
- **Generative recommenders**: HSTU (Zhai et al., ICML 2024) reframes recommendation as sequential transduction over action streams; it reports up to 65.8 % NDCG gains over baselines, 5.3-15.2x speed vs FlashAttention2 transformers at 8,192-length sequences, and +12.4 % in production A/B tests. Semantic-ID generative retrieval (Rajput et al., 2023) generates item ids as codeword tuples and helps items without history. Both pay off only with very large event volumes and serving infrastructure; for most catalogues, CE-trained SASRec or two-tower retrieval + a GBDT ranker is the strong, cheap default. Benchmark them against item-kNN and popularity on a temporal split like everything else.
- Item text and image embeddings (e.g. sentence-transformers 6.x) give cold items a position on day one; use them as item-tower features or a kNN fallback, normalised the same way as the ANN metric.

## ANN serving
- Index choices: faiss `IndexHNSWFlat` (memory-heavy, high recall, no training), `IndexIVFFlat`/`IVFPQ` (needs training on a sample, compresses), pgvector HNSW when vectors live next to Postgres data (see `../search-retrieval/MODULE.md` for engine operations). Maintenance check (PyPI, 2026-12-21): faiss-cpu 1.16.1, usearch 2.26.6, qdrant-client 1.20.1 are active; hnswlib's last release is 0.8.0 (2023-12), so prefer faiss or usearch for new code.
- Metric consistency: inner-product index with normalised vectors equals cosine; with unnormalised vectors, inner product rewards vector norm (often correlated with popularity).
- Measure ANN recall@100 against exact search on 1000 random users; tune `efSearch` / `nprobe` until >= 0.95, then check latency.
- Filtering: pre-filter by partition (region, category) when the filter is selective; otherwise over-fetch and post-filter; very selective filters with HNSW can return too few results.
- Version the index with the model: user vectors from model v7 against item vectors from v6 produce garbage silently. Store `model_version` in both and refuse mismatches.

## Second-stage ranker
Candidates: 100-1000 from several sources, each tagged with source and source score.

Features that usually carry the most:
- source scores and ranks (ALS score, co-visitation count, ANN similarity)
- user-item affinity aggregates: user's count/recency with the item's category, brand, price band
- item quality: smoothed CTR/conversion (Bayesian prior), return rate, rating with count
- freshness: item age, last restock, trend (7-day vs 28-day velocity)
- context: surface, device, hour, day of week, Ramadan/holiday flag where relevant
- price relative to user's typical basket

Training:
- Labels from impressions joined to outcomes (click, add-to-cart, purchase), with graded relevance (purchase 3, add 2, click 1, impression-only 0).
- LightGBM `objective="lambdarank"` with `group` sizes per request, or XGBoost `rank:ndcg`; evaluate NDCG@visible K per request, grouped by request id.
- Position bias: add position as a training feature and set it to a constant at inference, or weight by inverse examination propensity.
- Split by time and by request; never let impressions from the same request land in both train and validation.

## Re-ranking for the page
- Diversity: MMR with lambda 0.7-0.9 (relevance vs dissimilarity), or hard caps (max 2 per brand/category in the top 6).
- Business rules last and explicit: boosts for promotions recorded in the impression log so they can be separated from model effect.
- Deduplicate variants (same product, different size/colour) to one card.
- Exploration slots (e.g. 1 of 10) with logged propensity, as in `cold-start-and-feedback-loops.md`.

## Serving checklist
- Feature parity: compute online features with the same code as training; log the served feature vector for replay.
- Timeouts per candidate source with partial results; ranker falls back to source order if it times out.
- Cache item features; user features fetched once per request.
- Shadow-run the new ranker on live traffic and compare its top-K with the current one before an A/B.

## Sources
- https://arxiv.org/abs/2309.07602 (SASRec vs BERT4Rec, CE loss)
- https://arxiv.org/abs/2308.07192 (gSASRec, gBCE)
- https://arxiv.org/abs/2402.17152 (HSTU, generative recommenders)
- https://arxiv.org/abs/2305.05065 (generative retrieval with Semantic IDs)
- https://arxiv.org/abs/2507.09331
- https://arxiv.org/abs/1905.03375
- https://benfred.github.io/implicit/tutorial_lastfm.html
- implicit 0.7.3 `fit`/`recommend`/`bm25_weight` signatures checked by running the package (2026-12-19)
