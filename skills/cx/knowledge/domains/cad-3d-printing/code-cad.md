# Code-CAD in depth: OpenSCAD, CadQuery, build123d, FreeCAD

> Read when: writing or debugging a parametric model in code, choosing between kernels, exporting STEP/STL/3MF, or testing geometry in CI.

Facts verified 2026-12-21 against openscad.org news and mailing list, PyPI (build123d 0.15.0 of 2026-12-18, cadquery 2.8.0, trimesh 5.2.5), the BOSL2 README and FreeCAD 26.3 release coverage. Own words.

## Pick the kernel by the deliverable
| Need | Pick | Why |
|---|---|---|
| Quick printable box/bracket, customizer for non-coders | OpenSCAD (+ BOSL2) | Tiny language, Thingiverse-style customizer, fast with Manifold |
| Fillets on arbitrary edges, STEP to a machinist or another CAD | build123d or CadQuery | OpenCascade B-rep keeps exact curves; OpenSCAD only makes meshes |
| Model a human will keep editing in a GUI, drawings, FEM | FreeCAD (scripted with `FreeCADCmd`) | Feature tree, TechDraw, FEM workbench |
| Existing code base | Stay on its kernel | Ports between kernels are rewrites, not translations |

## OpenSCAD
- Stable is still 2021.01 (CGAL only, minutes for heavy booleans); 2026.11-RC1 (2026-12-15) and dev snapshots since August 2025 use **Manifold by default** (`--backend=cgal` only to reproduce old output). Check `openscad --version`: on a 2026 build `--backend=manifold` is redundant, on 2021.01 the flag does not exist and newer syntax is rejected.
- Variables are constants per scope: the last assignment in a scope wins for the whole scope. Use `let()` and functions; never write "x = x + 1" logic.
- `$fn/$fa/$fs`: with `$fn = 0`, fragments = max(min(360/$fa, 2πr/$fs), 5). Set `$fa` and `$fs` once at the top; use `$fn` only locally (e.g. hex = `$fn = 6`).
- Polygon circles are inscribed: a 3 mm hole with 12 fragments is narrower than 3 mm between flats. For accurate holes scale the radius by `1/cos(180/n)` ("polyhole") or add clearance.
- `include <f.scad>` runs the file (its geometry and variables leak in); `use <f.scad>` imports only modules and functions. Libraries: `include` BOSL2's `std.scad` as documented, `use` your own part files.
- Work in 2D first: `offset(r=…)` rounds, `offset(delta=…)` grows, `hull()` of circles makes slots, then `linear_extrude`/`rotate_extrude`. 3D `minkowski()` is the classic slow path.
- Coincident faces: every cutter crosses the faces it cuts by `eps`. Touching solids that should be one part need a small overlap, not exact contact; mailing-list reports from 2026 show dev builds mis-handling touching-but-not-overlapping shapes.
- Mesh export: 2026 list reports describe Manifold-backend STLs flagged with open edges in PrusaSlicer while 3MF from the same model was clean: export 3MF when the slicer accepts it, and run a mesh check either way.
- Customizer: annotate top-level variables (`wall = 2.4; // [1.2:0.4:4]`), save parameter sets to JSON, render a set with `-p params.json -P setname`.
- CLI: `-o out.3mf` picks format from the extension (`--export-format` overrides), `-D 'name=value'` (strings need quotes inside: `-D 'label="A"'`), `--hardwarnings` to fail on the first warning in CI. PNG export needs OpenGL; headless boxes may need `xvfb-run`.

## BOSL2 (BSD-2-Clause, beta)
- Pin a commit: the README calls it beta and still reorganising. A floating checkout breaks old models.
- Attachments replace coordinate bookkeeping: `cuboid([40,20,6], rounding=2, edges="Z") attach(TOP) cyl(d=8, h=5, anchor=BOT);`
- `diff()` with `tag("remove")` children subtracts inside an attachment tree, so holes follow their parent when it moves.
- Threads and fasteners: `threading.scad` (generic, bottle, NPT), `screws.scad` (`screw_hole()` with tolerance classes). Printed threads below ~M8 are weak and fussy: prefer inserts (see `printability-tolerances.md`).

