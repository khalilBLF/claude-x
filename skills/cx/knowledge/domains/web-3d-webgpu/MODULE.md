# Web 3D: three.js, React Three Fiber, WebGPU

> Load when: interactive 3D on web pages: `three`, `three/webgpu`, `three/tsl`, `@react-three/fiber`, `@react-three/drei`, `@react-three/rapier`, `three-mesh-bvh`, Babylon.js scenes, product configurators, 3D landing pages, data/globe visualizations, glTF/GLB assets (Draco, meshopt, KTX2, `gltf-transform`), `*.glb`, `*.gltf`, `*.ktx2`, `*.wgsl`, raw WebGPU (`navigator.gpu`, compute), draw calls, instancing, shader compile hitches, mobile GPU limits. Skip when: game loops, physics gameplay and netcode (`../game-dev/MODULE.md`), VR/AR sessions (`../xr-ar-vr/MODULE.md`), video rendering, color/alpha basics and 2D canvas (`../graphics-media/webgl-webgpu-shaders.md`), GPU compute for ML (`../numerical-gpu/MODULE.md`). Pairs with: `../frontend/MODULE.md`, `../performance/MODULE.md`, `../graphics-media/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Versions: `npm ls three @react-three/fiber @react-three/drei three-mesh-bvh @gltf-transform/core`; R3F 9 needs React ≥ 19 (< 19.4); three's `three/webgpu` vs `three` imports.
2. Renderer: `WebGLRenderer` or `WebGPURenderer`; any `ShaderMaterial`, `onBeforeCompile`, `EffectComposer` (WebGL-only) mixed with WebGPU code.
3. Per-frame numbers on the slowest target: `renderer.info.render.calls`, `.triangles`, `renderer.info.memory` (geometries, textures), frame time on a mid-range phone, not the dev laptop.
4. Assets: `npx gltf-transform inspect model.glb` (meshes, primitives, materials, texture sizes and formats, compression extensions); total download size; decoder files (Draco, meshopt, Basis) hosting.
5. Frame loop: always-on vs `frameloop="demand"`; what runs in `useFrame`/`setAnimationLoop` (allocations, `setState`, raycasts).
6. DPR and canvas size: `dpr` prop / `setPixelRatio`, resize handling, post-processing passes and their resolution.
7. Page integration: SSR boundaries, lazy loading, poster, multiple canvases, reduced motion.
8. Targets: GPUs/browsers that must work (iOS Safari, low-end Android, integrated laptops); WebGPU required or optional.

## Defaults
| Choice | Default (verified 2026-12) | When to deviate |
|---|---|---|
| Engine | three r188 (`three` 0.188.0; read the Migration Guide per release) | Babylon.js 9 (9.40) for an all-in-one engine |
| React | `@react-three/fiber` 9.8.2 (React >=19 <19.4) + `@react-three/drei` 10.7.9 | plain three for non-React pages |
| Renderer | `WebGLRenderer` for proven production paths and WebGL-specific code | `WebGPURenderer` (`three/webgpu`) for new work needing compute, TSL node materials or new effects: async init, automatic WebGL2 fallback, still flagged experimental in the manual |
| Shading on WebGPURenderer | TSL node materials (`three/tsl`), post via `RenderPipeline` + `pass()` | `ShaderMaterial`/`EffectComposer` stay on WebGLRenderer |
| Model format | glTF 2.0 binary (`.glb`) | USDZ only for iOS Quick Look (`../xr-ar-vr/comfort-ux-mobile-ar.md`) |
| Asset optimization | `gltf-transform optimize` (4.5.1): meshopt compression, weld + simplify, instance (≥ 5 copies), join, palette, prune, `--texture-size 2048` | Draco when the pipeline already standardizes on it (meshopt also compresses animation) |
| Textures | KTX2/Basis: ETC1S for colour and most maps, UASTC for normal maps and hero textures | WebP/AVIF only when download size matters more than VRAM |
| Repeated objects | `InstancedMesh` (drei `<Instances>`); `BatchedMesh` for many different geometries sharing a material | individual meshes below a few dozen |
| Raycast on dense meshes | `three-mesh-bvh` 0.10 | bounding-box picking for coarse UI |
| Text in 3D | SDF text (troika via drei `<Text>`) | HTML overlays (drei `<Html>`) for UI text |
| DPR | `dpr={[1, 2]}`; adaptive DPR under load (drei `PerformanceMonitor`) | 1 on low-end mobile |
| WebGPU availability | Chromium desktop/Android, Safari 26, Firefox on Windows and Apple Silicon; Linux partial; Chrome 146+ compatibility mode (`featureLevel: 'compatibility'`) reaches OpenGL ES 3.1 Android with lower limits | always keep a WebGL2 path |

## Rules
1. Measure draw calls, triangles and frame time on the weakest target before optimizing; the frame budget is 16.7 ms at 60 Hz and 8.3 ms at 120 Hz for everything, JS included.
2. Treat draw calls as the first budget: share materials, merge static geometry, instance repeats, atlas or array textures; each mesh x material x shadow/pass is a draw.
3. Never ship raw DCC exports: run every model through `gltf-transform` (compression, simplify, prune, texture resize, KTX2) in the build, and check the output with `inspect`.
4. Budget VRAM, not file size: an RGBA8 2048² texture is ~16.8 MB (+33% with mipmaps); the same texture as BC7/ASTC 4x4 is ~4.2 MB, as ETC1S-transcoded BC1/ETC ~2.1 MB.
5. Configure decoders once and self-host them: `DRACOLoader.setDecoderPath`, `MeshoptDecoder`, `KTX2Loader.setTranscoderPath(...).detectSupport(renderer)`; without `detectSupport` KTX2 cannot pick a GPU format.
6. No allocation in the frame loop: reuse `Vector3`/`Matrix4`/`Color` scratch objects; mutate refs in `useFrame`, never `setState` per frame.
7. Render on demand for static scenes (configurators, viewers): `frameloop="demand"` + `invalidate()` on change; continuous loops drain batteries.
8. Pre-compile before reveal: `await renderer.compileAsync(scene, camera)` (and load all textures) behind the loader, so the first interaction does not hitch on shader compilation.
9. Dispose what you create outside JSX (geometries, materials, textures, render targets); reuse cached glTF via `useGLTF` and clone skinned meshes with `SkeletonUtils.clone`.
10. Respect mobile GPUs: cap DPR at 2, avoid layered transparency and full-screen passes, one shadow-casting light with a small map (or baked shadows), check `MAX_TEXTURE_SIZE` before using 8K textures.
11. WebGPU: feature-detect (`navigator.gpu`, non-null adapter), handle `device.lost`, request only the limits and features you use, and keep a WebGL2 fallback.
12. Load 3D lazily: client-only dynamic import of the canvas, a poster image until ready, a progress UI from the loader; never block first paint on a 10 MB GLB.
13. Respect `prefers-reduced-motion` (stop auto-rotation and camera fly-throughs) and keep essential content available without WebGL.

Expert moves:
- Watch `renderer.info.render.calls` in a dev overlay; 2,000 calls needs batching, not shader tweaks.
- Decide CPU-bound vs GPU-bound first: halve DPR; if frame time drops a lot you are fill/fragment bound, if not, look at draw calls and JS.
- `gltf-transform optimize` defaults are a strong start (meshopt high, simplify error 0.0001, instancing at ≥ 5 copies, 2048 max texture); raise `--simplify-error` per asset class and eyeball the result.
- Instanced meshes cull as one object: compute a bounding sphere over all instances after updating them, or turn culling off for spread-out sets.
- Shadows cost a full extra render of casters per light: bake static shadows into lightmaps/AO and keep real-time shadows for the hero object.
- With WebGPURenderer, port effects to TSL instead of mixing renderers; two renderers on one page double memory and contexts. Large WebGL apps can move materials first: `WebGLRenderer.setNodesHandler()` renders TSL node materials on WebGL.
- Upgrade three in steps of at most 10 releases (deprecations live 10 releases) and screenshot-diff lit scenes at each step: r187 and r188 changed PMREM, AO and ambient lighting.

## Patterns
**R3F canvas for a product viewer (on-demand, capped DPR, compressed assets).**
```tsx
import { Canvas } from '@react-three/fiber';
import { useGLTF, Environment, Bounds, PerformanceMonitor } from '@react-three/drei';
function Model() {
  const { scene } = useGLTF('/models/chair.opt.glb', true, true); // Draco + meshopt decoders
  return <primitive object={scene} />;
}
export default function Viewer() {
  const [dpr, setDpr] = useState(1.5);
  return (
    <Canvas frameloop="demand" dpr={dpr} camera={{ fov: 35, position: [0, 1, 4] }}>
      <PerformanceMonitor onDecline={() => setDpr(1)} onIncline={() => setDpr(2)} />
      <Suspense fallback={null}><Bounds fit clip observe><Model /></Bounds><Environment preset="studio" /></Suspense>
    </Canvas>
  );
}
useGLTF.preload('/models/chair.opt.glb');
```
Load this component with a client-only dynamic import; KTX2 textures need a KTX2 loader extension configured once (see `gltf-pipeline.md`).

**Instancing 10,000 objects in one draw call (three).**
```js
const mesh = new THREE.InstancedMesh(geometry, material, count);
const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1);
for (let i = 0; i < count; i++) { p.set(x[i], y[i], z[i]); mesh.setMatrixAt(i, m.compose(p, q, s)); }
mesh.instanceMatrix.needsUpdate = true;
mesh.computeBoundingSphere();                    // culling covers all instances
scene.add(mesh);
```

**Asset build step.**
```bash
npx gltf-transform optimize src/chair.glb public/models/chair.opt.glb \
  --compress meshopt --texture-compress ktx2 --texture-size 2048
