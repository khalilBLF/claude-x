# Recommender evaluation: offline protocol, counterfactual estimates, online experiments

> Read when: choosing a split or metric for a recommender, numbers look too good, comparing two models offline, estimating a new policy from logged data, designing or reading a recommender A/B test or interleaving run.

## Offline protocol that predicts online
Pick one protocol per surface, write it down, and freeze it before tuning.

| Protocol | How | Use when | Trap |
|---|---|---|---|
| Global temporal cutoff | train < T, test >= T (all users) | default; matches deployment | users with no train history: report separately as cold |
| Per-user leave-last-N | last N events per user held out | session or next-item tasks | still leaks global trends unless N events are after a common T; combine both |
| Rolling cutoffs | several T one week apart | seasonal catalogues, small data | average and show spread, not the best window |
| Random holdout | random rows | never for ranking claims | co-occurrence with future interactions inflates every metric |

Hygiene list:
- Remove from test the items the model cannot know (not in train) only if production also cannot show them; otherwise count them as misses and report cold-item share.
- Deduplicate repeated events (page refresh) before splitting; decide whether repeat purchases count as relevant.
- Same candidate universe for all models: same filters (stock, region), same seen-item policy.
- Tune hyperparameters on a validation cutoff strictly before the test cutoff, never on test.
- Fix seeds; ALS/BPR results vary run to run, so compare means over 3 seeds when differences are under ~2 % relative.

## Metrics (full ranking, at the visible K)
| Metric | Definition | Reads as |
|---|---|---|
| Recall@K | hits in top K / min(|relevant|, K) | did we surface what they wanted (retrieval ceiling) |
| Precision@K | hits / K | fill rate of visible slots |
| NDCG@K | DCG with log2(rank+1) discount / ideal DCG | order quality near the top |
| MRR | 1 / rank of first hit | single-answer surfaces ("next song") |
| MAP@K | mean of precision at each hit | rewards many hits early |
| HitRate@K | share of users with >= 1 hit | coarse, easy to explain |
| Coverage | distinct items recommended / catalogue | catalogue reach |
| Exposure Gini | inequality of recommendation counts over items | popularity concentration (0 equal, 1 one item) |
| Popularity lift | mean popularity of recs / mean popularity of consumed items | > 1 = model amplifies the head |
| Novelty | mean -log2(popularity share) of recs | how unexpected the list is |
| Intra-list diversity | 1 - mean pairwise similarity within list | variety inside one carousel |

Rules of use:
- Average per user, then over users (macro). Report how many users were scored and the K.
- Bootstrap users (1000 resamples) for a 95 % interval; two models whose intervals overlap heavily are not different.
- Use the same truncation for the "ideal" in NDCG as for the list (ideal over min(|relevant|, K) items).
- Evaluate segments: new vs returning users, light vs heavy, head vs tail items. A global win can hide a cold-user loss.
- Never sample 100 negatives per positive: the ranking of models can flip and metrics shrink toward AUC (Krichene and Rendle). If the catalogue is huge, evaluate on a fixed large random item subset shared by all models and say so, or use their corrected estimators.

## Libraries for metrics
- Write the 20-line metric yourself with tests on hand-made lists (rank 1 hit -> NDCG 1; no hits -> 0), or use `ranx` 0.3.21 (verified 2026-12) for IR-style metrics with statistical tests. Check how each library defines Recall@K denominators before comparing to papers.
- `implicit.evaluation` has `ranking_metrics_at_k` for implicit models; confirm it excludes training items the way your product does.

## Counterfactual (off-policy) evaluation
Use when you have logged recommendations with the probability the logging policy showed them (propensity), and want to estimate a new policy without an A/B test.
- IPS: average of reward x (new policy prob / logging prob) over logged events. Unbiased if propensities are correct and positive wherever the new policy acts; variance explodes when logging probabilities are tiny.
- SNIPS (self-normalised): divide by the mean weight; lower variance, small bias; the default for reporting.
- Clip weights (e.g. at 10-100) and report the share of clipped events.
- Prerequisite: the production policy must be stochastic somewhere (exploration slice) and must log the probability at serve time. A deterministic top-K policy gives zero support to everything else, and no estimator can fix that.
- Position bias: clicks depend on rank. Estimate examination probability per position with a small randomization (swap adjacent positions on a slice) and weight clicks by 1/propensity when training or evaluating rankers.

## A/B tests for recommenders
Design before launch:
1. Unit = user (logged-in id or stable device id), not session or request, because the same user sees both arms otherwise and carry-over effects contaminate.
2. One primary metric tied to the business (orders per user, revenue per user, watch time per user, 7-day retention). CTR is a diagnostic, not the goal: a model can raise CTR by showing clickbait and lower conversion.
3. Guardrails: latency p99, empty-list rate, catalogue coverage, complaints/hides, revenue of untreated surfaces (cannibalisation).
4. Power: compute sample size from the baseline variance of the per-user metric and the minimum effect you care about (often 1-2 % relative). Heavy-tailed revenue needs CUPED (pre-period covariate) or winsorisation to be detectable.
5. Duration: at least one full weekly cycle, two when novelty matters; avoid starting on holidays, Ramadan start/end or Black Friday unless that is the target season.
6. Stopping: fixed horizon decided up front, or a sequential method (always-valid p-values / group sequential). Looking at a fixed-horizon p-value every day and stopping when it dips under 0.05 inflates false positives several-fold.
7. Sample ratio mismatch: check arm sizes against the planned split with a chi-square test; SRM means broken assignment, not a result.
8. Ratio metrics (CTR = clicks / impressions per arm) need the delta method or user-level aggregation for correct variance.

Reading results:
- Novelty effect: new recs get more clicks in week 1; compare week 2 to week 1 within the arm.
- Network/feedback effects: if both arms train on pooled logs, the control arm learns from the treatment's exposures; for model-training changes, keep arm-specific training data or accept the bias and say so.
- Segment wins with an overall null are hypotheses for the next test, not launches (multiple comparisons).

## Interleaving
For comparing two rankers on the same surface quickly: team-draft interleaving merges both lists, credits clicks to the team that contributed the item. Because each user sees both rankers in one list, it detects a preference with far less traffic than a between-user A/B, but measures preference on clicks only; confirm the winner with an A/B on the business metric.

## Offline-online gap checklist
When offline gains do not move online:
1. Was the offline split random or sampled? Re-run with temporal full ranking.
2. Is K in offline equal to visible slots? Are filters identical?
3. Is the online candidate set the same as offline (stock, region, freshness)?
4. Is there training-serving skew in features (computed differently online)? Log online features and replay offline.
5. Did the change mostly reorder positions below the fold?
6. Is the primary metric dominated by another surface (search) that cannibalises?

## Reporting template
"Model B vs popularity vs item-kNN on temporal split (train < 2026-11-01, test 2026-11-01..14), 41,203 users with >= 1 test event, full-catalogue ranking, K=10 (carousel shows 10): Recall@10 0.142 [0.139, 0.145] vs 0.081 vs 0.118; NDCG@10 ...; coverage 31 % vs 0.4 % vs 22 %; popularity lift 2.1 vs 9.8 vs 2.6. Cold users (no train history): fallback to segment popular. Online: NOT_RUN(unavailable), A/B plan attached."

## Sources
- https://research.google/pubs/on-sampled-metrics-for-item-recommendation/
- https://arxiv.org/abs/1907.06902
- ranx version from https://pypi.org/pypi/ranx/json (checked 2026-12-19)
