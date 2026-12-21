# Game development (Godot, Unity, Unreal, Bevy, web games)

> Load when: `project.godot`, `*.gd`, `*.tscn`, Unity `Assets/` + `ProjectSettings/`, `*.uproject`, `UCLASS`/`UPROPERTY` C++, `bevy` in Cargo.toml, `phaser`/`pixi.js`/`@babylonjs/core` in package.json; game loops, physics, input, saves, frame time, shader stutter, exports, Steam/web release, engine traps. Skip when: plain UI apps; netcode depth (`multiplayer-netcode`); three.js/R3F rendering depth (`web-3d-webgpu`). Pairs with: `multiplayer-netcode`, `web-3d-webgpu`, `audio-dsp`, `performance`, `testing`, `mobile`. Verified: 2026-12-21.

## Inspect first
1. Engine and exact version: `project.godot` (`config/features`), Unity `ProjectSettings/ProjectVersion.txt`, `*.uproject` `EngineAssociation`, Bevy in `Cargo.toml`, web libs via `node "${CLAUDE_SKILL_DIR}/kit/stack.mjs"`. APIs change between minors; the project's version beats memory.
2. Where the loop lives: per-frame vs per-physics-tick code; tick rate (Godot `physics/common/physics_ticks_per_second`, Unity Fixed Timestep).
3. Input map (Godot Input Map, Unity Input System actions, Unreal Enhanced Input), save location and format.
4. Export/build config: `export_presets.cfg`, Unity build profiles, `Config/Default*.ini`, CI scripts; export templates/toolchain for this exact version?
5. Repo hygiene: `.gitattributes` LFS (`lockable` for unmergeable binaries); caches ignored.
6. Targets and frame budget: 60/120/144 Hz desktop, mobile, web, Steam Deck; weakest device.
7. Multiplayer: who is authoritative, tick rate, what clients send (then open `multiplayer-netcode`).

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Indie 2D/3D, open source | Godot 4.8 (2026-12-10); GDScript; C# needs .NET 10 and cannot export to Web | Console-first or asset-store-dependent: Unity |
| C# ecosystem, mobile, consoles | Unity 6.7 LTS (last Mono release), URP (Built-in RP deprecated in 6.5); Personal free under USD 200K revenue+funding, no Runtime Fee | Unity 7 (CoreCLR, Mono removed) only after its release, targeted Q1 2027 |
| High-end 3D, AAA tooling | Unreal Engine 5.9 (2026-12-10); 5% royalty above USD 1M gross per product; seat licence above USD 10M company revenue | Small team, 2D or web: Godot/Unity/three.js (UE web export is experimental) |
| Rust, code-first ECS | Bevy 0.20 (pre-1.0: breaking changes every release) | Need an editor or stable APIs |
| Web 2D | Phaser 4 (4.3) | Rendering only: PixiJS 8 (8.24) |
| Web 3D | three.js r188 (depth: `web-3d-webgpu`) | Batteries included: Babylon.js 9 (9.40) |
| Physics | Engine built-in; Godot 4.6+ new 3D projects use Jolt | Lockstep/rollback: fixed-point or a physics engine with a documented determinism mode |
| Loop | Fixed simulation step + interpolated rendering | Turn-based: event-driven |
| Multiplayer | Server-authoritative, prediction + reconciliation | 1v1 deterministic action: rollback (GGPO-style) |
| Tests | GUT 9.6 headless (Godot); Unity Test Framework EditMode; Unreal automation via `RunUAT RunUnreal`; Bevy `cargo test` with a headless `App` | |

