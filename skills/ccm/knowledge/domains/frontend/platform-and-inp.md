# Web platform primitives, LCP, INP and bfcache: what to stop shipping in JavaScript, and how to fix slow pages

> Read when: building dialogs, menus, tooltips, selects, tabs, transitions or responsive components; choosing whether a CSS/HTML feature is safe to use; LCP is slow or the back button reloads; INP is poor (field data > 200 ms) or a click/keypress "feels laggy"; a UI library is being added only for overlays or positioning. Verified: 2026-12-21.

## Baseline in one paragraph
"Baseline Newly available" = the feature works in the current stable Chrome, Edge, Firefox and Safari. "Widely available" = 30 months after that. Default policy for a product with ordinary audiences: use Widely available freely; use Newly available with a fallback that keeps the task possible (progressive enhancement), never one that hides content; anything not Baseline only behind `@supports` / feature detection. Check status on webstatus.dev or MDN's Baseline banner, not on memory: 2026 moved several big features.

## Statuses that changed in 2026 (web.dev monthly digests, cross-checked with web-features 3.51 on 2026-12-21)
| Feature | Status | What it replaces |
|---|---|---|
| CSS anchor positioning (`anchor-name`, `position-anchor`, `position-area`, `position-try`) | web.dev's Jan 2026 post called it Baseline with Firefox 147, but current web-features (3.51) dates Newly available to 2026-12-08 (Chrome 157, Firefox 162, Safari 27): treat Safari 26 as unsupported and keep a JS fallback | Floating UI/Popper for tooltips, menus, popovers |
| Cross-document view transitions (`@view-transition { navigation: auto }`) | Newly available 2026-12-08 (Firefox 162) | SPA routers adopted only for page-transition animation |
| Scroll-driven animations (`animation-timeline: scroll()/view()`) | Newly available 2026-10-27 (Firefox 159) | Scroll listeners, IntersectionObserver-driven progress bars |
| Navigation API (`navigation.addEventListener('navigate', e => e.intercept(...))`) | Newly available Jan 2026 (Firefox 147, Safari 26.2) | History API + click hijacking in hand-rolled routers |
| `:active-view-transition` | Newly available Jan 2026 | Classes toggled around transitions |
| Container style queries (`@container style(--variant: dense)`) | Newly available May 2026 | Prop drilling a "variant" class through wrappers |
| `:open` (dialog, details) | Newly available May 2026 | `[open]` attribute selectors, state classes |
| `ToggleEvent.source` | Newly available May 2026 | Tracking which button opened a popover |
| `sibling-count()` / `sibling-index()` | `sibling-count()` Newly available Aug 2026 | JS that writes column counts or stagger delays |
| `:user-invalid` | Widely available May 2026 | "touched" flags for showing errors after blur |
| CSS subgrid, `contain-intrinsic-size` | Widely available Mar 2026 | Duplicated grid templates, layout-shift hacks for lazy sections |
| Declarative Shadow DOM | Widely available Aug 2026 | Client-only web components that flash unstyled on SSR |
| Customizable select (`appearance: base-select`, `::picker(select)`, `<selectedcontent>`) | Not Baseline: progressive enhancement only | Custom listbox widgets (degrades to the native dropdown; keep option text meaningful alone) |
Interop 2026 targets anchor positioning, container style queries, dialogs and popovers, scroll-driven animations, view transitions (same- and cross-document) and the Navigation API, so remaining engine bugs there are being fixed through 2026: test the exact behaviour you rely on in Firefox and Safari.

## Overlay decision table
| UI | Primitive | Why |
|---|---|---|
| Modal (blocks the page, needs an answer) | `<dialog>` + `showModal()` | Top layer, background made inert, Esc closes, focus moves in and returns. Do not build a focus trap by hand. |
| Menu, dropdown, toast, non-modal panel | `popover` attribute (`popover="auto"` light-dismisses; `manual` for toasts) + `popovertarget` on the button | Top layer (no z-index wars, escapes `overflow: hidden`), light dismiss, Esc, accessible expanded state wired by the browser |
| Tooltip / anchored panel | popover + anchor positioning (`position-try-fallbacks: flip-block, flip-inline`) | Repositions on scroll/resize with no JS; flips at viewport edges |
| Disclosure / accordion | `<details>`/`<summary>` (`name` groups them into an exclusive accordion) | Keyboard, find-in-page and state for free |
| Tabs | Still needs ARIA (`role="tablist"` etc.) and roving tabindex | No native tabs element |
Traps: a popover is not modal and does not trap focus, so never use it for a form the user must finish; a `<dialog>` opened with `show()` (not `showModal()`) is not modal either; `display: flex` on a closed `<dialog>` makes it visible: style `dialog[open]` or `:open`. Animating entry/exit of top-layer elements needs `@starting-style` plus `transition-behavior: allow-discrete` on `display` (and `overlay`, Chromium only; elsewhere the exit animation is just skipped).

