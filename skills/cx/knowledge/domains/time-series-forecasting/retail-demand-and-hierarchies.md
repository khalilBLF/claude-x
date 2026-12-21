# Retail and POS demand forecasting, hierarchies, anomalies

> Read when: forecasting sales per store and SKU from POS or e-commerce data, reorder points and safety stock, stock-outs, intermittent or new items, promotions, reconciling store/region/total forecasts, detecting anomalies in sales or operational metrics.

## From POS rows to series
1. Aggregate transactions to `(store, sku, day)` quantity; keep returns as a separate series or net them by sale date (decide and document); remove test/void transactions.
2. Build the full grid: every active store x sku x day between first sale and last date (or discontinuation), with zeros where nothing sold. Without the grid, zeros are missing rows and every model over-forecasts slow movers.
3. Join availability: stock-on-hand at day end, or "listed/delisted" dates. Mark `available = stock_on_hand > 0 or sales > 0`.
4. Join price, promotion flag and depth, display/feature flags, store open flag (holidays, inventory days), and the calendar table (Ramadan/Eid features, see `calendar-and-hijri-effects.md`).
5. Classify each series: smooth, erratic, intermittent, lumpy (ADI > 1.32 means intermittent; CV^2 > 0.49 means erratic or lumpy, Syntetos-Boylan cut-offs), plus new (< 8 weeks of history) and dead (no sales in 26 weeks).

## Censored demand (stock-outs)
- Sales = min(demand, available stock). Days with zero stock and zero sales say nothing about demand.
- Options, in order of effort: drop unavailable days from training (mask) and from metrics; impute demand for those days from similar days/stores; model demand with availability as a feature and set it to available at forecast time.
- Partial-day stock-outs (sold out at 3 pm) bias daily sales down too; if hourly sales exist, flag days where sales stopped early.
- Metrics computed on days with stock-outs reward models that predict low; exclude them from evaluation.

## Choosing a method per segment
| Segment | Method | Notes |
|---|---|---|
| Smooth, long history | ETS/Theta per series, or global LightGBM | compare both in the same backtest |
| Many related series with covariates (price, promo) | global LightGBM (mlforecast) with Tweedie objective | Tweedie/Poisson handle zeros and skew |
| Intermittent | CrostonSBA, TSB (handles obsolescence), ADIDA/IMAPA (temporal aggregation) | point forecasts of intermittent items are rates; set stock by quantiles |
| New items (< 8 weeks) | analogue/category curve scaled by early sales, or global model with item attributes | flag low-confidence forecasts |
| Dead items | forecast 0, alert merchandising | do not let them pollute averages |
| Very short series at store level | forecast at region/category, disaggregate by recent shares | hierarchy below |

## Promotions and price
- Separate baseline from uplift: train with promo flags and price features so the baseline is not inflated by past promos.
- Post-promo dip (pantry loading) and cannibalisation of substitutes are real; add `days_since_promo_end` and category-level promo intensity.
- Price elasticity from observational data is confounded (promos coincide with seasons); treat estimated elasticities as hypotheses, validate with controlled price tests.
- Future promotions are known only if planned; for unplanned promos, forecast without and add the uplift when the promo is decided.

## Hierarchies and reconciliation
Typical structures: product (total -> department -> category -> SKU), geography (country -> region/wilaya -> store), and their cross product (grouped hierarchy).

hierarchicalforecast 1.5.3 workflow (checked by running it, 2026-12):
1. `aggregate(df, spec)` builds all levels from bottom data and returns `Y_df, S_df, tags`.
2. Base forecasts for every level; ask for `fitted=True` and pass `forecast_fitted_values()` as `Y_df` when the reconciler needs in-sample residuals (MinTrace variants using residual covariance).
3. `HierarchicalReconciliation(reconcilers=[...]).reconcile(Y_hat_df=..., Y_df=..., S_df=..., tags=...)`.

| Reconciler | Choose when |
|---|---|
| `BottomUp()` | bottom series have enough signal; simplest to explain |
| `TopDown(method="forecast_proportions")` | bottom very noisy or sparse; strictly hierarchical (not grouped) |
| `MiddleOut` | one middle level (e.g. category x region) is the most reliable |
| `MinTrace(method="ols" / "wls_struct" / "wls_var" / "mint_shrink")` | general default; `mint_shrink` uses shrunk residual covariance; `wls_struct` needs no residuals |
| `MinTrace(..., nonnegative=True)` | counts: keeps reconciled forecasts >= 0 (Nixtla example shows it avoids large negatives and lowered scaled MSE) |
No reconciler wins everywhere (the HierarchicalForecast paper's tables vary by dataset); backtest at least BottomUp and MinTrace on your data and evaluate at every level that a decision uses.

## From forecast to order quantity
The replenishment formulas (reorder point, safety stock, order-up-to, MOQ and pack rounding) live in domain `inventory-supply-chain`. What the forecast must hand over:
- Lead-time demand as a distribution, not a point: quantiles of the sum over the lead time (simulate paths or use the quantile of the summed forecast), never the sum of daily quantiles.
- Backtest residuals over the lead-time window per segment, so the safety stock uses real error, not model-assumed variance; intermittent and skewed items need empirical quantiles.
- For perishables, the newsvendor target quantile = underage cost / (underage + overage cost).

## Anomaly detection on sales and ops metrics
- Forecast-based: forecast each series with intervals; actuals outside the 99 % interval are candidates. Requires holiday features so Eid is not an "anomaly".
- Robust residual method: STL/MSTL decomposition, then flag residuals beyond k x MAD (k around 3.5) of the residual; MAD resists the outliers you are hunting.
- Global methods (Isolation Forest on engineered features) are fine for multivariate operational data but produce unexplained scores; attach the top contributing features.
- Rules that cut noise: minimum absolute delta (e.g. >= 20 units or >= 5 % of daily volume), persistence (2 consecutive points), suppress during known events and store closures, group alerts per store.
- Classic data anomalies to test first: a store with all-zero sales (POS not syncing), duplicated uploads (exact double sales), timezone shifts (sales on wrong day around midnight), unit changes (packs vs units).
- PyOD 3.6.10 (verified 2026-12) offers many detectors for tabular anomaly scoring; prefer the simple forecast-residual method first for time series.

## Data checks before every training run
- Row count per day roughly stable; no store with sudden zero days unless closed.
- No duplicated `(unique_id, ds)` keys.
- Last date equals expected cutoff (late uploads).
- Share of zeros per category vs last run.
- Price and promo columns non-null for the horizon.

## Sources
- https://nixtlaverse.nixtla.io/hierarchicalforecast/examples/introduction.html.md
- https://nixtlaverse.nixtla.io/hierarchicalforecast/examples/nonnegativereconciliation.html.md
- https://arxiv.org/html/2207.03517v6
- statsforecast 2.1.1 model names (CrostonSBA, TSB, ADIDA, IMAPA) and hierarchicalforecast 1.5.3 signatures checked by running them (2026-12-19); pyod version from https://pypi.org/pypi/pyod/json
