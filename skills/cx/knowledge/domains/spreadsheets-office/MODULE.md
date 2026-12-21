# Spreadsheets and Office automation

> Load when: code reads, writes or automates spreadsheets: `.xlsx`/`.xlsm`/`.csv` files, `openpyxl`, `xlsxwriter`, `pandas.read_excel`/`to_excel`/`to_csv`, `python-calamine`, `exceljs`, SheetJS `xlsx`, Excel add-ins (Office.js, `Excel.run`, custom functions, Office Scripts), Google Sheets API (`gspread`, `googleapis`), Google Apps Script (`.gs`, `SpreadsheetApp`, `clasp`); CSV exports for Excel users (Arabic/French text, UTF-8 BOM, `;` separators), dates and locales, formulas vs values, large files. Skip when: dataframes and analysis without spreadsheet I/O (`../data-ml/MODULE.md`), ETL pipelines and warehouses (`../data-engineering/MODULE.md`), generic shell/cron jobs (`../scripting-automation/MODULE.md`). Pairs with: `../scripting-automation/MODULE.md`, `../arabic-rtl-i18n/MODULE.md`, `../security/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Who opens the output and with what: Excel on Windows (which language/region?), Excel for Mac, LibreOffice, Google Sheets, another program. This decides encoding, separator, date and number format.
2. Library versions: `pip show openpyxl xlsxwriter pandas python-calamine gspread`, `npm ls exceljs xlsx`; SheetJS from npm `xlsx@0.18.5` is outdated and vulnerable.
3. Does the workbook contain formulas, pivot tables, charts, macros (`.xlsm`), data validation, conditional formats, external links? openpyxl round-trips some and silently drops others (charts/images from existing files, pivot caches, VBA unless `keep_vba=True`).
4. Size: rows x columns, file size, number of sheets; Excel caps 1,048,576 rows x 16,384 columns per sheet; Google Sheets 20 million cells per spreadsheet (since Sep 2026).
5. Identifier columns (phone numbers, NIN, CCP/RIB, barcodes, postal codes, SKUs with leading zeros): must stay text end to end.
6. Dates: stored as Excel serials, text, or typed dates? Time zones involved? 1900 or 1904 date system?
7. Automation surface: Office.js add-in (`manifest.xml` or unified JSON manifest), Office Scripts, Apps Script (`appsscript.json`, triggers), service account for Sheets API.
8. Scan: `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain spreadsheets-office`.

## Defaults
| Choice | Default (verified 2026-12) | When to deviate |
|---|---|---|
| Write new .xlsx (Python) | XlsxWriter 3.3.7 (fast, rich formatting, `constant_memory` for big files) | Need to edit an existing file: openpyxl |
| Read/edit .xlsx (Python) | openpyxl 3.1.5 (last release 2024-06; `read_only=True` for large files) | Bulk read to DataFrame: pandas 3.1 + `engine="calamine"` (python-calamine 0.11) |
| DataFrames | pandas 3.1 (`dtype=str` for id columns); Polars 2.2 `read_excel` for speed | |
| Node | ExcelJS 4.4 (streaming reader/writer) | SheetJS only from the SheetJS CDN at 0.20.2+, never `xlsx@0.18.5` from npm |
| CSV for Excel users | UTF-8 with BOM (`utf-8-sig`), `\r\n`, comma; `;` when users are on French/Arabic regional settings | Machine consumers: UTF-8 without BOM |
| Excel add-in | Office.js with requirement-set checks (ExcelApi up to 1.21) | VBA only for legacy desktop-only workbooks |
| Excel cloud automation | Office Scripts (TypeScript) + Power Automate | Add-in when UI is needed |
| Google Sheets from a server | Sheets API v4 via `gspread` 6.2 or `googleapis`, batch calls | Apps Script for in-sheet automation and triggers |
| Apps Script tooling | V8 runtime, `clasp` 3.4 + TypeScript types `@types/google-apps-script` | |

## Rules
1. Decide formulas vs values per column and say it: write formulas as English function names with comma separators (`=SUM(A2:A10)`), because file formats store the invariant form and Excel localises on display; a French `=SOMME(A2;A10)` written by code is broken.
2. Libraries do not calculate formulas: openpyxl `data_only=True` returns the value cached by the last Excel save: None for openpyxl-written files, and **0** for XlsxWriter-written files (it stores 0 unless you pass `value=`), so a "total" read back as 0 is not a bug in your sum. Compute values in code when you need them, or recalculate with Excel/LibreOffice headless.
3. Never save a workbook opened with `data_only=True`: every formula is replaced by its cached value (or emptied). Open twice when you need both views.
4. Keep identifiers as text: read with `dtype=str`/`converters`, write as strings with the `@` number format; Excel keeps 15 significant digits and drops leading zeros, so phone numbers, RIB/CCP numbers and long ids get corrupted silently.
5. Dates: write real `datetime`/`date` objects with an explicit number format (`yyyy-mm-dd`); strip time zones first (Excel has no time zone; XlsxWriter raises on aware datetimes unless `remove_timezone`); never write dates as locale strings that Excel reparses (`03/04/2026` is March or April depending on the reader).
6. CSV for humans opening in Excel: `utf-8-sig` (BOM), quote all text fields, `\r\n`; Excel opens BOM-less UTF-8 in the legacy code page and Arabic becomes mojibake. Separator follows the users' list separator (`;` on French/Algerian Windows settings) or ship `.xlsx` instead.
7. Neutralise CSV/formula injection in exports of user-supplied text: prefix cells starting with `=`, `+`, `-`, `@`, tab or carriage return with `'`, because a spreadsheet opened by staff executes them (data exfiltration, DDE).
8. Large files stream: openpyxl `read_only=True` / `write_only=True`, XlsxWriter `constant_memory`, ExcelJS streaming; openpyxl in normal mode uses roughly 50x the file size in memory.
9. Batch every API: Office.js one `context.sync()` per batch (never in a loop; payloads ≤ 5 MB on Excel on the web, reads ≤ 5 million cells), Apps Script `getValues()`/`setValues()` on whole ranges, Sheets API `batchGet`/`batchUpdate`/`values.batchUpdate`.
10. Respect quotas: Sheets API 300 requests/min per project and 60 per user per project, 180 s request timeout, ~2 MB payload recommended; Apps Script 6 min per execution, 30 s per custom function, trigger runtime 90 min/day (consumer) or 6 h (Workspace); back off exponentially on 429.
11. Use `USER_ENTERED` only when you want Sheets to parse input like typed text (formulas, dates); write ids and free text with `RAW`, because `USER_ENTERED` turns `0550...` into a number and `1-2` into a date. gspread 6 defaults to RAW (`update(values, range_name, raw=True)`), so formulas sent without `value_input_option="USER_ENTERED"` land as literal text.
12. Make Arabic sheets RTL explicitly (openpyxl `ws.sheet_view.rightToLeft = True`, XlsxWriter `worksheet.right_to_left()`, Sheets `rightToLeft` in sheet properties) and pick fonts that have Arabic glyphs.
13. Do not trust uploaded spreadsheets: cap size and rows, parse in a worker with a timeout, never evaluate formulas or macros, and treat zip bombs and XML entity attacks as possible (keep parsers updated; `defusedxml` installed lets openpyxl use it).
14. Functions added after Excel 2007 (XLOOKUP, XMATCH, FILTER, UNIQUE, SORT, SEQUENCE, LET, LAMBDA, IFS, TEXTJOIN, VSTACK...) are stored with prefixes: openpyxl needs `=_xlfn.XLOOKUP(...)` (`_xlfn._xlws.FILTER`/`SORT`, LAMBDA params `_xlpm.`), XlsxWriter needs `use_future_functions` or explicit prefixes and `write_dynamic_array_formula` for spilling results; otherwise Excel shows `#NAME?` or an `@`-wrapped single-cell formula.