## Rules
1. Gameplay simulation runs on a fixed timestep; render interpolated between the last two states; clamp frame delta (0.25 s) and cap steps per frame (spiral of death).
2. Variable-rate code scales every rate by delta; per-frame movement makes 144 Hz players 2.4x faster than 60 Hz. Engine movers that read the physics delta (Godot `move_and_slide`, Unity Rigidbody forces) belong in the physics callback.
3. Simulation separate from presentation: headless and deterministic in tests (sim-owned seeded RNG, no wall clock, no rendering).
4. Zero steady-state allocations per frame in hot paths (C#, JS, GDScript, Unreal `NewObject`): pools, reused buffers, non-allocating queries (Godot 4.8 physics queries, Unity `NonAlloc`).
5. Bind actions, not keys; rebinding + gamepad; buffer edge-triggered input so a tap between fixed ticks is not lost; web movement keys by `event.code` (AZERTY).
6. Saves: versioned schema + migrations, atomic write (temp + rename, keep one backup) in the user data dir; never decode untrusted files as engine resources/objects (Godot `.tres`, `ConfigFile`, `str_to_var`, Unity `BinaryFormatter`).
7. Multiplayer: clients send inputs; the server simulates and validates ranges, rates and cooldowns; never accept client positions, hits, scores or currency.
8. Profile a release/packaged build on target hardware; budget 16.6 ms at 60 Hz, 8.3 ms at 120 Hz, CPU and GPU separately; mobile sustained after 10+ minutes (thermals).
9. Binaries in LFS (lock unmergeable ones such as `.uasset`); never commit caches (`.godot/`, `Library/`, `Intermediate/`, `Saved/`, `DerivedDataCache/`, `target/`); Godot commits `*.import` and `*.uid`.
10. Pin the engine version per project; export templates and toolchains match it exactly; upgrades in their own branch (assets resave).
11. Original games only: genres and mechanics are free; never recreate a specific game's name, characters, art, music, levels or look.
12. Web: audio after a user gesture; pause sim and audio on `visibilitychange`/focus loss and reset the accumulator on return; cap `devicePixelRatio` at 2.
13. Engine-object lifetime: Unity destroyed objects compare `== null` but `?.`/`??` miss it; Unreal raw `UObject*` members without `UPROPERTY` are neither kept alive nor nulled; Godot nodes after `queue_free()` need `is_instance_valid`.

**Expert moves:**
- Feel numbers first: coyote time ~0.1 s, jump buffer 0.1-0.15 s, input-to-photon under ~100 ms; tune via a debug overlay.
- First capture decides CPU- vs GPU-bound (Unreal `stat unit`, Unity Profiler main vs render thread); never tune shaders for a CPU-bound frame.
- Shader/pipeline hitches are a ship blocker: warm them during loading (Godot ubershaders + shader baker, Unity ShaderVariantCollection warm-up, Unreal PSO precaching + bundled cache) and verify with compilation counters, not by eye.
- Debug interpolation by dropping the physics tick to 10 Hz: anything moved outside the tick visibly stutters.
- Budget per subsystem (sim 4 ms, render submit 4 ms, 0 B GC/frame); fail CI on headless sim benchmark regressions.
- Sim replayable from seed + input log from day one: every bug report becomes a test.
- Vertical slice on the weakest device before content production.

## Patterns
**Fixed step + interpolation:**
```ts
const DT = 1 / 60; let acc = 0, last = now(), prev = sim.clone();
function frame() {
  const t = now(); acc += Math.min(t - last, 0.25); last = t;    // clamp hitches
  let steps = 0;
  while (acc >= DT && steps++ < 5) { prev = sim.clone(); sim.step(DT, input.drain()); acc -= DT; }
  if (steps >= 5) acc = 0;                                        // drop backlog
  render(lerpState(prev, sim, acc / DT));                         // alpha in [0,1)
  requestAnimationFrame(frame);
}
```
Clone only rendered state. Engines: Godot physics interpolation (+ `reset_physics_interpolation()` after teleports), Unity Rigidbody interpolation.

**Scene graph vs ECS:** nodes/GameObjects/Actors to thousands of objects; ECS (Bevy, Unity Entities, Unreal Mass) for tens of thousands. One manager iterating an array beats 5,000 per-object `Update`/`Tick`s.

**Determinism checklist (replays, lockstep, rollback):** fixed DT; sim-owned seeded PRNG; stable iteration order (sort by id, no hash-map order); same build/arch or fixed-point; inputs as the only external data; hash state every N ticks and log the first mismatching tick.

**Save file:**
```json
{ "version": 3, "savedAt": "2026-12-18T10:00:00Z", "player": { "hp": 80, "pos": [12.5, 3.0] }, "flags": ["met_guide"] }
```
Load: parse -> migrate `v1->v2->v3` -> validate -> apply. Write: `save.tmp` -> flush/fsync -> rename over `save.json`, keep `save.bak`.

**Object pool:** preallocate N; `acquire()` reactivates, `release()` hides and disables collisions; grow by chunks, log growth in debug. Unity: `UnityEngine.Pool.ObjectPool<T>`.

**Shipping:** Steam from CI: `steamcmd +login <builder> +run_app_build <app_build.vdf> +quit` with a dedicated builder account and `config.vdf` preserved between runs (Steam Guard token); `SetLive` works only for beta branches, never default. itch.io: `butler push` of an HTML5 zip with `index.html` at root. Godot web threads need COOP/COEP; the single-threaded export (4.3+) does not. Mobile store rules: domain `mobile`.

**Netcode:** snapshot interpolation, prediction, rollback, lag compensation, bandwidth and NGO/Mirror/Godot RPC/Unreal replication traps: domain `multiplayer-netcode`.

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| Faster on 144 Hz screens | Per-frame movement; `move_and_slide`/forces in the render callback | Delta-scale or move into the physics tick |
| Jitter with a fixed step | Rendering the last physics state; node moved outside the tick | Interpolate; move only in the tick; test at 10 Hz |
| Freeze after a hitch or tab switch | Unclamped delta, unlimited catch-up | Clamp, cap steps, drop backlog |
| Fast bodies tunnel through walls | Discrete collision, thin colliders | CCD, thicker colliders, ray per tick |
| Hitch every few seconds | GC from per-frame allocations | Pools, non-allocating APIs |
| Hitch the first time an effect appears | Shader/PSO compile on first use | Instance during loading; engine shader caches (Expert moves) |
| Online desync | Unordered iteration, `Math.random`, float/platform diffs | Determinism checklist; state hash per N ticks |
| Random crash after level change (Unreal) | Raw `UObject*` without `UPROPERTY` | `UPROPERTY() TObjectPtr<>`; `TWeakObjectPtr` |
| `MissingReferenceException` (Unity) | `?.`/`??` on destroyed objects | `if (obj)` / `TryGetComponent` |
| Values leak between Play sessions (Unity) | Statics, domain reload off (6.6+ default) | Reset in `RuntimeInitializeOnLoadMethod(SubsystemRegistration)` |
| CPU-bound render thread, idle GPU | Draw calls/materials | Atlases, batching, instancing (Godot MultiMesh) |
| Web build silent | AudioContext suspended until a gesture | Resume in first pointer/key handler |
| Assets missing only in export/package | String-path loads not included; case mismatch on Linux/web | Preload, include folders, Asset Manager rules; match case |
| Corrupt save after crash | Non-atomic write | Temp + rename + backup |

## Security
General: `../security/MODULE.md`. Game-specific:
- **Cheating:** server authority over outcomes, currency, inventory; validate input rates and ranges; leaderboards accept server-computed or replay-verified scores only.
- **Saves and mods:** offline tampering is harmless; shared economies keep truth on the server. Load mods and downloaded saves as data (JSON, images); Godot resources, `ConfigFile` and `str_to_var` can instantiate scripted objects, Unity `BinaryFormatter` is unsafe: never on untrusted bytes. Tell players mods are code.
- **Clients:** no API secrets in builds; leaderboard and purchase writes go through server-side per-player auth and receipt validation.
- **Network messages:** length-limit and schema-check every packet; never decode engine objects from the network.

## Performance
Measure frame time (ms), never FPS averages, in release builds: Godot Profiler/Visual Profiler/Monitors; Unity Profiler, Frame Debugger, Memory Profiler; Unreal Insights, `stat unit`; browser Performance panel; RenderDoc/PIX.
1. CPU-bound: draw calls, per-object update overhead, physics (layers/masks, sleeping, simple shapes), GC.
2. GPU-bound: overdraw and fill rate (mobile/web: smaller transparent particles, lower internal resolution), shader cost, shadow cascades.
3. Memory: texture compression (ASTC mobile, BCn desktop, KTX2 web); streaming (Godot 4.8 texture budget, Addressables, Unreal soft refs); 4096x4096 RGBA8 = 64 MiB (~85 with mips).

## Verify
| Check | Command | Verdict |
|---|---|---|
| Godot import + tests | `godot --headless --path . --import`; `godot --headless -s addons/gut/gut_cmdln.gd -d --path "$PWD" -gdir=res://test/unit -gexit -gjunit_xml_file=<path>` (exit 0 pass) | PASS/FAIL; no binary = NOT_RUN(unavailable) |
| Godot export | `godot --headless --export-release "<preset>" <out>` (templates match version) | PASS/FAIL or NOT_RUN(unavailable) |
| Bevy/Rust | `cargo clippy -- -D warnings` + `cargo test` (headless `App`) | PASS/FAIL |
| Web game | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"`; `node "${CLAUDE_SKILL_DIR}/kit/smoke.mjs" --browser` (errors, blank canvas); `node "${CLAUDE_SKILL_DIR}/kit/bundle.mjs"` (first load) | PASS/FAIL |
| Determinism | same seed + recorded inputs twice; compare state hashes | PASS/FAIL |
| Engine probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain game-dev` | leads to confirm |
| Unity tests | `Unity -batchmode -nographics -projectPath . -runTests -testPlatform EditMode -testResults out.xml` | NOT_RUN(unavailable) without licensed editor |
| Unreal tests/package | `RunUAT RunUnreal -test=UE.EditorAutomation ...`, `RunUAT BuildCookRun ...` (`unreal.md`) | NOT_RUN(unavailable) without engine |
| Frame budget, feel | profiler on target hardware; human playtest | NOT_RUN: list what to try |

## Review checklist
- [ ] Gameplay in the fixed step or delta-scaled; physics movers in the physics callback
- [ ] Delta clamped, steps capped, rendering interpolated
- [ ] Sim has no rendering, wall clock or unseeded randomness
- [ ] No steady-state allocations in per-frame code
- [ ] Engine object lifetime respected (Unity fake null, Unreal `UPROPERTY`, Godot `is_instance_valid`)
- [ ] Input through actions; rebinding, gamepad and AZERTY unaffected
- [ ] Save format versioned + migrated; atomic write; untrusted files decoded as plain data
- [ ] Multiplayer keeps server authority; packets validated
- [ ] Assets in LFS (locked if unmergeable), caches ignored, `.uid` committed; engine/templates/toolchain pinned
- [ ] Headless sim tests for new rules; determinism test for netcode or replays
- [ ] Content is original

## Go deeper
- `godot.md`: open for Godot 4: 4.4-4.8 changes, typed GDScript, scene/resource traps, physics interpolation, shader baker and stutter monitors, safe saves, GUT CI, exports, 3 -> 4 ports.
- `unity.md`: open for Unity 6: 2026 platform map (6.6 Play mode/serialization, 6.7 last Mono, Unity 7 CoreCLR), fake null, statics, lifecycle, Awaitable, GC, Addressables, Input System, IL2CPP, URP moves, CI.
- `unreal.md`: open for Unreal 5: 5.9 toolchain/licence, UObject GC and `TObjectPtr`, hard vs soft references, Tick/subsystems/GAS/Enhanced Input, Live Coding limits, PSO hitches, RunUAT packaging/tests.
- `web-games.md`: open for browser games: Phaser 3 -> 4 traps, three.js/PixiJS, input, audio, storage eviction, mobile web, portals.
- Siblings: `multiplayer-netcode`, `web-3d-webgpu`, `audio-dsp`, `performance`, `testing`, `mobile`, `security`.

## Sources
- Glenn Fiedler, Fix Your Timestep!: https://gafferongames.com/post/fix_your_timestep/ (facts, own words)
- GGPO rollback SDK: https://github.com/pond3r/ggpo (MIT; concept)
- Godot 4.8 / 4.5 release pages: https://godotengine.org/releases/4.8/ , https://godotengine.org/releases/4.5/ (facts)
- Unity 6.7 what's new: https://docs.unity.com/en-us/engine/6000.7/manual/whats-new/unity67 ; render pipelines 2026: https://unity.com/topics/render-pipelines-strategy-for-2026 ; Personal plan: https://unity.com/products/unity-personal (facts; more in `unity.md`)
- Unreal Engine 5.9 released: https://forums.unrealengine.com/t/unreal-engine-5-9-released/2880274 ; EULA: https://www.gamingonlinux.com/2026/12/epic-games-get-more-generous-with-the-new-unreal-engine-5-9-eula/ (facts)
- Steamworks uploading: https://partner.steamgames.com/doc/sdk/uploading (facts); Godot pipeline compilations: https://docs.godotengine.org/en/4.8/tutorials/performance/pipeline_compilations.html
- GUT 9.6.1: https://github.com/bitwes/Gut (MIT; CLI adapted)
- Registries 2026-12-21: https://crates.io/crates/bevy (0.20.1), https://registry.npmjs.org/ (phaser 4.3.0, pixi.js 8.24.0, three 0.188.0, @babylonjs/core 9.40.0)
