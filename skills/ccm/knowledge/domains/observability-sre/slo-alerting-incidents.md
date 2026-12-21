# SLOs, burn-rate alerts, on-call and incidents

> Read when: choosing SLIs/SLOs for a user journey, writing Prometheus burn-rate alert rules, routing alerts, handling low-traffic services, setting up on-call, running an incident, or writing a postmortem.

## Pick SLIs per journey
| Journey type | SLI (good / valid) | Measured at |
|---|---|---|
| API request | responses not 5xx and faster than T / all non-probe requests | LB or gateway logs/metrics |
| Page load | sessions with LCP < 2.5 s / sessions | RUM |
| Async job | jobs finished within T of enqueue / jobs enqueued | queue metrics (age at completion) |
| Realtime/WebSocket | connections that stay up > N min or reconnect < 5 s / connections | server + client metrics |
| Voice turn | turns with first audio < X ms / turns | client timing events |
| Data freshness | minutes where newest record < T old / minutes | pipeline metric |

Two or three SLOs per critical journey are enough. Use 4xx caused by your bug (e.g. 404 on a route you broke) as bad only if you can tell them apart; otherwise exclude 4xx.

## Error budget math (30-day window)
| SLO | Budget | Allowed full downtime |
|---|---|---|
| 99% | 1% | 7.2 h |
| 99.5% | 0.5% | 3.6 h |
| 99.9% | 0.1% | 43.2 min |
| 99.95% | 0.05% | 21.6 min |

Burn rate = observed error ratio / (1 - SLO). Burn rate 1 spends exactly the budget in the window; 14.4 spends 2% of a 30-day budget in 1 hour. Pick a target the product can afford: each extra nine costs redundancy and on-call load. A dependency with 99.9% caps you near 99.9% unless you degrade gracefully.

## Multiwindow multi-burn-rate alerts
Starting point from the Google SRE Workbook (for a 99.9% SLO; tune per service):
| Severity | Burn rate | Long window | Short window | Budget spent when firing |
|---|---|---|---|---|
| page | 14.4 | 1h | 5m | 2% |
| page | 6 | 6h | 30m | 5% |
| ticket | 1 | 3d | 6h | 10% |
The short window (1/12 of the long one) makes the alert stop soon after errors stop; both windows must exceed the threshold.

Recording rules (Prometheus; replace metric and labels with yours):
```yaml
groups:
- name: slo-api
  rules:
  - record: slo:api_errors:ratio_rate5m
    expr: |
      sum(rate(http_server_request_duration_seconds_count{job="api",http_response_status_code=~"5.."}[5m]))
      / sum(rate(http_server_request_duration_seconds_count{job="api"}[5m]))
  # repeat for 30m, 1h, 6h, 3d windows (rate over [30m], [1h], [6h], [3d])
  - alert: ApiErrorBudgetFastBurn
    expr: |
      (slo:api_errors:ratio_rate1h > (14.4 * 0.001) and slo:api_errors:ratio_rate5m > (14.4 * 0.001))
      or
      (slo:api_errors:ratio_rate6h > (6 * 0.001) and slo:api_errors:ratio_rate30m > (6 * 0.001))
    labels: { severity: page, service: api }
    annotations:
      summary: "API burning error budget fast"
      runbook_url: "https://runbooks.example/api-errors"
      dashboard: "https://grafana.example/d/api-slo"
  - alert: ApiErrorBudgetSlowBurn
    expr: slo:api_errors:ratio_rate3d > 0.001 and slo:api_errors:ratio_rate6h > 0.001
    labels: { severity: ticket, service: api }
```
- Latency SLO: use histogram buckets, `good = rate(..._bucket{le="0.3"})`, bad ratio = `1 - good/total`. The bucket boundary must exist at the threshold.
- 3-day `rate()` over raw series is expensive: compute it from the 5m recording rule with `avg_over_time(...[3d])` or use an SLO generator (Sloth, Pyrra, OpenSLO specs) that writes these rules for you; review the generated rules once.
- Test with `promtool test rules`: feed a series at 2% errors for 1 h and assert the page fires; feed 0.05% and assert nothing fires.

