# Mobile apps (React Native/Expo, Flutter, native iOS/Android)

> Load when: `app.json`/`app.config.*`, `eas.json`, `metro.config.js`, `pubspec.yaml`, `ios/`, `android/`, `*.xcodeproj`, `build.gradle(.kts)`, SwiftUI/Compose code; tasks on navigation, push, deep links, offline sync, permissions, sign-in, store submission, OTA. Skip when: responsive website or PWA only. Pairs with: `../security/MODULE.md`, `../../stacks/mobile.md`. Verified: 2026-12-21.

## Inspect first
1. `node "${CLAUDE_SKILL_DIR}/kit/stack.mjs"`; `expo`/`react-native` majors or `flutter --version` + `pubspec.yaml`. Installed major beats memory.
2. `ios/`/`android/` committed? Absent or gitignored = Continuous Native Generation (CNG, `npx expo prebuild` generates them); committed = bare, edit native files directly.
3. `npx expo-doctor`, `npx expo config --type public` (plugins, runtimeVersion, updates channel); `flutter analyze`.
4. Android: `compileSdk`/`targetSdk`/`minSdk`, AGP and Kotlin versions (`build.gradle(.kts)`, `libs.versions.toml`).
5. iOS: deployment target (uploads need >= iOS 13), `Info.plist` usage strings, `PrivacyInfo.xcprivacy` (Expo: `ios.privacyManifests`), CocoaPods vs SPM.
6. `eas.json` profiles/channels; `.maestro/`; mobile entries in `features.json`.
7. `which maestro adb emulator xcrun`: decides early whether device verdicts are NOT_RUN(unavailable).

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Cross-platform JS | Expo SDK 58 (React Native 0.88) with CNG + development builds | Brownfield or heavy custom native: bare React Native 0.89 |
| Architecture | New Architecture only (RN 0.82+ runs nothing else; `newArchEnabled:false` ignored) | Legacy-only library: replace it |
| Dart stack | Flutter 3.50 (Dart 3.14) | Team on TS; platform-native look required |
| Native iOS | Swift + SwiftUI; uploads need Xcode 26+ / iOS 26 SDK (since 2026-04-28) | UIKit for complex legacy screens |
| Native Android | Kotlin + Jetpack Compose; targetSdk 36 (Play, since 2026-08-31) | Views in legacy modules |
| Navigation | expo-router; React Navigation 7 in bare RN; Compose Navigation; Flutter go_router 18 | Native navigators for deep native stacks |
| Long lists | FlashList v2 (no size estimates) / `ListView.builder` / `LazyColumn` | Under ~50 static rows |
| Local data | expo-sqlite; react-native-mmkv 4 for KV; Flutter drift 2 or sqflite | A sync engine when conflict handling is the product |
| Device secrets | expo-secure-store / Keychain / Keystore; `flutter_secure_storage` | Never AsyncStorage, plain MMKV, SharedPreferences |
| Builds | EAS Build in the cloud (iOS without a Mac) | Local Xcode/Gradle when available |
| OTA | EAS Update, `runtimeVersion: { "policy": "fingerprint" }`; Flutter: Shorebird | Regulated apps that forbid code push |
| E2E | Maestro (`kit/mobile.mjs`); Detox 20 gray-box RN; XCUITest/Espresso native | Flutter `integration_test` |

