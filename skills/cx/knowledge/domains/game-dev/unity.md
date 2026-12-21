# Unity 6 (C#): engine traps, 2026 platform shifts, CoreCLR readiness

> Read when: the project is Unity (`Assets/`, `ProjectSettings/ProjectVersion.txt`, `*.asmdef`, `Packages/manifest.json`): MonoBehaviour lifecycle bugs, destroyed-object nulls, async/Awaitable, GC hitches, serialization data loss, Addressables, Input System, IL2CPP stripping, batchmode builds/CI, Built-in RP -> URP moves, preparing for Unity 7/CoreCLR. Netcode (NGO, Mirror) lives in domain `multiplayer-netcode`; WebGL/3D web in `web-3d-webgpu`. Verified: 2026-12-21 (Unity 6.7 what's-new, render pipeline strategy 2026, CoreCLR/scripting update June 2026, Unite Seoul 2026 recap, Awaitable manual).

## 2026 platform map (what changed the advice)
| Fact (verified 2026-12) | Consequence for code |
|---|---|
| Unity 6.7 is the LTS (Dec 2026, 2 years of fixes) | New projects and upgrades target 6.7; read its upgrade guide before bumping |
| Built-in Render Pipeline deprecated in 6.5; still shipped through 6.7 LTS, supported to at least end 2028; removal date undecided | New projects: URP. BIRP projects: plan the move, don't start new BIRP shaders |
| HDRP: no new features, maintenance only | High-end PC/console still works; new lighting (Surface Cache GI, SSR) lands in URP |
| 6.7 LTS is the last Mono-based release; CoreCLR back end experimental for desktop players (not for production); Unity 7.0 removes Mono (CoreCLR editor + desktop player, .NET 10, C# 14; preview Dec 2026, release targeted Q1 2027); no AppDomain to reload, so state-reset rules equal Fast Enter Play Mode | Fix static state, reflection and `Assembly.Load` tricks now; Project Auditor (built in since 6.4) flags them |
| 6.6: new projects enter Play mode with scene reload only (no code reload, statics not reset) | Projects created on 6.6+ already hit trap 2 below |
| 6.6: `[SerializeField]` dictionaries serialize natively (analyzer checks key/value types); `com.unity.serialization` deprecated; Burst built into the engine (embedded/local Burst copies break on upgrade) | Drop dictionary wrapper hacks; remove embedded Burst before upgrading |
| Input System is a core package in 6.7 (version matches the Editor); legacy `Input.location/compass/deviceOrientation` replaced by sensor devices | New code uses Input System only; old `Input.GetKey` code is tech debt |
| `Unity.Collections` built into the engine in 6.7 | Drop the package dependency when upgrading; namespaces stay |
| Static batching off by default in new URP/HDRP templates; GTAO default AO | Don't assume static batching saves draw calls; measure with Frame Debugger |
| Enlighten realtime GI and baked occlusion culling deprecated | Don't build new pipelines on them |
| URP shader keyword dynamic branching cut clean builds 30-70% in Unity's tests | Prefer `dynamic_branch` keywords over `multi_compile` for rarely-toggled features |

## The five C# traps that cost the most time
1. **Unity's fake null.** `UnityEngine.Object` overloads `==`; a destroyed object compares equal to `null` but is not a C# null. `?.`, `??`, `is null`, `is not null` and pattern matching bypass the overload and call into a dead native object (`MissingReferenceException`). Rule: for UnityEngine objects use `if (obj)` or `obj == null`, never `?.`/`??`.
2. **Domain reload off = statics survive Play sessions.** With Enter Play Mode Options (default for projects created on 6.6+, and the only model in CoreCLR Unity 7) static fields, singletons and static event subscriptions keep last session's values. Reset them in a method marked `[RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.SubsystemRegistration)]`; unsubscribe in `OnDisable`.
3. **Lifecycle order.** `Awake` (self refs) -> `OnEnable` -> `Start` (cross-object refs) -> `FixedUpdate` x0..n -> `Update` -> `LateUpdate` (cameras). Order *between* objects is undefined unless set in Script Execution Order or `[DefaultExecutionOrder(n)]`. A `NullReferenceException` only in builds is usually an order race the editor happened to win.
4. **Physics in the wrong callback.** Forces and `Rigidbody.MovePosition` in `FixedUpdate`; read input in `Update` and hand it over (buffer edge-triggered presses, they can fall between fixed ticks). Moving a Rigidbody's `transform` directly teleports it and breaks interpolation and contacts. Unity 6 renamed `velocity` -> `linearVelocity`, `drag` -> `linearDamping`, `angularDrag` -> `angularDamping`.
5. **Serialized field renames lose data.** Renaming a `[SerializeField]` field silently resets it in every scene and prefab. Add `[FormerlySerializedAs("oldName")]`, re-save assets, remove later. Edits to a `ScriptableObject` at Play time persist in the Editor but not in builds: clone it (`Instantiate(so)`) for runtime state.

## Async: Awaitable vs Task vs coroutines
| Need | Use | Why |
|---|---|---|
| Wait frames/seconds/fixed tick in gameplay | `async Awaitable` + `Awaitable.NextFrameAsync / WaitForSecondsAsync / FixedUpdateAsync` | Pooled, continues synchronously in the same frame, scheduled by the player loop |
| Heavy CPU work off the main thread | `await Awaitable.BackgroundThreadAsync()` ... `await Awaitable.MainThreadAsync()` before touching any Unity API | Unity APIs are main-thread only |
| Await the same result twice / `WhenAll` | `Task` | An `Awaitable` is returned to a pool after one await; awaiting twice is undefined (exception or deadlock) |
| Bulk parallel math | Jobs + Burst + `NativeArray` | Faster than threads, no GC; dispose every `NativeArray` (`Allocator.Persistent` leaks show in the console) |
Rules: pass `destroyCancellationToken` (MonoBehaviour) into long waits so work stops when the object dies; never `async void` except UnityEvent/UI callbacks (exceptions vanish); exiting Play mode does not stop plain `Task`s, so they keep running into the edit-time world.

## GC and frame-time budget (C#)
- Target zero bytes allocated per frame in steady state; check Profiler "GC Alloc" column, deep profile only to find the call site. Incremental GC (default) spreads collection but does not make garbage free.
- Common hidden allocators: string concat/interpolation in `Update` (UI text every frame: update on change), LINQ and lambdas capturing locals, `GetComponents` without a list overload, `Physics.RaycastAll`/`OverlapSphere` (use the `NonAlloc` overloads with a reused array), `foreach` over interfaces, boxing enums as dictionary keys (supply a comparer), `gameObject.tag == "x"` (use `CompareTag`).
- `GetComponent`/`Find*` in hot paths: cache in `Awake`. `FindObjectsByType` with `FindObjectsSortMode.None` when you must search (sorting costs).
- Instantiate/Destroy churn: `UnityEngine.Pool.ObjectPool<T>` (built in) instead of hand-rolled pools.
- Thousands of `Update` methods cost per-call overhead: one manager iterating a list beats 5,000 MonoBehaviours each with `Update`.

## Content: Addressables, Resources, scenes
- `Resources/` ships everything in it and builds a startup index; avoid beyond tiny prototypes. Addressables for anything loaded on demand or patched remotely.
- Every `Addressables.LoadAssetAsync`/`InstantiateAsync` handle must be released (`Addressables.Release` / `ReleaseInstance`); leaks keep bundles resident. Duplicate assets across groups bloat builds: run the Analyze rules before release.
- Load scenes with `SceneManager.LoadSceneAsync` (or the Addressables variant) and gate activation (`allowSceneActivation`) behind a loading screen; synchronous loads freeze the frame.

## Input System (core package in 6.7)
- One `InputActionAsset`, action maps per context (Gameplay, UI); enable/disable maps on state change instead of `if (paused)` checks in every handler.
- Polling (`action.WasPressedThisFrame()`) in `Update` is simplest; in `FixedUpdate`, set Input System update mode to Fixed or buffer presses, or taps get lost/doubled.
- Rebinding: `PerformInteractiveRebinding()`, save with `SaveBindingOverridesAsJson()`; exclude mouse movement and the escape key.
- Local multiplayer: `PlayerInputManager` gives each player its own device pairing.

## IL2CPP, stripping, platform builds
- IL2CPP is ahead-of-time: no `System.Reflection.Emit`, generic virtual methods over value types may need hints. Code reached only via reflection (JSON serializers, DI containers) gets stripped: `link.xml` or `[Preserve]`; raise Managed Stripping Level only with a test pass on device.
- Saves: keep them independent of Unity's asset serializer (6.6 dictionary support is for `[SerializeField]` fields); `JsonUtility` skips properties and top-level arrays, so use System.Text.Json or Newtonsoft (`com.unity.nuget.newtonsoft-json`) with explicit converters, plus the versioned-save rule from MODULE.md. Test the serializer under IL2CPP stripping on device.
- Mobile: `Application.targetFrameRate` defaults to 30 on many mobile platforms; set 60 explicitly and watch thermals. Android target/compile SDK from Player settings (6.7 exposes `PlayerSettings.Android.compileSdkVersion`); store rules: domain `mobile`.

## Render pipeline moves (BIRP -> URP)
1. Inventory custom shaders (`.shader` with `CGPROGRAM` = BIRP); Surface Shaders do not exist in URP: rewrite in Shader Graph or HLSL with URP includes.
2. Run the Render Pipeline Converter on a branch; materials convert, custom shaders turn pink.
3. Image effects (`OnRenderImage`) become Renderer Features / Volume overrides; custom passes use the Render Graph API (non-Render-Graph compatibility mode is legacy).
4. Lighting differs: set Light Falloff Mode to Quadratic (6.7) to match BIRP falloff when comparing screenshots.
5. Compare frame time on target devices before and after; URP on mobile usually wins, but forward+ with many lights needs measurement.

## CoreCLR / Unity 7 readiness (do now, cheap later)
- Run Project Auditor's CoreCLR analysis (a Roslyn analyzer) on CI and track its count to zero.
- Turn on Enter Play Mode Options with domain reload disabled today; fix every static that breaks (trap 2).
- Remove `Assembly.Load`-from-bytes plugin tricks and Mono-only APIs; keep `.asmdef` boundaries clean (faster compiles now, required structure later).
- Test the experimental CoreCLR desktop back end in a throwaway branch; do not ship it in 6.7. IL2CPP keeps Unity's Boehm GC; the CoreCLR JIT player uses the .NET GC, so re-profile GC spikes after switching.

## Tests and CI
- Logic in plain C# classes (no MonoBehaviour) tests in EditMode in milliseconds; PlayMode `[UnityTest]` only for frame/physics behaviour.
- Headless: `Unity -batchmode -nographics -projectPath . -runTests -testPlatform EditMode -testResults out.xml -quit`; builds via `-executeMethod BuildScript.Build` calling `BuildPipeline.BuildPlayer` with an explicit scene list and build target. Exit code non-zero on failure only if the script calls `EditorApplication.Exit(1)`.
- CI needs a Unity license activation (secret) and the exact editor version; GameCI (`game-ci/unity-builder`, `unity-test-runner`, MIT) packages this for GitHub Actions. Cache `Library/` keyed by `ProjectVersion.txt` + `Packages/packages-lock.json`.
- In a cloud sandbox without an editor or license: unit-test the pure C# with `dotnet test` against a copy of the logic assembly; everything else `NOT_RUN(unavailable)`.

## Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Works in editor, `NullReference` in build | Execution order between objects | Stripped type used by reflection (`link.xml`) | Asset in `Resources`/Addressables missing from build |
| `MissingReferenceException` | `?.`/`??` on a Unity object | Event handler not unsubscribed in `OnDisable` | Coroutine/async continuing after `Destroy` (use `destroyCancellationToken`) |
| Values from last Play session | Domain reload disabled + static not reset | ScriptableObject mutated at runtime | `DontDestroyOnLoad` singleton duplicated per scene load |
| Periodic hitch every 2-10 s | Profiler GC Alloc per frame | Addressables/asset load on main thread | Shader variant compiled on first use (warm up a ShaderVariantCollection) |
| Jittery Rigidbody camera follow | Rigidbody interpolation off | Camera moved in `Update` not `LateUpdate` | Transform moved directly instead of `MovePosition` |
| Inputs dropped | Reading presses in `FixedUpdate` | Action map disabled | Two `PlayerInput` components fighting for one device |
| Build size jumped | Duplicate assets across Addressable groups | Uncompressed textures/audio import settings | `Resources/` folder content |

## Sources
- New in Unity 6.7: https://docs.unity.com/en-us/engine/6000.7/manual/whats-new/unity67 (facts)
- Render pipelines strategy for 2026: https://unity.com/topics/render-pipelines-strategy-for-2026 (facts)
- CoreCLR, Scripting, and Serialization Update (June 2026): https://discussions.unity.com/t/coreclr-scripting-and-serialization-update-june-2026/1723299 (facts)
- Path to CoreCLR 2026 upgrade guide thread: https://discussions.unity.com/t/path-to-coreclr-2026-upgrade-guide/1714279 (facts)
- Unite Seoul 2026 recap (Unity 7 timing): https://gamedev.net/news/5297-unite-seoul-2026-keynote-recap-announcing-unity-7/ (facts)
- Awaitable introduction (Unity manual): https://docs.unity.com/en-us/engine/6000.3/manual/scripting/programming-distribute-work-threads/async-await-support/async-awaitable-introduction (facts)
- GameCI: https://github.com/game-ci/unity-builder (MIT; workflow idea referenced)
