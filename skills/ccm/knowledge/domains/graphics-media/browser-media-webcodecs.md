# Media in the browser: WebCodecs, Mediabunny, MediaRecorder, ffmpeg.wasm

> Read when: the user's device must decode, edit, encode or export media: client-side trimming/transcoding before upload, canvas or WebGL animation exported to MP4/WebM, screen/camera recording, thumbnail extraction, in-browser video editors, `VideoEncoder`/`VideoDecoder`/`AudioEncoder`, `VideoFrame`, `mediabunny`, `MediaRecorder`, `captureStream()`, `@ffmpeg/ffmpeg`, `OffscreenCanvas` workers. Server-side ffmpeg is `ffmpeg-recipes.md`; Remotion's browser renderer is in `remotion-video.md`; streaming/players in domain `video-streaming`; audio graphs in `audio-dsp`. Verified: 2026-12-19 (caniuse WebCodecs, MDN WebCodecs, Mediabunny site).

## Pick the tool
| Need | Use | Why not the others |
|---|---|---|
| Frame-exact export of canvas/WebGL animation, faster than real time | WebCodecs `VideoEncoder` + a muxer (Mediabunny `Output`, or `CanvasSource`) | MediaRecorder records in real time and drops frames under load |
| Trim/convert/resize a user's video before upload | Mediabunny `Conversion` (WebCodecs underneath, hardware accelerated) | ffmpeg.wasm is software-only (far slower than hardware WebCodecs) and tens of MB to download |
| Record camera/screen/mic live | `MediaRecorder` on a `MediaStream` | WebCodecs needs you to build the pipeline yourself |
| Read metadata, duration, rotation, codecs without decoding | Mediabunny `Input` with `ALL_FORMATS` | `<video>` element metadata is incomplete and async-fragile |
| Exotic codecs/filters (ProRes in, complex filtergraphs, subtitles burn-in) | Server ffmpeg, or ffmpeg.wasm for small files when no server is allowed | WebCodecs only covers codecs the browser/hardware has |
| Thumbnails/poster frames | Mediabunny sample sink or `VideoDecoder` at a keyframe, then `createImageBitmap` | Seeking a hidden `<video>` and `drawImage` is slow and unreliable on iOS |

Support (caniuse, 2026-12): WebCodecs in Chrome 94+, Firefox desktop 130+, Safari/iOS 26+ (partial 16.4-18.x); Firefox for Android has none. Always feature-detect (`'VideoEncoder' in globalThis`), check `isConfigSupported`, and keep a server fallback. WebCodecs is exposed in secure contexts and dedicated workers.

Mediabunny: MPL-2.0 (file-level copyleft: modifications to its files stay open; using it in closed-source apps is allowed), zero dependencies, tree-shakable (reading all formats ~30 kB gzipped; all features ~70 kB per its site); reads/writes MP4, WebM, WAV and more.

## WebCodecs rules that prevent crashes and leaks
1. **Close every `VideoFrame` and `AudioData`** (`frame.close()` in `finally`): frames hold GPU/decoder memory; unclosed frames stall the decoder and leak until the tab dies. A 1080p RGBA frame is about 8.3 MB.
2. **Respect backpressure:** check `encoder.encodeQueueSize` / `decoder.decodeQueueSize` and wait on the `dequeue` event when above a small limit (e.g. 2-10); pushing a whole video in a loop exhausts memory.
3. **Timestamps are microseconds** (`timestamp: Math.round(i * 1e6 / fps)`, `duration: Math.round(1e6 / fps)`); mixing ms and us gives 1000x speed-ups or stalls.
4. **Keyframes:** request them explicitly (`encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 })`) so the output is seekable and cuttable; the first frame must be a keyframe.
5. **Codec strings are exact:** `avc1.640028` (H.264 High 4.0), `avc1.42001f` (Baseline 3.1), `vp09.00.40.08`, `av01.0.08M.08`, `hev1/hvc1...`; probe with `VideoEncoder.isConfigSupported({...})` and fall back H.264 -> VP9 -> server. H.264 needs even width/height; set `avc: { format: 'avc' }` when muxing into MP4.
6. **`hardwareAcceleration`:** leave `no-preference`; `prefer-hardware` can fail config on machines without a GPU encoder, `prefer-software` is slow but predictable.
7. **`flush()` before finalizing** the muxer, then `close()` encoder/decoder; errors arrive asynchronously in the `error` callback, not as exceptions from `encode()`.
8. **Run in a worker:** pass an `OffscreenCanvas` (`transferControlToOffscreen()`) or `VideoFrame`s (transferable) to a dedicated worker; keep the main thread for UI and progress.
9. **Color and alpha:** most hardware H.264 encoders drop alpha; transparent exports need VP9 with alpha in WebM (check support) or a server step. Tag BT.709 like server exports (MODULE rule 5).

