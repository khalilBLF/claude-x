# Core Web Vitals and frontend speed (deep file)

Open when a page is slow to show, slow to respond to taps, jumps around, fails Lighthouse/CrUX, or a bundle budget fails.

## Current metrics (verified 2026-12 on web.dev)
| Metric | Measures | Good | Notes |
|---|---|---|---|
| LCP | loading: largest image/text block painted | <= 2.5 s | p75 of page loads, mobile and desktop separately |
| INP | responsiveness: worst-ish interaction latency over the visit | <= 200 ms | replaced FID in 2024; `onFID` removed in web-vitals 5 |
| CLS | visual stability | <= 0.1 | session windows of layout shifts |
A page passes when all three meet "good" at p75. Thresholds change rarely, with notice. TTFB and FCP are diagnostic, not Core Web Vitals.

## Field first, lab second
- Field (real users): `web-vitals` 6.2 (verified 2026-12; Baseline Widely available support policy since v5).
```js
import { onLCP, onINP, onCLS } from 'web-vitals/attribution';
const send = (m) => navigator.sendBeacon('/rum', JSON.stringify({
  name: m.name, value: m.value, rating: m.rating, id: m.id,
  attribution: m.attribution, page: location.pathname }));
onLCP(send); onINP(send); onCLS(send);
```
  Store p75 per route and device class. Before launch there is no field data: say NOT_RUN(not_applicable) and rely on lab with throttling.
- Lab: `smoke.mjs --prod --browser --audit` (LCP/CLS/JS per route), Lighthouse 13 (`npx lighthouse <url> --preset=desktop` or default mobile, `--output=json`), DevTools Performance with 4x CPU throttling. Lab cannot measure INP directly (no real user input); use Total Blocking Time and long tasks as proxies, plus Playwright-driven interactions timed in a trace.

## Diagnosing LCP
LCP = TTFB + resource load delay + resource load time + element render delay. Find the largest slice:
- TTFB high: slow server render, no CDN/cache, redirects. Fix on the server (cache, stream HTML, move work off the request path).
- Load delay high: LCP image discovered late (CSS background, JS-inserted, lazy-loaded). Put it in the HTML as an img element with `fetchpriority="high"`, never `loading="lazy"`; preload only if it cannot be in markup.
- Load time high: image too heavy. Serve AVIF/WebP, correct `srcset`/`sizes`, compress; a 300 KB hero on Algerian mobile 4G is visible seconds.
- Render delay high: render-blocking CSS/JS, client-side rendering, web fonts blocking text. Inline critical CSS, defer scripts, SSR the above-the-fold content, `font-display: swap` or optional.

## Diagnosing INP
Read `attribution` from `onINP`:
| Phase high | Meaning | Fix |
|---|---|---|
| `inputDelay` | main thread already busy when the user tapped | reduce/break up long tasks at load and on timers; defer third-party scripts; hydrate less |
| `processingDuration` | the handlers themselves are slow | do minimal work before the next paint, defer the rest (yield, `requestIdleCallback`, web worker), avoid synchronous storage/JSON on big data |
| `presentationDelay` | rendering the next frame is slow | smaller DOM, fewer re-renders (memo where measured), CSS containment, avoid forced layout (read then write) |
`attribution.longestScript` names the script URL and function; forced style/layout durations point at `getBoundingClientRect`/`offsetHeight` after DOM writes. React: transitions for non-urgent updates, list virtualization, avoid re-rendering the whole tree on each keystroke (controlled inputs at leaf level).

## Diagnosing CLS
- Media without dimensions: set `width`/`height` attributes or `aspect-ratio`.
- Late content inserted above existing content (cookie banners, promo bars, ads): reserve space or overlay.
- Web fonts swapping with different metrics: use `size-adjust`/metric-compatible fallbacks or `font-display: optional`; Arabic fonts are large, subset them (`unicode-range`) and self-host.
- Animations of layout properties (`top`, `height`): animate `transform`/`opacity` instead.
- Lighthouse 13 audit `cls-culprits-insight` lists the shifting elements.

