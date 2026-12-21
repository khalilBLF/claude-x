# Shipping classic ML models: artifacts, serving, rollout, drift and retraining

> Read when: a trained scikit-learn / LightGBM / XGBoost / small PyTorch model must run in a service or batch job, choosing the artifact format (ONNX, skops, joblib), promoting versions in a registry, shadow/canary rollout, monitoring drift and performance with delayed labels, or deciding when to retrain. LLM serving: domains `local-llm-inference`, `ai-llm-apps`; vision models on edge: `computer-vision`. Verified 2026-12-19 on scikit-learn model-persistence docs and MLflow registry docs.

## 1. Batch or online first
| Signal | Batch scoring (nightly/hourly table) | Online endpoint |
|---|---|---|
| Decision needed within | hours | < 1 s, at request time |
| Features | warehouse/lakehouse tables | request payload + low-latency store |
| Failure blast radius | rerun the job | user-facing errors, timeouts |
| Default | yes, whenever the decision tolerates staleness | only when it does not |
Batch is cheaper, testable as a data pipeline, and removes training/serving skew if the same feature SQL builds both. Many "real-time" asks are satisfied by a scores table refreshed every 15 minutes.

## 2. Artifact format (from the scikit-learn persistence guide)
| Need | Format | Notes |
|---|---|---|
| Serve predictions only, any runtime, untrusted infra | ONNX (`skl2onnx.to_onnx(model, X[:1].astype(np.float32))`, `onnxmltools` for LightGBM/XGBoost) + onnxruntime | most secure; not every estimator converts; serve in a sandbox anyway (ONNX can express arbitrary compute) |
| Python object, artifact may come from others | `skops.io.dump` / `load(..., trusted=get_untrusted_types(file=...))` after reviewing the list | no pickle code execution; slower; same environment needed |
| Internal, trusted, fast load / mmap | joblib | executes code on load: only your own signed/hashed artifacts |
| Custom lambdas/functions | cloudpickle | no forward compatibility; last resort |
| PyTorch model, no Python at serve time | `torch.export` program (`.pt2`), AOTInductor, or ONNX | TorchScript (`torch.jit.script/trace`) was removed in PyTorch 2.16: re-export old TorchScript artifacts |
- There is no supported way to load a model pickled with another scikit-learn version: pin sklearn, numpy, scipy (and lightgbm/xgboost) identically in training and serving images; turn `InconsistentVersionWarning` into an error at load.
- Store with the artifact: training data snapshot reference, code SHA, dependency lock hash, CV score, feature list with dtypes, decision threshold, calibration method.
- After any conversion (ONNX, float32 cast), assert parity on >= 1,000 held-out rows: max abs probability diff (e.g. < 1e-4) and identical class decisions at the serving threshold. float64 -> float32 casts flip borderline decisions.

## 3. Serving contract
- The artifact is the whole fitted `Pipeline` (preprocessing + model + threshold), never a model plus re-implemented feature code in the service.
- Validate every request against the training schema (pandera or pydantic): dtypes, ranges, allowed categories, max batch size. Unknown category -> handled by `handle_unknown`, but count it as a monitoring signal.
- Return score, decision, model version and threshold version; log the feature vector actually used (sampled if large) for skew checks and future training.
- Load once per process at startup; health check = load + one golden prediction compared with an expected value.
- Timeouts and fallbacks: if the model errors, a documented default decision (rule or previous model), not a 500 cascade.

## 4. Registry and promotion
- Register each candidate version with tags (data hash, CV score, validation status); promote by moving an alias: `models:/churn@champion`, with `@challenger` for the candidate. Rollback = point the alias back; services resolve the alias at load and reload on change.
- Promotion gate, all on the same recent labelled window: challenger beats champion on the decision metric by more than the fold noise, calibration not worse (Brier), no segment (country, device, new users) regresses beyond a set tolerance, latency/size within budget.
- Never promote on offline metrics alone when decisions feed back into the data (credit, fraud, recommendations): shadow first.

