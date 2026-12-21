# State management (client and server state)

> Load when: deciding where state lives or fixing stale, duplicated, leaking or over-rendering state: TanStack Query (`useQuery`, `useMutation`, `queryOptions`, `HydrationBoundary`), SWR, RTK Query, Redux Toolkit, Zustand, Jotai, Valtio, MobX, XState, signals, URL state (`nuqs`, search params), optimistic updates (`useOptimistic`, `onMutate`), cache invalidation, Server Component / client boundaries, persisted stores. Skip when: rendering/routing/forms basics (`../frontend/MODULE.md`), offline storage and sync engines (`../pwa-offline/MODULE.md`), CRDT collaboration (`../realtime-networking/crdt-sync.md`), backend caches (`../performance/MODULE.md`). Verified: 2026-12-21.

## Inspect first
1. Libraries in use: `grep -rlE "useQuery|useSWR|createApi|configureStore|from 'zustand'|from 'jotai'|useQueryState|signal\(" src app | head`. Two server-cache libraries (RTK Query + TanStack + SWR) is the first finding.
2. State inventory, one row per piece: owner (server, URL, form, UI-local, global client, persisted), who writes it, who reads it, how it goes stale.
3. Server data copied into client state (`setX(data)` in `useEffect`): each copy is a second source of truth.
4. Query keys: a key factory or ad-hoc arrays? Does every key carry tenant, user, locale, filters and page?
5. Server rendering: where `new QueryClient()` / `create()` / `configureStore()` run. Module scope on the server = shared across users.
6. Mutations: list each write and what it invalidates; none = stale UI.
7. Persistence: what goes to `localStorage`/IndexedDB, with what `version`/`migrate`, and whether tokens or personal data are in it.
8. Installed versions (`node_modules/<pkg>/package.json`): TanStack 5.108 deprecates `fetchQuery`/`prefetchQuery`/`ensureQueryData` for `query()`.

## Defaults
| Need | Default (verified 2026-12) | Deviate when |
|---|---|---|
| Server data in an RSC app (Next 16, React 19.3) | Fetch in Server Components + framework cache tags | Client-driven data (infinite scroll, polling, optimistic lists, offline): TanStack Query |
| Server data, client-rendered | TanStack Query 5.108 | SWR 2.5 for read-mostly widgets; RTK Query 2.16 if Redux already rules; TanStack DB (live queries over collections) is 1.0 RC on npm: pilot only |
| Shareable UI state (filters, tab, page, search) | URL: `nuqs` 2.10 or the router's typed search params (TanStack Router 1.171) | Secret or huge state: server session |
| Global client state | Zustand 5.1 (small API, selectors, vanilla store) | Many fine-grained derived values: Jotai 3.1; big team, event log, devtools time travel: Redux Toolkit 2.16 |
| Multi-step flows (checkout, upload, onboarding) | XState 5.33 or a reducer with explicit states | Two booleans and no transitions: `useState` |
| Reactivity outside React | Framework-native signals (Angular `signal`, Svelte `$state`, Vue `ref`) | React app: stay on hooks; Preact signals only where proven |
| Form drafts | Form library or uncontrolled form + server action | never a global store |
| Persisted client state | Zustand `persist` with `version` + `migrate`; TanStack `persistQueryClient` with `buster` | > a few MB or structured offline data: IndexedDB (`../pwa-offline/MODULE.md`) |

