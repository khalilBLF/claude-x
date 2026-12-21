# PaaS deploys that do not drop traffic (Render, Fly.io)
> Read when: deploying a web service, worker or cron to Render (`render.yaml`) or Fly.io (`fly.toml`); requests fail during deploys; migrations race or run twice; a deploy hangs then cancels; machines sleep or never stop; persistent disks or volumes; picking a region. Verified 2026-12-21 on render.com/docs (deploys, health checks, disks, free) and docs.fly.io (configuration reference, flyctl secrets set).

`MODULE.md` covers free-tier limits and the env contract. Vercel, Cloudflare Workers and Lambda are domain `serverless-edge`; Supabase/Postgres operations are domain `databases`; the image itself is `container-builds.md`.

## 1. The platform timings your app must fit
| Moment | Render | Fly.io |
|---|---|---|
| New instance considered healthy | web service `healthCheckPath` returns 2xx/3xx within 5 s; private services use TCP | `[checks]` / `[[http_service.checks]]` you define (http or tcp) |
| Deploy gives up | traffic switches only when all new instances pass together; otherwise canceled after 15 min, old version keeps serving | strategy-dependent; failed checks stop the rollout |
| Old instance stops | SIGTERM 60 s after the new instance takes traffic, then SIGKILL after the shutdown delay (default 30 s, up to 300 s via `maxShutdownDelaySeconds`; not configurable with a persistent disk) | `kill_signal` (default **SIGINT**), then SIGTERM unconditionally after `kill_timeout` (default **5 s**, max 300, best-effort), then a forced stop |
| Capacity during a deploy | old instances keep serving until all new ones pass | rolling takes down up to `max_unavailable` (default 0.33 of machines) at once |
| Migration hook | `preDeployCommand` (paid web/private/worker services): after build, before deploy, separate instance, no disk, 30 min timeout, uses pipeline minutes | `[deploy] release_command`: temporary machine from the new image, no volumes, default 5 min timeout (`release_command_timeout`) |
| Build / start limits | build 120 min, start command 15 min | builder limits per plan |

Expert consequences:
- Fly defaults are hostile to Node/Python servers that only handle SIGTERM: set `kill_signal = "SIGTERM"` and `kill_timeout` above your longest request drain (for example 30), or handle SIGINT too.
- Make the health check mean "ready to serve": app booted, config valid, connection pool created. Do not fail it when a downstream API is slow, or one flaky dependency stops every deploy (and on Fly removes machines from routing).
- Drain on SIGTERM: stop accepting, finish in-flight requests, close the pool, exit well inside the shutdown delay.

## 2. Migrations without races
- Run schema changes in the platform hook (`preDeployCommand` / `release_command`), never in the start command of a multi-instance service: every instance would race to migrate.
- The hook runs before the new code serves, but the old code still serves during and after it: only backward-compatible changes (expand -> deploy -> backfill -> contract, `MODULE.md` rule 9).
- A failed hook fails the deploy and keeps the old version: make migrations transactional where the database allows, and idempotent.
- Free Render plans have no pre-deploy command: run migrations from CI against the database (with an advisory lock) or upgrade; do not hide them in `start`.
- Hook machines have no disk/volume: migrations that need files must read them from the image.

## 3. Strategies on Fly.io
| Strategy | Behaviour | Use when |
|---|---|---|
| `rolling` (default) | replaces machines one by one | most stateless apps |
| `canary` | boots one new machine, checks health, then rolls | risky releases; not with volumes |
| `bluegreen` | new machine beside each old one, switch after checks pass, destroy old | zero-downtime with fast rollback; needs at least one health check; not with volumes |
| `immediate` | replaces all at once, no health wait | dev environments only |
- With `max-per-region` 1 the default becomes `rolling`.
- Scale-to-zero: `auto_stop_machines = "stop"` or `"suspend"` (default `"off"`), `auto_start_machines = true` (default), `min_machines_running` (default 0, primary region only). Suspend resumes faster than stop; the first request after idle still pays a wake-up, so keep `min_machines_running = 1` for anything user-facing.
- `primary_region` decides where new machines go and sets `PRIMARY_REGION`; keep the database in that region.

## 4. Render specifics
- Auto-deploy options: On Commit (default), After CI Checks Pass (use this: no deploy of a red commit; note it also skips the deploy when zero checks are detected), Off. `[skip render]`/`[render skip]` (or `deploy`/`cd` in place of `render`) in a commit message skips one auto-deploy.
- Deploy hooks with a specific commit disable auto-deploys; the CLI and API do not.
- Persistent disk (paid web/private/worker services, not cron): the service cannot scale past one instance, zero-downtime deploys are disabled (old instance stops before the new one starts: a few seconds of downtime per deploy), the shutdown delay is fixed, and Render snapshots it once every 24 h, kept 7 days. Keep state in a managed database or object storage when you can; a disk snapshot is not a database backup.
- Free web services: 750 instance-hours per workspace per month shared by all free services (all suspended when spent), ephemeral filesystem, no persistent disk, outbound SMTP ports 25/465/587 blocked (use an email API over HTTPS).
- Blueprints (`render.yaml`) are the source of truth: env groups for shared config, `sync: false` for secrets entered in the dashboard, preview environments per PR when the plan supports it.
- Private services and background workers have no public URL: health checks are TCP; give workers their own shutdown handling for queue jobs (finish or re-queue within the delay).

## 5. Secrets, config and regions
- Secrets via the platform store (`fly secrets set`, Render env vars/groups), never in `fly.toml`/`render.yaml` committed values. On Fly, `fly secrets set` triggers a deployment unless `--stage` is given: batch changes with `--stage`, then deploy once.
- Build-time vs runtime variables (`MODULE.md` failure catalog): a value baked at build needs a rebuild, not a restart.
- Region: put the app next to its database first, users second. For users in Algeria, European regions are usually the shortest round trip; measure with real requests before deciding.

## 6. Cron and background work
- Render: a separate cron job service runs the command on its schedule; keep it idempotent and guard overlaps (job duration may exceed the interval).
- Fly: a dedicated process group or machine for workers; do not run cron inside an auto-stopped web machine (it sleeps).
- Long jobs: checkpoint progress; any machine can be stopped on deploy or by the platform.

## 7. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| 502s for a few seconds on every Fly deploy | `kill_signal` SIGINT not handled | `kill_timeout` 5 s too short | strategy `immediate` or no health check |
| Render deploy "canceled" after 15 min | health path returns 4xx/5xx or >5 s | app listens on wrong `PORT`/`127.0.0.1` | migrations running in `start` |
| Migration ran twice / deadlocked | migration in start command with 2+ instances | no advisory lock in CI migration | hook retried after partial run |
| First request after idle takes seconds | Render Free sleep (15 min) | Fly `auto_stop_machines` with `min_machines_running = 0` | cold start of the runtime itself |
| Deploy succeeded, users still on old code | traffic waits for all instances to pass | CDN/browser cache of assets | wrong service or region deployed |
| Data lost after redeploy | wrote to container filesystem | Render disk not attached / Fly volume on another machine | release hook wrote files (no disk there) |
| Fly bluegreen refused | volumes attached | no health check | `max-per-region` setting |

## Sources
- Render deploys: https://render.com/docs/deploys
- Render health checks: https://render.com/docs/health-checks ; disks: https://render.com/docs/disks ; free tier: https://render.com/docs/free
- Fly.io `fly secrets set`: https://docs.fly.io/flyctl/cmd/fly_secrets_set
- Fly.io app configuration reference: https://docs.fly.io/reference/configuration
