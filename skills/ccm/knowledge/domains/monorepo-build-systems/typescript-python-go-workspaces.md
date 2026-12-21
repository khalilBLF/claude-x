# TypeScript references, uv, Go and Cargo workspaces

> Read when: wiring TypeScript project references or upgrading a monorepo to TypeScript 7, designing `exports` for internal packages, setting up uv workspaces for Python, Go workspaces (`go.work`), Cargo workspaces, or a mixed-language repo. Verified: 2026-12-19 (TypeScript 7.0, uv docs).

## 1. TypeScript 7 in a monorepo
TS 7.0 (GA 2026-07-08) is the native compiler, installed as `typescript` and run as `tsc`.
- `tsc --build` builds referenced projects in parallel: `--builders <n>` (experimental) sets concurrent project builders, `--checkers <n>` (experimental, default 4) sets type-checker workers; they multiply (4 x 4 = up to 16 checkers), so cap them on CI runners with few cores. `--singleThreaded` for debugging. Parallelism is still bounded by the reference graph: wide and shallow beats deep chains.
- New defaults that break old configs: `strict: true`, `module: esnext`, `target` = latest stable ES, `noUncheckedSideEffectImports: true`, `rootDir: ./` (projects whose tsconfig sits outside `src` must set it), `types: []` (list `@types` packages you rely on, e.g. `["node"]`, or `["*"]` for the old behavior).
- Removed (hard errors): `baseUrl`, `moduleResolution: node`/`node10`/`classic`, `module: amd|umd|systemjs|none`, `target: es5`, `downlevelIteration`, `esModuleInterop: false`, `allowSyntheticDefaultImports: false`, `alwaysStrict: false`.
- No compiler API in 7.0; 7.1 (7.1.2 on npm, Dec 2026) ships a new one (`typescript/sync`, `typescript/async`, `typescript/ast`; `typescript/wasm` experimental), but consumers must port to it: typescript-eslint 8.76 still peers `typescript >=4.8.4 <6.1.0`, so keep TS 6 via `@typescript/typescript6` (6.0.2, `tsc6`) side by side for typed linting and Vue/Svelte/Astro/MDX/Angular template tooling until each tool announces 7.x support. 7.1 also tightens distributive type-parameter checks and regenerates DOM `lib.d.ts`: budget a fix-up pass when moving 7.0 -> 7.1.
Upgrade order: move to TS 6 first and fix deprecations, then switch the `typescript` dependency to 7, keep `@typescript/typescript6` for lint/type-aware tools, measure `tsc --build` time with different `--builders`.

## 2. Project references done right
```jsonc
// tsconfig.base.json
{ "compilerOptions": { "composite": true, "declaration": true, "declarationMap": true,
    "module": "nodenext", "moduleResolution": "nodenext", "strict": true, "skipLibCheck": true } }
// packages/ui/tsconfig.json
{ "extends": "../../tsconfig.base.json",
  "compilerOptions": { "rootDir": "src", "outDir": "dist", "types": [] },
  "include": ["src"],
  "references": [{ "path": "../tokens" }] }
// tsconfig.json (root, solution file)
{ "files": [], "references": [{ "path": "packages/ui" }, { "path": "apps/web" }] }
```
- Every referenced project is `composite` (needs `declaration`, explicit `include`/`files`).
- References mirror package dependencies: if `ui` depends on `tokens` in `package.json`, it references it. Keep them in sync with a script or Nx's TypeScript sync generator (`nx sync`).
- `declarationMap: true` lets "go to definition" land in source, not `.d.ts`.
- Apps built by bundlers can use `noEmit` and still be type-checked in the `--build` graph via references to libraries.
- Use `moduleResolution: bundler` for app code consumed by bundlers, `nodenext` for packages that run in Node or are published.

## 3. `exports` for internal packages
```json
{
  "name": "@acme/ui",
  "type": "module",
  "exports": {
    ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" },
    "./button": { "types": "./dist/button.d.ts", "default": "./dist/button.js" },
    "./package.json": "./package.json"
  },
  "sideEffects": ["*.css"]
}
```
- `types` condition first. Subpath exports for heavy entry points so apps do not import the world.
- Source-consumed variant: add a custom condition (`"@acme/source": "./src/index.ts"`) and set `customConditions: ["@acme/source"]` in app tsconfigs and the bundler's resolve conditions.
- With `exports`, deep imports (`@acme/ui/src/x`) fail by design: that is the point.

## 4. Python: uv workspaces
- Root `pyproject.toml` has `[tool.uv.workspace] members = [...]` (globs; each member needs its own `pyproject.toml`), optional `exclude`. The root is a member too.
- Internal dependencies: list the package in `dependencies` and add `[tool.uv.sources] pkg = { workspace = true }` (editable install). Root-level `tool.uv.sources` apply to all members unless a member overrides.
- One `uv.lock` for the whole workspace and one `requires-python` (the intersection of all members): a member needing an older Python forces the whole workspace down. Members with conflicting dependency versions do not belong in one workspace: use path dependencies or separate projects.
- Commands: `uv sync` (root by default), `uv sync --package billing`, `uv run --package billing pytest`, `uv sync --all-packages` to install every member, `uv lock --check` in CI, `--locked` (error if the lock is stale) vs `--frozen` (use the lock without checking).
- Python does not isolate dependencies: a member can import another member's dependencies without declaring them; catch it with `deptry` or import-linter contracts.
- Docker: `uv sync --locked --no-dev --package api` in a builder stage, copy the venv.

## 5. Go workspaces
- `go.work` lists local modules (`go work use ./svc/billing ./pkg/auth`) for development across modules without `replace` directives.
- Do not commit `go.work` for libraries consumed elsewhere (it hides version mismatches); for an application monorepo that builds together, committing it is a deliberate choice: CI must then also build each module alone (`GOWORK=off go build ./...`) to prove `go.mod` files are complete.
- One module for the whole repo is the simplest option when everything releases together; many modules only when parts version independently.
- Toolchain: `go` and `toolchain` lines in `go.mod` pin the compiler (auto-download with `GOTOOLCHAIN=auto`).

## 6. Cargo workspaces
- Root `Cargo.toml` with `[workspace] members` and `resolver = "3"` (edition 2024); shared versions via `[workspace.dependencies]` and members use `dep = { workspace = true }`; shared lints via `[workspace.lints]`.
- One `Cargo.lock` and one `target/` dir: CI caches `target/` keyed on the lock + toolchain (`Swatinem/rust-cache`), or use `sccache`.
- `cargo build -p crate`, `cargo test --workspace`, `cargo hack` for feature combinations; `cargo-semver-checks` before publishing members.

## 7. Mixed-language repos without Bazel
- One task runner at the top (Turborepo/Nx via `package.json` scripts, `just`, `mise` tasks, or Moon) calling native tools per language; each language keeps its own lockfile and cache.
- Affected detection per language: path-based mapping (directory -> project) plus explicit cross-language edges (an OpenAPI or protobuf schema change triggers both server and client projects).
- Generated code (protobuf, OpenAPI clients) is produced by one task with declared inputs (schema files) and outputs, consumed as a workspace package.
- When cross-language edges and build times dominate, that is the signal to evaluate Bazel/Buck2/Pants (`bazel-buck2.md`).
