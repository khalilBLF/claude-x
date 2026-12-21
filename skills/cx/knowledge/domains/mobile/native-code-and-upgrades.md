# Native code and SDK upgrades (Expo/React Native, Flutter)
> Read when: upgrading Expo SDK or React Native, a library is not compatible with the New Architecture, you need native code (config plugin, Expo module, platform channel, FFI), a native crash has no readable stack, or an OTA/runtime version question involves native changes. Verified 2026-12-21 on docs.expo.dev (SDK upgrade walkthrough, Expo Modules API), flutter.dev (3.50 notes) and the CocoaPods read-only notices.

`MODULE.md` gives the versions and the CNG rule (never hand-edit generated `ios/`/`android/`). Store release lives in `store-release-and-signing.md`; performance in `performance-and-vitals.md`.

## 1. The Expo SDK upgrade loop
1. One SDK at a time, on a branch. Skipping SDKs hides which change broke what.
2. `npm install expo@^<N>.0.0` (or the yarn/pnpm/bun equivalent), then `npx expo install --fix` to align every Expo-managed package, then `npx expo-doctor`.
3. CNG projects: delete `android/` and `ios/` and regenerate (`npx expo prebuild`, `npx expo run:<platform>` or an EAS build). Bare projects: `npx pod-install` and apply the native diff from the React Native upgrade helper.
4. Read the SDK changelog's "upgrading your app" section before running the app: renamed packages, removed APIs and default changes (e.g. R8 on, notification handler defaults) are listed there.
5. New development build, then run the Maestro flows and a release build. Expo Go only runs the latest SDK, so it cannot verify an upgrade of a production app.
6. Bump `runtimeVersion` (automatic with the fingerprint policy) and ship a new binary: an SDK upgrade is never an OTA update.

Before step 1, inventory native dependencies: `npx expo-doctor` reports packages that are unmaintained or unknown for the New Architecture (React Native Directory data). Replace abandoned libraries first, in their own PR, on the old SDK.

## 2. Where native code belongs
| Need | Use | Why |
|---|---|---|
| Change `Info.plist`, `AndroidManifest.xml`, Gradle or Podfile settings | config plugin (`withInfoPlist`, `withAndroidManifest`, `withAppBuildGradle`, `withPodfile`) | survives `prebuild --clean`; reviewed in JS |
| Call a platform API (sensors, files, payments SDK) or wrap a native SDK | Expo module (Swift + Kotlin, Expo Modules API) in `modules/` | typed, works with the New Architecture, same code for both stores |
| A native view (map, video, camera preview) | Expo module with `View` | props/events defined in the DSL |
| Fix a bug in a third-party native package | `patch-package` with an upstream PR link in the patch | temporary and visible; remove when upstream ships |
| Bare app with an existing native team | edit `ios/`/`android/` directly | only when the project is not CNG |
- `withDangerousMod` (raw file writes) is the last resort: it breaks silently when the template changes. Prefer the typed mods.
- Plugins must be idempotent (prebuild runs them on a fresh template each time) and must not import React Native code: they run in Node at build time.
- Check the result without a device: `npx expo prebuild --no-install` then read the generated diff; `npx expo config --type introspect` shows what mods produced.

## 3. Expo Modules API facts that decide behaviour
- `Function` is synchronous and blocks the JavaScript thread until it returns: only for trivial, constant-time work.
- `AsyncFunction` returns a Promise and runs off the JavaScript thread by default (`.runOnQueue` changes the queue); `AsyncFunction`s on a `View` run on the main thread by default, which is where UI work must happen.
- Up to 8 arguments per function; use a record/struct argument for more.
- `Events` + `sendEvent(name, payload)` for native-to-JS streams; throttle high-frequency sources (sensors, download progress) to what the UI can draw.
- `Constant` (computed once, cached) replaces the deprecated `Constants`; `Property` for getters/setters; `OnCreate`/`OnDestroy` for setup and cleanup of SDK clients and listeners.
- Scaffold a local module with `npx create-expo-module@latest --local`; it is autolinked from `modules/`.