## Rules
1. Read the installed SDK major, then the versioned docs (`docs.expo.dev/versions/v<major>.0.0/`); never answer Expo/RN API questions from memory.
2. Add native packages with `npx expo install <pkg>`, then `npx expo-doctor`.
3. In CNG projects never hand-edit `ios/`/`android/`; use config plugins or `expo-build-properties`, because `prebuild --clean` wipes manual edits.
4. Everything in the binary is public: `EXPO_PUBLIC_*`, build-time `.env`, `Info.plist`, `BuildConfig`, Dart constants. Third-party secrets stay on your server.
5. Tokens only in Keychain/Keystore-backed storage, wiped on first launch after an iOS reinstall, excluded from Android Auto Backup; never in logs.
6. Every permission: usage string, request at point of use, denial path, "open Settings" path once the OS stops asking.
7. OTA may change JS/assets only. A new native module, permission, config plugin or SDK bump needs a new binary and runtimeVersion, else the update crashes old binaries at launch.
8. Offline writes go through a persisted outbox with client-generated IDs and server idempotency keys; never fire-and-forget a `fetch` on submit.
9. Assume process death anytime: persist drafts and in-flight state; background work is best-effort (BGTaskScheduler, WorkManager).
10. Deep-link and push params are untrusted: validate, require auth, never run a destructive or paying action without in-app confirmation.
11. Login in the system browser sheet (`ASWebAuthenticationSession`, Custom Tabs) with PKCE or passkeys; never an embedded WebView login.
12. Before submit: in-app account deletion when accounts exist, privacy manifest reasons, Play Data safety form, targetSdk 36, an Apple 4.8-compliant login option if third-party logins exist.
13. Arabic/RTL: test forced RTL on both OSes with logical styles (`marginStart`). SDK 58: iOS `supportsRTL` no longer forces RTL; direction follows `I18nManager`: `allowRTL(true)`; `forceRTL` only to test.
14. No device run = NOT_RUN(unavailable); a web preview never verifies native behavior.

**Expert moves:**
- Upgrade Expo one SDK at a time, never as an OTA.
- Judge speed on release builds on a 3-4 GB phone; cold TTID under 2 s (Play: 5 s excessive); crash/ANR under 1.09 %/0.47 %, no phone model over 8 %.
- From 2027-02-15 the tight Play memory limit is background: 1 GB on 4 GB phones. Release bitmaps and native views when you leave the screen.
- Test the R8 release build before every upload; debug hides stripped classes. DEX rule: >= 25 % shrink/optimize/obfuscate coverage.
- Fingerprint `runtimeVersion` + one EAS channel per profile: an OTA never reaches a foreign binary. Sign updates on plans that allow it.
- Prove requests come from your app on the server (Play Integrity standard requests, App Attest), graded responses, never `MEETS_STRONG_INTEGRITY` as a hard gate.
- App Links: Play App Signing SHA-256, then `pm get-app-links`.

## Patterns
**Native config in CNG (plugin, not edits to `android/`):**
```json
{ "expo": { "plugins": [
  ["expo-build-properties", { "android": { "minSdkVersion": 24 } }],
  ["expo-camera", { "cameraPermission": "Scan receipts to attach them to an expense." }]
], "runtimeVersion": { "policy": "fingerprint" } } }
```

**Outbox sync (offline-first):**
```ts
db.tx(() => { upsertLocal(item); outbox.add({ id: uuidv7(), op: 'upsert', entity: item }); }); // one transaction
// drain on: foreground, connectivity regained, after each write
for (const m of outbox.pending()) {
  const r = await api.post('/sync', m, { headers: { 'Idempotency-Key': m.id } });
  if (r.ok) outbox.done(m.id);
  else if (r.status === 409) resolveConflict(m, await r.json());
  else { outbox.retryLater(m.id); break; } // keep per-entity order
}
```
Pull: changes since a server-issued cursor (never device clock); deletes travel as tombstones; show pending/synced/failed.

**Deep links that open the app:**
- iOS: `https://<domain>/.well-known/apple-app-site-association`, JSON over HTTPS, no redirects, plus `applinks:<domain>` entitlement.
- Android: `/.well-known/assetlinks.json` with the SHA-256 of the Play App Signing key (Play Console -> App integrity), not only the upload key; `android:autoVerify="true"`.
- One parser validates and maps to screens; unknown paths -> safe fallback. Flutter 3.50 release builds ignore `route` intent extras: route through the router.

**Push:** ask permission (Android 13+ `POST_NOTIFICATIONS`); send the token with the user id, refresh each launch, delete on logout. Expo needs FCM v1 + an APNs key in EAS. SDK 58 shows foreground notifications unless `setNotificationHandler` says otherwise. No private data in the body.

