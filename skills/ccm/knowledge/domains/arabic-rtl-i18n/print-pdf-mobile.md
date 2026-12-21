# Arabic PDFs, thermal receipts and mobile RTL

> Load when: generating invoices/receipts/certificates with Arabic, printing to ESC/POS thermal printers, or building RTL screens in React Native/Expo, Flutter, Android or iOS. Skip when: web-only layout (use `MODULE.md`). Pairs with: `MODULE.md`, `../frontend/MODULE.md`, `../languages/dart.md`, `../../dz.md`. Verified: 2026-12-18.

## Why Arabic print breaks
Arabic needs two steps a naive renderer skips: shaping (choosing initial/medial/final/isolated glyphs and lam-alef ligatures, done by HarfBuzz or the OS) and bidi reordering (UAX #9). A library that only draws code points left to right produces disconnected, reversed letters. Pick a renderer that does both, embed an Arabic TTF/OTF (Noto Naskh Arabic, Amiri, IBM Plex Sans Arabic, Cairo; OFL), and verify by looking at the output.

## PDF generation options
| Stack | Arabic status (verified 2026-12) | Notes |
|---|---|---|
| Headless Chromium (Playwright/Puppeteer `page.pdf()`) | full shaping + bidi | best default: reuse the RTL HTML/CSS; `@page` size and margins, embed fonts via `@font-face`, wait for `document.fonts.ready` |
| WeasyPrint 70.0 (BSD) | full, HarfBuzz via Pango | HTML/CSS to PDF in Python, no browser; good for invoices |
| ReportLab 5.1.3 (BSD) | RTL and shaping since 4.4.0 (April 2025) | needs the optional shaping extras; register an Arabic TTF |
| fpdf2 2.9 (LGPL-3.0) | shaping via uharfbuzz (`set_text_shaping(True)`) | link only, do not vendor |
| Flutter/Dart `pdf` 3.14 | Arabic supported with an Arabic font and `textDirection: TextDirection.rtl` | test each widget; tables need explicit direction |
| mPDF 8.3 (GPL-2.0) | Arabic supported | GPL: check license fit before adopting |
| dompdf | weak Arabic shaping | avoid for Arabic; render with Chromium instead |
| pdfmake | no RTL in core (community forks exist) | avoid, or render with Chromium |
| pdf-lib | draws glyphs, no shaping | only for stamping pre-rendered PDFs |
| Python reshaper route: arabic-reshaper 3.1 (MIT) + python-bidi 0.6 (LGPL) | manual pre-shaping for engines without it | last resort; breaks copy-paste and search in the PDF |

Chromium invoice pattern:
```js
await page.setContent(html, { waitUntil: 'networkidle' });   // html has lang="ar-DZ" dir="rtl"
await page.evaluate(() => document.fonts.ready);
const pdf = await page.pdf({ format: 'A4', printBackground: true,
  margin: { top: '12mm', bottom: '12mm', left: '10mm', right: '10mm' } });
```
Rules for documents: logical CSS inside the page; numbers, NIF/NIS/RC identifiers, phones and amounts in LTR isolates; totals via `Intl.NumberFormat('ar-DZ', { style: 'currency', currency: 'DZD' })` or a fixed `fr-DZ` format if the business prints French figures; bilingual Arabic/French invoices put each language in its own block with its own `dir`. Algerian invoice legal fields live in `../../dz.md`.

Verify: render, screenshot page 1 to PNG, and look at joined letters, order of mixed runs and totals. Text extraction (`pdftotext`) of a correctly shaped PDF should return logical-order Arabic; garbled extraction usually means pre-shaped glyph hacks.

## Thermal receipts (ESC/POS)
Facts:
- ESC/POS printers render bytes through a code page selected with `ESC t n`; they do not shape or reorder. Raw UTF-8 Arabic prints as garbage.
- Epson documents Arabic code pages as PC720 (n=32), PC864 (n=37), WPC1256 (n=50) and Farsi PC1098 (n=41) on models that support the 30-53 range (TM-T20/T82/m30/P80II class). Cheap clones use other numbers or lack them entirely; the same `n` can select a different table.
- Even with the right code page you must shape and reorder first, and CP864 lacks some forms and the lam-alef variants a font would use. Results vary by firmware.

Robust approach: rasterize.
1. Render the receipt as an image (HTML in a headless browser at the printer's dot width: 384 px for 58 mm, 576 px for 80 mm; or a canvas in the app) with an Arabic font.
2. Convert to 1-bit (threshold or dithering) and send with the raster command (`GS v 0`) or the library's image API.
3. Keep text lines short; logo and QR as part of the image or with native QR commands.

Libraries: `@point-of-sale/receipt-printer-encoder` 4.0 (MIT, JS, supports images and code pages), `escpos` packages in other languages, Android/iOS vendor SDKs. Browser printing over WebUSB/Web Serial works in Chromium only; on Android use a native bridge or the vendor's print service.

Verify without hardware: golden-test the byte stream (header, raster block size, cut command) and save the rendered PNG for review. NOT_RUN(unavailable) for the physical print in a sandbox.

Cash drawer and cut: `ESC p` and `GS V` work regardless of language; test once on the real model.

## React Native and Expo
- Expo SDK 58+: RTL is supported by default; `expo-localization` config plugin options `supportsRTL` (set `false` to opt out) and `forcesRTL` (force RTL for testing). Read direction with `getLocales()[0].textDirection`.
- Runtime switch (Arabic <-> French): `I18nManager.allowRTL(true); I18nManager.forceRTL(isArabic);` then reload with `Updates.reloadAsync()` (expo-updates; not in Expo Go) or `DevSettings.reload()` in development. Direction is read at startup only.
- Layout: use `start`/`end`, `marginStart`, `paddingEnd`, `borderStartWidth`; flexbox `row` follows direction automatically (do not add `row-reverse`). `I18nManager.isRTL` for the rare manual case.
- Icons: flip directional icons with `transform: [{ scaleX: I18nManager.isRTL ? -1 : 1 }]`; never flip logos or media controls.
- Text: `writingDirection` and `textAlign: 'auto'`; phone/number inputs `textAlign: 'left'` plus explicit LTR content.
- Navigation: React Navigation and expo-router follow direction (expo-router `LocaleProvider` accepts a `direction`); check the back gesture and header back arrow.
- Testing: set `forcesRTL` in a dev build, screenshot both directions with `kit/mobile.mjs` or Maestro/Detox.

## Flutter
- Wire `localizationsDelegates` (`GlobalMaterialLocalizations.delegate`, `GlobalWidgetsLocalizations.delegate`, `GlobalCupertinoLocalizations.delegate`) and `supportedLocales: [Locale('ar', 'DZ'), Locale('fr', 'DZ')]`; `MaterialApp` then sets `Directionality` from the locale.
- Use `EdgeInsetsDirectional`, `AlignmentDirectional`, `PositionedDirectional`, `BorderRadiusDirectional`, `TextAlign.start`; avoid `EdgeInsets.only(left:)`.
- Icons: `Icons.arrow_back` already mirrors in Material when `matchTextDirection` is set on the icon data; custom icons use `Directionality.of(context)`.
- Messages: gen-l10n ARB files with ICU plurals (six Arabic forms); numbers and dates with `intl` 0.20 (`NumberFormat.currency(locale: 'ar_DZ', ...)`); check digits match your policy.
- Tests: wrap widgets in `Directionality(textDirection: TextDirection.rtl, ...)` and golden-test both directions.

## Android (Views and Compose)
- Manifest `android:supportsRtl="true"`; layouts use `start`/`end` (`layout_marginStart`, `paddingEnd`, `layout_alignParentStart`). Lint flags `left`/`right` (RtlHardcoded).
- Drawables: `android:autoMirrored="true"` on directional vector icons.
- Compose: layouts follow `LocalLayoutDirection`; use `Icons.AutoMirrored.Filled.ArrowBack` (and other AutoMirrored icons) for direction-bearing icons; `Modifier.padding(start = ...)`.
- Test: Developer options "Force RTL layout direction", or a pseudo-locale (`ar-XB`) enabled with `pseudoLocalesEnabled true` in debug builds.

## iOS (SwiftUI and UIKit)
- Leading/trailing constraints and alignments; SwiftUI layouts mirror automatically with the environment `layoutDirection`.
- Images: `.flipsForRightToLeftLayoutDirection(true)` (SwiftUI) or `imageFlippedForRightToLeftLayoutDirection()` (UIKit) for directional images; SF Symbols with directional variants mirror on their own.
- String Catalogs (`.xcstrings`) carry plural variations for all six Arabic forms.
- Test: scheme option "Application Language: Right-to-Left Pseudolanguage" or Arabic, plus "Double-Length Pseudolanguage" for truncation.

## Pseudo-locales and RTL testing (all platforms)
- Web: a test route or query flag that sets `dir="rtl"` with an accented/expanded pseudo-locale catches hard-coded strings and physical CSS; real Arabic is still required for shaping and line-height.
- Cover: switching language at runtime, deep links into Arabic screens, numbers and phones in forms, receipts and PDFs, notifications text.
- Screenshot both directions on a small phone (overflow and truncation show up there first).

## Sources
- Epson ESC/POS reference, ESC t (character code table): https://download4.epson.biz/sec_pubs/pos/reference_en/escpos/esc_lt.html
- receipt-printer-encoder (MIT): https://github.com/NielsLeenheer/ReceiptPrinterEncoder
- ReportLab (BSD), release history: https://pypi.org/project/reportlab/
- WeasyPrint (BSD): https://pypi.org/project/weasyprint/
- arabic-reshaper (MIT): https://pypi.org/project/arabic-reshaper/
- Expo localization guide: https://docs.expo.dev/guides/localization/
- Material Design, Bidirectionality: https://m1.material.io/usability/bidirectionality.html
- Android developers, Support different languages and cultures: https://developer.android.com/training/basics/supporting-devices/languages