## 4. Threads and lifecycles in native code
- iOS: UIKit/SwiftUI only on the main thread; never block it with network or disk. Android: UI on the main thread, I/O on a background dispatcher; a blocked main thread for about 5 s is an ANR.
- Keep references to the current Activity/ViewController weak or re-fetch them; holding them leaks the whole screen.
- Promise rules: resolve or reject exactly once; a never-settled promise is a hung UI that no error tracker reports.
- Background work needs platform schedulers (BGTaskScheduler, WorkManager); a JS timer does not run when the app is suspended.

## 5. Flutter equivalents
| Need | Use |
|---|---|
| Typed calls to platform code | Pigeon-generated platform channels (no hand-written string channel names) |
| C/C++/Rust library | `dart:ffi` with `ffigen` bindings; Java/Kotlin via `jnigen` |
| Plugin for others | federated plugin (`*_platform_interface`, one package per platform) |
| Upgrade | `flutter upgrade`, then `flutter pub upgrade --major-versions` deliberately, `dart fix --apply`, `flutter analyze` |
Flutter 3.50 (Dart 3.14) deprecates `material.dart`/`cupertino.dart` imports in favour of `material_ui`/`cupertino_ui` (`dart fix --apply --code=migrate_design_widgets`); run it in its own commit. It also warns on every CLI command when SwiftPM is disabled (the CocoaPods fallback will be removed), and release builds on Android ignore `route`, `dart_entrypoint` and `cached_engine_id` intent extras: deep links must go through your router, not an initial-route extra.

## 6. Crashes you can actually read
- Release stacks are minified: upload the Android R8 `mapping.txt`, iOS dSYMs and Hermes/JS source maps for every build to the crash reporter (Sentry, Crashlytics). EAS builds expose them as artifacts; wire the upload into the build profile.
- Keep `versionCode`/build number and the OTA update id in every crash report; without them you cannot tell a native crash from a bad OTA.
- Reproduce on a release build: `adb logcat -b crash` and `adb logcat AndroidRuntime:E *:S` on Android; Xcode Organizer crash logs and device console on iOS.
- A crash only after an OTA update means JS called native code the binary lacks: roll the update back first, investigate second.

## 7. OTA and runtime versions with native changes
- Fingerprint policy hashes native-affecting inputs (native dirs, config plugins, native dependency versions, relevant app config). Compare two commits with the fingerprint CLI before promising "this can ship OTA".
- One EAS channel per build profile (production, preview); never point a preview channel at production binaries.
- Keep the previous update available for rollback; publish to a small rollout percentage when your plan supports it.
- Signed updates (Production/Enterprise plans only): `npx expo-updates codesigning:generate`, then `codesigning:configure` (sets `updates.codeSigningCertificate` and `codeSigningMetadata`), publish with `eas update` plus the signing key path flag; keep that key out of the repo and CI logs. Unsigned, whoever holds an EAS token can push code to every user.

## 8. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Build fails right after an SDK bump | `npx expo install --fix` run | stale `ios/`/`android/` in a CNG project | a native lib without support for the new RN |
| "TurboModuleRegistry ... could not be found" | running in Expo Go | dev build older than the native change | module not autolinked (`modules/` path, package name) |
| Plugin change has no effect | plugin not listed in app config | prebuild not rerun | mod overwritten by a later plugin (order matters) |
| UI freezes when calling native | sync `Function` doing I/O | `AsyncFunction` forced to the main queue | promise never settled |
| Crash stack is unreadable | mapping/dSYM/source maps not uploaded | wrong build id | Hermes source map from another bundle |
| OTA update crashes old installs | runtime version not bumped for a native change | wrong channel | update published from the wrong branch |
| `pod install` cannot find a new SDK version | trunk read-only since 2026-12-02: new releases ship only via SPM | pin the last pod version or move the dep to SPM | stale `Podfile.lock` / specs cache (`pod repo update`) |

## Sources
- Expo, upgrading the SDK walkthrough: https://docs.expo.dev/workflow/upgrading-expo-sdk-walkthrough/
- Expo Modules API reference: https://docs.expo.dev/modules/module-api/
- What's new in Flutter 3.50: https://flutter.dev/blog/whats-new-in-flutter-3-50
- Google Mobile Ads, prepare for CocoaPods read-only mode (2026-11): https://developers.google.com/ads/blog/posts/2026/11/prepare-for-cocoapods-read-only-mode
