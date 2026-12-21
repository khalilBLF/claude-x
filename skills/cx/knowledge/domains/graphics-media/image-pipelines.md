# Image pipelines: sharp, Pillow, OpenCV and libvips

> Read when: building or fixing upload processing, thumbnails, responsive image variants, format conversion (AVIF/WebP/JPEG/PNG/JPEG XL), colour profiles (Display P3, CMYK), EXIF orientation and GPS stripping, transparency, animated images, or code using `sharp`, Pillow, OpenCV or pyvips that is slow, eats memory or shifts colours. Verified: 2026-12-21 (sharp 0.35.0 changelog re-read; earlier: sharp 0.35 docs, Pillow 13.0 docs).

## 1. One pipeline order, everywhere
1. Validate: read header dimensions first and reject before decoding (pixel limit, max side, allowed formats by magic bytes, not by extension).
2. Decode with limits (sharp `limitInputPixels`, Pillow `Image.MAX_IMAGE_PIXELS`), sequential access for single-pass work.
3. Orient: apply EXIF orientation (sharp `autoOrient: true` in the constructor or `.autoOrient()`; Pillow `ImageOps.exif_transpose`), then drop the tag so viewers do not rotate twice.
4. Colour: convert to the delivery space (sRGB for the web unless you deliberately serve P3), then work in that space.
5. Resize once, from the original, to each target; never chain resizes (thumbnail of the medium of the large).
6. Alpha: flatten onto a chosen background before any format without alpha (JPEG).
7. Encode per format with explicit settings; strip metadata except what you mean to keep (copyright, ICC).
8. Store under a content hash; serve with long cache lifetimes; regenerate variants from originals when settings change.

## 2. sharp defaults that surprise people
| Setting | Default | Consequence |
|---|---|---|
| Output colour and metadata | converts to sRGB and strips all metadata (EXIF, ICC, XMP, IPTC) | P3 photos are converted correctly; GPS is gone. `keepMetadata()` keeps everything (including GPS); `keepIccProfile()` keeps the input profile; `withIccProfile('p3')` converts and attaches |
| `autoOrient` (constructor) | `false` | phone photos come out sideways unless set |
| `failOn` | `'warning'` | aborts on invalid pixel data; keep it for untrusted input instead of loosening to `'none'` |
| `limitInputPixels` | 268,402,689 (about 16384 x 16384) | lower it for uploads (e.g. 40e6); `unlimited: false` keeps the JPEG/PNG/SVG/HEIF memory guards |
| `resize` | `fit: 'cover'`, `position: 'centre'`, `kernel: 'lanczos3'`, `withoutEnlargement: false` | crops by default and upscales small images: set `fit` and `withoutEnlargement: true` deliberately |
| `fastShrinkOnLoad` | `true` | JPEG/WebP decode at reduced size: big speed-up, slight moire risk on fine patterns; set `false` for product photos with textiles |
| `jpeg()` | quality 80, 4:2:0, `mozjpeg: false` | `mozjpeg: true` gives smaller files at the same quality for a slower encode |
| `webp()` | quality 80, effort 4 | `smartSubsample: true` keeps red/blue edges crisp |
| `avif()` | quality 50, effort 4, `chromaSubsampling: '4:4:4'`, 8-bit | for photos `chromaSubsampling: '4:2:0'` cuts size noticeably; effort above 4 costs a lot of CPU for small gains |
| `png()` | compressionLevel 6, `palette: false` | `palette: true` (or `quality`/`colours`) for flat graphics: often 3-5x smaller |
| `jxl()` | distance 1.0, effort 7 | serve only where JPEG XL is supported, always with a fallback |
| `animated` | `false` (first frame only) | `animated: true` (all pages) for GIF/WebP; animated output is large: consider MP4/WebM |
| `limitInputChannels` (0.35+) | 5 | images with more channels are rejected; raise it only for known multispectral/TIFF sources |

sharp 0.35 upgrade traps (changelog): Node >= 20.9; bundled libvips 8.18.3; the install script is gone, so a platform without prebuilt binaries needs the WebAssembly package or a manual source build (check Alpine/musl and ARM CI images first); lossy AVIF is now tuned with SSIMULACRA2-based `iq`, so re-check quality/size targets after upgrading; `format.jp2k` -> `format.jp2`; `failOnError` removed (use `failOn`).

Concurrency: libvips threads per image times concurrent requests can exceed the container's CPUs; cap `sharp.concurrency()` and the request queue together, and measure RSS under load (memory allocator fragmentation shows up as slow growth; jemalloc-based Node images or limiting concurrency both help).

## 3. Pillow traps
- Decompression bombs: a `DecompressionBombWarning` above `Image.MAX_IMAGE_PIXELS` (about 89.5 MP by default) and a `DecompressionBombError` above twice that. Turn the warning into an error for uploads (`warnings.simplefilter('error', Image.DecompressionBombWarning)`); never set the limit to `None` on servers.
- Colour profiles are not converted for you. `im.info.get('icc_profile')` holds the profile; JPEG `save` without `icc_profile=` writes no profile, so a P3 or Adobe RGB photo then displays as sRGB (dull or oversaturated). Either pass the profile through or convert with `ImageCms.profileToProfile(im, src, srgb, outputMode='RGB')`.
- Modes: `RGBA` cannot be saved as JPEG (raises); `im.convert('RGB')` discards alpha and exposes whatever colour the transparent pixels stored (often black). Composite onto a background: `bg = Image.new('RGB', im.size, 'white'); bg.paste(im, mask=im.getchannel('A'))`. Palette (`P`) images with transparency need `convert('RGBA')` first. CMYK JPEGs need an ICC-based conversion, not a bare `convert('RGB')`.
- Defaults: JPEG quality 75 (scale tops out at 95; above that wastes bytes), WebP quality 80 and method 4, AVIF quality 75, speed 6, 4:2:0.
- Speed: `Image.thumbnail` reduces size in place and keeps aspect ratio; for JPEG, `im.draft('RGB', (w, h))` before loading decodes at a lower scale (JPEG/MPO only). `Image.open` is lazy: errors and bombs appear at `load()`, so wrap the whole decode, not just `open`.
- Large images or many variants: pyvips streams and uses a fraction of Pillow's memory.

