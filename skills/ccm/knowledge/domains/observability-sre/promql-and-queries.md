# PromQL, LogQL and query correctness

> Read when: writing or reviewing PromQL in dashboards, recording or alert rules; percentiles from histograms; error ratios; "the graph says X but users say Y"; upgrading to Prometheus 3; LogQL that times out; hunting cardinality. Facts verified 2026-12-19 against prometheus.io and grafana.com; own words.

A wrong query is worse than no query: it pages for nothing or stays green during an outage. Most mistakes are the same eight.

## Counters
- `rate(x_total[w])` = per-second average over the window, reset-aware, extrapolated to the window edges. `increase()` is `rate * w` (so it can be fractional). `irate()` uses only the last two samples: fine for a zoomed-in volatile graph, wrong for alerts and SLOs.
- Rate first, aggregate second: `sum by (job) (rate(x_total[5m]))`. Summing counters before `rate` (`rate(sum(x)[5m:])`) turns one instance restart into a huge spike or dip.
- Window at least 4 scrape intervals. Grafana's `$__rate_interval` is `max($__interval + scrape_interval, 4 * scrape_interval)`; set the data source scrape interval to the real (longest) one or it computes nonsense. In rules use fixed windows that match the SLO math (5m, 30m, 1h, 6h...).
- Prometheus 3 range selectors are left-open: a 5m range over 1-minute samples returns 5 samples, not 6, and a subquery like `foo[1m:1m]` can return a single point, which gives `rate`/`increase` no data. Widen it (`foo[2m:1m]`).
- A counter that only appears after its first increment has no series before that: initialise labelled counters to 0 at startup for known label values, or `rate` and ratios show gaps.

## Histograms and percentiles
- Classic histograms: `histogram_quantile(0.95, sum by (le, route) (rate(x_bucket[5m])))`. Keep `le` in every aggregation; drop any other label you like.
- Native histograms (prefer them when your Prometheus and backend support them): no `le`; `histogram_quantile(0.95, sum(rate(x[5m])))`, plus `histogram_avg`, `histogram_count`, `histogram_sum`, `histogram_fraction`. Bucket layout can change later without breaking queries.
- Percentile error comes from bucket width (classic) or resolution (native). A p95 of "0.47 s" from buckets 0.25 and 0.5 means "between 0.25 and 0.5". Put boundaries at your SLO threshold.
- Never average percentiles or summary quantiles across instances (`avg(x{quantile="0.95"})` is meaningless). Summaries cannot be aggregated; histograms can.
- "Share of requests under 300 ms": native `histogram_fraction(0, 0.3, sum(rate(x[5m])))`; classic `sum(rate(x_bucket{le="0.3"}[5m])) / sum(rate(x_count[5m]))`, which is exact only if a bucket boundary sits at 0.3. Use base units (seconds, bytes).
- Average latency: `sum(rate(x_sum[5m])) / sum(rate(x_count[5m]))` (aggregate after `rate`, before dividing); it hides tails, so show it next to a percentile, never alone.
- Prometheus 3 normalises `le` and `quantile` label values to float form (`le="1"` becomes `le="1.0"`): queries and dashboards with integer forms silently match nothing after the upgrade.
- Ingesting classic histograms into Prometheus 3: consider native histograms with custom buckets (NHCB) for cheaper storage; classic scraping alongside native needs `always_scrape_classic_histograms`, native scraping `scrape_native_histograms`.

## Ratios and joins
- Error ratio: `sum by (job) (rate(errors_total[5m])) / sum by (job) (rate(requests_total[5m]))`. Same window, same grouping on both sides; otherwise vector matching drops series silently.
- Mismatched labels: use `on(job)` / `ignoring(code)`; many-to-one needs `group_left(label)`. An empty result is usually a matching problem, not "no errors".
- No traffic gives `0/0 = NaN`: comparisons with NaN are false, so the alert stays quiet; that is correct for burn rates, but pair it with an absence alert. `or vector(0)` drops all labels: use it only on fully aggregated expressions.
- Filter health checks and bots out of the SLI at the source labels, not by subtracting later.