**Old -> new (2026):**
- RN 0.84: Hermes V1 default, precompiled iOS builds. RN 0.87: Strict TypeScript API (deep `react-native/Libraries/*` imports are type errors); Node 22, AGP 9, Kotlin 2 minimums. RN 0.89: SwiftPM default for new projects.
- Expo SDK 58: `SceneDelegate.swift` lifecycle; `InteractionManager` -> `requestIdleCallback`, root `Touchable` -> `Pressable`; `File.write()` async; R8 on in release; CLI sets `NODE_ENV`.
- CocoaPods trunk read-only since 2026-12-02: old pods install, new SDK releases are SPM-only; Flutter 3.50 warns when SwiftPM is off.
- Flutter 3.50: `material.dart`/`cupertino.dart` -> `material_ui`/`cupertino_ui` (`dart fix --apply --code=migrate_design_widgets`); `dart:html`/`package:js` -> `dart:js_interop`.
- targetSdk 36: edge-to-edge enforced (safe-area insets / `WindowInsets`); predictive back (`OnBackPressedDispatcher`); orientation locks ignored on >= 600dp (opt-out gone at 37). targetSdk 37: `ACCESS_LOCAL_NETWORK`, background audio needs a foreground service, OTP SMS withheld 3 h (SMS Retriever), Certificate Transparency on.

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| Crash at launch right after an OTA update | JS needs a native module the binary lacks; runtimeVersion unchanged | Fingerprint runtimeVersion; republish to the right channel; roll back the update |
| New project lands on SDK 57 / Expo Go refuses it | `create-expo-app` follows the Expo Go store release; Expo Go runs only one SDK | `npx create-expo-app --template default@sdk-58` + development build |
| "TurboModuleRegistry ... could not be found" | Running in Expo Go, or native code not rebuilt | Development build (`npx expo run:android` / EAS dev build) |
| Release Android crashes, debug fine | R8 (default in SDK 58) stripped reflection-used classes | Keep rules (`expo-build-properties`/`proguard-rules.pro`); test release |
| `IllegalArgumentException: Targeting S+ ... FLAG_IMMUTABLE` | `PendingIntent` flags lack a mutability flag | `FLAG_IMMUTABLE` (MUTABLE only for inline reply/bubbles) |
| App Links open the browser | assetlinks has only the upload-key SHA, redirect, wrong type | Add Play signing SHA-256; serve JSON directly; `adb shell pm get-app-links <pkg>` |
| Universal links ignored | AASA redirect, missing entitlement, Apple CDN cache | Serve at `/.well-known/` directly, add entitlement, reinstall |
| Push silent in production | Wrong APNs environment, no FCM v1 creds, permission never asked | APNs key + FCM v1 in EAS; request permission; test release |
| App Store mail ITMS-91053 | Required-reason API without manifest entry (often an SDK) | Add reasons to `PrivacyInfo.xcprivacy`; update the SDK |
| Pod not found for a new SDK version | Released after trunk went read-only (SPM only) | Pin the last pod or move the dep to SPM |
| Reinstalled iOS app logs into the old account | Keychain survives uninstall | Wipe Keychain on first launch (flag in plain storage) |
| Gradle/Metro 403 in a cloud sandbox | Proxy blocks Maven/npm | Gradle `systemProp.https.proxyHost`; or EAS |
| Scroll jank, memory climbs on low-end Android | Non-virtualized list, full-res images | FlashList, sized `expo-image`, memoized rows |

## Security
General: `../security/MODULE.md`. Mobile-specific:
- **Bundle extraction:** proxy third-party APIs through your backend with per-user auth and rate limits.
- **Token theft at rest:** Keychain/Keystore; short-lived access + rotating refresh; clear on logout; `...THIS_DEVICE_ONLY` for device-bound keys.
- **Deep-link/intent injection:** validate params; Android components `exported="false"` unless needed.
- **WebView:** only your origins (`originWhitelist`, `onShouldStartLoadWithRequest`), `allow*AccessFromFileURLs` false, local HTML via `WebViewAssetLoader`, no bridge to untrusted pages.
- **Sensitive screens:** Android `FLAG_SECURE` (targetSdk 37 ignores `setContentCaptureEnabled(false)`); hide content in the iOS app-switcher snapshot.
- **Logs/crash reports:** scrub tokens/PII; strip `console.*` and `debugPrint` in release; Swift `Logger` interpolations default to private, never mark tokens `.public`.
- **Pinning/root detection** are speed bumps; if you pin, pin public keys with a backup pin and a remote off switch.
- **OTA channel = remote code push to every user:** restrict who can publish; EAS Update code signing (Production/Enterprise plans).