**Expert moves.** Ship `.xlsx` instead of CSV to non-technical users whenever types matter: it ends encoding, separator, date and leading-zero problems at once. Write data as an Excel table (`add_table`) with a header row and frozen panes so filters and formulas use structured references. Keep a hidden `_meta` sheet with schema version and export time for round-trip imports. For round-trip editing (export, user edits, import), key rows by a stable id column and validate every imported cell against types and enums, reporting errors by sheet/row/column. Chunk Apps Script work by time: stop at ~5 minutes, store the cursor in `PropertiesService`, and re-trigger. In Office.js, load only the properties you use and suspend calculation during bulk writes (`suspendApiCalculationUntilNextSync`). Benchmark reads: calamine is typically several times faster than openpyxl for full-sheet reads.

## Patterns
**Excel-friendly CSV (Python).**
```python
import csv
RISKY = ('=', '+', '-', '@', '\t', '\r')
def cell(v):
    s = '' if v is None else str(v)
    return "'" + s if s.startswith(RISKY) else s
with open(path, 'w', encoding='utf-8-sig', newline='') as f:
    w = csv.writer(f, delimiter=';', quoting=csv.QUOTE_ALL, lineterminator='\r\n')
    w.writerow(['الاسم', 'Téléphone', 'Montant'])
    for r in rows: w.writerow([cell(r.name), cell(r.phone), r.amount])
```