## Framework friction
- React 19 renders `popover`, `popovertarget` and `<dialog>` fine; call `ref.current.showModal()` in an effect or handler, and keep `open` state in sync through the `close`/`toggle` events (the user can close with Esc without your state knowing).
- SSR: overlays rendered closed in HTML are fine; never call `showModal()` during render.
- Component libraries that portal to `document.body` fight the top layer: a library dropdown inside a native modal `<dialog>` renders behind it unless the library supports a container or top-layer mode.

## INP: symptom to first three checks
INP is the worst (roughly p98 per page) interaction latency of a visit, reported at p75 of visits; good ≤ 200 ms, poor > 500 ms. Each interaction = input delay + processing duration + presentation delay. Get the split from the field before touching code: `web-vitals/attribution` (v6: soft navigations opt-in with `{ reportSoftNavs: true }`, Chromium 151+ only; `includeProcessedEventEntries` now defaults to false) `onINP` gives `interactionTarget`, `inputDelay`, `processingDuration`, `presentationDelay`, `longAnimationFrameEntries`, `longestScript`, `totalStyleAndLayoutDuration`. Log those with the route and device class.
| Dominant part | Usual cause | First three checks |
|---|---|---|
| Input delay | Main thread busy when the user taps: hydration, third-party tags, timers, a long task started earlier | 1) LoAF scripts during the interaction (`longestScript.entry.sourceURL`) 2) is it during load (`loadState`)? hydrate less or later 3) defer/remove third-party scripts, move analytics to idle |
| Processing duration | Handler does too much synchronously: state update re-rendering a large tree, sync storage, JSON on big data | 1) React Profiler: which components re-render on the click 2) split: do the visible update first, then `await scheduler.yield()` (fallback `setTimeout(0)`) before the rest 3) `startTransition` for non-urgent state; move work to a worker |
| Presentation delay | Huge DOM / style recalculation / layout after the update | 1) DOM size (Lighthouse's large-DOM audit) and `totalStyleAndLayoutDuration` 2) `content-visibility: auto` with `contain-intrinsic-size` on off-screen sections 3) avoid layout reads after writes (forced reflow) in the handler |
Rules of thumb: a task over 50 ms is a long task; yield inside loops on a time budget (yield every ~50 ms, not every item); `scheduler.yield()` continuations run before other queued tasks, `setTimeout(0)` goes to the back of the queue. Debounce input handlers that filter big lists, and show the typed character first. Lab tools rarely reproduce INP: reproduce with the field's target element, a mid-range Android profile and 4x CPU throttling.

## LCP: split it before fixing it
LCP = TTFB + resource load delay + resource load duration + element render delay. web.dev's guide gives the healthy shape as a share of the total, not absolute times: TTFB ~40%, load delay <10%, load duration ~40%, render delay <10%. The `web-vitals` attribution build reports all four per page view (`timeToFirstByte`, `resourceLoadDelay`, `resourceLoadDuration`, `elementRenderDelay`) plus the LCP element and URL.
| Oversized part | Usual cause | First three checks |
|---|---|---|
| TTFB | Uncached SSR, slow data before the first byte, redirects, cold functions | 1) Server-Timing / tracing on the document request 2) can the shell be cached or streamed (static shell + Suspense holes) 3) redirect chain and CDN cache status |
| Resource load delay | LCP image not in the initial HTML (CSS background, client-rendered, injected by JS), lazy-loaded, or behind other requests | 1) is the URL in the HTML source? if not, `<link rel="preload" as="image" fetchpriority="high">` (Next 16: `preload` prop) 2) remove `loading="lazy"` from it (lazy LCP always adds delay) 3) `fetchpriority="high"` on that one image only: on more than one or two images it stops helping |
| Resource load duration | Bytes: wrong `sizes` (phone downloads the desktop file), no AVIF/WebP, third-party origin without `preconnect` | 1) transferred size vs rendered size 2) `sizes` matches the layout 3) CDN on the same connection, or `preconnect` |
| Element render delay | Render-blocking CSS/JS, hero rendered only after hydration, web font text waiting for the font, A/B test script hiding the page | 1) is the hero in the server HTML? 2) render-blocking requests in the waterfall 3) anti-flicker snippets and `font-display` |
Next 16 `next/image`: `priority` is deprecated; use `loading="eager"` plus `fetchPriority="high"` for an above-the-fold image, and `preload` (inserts `<link rel="preload">`, does not set priority by itself) only when the browser would discover the image late. `images.qualities` defaults to `[75]` and other `quality` values are coerced to the nearest allowed entry.

