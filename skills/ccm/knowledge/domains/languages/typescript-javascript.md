# TypeScript and JavaScript card (verified 2026-12-18)
> Read when: writing or reviewing TypeScript/JavaScript: `tsconfig.json`, TS 7 migration, Node/Bun/Deno, ESM/CJS, bundling.

## Versions and toolchain
| Item | State (verified 2026-12) | Note |
|---|---|---|
| TypeScript | 7.1.2 latest (2026-12-17); 7.0 GA 2026-07-08 | Go-native compiler, still invoked as `tsc` from the `typescript` package |
| TS 6 | `@typescript/typescript6` 6.0.2, binary `tsc6` | bridge release; keep it for tools that need the old JS API |
| Node | 26 LTS "Lithium" (26.15.1); 24 LTS (24.24); 22 LTS (22.24); 20 EOL (Mar 2026) | 27 is Alpha; from 27 one major/year in April, LTS in October |
| Bun / Deno | 1.4.5 / 2.9.9 (npm dist) | use only when the repo already does |
| pnpm | 12.30 | respect `packageManager` field + corepack |
| ESLint / typescript-eslint | 10.17 / 8.76 (peer `typescript <6.1`) | typed linting needs the TS 6 alias |
| Prettier / Biome / Vitest / Zod | 3.10 / 2.6 / 5.1 / 4.6 | |

## TS 7 migration (do it in this order)
1. Upgrade to TS 6 first; fix every deprecation without `ignoreDeprecations`, turn on `stableTypeOrdering`. Clean on 6 means same result on 7.
2. Then `npm i -D typescript@7`. Removed (hard errors): `target: es5`, `downlevelIteration`, `moduleResolution: node`/`node10`/`classic`, `module: amd|umd|system|none`, `baseUrl`, `esModuleInterop: false`, `allowSyntheticDefaultImports: false`, `asserts` on imports (use `with`), `module Foo {}` namespace keyword.
3. New defaults: `strict: true`, `module: esnext`, target = latest stable ES, `noUncheckedSideEffectImports: true`, `types: []` (add `"types": ["node"]` or globals vanish), `rootDir: "./"` (set `rootDir: "src"` explicitly or `dist/src/...` appears).
4. 7.0 has no programmatic API: typescript-eslint, Vue/Svelte/Astro/Angular template checkers stay on TS 6 (npm alias). 7.1 ships a new API (`typescript/sync`, `typescript/async`, `typescript/ast`) and content mappers for SFC formats; check each tool's support before dropping TS 6.
5. Passing file paths to `tsc` in a folder with `tsconfig.json` now errors; add `--ignoreConfig` or use the project.

Recommended `tsconfig` core for a Node service in 2026:
```json
{ "compilerOptions": {
  "module": "nodenext", "target": "es2024", "strict": true,
  "noUncheckedIndexedAccess": true, "exactOptionalPropertyTypes": true,
  "verbatimModuleSyntax": true, "erasableSyntaxOnly": true,
  "rootDir": "src", "outDir": "dist", "types": ["node"],
  "skipLibCheck": true } }
```
Bundled frontends: `"module": "esnext", "moduleResolution": "bundler", "noEmit": true`.

## Idioms that matter
- Discriminated unions + exhaustive `switch` with a `never` check; model states, not booleans.
- `unknown` at boundaries, narrowed by a schema (`z.parse`, valibot); infer types from the schema (`z.infer`) so they never drift.
- `satisfies` to check object literals without widening; `as const` for literal tuples.
- Branded types for ids and money (`type Dzd = number & { __brand: 'DZD' }`) where mix-ups are costly.
- `using`/`await using` (explicit resource management) for handles where the runtime supports it; otherwise `try/finally`.
- Prefer `Map`/`Set` over objects as dictionaries for user keys.
- `structuredClone` over JSON round-trips; `Intl.*` for every user-visible number/date (see `../arabic-rtl-i18n/MODULE.md`).

