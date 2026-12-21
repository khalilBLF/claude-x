# Graphics, rendering and media

> Load when: code draws, renders or processes images, video or audio: `remotion`/`@remotion/*`, `sharp`, Pillow, `opencv-python`, `mediabunny`, WebCodecs, `*.glsl`/`*.wgsl`, `ffmpeg`/`ffprobe` calls, `*.ass`/`*.srt`, `lottie-web`; tasks on shorts, captions, subtitles, loudness, transcoding, 9:16 crops, canvas, SVG generation, shaders, color, Arabic text in video. Skip when: interactive 3D scenes (`web-3d-webgpu`), UI motion (`web-animation`), HLS/DASH and players (`video-streaming`), game engines (`game-dev`), `<img>` delivery (`performance`). Pairs with: `arabic-rtl-i18n`, `speech-voice`, `pdf-documents-ocr`. Verified: 2026-12-21.

## Inspect first
1. `package.json`: `@remotion/*` at one exact version (`npx remotion versions`); `sharp` vs `node -v`; Python `pillow`, `opencv-python(-headless)`.
2. Remotion: `src/Root.tsx` (ids, fps, size, `calculateMetadata`), `remotion.config.ts`, `public/`, captions JSON.
3. ffmpeg build: `ffmpeg -hide_banner -version`, `-filters | grep -E 'subtitles|loudnorm|whisper'`, `-encoders | grep -E 'nvenc|qsv|videotoolbox|libx264'`; Remotion's own: `npx remotion ffmpeg -version`.
4. Each input: `ffprobe -v error -show_format -show_streams -of json in.mp4` (codec, `pix_fmt`, color tags, VFR if `r_frame_rate` != `avg_frame_rate`, rotation).
5. Fonts: `fc-list :lang=ar family` and the repo font folder (Arabic coverage, weights).
6. GPU/browser: `npx remotion gpu`, `nvidia-smi` (sandboxes often have neither).
7. Target spec: platform, WxH, fps, max length, loudness, caption style, direction.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Programmatic video | Remotion 4.0.x (npm latest 4.0.551, 2026-12-21), exact pins | 5.0 still unreleased (migration page lists planned breaks); ignore the npm `alpha` 4.1 line in production |
| Media in Remotion | `<Video>`/`<Audio>` from `@remotion/media` (Mediabunny, frame-exact) | `<OffthreadVideo>` only when Mediabunny cannot decode |
| Short format | 1080x1920, 30 fps, H.264 High `yuv420p`, BT.709 tags, AAC 48 kHz, `+faststart` | 60 fps for fast motion; Shorts max 3 min |
| Loudness | -14 LUFS, -1 dBTP, two-pass `loudnorm` linear | voice-only -16; broadcast EBU R128 -23 |
| ffmpeg | 9.x (verified 2026-12: 9.1, 2026-11-20); `whisper` filter 8.0+ with `--enable-whisper` | distro builds lag |
| Captions | `npx remotion whisper transcribe` -> `Caption[]` -> `createTikTokStyleCaptions` | no Remotion: ASS + `subtitles` (libass) |
| 2D | SVG for diagrams/text; Canvas 2D for thousands of objects | WebGL2/WebGPU for 10k+, particles, shaders |
| 3D | three r188 + @react-three/fiber 9.8 (React >=19 <19.4; depth: domain `web-3d-webgpu`) | `three/webgpu` only with WebGL2 fallback |
| Web animation | CSS/WAAPI; Motion 15 (domain `web-animation`) | GSAP 3.15; Lottie/Rive for designer files |
| Images | sharp 0.35.6 (libvips 8.18.3, Node >= 20.9, no install script: prebuilt or wasm only); Pillow 13; OpenCV 5.1 headless | pyvips for huge images |
| In-browser encode/edit | WebCodecs + Mediabunny 1.66 (MPL-2.0); Chrome 94+ (Android too), Firefox desktop 130+ (not Android), Safari 26+ | server ffmpeg fallback; ffmpeg.wasm for odd formats |
| Web formats | AVIF + WebP fallback | JPEG XL now decodes in Safari 17+, Chrome 155+ and Firefox 158+ (both Oct 2026): `<picture>` with `.jxl` first, AVIF/WebP fallback |
| Arabic in media | Chromium (HarfBuzz + bidi) or ASS via libass | `drawtext` only with `text_shaping=1` |

Licences (facts only): Remotion is free for individuals and companies up to 3 people, else a Company License ($25/seat/month, or $0.01/render with $100/month minimum); GSAP is free incl. plugins, except in no-code builders competing with Webflow; ffmpeg + libx264 is GPL.

