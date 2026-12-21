# Content scripts on real pages (SPAs, injected UI, page-world bridges)
> Read when: a content script must work on sites you do not control: single-page apps that never reload, elements that appear late or change class names, injected panels hidden behind page z-index or restyled by page CSS, filling inputs in React/Vue apps, talking to page JavaScript, iframes, many tabs, or breakage after the site redesigns. Verified 2026-12-19 on developer.chrome.com (scripting API).

`MODULE.md` holds the security rules (untrusted messages, no HTML sinks); `mv3-apis-and-limits.md` holds API limits and messaging facts. This file is the engineering that makes content scripts survive on hostile, changing pages.

## 1. Choose how the script gets in
| Need | Mechanism | Notes |
|---|---|---|
| Always on a fixed set of sites | manifest `content_scripts` | injected on navigation only: tabs already open at install get nothing until reload (inject them on `onInstalled`) |
| Sites chosen by the user at runtime | `scripting.registerContentScripts` (Chrome 96+) | `persistAcrossSessions` defaults to true; registration fails atomically if an id already exists, so `getRegisteredContentScripts` first |
| Only when the user clicks | `activeTab` + `scripting.executeScript({ files })` | no install warning; `func` arguments must be JSON-serializable |
| Before the page's own scripts run | `run_at: "document_start"`, or `injectImmediately: true` (102+, still not guaranteed before load) | keep this tiny: the DOM is mostly empty |
| Frames with `about:blank`, `data:` or `blob:` URLs | `matchOriginAsFallback` (119+) with `all_frames` | otherwise those frames are skipped silently |
- `all_frames: true` multiplies cost by every ad and widget iframe; prefer the top frame and target specific frames by `frameId`.
- Default world is `ISOLATED`: same DOM, separate JavaScript globals. Use `MAIN` only for code that must touch page objects, and give it nothing privileged (MODULE.md rule 12).

## 2. Single-page apps: the script runs once, the page changes forever
- A content script runs once per document. Gmail, YouTube, X, Facebook and most dashboards change "pages" with the History API, so your init code never runs again.
- Detect route changes reliably: the background listens to `webNavigation.onHistoryStateUpdated` (needs the `webNavigation` permission, low warning) and messages the tab; or in the content script, observe a stable container with a `MutationObserver` and compare `location.href` on each batch.
- Make init idempotent: mark your injected root (`data-myext-root`), tear down observers and listeners from the previous route, then mount again. Without teardown, each navigation adds a duplicate button and leaks memory.
- Wait for elements with a `MutationObserver` plus a timeout (for example 10 s), not `setInterval` polling: polling burns CPU in every open tab.

## 3. Selectors that survive redesigns
- Order of preference: stable attributes (`data-testid`, `aria-label`, `role`, `name`, `href` patterns) -> structural position relative to a landmark -> visible text. Hashed class names (`.css-1x2y3z`, `.sc-abc`) change on every deploy.
- Keep all selectors for a site in one module with a version note, so a redesign is a one-file fix.
- Fail soft and visibly: if the anchor is missing, do nothing on the page, log once, and (if the user opted in) count the miss so you learn about a redesign before the reviews do.
- Save real page snapshots (HTML fixtures) and run selector tests against them in CI; refresh fixtures when the site changes.

## 4. Injected UI that the page cannot break
- Mount into a shadow root (`attachShadow({ mode: 'closed' })`) on your own host element; put a reset at the top of the shadow styles (`:host { all: initial; }`) because inherited properties (font, color, line-height, direction) still cross the boundary.
- Fonts: `@font-face` declared inside a shadow root is not applied reliably across browsers (the css-scoping `font-face-00x` web-platform tests fail in Chrome and Firefox and pass in Safari; Mozilla bug 1884865). Declare it once at document level with a unique family name, served from `web_accessible_resources`, and reference it inside the shadow root.
- Stacking: instead of an arms race with `z-index: 2147483647`, render overlays in the top layer: `popover` elements (`showPopover()`) or `<dialog>.showModal()` sit above every page stacking context and `overflow: hidden` ancestor.
- Arabic/RTL: set `dir` on your own root; do not inherit the page's direction.
- Frameworks: WXT `createShadowRootUi` (and similar helpers) handle CSS injection into the shadow root; with plain Vite, import CSS as a string and inject it into the shadow root, not `document.head` (that restyles the host page).
- Side panel or popup instead of in-page UI whenever the feature does not need to sit next to page content: zero conflict with page CSS and no per-tab cost.

