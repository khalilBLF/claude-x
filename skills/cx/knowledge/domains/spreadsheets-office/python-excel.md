# Python and Node Excel libraries

> Read when: choosing or using openpyxl, XlsxWriter, pandas, python-calamine, Polars, ExcelJS or SheetJS; formatting, tables, validation, charts; dates and epochs; formulas and recalculation; files over ~50 MB or 1 million cells.

## Which library (verified PyPI/npm 2026-12-19)
| Need | Library | Notes |
|---|---|---|
| Create a new formatted workbook | XlsxWriter 3.3.7 | Write-only; cannot read or modify existing files; fastest rich writer; charts, tables, validation, conditional formats, images, `constant_memory` |
| Modify an existing workbook | openpyxl 3.1.5 | Loads whole file into objects (normal mode); loses charts/images of the source, pivot tables partially, VBA unless `keep_vba=True` and `.xlsm` |
| Read big sheets fast | python-calamine 0.11 (Rust) via `pd.read_excel(engine="calamine")` | Read-only; also reads `.xls`, `.xlsb`, `.ods` |
| DataFrame workflows | pandas 3.1.2 / Polars 2.2 | pandas writes via openpyxl or XlsxWriter engines |
| Node read/write | ExcelJS 4.4 | Streaming `WorkbookWriter`/`WorkbookReader`; last npm release 2024-12 |
| Node parse many formats | SheetJS CE from cdn.sheetjs.com (0.20.2+) | npm `xlsx` stuck at 0.18.5: vulnerable (CVE-2024-22363 ReDoS; prototype pollution fixed earlier only in CDN builds) |
| Legacy `.xls` write | avoid; convert to xlsx | `xlwt` is dead |

## openpyxl essentials
- Modes: `load_workbook(p, read_only=True)` (lazy, rows via `iter_rows(values_only=True)`, must `wb.close()`), `Workbook(write_only=True)` (append rows only), normal (random access, memory ~50x file size).
- `data_only=True` gives cached results of formulas; files written by openpyxl/XlsxWriter have no cached values until Excel or LibreOffice recalculates and saves.
- Never save a `data_only=True` workbook: formulas are lost.
- Formulas: assign `ws['D10'] = '=SUM(D2:D9)'`; newer functions (dynamic arrays, `XLOOKUP`, `FILTER`, `LET`) need the `_xlfn.` prefix in the file (`=_xlfn.XLOOKUP(...)`) or Excel shows `#NAME?`; array formulas via `ArrayFormula`.
- Styles: create `Font`, `PatternFill`, `Alignment`, `NamedStyle` once and reuse; styling millions of cells individually is slow and bloats files.
- Number formats: `cell.number_format = '@'` (text), `'yyyy-mm-dd'`, `'#,##0.00'`; locale-specific display (Arabic digits, `DZD` symbol) via format codes with locale tags like `[$-x-sysdate]` or currency tags only when the user's Excel needs it; data stays a number.
- Data validation: `DataValidation(type="list", formula1='"new,confirmed,shipped"')`, add to sheet and to ranges; list formulas over 255 chars must reference a range instead.
- Tables: `Table(displayName="Orders", ref="A1:D500")` with `TableStyleInfo`; names unique, no spaces.
- Freeze panes `ws.freeze_panes = 'A2'`; auto-filter `ws.auto_filter.ref = ws.dimensions`.
- Column widths are not auto-fit by any library: estimate from string lengths (Arabic glyphs are wider; add margin) or leave to the user.

