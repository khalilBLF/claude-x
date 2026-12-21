# Arabic text: bidi in plain text, search, collation, input, typography

> Load when: Arabic search or matching, sorting names, validating Arabic/French/Latin input, phones and numerals, SMS/push/CSV/log text, font and typography decisions. Skip when: pure layout work (use `MODULE.md`). Pairs with: `MODULE.md`, `../databases/MODULE.md`, `../../dz.md`. Verified: 2026-12-18.

## Bidi outside HTML
Plain-text channels (SMS, push notifications, email subject lines, `title` attributes, `option` labels, CSV, PDF metadata, logs) have no `bdi`. Use the Unicode isolates:
| Need | Character | Use |
|---|---|---|
| Isolate unknown direction | FSI U+2068 ... PDI U+2069 | user names, product titles inserted in a template |
| Force LTR run | LRI U+2066 ... PDI U+2069 | phone, order id, URL, email, amount with sign |
| Force RTL run | RLI U+2067 ... PDI U+2069 | Arabic inside an LTR (French) template |
| Glue a neutral to RTL | RLM U+200F (or ALM U+061C) | after a Latin word ending an Arabic sentence, before `!` or `)` |
| Glue a neutral to LTR | LRM U+200E | inside LTR runs with trailing punctuation |

```js
const ltr = (s) => `\u2066${s}\u2069`;
const iso = (s) => `\u2068${s}\u2069`;
const sms = `مرحبا ${iso(name)}، طلبك ${ltr('#A-1042')} بمبلغ ${ltr(price)} سيصلك قريبا.`;
```
Caveats: isolates count as characters in SMS length (an Arabic SMS is UCS-2, 70 chars per part, 67 when concatenated); some old Android/feature-phone renderers show them as boxes, so for SMS prefer reordering the sentence so numbers sit at a sentence end, or use RLM/LRM only. Strip all of these marks before storing, comparing, hashing or exporting machine-read values (see the search key).

CSV for Excel: write UTF-8 with a BOM (`\uFEFF`) or Excel opens Arabic as mojibake; keep numbers unformatted and ASCII.

## Normalization for search and matching
The search key in `MODULE.md` (tested on Node 22) does, in order: NFKC (folds presentation forms from PDF copy-paste and Arabic ligatures), remove diacritics (U+0610-061A, U+064B-065F, U+0670, U+06D6-06ED) and tatweel (U+0640), fold alef variants (أ إ آ ٱ to ا), alef maqsura to ya (ى to ي), taa marbuta to haa (ة to ه), Arabic-Indic and Persian digits to ASCII, remove bidi/format marks, lowercase Latin, collapse whitespace. Optional extra folds, decide per product: hamza seats (ؤ to و, ئ to ي), Persian ya/kaf (ی to ي, ک to ك), removing a leading `ال` for prefix search.

Rules:
- Keep the original text for display; store the key in its own column, computed at write time.
- Apply the identical function at query time. One implementation per language stack; share golden test cases (`أَحْمَد` -> `احمد`, `مدرسة` -> `مدرسه`, `٠٥٥٠` -> `0550`, `إحمـــد` -> `احمد`).
- Do not fold ة to ه for display or uniqueness of legal names, only for search recall.
- Maghreb users also type Arabic in Latin letters (Arabizi: `3` for ع, `7` for ح, `9` for ق); for product search add a Latin-name or transliteration column rather than guessing.

Python equivalent: `unicodedata.normalize('NFKC', s)` plus `re.sub` with the same ranges; camel-tools 1.6 (MIT) offers dediacritization and orthographic normalization utilities; pyarabic is GPL (do not vendor its code).

## Database search
PostgreSQL:
```sql
CREATE COLLATION IF NOT EXISTS ar_icu (provider = icu, locale = 'ar');
ALTER TABLE product ADD COLUMN name_key text;  -- filled by the app with the search key
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX product_name_key_trgm ON product USING gin (name_key gin_trgm_ops);
SELECT id, name FROM product WHERE name_key % $1 OR name_key LIKE $1 || '%'
ORDER BY similarity(name_key, $1) DESC LIMIT 20;
```
- `to_tsvector('arabic', ...)` uses the Snowball Arabic stemmer (present in current PostgreSQL; confirm with `\dF arabic`); it helps prose search, but stemming short product names often hurts. Combine: trigram on the key for names, `arabic` text search for descriptions.
- `unaccent` does not remove Arabic diacritics by default; do it in the key function (or a custom unaccent rules file).
- Sorting: `ORDER BY name COLLATE ar_icu`, or a database created with an ICU locale. The default `C` collation sorts by code point, which is wrong for users.
- MySQL/MariaDB: `utf8mb4` with `utf8mb4_0900_ai_ci` (MySQL 8) is accent-insensitive for Latin but does not fold all Arabic variants; still store the key column.
- SQLite: no Arabic folding; key column plus FTS5 `unicode61 remove_diacritics 2` (Latin only) or app-side matching.
- Search engines: Meilisearch and Typesense handle Arabic tokens but check diacritic and alef folding with your golden cases; Elasticsearch/OpenSearch have an `arabic` analyzer (`arabic_normalization` + stemmer) and `icu_folding` with the ICU plugin.

