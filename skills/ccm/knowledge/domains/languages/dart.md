# Dart (and Flutter) card (verified 2026-12-18)
> Read when: writing or reviewing Dart or Flutter code: `pubspec.yaml`, `analysis_options.yaml`, widgets, state management, l10n, `dart fix`.

## Versions and toolchain
| Item | State (verified 2026-12) | Note |
|---|---|---|
| Dart | 3.14 (2026-11-11); 3.13 (2026-08-12) | Flutter stable bundles a matching Dart: `flutter --version` is the truth |
| Flutter | 3.4x stable line (3.47 release notes published) | pin with FVM or the CI action's version input |
| Lints | flutter_lints 6.0.0 · very_good_analysis 11.1.0 | in `analysis_options.yaml` |
| Packages | intl 0.20.3 · pdf 3.14.0 | |

Dart 3.13: primary constructors are stable (`class Point(final int x, final int y);`), native tree-shaking via `@RecordUse`, formatter style changes (method chains, blank lines between import groups) once you move to 3.13 language version. Dart 3.14: automated SDK migrations, faster Wasm.
Flutter 3.47 notes: Impeller default on Windows and Linux, AGP 9 + built-in Kotlin in Android templates, macOS minimum 12.

## Idioms that matter
- Sound null safety: prefer non-nullable fields with constructors; `late` only when initialization is guaranteed (it throws at runtime otherwise).
- Sealed classes + `switch` expressions with patterns for state (`sealed class OrderState`), exhaustive by the compiler.
- Records for small multi-value returns `(int total, int count)`.
- Every `Future` is awaited or explicitly `unawaited(...)`; enable `unawaited_futures` and `discarded_futures` lints.
- After an `await` in a widget, check `if (!context.mounted) return;` before using `context`.
- CPU-heavy work (PDF generation, big JSON, image resize) in `Isolate.run(...)` so the UI thread keeps 60/120 fps.
- Money: `int` minor units (whole DZD); `NumberFormat.currency(locale: 'ar_DZ', symbol: 'د.ج')` from `intl` for display only.
- State management: follow the repo (Riverpod, Bloc, Provider); do not introduce a second one.

## Flutter localization and RTL (Arabic-first apps)
- `flutter_localizations` + `generate: true` in `pubspec.yaml`, ARB files in `lib/l10n/` (`app_ar.arb`, `app_fr.arb`), `l10n.yaml`; ICU plural syntax in ARB supports Arabic `zero/one/two/few/many/other`.
- `MaterialApp(locale: ..., supportedLocales: AppLocalizations.supportedLocales, localizationsDelegates: AppLocalizations.localizationsDelegates)`: Arabic locale flips `Directionality` automatically.
- Use `EdgeInsetsDirectional`, `AlignmentDirectional`, `PositionedDirectional`, `TextAlign.start`; `Icon(..., matchTextDirection: true)` for directional custom icons (Material back/forward icons already adapt).
- Mixed content (phone `+213...`, codes, emails): wrap in `Directionality(textDirection: TextDirection.ltr, child: ...)` or insert Unicode isolates; set `TextField(textDirection: TextDirection.ltr, keyboardType: TextInputType.phone)` for phone fields.
- Font: bundle an Arabic font with good glyph coverage (Noto Naskh/Kufi Arabic, Cairo, Tajawal, IBM Plex Sans Arabic) and set it in the theme; check fallback for Latin.
- Details: `../arabic-rtl-i18n/print-pdf-mobile.md`.

## Top traps
| Symptom | Cause | Fix |
|---|---|---|
| `LateInitializationError` | `late` field read before set | constructor init or nullable + check |
| "Looking up a deactivated widget's ancestor" / setState after dispose | async gap | `context.mounted` / `mounted` checks; cancel subscriptions in `dispose` |
| Jank when building receipts or PDFs | heavy work on UI isolate | `Isolate.run` / `compute` |
| Arabic in PDF shows boxes | default PDF font lacks Arabic | load a TTF with Arabic glyphs into `pw.ThemeData` and set `textDirection: pw.TextDirection.rtl` |
| Padding wrong side in Arabic | `EdgeInsets.only(left:)` | `EdgeInsetsDirectional.only(start:)` |
| Plural text wrong for 3-10 / 11-99 | ARB message has only `one`/`other` | add all six Arabic categories |
| Analyzer passes locally, fails in CI | different Flutter/Dart versions | pin Flutter version in CI; commit `pubspec.lock` for apps |

## Commands
| Purpose | Command |
|---|---|
| Deps | `flutter pub get` / `dart pub get`; `dart pub outdated` |
| Format | `dart format --output=none --set-exit-if-changed .` |
| Analyze | `dart analyze --fatal-infos` / `flutter analyze` |
| Fixes | `dart fix --dry-run` then `--apply` as its own change |
| Tests | `flutter test` (widget + unit on host, no device needed) · `dart test` |
| Golden screenshots | `flutter test --update-goldens` for LTR and RTL variants (fonts must be loaded in tests) |
| Profile | DevTools (`flutter run --profile`) |

Cloud sandbox: no emulator/device. `flutter test` (host VM) is the honest substitute; integration tests on device: NOT_RUN(unavailable). `kit/mobile.mjs` handles what can run.

## Packaging
- Apps: `flutter build apk --release` / `appbundle`; iOS builds need macOS. Version in `pubspec.yaml` `version: 1.2.3+45`.
- Packages: `dart pub publish --dry-run` first; semantic versioning; `CHANGELOG.md`.

## Sources
- https://dart.dev/blog/announcing-dart-3-13 (3.13 features; links Dart 3.14 of 2026-11-11)
- https://docs.flutter.dev/release/release-notes/release-notes-3.47.0
- https://docs.flutter.dev/ui/accessibility-and-internationalization/internationalization (gen-l10n; check current page)
- pub.dev API for intl, pdf, flutter_lints, very_good_analysis (read 2026-12-18)
