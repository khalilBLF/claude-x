# PDF generation, parsing, OCR and document AI

> Load when: code makes or reads documents: invoices, receipts, reports, certificates, contracts as PDF; Typst (`*.typ`), WeasyPrint, Playwright/Puppeteer `page.pdf`, ReportLab, fpdf2, pdf-lib, pdfmake; parsing with pypdf, pdfplumber, pdfminer.six, PyMuPDF (`fitz`), pdf.js (`pdfjs-dist`), camelot; OCR with Tesseract, OCRmyPDF, PaddleOCR, docTR, tesseract.js, cloud OCR; layout/document AI (Docling, Marker, LLM extraction); PDF forms (AcroForm), digital signatures (pyHanko, PAdES), redaction, PDF/A, Factur-X. Skip when: thermal ESC/POS receipts and mobile print (`../arabic-rtl-i18n/print-pdf-mobile.md`), images/video (`../graphics-media/MODULE.md`), camera vision models (`../computer-vision/MODULE.md`), search indexing of the extracted text (`../search-retrieval/MODULE.md`). Pairs with: `../arabic-rtl-i18n/MODULE.md`, `../security/MODULE.md`, `../ai-llm-apps/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Direction: generating, parsing, OCR, filling forms or signing? Different stacks; do not let one library do all.
2. For input PDFs, triage the text layer per page before anything else: `pdffonts in.pdf` (no fonts = scanned), `pdftotext -layout -f 1 -l 3 in.pdf -`, characters per page. Mixed files are common (scanned annexes in a digital contract).
3. Scripts and languages: Arabic, French, mixed digits? Fonts installed on the render host: `fc-list :lang=ar family`.
4. Licenses of the PDF stack: PyMuPDF/MuPDF, Ghostscript and iText are AGPL (or commercial); a SaaS using them must comply or buy. pypdf (BSD), pdfplumber/pdfminer.six (MIT), pyHanko (MIT), Docling (MIT), PaddleOCR/docTR (Apache-2.0), OCRmyPDF (MPL-2.0), fpdf2 (LGPL-3.0).
5. Trust level of inputs: user-uploaded PDFs and user-controlled HTML/templates are attack surface (parser bugs, SSRF, script in pdf.js).
6. Volume and latency: one invoice per order (ms matter) vs batch OCR of archives (throughput, GPU).
7. Legal requirements on the output: invoice numbering, archival (PDF/A), e-invoicing XML (Factur-X/ZUGFeRD), accessibility (PDF/UA), signatures.

## Defaults
| Job | Default (verified 2026-12) | When to deviate |
|---|---|---|
| Invoices/reports from data, Arabic + Latin | Typst 0.15 (CLI or `typst` Python 0.15.2) or WeasyPrint 70 (HTML/CSS); both shape Arabic via HarfBuzz | Chromium when the page already exists as a web view |
| Web page to PDF | Playwright 1.66 Chromium `page.pdf({ tagged: true, outline: true })` (both default false) | WeasyPrint when no browser is allowed on the server |
| Python canvas drawing | ReportLab 5.x with `pip install "reportlab[shaping,bidi]"` (uharfbuzz + rlbidi), `wordWrap='RTL'` paragraphs | fpdf2 2.9 `set_text_shaping(True)` |
| Merge, split, stamp, fill (JS) | `@cantoo/pdf-lib` 2.11 (maintained fork); upstream `pdf-lib` frozen at 1.17.1 (2021) | no shaping: never draw Arabic with either |
| Text + positions + tables | pdfplumber 0.11 (MIT) | PyMuPDF 2.x when speed matters and AGPL/commercial is acceptable; pypdf 7.x for simple text/metadata |
| PDF to Markdown/JSON for RAG or LLMs | Docling 2.x (MIT) | Marker (code Apache-2.0; check model-weight terms) |
| Scanned PDF to searchable PDF | OCRmyPDF 17 `--mode skip -l ara+fra+eng` + Tesseract 5.5 with `tessdata_best` | PaddleOCR 3.8 (incl. PaddleOCR-VL, 109 languages) or docTR 1.2 for dense layouts, tables, photos |
| Browser display/text of PDFs | `pdfjs-dist` 6.5 (never below 4.2.67: CVE-2024-4367, CVSS 8.8) | native viewer |
| French B2B invoices | e-invoice via an approved platform (PA): receiving mandatory for all since 2026-09-01, issuing for SMEs from 2027-09-01 | B2C/foreign: e-reporting |
| Digital signature | pyHanko 0.38 (PAdES, timestamps, validation) | a qualified trust service when law requires QES |
| Archival / e-invoice | PDF/A-3 with embedded XML (Factur-X/ZUGFeRD; WeasyPrint 68+ has a CLI for it) | PDF/A-2b when no attachments |

## Rules
1. Triage every input page: use the text layer when it has real text, OCR only pages without it. OCR on a born-digital page loses accuracy and invents errors.
2. Render Arabic only with a shaping engine (Typst, WeasyPrint, Chromium, ReportLab with uharfbuzz, fpdf2 shaping). Pre-shaping with `arabic_reshaper` + `get_display` is a last resort for engines without shaping, and must never feed an engine that shapes: it gets reversed twice.
3. Embed (subset) fonts that cover every script on the page, and declare language and direction (`<html lang="ar" dir="rtl">`, Typst `set text(lang: "ar", dir: rtl)`). Base-14 fonts have no Arabic; a missing glyph prints as a box or blank in print shops.
4. Pick one font family with matched Arabic and Latin designs (Noto Naskh/Noto Sans Arabic + Noto Sans, IBM Plex Sans Arabic + Plex Sans, Amiri for formal text); mixed families give jumping baselines in mixed lines.
5. Keep data and layout apart: template + JSON in, PDF out. Amounts arrive already formatted from integer minor units (`../payments-commerce/MODULE.md`); the template never does money math.
6. Treat user-influenced HTML/templates as a server-side browser: block `file://`, private IPs and metadata endpoints (WeasyPrint custom URL fetcher, Playwright `page.route` allowlist), disable JavaScript when not needed, time out every render.
7. Parse untrusted PDFs in a sandboxed worker with a timeout, page cap and size cap; never in the web request thread. In browsers use pdf.js >= 4.2.67 with `isEvalSupported: false` (CVE-2024-4367 ran attacker JavaScript through font handling).
8. Normalize extracted Arabic: NFKC folds presentation forms (U+FB50-FDFF, U+FE70-FEFF) back to base letters; detect visual-order output (reversed words) with a known-string check before indexing.
9. Measure OCR before choosing it: a labelled set of at least 50 real pages, character error rate (CER) and field-level accuracy per engine, at 300 DPI input. Arabic results vary more by scan quality than by engine.
10. Validate extracted numbers with arithmetic: line totals sum to the subtotal, subtotal + tax = total, dates parse. A failed check routes the document to human review instead of the database.
11. LLM extraction returns schema-validated JSON with page and bounding-box or quote citations per field; low confidence or failed validation goes to review. Never trust a model's number without a cross-check.
12. A digital signature is a cryptographic PAdES signature, not a pasted image (pyHanko defaults to `adbe.pkcs7.detached`: set `subfilter=PADES`). Sign last; any later full rewrite (pypdf write, optimizer) invalidates it; later changes must be incremental updates.
13. Redaction removes content: apply true redaction (PyMuPDF `apply_redactions`, or render-to-image for the redacted pages) and prove it by extracting text afterwards. Black rectangles over text leak.
14. Fill forms by field name, set appearance streams (or `NeedAppearances`) so viewers show values, and flatten the final copy. XFA forms are deprecated and unsupported by most libraries: render and recreate instead.
15. Make output testable: stable metadata (fixed creation date in tests), text extraction assertions, and page-image diffs at a fixed DPI.