## Collation and sorting
- JS: `const c = new Intl.Collator('ar'); names.sort(c.compare)`; reuse the collator. Arabic letters sort before Latin in `ar`; in `fr` Latin comes first. Pick by UI locale.
- Alef variants (آ إ أ ا) sort together under ICU; diacritics are secondary differences (`sensitivity: 'base'` ignores them for equality).
- Python: `icu.Collator` (PyICU) or sort by the search key as an approximation; `locale.strxfrm` depends on OS locales and is unreliable in containers.
- Mixed-script lists (Arabic and French product names): sort within the UI language, never by raw code point.

## Input validation
Convert first, validate second, store canonical:
```js
const toAsciiDigits = (s) => s.replace(/[\u0660-\u0669]/g, (d) => d.charCodeAt(0) - 0x660)
  .replace(/[\u06F0-\u06F9]/g, (d) => d.charCodeAt(0) - 0x6F0);
export function dzMobile(raw) {
  const s = toAsciiDigits(raw).replace(/[\s\-().\u200E\u200F\u2066-\u2069]/g, '').replace(/^00213/, '+213');
  if (!/^(\+213|0)(5|6|7)\d{8}$/.test(s)) return null;
  return '+213' + s.replace(/^(\+213|0)/, '');   // E.164 for storage
}
```
- Algerian mobiles start 05, 06, 07 (10 digits nationally); landlines start 02, 03, 04 with 9 digits. Display nationally (`0550 12 34 56`) in an LTR isolate; store E.164. Multi-country: libphonenumber (Apache-2.0) instead of regexes.
- Names: allow Arabic letters, Latin letters with French accents, spaces, hyphen, apostrophe; do not reject diacritics or tatweel, strip tatweel before storage; limit length in grapheme clusters (`Intl.Segmenter`), not code units (`مُحَمَّد` is 4 graphemes, 8 code units).
- Decimal input: accept `,` and `.` and Arabic decimal separator `٫` (U+066B) and thousands `٬` (U+066C); parse with the locale (`ar-DZ` and `fr-DZ` use `,` for decimals) and reject ambiguous strings like `1.234` in price fields unless the locale is fixed.
- Email, URL, username, code fields: `dir="ltr"`, `inputmode`, `autocapitalize="off"`, `spellcheck="false"`; reject bidi control characters.
- Server side mirrors the client rules; never trust the client conversion.
- Error messages: full translated sentences with the field name, in the active locale, and plural-aware counts.

## Typography
- Line height 1.6-1.8 for Arabic body text, slightly larger font size than Latin at equal visual weight (Arabic x-height reads smaller); Apple suggests about +2pt next to uppercase Latin.
- Never `letter-spacing` on Arabic (it breaks joining) and no `text-transform`. Underlines collide with descenders: `text-underline-offset` or `text-decoration-skip-ink: auto`.
- No synthetic bold or italic: ship real weights. Arabic has no italic; emphasize with weight or color.
- `text-align: justify` on Arabic should stretch with kashida only in fonts and engines that support it; otherwise prefer `start`.
- Font pairing: one family that covers both scripts (IBM Plex Sans Arabic + IBM Plex Sans, Noto Sans Arabic + Noto Sans, Cairo, Tajawal), so baselines and weights match; set `lang` so the browser picks the right glyphs.
- Truncation: `text-overflow: ellipsis` works in RTL with `dir` set; truncate in JS by graphemes.
- Numbers in Arabic UI: Western digits for Algeria; keep tabular figures (`font-variant-numeric: tabular-nums`) in prices and tables; check the Arabic font has them, or set digits in the Latin companion font.
- Test strings: include tashkeel (`مُحَمَّد`), lam-alef (`لا`), a Latin brand, digits, a phone, and punctuation at both ends.

## Sources
- Unicode UAX #9 (isolates and marks): https://www.unicode.org/reports/tr9/
- W3C, Inline markup and bidirectional text in HTML: https://w3.org/International/articles/inline-bidi-markup/index.en.html
- PostgreSQL docs, Collation support and pg_trgm: https://www.postgresql.org/docs/current/collation.html (PostgreSQL License)
- camel-tools (MIT): https://pypi.org/project/camel-tools/
- libphonenumber (Apache-2.0): https://github.com/google/libphonenumber
- Apple HIG, Right to left: https://developer.apple.com/design/human-interface-guidelines/right-to-left
