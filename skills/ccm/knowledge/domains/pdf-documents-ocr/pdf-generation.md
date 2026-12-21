# Generating invoices, receipts and reports as PDF

> Read when: building a document generator (invoice, receipt, quote, certificate, statement, report), choosing between Typst, WeasyPrint, Chromium, ReportLab and fpdf2, fixing pagination, headers/footers, fonts, mixed Arabic/Latin lines, PDF/A or Factur-X output, or adding golden tests for PDFs. The per-engine Arabic support matrix (dompdf, pdfmake, mPDF, Flutter `pdf`) is in `../arabic-rtl-i18n/print-pdf-mobile.md`; this file does not repeat it. Verified: 2026-12-19 (Typst 0.14 blog and 0.15.0 changelog, WeasyPrint changelog to 70.0, ReportLab 5.1.3 wheel metadata and source, fpdf2 2.9.0 source).

## 1. Engine by constraint
| Constraint | Engine | Why |
|---|---|---|
| Server without a browser, fast, deterministic, Arabic | Typst 0.15 (single binary; `typst` PyPI 0.15.2 embeds it) | HarfBuzz-class shaping, tagged PDF by default (0.14), PDF/A all parts, PDF/UA-1, several standards at once (0.15), variable fonts (0.15) |
| Designers know HTML/CSS; paged-media features (margin boxes, running headers, page counters) | WeasyPrint 70 | CSS Paged Media done right; PDF/A (1a/2a/3a/4e/4f added in 67), PDF/UA, Factur-X CLI (68) |
| Must match the web page pixel for pixel; JS charts | Playwright Chromium `page.pdf` | same engine as the screen; heavier, needs a browser pool |
| Programmatic layout in Python, flowables, charts | ReportLab 5 (`reportlab[shaping,bidi]`) | mature; shaping via uharfbuzz, bidi via rlbidi, `wordWrap='RTL'` |
| Small Python script, simple layout | fpdf2 2.9 (`set_text_shaping(True)`, LGPL-3.0) | light, shaping via uharfbuzz |
| Stamp a page number, merge, fill a form on an existing PDF | `@cantoo/pdf-lib` 2.11 / pypdf 7 | no layout engine, no shaping |
Typst 0.15 breaking notes worth knowing: backslashes in paths rejected; `pdf.embed`, `path`, `pattern` and scoped `*.decode` removed; baseline changes can shift layout silently, so re-run golden tests after the upgrade.

## 2. Fonts and mixed scripts
- Ship font files with the app (repo or image) and reference them by path; never rely on system fonts of a CI runner or container (Debian slim has no Arabic font).
- Typst: `--font-path fonts/` and `set text(font: ("Noto Naskh Arabic", "Noto Sans"))` (first font with the glyph wins). WeasyPrint/Chromium: `@font-face` with local `url()`; Chromium also needs the font loaded before printing (`await page.evaluate(() => document.fonts.ready)` after `setContent`).
- Isolate LTR runs inside Arabic text so punctuation and digits do not jump: HTML `<bdi>` or `dir="ltr"` span; Typst `text(dir: ltr)[INV-2026-0042]`; plain text Unicode isolates U+2066 (LRI) ... U+2069 (PDI). Apply to invoice numbers, IBAN/RIB, phone numbers, emails, SKUs and Latin product names.
- Digits: follow the locale decision in `../arabic-rtl-i18n/MODULE.md` (Maghreb invoices normally use 0-9). Never mix digit systems in one column; totals must align by decimal separator (`font-variant-numeric: tabular-nums` / OpenType `tnum`).
- Justification: Arabic justified with word spacing looks gappy; kashida justification is not in Typst (the 0.14 post names it as possible future work). Prefer start-aligned Arabic paragraphs in documents.
- Check table column order in RTL: HTML tables mirror with `dir="rtl"`; in canvas engines (ReportLab tables, fpdf2 cells) you place columns yourself, so build the column list reversed for RTL.

## 3. Pagination that survives long invoices
- Repeating header row on every page: HTML `thead { display: table-header-group }` (Chromium/WeasyPrint); Typst `table.header(...)` repeats by default; ReportLab `Table(..., repeatRows=1)`.
- Do not split a line item across pages: `tr { break-inside: avoid }`; Typst `block(breakable: false)` around groups; ReportLab `KeepTogether`.
- Totals block stays with the last rows: keep the last 2-3 rows and the totals together.
- Page X of Y: WeasyPrint `@page { @bottom-center { content: counter(page) " / " counter(pages) } }`; Typst `context counter(page).display("1 / 1", both: true)`; Chromium `footerTemplate` with `<span class="pageNumber"></span>/<span class="totalPages"></span>`.
- Chromium header/footer templates are isolated: page CSS and web fonts do not apply, default font size is tiny, and they only show when `displayHeaderFooter: true` and margins leave room. Inline styles and font sizes in the template.
- Always set page size and margins in CSS `@page { size: A4; margin: 18mm 15mm }` and `preferCSSPageSize: true`, or the Letter/A4 default of the host decides.

