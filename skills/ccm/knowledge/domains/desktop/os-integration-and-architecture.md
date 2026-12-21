# Process architecture and OS integration (Electron, Tauri 2)
> Read when: moving work off the UI thread, streaming big data between processes, deep links or `myapp://`, file associations, single instance, tray and menus, notifications, launch at login, Linux packaging (AppImage, Flatpak, Snap, Wayland), Windows install scope and MSIX, macOS translocation or entitlements, local database placement. Verified 2026-12-21 on electronjs.org, v2.tauri.app, the Chromium AppArmor note and docs.appimage.org.

`MODULE.md` covers isolation, IPC validation and the safe window shape; `signing-and-updates.md` covers release pipelines. This file is the architecture and OS behaviour that decide whether a desktop app feels native or breaks on real machines.

## 1. Where work runs
| Work | Electron | Tauri 2 |
|---|---|---|
| UI state, rendering | renderer (sandboxed) | webview |
| CPU-heavy (parse, hash, image, PDF, search index) | `utilityProcess.fork()` from main after `ready` (Node-enabled child; talks via `process.parentPort`) | `async` command, or `tauri::async_runtime::spawn_blocking` for blocking code |
| Database, file system, hardware (serial, printers) | main or a utility process, never the renderer | Rust command or plugin |
| Long-lived background job surviving window close | utility process owned by main | Rust task started in `setup` |
| Talking renderer <-> worker without hopping through main | `MessageChannelMain`: give one port to the renderer (via preload) and one to the utility process | Tauri `Channel` from command to frontend |

Rules of thumb:
- Electron main is also the browser process: a 200 ms synchronous call there freezes every window. Move anything that can take more than a few ms.
- Tauri: commands without `async` run on the main thread. Mark heavy commands `async` (owned argument types like `String`, not `&str`) or they freeze the window exactly like Electron main.
- Big payloads: JSON serialization dominates. Tauri: return `tauri::ipc::Response` for binary and stream with `tauri::ipc::Channel` (file chunks, progress). Electron: transfer `ArrayBuffer`s over a `MessagePort`, or write to a temp file and pass the path the main process chose.
- Batch chatty IPC: one call with 1,000 rows, not 1,000 calls; debounce progress events to about 10 per second.

## 2. Single instance, deep links and file associations
Every OS delivers a link or file differently, and the common bug is a second app instance that opens a blank window instead of routing to the first.
- Electron: call `app.requestSingleInstanceLock()` first thing; if it returns false, `app.quit()`. Handle `second-instance` (Windows/Linux: the URL or file path is in its `argv`).
- macOS sends `open-url` (links) and `open-file` (files) events instead of argv, and can send them before `ready`: register these listeners at the top of the main script (or in `will-finish-launching`), queue the value, and process it once the window exists.
- Register the scheme in the packager (Forge `packagerConfig.protocols` plus `mimeType` on the deb maker; electron-builder `protocols`). On macOS and Linux deep links only work in packaged apps; on Windows a dev run must call `app.setAsDefaultProtocolClient(scheme, process.execPath, [path.resolve(process.argv[1])])`.
- Cold start on Windows/Linux: the URL is in `process.argv` of the first launch too; read it after the window exists.
- Linux: the `.desktop` file needs `MimeType=x-scheme-handler/<scheme>;` and the `Exec` line must pass `%u`; AppImages are not registered until integrated (or the app writes its own desktop file).
- Tauri: `tauri-plugin-deep-link` plus `tauri-plugin-single-instance` with its `deep-link` feature; register single-instance first so the second launch forwards the URL.
- Treat every link and file path as untrusted input (MODULE.md security): parse with an allowlist of routes, confirm destructive actions.

## 3. Tray, menus, notifications, login items
- Keep a module-level reference to the `Tray` object: a tray held only in a local variable is garbage-collected and the icon disappears minutes later.
- macOS tray icons: monochrome template images (name ending `Template.png`, @2x variant) so they adapt to light/dark menu bars. Windows: `.ico` with 16 and 32 px. Linux: StatusNotifier support varies by desktop; offer a window fallback.
- Windows notifications need an AppUserModelID: call `app.setAppUserModelId('<your app id>')` matching the installer's shortcut, or toasts silently never appear (Squirrel/NSIS set it for installed builds; dev runs need it explicitly).
- Launch at login: `app.setLoginItemSettings({ openAtLogin: true })` on macOS/Windows (Store/MSIX builds use a startup task instead); Linux needs an autostart `.desktop` file; Tauri has the autostart plugin. Always make it a user-visible setting, off by default.
- App menus: macOS requires an application menu (and Edit menu roles for copy/paste shortcuts to work in text fields); build it with `role`s rather than reimplementing shortcuts.

## 4. Windows specifics that bite after release
- Install scope: per-user (default NSIS/Squirrel, under `%LOCALAPPDATA%`) updates silently; per-machine (`Program Files`) needs UAC elevation for every update. Pick per-user unless IT departments deploy you.
- MSIX gives package identity (needed for some APIs and Store distribution) but virtualizes writes to `AppData`: files you write there land in a per-package location, invisible to other tools and deleted on uninstall.
- Paths over 260 characters fail in tools that are not long-path aware; keep the data directory shallow and never nest user content under deep `node_modules`-like trees.
- The Documents folder is often redirected to OneDrive: an SQLite file there gets locked or corrupted by sync. Keep databases in `app.getPath('userData')` / `appDataDir()` and export user-visible files separately.
- Antivirus and Defender lock freshly written executables and DLLs: updaters and native-module installs need retry with backoff on `EBUSY`/`EPERM`.

