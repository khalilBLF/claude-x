# CI/CD pipelines and release engineering

> Load when: designing or speeding up pipelines, GitHub Actions or GitLab CI in depth (reusable workflows, composite actions, components, matrix, caching, artifacts, concurrency, environments and approvals, merge queues, OIDC), release automation (semantic-release, Changesets, release-please, GoReleaser), versioning (SemVer, CalVer, prereleases), changelogs, package publishing (npm trusted publishing, PyPI, containers), provenance, rollback and roll-forward, canary and progressive delivery, feature flags; files `.github/workflows/*`, `.github/actions/*/action.yml`, `.gitlab-ci.yml`, `templates/*.yml` (GitLab components), `.releaserc*`, `release.config.*`, `.changeset/*`, `release-please-config.json`, `.goreleaser.y*ml`. Skip when: workflow security basics (pinning, `permissions:`, script injection, `pull_request_target`: domain `devops-cloud`), Dockerfiles and hosting (`devops-cloud`), Terraform plan/apply pipelines (`infrastructure-as-code`), monorepo task graphs and remote caches (`monorepo-build-systems`), registry-side package setup (`package-publishing`), dependency pinning and signing policy (`supply-chain-security`). Pairs with: `devops-cloud`, `git`, `testing`, `monorepo-build-systems`, `package-publishing`. Verified: 2026-12-21.

## Inspect first
1. Map the pipeline: triggers, jobs, `needs` graph, required status checks on the protected branch, merge queue (`merge_group` trigger) or GitLab merge trains, deploy jobs and their environments.
2. Measure before touching: last 30 runs' duration per job and queue time (`gh run list --json databaseId,conclusion,createdAt,updatedAt`, `gh run view <id> --log`), flake rate per job, cache hit rate (cache step logs), minutes billed per workflow.
3. Release path: what creates versions and tags (people, semantic-release, Changesets, release-please, GoReleaser), what publishes (npm, PyPI, registry, GitHub Release), with which credentials (long-lived tokens vs OIDC trusted publishing).
4. Deploy path: one artifact promoted across environments or rebuilt per environment? How is rollback done, and when was it last exercised?
5. Flags: which feature flags exist, who owns them, and which are older than 90 days.
6. Toolchain pins in CI vs local (`.nvmrc`, `packageManager`/`devEngines`, `.python-version`, `go.mod` toolchain) so CI and laptops build the same thing.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Pipeline shape | fast gate (< 10 min: lint, types, unit) -> parallel heavy jobs -> merge queue -> build once -> deploy staging -> smoke -> promote | monorepos: affected-only graph (`monorepo-build-systems`) |
| Reuse | GitHub reusable workflows (`workflow_call`) for whole pipelines, composite actions for step bundles; GitLab CI/CD components (`include: component:` + `spec:inputs`) pinned to a version or SHA | copy-paste only for one-off jobs |
| Concurrency | PR workflows: `concurrency: { group: <workflow>-<ref>, cancel-in-progress: true }`; deploys: one group per environment, `cancel-in-progress: false`, `queue: max` (up to 100 queued, since 2026-05) | none |
| Merge safety | merge queue with required checks running on `merge_group` | small repos with linear history and few merges |
| Release (single package/app) | release-please (release PR, Apache-2.0) or semantic-release (fully automatic from Conventional Commits; 26.x since 2026-11-16 needs Node >= 26.13, 25.x runs on ^22.14 or >= 24.10: pin the major to your CI Node) | GoReleaser for Go binaries |
| Release (JS monorepo) | Changesets (intent files per PR, version PR, `changeset publish`) | release-please manifest mode for polyglot monorepos |
| Versioning | SemVer for libraries and APIs; CalVer (`YYYY.MM.N`) for apps and SaaS releases | SemVer for apps with external API contracts |
| npm publish | trusted publishing via OIDC (`id-token: write`), provenance automatic; no `NPM_TOKEN` | classic tokens were revoked 2025-12-09; granular write tokens max 90 days; 2FA-bypass tokens lose direct publish (target January 2027) |
| GitHub Releases | immutable releases enabled (GA 2025-10-28): assets and tag locked after publish | none for public artifacts |
| Deploy credentials | OIDC to cloud, per-environment role, protected environments with required reviewers and branch rules | static keys only when the target has no OIDC |
| Rollout | progressive (canary / percentage / ring) with automated SLO checks and auto-rollback | small internal apps: blue/green or plain rolling with fast rollback |
| Flags | OpenFeature SDK + a provider (LaunchDarkly, Unleash, Flagsmith, flagd, GrowthBook); each flag has owner + expiry | env-var flags only for kill switches in tiny apps |

