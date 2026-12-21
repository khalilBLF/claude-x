# Tabular modeling: validation design, leakage, boosting, thresholds, calibration

> Read when: building or reviewing a classifier/regressor on tables (churn, fraud, credit, pricing, lead scoring), choosing the CV scheme, tuning LightGBM/XGBoost/HistGradientBoosting, handling class imbalance, choosing a decision threshold, calibrating probabilities, explaining feature importance, or upgrading to scikit-learn 1.10. Forecasting: domain `time-series-forecasting`; recommendations: `recommender-systems`. Verified 2026-12-19 on scikit-learn 1.10 changelog and user guide.

## 1. Order of work (each step has a number before the next starts)
1. Write the decision the model drives and its cost matrix (cost of a false positive vs a false negative, capacity like "50 calls/day").
2. Freeze a test set by the real unit (group/time), never touched until the last report.
3. Baselines: majority/mean, a rule the business already uses, a regularized linear model.
4. GBDT with defaults + early stopping on an inner validation split; only then tune.
5. Threshold and calibration chosen on validation folds, reported once on test with an interval.

## 2. Pick the CV scheme from how the model will be used
| Data | Splitter | Note |
|---|---|---|
| iid rows, classification | `StratifiedKFold(5, shuffle=True)` | repeat 3-5x (`RepeatedStratifiedKFold`) when n < ~5k: fold variance dominates |
| several rows per entity (user, patient, store, device) | `StratifiedGroupKFold` / `GroupKFold` | a random split leaks the entity's identity |
| predicting the future | `TimeSeriesSplit(gap=...)` or forward-chaining cutoffs; `gap` >= label horizon | features computed only from data before each cutoff |
| hyperparameter search + an honest score | nested CV (inner search, outer score) | reporting the best inner score is optimistic |
| tiny data (< 1k rows) | repeated CV, simple models, wide intervals | a 0.02 AUC gain is usually noise |
Report mean +- std across folds and a bootstrap 95% CI on the test set (resample test rows or groups 1,000x). Two models whose fold scores overlap are not different; use paired per-fold differences.

## 3. Leakage beyond "fit after split"
| Leak | Smell | Fix |
|---|---|---|
| Post-outcome feature (`refund_reason`, `closed_at`, `last_status`) | one feature dominates importance; AUC > 0.95 on a hard problem | for each feature ask "known at prediction time?"; timestamp every feature |
| Target encoding fitted on all rows | high-cardinality ids suddenly predictive | `TargetEncoder` inside the Pipeline; note its `fit_transform` cross-fits internally, but `fit(X).transform(X)` on the same rows leaks |
| Resampling (SMOTE/undersampling) before split or outside CV | validation recall far above test recall | `imblearn.pipeline.Pipeline` so resampling runs on training folds only |
| Feature selection on the full data | many features, tiny n, great CV | selection step inside the Pipeline |
| Early stopping / threshold / calibration on the test set | test score equals best validation score | carve them from training folds |
| Duplicates and near-duplicates across split | same customer under two ids; scraped duplicates | dedup on normalized keys before split; group by the dedup cluster |
| Global aggregates computed over all time | "customer lifetime spend" as of today | point-in-time joins (`join_asof`) as of each row's prediction time |

## 4. Gradient boosting that generalizes
- Defaults are strong: start `learning_rate` 0.05-0.1 with early stopping (patience 50-100 rounds) on a validation split taken from training data; the stopped iteration count is a hyperparameter to refit with.
- Optuna 5 (2026) changed defaults: `TPESampler` is multivariate with the constant-liar strategy (parallel workers no longer pile onto one region), TPE replaces NSGA-II as the multi-objective default, PED-ANOVA replaces fANOVA for `get_param_importances`, and `system_attrs`/positional study args are gone. Studies tuned under 4.x are not comparable trial-for-trial. Use `MedianPruner`/`HyperbandPruner` with LightGBM/XGBoost pruning callbacks so bad trials stop after a few hundred rounds.
- Search order (Optuna, 50-200 trials, CV objective): tree size (`num_leaves` 15-255 or `max_depth` 3-10) -> `min_child_samples`/`min_data_in_leaf` (20-200; larger for noisy targets) -> row/feature subsampling (0.6-1.0) -> L1/L2. Then halve the learning rate and double the rounds for the final fit.
- Missing values: GBDTs route NaN natively; do not impute for them (imputation erases the "missing" signal). Linear models still need imputers + indicators.
- Categoricals: native handling beats one-hot for trees on high cardinality: `HistGradientBoosting*(categorical_features="from_dtype")` with pandas `category`/Polars `Enum`; LightGBM `categorical_feature`; XGBoost `enable_categorical=True`. Rare levels (< ~20 rows) grouped into "other" before training. New in 1.10: `RandomForest*`/`ExtraTrees*` accept `categorical_features` (random forests: binary classification / single-output regression, <= 255 categories; extra trees: multiclass too, up to 2**24-1 categories; no `warm_start`); `"from_dtype"` becomes the default in 1.13, so a `category` column silently changes forest splits then: set it explicitly now.
- Monotonic constraints (`monotonic_cst` / `monotone_constraints`) for features with a known direction (price -> demand down, income -> credit risk down): better extrapolation and easier sign-off in regulated settings.
- Seeds: tree models differ by `random_state` and thread count; average 3-5 seeds when comparing close candidates.

