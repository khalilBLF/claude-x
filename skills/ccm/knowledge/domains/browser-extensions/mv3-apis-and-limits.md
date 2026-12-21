# MV3 APIs, hard limits and release traps

> Read when: designing an MV3 feature that touches network rules (declarativeNetRequest), user scripts, side panel, offscreen documents, storage quotas, messaging, OAuth, updates, or store review; or when something works unpacked and fails after publishing. Verified: 2026-12-21 on developer.chrome.com API reference pages, the Chrome extensions "What's new" page and the structured-clone post.

## Pick the right surface
| Need | Use | Not |
|---|---|---|
| Block/redirect/modify requests | `declarativeNetRequest` rules | blocking `webRequest` (Chrome MV3: gone; Firefox: still supported) |
| Run user-provided scripts (userscript manager) | `userScripts` API | `eval`/`new Function` (CSP + remote-code policy) |
| Persistent UI beside the page | `sidePanel` | injecting an iframe into every page |
| DOM, audio, clipboard, `DOMParser` from the background | one offscreen document | keeping a hidden tab open |
| One-off injection on click | `activeTab` + `scripting.executeScript({ files \| func })` | broad host permissions + `content_scripts` |
| Periodic work | `alarms` (30 s minimum; names over 1024 bytes throw from Chrome 150) | `setInterval` in the worker |
| Public suffix / registrable domain of a URL | `browser.publicSuffix` (Chrome 153+) | a bundled, stale PSL copy |
| Item in the tab strip's right-click menu | `contextMenus` with the `"tab"` context (Chrome 150+) | a page-level menu item |
| OAuth | `identity.launchWebAuthFlow` (redirect `https://<extension-id>.chromiumapp.org/`) | opening a tab and scraping the token from the URL |

## declarativeNetRequest numbers (Chrome constants)
| Limit | Value |
|---|---|
| Static rules guaranteed per extension (`GUARANTEED_MINIMUM_STATIC_RULES`) | 30,000 (more from a shared global pool, not guaranteed) |
| Static rulesets declared / enabled at once | 100 / 50 |
| Disabled individual static rules | 5,000 |
| Dynamic rules / of which "unsafe" | 30,000 / 5,000 |
| Session rules / of which "unsafe" | 5,000 / 5,000 |
| Regex rules (all types together) | 1,000, each < 2 KB compiled |
| `getMatchedRules()` calls | 20 per 10 minutes |
"Safe" = `block`, `allow`, `allowAllRequests`, `upgradeScheme`; `redirect` and `modifyHeaders` count against the unsafe caps.

Rule semantics that bite:
- Within one extension: higher `priority` wins; on equal priority the order is allow/allowAllRequests > block > upgradeScheme > redirect. Across extensions: block > redirect/upgradeScheme > allow. Browsers agreed not to standardize ties beyond that: always set explicit priorities.
- `isUrlFilterCaseSensitive` defaults to false. Prefer `requestDomains`/`initiatorDomains` over regex (faster, no regex cap).
- `declarativeNetRequest` permission grants block/allow without host access (but shows a warning); `declarativeNetRequestWithHostAccess` acts only where you hold host permissions. Redirect and header changes need host access for the affected URLs.
- `updateDynamicRules({ removeRuleIds, addRules })` in one call is atomic; rule ids must be unique per scope. Persist your own id allocator; reuse after removal is fine.
- Debug: `declarativeNetRequestFeedback` + `onRuleMatchedDebug` works only unpacked; ship without it.
- Missing `resourceTypes` on a rule means "all except main_frame" for most actions: blocking `main_frame` must be explicit.

## userScripts (userscript managers only)
- Users must enable it: Chrome 138+ a per-extension "Allow User Scripts" toggle on the details page; earlier, Developer mode. Needs `"userScripts"` permission and host permissions.
- Detect, do not assume: wrap `browser.userScripts.getScripts()` in try/catch; with the toggle off on 138+, `browser.userScripts` is undefined. Show in-product instructions when unavailable.
- `execute()` (one-shot injection) is Chrome 135+; `worldId`/multiple worlds Chrome 133+. `configureWorld({ csp, messaging })` sets the USER_SCRIPT world CSP (default: isolated-world CSP); that world is exempt from the page CSP.
- Store policy still applies: the scripts are user-supplied; your own feature code must ship in the package.

## Offscreen document
- One per extension at a time (one per profile in split incognito). Only `runtime` is available inside: talk to it by messaging.
- `reasons` must be honest (CLIPBOARD, DOM_PARSER, AUDIO_PLAYBACK, BLOBS, USER_MEDIA, WORKERS, ...). AUDIO_PLAYBACK closes after 30 s without audio; other reasons have no lifetime limit.
- Before `createDocument`, check existence: `offscreen.hasDocument()` (Chrome 150+) or `runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })` (116+). Creating a second one throws; guard against two concurrent creates with an in-flight promise.
- Clipboard: the offscreen page states that from Chrome 157 the worker can write via `navigator.clipboard` with `clipboardWrite`; before that, offscreen with CLIPBOARD.

## Side panel
- `side_panel.default_path` in the manifest; `setPanelBehavior({ openPanelOnActionClick: true })` to open from the toolbar icon (then `action.onClicked` does not fire).
- `sidePanel.open({ tabId | windowId })` (116+) only in response to a user action (action click, command, context menu, click in a page/content script); calling it after an `await` loses the gesture.
- Per-tab panels: `setOptions({ tabId, path, enabled })`; a tab-specific panel and the default with the same path are separate instances (state not shared: keep it in storage).
- `close()` and `onOpened` are Chrome 141+, `onClosed` 142+: feature-detect.