## XlsxWriter essentials
- `Workbook(path, {'constant_memory': True})` writes row by row (each row must be complete before moving on; no going back).
- Typed writes: `write_string`, `write_number`, `write_datetime`, `write_formula`, `write_url`; plain `write` guesses types: use explicit methods for ids (`write_string`) so `'0550123456'` stays text. Option `strings_to_numbers` must stay False for id-heavy data.
- `{'remove_timezone': True}` strips tzinfo (else aware datetimes raise); `{'default_date_format': 'yyyy-mm-dd'}`.
- Formulas: XlsxWriter stores 0 as the cached result and sets the recalc-on-open flag (Excel recalculates; viewers, PDF converters, some mobile apps and `openpyxl data_only=True` see 0); pass a precomputed `value` (`write_formula('A1', '=2+2', fmt, 4)`) when other readers need it.
- Post-2007 functions need prefixes in the file: `use_future_functions=True` adds `_xlfn.` automatically (some overhead; explicit prefixes in hot paths); spilling functions (FILTER, UNIQUE, SORT, SEQUENCE, XLOOKUP) go through `write_dynamic_array_formula()`, else Excel 365 shows them with implicit intersection `@` and a single value; LAMBDA parameters take `_xlpm.`, function names passed to GROUPBY take `_xleta.`. Check new formulas in Excel itself, not LibreOffice (syntax differs).
- openpyxl: same rule, written by hand: `ws["C2"] = "=_xlfn.XLOOKUP(A2,Prices!A:A,Prices!B:B)"`; `openpyxl.utils.FORMULAE` lists names known without a prefix.
- `worksheet.right_to_left()` for Arabic sheets; `set_column` widths; `add_table` with `columns` headers; `conditional_format`; `data_validation`; `insert_image` with `object_position`.
- Errors surface on `close()`: always close in `finally` or use a `with` block.

## pandas I/O traps
- `read_excel(dtype=str)` for whole-sheet text, or a dict for id columns; `keep_default_na=False` when `"NA"`/`"N/A"` are real values (Namibia code, product codes).
- `parse_dates` with an explicit `date_format`; mixed-format date columns need cleaning, not guessing.
- `to_excel(index=False)`; with `ExcelWriter(path, engine='xlsxwriter')` you can reach `writer.book`/`writer.sheets[name]` for formats after writing.
- Appending to an existing file: `ExcelWriter(path, mode='a', engine='openpyxl', if_sheet_exists='replace')`; this rewrites the whole file (and drops unsupported parts): back up first.
- pandas 3 changed defaults (string dtype, copy-on-write): re-run tests on 3.x before trusting old export code.

## Dates and times
- Excel stores days since 1899-12-30 (1900 system, which includes the fake 1900-02-29) or since 1904-01-01 (1904 system, older Mac files): openpyxl exposes `wb.epoch`; converting serials by hand must use the workbook's system.
- Excel has no time zone: convert to the business time zone (Algeria UTC+1, no DST) and drop tzinfo before writing.
- Times are fractions of a day; durations > 24 h need `[h]:mm` formats.
- Text dates in inputs: parse with an explicit format per source (`%d/%m/%Y` for French/Algerian sources), never with dateutil guessing.

## Recalculation
No pure-Python library recalculates arbitrary Excel formulas faithfully. Options: compute the numbers in Python and write values (plus optional formulas for transparency); recalc headless with LibreOffice (configure load recalculation) in a container; or open in Excel (Windows automation, Graph API workbook session for files in OneDrive/SharePoint). Formula-evaluation libraries (`formulas`, `pycel`) cover subsets: test with your workbook.

## Large files
| Size | Read | Write |
|---|---|---|
| < 20 MB | anything | anything |
| 20-200 MB | calamine / openpyxl `read_only` | XlsxWriter `constant_memory`, openpyxl `write_only` |
| > 200 MB or > 1M rows per sheet | split across sheets/files, or ship Parquet/CSV + a summary xlsx | same |
Excel itself struggles past a few hundred MB; Google Sheets imports cap at 20 million cells per spreadsheet. Profile memory with `/usr/bin/time -v` or `tracemalloc` on a realistic file before promising limits.

## Uploaded workbooks (untrusted)
- Cap upload size and decompressed size (xlsx is a zip: check total uncompressed bytes and entry count before parsing).
- Parse in a separate process with a timeout and memory limit.
- Install `defusedxml` so openpyxl uses it; keep libraries updated.
- Ignore formulas from uploads (read cached values or treat as text), never execute macros, and do not echo cell contents into HTML without escaping.
- Validate: expected sheet names, header row exact match, types per column; report errors as `Sheet!Cell: message`.

## Sources
- XlsxWriter, Working with Formulas (future functions, dynamic arrays, cached results) - https://xlsxwriter.readthedocs.io/working_with_formulas.html
- openpyxl simple formulae (`_xlfn.` prefix, English names, commas) - https://openpyxl.readthedocs.io/en/3.1/simple_formulae.html
- openpyxl performance (memory ~50x file size) - https://openpyxl.readthedocs.io/en/stable/performance.html