## Missing data and staleness
- A series vanishes from instant queries a few minutes after its last sample (default lookback 5 minutes) or immediately when the target disappears (staleness markers). "No data" and "zero" are different states.
- Alert on absence explicitly: `up{job="api"} == 0` for a down target, `absent(up{job="api"})` when the job vanished from discovery, `absent_over_time(heartbeat_total[15m])` for batch jobs that must report.
- For cron/batch work, export "last success timestamp" as a gauge and alert on `time() - last_success_seconds > threshold`; counters of a job that died are just absent.

## Rules and alerts
- Alert on recording rules, not on long raw queries: cheaper and the same numbers appear in dashboards. Name recording rules `level:metric:operations` (for example `job:http_requests:rate5m`).
- `for:` holds an alert in pending until the condition lasted that long; alerts without it fire on the first evaluation. `keep_firing_for:` keeps it firing after recovery to stop flapping pages.
- Templates: `{{ $labels.route }}`, `{{ $value | humanizePercentage }}`; put the runbook URL in annotations, routing keys (severity, team) in labels.
- Test rules with `promtool test rules` using series that must and must not fire; the unit test is cheaper than the first missed page.
- Prometheus 3 needs Alertmanager 0.16+ with `api_version: v2`; regex `.` now matches newlines in matchers and relabelling (use `[^\n]` to keep old behaviour); missing or unknown scrape `Content-Type` fails the scrape unless `fallback_scrape_protocol` is set; `holt_winters` became `double_exponential_smoothing` behind a feature flag.

## Cardinality hunting
- Top metric names by series: `topk(10, count by (__name__)({__name__=~".+"}))`; then for one metric `count by (label) (metric)` per label to find the exploding one.
- Prometheus UI "TSDB Status" and `promtool tsdb analyze <dir>` show the label pairs with the most series and churn.
- Fix at the source (drop the label in code), then at ingestion (`metric_relabel_configs` with `labeldrop`, or a Collector `transform`), then aggregate with recording rules.

## LogQL (Loki)
- Narrow the time range through the query API/time picker, not inside the query; Loki keeps an index per day, so a 30-day range reads 30 indexes.
- Most specific stream selector first (`{app="api", env="prod"}`); stream labels must stay low-cardinality (no user ids, request ids): put those in the log line or structured metadata and filter on them.
- Line filters (`|=`, `!=`) before parsers (`| json`, `| logfmt`, `| pattern`), plain contains before regex (`|~` only as a last resort).
- Metrics from logs: `sum by (level) (count_over_time({app="api"} | json | level="error" [5m]))`; for dashboards that run all day, turn the query into a recording rule.

## Symptom -> first three queries
| Symptom | Check first |
|---|---|
| p95 looks flat while users report slowness | buckets wide around the threshold?; `le` dropped somewhere?; measured at the service, not the edge? |
| Error-rate alert never fired in an outage | NaN from no traffic?; label mismatch between numerator and denominator?; absence alert exists? |
| Spike to huge values after a deploy | `rate` applied after `sum`?; counter reset in a recording rule?; window shorter than 4 scrapes? |
| Dashboards empty after Prometheus 3 upgrade | `le="1"` style matchers?; subqueries with one point?; metric names changed by UTF-8 validation? |
| Grafana graph changes shape when zooming | `$__rate_interval` vs fixed window; scrape interval set wrong in the data source |
| Prometheus memory climbing | series churn from pod or version labels?; unbounded label in a new metric?; TSDB Status top label pairs |
| Loki query times out | range too wide?; broad selector?; regex or parser before line filters? |

## Sources
- https://prometheus.io/docs/practices/histograms/
- https://prometheus.io/docs/prometheus/latest/migration/
- https://prometheus.io/docs/prometheus/3.9/configuration/alerting_rules/
- https://grafana.com/docs/grafana/latest/datasources/prometheus/template-variables/
- https://grafana.com/docs/loki/latest/query/bp-query/
