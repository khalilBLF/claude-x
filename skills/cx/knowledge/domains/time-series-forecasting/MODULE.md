# Time-series forecasting

> Load when: forecasting sales, demand, stock, traffic, calls, energy or cash; backtesting; seasonality and holidays (Ramadan, Eid, Hijri calendar); hierarchical forecasts (store x SKU); intermittent demand; anomaly detection on metrics; libraries `statsforecast`, `mlforecast`, `neuralforecast`, `hierarchicalforecast`, `prophet`, `darts`, `sktime`, `pmdarima`, `chronos-forecasting`, `timesfm`; columns `unique_id, ds, y`; POS sales history. Skip when: generic tabular ML (`../data-ml/MODULE.md`), alerting on infra metrics with fixed thresholds (`../observability-sre/MODULE.md`), pipelines that only move data (`../data-engineering/MODULE.md`). Pairs with: `../data-ml/MODULE.md`, `../payments-commerce/MODULE.md` (POS data), domain `inventory-supply-chain` (turning forecasts into orders), `../recommender-systems/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. The decision and its lead time: reorder every Monday with 10-day supplier lead time means horizon = lead time + review period at daily grain, per SKU-store. Horizon, grain and level come from the decision, not from the data.
2. Data shape: number of series, length of each (median and min), frequency, gaps, share of zeros per series (intermittency), start/end dates per series (new and discontinued items).
3. Is `y` demand or sales? Stock-outs cap sales; zeros during stock-outs are censored demand, not zero demand. Find stock-on-hand or availability flags.
4. Calendar facts for the market: weekend (Algeria: Friday-Saturday), public holidays, Ramadan and Eid dates per year, school holidays, paydays, promotions, price changes.
5. Existing baseline and how it is evaluated (single holdout? in-sample fit? MAPE?).
6. Versions: `python -c "import statsforecast, pandas; print(statsforecast.__version__, pandas.__version__)"`. pandas 3 rejects old aliases (`M`, `Q`, `Y`, `H`, `T`, `S`): use `ME`, `QE`, `YE`, `h`, `min`, `s` (checked on pandas 3.0.5).
7. Sandbox: CPU only; neural models train as small smoke runs; full runs are `NOT_RUN(unavailable)`.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Data format | long frame `unique_id, ds, y` (+ exogenous columns), regular frequency, gaps filled explicitly | wide only for a handful of series |
| Baselines | `SeasonalNaive` and `Naive`, plus `HistoricAverage`/`WindowAverage` for intermittent series | always report them |
| Statistical | statsforecast 2.1.1: `AutoETS`, `AutoARIMA`, `AutoTheta`, `MSTL` for multiple seasonalities (all verified 2026-12) | Prophet 1.6.0 when analysts need its decomposition plots and custom holidays |
| Intermittent demand | `CrostonSBA`, `ADIDA`, `IMAPA`, `TSB` (statsforecast) | aggregate to weekly first if the decision allows |
| Many series with covariates | mlforecast 1.1.0 + LightGBM global model with lags, rolling stats on lagged target, calendar features | neuralforecast 3.4.1 (NHITS, TFT) only with long histories and GPU |
| Zero-shot / short histories / cold start | foundation model as a challenger: Chronos-3 (`chronos-forecasting` 3.0.0; tiny/mini run on CPU) or TimesFM 3.0; BigQuery `AI.FORECAST` when data lives there | adopt only after it wins the same rolling-origin backtest |
| Hierarchies | hierarchicalforecast 1.5.3: `BottomUp`, `MinTrace(method="mint_shrink", nonnegative=True)` | `TopDown` for very sparse bottom levels |
| Evaluation | rolling-origin `cross_validation(h=..., n_windows>=3, step_size=h)` + utilsforecast losses (`mase`, `rmsse`, `wape`, `bias`) | a single holdout only for very short histories, flagged as weak |
| Other toolkits | darts 0.48.1, sktime 1.3.0 (verified 2026-12) | when the team already uses them |
| Hijri dates | `hijridate` 2.6.0 (Umm al-Qura, 1343-1500 AH) + `holidays` 0.111 `country_holidays("DZ")` (Islamic dates marked estimated) | official announced dates override both |

## Rules
1. Beat seasonal naive on the same backtest before shipping anything, because on retail and ops data it is often within a few percent of complex models.
2. Evaluate with rolling-origin backtests (several cutoffs, each forecasting the real horizon), never one split and never in-sample fit, because one window can be a lucky season.
3. Every feature must be known at forecast time for the whole horizon: lags >= horizon (or recursive), rolling stats on shifted targets, future promotions only if planned in advance, weather only as a forecast.
4. Use scaled or volume-weighted errors (MASE/RMSSE per series, WAPE for aggregates, plus bias), not MAPE, because MAPE explodes on zeros and rewards under-forecasting.
5. Shift every window feature within each series (`groupby(id).shift(1)`), because an unshifted rolling mean includes today's target.
6. Model moving holidays from a Hijri-aware calendar with pre/post windows (Ramadan days 1-30, last 10 nights, Eid day -3..+3), never as fixed Gregorian months, because Ramadan moves about 11 days earlier every year.
7. Treat stock-out days as missing demand (mask or impute), not zeros, or the model learns to under-forecast your best sellers.
8. Forecast at the decision level and reconcile across levels (store, region, total); never sum independent bottom forecasts and independent totals that disagree.
9. Report intervals or quantiles when the decision is a stock level (newsvendor, safety stock); a point forecast cannot set service levels.
10. Fill time gaps explicitly (`utilsforecast.preprocessing.fill_gaps` or `asfreq`) and decide zero vs missing per cause; most libraries assume regular steps.
11. Keep the cutoff, model version, features and data snapshot with every forecast run so any number can be reproduced.

**Expert moves**
- Choose horizon and grain from the decision, then aggregate: weekly forecasts of slow movers beat daily ones, then disaggregate with day-of-week profiles.
- Make backtest windows cover the hard periods (Ramadan, Eid, Black Friday, back-to-school): set `n_windows` and `step_size` so at least one cutoff precedes each event.
- For thousands of series, one global LightGBM with lags and calendar features usually beats per-series ARIMA and trains in minutes; keep per-series stats models as fallback for short histories.
- New items: borrow from similar items (category curve scaled by early sales) instead of fitting 5 points.
- Promotions: model uplift separately from baseline demand, then add; avoid training baseline models on promo days without a promo flag.
- Bias matters more than accuracy for inventory: a 5 % persistent under-forecast empties shelves even when WAPE looks good.
- Clip negatives only at the end (or use nonnegative reconciliation) and say so.
- Since late 2025 pretrained models (Chronos-2/3, TimesFM 3.0) take covariates zero-shot: run one as a standing challenger, feed it the same calendar/promo covariates, pin the checkpoint revision, and judge it per segment and on cost per 1,000 series.
- Lead-time demand is the quantile of the **sum**, never the sum of daily quantiles (summed p90s overstate it): simulate paths, use horizon-total backtest residuals, or a model that forecasts the sum (Chronos-3 `aggregation="sum"`).

## Patterns
**Rolling-origin backtest with baselines (statsforecast + utilsforecast).**
```python
from statsforecast import StatsForecast
from statsforecast.models import SeasonalNaive, AutoETS, AutoTheta
from utilsforecast.evaluation import evaluate
from utilsforecast.losses import mase, wape, bias
from functools import partial

sf = StatsForecast(models=[SeasonalNaive(season_length=7), AutoETS(season_length=7),
                           AutoTheta(season_length=7)], freq="D", n_jobs=-1)
cv = sf.cross_validation(df=train_df, h=14, n_windows=6, step_size=14)   # 6 cutoffs, 2 weeks apart
scores = evaluate(cv.drop(columns="cutoff"), metrics=[partial(mase, seasonality=7), wape, bias],
                  train_df=train_df)
print(scores.groupby("metric").mean(numeric_only=True))
```
`season_length` follows the frequency: daily data 7 (and 365 via `MSTL` with several), weekly 52, monthly 12, hourly 24 and 168.

**Leak-free features for a global model (mlforecast).**
```python
from mlforecast import MLForecast
from mlforecast.lag_transforms import RollingMean
fcst = MLForecast(models=[lgb.LGBMRegressor(objective="tweedie", verbose=-1)], freq="D",
                  lags=[7, 14, 28], lag_transforms={7: [RollingMean(window_size=7)]},
                  date_features=["dayofweek", "month"])
cv = fcst.cross_validation(df=train_df, n_windows=4, h=14, static_features=[])
```
Lag transforms are computed on lagged values per series, so they cannot see the target. Add Ramadan/Eid flags as exogenous columns known in the future.

**Hierarchy (stores -> region -> total).**
```python
Y_df, S_df, tags = aggregate(df=sales, spec=[["country"], ["country", "region"], ["country", "region", "store"]])
Y_hat = sf.forecast(df=Y_df, h=14, fitted=True); Y_fit = sf.forecast_fitted_values()
rec = HierarchicalReconciliation([BottomUp(), MinTrace(method="mint_shrink", nonnegative=True)])
Y_rec = rec.reconcile(Y_hat_df=Y_hat, Y_df=Y_fit, S_df=S_df, tags=tags)
```

**Anomaly flag on a metric.** Fit on history, forecast with an 99 % interval (`level=[99]`), flag points outside it, require two consecutive breaches or a minimum absolute delta before alerting. Recompute after holidays; holidays are not anomalies.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Backtest great, production poor | leakage: unshifted rolling features, future covariates, random K-fold | shift per series, lags >= h or recursive, rolling-origin CV |
| Error spikes every Ramadan | fixed-month or no holiday features; last year's Ramadan in a different month | Hijri-derived flags with pre/post windows; backtest window over Ramadan |
| MAPE infinite or huge | zeros in actuals | MASE/RMSSE/WAPE; report bias |
| Best sellers under-forecast | stock-out zeros treated as demand | mask stock-out days, impute, or model with availability |
| `ValueError: Invalid frequency: M` | pandas 3 removed old aliases | `ME`, `QE`, `YE`, `h`, `min`, `s` |
| Forecast flat line | too short history for seasonal model, or series all zeros | aggregate in time, intermittent models, borrow from similar series |
| Sum of stores != total forecast | independent models per level | reconcile (BottomUp/MinTrace) |
| Negative demand forecasts | additive models on low counts | `nonnegative=True`, Tweedie/Poisson objective, clip last |
| Daily model ignores weekly pattern | `season_length` wrong for frequency | 7 for daily, 52 weekly, 12 monthly, 24/168 hourly |
| Lags shifted across products | `shift` without `groupby(series)` on a stacked frame | `groupby(id).shift(k)` or mlforecast lags |
| Prophet holiday effect missing in future | holidays table only covers training years | generate holiday rows through the end of the horizon |
| Anomaly alerts every Eid | detector not told about holidays | holiday regressors or suppression windows |
| Safety stock far too high | daily p90s summed over the lead time | quantile of simulated or directly forecast totals |
| Model ranking flips next quarter | `n_windows=1` backtest | >= 3 windows covering the key events |
| Foundation model "wins" on a public leaderboard, loses on your data | pretraining overlap with benchmarks; no covariates passed | benchmark on private data in your own CV with the same covariates |

## Security
- Forecast inputs (sales by store, prices) are commercially sensitive: role-based access, no raw exports in notebooks committed to git; aggregate before sharing with suppliers.
- Do not load pickled models from untrusted sources (`../data-ml/MODULE.md`).
- External covariates fetched from APIs (weather, FX) need timeouts, caching and validation; a bad feed silently corrupts every forecast.
- Customer-level series are personal data; forecast at product/store level unless the use case requires more (`../privacy-compliance/MODULE.md`).

## Performance
- statsforecast fits thousands of series in parallel (`n_jobs=-1`); the first call compiles with numba, so time a second call.
- Global LightGBM: one model for all series; keep features numeric, categorical ids as `category`; train on the recent 2-3 years unless long seasonality needs more.
- Cut history to what matters; filter dead series (no sales in 6+ months) out of training and forecast them as zero explicitly.
- Polars or DuckDB for feature prep on large POS tables; pass pandas or polars frames to Nixtla libraries (both supported).

## Verify
| Check | Command | Verdict |
|---|---|---|
| Backtest | `cross_validation` with `n_windows>=3` at the real horizon; table of MASE/WAPE/bias per model incl. SeasonalNaive | PASS if model beats baseline on the agreed metric |
| Leakage | unit test: feature at time t computed only from y up to t-h (shuffle future rows, features unchanged) | PASS/FAIL |
| Calendar | test Ramadan/Eid flags for 3 years against `hijridate` and announced dates | PASS/FAIL |
| Coherence | reconciled bottom sums equal upper levels (tolerance 1e-6) | PASS/FAIL |
| Frequency | `pd.infer_freq` per series, gap count = 0 after filling | PASS/FAIL |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain time-series-forecasting` | no high findings |
| Neural/full runs | GPU training | `NOT_RUN(unavailable)` with the command |
Report errors with horizon, cutoffs, number of series and baseline; "MAPE 8 %" alone is not evidence.

