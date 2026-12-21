# PDF forms, digital signatures, redaction and sanitizing

> Read when: filling or flattening PDF forms (AcroForm, government or bank templates), dealing with XFA, adding or validating digital signatures (PAdES, timestamps, long-term validation), stamping or editing signed files, redacting personal data, or cleaning user-uploaded PDFs before sharing them. Verified: 2026-12-19 (pypdf 7.4.2 and pyHanko 0.38.2 wheel sources; pyhanko-cli 0.6.0 on PyPI; PyMuPDF about page).

## 1. Forms (AcroForm)
- List fields first: `PdfReader(path).get_fields()` (pypdf) gives names, types and current values; names are hierarchical (`client.name`), and radio/checkbox values are export names like `/Yes` or `/1`, not `true`.
- Fill with pypdf 7: `w = PdfWriter(clone_from=reader)`, then `w.update_page_form_field_values(page_or_None, {"name": "..."}, auto_regenerate=True, flatten=False)`. `flatten=True` burns values into page content for a final copy. `w.set_need_appearances_writer(True)` asks viewers to rebuild appearances when you cannot generate them.
- Appearance streams decide what people see: a field value without an appearance shows blank in some viewers and prints blank. Arabic values need a field font that has Arabic glyphs; many templates embed only a Latin subset, so Arabic renders as boxes. Fix by setting the field's default appearance (`/DA`) to an embedded Arabic font, or draw the text with a shaping engine onto a flattened copy.
- Comb fields, max length and formats (`/AA` JavaScript formatting) are not enforced by libraries: validate values yourself (dates, digits only, length).
- Flatten the copy you send or archive; keep the fillable original separately.
- XFA (dynamic) forms are deprecated in PDF 2.0 and unsupported by most libraries and browsers. If a template is XFA-only, ask for an AcroForm version or rebuild the form; do not try to hand-edit the XML packet.
- Government and bank forms often require the person to sign or certify statements: the product fills, the human signs.

## 2. Digital signatures (PAdES) with pyHanko
Concepts that change decisions:
- A PDF signature covers byte ranges of the file at signing time. Later changes must be appended as incremental updates (pyHanko `IncrementalPdfFileWriter`); any full rewrite (pypdf `write`, qpdf linearize, an optimizer, Ghostscript) breaks every existing signature.
- pyHanko's default subfilter is `adbe.pkcs7.detached`, not PAdES. Set `subfilter=SigSeedSubFilter.PADES` in `PdfSignatureMetadata` when you need PAdES (EU eIDAS baseline profiles).
- Long-term validation: `embed_validation_info=True` (needs a validation context) stores OCSP/CRL data in the document security store; `use_pades_lta=True` adds a document timestamp chain (B-LTA) so the signature stays verifiable after the certificate expires. Add a trusted timestamp (RFC 3161 TSA) at signing for B-T at least.
- Certification (author) signatures with DocMDP permissions decide what later changes are allowed (none, form filling, annotations). Approval signatures are for signers. The first signature of a contract template is often a certification signature.
- Keys: use a hardware token, HSM or cloud KMS via PKCS#11 (`pyhanko[pkcs11]`) for production; a `.p12` file on the app server is the weakest acceptable option and must be encrypted and access-controlled.
- Visible signature appearance is cosmetic. Validation status comes from the cryptography, not the stamp image.
- Validate on receipt: integrity (byte range intact), certificate chain to a trust anchor you configure, revocation at signing time, modifications after signing (pyHanko reports the diff policy result). The CLI lives in the separate `pyhanko-cli` package since the library split.
- Qualified electronic signatures (QES) under eIDAS or a national law need a qualified device or remote signing service; legal effect depends on jurisdiction: state facts and send legal questions to counsel.

