# Frontend engineering

> Load when: building or fixing web UI (React/Next, Vue/Nuxt, Svelte/Kit, Angular, Astro); `*.tsx|*.vue|*.svelte|*.astro`, `next.config.*`, `vite.config.*`, `nuxt.config.*`, `angular.json`, Tailwind, forms, hydration errors, Web Vitals. Skip when: API-only work (`../backend/MODULE.md`), visual design only (`../../../design/DESIGN.md`), native mobile. Verified: 2026-12-21.

## Inspect first
- `node "${CLAUDE_SKILL_DIR}/kit/stack.mjs"`: installed framework, React, TypeScript, Tailwind versions. Installed version beats memory; read `node_modules/<pkg>/package.json` when in doubt.
- `package.json` scripts and lockfile: package manager, `--webpack` flags (Next).
- Framework config: `next.config.*` (cacheComponents, reactCompiler, images), `vite.config.*` (SvelteKit 3 config lives here now), `nuxt.config.ts`, `angular.json`, `astro.config.*`.
- Router shape: `app/` vs `pages/` (Next), `src/routes` (SvelteKit), `app/pages` (Nuxt 4 srcDir is `app/`). Find where data is loaded and where `"use client"` boundaries sit: `grep -rl '"use client"' src app`.
- Styling system: Tailwind 4 has no `tailwind.config.js` by default; look for `@import "tailwindcss"` and `@theme` in the global CSS. Do not add a second styling or state system.
- Bundled docs (`node_modules/next/dist/docs/`, `AGENTS.md`); existing test setup.

## Defaults
Versions: npm `latest` read 2026-12-21.
| Choice | Default | Deviate when |
|---|---|---|
| React app with SSR/SEO | Next.js 16.5 App Router, React 19.3 | SPA behind login with no SEO: Vite 8 + React |
| Bundler (Next) | Turbopack. Next 17 (early 2027) removes webpack | Custom webpack plugin with no Turbopack loader: stay on Next 16 LTS (supported to late 2028) |
| Vue | Nuxt 4.7, Vue 3.5 (3.6 is RC) | Embedded widget: plain Vue + Vite |
| Svelte | SvelteKit 3.5 + Svelte 5.63 runes | Existing Kit 2 app: migrate deliberately (`frameworks.md`) |
| Angular | Angular 22: signals, OnPush default, Signal Forms stable | Large legacy NgModule app: migrate in steps |
| Content site | Astro 7.5, islands only where interactive | App-like interactivity on most pages: Next/Nuxt/Kit |
| CSS | Tailwind 4.3, CSS-first `@theme` tokens | Existing CSS modules/vanilla-extract codebase: keep it |
| Server state (client) | Framework data loading first; TanStack Query 5.108 for client-fetched data | Real-time: subscriptions + cache updates |
| Client state | Local state; URL for shareable state; Context/signals for cross-tree; Zustand-class store only when measured need | |
| Forms | Native `<form>` + server action / route action, schema shared with server (Zod 4.6) | Complex dynamic forms: react-hook-form 7.94, same schema |
| TypeScript | The version the scaffold pins. npm `latest` is 7.1 (native compiler); Angular 22 and SvelteKit 3 require TS 6 | Upgrade TS only as its own change |
| Node | 26 LTS (26.15) or 24 LTS | Platform pins another |

