# Vue/Nuxt, Svelte/SvelteKit, Angular, Astro: specifics and migration traps

> Read when: the project is not React/Next, or one of these is upgraded across a major. Versions read from npm on 2026-12-21: vue 3.5.48 (3.6 at RC), nuxt 4.7.1, svelte 5.63.0, @sveltejs/kit 3.5.3, @angular/core 22.3.4, astro 7.5.2, vite 8.4.5.

## Vue 3.5 / Nuxt 4
- Composition API with `<script setup lang="ts">`; `defineProps`/`defineEmits`/`defineModel`. Reactive props destructure is supported in 3.5 (destructured props stay reactive inside `<script setup>`); do not pass a destructured prop into a `watch` directly, use a getter `() => prop`.
- `ref` for primitives and replaced objects; `shallowRef` for large data you replace wholesale; `computed` for derived values; never mutate props.
- Nuxt 4 layout: `srcDir` is `app/` (pages, components, composables under `app/`); `server/`, `public/`, `layers/`, `modules/` stay at root. A Nuxt 3 tree moved blindly breaks auto-imports.
- Data: `useFetch`/`useAsyncData` (SSR-safe, deduped, payload transferred to client). In Nuxt 4 `data` is a `shallowRef` (nested mutation does not trigger updates; pass `deep: true` or replace the object); `data`/`error` default to `undefined`, not `null`; calls with the same key share state, so the same key with different `transform`/`pick`/`default` is a bug. `getCachedData` now runs on every fetch with a `cause`.
- Never call `$fetch` directly in setup for SSR data: it runs twice (server and client). Use it in event handlers and server routes.
- Server routes: `server/api/*.ts` with `defineEventHandler`; validate with `readValidatedBody(event, schema.parse)`; secrets in `runtimeConfig` (non-public keys), public ones under `runtimeConfig.public`.
- State shared across components: `useState('key', () => init)` (SSR-safe) or Pinia. Module-level `ref` in a composable leaks state between SSR requests.

## Svelte 5 / SvelteKit 3
- Runes: `let x = $state(0)`, `const d = $derived(x * 2)`, `$effect(() => ...)` (side effects only, never to derive state), `let { a, b = 1 } = $props()`, `$bindable()` for two-way props. Event attributes are plain props: `onclick={fn}` (not `on:click`). Snippets `{#snippet}`/`{@render}` replace slots.
- Shared reactive state: `.svelte.ts` modules exporting `$state` objects (export an object and mutate its fields; reassigning an exported `let` does not propagate).
- SvelteKit 3 breaking changes that cost hours (from the official migration guide):
  - Minimums: Node 22.17, TypeScript 6, Svelte 5.57.1, Vite 8.0.12, `@sveltejs/vite-plugin-svelte` 7.
  - `svelte.config.js` is gone: config moves into `sveltekit({...})` in `vite.config.js`.
  - `$lib` -> `#lib` (declared in `package.json` `imports`, extensions required); `$app/environment` -> `$app/env`; `$app/stores` removed (use `$app/state`, no `$` prefix); `$env/*` deprecated for `$app/env/private|public`; `base`/`assets`/`resolveRoute` removed from `$app/paths`.
  - Navigation: `invalidateAll` deprecated for `refreshAll`; `goto` options renamed (`replaceState` -> `replace`, `keepFocus`/`noScroll` -> `reset: false`); `goto` rejects unknown routes; `page.url` readonly.
  - Errors: `error(status, message)` message must be a string (extra fields in a third argument); `handleError` receives all errors and validation errors (`kind: 'validation'`); external `redirect` needs `external`.
  - Security: CSRF always on (configure `csrf.trustedOrigins`; the check runs only in production builds, so test cross-origin forms against `vite preview`, not dev); cross-origin mutating requests without Content-Type rejected; cookie `path` defaults to `/`.
  - Server-only: every file with a `server` filename segment or inside a `server/` directory. Param matchers in one `src/params.ts` via `defineParams`.
  - Remote functions remain experimental (`experimental.remoteFunctions` + `compilerOptions.experimental.async`).
  - adapter-node: only GET/HEAD serve static files; adapter-vercel: `edge` runtime removed.
- Data: `+page.server.ts` `load` for secrets/DB; `+page.ts` universal `load` runs on both sides (no secrets). Form actions in `+page.server.ts` with `use:enhance` for progressive enhancement; return `fail(400, {...})` for validation errors.

## Angular 22
- Standalone components, signals (`signal`, `computed`, `effect`, `input()`, `output()`, `model()`), control flow blocks (`@if`, `@for` with required `track`, `@defer`).
- v22: `OnPush` is the default change detection (migration adds `Eager` to components without a strategy); Signal Forms are stable; `resource()`, `rxResource()`, `httpResource()` are stable. Node 22+ required (Node 20 dropped), TypeScript 6 required.
- Zoneless: check `provideZonelessChangeDetection` / the app config of the installed version before assuming zone.js triggers change detection; code that mutates state outside signals and relies on zone ticks will not re-render under OnPush/zoneless.
- `@for` needs a stable `track item.id`; tracking `$index` on reorderable lists breaks DOM reuse and focus.
- SSR/hydration: `provideClientHydration()`; browser-only code behind `afterNextRender` or `isPlatformBrowser`.
- HTTP: `HttpClient` with interceptors for auth; `httpResource` for signal-based reads.

## Astro 7
- Islands: components are static HTML unless given a `client:*` directive (`client:load`, `client:idle`, `client:visible`, `client:only="react"`). Default to no directive.
- v7 breaking changes: Vite 8; Rust compiler rejects unclosed non-void tags and invalid nesting (no auto-fix); `compressHTML` default `'jsx'` can remove spaces between inline elements (use `{" "}` or `compressHTML: true`); Lightning CSS may drop vendor prefixes (set `vite.build.cssTarget`); markdown uses Satteri by default instead of remark/rehype (port plugins or wrap with `unified()`); `@astrojs/db` removed; `src/fetch.ts` is now a reserved routing file.
- Content collections with schema validation for Markdown/MDX; images via `astro:assets` `<Image>`.
- On-demand routes need an adapter; static by default.

## Cross-framework traps
- SSR request isolation: module-level mutable state is shared by all users on the server. Keep per-request state in the framework's request context/store.
- Universal loaders run in the browser too: anything they import ships to the client.
- Vite env: only `VITE_*` (or framework public prefix) is exposed, at build time; changing it needs a rebuild.
- RTL: all four frameworks need `dir`/`lang` set on `<html>` from the server; use logical CSS; run `rtl.mjs`.

## Sources
- SvelteKit 3 migration guide: https://svelte.dev/docs/kit/migrating-to-sveltekit-3
- Astro v7 upgrade guide: https://docs.astro.build/en/guides/upgrade-to/v7/
- Nuxt upgrade guide: https://nuxt.com/docs/getting-started/upgrade
- What is new in Angular 22.0 (Ninja Squad): https://blog.ninja-squad.com/2026/06/03/what-is-new-angular-22.0
- npm registry dist-tags (read 2026-12-18): https://registry.npmjs.org/
