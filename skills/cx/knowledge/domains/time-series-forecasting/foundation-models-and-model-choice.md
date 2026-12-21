# Foundation models and choosing the model family (2026)

> Read when: deciding between statistical models, a global LightGBM, neural nets and pretrained time-series foundation models (Chronos-3/Chronos-2, TimesFM 3.0, BigQuery `AI.FORECAST`); zero-shot forecasting; forecasting with covariates without training; benchmarking a foundation model fairly; sizing hardware and cost; forecasting lead-time sums or peaks directly. Verified 2026-12-21: chronos-forecasting 3.0.0 README (PyPI), timesfm 3.0.2 README (PyPI), BigQuery TimesFM docs.

## 1. What changed in 2025-2026
- Pretrained "foundation" forecasters now forecast unseen series **zero-shot** (no training) with quantiles, and the 2025-2026 generations take **covariates** and **multivariate** targets: Chronos-2 (Oct 2025, 120M parameters), Chronos-3 (6 Dec 2026), TimesFM 3.0 (Aug 2026). Earlier advice that "foundation models are univariate toys" is outdated.
- They are strong default challengers on short or messy histories and many heterogeneous series. They do not remove the need for a rolling-origin backtest, a seasonal-naive baseline, calendar features for moving holidays, or reconciliation.
- Leaderboards (fev-bench, GIFT-Eval) are published by model authors and use public datasets the models may have seen in pretraining. Treat them as a shortlist, never as evidence for your data.

## 2. Current models (facts from the maintainers' READMEs)
| Model | Sizes / hardware | Inputs | Output | Notes |
|---|---|---|---|---|
| Chronos-3 (`Chronos3Pipeline`, `pip install "chronos-forecasting>=3.0"`) | tiny 25M and mini 46M (CPU-friendly), small 156M (many-core CPU or GPU), base 473M and large 1.5B (GPU) | univariate, multivariate, past and future covariates, up to 32K context steps; optional text steering via an LLM translator | 103 quantile levels 0.001-0.999; `aggregation="sum" / "max" / "min"` forecasts the horizon total or peak directly | maintainers state even tiny beats Chronos-2 and recommend 3 over predecessors |
| Chronos-2 (`amazon/chronos-2`) | 120M; `autogluon/chronos-2-small` 28M | univariate, multivariate, covariates (zero-shot) | quantiles | still supported in the same package |
| TimesFM 3.0 (`google/timesfm-3.0-pytorch`) | size and hardware per model card; measure on your CPU before assuming a GPU | native multivariate, past-only and past-and-future covariates | point + quantiles | 2.5 code still in `src/timesfm`; 1.0/2.0 need `timesfm==1.3.0` |
| BigQuery ML `AI.FORECAST` (TimesFM) | serverless SQL | 2.5 (GA, default): univariate, context lengths 64...15,360 in fixed steps; 3.0 (Preview): any context 64-14,336, up to 32 target + covariate columns | forecast + interval; `AI.EVALUATE`, `AI.DETECT_ANOMALIES` | no Python; data stays in the warehouse |
Pin the exact checkpoint revision (Hugging Face commit hash) and the package version; a silently updated checkpoint changes every forecast.