## bfcache: the free instant navigation
Back/forward cache restores a page from memory: LCP and INP of that navigation are effectively zero. What still blocks it (web.dev, updated Oct 2026):
- `unload` listeners: Chrome no longer fires `unload` (except iOS) and Firefox desktop makes such pages ineligible. Use `pagehide`; Chromium honours `Permissions-Policy: unload=()` to stop third parties adding one.
- `Cache-Control: no-store` on the HTML: still blocks in practice (Chrome work to relax it is "underway"). Use `no-cache`/`max-age=0` for HTML that is not sensitive; keep `no-store` for pages with private data.
- Open IndexedDB connections, in-flight fetches, WebRTC (and WebSocket outside Chrome 149+/Safari): close in `pagehide`/`freeze`, reopen in `pageshow`/`resume`. A non-null `window.opener`: use `rel="noopener"`.
- `beforeunload` does not block in modern browsers but is unreliable: add it only while there are unsaved changes, remove it after save.
On restore, `pageshow` fires with `event.persisted === true`: refresh time-sensitive or auth-dependent UI there (log the user out if the session cookie is gone). Test: DevTools > Application > Back/forward cache > Run test; Lighthouse has a bfcache audit; `PerformanceNavigationTiming.notRestoredReasons` reports blockers from the field in Chrome.

## Migration traps seen in reviews
- Replacing Floating UI with anchor positioning but leaving the JS `autoUpdate` loop running: two systems fight and the panel jitters. Remove one.
- `overflow: hidden` ancestors clip absolutely positioned menus; moving the menu to the top layer (popover) fixes it, a larger `z-index` never does.
- View transitions: give each `view-transition-name` a unique value per page at the moment of the transition (duplicates abort the transition); respect `prefers-reduced-motion` by disabling or shortening the animation.
- `:user-invalid` styles only after interaction; `:invalid` styles an empty required form red on first paint. Use the former for error colouring.
- Do not drop a polyfill for a Newly available feature if analytics show a meaningful share of browsers older than the support version (enterprise Safari and old Android WebViews lag).

## Sources
- Baseline monthly digests (Jan, Mar, May, Aug 2026): https://web.dev/blog/baseline-digest-jan-2026 · https://web.dev/blog/baseline-digest-mar-2026 · https://web.dev/blog/baseline-digest-may-2026 · https://web.dev/blog/baseline-digest-aug-2026
- New to the web platform in January 2026 (anchor positioning, Navigation API): https://web.dev/blog/web-platform-01-2026
- Interop 2026 focus areas: https://web.dev/blog/interop-2026
- Optimize INP: https://web.dev/articles/optimize-inp
- Break up long tasks: https://developer.chrome.com/docs/modern-web-guidance/guides/performance/break-up-long-tasks
- Branded select styling: https://developer.chrome.com/docs/modern-web-guidance/guides/forms/branded-select-styling
- web-vitals library (attribution build): https://github.com/GoogleChrome/web-vitals ; v6 changelog: https://raw.githubusercontent.com/GoogleChrome/web-vitals/main/CHANGELOG.md
- Optimize LCP (subparts): https://web.dev/articles/optimize-lcp ; bfcache: https://web.dev/articles/bfcache ; notRestoredReasons: https://developer.mozilla.org/en-US/docs/Web/API/PerformanceNavigationTiming/notRestoredReasons
- Next.js Image component (Next 16 `preload`, `priority` deprecated, `qualities`): https://nextjs.org/docs/app/api-reference/components/image