npx gltf-transform inspect public/models/chair.opt.glb
```
KTX2 output needs KTX-Software installed; without it use `--texture-compress webp` and accept higher VRAM.

**WebGPURenderer + TSL.**
```js
import * as THREE from 'three/webgpu';
import { positionLocal, normalLocal, sin, time } from 'three/tsl';
const renderer = new THREE.WebGPURenderer({ antialias: true });   // falls back to WebGL2
await renderer.init();
const mat = new THREE.MeshStandardNodeMaterial();
mat.positionNode = positionLocal.add(normalLocal.mul(sin(time).mul(0.05)));
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| 20 FPS with a simple-looking scene | thousands of draw calls (one mesh per object, many materials) | instancing/BatchedMesh, merge static meshes, shared materials |
| Hitch on first hover/click/camera move | shaders compiled on first use; textures uploaded late | `compileAsync`, preload textures, warm up materials |
| Periodic stutter while animating | allocations in `useFrame`/animate loop; React state per frame | scratch objects; refs; no `setState` |
| Mobile tab reloads or context lost | VRAM: uncompressed 4K textures, many render targets | KTX2, texture-size cap, fewer targets, dispose |
| KTX2 textures fail or look black | transcoder path wrong, `detectSupport(renderer)` missing | self-host Basis transcoder; call `detectSupport` |
| Huge first load | raw GLB with PNG textures | `gltf-transform optimize`; lazy load |
| Objects vanish at screen edges | instanced/batched bounds stale | `computeBoundingSphere()` after updates, or `frustumCulled = false` |
| Picking slow on dense meshes | brute-force raycast every pointer move | `three-mesh-bvh`; raycast only on demand; layers |
| Blank canvas with WebGPURenderer | render before `init()`, or WebGL-only material/composer used | `await renderer.init()`/`setAnimationLoop`; TSL + `RenderPipeline` |
| WebGPU page dies after GPU reset or sleep | `device.lost` unhandled | recreate device and resources on loss |
| Different look Safari vs Chrome | colour space/tone mapping or precision differences | see `../graphics-media/webgl-webgpu-shaders.md` |
| After upgrading to r188: AO weaker, fills shinier, probe-lit areas dark, imports fail | multi-bounce AO, ambient/hemisphere lights now add specular, `LightProbe` no longer lights, SSAO/GTAO/SAO/SSR/TAA passes and `GammaCorrectionShader` removed | re-tune AO and fill intensity; `Scene.environment` or `LightProbeGrid`; GTAO/SSAO nodes on WebGPURenderer, `OutputPass`/`setEffects()` on WebGL |
| Jank in Next.js navigation | canvas re-created per route | one canvas in a layout; cached assets |

