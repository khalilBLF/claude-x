# Rollback, progressive delivery and feature flags

> Read when: deciding rollback vs roll-forward, designing canary or blue/green releases, setting automated analysis and abort criteria, using Argo Rollouts or Flagger, deploy freezes, or introducing/cleaning up feature flags (OpenFeature, LaunchDarkly, Unleash, Flagsmith, flagd, GrowthBook). Verified: 2026-12-19.

## 1. Rollback or roll forward
| Situation | Do | Why |
|---|---|---|
| New release raises errors/latency, no data migration | roll back to previous artifact immediately | minutes matter; diagnose afterwards |
| Feature behind a flag misbehaves | flag off (kill switch) | no deploy, seconds |
| Release included an expand migration only | roll back the app, keep the schema | old code ignores new columns |
| Release included a contract step (drop/rename) | roll forward with a fix | the old version cannot run on the new schema |
| Bad data written by the new version | roll back + data repair job | rollback alone does not undo writes |
| Dependency/infra change (runtime, base image) | roll back the image digest | same as code |
Decision time budget: if the cause is not obvious within ~15 minutes of impact, roll back first. Write the rule in the runbook so nobody debates during an incident.

Prerequisites for a real rollback: previous artifact kept and addressable by digest; config versioned with the release (or backward compatible); DB changes expand/contract; caches and queues tolerate both versions (message schemas versioned); the rollback command tested in staging every quarter.

## 2. Strategies
| Strategy | Mechanism | Cost | Catches |
|---|---|---|---|
| Rolling | replace pods in batches | none | crashes, failed readiness |
| Blue/green | full second stack, switch traffic at the router | 2x capacity during switch | config/infra problems; instant rollback |
| Canary | small weight to new version, step up with analysis | traffic splitting at gateway/mesh, metrics per version | performance and error regressions under real traffic |
| Ring / cohort | internal users -> beta users -> regions -> all | flagging or routing by user attributes | product bugs before broad impact |
| Shadow / mirror | copy traffic to new version, discard responses | extra capacity; side effects must be disabled | performance and correctness diffs without user impact |

## 3. Canary analysis that means something
- Compare canary against the baseline running at the same time, not against yesterday: error rate (5xx and business errors), p95/p99 latency, saturation; optionally business KPIs (checkout success).
- Minimum sample per step: enough requests for the error-rate difference to be meaningful (at low traffic, use longer steps or fewer steps).
- Steps like 5 % -> 25 % -> 50 % -> 100 % with 10-30 minutes each for user-facing services; abort on any breach, auto-rollback.
- Tag every metric and log with `version`/`deployment` so the comparison is a query, not a guess.
- Tools: Argo Rollouts (Rollout CRD with canary/blueGreen steps, AnalysisTemplates against Prometheus/Datadog/New Relic, traffic routing via Gateway API, Istio, SMI and others), Flagger (operator driving canaries with mesh/ingress providers), cloud-native options (Cloud Deploy, CodeDeploy, App Service slots).
- Gateway API weighted `backendRefs` give simple manual canaries without extra controllers (`kubernetes-platform`).

## 4. Deploy freezes and change windows
- Freeze = a protected environment rule or a pipeline check reading a calendar, not an email. Allow emergency overrides with an audit trail.
- Prefer smaller, more frequent deploys over freeze-and-batch: big batches are what make freeze periods dangerous.
- Weekend/holiday freezes: still ship fixes via the same pipeline with an approval, never by hand.

## 5. Feature flags: lifecycle
| Type | Lifetime | Example |
|---|---|---|
| Release toggle | days to weeks | hide unfinished feature on trunk |
| Experiment | weeks | A/B pricing page |
| Ops / kill switch | long-lived, documented | disable recommendations under load |
| Permission / entitlement | long-lived (really product config) | plan-based features; belongs in your entitlement system |

Rules:
1. Every flag has: key, owner, type, creation date, removal date (release toggles <= 30 days after 100 %), default value.
2. Defaults are safe: if the flag service is down, the SDK returns the default; for kill switches the default is "feature on" only if the feature is safe without the switch.
3. Evaluate server-side for anything touching money, permissions or data exposure; client-side flags are visible and modifiable by users.
4. One flag, one place: wrap evaluations in a small module (`flags.isNewCheckoutEnabled(user)`) so removal is one edit plus deletes.
5. Cleanup is work: CI check that lists flags older than their removal date (search code for keys, compare with the flag service export); remove code path, then delete the flag in the service last.
6. Never reuse a flag key for a different meaning; archived keys stay archived.
7. Flag changes are production changes: audit log, approvals for prod, and change events sent to observability so incidents can correlate with flips.

## 6. OpenFeature (vendor-neutral API)
- The app codes against the OpenFeature SDK (`getBooleanValue(key, default, context)`), a provider plugs in the vendor (LaunchDarkly, Flagsmith, Unleash, GrowthBook, flagd, cloud providers). Swapping vendors becomes configuration.
- Evaluation context carries targeting attributes (user id, org, plan, country); keep PII minimal and never send secrets.
- Hooks for logging/metrics per evaluation; OpenTelemetry semantic conventions for feature flags exist, so flag evaluations can appear on traces.
- flagd: open-source evaluation engine reading flag definitions from files/Kubernetes CRDs: good for GitOps-managed flags without a SaaS.

## 7. Flags and testing
- Test both paths of every release toggle in CI while both exist (parametrize tests on the flag), not only the default.
- E2E environments pin flag states explicitly; "whatever staging has today" produces flaky tests.
- When the toggle reaches 100 %, delete the old path and its tests in the same PR that removes the flag.

## 8. Anti-patterns
- Flags nested in flags (combinatorial states nobody tests).
- Long-lived release toggles used as permanent configuration.
- Using a flag to hide a breaking API change from clients that cannot opt in.
- Rolling back code while a migration already contracted the schema.
- Canary with no per-version metrics ("looks fine on the dashboard").