## Rules
1. Classify every piece of state before choosing a tool: server cache, URL, form draft, ephemeral UI, global client. Server data is never copied into a client store, because the copy stops updating on refetch and invalidation.
2. One server-cache library per app: two caches cannot invalidate each other.
3. A query key is the full identity of its result: every variable the `queryFn` reads goes in the key (tenant, user, locale, filters, page), hierarchical from general to specific, built by a `queryOptions` factory so key and function never drift.
4. Pick `staleTime` per data class, never leave the default 0 everywhere: reference data `'static'`, lists 30-60 s, money and permissions 0 with focus refetch. With SSR a 0 staleTime refetches right after hydration and doubles the load.
5. On the server create a new QueryClient/store per request (React `cache()` or a factory); in the browser keep one singleton. A module-scope instance during SSR serves user A's data to user B.
6. Every mutation names what it invalidates and returns that promise from `onSettled`, so the mutation stays pending until fresh data is on screen.
7. Optimistic cache writes follow the full cycle: `cancelQueries`, snapshot, `setQueryData`, roll back in `onError`, invalidate in `onSettled`. Without the cancel, an in-flight refetch overwrites the optimistic value with old data.
8. Subscribe to the smallest slice: selectors that return primitives, `useShallow` when returning objects/arrays (Zustand 5 loops forever on a new object each render), TanStack `select`, split contexts.
9. Derive, do not store: totals, filtered lists, `isValid`, counts are computed from source state in render or a selector.
10. Server Components own server data they render; a client cache must not also fetch the same data for the same screen, because nothing revalidates the server-rendered copy and the two drift.
11. After a Server Action, update both caches it touched: `updateTag`/`revalidateTag` for the framework cache and `invalidateQueries` for TanStack.
12. On logout or account/tenant switch: `queryClient.clear()`, reset stores, clear persisted keys, because cached data from the previous identity stays readable otherwise.
13. Persist only what must survive a reload, never tokens or personal data in `localStorage`; give every persisted shape a `version` and `migrate`, and gate rendering on rehydration to avoid hydration mismatches.
14. Keep store state serializable (no class instances, functions, DOM nodes): devtools, persistence, SSR transfer and structural sharing need it.
15. URL writes for typing are `replace` and throttled or debounced; `push` only for navigations the Back button should undo. WebKit throws `SecurityError` past 100 `pushState`/`replaceState` calls per 30 s (constants in WebKit's `History.cpp`).

**Expert moves.** (a) Write the state inventory table before the code; most "state bugs" are one value owned twice. (b) `queryOptions` + key factory (`todoKeys.list(filters)`) so `invalidateQueries({ queryKey: todoKeys.lists() })` hits exactly the right prefix. (c) `placeholderData: keepPreviousData` for paginated tables: no skeleton flash between pages. (d) For concurrent optimistic mutations on one list, invalidate only when the last one settles: `if (client.isMutating({ mutationKey }) === 1)`. (e) Show pending items elsewhere with `mutationKey` + `useMutationState` instead of a global "pending" store. (f) Apply realtime events with `setQueryData` for one known entity and `invalidateQueries` for lists, and drop events older than the cached `updatedAt`. (g) Prefetch on intent (hover, router loader) with `query(...).catch(noop)` so the next screen is instant. (h) Profile re-renders before moving state; a context value object re-renders every consumer.

## Patterns
**Key factory + `queryOptions` (TanStack Query 5).**
```ts
export const orderKeys = {
  all: (t: string) => ['orders', t] as const,
  list: (t: string, f: OrderFilters) => [...orderKeys.all(t), 'list', f] as const,
  detail: (t: string, id: string) => [...orderKeys.all(t), 'detail', id] as const,
};
export const orderList = (t: string, f: OrderFilters) => queryOptions({
  queryKey: orderKeys.list(t, f), queryFn: ({ signal }) => api.orders(t, f, { signal }),
  staleTime: 30_000, placeholderData: keepPreviousData,
});
// useQuery(orderList(tenant, filters)); queryClient.query(orderList(tenant, filters)) on the server
```

**Optimistic toggle with rollback (TanStack 5 callback signature).**
```ts
useMutation({
  mutationKey: ['orders', 'archive'],
  mutationFn: (id: string) => api.archive(id),
  onMutate: async (id, ctx) => {
    await ctx.client.cancelQueries({ queryKey: orderKeys.all(t) });
    const prev = ctx.client.getQueriesData<Order[]>({ queryKey: orderKeys.all(t) });
    ctx.client.setQueriesData<Order[]>({ queryKey: [...orderKeys.all(t), 'list'] }, (old) => old?.filter((o) => o.id !== id));
    return { prev };
  },
  onError: (_e, _id, r, ctx) => r?.prev.forEach(([key, data]) => ctx.client.setQueryData(key, data)),
  onSettled: (_d, _e, _id, _r, ctx) => ctx.client.invalidateQueries({ queryKey: orderKeys.all(t) }),
});
```
One component shows the result: skip the cache write and render `variables` while `isPending`.

**Zustand 5 slice with stable selectors.**
```ts
export const useCart = create<Cart>()(persist((set) => ({
  lines: [], add: (l) => set((s) => ({ lines: [...s.lines, l] })),
}), { name: 'cart', version: 2, migrate: (old, v) => (v < 2 ? { lines: [] } : old) as Cart,
     partialize: (s) => ({ lines: s.lines }) }));
const count = useCart((s) => s.lines.length);                     // primitive: no extra renders
const { add, lines } = useCart(useShallow((s) => ({ add: s.add, lines: s.lines })));
```
Per-request store for SSR: `createStore` inside a client Provider held in `useRef`/`useState`, read with `useStore(ctxStore, selector)`.

**URL state (nuqs 2).**
```ts
const [q, setQ] = useQueryState('q', parseAsString.withDefault('').withOptions({ limitUrlUpdates: debounce(300) }));
const [page, setPage] = useQueryState('page', parseAsInteger.withDefault(1).withOptions({ history: 'push', shallow: false }));
```
`shallow: true` (default) keeps it client-only; `shallow: false` re-runs Server Components.

**Server Action + optimistic UI (React 19).** `const [optimistic, addOptimistic] = useOptimistic(items, (s, i) => [...s, i])`; call `addOptimistic` inside the action/transition; the server action writes, then `updateTag('items')`. The optimistic value disappears when the transition ends, so no rollback code is needed.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| List stale after a successful save | Mutation invalidates nothing, or a key that does not prefix-match | Key factory; invalidate `all(tenant)`; return the promise |
| Page 2 shows page 1 data, or tenant B sees tenant A rows | Key lacks the variable the fetcher reads | Put every input in the key; `@tanstack/eslint-plugin-query` `exhaustive-deps` |
| Another user's data after SSR | Module-scope QueryClient/store on the server | Per-request instance; browser singleton |
| Refetch storm right after hydration | `staleTime` 0 with SSR | `staleTime` >= 60 s default |
| Optimistic item flickers back then returns | Refetch in flight overwrote it | `cancelQueries` before `setQueryData` |
| "Maximum update depth exceeded" / "getSnapshot should be cached" with Zustand 5 | Selector returns a new object or array | `useShallow`, or select primitives |
| Whole page re-renders on each keystroke | Context value object or store subscription without selector | Split context; selector; move state down |
| Hydration mismatch with persisted store | Rendered persisted values on the server | `skipHydration` + `rehydrate()` in effect, or render after `onFinishHydration` |
| Persisted app crashes after deploy | Stored shape changed, no `version`/`migrate` | Version + migrate; `buster` for persisted query cache |
| Old user's data after logout | Caches and stores not cleared | `queryClient.clear()`, store reset, remove persisted keys |
| `SecurityError` on `replaceState` in Safari | URL written on every keystroke | Debounce/throttle; `replace`, not `push` |
| Server-rendered list and client list disagree | Same data owned by RSC and `useQuery` | RSC prefetches only; client renders from the cache |
| Jotai 3 import errors | `atomFamily`, `loadable`, deep imports removed | `jotai-family`, `unwrap`, public entry points |
| Toast/redirect "in onSuccess" never fires after upgrading to v5 | TanStack Query 5 removed `onSuccess/onError/onSettled` from queries | derive in render, `select`, `QueryCache({ onError })` for global errors; callbacks only on mutations |

## Security
- Cross-request leaks are data breaches: per-request QueryClient/store on the server, and test two concurrent SSR requests with different users.
- Dehydrated state and RSC payloads are readable by the user: select fields before they reach the cache; never cache server-only fields (role flags, internal notes, other users' emails).
- Custom serialization into `<script>`: escape `<` (or use the framework's transfer), because a value containing `</script>` is XSS.
- No access tokens in persisted stores or `localStorage` (`../auth-identity/MODULE.md`); clear everything on logout and tenant switch.
- Client state is never authority: price, role, plan and ownership are re-checked on the server (`../frontend/MODULE.md` rule 3).

## Performance
- Renders: select slices, structural sharing (default in TanStack) keeps references stable; avoid context for high-frequency values; `useDeferredValue` for expensive filters.
- Network: dedupe by key, prefetch on intent, `useSuspenseQueries` to start parallel queries instead of dependent waterfalls, `refetchOnWindowFocus` off for heavy reference data.
- Memory: `gcTime` bounds unused cache; infinite queries use `maxPages`; normalize only when the same entity appears in many lists.

## Verify
| Check | Command / tool | Verdict |
|---|---|---|
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain state-management` | leads to review |
| Query lint | `npx eslint --rule '{"@tanstack/query/exhaustive-deps":"error"}' src` (plugin installed) | PASS/FAIL |
| Invalidation | test: mutate via MSW-mocked API, assert the list re-renders with the new row | PASS/FAIL |
| Optimistic rollback | MSW returns 500 -> UI restores previous value, error shown | PASS/FAIL |
| SSR isolation | two parallel requests with different sessions -> no shared rows | PASS/FAIL |
| Re-renders | React DevTools Profiler / `why-did-you-render` on the hot interaction | counts before/after |
| URL state | Playwright: set filters, reload, Back button restores previous filters | PASS/FAIL |

## Review checklist
- [ ] Each new piece of state has one owner (server, URL, form, UI, global) and no copy elsewhere.
- [ ] Query keys come from a factory and include every input; `staleTime` chosen on purpose.
- [ ] Mutations invalidate the right prefix and return the promise; optimistic writes cancel, snapshot, roll back.
- [ ] No module-scope QueryClient/store used during SSR.
- [ ] Selectors return primitives or use `useShallow`; no context-driven re-render storms.
- [ ] Persisted state is versioned, minimal, token-free; cleared on logout.
- [ ] URL state for shareable UI; typing writes are debounced and `replace`.
- [ ] RSC data and client cache do not both own the same screen data.

## Go deeper
- `tanstack-query-depth.md`: open for staleTime/gcTime matrix, `query()` and the 5.x deprecations, SSR/RSC hydration and streaming, infinite queries, concurrent optimistic mutations, realtime cache updates, persistence, testing with MSW.
- `client-stores-and-signals.md`: open to choose or fix Zustand 5, Jotai 3, Redux Toolkit 2 / RTK Query, XState 5, Valtio/MobX, framework signals; SSR-safe stores; persistence migrations; re-render diagnosis.
- `url-and-server-boundaries.md`: open for URL state (nuqs, router search params), RSC and Server Action boundaries with client caches, SvelteKit/Nuxt/Angular equivalents, multi-tab sync, logout and tenant switching.

## Sources
- https://tanstack.com/query/latest/docs/reference/QueryClient ; https://tanstack.com/query/latest/docs/framework/react/guides/advanced-ssr
- https://github.com/pmndrs/zustand/releases
- https://github.com/pmndrs/jotai/blob/main/docs/guides/migrating-to-v3.mdx
- https://github.com/reduxjs/redux-toolkit/releases
- https://nuqs.dev/docs/options
- Versions re-read from the npm registry 2026-12-21 (unchanged; @tanstack/react-db 1.0.0-rc.1.10): https://registry.npmjs.org/
- WebKit History rate limit (100 per 30 s): https://opensource.apple.com/source/WebCore/WebCore-7611.2.7.0.4/page/History.cpp.auto.html
