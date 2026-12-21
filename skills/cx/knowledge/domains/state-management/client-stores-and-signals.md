# Client stores and signals

> Read when: choosing or fixing a client store (Zustand 5, Jotai 3, Redux Toolkit 2 / RTK Query, XState 5, Valtio, MobX) or framework signals (Angular, Svelte 5 runes, Vue, Preact/Solid), making a store safe under SSR, migrating persisted state, or chasing re-renders. Verified: 2026-12-19 (npm: zustand 5.1.0, jotai 3.1.0, @reduxjs/toolkit 2.16.0, xstate 5.33.5, valtio 2.3.2, mobx 7.1.8, @preact/signals-react 3.13.0).

## 1. Pick by the shape of the state, not by fashion
| Shape | Tool | Why |
|---|---|---|
| A few global values and actions (theme, cart, sidebar, session UI) | Zustand | one hook, selectors, works outside React (`store.getState()`) |
| Many small values with derived values depending on each other (editor, spreadsheet, filters graph) | Jotai | atoms compose; only components using a changed atom render |
| Large team, strict event log, middleware, time-travel debugging, existing Redux | Redux Toolkit (+ RTK Query for server data) | conventions scale; `createSlice` + Immer |
| A flow with states, guards and timeouts (checkout, upload, auth handshake, wizard) | XState 5 or `useReducer` with a status union | impossible states become unrepresentable |
| Mutable object model, class-based domain | MobX or Valtio | proxies track reads; fine-grained |
| Non-React framework | its native signals/runes/refs | no adapter layer, compiler-aware |
Rule of thumb: if you cannot name a second component that needs it, it is local state. If a URL should restore it, it is URL state. If the server owns it, it is a query.

## 2. Zustand 5
- Selectors: `useStore((s) => s.count)`. A selector returning a new object or array every call (`(s) => ({ a: s.a, b: s.b })`, `s.items.filter(...)`) makes React see a new snapshot on every check: in v5 this loops ("Maximum update depth exceeded"). Wrap with `useShallow`, return primitives, or memoize derived arrays outside the selector.
- Actions inside the store; components call `useStore((s) => s.add)` (stable reference).
- `create` is a module singleton: fine in a pure SPA, wrong for per-user data in SSR. For Next/Remix SSR: `createStore` (vanilla) inside a client Provider, held in `useState(() => createStore(...))`, exposed by context, read with `useStore(store, selector)`. Initial server data goes in as props to the Provider.
- `persist`: always `name`, `version`, `migrate(old, fromVersion)`, `partialize` (allow-list what is saved). `skipHydration: true` + `useStore.persist.rehydrate()` in an effect when server HTML must not depend on stored values. `onRehydrateStorage` / `persist.onFinishHydration` to know when it is safe to render stored values.
- Recent fixes worth having (5.0.10-5.0.16): persist rehydrate races, `clearStorage()` invalidating in-flight rehydration, persist no longer touching a global `localStorage` at import. 5.0.9 added experimental `unstable_ssrSafe` middleware for Next.js; treat as experimental. Upgrade to the newest 5.x before debugging persist bugs.
- Testing: reset stores between tests (`useStore.setState(initial, true)`), or create stores via factory per test.

## 3. Jotai 3 (released 2026)
- Requirements: React 18+, TypeScript 5.5+, Node 22.12+ for tooling; ESM only, no deep imports (entry points: `jotai`, `jotai/utils`, `jotai/vanilla`, `jotai/vanilla/utils`, `jotai/vanilla/internals`, `jotai/react`, `jotai/react/utils`); compiled to ES2020.
- Moved/removed: `atomFamily` -> package `jotai-family`; `loadable` removed (use `unwrap`); `useReducerAtom` removed (use `atomWithReducer` or a tiny custom hook); `freezeAtomCreator` -> `freezeAtom`; `jotai/babel` -> `jotai-babel`; `setSelf` in read removed (use `onMount` or `jotai-effect`); `delay` option on `useAtom` removed.
- New: `useAtomValueRaw` (never suspends) and `useAtomValueRawSync` (built on `useSyncExternalStore`, no tearing, gives up concurrent rendering).
- Patterns: derived atoms for computed values; async atoms suspend, so put a `<Suspense>` boundary near them; one `Provider` per request in SSR, or `createStore()` per test.
- `atomFamily` (now `jotai-family`) keeps every created atom: call `.remove(param)` or set `setShouldRemove`, or it leaks one atom per id visited.

