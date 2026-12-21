# Signing, notarization and auto-update pipelines (Electron, Tauri)

> Read when: setting up or fixing release CI for a desktop app; SmartScreen or Gatekeeper warnings; "app is damaged"; updates not offered, not installing or rolling back; choosing installer formats; staged rollouts; losing or rotating signing keys.

Desktop releases fail in ways web deploys never do: a bad update can strand every installed copy, and a lost key cannot be
recovered. Treat the release pipeline as production code with its own tests.

## Decision table: installer and update mechanism
| Stack / need | Installer | Updater | Notes |
|---|---|---|---|
| Electron, simplest, public GitHub repo | Forge `maker-squirrel` (Win), `maker-zip`+dmg (mac) | built-in `autoUpdater` + update.electronjs.org | Squirrel.Windows installs per user in `%LocalAppData%`, no admin prompt |
| Electron, custom installers/private feeds | electron-builder NSIS (Win), dmg+zip (mac), AppImage/deb/rpm (Linux) | electron-updater (generic, S3, GitHub, private server) | electron-updater does NOT support Squirrel.Windows; macOS needs the zip target next to dmg |
| Enterprise Windows deployment (Intune/SCCM) | MSI/MSIX | the IT tool, not in-app | in-app updaters fight managed installs: disable them there |
| Microsoft Store | MSIX | Store | Store re-signs: no SmartScreen prompt, no own certificate |
| Tauri 2 | NSIS or MSI (Win), dmg/app (mac), AppImage/deb/rpm | updater plugin with mandatory signatures | on Windows the app exits automatically during install |