## Review checklist
- [ ] Horizon, grain and level set by the decision
- [ ] Rolling-origin backtest covering seasonal events; baseline reported
- [ ] Scaled/weighted metrics and bias; no MAPE on zeros
- [ ] Features shifted per series; future covariates truly known
- [ ] Ramadan/Eid from Hijri calendar with windows, through the horizon
- [ ] Stock-outs handled as censored demand
- [ ] Gaps filled explicitly; pandas 3 frequency aliases
- [ ] Hierarchy reconciled; nonnegative where counts
- [ ] Intervals/quantiles for stock decisions
- [ ] Run metadata stored (cutoff, version, data snapshot)

## Go deeper
- `backtesting-and-metrics.md`: open for rolling-origin design, metric formulas and when each lies, intervals (conformal, quantile), comparing models statistically, monitoring live accuracy.
- `calendar-and-hijri-effects.md`: open for Ramadan, Eid, Hijri conversion, Algerian weekend and holidays, moving-event features, Prophet holiday tables, uncertainty of announced dates.
- `foundation-models-and-model-choice.md`: open to choose the model family, use Chronos-3/Chronos-2/TimesFM 3.0 or BigQuery `AI.FORECAST` zero-shot, benchmark them fairly, size hardware, forecast lead-time sums or peaks.
- `retail-demand-and-hierarchies.md`: open for POS demand forecasting, stock-outs and censored demand, intermittent items, new products, promotions, hierarchy reconciliation, safety stock, anomaly detection on sales.

## Sources
- https://nixtlaverse.nixtla.io/statsforecast/docs/tutorials/crossvalidation.html.md
- https://nixtlaverse.nixtla.io/hierarchicalforecast/examples/introduction.html.md
- https://nixtlaverse.nixtla.io/hierarchicalforecast/examples/nonnegativereconciliation.html.md
- https://meta.github.io/prophet/docs/seasonality,_holiday_effects,_and_regressors.html
- https://python-holidays.readthedocs.io/en/latest/_autosummary/holidays.countries.algeria.html
- https://pypi.org/project/hijridate/
- Versions and APIs: PyPI JSON API (checked 2026-12-21; chronos-forecasting 3.0.0, timesfm 3.0.2, prophet 1.6.0, neuralforecast 3.4.1); statsforecast, mlforecast, hierarchicalforecast, utilsforecast, holidays, hijridate signatures checked by running them.
