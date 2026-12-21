# Remotion for educational shorts

> Read when: building, fixing or rendering a Remotion video (explainer shorts, animated diagrams, captions, voice-over sync, Arabic text), or preparing a Remotion 4 project for 5.0. Facts verified on remotion.dev 2026-12-18, 5.0 status and npm (4.0.551) re-checked 2026-12-21.

## Mental model
- A video is a React tree rendered once per frame in headless Chrome, many tabs in parallel, frames out of order. Any state that depends on wall-clock time or previous frames breaks. Inputs are `useCurrentFrame()`, `useVideoConfig()` and props; output is pure.
- Inside `<Sequence from={30}>`, `useCurrentFrame()` is relative to the sequence start (frame 30 of the parent = 0 inside). Most "animation starts at the wrong time" bugs are absolute-vs-relative frame confusion.
- Studio plays in real time; a render can differ when assets load late. The render is the truth.

## Project layout (shorts series)
```
src/Root.tsx              # <Composition> per format; schema + defaultProps
src/shorts/<slug>/Scene*.tsx
src/lib/time.ts           # msToFrames, secondsToFrames, one place for fps math
src/lib/captions.ts       # loading, paging, styling helpers
public/<slug>/voice.wav   # narration, 48 kHz
public/<slug>/captions.json
public/fonts/
```
- New project: `npx create-video@latest`. Add packages with `npx remotion add <pkg>` so the version matches the installed core; never `npm i @remotion/x` with a caret.
- Props schema: `npx remotion add zod`, top-level `z.object()`, pass `schema` + matching `defaultProps` to `<Composition>`; `@remotion/zod-types` gives `zColor()`/`zTextarea()`. Invalid props warn in 4.0 and fail the render in 5.0.
- One composition per format (9:16, 16:9, 1:1) sharing scenes that read `useVideoConfig().width/height`.

## Timing toolkit
```tsx
import {interpolate, spring, Easing, useCurrentFrame, useVideoConfig} from 'remotion';
const frame = useCurrentFrame(); const {fps} = useVideoConfig();
const opacity = interpolate(frame, [0, 15], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
const x = interpolate(frame, [10, 40], [-200, 0], {easing: Easing.bezier(0.16, 1, 0.3, 1), extrapolateRight: 'clamp'});
const pop = spring({frame: frame - 20, fps, config: {damping: 200}}); // 0 -> 1, starts at frame 20
```
- `interpolate` extrapolates by default: without `clamp` a fade keeps going past 1 or below 0.
- `spring` with `damping` ~200 eases without bounce; lower bounces. Measure its length with `measureSpring` when a scene must end exactly.
- Sequencing: `<Series>` with `<Series.Sequence durationInFrames>` for back-to-back scenes; `<Sequence from durationInFrames premountFor={fps}>` for overlaps (premount loads assets ahead).
- Transitions: `@remotion/transitions` `TransitionSeries` + `fade()`/`slide()` + `linearTiming({durationInFrames})` or `springTiming`. A transition overlaps both scenes, so total = sum of scenes - transitions (60 + 60 - 30 = 90). Recompute the total when the narration fixes the length.
- Deterministic randomness: `random('seed-' + i)`; never `Math.random()` (each render tab gets different values).

## Duration from the narration
Measure the voice file in `calculateMetadata` and pass the captions as props, so the component does no fetching:
```tsx
import {Input, ALL_FORMATS, UrlSource} from 'mediabunny';
import {staticFile, type CalculateMetadataFunction} from 'remotion';
import type {Caption} from '@remotion/captions';

type Props = {slug: string; captions: Caption[] | null};
export const calcShort: CalculateMetadataFunction<Props> = async ({props}) => {
  const input = new Input({formats: ALL_FORMATS, source: new UrlSource(staticFile(`${props.slug}/voice.wav`))});
  const seconds = await input.computeDuration();
  const captions: Caption[] = await fetch(staticFile(`${props.slug}/captions.json`)).then((r) => r.json());
  return {durationInFrames: Math.ceil((seconds + 0.5) * 30), props: {...props, captions}}; // 0.5 s tail
};
```
- Remotion's docs use Mediabunny for media metadata; `getVideoMetadata()` is removed in 5.0 and `@remotion/media-parser` gets no 5.x releases.
- Scene boundaries: put markers in the script (one sentence or idea per scene), then map each scene to the `startMs` of its first caption token. Scenes follow the voice, never fixed frame counts.

## Audio
- `<Audio>` from `@remotion/media` (sample-exact via Mediabunny; falls back to `<Html5Audio>` for sources it cannot handle). Props: `src`, `volume`, `playbackRate`, `trimBefore` (frames), `loop`, `muted`, `toneFrequency`. `trimAfter` is deprecated in favour of `durationInFrames`; a `volume` callback still works but is no longer recommended: compute a number from `useCurrentFrame()` + `interpolate()`.
- Music ducking: derive volume from caption activity, for example 0.12 while a token is active within 200 ms, 0.35 in gaps, interpolated over 6-8 frames to avoid clicks.
- If narration is trimmed with `trimBefore`, shift caption times by the same amount (`trimBefore / fps * 1000` ms).
- Loudness: render, then normalize the final mix once (`ffmpeg-recipes.md`, two-pass with `-c:v copy`). Do not chase loudness per clip inside Remotion.