## 5. Driving inputs in React, Vue and similar apps
- Setting `input.value = 'x'` changes the DOM but not the framework's state: the next render wipes it or the form submits the old value. React tracks the value through the native setter.
- Pattern: call the native setter, then dispatch the event the framework listens to:
```ts
const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
setter.call(input, text);
input.dispatchEvent(new Event('input', { bubbles: true }));
```
  Use `HTMLTextAreaElement.prototype` for textareas and `change` for selects and checkboxes. For rich editors (contenteditable, Draft.js, ProseMirror) use `document.execCommand('insertText', ...)` or the editor's paste path; direct DOM edits desync them.
- Never auto-submit forms or click purchase/send buttons for the user without an explicit action in your UI; stores treat silent actions on the user's behalf as policy violations.

## 6. Talking to page JavaScript
- From the isolated world you cannot see page globals. Inject a `MAIN`-world script (manifest `world: "MAIN"` or `executeScript({ world: 'MAIN' })`) and bridge with `CustomEvent`s or `window.postMessage`.
- Bridge rules: a random per-session channel token generated by the isolated side, `event.source === window` checks, schema validation on every message, and only data flows across, never commands that trigger privileged actions without validation in the background.
- Assume the page can read, forge and replay anything on the bridge; the MAIN world is the page's territory.
- Firefox: the isolated world sees page objects through Xray wrappers; use `window.wrappedJSObject` to read page values and `cloneInto`/`exportFunction` to hand objects or functions to the page.

## 7. Many tabs, long sessions
- Every matching tab runs a copy: budget idle CPU at zero (no timers, observers scoped to a subtree, work batched in `requestAnimationFrame` or `requestIdleCallback`).
- Use `IntersectionObserver` to decorate only visible items in infinite lists instead of scanning the whole feed on each mutation.
- Shared state across tabs: `storage.onChanged` (not page `localStorage`), with small values; heavy data stays in the background or IndexedDB.
- After an extension update, old content scripts in open tabs are orphaned: check `chrome.runtime?.id` before each API call; when it is gone, disconnect observers and remove your UI.

## 8. Host-page security policies
- Your content script's own code is not blocked by the page CSP, but anything you inject into the page DOM is: inline `<script>`, `<style>` with nonces, remote images or fonts. Ship assets inside the extension and reference them via `runtime.getURL` with matching `web_accessible_resources` entries.
- Pages with strict CSP and Trusted Types (large Google properties, banking sites) also break naive `innerHTML` use: build DOM with `createElement`/`textContent`, which you should do anyway (MODULE.md rule 8).
- Safari: the page CSP can block styles an extension inserts into a shadow tree (WebKit bug 291734, still open); test injected UI in Safari on strict-CSP sites.
- Sites that set `X-Frame-Options`/`frame-ancestors` cannot be iframed into your popup or side panel; open a tab or use the site's API instead of stripping headers.

## 9. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Works on first load, gone after clicking around | SPA navigation not detected | init not re-run on route change | anchor element replaced, observer attached to the old node |
| Button injected twice or more | init not idempotent | listener per navigation never removed | script both declared and registered dynamically |
| Typed value disappears or form sends empty | `.value` set without native setter + `input` event | framework uses `change`/`blur` | rich-text editor needs `insertText` |
| Panel hidden under page header | stacking context of an ancestor | `overflow: hidden` parent | move to top layer (`popover`/`dialog`) |
| Panel styled like the page | styles not in shadow root | missing `all: initial` reset | CSS injected into `document.head` |
| Font missing in injected UI | `@font-face` inside shadow root | font file not web-accessible | page CSP blocks the font URL |
| Breaks after the site's redesign | hashed class selectors | no fixture tests | no miss telemetry |
| Page slows down with extension on | observer on `document` with `subtree` doing heavy work | timers in every tab | `all_frames` on ad iframes |
| "Extension context invalidated" errors | orphaned script after update | no `runtime.id` guard | re-injection on `onInstalled` missing |

## Sources
- Chrome `scripting` API reference (registerContentScripts, persistAcrossSessions, ExecutionWorld, matchOriginAsFallback, injectImmediately): https://developer.chrome.com/docs/extensions/reference/api/scripting
- Mozilla bug 1884865 (css-scoping font-face WPT results per browser): https://bugzilla.mozilla.org/show_bug.cgi?id=1884865
- WebKit bug 291734, "CSP blocks styles inserted into a shadow tree by an extension" (open): https://bugs.webkit.org/show_bug.cgi?id=291734
