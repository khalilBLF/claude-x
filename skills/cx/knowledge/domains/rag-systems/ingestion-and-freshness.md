# Ingestion, chunking and freshness

> Read when: parsing PDFs/scans/HTML/Office files for RAG, extracting tables, OCR of Arabic documents, choosing a chunking strategy per document type, designing chunk metadata, or keeping an index in sync with changing and deleted documents. Verified: 2026-12-19 (PyPI: docling 2.159.1, pymupdf4llm 2.3, marker-pdf 2.2.1, unstructured 0.27.39).

## 1. Parser choice
| Input | First choice | Notes |
|---|---|---|
| Born-digital PDF, simple layout | `pymupdf4llm` (Markdown out, fast) | PyMuPDF is AGPL-3.0 or Artifex commercial: closed SaaS needs a licence decision |
| PDF with tables, multi-column, headings that matter | Docling (MIT) to a structured document, export Markdown/JSON with page numbers | heavier (layout models); run in a worker, cache outputs by file hash |
| PDF to Markdown with layout models | marker-pdf (code Apache-2.0) | check the licence of its model weights for commercial use |
| Mixed Office/HTML/email at volume | `unstructured` partitioners | element types (Title, NarrativeText, Table) drive chunking |
| HTML | strip nav/footers/cookie banners by DOM selectors per site; keep headings | readability-style extraction loses tables: check |
| Scans / photos | OCR engine with Arabic models; measure character error rate on 20 real pages | Arabic OCR quality varies a lot by font and print quality; diacritics often lost |

Golden rule: diff parser output against the PDF for 10 representative pages (side by side) before indexing anything. Typical silent failures: two-column text interleaved line by line, Arabic text extracted in visual (reversed) order, ligatures split, tables flattened, headers/footers repeated on every chunk, footnotes merged into body.

Arabic-specific checks: logical vs visual order (search a known phrase), presentation-form characters (normalize with NFKC only for the search copy), lam-alef ligature, tatweel, Eastern Arabic digits vs Western (normalize for search, keep original for display).

## 2. Chunking by document type
| Type | Unit | Size guide | Context to add |
|---|---|---|---|
| Manuals, docs sites | heading section | 200-800 tokens; split long sections at paragraph boundaries | title + heading path prefix |
| Laws, regulations, contracts | article / clause | one article (split only very long ones, keep article number on each part) | law name, version date, chapter |
| Quran | ayah (verse) | one ayah per chunk, optional window of neighbours for context | surah name + number, ayah number |
| Hadith | one hadith with its isnad/matn as the source gives it | whole hadith | collection, book/chapter, number as numbered by your edition, grading if given by the source |
| FAQ / support macros | one Q&A pair | as is | category |
| Tables | row groups with header repeated, or the table as Markdown if small | keep under ~800 tokens | table caption, units |
| Code | function/class | as is | file path, symbol name |
| Chat/email threads | message or reply window | 3-6 messages | subject, participants (if allowed) |

- Small-to-big: index small units for matching, keep `parent_id`; at answer time, fetch the parent section (bounded) for the model.
- Contextual prefixes (Anthropic's contextual retrieval: a short LLM-written note per chunk before embedding and BM25) are a measured win; cost is one cached LLM call per chunk at ingest. Basics in `ai-llm-apps/rag.md`.
- Overlap only helps when sentences straddle boundaries; with structure-aware splits keep it small (0-15%).
- Never let a chunk start mid-table-row or mid-sentence of a legal clause.

## 3. Metadata schema (minimum)
```text
chunk_id        deterministic: hash(doc_id, section_path, ordinal) or doc_id#ordinal
doc_id          stable id of the source document (not its filename)
source_uri      where a human can open it (URL, path, Drive id)
title, section_path, page / ayah / article / hadith_no
lang            ar | fr | en | ar-dz-latn ... (detected per chunk, not per document)
content_hash    sha256 of normalized chunk text
doc_version     source revision or updated_at of the document
tenant_id, acl  enforced in the query
embed_model, chunker_version, parser_version
text            original text for display and citation
search_text     normalized text for lexical index (optional)
```

## 4. Incremental sync and deletes
1. **Discover**: list source documents with `doc_id`, `updated_at`/etag/hash.
2. **Diff** against the index's manifest table (`doc_id`, `doc_hash`, `indexed_at`, `chunk_count`).
3. **Unchanged**: skip (no parse, no embed). This is the main cost saver.
4. **Changed**: parse + chunk + embed outside the DB transaction, then in one transaction delete all chunks of `doc_id` and insert the new set; update the manifest. Readers never see a half-updated document.
5. **Deleted at source**: tombstone in the manifest, delete chunks; a deletion request (privacy) must also purge caches, eval snapshots and backups per policy.
6. **Freshness SLA**: measure lag = now - source `updated_at` for the newest changes; alert when above SLA.
7. **Idempotent jobs**: re-running ingest on the same input yields the same index (deterministic ids + upsert).

Change of chunker, parser or embedding model = new index version, built in full:
```text
build index_v7 -> run eval gate vs index_v6 -> switch alias "current" -> keep v6 for rollback N days -> drop
```
Never write new-model vectors into the live index alongside old ones.

## 5. Ingest performance and cost
- Embed in batches (32-256 texts per call depending on length and provider limits); retry with backoff; checkpoint progress by `doc_id`.
- Cache parser output by file hash: parsing is usually more expensive than embedding for PDFs with layout models.
- Throttle by tokens/minute of the embedding provider; local models: GPU batch size tuned to memory.
- Arabic text often tokenizes into more tokens than English: size chunks in tokens of the embedding model, not characters.

## 6. Symptom -> first three checks
| Symptom | Check first |
|---|---|
| Phrase visible in PDF not found | parser output for that page; reading order; ligature/presentation forms |
| Chunks full of headers/footers | repeated-line removal per document; page furniture filter |
| Same passage retrieved 3 times | duplicates from re-ingest (ids), mirrored documents (dedup by `content_hash`), overlap too large |
| Old version of a policy cited | manifest diff missed the change (hash of wrong field), delete step skipped, no `doc_version` filter |
| Table questions wrong | table flattened; route numeric questions to a structured store |

## Sources
- Docling on PyPI (MIT) - https://pypi.org/project/docling/
- PyMuPDF licence (AGPL-3.0 or commercial) - https://pypi.org/project/PyMuPDF/
- Contextual Retrieval (Anthropic) - https://www.anthropic.com/engineering/contextual-retrieval
- Tanzil Quran text licence (verbatim only) - https://tanzil.net/docs/text_license
