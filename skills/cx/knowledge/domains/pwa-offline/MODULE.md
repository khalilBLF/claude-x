# PWA and offline-first web apps

> Load when: the web app must install, work offline or on bad networks, or receive web push: service workers (`sw.js`, `navigator.serviceWorker`), Workbox, Serwist (`@serwist/next`), `vite-plugin-pwa`, `manifest.webmanifest`, Cache Storage, IndexedDB (`idb`, Dexie), offline queues and sync, Background Sync, install prompts, iOS Home Screen web apps, storage quota and eviction, client-side push subscription. Skip when: extension service workers (`../browser-extensions/MODULE.md`), sending push from a server (`../messaging-notifications/push-notifications.md`), CRDT collaboration (`../realtime-networking/crdt-sync.md`), native wrappers (`../mobile/MODULE.md`). Verified: 2026-12-21.

## Inspect first
1. Registration and tooling: `grep -rnE "serviceWorker\.register|registerSW|workbox|serwist|VitePWA" src app public vite.config.* next.config.*`. Which file is the SW, which scope, who generates it.
2. Headers of the SW script: `curl -sI https://host/sw.js` -> 200, JavaScript MIME type, `Cache-Control: no-cache` (or `max-age=0`). A CDN caching `sw.js` for hours delays every fix.
3. What is cached: precache manifest size and entries; runtime routes and strategies; any route caching authenticated or per-user responses.
4. Update path: `skipWaiting`/`clientsClaim` use, an update prompt, behaviour of open tabs when a deploy removes old JS chunks.
5. Offline data: IndexedDB databases, schema versions, migrations, outbox tables, conflict policy; `navigator.storage.persist()` use.
6. Manifest: `id`, `start_url`, `scope`, `display`, icons 192/512 + maskable, screenshots; linked from every page.
7. Target devices: iOS share (Safari rules differ), Android, desktop. Real iOS testing is usually NOT_RUN in a sandbox: say so.
8. Chrome DevTools > Application (Manifest, Service workers, Storage) on a production build; dev servers often disable the SW.

## Defaults
| Choice | Default (verified 2026-12) | Deviate when |
|---|---|---|
| Vite apps | `vite-plugin-pwa` 2.0, `strategies: 'injectManifest'` once you need custom logic | tiny static site: `generateSW` |
| Next.js | Serwist 9.6 (`@serwist/next`) with your own `sw.ts` | only a manifest needed: Next `app/manifest.ts`, no SW |
| Other bundlers | Workbox 7.4 (`workbox-build` `injectManifest`) | < 100 lines of logic: hand-written SW |
| Navigations (SSR apps) | Network-first, 3 s timeout, navigation preload, offline fallback page | SPA: precached app shell + `NavigationRoute` |
| Hashed static assets | Precache (shell) or cache-first with expiration | - |
| API GETs | Network-first for user data; stale-while-revalidate for public, tolerant data | never cache responses carrying secrets |
| Writes offline | IndexedDB outbox, client ids (UUIDv7), replay with idempotency keys | true multi-user collaboration: CRDT/sync engine |
| IndexedDB access | `idb` 8 (thin promises) or Dexie 4.4 (queries, `liveQuery`) | relational queries offline: SQLite WASM on OPFS |
| Background retry | Replay on app start, `online`, `visibilitychange`; Background Sync where supported (Chromium) | - |
| Install | Chromium `beforeinstallprompt` + your button; iOS manual Add to Home Screen | - |