## Rules
1. Remotion: derive every visual from `useCurrentFrame()`; no CSS animations/transitions, timers, `Date.now()`, `Math.random()` (use `random(seed)`), R3F `useFrame`: frames render out of order in parallel tabs.
2. Load assets with `staticFile()` + `<Img>`/`<Video>`/`<Audio>`, fonts with `loadFont(style, {weights, subsets})`; other async work behind `useDelayRender()` with `cancelRender(err)` on failure, or frames come out half-loaded or time out at 30 s.
3. Set `durationInFrames` from the narration in `calculateMetadata` (`Math.ceil(sec * fps)`); convert ms to frames in one helper.
4. Pin every `@remotion/*` to the same exact version; upgrade with `npx remotion upgrade`.
5. Tag BT.709 explicitly: Remotion 4 `--color-space=bt709` (default is BT.601; 5.0 flips it); ffmpeg `-colorspace bt709 -color_primaries bt709 -color_trc bt709`.
6. Delivery MP4: `-pix_fmt yuv420p -profile:v high -movflags +faststart -c:a aac -ar 48000`, even dimensions: 10-bit/4:4:4 fails on many phones.
7. Loudness last, after the music mix, two passes, `linear=true`, then `-ar 48000` (loudnorm resamples to 192 kHz).
8. Precise cuts need re-encoding (`-c copy` snaps to keyframes); masters get a fixed GOP (`-g`, `-keyint_min`, `-sc_threshold 0`).
9. Arabic: a shaping engine (Chromium, libass, Pango), logical-order text, RTL direction, no letter-spacing, no per-letter spans, a font with the weights used.
10. Light and blend in linear space: color textures `SRGBColorSpace`, data textures linear, one sRGB encode at output.
11. One alpha convention end to end: WebGL canvases are premultiplied by default; blend with `ONE, ONE_MINUS_SRC_ALPHA`.
12. Canvas backing store = CSS size x `devicePixelRatio` (cap 2), updated on resize; `dispose()` geometries, materials, textures, render targets: VRAM has no GC.
13. Web UI motion honours `prefers-reduced-motion` (Motion `MotionConfig reducedMotion="user"`, `gsap.matchMedia()`); videos stay under 3 flashes per second (WCAG 2.3.1).
14. Media CLIs run with argument arrays on sandboxed, limited inputs (see Security).
15. Never call a video done without rendered stills, `ffprobe` and a loudness check (see Verify).

**Expert moves:**
- Normalize inputs once (CFR, BT.709 SDR, 48 kHz, even size), edit only the copies; most sync/color bugs die there.
- `ffprobe` JSON before/after each stage in tests (codec, `pix_fmt`, color, fps, duration +-1 frame).
- Frame index drives every render (Remotion, WebCodecs canvas export); hash stills to prove determinism.
- Browser exports: close every `VideoFrame`, respect `encodeQueueSize`, timestamps in microseconds (`browser-media-webcodecs.md`).
- Decode untrusted media in a sandboxed worker with pixel/duration caps, never in the API process.

## Patterns
Remotion short timed by its narration, Arabic word-by-word captions:
```tsx
import {AbsoluteFill, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {Audio} from '@remotion/media';
import {createTikTokStyleCaptions, type Caption} from '@remotion/captions';
import {loadFont} from '@remotion/google-fonts/NotoNaskhArabic';
const {fontFamily} = loadFont('normal', {weights: ['700'], subsets: ['arabic']});

export const Short = ({captions}: {captions: Caption[]}) => {
  const frame = useCurrentFrame(); const {fps} = useVideoConfig();
  const ms = (frame / fps) * 1000;
  const {pages} = createTikTokStyleCaptions({captions, combineTokensWithinMilliseconds: 900});
  const page = pages.findLast((p) => p.startMs <= ms);
  return (
    <AbsoluteFill style={{backgroundColor: '#0b1020'}}>
      <Audio src={staticFile('voice.wav')} />
      {page && <div dir="rtl" style={{fontFamily, fontSize: 84, whiteSpace: 'pre', position: 'absolute', bottom: 420, width: '100%', textAlign: 'center', color: 'white'}}>
        {page.tokens.map((t) => <span key={t.fromMs} style={{color: t.fromMs <= ms && ms < t.toMs ? '#ffd23f' : 'white'}}>{t.text}</span>)}
      </div>}
    </AbsoluteFill>
  );
};
// <Composition id="Short" component={Short} fps={30} width={1080} height={1920}
//   calculateMetadata={async ({props}) => ({durationInFrames: Math.ceil(props.audioSeconds * 30)})} .../>
```
Tokens keep their leading space (`' word'`), hence `whiteSpace: 'pre'`. Darja transcripts need a human correction pass.

