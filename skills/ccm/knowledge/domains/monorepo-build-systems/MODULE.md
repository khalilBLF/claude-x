# Monorepos and build systems

> Load when: setting up or fixing a monorepo or its build graph: pnpm/Yarn/npm/Bun workspaces, pnpm catalogs, `workspace:` protocol, Turborepo (`turbo.json`), Nx (`nx.json`, `project.json`), Bazel (`MODULE.bazel`, `BUILD.bazel`, `.bazelrc`), Buck2 (`BUCK`, `.buckconfig`), Pants, remote caching and remote execution, affected/changed-only builds in CI, TypeScript project references and internal packages, Python uv workspaces, Go workspaces (`go.work`), Cargo workspaces; splitting or merging repos; slow builds and cache misses. Skip when: one app's bundler config (`frontend`), CI YAML syntax and release tooling (`ci-cd-release`), dependency vetting and cooldown policy (`supply-chain-security`), publishing packages (`package-publishing`), language idioms (`languages`). Pairs with: `ci-cd-release`, `languages`, `git`, `performance`, `supply-chain-security`. Verified: 2026-12-21.

## Inspect first
1. Package manager and version: `packageManager` / `devEngines` in root `package.json`, lockfile type, `pnpm-workspace.yaml` (pnpm 11+ reads pnpm settings only from it or the global config, not from `.npmrc` or the `pnpm` field; pnpm 12 fails on unknown keys when the pinned version matches).
2. The graph: `pnpm -r list --depth -1`, `turbo run build --dry=json`, `nx graph --file=graph.json`, `bazel query 'deps(//app:bin)'`, `uv tree`. Look for cycles and for apps importing other apps.
3. How internal packages are consumed: `workspace:*` vs semver ranges, `exports` maps, TS `paths` aliases vs real package resolution, compiled `dist/` vs source.
4. Cache truth: last CI runs' hit rate (`turbo run ... --summarize`, Nx Cloud/self-hosted cache stats, Bazel `--execution_log_compact_file` / BEP `cache hit` counts). A cache with < 50 % hits on unchanged packages is misconfigured, not slow.
5. CI strategy: full builds or affected-only; base commit used for "affected"; history depth.
6. Toolchain pinning: Node via `devEngines.runtime`/`.nvmrc`, Python via `.python-version` + `requires-python`, Bazel via `.bazelversion`, Go via `toolchain` in `go.mod`.

## Defaults
| Choice | Default (verified 2026-12) | When to deviate |
|---|---|---|
| JS package manager | pnpm 12 (12.30, Rust rewrite, npm `latest` since late 2026) with the pnpm 11 settings model: `minimumReleaseAge` 1440 min and `blockExoticSubdeps` on by default, `allowBuilds` replaces `onlyBuiltDependencies` | pnpm 11 while CI images or tooling lag; Bun/Yarn when already standard in the org |
| Shared versions | pnpm catalogs (`catalog:` in package.json, versions in `pnpm-workspace.yaml`) | per-package versions only for deliberate divergence |
| Task runner (JS/TS, < ~200 packages) | Turborepo 2.11 (task graph + local/remote cache, `--affected` combinable with `--filter`, reads `devEngines.packageManager`) | Nx 24 when you want generators, module boundary rules, graph plugins, sandboxing, Ultracache, .NET/Java in the graph |
| Polyglot / very large / hermetic | Bazel 9 LTS (9.4; Bzlmod only: WORKSPACE removed; C++ rules moved to `rules_cc`) | Buck2 for teams that want Starlark + remote execution with a faster core and accept a smaller ecosystem |
| TS internal packages | real packages with `exports`; either source-consumed ("JIT", bundler/TS reads `.ts`) or compiled with project references (`composite`) | `paths` aliases only inside one app |
| TypeScript | TS 7 native `tsc` (7.1.2): `--build` builds references in parallel (`--builders`, `--checkers`) | keep TS 6 (`@typescript/typescript6`) beside it for typescript-eslint (peers `<6.1`) and template tools until they adopt 7.1's new API |
| Python | uv workspace: one `uv.lock`, members via `[tool.uv.workspace]`, internal deps `{ workspace = true }` | path dependencies when members need conflicting deps |
| Remote cache | Turborepo: Vercel or self-hosted with `signature: true`; Nx: Nx Cloud or self-hosted; Bazel: bazel-remote/BuildBuddy/EngFlow/NativeLink | none for tiny repos |
| CI | affected-only on PRs, full on main nightly; history deep enough for the base commit | full builds when the graph is small (< 5 min) |

