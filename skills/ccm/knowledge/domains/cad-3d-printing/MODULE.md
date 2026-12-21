# CAD and 3D printing

> Load when: generating or fixing printable parts from code: `*.scad` (OpenSCAD, BOSL2), CadQuery/build123d/FreeCAD Python scripts, `*.stl`/`*.3mf`/`*.step`/`*.stp` output, slicer profiles (PrusaSlicer/OrcaSlicer `*.ini`/`*.json`/`*.3mf` projects), G-code (`*.gcode`, start/end code), Klipper `printer.cfg`/`macros.cfg`, Marlin `Configuration.h`; tasks: enclosure, bracket, mount, print-in-place hinge, snap-fit, threads, heat-set inserts, tolerances, FDM/resin. Skip when: firmware on the printer's MCU beyond config (`../embedded-iot/MODULE.md`), game/render meshes (`../game-dev/MODULE.md`, `../graphics-media/MODULE.md`). Pairs with: `../scripting-automation/MODULE.md`, `../testing/MODULE.md`, `../embedded-iot/MODULE.md`. Verified: 2026-12-19.

## Inspect first
1. Which kernel: OpenSCAD (CSG on meshes, no STEP out), CadQuery/build123d (OpenCascade B-rep: STEP, fillets), FreeCAD (B-rep + GUI document). The deliverable format decides: a machinist or another CAD tool needs STEP; a slicer needs STL/3MF.
2. Versions: `openscad --version` (stable is still 2021.01 with CGAL; 2026.11-RC1 and dev snapshots render with Manifold by default), `pip show cadquery build123d`, `FreeCADCmd --version` (1.1.x, then calendar versions from 26.3). Behaviour and speed differ by orders of magnitude between them.
3. Units and axes: every file in mm? Z up? STL carries no units: an inch part arrives 25.4x too small.
4. The printer: process (FDM nozzle size, resin), slicer and firmware (Marlin/Klipper/Bambu), build volume, material. Clearances depend on all of them.
5. Functional constraints: what mates with what (screws, bearings, PCB holes), load direction, temperature (PLA softens around 60 °C: a car dashboard kills it), outdoor/UV.
6. Existing parameters: one source of truth for dimensions (top-level variables, a dataclass), or magic numbers scattered through the model.
7. How the part is checked today: render, mesh check, slicer warnings, a test print.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Code-CAD for simple printables | OpenSCAD + BOSL2 (BSD-2, beta, needs 2021.01+) | fillets/chamfers on arbitrary edges, STEP needed -> build123d |
| Python B-rep | build123d 0.15 (Apache-2.0, Python >= 3.12) or CadQuery 2.8 (Apache-2.0) (verified 2026-12) | existing CadQuery codebase: stay; conda install when pip OCP wheels fail |
| Parametric GUI + scripting | FreeCAD 26.3 (or 1.1.x) headless `FreeCADCmd` | assemblies/drawings a human edits later |
| OpenSCAD backend | Manifold (default in 2026.11 RC/dev builds) | `--backend=cgal` only to reproduce old output; Manifold is typically orders of magnitude faster |
| Mesh export to slicer | 3MF (units, multiple objects, colors) | STL when the toolchain accepts nothing else; binary STL |
| Exchange to other CAD | STEP AP214/AP242 from B-rep kernels | never convert STL to STEP and call it CAD |
| Slicer | PrusaSlicer 2.9.8 (3.0 in beta since 2026-12-16) / OrcaSlicer 2.5.4 (AGPL-3.0, CLI usable; checked 2026-12-21) | vendor slicer for closed printers (Bambu Studio) |
| FDM clearance | 0.2 mm per side sliding, 0.3-0.4 mm separate parts / print-in-place (0.4 nozzle) | calibrated printer: measure with a test coupon, then tighten |
| Threads below M8 | heat-set inserts or captive nuts | modeled threads for M8+ / bottle caps / coarse custom threads |

