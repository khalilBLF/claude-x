# WebGL2, WebGPU, shaders, Canvas/SVG and web animation

> Read when: writing or fixing GPU rendering (WebGL2, WebGPU, three.js, react-three-fiber), GLSL/WGSL shaders, colour-space or alpha bugs, GPU memory leaks or context loss, slow Canvas 2D/SVG drawing, or choosing/using an animation library (CSS/WAAPI, Motion, GSAP, Lottie, Rive). Game loops and engines: `../game-dev/MODULE.md`.

## Pick the lowest tool that works
| Need | Use | Why not higher |
|---|---|---|
| Diagrams, icons, text-heavy, < ~2k elements, crisp at any scale | SVG (React or string-built) | DOM cost grows per node |
| Charts with thousands of points, freehand drawing, image editing | Canvas 2D | no shaders needed |
| 10k+ sprites/points, custom effects, 3D | WebGL2 (universal) via three.js/PixiJS or raw | WebGPU not everywhere yet |
| Compute (particles, simulations, image filters), modern pipeline | WebGPU with WebGL2 fallback | needs feature detection |

WebGPU status (verified 2026-12-18, gpuweb Implementation-Status): Chromium on Windows/macOS/ChromeOS since 113, Android 12+ (ARM/Qualcomm/Intel GPUs) since 121, Linux Intel Gen12+ since 144 and NVIDIA under Wayland since 147, other Linux behind a flag; Firefox Windows since 141, macOS Apple Silicon since 145 (macOS 26+) / 147 (all), Linux Nightly only, Android behind a flag; Safari 26 on macOS, iOS/iPadOS, visionOS. Conclusion: ship a WebGL2 path.

## WebGPU setup with fallback
```js
async function initGPU(canvas) {
  if (!('gpu' in navigator)) return null;                 // -> WebGL2 path
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) return null;                              // blocklisted GPU, no driver
  const device = await adapter.requestDevice();
  device.lost.then((info) => { if (info.reason !== 'destroyed') reinit(); });
  const ctx = canvas.getContext('webgpu');
  const format = navigator.gpu.getPreferredCanvasFormat(); // often 'bgra8unorm' (not -srgb)
  ctx.configure({device, format, alphaMode: 'premultiplied'});
  return {device, ctx, format};
}
```
- `getPreferredCanvasFormat()` is usually a non-sRGB format: if shaders output linear colour, encode to sRGB in the shader or render to an `*-srgb` texture and copy, otherwise images look dark.
- Request optional features explicitly (`requiredFeatures: ['shader-f16']`) only after checking `adapter.features.has(...)`.
- Errors are async: wrap setup in `device.pushErrorScope('validation')` / `popErrorScope()` while developing, and listen to `device.onuncapturederror`.

## three.js and react-three-fiber
- Versions (npm, 2026-12-21): three 0.188 (r188), @react-three/fiber 9.8.2 (peer React >=19 <19.4, three >=0.156).
- Colour management is on by default: `renderer.outputColorSpace = SRGBColorSpace`. Set `texture.colorSpace = SRGBColorSpace` on colour maps (albedo, emissive, UI images); leave normal/roughness/metalness/AO maps linear (`NoColorSpace`). GLTFLoader sets these for you; manual `TextureLoader` does not.
- Tone mapping (`ACESFilmicToneMapping`, `AgXToneMapping`) applies to lit scenes; for flat UI-like graphics keep `NoToneMapping` or colours will not match the design hex values.
- `WebGPURenderer` (`import * as THREE from 'three/webgpu'`) falls back to a WebGL2 backend when WebGPU is missing. Use `renderer.setAnimationLoop()` or `await renderer.init()` before the first render. `ShaderMaterial`/`onBeforeCompile` are WebGL-renderer features: with `WebGPURenderer` write node materials in TSL (`three/tsl`).
- Dispose what you create: `geometry.dispose()`, `material.dispose()`, every `texture.dispose()`, render targets, `renderer.dispose()` on teardown. R3F disposes objects declared in JSX on unmount (opt out with `dispose={null}`), but not objects you create in `useMemo`/refs.
- R3F: animate in `useFrame((state, delta) => ...)` by mutating refs, never `setState` per frame; `frameloop="demand"` + `invalidate()` for static scenes; `dpr={[1, 2]}` caps resolution.
- In Remotion use `<ThreeCanvas>` and drive everything from `useCurrentFrame()` (see `remotion-video.md`).