## Rules
1. Keep data reads on the server (Server Components, `load`, `useAsyncData`, Astro frontmatter); ship only the interactive leaf as client code. Every `"use client"` file and everything it imports lands in the bundle.
2. Pass only serializable, minimal props across the server/client boundary: pick fields, never a DB row, class instance or secret-bearing object.
3. Treat every Server Action / Server Function / remote function / form action as a public HTTP endpoint: authenticate, authorize the object, and validate input inside it. Hidden buttons are not access control.
4. Never put secrets or paid-API keys in client-exposed env (`NEXT_PUBLIC_*`, `VITE_*`, `PUBLIC_*`, `NUXT_PUBLIC_*`): inlined at build. Only a literal `process.env.NEXT_PUBLIC_X` is inlined; `process.env[k]`, `const env = process.env`, `schema.parse(process.env)` are `undefined` in the browser. Mark server-only modules (`import 'server-only'`, `*.server.ts`, `server/`).
5. Server output must be deterministic for hydration: no `Date.now()`, `Math.random()`, locale/timezone formatting or `window` reads during SSR render. Use `useId`, pass the server time as data, or defer to client (`use(browser())` in React 19.3).
6. Every async UI has loading, empty, error and success states plus a pending state that blocks double submit; keep user input after an error.
7. Validate on the server with the schema the client uses; client validation is UX only.
8. Mutations must invalidate what they change (`revalidateTag/updateTag`, `refreshAll` in Kit 3, `refreshNuxtData`, `queryClient.invalidateQueries`). A stale list after a successful save is a bug.
9. `<button>` acts, `<a href>` navigates, every input has a `<label>`; ARIA only fills gaps (`../accessibility-a11y/MODULE.md`).
10. Images: `width`/`height` (or aspect-ratio), real `sizes`, lazy below the fold; the LCP image is never lazy and gets `fetchpriority="high"` (one or two images per page at most). Next 16 deprecated `priority`: use `loading="eager"` + `fetchPriority="high"`, or `preload` when the image is not in the initial HTML; `images.qualities` now defaults to `[75]`.
11. RTL/Arabic: `<html lang="ar" dir="rtl">` from the server; logical CSS only; `rtl.mjs`. Depth: `../arabic-rtl-i18n/MODULE.md`.
12. Stay on the latest patch of your line: Next.js ships monthly security releases; the RSC unauthenticated RCE (Dec 2025) was fixed in React 19.0.1/19.1.2/19.2.1.
13. Do not add `useMemo`/`useCallback`/`memo` by reflex. With React Compiler 1.0 enabled they are mostly redundant; without it, add only after a profiler shows the rerender cost.

**Expert moves**:
- Choose render mode per route first (cached shell, streamed dynamic holes, client island); `"use client"` is an architecture decision, not an error fix.
- Start every independent fetch before awaiting any; one waterfall costs more than any micro-optimisation.
- Design pending, optimistic, rollback and error states of each mutation before its UI; keep the user's input on failure.
- Ship for the deploy after this one: keep old hashed assets, `no-cache` HTML, `deploymentId`/reload-once on chunk failure (`production-skew-and-errors.md`).
- Reach for `<dialog>`, popover, anchor positioning and View Transitions before a library (`platform-and-inp.md`).
- Judge by field p75 per route and release (LCP <= 2.5 s, INP <= 200 ms, CLS <= 0.1), not one Lighthouse run.
- Diagnose a slow LCP by subpart before touching code: TTFB ~40%, resource load delay <10%, load duration ~40%, render delay <10% (`platform-and-inp.md`).
- Authenticate and rate-limit every Server Action that calls a paid API (LLM, SMS, email): without that it is a public cost endpoint.

## Patterns
**Server data, client island (React/Next)**: page renders `<Suspense fallback={<Skeleton/>}><Orders/></Suspense>`; `Orders` awaits `db.order.findMany({ select: { id: true, total: true } })` and passes plain objects to `<OrderTable>`, `"use client"` only if it needs state or handlers.

**Form with server validation and pending state (React 19)**
```tsx
"use client";
const [state, action, pending] = useActionState(saveProduct, { errors: {} });
return (
  <form action={action}>
    <input name="name" aria-invalid={!!state.errors.name} aria-describedby="name-err" />
    <p id="name-err" role="alert">{state.errors.name}</p>
    <button disabled={pending}>{pending ? "Saving..." : "Save"}</button>
  </form>
);
```
`saveProduct` (`'use server'`): `auth()` -> `schema.safeParse(Object.fromEntries(fd))` -> authorize -> write -> `updateTag('products')` -> return `{ errors }`.

**Recent API changes (old -> new)**
- React: `forwardRef` -> `ref` as a prop; `<Ctx.Provider>` -> `<Ctx value>`; `useFormState` -> `useActionState`; manual mounted flag -> `use(browser())` (19.3); `ViewTransition` and Fragment refs stable in 19.3; `useEffectEvent`, `<Activity>` (19.2).
- Next 16: `middleware.ts` -> `proxy.ts`; `params`/`searchParams`/`cookies()`/`headers()` are async; `'use cache'` + `cacheLife`/`cacheTag` with cacheComponents; 16.5 adds `'use cache: remote'` cross-deployment reuse and `next build --analyze`. Details: `../../stacks/nextjs.md`, `react-next.md`.
- Tailwind 4 (`@import "tailwindcss"`, `@theme`, renamed utilities, Safari 16.4+): `../css-design-systems/MODULE.md`. Zod 4 API changes: `../forms-validation/MODULE.md`.