## Security
General: `../security/MODULE.md`.
- User-uploaded models are untrusted: size and vertex/texture limits, validate glTF (`gltf-validator`), decode in a worker, never follow external URIs inside a glTF without an allowlist.
- Self-host decoders (Draco, Basis, meshopt) instead of loading them from third-party CDNs at runtime; pin versions and use SRI if you must.
- User-authored shaders (TSL/WGSL/GLSL) can hang the GPU: isolate them and time-box.
- Do not leak private data via `preserveDrawingBuffer` screenshots uploaded without consent.

## Performance
Measure: `renderer.info`, Chrome Performance panel (GPU track), Spector.js for WebGL frames, WebGPU timestamp queries where available, `r3f-perf` in R3F, real mid-range Android and an iPhone.
- Order of wins: draw calls → texture memory and resolution → overdraw/transparency → shadows and post → shader complexity → JS.
- LODs (`<Detailed>`, meshopt simplify) for large scenes; bake lighting for static environments; environment maps at modest resolution.
- Post-processing at reduced resolution, effects merged into few passes; decoders already parse in workers.

## Verify
| Check | Command / tool | Verdict |
|---|---|---|
| Asset budget | `npx gltf-transform inspect <file>`: compression ext present, max texture ≤ budget, size within budget | PASS/FAIL |
| Draw-call budget | Playwright page exposing `renderer.info.render.calls`/`triangles` after load; assert under budget | PASS/FAIL or NOT_RUN(unavailable) |
| Runtime errors | `node "${CLAUDE_SKILL_DIR}/kit/smoke.mjs" --browser` (blank canvas, console errors) | PASS/FAIL |
| Bundle | `node "${CLAUDE_SKILL_DIR}/kit/bundle.mjs"` (three/drei imports tree-shaken, canvas lazy) | PASS/FAIL |
| Visual | `node "${CLAUDE_SKILL_DIR}/kit/visual.mjs"` on a static camera with `frameloop="demand"` | PASS/FAIL |
| Gate | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` | PASS/FAIL |
Headless browsers may lack WebGPU or a GPU entirely: WebGPU paths and real frame times are NOT_RUN(unavailable) here; give the user the device list and the overlay to watch.

## Review checklist
- [ ] Draw calls and triangles measured on a weak device; within budget.
- [ ] Models optimized in the build (meshopt/Draco, KTX2, texture cap, prune); decoders self-hosted; `detectSupport` called.
- [ ] No allocations or `setState` in the frame loop; on-demand rendering for static scenes.
- [ ] Shaders/textures warmed before reveal; first interaction smooth.
- [ ] GPU resources disposed; one renderer/canvas reused across routes.
- [ ] DPR capped/adaptive; mobile transparency, shadows and post under control.
- [ ] WebGPU feature-detected with fallback and device-loss handling; no WebGL-only APIs on WebGPURenderer.
- [ ] Lazy-loaded canvas, poster, reduced-motion respected.

## Go deeper
- `gltf-pipeline.md`: open for the asset pipeline: export settings, gltf-transform commands and flags, Draco vs meshopt, KTX2 ETC1S vs UASTC, VRAM math, loaders and decoder hosting, validation in CI.
- `r3f-performance.md`: open for draw-call reduction (instancing, BatchedMesh, merging), LOD and culling, R3F patterns (events, demand rendering, Suspense, state), shadows/post cost, mobile GPU limits, profiling.
- `webgpu-compute.md`: open for raw WebGPU and three's WebGPU backend in depth: device limits, bind groups and buffer layout, compute passes and TSL compute, timestamps, error scopes, device loss, fallback strategy.

## Sources
- three.js WebGPURenderer manual: https://threejs.org/manual/pages/webgpurenderer.html
- three.js WebGPU post-processing (`RenderPipeline`): https://threejs.org/manual/pages/webgpu-postprocessing.html
- glTF Transform CLI: https://gltf-transform.dev/cli (flags read from `gltf-transform optimize -h`, v4.5.1)
- Meta draw-call and triangle guidance for mobile GPUs: https://developers.meta.com/horizon/documentation/web/webxr-perf-workflow/
- three.js Migration Guide: https://github.com/mrdoob/three.js/wiki/Migration-Guide ; New in WebGPU 146: https://developer.chrome.com/blog/new-in-webgpu-146
- npm registry 2026-12-21 (three 0.188.0, R3F 9.8.2, drei 10.7.9, three-mesh-bvh 0.10.1, gltf-transform 4.5.1): https://registry.npmjs.org/
