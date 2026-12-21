# Unreal Engine 5 (C++ and Blueprints): object lifetime, references, iteration, CI

> Read when: the repo has `*.uproject`, `Source/**/*.Build.cs`, `UCLASS`/`UPROPERTY` headers or `Config/Default*.ini`: crashes on dangling `UObject*`, GC collecting live objects, Blueprint load chains and memory, Tick cost, Live Coding breakage, Enhanced Input, packaging with RunUAT, automation tests, toolchain errors after an engine bump. Replication, prediction and Iris live in domain `multiplayer-netcode`. Verified: 2026-12-21 (UE 5.9 release notes and forum post, object handling, incremental GC, Live Coding, Enhanced Input and Gauntlet pages).

## 2026 version map
| Fact (verified 2026-12) | Consequence |
|---|---|
| UE 5.9 released 2026-12-10 | New projects start on 5.9; engine upgrades go in their own branch (assets resave, cannot be opened by the older editor) |
| 5.9 Windows toolchain: VS 2026 recommended, VS 2022 17.14 minimum; MSVC 14.38 min / 14.50 recommended; Windows SDK min 10.0.22621.0 | "Unsupported compiler" or UHT failures after a bump: update the toolchain on every dev box and CI agent first |
| 5.9 other SDKs: Android NDK r27c / SDK 36; Xcode 26.1.1 recommended (26.0 min for iOS/visionOS), iOS 17.0 minimum; Linux clang 20.1.8; Python 3.13 (3.11 retired) | Editor Python scripts using 3.11-only packages break |
| Web platform (Wasm + WebGPU) experimental in 5.9: source build and C++ project required; no Nanite, virtual shadow maps or hardware ray tracing; Chrome works best; iOS 26.0.1 draws no UI until 5.9.1 | Treat as a tech demo target, not a shipping web build; Godot/three.js remain the web defaults |
| Unreal MCP and Unreal Assistant are experimental in 5.9 (MCP starts with the editor) | Useful for editor automation; never let an agent run on production content without source control |
| EULA with 5.9: seat-license threshold raised to USD 10M company revenue; royalty unchanged at 5% of a product's lifetime gross above USD 1M (3.5% for eligible Launch Everywhere releases) | Budget royalties per product, not per company |

## UObject lifetime: the rules behind most crashes
1. The garbage collector only sees references it can reflect: a `UPROPERTY()` member (also inside `TArray`, `TMap`), the root set, `AddReferencedObjects` (via `FGCObject` for non-UObject classes) or `TStrongObjectPtr`. A raw `UObject*` member without `UPROPERTY` neither keeps the object alive nor is nulled when it dies: the classic random crash minutes after a level change (probe `unreal-raw-uobject-member`).
2. When an Actor or ActorComponent is destroyed, reflected references to it (UPROPERTY pointers, containers) are nulled; raw pointers are not. Check with `IsValid(Obj)` (null and garbage-marked) before use after any frame boundary.
3. Non-owning references that may outlive the target: `TWeakObjectPtr` (query `IsValid()` / `Get()` each use). Asset references that should not load the asset: `TSoftObjectPtr` / `TSoftClassPtr` + async load.
4. Declare UObject members as `UPROPERTY() TObjectPtr<UFoo> Foo;`. Incremental reachability GC (experimental; `gc.AllowIncrementalReachability=1`, soft budget `gc.IncrementalReachabilityTimeLimit`, e.g. 0.002 s) is only safe when every UPROPERTY uses `TObjectPtr` (its write barrier); Epic recommends it only for single-threaded builds such as dedicated servers. Stress it with `gc.VerifyNoUnreachableObjects=1` and `gc.DelayReachabilityIteration`.
5. Objects created with `NewObject` need an Outer that lives as long as they should; a transient object stored only in a local variable dies at the next GC.
6. Never touch UObjects from worker threads unless the API says thread-safe; marshal results back to the game thread (`AsyncTask(ENamedThreads::GameThread, ...)`).

## References, loading and memory
- A Blueprint that casts to, or has a variable of, another Blueprint class hard-references it: loading the first loads the whole chain (meshes, textures, sounds). Check with Reference Viewer and Size Map; break chains with interfaces, base C++ classes and soft references.
- Load on demand with `UAssetManager` / `FStreamableManager::RequestAsyncLoad` on soft references; synchronous `LoadObject` / `TSoftObjectPtr::LoadSynchronous` in gameplay is a hitch.
- Primary asset types + Asset Manager rules decide chunking and cook inclusion; assets referenced only by string path are missing from packaged builds (works-in-editor, fails-in-package).

## Gameplay code structure
| Need | Use | Avoid |
|---|---|---|
| Per-frame logic in a few actors | `Tick` with `PrimaryActorTick.TickInterval` where possible | Ticking thousands of actors: set `bCanEverTick = false` and drive from a manager, timers or events |
| Delayed or repeating work | `GetWorldTimerManager().SetTimer` | Counting frames in Tick |
| Global services | `UGameInstanceSubsystem`, `UWorldSubsystem`, `ULocalPlayerSubsystem` | Static singletons (survive PIE sessions, break with multiple worlds) |
| Abilities, buffs, cooldowns with networking | Gameplay Ability System (heavy setup, pays off at 10+ abilities) | Hand-rolled replicated cooldown timers |
| Input | Enhanced Input (enabled by default): Input Actions + Mapping Contexts added per local player with a priority via `UEnhancedInputLocalPlayerSubsystem::AddMappingContext` | Legacy axis/action mappings in new code |
| Designer-tuned behaviour | C++ base class with `BlueprintImplementableEvent` / `BlueprintNativeEvent` hooks; data in Data Assets / Data Tables | Heavy math or loops over hundreds of items in Blueprint graphs |

