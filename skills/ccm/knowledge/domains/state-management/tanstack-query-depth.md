# TanStack Query 5 in depth

> Read when: designing query keys and freshness, server rendering or RSC hydration with TanStack Query, optimistic or concurrent mutations, infinite lists, realtime cache updates, persisting the cache, testing queries, or upgrading inside 5.x. Verified: 2026-12-19 against `@tanstack/react-query` 5.108.9 and the official docs.

## 1. The 5.x API you should write today
| Old (still works, deprecated) | Now | Note |
|---|---|---|
| `queryClient.fetchQuery(opts)` | `queryClient.query(opts)` | resolves data or throws; `retry: false` by default |
| `prefetchQuery(opts)` | `void queryClient.query(opts).catch(noop)` | prefetch must not throw into render |
| `ensureQueryData(opts)` | `query({ ...opts, staleTime: 'static' })` | returns cache if present, never refetches it |
| `fetchInfiniteQuery` / `prefetchInfiniteQuery` | `infiniteQuery(opts)` | needs `initialPageParam`, `getNextPageParam`; `pages` sets how many to fetch |
| `onMutate(variables)` | `onMutate(variables, context)` with `context.client` | `onError(err, vars, onMutateResult, context)`, `onSettled(data, err, vars, onMutateResult, context)` |
The deprecated methods are scheduled for removal in the next major: write new code against the right column and migrate touched files.

`staleTime: 'static'` means "never stale, even on `invalidateQueries`"; use it for build-time or versioned reference data only. `Infinity` still lets invalidation refetch.

**v4 code still in the tree (official v5 migration guide):** object signature only; `onSuccess/onError/onSettled` on queries are gone (silently ignored in JS: probe `query-callbacks-removed-v5`); `cacheTime` -> `gcTime`; `isLoading` -> `isPending` (new `isLoading` = `isPending && isFetching`); `keepPreviousData: true` -> `placeholderData: keepPreviousData`; `useErrorBoundary` -> `throwOnError`; infinite queries need `initialPageParam`; `<Hydrate>` -> `<HydrationBoundary>`. A v4-era spinner on `isLoading` now hides while a disabled query waits: switch to `isPending`.

## 2. Freshness matrix
| Data | staleTime | gcTime | refetchOnWindowFocus | Why |
|---|---|---|---|---|
| Versioned reference (countries, currencies, feature catalog per build) | `'static'` | default (5 min) or `Infinity` | off | never changes for a given key |
| Dashboards, lists | 30-60 s | 5 min | on | fresh enough, no request per mount |
| Detail being edited | 0 | 5 min | on | conflicts surface early |
| Money, permissions, stock | 0 | short | on, plus `refetchInterval` while visible if it matters | a stale "allowed" is a security bug |
| Search-as-you-type | 30 s | 1-2 min | off | each term is its own key; bound memory |
SSR default: `staleTime: 60_000` in `defaultOptions`, otherwise hydration is followed by an immediate refetch of everything.

`gcTime` must be >= the time a user may navigate away and back; if it is shorter than `staleTime`, entries are deleted while still fresh.

## 3. Keys that cannot lie
- Arrays, general to specific: `['orders', tenantId, 'list', { status, page }]`. Object members are hashed deterministically, so key order inside the object does not matter.
- Every value the `queryFn` closes over is in the key. `@tanstack/eslint-plugin-query` `exhaustive-deps` catches the common misses; run it in CI.
- Tenant/user/locale first: one `invalidateQueries({ queryKey: ['orders', tenantId] })` then covers every list and detail of that tenant, and a tenant switch can never hit a sibling's cache.
- Do not put non-serializable values (class instances, functions) in keys; pass ids.
- Disabled queries: prefer `skipToken` (`queryFn: id ? () => get(id) : skipToken`) over `enabled: !!id` with a non-null assertion, because it keeps the types honest.

## 4. Server rendering and React Server Components
```tsx
// get-query-client.ts
function makeQueryClient() {
  return new QueryClient({ defaultOptions: {
    queries: { staleTime: 60_000 },
    dehydrate: { shouldDehydrateQuery: (q) => defaultShouldDehydrateQuery(q) || q.state.status === 'pending' },
  } });
}
let browserClient: QueryClient | undefined;
export function getQueryClient() {
  if (isServer) return makeQueryClient();           // new per request
  return (browserClient ??= makeQueryClient());     // one in the browser, survives suspense
}
// app/orders/page.tsx (Server Component): prefetch only, render nothing from the result
export default function Page() {
  const qc = getQueryClient();
  void qc.query(orderList(tenant, {})).catch(() => {});          // not awaited: streams
  return <HydrationBoundary state={dehydrate(qc)}><Orders /></HydrationBoundary>;
}
// Orders.tsx ("use client"): useSuspenseQuery(orderList(tenant, {}))
```
- Pending queries can be dehydrated (since 5.40) so prefetches do not need `await`; the client must read them with `useSuspenseQuery` (plain `useQuery` does not suspend, so the content is not in the server HTML).
- Docs show `environmentManager.isServer()` in newer examples; `isServer` from `@tanstack/react-query` is the long-standing export. Use whichever the installed version exports.
- `cache(() => new QueryClient())` from `react` shares one client across Server Components in a request; trade-off: `dehydrate` then serializes everything in it.
- Data ownership: never render a query result in a Server Component and also `useQuery` it on the client. Server Components prefetch; client components render.
- Non-JSON values (Temporal, `Date`, `BigInt`): `dehydrate.serializeData` on the server and `hydrate.deserializeData` on the client, symmetrical.
- `dehydrate.shouldRedactErrors: () => false` when Next must see server errors to switch a page to dynamic.
- With a persister, set `dehydrateOptions: { shouldDehydrateQuery: defaultShouldDehydrateQuery }` so pending promises are not written to storage.