**Race-safe client fetch**: query keys hold every input (`['orders', tenantId, page]`, depth: `../state-management/MODULE.md`); hand-written effects abort or ignore outdated responses.

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| "Hydration failed" / text mismatch | Date/locale/random in render, `<div>` in `<p>`, `<a>` in `<a>`, extension attributes | Deterministic SSR; fix nesting; `suppressHydrationWarning` on one element only (`<html>` for theme) |
| Next build fails offline: font fetch | `next/font/google` downloads at build | Self-host (`geist`, `next/font/local`) |
| Route "blocking" error / dev overlay about uncached data | Request-time data outside `<Suspense>` with cacheComponents on | Wrap in Suspense or `'use cache'` the function |
| Saved data not shown after mutation | Missing revalidate/invalidate, or cached `fetch`/`'use cache'` without tag | Tag the read, revalidate the tag in the action |
| Secret visible in browser bundle | `NEXT_PUBLIC_`/`VITE_` prefix, or server module imported by client file | Move to server-only module; `import 'server-only'`; rotate the key |
| "Functions cannot be passed to Client Components" / null-prototype objects | Passing class instances, functions, or driver rows across boundary | Map to plain objects `{...r}` or select fields |
| SvelteKit 3 build errors on `$lib`, `$app/stores`, `svelte.config.js` | Kit 3 moved config to `vite.config`, `$lib`->`#lib`, removed `$app/stores` | Follow the official Kit 3 migration; see `frameworks.md` |
| Astro 7 build fails on markup that worked in 6 | Rust compiler rejects unclosed tags and invalid nesting | Fix HTML; whitespace changes: `compressHTML: true` or `{" "}` |
| Infinite render / effect loop | Dependency recreated each render; setState in effect | Derive in render; logic in handlers |
| Double submit creates two orders | No pending lock, no idempotency key | Disable while pending + server idempotency key (`../api-design/MODULE.md`) |
| Layout broken only in Arabic | Physical `left/right/ml/mr`, icons not mirrored, number/date formatting | Logical utilities, `dir` on `<html>`, `Intl` with `ar-DZ`; `rtl.mjs` |
| ChunkLoadError / "Failed to find Server Action" after deploy | Version skew; per-build action key across instances | `production-skew-and-errors.md` |
| Public env var `undefined` in the browser, fine on server | Dynamic lookup (`process.env[k]`, `parse(process.env)`), or set after build | Literal `process.env.NEXT_PUBLIC_X` per var; runtime config from server as props |
| Back button reloads the page and loses state | bfcache blocked: `unload` handler, `Cache-Control: no-store`, open connection | `pagehide` not `unload`; `no-cache` for non-sensitive HTML; DevTools Back-forward Cache test |

## Security
- XSS: never render untrusted HTML (`dangerouslySetInnerHTML`, `v-html`, `{@html}`, `innerHTML`) without a sanitizer (DOMPurify-class) on the server side of trust. React 19.3 passes Trusted Types objects through, so `require-trusted-types-for 'script'` CSP is now usable.
- CSP with nonces for inline scripts (Next: nonce via `proxy.ts`; Django/Kit have built-ins). Avoid `unsafe-inline` scripts.
- Server Actions/remote functions: auth + object authorization + schema validation in each; rate-limit sensitive and paid ones (LLM calls); never trust hidden inputs for price, role, tenant, or user id.
- Tokens: prefer `HttpOnly; Secure; SameSite=Lax` cookies over `localStorage`. CSRF: framework origin checks (Kit 3 CSRF always on; configure `csrf.trustedOrigins`, never disable).
- Open redirects: validate `next=`/`returnTo` against an allowlist of relative paths. `postMessage`: check `event.origin`.
- Image optimizers decode untrusted images: restrict `remotePatterns` (Next 16.5: experimental `imgOptSafeMode`). General: `../security/MODULE.md`.