## Rules
1. Dependencies between packages are declared, never implied: every import of an internal package appears in that package's manifest (`workspace:*`, `{ workspace = true }`, `deps = [...]`); undeclared imports make caching and affected detection lie.
2. A task's cache key covers all its inputs: source globs, config files, lockfile slice, tool versions and every env var that changes output (`env`/`globalEnv` in Turborepo, `inputs` in Nx, hermetic toolchains in Bazel). Missing input = stale artifact served to production.
3. Declare `outputs` for every cacheable task; a cache hit without outputs restores logs, not files.
4. Never cache tasks with side effects (deploy, publish, migrations, `dev`): `cache: false` / `"cache": false` / not a build action.
5. Apps depend on packages, packages never depend on apps, and no cycles. Enforce with Nx `@nx/enforce-module-boundaries`, Turborepo boundaries, Bazel `visibility`, or a lint rule.
6. One version of each third-party dependency across the repo by default (catalogs, single lockfile, Bazel single version per module); exceptions documented.
7. Developer machines may read the shared remote cache but should not write to it unless entries are signed or builds are hermetic; CI is the trusted writer.
8. Affected detection needs a correct base: PRs compare to the merge base with the target branch; main compares to the last green commit, not `HEAD~1`.
9. Keep the root `package.json`/`pyproject.toml` free of app dependencies: root holds tooling only.
10. Pin the build tool version in the repo (`packageManager`/`devEngines`, `.bazelversion`, `turbo` in root devDependencies) so CI, laptops and the cache agree.

