# Service worker caching and updates

> Read when: writing or changing a service worker, choosing a caching strategy per request type, configuring Workbox, Serwist or vite-plugin-pwa, shipping updates without breaking open tabs, debugging a worker that will not update or serves stale content, or removing a service worker safely. Verified: 2026-12-19 (Workbox 7.4.1, Serwist 9.6.0, vite-plugin-pwa 2.0.0 on npm).

## 1. Lifecycle in one table
| Phase | What happens | Your code |
|---|---|---|
| register | browser fetches the script (bypasses HTTP cache for the main script by default: `updateViaCache: 'imports'`) | `navigator.serviceWorker.register('/sw.js', { scope: '/' })` after `load` |
| install | runs once per new byte-different script | precache the shell; fail = the worker is discarded |
| waiting | new worker waits while any tab is controlled by the old one | show "update available" |
| activate | old worker gone; clean old caches; optionally `clients.claim()` | `cleanupOutdatedCaches`, enable navigation preload |
| fetch | intercept requests in scope | route only what you own |
Update checks happen on navigation and on functional events, and at least every 24 hours; `registration.update()` forces one (call it on `visibilitychange` for long-lived tabs). A script is "new" only if its bytes change: imported scripts (`importScripts`) and the precache manifest revision are part of that comparison in Workbox builds.

## 2. Update strategies
| Strategy | How | Use when |
|---|---|---|
| Prompted (recommended) | new worker waits; UI offers reload; on accept `postMessage({type:'SKIP_WAITING'})`, then reload on `controllerchange` | apps with lazy-loaded chunks, forms, editors |
| Silent on next visit | no `skipWaiting`; new worker activates when all tabs close | content sites where staleness of a session is fine |
| Immediate | `skipWaiting()` + `clients.claim()` in the worker | only when assets are not code-split or old assets stay available; still reload the page |
| Emergency | kill-switch worker (section 7) | broken worker in production |
Rule: the page and the worker must agree on asset versions. Either keep old hashed assets online for days, or reload the page whenever control changes.

## 3. Strategy per request type
| Request | Strategy | Expiration / notes |
|---|---|---|
| App shell HTML (SPA) | precache `index.html` + `NavigationRoute` with denylist (`/api/`, `/auth/`, files) | revision from build |
| Server-rendered navigations | NetworkFirst, `networkTimeoutSeconds: 3`, navigation preload, fallback `/offline` | cache only pages that are public or per-device acceptable |
| Hashed JS/CSS/fonts | precache (shell) or CacheFirst | `maxEntries` ~100, 30-365 days (immutable names) |
| Images from your CDN | CacheFirst with `ExpirationPlugin` | `maxEntries` 60-200, 30 days, `purgeOnQuotaError: true` |
| Public API (catalog, articles) | StaleWhileRevalidate | 1 day; versioned paths |
| User API (orders, profile) | NetworkFirst only if offline reading is required, cache keyed per user, cleared on logout; otherwise NetworkOnly | short |
| POST/PUT/DELETE | NetworkOnly; offline -> app-level outbox (or Workbox `BackgroundSyncPlugin` as an extra) | never cached |
| Video/audio | do not cache by default; if offline media is a feature, cache full files explicitly and serve Range requests with `RangeRequestsPlugin` | large quota |
| Third-party scripts/analytics | not intercepted | opaque responses waste quota |
| SSE, WebSocket upgrade, uploads, auth callbacks | not intercepted | - |

## 4. Tool setup notes
**vite-plugin-pwa 2.0.**
- `VitePWA({ strategies: 'injectManifest', srcDir: 'src', filename: 'sw.ts', registerType: 'prompt', manifest: {...}, injectManifest: { globPatterns: ['**/*.{js,css,html,svg,woff2}'] } })`.
- Client: `import { registerSW } from 'virtual:pwa-register'` with `onNeedRefresh` / `onOfflineReady`; framework helpers (`virtual:pwa-register/react|vue|svelte`).
- 1.3 added Vite 8 peer support and an `onNeedReload` client callback; 2.0 allows `@vite-pwa/assets-generator` 2 (generate icons and splash assets from one source image). Read the README's breaking-change note before upgrading from 1.x.
- `devOptions.enabled: true` only while debugging; test the real behaviour on `vite build && vite preview`.

