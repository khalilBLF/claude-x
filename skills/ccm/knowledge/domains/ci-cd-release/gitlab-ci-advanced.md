# GitLab CI/CD, advanced

> Read when: writing or reviewing `.gitlab-ci.yml`, GitLab CI/CD components and the catalog, `rules`/`workflow:rules`, `needs` DAGs, parent-child or multi-project pipelines, caches vs artifacts, environments and deployments, `resource_group`, merge request pipelines and merge trains, OIDC `id_tokens`, runner choices. Verified: 2026-12-19.

## 1. Pipeline types and `workflow:rules`
Without `workflow:rules`, a push to a branch with an open MR can create two pipelines (branch + MR). Standard guard:
```yaml
workflow:
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    - if: $CI_COMMIT_BRANCH && $CI_OPEN_MERGE_REQUESTS
      when: never
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
    - if: $CI_COMMIT_TAG
```
- Use `rules:`, not `only:/except:` (legacy, cannot be mixed with `rules` in one job).
- `rules:changes` with `compare_to: 'refs/heads/main'` makes branch pipelines compare against main instead of the previous push; on MR pipelines changes compare to the target branch automatically.
- `rules:exists` to enable jobs only when a file exists (component-friendly).

## 2. Components and inputs (the modern reuse)
- A component lives in a catalog project under `templates/<name>.yml` (or `templates/<name>/template.yml`) with a `spec:inputs` header, `---`, then jobs.
- Consumers: `include: - component: $CI_SERVER_FQDN/<group>/<project>/<name>@<version>` with `inputs:`.
- Versions: commit SHA > tag > branch precedence; partial SemVer (`@1`, `@1.2`) and `~latest` select the newest published release. Pin to a full version or SHA in production pipelines; `~latest` and branch names let upstream change your pipeline.
- Inputs are typed and validated (`type: string|number|boolean|array`, `default`, `options`, `regex`): a missing required input fails the pipeline at creation, unlike a missing variable.
- Publishing: mark the project as a catalog resource, add README and description, release from a SemVer tag with a job using the `release` keyword.
- Design: inputs for stage, job name prefix, image, and rules; never hardcode `stage: test` or job names, never require consumers to set variables the component reads implicitly.

## 3. DAG with `needs`
- `needs:` lets a job start as soon as its dependencies finish, ignoring stage order; `needs: []` starts immediately. Pipelines become a graph; wall time drops to the longest dependency chain instead of the sum of the slowest job per stage.
- `needs:artifacts: false` when you need ordering but not files (saves download time).
- `needs:optional: true` for jobs that may be excluded by rules.
- Maximum `needs` per job is limited by the instance (default 50); split huge fan-ins into an aggregator job.

## 4. Parent-child and multi-project pipelines
- Parent-child (`trigger: include: path/child.yml`, `strategy: depend`): split monorepo pipelines per component; dynamic child pipelines from a generated YAML artifact (affected projects only).
- Multi-project (`trigger: project: group/deployer`) to start a downstream deploy repo; pass variables explicitly; `strategy: depend` mirrors downstream status.
- Child pipelines inherit nothing by default except what you pass (`variables`, `inherit:`), which is good for isolation.

## 5. Cache vs artifacts
| | Cache | Artifacts |
|---|---|---|
| Purpose | speed up dependency installs between pipelines | pass build outputs between jobs/stages, keep reports |
| Guarantee | best effort, may be missing | guaranteed for `needs`/later stages |
| Key | `key: files: [pnpm-lock.yaml]` + `prefix` per job type | per job |
| Policy | `pull` in most jobs, `pull-push` in one warming job | `expire_in` explicit (default 30 days instance setting) |
Runner caches are per runner unless distributed cache (S3/GCS) is configured: on autoscaled runners without it, caches rarely hit. Protected and unprotected branches use separate caches by default (`-protected` suffix), so MR pipelines cannot poison main's cache.

## 6. Environments, deployments, `resource_group`
- `environment: { name: production, url: ..., deployment_tier: production }` records deployments and enables rollback ("re-deploy" of a previous successful job) from the UI.
- Protected environments: who may deploy and approval rules (required approvals count).
- `resource_group: production` makes deploy jobs mutually exclusive across pipelines; `process_mode: oldest_first` for ordered rollouts (default is `unordered`).
- `interruptible: true` on MR jobs so new commits cancel stale pipelines (with `workflow:auto_cancel:on_new_commit: interruptible`); never on deploy jobs.
- Dynamic review apps: `environment: name: review/$CI_COMMIT_REF_SLUG`, `on_stop` job and `auto_stop_in: 1 day`.

## 7. Merge request pipelines and merge trains
- Merged results pipelines test the MR merged with the target branch; merge trains queue them so main stays green under high merge volume (the GitLab equivalent of GitHub's merge queue).
- Merge trains need MR pipelines (`merge_request_event`) and fast pipelines: a slow train serialises the whole team.

## 8. Secrets and identity
- Variables: protected (only protected branches/tags), masked (hidden in logs, must meet masking requirements), and "hidden" (not revealed in UI). Masking is exact-match: derived values (base64, URL-encoded) leak.
- OIDC: `id_tokens: { AWS_TOKEN: { aud: https://sts.amazonaws.com } }` then assume a role whose trust policy pins `project_path`, `ref`, `ref_protected: true`, and `environment`.
- External secrets: `secrets:` keyword with Vault/AWS/GCP/Azure integrations instead of long-lived CI variables.
- Forked MR pipelines run in the fork's context without parent secrets unless a maintainer runs them in the parent project: review the diff before doing that.

## 9. Performance checklist
1. `needs` DAG everywhere; `stage` only for readability.
2. `interruptible` + auto-cancel for MR pipelines.
3. Distributed runner cache with lockfile keys; `policy: pull` by default.
4. `rules:changes` per component; dynamic child pipelines for monorepos.
5. Small images with tools preinstalled (build them in a separate pipeline) instead of `apt-get install` in every job.
6. `parallel: N` / `parallel:matrix` for sharding tests; `GIT_DEPTH` small for jobs that do not need history (but full depth for release jobs).
7. `artifacts:expire_in` short; `dependencies: []` for jobs that need no artifacts.

## 10. Lint and debug
- `glab ci lint` / CI Lint in the UI (validate with the merged view: shows the expanded YAML including includes and components).
- `glab ci view`, `glab ci trace <job>`; `CI_DEBUG_TRACE: "true"` only in private projects (it prints variables).
- `gitlab-ci-local` for quick local iteration (not identical to runners).
