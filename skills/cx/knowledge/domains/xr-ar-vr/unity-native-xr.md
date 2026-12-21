# Native XR: Unity OpenXR, Quest, visionOS, Android XR

> Read when: setting up or fixing a native XR app: Unity XR Plug-in Management with OpenXR, XR Interaction Toolkit, XR Hands, AR Foundation, Quest build and performance settings, Apple Vision Pro with RealityKit, Android XR native, or profiling on a headset. Engine-agnostic game rules live in `../game-dev/MODULE.md`.

## Unity project baseline
| Setting | Value | Why |
|---|---|---|
| Unity | 6.7 LTS (game-dev domain, verified 2026-12) | LTS fixes for two years |
| XR backend | XR Plug-in Management → OpenXR on every target that supports it | one API across Quest, PC VR, Android XR; vendor features as OpenXR feature groups |
| Interaction | XR Interaction Toolkit 3.5 (`XR Origin`, interactors, interactables, locomotion providers) + XR Hands (1.8+ for simulated hand poses in the XR Interaction Simulator) | standard grab/ray/poke/teleport; works with controllers and hands; test without a headset in the simulator |
| Phone AR | AR Foundation 6.5 (6.5.1, 2026-08) with ARKit/ARCore providers | one API for planes, anchors, raycasts, occlusion, light estimation |
| Render pipeline | URP for standalone headsets | built-in/HDRP are heavier on mobile GPUs |
| Render mode | Single Pass Instanced / multiview | one submission for both eyes |
| Color space | Linear | correct lighting; supported on current headsets |
| Android graphics API | Vulkan (Meta: recommended for Quest; OpenGL ES is legacy and gets no new VR features) | GLES only if a plugin forces it |
| Textures | ASTC | native compressed format on mobile XR GPUs |
| Anti-aliasing | MSAA (commonly 4x) | post-process AA costs a full-screen pass per eye |
Run OpenXR Project Validation (Project Settings → XR Plug-in Management → Project Validation) until it shows no errors for each build target; most "black screen on device" reports are listed there.

## XR Interaction Toolkit habits
- One `XR Origin` (camera offset + camera) per scene; locomotion moves the origin. Tracking origin mode Floor for standing, Device for seated.
- Use interactors (Near-Far, Ray, Poke, Direct) and interactables; do not write raw raycasts from controller transforms.
- Input via Input System actions (XRI default input actions), bound for controllers and hands; never read device-specific buttons directly in gameplay code.
- Teleport and snap turn providers on by default; continuous move/turn as options with tunneling vignette.
- Physics-based grabs: velocity tracking for throwables, kinematic for tools; match `Time.fixedDeltaTime` to the display refresh rate.
- UI: World Space Canvas with Tracked Device Graphic Raycaster; scale canvases so 1 unit = 1 m (typical canvas scale 0.001).

## Performance on standalone headsets (Quest-class)
- Budgets from Meta (Quest 3/3S): ~200-300 draw calls in busy scenes up to ~700-1000 in light ones; 1.3-1.8M triangles per frame; at least 72 FPS for interactive apps.
- Lock CPU/GPU levels while profiling; profile the release build on device with the Unity Profiler (Autoconnect Profiler) and OVR Metrics Tool; RenderDoc for Oculus for GPU draw costs.
- Static batching and GPU instancing (or SRP Batcher with compatible shaders); bake lighting; real-time shadows on few objects at low resolution or none.
- Avoid: full-screen post-processing stacks, transparent particles covering the view, grab passes, high-resolution reflection probes updated in real time.
- Fixed foveated rendering and dynamic resolution where the vendor exposes them; Application SpaceWarp (Meta) can halve rendering rate with synthesized frames, but needs motion vectors and has artefacts: test before relying on it.
- Thermal: run 10-15 minutes before trusting numbers.
- GC: Incremental GC on, zero per-frame allocations in Update paths (profiler GC Alloc column must be 0 in steady state).

## Scene and asset loading
- `SceneManager.LoadSceneAsync` with `allowSceneActivation` controlled; show a simple loading environment that keeps rendering at full rate.
- Addressables for large content; never `Resources.Load` big assets on the main thread mid-session.
- Shader warm-up (shader variant collections) during loading; first-time pipeline compiles cause hitches in the headset.

## Apple Vision Pro (visionOS)
- Native: SwiftUI windows, volumes and immersive spaces with RealityKit entities; Reality Composer Pro for assets (USD).
- Shared Space (alongside other apps) vs Full Space (exclusive): ARKit data like hand tracking and scene reconstruction is available to apps in a Full Space with user permission.
- Input is gaze + pinch delivered as spatial gestures on entities with input target and collision components; there is no hover feedback to the app (the system renders hover highlights) for privacy.
- Unity on visionOS goes through PolySpatial / the visionOS packages and is available only to Unity Pro, Enterprise and Industry users (package docs 3.1); development needs an Apple Silicon Mac. Budget the licence before choosing Unity for Vision Pro.
- Web: Safari WebXR `immersive-vr` only (see `webxr-web.md`).

## Android XR
- Native options: Jetpack XR SDK (Compose for XR, SceneCore, ARCore for Jetpack XR) for Android-style apps; Unity with OpenXR and the Android XR packages for 3D apps; Chrome WebXR on the web.
- Hand input is the default input on Android XR; design for hands first, controllers optional.
- Permissions: scene understanding, hand tracking and other sensors are runtime permissions; degrade gracefully when denied.
- Test on the Android XR emulator early, device before release.

## Other engines
- Unreal: OpenXR plugin, Mobile forward renderer for standalone, instanced stereo; heavier baseline cost on Quest-class hardware.
- Godot 4.8: OpenXR built in; Mobile/Compatibility renderer for standalone; XR tools add-on for locomotion and grabbing.

## Symptom → first three checks
| Symptom | Check first |
|---|---|
| Black screen or no head tracking on device | OpenXR not enabled for Android target; feature group for the device off; Project Validation errors |
| Controllers work, hands do not | XR Hands package/feature not enabled; hand tracking permission off on device; interactors only bound to controller actions |
| Stutter every few seconds | GC allocations; shader compiles; asset loads on main thread |
| Lower FPS than editor suggests | profiling the editor instead of device; CPU/GPU levels not locked; thermal throttling |
| Grabbed objects lag hands | interpolation off; physics step slower than display rate; using `Update` instead of the XR input update timing |
| UI unclickable | canvas not World Space; missing Tracked Device Graphic Raycaster; EventSystem uses the wrong input module |

## Sources
- https://developers.meta.com/horizon/documentation/unity/unity-perf/
- https://developers.meta.com/horizon/documentation/web/webxr-perf-workflow/
- https://developer.android.com/develop/xr/develop-with-webxr
- https://raw.githubusercontent.com/KhronosGroup/OpenXR-SDK/main/CHANGELOG.SDK.md
- Meta, Vulkan vs OpenGL ES: https://developers.meta.com/horizon/documentation/unity/os-vulkan-opengl/ (verified 2026-12-21)
- XRI 3.5 what's new: https://docs.unity3d.com/Packages/com.unity.xr.interaction.toolkit@3.5/manual/whats-new-3.5.html ; AR Foundation 6.5 changelog: https://docs.unity3d.com/Packages/com.unity.xr.arfoundation@6.5/changelog/CHANGELOG.html
- Unity visionOS package (licence tiers): https://docs.unity3d.com/Packages/com.unity.xr.visionos@3.1/manual/index.html
