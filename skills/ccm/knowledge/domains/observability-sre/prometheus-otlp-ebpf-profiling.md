# Prometheus 3 with OTLP, native histograms, eBPF zero-code and profiles

> Read when: sending OTel metrics straight into Prometheus (OTLP receiver), upgrading Prometheus 2 -> 3 or across 3.x minors, switching to native histograms, deciding between eBPF zero-code instrumentation (OBI) and SDKs, adding continuous profiling, or sizing a metrics bill before it explodes. Kubernetes collection topology belongs to `../kubernetes-platform/MODULE.md`; packet-level debugging to `../networking-protocols/MODULE.md`. Verified: 2026-12-21.

## 1. Versions that matter (verified 2026-12)
| Component | State | Consequence |
|---|---|---|
| Prometheus | 3.17.0 latest (2026-12-10), 3.16.0 (2026-11-04); LTS line 3.13.x (3.13.7, 2026-12-09) | Read every minor's breaking-change list: 3.16 clamps search `batch_size` to 1000, `--web.external-url` defaults to https with TLS; 3.17 (per rc notes) strips `__type__`/`__unit__` from alert labels and rejects `info(v, {})` |
| Native histograms | Stable since 3.9; the feature flag is a no-op | Scraping them needs `scrape_native_histograms: true` (3.8+), globally or per job |
| OTLP delta metrics | 3.17 deprecates flag `otlp-deltatocumulative` for `otlp-native-delta-ingestion` | Pin the flag name per version in your deploy config |
| OBI (OpenTelemetry eBPF Instrumentation) | v1.0.0 in 2026; config v2 is the contract, config v1 frozen | Run `obi config migrate` and `obi config validate` when upgrading from 0.x |
| OTel Profiles | Public alpha in 2026 | Not for critical production; production profiling stays on pprof-based tools |

## 2. Prometheus 2 -> 3 upgrade traps
Upgrade to 2.55 first: the TSDB format changed and a downgrade without data loss only works back to 2.55+.

| Change | What breaks | Do this |
|---|---|---|
| `le`/`quantile` values normalized to floats (`le="1"` -> `le="1.0"`) | Rules and panels filtering `le="1"` silently match nothing | Rewrite literals; relabel only the affected metrics if you cannot |
| Range selectors left-open, right-closed | `foo[1m:1m]` subqueries return one point, so `rate()` returns nothing | Widen (`[2m:1m]`) and re-run `promtool test rules` |
| Missing/unknown scrape `Content-Type` now fails | Exotic exporters go `up == 0` | `fallback_scrape_protocol` per job |
| No default port added to targets | Labels/joins keyed on `host:443` change | Write ports explicitly |
| `remote_write` HTTP/2 off by default | Throughput drop on some receivers | `http_config.enable_http2: true` if you depended on it |
| `${var}` expanded in external labels | A literal `$` in a label value changes | Escape as `$$` |
| Regex `.` matches newline | Relabel rules that relied on stopping at `\n` | `[^\n]` |
| `holt_winters` renamed `double_exponential_smoothing`, behind `promql-experimental-functions` | Rule load fails | Rename and enable the flag |
| Alertmanager v1 API removed | Alerts stop leaving Prometheus | `api_version: v2`, Alertmanager >= 0.16 |
| UTF-8 names accepted | Names may change to what endpoints expose | `metric_name_validation_scheme: legacy` to keep old behaviour per job |
| `GOMEMLIMIT`/`GOMAXPROCS` from container limits | Different GC behaviour under limits | Usually better; `--no-auto-gomemlimit` to opt out |

## 3. OTLP straight into Prometheus
```yaml
# prometheus.yml (start with --web.enable-otlp-receiver)
storage:
  tsdb:
    out_of_order_time_window: 30m     # batching and several Collector replicas deliver late
otlp:
  promote_resource_attributes: [service.name, service.namespace, service.version,
    service.instance.id, deployment.environment.name, k8s.namespace.name, k8s.pod.name]
  translation_strategy: UnderscoreEscapingWithSuffixes   # default; see table
```
SDK side: `OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf`, `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT=http://prom:9090/api/v1/otlp` (the SDK appends `/v1/metrics`), `OTEL_METRIC_EXPORT_INTERVAL=15000` (default 60 s is too coarse for 5-minute burn windows), a unique `service.instance.id` per process (a UUID at startup is fine).

| `translation_strategy` | Names look like | Pick when |
|---|---|---|
| `UnderscoreEscapingWithSuffixes` (default) | `http_server_request_duration_seconds` | Existing PromQL, dashboards, recording rules |
| `NoUTF8EscapingWithSuffixes` | `"http.server.request.duration_seconds"` | New OTel-native stack, UTF-8 everywhere in the query path |
| `NoTranslation` | exact OTel names, no suffixes | Only if nothing collides; type/unit no longer visible in the name |
| `UnderscoreEscapingWithoutSuffixes` | escaped, no suffixes | Avoid: collisions between counters and gauges |

