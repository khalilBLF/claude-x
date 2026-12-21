# Arabic, RTL and internationalization engineering

> Load when: Arabic/RTL UI, `dir="rtl"`, locales `ar-DZ`/`fr-DZ`, translation files (`locales/`, `*.arb`, `*.po`, `strings.xml`), Intl/plural formatting, Arabic search, Arabic PDFs or receipts, mobile RTL. Skip when: single-language LTR product. Pairs with: `arabic-nlp` (dialects, tokenization, embeddings), `frontend`, `pdf-documents-ocr`, `../../dz.md`. Verified: 2026-12-21.

## Inspect first
1. Root markup: `lang` and `dir` on `html` (or the app's locale provider); where the locale comes from (route `/ar`, cookie, `Accept-Language`, user setting).
2. i18n stack and message format: i18next (JSON plural suffixes) vs ICU (FormatJS, next-intl, Flutter ARB, gettext). Count Arabic plural keys: fewer than six forms in use is a bug candidate.
3. Physical CSS: `node "${CLAUDE_SKILL_DIR}/kit/rtl.mjs"` lists `left/right`, `ml-/mr-`, `text-left` etc. with the logical replacement (advisory PASS; NOT_RUN(not_applicable) if nothing targets RTL).
4. Formatting calls: grep `toLocaleString`, `Intl.`, `toFixed`, `moment`, hard-coded currency strings, concatenated translated fragments.
5. Fonts: which Arabic font ships, which weights, `unicode-range` subsets, fallback chain.
6. Runtime ICU/CLDR: `node -p "process.versions.icu + ' ' + process.versions.cldr"`; outputs change across versions and browsers ship their own.
7. Design refs (this module wins for engineering): `../../../design/playbooks/rtl-and-multilingual-engineering.md`.

## Defaults
| Choice | Default (verified 2026-12) | Deviate when |
|---|---|---|
| Locales for Algeria | `ar-DZ` (RTL, default) + `fr-DZ`; English only for dev/global audiences | product research says otherwise |
| Base direction | `dir` attribute on `html` from the locale; never CSS `direction` for base | embedded widget: set `dir` on its root |
| User text | `dir="auto"` on inputs/blocks of user content; `bdi` for inserted names | known-LTR data (phone, email, code, URL, IBAN): `dir="ltr"` |
| Layout CSS | logical properties (`margin-inline-start`, `text-align: start`); Tailwind `ms-/me-/ps-/pe-/start-/end-`, `rtl:` variants | intentionally physical (map, media timeline): comment why |
| Digits | Western digits (0-9) for Algeria/Maghreb; CLDR `ar-DZ` already uses `latn` | Mashriq audience: `ar-EG`/`ar-SA` use Arabic-Indic; make it a setting |
| Numbers/dates/currency | `Intl.*` with explicit locale; DZD with `maximumFractionDigits: 0` | none: never hand-format |
| Messages | ICU MessageFormat (FormatJS/next-intl/ARB) or i18next plural suffixes | MF2 is stable in CLDR but `Intl.MessageFormat` is TC39 stage 1: only via `messageformat` 4 |
| Libraries | next-intl 4.17, react-intl 13.0, i18next 27.2, Flutter gen-l10n + intl 0.20 (npm/pub 2026-12-21) | repo's choice |
| Fonts | IBM Plex Sans Arabic, Noto Sans/Naskh Arabic, Cairo, Tajawal (OFL); Amiri for print | brand font with full coverage |
| Hijri | `-u-ca-islamic-umalqura`, display only | Algerian religious dates follow moon sighting: admin override |
| Time | store UTC; display in `Africa/Algiers` (UTC+1, no DST) | multi-country: user zone |

## Rules
1. Set `lang` and `dir` together at the root from the active locale; switch both on language change (and reload RN apps). `lang` alone never sets direction.
2. No physical left/right in layout code: logical properties, `start`/`end`, directional insets on every platform (CSS, Tailwind, Flutter `EdgeInsetsDirectional`, Android `start/end`, iOS leading/trailing).
3. Isolate every inserted run of other or unknown direction: `bdi`/`dir="auto"` in HTML, FSI/LRI...PDI (U+2068/U+2066 ... U+2069) in plain text (SMS, push, `title`, `option`, CSV, logs). Never legacy embeddings/overrides (U+202A-U+202E).
4. Phone numbers, emails, URLs, codes, IBANs, order ids and code blocks are always LTR, isolated, and use `dir="ltr"` on their inputs (`type="tel"`, `inputmode`).
5. Mirror direction-of-reading things (back/next arrows, breadcrumbs, progress, sliders, carousels); never logos, checkmarks, clocks, media controls, chart axes, numbers, code, photos (table in Patterns).
6. Format every user-visible number, price, date, time, list and relative time with `Intl` (or the platform equivalent) and an explicit locale; never concatenate translated fragments around numbers.
7. Arabic plurals have six categories (`zero`, `one`, `two`, `few`, `many`, `other`); every countable message defines all six (or `=0` + five). Test 0, 1, 2, 3, 11, 100, 101.
8. Accept both digit sets and Arabic punctuation in input; convert to ASCII digits before validation and storage; store canonical forms (E.164 `+213...`, ASCII numbers, NFC text).
9. Search and uniqueness use a normalized key (diacritics, tatweel, alef/ya/taa marbuta variants, digits, bidi marks removed); display and storage keep the original text.
10. Never apply `letter-spacing`, `text-transform`, synthetic bold/italic or forced justification to Arabic; give Arabic text 1.6-1.8 line-height and verify diacritics are not clipped.
11. Tests never compare raw `Intl` output to typed strings: it holds RLM/ALM, NBSP/NNBSP and changes with ICU/CLDR (Node 22.24 = ICU 78.3/CLDR 48). Use `formatToParts` or strip marks.
12. Arabic in PDFs and receipts goes through a real shaping + bidi engine (browser, HarfBuzz-based library) or is printed as an image; never send raw UTF-8 Arabic to an ESC/POS printer.
13. Prove RTL with real Arabic mixed with Latin names, prices and phones, screenshotted in both directions, never placeholder Latin.

**Expert moves:**
- One `dirOf(locale)` helper feeds `<html dir>` and every UI-kit provider (MUI theme + stylis RTL plugin, Radix `Direction.Provider`, Ant `ConfigProvider`); portals get `dir` again.
- Inside widgets read direction from the element (`:dir(rtl)`), normalize `scrollLeft` (negative in RTL), swap ArrowLeft/Right in horizontal widgets (`rtl-components-and-widgets.md`).
- Rich text: `dir="auto"` per block, never one `dir` per editor.
- Default `ar-DZ` digits are Western (`latn`); a Mashriq toggle is `-u-nu-arab`, one setting, not per-screen code.
- Store original NFC text, search on a generated key; dialect/Arabizi matching: `arabic-nlp`.
- Catalog keys carry translator context (screen, max length, variables).

## Patterns
Root and mixed content (HTML/JSX):
```html
<html lang="ar-DZ" dir="rtl">
<p>العميل <bdi>{customerName}</bdi> طلب <bdi dir="ltr">{sku}</bdi></p>
<input type="tel" dir="ltr" inputmode="tel" autocomplete="tel" name="phone">
<textarea dir="auto" name="note" dirname="note.dir"></textarea>
<code dir="ltr">npm run build</code>
```

Mirroring decisions:
| Mirror in RTL | Do not mirror |
|---|---|
| back/forward, next/previous, breadcrumb chevrons | logos, brand marks, checkmark, slash "off" icons |
| progress bars, sliders, volume, rating order, steppers | media play/rewind/fast-forward and playback timelines (always LTR) |
| text/list/indent icons, chat bubbles, drawers, tabs order | clocks, refresh/history circular arrows, charts and graphs |
| carousel swipe direction and pagination | phone numbers, digits inside a number, code, URLs |
| horizontal transitions and swipe-to-go-back | photos, illustrations, right-handed objects (pen, search glass) |

CSS: `margin-left` -> `margin-inline-start`; `left: 0` -> `inset-inline-start: 0`; `border-top-left-radius` -> `border-start-start-radius`; `text-align`/`float` `left` -> `start`/`inline-start`. Not covered: `translateX()`, `background-position`, shadow x-offset, `linear-gradient(to right)`, `scrollLeft`; override with `:dir(rtl)` (`.icon-next:dir(rtl) { transform: scaleX(-1) }`). Never "fix" RTL with `row-reverse`: flex and grid already follow `dir`.

Intl outputs (Node 22.24, ICU 78.3, CLDR 48; re-check on your runtime):
| Call | Output |
|---|---|
| `new Intl.NumberFormat('ar-DZ').format(1234567.89)` | `1.234.567,89` (Western digits) |
| `new Intl.NumberFormat('ar-EG').format(1234567.89)` | `١٬٢٣٤٬٥٦٧٫٨٩` |
| `new Intl.NumberFormat('ar').format(1234567.89)` | `1,234,567.89` (other separators than `ar-DZ`; older engines: Arabic-Indic): pass the region |
| `NumberFormat('ar-DZ', {style:'currency', currency:'DZD', maximumFractionDigits:0}).format(1500)` | `RLM 1.500 NBSP د.ج. RLM` (CLDR gives DZD 2 decimals by default: `1.500,00`) |
| `NumberFormat('fr-DZ', {style:'currency', currency:'DZD'}).format(1500)` | `1 500,00 DA` (U+202F group separator) |
| `DateTimeFormat('ar-DZ', {month:'long'})` for January | `جانفي` (Maghreb month names; `ar-EG` gives `يناير`) |
| `DateTimeFormat('ar-DZ-u-ca-islamic-umalqura', {dateStyle:'full'})` on 2026-12-18 | `الجمعة، 9 رجب 1448 هـ` |
| `new Intl.PluralRules('ar').select(n)` for 0,1,2,3,11,100,101 | zero, one, two, few, many, other, other |
| `new Intl.ListFormat('ar').format(['أ','ب','ج'])` | `أ وب وج` (و attached, no Oxford comma): never join with `'، '` by hand |

Arabic plural message (ICU), with the grammar each form needs:
```
{count, plural,
  =0 {لا توجد منتجات}
  one {منتج واحد}
  two {منتجان}
  few {# منتجات}
  many {# منتجًا}
  other {# منتج}}
```
i18next equivalent keys: `items_zero`, `items_one`, `items_two`, `items_few`, `items_many`, `items_other`. gettext header for `ar`: `nplurals=6; plural=(n==0 ? 0 : n==1 ? 1 : n==2 ? 2 : n%100>=3 && n%100<=10 ? 3 : n%100>=11 ? 4 : 5);`. Gendered address: `select` or neutral phrasing.

Search key (store in a generated/indexed column; display the original):
```js
const DIAC = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g;
export const arKey = (s) => s.normalize('NFKC').replace(DIAC, '').replace(/\u0640/g, '')
  .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627').replace(/\u0649/g, '\u064A')
  .replace(/\u0629/g, '\u0647')
  .replace(/[\u0660-\u0669]/g, (d) => d.charCodeAt(0) - 0x660)
  .replace(/[\u06F0-\u06F9]/g, (d) => d.charCodeAt(0) - 0x6F0)
  .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\u061C\uFEFF]/g, '')
  .toLowerCase().replace(/\s+/g, ' ').trim();
// 'أَحْمَد','إحمـــد' -> 'احمد'; '٠٥٥٠' -> '0550'
```
Sorting: `Intl.Collator('ar')`; Postgres `COLLATE "ar-x-icu"` (ICU builds). More in `text-search-input.md`.

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| `+213 550...` shows as `550... 213+`, or `-5` as `5-` | number run not isolated in RTL text | `bdi dir="ltr"` / LRI...PDI; let `Intl` place signs |
| Trailing `!` or `)` jumps to the wrong end after a Latin word | neutral characters take the surrounding direction | isolate the Latin run; add RLM after it in plain text |
| Whole sentence direction flips with user text | `dir="auto"` picked the first strong char (Latin brand first) | explicit `dir` when the language is known; `bdi` for the variable part |
| Icons/arrows point backward in Arabic | physical icons not mirrored | `:dir(rtl)` flip or auto-mirrored assets |
| Disconnected or reversed letters in PDF | no shaping/bidi (pdfmake, pdf-lib, dompdf) | Chromium/WeasyPrint/ReportLab 4.4+ with Arabic TTF (`print-pdf-mobile.md`) |
| Receipt prints `????` or mirrored isolated letters | raw UTF-8 or unshaped text sent to ESC/POS | print as raster image, or pre-shape + right code page |
| "11 منتجات" or "3 منتج" | only `one/other` plural keys | six categories |
| Search misses `احمد` for `أحمد` | no normalization | normalized key column + index |
| Prices shown `١٬٥٠٠` to Algerian users | locale `ar` on an older engine or `ar-EG`/`ar-SA` | `ar-DZ` or `-u-nu-latn` |
| Arabic letters break apart in headings | `letter-spacing` or font lacking joining forms | remove tracking; proper Arabic font |
| RN layout does not flip after switching to Arabic | `I18nManager.forceRTL` needs a reload | `reloadAsync` after `forceRTL` |

## Security
- Trojan Source (CVE-2021-42574): reject/strip U+202A-U+202E and U+2066-U+2069 in usernames, filenames, codes, URLs, source; show untrusted identifiers in isolates.
- Confusables: Arabic vs Persian ya (U+064A/U+06CC) and kaf (U+0643/U+06A9), Arabic-Indic vs Persian digits: normalize before uniqueness checks (usernames, shop names, coupons); see UTS #39.
- RTL never weakens validation: validate after digit/normalization conversion, not before.
- General controls: `../security/MODULE.md`.

## Performance
- Arabic webfonts are large: subset with `unicode-range` (U+0600-06FF, U+0750-077F, U+FB50-FDFF, U+FE70-FEFF), `woff2`, `font-display: swap`, preload only the body weight; check with `kit/bundle.mjs`.
- Cache `Intl` formatter/collator instances (a `Map` keyed by locale+options); precompute search keys at write time.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Physical CSS | `node "${CLAUDE_SKILL_DIR}/kit/rtl.mjs"` | PASS or advisory list · NOT_RUN(not_applicable) without RTL target (`--force`) |
| Rendered RTL | `kit/flow.mjs` steps `expect dir rtl`, `check rtl` (forced-left text, Arabic letter-spacing, LTR inputs, overflow) | PASS / FAIL |
| Page direction | `kit/smoke.mjs` flags Arabic text on a page without `dir="rtl"` | PASS / FAIL |
| Both directions | `node "${CLAUDE_SKILL_DIR}/kit/visual.mjs" --routes /ar,/fr` (phone + desktop views) | PASS / FAIL against an approved baseline |
| Formatting and plurals | unit tests for 0/1/2/3/11/100/101, digits, DZD, dates, normalization key | PASS / FAIL |
| PDFs | render, screenshot page 1, inspect joined letters and order | PASS / FAIL; NOT_RUN(unavailable) without a renderer |
| Thermal printer | none in sandbox | NOT_RUN(unavailable); raster PNG + byte-stream golden test |
| Mobile RTL | `kit/mobile.mjs`, or Flutter widget tests with `TextDirection.rtl` | PASS / FAIL; NOT_RUN(unavailable) without emulator |

## Review checklist
- [ ] `lang` + `dir` at the root, switched together; UI-kit providers and portals get the same dir.
- [ ] No new physical left/right; mirroring follows the table.
- [ ] Inserted names/numbers/phones/codes isolated; LTR inputs `dir="ltr"`.
- [ ] `Intl` with explicit region locale; DZD 0 decimals; six plural forms.
- [ ] Arabic-Indic digits accepted, stored canonical (E.164, ASCII, NFC); search on a key.
- [ ] Real Arabic weights, no letter-spacing, line-height 1.6+; PDFs/receipts shaped or raster.
- [ ] Bidi controls stripped from identifiers; RTL+LTR screenshots with real mixed content.

## Go deeper
- `text-search-input.md`: open for bidi in plain text (SMS, push, CSV, logs), Arabic search in Postgres/engines, collation, input validation (names, +213 phones, numerals), typography.
- `print-pdf-mobile.md`: open for PDF generation, thermal/ESC-POS receipts (CP864/CP1256 traps), and RTL in React Native/Expo, Flutter, Android, iOS, plus pseudo-locale testing.
- `locale-routing-and-translation.md`: open for locale negotiation, `/ar` routes, hreflang/caching, SSR-safe formatting, catalogs, missing-key CI gates, LLM/vendor translation.
- `rtl-components-and-widgets.md`: open when a component stays LTR on an RTL page: UI-kit providers, portals, negative `scrollLeft`, carousels, arrow keys, popovers, canvas/SVG/WebGL text, editors, email, animations.
- Algeria specifics: `../../dz.md`. Arabic NLP (dialects, Arabizi, embeddings): domain `arabic-nlp`.

## Sources
- W3C, Structural and inline bidi markup: https://www.w3.org/International/questions/qa-html-dir.en.html , https://w3.org/International/articles/inline-bidi-markup/index.en.html
- Unicode UAX #9, Unicode Bidirectional Algorithm: https://www.unicode.org/reports/tr9/
- MDN, Intl reference: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl (CC-BY-SA 2.5: facts only)
- TC39 Intl.MessageFormat proposal (stage 1): https://www.github.com/tc39/proposal-intl-messageformat
- Apple HIG Right to left: https://developer.apple.com/design/human-interface-guidelines/right-to-left ; Expo localization: https://docs.expo.dev/guides/localization/
- npm registry 2026-12-21 (next-intl 4.17.4, react-intl 13.0.0, i18next 27.2.16, messageformat 4.1.0): https://registry.npmjs.org/
