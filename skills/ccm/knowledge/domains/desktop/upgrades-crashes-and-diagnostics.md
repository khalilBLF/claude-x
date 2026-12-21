# Upgrades, crash reporting and diagnostics (Electron, Tauri 2)
> Read when: upgrading Electron or Tauri, an Electron major is about to lose support, native modules break after an upgrade, the packaged app crashes or goes white with no log, renderer/GPU/utility process dies, memory grows over a workday, you need to debug a packaged build. Verified 2026-12-21 on electronjs.org (timelines, release schedule, crashReporter, fuses, 45.0 notes) and v2.tauri.app.

`MODULE.md` gives the safe defaults; `signing-and-updates.md` ships builds. This file keeps a shipped app alive across Electron's 8-week cycle and makes failures in the field readable.

## 1. Electron support clock (plan it, do not discover it)
- A new major every 8 weeks; only the latest three stable majors get fixes, and only their latest minor. The oldest of the three gets security fixes only.
- Schedule (releases.electronjs.org, dates after today tentative): 44 stable 2026-08-24, EOL 2027-03-02; 45 stable 2026-10-20 (Chromium 156, Node 24.22), EOL 2027-04-27; **46 stable about 2027-01-05 (Chromium 160, Node 26.15)**, 47 about 2027-03-02.
- So an app on 45 has about four months before it ships unpatched Chromium. Budget one upgrade per quarter at minimum; never skip more than one major per PR.
- Known 46 removal: sync `safeStorage` (`isEncryptionAvailable`, `encryptString`, `decryptString`). Move to the async API while still on 45, where both exist.

## 2. Upgrade loop (Electron)
1. Read the "Breaking Changes" doc for every major you cross; grep your code for each removed or renamed API before running anything.
2. Bump `electron`, then rebuild native modules for the new ABI on each arch (Forge does it at package time; else `npx @electron/rebuild`). Node-API (`node-addon-api`) modules are ABI-stable and their prebuilds survive majors; NAN/raw V8 modules need a rebuild every major and break whenever V8 APIs change: prefer Node-API alternatives.
3. Run unit tests, then Playwright `_electron` E2E against the packaged app, not `electron .` (ASAR, fuses and protocol handling only show up packaged).
4. Smoke the N-1 -> N update path on a clean VM per OS.
5. Release to a staged percentage; watch crash rate per version (section 4) before widening.

45.0 changes that break code silently (not only the preload shims in MODULE.md): screen capture asks for `display-capture`; `chromeMediaSource: 'desktop'` with a WebContents id now errors (use `'tab'`); `window.open()` children of unsandboxed windows get their own sandboxed process with no opener; ASAR file descriptors work only through Node `fs` (`EBADF` in native addons and child stdio); `contentTracing` writes Perfetto protobuf.

## 3. Upgrade loop (Tauri 2)
- Keep the npm `@tauri-apps/api` and the crate `tauri` on the same minor; plugins on exactly matching versions between npm and Cargo.
- Update both sides together: `npm install @tauri-apps/cli@latest @tauri-apps/api@latest`, set `tauri`/`tauri-build` in `Cargo.toml`, `cargo update` in `src-tauri`; then `npx tauri info` to confirm.
- After an upgrade, rebuild and diff `src-tauri/gen/schemas`: permission identifiers can change, and a capability naming a removed permission fails the build.
- Tauri 3 is alpha (3.0.0-alpha.7 on crates.io, 2026-12-21): do not migrate production apps.
- The system webview is not yours to pin: WebView2 updates with Edge, WKWebView with macOS, WebKitGTK with the distro. Feature-detect, and keep a matrix of the oldest OS versions you support.

