# React 19 + Next.js 16 App Router: depth

> Read when: the task touches caching, Server Actions, streaming, hydration bugs, React Compiler, or a React/Next upgrade. Scaffold, fonts, and test setup are in `../../stacks/nextjs.md`; do not repeat them. Verified: 2026-12-18 (React 19.3.1, Next 16.5.3 on npm).

## Mental model
- Server Components (default) run only on the server, can `await` data, never ship JS. Client Components (`"use client"`) render on the server for HTML, then hydrate. The directive marks a boundary: every module imported from a client file is client code.
- A Server Component may render a Client Component and pass it Server Components as `children`/props (composition keeps them server-side). A Client Component cannot import a Server Component.
- Props crossing the boundary are serialized: plain objects, arrays, strings, numbers, Dates, Maps/Sets, promises (consumed with `use`), and Server Function references. No class instances, no closures.
- Since React 19.3 a Server Component can render a Context exported from a `'use client'` module directly as `<UserContext value={user}>`.

## Caching with Cache Components (new apps have `cacheComponents` on)
| Need | Shape |
|---|---|
| Per-request data (cookies, headers, DB read per user) | Render inside `<Suspense>`; no cache directive |
| Shared cacheable data | `'use cache'` at top of the async function or component, plus `cacheLife('hours')`, `cacheTag('products')` |
| Shared across instances/deployments | `'use cache: remote'` (16.5 reuses entries across deployments when the function and its imports/env reads are unchanged; dynamic `process.env[x]` disables that) |
| After a write | `updateTag('x')` for read-your-own-writes in the same request; `revalidateTag('x')` for background refresh; `revalidatePath('/p')` for a route |
| Unique per request inside prerender | `await connection()` first, inside Suspense |
| Defer secondary content from prefetch | `await navigation()` from `next/cache` (16.4); `<Link prefetch="navigation">` to prefetch it for one likely link (16.5) |
Rules: cache keys include arguments, so pass ids, not whole objects. Never read `cookies()`/`headers()` inside a `'use cache'` scope; read outside and pass the value in. Tag every cached read you will need to invalidate.

## Server Actions / Server Functions
```ts
'use server';
export async function updateOrder(_: State, fd: FormData): Promise<State> {
  const user = await requireUser();                         // 1 authn
  const input = OrderSchema.safeParse(Object.fromEntries(fd)); // 2 validate
  if (!input.success) return { errors: z.flattenError(input.error).fieldErrors };
  const order = await db.order.findUnique({ where: { id: input.data.id } });
  if (!order || order.tenantId !== user.tenantId) return { errors: { form: ['Not found'] } }; // 3 authz
  await db.order.update({ where: { id: order.id }, data: { note: input.data.note } });
  updateTag(`order:${order.id}`);                            // 4 invalidate
  return { errors: {} };
}
```
- Each exported function in a `'use server'` file is a callable endpoint with an id, reachable by POST regardless of whether any UI renders it. Keep internal helpers in a separate `server-only` module, not in `'use server'` files.
- Closures over variables in inline server functions are encrypted and sent to the client; still never close over secrets.
- Redirects: `redirect()` throws; call it outside `try/catch` or rethrow.
- Use Route Handlers (`app/api/x/route.ts`) for webhooks, third-party callers, file streaming, and anything needing a raw body or custom status codes. Server Actions are for your own UI.
- Confirm the `z.flattenError` / `z.treeifyError` helper exists in the installed Zod 4 version; `.flatten()` on the error is deprecated.

## Hydration debugging
1. Read the diff in the dev overlay: text vs attribute vs structure.
2. Structure mismatch: invalid nesting (`<p>` containing `<div>`, nested `<a>`, `<table>` without `<tbody>` from some generators).
3. Text mismatch: time, locale (`toLocaleString` differs between server TZ/ICU and browser), random ids. Fix: format on server and pass the string, `useId`, or render client-only.
4. Client-only content: React 19.3 `use(browser())` from `react-dom` suspends on the server so the Suspense fallback is the SSR HTML and the component renders after hydration. Replaces the `useEffect` mounted flag and `typeof window` checks.
5. Extension-injected attributes on `<html>`/`<body>`: `suppressHydrationWarning` on that element only.
6. React 19.3 double-invokes effects in Strict Mode during hydration; effects must be idempotent (cleanup pairs with setup).

## React 19.x APIs worth using
- Actions: `useActionState`, `useFormStatus`, `useOptimistic`, `<form action={fn}>`; React resets uncontrolled forms after a successful action (`onReset` fires in 19.3).
- `use(promise)` with Suspense for streaming data passed from a Server Component; `use(Context)` conditionally.
- `ref` as a regular prop; ref callbacks may return cleanup.
- `<title>`, `<meta>`, `<link>` rendered anywhere are hoisted to `<head>`.
- 19.2: `<Activity mode="hidden">` keeps state of hidden UI; `useEffectEvent` for non-reactive logic inside effects; Performance tracks in DevTools.
- 19.3: `<ViewTransition>` (stable, DOM only) animates only Transition updates (`startTransition`, Suspense reveal, `useDeferredValue`); `addTransitionType('next')` for direction-aware animations; Fragment refs (`<Fragment ref>`) for focus/observe/measure across sibling groups; Trusted Types values pass through unchanged.
- React Compiler 1.0 (stable Oct 2025): automatic memoization. Enable via the framework option (check the installed Next docs for the exact config key), fix the lint rules it reports, then delete manual memo only where profiling agrees.

## Streaming and loading
- `loading.tsx` wraps the page in Suspense; prefer finer `<Suspense>` around slow parts so the shell paints fast.
- Start independent fetches before awaiting (`const a = getA(); const b = getB(); await Promise.all([a, b])`); sequential awaits in nested components create waterfalls.
- `error.tsx` must be a Client Component; it catches render errors below it, not errors in the same segment's layout. `global-error.tsx` for root layout failures.

## Security notes specific to RSC/Next
- Dec 2025: unauthenticated RCE in the RSC protocol (React fixed in 19.0.1, 19.1.2, 19.2.1; Next CVE-2025-66478), followed by DoS and source-exposure fixes. Next.js now runs a monthly security release with out-of-band fixes; keep the line at its latest patch and re-run `gate.mjs` after bumping.
- `proxy.ts` (ex-middleware) is not an authorization layer by itself: check auth again in the page/action/route that reads data.
- Never trust `x-forwarded-*` or custom headers for identity unless set by your own proxy.
- Self-hosted image optimization: restrict `images.remotePatterns`; consider `experimental.imgOptSafeMode` (16.5, sandboxed decoders).

## Upgrade notes
- Next 17 (early 2027) removes webpack. Remove `--webpack` from scripts now; projects with custom loaders follow the official Turbopack migration guide. Next 16 LTS gets fixes through late 2028.
- `next upgrade --agent` / `--ci` exist (16.5); review the PR like any other.
- Go Route Handlers (`route.go`, `experimental.goRoutes`) are experimental: do not use for production paths.

## Sources
- React 19.3 post: https://react.dev/blog/2026/09/09/react-19-3
- React blog index (19.2, Compiler 1.0, RSC advisories): https://react.dev/blog
- Next.js 16.5: https://nextjs.org/blog/next-16-5
- Deprecating webpack support: https://nextjs.org/blog/deprecating-webpack-support-as-nextjs-moves-to-turbopack
- Next.js blog (security releases, 16.3/16.4 features): https://nextjs.org/blog