## Rules
1. Build once, promote the same artifact (image digest, package tarball, signed binary) through every environment; never rebuild for prod.
2. Every job has `timeout-minutes` (GitHub default is 360) or GitLab `timeout`; a hung job should fail in minutes, not burn six hours.
3. Required checks must always report: path-filtered workflows that skip leave required checks pending forever; use a gate job that always runs (`if: always()`) and fails when any needed job failed or was cancelled.
4. Deploy jobs never share a concurrency group with `cancel-in-progress: true`: cancelling a deploy mid-flight leaves half-migrated state. Queue them.
5. Cache keys include the OS, tool version and lockfile hash (`hashFiles('**/pnpm-lock.yaml')`); restore-keys fall back to prefixes; never cache secrets or build outputs that embed env-specific config.
6. Releases derive versions from history: full-history checkout (`fetch-depth: 0`) and tags available; the release job runs only on the default branch, serialised.
7. Publishing uses OIDC trusted publishing (npm, PyPI, crates.io, RubyGems) or registry OIDC; no long-lived publish tokens in secrets.
8. `continue-on-error: true` only for explicitly experimental matrix legs, never on tests or scans that gate merges.
9. Each deploy records version, commit, actor and time (deployment API, release notes, or an event to observability) so "what changed?" has an answer in one query.
10. Rollback is a pipeline, not a wiki page: one command or button that redeploys the previous artifact, tested at least once per quarter; DB changes follow expand/contract so the previous version still runs.
11. Feature flags: default off, evaluated server-side for anything security- or money-related, removed within two sprints after 100 % rollout; a flag in code without an owner and removal date is debt.
12. Release PRs and changelogs are generated from Conventional Commits or changeset files; humans write the intent, tools compute the number.

**Expert moves.**
- Target a PR feedback loop under 10 minutes p50: split slow suites by timing data, cache dependencies, run heavy jobs only when their inputs changed, and fail fast on cheap checks first.
- Track flake rate per test; quarantine above ~2 % with an owner and a ticket instead of blanket `retry: 2`, which hides real races.
- Use a merge queue as soon as main breaks more than once a month from "green PR + green PR = red main".
- Pin third-party actions and GitLab components by SHA/version, and update them weekly with Dependabot/Renovate groups, so upgrades are small and reviewed.
- Keep the deploy pipeline boring: same steps for every environment with environment-specific inputs only.
- Canary on a metric you trust: error rate and p99 latency compared against the baseline, at least 10-30 minutes or N thousand requests per step, not a fixed sleep.

## Patterns
**Required-check gate that survives skipped jobs (GitHub).**
```yaml
  ci-ok:
    if: always()
    needs: [lint, test, build]
    runs-on: ubuntu-latest
    timeout-minutes: 2
    steps:
      - env: { NEEDS: "${{ toJSON(needs) }}" }
        run: echo "$NEEDS" | jq -e 'all(.[]; .result == "success" or .result == "skipped")'
```
Make only `ci-ok` required in branch protection or rulesets.

**Serialised deploys.**
```yaml
concurrency:
  group: deploy-production
  cancel-in-progress: false
  queue: max
jobs:
  deploy:
    environment: production
    permissions: { contents: read, id-token: write }
    timeout-minutes: 20
```

**npm trusted publishing (no token).**
```yaml
permissions: { contents: write, id-token: write }
steps:
  - uses: actions/checkout@<sha> # vX
    with: { fetch-depth: 0, persist-credentials: false }
  - uses: actions/setup-node@<sha> # vX
    with: { node-version: 24, registry-url: https://registry.npmjs.org }
  - run: npm ci && npm run build
  - run: npm publish   # OIDC trusted publisher configured on npmjs.com for this repo + workflow file
```

