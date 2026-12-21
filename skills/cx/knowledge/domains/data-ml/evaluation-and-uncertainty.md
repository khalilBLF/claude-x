# Evaluation statistics and uncertainty: is the win real, and how sure is the prediction?

> Read when: deciding how big a test set must be, comparing two models or two runs ("is 0.812 vs 0.806 a win?"), reporting confidence intervals, checking per-segment performance, a model whose precision collapsed after launch (base-rate shift), or adding prediction intervals / prediction sets (conformal prediction, MAPIE). Verified 2026-12-21: Angelopoulos & Bates (arXiv 2107.07511v6), MAPIE 1.6.0 source and PyPI.

## 1. How big must the test set be (do this before arguing about decimals)
Half-width of a 95% interval for a proportion metric (accuracy, recall, precision) = `1.96 * sqrt(p(1-p)/n)`, where n is the number of rows **that the metric divides by**.
| Metric value p | n = 500 | 1,000 | 5,000 | 10,000 |
|---|---|---|---|---|
| 0.90 | +-2.6 pp | +-1.9 pp | +-0.8 pp | +-0.6 pp |
| 0.80 | +-3.5 pp | +-2.5 pp | +-1.1 pp | +-0.8 pp |
- Recall's n is the number of **positives**: 100 positives at recall 0.8 = +-7.8 pp; 400 positives = +-3.9 pp. A fraud test set with 60 frauds cannot rank two models by recall.
- Precision's n is the number of **predicted positives** at the threshold; it shrinks as you raise the threshold.
- AUC / PR-AUC / RMSE: bootstrap the test set (1,000-2,000 resamples, by group if rows are grouped); read the 2.5/97.5 percentiles. PR-AUC with < ~50 positives is mostly noise.
- Inverse use: to resolve a 1 pp difference at p ~ 0.9 you need on the order of 10,000 independent test rows (or a paired design, section 2, which needs far fewer).

