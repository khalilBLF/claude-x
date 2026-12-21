# Arabic, RTL and Multilingual Engineering

Load this playbook only when its scope is relevant; routing lives in `../DESIGN.md`. Section numbers are shared across playbooks. Code depth (locale routing, translation files, RTL widgets, Arabic search and input, PDFs, mobile RTL) lives in `../../knowledge/domains/arabic-rtl-i18n/MODULE.md`; Arabic screen-reader behaviour in `../../knowledge/domains/accessibility-a11y/screen-readers-arabic.md`. This file holds the design decisions.

## 7. Arabic, RTL and multilingual quality

RTL is a layout direction, not a text-alignment toggle. Design and review with real translated copy and real mixed data; a screenshot with Latin placeholder text proves nothing.

### 7.1 Direction and layout

- `<html lang="ar-DZ" dir="rtl">` (or the right locale) set in the server HTML, not after hydration, so the first paint is already mirrored.
- Logical properties and values everywhere direction should flip: `margin-inline-start`, `padding-inline`, `inset-inline-end`, `border-start-end-radius`, `text-align: start`. Grid and flex follow direction by themselves. Physical `left/right` only for things that must not flip (a map, a media timeline). `ud-check` lists physical longhands it finds in RTL documents.
- `:dir(rtl)` (widely available Jun 2026) follows inherited direction including `dir="auto"`, unlike `[dir="rtl"]`; flip directional icons with `:dir(rtl) .icon-forward { transform: scaleX(-1) }` instead of shipping duplicates.
- Mirror what has direction: back/forward arrows, breadcrumb chevrons, progress and steppers, carousels, sliders, the side of a drawer, swipe direction, view-transition direction. Do **not** mirror: logos, play/pause and media timelines, clocks, checkmarks, numbers, phone numbers, slash and maths symbols. Chart time axes: both conventions exist in Arabic products; decide with the audience and keep one rule product-wide.
- Keyboard: Left/Right arrows in horizontal composites (tabs, sliders, menubars) flip meaning in RTL; Home/End do not.
- Asymmetric grids from `anti-generic-art-direction.md` §5 move their rail to the inline-start side automatically with logical areas; check the reading path still starts at the strongest element.

### 7.2 Mixed-direction text: isolate, don't hope

| Content | Treatment |
|---|---|
| User-generated or unknown-direction text in a label/list | `<bdi>` or `dir="auto"` on the element |
| URL, email, code, file path, serial, IBAN, phone number | `<span dir="ltr">` (isolates and sets LTR) |
| Free-text input | `<input dir="auto">` plus `dirname="msg.dir"` (widely available Feb 2026) to submit the direction |
| Numeric, email, code, OTP inputs | `dir="ltr"` with the right `type`/`inputmode`/`autocomplete`; align by the label side |
| Latin product name inside an Arabic sentence | usually fine as is; isolate when it ends with punctuation, digits or a parenthesis |

Never insert manual RLM/LRM characters into stored data to fix a screenshot, and never reverse strings; isolate at render time.

### 7.3 Arabic typography and fonts

**Rules.** Start Arabic body ~10–15 % larger than the Latin size and at 1.6–1.9 line height, then tune on a real paragraph with tashkeel. `letter-spacing: 0` on Arabic always (tracking breaks joining; `ud-check` warns); no `text-transform`, no synthetic italic or bold (`font-synthesis: none`, widely available, so a missing weight shows as a fallback, not a smeared fake). Avoid `text-align: justify` on Arabic: kashida justification is not controllable across engines (`text-justify` is not Baseline) and inter-word stretching makes rivers. Check hamza forms, taa marbuta, alef maqsura, lam-alef, tashkeel stacking at small sizes and heavy weights, Arabic comma `،`, semicolon `؛`, question mark `؟`, and guillemets `«»`.

**Verified families** (Google Fonts, `ofl/` folder of `github.com/google/fonts`, SIL Open Font License: commercial use, self-hosting and bundling allowed; keep `OFL.txt` with redistributed files). Designers, axes and subsets read from each family's `METADATA.pb` on 21 Dec 2026; every family below ships Arabic and Latin subsets.