## Windows signing
- Since June 2023 code-signing private keys must live in hardware (HSM/token): a `.pfx` in CI secrets is no longer issuable. Options: Azure Artifact Signing (formerly Trusted Signing; Microsoft's recommended non-Store route, starts at $9.99/month, identity validation, limited countries), a CA's cloud HSM signing service, or a self-managed HSM/Key Vault key.
- EV certificates no longer bypass SmartScreen. Reputation is built per publisher identity and per file hash through clean downloads (weeks, hundreds of installs, no published threshold). Keep ONE signing identity; changing certificates affects publisher trust.
- Sign every PE file you ship (exe, dll, the installer, the uninstaller), not only the outer installer; never modify a file after signing (resource edits, compression after sign break the signature).
- Always timestamp (RFC 3161 server of your CA): without it signatures die when the certificate expires.
- Forge: `windowsSign` options (`signToolPath`, `signWithParams`) are shared by Forge, Packager, electron-winstaller and electron-wix-msi. Non-Windows CI can sign with `jsign` against Artifact Signing.
- Verify: `signtool verify /pa /v file.exe` on Windows; `osslsigncode verify` on Linux.

## macOS signing and notarization
- Developer ID Application certificate + hardened runtime + secure timestamp + notarization + stapling. Gatekeeper on current macOS blocks unnotarized downloads by default.
- Electron: `@electron/osx-sign` and `@electron/notarize` (used by Forge/Packager under the hood). Notarize with `notarytool` (altool is retired). Prefer an App Store Connect API key in CI over an Apple ID password.
- Electron needs `com.apple.security.cs.allow-jit` under the hardened runtime. The `@electron/osx-sign` default plist (checked 2026-12-21) also grants audio input, bluetooth, camera, print, USB, location and photos: ship your own plist with allow-jit plus only what you use; every extra entitlement is attack surface and a review question.
- Squirrel.Mac (and electron-updater on mac) requires a signed app: unsigned builds never auto-update.
- Signing affects runtime features too: `safeStorage`, login items and the cookie-encryption fuse behave differently unsigned.
- Strip `com.apple.quarantine` from artifacts before uploading them (Apple's upload rule) and staple the ticket to the dmg/app: `xcrun stapler staple`, then `xcrun stapler validate`, `spctl -a -vv -t install`.
- Universal or per-arch: ship arm64 + x64 (or universal); the updater feed must offer the right arch per client.

## electron-updater specifics
- Feed files `latest.yml`, `latest-mac.yml`, `latest-linux.yml` plus a `.blockmap` per artifact (differential downloads). Upload them with the artifacts in the same release step; a feed pointing at a missing file breaks every client's check.
- Staged rollout: add `stagingPercentage: 10` to the feed yourself (the builder does not write it). In current electron-builder the manifest is signed: change the percentage with `npx electron-builder sign-update-manifest dist/latest.yml` and upload; a hand-edited signed feed fails with `ERR_UPDATER_MANIFEST_SIGNATURE_INVALID` and reaches nobody.
- To pull a bad release, publish a HIGHER version; you cannot revoke an older signed feed or downgrade clients by re-uploading.
- Windows update signature checks compare against the publisher name of the installed app's certificate: a certificate change (new CA, new subject) can make every client reject the next update. Plan the transition release (accept both names) before switching.
- `autoInstallEvent` defaults to installing on quit; for kiosks/POS that never quit, schedule an explicit `quitAndInstall` at a safe moment (closing time), never mid-sale.

## Tauri updater specifics
- Signatures are mandatory: `tauri signer generate`; public key in `tauri.conf.json`; `TAURI_SIGNING_PRIVATE_KEY` (content or path) and optional `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` as real env vars at build (`.env` files are not read); `bundle.createUpdaterArtifacts: true` (`"v1Compatible"` only when migrating from Tauri 1; slated for removal in v3).
- Static `latest.json`: `version` (SemVer), optional `notes`, `pub_date` (RFC 3339), `platforms` keyed `os-arch` (`windows-x86_64`, `darwin-aarch64`, `linux-x86_64`, ...) each with `url` and `signature` = the CONTENTS of the `.sig` file, not a path. The whole file is validated before the version is compared: one broken platform entry blocks updates for every platform.
- Dynamic server: reply `204 No Content` when there is no update, `200` with `url`, `version`, `signature` when there is.
- Windows `installMode`: `passive` (default, progress bar, no interaction), `basicUi`, `quiet` (needs per-user install or admin).
- Back up the private key and its password offline in two places: losing it means installed users can never update again without a manual reinstall.

## Release pipeline shape
1. Build per OS/arch on native runners (macOS signing/notarization needs macOS; Windows signing needs Windows or jsign).
2. Sign inner binaries, then package, then sign installers; notarize and staple on mac.
3. Verify signatures in CI on the produced artifacts (commands above); fail the job on any unsigned PE/Mach-O.
4. Smoke-test install + launch + update-from-previous-version on a clean VM before publishing the feed. The update path (N-1 -> N) is the test that matters; fresh installs hide updater bugs.
5. Publish artifacts first, feed last (atomic from the client's view); start with a staged percentage.
6. Watch crash/telemetry for the new version; widen rollout or ship N+1.
Secrets: signing credentials only in the CI secret store, scoped to the release job on protected tags; never on PR builds from forks.

## Symptom -> first three checks
| Symptom | Check first |
|---|---|
| SmartScreen "unrecognized app" on a signed build | new or changed signing identity (reputation starts over); unsigned inner files; download count still low |
| "Windows protected your PC" after an update only | new certificate subject; installer signed but not timestamped and cert expired |
| macOS "app is damaged / can't be opened" | not notarized or not stapled; quarantine attribute on uploaded artifact; signature broken by post-sign modification |
| mac update downloads, never installs | app unsigned; zip target missing; app running from the dmg or a read-only location |
| No client sees the new version | feed file not uploaded or stale; staged percentage 0; signed feed edited by hand; version not higher |
| Tauri updater error for all users | one invalid platform entry in `latest.json`; `signature` holds a path; key pair mismatch with `tauri.conf.json` |
| Update loops (installs, restarts, offers again) | installed version string differs from feed version; per-machine vs per-user install mismatch |
| AV quarantines the app | unsigned helper executables; self-extracting/packed binaries; report a false positive with the signed hash |

## Sources
- Electron code signing tutorial: https://www.electronjs.org/docs/latest/tutorial/code-signing
- electron-builder auto update (targets, stagingPercentage, signed manifests): https://www.electron.build/docs/features/auto-update
- Tauri v2 updater plugin: https://v2.tauri.app/plugin/updater/
- Microsoft, SmartScreen reputation for Windows apps: https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation
