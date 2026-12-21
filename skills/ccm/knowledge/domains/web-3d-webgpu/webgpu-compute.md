# WebGPU in depth: limits, buffers, compute, TSL, robustness

> Read when: writing raw WebGPU (pipelines, bind groups, buffers, compute passes), using three.js `WebGPURenderer` compute or TSL beyond basic materials, profiling GPU passes, or deciding how to ship WebGPU with a fallback (core vs compatibility mode). Verified: 2026-12-21 (WebGPU spec source limits table, Chrome "New in WebGPU 146", three.js manual, migration guide and `webgpu_compute_particles` example). Shader basics (WGSL syntax, alignment of uniform structs, colour/alpha) are in `../graphics-media/webgl-webgpu-shaders.md`.

## Device setup with explicit limits
```js
const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
if (!adapter) return useWebGL2();
const want = 512 * 1024 * 1024;
const device = await adapter.requestDevice({
  requiredFeatures: adapter.features.has('timestamp-query') ? ['timestamp-query'] : [],
  requiredLimits: { maxStorageBufferBindingSize: Math.min(want, adapter.limits.maxStorageBufferBindingSize) },
});
device.lost.then((info) => { if (info.reason !== 'destroyed') rebuildEverything(); });
device.addEventListener('uncapturederror', (e) => report(e.error.message));
```
- Without `requiredLimits` you get the spec defaults, not the adapter's maximum. Spec defaults (core / compatibility mode): 4 bind groups; uniform binding 64 KiB / 16 KiB; storage binding 128 MiB; max buffer 256 MiB; 2D texture 8192 / 4096; invocations per workgroup 256 / 128 (x, y 256 / 128; z 64); 65,535 workgroups per dimension; 16 KiB workgroup storage; 8 storage buffers per stage (Dawn adapters may offer 16).
- Compatibility mode (Chrome 146+, Android on OpenGL ES 3.1 first): `requestAdapter({ featureLevel: 'compatibility' })` reaches older GPUs with the lower limits and a restricted feature subset; a Core-capable device still returns a Core adapter, so stay inside compatibility limits unless you request `core-features-and-limits`. Test both levels if you opt in.
- Ask for more only when needed and clamp to `adapter.limits`; requesting more than the adapter offers rejects the device.
- `powerPreference` is a hint; laptops may still give the integrated GPU.

## Resources
| Need | Buffer usage | Notes |
|---|---|---|
| Per-frame constants | `UNIFORM \| COPY_DST` | `queue.writeBuffer` each frame; one buffer with dynamic offsets (256-byte aligned) for many objects |
| Large arrays read/written by shaders | `STORAGE \| COPY_DST \| COPY_SRC` | `array<vec3f>` has a 16-byte stride: use `vec4f` or separate float arrays to match JS layout |
| Vertex/instance data | `VERTEX \| COPY_DST` | instance step mode for per-instance attributes |
| Indirect draws/dispatch | `INDIRECT \| STORAGE` | GPU-driven culling writes draw counts |
| Reading results on the CPU | separate `MAP_READ \| COPY_DST` staging buffer | `copyBufferToBuffer`, then `mapAsync(GPUMapMode.READ)`; never map every frame in the render loop |
- Upload with `queue.writeBuffer`/`writeTexture` (the browser handles staging); create buffers at their final size and reuse them, do not create per frame.
- Textures: `copyExternalImageToTexture` for images/canvases/video frames; generate mipmaps yourself (WebGPU has no automatic mipmap generation).
- Destroy (`buffer.destroy()`, `texture.destroy()`) explicitly when done: memory is reclaimed promptly instead of at GC time.
- Render targets used only inside one pass (MSAA color, depth for a single pass): `GPUTextureUsage.TRANSIENT_ATTACHMENT` (Chrome 146+) keeps them in tile memory on mobile GPUs instead of VRAM; feature-detect before using.

## Pipelines and bind groups
- Create pipelines with `createRenderPipelineAsync`/`createComputePipelineAsync` during loading to avoid main-thread stalls; cache by state key.
- `layout: 'auto'` is convenient for one pipeline; use explicit `GPUBindGroupLayout`s when bind groups are shared between pipelines (auto layouts are not compatible across pipelines).
- Group by update frequency: group 0 per frame (camera, time), group 1 per material, group 2 per object; fewer `setBindGroup` calls per draw.
- Record one command encoder per frame: compute passes (simulation, culling) then render passes; WebGPU tracks hazards between passes, not inside a single dispatch.

## Compute patterns
- Workgroup size 64 (1D) or 8x8 (2D) as a default; dispatch `Math.ceil(n / 64)` and guard `if (id.x >= n) { return; }`.
- Use `var<workgroup>` memory + `workgroupBarrier()` for reductions and tiled image filters; avoid atomics contention on a single address (reduce per workgroup first).
- Ping-pong buffers for simulations (read A write B, swap) instead of in-place updates with races.
- Particles: positions/velocities in storage buffers, update in compute, draw instanced reading the same buffer as `var<storage, read>` in the vertex shader; zero CPU readback.
- GPU culling: compute writes visible instance indices and an indirect draw count; `drawIndirect` consumes it.