## Node runtime facts (verified on Node 22.24 locally, same or newer behavior on 24/26)
- `.ts` files run directly (type stripping on by default). Only erasable syntax: `enum`, `namespace` with values and constructor parameter properties fail. Set `erasableSyntaxOnly` so `tsc` catches them.
- `require()` of an ES module works if the graph has no top-level `await`; otherwise `ERR_REQUIRE_ASYNC_MODULE`.
- Built in: `fetch`, `WebSocket` client, `node --test`, `--watch`, `--env-file=.env`, `import.meta.dirname`/`filename`, permission model (`--permission`).
- Unhandled rejections crash the process (default `throw` mode): attach handlers or `await` everything.

## ESM/CJS traps
| Symptom | Cause | Fix |
|---|---|---|
| `Cannot use import statement outside a module` | `.js` file in a package without `"type": "module"` | set `"type": "module"` or rename `.mjs` |
| `ERR_MODULE_NOT_FOUND` for `./x` | ESM needs file extensions | write `./x.js` in TS source with `nodenext` |
| `__dirname is not defined` | ESM | `import.meta.dirname` |
| Two copies of a singleton (dual package hazard) | package ships CJS and ESM, both loaded | depend on one entry; library authors: ESM-only or wrapper pattern |
| `exports` blocks a deep import | package `exports` map | import a public subpath; never patch `node_modules` |
| JSON import fails | missing import attribute | `import data from './x.json' with { type: 'json' }` |
| Types resolve but runtime fails | `moduleResolution: bundler` used for a Node app | use `nodenext` for code Node runs unbundled |

## Top traps
- `forEach` with an async callback does not wait; use `for...of` + `await` or `Promise.all` with a concurrency limit (p-limit or a small pool).
- `Promise.all` rejects fast but the other promises keep running; pass an `AbortSignal` to cancel them.
- `JSON.stringify` drops `undefined`, turns `NaN` to `null`, throws on `BigInt`; Dates become strings and do not come back as Dates.
- Floating money: `0.1 + 0.2`; use integer minor units.
- `Array.prototype.sort` without comparator sorts as strings; Arabic text needs `Intl.Collator('ar').compare`.
- `new Date('2026-12-18')` is UTC midnight; `new Date('2026-12-18T10:00')` is local. Use ISO with offset or Temporal where available (check runtime support before using `Temporal`).
- String length counts UTF-16 units; emoji/combining marks break `slice`. Use `Intl.Segmenter` for grapheme-safe truncation.
- React/Next specifics (hydration, effects, server actions): `../frontend/MODULE.md`.

## Commands
| Purpose | Command |
|---|---|
| Install exactly | `npm ci` · `pnpm install --frozen-lockfile` · `bun install --frozen-lockfile` |
| Types | `npx tsc --noEmit` (or `-b` for project references) |
| Lint | `npx eslint .` (flat config `eslint.config.js`) or `npx biome check .` |
| Format check | `npx prettier --check .` or `npx biome format .` |
| Test | `npx vitest run` · `node --test` |
| Audit | `npm audit --omit=dev` · `pnpm audit` |
| Profile | `node --cpu-prof app.js`, open `.cpuprofile` in DevTools; `--heap-prof` for memory |

## Packaging and publishing
- Apps: build to `dist/`, run with the pinned Node (`engines` + `.nvmrc`), `NODE_ENV=production`, `npm ci --omit=dev` in the image.
- Libraries: ESM-first with an `exports` map (`types` condition first), `files` allow-list, `npm publish --provenance` from CI. Check the output with `npx publint` and `npx @arethetypeswrong/cli --pack` (check versions).
- Never commit `.env`; client bundles get only public vars (`NEXT_PUBLIC_*`, `VITE_*`).

## Sources
- https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/ (defaults, removals, no API in 7.0)
- https://devblogs.microsoft.com/typescript/announcing-typescript-7-1-rc/ (new API, content mappers)
- https://nodejs.org/about/releases/ and https://nodejs.org/en/blog/announcements/evolving-the-nodejs-release-schedule
- npm registry `latest` tags for typescript, typescript-eslint, eslint, pnpm, bun, deno (read 2026-12-18)
