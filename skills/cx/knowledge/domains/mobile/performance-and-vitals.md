# Performance, stability and the 2027 Play quality bar
> Read when: an app is slow to start, janks while scrolling, gets killed in the background, shows crash/ANR spikes, has a Play Console "bad behavior" warning, or must pass the 2027 Google Play memory, DEX and sign-in-restore rules. React Native/Expo, Flutter and native. Verified 2026-12-21 on developer.android.com (vitals pages), Play Console Help (Product Requirements) and the Android Developers Blog (2026-08).

`MODULE.md` lists the four performance levers. This file is the numbers that Play enforces, how to measure on the right build, and the fix order per symptom. Store mechanics live in `store-release-and-signing.md`; generic profiling method in domain `performance`.

## 1. The numbers Google Play judges you by
Bad-behavior thresholds (Android vitals; exceeding them reduces store visibility and can add a warning on your listing):

| Metric | Overall | Per phone model |
|---|---|---|
| User-perceived crash rate | 1.09 % | 8 % |
| User-perceived ANR rate | 0.47 % | 8 % |
| Excessive partial wake locks | 5 % | - |

Startup is "excessive" at cold >= 5 s, warm >= 2 s, hot >= 1.5 s, measured as time to initial display (TTID, the first frame). Aim far below: users on low-end phones feel 2 s.

Play Product Requirements, enforced from **2027-02-15** (verified 2026-12-21 on Play Console Help answer 18852573):
- **Memory (anonymous RSS + swap)**: daily P90 over a rolling 7 days, reported from Android 16+ devices, per RAM tier and process state. Apps:

| Device RAM tier | Foreground | User-perceived service / Background |
|---|---|---|
| under 4 GB (< 3200 MB) | not judged | not judged |
| 4 GB | 2 GB | 1 GB |
| 6 GB | 2.25 GB | 1.25 GB |
| 8 GB | 2.25 GB | 1.5 GB |
| 12 GB | 3.25 GB | 1.75 GB |
| 16 GB | 4.25 GB | 2 GB |
Games get higher limits (4 GB tier: 2.25 GB foreground, 2 GB background). Cached state has no memory limit. The background limit is the one apps break: a 4 GB phone allows 1 GB once you leave the screen.
- **Bitmap memory (P90)**: 200 MB in user-perceived-service and background states, 400 MB cached, no limit in foreground. Release bitmaps when you leave the foreground.
- **DEX optimization**: apps with more than 10 MB of DEX code (games 50 MB) need at least 25 % coverage for each of optimization, shrinking and obfuscation (R8). Expo SDK 58 turns R8 on for release (`android.enableMinifyInReleaseBuilds`); bare RN and native apps set `isMinifyEnabled` + `isShrinkResources` themselves; a broad `-keep class **` rule silently fails this.
- **Sign-in restore, from April 2027**: apps with sign-in restore it on a new device with Credential Manager's Restore Credentials (games exempt for now). Implementation: `sign-in-and-device-trust.md`.
Thresholds can change: re-read the Play Product Requirements page before quoting them in a plan.

## 2. Measure on the right build, on the right phone
- Never judge performance on debug: RN debug runs unoptimized JS with dev checks; Flutter debug is JIT. Use a release build (RN), `flutter run --profile` (Flutter), or a `benchmark`/release variant (native).
- Test device: a 3-4 GB RAM Android phone from the target market, not the flagship you develop on. In Algeria and similar markets this is the median user.
- Startup: `adb shell am start -W -S <pkg>/<activity>` (TotalTime = TTID). Signal readiness with `reportFullyDrawn()` (or Compose `ReportDrawnWhen`) so Play and Macrobenchmark can also see TTFD.
- Frames: Android Studio profiler / Perfetto trace; Flutter DevTools performance view; RN DevTools Performance panel (0.83+) for JS, plus a native trace for UI-thread work.
- Memory: `adb shell dumpsys meminfo <pkg>`, Android Studio memory profiler, LeakCanary in debug builds; Xcode Instruments (Allocations, Leaks) and the Organizer's memory/hang reports on iOS.
- Field data beats lab data: Play vitals, Firebase Performance/Crashlytics, Sentry, or MetricKit (iOS) for hangs and launch time from real devices.

## 3. Startup: fix order
1. Nothing heavy before the first frame: no synchronous storage reads of large blobs, no SDK that blocks `Application.onCreate`/app init. Defer analytics, ads, feature flags, remote config to after first render or idle.
2. Ship ahead-of-time help: Baseline Profiles (native/Compose apps; Macrobenchmark generates them) so ART precompiles the startup path; Hermes bytecode (default in RN) instead of parsing JS at launch.
3. Smaller first screen: one lightweight route, skeleton instead of waiting on the network, images sized for the device.
4. RN: avoid importing every screen at the root (lazy routes, `React.lazy` where supported); check bundle size with the Metro bundle visualizer or `npx expo export --dump-sourcemap` + source-map-explorer.
5. Splash: use the platform `SplashScreen` API (required from Android 12); keep it up while the first screen renders, not while optional work runs.

