# Godot 4 (GDScript and C#): patterns and traps

> Read when: the project has `project.godot` (GDScript or C#): typed GDScript, scene/resource traps, physics interpolation, shader stutter, saves, headless CI, web/Android export, Godot 3 -> 4 ports. Read `config/features` in `project.godot` first: it names the minor the project was saved with. Verified: 2026-12-21 (4.8 and 4.5 release pages, godot-docs source for CLI, web export, physics interpolation and pipeline compilations; GUT 9.6.1).

## Version notes that change code
| Version | Change that matters |
|---|---|
| 4.8 | C# requires .NET 10 (VS 2026 if using Visual Studio; .NET 8 is EOL); texture streaming (Forward+/Mobile, `Rendering > Textures > Streaming`, VRAM budget); non-allocating `PhysicsDirectSpaceState2D/3D` query methods (over 10x faster raycasts in some cases: use them in hot loops); new projects ignore gamepads while unfocused; a string used as a comment warns ("standalone expression"); XR projects must set the current camera |
| 4.7 | `AreaLight3D`, HDR output, `Tween.tween_await()`, built-in `VirtualJoystick`, `DrawableTexture2D` |
| 4.6 | Jolt is the default 3D physics for new projects (existing keep their setting); new Windows projects default to Direct3D 12; glow blends before tonemapping |
| 4.5 | Shader baker export option; `@abstract` classes/methods; variadic params (`...args: Array`); Always Track Call Stacks (backtraces in release builds); engine errors detectable by tests; TileMapLayer merges cell collision into larger shapes (code assuming one body per tile breaks); `duplicate_deep()` |
| 4.4 | `.uid` files beside scripts/resources (commit them); typed dictionaries; ubershaders + load-time pipeline precompilation |
| 3 -> 4 | See the migration table below; most Godot 3 snippets on the web do not compile in 4 |

Read the official migration guide for the target minor before upgrading a project; upgrades rewrite scene files, so do them in a separate commit.

## Repo hygiene
- Ignore `.godot/` (import cache, editor state, export credentials). Commit `project.godot`, `export_presets.cfg`, `*.import`, `*.uid`, `*.tscn`, `*.tres`.
- A fresh clone has no import cache: run the editor once headless to import before tests or exports (check `godot --help` for `--import` on your version).
- Text scenes (`.tscn`/`.tres`) merge; binary `.scn`/`.res` do not. Keep scenes small and composed so two people rarely touch one file.

## GDScript 3 -> 4 (old -> new)
| Godot 3 | Godot 4 |
|---|---|
| `yield(obj, "sig")` | `await obj.sig` |
| `connect("hit", self, "_on_hit")` | `hit.connect(_on_hit)` |
| `emit_signal("hit", 3)` | `hit.emit(3)` |
| `export var speed = 10`, `onready var x` | `@export var speed := 10.0`, `@onready var x` |
| `tool` | `@tool` |
| `KinematicBody2D` + `move_and_slide(vel)` | `CharacterBody2D`: set `velocity`, call `move_and_slide()` |
| `Spatial`, `instance()` | `Node3D`, `instantiate()` |
| `File.new()` | `FileAccess.open(path, FileAccess.READ)` |
| `setget` | `var hp: int: set(v): hp = clampi(v, 0, max_hp)` |
| `PoolStringArray`, `rand_range` | `PackedStringArray`, `randf_range` |

## Typed GDScript (default for new code)
- Type every declaration: `var speed: float = 200.0`, `var enemies: Array[Enemy] = []`, `func hit(d: int) -> void`. Typed code catches errors at parse time and runs faster.
- Turn on the `untyped_declaration` warning (Project Settings -> Debug -> GDScript) and treat it as an error in new projects.
- `class_name Enemy` registers a global type; avoid name clashes with built-in classes.
- `:=` infers the type; it fails on `Variant` returns (e.g. `get_node`), so annotate those: `var hp_bar: ProgressBar = %HPBar`.

## Scene and node patterns
- "Call down, signal up": parents call methods on children; children emit signals; siblings talk through the parent or a signal bus. No `get_node("../../UI/Label")` across the tree.
- Mark nodes you reference as Unique Name and use `%Name`; cache them in `@onready` vars, never `get_node` in `_process`.
- `@export var target: Node3D` (node references in the inspector) beats NodePath strings.
- Autoloads for services (save, audio, scene switching, settings). Game state in autoloads becomes global mutable soup; prefer resources or a state node passed down.
- Groups (`add_to_group("enemies")`, `get_tree().call_group(...)`) for broadcast, not for lookups in hot paths.
- `_ready()` runs on children before the parent; `_enter_tree()` parent first. Don't assume a sibling is ready in your `_ready`; use `await owner.ready` or have the parent wire them.

## Lifecycle and memory traps
| Trap | Fix |
|---|---|
| Changing physics state inside a physics callback errors ("Can't change this state while flushing queries") | `shape.set_deferred("disabled", true)`, `call_deferred("add_child", n)` |
| Using a node after `queue_free()` | It frees at end of frame; check `is_instance_valid(n)`; disconnect or guard timers |
| `await` resumes after the node was freed | Check `is_inside_tree()` after the await, or tie the await to a node-owned signal |
| Editing a `Resource` (material, curve, custom data) on one instance changes all | Resources are shared by default: `resource.duplicate()` or enable `resource_local_to_scene` |
| `free()` on a node in the tree mid-frame | Use `queue_free()` |
| Orphan nodes leak (created, never added) | `Performance.OBJECT_ORPHAN_NODE_COUNT` monitor; free what you remove with `remove_child` |

## Physics, timing, input
- Gameplay movement in `_physics_process(delta)` (60 ticks/s default); visuals in `_process`. `CharacterBody.move_and_slide()` uses the physics delta internally: called from `_process` it runs at the wrong speed (probe `godot-process-move-without-delta`).
- Physics interpolation (`Physics > Common > Physics Interpolation`): move interpolated nodes only inside the physics tick, call `reset_physics_interpolation()` after spawning or teleporting (else visible streaking), and debug by temporarily setting Physics Ticks per Second to 10: every node moved outside the tick visibly stutters.
- Collision layers say what a body is; masks say what it scans. Most "no collision" bugs are a layer/mask mismatch.
- `Area2D/3D` detects overlaps, bodies collide. Fast projectiles: raycast/shape-cast per tick or enable continuous collision.
- Read gameplay input in `_unhandled_input` or via `Input.is_action_*` with actions from the Input Map; UI (`Control`) consumes clicks first in `_gui_input`. Never hardcode keycodes.

## Saves and data
- Write to `user://` (per-user OS dir); `res://` is read-only in exported games.
- Settings: `ConfigFile` for files your own game wrote. Saves: JSON or `var_to_bytes` without objects. `ConfigFile.load/parse` and `str_to_var` parse `Object(...)` values whose script `_init` runs on parse (godot issue #80562): never use them on downloaded, shared or modded files.
- `JSON.parse_string` returns all numbers as `float`: convert ids/counts back with `int()` and validate.
- Never load player-supplied or downloaded `.tres`/`.res`/`.scn` with `ResourceLoader.load`/`load()`: resources can carry scripts that run. Never decode with object support (`bytes_to_var_with_objects`, `get_var(true)`) from untrusted data, including network packets.
- Atomic save:
```gdscript
func save_game(data: Dictionary) -> Error:
    var tmp := "user://save.tmp"
    var f := FileAccess.open(tmp, FileAccess.WRITE)
    if f == null: return FileAccess.get_open_error()
    f.store_string(JSON.stringify({"version": 3, "data": data}))
    f.close()
    var dir := ProjectSettings.globalize_path("user://")
    DirAccess.copy_absolute(dir + "save.json", dir + "save.bak") # ignore error on first save
    return DirAccess.rename_absolute(dir + "save.tmp", dir + "save.json")
```

## C# in Godot 4
- Scripts are `public partial class Player : CharacterBody2D` (partial is required: source generators fill the rest).
- Signals: `[Signal] public delegate void HitEventHandler(int damage);` then `EmitSignal(SignalName.Hit, 3)` or the generated event `Hit += OnHit;`. The `EventHandler` suffix is required.
- `[Export]` for inspector fields; use the `Godot .NET` editor build; Godot 4.8 needs the .NET 10 SDK on every dev machine and CI runner.
- Interop cost: cache `StringName`/`NodePath` values and node references; avoid per-frame `GetNode`, LINQ and allocations in `_Process`.
- Godot 4 C# projects cannot export to Web (docs, 4.8): choose GDScript for any web target.

## Rendering and performance
- Renderers: Forward+ (desktop), Mobile, Compatibility (OpenGL/WebGL 2; the only one for web). Choose at project start; switching later changes looks.
- Many identical meshes: `MultiMeshInstance3D/2D`. Off-screen logic: `VisibleOnScreenNotifier` to disable processing; `set_process(false)` for idle nodes.
- Profile with the Debugger: Profiler (script time per function), Visual Profiler (GPU/CPU per pass), Monitors (draw calls, objects, orphan nodes). Profile an exported release build for real numbers.
- Static typing in GDScript is a free speedup in hot loops.

## Shader (pipeline) stutter
- 4.4+ precompiles pipelines at load for everything the RenderingServer has seen, and ubershaders cover variants while optimized ones compile in the background. Stutter remains for: 2D canvas items (no precompilation), meshes or scenes first instanced mid-game (preload or instance hidden during loading), materials/effects never seen before, and toggling features such as MSAA at runtime.
- Shader baker (4.5+, export preset `Shader Baker > Enabled`): ships SPIR-V/DXIL/MIL so first launch skips shader compilation (up to 20x faster loads reported on Metal/D3D12). Forward+ and Mobile only; no effect on Compatibility or web; the editor OS limits targets (Linux bakes Vulkan only, Windows Vulkan+D3D12, macOS Vulkan+Metal). It does not bake driver pipelines.
- Verify with the debugger's pipeline compilation monitors (Canvas, Mesh, Surface, Draw, Specialization): counts rising outside loading screens are your hitches; Draw-step compilations are an engine bug to report.

## Headless CI and tests
```sh
godot --headless --path . --import                      # build import cache on a fresh clone (check flag)
godot --headless -s addons/gut/gut_cmdln.gd -d --path "$PWD" -gdir=res://test/unit -gexit   # exit 0 pass, 1 fail
godot --headless --export-release "Linux" build/game.x86_64   # preset name from export_presets.cfg
```
- Export templates must be installed for the exact editor version string; a mismatch fails the export, not the tests. `--export-debug`/`--export-pack` imply `--import`; `--export-patch` exports changed files only.
- GUT 9.6 (Godot 4.5+) fails a test on any unhandled `push_error` or engine error: assert expected ones with `assert_push_error`/`assert_engine_error` (single string; counts via `*_count`). Add `-gjunit_xml_file=<path>` for CI test reports; `-gexit` exits after the run.
- Keep simulation logic in plain scripts/resources that tests can instantiate without scenes or rendering.
- Map results to ULTRON: test exit 0 = PASS, 1 = FAIL; no Godot binary in the sandbox = NOT_RUN(unavailable); missing templates = export NOT_RUN(unavailable) while tests can still PASS.

## Exports
- Web: Compatibility renderer only. Thread-enabled builds need cross-origin isolation headers (COOP/COEP) on the host; the non-threaded build option avoids that (check your version's Web export options). Test audio start after a click.
- Android: Android SDK, JDK and a release keystore; signing passwords live in `.godot/export_credentials.cfg` (not committed). Confirm the exported target SDK meets Google Play's current floor (36 as of 2026-12).
- Desktop: sign and notarize like any desktop app (`../desktop/MODULE.md`).

## Sources
- Godot 4.8 release page: https://godotengine.org/releases/4.8/ (facts)
- Godot 4.7 release page: https://godotengine.org/releases/4.7/ (facts)
- Godot 4.6 release page: https://godotengine.org/releases/4.6/ (facts)
- Godot 4.7.1 maintenance release: https://godotengine.org/article/maintenance-release-godot-4-7-1/ (facts)
- GUT command line: https://gut.readthedocs.io/en/latest/Command-Line.html ; repo https://github.com/bitwes/Gut (MIT; 9.6.1 CHANGES.md)
- Godot 4.5 release page: https://godotengine.org/releases/4.5/ (facts)
- Godot docs source (CC-BY 3.0; facts): pipeline compilations https://docs.godotengine.org/en/4.8/tutorials/performance/pipeline_compilations.html , physics interpolation https://docs.godotengine.org/en/stable/tutorials/physics/interpolation/physics_interpolation_quick_start_guide.html , command line and web export pages in https://github.com/godotengine/godot-docs
- ConfigFile/str_to_var object parsing (issue #80562, quoted in): https://forum.godotengine.org/t/does-this-configfile-scanner-prevent-arbitrary-code-execution/142353 (facts)