**XlsxWriter with types, RTL and a table.**
```python
wb = xlsxwriter.Workbook(path, {'constant_memory': True, 'remove_timezone': True})
ws = wb.add_worksheet('الطلبات'); ws.right_to_left()
txt = wb.add_format({'num_format': '@'}); day = wb.add_format({'num_format': 'yyyy-mm-dd'})
ws.write_row(0, 0, ['id', 'phone', 'date', 'total'])
for i, o in enumerate(orders, 1):
    ws.write_string(i, 0, o.id); ws.write_string(i, 1, o.phone, txt)
    ws.write_datetime(i, 2, o.created, day); ws.write_number(i, 3, o.total)
ws.write_formula(len(orders) + 1, 3, f'=SUM(D2:D{len(orders) + 1})')
wb.close()
```

**pandas read keeping ids.**
```python
df = pd.read_excel(path, sheet_name='Data', engine='calamine', dtype={'phone': str, 'sku': str})
```

**Office.js bulk write.**
```ts
await Excel.run(async (ctx) => {
  ctx.workbook.application.suspendApiCalculationUntilNextSync();
  ctx.workbook.worksheets.getItem('Data').getRangeByIndexes(1, 0, rows.length, 4).values = rows;
  await ctx.sync();
});
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Arabic shows as `Ø§Ù„` in Excel | CSV UTF-8 without BOM | `utf-8-sig`, or ship xlsx |
| Whole row in column A | Comma CSV on `;`-separator locale | `;` for those users, or xlsx |
| Leading zeros gone, `5.5E+09` | Ids written/read as numbers | Text format `@`, `dtype=str`, `RAW` |
| Formulas show `None` when read | `data_only=True` on file never calculated by Excel | Compute in code or recalc headless |
| Formulas vanished after script | Saved a `data_only=True` workbook | Separate load for values; never save it |
| `#NAME?` in generated file | Localised function names or `;` separators; Excel 2010+ function without `_xlfn.` | English names, commas; `_xlfn.` prefix or XlsxWriter `use_future_functions` |
| `=SUM(...)` shows as text in Google Sheets | gspread/Sheets API RAW input | `value_input_option="USER_ENTERED"` for formula cells |
| Formula cells read back as 0 | XlsxWriter stores 0 as the cached result | pass `value=` to `write_formula`, or recalc |
| Dates off by a day or 4 years | Time zone shift, or 1904 date system | Naive local datetimes; check `wb.epoch` |
| Dates became text / swapped month | Written as strings, `USER_ENTERED` parsing | Real date objects + number format |
| Script OOM on 200 MB file | Normal openpyxl mode | `read_only=True` / calamine / streaming |
| Apps Script "Exceeded maximum execution time" | Per-cell calls, > 6 min | `getValues/setValues`, chunk + trigger |
| Office.js `RequestPayloadSizeLimitExceeded` | One sync with huge payload on the web | Split into chunks with a sync each |
| Sheets API 429 | > 60 req/min per user | Batch calls; exponential backoff |
| Blank lines between CSV rows on Windows | `open()` without `newline=''` | `newline=''` with `csv` module |
| Staff PC runs a command from export | Formula injection | Prefix risky leading characters |

