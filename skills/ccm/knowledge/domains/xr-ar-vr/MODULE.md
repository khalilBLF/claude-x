# XR: VR, AR and mixed reality

> Load when: immersive or spatial apps: WebXR (`navigator.xr`, `requestSession`, `immersive-vr`/`immersive-ar`), three.js `renderer.xr`, `@react-three/xr`, A-Frame, Babylon.js XR, Unity XR (OpenXR, XR Interaction Toolkit, XR Hands, AR Foundation), Meta Quest, Apple Vision Pro/visionOS (RealityKit), Android XR, ARKit/ARCore phone AR, WebAR, hit test, anchors, hand tracking, passthrough, comfort, frame-time budgets. Skip when: flat 3D on a screen (`../web-3d-webgpu/MODULE.md`), game loop and netcode basics (`../game-dev/MODULE.md`), 360 video delivery (`../video-streaming/MODULE.md`). Pairs with: `../web-3d-webgpu/MODULE.md`, `../game-dev/MODULE.md`, `../mobile/MODULE.md`, `../performance/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Target devices and modes: Quest 3/3S, Vision Pro, Android XR headsets, phones (ARKit/ARCore), desktop PC VR; VR only, passthrough MR, or phone AR. Each has a different input model and budget.
2. Display rate and budget per device: 72/90/120 Hz → 13.9/11.1/8.3 ms per frame for CPU and GPU separately.
3. Stack and versions: `npm ls three @react-three/xr aframe @babylonjs/core iwer`; Unity `Packages/manifest.json` (`com.unity.xr.openxr`, `com.unity.xr.interaction.toolkit`, `com.unity.xr.hands`, `com.unity.xr.arfoundation`), `ProjectSettings/ProjectVersion.txt`; Xcode project for visionOS.
4. Session setup: `requestSession` mode and `requiredFeatures` vs `optionalFeatures`, reference space type, fallback when unsupported or denied.
5. Input handling: which `targetRayMode`s are handled (`tracked-pointer`, `transient-pointer`, `gaze`, `screen`), hard-coded controller indices, hand tracking.
6. Who moves the camera: code touching the XR camera transform vs a rig/origin; locomotion and turning options.
7. Frame loop: `renderer.setAnimationLoop` vs `requestAnimationFrame`; physics step vs display rate; synchronous loads during a session.
8. Profiling access: OVR Metrics Tool, RenderDoc for Oculus, Unity Profiler on device, `chrome://inspect`.

