# WebXR in three.js, R3F, A-Frame and Babylon

> Read when: writing or fixing a browser VR/AR experience: session setup, reference spaces, input sources and hands, hit test and anchors, DOM overlay, layers, framebuffer scaling and foveation, per-browser support (Quest Browser, Chrome on Android/Android XR, visionOS Safari), and automated tests with IWER.

## Session lifecycle (raw API)
1. `navigator.xr` exists only in secure contexts; `await navigator.xr.isSessionSupported('immersive-vr' | 'immersive-ar')` decides whether to show the button.
2. `requestSession(mode, { requiredFeatures, optionalFeatures, domOverlay })` must run inside a user gesture handler.
3. On start: create an `XRWebGLLayer` (or WebXR Layers / WebGPU binding where supported), request the reference space, start `session.requestAnimationFrame`.
4. Each frame: `frame.getViewerPose(refSpace)`; render one view per `pose.views` entry with its projection and viewport.
5. Handle `end` (user took the headset off, system menu) and `visibilitychange` (`visible`, `visible-blurred`, `hidden`): pause gameplay and audio when not `visible`.
Libraries wrap steps 3-4; you still own 1, 2 and 5.

## Reference spaces
| Space | Use |
|---|---|
| `viewer` | head-relative; hit-test source for "where am I looking" |
| `local` | seated, origin near the head at session start |
| `local-floor` | standing, origin on the floor; default for room-scale content in libraries |
| `bounded-floor` | play-area bounds available (`boundsGeometry`) |
| `unbounded` | large-scale AR walking (where supported) |
Request with a fallback chain: try `bounded-floor`, then `local-floor`, then `local` (and add a height offset). Listen for `reset` on the space and re-place content relative to the new origin.

## Input sources
- `targetRayMode`: `tracked-pointer` (controllers, hands with pointer), `transient-pointer` (visionOS pinch; exists only while pinching; ray begins at gaze), `gaze` (head-only devices), `screen` (phone AR taps).
- `targetRaySpace` = pointing ray; `gripSpace` = where a held object sits (for visionOS pinch: the pinching fingers).
- Events: `selectstart`/`select`/`selectend`, `squeezestart`/`squeeze`/`squeezeend`, `inputsourceschange`. Key state by the `XRInputSource` object, never by array index: with hand tracking enabled on visionOS, transient inputs appear after the two persistent hand inputs.
- Gamepad state: `inputSource.gamepad` follows the `xr-standard` mapping (trigger 0, squeeze 1, touchpad/thumbstick axes); poll per frame.
- Hands: `inputSource.hand` (25 joints) when `hand-tracking` was granted; `frame.getJointPose`/`fillPoses` per frame; joint data only with the user's permission.
- Profiles: `inputSource.profiles` names the device for controller models (`@webxr-input-profiles/motion-controllers`); three.js `XRControllerModelFactory` and `XRHandModelFactory` load them.

## three.js specifics (r188)
- `renderer.xr.enabled = true`; `renderer.setAnimationLoop(fn)`; `VRButton`/`ARButton`/`XRButton.createButton(renderer, sessionInit)` from `three/addons/webxr/`.
- `renderer.xr.getController(i)` (ray space) and `getControllerGrip(i)` (grip space) are `Group`s you add to the rig; they dispatch `selectstart`, `select`, `connected` (with `event.data` = the input source). Read `event.data.targetRayMode` on `connected` instead of assuming controller hardware.
- Camera in XR: the renderer overwrites the camera pose from the headset; put the camera inside a `Group` ("rig") and move/rotate the rig for teleport and snap turn.
- `renderer.xr.setFramebufferScaleFactor(0.8-1.0)` before the session starts; `renderer.xr.setFoveation(0..1)` for fixed foveation where supported.
- `WebGPURenderer` XR support: check the current three.js release notes before choosing it for XR; `WebGLRenderer` is the proven XR path.
- r187: the XR camera's transform and projection come from the first sub-camera (left eye in stereo): code that raycasts or places UI from `renderer.xr.getCamera()` shifts by half the IPD; use the viewer pose or the rig for gaze rays. r188: `XREstimatedLight.lightProbe` is a 1x1x1 `LightProbeGridWebGL` with no `sh` property, and plain `LightProbe` no longer lights anything.
- Shadows, post-processing and transmission materials are expensive per eye; budget them explicitly.

