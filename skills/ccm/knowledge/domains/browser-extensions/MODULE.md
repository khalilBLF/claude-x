# Browser extensions (Manifest V3: Chrome, Firefox, Edge, Safari)

> Load when: `manifest.json` with `manifest_version`, `wxt.config.*`, `plasmo` or `@crxjs` in package.json, `chrome.*`/`browser.*` extension APIs, content scripts, service worker background, store submission. Skip when: a normal web app or a PWA. Pairs with: `../security/MODULE.md`, `../testing/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. `node "${CLAUDE_SKILL_DIR}/kit/stack.mjs"`; framework (`wxt`, `plasmo`, `@crxjs/vite-plugin`) and its version.
2. The effective manifest (source or built, e.g. `.output/chrome-mv3/manifest.json`): `permissions`, `host_permissions`, `optional_*`, `content_scripts[].matches`, `web_accessible_resources`, `content_security_policy`, `background`, `externally_connectable`.
3. Every `runtime.onMessage`, `onMessageExternal`, `onConnect`, `window.addEventListener('message'`: who can send, what it triggers.
4. Sinks in content scripts and extension pages: `innerHTML`, `insertAdjacentHTML`, `outerHTML`, `dangerouslySetInnerHTML`, `eval`, `new Function`.
5. Module-level mutable state in the background script (lost when the worker stops).
6. Target browsers and store IDs: `browser_specific_settings.gecko.id`, Firefox `data_collection_permissions`, Safari Xcode project.
7. Previous released manifest (git tag): any permission added since then?

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Manifest | MV3 for every browser (Chrome removed MV2, including the enterprise policy, in Chrome 139) | None for new work |
| Framework | WXT 0.21 (verified 2026-12, MIT): file-based entrypoints, per-browser manifests, zip/submit | Tiny single-file extension: plain Vite or none |
| Plasmo | Avoid for new projects: no npm release since 2025-05 (verified 2026-12) | Existing Plasmo project that works: keep, plan migration |
| API namespace | `browser.*` with promises: native in Firefox/Safari and Chrome 148+ (all contexts from 152) | Supporting Chrome < 148: `webextension-polyfill` (no-op on 148+) |
| Background | Chrome: `background.service_worker`; Firefox: event page `background.scripts`; Safari: either | Generate one manifest per browser (WXT does) |
| State | `storage.session` (memory, survives worker restarts), `storage.local` (disk), `storage.sync` (small prefs only) | Large/structured: IndexedDB |
| Network rules | `declarativeNetRequest` static rulesets + dynamic/session rules | Firefox MV3 keeps blocking `webRequest` |
| DOM in background | Chrome `offscreen` document (clipboard, audio, DOMParser) | Firefox event pages have a DOM |
| Unit tests | Vitest + WXT `WxtVitest` plugin, `fakeBrowser` (in-memory APIs) | |
| E2E | Playwright, Chromium persistent context, `channel: 'chromium'` (headless OK) | Firefox: `web-ext run` (needs display) |

## Rules
1. No remotely hosted code: every executed script ships in the package; no `eval`, `new Function`, remote `<script>`, or `scripting.executeScript` of fetched strings (Chrome Web Store and AMO policy; MV3 CSP enforces most of it).
2. Extension page CSP `script-src` stays `'self'` (plus `'wasm-unsafe-eval'` only for WebAssembly); configure bundlers to emit no eval-based source maps.
3. Register every event listener synchronously at top level of the background script; a listener added after an `await` is missed when the worker wakes for that event.
4. Keep no state in background globals: Chrome stops the worker after 30 s idle, a 5 min single event, or a 30 s fetch wait. Persist to `storage.session`/`storage.local`; use `alarms` (30 s minimum period since Chrome 120), not `setInterval`.
5. Request the narrowest permissions: `activeTab` + `scripting` before broad hosts; `optional_host_permissions` requested inside a user gesture at the moment of need; no `<all_urls>` unless it is the product.
6. Users can revoke host access any time (Chrome and Firefox): check `permissions.contains()` before acting, degrade gracefully.
7. Messages from content scripts are untrusted (they share a process with a possibly hostile page): check `sender.id === browser.runtime.id`, `sender.tab`/`sender.url` origin, validate schema, keep privileged actions in the background.
8. Never put page-derived or remote strings into HTML sinks; build DOM with `textContent`, render injected UI in a closed Shadow DOM.
9. Leave `externally_connectable` and `onMessageExternal` off unless required, then exact origins/IDs only.
10. No API keys or secrets in the package (anyone can download and unzip it); call your backend with per-user auth.
11. `web_accessible_resources` minimal, each with tight `matches` (they enable fingerprinting and clickjacking).
12. Content scripts stay in the isolated world; `world: "MAIN"` only to touch page JS, and then it gets nothing privileged.
13. Adding a permission that shows a warning disables the extension on Chrome until the user re-approves: treat new permissions as a product decision, list them in the PR.
14. Every store upload needs a higher `version`; Firefox submissions need `gecko.id`, and new Firefox extensions must declare `data_collection_permissions` (since 2025-11-03).

**Expert moves:**
- Diff the built manifest's permissions against the last release in CI; a new warning permission is a product decision, not a refactor.
- `activeTab` + `scripting` first; `optional_host_permissions` requested in the click handler before any `await`.
- Design the worker as stateless: every handler reads `storage.session`, long jobs checkpoint and resume from `alarms`.
- Content scripts are idempotent and SPA-aware (re-init on route change, teardown on unload), with selectors in one module tested against saved page fixtures.
- Injected UI in a closed shadow root with `all: initial`, overlays in the top layer (`popover`/`dialog`), never `z-index` wars.
- Send plain JSON in messages: Chrome uses JSON unless the manifest opts into `"message_serialization": "structured_clone"` (148+); Firefox/Safari always clone.
- Tokens in `storage.session` or the background only: `storage.local`/`sync` are readable by content scripts.
- One Playwright test that loads the built extension in Chromium runs on every PR.

## Patterns
**Validated message handler (Chrome 148+/Firefox/Safari may return a Promise):**
```ts
browser.runtime.onMessage.addListener((msg, sender) => {   // top level, synchronous registration
  if (sender.id !== browser.runtime.id) return;             // not ours
  const m = Msg.safeParse(msg); if (!m.success) return;     // zod schema per message type
  if (m.data.type === 'saveNote') return saveNote(m.data.note, sender.tab?.id); // Promise -> response
});
// Older Chrome: return true and call sendResponse asynchronously instead of returning a Promise.
```

**Worker-safe state:**
```ts
const KEY = 'session:counter';
browser.alarms.create('sync', { periodInMinutes: 5 });          // survives worker shutdown
browser.alarms.onAlarm.addListener(async (a) => {
  if (a.name !== 'sync') return;
  const { [KEY]: n = 0 } = await browser.storage.session.get(KEY);
  await browser.storage.session.set({ [KEY]: n + 1 });
});
```

**Optional host permission at point of use (must be in a click handler):**
```ts
button.onclick = async () => {
  const ok = await browser.permissions.request({ origins: ['https://api.example.com/*'] });
  if (!ok) showExplainer();
};
```

**declarativeNetRequest static rule (rules/block.json, referenced from `declarative_net_request.rule_resources`):**
```json
[{ "id": 1, "priority": 1, "action": { "type": "block" },
   "condition": { "urlFilter": "||tracker.example^", "resourceTypes": ["script", "xmlhttprequest"] } }]
```
Redirects and header changes also need host permissions for the affected URLs.

**Injected UI:** create a host element, `attachShadow({ mode: 'closed' })`, put your styles inside the shadow root (no page CSS bleed), fill with `textContent`. RTL Arabic UIs: set `dir` on your root; the page's `dir` does not apply inside the shadow root unless inherited.

**Old -> new:** MV2 background page -> service worker (Chrome) / event page (Firefox); blocking `webRequest` -> `declarativeNetRequest` on Chrome; `tabs.executeScript({code})` -> `scripting.executeScript({files|func})`; `getBackgroundPage()` -> messaging; `chrome.*` callbacks -> `browser.*` promises (Chrome 148); `return true` + `sendResponse` -> return a Promise (Chrome 148).

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| Event fires only sometimes, never after idle | Listener registered after an `await` or inside a callback | Register at top level synchronously |
| State resets randomly | Worker terminated after 30 s idle; globals lost | `storage.session`/`storage.local`; alarms |
| "message port closed before a response was received" | Async handler without `return true` (Chrome < 148) or no return at all | Return a Promise (148+) or `return true` and call `sendResponse` |
| "Refused to evaluate a string as JavaScript" | MV3 CSP; bundler eval source maps; library uses `new Function` | Non-eval devtool; replace the library |
| Cross-origin fetch fails in content script | Content scripts follow page CORS | Fetch in background with host permission |
| Works in Chrome, fails to load in Firefox | `background.service_worker` only; no gecko id | Per-browser manifest with `background.scripts`; add `gecko.id` |
| "Extension context invalidated" after update | Old content scripts orphaned in open tabs | Detect via `runtime.id` check, tear down; re-inject on `onInstalled` with `scripting.executeScript` |
| Content script missing in tabs open before install | Declarative scripts inject on navigation only | Inject on `onInstalled` |
| `permissions.request` rejects or no prompt | Called outside a user gesture | Call directly in the click handler, before any `await` |
| Users report extension "disabled" after update | New warning-level permission added | Make it optional, or ship with release notes |
| DNR rule ignored | Missing `resourceTypes`, priority clash, or host permission for redirect | Add types, check priorities, add hosts |
| Store rejection | Remote code, obfuscation, broad permissions, missing privacy policy or data declaration | Fix per policy; minify is allowed, obfuscation is not |
| Playwright cannot load the extension | Branded Chrome/Edge removed side-load flags; not a persistent context | Bundled Chromium, `launchPersistentContext`, `channel: 'chromium'` |

## Security
General: `../security/MODULE.md`. Extension-specific:
- **Privilege escalation via messages:** a hostile page controls the content script environment it runs next to; background validates sender and schema and owns all privileged calls.
- **XSS into pages or extension pages:** no HTML sinks with untrusted data; Shadow DOM UI; strict CSP on extension pages.
- **`postMessage` bridge to page JS:** check `event.source === window`, a random channel token, and schema; never trust page-supplied URLs or selectors for privileged actions.
- **Token storage:** `storage.session` (not exposed to content scripts by default) for short-lived tokens; never `localStorage` of the page; OAuth via `identity.launchWebAuthFlow`.
- **Supply chain/account takeover:** updates auto-push to every user: 2FA on store accounts, pinned lockfile, review dependency updates, no build-time downloads of code.
- **Data minimization:** browsing activity collection is prohibited unless it is the disclosed user-facing feature; privacy policy linked in the store when any user data is handled.

## Performance
Measure: DevTools on a target page (content script cost in the Performance panel), the service worker inspector from `chrome://extensions`, `performance.now()` marks around injection.
1. Narrow `content_scripts.matches`; `run_at: "document_idle"` unless you must run earlier; lazy-import heavy UI on first use.
2. Throttle `MutationObserver` work (observe a subtree, batch with `requestAnimationFrame`); never scan the whole DOM per mutation.
3. Avoid waking the worker constantly (tight alarms, chatty messaging); batch messages.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Types, lint, unit (fake browser) | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` | PASS/FAIL; no tests = NOT_RUN(empty) |
| Builds per browser | `npx wxt build -b chrome`, `npx wxt build -b firefox`, `npx wxt zip` (check flags with `--help`) | PASS/FAIL |
| Firefox lint | `npx web-ext lint --source-dir <firefox build dir>` | PASS/FAIL (warnings reviewed) |
| Permission diff | compare built manifest permissions with the last released tag | New warning permission = flag in PR, not silent PASS |
| Popup/options UI | serve the page with a fake `browser`; `node "${CLAUDE_SKILL_DIR}/kit/flow.mjs"`, `visual.mjs`, `rtl.mjs` | PASS/FAIL for UI only |
| E2E in Chromium | Playwright persistent context, `channel: 'chromium'`, headless; get the worker via `waitForEvent('serviceworker')` | PASS/FAIL; NOT_RUN(unavailable) if the Chromium download is blocked |
| Firefox E2E | `web-ext run` needs a display | NOT_RUN(unavailable) in a headless sandbox |
| Safari | `xcrun safari-web-extension-converter` + Xcode on macOS | NOT_RUN(unavailable) on Linux |
| Store review | submission is the user's account action | NOT_RUN(skipped); provide zip + permission justifications |

## Review checklist
- [ ] No new permission or host without a written justification; optional where possible
- [ ] No remote code, eval, `new Function`, or eval source maps
- [ ] Background listeners registered at top level; no state in globals
- [ ] Timers use `alarms`; long work survives worker restart
- [ ] Every message handler checks sender and validates schema
- [ ] No untrusted data in HTML sinks; injected UI in Shadow DOM
- [ ] `externally_connectable`, `web_accessible_resources` minimal with exact matches
- [ ] No secrets in the package
- [ ] Runtime check for revoked host permissions
- [ ] Per-browser manifests build; Firefox has `gecko.id` and `data_collection_permissions`
- [ ] Version bumped; zip built from a clean checkout
- [ ] Unit tests with fake browser plus at least one Playwright extension test

## Go deeper
- `mv3-apis-and-limits.md`: open for declarativeNetRequest limits, userScripts, offscreen, side panel, storage quotas, JSON messaging, worker lifetime edge cases, store review.
- `content-scripts-on-real-pages.md`: open for SPAs, late or changing elements, injected UI vs page CSS and z-index, React input filling, MAIN-world bridges, iframes, many tabs, host-page CSP.
- Sibling domains: `pwa-offline` (page service workers), `web-scraping` (crawling is not an extension job), `security`, `testing`, `desktop`.

## Sources
- Chrome: extension service worker lifecycle: https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle (CC-BY-4.0; facts and ideas adapted)
- Chrome: Manifest V2 support timeline: https://developer.chrome.com/docs/extensions/develop/migrate/mv2-deprecation-timeline (CC-BY-4.0; facts)
- Chrome: `browser` namespace (Chrome 148): https://developer.chrome.com/docs/extensions/develop/concepts/browser-namespace (CC-BY-4.0; facts)
- Chrome Web Store program policies: https://developer.chrome.com/docs/webstore/program-policies/policies (facts)
- Firefox MV3 migration guide: https://extensionworkshop.com/documentation/develop/manifest-v3-migration-guide/ (facts)
- Mozilla: data collection consent for new extensions (2025-10-23): https://blog.mozilla.org/addons/2025/10/23/data-collection-consent-changes-for-new-firefox-extensions/ (facts)
- Playwright: Chrome extensions: https://playwright.dev/docs/chrome-extensions (Apache-2.0; recipe adapted)
- WXT: https://wxt.dev/ (MIT)
- Structured clone messaging (Chrome 148): https://developer.chrome.com/blog/structured-clone-messaging (facts)
- npm, checked 2026-12-21 (wxt 0.21.5, plasmo 0.90.5 from 2025-05-17, webextension-polyfill 0.12.0, web-ext 10.10.0, @playwright/test 1.66.1): https://registry.npmjs.org/
