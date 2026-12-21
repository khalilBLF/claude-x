# Arabic and RTL Field Checklist

Use this before design sign-off for Arabic, Hebrew, Persian, Urdu, mixed-script, or locale-sensitive products. Arabic-specific notes are included because Arabic shaping and mixed-direction text introduce failure modes beyond simple right alignment.

## Document and direction

- [ ] Correct `lang` and `dir` on the document root (for example `ar-DZ` + `rtl`), present in the server HTML before hydration.
- [ ] CSS uses logical properties wherever direction should mirror (`ud-check` lists physical `left/right` longhands it finds in RTL pages).
- [ ] Left/Right arrow keys in tabs, sliders and menubars follow the visual direction in RTL.
- [ ] Correct direction behavior is set at component boundaries when embedded LTR content appears.
- [ ] Navigation, breadcrumbs, progress, back/forward affordances, and horizontal motion are direction-aware.
- [ ] Logos, checkmarks, media timelines, clocks, and other non-directional symbols are not mirrored accidentally.

## Mixed Arabic and Latin

- [ ] Product names, English terms, URLs, emails, phone numbers, account numbers, and code render in the correct order.
- [ ] `<bdi>`, `dir="ltr"`, or `dir="auto"` is used where content direction is mixed or user supplied.
- [ ] Parentheses, brackets, punctuation, currency, decimals, and percent signs are checked in real content.
- [ ] User-generated content cannot unexpectedly reorder surrounding labels or controls.

## Type and shaping

- [ ] The selected Arabic font supports all required characters, diacritics, punctuation, and numerals.
- [ ] Latin and Arabic fonts have compatible visual weight and x-height/cap-height behavior.
- [ ] No tracking has been applied to Arabic joining text (`letter-spacing: 0` under `:lang(ar)`; `ud-check` warns otherwise).
- [ ] `text-box` trimming, if used, does not clip tashkeel or tall letters (Latin `cap`/`ex` edges do not fit Arabic).
- [ ] Real weights are loaded; no synthetic bold/italic artifacts.
- [ ] Line height, word spacing, line breaks, and rag are checked with a full paragraph and dense UI labels.
- [ ] Text is legible at normal, zoomed, and enlarged text settings.
- [ ] Subsetted fonts do not drop Arabic glyphs or punctuation.

## Locale and content

- [ ] Dates, calendars, times, time zones, numbers, currency, separators, and units use the correct locale.
- [ ] Numeral style is a deliberate audience decision, pinned with `-u-nu-latn` or `-u-nu-arab` so server and browser agree (plain `ar` changed to Latin digits in recent CLDR; `ar-DZ` gives `1.234,5`, `ar-EG` gives `١٬٢٣٤٫٥`).
- [ ] Tests compare against `Intl` output, not typed literals: formatted Arabic strings carry U+200F/U+200E marks and `fr-DZ` groups with U+202F.
- [ ] Translation has been reviewed by a fluent speaker for meaning, register, terminology, and naturalness.
- [ ] French/English labels in a multilingual Maghreb product remain readable and directionally correct.
- [ ] Longer translations do not overflow fixed-size cards, buttons, or table headers.

## Interaction and layout

- [ ] Input direction matches expected content (free text may use `dir="auto"`; emails/IDs use LTR).
- [ ] Icons and arrows mirror only when their meaning is directional.
- [ ] Responsive navigation places the primary action and back control where users expect them.
- [ ] Tables, filters, pagination, and sort indicators retain correct direction and numeric alignment.
- [ ] Screen-reader language and direction are correctly announced.
- [ ] Keyboard order remains logical in RTL and mixed-direction screens.

## Real-render checks

Test at minimum:

- Arabic only.
- Arabic plus Latin product name.
- Arabic plus digits, price, date, and URL.
- Long Arabic heading and paragraph.
- Arabic form with error summary and field-level errors.
- Arabic table with sortable columns and numeric values.
- Narrow phone layout and 200% zoom.
- Dark mode and reduced motion if supported.

Do not approve an RTL page based on screenshots with placeholder Latin text alone.
