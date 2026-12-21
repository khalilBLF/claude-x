# Comfort, spatial UX and phone AR

> Read when: designing locomotion, menus, text, interactions or onboarding for headsets, or building phone AR (ARKit, ARCore, AR Foundation, WebXR on Android, `<model-viewer>`/Quick Look on iOS, WebAR engines), including placement, anchors, occlusion, lighting and tracking-loss handling.

## Why people get sick (and what to do)
Vection (seeing motion the inner ear does not feel) and latency cause discomfort. Rules that follow:
- Frame rate is a comfort feature: never ship below the display rate; a dropped frame in a headset is felt, not just seen.
- The user's head is sacred: no camera shake, forced look-at, cut-scene camera moves, or roll/pitch of the world.
- Acceleration is worse than speed: constant-velocity movement, instant start/stop, no bobbing.
- Rotation is worse than translation: snap turn (fixed angle steps) by default; smooth turn only as an option.
- Peripheral motion drives vection: tunneling/vignette during artificial motion; stable cockpit or reference frame helps.
- Teleport with a short fade or blink is the safest default; show the landing spot and orientation before the jump.
- Heights, falling and fast vertical motion: avoid or warn; always give a way to stop.
- Give control: settings for turn mode and angle, vignette strength, seated/standing, dominant hand, height recalibration.

## Spatial UI
| Topic | Guidance |
|---|---|
| Placement | world-locked panels at a comfortable arm-plus distance, below eye level slightly, facing the user; recentre on demand |
| Head-locked UI | only for short notices; lag it behind the head (lazy follow) instead of glueing it |
| Text | SDF/MSDF text (troika-three-text on the web, TextMeshPro in Unity); size by angle, not pixels; high contrast; no thin fonts |
| Targets | large hit areas with visual and audio feedback; poke targets need depth tolerance |
| Input parity | every action reachable by controller, hands, and pinch-gaze (Vision Pro) where those devices are targets |
| Hover | visionOS does not report gaze hover to apps; design affordances that work without hover |
| Menus | attach to a hand or wrist for tools; avoid deep menu trees |
| Feedback | haptics on controllers for confirmations; spatial audio cues anchored to the source |
| Onboarding | first 30 seconds teach the one gesture you need; never a wall of text |
| Safety | respect the guardian/boundary; do not encourage running or swinging near limits |

## Interaction design notes
- Direct manipulation (grab with the hand) beats rays when objects are within reach; rays for distant objects and UI.
- Two-handed scaling/rotation: use the distance and angle between hands; clamp scale ranges.
- Snap and constraints (to surfaces, grids, axes) make placement feel precise despite tracking noise.
- Smooth tracked poses lightly for UI pointers (one-euro filter style) but never for the head or held objects.

## Phone AR (ARKit / ARCore / AR Foundation)
- Session lifecycle: run on appear, pause on disappear/background (camera and sensors drain battery fast); resume and re-localize.
- Tracking states: show coaching UI while initializing or limited (insufficient features, excessive motion); disable placement until tracking is normal.
- Placement: raycast from the screen point to detected planes or feature points; create an anchor at the hit; parent content to the anchor; update when the anchor updates.
- Scale: 1 unit = 1 m; real-size products must be modelled in meters; offer a "view at real size" toggle.
- Lighting: environment/light estimation for intensity and colour; contact shadows under objects sell grounding more than any shader.
- Occlusion: people occlusion and depth (LiDAR or depth API) where available; without it, avoid placing content where people walk through.
- Persistence and sharing: cloud/geospatial anchors (ARCore Geospatial, platform cloud anchors) need network and have quotas; local persistence via world maps (ARKit) where supported.
- Camera permission copy: explain why before the system prompt; handle denial with a fallback (3D viewer without AR).

## Web AR on phones
| Platform | Path |
|---|---|
| Android Chrome | WebXR `immersive-ar` + `hit-test` + `dom-overlay`; anchors where supported |
| iOS Safari | no WebXR: `<model-viewer>` with an `ios-src` USDZ opens AR Quick Look; Android Scene Viewer from the same element |
| Both, custom tracking | a WebAR engine; 8th Wall's hosted platform closed in 2026, its engine framework is MIT on 8thwall.org (Face Effects, Image Targets, Sky Effects) and SLAM ships only in a binary-licensed engine build; other commercial SDKs exist: check licence and longevity before committing |
- `<model-viewer>` covers most "see this product in your room" needs with one tag: provide GLB for web/Android and USDZ for iOS, set `ar ar-modes="webxr scene-viewer quick-look"`, `camera-controls`, real-world scale.
- Keep AR models small: a few MB GLB with KTX2/meshopt (see `../web-3d-webgpu/gltf-pipeline.md`); USDZ conversions need their own size checks.

## AR failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Object floats or sinks | placed on estimated plane height before tracking settled; no anchor | wait for normal tracking; anchor at hit |
| Object slides as user walks | not parented to an anchor | parent to anchor; update pose from anchor |
| Looks pasted on | no shadow, wrong light intensity | contact shadow + light estimation |
| Huge or tiny model | model units in cm or inches | convert to meters in the pipeline |
| Battery drains, phone hot | session never paused; heavy shaders | pause on background; mobile-friendly materials |
| iPhone users see nothing | WebXR-only implementation | model-viewer/Quick Look fallback |

## Sources
- https://webkit.org/blog/15162/introducing-natural-input-for-webxr-in-apple-vision-pro/
- https://roadtovr.com/niantic-webar-platform-8th-wall-open-source/
- https://developer.android.com/develop/xr/develop-with-webxr
- https://developers.meta.com/horizon/documentation/web/webxr-perf-workflow/
