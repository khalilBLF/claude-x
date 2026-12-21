# DevOps and cloud delivery

> Load when: Dockerfiles, Compose, container images, GitHub Actions workflow security, deploying to Render/Fly/Vercel/Supabase, environment variables and config, rollbacks, backups, a VPS or home server; files `.github/workflows/*`, `Dockerfile`, `compose*.yaml`, `.dockerignore`, `render.yaml`, `fly.toml`, `vercel.json`, `.env.example`. Skip when: app logic with no build, deploy or runtime-config change. Elsewhere: clusters `kubernetes-platform`, Terraform `infrastructure-as-code`, pipelines/releases `ci-cd-release`, telemetry `observability-sre`, Workers/Lambda `serverless-edge`. Pairs with: `security`, `supply-chain-security`, `../../cloud.md`. Verified: 2026-12-21.

## Inspect first
- `node "${CLAUDE_SKILL_DIR}/kit/doctor.mjs"`: Docker daemon, network, browser here? In a cloud sandbox usually no daemon: plan NOT_RUN substitutes early.
- `node "${CLAUDE_SKILL_DIR}/kit/stack.mjs"`: versions; compare with CI (`setup-node`, `.nvmrc`, `engines`, `.python-version`, base image tags).
- `.github/workflows/*`: triggers (`pull_request_target`, `workflow_run`, `issue_comment` are privileged), `permissions:`, action refs (tag, SHA, `actions.lock`), secrets, caches.
- `Dockerfile`/`compose*.yaml`: base image, final-stage `USER`, CMD form, ports, healthcheck, `.dockerignore`.
- Hosting plan and tier (ask: dashboards are invisible here); free tiers change the answer.
- Env contract: `.env.example` vs startup validation; which vars are inlined at build (`NEXT_PUBLIC_*`, `VITE_*`, `PUBLIC_*`) vs read at runtime.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| CI | GitHub Actions, one workflow per concern (ci, deploy, release) | the repo already uses another CI |
| Action references | lockfile `.github/workflows/actions.lock` made with the `gh actions-lock` CLI extension (GA 2026-10-28; pins transitive actions; has a stale-check mode for CI) | no lockfile: full 40-char SHA + `# vX.Y.Z`, Dependabot `github-actions` updates |
| Token scope | top-level `permissions: {}`, grant per job | release adds `contents: write`, OIDC deploy adds `id-token: write` |
| Cloud credentials in CI | OIDC federation, one role per environment, `sub` pinned to repo + environment | static keys only where the provider has no OIDC; environment secret with reviewers |
| Untrusted PRs | `pull_request` (no secrets, read token) | `pull_request_target` only for label/comment bots that never touch PR code; blocked by default in public repos since 2026-12-02 unless an Actions event policy allows it |
| Container build | multi-stage; final stage distroless or Docker Hardened Images (`dhi.io`, free, Apache-2.0 since 2025-12-17; runtime images nonroot UID 65532, no shell); tag plus digest | Debian slim when you need a shell or glibc tooling at runtime |
| Docker Engine | 29.x (29.10.2, 2026-12-10); minimum API 1.44; containerd image store default on new installs only | old CI clients fail "client version too old": upgrade the client (daemon `min-api-version` only as a stopgap) |
| Orchestration | a PaaS (`paas-deploys.md`) or Compose on one VM (`self-hosting.md`) | Kubernetes (1.38, 2026-12-16) only with several services, a team that runs it, real autoscaling needs |
| IaC | OpenTofu 1.13 (1.13.12, MPL-2.0) for new projects | Terraform 1.17 (1.17.3, BUSL) where state or HCP depends on it; never both on one state |
| Hosting | Next.js: Vercel; long-running API/workers: Render or Fly; edge: Cloudflare Workers; Postgres + auth + storage: Supabase | self-host when cost, data location or control dominates |