## Iteration: Live Coding and builds
- Live Coding (default) patches function bodies safely. Object reinstancing (on by default) covers `UCLASS`/`USTRUCT`/`UFUNCTION`/`UENUM`; structural changes without it usually crash. Constructor default changes in `.cpp` do not reach existing instances; header default changes do. Code that caches pointers to reinstanced objects must refresh them on `ReloadReinstancingCompleteDelegate` / `ReloadCompleteDelegate`.
- Changing class layout, adding UPROPERTYs or editing `.Build.cs`: close the editor and do a full build; most "corrupted Blueprint after compile" reports are a Live Coding patch over a layout change. Live Coding is unavailable on consoles and mobile.
- Keep `Source/` modules small with explicit `PublicDependencyModuleNames`; include what you use (IWYU) so one header edit does not rebuild everything.

## Shader and PSO hitches
First-use hitches in packaged builds are pipeline (PSO) compilation: keep PSO precaching enabled, ship a bundled PSO cache gathered from playthroughs for what precaching misses, and confirm with Unreal Insights before blaming gameplay code. Measure in a packaged Development or Test build, never PIE.

## Repo hygiene
- Ignore `Binaries/`, `Intermediate/`, `Saved/`, `DerivedDataCache/`, `.vs/`; commit `Config/`, `Content/`, `Source/`, `*.uproject`, plugin sources.
- `.uasset` / `.umap` are binary and unmergeable: Git LFS with file locking (`lockable` in `.gitattributes`) or Perforce exclusive checkout; one-file-per-actor for levels shared by several people.

## Packaging, tests and CI
```sh
# Package (BuildCookRun); run from Engine/Build/BatchFiles
RunUAT.bat BuildCookRun -project="%CD%/Game.uproject" -platform=Win64 -clientconfig=Shipping -build -cook -stage -pak -archive -archivedirectory="%CD%/out"
# Automation tests through Gauntlet (editor, then a packaged build)
RunUAT.bat RunUnreal -test=UE.EditorAutomation -runtest=Game.Combat -project=<path to uproject> -build=editor
RunUAT.bat RunUnreal -test=UE.TargetAutomation -runtest=Game.Combat -project=<path to uproject> -build=<path to packaged game>
```
- C++ tests: `IMPLEMENT_SIMPLE_AUTOMATION_TEST(FDamageMathTest, "Game.Combat.DamageMath", <flags>)`; keep pure rules in plain C++ structs so tests need no world.
- Profile: `stat unit` (Game/Draw/GPU ms: which thread is the bottleneck), `stat gpu`, Unreal Insights traces from a packaged build.
- In a cloud sandbox without an engine install: review code, run clang-format/static checks on `Source/`, and mark build, cook and tests `NOT_RUN(unavailable)`.

## Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Random crash after level change or minutes of play | Raw `UObject*` member without `UPROPERTY` | Pointer kept past `Destroy()` without `IsValid` | Object created with a short-lived Outer |
| Works in PIE, crash or missing asset in package | Asset referenced by string path, not cooked | Static state assumed fresh per session | Editor-only module or `WITH_EDITOR` code reached at runtime |
| Huge memory after opening one Blueprint | Hard-reference chain (Size Map) | Large textures without streaming | Data Tables pulling every row's assets |
| Blueprint corrupted after compile | Live Coding over a layout change | Renamed UPROPERTY without redirect (`CoreRedirects` in `DefaultEngine.ini`) | Stale `Intermediate/` |
| Hitch first time an effect plays | PSO compile (Insights) | Synchronous asset load | Niagara system first spawn (pre-warm or pool) |
| Build fails after engine bump | Toolchain below 5.9 minimum | Deprecated API warnings now errors | Plugin not rebuilt for the new version |

## Sources
- UE 5.9 released (forum, 2026-12-10): https://forums.unrealengine.com/t/unreal-engine-5-9-released/2880274 (facts)
- UE 5.9 release notes: https://dev.epicgames.com/documentation/unreal-engine/unreal-engine-5-9-release-notes (facts)
- 5.9 EULA change: https://www.gamingonlinux.com/2026/12/epic-games-get-more-generous-with-the-new-unreal-engine-5-9-eula/ (facts)
- Unreal Object Handling: https://dev.epicgames.com/documentation/en-us/unreal-engine/unreal-object-handling-in-unreal-engine (facts)
- Incremental garbage collection: https://dev.epicgames.com/documentation/en-us/unreal-engine/incremental-garbage-collection-in-unreal-engine (facts)
- Live Coding: https://dev.epicgames.com/documentation/en-us/unreal-engine/using-live-coding-to-recompile-unreal-engine-applications-at-runtime (facts)
- Enhanced Input: https://dev.epicgames.com/documentation/en-us/unreal-engine/enhanced-input-in-unreal-engine (facts)
- Gauntlet RunUnreal: https://dev.epicgames.com/documentation/en-us/unreal-engine/running-gauntlet-tests-in-unreal-engine (facts)