## Low-traffic services
With 10 requests per hour, one failure is a 10% error rate and pages at once. Options (Workbook):
- Synthetic traffic: a probe that runs the real journey every minute (blackbox exporter, k6, Playwright check); count it in a separate SLI so it does not hide real-user errors.
- Group small services that share a failure domain into one SLO, and keep a long-window alert per service for total outages.
- Make single failures cheaper: retries with backoff and jitter, queue-and-retry fallbacks.
- Lengthen windows or lower the target; that is a product decision, write it down.
- Require a minimum request count in the alert expression (`and sum(rate(...[1h])) > 0.1`) to avoid paging on one request.

## Routing and on-call hygiene
- Alertmanager tree: `severity=page` -> pager (PagerDuty/Opsgenie/Grafana OnCall/ntfy), `severity=ticket` -> issue tracker or chat channel; group by `service, alertname`; `group_wait` 30s, `repeat_interval` 4h for pages.
- Inhibit symptom alerts when the cause alert fires (cluster down inhibits all service alerts in it).
- Silences have an expiry and a comment; never silence without a ticket.
- Pages per on-call shift: if more than ~2 actionable pages per shift on average, fix alerts or systems before adding people. Every page gets a label: actionable / noise / duplicate; review weekly.
- Heartbeat ("dead man's switch") alert: an always-firing alert routed to an external service that pages if it stops arriving, which catches a dead Prometheus or Alertmanager.
- Solo developer: route pages to phone push (ntfy, Pushover, Grafana OnCall), keep only fast-burn pages, and a weekly look at slow-burn tickets.

## Running an incident
1. Declare early, in one channel or doc, with severity (SEV1 user-facing outage, SEV2 degraded, SEV3 minor). Declaring and downgrading is cheap; late declaring is expensive.
2. Roles: incident commander (decides, delegates, no debugging), operations lead (hands on keyboard), communications (status page, customers), scribe (timeline). One person may hold several in a small team; the commander role is explicit.
3. Mitigate before root cause: roll back, turn off the flag, scale up, fail over, shed load. Note every action with a timestamp.
4. Update stakeholders on a fixed cadence (every 30 min for SEV1) even with "no news".
5. Close when SLIs are back within target for a set period; open follow-up tickets before closing.
6. Customer-facing status updates: what is affected, since when, workaround, next update time; no guesses about cause.

## Postmortem template (blameless)
```
Title, date, severity, authors, status (draft/reviewed)
Summary: 3 sentences, user impact in numbers (requests failed, minutes, users)
Timeline (UTC): detection, declaration, key actions, mitigation, resolution
Detection: how we found out (alert / user report); time to detect
Root cause and contributing factors: technical and process, no names as cause
What went well / what went badly / where we got lucky
Action items: owner, due date, type (prevent / detect / mitigate), ticket link
Budget impact: % of error budget spent; policy decision (e.g. freeze risky launches)
```
Hold the review within 5 working days; track action items to completion like product work. Repeat incidents with open action items are the signal to stop feature work (error budget policy).

## Error budget policy (write before you need it)
- Budget left: ship normally.
- Budget spent in the window: only reliability fixes and low-risk changes until the trailing burn rate is below 1, unless the product owner signs off an exception.
- One incident spending > 20% of budget: mandatory postmortem with at least one prevention action item.

## Synthetic and dependency checks
- Probe the full user journey from outside your network and from the regions your users are in (for North African users, probe from a European region as a proxy for latency).
- Check certificate expiry (alert at 14 days), DNS, and the status of critical third parties (payment, STT/LLM providers) with their own health endpoints, and show their status on your incident dashboard.

## Sources
- Google SRE Workbook, Alerting on SLOs (facts only, own words): https://sre.google/workbook/alerting-on-slos/
- Google SRE Workbook, Implementing SLOs: https://sre.google/workbook/implementing-slos/
- Prometheus releases (rule testing with promtool): https://github.com/prometheus/prometheus/releases