Free tiers that bite (verified 2026-12): Render Free web services sleep after 15 min idle (~1 min wake), share 750 instance-hours per workspace per month (all suspended when used up), ephemeral disk, outbound SMTP ports 25/465/587 blocked. Render Free Postgres: 1 GB, one per workspace, no backups, expires 30 days after creation, deleted 14 days later. Render Free Key Value is in-memory: data lost on restart. Supabase Free pauses after 7 days of low activity (restorable for 1 year). Never put real users on these without telling the owner.

## Rules
1. Every workflow declares `permissions:`; no job gets `write` it does not use.
2. Every third-party action is locked (lockfile or full SHA); tags can be moved by whoever controls the action repo.
3. Never expand `${{ github.event.* }}`, `github.head_ref` or other untrusted context inside `run:` or `actions/github-script` `script:`; pass it through `env:` and quote it.
4. Never check out or execute PR code in a privileged context (`pull_request_target`, `workflow_run`, `issue_comment` "/deploy" bots). checkout v7 refuses fork PR heads/merge refs for `pull_request_target` and PR-triggered `workflow_run`; the backport reached floating major tags only, so SHA-pinned or minor-pinned checkout is unprotected until upgraded, and `git fetch`/`gh pr checkout` in `run:` is never covered. `allow-unsafe-pr-checkout` is not a fix.
5. Deploy with short-lived OIDC credentials scoped to one environment; production goes through a protected environment with reviewers.
6. One immutable artifact (image digest) moves staging -> production; never rebuild per environment.
7. Final image: non-root, exec-form CMD, no secrets in layers (`--mount=type=secret` at build, env at runtime), a healthcheck that works without a shell.
8. Config comes from env, is validated at startup, fails fast naming the missing variable (never its value).
9. Schema changes stay compatible with the running version (expand -> deploy -> backfill -> contract); no destructive drop in the deploy that stops using the column.
10. Every deploy has a rollback path tested once: previous digest, platform rollback, or flag off. After a forward-only migration, rollback means a forward fix: say so before deploying.
11. A backup counts only after a restore into a fresh database was verified (`../../checks.md` L5).
12. Claude runs `plan`/dry runs; `apply`, `destroy`, deploys and secret changes on real infrastructure need the owner's explicit yes.
13. Alerts fire on user-visible symptoms and link a runbook. Dependabot security alerts do not cover SHA-pinned actions: enable `github-actions` version updates.

**Expert moves:**
- Zero dropped requests per deploy = exec-form CMD + SIGTERM drain that ends inside the grace window (Docker 10 s, Kubernetes 30 s, Render 30 s after a 60 s overlap, Fly 5 s with SIGINT) and after the load balancer stopped routing.
- Fly: set `kill_signal = "SIGTERM"` and `kill_timeout` above the drain; rolling deploys take down up to `max_unavailable` (default 0.33 of machines) at once: with 2-3 machines plan capacity for one fewer.
- Render with a persistent disk = one instance and a few seconds of downtime per deploy (zero-downtime is disabled); daily disk snapshots kept 7 days are not a backup plan for a database.
- CI image builds: cache mounts + `cache-to ... mode=max` per branch scope; a warm build that reinstalls dependencies is a bug (`container-builds.md`).
- `docker build --check` with `# check=error=true`, `zizmor` and `actionlint` gate every PR that touches build or workflow files.
- Never publish a database port: published ports bypass ufw; bind `127.0.0.1:` or keep it on the Compose network.
- Batch secret changes: each `fly secrets set` deploys unless `--stage`; a value inlined at build needs a rebuild, not a restart.

## Patterns
**Hardened workflow skeleton.**
```yaml
on: { pull_request: {}, push: { branches: [main] } }
permissions: {}
jobs:
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    permissions: { contents: read }
    steps:
      - uses: actions/checkout@<full-sha> # vX.Y.Z (or lockfile)
        with: { persist-credentials: false }
      - uses: actions/setup-node@<full-sha> # vX.Y.Z
        with: { node-version-file: .nvmrc, cache: npm }
      - run: npm ci && npm test
```

**Script injection fix.** Old: `run: echo "${{ github.event.pull_request.title }}"`. New: `env: { TITLE: ${{ github.event.pull_request.title }} }` then `run: echo "$TITLE"`; in github-script read `process.env.TITLE`.