## 2. Comparing two models (paired, always)
Both models scored on the same rows: compare the **difference per row/fold**, not two separate intervals (overlapping intervals do not mean "no difference"; paired differences are much tighter).
| Situation | Test | Rule |
|---|---|---|
| Two classifiers, one test set, accuracy | McNemar on discordant pairs b (A right, B wrong) and c (reverse) | exact binomial on b vs c when b + c < ~25; only discordant rows carry information |
| Any metric, one test set | paired bootstrap: resample rows (or groups), compute metric A and B on the **same** resample, CI of A - B | win if the 95% CI of the difference excludes 0 |
| K-fold CV scores | per-fold differences with the corrected resampled t-test (Nadeau-Bengio variance inflation) or repeated CV | plain t-test on overlapping folds is overconfident |
| Many configs tried (search) | nested CV, or a fresh holdout for the winner | the best of 50 noisy scores is biased upward (winner's curse) |
- Seed variance first: retrain the same config with 3-5 seeds; if the seed spread is as large as the gap, there is no gap.
- Decide the comparison metric and the minimum worthwhile effect **before** looking (e.g. "+1 pp recall at precision 0.9, else keep the simpler model").

## 3. Slice evaluation (where aggregate metrics lie)
- Report the decision metric per segment that someone owns (country, device, new vs returning users, product line, data source), each with its row/positive count; hide or flag slices under ~100 positives instead of ranking them.
- Look at the **worst** slice and the slice with the largest drop versus the champion; an overall +0.5 pp that comes from -4 pp on new users is a regression.
- Simpson's paradox: a model can win in every slice and lose overall (or the reverse) when the slice mix differs between windows; compare on the same mix.
- Fairness-sensitive decisions (credit, hiring, health): per-group error rates (FPR/FNR) and calibration per group, not just accuracy; the legal framing is domain `security`/compliance territory, not a modelling choice.

## 4. Base-rate (label) shift: precision moves even when the model does not
At a fixed threshold, precision = `TPR*pi / (TPR*pi + FPR*(1 - pi))` with prevalence pi.
| TPR 0.80, FPR 0.05 | pi = 10% | pi = 5% | pi = 2% |
|---|---|---|---|
| Precision | 0.64 | 0.46 | 0.25 |
- A model trained/validated at 10% fraud and launched where fraud is 2% loses more than half its precision with no drift in features. Re-choose the threshold on data with the deployment prevalence.
- Probabilities trained at prior pi and served at prior pi': `p' = (p*r1) / (p*r1 + (1-p)*r0)` with `r1 = pi'/pi`, `r0 = (1-pi')/(1-pi)`. Same correction undoes deliberate undersampling of negatives.
- Covariate-shift check that scales: train a classifier to tell training rows from recent production rows; AUC near 0.5 = no detectable shift; its top features name what moved (thresholds like "AUC > 0.7 = investigate" are rules of thumb).

## 5. Prediction intervals and sets: conformal prediction
Use when a consumer needs "how wrong can this be" (pricing ranges, ETA windows, triage that defers uncertain cases), with any fitted model.
**Split conformal, the facts that matter** (Angelopoulos & Bates):
- Score a held-out **calibration** set the model never trained on (e.g. absolute residual); take the `ceil((n+1)(1-alpha))/n` empirical quantile q; the interval is `prediction +- q`.
- Guarantee: `1 - alpha <= coverage <= 1 - alpha + 1/(n+1)` (upper bound assumes no ties), **marginal** over calibration and test draws, under **exchangeability** (iid is enough).
- Calibration size: with n = 1,000 at a 90% target, realized coverage typically falls between 0.88 and 0.92; with a few hundred rows it swings much more. Budget ~1,000 calibration rows.
- Marginal is not conditional: 90% overall can be 70% on a hard segment. Check coverage per group (report the minimum); for guaranteed per-group coverage, calibrate separately within each group (Mondrian style), which needs enough rows per group.
- Time drift breaks exchangeability: use adaptive conformal inference (MAPIE `TimeSeriesRegressor(method="aci")` with `adapt_conformal_inference`) or recalibrate on a recent window; weighted conformal handles known covariate shift at the cost of effective sample size.
- Constant-width intervals from absolute residuals are wrong for heteroscedastic targets (prices, demand): use conformalized quantile regression (MAPIE `ConformalizedQuantileRegressor`) or a normalized score.

**MAPIE 1.x API (1.6.0, BSD-3; the 0.x `MapieRegressor` interface is gone from the public API)**
| Need | Class | Flow |
|---|---|---|
| Regression interval, model already fitted | `mapie.regression.SplitConformalRegressor(estimator, confidence_level=0.9, prefit=True)` | `.conformalize(X_cal, y_cal)` -> `.predict_interval(X)` returns points and intervals |
| Regression, data too small to spare a calibration set | `CrossConformalRegressor` / `JackknifeAfterBootstrapRegressor` | `.fit_conformalize(X, y)` -> `.predict_interval(X)` |
| Heteroscedastic target | `ConformalizedQuantileRegressor` (quantile-capable estimator) | fit quantile models, then conformalize |
| Classification sets | `mapie.classification.SplitConformalClassifier(conformity_score="lac" / "aps" / "raps" / "top_k")` | `.conformalize(...)` -> `.predict_set(X)` returns labels and sets |
| Three-way split helper | `mapie.utils.train_conformalize_test_split(...)` | train / conformalize / test, no row reuse |
- `confidence_level` is the coverage target (0.9), not alpha. A list gives several levels in one call.
- Classification: `"lac"` gives the smallest average sets but can under-cover hard classes; `"aps"`/`"raps"` adapt set size to difficulty. Set size is the product signal: size 1 = confident, size >= 2 = route to a human.
- Evaluate with empirical coverage **and** mean width / mean set size on the test set; a method that hits coverage with intervals twice as wide is worse.

## 6. Failure catalog
| Symptom | Cause | First checks |
|---|---|---|
| "Model B wins" then loses next week | gap inside test-set noise | interval half-width from section 1; paired bootstrap; seed spread |
| Precision halves after launch, feature drift flat | prevalence fell (label shift) | production base rate vs training; re-pick threshold; prior correction |
| 90% intervals cover 75% in production | calibration set from an older window or a different distribution; time drift | recalibrate on recent data; ACI; coverage by month |
| Intervals same width for small and huge values | absolute-residual score on heteroscedastic target | CQR or normalized score |
| Prediction sets always contain every class | model barely better than chance, or confidence_level too high | base model accuracy; 0.8 level; `"raps"` regularization |
| Great overall metric, complaints from one market | slice regression hidden by mix | per-slice table with counts; worst-slice gate in promotion |

## Sources
- A. N. Angelopoulos, S. Bates, A Gentle Introduction to Conformal Prediction and Distribution-Free Uncertainty Quantification - https://arxiv.org/abs/2107.07511 (facts)
- MAPIE (BSD-3-Clause) - https://github.com/scikit-learn-contrib/MAPIE (API read from 1.6.0 source); https://pypi.org/project/MAPIE/
