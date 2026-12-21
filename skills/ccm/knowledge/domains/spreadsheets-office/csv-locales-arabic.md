# CSV, locales and Arabic text

> Read when: exporting or importing CSV/TSV for people who use Excel, LibreOffice or Google Sheets; handling Arabic or French text, separators, decimal commas, digits, RTL, or date formats across locales; preventing CSV/formula injection.

## How each app opens a CSV
| App | Encoding detection | Separator |
|---|---|---|
| Excel (Windows/Mac) double-click | UTF-8 only if BOM present; else legacy code page (Windows-1252/1256) | Windows "list separator" from regional settings (`,` for English, `;` for French and many Arabic regions) |
| Excel Data > From Text/CSV | asks; defaults usually right | detects or asks |
| LibreOffice Calc | import dialog (charset + separators) | dialog |
| Google Sheets import | UTF-8 (BOM tolerated) | auto-detect or choose |
| Programs (pandas, databases) | UTF-8 expected; a BOM can end up in the first header (`\ufeffid`) unless read with `utf-8-sig` | as specified |
Consequence: one CSV cannot satisfy all. Pick by audience: humans with Excel -> `utf-8-sig` + their separator, or better `.xlsx`; programs -> UTF-8 no BOM + comma + documented dialect.

## Writing CSV correctly
- Python: `open(p, 'w', encoding='utf-8-sig', newline='')` + `csv.writer(f, delimiter=';', quoting=csv.QUOTE_MINIMAL or QUOTE_ALL, lineterminator='\r\n')`. Without `newline=''` the `csv` module writes `\r\r\n` on Windows (blank lines in Excel).
- pandas: `df.to_csv(p, index=False, encoding='utf-8-sig', sep=';', lineterminator='\r\n')`; for decimal commas `decimal=','` (then `sep` must not be `,`).
- Node: prepend `'\uFEFF'` to the string or Blob; `new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' })`; quote fields with `"` and double inner quotes.
- The `sep=;` first-line hint makes Excel use `;` but breaks BOM detection in some Excel versions and confuses other parsers: avoid it unless you control all readers.
- Always quote fields containing the separator, quotes, or line breaks (addresses often contain commas and newlines).

## Reading CSV robustly
- Detect BOM: read with `utf-8-sig` (strips BOM if present). If decoding fails, try `cp1256` (Arabic Windows) then `cp1252`; log which was used; never `errors='ignore'` silently.
- Sniff separator only as a fallback (`csv.Sniffer().sniff(sample, delimiters=';,\t')`); prefer a declared dialect per source.
- Numbers with decimal commas and thousands separators (`1 234,50` with narrow no-break space U+202F or NBSP U+00A0): normalise by removing those spaces and swapping `,` -> `.` only for known numeric columns.
- Keep id columns as strings (`dtype=str`); strip whitespace and invisible characters (U+200F RLM, U+200E LRM, U+061C ALM) that Arabic text often carries, especially around numbers and phone numbers.

## Arabic specifics
- Digits: Arabic-Indic digits `٠١٢٣٤٥٦٧٨٩` (U+0660-0669) and Eastern Arabic-Indic `۰-۹` (U+06F0-06F9) appear in user input; normalise to ASCII digits before parsing numbers, phones, dates (`str.translate`). Algeria commonly uses Western digits in commerce, but imported data mixes both.
- Letters: normalise for matching (alef variants أ إ آ -> ا, ى -> ي, ة -> ه optional, remove tatweel ـ and diacritics) only in search keys, never in stored display text (`../arabic-rtl-i18n/MODULE.md`).
- Direction: Excel shows a sheet RTL only when the sheet is set right-to-left; mixed Arabic/Latin cells render by the bidi algorithm: phone numbers and SKUs inside Arabic text can appear reversed: keep them in their own columns.
- Fonts: Calibri/Arial/Tahoma render Arabic in Excel; custom brand fonts may lack Arabic glyphs and fall back unpredictably.
- Column headers in Arabic are fine in xlsx and UTF-8 CSV; for programs consuming the file, keep a stable ASCII key row or a mapping.
- Sorting: Excel sorts Arabic by its collation; code-side sorting should use locale-aware collation (ICU `ar`) when order matters to users.

## French/Algerian locale specifics
- Excel in French: functions localised in the UI (`SOMME`, `SI`, `RECHERCHEV`) and `;` argument separators, but files store English names and commas. Code writes English; users see French.
- Decimal comma and `;` list separator on French/Algerian Windows settings; dates `dd/mm/yyyy`.
- Currency: DZD display without decimals (`#,##0 "DA"` or `[$DZD] #,##0`); store numbers, not strings like `1 500 DA`.

## Dates across locales
- Never export dates as ambiguous strings for Excel to parse; in xlsx write real dates with formats; in CSV use ISO `yyyy-mm-dd` (Excel parses ISO consistently across locales) or document the format.
- Importing user CSVs: parse with the source's declared format; reject or flag rows where day > 12 conflicts with expectations rather than silently swapping.
- Hijri dates: Excel supports Hijri display via calendar format codes, but store Gregorian dates and convert for display only.

## CSV/formula injection
- Cells beginning with `=`, `+`, `-`, `@`, tab (0x09) or carriage return (0x0D) can be interpreted as formulas when opened in a spreadsheet: links that exfiltrate other cells (`=HYPERLINK(...)`), `WEBSERVICE`, legacy DDE.
- Mitigation for exports of untrusted text: prefix with `'` (apostrophe) and make sure the cell is quoted; for numeric columns, validate as numbers instead (a legitimate `-5` must not get a quote when the column is numeric).
- In xlsx written by libraries, strings written with `write_string`/typed as string are not formulas: injection is a CSV (and `USER_ENTERED`) problem, plus any code path that writes user text via `write_formula` or `write()` auto-detection.
- Google Sheets API: writing with `RAW` stores text literally; `USER_ENTERED` parses `=` as a formula.

## Quick decision
| Audience | Ship |
|---|---|
| Accountants/staff in Algeria using Excel | `.xlsx` (RTL sheet for Arabic, text ids, real dates) |
| Same, but system requires CSV | `utf-8-sig`, `;`, `\r\n`, quoted, ISO dates, injection-safe |
| Another program / API | UTF-8 (no BOM), `,`, documented header, ISO dates |
| Google Sheets users | Sheets API `RAW` writes or xlsx import |