## 4. Crash reporting that works in the field
- Call `crashReporter.start()` in main before `app.on('ready')`: renderers created before it are not monitored. Only main can start it.
- Dumps live in `app.getPath('crashDumps')`; change the path with `app.setPath('crashDumps', ...)` before `start()`.
- `globalExtra` (app version, channel, update id) goes with every process's crash and cannot change after start; `extra` reaches only main-process crashes; `utilityProcess` crashes get only `globalExtra`. Keys up to 39 bytes, values up to 20320 bytes (longer values truncated). Never put user data or tokens in annotations.
- `rateLimit: true` caps uploads at one per hour (useful for kiosks in crash loops). Mac App Store builds: the module is a no-op.
- Upload symbols for every release (Electron's own symbols plus your native modules) to the crash service (Sentry, Backtrace or your own minidump server), or stacks stay hex.
- Handle `app.on('render-process-gone')` and `app.on('child-process-gone')`: log `reason` and `exitCode`, reload the window once, then show an error page; never loop reloading a renderer that OOMs.
- Tauri: install a Rust panic hook that writes a report before exit; the webview's JS errors need their own reporter (send to Rust via a command).

## 5. Debugging a packaged build
- With the `nodeCliInspect` fuse off (as it should be), `--inspect` does nothing in production. Keep a separately signed internal "debug" flavour with the fuse on, or reproduce with logs.
- White window when packaged: open DevTools on the packaged app (temporarily `webContents.openDevTools()` in the debug flavour); usual causes are a path into ASAR, a CSP blocking the bundle, or a custom protocol not registered before `ready` (`protocol.registerSchemesAsPrivileged`).
- Log to a file in `app.getPath('logs')` with rotation (electron-log or your own), and add an in-app "copy diagnostics" button that bundles logs, versions (`process.versions`) and GPU info (`app.getGPUFeatureStatus()`), never secrets.
- GPU problems on old Windows drivers or VMs (black windows, flicker): confirm with `--disable-gpu` in the debug flavour, then decide per driver; do not disable GPU for everyone.

## 6. Memory over a long session
- Measure per process with `app.getAppMetrics()` every few minutes in the debug flavour; a renderer that grows without bound is usually listeners not removed, unbounded caches, or detached DOM kept by closures.
- Take renderer heap snapshots before/after the same workflow 10 times; the main process can be profiled with a debug-flavour `--inspect`.
- Each `BrowserWindow`/`WebContentsView` is a renderer process: destroy hidden windows you will not reuse, or keep one and swap content.
- POS/kiosk apps running for days: schedule a restart at closing time rather than hoping a leak never matters.

## 7. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Native module error after an upgrade | rebuilt for the new ABI and arch | NAN/V8 module instead of Node-API | prebuild missing for arm64 |
| Crash loop only on some Ubuntu machines | AppArmor userns restriction (23.10+) | `chrome-sandbox` not root/4755 | AppImage without libfuse2 (24.04: `libfuse2t64`) |
| Crash reports arrive with no stack | symbols not uploaded for this version | crashReporter started after renderers | wrong channel/version in `globalExtra` |
| Renderer dies on long sessions | `render-process-gone` reason `oom` | leak in listeners/caches | many hidden windows alive |
| Packaged-only white window | CSP or path into ASAR | scheme not privileged before `ready` | DevTools console in debug flavour |
| Encryption calls throw after 46 | sync `safeStorage` removed | async API not awaited | Linux secret store unavailable |
| Tauri build fails after `cargo update` | api/crate minor mismatch | plugin versions not exact | capability names an old permission |
| Screen share broken after 45 | handler allows only `media` | `chromeMediaSource: 'desktop'` with WebContents id | macOS screen-recording permission |

## Sources
- Electron timelines and support policy: https://www.electronjs.org/docs/latest/tutorial/electron-timelines
- Electron release schedule: https://releases.electronjs.org/schedule
- Electron crashReporter API: https://www.electronjs.org/docs/latest/api/crash-reporter
- Electron 45.0 release notes: https://www.electronjs.org/blog/electron-45-0
- Tauri, updating dependencies: https://v2.tauri.app/develop/updating-dependencies/
