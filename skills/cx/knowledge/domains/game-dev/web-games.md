# Web games: Phaser, PixiJS, three.js, Babylon.js in the browser

> Read when: building or fixing a browser game or interactive 3D/2D canvas (Phaser 4, PixiJS 8, three.js, Babylon.js, plain canvas/WebGL/WebGPU), porting a Phaser 3 project, chasing memory growth, input/audio/mobile issues, saves in the browser, or shipping to itch.io/web portals. Verified: 2026-12-21 (Phaser migration guide, three.js manual, MDN storage; npm: phaser 4.3.0, pixi.js 8.24.0, three 0.188.0, @babylonjs/core 9.40.0).

## Pick the stack
| Game | Default | Why |
|---|---|---|
| 2D arcade/puzzle/platformer | Phaser 4 | scenes, arcade/matter physics, input, audio unlock, loader, tweens built in |
| 2D UI-heavy, custom engine, many sprites | PixiJS 8 (renderer only) | you own the loop, physics and audio |
| 3D, custom look | three.js (`WebGLRenderer` for WebGL 2 apps; `WebGPURenderer` from `three/webgpu` when you need compute/TSL) | smallest core, huge examples |
| 3D with physics/GUI/inspector included | Babylon.js | batteries included, stable API |
| Tiny jam game | plain canvas 2D + fixed-step loop | zero bundle cost |
Keep game logic (state, rules, physics step) in plain TS modules with no engine imports where you can: unit-testable headless, portable between engines.