ffmpeg: 16:9 to 9:16 with blurred fill, burned ASS subtitles, delivery flags:
```bash
ffmpeg -i in.mp4 -filter_complex \
 "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20:2[bg];\
  [0:v]scale=1080:-2[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,subtitles=subs.ass:fontsdir=./fonts[v]" \
 -map "[v]" -map 0:a -c:v libx264 -crf 20 -preset slow -profile:v high -pix_fmt yuv420p \
 -colorspace bt709 -color_primaries bt709 -color_trc bt709 -g 15 -bf 2 \
 -c:a aac -b:a 192k -ar 48000 -movflags +faststart out.mp4
```
- Canvas 2D: backing store `cssW * min(dpr, 2)`, `ctx.setTransform(dpr,0,0,dpr,0,0)`, `ResizeObserver` redraw; Arabic `ctx.direction = 'rtl'` (`webgl-webgpu-shaders.md`).
- sharp for uploads: `sharp(buf, {autoOrient: true, limitInputPixels: 40e6}).resize({width: 1600, withoutEnlargement: true}).avif({quality: 55, chromaSubsampling: '4:2:0'})`; keep `failOn: 'warning'`; metadata dropped unless `keepMetadata()`.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Render flickers or differs from Studio | `Math.random`, `Date.now`, CSS animation, `useFrame` | `useCurrentFrame()`, `random(seed)` |
| Missing image or fallback font in frames | plain `<img>`, font not awaited | `<Img>`, `loadFont` + `waitUntilDone` |
| delayRender timeout after 30 s | `continueRender` skipped on an error path | `cancelRender(err)` in catch; label delays |
| Version mismatch at render | `^` ranges split `@remotion/*` | exact pins, `npx remotion versions` |
| Colors shift after upload | BT.601 tag (Remotion 4 default) or untagged | `--color-space=bt709`; ffmpeg color tags |
| Audio drifts from picture | VFR phone source, fps mismatch, `Html5Audio` | `-vf fps=30` to CFR; `@remotion/media` `<Audio>` |
| Plays on desktop, not iPhone/WhatsApp | `yuv444p`/10-bit, no `+faststart`, odd size | `yuv420p`, `scale=1080:-2`, `+faststart` |
| Arabic subtitles reversed/disconnected | `drawtext` without fribidi, text reversed by hand | ASS + `subtitles` (libass), Arabic font, logical order |
| Subtitles fall back to DejaVu or boxes | ASS `Fontname` is not the font's family | `fc-scan --format '%{family}\n' f.ttf`; `fontsdir=` |
| Output 192 kHz or volume pumping | loudnorm resampled; one pass = dynamic mode | `-ar 48000`; two-pass `linear=true` |
| `-c copy` trim starts frozen/black | cut not on a keyframe | re-encode the cut |
| three.js too dark or washed out | color texture not sRGB, or double encode | `tex.colorSpace = SRGBColorSpace`; one output transform |
| Memory climbs, then `CONTEXT_LOST_WEBGL` | undisposed GPU objects, many contexts | `dispose()`, one renderer, handle `webglcontextlost` |
| Blank `ThreeCanvas` in Remotion 4 render | headless shell, no GPU path | `--gl=angle`, or `swangle` |
| Uploaded photos sideways | EXIF orientation ignored | sharp `autoOrient`, Pillow `ImageOps.exif_transpose` |
| HEIC fails in sharp | prebuilt libvips lacks HEVC decoding | convert client-side or custom libvips + libheif |