**Privileged job that needs PR output.** `pull_request` job builds and uploads an artifact; a `workflow_run` job downloads it, treats it as data (no execution, no `npm install` of it), and posts the comment. Guard with `github.event.workflow_run.head_repository.full_name == github.repository` when it must deploy previews.

**OIDC deploy.** Job `permissions: { id-token: write, contents: read }`, `environment: production`; the trust policy pins `repo:<owner>/<repo>:environment:production` in `sub`.

**Multi-stage Dockerfile (Node).**
```dockerfile
# syntax=docker/dockerfile:1
# check=error=true
FROM node:<ver>-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . .
RUN npm run build && npm prune --omit=dev
FROM gcr.io/distroless/nodejs<major>-debian12:nonroot
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
EXPOSE 3000
CMD ["dist/server.js"]
```
Distroless/DHI have no shell or curl: healthcheck in the runtime (`node healthcheck.js`) or from the platform. Listen on `0.0.0.0`, port >= 1025 for nonroot images.

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| `pull_request_target` workflow fails or is skipped in a public repo | default block since 2026-12-02 | move to `pull_request`, or allow it in an Actions event policy for that workflow only |
| Checkout of a fork PR fails in a privileged workflow | checkout v7 safety default | redesign: privileged job reads artifacts only |
| SHA-pinned checkout still checks out fork code | backport covers floating major tags only | upgrade the pinned checkout; better, remove the PR checkout |
| "Unable to get ACTIONS_ID_TOKEN_REQUEST_URL" | missing `id-token: write` | add it to the deploy job only |
| "client version 1.43 is too old" | Docker 29 daemon, minimum API 1.44 | upgrade the CLI/SDK image in CI |
| CI green, prod broken on a missing var | build-time var set only at runtime, or the reverse | know which vars are inlined; rebuild after changing them |
| Container exits or unreachable | bound to `127.0.0.1`, wrong `PORT`, port < 1025 as nonroot, healthcheck needs curl | bind `0.0.0.0`, read `PORT`, runtime-native healthcheck |
| Requests dropped on every deploy | shell-form `CMD`/`npm start` as PID 1, no SIGTERM handler, Fly SIGINT default | exec form, drain on SIGTERM (`container-builds.md`) |
| Database port open to the internet despite ufw | `ports: "5432:5432"` bypasses ufw | `127.0.0.1:5432:5432` or no publish |
| First request slow, all free services suspended mid-month, data gone after a month | Render Free sleep, 750 h pool, Postgres expiry | paid instance/other DB before real users; export data now |
| Supabase project unreachable | paused after 7 days of low activity on Free | restore in dashboard; Pro for production |
| Docker unavailable in the cloud sandbox | no daemon or no privileges | NOT_RUN(unavailable); lint Dockerfile, build in CI (`init.mjs . --ci`) |

## Security
- Workflow attacks: pwn requests, script injection, cache poisoning, compromised actions. Controls: rules 1-4, CODEOWNERS on `.github/workflows/`, lockfile stale check, `zizmor` blocking.
- Secrets: environment-scoped with reviewers; register derived values as secrets (log masking is exact-match); never JSON blobs of secrets; platform tokens per project and least scope.
- Self-hosted runners: never on public repos; ephemeral just-in-time otherwise.
- Images: scan (Trivy, Grype, Docker Scout), rebuild on base updates; signing in `supply-chain-security`.

## Performance
- Measure first: CI job durations per step, image size (`dive`), cold start, p95 via `node "${CLAUDE_SKILL_DIR}/kit/load.mjs"` or k6.
- CI minutes go to cold dependency installs, QEMU builds, serial jobs that could fan out, full runs on doc-only changes (`ci-cd-release`).
- Region: next to the database first, users second (Algeria: EU usually wins).