## Defaults
| Choice | Default (verified 2026-12) | When to deviate |
|---|---|---|
| Web XR stack | three.js r188 `renderer.xr`; `@react-three/xr` 6.6 in R3F apps | A-Frame 1.8 for declarative scenes; Babylon.js 9 `createDefaultXRExperienceAsync` for batteries-included |
| Native cross-device | Unity 6.7 LTS + OpenXR + XR Interaction Toolkit 3.5 + XR Hands; AR Foundation 6.5 for phones; Vulkan on Quest (Meta: GLES is legacy) | Unreal with OpenXR for high-end PC VR; Godot 4.8 OpenXR for open source (set the XR camera current) |
| OpenXR | 1.1 (SDK 1.1.65, 2026-10-16) | vendor SDKs only for features OpenXR lacks |
| Apple Vision Pro | native SwiftUI + RealityKit; Safari WebXR `immersive-vr` with `transient-pointer` input | Unity needs Pro/Enterprise/Industry for visionOS; WebXR `immersive-ar` is not supported in visionOS (Apple forum reply, 2026) |
| Android XR | Chrome WebXR (AR module, hit test, hand input as default input, anchors, depth sensing, light estimation); Jetpack XR or Unity OpenXR natively | |
| Phone AR on web | WebXR `immersive-ar` + hit test on Android Chrome; iOS Safari has no WebXR: `<model-viewer>` with USDZ Quick Look, or a native app | 8th Wall: hosted services closed in 2026; engine open-sourced (MIT) with SLAM only in a binary-licensed engine build |
| Testing without a headset | IWER 2.9 (Meta's WebXR emulation runtime, MIT) / Immersive Web Emulator; Android XR emulator | device testing before release, always |
| Locomotion | teleport + snap turn by default; smooth move/turn as opt-in with vignette | seated or room-scale experiences need none |
| Budgets (Meta, Quest 3/3S) | draw calls ~200-300 busy, 400-600 medium, 700-1000 light scenes; 1.3-1.8M triangles per frame | Quest 2/Pro: 80-300 draws, 0.75-1M tris |

## Rules
1. Hold the display rate on the weakest target device; a missed frame in a headset is judder, and judder is nausea. Interactive Quest apps must reach at least 72 FPS (Meta).
2. Never move or rotate the user's view without their input: no camera animation, shake, forced turns, or acceleration they did not start; move a rig/origin, never the XR camera.
3. In three.js drive the loop with `renderer.setAnimationLoop`; the session's frame callback replaces `window.requestAnimationFrame`, which does not run per XR frame.
4. Put only truly essential features in `requiredFeatures`; everything else (`hand-tracking`, `hit-test` where you have a fallback, `layers`, `anchors`, `depth-sensing`, `dom-overlay`) goes in `optionalFeatures`, then check what the session granted.
5. Show "Enter VR/AR" only after `navigator.xr.isSessionSupported(mode)` resolves true, and handle `requestSession` rejection (unsupported, permission denied) with a visible message.
6. Handle every input mode: `tracked-pointer` controllers and hands, `transient-pointer` (visionOS pinch: the ray starts at gaze on `selectstart`, attach held objects to `gripSpace`), `gaze`, and `screen` (phone AR). Listen to `select*`/`squeeze*` and `inputsourceschange`; never index `inputSources[0]` as "the right controller".
7. Use meters and real reference spaces: `local-floor`/`bounded-floor` standing, `local` seated, `viewer` for hit-test sources; react to the reference space `reset` event.
8. Never block a frame: load assets before entering the session or asynchronously with a lightweight placeholder; Unity `LoadSceneAsync`, never `LoadScene` mid-session.
9. Step physics in time with the display (Unity `Time.fixedDeltaTime = 1 / refreshRate`) or interpolate, or held objects jitter against hands.
10. Text and UI in world space at a comfortable distance, large targets, SDF/MSDF text, no thin lines or tiny fonts; head-locked UI only for brief notices.
11. AR content sits on hit-test results and anchors, not on guessed positions; lighting estimation and occlusion where the platform offers them; graceful behaviour while tracking is limited.
12. Treat hand joints, eye data, room meshes and camera frames as sensitive personal data: request only what the feature needs, process on device, never upload without explicit consent.
13. Offer comfort and accessibility settings: seated mode, height calibration, snap vs smooth turn, one-handed play, subtitles, reduced effects.

Expert moves:
- Diagnose before optimizing: set framebuffer scale to a tiny value (0.01); if FPS does not change you are vertex/CPU bound, if it jumps you are fragment bound (Meta's workflow).
- Draw calls are the first wall on standalone headsets: instance, merge static meshes, share materials; multiview rendering halves per-eye submission cost.
- Fixed foveated rendering and a framebuffer scale of 0.8-0.9 are the last-resort fragment savings; transparency, full-screen post effects and real-time shadows go first.
- Any app logic above ~2 ms per frame on the CPU is a target (Meta WebXR guidance); move work off the frame or spread it over frames.
- Lock CPU/GPU levels when profiling on Quest so runs compare.
- Design for pinch-and-gaze first if Vision Pro matters: no hover states, no always-present pointers, generous targets.
- Phone AR: the first 3-5 seconds are tracking initialization; guide the user to move the phone before showing placement UI.

## Patterns
**three.js WebXR session with optional features, hit test and safe loop.**
```js
import { ARButton } from 'three/addons/webxr/ARButton.js';
renderer.xr.enabled = true;
document.body.appendChild(ARButton.createButton(renderer, {
  optionalFeatures: ['hit-test', 'anchors', 'dom-overlay', 'hand-tracking'],
  domOverlay: { root: document.getElementById('overlay') },
}));
let hitSource = null;
renderer.xr.addEventListener('sessionstart', async () => {
  const session = renderer.xr.getSession();
  const viewer = await session.requestReferenceSpace('viewer');
  hitSource = (await session.requestHitTestSource?.({ space: viewer })) ?? null; // null: offer manual placement
});
renderer.xr.addEventListener('sessionend', () => { hitSource?.cancel(); hitSource = null; });
renderer.setAnimationLoop((t, frame) => {
  if (frame && hitSource) {
    const hit = frame.getHitTestResults(hitSource)[0];
    const pose = hit?.getPose(renderer.xr.getReferenceSpace());
    reticle.visible = !!pose;
    if (pose) reticle.matrix.fromArray(pose.transform.matrix);
  }
  renderer.render(scene, camera);
});
```
`reticle.matrixAutoUpdate = false`. VR uses `VRButton` the same way; move a `THREE.Group` rig holding the camera for locomotion.

**Input that works with controllers, hands and visionOS pinch.**
```js
session.addEventListener('selectstart', (e) => {
  const ray = e.frame.getPose(e.inputSource.targetRaySpace, refSpace);   // gaze ray on visionOS
  const target = pick(ray);
  if (target) grabs.set(e.inputSource, target);                          // keyed by source, not index
});
session.addEventListener('selectend', (e) => grabs.delete(e.inputSource));
// per frame: held object follows e.inputSource.gripSpace (pinching fingers), not targetRaySpace
```

**Unity: physics at display rate (C#).**
```csharp
var displays = new List<XRDisplaySubsystem>();
SubsystemManager.GetSubsystems(displays);
if (displays.Count > 0 && displays[0].TryGetDisplayRefreshRate(out float hz) && hz > 0)
    Time.fixedDeltaTime = 1f / hz;
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Scene freezes or renders once after entering VR | `requestAnimationFrame` loop instead of the XR frame loop | `renderer.setAnimationLoop` |
| "Enter AR" fails on some devices | non-essential feature in `requiredFeatures`; no `isSessionSupported` check | move to `optionalFeatures`; feature-detect; handle rejection |
| Nothing selectable on Vision Pro | code only handles `tracked-pointer` or `inputSources[0]` | handle `transient-pointer` via `select*` events |
| Users feel sick | frame drops, camera moved by code, smooth turn without options | hold frame rate; rig locomotion; snap turn default |
| Held objects jitter | physics step ≠ display rate, no interpolation | `fixedDeltaTime = 1/Hz` or interpolate |
| Hitch when a level loads | synchronous scene/asset loading in session | async loading, placeholder environment |
| Floor at eye height or content under the floor | `local` space used for standing, or height assumed | `local-floor`/`bounded-floor`; handle `reset` |
| GPU-bound on Quest | overdraw, post-processing, shadows, high framebuffer scale | profile with scale test; foveation; cut transparency and full-screen passes |
| CPU-bound on Quest | too many draw calls, per-frame allocations, heavy JS | instancing, merging, multiview, pools |
| AR objects drift | placed without anchors; tracking lost | create anchors on hit results; pause interaction while tracking is limited |
| WebXR blank on iPhone | iOS Safari has no WebXR | model-viewer/Quick Look fallback or native app |
| Unity app shows black on device | wrong graphics API/render mode or OpenXR feature group not enabled for the target | OpenXR project validation; enable the device's feature group |
| Teleport/snap turn ignored or view jerks (Unity) | code writes the head camera transform, which tracking overwrites | move/rotate the XR Origin (`MoveCameraToWorldLocation`, rotate around the camera) |
| Gaze ray or UI offset after a three.js upgrade | r187 derives the XR camera from the left-eye sub-camera | cast from the viewer pose or rig, not `renderer.xr.getCamera()` position |

## Security
General: `../security/MODULE.md`, privacy rules in `../privacy-compliance/MODULE.md`.
- Biometric-grade data (hand joints, eye gaze, room geometry, camera passthrough) needs purpose limitation, on-device processing and explicit consent before any upload or analytics.
- WebXR requires a secure context (HTTPS) and user activation; never try to auto-enter sessions.
- Multiplayer XR: server authority over shared state; never trust client-reported hand positions for scoring or physics outcomes (`../game-dev/MODULE.md`).
- UGC 3D assets are untrusted input: size and polygon limits, validate glTF, no scripts.

## Performance
Measure on device: OVR Metrics Tool HUD (frame time, CPU/GPU level, foveation), RenderDoc for Oculus (sort draws by GPU duration), Unity Profiler + Frame Debugger connected to the headset, Chrome tracing over remote debugging for WebXR, Xcode Instruments/RealityKit profiler for visionOS.
- Single Pass Instanced / multiview render mode in Unity OpenXR settings; WebXR layers for static backgrounds so they are not re-rendered every frame.
- ASTC-compressed textures on standalone headsets, KTX2 on the web (`../web-3d-webgpu/MODULE.md`).
- MSAA (commonly 4x) instead of post-process AA; avoid depth-of-field and bloom on standalone.
- Fixed foveation and dynamic resolution where the platform supports them; Meta's Application SpaceWarp as a vendor-specific option (check Meta docs).

## Verify
| Check | How | Verdict |
|---|---|---|
| Session and input logic | IWER (`iwer` npm) in Playwright/Vitest: emulate a headset, enter session, fire select events | PASS/FAIL |
| Feature fallbacks | run with hit-test/hand-tracking denied in the emulator | still usable = PASS |
| Frame budget | OVR Metrics Tool on device for 10+ minutes (thermal) | frame time under budget at target Hz |
| Unity project | OpenXR Project Validation (no errors), Unity Test Framework EditMode/PlayMode tests | PASS/FAIL; no editor = NOT_RUN(unavailable) |
| Web gate | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"`; `kit/smoke.mjs --browser` for the 2D fallback page | PASS/FAIL |
| Comfort | human playtest with seated/standing, snap/smooth turn | NOT_RUN(skipped): give a checklist |
Headsets, phones and comfort testing are NOT_RUN(unavailable) in a sandbox; name the devices and the exact flows to try.

## Review checklist
- [ ] XR frame loop (`setAnimationLoop`/engine loop), no window rAF in session.
- [ ] Required features minimal; support checked; rejection handled.
- [ ] Inputs: tracked-pointer, transient-pointer, hands, screen; no hard-coded indices.
- [ ] Camera never moved by code; rig locomotion; snap turn default; comfort options.
- [ ] Reference space correct; recenter handled.
- [ ] No synchronous loads in session; physics matched to display rate.
- [ ] Budget met on the weakest device; draw calls and triangles within platform guidance.
- [ ] Sensitive tracking data stays on device unless consented.

## Go deeper
- `webxr-web.md`: open for WebXR in three.js, R3F (`@react-three/xr`), A-Frame and Babylon: sessions, reference spaces, input sources, hit test, anchors, layers, DOM overlay, testing with IWER, headset browsers.
- `unity-native-xr.md`: open for Unity OpenXR/XRI/XR Hands/AR Foundation setup, Quest build settings, visionOS (RealityKit) and Android XR native basics, profiling on device.
- `comfort-ux-mobile-ar.md`: open for comfort and spatial UX rules, locomotion design, text and UI sizing, phone AR (ARKit/ARCore, WebAR, model-viewer/Quick Look), anchors and occlusion.

## Sources
- Meta Quest performance targets: https://developers.meta.com/horizon/documentation/unity/unity-perf/ , https://developers.meta.com/horizon/documentation/web/webxr-perf-workflow/
- WebXR natural input on Vision Pro: https://webkit.org/blog/15162/introducing-natural-input-for-webxr-in-apple-vision-pro/
- visionOS immersive-ar status: https://developer.apple.com/forums/thread/826845
- Android XR WebXR support: https://developer.android.com/develop/xr/develop-with-webxr
- OpenXR SDK changelog: https://raw.githubusercontent.com/KhronosGroup/OpenXR-SDK/main/CHANGELOG.SDK.md
- 8th Wall open source: https://roadtovr.com/niantic-webar-platform-8th-wall-open-source/
- npm registry, re-checked 2026-12-21 (three 0.188.0, @react-three/xr 6.6.32, aframe 1.8.0, @babylonjs/core 9.40.0, iwer 2.9.2): https://registry.npmjs.org/
- Meta Vulkan guidance: https://developers.meta.com/horizon/documentation/unity/os-vulkan-opengl/ ; Unity visionOS tiers: https://docs.unity3d.com/Packages/com.unity.xr.visionos@3.1/manual/index.html