## 4. Jank: where frames go
| Stack | First suspect | Fix |
|---|---|---|
| RN list | non-virtualized `ScrollView` + `map`, inline `renderItem`, rows re-rendering | FlashList v2 (no size estimates needed), memoized row component, stable `keyExtractor` |
| RN animation | animation driven from JS state | Reanimated worklets on the UI thread; avoid `setState` per frame |
| RN images | full-size photos decoded in rows | `expo-image` with sized sources, memory/disk cache, `recyclingKey` in recycled lists |
| Flutter | rebuilding large subtrees | split widgets, `const` constructors, `RepaintBoundary` around animated parts, `ListView.builder` |
| Flutter images | decoding at full resolution | `cacheWidth`/`cacheHeight` on `Image`, `ResizeImage` |
| Compose | unstable parameters causing recomposition | stable/immutable models, `remember`, `derivedStateOf`, `key` in `LazyColumn` items; check the compiler stability report |
| SwiftUI | huge `body` invalidated by one `@Published` change | smaller views, `@Observable` (fine-grained), `LazyVStack`, avoid `AnyView` in lists |

## 5. ANRs and hangs
- Android ANR: main thread blocked about 5 s for input. Usual causes: disk or network on main thread, `SharedPreferences.commit()`, locks held by a background thread, slow `BroadcastReceiver.onReceive`, large JSON parsing at startup. Enable StrictMode in debug builds to catch disk/network on main.
- RN: the JS thread being busy does not ANR the app but freezes touch handling; long synchronous work goes to a native module, a worklet, or chunks.
- iOS: hangs over 250 ms are reported in the Organizer and MetricKit; the watchdog kills apps that block launch or resume too long. Same causes: sync I/O, main-actor work, lock contention.
- Background kills: assume the OS kills you; persist state (MODULE.md rule 9) and resume from it. Foreground services need a declared type on Android 14+, and Play reviews the justification.

## 6. Memory under the 2027 rules
- Bitmaps are the usual offender: decode at display size, cap image cache sizes, clear large caches in `onTrimMemory` (Android) or on `didReceiveMemoryWarning` / scene background (iOS).
- RN: a WebView, maps or video player per screen keeps native memory alive after navigation; unmount them (`unmountOnBlur`/`freezeOnBlur` choices) and check with `dumpsys meminfo` after navigating back and forth 20 times.
- Leaks: listeners and subscriptions not removed in `useEffect` cleanups, `dispose()` missing in Flutter controllers, closures capturing activities/contexts on Android.
- Keep split APKs: AAB uploads let Play serve only the needed ABI and densities; Play warns on limited split-bundle usage.

## 7. Size and data
- Android: R8 + resource shrinking; drop unused ABIs only if you ship APKs outside Play; `--split-debug-info` and `--obfuscate` for Flutter release; `flutter build appbundle --analyze-size`.
- iOS: App Thinning report from Xcode export; strip unused asset catalogs and fonts.
- First-launch downloads (models, map tiles, fonts) hurt on metered data: ask or defer, show size.

## 8. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Cold start > 2 s on a mid phone | work in app init / root component | large synchronous storage read | Baseline Profile / Hermes bytecode present |
| Play warning: crash rate | top cluster in Play vitals / Crashlytics | R8 stripped a class (release only) | one device model > 8 % |
| ANR spike after a release | StrictMode violations in debug | new SDK init on main thread | receiver or service doing I/O |
| Scroll stutters only on low-end Android | non-virtualized list | full-size images | row re-renders (React Profiler / recomposition counts) |
| App reloads when returning from camera/share | process death | state not persisted | heavy memory on the previous screen |
| Memory warning in Play Console | bitmaps held in background | native views not unmounted | P90 RAM tier where it exceeds |
| DEX optimization alert | R8 disabled in release | broad `-keep` rules | dependency shipping huge unshrunk code |
| Users must sign in again on a new phone | Restore Credentials not implemented | `E2eeUnavailableException` not retried without cloud backup | server rejects restored session |

## Sources
- Android vitals overview and thresholds: https://developer.android.com/google/play/vitals
- App startup time in Android vitals (5 s / 2 s / 1.5 s): https://developer.android.com/google/play/vitals/launch-time
- App startup time guide (TTID, TTFD, reportFullyDrawn): https://developer.android.com/topic/performance/vitals/launch-time
- Android Developers Blog, memory optimization and secure onboarding (2026-08): https://android-developers.googleblog.com/2026/08/app-quality-memory-optimization-secure-onboarding.html
- Play Console Help, Product Requirements (memory, bitmap, DEX thresholds): https://support.google.com/googleplay/android-developer/answer/18852573