## 5. Rollout
| Stage | What runs | Exit criterion |
|---|---|---|
| Shadow | challenger scores real traffic, decisions discarded | score distribution and agreement rate as expected; no errors/latency regressions |
| Canary | 1-10% of traffic decided by challenger, randomized by entity | business metric not worse at a pre-agreed size of effect |
| Full | 100% | keep champion artifact warm for rollback |
Randomize by the entity (user/store), not by request, or the same user flips between models.

## 6. Monitoring with delayed labels
Watch four layers, cheapest first:
1. Data quality: null rate, out-of-range, unseen categories, row counts per batch, freshness. Most "drift" incidents are broken pipelines.
2. Feature drift: PSI per feature vs the training reference (common rule of thumb: < 0.1 stable, 0.1-0.25 watch, > 0.25 investigate) or KS/Wasserstein for continuous features; with many features, alert on the top-importance ones only, or multiple-testing noise pages you nightly.
3. Prediction drift: score distribution and positive-decision rate; a jump with stable inputs points at the model or threshold config. A falling base rate alone cuts precision at a fixed threshold (10% -> 2% prevalence takes precision 0.64 -> 0.25 at TPR 0.8 / FPR 0.05): see `evaluation-and-uncertainty.md` section 4.
4. Performance once labels arrive (fraud chargebacks: weeks; churn: a month): metric on matured cohorts, segment by cohort week, plus calibration (predicted vs observed rate per score decile).
- Training/serving skew test: recompute features offline for a sample of logged requests and compare with the logged vectors; any non-zero mismatch on deterministic features is a bug.
- Alert on things someone will act on, with a runbook per alert (domain `observability-sre`).

## 7. Retraining policy
- Triggers: a schedule (sized to how fast the world changes and how fast labels mature) plus confirmed performance decay; drift alone is a reason to look, not to retrain.
- Retrain = the same pipeline code on a moving window, then the same promotion gate; automatic promotion only with the gate passing and a human-visible report.
- Watch feedback loops: a model that blocks fraud never sees labels for what it blocked; keep a small randomized holdout (e.g. 1-5% of decisions taken without the model, where ethics and law allow) to estimate true performance.
- Keep training sets reproducible (DVC or snapshot ids); a retrain you cannot recreate cannot be debugged.

## 8. Sandbox and verification
| Check | How | Verdict |
|---|---|---|
| Artifact parity | load artifact, predict on held-out fixture, compare with training-time predictions | PASS/FAIL |
| Schema rejection | send a payload with a wrong dtype/unknown column | PASS/FAIL |
| Version pinning | serving lock == training lock for sklearn/numpy/scipy/boosters | PASS/FAIL |
| Load-time safety | no `pickle`/`joblib.load` of artifacts from outside the trusted bucket | PASS/FAIL |
| Live traffic, drift jobs | need production data | NOT_RUN(unavailable) with the command to run |

## 9. Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Different predictions in service than in notebook | re-implemented features, other library versions, float32 cast | ship the Pipeline, pin versions, parity test |
| Model "drifts" overnight | upstream schema/unit change, null flood | data-quality checks before drift metrics |
| Drift alerts every night | PSI on hundreds of features, small batches | top features only, minimum batch size, weekly windows |
| Great offline lift, no online effect | offline window not representative; feedback loop; threshold not re-tuned | shadow + canary; re-tune threshold on recent data |
| Rollback impossible | artifact overwritten in place | immutable versions + alias moves |
| Crash on load after base image update | sklearn/numpy upgraded under a pickled model | rebuild image with the training lock or retrain |

## Sources
- scikit-learn model persistence - https://scikit-learn.org/stable/model_persistence.html
- MLflow model registry (aliases, tags) - https://mlflow.org/docs/latest/ml/model-registry