## Exporting an animation (canvas/WebGL) to MP4, deterministically
- Drive the animation by frame index, not by `requestAnimationFrame` time: `render(i / fps)`, then `new VideoFrame(canvas, { timestamp })`, encode, close. The export then runs as fast as the device can encode and never drops frames.
- WebGL canvases: create the context with `preserveDrawingBuffer: true` or capture right after drawing in the same task; otherwise frames can be blank.
- Audio: render the soundtrack with `OfflineAudioContext` to an `AudioBuffer`, encode with `AudioEncoder` (AAC where supported, Opus in WebM) or Mediabunny's `AudioBufferSource`; align both tracks from timestamp 0.
- Progress: report `encodedFrames / totalFrames`; allow cancel (close encoder, discard target).
- Big outputs: stream to disk with the File System Access API or a `StreamTarget` instead of holding the whole file in memory (`BufferTarget` is fine up to a few hundred MB on desktop, much less on phones).

## Client-side transcode before upload (save bandwidth and server CPU)
- Read with Mediabunny, decide by metadata: skip conversion if already H.264/AAC MP4 within size limits (just upload; remux at most).
- Typical phone upload target: long side 1080-1280 px, 30 fps, H.264 at 2-5 Mbit/s, AAC 128 kbit/s; respect rotation metadata.
- Keep the original when quality matters (pro users) and transcode server-side instead; client encoders vary by device and battery.
- Always re-validate on the server (`ffprobe`, size, duration, codec): a client can upload anything regardless of what your JS did (domain `security`).

## MediaRecorder specifics
- Choose the MIME by probing a list with `MediaRecorder.isTypeSupported(...)` (`video/mp4;codecs=avc1,mp4a`, `video/webm;codecs=vp9,opus`, `video/webm;codecs=vp8,opus`); support differs by browser and version, so never hard-code one string.
- Use `start(timeslice)` (e.g. 1000 ms) to get chunks progressively and survive tab crashes; the first chunk carries the container header, keep chunks in order.
- WebM from MediaRecorder often lacks duration and cues (not seekable until fixed): remux (Mediabunny or server) before treating it as a finished file.
- Recording a canvas: `canvas.captureStream(fps)` gives real-time, variable-rate frames; heavy scenes stutter in the output. For final exports use the WebCodecs path above.
- Screen capture: `getDisplayMedia` needs a user gesture; system audio capture is browser/OS dependent: feature-detect and tell the user.

## ffmpeg.wasm (when you truly need ffmpeg in the page)
- Costs: tens of MB of core to download (cache it), software encoding slower than native ffmpeg, memory capped by the wasm heap (large files fail).
- The multi-threaded core needs `SharedArrayBuffer`, which requires cross-origin isolation (`Cross-Origin-Opener-Policy: same-origin` + `Cross-Origin-Embedder-Policy: require-corp` or `credentialless`); that breaks third-party embeds without CORP headers. The single-threaded core avoids it.
- Licence: the build's codec set decides GPL vs LGPL obligations (x264 = GPL), same as server ffmpeg.
- Prefer it only for formats WebCodecs cannot handle or for filtergraphs you would otherwise reimplement.

## Images in the browser
- Decode with `createImageBitmap(blob, { imageOrientation: 'from-image' })` (honours EXIF rotation) in a worker; resize on an `OffscreenCanvas`, export with `convertToBlob({ type: 'image/webp', quality: 0.8 })`.
- `ImageDecoder` (part of WebCodecs) gives frame-by-frame access to animated GIF/WebP/AVIF.
- Canvas export strips EXIF (GPS included): good for privacy, but keep orientation applied before export.
- HEIC from iPhones: not decodable in most non-Safari browsers; convert server-side or ask the OS picker for JPEG (`accept="image/jpeg,image/png"` makes iOS convert on selection in many cases).

## Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Tab memory explodes during export | `VideoFrame.close()` missing | No backpressure on `encodeQueueSize` | Whole output in `BufferTarget` |
| Exported video plays too fast/slow | Timestamps in ms not us | Duration not set per frame | Frame rate mismatch with muxer track |
| `configure` throws / NotSupportedError | Codec string not supported | Odd width/height for H.264 | `prefer-hardware` without a hardware encoder |
| Blank frames from WebGL canvas | `preserveDrawingBuffer` false | Frame captured after compositing cleared it | Context lost |
| Output not seekable / no duration | No keyframes after the first | MediaRecorder WebM not remuxed | Muxer not finalized after `flush()` |
| Works in Chrome, fails in Safari/Firefox | Older Safari (< 26) partial support | Codec (HEVC/AV1) unavailable | Firefox Android has no WebCodecs |
| Audio out of sync | Audio started at a non-zero timestamp | Sample rate mismatch | Video frames dropped (MediaRecorder path) |

## Sources
- Can I use, WebCodecs API: https://caniuse.com/webcodecs (facts)
- MDN, WebCodecs API: https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API (facts)
- Mediabunny: https://mediabunny.dev/ (MPL-2.0; facts, API names)