## 5. Mutations that stay correct under load
**Choose the optimistic style.**
| Situation | Style |
|---|---|
| Result visible in one component | UI-only: render `variables` while `isPending`; on `isError` keep it with a retry button |
| Result visible in many places | Cache write with rollback (cancel, snapshot, write, restore, invalidate) |
| Server Action in an RSC app | React `useOptimistic` inside the action's transition |
| Money, stock, seats | No optimism: pending state, then server truth |

**Concurrent optimistic mutations on the same list.** Two quick toggles: the first `onSettled` invalidation refetches while the second is still in flight and the UI jumps back. Give the mutation a `mutationKey` and invalidate only when it is the last one running:
```ts
onSettled: (_d, _e, _v, _r, ctx) =>
  ctx.client.isMutating({ mutationKey: ['todos', 'toggle'] }) === 1
    ? ctx.client.invalidateQueries({ queryKey: ['todos'] }) : undefined,
```
**Pending items elsewhere.** `useMutationState({ filters: { mutationKey: ['addTodo'], status: 'pending' }, select: (m) => m.state.variables })` returns an array; key rendered rows by `m.state.submittedAt`.

**Mutation defaults.** `queryClient.setMutationDefaults(['addTodo'], { mutationFn })` lets paused mutations resume after reload when the cache is persisted (offline queue); without a default `mutationFn` a resumed mutation has nothing to run.

**Retries.** Queries retry 3 times by default with exponential backoff; mutations do not retry. Turn on mutation retries only for idempotent endpoints or with an idempotency key (`../api-design/MODULE.md`).

## 6. Infinite lists
- `useInfiniteQuery({ queryKey, queryFn: ({ pageParam }) => api.page(pageParam), initialPageParam: null, getNextPageParam: (last) => last.nextCursor ?? undefined, maxPages: 10 })`. Return `undefined` (not `null`) to end.
- Cursor pagination only; offset pages shift when rows are inserted.
- `maxPages` bounds memory and refetch cost; a refetch of an infinite query refetches every cached page sequentially, so 50 cached pages = 50 requests.
- After a mutation on a long feed, prefer `setQueryData` on the affected page over a full invalidation.

## 7. Realtime and the cache
```ts
socket.on('order.updated', (o: Order) => {
  qc.setQueryData<Order>(orderKeys.detail(t, o.id), (old) => (old && old.version >= o.version ? old : o));
  qc.invalidateQueries({ queryKey: [...orderKeys.all(t), 'list'], refetchType: 'active' });
});
```
- Entities: write directly with a version/`updatedAt` guard so out-of-order events cannot regress.
- Lists: invalidate (sorting and filtering rules live on the server); `refetchType: 'active'` refetches only what is on screen.
- On reconnect after a gap: invalidate everything for the tenant; events missed while offline are gone.
- `streamedQuery` (experimental helper in `@tanstack/react-query`) accumulates chunks from an AsyncIterable, useful for AI token streams; check the installed version's export before using.

## 8. Persistence and offline
- `PersistQueryClientProvider` + `createAsyncStoragePersister` (IndexedDB via `idb-keyval`, or `localStorage` for small caches). Set `maxAge` (default 24 h) and a `buster` string you bump on every breaking change in response shapes.
- Persist allow-list: `dehydrateOptions.shouldDehydrateQuery: (q) => q.meta?.persist === true`. Never persist personal or money data on shared devices.
- `networkMode`: `'online'` (default) pauses fetches offline; `'offlineFirst'` tries once (lets a service worker cache answer); `'always'` for local-only query functions.
- Offline mutation queue: persisted paused mutations + `setMutationDefaults` + `queryClient.resumePausedMutations()` after restore. For real offline-first data use a sync engine or IndexedDB outbox (`../pwa-offline/offline-data-and-sync.md`).

## 9. Testing
- One `QueryClient` per test with `retry: false` and `gcTime: Infinity` (avoids "Jest did not exit" timers): wrap in a fresh provider each test.
- Mock the network, not the hooks: MSW handlers for success, 500, slow (`delay()`), and empty pages.
- Assert user-visible effects: the new row appears after a mutation; the previous value returns after a forced 500; the spinner never flashes on page 2 (`keepPreviousData`).
- SSR: render two requests in parallel with different users and assert no shared rows.

## 10. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Request fires on every mount | `staleTime` 0? | key unstable (new object/Date each render)? | client created inside the component? |
| Data from the wrong id/page | key lacks the variable | `select` closes over stale props | shared key between two different `queryFn`s |
| Optimistic value bounces | `cancelQueries` missing | concurrent mutations invalidating early | server returns old data (read replica lag) |
| SSR page empty, then loads | used `useQuery` instead of `useSuspenseQuery` | prefetch key differs from client key | query not dehydrated (pending excluded) |
| Memory grows in a long session | `gcTime: Infinity` on search keys | infinite query without `maxPages` | persisted cache with no `maxAge` |
| Tests hang or leak | shared QueryClient across tests | retries on | timers from `gcTime` |

## Sources
- https://tanstack.com/query/latest/docs/framework/react/guides/migrating-to-v5
- https://tanstack.com/query/latest/docs/framework/react/guides/advanced-ssr
- https://tanstack.com/query/latest/docs/reference/QueryClient
- https://tanstack.com/query/latest/docs/framework/react/guides/optimistic-updates
- npm `@tanstack/react-query` 5.108.9 (2026-12-18): https://registry.npmjs.org/@tanstack/react-query
