# glTF asset pipeline: export, compress, load, validate

> Read when: preparing 3D models for the web (Blender/Maya/CAD exports, scans, marketplace assets), choosing Draco vs meshopt and KTX2 modes, computing VRAM budgets, wiring loaders and decoders in three.js/R3F/Babylon, or adding asset checks to CI.

## Export from the DCC tool
- Format: glTF 2.0 binary (`.glb`), Y-up, meters, +Z forward conventions handled by the exporter; apply transforms/scale before export.
- Materials: metallic-roughness PBR; pack occlusion/roughness/metalness into one ORM texture (R=AO, G=roughness, B=metalness) as glTF expects.
- One material per distinct look; exporters create a material per object if you let them, which multiplies draw calls.
- Name meshes and nodes meaningfully: code finds parts by name (configurator variants), and `join` keeps named nodes separate unless told otherwise (`--join-named`).
- Animations: bake constraints, export only needed actions; resample later.
- CAD and scans: decimate before export (CAD tessellation and photogrammetry produce millions of triangles); scans need retopology or heavy simplification plus baked normal maps.

## glTF Transform (CLI 4.5.1)
`optimize` runs the common chain in one command. Flags and defaults (from `gltf-transform optimize -h`):
| Flag | Default | Meaning |
|---|---|---|
| `--compress` | `meshopt` | `draco`, `meshopt`, `quantize` or `false` |
| `--meshopt-level` | `high` | `medium` or `high` |
| `--texture-compress` | `auto` | `ktx2` (VRAM), `webp`/`avif` (transfer size), `auto` keeps format |
| `--texture-size` | 2048 | max texture dimension |
| `--simplify` / `--simplify-error` / `--simplify-ratio` | true / 0.0001 / 0 | meshoptimizer simplification; error as a fraction of mesh extent |
| `--weld` | true | required before simplify |
| `--instance` / `--instance-min` | true / 5 | GPU instancing for repeated meshes (EXT_mesh_gpu_instancing) |
| `--flatten`, `--join`, `--join-meshes`, `--join-named` | true | flatten hierarchy, merge meshes to cut draw calls |
| `--palette` / `--palette-min` | true / 5 | merge simple materials into palette textures |
| `--prune`, `--prune-attributes`, `--prune-solid-textures` | true | drop unused data; solid-colour textures become factors |
| `--resample` | true | lossless keyframe dedup for animations |
Individual commands exist for finer control: `draco`, `meshopt`, `simplify`, `weld`, `quantize`, `instance`, `flatten`, `join`, `prune`, `dedup`, `resample`, `etc1s`, `uastc`, `webp`, `avif`, `inspect`.

Typical per-class recipes:
- Product hero model: `optimize --compress meshopt --texture-compress ktx2 --texture-size 2048 --simplify false` (keep silhouette), then `uastc --slots "{normalTexture}"` for normals if banding shows.
- Background/environment props: `optimize ... --simplify-error 0.001 --texture-size 1024`.
- Configurator with variant parts: `--join false` or `--join-named false` so named parts stay addressable.
- Animated characters: `--simplify false` (skinning artefacts), meshopt (compresses animation too).
KTX2 commands need KTX-Software (`ktx`/`toktx`) installed on the build machine; CI images must include it.

## Draco vs meshopt
| | Draco (`KHR_draco_mesh_compression`) | meshopt (`EXT_meshopt_compression`) |
|---|---|---|
| Ratio on static geometry | often smallest | close, especially with gzip/brotli on top |
| Decode speed | slower (WASM decoder, worker) | very fast |
| Animation/morph data | no | yes |
| Decoder size | larger | small |
Default to meshopt; choose Draco when a partner pipeline requires it or for very large static meshes where bytes dominate.

## Textures and VRAM math
| Texture 2048² | VRAM (no mips) | with mips (+33%) |
|---|---|---|
| RGBA8 (PNG/JPEG/WebP decoded) | 16.8 MB | 22.4 MB |
| BC7 / ASTC 4x4 (from UASTC) | 4.2 MB | 5.6 MB |
| BC1 / ETC1 (from ETC1S, opaque) | 2.1 MB | 2.8 MB |
- WebP/AVIF/JPEG shrink downloads but decode to RGBA8 in VRAM; KTX2/Basis stays compressed on the GPU.
- ETC1S: small files, fast transcode, visible blockiness on smooth gradients and normals. UASTC: larger files (apply zstd supercompression), near-lossless, good for normals.
- Normal maps: UASTC, no sRGB; colour maps: sRGB; data maps (ORM): linear. glTF loaders set colour spaces correctly; manual loading does not (see `../graphics-media/webgl-webgpu-shaders.md`).
- Power-of-two sizes for mipmaps and compressed formats on older GPUs; the CLI resize keeps that.
- Mobile ceiling: check `renderer.capabilities.maxTextureSize`; 4096 is common on phones, 8K textures can fail outright.

## Loading in three.js
```js
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
const draco = new DRACOLoader().setDecoderPath('/decoders/draco/');          // self-hosted
const ktx2 = new KTX2Loader().setTranscoderPath('/decoders/basis/').detectSupport(renderer);
export const gltfLoader = new GLTFLoader().setDRACOLoader(draco).setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
```
- One loader instance per app (decoders spin up workers); dispose `draco`/`ktx2` on teardown.
- Copy decoder files from `node_modules/three/examples/jsm/libs/{draco,basis}` into your public folder in the build so versions match three.
- R3F/drei: `useGLTF(url, true, true, (loader) => loader.setKTX2Loader(ktx2))` to add KTX2; `useGLTF.preload(url)` for above-the-fold assets.
- Babylon: KTX2 and Draco/meshopt decoders are configured on its loader plugins; host the decoder files yourself as well.

## Streaming and loading UX
- Split heavy scenes into multiple GLBs and load by priority (hero first, environment later); show a poster image rendered from the same camera.
- HTTP: serve `.glb` and `.ktx2` with long-lived immutable caching and versioned names; brotli/gzip helps meshopt and JSON chunks, not KTX2 with zstd.
- Progress: `LoadingManager`/drei `useProgress`; fake progress hides stalls and frustrates users.

## Validation in CI
- `gltf-validator` (Khronos) for spec errors on every committed asset.
- `gltf-transform inspect` output parsed in a script: fail if any texture exceeds the budget, if compression extensions are missing, or if total size exceeds the page budget.
- Visual diff: render each asset from a fixed camera with `frameloop="demand"` and compare against a baseline after optimization changes.

## Symptom → first three checks
| Symptom | Check first |
|---|---|
| Model invisible after optimize | `join`/`flatten` merged animated or variant nodes; scale/units; materials with `alphaMode` changed by palette |
| Faceted or broken normals | `simplify` too aggressive, missing `weld`, quantization of normals |
| Texture seams/blockiness | ETC1S on normals or gradients: switch slot to UASTC |
| "THREE.DRACOLoader: Decoder not found" | decoder path wrong or not copied to public folder |
| KTX2 black on iOS | `detectSupport` missing; transcoder version mismatch with three |

## Sources
- https://gltf-transform.dev/cli (plus `optimize -h` and `etc1s -h` output of @gltf-transform/cli 4.5.1)
- https://threejs.org/manual/pages/webgpurenderer.html
- https://registry.npmjs.org/ (three 0.188.0, @gltf-transform/cli 4.5.1, meshoptimizer 1.3.0; re-checked 2026-12-21)
