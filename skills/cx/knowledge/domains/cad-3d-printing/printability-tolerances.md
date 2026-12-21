# Printability, fits and fasteners

> Read when: a printed part must fit, move, clip, hold a screw or carry load: clearances, print-in-place, snap-fits, threads, heat-set inserts, orientation, FDM vs resin.

Numbers are starting points for a 0.4 mm nozzle on a tuned FDM printer, from the UF makerspace tolerance guide, Prusa's elephant-foot article and CNC Kitchen insert dimensions (as reported by QIDI). Always confirm with a test coupon on the target printer. Own words.

## Fit table (FDM, per side unless stated)
| Fit | Gap | Use |
|---|---|---|
| Press / interference | 0 to -0.1 mm, test first | Pins into holes, bearings (prefer a crush-rib design) |
| Snug / locating | 0.1-0.15 mm | Alignment features, lids that must not rattle |
| Sliding | 0.15-0.2 mm | Rails, tabs, drawers |
| Loose | 0.2-0.25 mm | Covers, adjustable parts |
| Separate parts that assemble | 0.3-0.4 mm | Two printed parts mated after printing |
| Print-in-place moving joint | 0.3-0.4 mm all axes, larger on a worn printer | Hinges, chain links, gears printed assembled |
Resin printers hold tighter (often 0.05-0.15 mm), but uncured resin trapped in small gaps fuses joints: wash and cure moving parts while moving them.

## Holes, pins and first layer
- Vertical holes print undersize (polygon facets plus inward squish). Model holes with clearance and, for precise bores, print slightly under and drill/ream.
- Horizontal holes sag at the top: teardrop profile (45° roof) or a flat roof bridged, or drill afterwards.
- Elephant foot: the first layer spreads outward. Slicer compensation (~0.2 mm for a 0.4 nozzle in PrusaSlicer) or a 0.3-0.5 mm chamfer on the bottom edge of anything that mates.
- Pins smaller than ~3 mm across break at the layer lines when printed vertically: print them lying down, or replace with a metal pin/filament piece.

## Walls, features, overhangs
- Walls: integer multiples of line width (0.45 mm lines: 0.9, 1.35, 1.8, 2.25 mm). Structural walls >= 3 perimeters (~1.2-1.6 mm), screw bosses more.
- Minimum feature: about one line width in XY, one or two layers in Z. Text: raised/engraved >= 0.6 mm deep, strokes >= 0.5 mm wide, bold fonts.
- Overhangs up to ~45° from vertical print clean; beyond that chamfer, add a sacrificial support layer or split the part. Bridges up to ~10-20 mm are usually fine; long bridges droop.
- Fillets on bottom edges create unsupported overhangs; use chamfers on downward faces and fillets on upward/vertical ones.

## Orientation and strength
- Inter-layer bonding is the weak direction. Put layers perpendicular to bending stress: a hook prints on its side, a clip's flexing arm lies in the XY plane.
- Strength comes first from perimeters and wall thickness, then infill. Raising infill percentage does little for a thin boss; more perimeters and a thicker boss do.
- Sharp inside corners concentrate stress: add a 1-2 mm fillet at the root of arms and bosses.
- Material quick guide: PLA stiff, creeps under load and softens around 60 °C; PETG tougher, better for clips and heat; ASA/ABS for outdoor/heat (enclosure, fumes); TPU for flex; nylon/CF blends need drying.

## Snap-fits and living hinges
- Cantilever snap: arm length >= ~5x its thickness, printed with the flex in the XY plane, root filleted; undercut 0.5-1 mm with a 30-45° lead-in so it assembles without breaking.
- PLA snaps survive few cycles; PETG/nylon handle repeated use. Design a release path or accept one-time assembly.
- Living hinges in FDM work only in tough flexible materials (PP, some PETG/TPU) with the hinge in the XY plane, a few layers thick.

## Print-in-place mechanisms
- Gaps 0.3-0.4 mm in every direction, including the vertical gap between a moving part and the surface below it (the first layer of the upper part bridges and sags).
- Use cone or double-cone pins so the pin is self-supporting and the gap is constant; avoid large flat horizontal contacts.
- Break-free features: small chamfers and a first-move direction the user can apply; never rely on the user "snapping it loose" for safety parts.
- Test with a small coupon of the joint before printing the whole model.

## Fastening: pick the method
| Method | When | Design notes |
|---|---|---|
| Heat-set insert | Repeated assembly, M2-M5 | Hole per vendor chart (CNC Kitchen M3x5.7: ~4.0 mm hole for a 4.6 mm insert), depth = insert length + 1 mm, >= ~2 mm plastic around the knurl; iron at print temp + 10-20 °C |
| Captive nut | Cheap, strong, M3+ | Hex pocket across flats + 0.2-0.3 mm, slot from the side or pause-and-drop |
| Self-tapping into plastic | Few assemblies, light load | Pilot hole near the screw's core diameter, thick boss, screws for plastic |
| Modeled thread | M8+, caps, custom coarse threads | Use a library (BOSL2 `threading.scad`, build123d thread helpers), add clearance, print vertical |
| Through-bolt + nut | Highest load | Clearance hole (M3 ~3.2-3.4 mm), washer faces |
Test the insert hole: print CAD diameters in 0.1 mm steps (e.g. 4.0-4.3 mm for M3) once per printer/material and keep the winner as the default parameter.

## Resin (MSLA) specifics
- Hollow large parts with walls ~2 mm and add drain holes near the build plate side, or trapped resin cracks the part later.
- Avoid suction cups: big flat areas parallel to the plate peel badly; tilt 30-45° and add supports.
- Resin parts shrink slightly and keep curing under UV: fit-critical parts need a calibration print with the same resin and post-cure.
- Uncured resin is a skin and eye irritant: gloves, ventilation; never pour it down a drain.

## Test coupons worth printing
- Clearance ladder: pegs or sliders at 0.1/0.15/0.2/0.25/0.3/0.4 mm.
- Hole gauge: vertical and horizontal holes 2-10 mm, and the insert hole series.
- Overhang/bridge strip: 30-70° and 5-40 mm bridges.
- Print-in-place hinge at two gap sizes.
Record the result as parameters in the project (`clr_slide = 0.18`), not in a chat message.
