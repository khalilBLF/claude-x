# Backtesting, error metrics and forecast intervals

> Read when: designing a forecast evaluation, choosing or explaining an error metric, comparing models, adding prediction intervals or quantiles, monitoring forecast accuracy in production.

## Rolling-origin design
A backtest replays the decision: at cutoff c, train on data <= c, forecast c+1..c+h, compare to actuals. Repeat for several cutoffs.

| Knob | Rule of thumb | Why |
|---|---|---|
| `h` | the real decision horizon at the real grain | errors grow with horizon; evaluating h=1 for a 14-day decision flatters |
| `n_windows` | >= 3, ideally covering a full seasonal cycle of events | one window = one season's luck |
| `step_size` | = h (non-overlapping) or the replanning cadence | overlapping windows are correlated, fine for ranking models, not for intervals of the mean |
| `refit` | True for small data; an int (refit every k windows) or False for speed | statsforecast and mlforecast both accept `refit: bool | int` (checked 2026-12) |
| `input_size` | None (expanding) by default; fixed window when old regimes mislead | e.g. pre-2020 behaviour |
| Gap | add a gap = data latency if yesterday's sales arrive late | the model cannot use data it will not have |

Event coverage: list the events that matter (Ramadan start, last 10 days, Eid al-Fitr, Eid al-Adha, Black Friday, back-to-school, summer) and make sure at least one cutoff sits a horizon before each. Report errors for event windows separately from normal weeks.

Leakage audit for every feature: "at cutoff c, could I have computed this value for every day of the horizon?" Typical leaks: rolling means on unshifted target, target encoding over the full history, price of the day when prices are set late, weather actuals instead of forecasts, stock levels after replenishment, data revisions (returns booked later).

## Metrics: what each one punishes
| Metric | Formula (per series unless noted) | Use | Lies when |
|---|---|---|---|
| MAE | mean |y - yhat| | one series, same units | comparing series of different scale |
| RMSE | sqrt(mean (y - yhat)^2) | penalise big misses | dominated by a few spikes |
| MAPE | mean |y - yhat| / |y| | almost never | zeros (infinite), small values; rewards under-forecast |
| sMAPE | mean 2|y - yhat| / (|y| + |yhat|) | legacy comparisons | asymmetric, unstable near 0 |
| WAPE | sum |y - yhat| / sum |y| (over items/days) | retail aggregates, business-friendly | hides per-item errors on slow movers |
| MASE | MAE / in-sample MAE of seasonal naive | comparing across series; < 1 beats seasonal naive | series that are almost constant in training |
| RMSSE | RMSE scaled by naive in-sample RMSE (M5) | ranking global models across many series | same as MASE |
| Bias | sum (yhat - y) / sum y | inventory decisions | cancelling errors look perfect |
| Pinball / quantile loss | sum over quantiles of weighted under/over error | quantile forecasts | quantiles that cross |
| Scaled CRPS | probabilistic accuracy, scaled | comparing distributions | needs samples or many quantiles |
| Coverage | share of actuals inside the interval | interval calibration | width ignored: always pair with width |

utilsforecast 0.2.17 ships `mae, mse, rmse, mape, smape, wape, mase, rmsse, msse, bias, quantile_loss, mqloss, scaled_crps, coverage, winkler_score, tweedie_deviance` among others (checked by import, 2026-12); use `utilsforecast.evaluation.evaluate(df, metrics=[...], train_df=...)` (scaled metrics need `train_df`).

Aggregation choices to state in every report:
- per series then mean (each SKU equal) vs volume-weighted (WAPE: big SKUs dominate). Business usually wants weighted; data scientists often report unweighted. Show both.
- per horizon step: error at day 1 vs day 14 informs replanning frequency.
- by segment: fast/slow movers, new items, event windows.

## Comparing models
- Same cutoffs, same series, same metric. Fail the comparison if any model saw a different training window.
- Rank per series and count wins vs seasonal naive; a model that wins on average but loses on 40 % of series may be wrong for the slow movers.
- Differences under ~2-3 % in WAPE across a few windows are usually noise; check stability across windows (std of the per-window metric) before switching.
- Ensembles of a few diverse models (ETS + Theta + LightGBM) are cheap and robust; median of models is often better than any single one.

## Intervals and quantiles
- statsforecast models give `level=[80, 95]` intervals from model assumptions; these are often too narrow for retail data.
- Conformal intervals: statsforecast `ConformalIntervals(h=..., n_windows=...)` and mlforecast `PredictionIntervals(n_windows=..., h=...)` calibrate from backtest residuals; need enough windows (n_windows x h residuals per series).
- Quantile regression: LightGBM `objective="quantile", alpha=0.9` per quantile (watch for crossing; sort predictions per row), or neuralforecast with a multi-quantile loss.
- Check coverage on the backtest: a nominal 90 % interval should cover about 90 % of actuals; report width too.
- For stock decisions, the service-level quantile (e.g. 95th percentile of lead-time demand) is the output, not the mean.

## Production monitoring
- Store every forecast with cutoff, model version and horizon step; compute realised error when actuals arrive.
- Track WAPE and bias weekly by segment; alert on bias drift (e.g. |bias| > 10 % for 3 weeks) rather than on single bad days.
- Champion-challenger: run a challenger in shadow, compare on the same live weeks, switch only after several weeks of consistent wins.
- Data drift checks: number of active series, share of zeros, mean level per category, missing days; most "model failures" are data failures (late POS uploads, a store not syncing).
- Retrain cadence: weekly for daily retail is typical; event periods (Ramadan) may need daily refresh of the most recent level.

## Reporting template
"14-day daily forecasts, 3,420 store-SKU series, 6 cutoffs every 14 days from 2026-08-01 to 2026-10-24 (no Ramadan inside this range: event accuracy not yet measured). WAPE: SeasonalNaive 31.2 %, AutoETS 27.9 %, LightGBM global 24.6 %; MASE (mean over series) 1.00 / 0.88 / 0.79; bias -1.8 % / -4.1 % / +0.9 %. LightGBM wins on 71 % of series vs seasonal naive, loses mostly on intermittent items (Croston SBA better there). 90 % conformal intervals cover 88 %."

## Sources
- https://nixtlaverse.nixtla.io/statsforecast/docs/tutorials/crossvalidation.html.md
- utilsforecast 0.2.17, statsforecast 2.1.1, mlforecast 1.1.0 signatures checked by running them (2026-12-19); versions from https://pypi.org/pypi/utilsforecast/json