Minimal signing flow (Python, pyHanko 0.38 API names):
```python
from pyhanko.sign import signers
from pyhanko.sign.fields import SigSeedSubFilter
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
signer = signers.SimpleSigner.load_pkcs12("signer.p12", passphrase=p12_pass)  # prefer PKCS#11/KMS in prod
meta = signers.PdfSignatureMetadata(field_name="Signature1", subfilter=SigSeedSubFilter.PADES)
with open("contract.pdf", "rb") as inf, open("contract.signed.pdf", "wb") as outf:
    signers.sign_pdf(IncrementalPdfFileWriter(inf), meta, signer=signer, output=outf)
```
Add a `timestamper` (RFC 3161 TSA client) for B-T and a validation context with `embed_validation_info=True` for B-LT.

## 3. Ordering rules for signed workflows
1. Generate the final content (including fields, page numbers, attachments, PDF/A conversion).
2. Optimize/compress/convert to PDF/A before the first signature; never after.
3. Certify (optional), then approval signatures in order, each as an incremental update.
4. Stamps after signing (received stamps, page numbers) only as incremental annotations allowed by the DocMDP level, or they invalidate signatures.
5. Archive the signed bytes exactly as received; store the SHA-256.

## 4. Redaction that actually removes data
- Drawing a black rectangle or setting text to white leaves the characters in the content stream: copy-paste, search and text extraction recover them.
- PyMuPDF (AGPL/commercial): `page.add_redact_annot(rect, fill=(0, 0, 0))` for each area, then `page.apply_redactions()` removes text, image pixels and vector content under the boxes; then save to a new file (and with garbage collection options so unused objects are dropped).
- Without PyMuPDF: rasterize the affected pages (pdftoppm at 200-300 DPI), paint the boxes on the image, rebuild the page from the image, and OCR it again if searchability matters.
- Also remove: metadata (author, title, XMP), document outline entries, annotations and comments, form field values, embedded files, previous incremental revisions (a file can contain older unredacted versions; rewrite fully after redaction).
- Prove it: extract text from the result and search for every redacted term (names, ID numbers, IBAN). Automated test per redaction job.
- Find what to redact with rules (regex for IDs, IBAN, phone numbers) plus NER for names, then human review for legal disclosures.

## 5. Sanitizing user-uploaded PDFs
- Active content: JavaScript (`/JS`, `/JavaScript`), `/OpenAction`, `/Launch`, `/EmbeddedFiles`, `/RichMedia`, XFA. Strip with a rewrite (qpdf/pikepdf removing those keys) or "flatten by re-render" (rasterize then rebuild) for the highest assurance.
- Parse in an isolated worker with CPU time, memory and page limits; malformed cross-reference tables and huge object streams are common denial-of-service inputs.
- Serve uploads from a separate domain or with `Content-Disposition: attachment` and `Content-Security-Policy: sandbox` so a PDF opened inline cannot act on your app's origin.
- Encrypted PDFs: decide policy (reject, or ask for the password); never brute force.
- Keep the original upload quarantined and the sanitized copy for display, both hashed.

## 6. Symptom -> first three checks
| Symptom | Check |
|---|---|
| Filled values invisible or only visible when clicked | missing appearance streams; `NeedAppearances`; field font lacks glyphs |
| Arabic in form fields shows boxes | field `/DA` font subset without Arabic; flatten with a shaping engine instead |
| "Signature invalid: document modified" | full rewrite after signing; optimizer/PDF-A conversion after signing; stamp not incremental |
| Signature valid today, "unknown" next year | no timestamp; no embedded revocation data; certificate expired without B-LTA |
| Redacted names still found by search | box overlay instead of redaction; older revision still in file; text in annotations or metadata |
| Upload crashes the worker | no resource limits; malformed xref; recursion in object graph |

## Sources
- PyMuPDF about and license: https://pymupdf.readthedocs.io/en/latest/about.html (facts)
- Typst 0.15.0 changelog (PDF standards targeting): https://typst.app/docs/changelog/0.15.0/ (facts)