Expert notes:
- Nothing is promoted by default: every other resource attribute lives only on `target_info`. Join with `info(rate(x[2m]))` (needs `promql-experimental-functions`) rather than `* on(job, instance) group_left target_info`, because raw joins fail for up to the 5-minute lookback when identifying labels change.
- Push has no `up` series. Alert on the absence of the service's own series (`absent_over_time(...[10m])`) or a synthetic check, or a dead service looks healthy.
- Every promoted attribute is a label on every series: promote environment and workload identity, never request-scoped values.
- The OTLP endpoint is served by Prometheus's web listener: anyone who can reach it writes series. Protect it with `--web.config.file` (TLS, basic auth) or keep it private behind a Collector.
- Prometheus stores cumulative. SDKs that default to delta (some vendors' settings) need `OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE=cumulative` or the delta ingestion flag above.

## 4. Native histograms: when and how
- Gains: one series per histogram instead of one per bucket, high resolution without choosing buckets, cheaper `histogram_quantile` and exact `histogram_fraction(0, 0.3, ...)` for "share under 300 ms" SLIs.
- Migration: enable `scrape_native_histograms: true` plus `always_scrape_classic_histograms: true` for one release so old panels keep working; switch rules; then drop classic buckets.
- Check the whole path first: remote-write receiver, long-term store, Grafana panels and alert rules must all understand native histograms; one blind hop drops them.
- Queries: `histogram_quantile(0.99, sum by (job) (rate(x[5m])))`: no `le` grouping on native histograms. Mixing classic and native series under one name in one query gives confusing results: query each explicitly during migration.
- Native histograms with custom buckets (NHCB) keep your SLO boundaries exact; 3.17 can query them as classic behind `promql-native-histograms-as-classic`.

## 5. Size the bill before adding a label
Series = product of label cardinalities x instances. A classic HTTP histogram with 12 buckets (+`_sum`, `_count` = 14 series) x 20 routes x 5 status classes x 3 methods x 30 pods = 126,000 series from one metric. The same as native histograms: 9,000. Add `customer_id` with 5,000 values and either becomes millions.

| Lever (in order) | Why first |
|---|---|
| Drop metrics no dashboard or alert reads (`metric_relabel_configs` drop, Collector `filter`) | Usually the biggest win in an unreviewed setup, zero risk |
| Collapse status codes to classes, paths to route templates | Divides every HTTP metric by the number of distinct paths/codes |
| Native histograms instead of classic buckets | Divides each histogram by its bucket count |
| Recording rules for long-range panels, raw data shorter retention | Query cost, storage |
| Logs: sample DEBUG/INFO by level, keep WARN+ and anything with an error trace | Logs are usually the largest line item |

Rule of thumb: alert when a single metric name passes 10,000 series (`count by (__name__)({__name__=~".+"}) > 10000`) and review weekly.

## 6. eBPF zero-code with OBI
| Need | Choose |
|---|---|
| Golden signals and traces for services you cannot change (legacy, third-party, polyglot fleet) | OBI |
| Business spans, custom attributes, baggage, exemplars tied to code | SDK + auto-instrumentation |
| Fleet-wide baseline now, depth later | OBI everywhere, SDK on the 3-5 services that matter, never both emitting server spans for the same service (duplicates) |

Facts (OBI docs, 2026-12): Linux only, amd64/arm64; kernel 5.8+ (RHEL-family 4.18 with eBPF backports); BTF required; root or the capabilities each enabled feature needs; runs standalone, as a container, on Kubernetes (Helm) or as a Collector receiver. v1.0 covers HTTP/2, gRPC, MQTT, NATS, AMQP 1.0, MSSQL, Memcached and more, route discovery for Django/FastAPI/Flask/Rails/.NET, and GenAI calls (payload capture is opt-in). Trace context propagates automatically; trace-log correlation can inject ids into supported logs.

Limits to plan for: no custom spans or business attributes; application metrics can go missing after a pod restart until OBI restarts; service-graph gaps show as `outgoing` when metadata cannot be resolved; telemetry not marked stable can still change. Treat the host privilege as a security decision: it sees every process's traffic.

## 7. Profiles (the fourth signal)
- OTel Profiles is public alpha: pprof-compatible OTLP format, links samples to `trace_id`/`span_id`, eBPF whole-system profiler shipped as `otelcol-ebpf-profiler` (Collector v0.148.0+). The project itself says not for critical production and that production backends have not emerged yet.
- Production today: a pprof-based continuous profiler (language agent or eBPF) at low sampling rates; keep it always on, because the slow request you need is never reproducible later.
- Use profiles after traces: trace finds the slow span, profile of that service and window finds the function. Flame graphs without a time window or version filter mislead after deploys.

## 8. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| OTLP metrics missing in Prometheus | Receiver flag on and endpoint path (`/api/v1/otlp`) | Prometheus log: out-of-order or too-old samples | `translation_strategy` changed names under your queries |
| Panels empty after 2 -> 3 upgrade | `le="1"` style literals | Subquery windows `[1m:1m]` | Label names now UTF-8 |
| Series count doubled overnight | New promoted resource attribute | Native + classic both scraped | Pod churn with per-pod labels |
| OBI shows no spans | Kernel/BTF on the node | Privileges in the DaemonSet | Language/protocol in the support matrix |
| p99 differs between dashboard and SLO | Classic buckets missing the threshold | Native vs classic query mix | Rate window shorter than 4 scrape intervals |

## Sources
- Prometheus 2 -> 3 migration guide: https://prometheus.io/docs/prometheus/3.9/migration/
- Using Prometheus as your OpenTelemetry backend: https://prometheus.io/docs/guides/opentelemetry/
- Prometheus 3.0 announcement: https://prometheus.io/blog/2024/11/14/prometheus-3-0/
- Prometheus releases (3.16.0 and 3.17.0-rc.0 notes): https://github.com/prometheus/prometheus/releases ; downloads (3.17.0 2026-12-10, LTS 3.13.7): https://prometheus.io/download/
- OBI v1.0.0: https://opentelemetry.io/blog/2026/obi-v1-release/ ; OBI docs: https://opentelemetry.io/docs/zero-code/obi/
- OpenTelemetry Profiles public alpha: https://opentelemetry.io/blog/2026/profiles-alpha/
