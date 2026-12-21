# GitHub Actions, advanced

> Read when: structuring workflows across many repos, choosing reusable workflows vs composite actions, matrix design, caching that actually hits, artifacts between jobs, concurrency and deploy queues, background/parallel steps, environments and approvals, merge queues, runners, or debugging a run. Security basics (permissions, pinning, injection, privileged triggers) live in domain `devops-cloud`. Verified: 2026-12-21 (dependency caching reference, concurrency queue and parallel steps changelogs, 2024-12 breaking-changes notice).

## 1. Reuse: which mechanism
| Need | Use | Limits and traps |
|---|---|---|
| Whole pipeline shared by many repos (build-test-deploy) | reusable workflow (`on: workflow_call` with typed `inputs`, `secrets`, `outputs`) | called at job level only; `secrets: inherit` passes everything (prefer explicit); the caller's `permissions` cap the callee |
| A few steps shared (setup toolchain + cache) | composite action (`runs.using: composite`) | no `permissions`, no services; each `run` needs `shell:`; inputs are strings |
| Logic in code with tests | JavaScript/TypeScript action (`runs.using: node24` for new actions) | bundle dependencies (`ncc`/`esbuild`); keep `dist/` in sync in CI |
| One-off templates for new repos | workflow templates (non-public templates since 2025-09) | copy-time only: updates do not propagate |
| Share YAML within one file | YAML anchors (supported since 2025-09) | readability: anchors inside one workflow only |

Version reusable workflows like libraries: `uses: org/ci/.github/workflows/node.yml@<sha> # v3.2.0`, release notes, and a deprecation window.

## 2. Matrix design
- Max 256 jobs per matrix. Use `include` to add specific combinations and `exclude` to prune; dynamic matrices come from a previous job's JSON output (`fromJSON(needs.plan.outputs.matrix)`), e.g. the affected packages of a monorepo.
- `fail-fast` defaults to true: one failure cancels siblings. Set `false` when you need the full compatibility picture (library test matrix).
- `max-parallel` protects shared resources (a staging DB, an API rate limit).
- Name jobs from matrix values (`name: test (${{ matrix.os }}, node ${{ matrix.node }})`) and require a gate job, not each leg, in branch protection: matrix leg names change when the matrix changes.
- Sharding: `matrix.shard: [1,2,3,4]` + test runner sharding (`--shard=${{ matrix.shard }}/4`); merge reports in a later job via artifacts.

## 3. Caching that hits
- Prefer setup actions' built-in cache (`setup-node` `cache: pnpm`, `setup-python` `cache: pip`/uv via `astral-sh/setup-uv` `enable-cache`, `setup-go` default cache). They key on the lockfile.
- Manual `actions/cache`: key = `${{ runner.os }}-<tool>-<tool version>-${{ hashFiles('<lockfile>') }}`, restore-keys = the same without the hash. Exact-hit check: `steps.<id>.outputs.cache-hit == 'true'`.
- Scope: a run restores from its own branch, then the default branch; PR runs also from the base branch. Caches saved by a PR run are scoped to its merge ref and only re-runs of that PR can use them, so they never warm anything else: warm caches on `main` with a push workflow.
- Size: 10 GB per repository free; admins can raise the limit (billed above 10 GB, up to 10 TB per user-owned repo); over budget the cache turns read-only. Entries unused for 7 days are deleted; at the limit the oldest-accessed go first, so many large per-PR keys thrash the useful ones: save only from `main`, restore everywhere (`actions/cache/restore` + `actions/cache/save` split). Rate limits: 200 uploads and 1,500 downloads per minute per repo.
- Untrusted triggers (`pull_request_target`, `issue_comment`, `workflow_run`) get read-only access to default-branch caches since 2026-06 (`cache-mode` defaults to `read` there): saves are skipped with a warning. Forcing `cache-mode: write` reintroduces cache poisoning; do not.
- Majors: `actions/cache` v1-v2 were retired 2025-03-01 (with every `@actions/cache` package < 4.0.0) and artifact actions v3 on 2025-01-30; large repos pin `actions/cache` v6.x in Dec 2026.
- Do not cache: `node_modules` across Node versions without the version in the key; outputs containing secrets; anything you can download faster than restore (measure).
- Docker: `docker/build-push-action` with `cache-from: type=gha` / `cache-to: type=gha,mode=max`, or registry cache (`type=registry`) for cross-repo reuse.