## GLSL (WebGL2) essentials
```glsl
#version 300 es
precision highp float;          // fragment default is not guaranteed; mediump can be 16-bit on mobile
in vec2 vUv;
uniform sampler2D uTex;
uniform float uTime;            // pass time modulo a period: large floats lose precision
out vec4 fragColor;
void main() {
  vec4 c = texture(uTex, vUv);  // texture(), not texture2D(), in GLSL ES 3.00
  fragColor = vec4(c.rgb * c.a, c.a); // premultiplied output
}
```
- `#version 300 es` must be the very first line (no blank line or comment before it in template strings).
- `mediump` artefacts: blocky gradients, jittering UVs, noise that breaks after minutes. Use `highp` for positions, UVs and time.
- Branching on uniforms is cheap; dynamic loops with large bounds and `discard` hurt tiles on mobile GPUs.
- Always check `gl.getShaderInfoLog`/`getProgramInfoLog` in development; drivers report different errors.

## WGSL essentials
```wgsl
struct Params { color: vec4f, time: f32, scale: f32, _pad: vec2f }; // explicit padding to 16-byte multiples
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var tex: texture_2d<f32>;
@fragment fn fs(@location(0) uv: vec2f) -> @location(0) vec4f {
  let c = textureSample(tex, samp, uv);
  return vec4f(c.rgb * c.a, c.a) * params.color;
}
```
- Uniform layout: `vec3f` is 16-byte aligned (takes 16 bytes); structs round up to 16. Mismatched JS `Float32Array` offsets are the top WGSL bug: prefer `vec4f` or explicit padding, and compute offsets once.
- `textureSample` only in uniform control flow (fragment stage); use `textureSampleLevel` inside branches.
- `f16` needs `enable f16;` and the `shader-f16` device feature.
- Compute: pick `@workgroup_size(64)` (or 8x8 for images) and dispatch `ceil(n / 64)`; guard `if (id.x >= n) { return; }`.

## Colour, gamma and alpha
- sRGB-encoded values (hex colours, PNG/JPEG pixels) are not linear light. Blend, light, blur and interpolate gradients in linear space, encode once at output. Exact transfer: linear = c / 12.92 if c <= 0.04045, else ((c + 0.055) / 1.055)^2.4.
- Formats: `rgba8unorm-srgb` / `SRGB8_ALPHA8` decode to linear on sampling and encode on write; plain `rgba8unorm` does nothing. Data textures (normals, masks, LUTs) must use the non-sRGB format.
- Wide gamut: Canvas 2D `getContext('2d', {colorSpace: 'display-p3'})`; WebGL `gl.drawingBufferColorSpace = 'display-p3'`. Video and most social platforms are BT.709/sRGB: render final video graphics in sRGB.
- Premultiplied alpha: `rgb` already multiplied by `a`. WebGL contexts default to `premultipliedAlpha: true`; WebGPU canvas `alphaMode: 'premultiplied'` expects it too. Upload straight-alpha PNGs with `gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)` (or `createImageBitmap(blob, {premultiplyAlpha: 'premultiply'})`), blend with `ONE, ONE_MINUS_SRC_ALPHA`. Dark halos = straight alpha blended as premultiplied; bright halos = premultiplied twice.
- Data images (heightmaps, masks): `createImageBitmap(blob, {colorSpaceConversion: 'none', premultiplyAlpha: 'none'})` so the browser does not alter values.