## 4. Invoices and receipts: what experts add
- Number allocation: assign the legal invoice number at issue time inside the DB transaction that marks the order invoiced (gapless sequence per series and year where the law requires it); drafts carry no legal number.
- Immutability: store the issued PDF and its SHA-256; corrections are credit notes, never regenerated originals. Regenerating from today's template changes old invoices.
- Snapshot inputs: customer name/address, tax ids, line prices and tax rates are copied into the invoice row at issue time, not joined live from mutable tables.
- E-invoicing: PDF/A-3 can carry the XML (Factur-X/ZUGFeRD profiles MINIMUM to EXTENDED; EN 16931 for EU B2B). Several countries now require structured e-invoices or clearance (Saudi Arabia, Egypt and others run clearance platforms): generate the XML from the same data and validate it with the official schema/Schematron before attaching. France (service-public.fr): since 1 September 2026 every VAT-registered company must be able to receive e-invoices and large companies and ETIs must issue them; SMEs and micro-companies issue from 1 September 2027; invoices travel through an approved platform (PA), so a PDF emailed to a French B2B customer is no longer a compliant invoice for those in scope. B2C and foreign customers go through e-reporting instead.
- Thermal receipts are not PDFs: ESC/POS raster or text, see `../arabic-rtl-i18n/print-pdf-mobile.md`.

## 5. Recipes
**WeasyPrint with a restrictive fetcher (Python).** Pass `base_url` to your static dir and a `url_fetcher` that allows only `data:` and files under that dir, refusing everything else (WeasyPrint 68 added a `URLFetcher` class and deprecated `default_url_fetcher()`; keep the policy the same with either API). Render with `HTML(string=html, base_url=STATIC, url_fetcher=fetcher).write_pdf(out, pdf_variant="pdf/a-3b")` and attach XML with `attachments=` when producing Factur-X, or use the 68+ Factur-X CLI.

**ReportLab 5 Arabic paragraph.**
```python
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.enums import TA_RIGHT
from reportlab.platypus import SimpleDocTemplate, Paragraph
pdfmetrics.registerFont(TTFont("NotoNaskh", "fonts/NotoNaskhArabic-Regular.ttf"))  # shapable if uharfbuzz installed
ar = ParagraphStyle("ar", fontName="NotoNaskh", fontSize=11, leading=17, alignment=TA_RIGHT, wordWrap="RTL")
SimpleDocTemplate("out.pdf").build([Paragraph("فاتورة رقم <font name='Helvetica'>INV-2026-0042</font>", ar)])
```
ReportLab raises "Cannot import uharfbuzz so shaping is not allowed" when shaping is needed and the extra is missing: install `reportlab[shaping,bidi]`, do not fall back to reshaper silently. Shaping support is marked experimental by ReportLab: golden-test it.

**Typst from JSON.**
```typst
#let d = json(sys.inputs.data)
#set page(paper: "a4", margin: (x: 15mm, y: 18mm), footer: context align(center)[#counter(page).display("1 / 1", both: true)])
#set text(font: ("Noto Naskh Arabic", "Noto Sans"), lang: "ar", dir: rtl, size: 10.5pt)
= فاتورة #text(dir: ltr)[#d.number]
#table(columns: (1fr, auto, auto), table.header([المنتج], [الكمية], [المبلغ]),
  ..d.lines.map(l => (l.name, str(l.qty), l.amount_text)).flatten())
```
`typst compile --font-path fonts --input data=order.json invoice.typ invoice.pdf`. Amounts arrive preformatted (`amount_text`); Typst does no money math.

**Chromium pool.** One browser per worker process, a new context per document, close the context after `page.pdf`; recycle the browser every N documents or on memory growth; cap concurrency to CPU cores.

## 6. Accessibility and archiving
- Typst tags PDFs by default since 0.14 and can check PDF/UA-1; give images `alt:` and use real headings.
- WeasyPrint PDF/UA needs semantic HTML (`lang`, headings, table headers, alt text).
- Chromium via Playwright: `page.pdf({ tagged: true, outline: true })` (both default `false`, since 1.42) gives a tagged, bookmarked PDF from the same semantic HTML; without `tagged` screen readers get an untagged PDF.
- PDF/A forbids external dependencies and requires embedded fonts and output intents; validate with veraPDF, not by trusting the flag.

## 7. Testing generated documents
- Text assertion: `pdftotext -layout out.pdf -` contains the invoice number, totals and the Arabic customer name in logical order (copy-paste proof of correct shaping).
- Visual assertion: rasterize page 1 at a fixed DPI (`pdftoppm -r 110 -png`) and diff against a golden PNG with a small tolerance; update goldens only in reviewed commits.
- Reproducibility: freeze creation dates in tests (ReportLab `invariant=1`; `SOURCE_DATE_EPOCH` where the tool honours it) so byte diffs mean something.
- Fuzz the data: 0 lines, 1 line, 300 lines (page breaks), very long names, RTL+LTR mixed names, max-length amounts.

## Sources
- Typst 0.14 announcement: https://typst.app/blog/2025/typst-0.14 (facts)
- France e-invoicing timeline: https://entreprendre.service-public.gouv.fr/actualites/A18953?lang=en (facts)
- Playwright `page.pdf` options (`tagged`, `outline`): https://playwright.dev/docs/api/class-page (facts)
- Typst 0.15.0 changelog: https://typst.app/docs/changelog/0.15.0/ (facts)
- WeasyPrint changelog: https://doc.courtbouillon.org/weasyprint/stable/changelog.html (facts)
- ReportLab 4.4 Arabic announcement: https://reportlab.substack.com/p/reportlab-440-arabic-accessible-tables (facts)
