# Container images and builds (BuildKit, multi-arch, Compose)
> Read when: a Dockerfile is slow to build, large, rebuilds everything on each change, leaks a secret, needs arm64 + amd64, ships no SBOM/provenance, must be reproducible, ignores SIGTERM, or a Compose stack starts in the wrong order or exposes a database. Verified 2026-12-21 on docs.docker.com (build checks, attestations, reproducible builds, packet filtering, DHI migration checklist).

`MODULE.md` gives the default multi-stage shape. This file is the decisions after that: cache, secrets, platforms, metadata, shutdown, Compose. Signing and verifying images lives in domain `supply-chain-security`; Kubernetes runtime settings in `kubernetes-platform`; CI pipeline design in `ci-cd-release`.

## 1. Base image decision
| Need | Pick | Trap |
|---|---|---|
| Node/Python/Java service, no shell needed | distroless (`:nonroot` tag) or Docker Hardened Images (`dhi.io/<image>:<tag>`, `docker login dhi.io`) | no shell, no curl, no package manager: healthcheck in the runtime; debug with a `:debug` variant or an ephemeral debug container. Plain distroless tags run as root: use `:nonroot`. DHI runtime images run as UID 65532: files the app writes must be owned by it, listen on >= 1025, install packages only in a `dev`/`sdk`-tagged build stage, and check the image's own ENTRYPOINT (`docker inspect`) before keeping yours |
| Needs apt packages or a shell at runtime | `*-slim` (Debian) | add `--no-install-recommends`; clean lists in the same `RUN` |
| Static Go/Rust binary | `scratch` or distroless `static` | copy CA certs and `/etc/passwd` entry for a non-root user; set `USER 65532` |
| Smallest possible with a shell | Alpine | musl: glibc-only native modules and many Python wheels rebuild from source or fail; musl DNS and locale behaviour differ from glibc, so test there, not only on your laptop |
| Reproducible base | any of the above pinned `image:tag@sha256:<digest>` | let Renovate/Dependabot bump the digest; an unpinned tag changes under you |