| Family | Designers | Character | Axes |
|---|---|---|---|
| IBM Plex Sans Arabic | Mike Abbink, Bold Monday, Khajag Apelian, Wael Morcos | neutral UI workhorse, pairs with IBM Plex | 7 static weights |
| Noto Sans Arabic | Google | broad-coverage UI sans | `wdth` 62.5–100, `wght` 100–900 |
| Noto Naskh Arabic | Google | classic reading Naskh | `wght` 400–700 |
| Noto Kufi Arabic | Google | geometric Kufi for UI and headings | `wght` 100–900 |
| Readex Pro | Thomas Jockin, Nadine Chahine, Bonnie Shaver-Troup et al. | legibility-led, extends Lexend to Arabic | `HEXP` 0–100, `wght` 160–700 |
| Markazi Text | Borna Izadpanah, Florian Runge, Fiona Ross | editorial Naskh-based text | `wght` 400–700 |
| Amiri | Khaled Hosny, Sebastian Kosch | classical book Naskh | static |
| Alexandria | Mohamed Gaber, Julieta Ulanovsky | geometric display/UI | `wght` 100–900 |
| Fustat | Mohamed Gaber, Laura Garcia Mut, Khaled Hosny | contemporary sans | `wght` 200–800 |
| Cairo | Mohamed Gaber et al. | geometric sans, wide range | `slnt` −11–11, `wght` 200–1000 |
| Kufam | Original Type, Wael Morcos, Artur Schmal | Kufi display | `wght` 400–900 (+ italic) |
| Reem Kufi | Khaled Hosny, Santiago Orozco | Fatimid-Kufi display | `wght` 400–700 |
| Beiruti / Tajawal / Almarai / Zain | Boutros Fonts | clean sans set | Beiruti `wght` 200–900; others static |
| Alan Sans | Raphaël Ronot, Samar Zureik | dual-script sans | `wght` 300–900 |
| Mada | Khaled Hosny, Paul D. Hunt | humanist sans | `wght` 200–900 |
| Changa, El Messiri, Lemonada, Baloo Bhaijaan 2 | various | display with personality | variable `wght` |
| Playpen Sans Arabic | TypeTogether, Azza Alameddine et al. | handwriting, friendly | `wght` 100–800 |
| Handjet | Rosetta, David Březina | modular pixel display | `ELSH` 0–16, `ELGR` 1–2, `wght` 100–900 |
| Rakkas, Blaka, Aref Ruqaa, Lalezar | various | display only, never body | static |

Caveats: Vazirmatn and Estedad (OFL) and Lalezar are Persian-first; check Arabic forms and default digits. "Latin subset" does not mean the Latin matches your Latin pairing. Licences can change between versions: re-check the licence in the files you ship.

**Pairing recipes** (logic in `anti-generic-art-direction.md` §2): editorial → Markazi Text reading + IBM Plex Sans Arabic UI; legibility-first → Readex Pro (raise `HEXP` for low-vision or learner modes); geometric brand → Alexandria or Kufam headings + Noto Sans Arabic body; classical/literary → Amiri or Noto Naskh Arabic body with Reem Kufi titles; data-dense → Noto Sans Arabic at `wdth` 75–87.5 for tables, with tabular digits verified in the face.

**Loading.** Self-host WOFF2 split by `unicode-range` so Latin-only pages skip Arabic files; preload only the primary Arabic weight; `font-display: swap` with a metric-matched fallback (`size-adjust`, Baseline 2023; the `*-override` descriptors only since 14 Dec 2026). `text-box` trimming (Baseline Aug 2026) uses `cap`/`ex` edges drawn from Latin metrics: on Arabic use `text-box-edge: text` or verify that diacritics and tall letters are not clipped.

### 7.4 Locale-sensitive content

- Format with `Intl.NumberFormat`, `DateTimeFormat`, `RelativeTimeFormat`, `PluralRules` (Arabic has six plural categories: zero, one, two, few, many, other), never by concatenation.
- Digits are a product decision per audience. Node 22 (ICU 78, CLDR 48): `ar-DZ`, `ar-MA`, `ar-TN` → `1.234,5` (Latin digits, comma decimal); `ar-EG`, `ar-SA` → `١٬٢٣٤٫٥`; plain `ar` → `1,234.5` in current CLDR but Arabic-Indic in older runtimes. Pin with the `-u-nu-latn` / `-u-nu-arab` extension or `numberingSystem` so server and browser agree.
- Formatted Arabic strings contain bidi marks (U+200F RLM around dates and currency, U+200E LRM around `%`), and `fr-DZ` groups with U+202F (narrow no-break space): tests must compare against the formatter's output, never a hand-typed literal, and must not strip "whitespace" with `\s`.
- Algeria and the Maghreb: decide between Arabic and French UI (often both), Latin or Arabic-Indic digits, DZD written `د.ج.` or `DA`, and Gregorian dates; ask the audience, do not assume Gulf conventions.
- Write native Arabic copy in the requested register (MSA, or dialect where the product speaks it); never translate English marketing clichés word for word.
- Expansion: French runs ~15–30 % longer than English in UI strings (rule of thumb); Arabic is often shorter but taller. No fixed widths on buttons, tabs or table headers.