## Performance
Measure on release/profile builds only (numbers, tools and fix order: `performance-and-vitals.md`).
1. Cold start: defer non-critical SDK inits past first frame; no large synchronous storage reads at boot.
2. Lists/images: virtualize anything that can exceed one screen, stable keys, images decoded at display size.
3. Animations off the JS thread (Reanimated worklets); Flutter `const` widgets, small rebuild scopes.
4. Size: AAB, R8 + resource shrinking. Algeria: low-RAM phones, metered data: test on a low-end device.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Types, lint, unit | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` (tsc, `expo lint`, jest-expo) | PASS/FAIL; no tests = NOT_RUN(empty) |
| Deps/config | `npx expo-doctor` | PASS/FAIL |
| JS bundles | `npx expo export --platform android` / `--platform ios` (no device) | PASS/FAIL |
| Config plugins | `npx expo prebuild --no-install` (CNG only; generated dirs gitignored) | PASS/FAIL |
| Flutter | `flutter analyze` + `flutter test` (host VM) | PASS/FAIL |
| Android JVM | `./gradlew testDebugUnitTest lintDebug` | PASS/FAIL or NOT_RUN(unavailable) without SDK |
| iOS | `xcodebuild test` needs macOS | NOT_RUN(unavailable) on Linux; substitute `swift test` for pure-Swift SPM logic |
| Device E2E | `node "${CLAUDE_SKILL_DIR}/kit/mobile.mjs" --all` | PASS/FAIL, else NOT_RUN(unavailable) with flows in `.maestro/ultron/` |
| RTL | `node "${CLAUDE_SKILL_DIR}/kit/rtl.mjs"` | PASS/FAIL |
| Cloud build | `eas build --profile preview` | Needs the user's Expo account: ask; else NOT_RUN(skipped) |

Cloud sandbox (no simulator/emulator/Mac): gestures, permissions, push, deep links, biometrics, camera are NOT_RUN(unavailable); hand over Maestro flows + the EAS command.

## Review checklist
- [ ] `npx expo install` for native deps; expo-doctor clean; native change => new binary
- [ ] No secret or admin endpoint in the bundle or `EXPO_PUBLIC_*`
- [ ] Tokens in secure storage, cleared on logout and iOS reinstall; new permission has usage text and denial path
- [ ] Deep-link/push params validated; destructive actions confirmed
- [ ] Offline writes idempotent; failures visible and retryable
- [ ] Lists virtualized, images sized; insets and predictive back on Android 16
- [ ] RTL checked, logical styles
- [ ] targetSdk 36+; privacy manifest and Data safety updated for new SDKs; sign-in restore planned (April 2027)
- [ ] Host unit tests plus a Maestro flow or features.json steps using `testID`s

## Go deeper
- `native-code-and-upgrades.md`: open for SDK upgrades, config plugins vs Expo modules, native threading, Pigeon/FFI, readable crashes, OTA, signed updates.
- `performance-and-vitals.md`: open for slow start, jank, ANRs, memory, Play crash/ANR/startup thresholds and the 2027 memory (per RAM tier), bitmap and DEX rules.
- `store-release-and-signing.md`: open for first Play/App Store release (12-tester rule), versionCode/build numbers, signing keys, testing tracks, staged/phased rollout and rollback, recurring rejections, Android developer verification for APKs outside Play.
- `sign-in-and-device-trust.md`: open for token storage classes, what survives reinstall/restore, Restore Credentials, passkeys and OTP, Play Integrity and App Attest.
- `../../stacks/mobile.md`: Expo scaffold and `kit/mobile.mjs` -> Maestro. Siblings: `pwa-offline`, `messaging-notifications` (push backend), `auth-identity`.

## Sources
Facts only, opened 2026-12-21:
- https://expo.dev/changelog/sdk-58 · https://reactnative.dev/blog · https://flutter.dev/blog/whats-new-in-flutter-3-50
- https://developer.android.com/google/play/requirements/target-sdk · https://support.google.com/googleplay/android-developer/answer/18852573
- https://developer.android.com/about/versions/17/behavior-changes-17 · https://developer.apple.com/support/upcoming-requirements/
- Registries (expo 58.1.4, react-native 0.89.1, flash-list 2.3.3, mmkv 4.3.2, detox 20.51.4, @react-navigation/native 7.5.4, go_router 18.2.1, drift 2.36.0): https://registry.npmjs.org/ · https://pub.dev/