**Expert moves.**
- Measure the "no-op build": run the full build twice; the second run must be > 95 % cache hits and finish in seconds. Anything else is an undeclared input (timestamps, absolute paths, env vars, generated files).
- Diff two task hashes to find the leaking input: `turbo run build --summarize` (compare `hashOfExternalDependencies`, `environmentVariables`, inputs), Nx `nx show target <proj>:build --inputs`, Bazel `--execution_log_compact_file` on two runs + `bazel aquery`.
- For type checking in large TS monorepos, cache per package and use Turborepo 2.10 `dependencyOutputs` hashing (dependents miss only when a package's emitted types change) or Nx `^{projectRoot}`/`json` inputs to avoid recompiling the world on internal edits.
- Split CI into "graph planning" (compute affected set, emit matrix) and "execution" (one job per shard), so 3 changed packages take 3 jobs, not 300.
- Do not adopt Bazel for a 20-package JS repo: the payoff appears with polyglot code, > ~500 targets, slow toolchains, or remote execution needs; budget a dedicated build team.

## Patterns
**pnpm 11/12 workspace with catalogs.**
```yaml
# pnpm-workspace.yaml
packages: ["apps/*", "packages/*"]
catalog:
  react: ^19.2.0
  typescript: ^7.1.2
allowBuilds:
  esbuild: true
  sharp: true
minimumReleaseAge: 1440
```
`packages/ui/package.json`: `"dependencies": { "react": "catalog:" }`; apps: `"@acme/ui": "workspace:*"`.

**turbo.json with complete inputs and outputs.**
```json
{
  "$schema": "https://turborepo.com/schema.json",
  "globalDependencies": [".env.example", "tsconfig.base.json"],
  "tasks": {
    "build": { "dependsOn": ["^build"], "outputs": ["dist/**", ".next/**", "!.next/cache/**"], "env": ["NEXT_PUBLIC_*", "API_URL"] },
    "typecheck": { "dependsOn": ["^build"], "outputs": [] },
    "test": { "dependsOn": ["^build"], "outputs": ["coverage/**"] },
    "deploy": { "dependsOn": ["build", "test"], "cache": false },
    "dev": { "cache": false, "persistent": true }
  }
}
```
CI: `turbo run build test typecheck --affected` (base from `TURBO_SCM_BASE` / the PR base).

**Nx affected in CI.** `npx nx affected -t lint test build --base=$BASE --head=$HEAD` with `nrwl/nx-set-shas` (last successful main run as base) and `fetch-depth: 0`.

**uv workspace.**
```toml
# pyproject.toml (root)
[tool.uv.workspace]
members = ["packages/*", "services/*"]
[tool.uv.sources]
acme-core = { workspace = true }
```
CI: `uv sync --locked --all-packages` (fails if `uv.lock` is out of date) and `uv run --package billing pytest`.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Cache hit, but app ships old code | missing input (env var, generated file, config outside package) | add to `env`/`inputs`/`globalDependencies`; compare task hashes |
| Cache hit restores nothing | no `outputs` declared | declare outputs; rerun |
| Every PR rebuilds everything | root file in all hashes (root `package.json` edits, lockfile without pruning), or `globalDependencies` too broad | narrow global inputs; Turborepo hashes per-package lockfile slices |
| `--affected` runs nothing / everything in CI | shallow clone or wrong base | `fetch-depth: 0` (or enough depth), set base to merge-base / last green |
| Works locally, fails in CI with "Cannot find module @acme/x" | package imported but not declared; hoisting hid it locally | declare `workspace:*` dependency; pnpm strict isolation catches it |
| TS sees two copies of a type | duplicate dependency versions across packages | catalogs / single version; `pnpm why` |
| tsconfig hard errors after TS 7 upgrade | removed options (`baseUrl`, `moduleResolution: node10`, `target: es5`) and new defaults (`types: []`, `rootDir: ./`) | fix tsconfig; `paths` relative to the project |
| pnpm 11 ignores settings | settings still in `.npmrc` or `package.json#pnpm` | move them to `pnpm-workspace.yaml` |
| pnpm 12: `ERR_PNPM_UNRECOGNIZED_WORKSPACE_SETTINGS` or `--frozen-lockfile false` rejected | typo/unknown key now fatal; boolean flag form removed | fix the key (the error suggests one); `--no-frozen-lockfile` |
| After `nx migrate` to 24: `withNx`/`composePlugins` missing, affected set changed | config helpers and 35 executors removed; task-based affected default | inferred plugin tasks; keep `"affected": {"legacy": true}` until CI is adjusted |
| `corepack: not found` in CI on Node 26 | Node >= 25 no longer bundles Corepack | `npm i -g corepack` or install the pinned pnpm directly |
| New dependency "not found" for a day | `minimumReleaseAge` default (1 day) | wait, or `minimumReleaseAgeExclude` for that package with a reason |
| Bazel 9 build fails on load | `WORKSPACE` deps never migrated | `MODULE.bazel` with `bazel_dep`; `bazel mod tidy`; module extensions |
| Remote cache poisoned | untrusted writers (laptops, fork PRs) | CI-only write, signatures, separate caches per trust level |

## Security
- Remote caches are code distribution: an attacker who can write an entry can ship it into your build. CI-only writes, signed artifacts (Turborepo `signature: true` + `TURBO_REMOTE_CACHE_SIGNATURE_KEY`), no writes from fork PRs, separate read-only tokens for developers.
- pnpm 11+ supply-chain defaults (minimum release age, exotic subdependencies blocked, build scripts only via `allowBuilds`) are worth keeping: review every `allowBuilds: true`.
- Bazel `http_archive`/`git_override` without `integrity`/`sha256` or a fixed commit is a supply-chain hole and breaks hermeticity.
- Workspace boundaries are not security boundaries: a malicious package in one member can read the whole repo during install.

## Performance
- Task graph: `dependsOn: ["^build"]` only where needed; typecheck and lint often need dependency types, not full builds (emit declarations only).
- Turborepo local cache eviction (`cacheMaxAge`, `cacheMaxSize`, 2.10), developers on `--cache=local:rw,remote:r`; Nx 24 Ultracache and dynamic task packing; Bazel `--disk_cache` + remote cache, Build without the Bytes (`--remote_download_toplevel`) to avoid downloading intermediates.
- TS 7: `tsc --build` with `--builders` for parallel project builds; keep the reference graph shallow and wide.
- Prune Docker builds per app: `turbo prune <app> --docker` / `nx` with `pnpm deploy --filter <app>` so images do not copy the whole monorepo.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Graph sane | `turbo run build --dry=json` / `nx graph` / `bazel query 'somepath(//a, //b)'` | no cycles, apps not imported |
| No-op build | run full build twice; second with `--summarize` | > 95 % hits |
| Affected | `turbo run build --affected --dry` / `nx show projects --affected` | expected set only |
| Lockfiles | `pnpm install --frozen-lockfile`, `uv lock --check`, `bazel mod tidy` diff | no changes |
| Types | `tsc --build` (TS 7) | 0 errors |
| Bazel hermeticity | `bazel build //... --config=ci` twice with `--execution_log_compact_file` | identical action keys |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain monorepo-build-systems` | PASS/FAIL |

## Review checklist
- [ ] Every internal import declared; no cycles; apps never imported.
- [ ] Every cacheable task has inputs (incl. env) and outputs; side-effect tasks uncached.
- [ ] One version per third-party dependency (catalog/lock); exceptions documented.
- [ ] Remote cache written only by CI, signed or hermetic.
- [ ] CI affected base correct; history depth sufficient.
- [ ] Build tool and runtime versions pinned in the repo.
- [ ] TS config valid for TS 7 (no `baseUrl`, no `node10` resolution); references composite.
- [ ] No-op build is near 100 % cached.

## Go deeper
- `js-workspaces-turbo-nx.md`: open for pnpm 11/12 workspaces and catalogs, Nx 24 migration, internal package strategies, Turborepo task design, env handling, remote cache, boundaries, Nx inputs/targets/sandboxing, Turborepo vs Nx choice, Docker pruning.
- `bazel-buck2.md`: open for Bazel 9 with Bzlmod, BUILD hygiene, rules_js/rules_python/rules_go/rules_oci, toolchains and hermeticity, remote cache and execution, `.bazelrc` configs, Buck2 and Pants comparison, migration plan.
- `typescript-python-go-workspaces.md`: open for TS 7 project references and `--build` parallelism, `exports` and conditions for internal packages, uv workspaces, Go workspaces, Cargo workspaces, mixed-language repos.

## Sources
- pnpm 11 and 12 release notes, https://pnpm.io/blog/releases/11.0 , https://pnpm.io/blog/releases/12.0
- Turborepo 2.11 and 2.10, https://turborepo.dev/blog/2-11 , https://turborepo.dev/blog/2-10 ; `run` reference (`--cache`, `--affected`), https://turborepo.dev/docs/reference/run
- Nx 24 release, https://nx.dev/blog/nx-24-release
- Bazel 9.0, https://blog.bazel.build/2026/01/20/bazel-9.html
- TypeScript 7.0 and 7.1 RC, https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/ , https://devblogs.microsoft.com/typescript/announcing-typescript-7-1-rc/
- Node Corepack (not distributed from v25), https://nodejs.org/download/release/v25.8.0/docs/api/corepack.html
- uv workspaces, https://docs.astral.sh/uv/concepts/projects/workspaces
