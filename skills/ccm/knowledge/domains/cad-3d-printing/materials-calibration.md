# Materials, printer calibration and print-speed physics

> Read when: choosing a filament for a functional part (heat, UV, impact, chemicals, flexibility, abrasives), drying or storing filament, calibrating a printer (PID, extrusion, first layer, flow, pressure advance, input shaping, volumetric limit), deciding print speed or nozzle size, or diagnosing a print defect that is not a geometry problem. Geometry fits and tolerances live in `printability-tolerances.md`; slicer CLI and macros in `slicers-gcode.md`.

## Pick the material by the failure you must avoid
Typical ranges; the spool's technical data sheet wins when it disagrees.
| Material | Nozzle / bed (°C) | Use it for | Watch out |
|---|---|---|---|
| PLA | 190-220 / 55-65 | prototypes, indoor fixtures, precise parts | softens near 55-60 °C (car interior, sunny window, dishwasher kill it); brittle, creeps under constant load |
| PETG | 220-250 / 70-85 | functional parts, mild outdoor, water contact | strings; bonds so well to smooth PEI it can tear the sheet: use textured PEI or glue stick as release; weaker bridges |
| ABS / ASA | 240-260 / 90-110 | heat (to ~90-100 °C), ASA for outdoor UV | needs an enclosure (warping, layer splits), emits styrene and particles: ventilate or filter |
| TPU (95A typical) | 210-235 / 40-60 | gaskets, bumpers, grips | direct drive, slow (15-30 mm/s), retraction short or off; softer grades need a constrained filament path |
| PA (nylon), PA-CF/GF | 250-290 / 70-100 | gears, hinges, tough brackets, heat | very hygroscopic (dry before and during printing), enclosure; CF/GF fill abrades brass in hours: hardened steel or ruby-tipped nozzle |
| PC, PC blends | 260-300 / 100-120 | high heat and impact | enclosure, all-metal hotend, strong warping |

Decision shortcuts: outdoors -> ASA (or PETG if no enclosure); above 60 °C -> PETG at minimum, ABS/ASA/PA/PC above ~80 °C; living hinge or snap that flexes thousands of times -> PP or PA, not PLA; food contact -> do not promise "food safe" from FDM (layer lines trap bacteria; colorants and brass nozzles add lead/unknowns).

## Moisture: half of "mystery" print defects
- Symptoms of wet filament: popping or hissing at the nozzle, steam, heavy stringing, rough or foamy surfaces, weak layer bonding, bubbles in PETG/nylon.
- Typical drying: PLA 45-50 °C, TPU 45-55 °C, PETG 60-65 °C, ABS/ASA 70-80 °C, PA 70-90 °C, for 4-8 h (nylon longer). Stay under the softening point: PLA dried at 70 °C fuses the spool.
- Store sealed with desiccant (humidity indicator under ~20 % RH); print nylon and TPU straight from a dry box.