**Serwist (Next.js).**
- `withSerwist({ swSrc: 'app/sw.ts', swDest: 'public/sw.js', disable: process.env.NODE_ENV === 'development' })(nextConfig)`.
- `sw.ts` builds `new Serwist({...})` with `self.__SW_MANIFEST`; Serwist's `defaultCache` gives a Next-aware runtime caching list to start from, then remove entries that cache per-user data.
- App Router RSC requests (`RSC: 1` header / `_rsc` param) are navigation-like data: do not serve them from a cache built for HTML.
- Serwist 10 is in preview on npm (2026-12): stay on 9.x for production unless you need it.

**Workbox 7.4 (any bundler).**
- `workbox-build` `injectManifest({ swSrc, swDest, globDirectory: 'dist', globPatterns, maximumFileSizeToCacheInBytes })`; runtime routing with `workbox-routing`, `workbox-strategies`, `workbox-expiration`, `workbox-cacheable-response` (`statuses: [0, 200]` only when you accept opaque responses).
- Recent 7.x releases are dependency and security maintenance; the API is stable.

## 5. Navigation preload and timeouts
- Enable in `activate`: `self.registration.navigationPreload.enable()`; use `event.preloadResponse` in the navigation handler (Workbox/Serwist strategies do this when enabled). It lets the network request start in parallel with worker boot.
- NetworkFirst timeout: 3 s is a sane default for HTML; below 2 s you serve stale/offline pages on ordinary 3G; above 5 s users stare at white.
- For streaming SSR, a NetworkFirst that waits for the whole response loses streaming; prefer letting navigations pass through untouched and only adding an offline fallback via a catch handler.

## 6. Opaque responses, ranges and quota
- Cross-origin requests without CORS produce opaque responses (status 0). Chromium pads each in quota accounting by several MB, so caching a few dozen third-party images can exhaust quota. Use CORS-enabled CDNs (`crossorigin` attribute on the img element) or skip caching them.
- Media elements send `Range` requests; a cached full response must be sliced (`RangeRequestsPlugin`) or playback fails offline, especially in Safari.
- `purgeOnQuotaError: true` on expendable caches so one cache does not block writes to important data.

## 7. Removing or killing a service worker
Deploy this at the same URL when a worker is broken:
```js
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) await caches.delete(k);
  await self.registration.unregister();
  for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url);
})()));
```
- Keep it ready in the repo and test it in staging; deleting `sw.js` (404) also unregisters eventually, but only when the browser next checks, and caches remain.
- Server-side reset: `Clear-Site-Data: "cache", "storage"` on a logout or reset endpoint (check support on target browsers; Safari support has lagged).

## 8. Debugging a stuck worker
1. DevTools > Application > Service workers: which version is active, which waiting; "Update on reload" only for development.
2. `curl -sI /sw.js`: caching headers, status, content type; CDN purge if cached.
3. Is the script byte-identical between deploys (no revision change)? Then no update is detected.
4. `chrome://serviceworker-internals` (Chromium) to inspect and stop workers; Safari Web Inspector can inspect workers including in Home Screen web apps (Safari 26).
5. Unhandled promise in `install` = install fails silently; log and check the console of the worker context.
6. Requests that should bypass the worker: check the route matcher order; first match wins.

## 9. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Old UI persists | `sw.js` cache headers | waiting worker never activated | precache revision unchanged |
| Random 404 on JS after deploy | old chunks deleted on CDN | immediate `skipWaiting` | HTML cached longer than JS |
| Offline shows browser dino | no navigation route or fallback | fallback not precached | scope smaller than the page path |
| Video does not play offline | Range requests not handled | file only partially cached | opaque cross-origin media |
| Quota errors | opaque responses | caches without expiration | large IndexedDB blobs |

## Sources
- https://github.com/GoogleChrome/workbox/releases
- https://github.com/vite-pwa/vite-plugin-pwa/releases
- https://webkit.org/?p=16993
- npm registry (workbox-window 7.4.1, serwist 9.6.0 with 10.0.0-preview tag, vite-plugin-pwa 2.0.0), read 2026-12-19: https://registry.npmjs.org/
