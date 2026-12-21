# Exports maps, ESM/CJS and typings

> Read when: designing or fixing `package.json` `exports`, choosing ESM-only vs dual, `ERR_REQUIRE_ESM`, `ERR_PACKAGE_PATH_NOT_EXPORTED`, TypeScript cannot find types for a published package, publishing a CLI with `bin`, or deciding on JSR. Verified: 2026-12-19.

## 1. Decide the format first
| Situation (December 2026) | Ship | Why |
|---|---|---|
| New library, supports Node 22/24/26 (20 is EOL since 2026-04-30) | ESM-only | `require(esm)` is unflagged since 20.19.0/22.12.0 and stable; CJS consumers can `require()` it |
| Library with top-level `await` in its graph | ESM-only, document `await import()` for CJS | `require(esm)` cannot load async graphs |
| Must support Node < 20.19 or tools that only read CJS (old Jest configs, some Electron/CommonJS hosts) | Dual, CJS as a thin wrapper over ESM or two full builds | accept the hazard, test both |
| Stateful library (registries, caches, `instanceof`, React context) shipped dual | CJS wrapper re-exporting from the ESM build, never two independent builds | two builds = two module instances when both paths load |
| Browser-only library | ESM-only | bundlers prefer `import`/`module` |
| Deno/Bun-first TS library | JSR (publishes TS source, generates types and npm compatibility) plus npm if Node users matter | |

ESM-only checklist: `"type": "module"`, no `main` needed (keep it for old tooling only if harmless), `exports` points at `.js` ESM, `engines.node` set to `"^20.19.0 || >=22.12.0"` (or your real floor), types for every entry.

## 2. `exports` shapes that work
ESM-only, one entry plus a subpath:
```json
{
  "type": "module",
  "exports": {
    ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" },
    "./testing": { "types": "./dist/testing.d.ts", "default": "./dist/testing.js" },
    "./package.json": "./package.json"
  },
  "files": ["dist"],
  "sideEffects": false
}
```
Dual with two declaration flavours (needed because a `.d.ts` beside ESM is read as ESM types):
```json
{
  "type": "module",
  "exports": {
    ".": {
      "import": { "types": "./dist/index.d.ts", "default": "./dist/index.js" },
      "require": { "types": "./dist/index.d.cts", "default": "./dist/index.cjs" }
    }
  },
  "main": "./dist/index.cjs",
  "types": "./dist/index.d.cts"
}
```
Rules that decide correctness:
- Conditions are matched in object order, first match wins: `types` first, `default` last. A `types` after `import` is never seen by TypeScript under `node16`/`nodenext`/`bundler`.
- File extension decides the module system, not the folder: inside `"type": "module"` a CJS build must be `.cjs` (or live under a folder with its own `package.json` `{"type": "commonjs"}`, the tshy layout). The declaration extension must mirror it: `.d.cts` for `.cjs`, `.d.mts` for `.mjs`.
- `exports` seals the package: deep imports (`pkg/dist/x.js`) break. Add `"./package.json": "./package.json"` because tools read it. Pattern exports (`"./icons/*": "./dist/icons/*.js"`) are fine; each pattern also needs a types pattern.
- Do not mix `exports` sugar (`"exports": "./index.js"`) with conditions at the same level.
- `module` field and `browser` field: bundler-only legacy hints; harmless, but `exports` wins where supported. Use the `browser` condition inside `exports` for browser-specific files.
- `"node"`, `"worker"`, `"react-server"`, `"development"`/`"production"` are community conditions: put the most specific first, `default` last.
- `imports` (`"#internal/*"`) gives private aliases without leaking paths; TypeScript resolves them under `node16`/`bundler`.

## 3. TypeScript consumers
- Test against both `moduleResolution: "node16"` (or `nodenext`) and `"bundler"`; `node10` ("node") ignores `exports` entirely and needs `typesVersions` if you still support it.
- `@arethetypeswrong/cli`: run `attw --pack .` in CI; typical findings: "Masquerading as ESM/CJS" (wrong declaration extension), "Resolution failed" (missing `types` branch), "Internal resolution error" (relative imports in `.d.ts` without extensions under ESM).
- Emitting ESM with `tsc`: relative imports need `.js` extensions in source (`import x from './x.js'`) or `rewriteRelativeImportExtensions` (TS 5.7+) when writing `.ts` extensions.
- Declaration maps (`declarationMap`) plus shipped `src/` give "go to definition" into real source: ship them only if you ship `src/`.
- `isolatedDeclarations` (TS 5.5+) lets fast tools emit `.d.ts` without a full type check; it forces explicit return types on exports, which is good API hygiene for libraries anyway.
- Peer-typed libraries (`@types/react`): list the types package as an optional peer, never as a dependency (two copies of global types).

## 4. Builds
| Tool | Use for | Watch out |
|---|---|---|
| `tsc` | pure TS libs, ESM-only | no bundling, emits one format per run |
| tshy | dual ESM/CJS from one `tsc` setup, writes `exports` for you | owns `exports`; nested `package.json` per format |
| tsdown / tsup | bundling, multiple formats, `.d.ts` bundling | bundled `.d.ts` can drop declarations: check with `attw` |
| unbuild, pkgroll | config-light dual builds | verify output extensions |
Keep `target` at the lowest runtime you support; do not down-level to ES5 for Node libraries.

## 5. CLIs and binaries
- `bin` points at a file with `#!/usr/bin/env node` and an executable bit set by npm at install; on Windows npm creates `.cmd` shims.
- Keep CLI runtime dependencies small: every user installs them globally or via `npx`.
- Native binaries: one optional dependency per platform (`@scope/tool-linux-x64` with `os`/`cpu` fields) plus a JS launcher that resolves the right one; no `postinstall` download (not run by default on npm 12 or pnpm 10+, and scary to auditors).
- Python CLIs: `[project.scripts]`; recommend `uv tool install` / `pipx` in the README.

## 6. Python and Rust shape notes
- Python: `src/` layout; `requires-python` is a real floor resolvers respect (raising it is breaking for users on old Pythons, they will silently get your older release); include `py.typed` for typed packages (PEP 561); PEP 639: `license = "Apache-2.0"` plus `license-files = ["LICENSE"]`, and drop the license classifiers.
- Rust: features are additive and part of the API (removing one is breaking); `rust-version` declares MSRV; `[package.metadata.docs.rs]` `all-features = true` so docs show feature-gated items; keep `include` tight (crates.io has a 10 MB default limit on crate size).

## 7. Symptom → first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| `ERR_PACKAGE_PATH_NOT_EXPORTED` | is the subpath in `exports`? | does the consumer deep-import `dist/`? | `./package.json` exported? |
| `ERR_REQUIRE_ESM` | consumer Node < 20.19/22.12? | `--no-require-module` set? | TLA in the graph (`ERR_REQUIRE_ASYNC_MODULE`) |
| `SyntaxError: Cannot use import statement outside a module` | `.js` file with ESM syntax under `type: commonjs` | missing `"type": "module"` | Jest/ts-node transform config |
| `exports is not defined in ES module scope` | CJS emitted as `.js` under `type: module` | nested `package.json` missing | bundler `format` vs extension |
| TS: types `any` or not found | `types` first? | `.d.cts` for require branch? | consumer `moduleResolution` |
| Works in Vite, fails in Node | `browser`/`module`-only entry | missing `default` condition | CSS or JSON imports without import attributes |