**Expert moves.** (a) Per-page text-layer triage (characters per page < ~20 = OCR candidate) instead of per-file; (b) OCR at 300 DPI, deskew and rotate first, `tessdata_best` over `tessdata_fast` for Arabic; (c) evaluate with CER on your own documents, not benchmarks; (d) arithmetic cross-checks catch more extraction bugs than any model upgrade; (e) Typst or WeasyPrint for invoices beats headless Chrome on cold start, memory and determinism; (f) PDF/A-3 + XML attachment makes one file both human-readable and machine-readable; (g) keep the original file and a SHA-256 of it next to every extraction for audits.

## Patterns
**Text-layer triage then OCR (Python).**
```python
import subprocess, unicodedata, pdfplumber
def extract(path: str) -> list[str]:
    with pdfplumber.open(path) as pdf:
        pages = [unicodedata.normalize("NFKC", p.extract_text() or "") for p in pdf.pages]
    if any(len(t.strip()) < 20 for t in pages):            # some pages are scans
        subprocess.run(["ocrmypdf", "--mode", "skip", "-l", "ara+fra+eng",
                        "--rotate-pages", "--deskew", path, path + ".ocr.pdf"],
                       check=True, timeout=600)
        return extract_text_only(path + ".ocr.pdf")        # same loop, no OCR branch
    return pages
```
**Locked-down Chromium render (TypeScript).**
```ts
const ctx = await browser.newContext({ javaScriptEnabled: false });
const page = await ctx.newPage();
await page.route('**/*', r => r.request().url().startsWith(ASSET_BASE) || r.request().url().startsWith('data:')
  ? r.continue() : r.abort());
await page.setContent(html, { waitUntil: 'load', timeout: 15_000 });
const pdf = await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true });
```
**Typst invoice line (Arabic + Latin).**
```typst
#set text(font: ("Noto Naskh Arabic", "Noto Sans"), lang: "ar", dir: rtl)
#table(columns: (1fr, auto), [المنتج], [المبلغ], [Clavier], [2 500,00 DA])
```
Compile with data: `typst compile --input data=order.json invoice.typ out.pdf` and read it with `json(sys.inputs.data)`.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Arabic letters disjoint or reversed in PDF | Engine without shaping, or pre-shaped text fed to a shaping engine | Shaping engine; remove reshaper/bidi when the engine shapes |
| Arabic shows as boxes or blanks | Font lacks Arabic or not embedded | Embed a covering font; `fc-list :lang=ar` on the render host |
| Extracted Arabic is gibberish, reversed or uses presentation forms | Visual-order PDF, ligature forms, missing ToUnicode | NFKC, reorder check, fall back to OCR for that page |
| OCR accuracy terrible on clear scans | Wrong language pack, 72-150 DPI images, rotated pages | `-l ara+eng`, rasterize at 300 DPI, deskew/rotate |
| OCR output duplicated text | OCR run on pages that already had text | `--mode skip`, or `redo` for old OCR layers |
| Backgrounds/colors missing in Chromium PDF | `printBackground` not set | `printBackground: true`; CSS `print-color-adjust: exact` |
| Fonts differ between local and server PDF | Font fallback on server | Ship fonts with the app; `@font-face` with local files |
| Form values invisible in some viewers | No appearance streams | Generate appearances or set `NeedAppearances`; flatten |
| Signature "invalid" after small edit | Full rewrite after signing | Incremental update or re-sign as the last step |
| Redacted text still searchable | Box drawn over text | True redaction + extraction check |
| Server reads `/etc/passwd` into a PDF | Untrusted HTML with `file://` or internal URLs | URL allowlist fetcher / route abort; no JS |
| Worker hangs on one upload | Malformed or hostile PDF | Subprocess timeout, page and size caps |
| Table columns shifted | Stream extraction on ruled table, or vice versa | Lattice for ruled tables; tune settings; check sums |