## Verify
| Check | Command | Verdict |
|---|---|---|
| Workflow syntax and expressions | `actionlint` | PASS/FAIL; not installed = NOT_RUN(unavailable) |
| Workflow security | `zizmor .github/workflows` | FAIL on high findings |
| Action lock fresh | stale check of `gh actions-lock` (see `--help`) | FAIL if stale |
| Dockerfile | `docker build --check .`; `hadolint Dockerfile` | no daemon = NOT_RUN(unavailable), run in CI |
| Image | `trivy image <ref>`; `docker image inspect -f '{{.Config.User}}' <ref>` not empty/root | critical fixable = FAIL |
| Runs as built | `docker run` then `node "${CLAUDE_SKILL_DIR}/kit/smoke.mjs" . --base http://localhost:<port>` | PASS/FAIL |
| Graceful stop | `time docker stop <ctr>` well under 10 s; no 5xx under load during redeploy | PASS/FAIL |
| Preview deploy | `smoke.mjs --base <preview-url>` (deploy only when asked) | PASS/FAIL |
| Compose | `docker compose config -q`; `docker compose up -d --wait` | PASS/FAIL |
| Backup | restore into a fresh DB, row counts match | never restored = FAIL for L5 |
| Gate | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs" .` | PASS/FAIL/NOT_RUN |

## Review checklist
- [ ] `permissions:` minimal per workflow/job; actions locked; no untrusted context in `run:`/`script:`; no PR code in privileged triggers.
- [ ] Deploys use OIDC and a protected environment; one digest promoted.
- [ ] Dockerfile: multi-stage, final-stage non-root, exec-form CMD, no secrets, `.dockerignore` excludes `.env`/`.git`/`node_modules`, base pinned, healthcheck works without a shell.
- [ ] Env vars documented in `.env.example`, validated at startup; build-time vs runtime marked.
- [ ] Migrations backward compatible, run in the platform hook; rollback path stated.
- [ ] Platform timing fits the drain (Fly kill signal/timeout, Render shutdown delay).
- [ ] Free-tier limits (sleep, hour pool, expiry, pause, no backups) disclosed to the owner.

## Go deeper
- `container-builds.md`: open for slow/huge images, cache mounts and CI cache export, build secrets, build checks, multi-arch, provenance/SBOM/reproducibility, PID 1 and SIGTERM, Compose healthchecks and port exposure, DHI/distroless migration.
- `paas-deploys.md`: open for Render/Fly.io: health checks, shutdown signals and timeouts, pre-deploy/release migrations, deploy strategies, scale-to-zero, disks/volumes, regions.
- `self-hosting.md`: open for a VPS, home server or Raspberry Pi: hardening, Compose in production, reverse proxy, TLS lifetimes, firewall, backups.
- `kubernetes-production.md`: open for a baseline Deployment/Job manifest: probes, graceful shutdown, resources, PDB, Pod Security; cluster depth lives in domain `kubernetes-platform`.

## Sources
- GitHub changelog: workflow lockfiles GA, https://github.blog/changelog/2026-10-28-github-actions-workflow-lockfiles-are-generally-available ; `pull_request_target` blocked by default, https://github.blog/changelog/2026-11-02-pull_request_target-blocked-by-default-december-2 ; checkout v7 defaults and backport scope, https://github.blog/changelog/2026-06-18-safer-pull_request_target-defaults-for-github-actions-checkout
- Docker Engine 29 release notes, https://docs.docker.com/engine/release-notes/latest ; Engine v29 changes, https://www.docker.com/blog/docker-engine-version-29/ ; build checks, https://docs.docker.com/build/checks/
- Docker Hardened Images, https://www.docker.com/blog/docker-hardened-images-for-every-developer/ ; DHI migration checklist, https://docs.docker.com/dhi/migration/checklist/
- Render free tier, https://render.com/docs/free ; Render disks, https://render.com/docs/disks ; Supabase pausing, https://supabase.com/docs/guides/platform/free-project-pausing
- Fly.io configuration reference, https://docs.fly.io/reference/configuration
- OpenTofu and Terraform release cycles, https://endoflife.date/opentofu , https://endoflife.date/terraform ; Kubernetes v1.38, https://kubernetes.io/blog/2026/12/16/kubernetes-v1-38-release/