## Calibration order (each step assumes the previous ones are right)
| # | Step | Klipper | Marlin | Pass criterion |
|---|---|---|---|---|
| 1 | Mechanical: belts, eccentric nuts, frame square, nozzle tight hot | - | - | no play, belts tensioned equally |
| 2 | Heater PID (or Marlin MPC) at the print temperature with the part fan as printed | `PID_CALIBRATE HEATER=extruder TARGET=220` then `SAVE_CONFIG` | `M303 E0 S220 C8 U1` then `M500`; with `MPCTEMP`: `M306 T`, `M500` | stable within about +/-1 °C; no runaway trip when the fan jumps to 100 % |
| 3 | Extruder steps: nozzle hot, mark 120 mm above the extruder, extrude 100 mm slowly | adjust `rotation_distance` = old x actual/requested | adjust `M92 E...`, `M500` | 100 mm +/-0.5 mm |
| 4 | Z offset and first layer | `PROBE_CALIBRATE`/`Z_OFFSET_APPLY_PROBE`, bed mesh | `M851`, babystep, `G29` | first layer slightly squished, uniform across the bed |
| 5 | Flow (extrusion multiplier) per filament | slicer flow test | same | top surfaces closed without ridges; single-wall cube measures the line width set |
| 6 | Pressure advance / linear advance per filament | `SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=1 ACCEL=500` + `TUNING_TOWER COMMAND=SET_PRESSURE_ADVANCE PARAMETER=ADVANCE START=0 FACTOR=.005` (direct drive; .020 long bowden) | `M900 K...` from a linear advance test | sharp corners with no bulge or gap; Klipper PA usually 0.05-1.0 (high end bowden) |
| 7 | Input shaping | accelerometer (ADXL345 on SPI, LIS2DW, MPU family), `SHAPER_CALIBRATE`, `SAVE_CONFIG`; keep `max_accel` under the suggestion with margin | `M593` (input shaping, recent Marlin builds) | no ringing at the speed/accel you print |
| 8 | Max volumetric flow per filament and hotend | slicer volumetric test | same | set the slicer's max volumetric speed ~10-15 % below the onset of under-extrusion |
| 9 | Retraction and temperature towers | slicer calibration models | same | least stringing without gaps after travel |

Klipper notes: typical pressure advance is 0.050-1.000 (high end only on bowden); if nothing improves by 1.000, PA will not help: turn it off. `TUNING_TOWER` result = start + measured height x factor (12.9 mm x 0.020 = 0.258); RESTART afterwards restores accel and cornering. `MEASURE_AXES_NOISE` around 1-100 is normal, 1000+ means a mounting, power or fan problem. Bed slingers: measure X on the toolhead and Y on the bed. Do not run resonance tests often: they stress the frame.

## Speed is limited by melting, not by motors
Volumetric flow (mm3/s) = layer height x line width x speed. At 0.2 mm x 0.45 mm (0.09 mm2), a hotend that melts 12 mm3/s caps speed at about 133 mm/s, whatever the slicer says; asking for 300 mm/s silently under-extrudes and weakens the part.
- Typical melt capacity: standard V6-class hotends roughly 10-15 mm3/s for PLA; high-flow designs several times more. Hotter nozzle raises flow but costs bridging and overhang quality.
- For strength and speed on functional parts: 0.6 mm nozzle, 0.3 mm layers, more perimeters. Line widths 100-120 % of nozzle diameter.
- Strength order: perimeters (walls) > top/bottom layers > infill. 3-4 walls and 15-25 % gyroid beats 50 % infill with 2 walls at the same plastic. Layer height up to ~75 % of the nozzle.
- Cooling: PLA wants full part cooling after the first layers; PETG ~30-50 %; ABS/ASA little or none (enclosure warm); too much cooling weakens layer bonds on engineering materials.

## Defect -> first three checks (non-geometry)
| Defect | Checks |
|---|---|
| Stringing | wet filament; temperature too high for this spool; retraction distance/speed after PA is tuned |
| Ringing/ghosting after corners | input shaper fitted; `max_accel`; loose belts or toolhead |
| Bulging or gapped corners | pressure advance per filament; square corner velocity; flow |
| Layer shifts | belts/pulley grub screws; stepper current; collisions with curled overhangs (cooling, warping) |
| Warping, corners lifting | bed temperature and surface clean (IPA, dish soap on PEI); enclosure/drafts for ABS/ASA; brim or mouse ears |
| Under-extrusion at speed only | volumetric limit; hotend temperature; extruder tension |
| Weak parts, layers split | too much cooling; too low temperature; wet filament; orientation (see `printability-tolerances.md`) |
| First layer patchy | Z offset; bed mesh stale (heat-soaked?); dirty bed |

## Sources
- https://www.klipper3d.org/Pressure_Advance.html
- https://www.klipper3d.org/Measuring_Resonances.html
- https://github.com/prusa3d/PrusaSlicer/releases
- https://github.com/SoftFever/OrcaSlicer/releases
