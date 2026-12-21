# Parsing PDFs, OCR and document AI

> Read when: extracting text, tables or fields from PDFs or scans (invoices, IDs, bank statements, contracts, forms), choosing an OCR engine for Arabic/French/English, repairing garbled Arabic extraction, building an LLM or Docling extraction pipeline, or measuring OCR quality. Verified: 2026-12-19 (OCRmyPDF 17.15.1 CLI source; Tesseract releases page, 5.5.4 latest; PyPI metadata: pdfplumber 0.11.11, pypdf 7.4.2, PyMuPDF 2.3 AGPL, Docling 2.159 MIT, PaddleOCR 3.8.0 and python-doctr 1.2.0 Apache-2.0, camelot-py 2.3.0 MIT, pdfminer.six 20260107 MIT; PyMuPDF about page).

## 1. The extraction ladder
Climb only as far as the page needs, per page:
1. **Text layer** (born-digital): pypdf / pdfplumber / PyMuPDF. Milliseconds per page, exact characters.
2. **Layout model** over the text layer (reading order, headings, tables, multi-column): Docling, Marker, pdfplumber geometry rules.
3. **OCR** for pages without a usable text layer: OCRmyPDF + Tesseract, PaddleOCR, docTR, or a cloud OCR.
4. **Model-based structuring** (LLM/VLM) on top of 1-3 to map text to fields, always followed by validation.
Signals that a page needs OCR: under ~20 extracted characters, `pdffonts` empty, text that is mostly U+FFFD or Latin garbage where Arabic is visible (missing ToUnicode map).

## 2. Libraries for the text layer
| Library | License | Use it for | Notes |
|---|---|---|---|
| pypdf 7 | BSD-3 | text, metadata, forms, merge/split, encryption | `page.extract_text(extraction_mode="layout")` keeps columns roughly aligned |
| pdfplumber 0.11 | MIT | characters with coordinates, words, lines, tables, cropping | built on pdfminer.six; `page.crop(bbox)` to read a region; `page.to_image().debug_tablefinder()` to see table detection |
| pdfminer.six | MIT | low-level layout analysis | `LAParams` tuning for columns |
| PyMuPDF 2.x | AGPL-3.0 or commercial | fastest extraction (its own benchmark: 7,031 pages in about 8 s vs minutes for pure-Python), rendering, redaction | AGPL applies to network services; buy a license or keep it out of SaaS |
| pdf.js 6 | Apache-2.0 | browser-side text and rendering | `getTextContent()`; keep >= 4.2.67 and `isEvalSupported: false` |
| camelot 2.3 | MIT | tables: lattice (ruled) and stream (whitespace) | try both, keep the one whose sums check out |

## 3. Repairing Arabic extraction
| Symptom in extracted text | Cause | Repair |
|---|---|---|
| Letters look right but search fails; code points in U+FB50-FDFF / U+FE70-FEFF | Generator wrote presentation forms (pre-shaped text) | `unicodedata.normalize("NFKC", s)` |
| Words or whole lines in reverse order | Visual-order PDF (made by a reshaper + bidi pipeline) | Detect: score both orders against a frequency word list; reverse runs per line for pages that score better reversed |
| Lam-alef appears as one odd character | Ligature glyph mapped to a single code point | NFKC decomposes U+FEFB-FEFC style ligatures |
| Random Latin letters, `(cid:123)` | Missing or broken ToUnicode CMap | OCR that page; text layer is unusable |
| Digits as ٠١٢ or ۰۱۲ | Arabic-Indic or Eastern Arabic-Indic digits | Map U+0660-0669 and U+06F0-06F9 to ASCII before parsing numbers |
| Tatweel and diacritics break matching | Stylistic kashida, tashkeel | Strip for search keys only (see `../arabic-rtl-i18n/text-search-input.md`), keep originals for display |
Always keep the raw extraction alongside the normalized one, and test with a known string from each document type.

## 4. OCR engines
**Tesseract 5.5 (Apache-2.0).** LSTM engine (`--oem 1`). For Arabic install `ara` from `tessdata_best` (more accurate, slower) rather than `tessdata_fast`; combine `-l ara+fra+eng` only with languages actually present (each extra language costs speed and some accuracy). Page segmentation: `--psm 6` for a uniform block, `--psm 4` for a single column of mixed sizes, `--psm 11/12` for sparse text like receipts. Feed 300 DPI grayscale; deskew and crop borders; heavy binarization can hurt the LSTM on clean scans, so compare with and without. Weak on Arabic handwriting and low-resolution phone photos.

**OCRmyPDF 17 (MPL-2.0).** Adds an invisible text layer and keeps the images. Modes: `--mode skip` (pages with text untouched; same as `--skip-text`), `redo` (replace old OCR layers), `force` (rasterize everything), `strip` (remove invisible OCR text). `--output-type auto` (default) gives best-effort PDF/A; `pdfa` means PDF/A-2b and may need Ghostscript; `pdf` minimizes changes. `--sidecar out.txt` writes plain text; `--jobs N` parallelizes; `--rotate-pages --deskew` fix phone scans.

