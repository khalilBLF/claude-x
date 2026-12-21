# Observability and SRE practice

> Load when: instrumenting code with OpenTelemetry (traces, metrics, logs), OTel Collector config, Prometheus/Grafana/Loki/Tempo, Sentry or other error tracking, dashboards, sampling, metric cardinality, telemetry cost, SLO math and burn-rate alert rules, on-call, incidents, postmortems, synthetic checks, feature-flag kill switches; files `instrumentation.*`, `otel*.yaml`, `collector*.yaml`, `prometheus.yml`, `*rules*.yaml`, `alertmanager.yml`, `sentry.*.config.*`, `runbooks/`. Skip when: deploy pipelines (`../devops-cloud/MODULE.md`), one local bug (`../debugging/MODULE.md`), one slow path (`../performance/MODULE.md`). Pairs with: `../backend/MODULE.md`, `../kubernetes-platform/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. What already emits telemetry: `grep -rnE "opentelemetry|@sentry|prom-client|prometheus_client|structlog|pino|datadog|newrelic" --include=package.json --include=pyproject.toml`. Two tracing SDKs in one process give duplicate or broken spans.
2. Versions: `npm ls @opentelemetry/sdk-node @opentelemetry/api @sentry/node`, `pip show opentelemetry-sdk`. OTel JS 3.x and Sentry JS 11 renamed packages and options (Patterns).
3. How the SDK starts: Node `--import ./instrumentation.mjs` (script or `NODE_OPTIONS`); Python `opentelemetry-instrument` or code init. Loaded after `http`/`express` = silently nothing.
4. Where data goes: `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_SERVICE_NAME`, `OTEL_RESOURCE_ATTRIBUTES`, `OTEL_TRACES_SAMPLER`; Collector or direct export.
5. SLOs, alert rules, runbooks, on-call; last 3 incidents: did alerts fire before users reported?
6. Telemetry bill or storage use by signal; the top 10 metrics by series count (`topk(10, count by (__name__)({__name__=~".+"}))`).

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Instrumentation | OTel SDK + auto-instrumentation, then manual spans on business steps | Code you cannot change: OBI eBPF zero-code (v1.0) |
| OTel JS | SDK 3.2.0 stable / 0.303.0 experimental, API 1.10.0, Node >= 22.15 (npm, 2026-12-21); one major only: `sdk-trace-base` stays on 2.x (2.12.0), so `npm ls @opentelemetry/core` must show a single 3.x | Stuck on Node 20: stay on SDK 2.x until upgraded |
| OTel Python | `opentelemetry-sdk` 1.46.2, Python >= 3.10, `opentelemetry-distro` + `opentelemetry-instrument` (verified 2026-12) | Pre-fork servers: init per worker |
| Pipeline | App -> OTLP -> Collector (agent or gateway) -> backend | One small service: export straight to a managed OTLP endpoint |
| Backend (self-host) | Prometheus 3.16+ (OTLP receiver, native histograms), Loki, Tempo, Grafana; or one OTel-native store | Team already pays for a vendor |
| Errors | Sentry (or OTel exceptions in your APM) with release + environment tags, source maps uploaded in CI | Same vendor as APM |
| Sampling | Head: `parentbased_traceidratio` 10-100% by traffic; tail sampling in a gateway to keep errors and slow traces | <10 req/s: keep 100% |
| Metrics | RED per endpoint (rate, errors, duration histogram), USE for queues/pools, explicit bucket boundaries | Native histograms when your Prometheus and backend both support them |
| Alerting | Multiwindow multi-burn-rate on SLOs; page on fast burn only | Low traffic: synthetic probes + longer windows |
| Incidents | One incident commander, one channel, timeline, blameless postmortem within 5 working days | Solo dev: lightweight template, same questions |

## Rules
1. Start the SDK before anything else is imported; flush and shut down on SIGTERM (`await sdk.shutdown()`), or the last seconds of spans are lost on every deploy.
2. Set `service.name`, `service.version` (git SHA or release), `deployment.environment.name` on the resource. Without them nothing can be filtered or compared across deploys.
3. Propagate W3C `traceparent` across every hop: HTTP clients, queues (put it in message headers), cron/job payloads, WebSocket connect. A trace that breaks at the queue hides the slow half.
4. Never put user ids, emails, raw URLs with ids, SQL literals or tokens in span names or metric labels. Span names and labels are low-cardinality (`GET /users/{id}`); detail goes in span attributes or logs.
5. Each metric label set multiplies series. Budget labels: method, route template, status class, region. Never `user_id`, `session_id`, full path, error message.
6. Use semantic convention names (`http.request.method`, `http.response.status_code`, `db.system.name`, `db.query.text`) so dashboards and vendors understand them; set `OTEL_SEMCONV_STABILITY_OPT_IN=database/dup` (or `http/dup`) while migrating dashboards off old names.
7. Record exceptions on the span (`span.recordException(e)`, set status ERROR) and still return a mapped error; one error report per failure, at the edge, not at every layer.
8. Logs carry `trace_id`/`span_id` (OTel log bridge or logger mixin), so a log line opens its trace. Prefer the OTel log bridge over scraping stdout when the backend accepts OTLP logs.
9. Every alert has an owner, a runbook link, and a dashboard link, and was test-fired once. Delete alerts nobody acted on in 30 days.
10. SLOs measure what users feel at the edge (LB, API gateway, client RUM), not CPU or pod restarts. Exclude health checks and bots from SLIs.
11. Telemetry must never take the app down: async exporters, bounded queues (`OTEL_BSP_MAX_QUEUE_SIZE`), timeouts, drop on overload.
12. Scrub personal data in the pipeline (Collector `attributes`/`transform`/`redaction` processors, Sentry `beforeSend`), not only in code.

**Expert moves.**
- Measure the edge first (LB/gateway RED + one synthetic journey), internals second: user pain shows before root causes do.
- Price a label before merging it: series = product of label values x instances; a metric name above 10,000 series needs a written reason.
- Put the SLO threshold on a bucket boundary or use native histograms, so "share under 300 ms" is exact.
- Page on two burn-rate pairs only (14.4x over 1 h/5 m, 6x over 6 h/30 m); 3x and 1x windows open tickets.
- Sample where the outcome is known: tail sampling keeps every error and slow trace; head sampling drops them at the success rate.
- Write the rollback criterion before the deploy, then compare burn by `service.version`.
- Exemplars on latency histograms: a spike is one click from its trace.
- Fleet baseline with OBI, SDK depth on the 3-5 services that earn money; never both emitting server spans for one service.

## Patterns
**Node bootstrap (OTel JS 3.x).**
```js
// instrumentation.mjs, run: node --import ./instrumentation.mjs server.js
import { NodeSDK } from '@opentelemetry/sdk-node';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
const sdk = new NodeSDK({
  traceExporter: new OTLPTraceExporter(),
  metricReader: new PeriodicExportingMetricReader({ exporter: new OTLPMetricExporter() }),
  instrumentations: [getNodeAutoInstrumentations({ '@opentelemetry/instrumentation-fs': { enabled: false } })],
});
sdk.start();
process.on('SIGTERM', () => sdk.shutdown().finally(() => process.exit(0)));
```
Endpoint, service name and sampler come from `OTEL_*` env vars. ESM apps that are not loaded via `--import` need `--experimental-loader=@opentelemetry/instrumentation/hook.mjs`. Do not also put `--require .../register` in `NODE_OPTIONS`.

**Python/FastAPI.** `pip install opentelemetry-distro opentelemetry-exporter-otlp && opentelemetry-bootstrap -a install`, then `opentelemetry-instrument uvicorn app.main:app`. With `--reload` or gunicorn pre-fork, init the SDK per worker (`post_fork`), not in the parent.

**Manual span around a business step**: `with tracer.start_as_current_span("lesson.grade", attributes={"lesson.level": level})`: constant name, bucketed values as attributes.

**Migration notes (2026).**
- OTel JS 3.0 (2026-11-05): Node 18/20 dropped; `api-logs` folded into `@opentelemetry/api`; tracing packages merged into `@opentelemetry/sdk-trace`; Jaeger exporter/propagator and OpenTracing/OpenCensus shims removed (Jaeger ingests OTLP). `auto-instrumentations-node` users need no change.
- DB semconv is stable: `db.system` -> `db.system.name`, `db.statement` -> `db.query.text` (sanitized; parameter values opt-in), `db.operation` -> `db.operation.name`, `db.name` -> `db.namespace`; span name prefers `db.query.summary`.
- Sentry JS 11 (11.28, 2026-12): Node >= 20.19; `sendDefaultPii` -> `dataCollection` (unset collects more: set it); span streaming, no transactions (`beforeSendSpan`/`ignoreSpans` replace `beforeSendTransaction`); `enableLogs`/`enableMetrics`, `--require`, `@sentry/node-core` gone; `InboundFilters` -> `EventFilters`.
- Collector contrib 0.160+: `dynamic_sampling` renamed `adaptive_tail_sampling` (no alias), k8sattributes `deployment_name_from_replicaset` removed (config fails at startup), Go 1.26 to build. Pin the Collector version and read release notes per minor.

**Kill switch.** Risky features behind a flag (OpenFeature + flagd or vendor), "turn off" step in the runbook; mitigate first, root cause later.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| No spans at all in Node | SDK imported after `express`/`http`; ESM without loader hook | `--import` first; loader hook for ESM |
| Traces split into many one-span traces | Context lost across queue, `setTimeout` pools, custom HTTP client | Inject/extract `traceparent` in message headers; use instrumented clients |
| Metrics bill exploded | `user_id`/full URL/error text as a label | Drop label in Collector `transform`; route templates only |
| Prometheus OOM or slow queries | Series churn from pod names/versions on high-cardinality metrics | Aggregate in recording rules; drop labels at scrape (`metric_relabel_configs`) |
| Last spans before deploy missing | No `shutdown()` on SIGTERM; batch not flushed | Flush on shutdown; grace period > export timeout |
| Dashboards empty after upgrade | Semconv rename (`db.statement`, `http.method`) | `*/dup` opt-in, update queries, then switch |
| Collector refuses to start after upgrade | Renamed/removed processor or option | Pin version; validate config in CI (`otelcol validate --config`) |
| Spans missing or `instanceof` errors after OTel JS 3 | 2.x and 3.x packages mixed (`sdk-trace-base`/`sdk-trace-node`) | import from `@opentelemetry/sdk-trace`; one `@opentelemetry/core` major |
| Alert pages every night, nobody acts | Threshold on CPU/latency spikes, not SLO burn | Replace with burn-rate rule or delete |
| SLO "met" while users complain | SLI measured at service, not edge; health checks counted | Measure at LB/client; exclude probes |
| Sentry flooded with one error | No grouping fingerprint; retry loop reports each attempt | Report once at edge; rate-limit; set fingerprint |
| Tail sampling keeps half a trace | Spans of one trace hit different Collector replicas | `loadbalancing` exporter routing by trace ID in front of samplers |
| App latency up when backend is down | Synchronous exporter or unbounded queue | Batch processor, bounded queue, export timeout |

## Security
- Telemetry is a data leak path: query text, headers, bodies, prompts. Allowlist captured headers; never capture `Authorization`, cookies or request bodies by default; redact in the Collector as a second layer.
- OTLP endpoints (Collector, Prometheus receiver) need auth (API key, mTLS) or a private network: a public one lets anyone write fake telemetry and run up the bill.
- Browser/RUM keys are public: restrict by origin, rate-limit ingest; never ship a server ingest key.
- Source maps go to the error tracker, not to the public CDN.
- Retention per signal follows privacy rules (erasure reaches logs and traces); keep ids, not emails.

## Performance
- Overhead budget: aim for single-digit percent CPU; disable noisy instrumentations (fs, dns) and lower sampling before adding hardware.
- Histograms: buckets around the SLO threshold (300 ms SLO: 250/300/400 ms) or native histograms; defaults cannot answer "percent under 300 ms".
- Recording rules for SLOs and long-range panels; raw 30-day queries are slow and costly.
- Cost levers in order: drop unused metrics, cut label cardinality, tail-sample fast successes, sample logs by level (math in `prometheus-otlp-ebpf-profiling.md`).

## Verify
- Local stack: Collector with `debug` exporter (or Grafana LGTM container), hit one endpoint; expect one trace HTTP -> DB -> outbound and the same `trace_id` in the log line.
- `otelcol validate --config collector.yaml` (or the distribution's binary) in CI.
- Prometheus rules: `promtool check rules rules.yaml` and `promtool test rules tests.yaml` with series that should and should not fire each burn-rate alert.
- Alertmanager routing: `amtool config routes test --config.file=alertmanager.yml severity=page service=api`.
- Kill a dependency in staging: alert fires in time, runbook works, page reaches the phone.

## Review checklist
- [ ] SDK loads first, flushes on shutdown; resource has service name, version, environment.
- [ ] Context propagates through HTTP, queues, jobs; one trace per request end to end.
- [ ] No ids, emails, raw paths or error strings in metric labels or span names.
- [ ] Semconv current (`*/dup` opt-in during migration); sampling keeps errors and slow traces.
- [ ] Each SLO has recording rules, burn-rate alerts, a dashboard and an owner.
- [ ] Each page links a runbook that was walked through once.
- [ ] PII scrubbed in code and in the pipeline; OTLP ingest authenticated.
- [ ] Upgrades read against notes (OTel JS 3.0, Sentry 11, Collector 0.160+, Prometheus 3.x minors).
- [ ] Postmortem template and severity levels exist before the first incident.

## Go deeper
- `opentelemetry.md`: open for Collector pipelines (agent vs gateway, processors order, memory limiter, tail sampling with load balancing), sampling math, logs bridge for pino/structlog, metrics design and cardinality control, exemplars, browser RUM, and LLM/GenAI spans.
- `slo-alerting-incidents.md`: open for SLI/SLO selection per journey, error budget math, Prometheus burn-rate rules ready to copy, low-traffic tactics, Alertmanager routing, on-call hygiene, incident roles and timeline, postmortem template, synthetic checks.
- `promql-and-queries.md`: open for PromQL correctness (rate, histograms, ratios, absence, alert mechanics), Prometheus 3 query breakages, cardinality hunting, LogQL speed.
- `prometheus-otlp-ebpf-profiling.md`: open for OTLP into Prometheus (flag, promotion, translation), 2 -> 3 upgrade traps, native histogram migration, series cost math, OBI eBPF vs SDK, OTel Profiles alpha. Collector on Kubernetes: `../kubernetes-platform/MODULE.md`.

## Sources
- OpenTelemetry specification status (spec 1.64.0, OTLP 1.12.0, semconv 1.46.0): https://opentelemetry.io/docs/specs/status/
- Announcing OpenTelemetry JavaScript SDK 3.0: https://opentelemetry.io/blog/2026/otel-js-sdk-3-0/
- OTel Node.js getting started: https://opentelemetry.io/docs/languages/js/getting-started/nodejs/index.md
- OTel Python zero-code: https://opentelemetry.io/docs/zero-code/python/ ; opentelemetry-sdk on PyPI: https://pypi.org/project/opentelemetry-sdk/
- Database span semantic conventions: https://opentelemetry.io/docs/specs/semconv/database/database-spans/
- Collector contrib releases: https://github.com/open-telemetry/opentelemetry-collector-contrib/releases
- Prometheus releases: https://github.com/prometheus/prometheus/releases ; OTLP guide: https://prometheus.io/docs/guides/opentelemetry/
- OBI v1.0.0: https://opentelemetry.io/blog/2026/obi-v1-release/
- Sentry JS v10 to v11 migration: https://docs.sentry.io/platforms/javascript/guides/node/migration/v10-to-v11/interactive/
- Google SRE Workbook, Alerting on SLOs (facts only): https://sre.google/workbook/alerting-on-slos/