## 2. Cache: order, mounts, CI export
- Order layers by change rate: base -> system packages -> lockfile -> dependency install -> source -> build. Copying the whole repo before `npm ci` re-installs everything on every commit.
- Package caches as BuildKit cache mounts, not layers (they never end up in the image):
```dockerfile
# syntax=docker/dockerfile:1
RUN --mount=type=cache,target=/root/.npm npm ci
RUN --mount=type=cache,target=/root/.cache/uv \
    --mount=type=bind,source=uv.lock,target=uv.lock \
    --mount=type=bind,source=pyproject.toml,target=pyproject.toml \
    uv sync --locked --no-dev --no-install-project
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build go build -o /out/app ./cmd/app
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    rm -f /etc/apt/apt.conf.d/docker-clean && apt-get update && apt-get install -y --no-install-recommends ca-certificates
```
- `sharing=locked` for apt (it takes its own lock); default `shared` is fine for npm/uv/go.
- Bind mounts (`--mount=type=bind`) feed files to one step without creating a layer: good for lockfiles and build-only inputs.
- CI runners start empty: export the cache. `cache-to: type=gha,mode=max` exports intermediate stages too (default `min` exports only the final stage's layers, so multi-stage builds miss most hits). Registry cache (`type=registry,ref=<repo>:buildcache,mode=max`) survives across runners, repos and CI vendors. Give each branch/target its own `scope` or they evict each other.
- A cache-busting line early (e.g. `ARG BUILD_DATE` used before installs, `COPY . .` first) undoes all of the above: read the build log for `CACHED`.

## 3. Secrets and private registries during build
- Never `ARG`/`ENV` a token: it lands in image history and provenance. `docker build --check` flags this (`SecretsUsedInArgOrEnv`).
- `RUN --mount=type=secret,id=npmrc,target=/root/.npmrc npm ci` with `--secret id=npmrc,src=$HOME/.npmrc` (or `env=NPM_TOKEN`); Git over SSH: `RUN --mount=type=ssh git clone ...` with `--ssh default`.
- A secret written to a file in an earlier stage is not in the final image, but it is in that stage's layers, which `--cache-to mode=max` exports to a shared cache. Mounts are the only clean path.

## 4. Lint the Dockerfile with build checks
- `docker build --check .` evaluates rules without building and exits non-zero on violations (Dockerfile 1.8, Buildx 0.15+). In GitHub Actions, `docker/build-push-action` 6.6+ shows them as PR annotations.
- Make them blocking: first lines `# syntax=docker/dockerfile:1` and `# check=error=true` (skip one rule with `# check=skip=RuleName;error=true`).
- Rules that catch real incidents: `JSONArgsRecommended` (shell-form CMD eats SIGTERM), `SecretsUsedInArgOrEnv`, `UndefinedVar`, `CopyIgnoredFile` (copying something `.dockerignore` excludes), `InvalidDefaultArgInFrom`, `FromPlatformFlagConstDisallowed`. `hadolint` still adds shell-level checks (ShellCheck inside `RUN`).

## 5. Signals, PID 1 and shutdown
- Exec form only: `CMD ["node", "dist/server.js"]`. Shell form runs `/bin/sh -c`, which becomes PID 1 and does not forward SIGTERM: the platform waits the full grace period (Docker 10 s, Kubernetes 30 s) then SIGKILLs, dropping in-flight requests every deploy. Some shells exec a lone simple command, so shell form can work by accident on one base image and break on another; `["sh","-c","..."]` in exec form is the same trap unless the string starts with `exec`.
- Run the runtime directly, not `npm start`/`yarn start`/`pnpm start` (an extra process layer between the signal and your app; lifecycle scripts and signal forwarding differ between package managers).
- PID 1 gets no default signal handlers: a Node or Python app without its own SIGTERM handler ignores it. Add a handler that stops accepting, drains, closes pools, exits within the grace period. If the process spawns children, add an init (`docker run --init`, Compose `init: true`, or tini) to reap zombies.
- Wrapper script entrypoints end with `exec "$@"` so the app replaces the shell.
- Graceful window: app drain time < `stop_grace_period` (Compose) / `terminationGracePeriodSeconds` (k8s); load balancer deregistration must happen before the app stops accepting.

## 6. Multi-arch (amd64 + arm64)
| Method | When | Cost |
|---|---|---|
| Native runner per arch, push by digest, merge with `docker buildx imagetools create` | default for anything with native compilation | two jobs and a merge job; GitHub arm64 hosted runners are GA for public repos (2025-08) and available for private repos since 2026-01 |
| Cross-compile inside the build stage: `FROM --platform=$BUILDPLATFORM golang AS build` + `GOOS=$TARGETOS GOARCH=$TARGETARCH` | Go, Rust (with target toolchains), pure JS/Python builds | fast; final stage stays target-platform |
| QEMU emulation (`docker/setup-qemu-action`) | small images, rare builds | much slower; native addons (node-gyp, Rust wheels) compile under emulation and time out |
- Never hard-code `--platform=linux/amd64` on `FROM` (build check `FromPlatformFlagConstDisallowed`); use `$BUILDPLATFORM`/`$TARGETPLATFORM`.
- Apple Silicon laptops build arm64 by default: an image pushed from a Mac and run on an amd64 VM fails with `exec format error`. Build release images in CI only.

## 7. Provenance, SBOM, reproducibility
- Buildx adds `mode=min` provenance by default; `--provenance=mode=max` records full build parameters; `--sbom=true` adds an SBOM (off by default). Both live in the image index next to each platform manifest.
- With the classic image store and the `docker` driver, attestations fail; use the containerd image store (default on new Engine 29 installs) or the `docker-container` driver. A consumer that rejects image indexes (push or deploy errors about manifest media type): rebuild with `--provenance=false --sbom=false` for that target only.
- Reproducible output: pass `--build-arg SOURCE_DATE_EPOCH=$(git log -1 --format=%ct)` and export with `rewrite-timestamp=true` (`--output type=image,name=<ref>,push=true,rewrite-timestamp=true`). Without the exporter option, file mtimes inside layers still differ. Package-manager output (apt, pip without lock) stays non-deterministic: pin versions and base digest.
- Promote by digest: test `image@sha256:X`, deploy exactly `image@sha256:X` (`MODULE.md` rule 6). Tags are labels, digests are identity.

## 8. Size: where the megabytes hide
- Find them: `docker history --no-trunc <img>`, `dive <img>` (wasted-space score), `docker image ls`.
- Typical wins: dev dependencies left in the final stage (`npm prune --omit=dev`, `uv sync --no-dev`), build toolchains copied by `COPY --from=build /app /app` (copy only `dist/` + production `node_modules`), apt lists and caches in a separate layer from the install, test fixtures and `.git` sent by a missing `.dockerignore`.
- Python: copy the venv from the build stage; set `UV_COMPILE_BYTECODE=1` at build so the first request does not compile `.pyc`; `PYTHONDONTWRITEBYTECODE` is pointless once you precompile.
- Smaller is not the goal per se: pull time on cold nodes and CVE surface are. A 40 MB distroless image with no package manager beats a 25 MB Alpine with `apk` and a shell for attack surface.

## 9. Compose that behaves
- Start order: `depends_on: { db: { condition: service_healthy } }` plus a real `healthcheck` on `db` (`pg_isready -U app`, `redis-cli ping`). Plain `depends_on` only waits for the container to start, not to accept connections.
- Healthcheck timing: `interval`, `timeout`, `retries`, `start_period` (failures ignored during warm-up); `start_interval` probes faster during `start_period` (needs Engine 25+).
- Published ports bypass ufw: Docker routes published traffic in the `nat` table before ufw's chains, so `ports: ["5432:5432"]` exposes the database to the internet even with `ufw deny 5432`. Bind to loopback (`"127.0.0.1:5432:5432"`), or do not publish at all and let services talk over the Compose network.
- Profiles (`profiles: [debug]`) for tools you do not always run; `include:` to split big stacks; `docker compose config` shows the merged result (secrets resolved: do not paste it in tickets).
- Dev loop: `develop.watch` with `docker compose watch`: `sync` for source files the runtime hot-reloads, `rebuild` when the lockfile changes, `sync+restart` for config. Faster and safer than bind-mounting the whole repo over `node_modules`.
- Secrets: Compose `secrets:` mounts files at `/run/secrets/<name>`; prefer `*_FILE` env conventions over plain env for database images that support them.
- `restart: unless-stopped` for long-running services; one-shot migrations as a separate service with `restart: "no"` and `depends_on` from the app with `condition: service_completed_successfully`.

## 10. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Every CI build reinstalls dependencies | layer order (lockfile copied before source?) | cache exported (`cache-to`, `mode=max`, scope) | early cache-busting `ARG`/`COPY . .` |
| Deploys drop requests for ~10-30 s | shell-form CMD / `npm start` as PID 1 | SIGTERM handler present | grace period vs LB drain |
| `exec format error` | image arch (`docker image inspect -f '{{.Architecture}}'`) | built on a Mac | multi-arch manifest pushed (`imagetools inspect`) |
| Push or deploy rejects the manifest | attestations in an index | `--provenance=false --sbom=false` for that target | registry/consumer supports OCI index |
| Token found in image | `docker history --no-trunc` | `ARG`/`ENV` with secret | switch to `--mount=type=secret` and rotate the token |
| Database reachable from the internet | `ports:` without `127.0.0.1:` | ufw assumed to protect it | `ss -tlnp` on the host |
| App starts before DB is ready | `depends_on` without `condition` | DB healthcheck exists | app retries connection on boot |
| Container healthy locally, unhealthy in prod | healthcheck uses curl in distroless | binds `127.0.0.1` | `PORT` env differs |

## Sources
- Docker build checks reference and configuration: https://docs.docker.com/reference/build-checks , https://docs.docker.com/build/checks/
- Docker build attestations: https://docs.docker.com/build/metadata/attestations/
- Docker reproducible builds: https://docs.docker.com/build/building/reproducible-builds/
- Docker packet filtering and firewalls: https://docs.docker.com/engine/network/packet-filtering-firewalls/
- Docker Hardened Images migration checklist: https://docs.docker.com/dhi/migration/checklist/
- GitHub changelog, arm64 runners for public repos GA (2025-08-07) and for private repos (2026-01-29): https://github.blog/changelog/2025-08-07-arm64-hosted-runners-for-public-repositories-are-now-generally-available/ , https://github.blog/changelog/2026-01-29-arm64-standard-runners-are-now-available-in-private-repositories