## Security
- Formula/CSV injection (Rule 7); never evaluate formulas from uploads; strip or reject `.xlsm` macros you did not create.
- SheetJS: CVE-2024-22363 (ReDoS) affects all versions up to 0.20.1 including npm `xlsx`; install 0.20.2+ from the SheetJS CDN.
- Google service accounts: share only the needed spreadsheet with the service account, least scopes (`spreadsheets` vs `drive`), keys in a secret store; prefer workload identity over JSON keys.
- Apps Script: published web apps run as the owner by default: check `executeAs` and `access`; never put API keys in script source (use `PropertiesService`).
- Office add-ins: HTTPS only, CSP, SSO via `getAccessToken` with server-side validation.
- Exports contain personal data: access-control download links and expire them (`../privacy-compliance/MODULE.md`).

## Performance
- Read with calamine or `read_only` iterators (`ws.iter_rows(values_only=True)`); write with XlsxWriter `constant_memory` (rows in order only).
- Avoid styling cell by cell in loops: define formats once, apply by column or via tables.
- Sheets API: one `values.batchUpdate` with many ranges beats many `update` calls; Apps Script: read once, compute in JS arrays, write once.
- Office.js: `load('values')` not `load()`; `untrack()` when handling thousands of proxies; build one 2D array and assign it.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain spreadsheets-office` | 0 high = PASS |
| Round trip | write file, read back with openpyxl/calamine; compare types, ids, dates, formula strings | identical = PASS |
| Formula values | recalc with Excel, or LibreOffice headless with "recalculate on load: always" set, then read with `data_only=True` | expected numbers |
| CSV bytes | `head -c 3 out.csv \| xxd` shows `efbbbf`; `file out.csv` | BOM present for Excel users |
| Injection | export a row with `=1+1` and `@SUM(1)` -> cell starts with `'` | PASS/FAIL |
| Apps Script | `clasp push` to a test copy; run with a 1,000-row fixture; check execution log time | < 5 min |
| Office.js | `npm test` + sideload (`npm start`) on Excel on the web | PASS/FAIL |
| Gate | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` | PASS/FAIL |
No Excel or Google account in the sandbox: library round-trip + LibreOffice recalculation, the rest `NOT_RUN(unavailable)`.

## Review checklist
- [ ] Target app, locale and encoding decided; xlsx preferred for humans.
- [ ] Id columns text everywhere; dates real dates with formats; no tz-aware values.
- [ ] Formulas in English with commas, `_xlfn.` for post-2007 functions, USER_ENTERED for Sheets formulas; values computed in code when needed.
- [ ] No save after `data_only=True`.
- [ ] CSV: BOM for Excel users, `newline=''`, correct separator, injection-safe.
- [ ] Streaming modes for large files; memory measured.
- [ ] API calls batched; quotas and backoff handled; long Apps Script work chunked.
- [ ] Arabic sheets RTL; fonts checked.
- [ ] Uploaded files size-capped and parsed safely; SheetJS not from npm 0.18.

## Go deeper
- `python-excel.md`: open for openpyxl vs XlsxWriter vs pandas vs calamine details, styles, tables, charts, data validation, conditional formats, dates/epochs, formula handling and recalculation, large-file recipes.
- `csv-locales-arabic.md`: open for encodings, BOM, separators and decimal commas, Arabic and French text, digits, RTL, date parsing by locale, CSV injection, Excel/LibreOffice/Sheets differences.
- `apps-script-officejs.md`: open for Google Apps Script (quotas, triggers, LockService, chunking, clasp), Sheets API batching, Office.js add-ins (requirement sets, batching, limits, custom functions), Office Scripts.

## Sources
- https://developers.google.com/apps-script/guides/services/quotas
- https://developers.google.com/workspace/sheets/api/limits
- https://workspaceupdates.googleblog.com/2026/09/doubled-cell-limits-in-google-sheets-now-generally-available.html
- https://learn.microsoft.com/en-us/javascript/api/requirement-sets/excel/excel-api-requirement-sets
- https://learn.microsoft.com/en-us/office/dev/add-ins/concepts/resource-limits-and-performance-optimization
- https://learn.microsoft.com/en-us/office/dev/add-ins/excel/performance
- https://cdn.sheetjs.com/advisories/CVE-2024-22363.html