**tesseract.js 7.** Same models in the browser or Node; run in a worker, cache the traineddata, and keep images small (resize to ~300 DPI equivalent, not full camera resolution).

**PaddleOCR 3.8 (Apache-2.0).** Detection + recognition pipelines with multilingual models (Arabic via `lang="ar"`, check the model list of your version), plus document structure pipelines for layout and tables. GPU makes it fast; CPU is usable for moderate volume. Strong on photos, rotated text and dense layouts.

**docTR 1.2 (Apache-2.0).** PyTorch detection/recognition models with word-level geometry; check that the recognition model's vocabulary covers Arabic before choosing it for Arabic text.

**Cloud OCR / document AI** (Google Document AI, Azure AI Document Intelligence, AWS Textract). Best for handwriting, forms and tables at volume; language support differs per feature, so check Arabic for the exact model (printed vs handwritten, layout vs prebuilt invoice) before committing. Needs a processing agreement and region choice for personal data.

**VLM/LLM OCR.** Reads messy layouts well but can produce fluent text that is not on the page. Use it to structure OCR output or as a second opinion, never as the only source for numbers, IDs or names.

**Small document VLMs (2025-2026).** PaddleOCR-VL (0.9B core, Apache-2.0, 109 languages including Arabic; text, tables, formulas, charts; a newer 1.6 exists) runs page-level parsing through PaddleOCR 3.x (`pip install "paddleocr[doc-parser]"`, `paddleocr doc_parser` or the `PaddleOCRVL` API) and can sit behind a vLLM server for throughput. It reports state-of-the-art OmniDocBench results; those are English/Chinese-heavy, so rerun your Arabic CER set before replacing Tesseract. The VLM rules above hold: numbers and names cross-checked, a confidence or disagreement with the text layer goes to review.

## 5. Tables
- Ruled tables: lattice detection (camelot lattice, pdfplumber `vertical_strategy="lines"`). Whitespace tables: stream / `"text"` strategies with tuned tolerances.
- Multi-page tables: detect the repeated header, drop it on continuation pages, join rows.
- Merged and wrapped cells: a row whose amount cell is empty is usually a wrapped description; merge it into the row above.
- Validate every table: column count stable, amounts parse, row sum equals the stated total. A failed sum is the cheapest extraction-bug detector you have.

## 6. Field extraction pipeline (invoices, statements, IDs)
1. Classify the document type (rules on keywords first; a model when types are many).
2. Extract with the cheapest reliable method: anchors and regions (`page.crop` near a label like "Total TTC" / "المجموع"), templates per frequent issuer, then a model.
3. With an LLM: give page text with page numbers (and boxes if available), demand JSON that matches a schema (Pydantic/Zod), each field with the quoted source text and page. Reject fields whose quote is not in the page text.
4. Validate: arithmetic, date ranges, ID checksums, currency codes, tax-rate whitelist.
5. Route: all checks pass and confidence high -> auto; else human review queue showing the page image with highlighted boxes.
6. Store provenance: file SHA-256, engine and model versions, page, bbox, raw text, normalized value, reviewer.
Documents are untrusted input: text inside a PDF can carry instructions to the model. The extraction model gets no tools and its output is only data (see `../ai-llm-apps/MODULE.md`).

## 7. Measuring quality
- Build a labelled set of 50-200 real pages stratified by source (scanner, phone photo, fax, born-digital) and script.
- Metrics: CER (edit distance / reference characters) and WER for text; exact-match rate per field for extraction; table cell accuracy. `jiwer` computes CER/WER.
- Report per stratum: an engine that wins on clean scans can lose on phone photos.
- Re-run on every engine, model or preprocessing change; a CER regression blocks the change.
- Speed: pages per minute per core/GPU and cost per 1,000 pages for cloud APIs, measured on the same set.

## 8. Symptom -> first three checks
| Symptom | Check |
|---|---|
| Empty text from a PDF that shows text | scanned page (`pdffonts`); text drawn as vector paths; text in an annotation or form field |
| OCR returns Latin junk for Arabic | language pack (`tesseract --list-langs`); DPI below 200; page rotated 90/180 degrees |
| Columns interleaved line by line | two-column layout read by y-coordinate; use layout mode, crop columns, or a layout model |
| Numbers off by a digit | OCR confusions (5/6/8, 1/7); thousands separator conventions (1.234,56 vs 1,234.56); check against sums |
| Extraction slow at scale | OCR on born-digital pages; Python per-character loops; no per-page parallelism; no cache by file hash |
| Same file gives different results | engine version drift; non-pinned models; nondeterministic GPU kernels; record versions with every result |

## Sources
- PaddleOCR-VL model card: https://huggingface.co/paddlepaddle/paddleocr-vl
- Tesseract releases: https://github.com/tesseract-ocr/tesseract/releases (facts)
- PyMuPDF about and license: https://pymupdf.readthedocs.io/en/latest/about.html (facts)
