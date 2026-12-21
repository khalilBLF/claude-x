# Production frontends: version skew, chunk failures, multi-instance Next, error capture

> Read when: users see "ChunkLoadError", "Failed to fetch dynamically imported module", "Failed to find Server Action" or blank screens right after a deploy; self-hosting Next.js on more than one instance (Docker, Kubernetes, Render, behind a load balancer); streaming/Suspense does not stream in production; setting up error tracking, source maps or release health for a web app. Verified: 2026-12-19 (Next.js self-hosting and `deploymentId` docs updated 2026-12-03; Vite build guide).

## 1. Version skew: the bug class nobody tests locally
A tab opened before a deploy keeps running the old JavaScript. After the deploy it asks for things that no longer exist:
| What the old tab requests | What breaks | Stack |
|---|---|---|
| A lazy chunk `/assets/Page-3f2a.js` deleted by the new deploy | `Failed to fetch dynamically imported module`, `ChunkLoadError`, blank route | Every bundler with code splitting |
| A Server Action / Server Function by its build-specific id | "Failed to find Server Action", form silently does nothing | Next.js App Router |
| An RSC payload or prefetch built by the old server | Broken client navigation, odd hydration errors | Next.js |
| An API field the new backend renamed | Runtime `undefined` errors | Any SPA (contract rule: `../api-design/MODULE.md`) |

Fixes in order of leverage:
1. **Never delete the previous release's hashed assets at deploy time.** Upload new hashed files next to the old ones (bucket/CDN), purge only after the longest realistic session (days, not minutes). Next.js notes that with immutable assets shared across deployments there is no asset skew at all.
2. **HTML is never long-cached**: `Cache-Control: no-cache` on HTML documents (Vite's guide says this explicitly), `public, max-age=31536000, immutable` only on content-hashed files. A CDN that caches `index.html` for an hour serves old chunk names for an hour.
3. **Recover once, then stop.** Vite emits `vite:preloadError` when a dynamic import fails; reload the page, but guard against a reload loop:
```ts
window.addEventListener('vite:preloadError', (e) => {
  const k = 'reloaded-at'; const last = Number(sessionStorage.getItem(k) || 0);
  if (Date.now() - last < 10_000) return;      // already tried: let the error boundary show
  sessionStorage.setItem(k, String(Date.now())); e.preventDefault(); location.reload();
});
```
   For `React.lazy` without Vite, catch the import rejection in an error boundary whose fallback offers "A new version is available, reload".
4. **Next.js `deploymentId`** (or `NEXT_DEPLOYMENT_ID`, which wins when non-empty): assets get `?dpl=<id>`, navigations send `x-deployment-id`, and on mismatch the client does a hard navigation instead of a client-side one. Next does not route on `?dpl=`: without deployment-aware routing at the host or CDN, a mid-rollout user reloads instead of erroring, which is acceptable but loses `useState`. Since 16.2 the build id is constant when `deploymentId` is set. Use the git SHA or release id, identical on every instance of one deployment.
5. **Service workers** precaching old shells make skew last for days: see `../pwa-offline/MODULE.md` (update flow, `skipWaiting` traps).
6. **Keep unsaved input across the forced reload**: drafts in `sessionStorage`/URL for long forms, because the recovery path is a reload.

## 2. Self-hosting Next.js on more than one instance
A single `next start` with a persistent disk works out of the box. Two or more instances, or ephemeral containers, need all of this (Next.js self-hosting guide):
| Concern | Default behaviour | Required setting |
|---|---|---|
| Server Function closure encryption | Random key per build: instance B cannot decrypt what A encrypted -> "Failed to find Server Action" | Same `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` at build for every instance: base64 of 16, 24 or 32 bytes; keep it in the secret store |
| Skew between instances mid-rollout | None | `deploymentId` per deployment (section 1) |
| ISR / route cache | Memory (50 MB default) + local disk, per pod: pods disagree | `cacheHandler` to a shared store (Redis/S3) and `cacheMaxMemorySize: 0` |
| `'use cache'` entries | Per instance | `'use cache: remote'` + `cacheHandlers` to external storage |
| `revalidateTag()` | Invalidates only the instance that ran it | Implement `refreshTags()` in the handler, keep the tag index in the shared store |
| Rebuild per environment | Different build ids per image | `generateBuildId` from the git SHA, or promote one image through environments |
| Runtime config | `NEXT_PUBLIC_*` is inlined at build: one image cannot serve two environments | Read server env at request time (`await connection()` then `process.env.X`) and pass to the client as props |

A shared cache handler must bound size (TTL/eviction), serialize `Buffer` and `Map` values (plain `JSON.stringify` loses them and you get `segmentData.get is not a function` on navigation), and survive store timeouts by degrading to a miss.

**Streaming through proxies**: nginx buffers by default, so Suspense boundaries arrive all at once and PPR loses its fast shell. Send `X-Accel-Buffering: no` (Next `headers()`), and check every hop: load balancers and Lambda integrations may buffer. Test with `curl -N` and watch chunks arrive.

**Shutdown**: `after()` callbacks run during the drain; give the platform a 10-30 s drain after SIGTERM. Work that must finish goes to a real job queue (`../backend/MODULE.md`).

**Images**: `next/image` optimizes at runtime with sharp; on glibc Linux, follow sharp's memory-allocator advice or memory climbs. Restrict `images.remotePatterns` (an open optimizer is an SSRF and CPU sink).

## 3. Error capture that is worth reading
- **Boundaries where recovery makes sense**: one per route segment (`error.tsx` in Next, route `+error.svelte` in Kit, `<NuxtErrorBoundary>`), plus a root/global one. A single top-level boundary turns any widget failure into a blank app.
- **React 19 root hooks**: `createRoot`/`hydrateRoot` accept `onUncaughtError`, `onCaughtError` (errors a boundary handled) and `onRecoverableError` (hydration mismatches React recovered from). Report all three; hydration mismatches show up only in the last.
- **Tag every event with the release** (the same id as `deploymentId`/git SHA) and the route. Then "error rate by release" answers "did this deploy break it" in one query and catches skew errors spiking right after a deploy.
- **Source maps**: generate them, upload them to the error tracker in CI, do not serve them publicly. Vite: `build.sourcemap: 'hidden'` (maps emitted, no `sourceMappingURL` comment). Next: browser maps are off by default (`productionBrowserSourceMaps`); upload server and client maps through the tracker's build plugin.
- **Noise filters, applied deliberately**: `Script error.` with no stack means a cross-origin script without `crossorigin="anonymous"` + CORS on that script: fix the tag, do not just drop the event. Drop frames from `chrome-extension://`/`moz-extension://`. "ResizeObserver loop completed with undelivered notifications" is benign. Never filter by message substrings broad enough to hide real errors.
- **User-visible state**: a caught error shows what failed and what the user can do (retry, reload, go back), and keeps their input.
- **Privacy**: scrub request bodies, form values, tokens and query strings before sending (`../privacy-compliance/MODULE.md`); session replay masks inputs by default.

## 4. Release health in the field
Lab scores do not see real devices. Send Web Vitals from the field (`web-vitals`, the attribution build for INP/LCP culprits, see `platform-and-inp.md`) with the release id and route as dimensions. Compare p75 of the new release against the previous one over the same hours before calling a rollout done. Watch three numbers after each deploy: JS error rate per session, chunk/preload failures, Server Action failures.

## 5. Symptom -> first three checks
| Symptom | Check first |
|---|---|
| Spike of chunk-load errors right after deploy | Old hashed assets deleted? HTML cached by CDN? `vite:preloadError`/boundary reload present? |
| "Failed to find Server Action" only in production | More than one instance without a shared `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`? Tab older than the deploy? `deploymentId` set? |
| Pages differ between refreshes after a CMS publish | Per-pod cache: `cacheHandler` shared? `refreshTags` implemented? `cacheMaxMemorySize: 0`? |
| Suspense fallbacks never stream, whole page arrives late | Proxy buffering (`X-Accel-Buffering`), LB buffering, compression middleware buffering |
| Error tracker full of minified frames | Maps uploaded for this release? Release id matches? Maps generated as `hidden`? |
| Errors with no stack, message "Script error." | Third-party/CDN script missing `crossorigin` and CORS headers |
| Container memory grows with image traffic | sharp on glibc allocator; unbounded `remotePatterns`; optimizer cache TTL |

## Sources
- Next.js self-hosting guide (version skew, encryption key, cache handlers, streaming, `after`): https://nextjs.org/docs/app/guides/self-hosting
- Next.js `deploymentId`: https://nextjs.org/docs/app/api-reference/config/next-config-js/deploymentId
- Vite build guide, load error handling (`vite:preloadError`, HTML `no-cache`): https://vite.dev/guide/build
- React `createRoot` options: https://react.dev/reference/react-dom/client/createRoot