## JavaScript weight
- `bundle.mjs` (gzip, per chunk, vs baseline). Per-chunk WARN at `chunkMaxKb`.
- Find the heavy import (`npx vite-bundle-visualizer` or the framework analyzer if installed); replace whole-library imports with per-function ones, lazy-load rarely used routes and heavy widgets (charts, editors, maps).
- Ship less: server components/SSR for static parts, remove polyfills for the declared browser targets, drop duplicate libraries (two date libs, two icon sets).
- Third-party tags (analytics, chat, pixels) often dominate INP: load after interaction or idle, or via a facade.

## Instant navigations: bfcache and speculation rules (verified 2026-12)
The fastest LCP is a navigation that does not load. Two levers, both measured from activation, so field LCP drops to near zero for the pages they serve:
- **Back/forward cache.** Test: DevTools > Application > Back/forward cache > Run test (it labels actionable blockers); in the field, the `NotRestoredReasons` API. Blockers to remove: `unload` listeners (desktop Firefox skips bfcache; Chrome no longer fires `unload` except on iOS: use `pagehide`, and `Permissions-Policy: unload=()` to block third-party ones); `Cache-Control: no-store` on the HTML (Chrome still excludes those pages; use `no-cache` or `max-age=0` unless the page holds sensitive data); open IndexedDB transactions, in-flight `fetch`, WebRTC (close in `pagehide`, reopen in `pageshow`; Chrome 149+ and Safari no longer block on open WebSockets); a non-null `window.opener` (use `rel="noopener"`). Probe: `unload-listener`.
- **Speculation rules** (Chromium): prefetch or prerender likely next pages.
```html
<script type="speculationrules">
{ "prerender": [{ "where": { "href_matches": "/*" }, "eagerness": "moderate" }] }
</script>
```
Eagerness: `conservative` on pointer/touch down; `moderate` after a 200 ms hover on desktop (viewport heuristics on mobile since August 2025); `eager` after a 10 ms hover (viewport on mobile since January 2026); `immediate` at once. Chrome caps them: `immediate` 50 prefetches / 10 prerenders; `eager`/`moderate` 2 prerenders (FIFO, the oldest is cancelled). Exclude logout, add-to-cart and other state-changing GET links from `href_matches`. The server sees `Sec-Purpose: prefetch;prerender`; delay analytics until `document.prerendering` is false (`prerenderingchange`), or page views are double counted. `web-vitals` (3.1+) already reports from activation.

## Lighthouse 13 (verified 2026-12; 13.9 latest)
- Requires Node >= 22.19.
- 16 legacy performance audits were replaced by insight audits (for example `layout-shifts` -> `cls-culprits-insight`, `render-blocking-resources` -> `render-blocking-insight`); 8 audits were removed (`first-meaningful-paint`, `font-size`, `offscreen-images`, `third-party-facades`, ...). Scoring is still metric-based.
- CI assertions keyed on old audit ids break after upgrading: update them, do not pin Lighthouse 12.
- Run 3-5 times and take the median; single runs vary.

## Verify
- Lab budgets: `smoke.mjs --audit` PASS/FAIL against configured budgets; Lighthouse JSON with metric values quoted.
- Interaction latency in lab: Playwright trace of the interaction plus long tasks count; label as lab.
- Field: p75 per metric from RUM after deploy; until then NOT_RUN(not_applicable).
- No browser in sandbox: NOT_RUN(unavailable); still run `bundle.mjs` (needs only the build).

## Sources
- https://web.dev/articles/vitals/
- https://developer.chrome.com/docs/modern-web-guidance/guides/performance/identify-inp-causes
- https://developer.chrome.com/blog/lighthouse-13-0
- https://raw.githubusercontent.com/GoogleChrome/web-vitals/main/CHANGELOG.md
- https://web.dev/articles/find-slow-interactions-in-the-field
- https://web.dev/articles/bfcache
- https://developer.chrome.com/docs/web-platform/prerender-pages