## Captions pipeline
1. Narration to `public/<slug>/voice.wav`.
2. Transcribe, choose one:
   - Remotion CLI (Transformers.js/WebGPU): `npm i --save-exact @remotion/whisper-webgpu@<core version> @huggingface/transformers`, then `npx remotion whisper transcribe public/<slug>/voice.wav --model small --language arabic --output public/<slug>/captions.json`. The default model is `small.en` (English only); any non-English language needs a multilingual model and `--language`.
   - whisper.cpp from Node: `@remotion/install-whisper-cpp` `installWhisperCpp()`, `downloadWhisperModel()`, `transcribe({..., tokenLevelTimestamps: true})`, `toCaptions()`; input 16 kHz WAV (`ffmpeg -i in -ar 16000 out.wav`).
   - ffmpeg 8+ built with whisper: `whisper` filter to SRT, then `parseSrt()` (sentence-level timing only).
3. Correct the text by hand, keeping timings. Whisper models do well on MSA, worse on darja and code-switching with French: budget a correction pass, keep a glossary of terms.
4. Page: `createTikTokStyleCaptions({captions, combineTokensWithinMilliseconds, breakOnSilenceAfterMilliseconds})` (`breakOnSilenceAfterMilliseconds` from 4.0.514). High combine value = more words per page; 0-200 ms = word by word.
5. Render: each `Caption` is `{text, startMs, endMs, timestampMs, confidence}`; `text` starts with a space before each word, so the container needs `white-space: pre`. Highlight whole tokens; never split an Arabic word into spans (joining may break).
6. Export sidecar subtitles for the platform with `serializeSrt()`/`serializeVtt()`.

Style rules for shorts captions: 2-5 words per page, 70-96 px bold, high contrast with a stroke or shadow, inside the platform's safe area (keep clear of the bottom band and the right-side action buttons; check the current platform overlay before fixing positions).

## Arabic and mixed text
- Google Fonts: `loadFont('normal', {weights: ['400','700'], subsets: ['arabic','latin']})` from `@remotion/google-fonts/NotoNaskhArabic`, `/Cairo`, `/Tajawal`, `/Amiri`, `/IBMPlexSansArabic`. In 4.x omitting weights/subsets loads everything (many requests, timeouts); 5.0 throws.
- Local fonts: `@remotion/fonts` `loadFont({family, url: staticFile('fonts/x.woff2'), weight: '700'})` (returns a promise; await it via `useDelayRender` or before measuring).
- `dir="rtl"` on caption and title containers; isolate Latin terms and numbers inside Arabic with `<bdi>` or `unicode-bidi: isolate` so punctuation lands on the right side.
- Titles that must fit: `fitText({text, withinWidth, fontFamily, fontWeight})` from `@remotion/layout-utils` after the font has loaded (`validateFontIsLoaded` defaults to true in 5.0).
- No `letter-spacing`, no `text-transform`, avoid `text-align: justify` on short lines. Digits: decide Western (0-9) vs Eastern Arabic per audience and keep it consistent. More: `../arabic-rtl-i18n/MODULE.md`.

## Code-drawn graphics
- Work in a fixed coordinate system: an `<svg viewBox="0 0 1080 1920">` filling the frame; animate attributes from `frame`.
- Line drawing: `evolvePath(progress, d)` from `@remotion/paths` returns `{strokeDasharray, strokeDashoffset}` for a `<path>`.
- Charts: compute geometry with pure functions (d3-scale, d3-shape) and animate with `interpolate`. Chart libraries with their own timers (Recharts, Chart.js) must have animations off (`isAnimationActive={false}`), or frames differ between tabs.
- Diagrams that reveal step by step: one array of steps `{atMs, element}`; visibility = `ms >= atMs`, entrance = spring from that frame. The same array can drive narration cues.
- Equations: KaTeX, fonts loaded before frame 0.
- Lottie: `@remotion/lottie` `<Lottie animationData>` (frame-synced). Rive: `@remotion/rive`.
- 3D: `@remotion/three` `<ThreeCanvas width height>`; animate from `useCurrentFrame()`, not `useFrame()`. WebGPU: `<ThreeWebGPUCanvas>` from `@remotion/three/webgpu` (4.0.503+, three 0.167+, R3F 9, React 19).

