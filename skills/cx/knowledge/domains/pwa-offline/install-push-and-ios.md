# Install, push and iOS in 2026

> Read when: writing the web app manifest, building an install button or install instructions, getting a PWA onto iPhone/iPad Home Screens, subscribing to web push from the client (including iOS and Declarative Web Push), app badges, share target, or deciding whether a PWA can replace a native app for a feature. Server-side push sending is in `../messaging-notifications/push-notifications.md`. Verified: 2026-12-21.

## 1. Manifest that installs everywhere
```json
{
  "id": "/",
  "name": "Souk Pro", "short_name": "Souk",
  "start_url": "/?source=pwa", "scope": "/",
  "display": "standalone", "display_override": ["window-controls-overlay", "standalone"],
  "lang": "ar", "dir": "rtl",
  "background_color": "#ffffff", "theme_color": "#0f766e",
  "icons": [
    { "src": "/icons/192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/icons/512.png", "sizes": "512x512", "type": "image/png" },
    { "src": "/icons/maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
  ],
  "screenshots": [{ "src": "/shots/home.png", "sizes": "1080x1920", "type": "image/png", "form_factor": "narrow" }]
}
```
- `id` is the app identity: set it before first release and never change it.
- `start_url` inside `scope`; a tracking query (`?source=pwa`) lets analytics separate installed use.
- `lang` and `dir` for Arabic names; provide `name` translations per locale only via separate manifests per language path if needed.
- Maskable icon: keep the logo inside the central safe zone (about 80% diameter circle) or launchers crop it.
- Link it in every page: `<link rel="manifest" href="/manifest.webmanifest">` (Next: `app/manifest.ts`).
- iOS also reads `apple-touch-icon` (180x180 PNG) if present; Safari 26 accepts SVG and data URL icons too.