## Rules
1. Serve the SW from your origin at the widest path it must control, with `Cache-Control: no-cache`, and register it after `load`, because a cached SW script delays fixes and early registration competes with first paint.
2. Precache only the app shell and hashed build assets; everything else is runtime-cached with expiration (`maxEntries`, `maxAgeSeconds`), because first-visit downloads and quota are finite.
3. Never cache responses that depend on the user in a way that outlives the session: clear Cache Storage and IndexedDB on logout (`Clear-Site-Data: "cache", "storage"` where supported, plus explicit deletes), never cache non-GET requests.
4. Version and clean caches in `activate` (Workbox `cleanupOutdatedCaches`), because old precaches pile up per deploy.
5. Ship an update flow: the new SW waits, the page shows "new version, reload", then `skipWaiting` + reload on `controllerchange`. Blind `skipWaiting` swaps code under an open page and its lazy chunks 404.
6. Keep the previous deploy's hashed assets on the CDN for at least a few days, because open tabs and old SWs still request them.
7. Navigation responses offline must be a real page (fallback or shell) with status awareness; never serve a cached HTML that references assets no longer cached.
8. Do not `await` non-IndexedDB work (fetch, timers) inside an IndexedDB transaction: it auto-commits when the event loop idles, and later requests throw `TransactionInactiveError`.
9. Every schema change bumps the IndexedDB version and runs an ordered `upgrade` migration; never delete user data in an upgrade without exporting what has not synced.
10. Offline writes go to an outbox with a client-generated id and an idempotency key; the server dedupes; the conflict policy (last-writer-wins per field, version check with user resolution, or CRDT) is chosen per entity, not discovered in production.
11. `navigator.onLine === true` only means a network interface exists: detect real connectivity from request failures and a cheap heartbeat.
12. Request `navigator.storage.persist()` after the user shows intent (installed, saved offline data); handle `QuotaExceededError` on every write path; show storage use from `navigator.storage.estimate()`.
13. Background Sync and Periodic Background Sync are Chromium-only: the foreground replay path is the real one.
14. Set the manifest `id` once and never change it, because a changed identity installs a second app; `start_url` and `scope` must be inside the SW scope.
15. The fetch handler handles only routes you mean to own; let everything else go to the network untouched (auth redirects, SSE, uploads, third-party scripts).
16. Cache a network response only if `res.ok` (or `CacheableResponsePlugin({ statuses: [200] })`): otherwise a 404, 500 or captive-portal page is stored and served offline as the real file.
17. `Clear-Site-Data` is not Baseline (web-features lists full support only in Firefox): logout must also delete caches (`caches.keys()` + `caches.delete`) and IndexedDB explicitly.