## GPU memory and context loss
- Texture memory = width x height x bytes per pixel, +33% with mipmaps: a 4096x4096 RGBA8 texture is 64 MB, about 85 MB with mips. Phones run out fast.
- Use compressed GPU textures (KTX2/Basis via three's `KTX2Loader`) for large image sets; resize source images to the size actually drawn.
- Browsers cap live WebGL contexts per page and drop the oldest: one renderer per page, reuse it across views (scissor/viewport) instead of a canvas per card.
- Handle loss: `canvas.addEventListener('webglcontextlost', (e) => e.preventDefault())`, rebuild GPU resources on `webglcontextrestored`; WebGPU: `device.lost`.
- Readback stalls the pipeline: no `gl.readPixels`/`getImageData` every frame; WebGPU `buffer.mapAsync` once per result.

## Canvas 2D and SVG performance
```js
const dpr = Math.min(window.devicePixelRatio || 1, 2);
const ctx = canvas.getContext('2d', {alpha: false}); // opaque background: cheaper compositing
new ResizeObserver(([e]) => {
  const {width, height} = e.contentRect;
  canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); draw();
}).observe(canvas);
```
- Batch: one `beginPath()` for many same-style shapes, then one `fill()`; set `fillStyle` as rarely as possible.
- Cache static layers on an `OffscreenCanvas` and `drawImage` them; move heavy drawing to a worker with `canvas.transferControlToOffscreen()`.
- `shadowBlur` and `filter` are expensive per draw; pre-render glows. Crisp 1 px lines: draw at `x + 0.5` in CSS pixels.
- Frequent `getImageData`: create the context with `{willReadFrequently: true}`.
- Text: `ctx.direction = 'rtl'` for Arabic; the browser shapes it. Measure with `measureText`; do not set `ctx.letterSpacing` on Arabic.
- SVG: keep node count low (thousands of nodes = slow layout and paint), `vector-effect: non-scaling-stroke` for constant line width, animate `transform`/`opacity`. When building SVG strings server-side, XML-escape every text and attribute value.
- Server rasterizers (resvg, librsvg, node canvas libraries) differ in font fallback and complex-script support: test Arabic output with the exact font file, or convert text to paths.

## Web animation libraries
| Library | Use for | Notes |
|---|---|---|
| CSS transitions / WAAPI (`el.animate`) | hover, enter/exit, simple sequences | compositor-friendly on `transform`/`opacity` |
| Motion (`motion`, 15.x, `import {motion} from 'motion/react'`) | React layout/enter/exit/gesture animation | `AnimatePresence` for exits; `MotionConfig reducedMotion="user"` |
| GSAP 3.15 (`gsap`, `@gsap/react` `useGSAP`) | timelines, scroll-driven scenes, SVG morph/draw, text splitting | all plugins free under the Standard no-charge licence; `useGSAP` reverts on unmount |
| Lottie (`lottie-web`, dotLottie players) | designer-made After Effects animations | big JSON; check unsupported AE features; prefer `.lottie` (zipped) |
| Rive (`@rive-app/canvas` / `webgl2`) | interactive state-machine animations | runtime renders to canvas; small files |

Reduced motion, framework-free:
```js
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
function play(el) {
  if (reduce.matches) { el.style.opacity = 1; return; }       // final state, no movement
  el.animate([{opacity: 0, transform: 'translateY(16px)'}, {opacity: 1, transform: 'none'}],
             {duration: 300, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards'});
}
```
GSAP: `gsap.matchMedia().add('(prefers-reduced-motion: no-preference)', () => { /* tweens */ })`. Replace parallax, zoom and large movement with fades; keep essential feedback.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| WebGPU page blank on some machines | no `navigator.gpu` or null adapter, no fallback | detect, fall back to WebGL2 |
| Colours too dark in raw WebGPU | linear output to a non-sRGB canvas format | encode in shader or sRGB render target |
| Uniform values garbled in WGSL | `vec3f` alignment / struct padding mismatch | `vec4f` or explicit pads; recompute offsets |
| `textureSample` compile error | sampling in non-uniform control flow | `textureSampleLevel` or hoist the sample |
| Banding/jitter on phones only | `mediump` precision | `precision highp float` |
| Shader works in Chrome, fails in Safari | blank line before `#version`, driver-specific GLSL | version first line; read info logs |
| Halos around sprites | alpha convention mismatch | premultiply on upload, `ONE, ONE_MINUS_SRC_ALPHA` |
| Memory grows per route change | textures/geometries/materials not disposed | dispose on unmount; check `renderer.info.memory` |
| Old charts go blank after opening more | too many WebGL contexts | one shared renderer |
| Canvas blurry on phones / slow on 3x screens | DPR ignored / uncapped | backing store x DPR, cap at 2 |
| Animation jank in React | `setState` per frame | mutate refs in `useFrame`/rAF |
| GSAP animations duplicate in React StrictMode | effects run twice without cleanup | `useGSAP` or `gsap.context().revert()` |

## Sources
- https://github.com/gpuweb/gpuweb/wiki/Implementation-Status
- https://registry.npmjs.org/three/latest , https://registry.npmjs.org/@react-three/fiber/latest , https://registry.npmjs.org/motion/latest , https://registry.npmjs.org/gsap/latest
- https://www.remotion.dev/docs/three-webgpu-canvas (TSL, WebGPU renderer fallback)
- https://gsap.com/standard-license