## 4. Artifacts and job outputs
- Job outputs (`$GITHUB_OUTPUT`) for small strings (versions, matrix JSON); artifacts for files. Artifact actions v4+: immutable per name, upload once per name (use `name: report-${{ matrix.shard }}` + `merge-multiple: true` on download).
- `retention-days` short (1-7) for build outputs, longer only for release assets (which belong in a GitHub Release or registry anyway).
- Never pass artifacts from an untrusted PR workflow to a privileged `workflow_run` workflow and execute or unzip them into the workspace without validation.

## 5. Concurrency and queues
- PR CI: `group: ${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}`, `cancel-in-progress: true`.
- Deploys: group per environment, `cancel-in-progress: false`; since 2026-05 `queue: max` keeps up to 100 pending runs in order (before: one pending, newer replaced older, silently skipping deploys). `queue: max` only applies when `cancel-in-progress` is false or unset.
- Job-level `concurrency` for the deploy job only, so tests still run in parallel.

## 6. Background and parallel steps (2026-06)
Steps can run in the background (`background: true`), be joined (`wait`, `wait-all`), cancelled (`cancel`), or grouped with `parallel`. Use for: starting a service/emulator while installing deps, running lint and typecheck side by side on one large runner. Check the docs for current syntax; keep logs readable by naming steps.

## 7. Environments, approvals, deployments
- Environment protection: required reviewers (up to 6), wait timer, deployment branch/tag rules, custom deployment protection rules (apps that check SLOs or change tickets), environment secrets/variables.
- Since 2025-12 branch rules for environments match the execution ref (`refs/pull/N/merge` for PR runs): update patterns (see `devops-cloud`).
- OIDC `sub` includes `environment:<name>` when the job uses an environment: bind cloud roles to it so only the protected job can assume the prod role.
- The deployments API gives history per environment (`gh api repos/{owner}/{repo}/deployments?environment=production`): use it for "what is live" dashboards.

## 8. Merge queue
- Add `merge_group:` to every workflow that produces a required check, otherwise the queue waits forever.
- Queue builds test the PR rebased on the queue head; set build concurrency and "merge limit" to trade throughput for cost.
- Path filters do not apply cleanly to `merge_group` events: run the gate job always.

## 9. Runners
- GitHub-hosted standard runners for most work; larger runners (more cores, GPU, static IPs) for heavy builds; arm64 runners for native ARM images (faster than QEMU emulation).
- Self-hosted: ephemeral (one job per runner, e.g. Actions Runner Controller on Kubernetes with `minRunners`), never on public repos, isolated network, no long-lived credentials on the host.
- `timeout-minutes` at job and step level; `runs-on` labels explicit (`ubuntu-24.04`) when image changes would break you; `ubuntu-latest` moves on GitHub's schedule.

## 10. Debugging a run
- Re-run with debug logging (`ACTIONS_STEP_DEBUG=true` secret/variable, or "Enable debug logging" on re-run).
- `gh run view <id> --log-failed`, `gh run watch`, `gh run rerun <id> --failed`.
- Expressions: print `${{ toJSON(github) }}` through `env:` in a debug step (never in public logs of untrusted triggers).
- Local: `act` for structure and quick iteration (not identical to hosted runners: no OIDC, different images).
- Lint: `actionlint` (shellcheck inside `run:`), `zizmor` for security.

## 11. Cost control
- Cancel superseded PR runs; path filters with a gate; skip docs-only changes.
- Cache on main only; prune artifacts with short retention.
- Measure minutes per workflow (billing usage report) and queue time; move CPU-heavy jobs to larger runners when that cuts total minutes.