## 4. Redux Toolkit 2 and RTK Query
- `configureStore` per request on the server (`makeStore()` in a client Provider with `useRef`), never a module singleton read during SSR. RTK 2.9.2 fixed shared internal subscription data across SSR requests, and 2.10.1 a `window` access during SSR: be on 2.16.
- Keep the serializability and immutability middleware on in development; for libraries that dispatch non-serializable actions (redux-persist), use `ignoredActions`/`ignoredPaths`, not `serializableCheck: false`.
- RTK Query: tags are the invalidation contract (`providesTags: (r) => [...r.map(({id}) => ({type:'Order', id})), {type:'Order', id:'LIST'}]`, `invalidatesTags: [{type:'Order', id:'LIST'}]`). Infinite queries exist (`build.infiniteQuery`); 2.11 added `refetchCachedPages` to refetch only the first page.
- `createEntityAdapter` for normalized collections; `setAll` keeps the last item on duplicate ids (2.13), sorted adapters keep the first on `addMany` (2.9.1): test duplicate-id inputs.
- Minimum TypeScript 5.4 since 2.11.1; 2.13 builds with TSDown and supports TypeScript 7.
- OpenAPI codegen (`@rtk-query/codegen-openapi` 2.2) generates typed endpoints; regenerate in CI and diff.

## 5. XState 5 and explicit status unions
- Model the flow when two booleans interact (`isLoading && isError` should be impossible): `type S = { s: 'idle' } | { s: 'uploading', pct: number } | { s: 'failed', error: string } | { s: 'done', url: string }`.
- XState when the flow has timeouts, retries, parallel regions or cancellation: `setup({ actors, guards }).createMachine(...)`, `useMachine` or `createActor`. Persist with `actor.getPersistedSnapshot()` and restore by passing `snapshot` when recreating.
- Keep server data out of the machine context; the machine holds the flow state and ids.

## 6. Signals across frameworks
| Framework | Primitive | Trap |
|---|---|---|
| Angular 22 | `signal`, `computed`, `effect`, `linkedSignal`, `resource`/`httpResource` | writing signals inside `computed`; effects used for derived state instead of `computed` |
| Svelte 5 | `$state`, `$derived`, `$effect`, shared state in `.svelte.ts` modules | module-level `$state` in SvelteKit is shared across requests on the server: use context per request |
| Vue 3.5 | `ref`, `computed`, `shallowRef` for big immutable data; Pinia stores | destructuring a reactive object loses reactivity (use `storeToRefs`) |
| Solid / Preact | `createSignal` / `signal` | reading a signal outside a tracking scope does not subscribe |
Server-side, any module-level reactive state is per process, not per user: the same rule as stores.

## 7. Valtio and MobX
- Valtio: mutate `state` (proxy), read with `useSnapshot(state)` in render; never mutate the snapshot. Only properties read during render subscribe.
- MobX 7 (current major): `makeAutoObservable`, `observer` components, `runInAction` after `await`. Mutating observables outside actions in strict mode warns.
- Both: avoid exposing proxies to libraries that copy or freeze objects; pass plain snapshots.

## 8. Re-render diagnosis in 5 steps
1. Reproduce the slow interaction; record with React DevTools Profiler ("Record why each component rendered").
2. Find the widest render: usually a context Provider whose `value` is a new object each render, or a store hook without selector.
3. Fix in order: move state down to the component that uses it; split the context (state vs dispatch); selector + `useShallow`; `useDeferredValue` for expensive children.
4. React Compiler (if enabled) memoizes components; it cannot fix a subscription that changes on every update.
5. Re-measure with the same steps; keep the change only if render count or INP moved (`../performance/MODULE.md`).

## 9. Migration notes
- Redux classic -> RTK: wrap old reducers in `configureStore` first, then migrate slices one by one; RTK Query can coexist with thunks.
- Context + reducer -> Zustand: move the reducer into store actions; components switch to selectors one at a time.
- Zustand 4 -> 5: `create` from `zustand` (no default export), `useShallow` for object selectors, `use-sync-external-store` peer for the `zustand/traditional` equality-fn API.
- Jotai 2 -> 3: install `jotai-family`, replace `loadable` with `unwrap`, fix deep imports; run the type-checker.

## Sources
- https://github.com/pmndrs/jotai/blob/main/docs/guides/migrating-to-v3.mdx
- https://github.com/pmndrs/zustand/releases
- https://github.com/reduxjs/redux-toolkit/releases
- npm registry versions read 2026-12-19: https://registry.npmjs.org/