## 3. Choosing the family (decision table)
| Situation | First choice | Challenger | Why |
|---|---|---|---|
| < ~100 series, long clean history, explainability needed | AutoETS / AutoTheta / MSTL (statsforecast) | foundation model zero-shot | stats models are cheap, stable, explainable |
| Thousands of related series with price/promo/calendar drivers | global LightGBM (mlforecast, Tweedie) | Chronos-3 / TimesFM 3.0 with the same covariates | GBDT exploits drivers and cross-series signal; FMs now take covariates: test both |
| Short histories (< 2 seasons), new stores/products, cold start | foundation model zero-shot | category-curve analogue | FMs carry priors from pretraining; 10 points are not enough to fit ETS |
| Intermittent demand (ADI > 1.32) | CrostonSBA / TSB / ADIDA + empirical quantiles | FM quantiles | point forecasts of intermittent series are rates either way; judge by pinball loss and service-level coverage, not WAPE |
| Lead-time demand or peak load for a decision | quantiles of the horizon **sum**/**max** | Chronos-3 `aggregation=` | summing daily quantiles is wrong; FM aggregation or simulated paths give the right distribution |
| Data in BigQuery, team writes SQL | `AI.FORECAST` | export + Python models | no pipeline to run; check it against seasonal naive with `AI.EVALUATE` on past cutoffs |
| Long-history, high-frequency (minutes) with GPUs and ML staff | neuralforecast (NHITS, TFT) | FM fine-tuned | neural nets need volume and tuning budget |
Ensembles (median of ETS + global LightGBM + one FM) are usually more robust than any single model: test the ensemble in the same backtest.

## 4. Benchmarking a foundation model fairly
1. Same rolling-origin windows, horizon, series and metric as every other model (`backtesting-and-metrics.md`). At each cutoff give the model only history up to the cutoff and only covariates known then.
2. Same calendar knowledge: if the GBDT gets Ramadan/Eid flags, pass them to the FM as future covariates (models that accept them), or the comparison is unfair to the FM.
3. Context length is a hyperparameter: more is not always better (old regimes). Try e.g. 1, 2 and 3 seasonal cycles.
4. Score point (MASE/WAPE/bias) and probabilistic quality (pinball/scaled CRPS, interval coverage) by segment: fast movers, intermittent, new items, event windows.
5. Measure cost: wall time and memory per 1,000 series per forecast, CPU vs GPU, cold start of the checkpoint download. A model 2 % better that needs a GPU fleet may lose to LightGBM on a laptop.
6. Repeat on a second period; adopt only if it wins on the decision metric in both and does not lose badly on any segment that drives money.

## 5. Production traps
| Trap | Consequence | Fix |
|---|---|---|
| Checkpoint downloaded at runtime from the hub | outages, silent model change, supply-chain risk | vendor the weights in your artifact store, pin revision, verify hash |
| Quantile crossing after post-processing | p90 < p50 for some days | sort quantiles per row after any adjustment |
| Treating FM medians as order quantities | service level ignored | order from the service-level quantile of the lead-time sum |
| Feeding stock-out zeros as context | FM learns low demand like any model | mask or impute censored days first |
| Negative or fractional forecasts for counts | invalid orders | clip at 0, round with pack sizes at the ordering step only |
| Hierarchy levels forecast independently by the FM | store sums != region forecast | reconcile with hierarchicalforecast, exactly like other base models |
| Text steering (Chronos-3) calling a hosted LLM | data leaves your boundary, non-reproducible inputs | log the generated statements; keep it off for regulated data unless approved |
| CPU sandbox | base/large models need a GPU | smoke test with tiny/mini on a few series; full runs NOT_RUN(unavailable) |

## 6. Minimal Chronos-3 call (shape of the API)
```python
from chronos import Chronos3Pipeline
pipe = Chronos3Pipeline.from_pretrained("amazon/chronos-3-mini", device_map="cpu")
pred = pipe.predict_df(context_df,               # id, timestamp, target (+ past covariates)
                       future_df=future_cov_df,   # known-future covariates only (calendar, planned promos)
                       prediction_length=14, quantile_levels=[0.1, 0.5, 0.9],
                       id_column="unique_id", timestamp_column="ds", target="y")
lt = pipe.predict_df(context_df, future_df=future_cov_df, prediction_length=10,
                     id_column="unique_id", timestamp_column="ds", target="y",
                     aggregation="sum")           # lead-time demand distribution
```
Then feed `pred` into the same evaluation code as the other models.

## Sources
- chronos-forecasting 3.0.0 README (Apache-2.0 code) - https://pypi.org/project/chronos-forecasting/
- timesfm 3.0.2 README - https://pypi.org/project/timesfm/
- BigQuery TimesFM model - https://docs.cloud.google.com/bigquery/docs/timesfm-model