## Rules
1. Keep every dimension that a user may change as a named top-level parameter with units in the name or comment (`wall_mm = 2.4`), because magic numbers make a "make it 5 mm wider" request break three features.
2. Derive features from the mating part's real numbers (screw nominal, insert spec, PCB hole pattern) plus an explicit clearance variable, because hard-coding "3.4" hides whether it is a clearance hole or a tap hole.
3. Subtract with overlap: cutting tools extend `eps` (0.01-0.1 mm) beyond each face they cut through, because coincident faces give zero-thickness skins and z-fighting.
4. Size walls as a multiple of the extrusion width (0.4 nozzle: 0.45 line -> 0.9/1.35/1.8 mm), because a 1.0 mm wall prints as two perimeters plus a gap or thin infill.
5. Design out supports: overhangs <= 45° from vertical, horizontal holes as teardrops or flat-topped, bridges short, chamfer (not fillet) downward-facing edges, because supports scar surfaces and fail.
6. Orient for load: layer lines are the weak plane (inter-layer bonding is much weaker than the extruded line); clips, hooks and pegs must not load across layers.
7. Chamfer the first-layer edges 0.3-0.5 mm (or rely on the slicer's elephant-foot compensation, ~0.2 mm for 0.4 nozzle), because squished first layers stop mating parts from fitting.
8. For print-in-place joints keep >= 0.3 mm gap everywhere, including the Z gap between layers, and avoid large flat contacts, because bridged surfaces sag and fuse.
9. Export watertight, manifold meshes and check them before handing to a slicer (no open edges, no self-intersections), because slicers "repair" silently and may fill or drop features.
10. Export STL/3MF at a resolution matched to the printer: OpenSCAD `$fa = 2-6; $fs = 0.2-0.4` rather than a global `$fn = 200`; B-rep linear tolerance ~0.01-0.05 mm, because over-fine meshes bloat files and slow everything without printing better.
11. Never disable or loosen firmware thermal protection or raise max temps to make an error go away (Marlin defaults: runaway 40 s / 4 °C hotend, 20 s / 2 °C bed, heating watch +2 °C in 40 s; Klipper `verify_heater` `max_error` 120, `check_gain_time` 20 s / 60 s bed), because it is the fire safeguard; find the cause (`slicers-gcode.md`).
12. Treat G-code and macros as machine control: wait for temperatures (`M109`/`M190`, `TEMPERATURE_WAIT`), home before moves, restore absolute mode, keep moves in bounds; never send a job to a printer without the user starting it.
13. State material and printer assumptions in the file header (nozzle, layer height, material, clearance used), because a part tuned on one printer fails on another.

**Expert moves.** (a) Pick material by service temperature first: PLA softens near 55-60 °C; PETG for mild heat/outdoor, ASA for UV, PA/PC above ~80 °C. (b) Speed is capped by melt rate: layer x width x speed <= hotend flow (0.2 x 0.45 mm at 12 mm3/s = ~133 mm/s); set max volumetric speed in the slicer. (c) Strength from walls and orientation: 3-4 perimeters + 15-25 % gyroid beats 50 % infill. (d) Calibrate in order: PID, extruder steps, Z, flow, pressure advance, input shaping, volumetric limit. (e) Dry filament before tuning retraction; nylon/TPU from a dry box. (f) Hardened nozzle for CF/GF fills. (g) Design for the printer's measured clearance with a 10-minute coupon, not a forum number. (h) B-rep (build123d/CadQuery) once fillets, STEP or many revisions matter; OpenSCAD for simple parametric printables.

## Patterns
**Parametric OpenSCAD part with BOSL2 (insert boss + clearance).**
```openscad
include <BOSL2/std.scad>
$fa = 4; $fs = 0.3;                 // mesh quality from size, not a global $fn
wall = 2.4; clr = 0.2; eps = 0.05;
insert_d = 4.0; insert_h = 5.7;     // CNC Kitchen M3x5.7 hole per vendor chart
module boss(h = 8) difference() {
  cyl(d = insert_d + 2*3, h = h, anchor = BOT, chamfer1 = 0.4);
  up(h - insert_h - 1) cyl(d = insert_d, h = insert_h + 1 + eps, anchor = BOT);
}
boss();
```
**build123d (algebra mode) with STEP and STL export.**
```python
from build123d import Box, Cylinder, Pos, Align, fillet, Axis, export_step, export_stl
W, D, H, hole_d = 40, 20, 6, 3.4          # mm; 3.4 = M3 clearance
part = Box(W, D, H, align=(Align.CENTER, Align.CENTER, Align.MIN))
part = fillet(part.edges().filter_by(Axis.Z), radius=3)
part -= Pos(12, 0, 0) * Cylinder(hole_d / 2, H * 3)   # cutter longer than the part
export_step(part, "bracket.step")
export_stl(part, "bracket.stl", tolerance=0.01, angular_tolerance=0.1)
```
**Headless pipeline (CI or agent).**
```bash
openscad -D 'wall=2.4' -o out/part.3mf part.scad   # 2026.11 RC/dev: Manifold by default
prusa-slicer --load printer.ini --load print.ini --load filament.ini -g -o out/part.gcode out/part.3mf
```
**Klipper macro skeleton (state saved, params cast).**
```ini
[gcode_macro PARK]
gcode:
  {% set z = params.Z|default(10)|float %}
  SAVE_GCODE_STATE NAME=park
  G91
  G1 Z{z} F600
  G90
  G1 X5 Y5 F6000
  RESTORE_GCODE_STATE NAME=park
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Slicer reports open edges / "repaired" | Coincident faces, zero-thickness walls, touching-but-not-overlapping solids | Overlap with `eps`, union touching parts with overlap, export 3MF, recheck |
| Holes too small, pins too big | FDM shrinks holes and squashes first layer | Clearance variable, polyhole/teardrop, test coupon, elephant-foot setting |
| Print-in-place hinge fused | Gap < 0.3 mm or Z gap missing; sagging bridge | 0.3-0.4 mm gaps all axes, cone pins, avoid flat overhang contact |
| Part breaks along layer line | Load across layers | Reorient, thicker walls/more perimeters, fillets at roots |
| Part 25.4x too small/large | STL unit mismatch (inch vs mm) | Model in mm, 3MF carries units, check bbox on import |
| OpenSCAD render takes minutes | CGAL backend, `minkowski()` on complex shapes, huge `$fn` | Manifold backend, `$fa/$fs`, offset() in 2D before extrude |
| CadQuery fillet raises `StdFail_NotDone` | Radius >= adjacent face size or fillet after boolean on tiny edges | Smaller radius, fillet before booleans, select edges precisely |
| FreeCAD script exports old shape | No `doc.recompute()` before export | Recompute, check `obj.isValid()` / `shape.isValid()` |
| Stringy, rough curved surfaces | Over-coarse mesh (`$fn` low, large deflection) | `$fs` ~0.3, linear tolerance 0.01-0.05 mm |
| Heat-set insert pops out or cracks boss | Hole too big/small, wall too thin | Vendor hole chart, depth = length + 1 mm, ~2 mm+ plastic around knurl |
| Nozzle crashes after a macro | Macro left printer in `G91` relative mode | `SAVE/RESTORE_GCODE_STATE`, explicit `G90` |
| Cold extrusion / under-extruded first line | `M104` without wait before purge | `M109`/`TEMPERATURE_WAIT` before extruding |
| Klipper "unsupported operand" in macro | `params.X` is a string | `|float` / `|int` with `|default()` |
| Stringing, popping, weak layers | Wet filament | Dry per material (`materials-calibration.md`), store with desiccant |
| Under-extrusion only at high speed | Over the hotend's volumetric flow | Set max volumetric speed; slower, hotter, or bigger nozzle |
| Ringing / bulged corners | No input shaping / pressure advance tuned per filament | `SHAPER_CALIBRATE`; `TUNING_TOWER` for PA |
| "Thermal runaway" / "Heating failed" halt | Part fan on the block, missing sock, PID/MPC tuned without fan, loose thermistor | Fix duct/sock, retune with fan (`M303`/`M306 T`, `PID_CALIBRATE`), reseat sensor; never widen limits |

## Security
- Never weaken printer safety for convenience: thermal runaway (`THERMAL_PROTECTION_*` in Marlin, `verify_heater` in Klipper), `max_temp`, endstops, `min_extrude_temp`, `PREVENT_COLD_EXTRUSION`.
- Printer hosts (Moonraker/OctoPrint/Mainsail) on a LAN control a heater: no port-forwarding, auth on, `trusted_clients` limited to LAN ranges (never `0.0.0.0/0`), API keys out of repos, no remote start without camera/supervision.
- ABS/ASA/PC emit styrene and ultrafine particles: enclosure with filtration or ventilation away from people.
- Downloaded `.3mf` projects can carry G-code/start scripts and slicer post-processing scripts: read them before slicing; never run a post-processing script you have not read.
- Weapons and regulated parts (firearm components, suppressors) are out of scope regardless of how the request is framed.

## Performance
- OpenSCAD: Manifold backend; prefer 2D (`offset`, `hull` in 2D) then `linear_extrude`; avoid `minkowski` in 3D; cache repeated geometry in modules; use `render()` sparingly to fence slow subtrees in preview.
- B-rep: fewer, bigger booleans (`part -= [many cutters]` in one fuse), fillet last on simple bodies, avoid splines where arcs work.
- Batch variants: `-D` overrides (OpenSCAD) or a Python loop over parameter sets, writing one file per variant; parallelise with one process per variant.
- Slicing in CI: CLI with pinned profile files committed to the repo, so G-code changes are reviewable.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Model builds headless | `openscad -o out.3mf part.scad` / `python part.py` / `FreeCADCmd script.py` | exit 0, file written; else FAIL |
| Mesh sanity | `python -c "import trimesh,sys; m=trimesh.load_mesh(sys.argv[1]); print(m.is_watertight, m.is_volume, m.bounds)" out.stl` | watertight and volume True, bounds in mm as expected |
| Dimensions | assert bbox and key distances in the script (build123d `part.bounding_box()`) | PASS/FAIL against parameters |
| Slices | `prusa-slicer -g --load ... out.3mf` (or `--info`) | no errors; warnings read and reported |
| G-code bounds/temps | grep `M104/M109/M140/M190`, max X/Y/Z vs build volume | PASS/FAIL |
| Fit | print a 10-20 min test coupon (clearance ladder) | user only; in sandbox `NOT_RUN(unavailable)` |
Report which checks ran; a render that opens in a viewer is not a printability check.

## Review checklist
- [ ] Parameters named with units; mating dimensions from specs plus explicit clearance.
- [ ] Cutters overlap faces; no coincident faces or touching-only solids.
- [ ] Walls multiple of line width; overhangs <= 45° or supported on purpose; horizontal holes teardropped.
- [ ] Orientation and layer direction match the load.
- [ ] Mesh watertight; units mm; 3MF/STEP where the consumer needs it.
- [ ] Mesh resolution from `$fa/$fs` or tolerance, not a global huge `$fn`.
- [ ] G-code/macros wait for heat, home, restore absolute mode, stay in bounds.
- [ ] No firmware safety disabled; no remote print start.

## Go deeper
- `code-cad.md`: open for OpenSCAD/BOSL2 idioms, CadQuery vs build123d APIs, FreeCAD headless scripting, topological naming, STEP/STL export settings, testing geometry in CI.
- `printability-tolerances.md`: open for fit tables, print-in-place, snap-fits, threads vs inserts vs nuts, orientation and strength, resin specifics, test coupons.
- `materials-calibration.md`: open for filament choice (temperature, UV, abrasives, food contact), drying, calibration order with Klipper/Marlin commands (PID, rotation distance, PA, input shaping), volumetric-flow speed limits, non-geometry print defects.
- `slicers-gcode.md`: open for PrusaSlicer/OrcaSlicer CLI and profiles, start/end G-code, Marlin vs Klipper, thermal-runaway guards with exact defaults and false-trip causes, macro evaluation timing, post-processing, safe printer automation.

## Sources
- https://openscad.org/news.html
- https://man.archlinux.org/man/openscad.1.en
- https://lists.openscad.org/empathy/thread/KB6GS2JJ7H6A3FGAB7UWRFJLOOERD663
- https://github.com/BelfrySCAD/BOSL2
- https://pypi.org/p/build123d
- https://pypi.org/project/cadquery
- https://alternativeto.net/news/2026/12/freecad-26-3-arrives-with-multi-document-editing-atomic-recomputes-and-new-release-cadence/
- https://www.klipper3d.org/Config_Reference.html
- https://github.com/MarlinFirmware/Configurations
- https://manpages.debian.org/trixie/prusa-slicer/prusa-slicer.1.en.html
- https://www.klipper3d.org/Command_Templates.html
- https://www.klipper3d.org/Pressure_Advance.html
- https://www.klipper3d.org/Measuring_Resonances.html
- https://github.com/prusa3d/PrusaSlicer/releases
- https://trimesh.org/trimesh.exchange.load.html
- https://help.prusa3d.com/en/article/elephant-foot-compensation_114487
- https://makerspace.uflib.ufl.edu/services/3dprocess/recommended-software-for-3d-printing/designing-for-3d-printing-tolerances-on-the-mk4-and-xl/
- https://qidi3d.com/blogs/guides/heat-set-inserts-3d-prints
