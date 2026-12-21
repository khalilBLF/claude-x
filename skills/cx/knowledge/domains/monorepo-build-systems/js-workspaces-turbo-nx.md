# JS/TS workspaces, Turborepo and Nx

> Read when: setting up pnpm/Yarn/Bun workspaces, pnpm 11/12 migration, catalogs, internal package design, Turborepo `turbo.json` tasks/env/caching/remote cache/affected, Nx targets/inputs/affected/boundaries/sandboxing, Nx 24 migration, choosing between them, Docker builds of one app from a monorepo. Verified: 2026-12-21 (pnpm 12.30, Turborepo 2.11, Nx 24.1).

## 1. pnpm 11 and 12: what changed and what to set
pnpm 12 (2026-08-26, npm `latest` is 12.x as of 2026-12) is a Rust rewrite; the pnpm 11 settings model below still applies. pnpm 12 breaks: `--frozen-lockfile false` is rejected (use `--no-frozen-lockfile`); unknown keys in `pnpm-workspace.yaml` fail with `ERR_PNPM_UNRECOGNIZED_WORKSPACE_SETTINGS` when the repo pins a pnpm the running one satisfies (typos like `minimumReleaseAge` misspellings surface here); GitHub/GitLab/Bitbucket git deps resolve to HTTPS and the lockfile never stores SSH URLs (use git `insteadOf` for SSH); cyclic peer resolution is deterministic (one-time lockfile diff on first re-resolve); `packageImportMethod: auto` tries hardlinks before reflinks on Linux; global commands under `sudo` fail. New: `globalShims` (global `node`/`deno`/`bun` run the project's pinned runtime; `PNPM_SHIM_BYPASS=1` skips), registry tarball revisions recorded as `revision` in the lockfile, `pnpm stage approve` for batch approval.

pnpm 11 (2026-04-28):
- Requires Node 22+; pnpm is pure ESM.
- Settings: pnpm-specific settings live in `pnpm-workspace.yaml` (or `~/.config/pnpm/config.yaml`); `.npmrc` keeps registry and auth only (network settings still accepted as a migration aid); the `pnpm` field in `package.json` is ignored; `npm_config_*` env vars are ignored (`pnpm_config_*` instead).
- New defaults: `minimumReleaseAge: 1440` (versions younger than a day are not resolved), `blockExoticSubdeps: true` (transitive git/tarball deps blocked), `strictDepBuilds: true` (unapproved build scripts fail), `verifyDepsBeforeRun: install`, `optimisticRepeatInstall: true`.
- Replacements: `allowBuilds` (map of package -> boolean) replaces `onlyBuiltDependencies`/`neverBuiltDependencies`/`ignoredBuiltDependencies`; `allowUnusedPatches` replaces `allowNonAppliedPatches`; `pmOnFail` replaces `packageManagerStrict*`; `devEngines.runtime` replaces `useNodeVersion`; audit ignores by GHSA (`auditConfig.ignoreGhsas`).
- Dependabot/Renovate PRs that bump to a version younger than a day fail install: configure the bot's minimum age to match, or `minimumReleaseAgeExclude` for urgent security bumps.
- `pnpm init` writes `devEngines.packageManager` and `"type": "module"`.
Migration: run `pnpm install` on the new major in a branch, move every setting reported as ignored or unrecognized, approve builds explicitly, replace `--frozen-lockfile false` in scripts, commit the one-time `pnpm-lock.yaml` diff, update CI's pnpm setup version.

## 2. Internal package strategies
| Strategy | How | Pros | Cons |
|---|---|---|---|
| Source ("JIT") package | `exports` points to `./src/index.ts`; consuming app's bundler/TS compiles it | zero build step, instant HMR | every app recompiles it; app tooling must handle TS from `node_modules`; cannot publish as-is |
| Compiled package | `exports` -> `./dist/*.js` + `types`; built by `tsc --build`/tsup; `dependsOn: ["^build"]` | cacheable per package, publishable, faster app builds at scale | build step before dev; watch mode needed |
| Mixed via conditions | `exports: { ".": { "development": "./src/index.ts", "default": "./dist/index.js" } }` + `customConditions: ["development"]` in tsconfig | fast dev, compiled prod | two paths to keep correct |
Rules: always use `exports` (no deep imports into `src/`); `"sideEffects": false` where true, for tree shaking; `workspace:*` (or `workspace:^` when publishing) for internal deps; never `paths` aliases across packages, which bypass the package graph and make affected detection blind.

## 3. Turborepo task design
- `dependsOn: ["^build"]` = run `build` in dependencies first; `["build"]` = same package's build first; `"//#task"` for root tasks.
- `outputs` mandatory for cacheable tasks; include framework outputs (`.next/**`, exclude `.next/cache/**`).
- Inputs default to all git-tracked files in the package; narrow with `inputs` (keep `$TURBO_DEFAULT$` and add/exclude) so README edits do not bust builds.
- Env: strict env mode is the default in 2.x: only variables listed in `env`/`globalEnv` (or `passThroughEnv` for runtime-only, not hashed) reach tasks. Framework prefixes (`NEXT_PUBLIC_*`, `VITE_*`) are inferred; everything else must be declared or builds become wrong after a cache hit.
- 2.10: deferred input hashing (`jit` hashes after upstream tasks like codegen; `dependencyOutputs` hashes dependents on a dependency's outputs, so internal edits that do not change emitted types do not invalidate typecheck downstream); `--affected` + `--filter` together; local cache eviction `cacheMaxAge`/`cacheMaxSize`; graceful shutdown forwards SIGINT/SIGTERM.
- 2.11: reads `devEngines.packageManager` (the top-level `packageManager` field is deprecated for a future major); experimental Cargo, uv and `go.work` package discovery (`futureFlags.experimentalCargoWorkspaces`, `futureFlags.experimentalPythonWorkspaces`); `turbo prune <app> --production` drops packages reachable only via devDependencies; faster startup.
- 2.8: git worktree cache sharing; `description` on tasks; Turborepo agent skill.
- `futureFlags.affectedUsingTaskInputs`: `--affected` selects tasks by their `inputs` globs instead of "any file in the package changed".
- `turbo run build --summarize` writes a run summary with per-task hashes and inputs: diff two summaries to find why a hash changed.
- `--affected` = `--filter=...[main...HEAD]`; override with `TURBO_SCM_BASE`/`TURBO_SCM_HEAD`. A too-shallow checkout marks every package changed: fetch enough history.

## 4. Remote cache
- Vercel Remote Cache or self-hosted (any server implementing the open cache API). Enable signatures: `"remoteCache": { "signature": true }` + `TURBO_REMOTE_CACHE_SIGNATURE_KEY` in CI; unsigned or tampered artifacts are rejected.
- Read/write split: CI on main writes; PRs read (and may write to a separate namespace if trusted); developers read-only: `turbo run build --cache=local:rw,remote:r` (default `local:rw,remote:rw`; an omitted source is disabled, `local:` disables local).
- Never let fork PRs write.

## 5. Nx in 2026
Nx 24 (2026-10-21, 24.1 current) breaks, via `nx migrate`: task-based affected is the default (migrated repos get `"affected": { "legacy": true }` to keep project-level selection); 35 deprecated executors removed (inferred tasks replace them); `composePlugins`/`withNx`/`withWeb`/`withReact`, `nxViteTsPaths`, `nxCopyAssetsPlugin` removed; Module Federation generators removed; `dependsOn` entries `self`/`dependencies` now read as project names (`nx repair`); only `@nx/js/typescript` infers `typecheck`; `cache` is read from the executor key of `targetDefaults` when both match; `nx:run-commands` `envFile` reads the project `.env`; custom executor hashers deprecated (gone in 25). New: Ultracache on by default for new workspaces (records files tasks actually read in CI, so wrong `inputs` stop causing false hits), `dependsOn` with `waitFor: "ready"`/`readyWhen`, `@nx/oxlint` boundaries rule, `@nx/dotnet`/`@nx/maven`/`@nx/gradle` in the graph. Node 22.18+ for `nx serve` on new Node apps.
- Project configuration inferred by plugins (`@nx/vite`, `@nx/jest`, `@nx/next`...) from tool configs; `project.json` only for overrides. Inspect resolved config with `nx show project <p> --web` and `nx show target <p>:<t>` (22.7, with `--inputs`/`--outputs`/`--check`).
- `namedInputs` (`default`, `production` excluding tests/specs) and `targetDefaults` with `inputs`, `outputs`, `dependsOn`, `cache: true`.
- Input types: file globs, `^` (dependencies' inputs), `{ "env": "API_URL" }`, `{ "runtime": "node -v" }`, `{ "externalDependencies": [...] }`, `^{projectRoot}` (22.6, reach into dependency sources), `json` (22.7, hash only chosen fields of a JSON file).
- Task sandboxing (22.6+): traces real file reads/writes and flags reads outside `inputs` or writes outside `outputs`: turn it on in CI to find undeclared inputs.
- `nx affected -t build --base=<sha> --head=<sha>`; `nrwl/nx-set-shas` sets base to the last successful main run.
- Module boundaries: tag projects (`type:app`, `type:feature`, `scope:billing`) and enforce allowed dependencies with `@nx/enforce-module-boundaries` in ESLint.
- Release: `nx release` (version, changelog, publish) for Nx-managed repos, or Changesets (`ci-cd-release`).
- AI agents: `nx configure-ai-agents` writes agent config (22.7) and, in 24, sandbox allowances for Nx's sockets.

## 6. Turborepo or Nx
| Need | Turborepo | Nx |
|---|---|---|
| Fast adoption in an existing pnpm repo | minimal config | more concepts, more power |
| Code generators, migrations (`nx migrate`) | no | yes |
| Dependency rules between projects | boundaries (newer, simpler) | mature tag-based rules |
| Undeclared input detection | summaries + hash diffs | task sandboxing |
| Distributed task execution across agents | via CI matrix you build | Nx Agents (Nx Cloud) |
| Non-JS projects | via package.json scripts | official Gradle plugin; other languages via official or community plugins |
Either is fine for < ~100 packages. Above that, pick by governance needs (boundaries, generators) and CI distribution.

## 7. Docker images from a monorepo
```dockerfile
FROM node:24-bookworm-slim AS prune
WORKDIR /repo
RUN corepack enable                         # Node >= 25 ships no corepack: npm i -g corepack (or pinned pnpm)
COPY . .
RUN pnpm dlx turbo@2 prune web --docker      # out/json (manifests) + out/full (sources)

FROM node:24-bookworm-slim AS build
WORKDIR /repo
RUN corepack enable
COPY --from=prune /repo/out/json/ .
RUN pnpm install --frozen-lockfile          # layer cached until manifests change
COPY --from=prune /repo/out/full/ .
RUN pnpm turbo run build --filter=web...
```
Then copy only the app's runtime output into a distroless/slim final stage (`devops-cloud`). Alternative: `pnpm deploy --filter web --prod /out` produces a self-contained folder with only that app's production dependencies.

## 8. CI shape for JS monorepos
1. Install once with the package manager cache keyed on the lockfile.
2. `turbo run lint typecheck test build --affected` (or `nx affected`), remote cache on.
3. For very large repos: a planning job outputs the affected package list as JSON; a matrix runs shards; a gate job aggregates (`ci-cd-release` gate pattern).
4. Nightly full run on main to refresh caches and catch graph drift.