## React Three Fiber: `@react-three/xr` 6
- Create a store with `createXRStore()` and wrap the scene in `<XR store={store}>`; enter with `store.enterVR()`/`store.enterAR()` from a button.
- Default controllers, hands and pointer events are provided; R3F pointer events (`onClick`, `onPointerDown`) work with XR rays, which keeps UI code shared between 2D and XR.
- Teleport and locomotion helpers exist in the package; still keep comfort defaults (teleport, snap turn).
- Mutate refs in `useFrame`, never React state per frame (see `../web-3d-webgpu/MODULE.md`).
- Licence: the npm entry says "SEE LICENSE IN LICENSE"; read it in the repo before shipping commercially.

## A-Frame 1.8 and Babylon.js 9
- A-Frame: entity-component-system in HTML; `vr-mode-ui`, `webxr` system with `requiredFeatures`/`optionalFeatures`, `hand-tracking-controls`, `laser-controls`; write logic as components with `tick(time, delta)`, never allocate in `tick`.
- Babylon: `await scene.createDefaultXRExperienceAsync({ floorMeshes: [ground], optionalFeatures: true })` returns a helper with teleportation, pointer selection and hand tracking features (`featuresManager.enableFeature(...)`); good default comfort behaviour out of the box.

## AR features
| Feature | Session feature string | Notes |
|---|---|---|
| Hit test | `hit-test` | `requestHitTestSource({ space: viewerSpace })` per frame results; transient sources for screen taps |
| Anchors | `anchors` | `hitResult.createAnchor()` or `frame.createAnchor(pose, space)`; update from `frame.trackedAnchors` |
| DOM overlay | `dom-overlay` | HTML UI over phone AR; one root element; `beforexrselect` to stop taps passing through |
| Light estimation | `light-estimation` | `session.requestLightProbe()`; spherical harmonics for lighting |
| Depth sensing | `depth-sensing` | occlusion; requires preferences for usage/format at session request |
| Plane/mesh detection | `plane-detection`, `mesh-detection` | support varies by browser and device: detect, do not assume |
| Camera access | `camera-access` | raw camera frames; highly sensitive |
Android XR's Chrome lists AR module, hit test, hand input, anchors, depth sensing, light estimation and gamepads as supported (Android developer docs, 2026-12); each prompts for its own permission and permissions persist per domain.

## Browser and device matrix (check before promising)
| Runtime | VR | AR (passthrough) | Notes |
|---|---|---|---|
| Meta Quest Browser | yes | `immersive-ar` passthrough | best-supported WebXR target; profile with OVR Metrics + remote DevTools |
| Chrome on Android XR | yes | yes | hand input default; permissions per feature |
| Chrome on Android phones | limited, do not rely on it | `immersive-ar` with ARCore | most WebAR users are here |
| Safari on visionOS | `immersive-vr` | not supported | transient-pointer pinch input |
| Safari on iPhone/iPad | no WebXR | no WebXR | use USDZ Quick Look via `<model-viewer>` or native ARKit |
| Desktop Chrome/Edge + PC VR runtime | yes (OpenXR) | no | |

## Testing
- IWER (`iwer`, MIT) injects a WebXR implementation: create an emulated device (Quest-class), install the runtime, then script poses and select events; runs in headless Chromium for CI.
- The Immersive Web Emulator browser extension uses the same runtime for manual debugging on desktop.
- Remote debugging: Quest Browser via `chrome://inspect` over USB/ADB; Android XR Chrome likewise; Safari Web Inspector for visionOS.
- Keep a 2D fallback (orbit controls) so the page works and is testable without XR.

## Symptom → first three checks
| Symptom | Check first |
|---|---|
| Button says "not supported" on Quest | page not HTTPS; `requiredFeatures` includes something unsupported; inside an iframe without `allow="xr-spatial-tracking"` |
| Controllers visible but clicks do nothing | listeners on the wrong object (session vs controller group); index-based logic; select events consumed by DOM overlay |
| Wrong scale or floor height | units not meters; `local` vs `local-floor`; rig offset applied twice |
| FPS halves in XR only | per-eye costs (shadows, post, transmission); framebuffer scale > 1; no instancing |
| AR placement jumps | no anchors; using the first hit on noisy geometry; tracking state ignored |

## Sources
- https://webkit.org/blog/15162/introducing-natural-input-for-webxr-in-apple-vision-pro/
- https://developer.android.com/develop/xr/develop-with-webxr
- https://developer.apple.com/forums/thread/826845
- https://developers.meta.com/horizon/documentation/web/webxr-perf-workflow/
- https://registry.npmjs.org/ (re-checked 2026-12-21: three 0.188.0, @react-three/xr 6.6.32, aframe 1.8.0, @babylonjs/core 9.40.0, iwer 2.9.2)
- three.js Migration Guide r186-r188 (XR camera, XREstimatedLight): https://github.com/mrdoob/three.js/wiki/Migration-Guide