## Performance
Measure first: `smoke.mjs --browser --audit` for lab; field data (CrUX, `web-vitals` 6 attribution build, soft navigations where supported) for truth. Bundle: `bundle.mjs` vs committed baseline; Next `next build --analyze`.
Levers in order: (1) less client JS (server components, drop heavy deps, lazy rare widgets); (2) LCP by subpart: TTFB (cache/stream the shell), load delay (LCP resource in initial HTML, `fetchpriority`), load duration (AVIF/WebP, real `sizes`, subset self-hosted fonts: Arabic fonts are large), render delay (render-blocking CSS/JS, client-rendered hero); (3) kill waterfalls; (4) INP: break long tasks, `startTransition`; (5) CLS: reserve media space; (6) virtualize past a few hundred rows; (7) keep pages bfcache-eligible (instant back/forward). Test with mobile throttling.

## Verify
| Check | Command | Verdict mapping |
|---|---|---|
| Types, lint, tests, build | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` | PASS / FAIL; build NOT_RUN(unavailable) when offline fonts/network block it |
| Routes render, no runtime/hydration errors | `node .../kit/smoke.mjs --browser` | FAIL on console/hydration errors, blank page, phone overflow |
| User flows | `node .../kit/flow.mjs --matrix` (phone+desktop x light+dark) | PASS / FAIL; NOT_RUN(unavailable) without browser |
| A11y + perf budgets | `smoke.mjs --browser --audit --strict`; `ud-axe.mjs` (design scripts) | axe is a subset, never a conformance claim |
| Bundle budget | `node .../kit/bundle.mjs --build` | FAIL on >10% gzip growth vs baseline; NOT_RUN(empty) with no baseline |
| Visual regression | `node .../kit/visual.mjs` | NOT_RUN(empty) until a human-approved baseline exists |
| RTL | `node .../kit/rtl.mjs` | FAIL on physical properties in RTL projects |
No browser in the sandbox: try `npx playwright install chromium`; else NOT_RUN(unavailable), still run gate + component tests. Never claim Safari/iOS behavior unrun.

## Review checklist
- [ ] New `"use client"`/client component is a leaf; no server-only import leaks into it.
- [ ] Every action checks auth + ownership, validates with the shared schema, rate-limits paid calls; no secret in public env.
- [ ] Loading/empty/error/pending states; double submit blocked; mutations invalidate; deterministic SSR.
- [ ] Labels, announced errors, managed focus; LCP image eager + `fetchpriority`; logical CSS, `dir`/`lang`, `Intl`.
- [ ] Bundle delta checked for new deps; framework at latest patch; deploy keeps old assets.

## Go deeper
- `react-next.md`: open for React 19 / Next 16 depth: caching model, Server Action security, hydration debugging, streaming, Compiler, RSC CVEs.
- `frameworks.md`: open for Vue/Nuxt 4, Svelte 5/SvelteKit 3, Angular 22, Astro 7 specifics and migration traps.
- `platform-and-inp.md`: open for dialog/popover/anchor UI, 2026 Baseline status, slow LCP by subpart, poor INP, bfcache.
- `production-skew-and-errors.md`: open for post-deploy chunk/Server Action errors, multi-instance Next, streaming behind proxies, error boundaries, source maps, release health.
- `../../stacks/nextjs.md` (scaffold, fonts, tests); `../../../design/DESIGN.md` (visual craft).
- Sibling domains: `state-management`, `css-design-systems`, `accessibility-a11y`, `pwa-offline`, `arabic-rtl-i18n`, `testing`.

## Sources
- React blog (19.3, 19.2, Compiler 1.0, RSC advisories): https://react.dev/blog ; Next.js blog (16.5, security releases): https://nextjs.org/blog
- Next.js docs: https://nextjs.org/docs/app/guides/environment-variables ; https://nextjs.org/docs/app/api-reference/components/image
- web.dev: https://web.dev/articles/optimize-lcp ; https://web.dev/articles/bfcache
- Framework migration guides: cited in `frameworks.md`
- Versions read 2026-12-21: https://registry.npmjs.org/ , https://nodejs.org/dist/index.json
