# Desktop apps (Electron, Tauri 2, .NET/SwiftUI/Qt)

> Load when: `electron` or `@tauri-apps/*` in package.json, `src-tauri/`, `forge.config.*`, `electron-builder.*`, `main.ts`/`preload.ts`, `*.csproj` with WPF/WinUI/MAUI, Qt `CMakeLists.txt`; tasks on IPC, packaging, installers, code signing, notarization, auto-update, file system, tray, OS integration. Skip when: browser-only web app or a CLI. Pairs with: `../security/MODULE.md`, `../testing/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. `node "${CLAUDE_SKILL_DIR}/kit/stack.mjs"`; `electron`, `@electron-forge/*` or `electron-builder` versions; Tauri: `src-tauri/Cargo.toml` and `npx tauri info`; .NET: `dotnet --list-sdks` + `TargetFramework`.
2. Every `new BrowserWindow(` and its `webPreferences`: `grep -rn "nodeIntegration\|contextIsolation\|sandbox\|webSecurity" src`.
3. Preload scripts: exactly what `contextBridge.exposeInMainWorld` exposes; every `ipcMain.handle/on` handler.
4. Tauri: `src-tauri/tauri.conf.json` (CSP, windows, bundle), `src-tauri/capabilities/*.json`, registered `#[tauri::command]`s.
5. Signing/update setup: publish provider, updater endpoints and public key, which CI secrets exist (names only).
6. Target matrix: OS x arch (x64/arm64), installer type (NSIS, MSI, MSIX, Squirrel, dmg, AppImage/deb).

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Web-tech desktop, JS team | Electron 45 (Chromium 156, Node 24.22; EOL 2027-04-27; 46 stable ~2027-01-05) | Size/RAM matter, Rust acceptable: Tauri |
| Electron packaging | Electron Forge 8 (recommended by Electron docs) | Many installer targets/NSIS customization: electron-builder 26 + electron-updater 6 |
| Small footprint | Tauri 2.13; Tauri 3 is alpha, do not adopt | Need identical Chromium rendering everywhere: Electron |
| Windows-only business app | WPF or WinUI 3 on .NET 10 LTS | Cross-platform .NET UI: Avalonia or .NET MAUI |
| macOS-only | SwiftUI | AppKit for missing controls |
| C++/industrial/embedded UI | Qt 6 | LGPL obligations unacceptable: buy commercial or pick another stack |
| Already a Flutter app | Flutter desktop (3.50 verified 2026-12) | Heavy OS integration |
| Local data | SQLite (better-sqlite3 in main/utility process; Tauri sql plugin or rusqlite) | Huge blobs: files + index |
| Windows signing | Cloud signing: Azure Artifact Signing where eligible, else a CA cloud-HSM certificate | Microsoft Store MSIX: Store re-signs |
| Updates | Electron `autoUpdater` + update.electronjs.org (public GitHub) or electron-updater; Tauri updater plugin | Store-distributed builds update via the store |

## Rules
1. Electron renderers keep `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false` (defaults since 12/20/5); never relax them to make code work.
2. Expose a narrow, typed API through `contextBridge`; never expose `ipcRenderer`, `require`, `fs` or a generic "invoke anything".
3. Every IPC handler validates the sender frame origin and the argument schema; no handler accepts an arbitrary path, URL or command.
4. Deny navigation and new windows by default (`will-navigate` -> `preventDefault`, `setWindowOpenHandler` -> `{ action: 'deny' }`); allowlist exceptions.
5. `shell.openExternal` only for `https:`/`mailto:` URLs that passed an allowlist; untrusted URLs there can launch local programs.
6. Serve app files via a custom protocol (`protocol.handle`), not `file://`, with a strict CSP.
7. Flip Electron fuses at package time (`@electron/fuses`): `runAsNode`, `nodeOptions`, `nodeCliInspect`, `grantFileProtocolExtraPrivileges` off; `embeddedAsarIntegrityValidation`, `onlyLoadAppFromAsar`, `cookieEncryption` on (one-way: never turn it off later).
8. Tauri: capabilities per window label with least permissions and scoped `fs` and `assetProtocol` (never `**`); never `"windows": ["*"]` with fs/shell; remote URLs get no capability unless required (on Linux/Android Tauri cannot tell an `<iframe>` from the window).
9. Never write to the install directory; use per-user dirs (`app.getPath('userData')`, Tauri `appDataDir()`, `%LOCALAPPDATA%`).
10. Build paths with `path.join`/`PathBuf`; assume spaces, non-ASCII (Arabic user names), case-insensitive NTFS and long paths.
11. Sign every release (Windows Authenticode; macOS sign + notarize + staple); the updater accepts only signed artifacts over HTTPS; signing keys live in CI secrets, never the repo.
12. No CPU or sync I/O on the Electron main process or UI thread: `utilityProcess`, worker threads, async Rust commands; no `ipcRenderer.sendSync`.
13. Stay on one of the three supported Electron majors (new major every 8 weeks): budget an upgrade per quarter, one major per PR.
14. Native Node modules are rebuilt for the Electron ABI and each arch (Forge does it; else `@electron/rebuild`).
15. Apps with deep links or file associations take `app.requestSingleInstanceLock()` and forward args to the first instance.

**Expert moves:**
- Main process and Tauri sync commands never block more than a few ms: heavy work in `utilityProcess` or `async` commands; stream big data (`MessagePort`, Tauri `Channel`/`Response`), not JSON blobs.
- Verify fuses on the built app: `npx @electron/fuses read --app <path>`.
- macOS `open-url`/`open-file` listeners registered before `ready`; single-instance lock first on Windows/Linux.
- Per-user install so updates need no UAC; data in `userData`, never in OneDrive-synced Documents.
- Windows signing via a cloud HSM (no `.pfx` export since 2023); updater private keys backed up offline (Tauri: lost key = stranded users).
- Staged updates; refuse a newer-schema DB after a downgrade.
- Linux: Wayland is the Electron default from 38.2: no absolute window placement; never ship `--no-sandbox`.

## Patterns
**Electron window + preload (the only shape to accept):**
```ts
const win = new BrowserWindow({ show: false, webPreferences: {
  preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
win.once('ready-to-show', () => win.show());
win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) e.preventDefault(); });
// preload.ts
contextBridge.exposeInMainWorld('api', {
  saveInvoice: (inv: Invoice) => ipcRenderer.invoke('invoice:save', inv), // one verb per channel
});
```

**IPC validation in main:**
```ts
ipcMain.handle('invoice:save', async (event, raw) => {
  if (new URL(event.senderFrame.url).origin !== 'app://main') throw new Error('bad sender');
  const inv = InvoiceSchema.parse(raw);          // zod/valibot; reject extra fields
  return repo.save(inv);                          // main decides paths, never the renderer
});
```

**Tauri capability (`src-tauri/capabilities/main.json`):**
```json
{ "$schema": "../gen/schemas/desktop-schema.json", "identifier": "main-window",
  "windows": ["main"], "platforms": ["windows", "macOS", "linux"],
  "permissions": ["core:default", "dialog:allow-open",
    { "identifier": "fs:allow-read-text-file", "allow": [{ "path": "$APPDATA/**" }] }] }
```
A window in several capabilities gets the union; all files in `capabilities/` are active unless `tauri.conf.json` lists them. Commands in `invoke_handler` are callable by every window unless `build.rs` uses `AppManifest::new().commands(&[..])`, so authorize inside sensitive commands too. Exact permission names: `gen/schemas`.

**Updates:** Tauri updater signatures are mandatory: `tauri signer generate`, public key in `tauri.conf.json`, `TAURI_SIGNING_PRIVATE_KEY` env at build (`.env` files do not work), `bundle.createUpdaterArtifacts: true`; losing the private key strands installed users. Electron: check on start and every few hours, download in background, ask to restart; macOS auto-update needs a signed app.

**Windows specifics (owner on Windows/PowerShell):**
- npm scripts: `cross-env` for env vars, `rimraf` not `rm -rf`; `.gitattributes` `* text=auto eol=lf`.
- NTFS is case-insensitive: a wrong-case import works locally, fails on Linux CI.
- Reserved names (`CON`, `NUL`, `COM1`) and trailing dots/spaces are invalid; sanitize user file names.
- `EBUSY`/`EPERM` on build/update: the app or Defender holds the file; retry with backoff.
- WebView2 (Tauri) ships with Windows 11 but may be missing on old or offline machines: set `bundle.windows.webviewInstallMode` (`offlineInstaller` for offline shops).

**POS/hardware (Algerian market):** ESC/POS printers and serial scales from main/Rust, never the renderer. Cheap thermal printers lack Arabic code pages: render the receipt to a bitmap, print raster. Local SQLite first, sync later (outbox in `../mobile/MODULE.md`).

**Old -> new:** Electron 45: sandboxed preloads lost `Buffer`, `setImmediate` and the `events`/`timers`/`url` shims (use `Uint8Array`, `TextEncoder`, or move work to main); screen capture asks for `display-capture`, not `media`; ASAR file descriptors work only through Node `fs`. Electron 46 (Node 26) removes sync `safeStorage`: migrate to async on 45. Tauri 1 allowlist -> Tauri 2 capabilities. More: `upgrades-crashes-and-diagnostics.md`.

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| `require is not defined` in renderer | Correct isolation; code expects Node | Move to preload + contextBridge |
| `Buffer is not defined` in preload after upgrade | Electron 45 removed sandboxed preload shims | `Uint8Array`/`TextEncoder` or do it in main |
| White screen only when packaged | Wrong path into ASAR, relative `file://`, CSP blocks bundle | Custom protocol, `app.getAppPath()`; read DevTools console |
| "compiled against a different Node.js version" | Native module built for system Node | Rebuild for Electron ABI per arch |
| "Windows protected your PC" | Unsigned, or cert without reputation | Cloud signing; reputation grows |
| CI cannot sign Windows builds | Since June 2023 signing keys must sit in an HSM; no `.pfx` export | Cloud signing service or the CA's cloud HSM |
| macOS "app is damaged" | Not notarized/stapled, or quarantine attribute | Notarize + staple; strip `com.apple.quarantine` before upload |
| macOS updates never install | App unsigned (Squirrel.Mac requires it) | Sign and notarize |
| Tauri: "not allowed" / command denied | Permission missing in capability for that window label | Add the specific permission and scope |
| Tauri blank window on some PCs | WebView2 missing | Bundle WebView2 installer |
| Fails only for users with Arabic/space in profile path | String-built paths | Path APIs; test with such a profile |
| Screen sharing broke after Electron 45 | Permission handler only allows `media` | Allow `display-capture` |
| UI freezes (Electron main or Tauri sync command) | Sync fs/crypto/DB on the main thread | `utilityProcess`; `async` Tauri command |

## Security
General: `../security/MODULE.md`. Desktop-specific:
- **XSS -> RCE:** any renderer XSS with Node access owns the machine. Controls: Rules 1-6, strict CSP, sanitize any HTML you render.
- **IPC as attack surface:** validate sender + schema; capability-style channels; no path/command parameters from renderer.
- **Local servers:** other users, browsers (DNS rebinding) and apps can reach localhost. Bind `127.0.0.1`, require a random per-session token, check `Host`/`Origin`, or use IPC instead.
- **Custom protocol / deep links (`myapp://`):** untrusted input; parse strictly, confirm destructive actions.
- **Update channel:** signed artifacts, HTTPS, pinned public key (Tauri enforces); never download-and-run unsigned code.
- **Secrets on disk:** OS keychain (`safeStorage` async API; Rust `keyring` crate in Tauri), never plain JSON in userData.
- **DLL hijacking (Windows native):** load DLLs by full path.
- **Remote content:** separate sandboxed `WebContentsView`, no preload, permission handler denying by default.

## Performance
Measure first: DevTools Performance; `app.getAppMetrics()` per-process CPU/RAM; time to `ready-to-show`; Tauri binary size, `cargo build --release --timings`.
1. Show windows on `ready-to-show`; bundle the main process (esbuild/Vite); lazy-load heavy modules.
2. Fewer windows: each BrowserWindow is a renderer process (tens of MB).
3. Off-thread work, batched/streamed IPC: `os-integration-and-architecture.md`.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Types, lint, unit | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` | PASS/FAIL |
| Electron hardening | grep for `nodeIntegration: true`, `contextIsolation: false`, `sandbox: false`, `webSecurity: false`, exposed `ipcRenderer` | Any hit = FAIL |
| Renderer UI in a browser | serve renderer with a mocked `window.api`; `node "${CLAUDE_SKILL_DIR}/kit/smoke.mjs"`, `flow.mjs`, `visual.mjs`, `rtl.mjs` | PASS/FAIL for UI only |
| Electron E2E | Playwright `_electron.launch` (experimental); Linux needs a display (`xvfb-run`) | PASS/FAIL, or NOT_RUN(unavailable) without display |
| Package (Linux) | `npx electron-forge package` or `npx electron-builder --linux dir` | PASS/FAIL |
| Windows/mac installers | need Windows/macOS (or wine) and signing secrets | NOT_RUN(unavailable) in a Linux sandbox; state it |
| Tauri | `cargo check`, `cargo clippy -- -D warnings`, `cargo test` in `src-tauri`; `npx tauri build` needs WebKitGTK dev libs | PASS/FAIL or NOT_RUN(unavailable) |
| .NET | `dotnet build` + `dotnet test`; WPF/WinUI need Windows | Logic libs testable on Linux; UI NOT_RUN(unavailable) |
| Signatures | `signtool verify /pa`, `codesign --verify --deep --strict`, `spctl -a -vv`, `xcrun stapler validate` | Host OS only; else NOT_RUN(unavailable) |

## Review checklist
- [ ] webPreferences unchanged from secure defaults; no `<webview>` with `allowpopups`
- [ ] Preload exposes only named, typed functions
- [ ] Each new IPC handler validates sender and schema; no path/URL/command passthrough
- [ ] Navigation and window creation denied by default
- [ ] `openExternal` behind an allowlist
- [ ] CSP present; app loaded via custom protocol
- [ ] Tauri capability changes are least-privilege, per window, scoped
- [ ] User data under per-user app dirs; paths via path APIs
- [ ] Release pipeline signs (and notarizes on mac); updater verifies signatures
- [ ] Electron major supported, native modules rebuilt; single-instance lock if deep links exist

## Go deeper
- `signing-and-updates.md`: open for release pipelines: installer/updater choice, Windows signing and SmartScreen reputation, notarization, staged rollouts, Tauri updater JSON.
- `os-integration-and-architecture.md`: open for UI-thread freezes, big IPC payloads, deep links and file associations per OS, single instance, tray/notifications/login items, Windows install scope and MSIX, macOS translocation and entitlements, Linux AppImage/Flatpak/Snap/Wayland, local DB placement.
- `upgrades-crashes-and-diagnostics.md`: open for Electron support clock and upgrade loop, Tauri version sync, native-module ABI, crashReporter and symbols, process-gone handling, debugging packaged builds, long-session memory.
- Siblings: `mobile` (offline outbox), `tui-apps`, `browser-extensions`.

## Sources
- Electron 45.0 (facts): https://www.electronjs.org/blog/electron-45-0 · schedule: https://releases.electronjs.org/schedule · Wayland default (38.2): https://electronjs.org/blog/tech-talk-wayland
- Electron security checklist (MIT; ideas adapted): https://www.electronjs.org/docs/latest/tutorial/security · fuses: https://www.electronjs.org/docs/latest/tutorial/fuses
- Tauri capabilities (facts; example rewritten): https://v2.tauri.app/security/capabilities/ · updater: https://v2.tauri.app/plugin/updater/
- Microsoft SmartScreen reputation and Artifact Signing: https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation
- Registries checked 2026-12-21 (electron 45.8.2, forge 8.1.2, electron-builder 26.18.0, electron-updater 6.8.11, @electron/fuses 2.1.3, tauri 2.13.1 / 3.0.0-alpha.7): https://registry.npmjs.org/ · https://crates.io/crates/tauri