## 5. Imbalance and thresholds
- Do not resample by default. First: a proper metric (PR-AUC, recall at the precision the business needs, expected cost), then class weights (`class_weight="balanced"`, `scale_pos_weight` ~ neg/pos as a starting point), then threshold tuning.
- The 0.5 threshold is arbitrary. Choose it from cost or capacity on validation folds: `TunedThresholdClassifierCV(estimator, scoring=make_scorer(cost_fn), cv=5)`; its default `scoring` is balanced accuracy, so always pass your own; serve a fixed cut with `FixedThresholdClassifier(FrozenEstimator(model), ...)`. For "top K per day", rank by score instead of thresholding.
- Class weights and resampling distort probabilities: recalibrate before anyone reads them as probabilities.
- Report the confusion matrix at the chosen threshold, in business units ("312 frauds caught, 1,940 good orders blocked per month").

## 6. Calibration
- Needed when probabilities are consumed (pricing, risk scores, expected value, combining models), not for ranking.
- `CalibratedClassifierCV(method=...)`: `sigmoid` for small data, `isotonic` with enough data (more than ~1,000 calibration samples, else it overfits), `temperature` (multinomial logits) for multiclass. To calibrate an already-fitted model: `CalibratedClassifierCV(FrozenEstimator(clf))` fitted on data disjoint from its training rows (with the default CV, `ensemble=True` handles this per fold).
- Measure with Brier score / log loss and a reliability diagram (`CalibrationDisplay`; 1.10 adds `n_bins="cube_root"` = ceil(n**(1/3)); in 1.12 the defaults move to `strategy="quantile"` and `n_bins="cube_root"` from 5, so pin both to keep reports comparable; `estimator_name` -> `name`). Calibrate on data the model never trained on.
- Recalibrate after drift; calibration is the first thing to degrade.

## 7. Explaining models without fooling yourself
- Impurity (split-gain) importance favours high-cardinality and continuous features: use `permutation_importance` on held-out data, with `n_repeats` >= 10.
- Correlated features share importance: permute groups of correlated columns together, or cluster features first.
- SHAP for per-prediction explanations (`TreeExplainer` is exact and fast for trees); global ranking from mean |SHAP|. Explanations describe the model, not causality.
- Partial dependence on categorical targets uses `method="brute"` in 1.10 (recursion raises).

## 8. scikit-learn 1.10 migration (Dec 2026)
| Old | New / note |
|---|---|
| `LogisticRegression(C=10)` / `LogisticRegressionCV(Cs=...)` | `alpha=1/C` / `alphas=...`; `C`, `Cs` removed in 1.14; `C_` -> `alpha_` |
| `solver="liblinear"`, `dual`, `intercept_scaling` | deprecated (removal 1.12); default `solver="auto"` (`lbfgs` for L2, `newton-cd[-gram]` for L1/elastic-net), check `solver_` |
| `from sklearn.experimental import enable_hist_gradient_boosting` | deprecated; import from `sklearn.ensemble` |
| `from sklearn.experimental import enable_iterative_imputer` | `IterativeImputer` no longer experimental: `from sklearn.impute import IterativeImputer` |
| `precision_recall_fscore_support` default `average=None` | becomes `"binary"` in 1.12: pass `average` explicitly |
| `Pipeline(transform_input=None)` | default `("X_val",)`: validation sets passed to `fit` are transformed too |
| `HalvingGridSearchCV.cv_results_` | last iteration only; full history in `all_cv_results_` |
| `QuantileTransformer` | new quantile method and subsampling: refit and recheck downstream thresholds |
| `HistGradientBoosting` with `max_features < 1.0` | different trees for the same seed: re-baseline before comparing |
Python 3.12+ is required for 1.10.

## 9. Report template (what a reviewer needs)
`task, decision, data window, n rows / positives, split unit, CV scheme, baseline score, model score (mean +- std over folds), test score with 95% CI, threshold and its rationale, calibration (Brier before/after), top permutation importances, known leaks checked, versions (sklearn/lightgbm/xgboost), data hash, git SHA`.

## 10. Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| CV AUC 0.98, production 0.70 | post-outcome feature or group leak | feature-time audit; group split |
| Huge gain from SMOTE in CV only | resampling outside the training folds | imblearn Pipeline |
| Probabilities all near 0.5 or extreme | class weights / resampling, no calibration | calibrate on held-out data |
| Best model changes with every seed | differences below fold noise | repeated CV, paired comparison, prefer simpler |
| Model ignores an obviously important id-like column | one-hot of thousands of levels | native categorical or target encoding in Pipeline |
| FutureWarning flood after upgrade | `C`, `liblinear`, experimental imports, `average` | migrate per table section 8 |

## Sources
- scikit-learn 1.10 release notes - https://scikit-learn.org/stable/whats_new/v1.10.html
- scikit-learn common pitfalls - https://scikit-learn.org/stable/common_pitfalls.html
- scikit-learn probability calibration - https://scikit-learn.org/stable/modules/calibration.html
- scikit-learn decision threshold tuning - https://scikit-learn.org/stable/modules/classification_threshold.html
- Optuna 5.0.0 release notes - https://newreleases.io/project/pypi/optuna/release/5.0.0