## CadQuery 2.8 (Apache-2.0)
- Install: conda/mamba is the better supported route; pip pulls OCP binary wheels and fails on old distros. Python requirement metadata says >= 3.11; check OCP wheel availability for your Python.
- Fluent `Workplane` chain: `cq.Workplane("XY").box(40,20,6).faces(">Z").workplane().pushPoints([(-12,0),(12,0)]).hole(3.4)`. Selectors: `">Z"` top face, `"|Z"` edges parallel to Z, `"<X"`, `"%CIRCLE"`; combine with `and`/`not`.
- `.edges("|Z").fillet(r)`: `StdFail_NotDone` means the radius does not fit the adjacent geometry or edges came from a messy boolean. Fillet early on simple bodies, use a smaller radius, or chamfer.
- `cq.exporters.export(obj, "part.step")`; for STL pass `tolerance` (linear, mm) and `angularTolerance` (rad). `cq.Assembly` with constraints exports STEP with names and colors.
- CQ-editor and `show_object()` are for viewing; scripts used in CI must also run without them (guard `show_object` with `if "show_object" in globals()`).

## build123d 0.15 (Apache-2.0, Python >= 3.12)
- Two styles, same kernel: builder mode (`with BuildPart() as p: Box(...); Hole(...)` with `Mode.SUBTRACT`) and algebra mode (`part = Box(...) - Pos(…) * Cylinder(...)`). Algebra mode is easier to generate from code and to unit-test.
- Locations: `Pos`, `Rot`, `Locations`, `GridLocations`, `PolarLocations`. Selection: `part.edges().filter_by(Axis.Z)`, `.sort_by(Axis.Z)[-1]`, `.group_by(Axis.Z)[-1]` instead of fragile index picks.
- Export: `export_step`, `export_stl(…, tolerance=, angular_tolerance=)`, and the `Mesher` class for 3MF with units and several parts.
- 0.15.0 came out 2026-12-18: pin the version (APIs still move between 0.x releases) and re-run geometry assertions after any upgrade.
- Viewer: `ocp_vscode` `show()`; keep it out of the import path of library code.

## FreeCAD headless (26.3, calendar versions since December 2026)
- Versions: 1.1.x was followed by 26.3 (three releases a year, next 27.1). 26.3 builds against OpenCASCADE 8 (7 still supported), runs recomputes in the background in the GUI and opens the topological-naming API to add-ons; read its release notes before upgrading scripts and start from a fresh user config.
- `FreeCADCmd script.py` (or `freecadcmd`) runs without the GUI; `import FreeCAD as App, Part, Mesh, MeshPart`.
- Always `doc.recompute()` after changing parameters and before export; check `obj.isValid()` and `shape.isValid()`. A stale feature tree exports the previous geometry silently.
- B-rep to mesh with control: `MeshPart.meshFromShape(Shape=s, LinearDeflection=0.02, AngularDeflection=0.1)`; STEP with `shape.exportStep(path)`.
- Topological naming: references like `Face6` can move after an upstream edit. FreeCAD 1.0 added mitigation, but scripts should still pick faces by geometry (normal direction, centre of mass) rather than index.
- Parameters in a spreadsheet (`Spreadsheet::Sheet`, aliases, `obj.setExpression('Length', 'Params.length')`) keep GUI users and scripts on one source of truth.

## Parameters and structure (any kernel)
- One parameter block at the top (or a dataclass): dimensions in mm, clearances, printer assumptions (nozzle, layer). Derived values computed, never typed twice.
- Name features by function (`screw_clear_d`, `insert_hole_d`, `lid_gap`) so a later request maps to one variable.
- Separate parts into functions/modules taking parameters; render an assembly view for checking and each part alone for export, each already in print orientation.
- Write a short header comment: units, print orientation, material, nozzle, supports expected (none, or where).

## Testing geometry in CI
- Assert facts, not file hashes: mesh bytes change across versions. Check bounding box, volume within a tolerance, hole count, watertightness.
```python
import trimesh
m = trimesh.load_mesh("out/part.stl")
assert m.is_watertight and m.is_volume, "mesh not closed"
ext = m.bounds[1] - m.bounds[0]
assert abs(ext[0] - 40) < 0.05 and abs(ext[2] - 6) < 0.05, ext
```
- B-rep: `part.volume`, `part.bounding_box().size`, `len(part.faces().filter_by(GeomType.CYLINDER))` in build123d; `shape.Volume`, `shape.BoundBox` in FreeCAD.
- Render a preview PNG for review where OpenGL is available; when not, report `NOT_RUN(unavailable)` for the visual check instead of claiming it.
- Slice in CI with committed profiles to catch "object outside print volume" and empty layers early.
- Load meshes with `trimesh.load_mesh` (or `load_scene`): plain `trimesh.load` is deprecated and can hand back a Scene for 3MF/glTF.

## Sources
- https://openscad.org/news.html
- https://lists.openscad.org/empathy/thread/TMJEJCZINIJNYJX2YF7IDNBAPQY66KIF
- https://alternativeto.net/news/2026/12/freecad-26-3-arrives-with-multi-document-editing-atomic-recomputes-and-new-release-cadence/
- https://trimesh.org/trimesh.exchange.load.html
- https://pypi.org/p/build123d
