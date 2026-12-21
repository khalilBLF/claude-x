# File uploads from forms

> Read when: a form accepts files (avatars, documents, receipts, product photos, CSV imports), uploads fail with 413 or time out, you choose between uploading through the app server or straight to object storage, or you must check file types, sizes, malware or image metadata. Verified: 2026-12-21.

## Pick the path
| Files | Path | Why |
|---|---|---|
| Small (< about 1 MB), rare, must be processed at once | through the form action/route (multipart) | simplest; fits Next Server Actions' default 1 MB body limit |
| Anything larger, many files, mobile users | presigned direct upload to S3/R2/GCS/Azure, then a "finalise" call | app servers and serverless functions stay out of the byte path; no body limits or timeouts |
| Very large (video, archives), flaky networks | resumable (tus protocol, S3 multipart with presigned parts) | resume after network loss; parallel parts |
Next.js: raise `experimental.serverActions.bodySizeLimit` only for modest sizes; the limit counts the raw multipart body, so leave 10-20 KB of headroom (Next docs).

## Presigned direct upload, safely
1. Client asks `POST /uploads` with `{ filename, size, type, purpose }`.
2. Server authorises the purpose (who may attach to what), checks declared size and type against an allowlist, creates an `uploads` row (`pending`, owner, purpose, expected size), and returns a presigned URL/POST policy for a random key (`u/<uuid>`) with: short expiry (minutes), exact or bounded content length (S3 POST policy `content-length-range`), fixed `Content-Type`, private ACL.
3. Client uploads with progress (`XMLHttpRequest.upload.onprogress` or `fetch` streams), shows cancel and retry.
4. Client calls `POST /uploads/:id/complete`. Server `HEAD`s the object (size), reads the first bytes to sniff the real type (magic numbers), runs malware scanning where files are shared, re-encodes images, then marks `ready` and links it to the record. Until then nothing references the object.
5. A sweeper deletes `pending` uploads older than a day and objects without a row.

## Validate content, not names
- Extension and `File.type`/`Content-Type` come from the client: use them for UX only. Server-side, sniff magic bytes (`file-type` npm, libmagic, `python-magic`), then compare with the allowlist for that purpose.
- SVG is a document with scripts: reject for avatars or sanitise and serve as an image from a separate cookieless origin; never inline user SVG in your app's origin.
- HTML, XML, PDF with JavaScript, and Office files with macros: serve with `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, and a strict CSP or from a separate domain.
- Images: decode with size limits (pixel count, not just bytes, to stop decompression bombs; see `../graphics-media/MODULE.md`), auto-orient, strip EXIF (GPS), re-encode to WebP/AVIF/JPEG at bounded dimensions.
- Archives: cap entry count, total uncompressed size and path names (zip slip) before extracting.
- CSV imports: parse with a streaming parser, cap rows, guard against formula injection on export (`=`, `+`, `-`, `@` prefixes) and validate each row with the same schema as the form, reporting row/column errors.

## Filenames and storage
- Never use the client filename in a filesystem path or object key; store it as metadata (sanitised, length-capped) for display and `Content-Disposition` (`filename*=` UTF-8 encoding so Arabic names survive).
- Keys are random, not guessable or sequential; private by default; reads go through short-lived signed URLs after an authorisation check.
- One bucket prefix per purpose so lifecycle rules (delete after N days) and access policies stay simple.

## UX and accessibility
- Native `<input type="file" accept="image/png,image/jpeg" multiple>` inside a `<label>`; a drop zone is an enhancement around it, never a replacement (keyboard and screen readers use the input).
- Show limits before selection ("PNG or JPG, up to 5 MB"), validate size and type on selection, and explain rejections per file.
- Progress: `<progress>` with a text percentage; announce completion and errors through the polite live region; keep the form usable while uploads run, and block final submit until required uploads are `ready`.
- Phones: `accept="image/*"` with `capture="environment"` opens the camera for receipts and documents; compress client-side (canvas or `createImageBitmap`) before uploading on slow networks, the server still re-encodes.
- Previews: `URL.createObjectURL(file)` and revoke it on removal/unmount.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| 413 or "Body exceeded" | body limit at proxy (nginx `client_max_body_size`), platform or framework | direct upload; align limits per layer |
| Upload works on Wi-Fi, fails on mobile | single long request times out | presigned upload, multipart/resumable, retries |
| Stored XSS via avatar | SVG/HTML accepted by extension | magic-byte allowlist, re-encode, separate origin |
| Orphan objects grow the bill | uploads never finalised | pending rows + lifecycle rule + sweeper |
| Photos rotated or leak location | EXIF orientation ignored, metadata kept | auto-orient and strip on re-encode |
| Arabic filenames garbled on download | plain `filename=` header | `filename*=UTF-8''…` encoding |

## Sources
- https://nextjs.org/docs/app/api-reference/config/next-config-js/serverActions
- https://react.dev/reference/react-dom/components/form
- https://www.w3.org/WAI/standards-guidelines/wcag/new-in-22/