## Phaser 3 -> 4 traps (official migration guide)
- WebGL is the default; Canvas renderer exists but is deprecated.
- Custom pipelines are gone: rewrite as render nodes (`RenderConfig#renderNodes`). `setPipeline('Light2D')` -> `setLighting(true)` (lights gain `z`).
- `preFX`/`postFX` -> filters (`obj.filters.internal` / `.external`); `BitmapMask` removed -> `filters.internal.addMask(mask)`; Bloom/Shine/Circle FX -> `Actions.AddEffectBloom()`, `Actions.AddEffectShine()`, `Actions.AddMaskShape()`.
- `setTintFill()` removed -> `setTint(c).setTintMode(Phaser.TintModes.FILL)`.
- `Geom.Point` removed -> `Vector2` (fix `instanceof` checks); `Math.PI2` removed, `Math.TAU` = 2 PI; `Struct.Set/Map` -> native `Set`/`Map`.
- Texture Y=0 is now the bottom (GL orientation): re-encode compressed textures flipped; custom shaders change.
- `Camera#matrix` excludes position (now `matrixExternal`, combined in `matrixCombined`): code reading camera matrices breaks.
- `roundPixels` defaults to false (pixel-art games: set it, or per object `vertexRoundMode`).
- `DynamicTexture`/`RenderTexture` need `.render()` to flush draws; `Mesh`, `Plane`, Camera3D/Layer3D removed; bundled Spine plugins frozen (use Esoteric's plugin).
Port order: get it booting with the renderer change, then FX/masks, then shaders, then pixel rounding; screenshot-compare key scenes before/after.

## three.js specifics
- `WebGPURenderer` initializes asynchronously: use `renderer.setAnimationLoop(fn)` (waits for init) or `await renderer.init()` before the first render if you use your own `requestAnimationFrame`. It falls back to a WebGL 2 backend automatically; `forceWebGL: true` to test that path.
- `ShaderMaterial`, `RawShaderMaterial`, `onBeforeCompile` and `EffectComposer` passes do not work with `WebGPURenderer`: port to node materials/TSL and node post-processing, or stay on `WebGLRenderer` (still the recommended choice for pure WebGL 2 apps).
- Nothing is garbage-collected on the GPU: on removal call `geometry.dispose()`, `material.dispose()`, each texture's `dispose()`, render targets' `dispose()`; traverse children. Watch `renderer.info.memory` (geometries/textures counts) across level loads: it must return to baseline.
- Share geometries and materials between instances; thousands of copies -> `InstancedMesh` (one draw call); merge static meshes.
- Assets: glTF/GLB with `GLTFLoader`; compress meshes with Draco (`DRACOLoader`) or meshopt (`MeshoptDecoder`); textures as KTX2/Basis (`KTX2Loader` with `setTranscoderPath` + `detectSupport(renderer)`) to cut VRAM and upload hitches; host the decoder files yourself.
- Color: set `texture.colorSpace = THREE.SRGBColorSpace` for color maps loaded manually (glTF loader does it); wrong color space = washed-out or too-dark scenes.
- Cap pixel ratio: `renderer.setPixelRatio(Math.min(devicePixelRatio, 2))`; resize from a `ResizeObserver` on the canvas, not only `window.resize`.

## PixiJS 8 specifics
- `const app = new Application(); await app.init({ ... })`: init is async in v8; code that touches `app.renderer` before it resolves fails.
- Prefer spritesheets/atlases (one texture, batched draws); destroy with `sprite.destroy()` and `Assets.unload(key)` for level assets; `texture.destroy(true)` only when nothing else shares the base.
- Text is expensive to update every frame: use `BitmapText` for scores/timers.

## Loop, timing, tabs
- `requestAnimationFrame` is paused in background tabs and timers are throttled heavily: on `visibilitychange` to hidden, pause the sim and audio; on return, reset the accumulator instead of simulating the gap (MODULE fixed-step pattern clamps it).
- High-refresh displays (120/144 Hz) call rAF more often: all motion in the fixed step or scaled by delta.
- Long tasks (> 50 ms) cause visible hitches: chunk level generation, decode images with `createImageBitmap` off the main thread, move pathfinding/procgen to a Web Worker (transfer `ArrayBuffer`s, do not clone big objects).

## Input
- Use Pointer Events for mouse+touch+pen; `touch-action: none` on the canvas stops scroll/zoom stealing gestures; `setPointerCapture` for drags that leave the canvas.
- Movement keys by `event.code` (physical position: `KeyW`), not `event.key`: AZERTY (common in Algeria and France) puts Z where W is, and `code` keeps WASD in the same place. Show the player's actual key label via `navigator.keyboard.getLayoutMap()` where available (Chromium), fall back to the code name.
- Gamepad API must be polled each frame (`navigator.getGamepads()` returns snapshots in Chromium): read it inside the loop, not once; handle `gamepadconnected`/`disconnected`; standard mapping indices only when `gamepad.mapping === "standard"`.
- Prevent default on game keys (arrows/space scroll the page) only while the game has focus.

## Audio
- Audio contexts start suspended until a user gesture: create or `resume()` in the first `pointerdown`/`keydown` (Phaser and Howler handle unlock; custom code must). Show a "tap to start" screen on mobile.
- Decode once, reuse buffers; many short SFX via Web Audio buffers, music via a streamed `<audio>` element or a buffer you keep; cap simultaneous instances of the same SFX.
- Provide mute and volume and remember them; pause on `visibilitychange`.

## Saves and storage in the browser
| Storage | Use | Limits and traps |
|---|---|---|
| `localStorage` | small settings, one small save | synchronous (blocks frame), ~5 MiB per origin, throws `QuotaExceededError` (wrap in try/catch) |
| IndexedDB | saves, replays, cached level data | async; use a tiny wrapper; version your schema |
| Cache Storage / service worker | offline assets | invalidate by versioned URLs |
- Safari (tracking prevention on) deletes script-written storage for origins with no user interaction in the last seven days of browser use: offer cloud save or an export/import save code for anything players care about.
- Call `navigator.storage.persist()` after the player has invested (Chromium/Firefox then skip LRU eviction for the origin); check `navigator.storage.estimate()` before large caches.
- Saves keep the MODULE rules: versioned JSON, migrations, validation on load. A game on a portal iframe may get partitioned storage: test inside the portal.

## Mobile web
- Use `dvh`/`svh` units or `visualViewport` for full-height layouts (browser bars change height). Feature-detect the Fullscreen API (iPhone Safari support is limited) and Screen Orientation lock (usually only in fullscreen); design for both orientations or show a rotate prompt.
- Thermal throttling: test 10+ minutes on a mid-range Android; cap DPR, cap frame rate to 60 when the game does not need more, reduce particles dynamically when frame time exceeds budget.
- Memory ceilings on mobile browsers are low: a tab crash with no error usually means GPU/JS memory; check texture sizes (a 4096x4096 RGBA texture is 64 MiB uncompressed, about 85 MiB with mipmaps) and disposal.

## Networking from the browser
- WebSocket = TCP: one lost packet stalls everything behind it (head-of-line blocking). Fine for turn-based and slower action; for fast action use WebRTC DataChannels with `ordered: false, maxRetransmits: 0` or WebTransport datagrams where supported (feature-detect).
- Server stays authoritative (MODULE rule 7); validate message size and rate per connection; never trust client-sent scores (probe `client-reports-outcome`).

## Shipping
- First load budget: show something interactive fast; lazy-load audio and later levels; hash asset filenames and cache them long.
- Threads/`SharedArrayBuffer` need cross-origin isolation (COOP `same-origin` + COEP `require-corp`/`credentialless`); many portals and itch.io embeds cannot set these: ship a single-threaded build unless you control headers.
- Build a zip with `index.html` at the root and relative asset paths (portals serve from subpaths); test the zip from a static server on a subpath, not from the dev server.
- Gate: `kit/smoke.mjs --browser` (no console errors, canvas not blank), `kit/bundle.mjs` (first-load size), sim unit tests headless, one manual playtest note.

## Symptom -> first three checks
| Symptom | Check |
|---|---|
| Memory climbs each level | missing `dispose()`/`destroy()`; listeners added per level never removed; textures cached by unique URL |
| Black screen only on some phones | WebGPU path without fallback; texture too large for `MAX_TEXTURE_SIZE`; shader precision (`highp`) |
| Stutter every few seconds | GC from per-frame allocations; texture uploads mid-game (preload); long tasks from JSON parsing |
| Works locally, broken on itch.io | absolute asset paths; case-sensitive filenames; missing COOP/COEP for threads |
| Keys wrong for French players | `event.key` instead of `event.code` |
| No sound on iPhone | context not resumed in a gesture; first sound played before unlock |

## Sources
- Phaser v3 to v4 migration guide: https://raw.githubusercontent.com/phaserjs/phaser/HEAD/changelog/v4/4.0/MIGRATION-GUIDE.md (Phaser is MIT; facts, own words)
- three.js manual, WebGPURenderer: https://threejs.org/manual/en/webgpurenderer (MIT; facts)
- MDN, Storage quotas and eviction criteria: https://developer.mozilla.org/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria (CC-BY-SA 2.5; facts only)