## 2. Install criteria and UX
Chromium fires `beforeinstallprompt` when: not already installed; the user clicked/tapped the page at least once and spent at least 30 seconds on it (any time); HTTPS; manifest with `name` or `short_name`, 192 px and 512 px icons, `start_url`, `display` of `fullscreen`/`standalone`/`minimal-ui`/`window-controls-overlay`, and `prefer_related_applications` absent or false. (web.dev's criteria page does not list a service worker as required.)
```ts
let deferred: BeforeInstallPromptEvent | null = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; showInstallButton(); });
installBtn.onclick = async () => { if (!deferred) return; deferred.prompt(); const { outcome } = await deferred.userChoice; deferred = null; track(outcome); };
addEventListener('appinstalled', () => hideInstallButton());
const standalone = matchMedia('(display-mode: standalone)').matches
  || (navigator as Navigator & { standalone?: boolean }).standalone === true;   // older iOS flag
```
- Offer install after value is shown (second visit, after saving something offline), not on landing.
- Safari and Firefox have no `beforeinstallprompt`: show short platform-specific instructions (iOS: Share -> Add to Home Screen; macOS Safari: File -> Add to Dock).
- Detect standalone mode to hide install prompts and to adapt UI (no browser back button: provide in-app navigation).

## 3. iOS and iPadOS: what holds in 2026
| Topic | Behaviour | What to do |
|---|---|---|
| Install | Only manual Add to Home Screen; since iOS/iPadOS 26 every site added opens as a web app by default (users can switch "Open as Web App" off); a manifest is no longer required for that, but its icons and the service worker are still used | keep a manifest; show install instructions |
| Browsers | All iOS browsers use WebKit; installation from third-party browsers depends on iOS version and browser support | test in Safari first |
| Storage | Home Screen web apps have storage separate from Safari tabs; Safari tab storage is subject to the 7-day script-writable cap; quota up to about 60% of disk per origin in browser apps (Safari 17+) | sync to a server; call `persist()` once installed |
| Web Push | Only for Home Screen web apps, iOS/iPadOS 16.4+; permission must be requested from a user gesture | install first, then a "notify me" button |
| Declarative Web Push | iOS/iPadOS 18.4+ (and macOS Safari from 15.5): `window.pushManager.subscribe()` works without a service worker; payload JSON with `"web_push": 8030`, a `notification` object with a non-empty `title`, a required `navigate` URL, optional `app_badge`; a service worker push handler may modify it, and the declarative message is the fallback if that fails | send declarative payloads; other browsers still deliver them to the SW push handler, so keep the handler |
| Badging | `navigator.setAppBadge(n)` / `clearAppBadge()` for installed apps (and via `app_badge` in declarative push) | update badge from the push or on open |
| Background work | No Background Sync, no Periodic Background Sync | replay outbox on open/visibility |
| Debugging | Safari Web Inspector can attach to service workers, including in Home Screen web apps (Safari 26) | use a Mac + cable for real-device debugging |
Never promise iOS behaviour you have not run on a device; say NOT_RUN when no device is available.

## 4. Client-side push subscription (all browsers)
```ts
async function enablePush() {                                   // call from a click handler
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: VAPID_PUBLIC_KEY });
  await fetch('/api/push/subscriptions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(sub) });
}
```
- Ask only after the user chose to be notified; a denied permission is effectively permanent for that origin.
- Re-check on app start: if `reg.pushManager.getSubscription()` differs from the server's, re-send it (subscriptions can rotate); `pushsubscriptionchange` exists but is not reliable everywhere.
- On logout: `sub.unsubscribe()` and delete it server-side.
- The SW must show a notification for every push it handles (`userVisibleOnly`); silent pushes get the permission revoked.

## 5. Capabilities matrix (check before promising a feature)
| Capability | Chromium (Android/desktop) | Safari iOS/iPadOS | Firefox |
|---|---|---|---|
| Install prompt API | yes (`beforeinstallprompt`) | no (manual) | no (`beforeinstallprompt` absent; Android has a browser install menu) |
| Offline via service worker | yes | yes | yes |
| Web Push | yes | installed web apps only (16.4+); declarative push 18.4+ | yes (desktop and Android) |
| Background Sync / Periodic Sync | yes / installed + engagement | no | no |
| Badging API | installed apps | installed apps | no |
| Web Share (send) | yes | yes | partial |
| Share Target (receive) | yes (manifest `share_target`) | no | no |
| File System Access pickers | desktop yes, Android Chrome 132+ | no (OPFS yes) | no (OPFS yes) |
| Web Bluetooth / USB / Serial / NFC | Chromium only (NFC Android) | no | no |
| Window Controls Overlay | desktop Chromium | no | no |
Rows re-checked against web-features 3.51.0 (2026-12-21): push and app notifications Baseline widely (iOS 16.4 for installed apps); share target, background sync, periodic sync, Bluetooth/USB, Window Controls Overlay are Chromium-only; badging Chromium + Safari. Validate again for your target versions at implementation time; support changes yearly.

## 6. PWA or native?
Choose native (or a native shell, `../mobile/MODULE.md`) when the feature needs: Bluetooth/NFC on iPhone, background location or audio processing on iOS, guaranteed background sync, deep OS integrations (widgets, contacts, health), or store distribution as a business requirement. Choose PWA when: content and forms, offline reading and data entry, push on Android and installed iOS, fast iteration and one codebase matter more.

## 7. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| No install button on Android | manifest errors in DevTools | engagement (click + 30 s) not met | already installed |
| iPhone opens Safari, not standalone | user turned off "Open as Web App" | added from a browser without web-app support | start_url outside scope |
| iOS push never arrives | not installed / permission not from gesture | subscription not saved server-side | payload or VAPID mismatch (see messaging domain) |
| Icon cropped badly on Android | missing maskable icon | logo outside safe zone | cached old manifest: reinstall |
| Two installs of the same app | manifest `id` changed | different `start_url` without `id` | separate manifests per locale with different ids |

## Sources
- https://web.dev/articles/install-criteria
- https://webkit.org/?p=16535
- https://webkit.org/?p=16993
- https://webkit.org/blog/14403/updates-to-storage-policy/
- https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/