## three.js WebGPURenderer specifics
- Import from `three/webgpu`, TSL from `three/tsl`; `await renderer.init()` or use `setAnimationLoop`; `forceWebGL: true` to test the fallback backend.
- `ShaderMaterial`, `RawShaderMaterial`, `onBeforeCompile` and `EffectComposer` are not supported: use node materials (`MeshStandardNodeMaterial`, `MeshBasicNodeMaterial`, ...) and TSL, and `RenderPipeline` with `pass(scene, camera)` for post-processing (`outputNode`, MRT via `setMRT(mrt({...}))`, `outputColorTransform = false` + `renderOutput()` for manual tone mapping placement).
- TSL compute (names verified against r188's `webgpu_compute_particles` example):
```js
import { Fn, instancedArray, instanceIndex, vec3 } from 'three/tsl';
const pos = instancedArray(count, 'vec3');
const step = Fn(() => { const p = pos.element(instanceIndex); p.addAssign(vec3(0, -0.01, 0)); })().compute(count);
renderer.setAnimationLoop(() => { renderer.compute(step); renderer.render(scene, camera); });
material.positionNode = pos.toAttribute();   // instanced draw reads the storage buffer
```
- Compute support on the WebGL2 fallback backend is limited: test the fallback path explicitly before promising a compute feature to all users.
- The manual still calls WebGPURenderer experimental and notes WebGLRenderer can be faster for some scenes: benchmark your scene on both before migrating.
- Since r181 `renderAsync()`/`computeAsync()` (and other `*Async` helpers) are deprecated: initialize once (`setAnimationLoop` or `await renderer.init()`), then call the sync methods (probe `webgpu-renderer-used-before-init`). `PostProcessing` was renamed `RenderPipeline` in r183; the upcoming r189 moves the `onProgress` of pre-compilation methods into an `options` argument.
- Migration path for large WebGL codebases: `WebGLRenderer.setNodesHandler(WebGLNodesHandler)` renders TSL node materials on WebGLRenderer, and `WebGLRenderer.setEffects([...])` (requires `outputBufferType: HalfFloatType` or `FloatType`; no `OutputPass` needed) replaces simple `EffectComposer` chains, so materials can move to TSL before the renderer switch.

## Profiling and errors
- `timestamp-query` feature: add `timestampWrites` to pass descriptors, `resolveQuerySet` into a buffer, copy to a mappable buffer, read every N frames; values are quantized by browsers for privacy, so compare averages.
- Error scopes during development: `device.pushErrorScope('validation')` before a suspicious block, `await device.popErrorScope()` after; validation errors are async and otherwise only reach `uncapturederror`.
- Label everything (`label:` on buffers, pipelines, passes): browser error messages and captures use the labels.
- Captures: Chrome supports frame capture through external tools on some platforms; for logic bugs, read back small debug buffers instead.

## Shipping strategy
| Situation | Choice |
|---|---|
| Content must work everywhere | WebGL2 primary, WebGPU enhancement behind detection |
| Compute is the product (simulation, ML-ish effects) | WebGPU required; clear "unsupported browser" page with alternatives |
| three.js project starting now | WebGPURenderer if you need compute/TSL features and accept its experimental status; otherwise WebGLRenderer |
| Need to support Linux broadly or older Firefox | WebGL2 path is mandatory (support still partial there, 2026-12) |
- Device loss happens (driver updates, GPU resets, laptops switching GPUs, long sleeps): recreate device, pipelines, buffers and textures from source data; keep that code path tested by calling `device.destroy()` in a debug build.
- Background tabs throttle `requestAnimationFrame`; long compute jobs should be chunked so the page stays responsive.

## Symptom → first three checks
| Symptom | Check first |
|---|---|
| `requestDevice` rejects | requested limit/feature above adapter's; typo in feature name |
| Garbage values in storage buffer | `vec3f` 16-byte stride vs JS packing; struct padding; wrong byte offset in `writeBuffer` |
| Compute result all zeros | dispatch count too small; guard clause wrong; reading the buffer before `onSubmittedWorkDone`/`mapAsync` resolves |
| Bind group creation error | `layout: 'auto'` reused across pipelines; binding type mismatch (uniform vs storage) |
| Works on desktop, fails on Android | limits differ (smaller storage bindings, fewer storage buffers per stage); `shader-f16` assumed |

## Sources
- https://threejs.org/manual/pages/webgpurenderer.html
- https://threejs.org/manual/pages/webgpu-postprocessing.html
- WebGPU specification (W3C), limits and APIs: https://www.w3.org/TR/webgpu/ ; spec source limits table: https://github.com/gpuweb/gpuweb/blob/main/spec/index.bs (facts)
- New in WebGPU 146 (compatibility mode, transient attachments): https://developer.chrome.com/blog/new-in-webgpu-146 (facts)
- three.js migration guide: https://github.com/mrdoob/three.js/wiki/Migration-Guide (facts)