**GitLab component include.**
```yaml
include:
  - component: $CI_SERVER_FQDN/platform/ci/node-test@2.3.1
    inputs: { node_version: "24", stage: test }
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| PR stuck "Expected - waiting for status" | required check skipped by path filter | always-running gate job; require the gate |
| Main red although every PR was green | semantic conflicts between PRs | merge queue / merge trains |
| Two deploys interleave, prod on mixed versions | no concurrency group or cancel on deploy | one group per environment, queue, no cancel |
| Cache never hits | key includes `github.sha` or a timestamp | key on lockfile hash + OS + tool version |
| Cache restores stale deps | key without lockfile hash | `hashFiles` of the lockfile |
| Cache save warning in `pull_request_target`/`issue_comment`/`workflow_run` | read-only cache for untrusted triggers (2026-06) | save caches from `push` workflows; never force `cache-mode: write` |
| Caches never warm, hit rate low on PRs | PR-saved caches are scoped to that PR's merge ref; per-PR keys thrash the 10 GB pool | save on `main` only, restore on PRs (`cache/restore` + `cache/save`) |
| Deploys still skipped although `queue: max` is set | `cancel-in-progress: true` in the same group disables the queue | `cancel-in-progress: false` for deploy groups |
| GitLab prod deploys overlap | no `resource_group` on the deploy job | `resource_group: production` (+ `process_mode`) |
| semantic-release "no release" or wrong version | shallow clone, missing tags, squash titles not conventional | `fetch-depth: 0`, enforce PR title lint |
| `npm publish` 403/ENEEDAUTH in CI | revoked classic token or expired 90-day granular token | trusted publishing (OIDC) |
| Release tag points to unbuilt commit | tag created before build/tests passed | tag only from the release job after the gate |
| Rollback fails | migration dropped a column the old version reads | expand/contract; rollback rehearsal |
| Flag removed, outage | code path still reads it with default `true` somewhere | search all repos for the key; kill-switch defaults safe |
| 6-hour stuck job ate the minutes | no `timeout-minutes` | timeouts on every job |

## Security
- Workflow hardening (permissions, pinning, injection, privileged triggers) is owned by `devops-cloud`; here: release jobs hold the most power (write tags, publish packages): separate job, minimal `permissions`, protected environment `release` with reviewers for manual gates, OIDC only.
- Prefer a GitHub App installation token (`actions/create-github-app-token`) over personal access tokens for bots that push tags or open PRs; PATs act as a person, never expire on their own, and reach every repo the person can.
- Provenance: npm trusted publishing adds provenance automatically; containers and binaries get build provenance attestations (`actions/attest-build-provenance`) and Sigstore signatures; immutable releases prevent swapping assets later.
- Caches and artifacts from untrusted PRs must never feed privileged jobs; GitHub now issues read-only cache tokens for untrusted triggers.
- GitLab: protected branches + protected variables + protected environments; components audited and pinned; `id_tokens` for OIDC.

## Performance
- Biggest wins in order: skip unaffected work (path filters + always-running gate, affected graphs), dependency caching, parallel sharding by timing, bigger runners for CPU-bound jobs, fewer Docker rebuilds (layer cache).
- GitHub: background/parallel steps (2026-06) for overlapping independent steps in one job; matrix `max-parallel` to protect shared services; `fail-fast: false` when you need all results.
- GitLab: `needs:` DAG instead of stage barriers, `interruptible: true` on PR pipelines, `rules:changes` with `compare_to`, cache `policy: pull` in most jobs and `pull-push` in one.
- Measure queue time separately from run time; queue time means runner capacity, not slow tests.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Workflow syntax | `actionlint` | PASS/FAIL; missing = NOT_RUN(unavailable) |
| GitLab config | `glab ci lint` (or CI Lint API) | PASS/FAIL |
| Local dry run | `act -n` (GitHub) / `gitlab-ci-local --list` | structure only |
| Release config | `npx semantic-release --dry-run --no-ci` / `npx changeset status --verbose` / release-please `--dry-run` | expected next version |
| Publish dry run | `npm publish --dry-run`, `npm pack` contents | no secrets, right files |
| Rollback | redeploy previous digest in staging | PASS/FAIL |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain ci-cd-release` | PASS/FAIL |

## Review checklist
- [ ] Every job has a timeout; required checks cannot get stuck by skips.
- [ ] PR runs cancel superseded runs; deploys queue per environment and never cancel.
- [ ] Caches keyed on lockfile + OS + tool version.
- [ ] One artifact promoted; deploy records version and commit.
- [ ] Release job: default branch only, full history, minimal permissions, OIDC publish.
- [ ] No PATs or long-lived publish tokens; App tokens for bots.
- [ ] Rollback command exists and was rehearsed; migrations expand/contract.
- [ ] Flags have owner, default, expiry; stale flags tracked.

## Go deeper
- `github-actions-advanced.md`: open for reusable workflows vs composite actions, matrix design, caching internals, artifacts, concurrency queues, background steps, environments, merge queues, self-hosted/larger runners, debugging.
- `gitlab-ci-advanced.md`: open for rules, needs DAG, components and inputs, parent-child and multi-project pipelines, caches vs artifacts, environments, resource_group, merge trains, OIDC `id_tokens`.
- `release-versioning.md`: open for semantic-release vs Changesets vs release-please vs GoReleaser, Conventional Commits, SemVer/CalVer, prereleases, monorepo releases, trusted publishing for npm/PyPI, provenance and immutable releases.
- `progressive-delivery-flags.md`: open for rollback vs roll-forward, canary analysis, blue/green, Argo Rollouts/Flagger, deploy freezes, feature flag lifecycle and OpenFeature.

## Sources
- GitHub changelog: concurrency queues (2026-05-07), https://blog.github.com/changelog/2026-05-07-github-actions-concurrency-groups-now-allow-larger-queues/ ; parallel steps (2026-06-25), https://github.blog/changelog/2026-06-25-actions-steps-can-now-be-run-in-parallel ; read-only cache for untrusted triggers (2026-06-26), https://blog.github.com/changelog/2026-06-26-read-only-actions-cache-for-untrusted-triggers/
- GitHub immutable releases GA, https://github.blog/changelog/2025-10-28-immutable-releases-are-now-generally-available/
- npm classic tokens revoked, https://github.blog/changelog/2025-12-09-npm-classic-tokens-revoked-session-based-auth-and-cli-token-management-now-available/ ; restricting 2FA-bypass tokens, https://github.blog/changelog/2026-07-31-restricting-npm-bypass-2fa-granular-access-tokens
- semantic-release Node support, https://github.com/semantic-release/semantic-release/blob/master/docs/support/node-version.md ; release-please, https://www.npmjs.com/package/release-please
- GitLab CI/CD components, https://docs.gitlab.com/ci/components ; GitHub dependency caching reference, https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching
