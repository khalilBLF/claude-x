# URL state and server/client boundaries

> Read when: putting filters, tabs, search or pagination in the URL; deciding what a Server Component, a Server Action, a loader or a client cache owns; keeping framework caches and client caches coherent; syncing state across tabs; logout, account or tenant switching. Verified: 2026-12-19 (nuqs 2.10.3, Next.js 16.5.3, TanStack Router 1.171.0 on npm).

## 1. What belongs in the URL
| Put in the URL | Keep out of the URL |
|---|---|
| Filters, sort, search term, page/cursor, selected tab, open item id, date range, map viewport | Secrets, tokens, personal data (logged by proxies, analytics, Referer) |
| Anything a user would bookmark, share, or expect Back to restore | Large blobs (> ~2 KB of query string): store server-side and put an id in the URL |
| State that should survive reload without storage | Transient UI (hover, unsaved draft text, modal animation phase) |
Test: "If I paste this URL to a colleague, should they see the same screen?" Yes -> URL.

## 2. URL state in practice
- Parse and validate on read: URL params are user input. Parsers with defaults (`parseAsInteger.withDefault(1)`, `parseAsStringLiteral(['asc','desc'])`, Zod/Standard Schema) so a bad `?page=abc` renders page 1, not a crash.
- nuqs 2 defaults (verified on its docs): `shallow: true` (client only; set `shallow: false` to re-run Server Components/loaders), `history: 'replace'`, URL writes throttled at 50 ms (120 ms in Safari) while the React state updates instantly, `clearOnDefault: true`, `scroll: false`.
- Typing: `limitUrlUpdates: debounce(300)` for search boxes that trigger server work; keep the input controlled by local state so typing never waits for the URL.
- Pagination and tab changes: `history: 'push'` so Back works; everything else `replace`.
- `shallow: false` + `startTransition` gives a pending flag while the server re-renders.
- Router-native alternatives: TanStack Router `validateSearch` with a schema gives typed `useSearch`; React Router `useSearchParams`; SvelteKit `page.url.searchParams` + `goto(url, { replaceState: true, keepFocus: true, noScroll: true })`; Nuxt `useRoute().query` + `navigateTo({ query }, { replace: true })`; Angular `withComponentInputBinding()` to bind query params to inputs.
- Safari rate-limits the History API (WebKit: 100 `pushState`/`replaceState` calls per 30 s): writing on every keystroke or every scroll frame throws `SecurityError`. Throttle or debounce every programmatic URL write.
- Canonical URLs for SEO: parameter combinations multiply crawlable URLs. Filters that do not deserve their own search landing page get `rel=canonical` to the base listing or `noindex`; see `../seo-technical/MODULE.md`.

## 3. Ownership across the server/client boundary (React Server Components)
| Data | Owner | Client sees it as |
|---|---|---|
| Page content read once per navigation | Server Component (`'use cache'` + `cacheTag` where shared) | rendered HTML / props |
| Data the user filters, paginates or polls in place | Client cache (TanStack Query), prefetched by the Server Component | `useSuspenseQuery` |
| Writes from your own UI | Server Action, then `updateTag`/`revalidateTag` (framework) and `invalidateQueries` (client cache) | `useActionState`, `useOptimistic` |
| Session, user, flags | Server (cookies); pass the minimal fields as props or a client Context provider | read-only on the client |
| Pure UI state | Client component local state or store | - |
Rules:
- A client store cannot be read by a Server Component; providers are client components that wrap `children`, and Server Components rendered as `children` stay server-side.
- Pass ids and plain fields across the boundary; a store initialized from props must not be re-initialized on every render (create it once in `useState(() => createStore(props))`).
- When the server re-renders (after `router.refresh()`, a Server Action, `shallow: false`), props change but a client store initialized once does not: either key the provider (`key={version}`) or sync with an explicit action, never both silently.
- Next 16: `updateTag` gives read-your-own-writes in the same request; `revalidateTag` refreshes in the background. A TanStack cache on the same data needs its own invalidation after the action resolves.

## 4. Other frameworks, same ideas
- SvelteKit 3: `load` data is the server state; `invalidate(url)` / `invalidateAll()` / `refreshAll` after form actions re-run loaders; module-level `$state` on the server is shared by all requests: put per-request state in context or `event.locals`.
- Nuxt 4: `useAsyncData`/`useFetch` keys are the cache identity; `refreshNuxtData(key)` after mutations; `useState` is SSR-safe per request, a plain module `ref` is not. Pinia stores are per-request when created through the Nuxt module.
- Angular 22: `resource`/`httpResource` for async server data with signals; `TransferState` (or HttpClient transfer cache) to avoid refetch after SSR hydration.
- Remix/React Router: loaders own server data; actions revalidate loaders automatically; a parallel client cache needs explicit invalidation.

## 5. Cross-tab and cross-device
- Same browser, several tabs: `BroadcastChannel('app')` to announce logout, tenant switch and writes; on message, `queryClient.invalidateQueries()` or `clear()`. `storage` events only fire for `localStorage` writes from other tabs.
- TanStack `broadcastQueryClient` (experimental plugin) mirrors cache updates between tabs; use it only for small caches.
- Persisted Zustand stores do not sync between tabs by themselves: listen to `storage` and call `persist.rehydrate()`.
- Across devices: the server is the only shared truth; refetch on focus and on reconnect.

## 6. Logout, account and tenant switch
Order matters:
1. Cancel in-flight queries (`queryClient.cancelQueries()`), so late responses cannot repopulate the cache.
2. Call the server logout (clears HttpOnly cookies).
3. `queryClient.clear()`, reset every store to its initial state, remove persisted keys (and IndexedDB databases that hold user data).
4. Broadcast to other tabs.
5. Hard navigation (`location.assign('/login')`) when in doubt: it drops every in-memory cache in one step.
Tenant switch without logout: tenant id is the first key segment everywhere, so `removeQueries({ queryKey: ['orders', oldTenant] })` plus a store reset is enough; still test that no previous-tenant row renders for a frame.

## 7. Forms and drafts
- Draft input belongs to the form (uncontrolled inputs or a form library), not a global store: global drafts re-render unrelated components on each keystroke.
- Draft persistence across reloads: save debounced to `sessionStorage`/IndexedDB keyed by record id and version; on load, offer to restore if the server version did not change.
- After a successful Server Action, React resets uncontrolled forms; keep the user's input on validation errors by returning field values from the action.

## 8. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Back button does not restore filters | filters kept in component state, not URL | URL writes use `replace` for page changes | router re-mount resets local state |
| Typing in search lags | URL write per keystroke blocks render | server re-render on each key (`shallow: false`) | list filtering on main thread without `useDeferredValue` |
| Store shows stale data after `router.refresh()` | store initialized once from old props | provider not keyed | server cache tag not revalidated |
| Data from previous user visible briefly | caches cleared after redirect, not before | in-flight request repopulated the cache | persisted store rehydrated before logout cleanup |
| Different screens in two tabs after logout | no `BroadcastChannel`/`storage` listener | persisted state not removed | service worker cache holds personalized responses (`../pwa-offline/MODULE.md`) |

## Sources
- https://nuqs.dev/docs/options
- https://tanstack.com/query/latest/docs/framework/react/guides/advanced-ssr
- Next.js caching APIs as recorded in `../frontend/react-next.md` (Next 16.5)