## Security
General: `../security/MODULE.md`.
- Decoders (ffmpeg, libvips, ImageMagick, libheif) are attack surface: process uploads in a limited worker/container and keep them patched.
- Bombs: sharp `limitInputPixels` (default 268,402,689), Pillow `Image.MAX_IMAGE_PIXELS`; reject absurd header dimensions first.
- ffmpeg SSRF/local reads via HLS/concat playlists: `-protocol_whitelist file,pipe`, concat `-safe 1`, `file:` prefix so `-x.mp4` is not an option.
- Injection: `execFile`/`spawn` argument arrays; escape `'` `:` `,` `\` before putting user text in a filtergraph, or pass it via `textfile=`/ASS files.
- User SVG runs script and fetches URLs: sanitize or rasterize. Strip EXIF GPS from user photos.
- Render servers: user `inputProps` make Chrome fetch URLs: allowlist hosts, block private IPs; isolate user shaders.

## Performance
Measure: `npx remotion benchmark`, `--log=verbose`, Chrome Performance + Spector.js, `ffmpeg -benchmark`.
- Remotion: JPEG frames (default) beat PNG; `blur()`, `backdrop-filter`, big shadows dominate frame time; precompute in `calculateMetadata`; reuse one `bundle()`.
- x264 `-preset slow` for finals, `veryfast` for drafts; hardware encoders (`h264_nvenc -preset p5 -tune hq`, `hevc_videotoolbox`, `h264_qsv`) need more bitrate; FFmpeg 9.0 dropped pre-11.1 NVENC SDKs.
- GPU: no `readPixels`/`getImageData` in loops; OffscreenCanvas in a worker (scene-level depth: `web-3d-webgpu`).
- Images: resize before encode; `sharp.concurrency()` = container CPUs.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Types, lint, tests | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` | PASS/FAIL |
| Compositions | `npx remotion compositions` | PASS/FAIL |
| Key frames | `npx remotion still Short out/f0.png --frame=0` at each scene/caption change; look at them | PASS/FAIL |
| Determinism | same frame twice, equal `sha256sum` | PASS/FAIL |
| Stream spec | `ffprobe -v error -show_entries stream=codec_name,pix_fmt,width,height,r_frame_rate,sample_rate,color_space -of json out.mp4` | matches spec |
| Loudness | `ffmpeg -i out.mp4 -af ebur128=peak=true -f null -` (Summary) | within 1 LU, under TP |
| Sync | audio vs video duration differ < 1 frame | PASS/FAIL |
| No Chrome/GPU/network | sandbox | `NOT_RUN(unavailable)` + one command |
- Bug fixes in pure helpers (timing, caption paging, ffmpeg args): `node "${CLAUDE_SKILL_DIR}/kit/redgreen.mjs"`; canvas/SVG pages: `kit/visual.mjs` on static states.

## Review checklist
- [ ] No `Math.random`/`Date.now`/CSS animation/`useFrame` in compositions; `@remotion/*` versions identical.
- [ ] Assets via `staticFile` + Remotion components; fonts with weights/subsets.
- [ ] Duration from narration; one ms/frame helper.
- [ ] H.264 High `yuv420p`, BT.709 tags, AAC 48 kHz, `+faststart`, even size.
- [ ] Two-pass loudness, `-ar 48000`.
- [ ] Arabic via a shaping engine, RTL, no letter-spacing.
- [ ] sRGB color textures, linear data, one alpha convention.
- [ ] GPU objects disposed, DPR capped, context loss handled.
- [ ] Reduced motion in web UI; no rapid flashes in video.
- [ ] Untrusted media: pixel caps, protocol whitelist, arg arrays; licences noted.

## Go deeper
- `remotion-video.md`: open for Remotion shorts: layout, timing, voice-over sync, whisper captions, Arabic fonts, rendering, 5.0 prep.
- `ffmpeg-recipes.md`: open for ffprobe/ffmpeg: transcode, 9:16, ASS for Arabic, whisper, loudness, keyframes, concat, GIF, hardware encoders.
- `webgl-webgpu-shaders.md`: open for WebGL2/WebGPU fallback, GLSL/WGSL, color spaces, alpha, GPU memory, Canvas/SVG speed.
- `image-pipelines.md`: open for uploads/thumbnails/variants: pipeline order, sharp and Pillow defaults that bite, ICC/P3, EXIF orientation and GPS, alpha, OpenCV BGR and uint8 traps, format choice.
- `browser-media-webcodecs.md`: open for client-side media: WebCodecs encode/decode rules, Mediabunny conversion and muxing, deterministic canvas/WebGL export, MediaRecorder MIME and seekability, ffmpeg.wasm costs, in-browser image resize.

## Sources
- Remotion media, render flags, 5.0 migration: https://www.remotion.dev/docs/media/video , https://www.remotion.dev/docs/cli/render , https://www.remotion.dev/docs/5-0-migration
- Remotion captions, whisper CLI, pricing: https://www.remotion.dev/docs/captions/create-tiktok-style-captions , https://www.remotion.dev/docs/cli/whisper/transcribe , https://www.remotion.dev/docs/license/pricing.md
- FFmpeg releases and changelog: https://ffmpeg.org/download.html , https://raw.githubusercontent.com/FFmpeg/FFmpeg/master/Changelog
- YouTube upload settings: https://support.google.com/youtube/answer/1722171?hl=en
- WebCodecs support: https://caniuse.com/webcodecs ; Mediabunny: https://mediabunny.dev/
- sharp: https://sharp.pixelplumbing.com/api-constructor , https://sharp.pixelplumbing.com/changelog/v0.35.0
- JPEG XL in Chrome: https://developer.chrome.com/blog/jpeg-xl-in-chrome ; Firefox 158: https://phoronix.com/news/Firefox-158-Released ; GSAP licence: https://gsap.com/standard-license