## Storage quotas (Chrome)
| Area | Quota | Notes |
|---|---|---|
| `storage.local` | 10 MB (5 MB in Chrome <= 113) | `unlimitedStorage` lifts it; cleared on uninstall |
| `storage.sync` | 100 KB total, 8 KB per item, 512 items; 120 writes/min, 1,800/hour | throws when exceeded: debounce writes, store prefs only |
| `storage.session` | 10 MB (1 MB in <= 111), in memory | cleared on disable, reload, update and browser restart; hidden from content scripts unless `setAccessLevel('TRUSTED_AND_UNTRUSTED_CONTEXTS')` |
Bulk data: IndexedDB in the extension origin. Never put tokens in `storage.local` if content scripts can read it and the page is hostile: tokens belong in `storage.session` (default access) or the background only.

## Messaging facts
- Chrome serializes messages as JSON by default: `Map`, `Set`, `Date`, `undefined`, class instances and `ArrayBuffer` do not survive (`undefined` becomes `null`); Firefox/Safari use structured clone, so code passing on Firefox can break on Chrome. Chrome 148+ lets you opt in with manifest `"message_serialization": "structured_clone"` (Map, Set, BigInt, Date, Error, File, Blob survive; `ArrayBuffer`s are copied, not transferred; `SharedArrayBuffer` fails; native messaging stays JSON; extensions and `externally_connectable` pages must use the same format). Below your Chrome 148 floor, keep sending plain JSON.
- Max message size 64 MiB.
- Promise-returning `onMessage` listeners: Chrome 148+ with gradual rollout (and for extensions with a DevTools page only from 152). Until your minimum Chrome is there, keep `return true` + `sendResponse`.
- Target frames explicitly: `tabs.sendMessage(tabId, msg, { frameId: 0 })`, otherwise every frame's listener races to answer.
- Long-lived ports disconnect when the tab navigates or the other end unloads; reconnect logic belongs on the content-script side.

## Service worker lifetime edge cases
- No dynamic `import()` in service workers (the web platform disallows it): bundle everything or use static imports (`"type": "module"`).
- Keep-alive is not a design: a WebSocket that exchanges messages within the 30 s window keeps the worker alive (Chrome 116+), and extension API calls reset the idle timer, but long jobs must checkpoint to storage and resume from an alarm.
- `runtime.onStartup` fires on browser start for the profile; `onInstalled` on install/update/Chrome update. Re-create context menus and dynamic state on install, not on every worker wake (duplicate id errors).
- Updates: if you register `runtime.onUpdateAvailable`, the update waits until you call `runtime.reload()`; without the listener it applies when the worker is idle. Open tabs keep old content scripts ("Extension context invalidated"): detect and tear down.

## IDs, keys and local development
- Pin the dev extension ID with the manifest `key` (public key) so OAuth redirect URIs and `externally_connectable` allowlists stay valid; strip it from the store upload if the store manages the key.
- Firefox: set `browser_specific_settings.gecko.id` before first submission; it cannot change later without a new listing.

## Store review and release
- Chrome review: most items in a few days, up to a few weeks; longer for new developers/items, broad host permissions (`<all_urls>`), sensitive execution permissions and big code changes. Obfuscation is disallowed (minification is fine). Minor violations on live items usually get 7-30 days to fix before takedown.
- Ship permission increases separately from big feature releases: a new warning permission disables the extension for existing users until they accept.
- Keep a written justification per permission and data use; the dashboard asks for them and reviewers compare them to the code.
- 2026 dashboard changes: enforcement decisions can be appealed from the Developer Dashboard (April); members can be invited to a publisher account with one of four roles, no separate account or fee (April); items can be published privately to external organisations that approve them (February).
- Release gate: build per browser from a clean checkout, diff the built manifest's permissions against the last release, `web-ext lint` the Firefox build, load the zip unpacked once (not the dev folder) before upload.

## Symptom -> first three checks
| Symptom | Check |
|---|---|
| Rule works unpacked, not after install | permission is `declarativeNetRequestWithHostAccess` without host access; ruleset not `enabled`; `resourceTypes` excludes main_frame |
| `addRules` throws | duplicate rule id; unsafe/regex cap; malformed `urlFilter` |
| Side panel does not open | not in a user gesture (after `await`); missing `windowId`/`tabId`; Chrome < 116 |
| Offscreen create throws | already exists; wrong/missing reason; concurrent creates |
| Data differs Chrome vs Firefox in messages | JSON vs structured clone (Map/Date/undefined) |
| `storage.sync.set` fails sporadically | per-item 8 KB or 120 writes/min exceeded |

## Sources
- declarativeNetRequest: https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest (CC-BY-4.0; facts)
- userScripts: https://developer.chrome.com/docs/extensions/reference/api/userScripts (CC-BY-4.0; facts)
- offscreen: https://developer.chrome.com/docs/extensions/reference/api/offscreen (CC-BY-4.0; facts)
- sidePanel: https://developer.chrome.com/docs/extensions/reference/api/sidePanel (CC-BY-4.0; facts)
- storage: https://developer.chrome.com/docs/extensions/reference/api/storage (CC-BY-4.0; facts)
- Message passing: https://developer.chrome.com/docs/extensions/develop/concepts/messaging (CC-BY-4.0; facts)
- Structured clone messaging opt-in (Chrome 148): https://developer.chrome.com/blog/structured-clone-messaging (facts)
- What's new in Chrome extensions (2026 entries): https://developer.chrome.com/docs/extensions/whats-new (facts)
- Chrome Web Store review process: https://developer.chrome.com/docs/webstore/review-process (facts)
- Mozilla on MV3 and blocking webRequest (2025-02-25): https://blog.mozilla.org/en/mozilla/firefox-manifest-v3-adblockers/ (facts)
