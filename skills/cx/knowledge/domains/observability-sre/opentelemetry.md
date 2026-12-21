# OpenTelemetry in depth: Collector, sampling, logs, metrics

> Read when: writing or debugging an OTel Collector config, choosing head vs tail sampling, connecting pino/structlog/logging to traces, designing metrics and controlling cardinality, adding browser RUM, or tracing LLM calls.

## Signal status (spec 1.64.0, verified 2026-12)
| Signal | API | SDK | Protocol |
|---|---|---|---|
| Traces | stable | stable | stable |
| Metrics | stable | mixed (per language) | stable |
| Logs | bridge API stable | stable | stable |
| Profiles | in development | in development | in development |

Logs in OTel are a bridge: keep your logger (pino, structlog, `logging`, slog) and attach trace context plus an OTLP exporter; do not call a "logs API" from app code.

## Collector topology
```
app (SDK, OTLP) --> agent Collector (sidecar/DaemonSet/host)   : batching, resource detection, k8s metadata
                --> gateway Collector (2+ replicas, behind LB) : tail sampling, redaction, routing, auth to vendor
                --> backends (Prometheus/Mimir, Loki, Tempo, vendor OTLP)
```
- Small setup: one Collector or direct SDK export is fine. Add the gateway only when you need tail sampling, central redaction, or multiple backends.
- Use the contrib distribution (`otelcol-contrib`) or build your own with the builder (`ocb`) containing only the components you use; a smaller binary means a smaller attack surface.
- Pin the image tag. Minor releases still rename components (0.160: `dynamic_sampling` -> `adaptive_tail_sampling`; k8sattributes option removal; Go 1.26 for builds).

## Gateway config skeleton
```yaml
receivers:
  otlp:
    protocols:
      grpc: { endpoint: 0.0.0.0:4317 }
      http: { endpoint: 0.0.0.0:4318 }
processors:
  memory_limiter: { check_interval: 1s, limit_percentage: 80, spike_limit_percentage: 20 }
  attributes/scrub:
    actions:
      - { key: http.request.header.authorization, action: delete }
      - { key: enduser.id, action: hash }
  tail_sampling:
    decision_wait: 10s
    policies:
      - { name: errors, type: status_code, status_code: { status_codes: [ERROR] } }
      - { name: slow, type: latency, latency: { threshold_ms: 1000 } }
      - { name: rest, type: probabilistic, probabilistic: { sampling_percentage: 10 } }
  batch: {}
exporters:
  otlphttp/backend:
    endpoint: https://otlp.example.com
    headers: { authorization: "Bearer ${env:BACKEND_TOKEN}" }
service:
  pipelines:
    traces:  { receivers: [otlp], processors: [memory_limiter, attributes/scrub, tail_sampling, batch], exporters: [otlphttp/backend] }
    metrics: { receivers: [otlp], processors: [memory_limiter, batch], exporters: [otlphttp/backend] }
    logs:    { receivers: [otlp], processors: [memory_limiter, attributes/scrub, batch], exporters: [otlphttp/backend] }
```
Order: `memory_limiter` first, scrubbing before anything that exports or samples, `batch` last. Expose the Collector's own metrics and alert on refused/dropped spans and queue size. Secrets come from `${env:...}`, never inline.

## Sampling
| Method | Where | Keeps | Cost |
|---|---|---|---|
| Head (`parentbased_traceidratio`) | SDK, at root span | random X% of traces, whole traces | cheapest; misses rare errors |
| Tail | gateway Collector after `decision_wait` | all errors, slow traces, X% of rest | memory for in-flight traces; needs routing |
| Always on | SDK | everything | fine below ~10 req/s |

- `OTEL_TRACES_SAMPLER=parentbased_traceidratio`, `OTEL_TRACES_SAMPLER_ARG=0.1`. "Parent based" keeps downstream services consistent with the caller's decision.
- Tail sampling with more than one gateway replica: put a first tier with the `loadbalancing` exporter (`routing_key: traceID`, DNS or k8s resolver) so every span of a trace lands on the same sampler.
- Metrics are never sampled: compute RED metrics in the SDK or with the `spanmetrics` connector before tail sampling, or your rates will be wrong.
- Record the sampling rate (span attribute or exporter metadata) so counts derived from traces can be scaled.