## 5. macOS specifics
- App translocation: an app run straight from the Downloads folder or a mounted DMG runs from a random read-only path; relative paths and auto-update break. Detect it and ask the user to move the app to `/Applications` (electron `app.isInApplicationsFolder()` / `app.moveToApplicationsFolder()`).
- Hardened runtime entitlements: Electron needs `com.apple.security.cs.allow-jit` (the `@electron/osx-sign` default); a native module that maps unsigned executable memory may also need `com.apple.security.cs.allow-unsigned-executable-memory` (rule of thumb: add it only after a signed-build crash proves it). Missing entitlements crash the signed build while the dev build works.
- Camera/microphone/screen: `Info.plist` usage strings (`NSCameraUsageDescription`, `NSMicrophoneUsageDescription`), then `systemPreferences.askForMediaAccess` before use; screen recording permission is granted in System Settings and needs an app restart.
- Quit semantics: closing the last window does not quit on macOS by convention; handle `activate` to reopen a window.

## 6. Linux packaging and display servers
| Format | Strength | Trap |
|---|---|---|
| AppImage | one file, no root | needs FUSE 2: Ubuntu 22.04+ ships only fuse3, so users install `libfuse2` (`libfuse2t64` on 24.04) or run with `--appimage-extract-and-run`; not in menus or URL handlers until integrated |
| deb/rpm | native install, menu entries, protocol handlers | one package per distro family; dependencies (`libnss3`, `libgtk-3`, WebKitGTK for Tauri) must be declared |
| Flatpak | sandboxed, Flathub reach | file access through portals (`xdg-desktop-portal`): native file dialogs work, arbitrary paths do not without `--filesystem`; tray and global shortcuts limited |
| Snap | Ubuntu store, auto-updates | confinement blocks hardware and home-directory dotfiles unless plugs are declared |
- Electron's Chromium sandbox on Linux: Ubuntu 23.10+ restricts unprivileged user namespaces through AppArmor (`kernel.apparmor_restrict_unprivileged_userns`), so a packaged app can abort with a sandbox error (Debian may disable userns entirely: `kernel.unprivileged_userns_clone=0`). For deb/rpm ship an AppArmor profile granting `userns` to your binary path, or the SUID `chrome-sandbox` owned by root with mode 4755; AppImages cannot carry either, so document the requirement. Never "fix" it with `--no-sandbox`.
- Wayland is the default on Linux from Electron 38.2: `win.setPosition()` and `screen.getCursorScreenPoint()` do not work, `globalShortcut` and `desktopCapturer` depend on the desktop's portals, `win.focus()` may only flash the icon. Do not build features on absolute window placement; test on GNOME and KDE Wayland sessions.
- Tauri on Linux uses WebKitGTK: rendering and Web API support differ from Chromium (check features like WebRTC, IndexedDB quotas, CSS on the distro's WebKitGTK version).

## 7. Local data that survives crashes and updates
- SQLite in WAL mode with `busy_timeout`; one writer (main/utility process or Rust), never two processes writing without coordination.
- Migrations run at startup before any window reads data; keep a backup copy of the DB file before a schema migration and restore on failure.
- Downgrades happen (staged rollout halted, user reinstalls an older build): refuse to open a database with a newer schema version than the app knows instead of corrupting it.
- Settings: small JSON written atomically (temp file + rename) or the OS store; secrets via `safeStorage` (async) or the keychain plugin, never plain JSON.

## 8. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Clicking a `myapp://` link opens a second empty window | single-instance lock taken first | `second-instance` handler reads argv | macOS `open-url` registered before `ready` |
| Link works on Windows, not on Linux | `.desktop` `MimeType` and `%u` | AppImage not integrated | `xdg-mime query default x-scheme-handler/<scheme>` |
| Tray icon vanishes after a while | tray object kept in a local variable | icon path inside ASAR not resolved | Linux desktop lacks StatusNotifier |
| No Windows toast notifications | AppUserModelID not set | Focus Assist / notification settings | shortcut with that AUMID missing |
| UI freezes during import (Tauri) | command not `async` | blocking I/O inside async without `spawn_blocking` | huge JSON return instead of `Response`/`Channel` |
| UI freezes during import (Electron) | sync fs/crypto in main | `sendSync` from renderer | per-row IPC calls |
| Signed macOS build crashes at launch, dev fine | missing JIT entitlement | native module not signed | `codesign --verify --deep --strict` errors |
| Packaged Linux app aborts with a sandbox message | AppArmor user-namespace restriction | `chrome-sandbox` ownership/mode | running from a noexec mount |
| Window opens in the wrong place on Linux | Wayland session ignores `setPosition` | saved bounds restored blindly | multi-monitor layout changed |
| Database "locked" or corrupted for some users | file under OneDrive-synced Documents | two processes writing | WAL files not shipped with backups |

## Sources
- Electron utility process: https://www.electronjs.org/docs/latest/api/utility-process
- Electron deep links: https://www.electronjs.org/docs/latest/tutorial/launch-app-from-url-in-another-app
- Electron on Wayland (tech talk, 38.2 default): https://electronjs.org/blog/tech-talk-wayland
- Tauri 2, calling Rust from the frontend (async commands, Channel, Response): https://v2.tauri.app/develop/calling-rust/
- Chromium, AppArmor user namespace restrictions: https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md
- AppImage FUSE troubleshooting: https://docs.appimage.org/user-guide/troubleshooting/fuse.html