**Expert moves.** (a) Navigation preload on network-first navigations: the request starts while the SW boots instead of after. (b) Cross-origin `no-cors` (opaque) responses count with heavy padding against quota in Chromium (several MB each): use CORS for cached third-party assets or do not cache them. (c) A kill switch: keep a tiny `sw.js` you can deploy that clears caches and calls `self.registration.unregister()`; test it before you need it. (d) Multi-tab: elect one tab to run sync with the Web Locks API (`navigator.locks.request('sync', ...)`), broadcast results with `BroadcastChannel`. (e) Version your API responses for offline caches (`/api/v3/...` or a schema version in IndexedDB) so an old shell never parses new shapes. (f) Budget the precache: measure the manifest bytes in CI and fail above the budget you set for the slowest target network. (g) On iOS, Safari tabs and Home Screen web apps keep separate storage: data saved in one is not in the other; tell users which one holds their offline data. (h) Test offline with the DevTools Offline toggle and with "Lie-fi" (throttled, high-latency) because timeouts, not offline, break most apps. (i) Module service workers (`register('/sw.js', { type: 'module' })`) are Baseline since 2026-01-13 (Firefox 147): ESM imports instead of `importScripts`. (j) The Static Routing API (`event.addRoutes()` in `install`, Serwist's experimental `requestRules`) lets matching requests skip SW startup: Chromium 123+ and Safari 27 only, so treat it as an optimisation, never as correctness.

## Patterns
**Update prompt (workbox-window).**
```ts
import { Workbox } from 'workbox-window';
if ('serviceWorker' in navigator) window.addEventListener('load', () => {
  const wb = new Workbox('/sw.js');
  wb.addEventListener('waiting', () => showToast('New version available', () => {
    wb.addEventListener('controlling', () => location.reload());
    wb.messageSkipWaiting();                                  // SW listens for SKIP_WAITING
  }));
  wb.register();
});
```

**Serwist / Workbox `sw.ts` routes.**
```ts
const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST, precacheOptions: { cleanupOutdatedCaches: true },
  skipWaiting: false, clientsClaim: true, navigationPreload: true,
  runtimeCaching: [
    { matcher: ({ request }) => request.mode === 'navigate',
      handler: new NetworkFirst({ cacheName: 'pages', networkTimeoutSeconds: 3 }) },
    { matcher: ({ url }) => url.pathname.startsWith('/api/public/'),
      handler: new StaleWhileRevalidate({ cacheName: 'public-api',
        plugins: [new ExpirationPlugin({ maxEntries: 100, maxAgeSeconds: 86_400 })] }) },
  ],
  fallbacks: { entries: [{ url: '/offline', matcher: ({ request }) => request.destination === 'document' }] },
});
serwist.addEventListeners();
```
Options match Serwist 9.5.7 type definitions; Workbox equivalents: `registerRoute`, `NetworkFirst`, `setCatchHandler`, `navigationPreload.enable()`.

**Outbox write (idb).**
```ts
const db = await openDB('app', 3, { upgrade(db, old) {
  if (old < 1) db.createObjectStore('notes', { keyPath: 'id' });
  if (old < 3) db.createObjectStore('outbox', { keyPath: 'opId' });
} });
export async function saveNote(n: Note) {
  const tx = db.transaction(['notes', 'outbox'], 'readwrite');        // one atomic local write
  await Promise.all([tx.objectStore('notes').put(n),
    tx.objectStore('outbox').put({ opId: crypto.randomUUID(), kind: 'note.put', body: n, at: Date.now() }), tx.done]);
  void flushOutbox();                                                 // fetch happens outside the transaction
}
```
`flushOutbox` sends each op with `Idempotency-Key: opId`, deletes it on 2xx/409-duplicate, backs off on network errors, and stops on 4xx validation errors to surface them.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Fix deployed, users still on old code for days | `sw.js` cached by CDN/browser; no update prompt | `no-cache` on `sw.js`; update flow; kill switch if broken |
| `ChunkLoadError` / blank screen after deploy | `skipWaiting` mid-session or old chunks deleted | Prompted update; keep old assets; reload on `controllerchange` |
| Logged-out user sees previous user's data offline | Personalized responses in Cache Storage/IDB | Clear on logout; do not cache per-user API in shared caches |
| Offline page shows instead of the real page on slow 3G | Network-first timeout too short or missing preload | Timeout ~3 s + navigation preload; measure |
| `QuotaExceededError` on iOS or with many images | Opaque responses padding, unbounded caches | CORS, `ExpirationPlugin`, `maxEntries` |
| Data gone on iPhone after a week | Safari 7-day cap on script-writable storage for sites used in the browser | Install to Home Screen; sync to server; `persist()` |
| `TransactionInactiveError` | Awaited `fetch` inside an IDB transaction | Read, close tx, fetch, new tx |
| Duplicate records after reconnect | Outbox replay without idempotency | Client op ids + server dedupe |
| Install button never appears | Manifest missing 192/512 icons, `display`, `start_url`; no engagement yet; already installed | Fix manifest; check DevTools Manifest panel |
| Two app icons after release | Manifest `id`/`start_url` changed | Fixed `id` |
| Auth redirect loop or broken SSE | SW intercepts everything | Route only what you own |
| Push works on Android, not iPhone | Not installed to Home Screen, or permission not from a tap | Install guidance; request in click handler |

## Security
- A service worker is a persistent proxy for your origin: an XSS that registers one survives reloads. Strict CSP (`worker-src 'self'`), no user-controlled script URLs, and a kill-switch deploy plan.
- Cache Storage and IndexedDB are readable by any script on the origin and by anyone with the device: no tokens, secrets or card data there; minimise personal data and clear on logout.
- Do not cache responses with `Set-Cookie` or `Cache-Control: private/no-store` in the SW; respect `Vary`.
- Validate outbox payloads on the server like any request: an offline client can forge them.
- Push subscriptions belong to a user: bind them server-side to the session and delete on logout (`../messaging-notifications/MODULE.md`).

## Performance
- SW startup adds latency to every intercepted request on cold start; navigation preload removes it from navigations, and leaving unneeded routes unintercepted removes it from the rest.
- Cache-first for hashed assets makes repeat visits fast; measure with field LCP split by "SW controlled" vs not.
- IndexedDB: batch writes in one transaction, read with indexes and `getAll(range, count)`, keep large blobs out of hot stores; Dexie bulk methods for thousands of rows.

## Verify
| Check | Command / tool | Verdict |
|---|---|---|
| SW headers | `curl -sI <host>/sw.js` -> 200, JS MIME, `no-cache` | PASS/FAIL |
| Offline navigation | Playwright: load, `context.setOffline(true)`, reload, assert offline UI or cached page | PASS/FAIL |
| Update flow | Playwright: deploy v1, open tab, serve v2, assert prompt, accept, page on v2 without chunk errors | PASS/FAIL |
| Outbox | offline write -> reload -> online -> exactly one server record (count via mocked API) | PASS/FAIL |
| IDB migrations | `fake-indexeddb` test opening each old version then current | PASS/FAIL |
| Installability | Chrome DevTools Manifest panel (Lighthouse 12+ no longer has a PWA category) | manual or NOT_RUN |
| iOS standalone | real device: install, offline, push | usually NOT_RUN(unavailable): say so |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain pwa-offline` | leads to review |
Service workers need `localhost` or HTTPS and a production build; with no browser in the sandbox report NOT_RUN(unavailable) and still run unit tests.

## Review checklist
- [ ] `sw.js` served `no-cache`, registered after load, scope correct.
- [ ] Precache limited to shell + hashed assets; runtime caches have expiration.
- [ ] No per-user or secret responses cached; caches and IDB cleared on logout.
- [ ] Update prompt exists; old assets stay available; kill switch ready.
- [ ] Offline fallback page; navigation preload on network-first.
- [ ] IndexedDB versioned with tested migrations; no awaits on non-IDB work inside transactions.
- [ ] Outbox with client ids + idempotency; conflict policy written down.
- [ ] Manifest with stable `id`, icons 192/512 + maskable, correct `start_url`/`scope`.
- [ ] iOS limits handled (manual install, storage cap, push only installed).

## Go deeper
- `service-worker-caching.md`: open for lifecycle and update strategies, strategy per request type, Workbox/Serwist/vite-plugin-pwa setup, navigation preload, opaque and range responses, kill switch, debugging stuck workers.
- `offline-data-and-sync.md`: open for IndexedDB design and migrations, transaction pitfalls, outbox and idempotent replay, conflict resolution, sync engines, quota and eviction, multi-tab coordination, SQLite WASM on OPFS.
- `install-push-and-ios.md`: open for manifest fields, install criteria and install UX, iOS/iPadOS 2026 limits, Home Screen push and Declarative Web Push, badging, share target, platform capability matrix.

## Sources
- https://web.dev/articles/install-criteria
- https://webkit.org/blog/14403/updates-to-storage-policy/
- https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/
- https://webkit.org/?p=16535
- https://webkit.org/?p=16993
- https://github.com/GoogleChrome/workbox/releases
- https://github.com/vite-pwa/vite-plugin-pwa/releases
- Versions re-read 2026-12-21 (workbox 7.4.1, serwist 9.6.0 / 10.0.0-preview.14, vite-plugin-pwa 2.0.0, idb 8.0.4, dexie 4.4.7): https://registry.npmjs.org/ ; Serwist options: https://cdn.jsdelivr.net/npm/serwist@9.5.7/dist/Serwist.d.ts