## Logs that link to traces
- Node/pino: `@opentelemetry/instrumentation-pino` (in auto-instrumentations) injects `trace_id`/`span_id` into log records and can forward records to the OTel logs SDK. In OTel JS 3.x the logs API lives in `@opentelemetry/api`.
- Python `logging`: the OTel logging instrumentation adds trace context to records; enable via its environment setting in the zero-code agent (check the agent configuration docs for the current variable name) or attach `LoggingHandler` from the SDK.
- structlog: add a processor that reads `trace.get_current_span().get_span_context()` and writes `trace_id` as 32-hex and `span_id` as 16-hex; render JSON. structlog 26.x requires Python 3.10+.
- Go: `log/slog` with an OTel bridge handler.
- Keep stdout JSON as the fallback path for platforms that only collect stdout (Render, Fly); the Collector `filelog` receiver or the platform drain can parse it.
- Log levels: `info` for business events, `debug` off in production by default, `error` only when someone must act or the request failed.

## Metrics design
- Instrument types: Counter (monotonic totals), UpDownCounter (in-flight, queue length), Histogram (durations, sizes), observable Gauge (pool usage read on collect).
- Units in the name or `unit` field following semconv (`http.server.request.duration` in seconds). Prometheus export adds `_seconds`, `_total` suffixes; Prometheus 3.17 (per its release-candidate notes) accepts unquoted UTF-8/dotted names by default, older 3.x need quoting or a feature flag.
- Cardinality budget: expected series = product of distinct values of each label. Write it down per metric; reject PRs that add an unbounded label.
- Views: drop attributes or change bucket boundaries without touching code (`views` in SDK config).
- Exemplars attach a trace id to a histogram sample so a latency spike links to a trace; requires backend support (Prometheus exemplar storage is a feature flag).
- Native/exponential histograms save buckets and improve percentile accuracy; check that every hop (SDK, Collector, Prometheus/remote write, Grafana) supports them before switching; Prometheus still keeps parts behind feature flags.

## Browser RUM
- `@opentelemetry/sdk-trace-web` with document-load, fetch and XHR instrumentation; propagate `traceparent` only to your own API origins (`propagateTraceHeaderCorsUrls`) and allow the header in CORS.
- Send to a public ingest that only accepts browser data with an origin check and rate limit, or to the error tracker's browser SDK.
- Web Vitals (LCP, INP, CLS) as metrics or span events; see `../performance/web-vitals.md` for thresholds.

## Database and HTTP spans
- Stable DB attributes: `db.system.name`, `db.namespace`, `db.collection.name`, `db.operation.name`, `db.query.text` (sanitized literals), `db.query.summary`; span name prefers the summary. Parameter values are opt-in only.
- Migrating instrumentations from pre-1.25 names: `OTEL_SEMCONV_STABILITY_OPT_IN=database/dup` emits both; switch dashboards, then `database`.
- HTTP server spans name `{method} {route}`; a missing route template (custom router) falls back to the method only: add the route attribute in middleware.

## LLM and agent calls
- GenAI semantic conventions (`gen_ai.*`: system/provider, request model, token usage, operation) are still in development: pin the semconv version you emit and expect renames.
- Record token counts and model per call as metrics (cost dashboards); keep prompts and completions out of spans by default (personal data, size); if needed for debugging, store them behind opt-in with short retention.
- One span per model call, one per tool call, parented to the user request, so a slow agent turn shows which step waited.

## Troubleshooting order
1. SDK debug logging (`OTEL_LOG_LEVEL=debug`) or console exporter: are spans created?
2. Collector `debug` exporter with `verbosity: detailed`: do they arrive, with which resource?
3. Collector self-metrics: refused, dropped, queue full, exporter failures.
4. Backend: time zone, retention, wrong tenant or dataset.

## Sources
- OTel specification status: https://opentelemetry.io/docs/specs/status/
- OTel JS SDK 3.0 announcement: https://opentelemetry.io/blog/2026/otel-js-sdk-3-0/
- DB span conventions: https://opentelemetry.io/docs/specs/semconv/database/database-spans/
- Collector contrib releases: https://github.com/open-telemetry/opentelemetry-collector-contrib/releases
- Prometheus releases: https://github.com/prometheus/prometheus/releases