## Security
- Untrusted HTML to PDF is SSRF and local file read; WeasyPrint shipped fixes in 68.0 (redirects now go through the URL fetcher) and 70.0 (EPS rendering removed, fetcher always used): stay current and still pass your own restrictive fetcher.
- wkhtmltopdf's repository was archived on 2023-01-02 (old QtWebKit, no fixes): migrate to Chromium, WeasyPrint or Typst.
- PDF parsing libraries have CVEs every year: pin, update, run parsing in an isolated process with resource limits; scan uploads before showing them to other users.
- PDFs carry JavaScript, embedded files and launch actions: strip active content before serving user uploads to others (re-render or sanitize with pikepdf/qpdf).
- Encryption with an owner password is not access control: anyone can remove "permissions". Protect files with storage access rules and signed URLs.
- Extracted documents are personal data (IDs, payslips, medical): retention and access rules from `../privacy-compliance/MODULE.md`; do not send them to third-party OCR/LLM APIs without a processing agreement.

## Performance
- Reuse one browser and render in pages/contexts; cold-starting Chromium per PDF costs seconds and hundreds of MB.
- Typst and WeasyPrint render a typical invoice without a browser; queue big batches and cap concurrency by memory.
- Subset fonts (default in most engines); a full CJK or Arabic font embedded uncompressed bloats every file.
- OCR: parallelize per page (`ocrmypdf --jobs N`), GPU for PaddleOCR/docTR, skip pages with text, cache results by file hash.
- Large PDFs: stream page by page; never load all page images into memory.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain pdf-documents-ocr` | no high findings |
| Text layer and fonts | `pdffonts out.pdf` (all embedded, subset), `pdftotext out.pdf -` contains expected Arabic in logical order | PASS/FAIL |
| Visual | `pdftoppm -r 110 -png -f 1 -l 1 out.pdf page` and compare to a golden image | diff under threshold |
| PDF/A | `verapdf --flavour 3b out.pdf` | PASS/FAIL; no veraPDF -> `NOT_RUN(unavailable)` |
| Structure | `qpdf --check out.pdf` | no errors |
| Signature | `pyhanko sign validate signed.pdf` (CLI in `pyhanko-cli`) | valid, intact |
| OCR quality | CER on the labelled set before/after a change | no regression |
| Extraction arithmetic | sum checks on a fixture set | all pass |

## Review checklist
- [ ] Per-page text-layer triage; OCR only where needed.
- [ ] Shaping engine for Arabic; no double shaping; fonts embedded; `lang`/`dir` set.
- [ ] Untrusted HTML/templates rendered with URL allowlist, no JS, timeouts.
- [ ] Untrusted PDFs parsed in a sandboxed worker with limits; pdf.js current.
- [ ] Library licenses fit the product (AGPL checked).
- [ ] Extracted numbers cross-checked; low confidence goes to review.
- [ ] Signatures are PAdES and applied last; redactions are real.
- [ ] Golden-file tests (text + image) for generated documents.

## Go deeper
- `pdf-generation.md`: open for invoices, receipts and reports: engine choice by constraint, Typst/WeasyPrint/ReportLab 5/Chromium recipes, fonts and digits, pagination and repeated headers, PDF/A-3 and Factur-X, golden tests.
- `parsing-ocr-docai.md`: open for extraction and OCR: library choice, Arabic extraction repair, tables, Tesseract/PaddleOCR/docTR tuning, cloud OCR, Docling and LLM extraction with validation, evaluation (CER).
- `forms-signatures-redaction.md`: open for AcroForm filling and flattening, XFA, PAdES signing and validation with pyHanko, incremental updates, true redaction, sanitizing active content.

## Sources
- https://typst.app/blog/2025/typst-0.14
- https://typst.app/docs/changelog/0.15.0/
- https://doc.courtbouillon.org/weasyprint/stable/changelog.html
- https://reportlab.substack.com/p/reportlab-440-arabic-accessible-tables
- https://github.com/tesseract-ocr/tesseract/releases
- https://pymupdf.readthedocs.io/en/latest/about.html
- https://pypi.org/pypi/pyhanko-cli/json
- https://github.com/advisories/GHSA-wgrm-67xf-hhpq ; https://github.com/wkhtmltopdf/wkhtmltopdf
- https://entreprendre.service-public.gouv.fr/actualites/A18953?lang=en