## 4. OpenCV traps
- Channel order is BGR (and BGRA). Passing `cv2.imread(...)` to Pillow, Matplotlib or a model trained on RGB swaps red and blue: `cv2.cvtColor(img, cv2.COLOR_BGR2RGB)`.
- `cv2.imread` returns `None` on failure (missing file, unsupported format, non-ASCII path on some platforms) instead of raising: check it, or decode bytes with `cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)`.
- `cv2.imread` applies EXIF orientation by default (unless `IMREAD_IGNORE_ORIENTATION`), while Pillow's `Image.open` does not: a pipeline mixing both rotates some images twice or never. Test with a rotated phone photo.
- Arithmetic: `cv2.add(a, b)` saturates at 255; `a + b` on `uint8` NumPy arrays wraps around (250 + 10 = 4). Do maths in `float32` or `int16`, then `np.clip` and cast back.
- Resizing: `cv2.resize` takes `(width, height)` while arrays are `(height, width)`; use `INTER_AREA` for downscaling, `INTER_CUBIC`/`INTER_LANCZOS4` for upscaling. Default `INTER_LINEAR` aliases badly on large reductions.
- Servers: install `opencv-python-headless` (no GUI libraries).

## 5. Format choice
| Content | First choice | Fallback | Notes |
|---|---|---|---|
| Photos | AVIF (4:2:0) | WebP, then JPEG (mozjpeg) | AVIF encodes slowly: generate offline or on first request with a cache |
| Screenshots, UI, diagrams, text | lossless WebP or palette PNG | PNG | lossy formats smear text; SVG when the source is vector |
| Transparency | WebP or AVIF with alpha | PNG | JPEG has none |
| Animation | MP4/WebM `<video autoplay muted loop playsinline>` | animated WebP | GIF is many times larger and limited to 256 colours per frame |
| Archival masters | original file, untouched | lossless JPEG XL or PNG | keep originals: re-encoding lossy files compounds artefacts |

Serve with `<picture>` (AVIF, WebP sources, JPEG `<img>`) and `srcset`/`sizes`; or content negotiation on `Accept` with `Vary: Accept` on the response so caches keep the variants apart.

## 6. Responsive variants and thumbnails
- Widths: pick from the layout, not a habit; 4-6 widths (e.g. 320, 640, 960, 1280, 1920, 2560) cover DPR 1-2 for most layouts. Cap at the original width.
- Crops: `fit: 'cover'` with `position: 'attention'` or `'entropy'` (sharp) for automatic subject-aware crops; let editors override with a stored focal point.
- Placeholders: a 16-32 px wide blurred WebP inlined as data URI, or the dominant colour; store dimensions so the page reserves space (no layout shift).
- Upscaling is a product decision: `withoutEnlargement: true` by default.

## 7. Security checklist for uploads
- Allowlist formats by content; refuse SVG uploads or sanitize/rasterize them (script, external references); refuse PDF/PS unless needed (they invoke interpreters such as Ghostscript in some stacks).
- Pixel and file-size caps before decode; time limits per job; process in a separate worker or container with no network.
- Strip EXIF GPS and serial numbers unless the user opted to share; never echo metadata back without review.
- Keep libvips, libheif, libavif, libwebp and Pillow patched: image decoders are a recurring CVE source.

## 8. Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Colours dull/shifted after processing (Pillow) | ICC profile dropped without conversion | pass `icc_profile=` or convert to sRGB with ImageCms |
| Red and blue swapped | OpenCV BGR passed to an RGB consumer | `cvtColor(..., COLOR_BGR2RGB)` |
| Phone photos sideways or rotated twice | orientation not applied, or applied without clearing the tag | `autoOrient` / `exif_transpose`, strip orientation |
| Black background where transparency was | `convert('RGB')` or JPEG output of RGBA | flatten onto an explicit background |
| AVIF files larger than WebP | sharp default 4:4:4 chroma | `chromaSubsampling: '4:2:0'` for photos |
| Container OOM under load | unbounded concurrency x libvips threads | cap concurrency, queue jobs, lower pixel limits |
| Server hangs on one upload | decompression bomb or huge SVG | header checks, pixel limits, timeouts, worker isolation |
| `uint8` maths produces speckles | wraparound in NumPy | compute in wider dtype, clip, cast |
| Only first frame of a GIF kept | `animated`/`pages` default | `animated: true`, or convert to video |

## Sources
- sharp output options and metadata defaults: https://sharp.pixelplumbing.com/api-output
- sharp constructor options (`failOn`, `limitInputPixels`, `autoOrient`, `animated`): https://sharp.pixelplumbing.com/api-constructor
- sharp resize defaults (`fit`, `kernel`, `fastShrinkOnLoad`): https://sharp.pixelplumbing.com/api-resize
- Pillow Image reference (decompression bomb rules, `draft`): https://pillow.readthedocs.io/en/stable/reference/Image.html
- Pillow file formats (JPEG/WebP/AVIF save options and defaults): https://pillow.readthedocs.io/en/stable/handbook/image-file-formats.html