## Rendering
| Need | Command / API |
|---|---|
| Draft | `npx remotion render Short out/draft.mp4 --frames=0-149 --x264-preset=veryfast` |
| Final short | `npx remotion render Short out/final.mp4 --codec=h264 --crf=18 --x264-preset=slow --color-space=bt709 --audio-bitrate=192k --props=./props/<slug>.json` |
| Thumbnail / check | `npx remotion still Short out/f.png --frame=120 --image-format=png` |
| Transparent overlay | `--image-format=png --pixel-format=yuva420p --codec=vp8` (WebM) or `--image-format=png --pixel-format=yuva444p10le --codec=prores --prores-profile=4444` |
| Speed tuning | `npx remotion benchmark`, then `--concurrency=<n or 50%>` |
| GPU (Linux) | `npx remotion browser ensure --chrome-mode=chrome-for-testing`, `--gl=angle` (or `vulkan` per the GPU guide); check `npx remotion gpu` |

Defaults worth knowing (4.x): codec `h264`, image format `jpeg`, `--x264-preset` `medium`, server audio bitrate `320k`, per-frame `--timeout` 30000 ms, `--gl` chosen by Chrome (Lambda/Cloud Run: `swangle`), `--color-space` `default` (BT.601).

Node rendering (reuse one bundle for a whole batch):
```ts
import {bundle} from '@remotion/bundler';
import {renderMedia, selectComposition} from '@remotion/renderer';
const serveUrl = await bundle({entryPoint: path.resolve('./src/index.ts')}); // import path from 'node:path'
for (const slug of slugs) {
  const inputProps = {slug, captions: null};
  const composition = await selectComposition({serveUrl, id: 'Short', inputProps});
  await renderMedia({composition, serveUrl, codec: 'h264', colorSpace: 'bt709', outputLocation: `out/${slug}.mp4`, inputProps});
}
```
- Pass the same `inputProps` to `selectComposition` and `renderMedia` (required in 5.0).
- Browser rendering (`@remotion/web-renderer`, `renderMediaOnWeb`): needs WebCodecs; CSS is emulated onto a canvas, so only listed properties work; supports `<Video>`, `<Audio>`, `<Img>`, `<Lottie>`, `<ThreeCanvas>`, not `<OffthreadVideo>`/`<Html5Video>`/`<Html5Audio>`; single-threaded; background tabs are throttled. Use it for user-side exports, not for the main pipeline.
- Lambda/Cloud Run: same composition code; check the Company License before automated rendering for a company.
- Sandbox without network: the Chrome Headless Shell download fails, so renders are `NOT_RUN(unavailable)`; still run `tsc`, unit tests of `lib/`, and give the user the exact render command.

## Preparing for 5.0 (planned breaks; not released on 2026-12-21)
Write 4.x code that already works on 5.0:
- Pass `colorSpace: 'bt709'` / `--color-space=bt709` explicitly (5.0 default; `"default"` removed).
- Give `@remotion/google-fonts` explicit `weights` and `subsets`; `fitText` will validate font loading.
- Always pass `inputProps` to `selectComposition()`/`getCompositions()`; options objects, not positional args, for `bundle()`/`getCompositions()`.
- Keep props schema-valid (invalid props fail renders); remove unknown CLI flags (exit code 1).
- `pauseWhenBuffering` defaults to true on `<Html5Video>`/`<OffthreadVideo>`/`<Html5Audio>`, `pauseWhenLoading` on `<Img>`; default premount becomes 2 s.
- Replace `getVideoMetadata()` with Mediabunny; import `renderMediaOnLambda` etc. from `@remotion/lambda/client`.
- Company License holders: licence key and telemetry or render-count reporting become required.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Fade overshoots, element vanishes later | `interpolate` without `clamp` | `extrapolateLeft/Right: 'clamp'` |
| Animation inside a scene starts at the wrong time | absolute frame used inside `<Sequence>` | frames inside a sequence are relative |
| Video ends before the voice | fixed `durationInFrames`, or transitions overlapped | duration from audio in `calculateMetadata`; subtract transitions |
| Captions lead or lag by a constant | audio `trimBefore` not applied to caption times | shift captions by the trim |
| All caption words in one line | missing leading spaces or `white-space: pre` | keep whisper spacing; `whiteSpace: 'pre'` |
| Arabic transcript in Latin letters or English | English-only model (`small.en`) | multilingual model + `--language arabic` |
| Chart animates differently per render | library timers | disable library animation; drive from frame |
| Render slow on CSS effects | blur/backdrop-filter per frame | pre-blur images or SVG filters once; benchmark |

## Sources
- remotion.dev docs (facts): https://www.remotion.dev/docs/media/audio , /docs/media/video , /docs/dynamic-metadata , /docs/use-delay-render , /docs/transitions/transitionseries , /docs/paths/evolve-path , /docs/layout-utils/fit-text , /docs/google-fonts/load-font , /docs/fonts-api/load-font , /docs/schemas , /docs/cli/whisper/transcribe , /docs/install-whisper-cpp/ , /docs/cli/render , /docs/ssr-node , /docs/transparent-videos , /docs/client-side-rendering/limitations , /docs/three-webgpu-canvas
- https://www.remotion.dev/docs/5-0-migration
