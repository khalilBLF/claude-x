# Slicers, G-code and printer firmware

> Read when: slicing from the command line, writing start/end G-code, Klipper macros or Marlin configuration, post-processing G-code, or automating a printer host.

Facts verified 2026-12-21: PrusaSlicer 2.9.8 stable (2026-12-09; 3.0.0-beta1 2026-12-16, a UI/architecture rewrite with Lua plugins), OrcaSlicer 2.5.4 (2026-12-13), Klipper v0.14.0 (2026-11-20) Config_Reference, Marlin 2.1.3 (2026-11-26) default configuration. Own words.

## Slicing headless
- PrusaSlicer CLI: `prusa-slicer --load printer.ini --load print.ini --load filament.ini -g -o out.gcode model.3mf`. `--load` can repeat (later files override); `--export-3mf`, `--export-stl`, `--info` (model stats), `--repair`, `--center X,Y`, `--datadir DIR` (isolated config dir, use it in CI so a user profile never leaks in).
- Export profiles from the GUI (File > Export > Export Config) into the repo; commit them; slice in CI with exactly those files so G-code diffs are reviewable.
- PrusaSlicer 3.0 is in beta: profiles and CLI behaviour may change; pin 2.9.x for CI until 3.0 is stable. OrcaSlicer (2.5.x) and Bambu Studio also have CLIs with JSON profiles and project 3MF input; flags differ from PrusaSlicer and between versions: read `--help` of the installed binary before scripting.
- Project 3MF files carry settings and per-object modifiers; plain 3MF from code carries only geometry. Decide which one is the artifact you ship.
- Slicer licence: PrusaSlicer and OrcaSlicer are AGPL-3.0. Calling the CLI as a separate process is the usual pattern; linking their code into a closed product is a licence question for the user.

## G-code essentials (Marlin-flavoured)
| Code | Meaning | Trap |
|---|---|---|
| `G28` | Home | Moving before homing crashes into limits |
| `G90` / `G91` | Absolute / relative XYZ | Leaving `G91` on breaks every later move |
| `M82` / `M83` | Absolute / relative extrusion | Slicer and start code must agree |
| `M104 Sx` / `M109 Sx` | Set hotend / set and wait | `M104` then extrude = cold extrusion |
| `M140 Sx` / `M190 Sx` | Set bed / set and wait | Heat bed and nozzle in parallel: `M140`, `M104`, then `M190`, `M109` |
| `G92 E0` | Reset extruder position | Needed before purge lines in absolute E |
| `M84` | Motors off | Not before the head is parked clear |
Slicer placeholders differ: PrusaSlicer `[first_layer_temperature]` / `{first_layer_temperature[0]}`, Orca/Bambu similar but not identical. Do not copy start G-code between slicers blind.

## Klipper macros
- Macros are Jinja2 templates in `[gcode_macro NAME]`; `params.X` holds the call's parameters as strings with upper-case names. Cast before maths or comparisons: `params.BED|default(60)|float`.
- Evaluation timing: the whole macro template is rendered first, then its commands run. A value read from `printer.*` inside the macro reflects the state before any of its own commands executed. Split into two macros when the second step depends on the result of the first (the called macro is evaluated when it is invoked).
- Action functions (`action_respond_info`, `action_raise_error`) also run at evaluation time, not in command order.
- `variable_name: value` stores state (lower-case names only); change it with `SET_GCODE_VARIABLE MACRO=... VARIABLE=... VALUE=...`. Persist across restarts with `[save_variables]` and `SAVE_VARIABLE`.
- Wrap moves: `SAVE_GCODE_STATE NAME=x`, `G91`/moves, `RESTORE_GCODE_STATE NAME=x`, and give an explicit `F` on the first move.
- `[delayed_gcode id]` + `UPDATE_DELAYED_GCODE ID=id DURATION=s` for timers (`DURATION=0` cancels).
- A typical `PRINT_START` takes `BED`, `EXTRUDER` from the slicer start G-code (`PRINT_START BED=[first_layer_bed_temperature] EXTRUDER=[first_layer_temperature]`), heats the bed and waits, homes, levels/meshes, then heats and waits for the nozzle, then purges.
```ini
[gcode_macro PRINT_START]
gcode:
  {% set bed = params.BED|default(60)|float %}
  {% set ext = params.EXTRUDER|default(210)|float %}
  M140 S{bed}
  G28
  M190 S{bed}
  M109 S{ext}
  G92 E0
  G1 X5 Y5 Z0.3 F6000
  G1 X100 E15 F1200
```

## Marlin configuration
- `Configuration.h` / `Configuration_adv.h` changes need a firmware rebuild and flash; keep them in version control per printer (start from the matching file in the MarlinFirmware/Configurations repo for your release, 2.1.3 as of 2026-11).
- Runtime settings (`M92` steps, `M301` PID, `M851` probe offset) are lost on reboot unless saved with `M500`; read with `M503` before changing.
- `MPCTEMP` (model predictive control, autotune `M306 T`) is the alternative to `PIDTEMP` for hotends; it holds temperature better when the part fan changes. One of the two, never neither.

## Thermal runaway protection: the fire safeguard (exact defaults)
Marlin (`Configuration.h` enables `THERMAL_PROTECTION_HOTENDS` and `_BED`; numbers in `Configuration_adv.h`, defaults of the 2026-12 default config):
| Guard | Hotend | Bed | Trips when |
|---|---|---|---|
| Thermal runaway (at target) | `THERMAL_PROTECTION_PERIOD 40` s, `HYSTERESIS 4` °C | `_BED_PERIOD 20` s, `_BED_HYSTERESIS 2` °C | temperature stays below target - hysteresis for longer than the period |
| Heating watch (while heating) | `WATCH_TEMP_PERIOD 40` s, `WATCH_TEMP_INCREASE 2` °C | `WATCH_BED_TEMP_PERIOD 60` s, `_INCREASE 2` °C | it fails to rise by the increase within the period; Marlin's own comment: never set the increase below 2 |
| Limits | `HEATER_0_MAXTEMP 275`, `EXTRUDE_MINTEMP 170` with `PREVENT_COLD_EXTRUSION`, `EXTRUDE_MAXLENGTH 200` | `BED_MAXTEMP` | over max = immediate kill |
Klipper (`[verify_heater]`, defaults from Config_Reference): `max_error: 120` (cumulative °C-seconds below range), `check_gain_time: 20` s extruder / `60` s bed, `hysteresis: 5`, `heating_gain: 2`; `[extruder] min_extrude_temp` default 170, `max_extrude_only_distance` 50 mm; `max_temp` is mandatory.
- Large or AC beds may need a longer bed period (vendor configs use up to 180 s); widen only the bed value that the measured heat-up curve justifies, never the hotend ones, never disable.
- "Thermal runaway" or "heating failed" on a working printer -> first three checks: part-cooling fan blowing on the nozzle or block (duct, missing silicone sock), PID/MPC tuned without the fan running, loose thermistor or heater cartridge (check the grub screw; a thermistor outside the block reads low and the heater runs flat out).
- Wrong `TEMP_SENSOR_0` / `sensor_type` reads tens of degrees off: the guards then protect the wrong temperature. Verify against a known point (room temperature at power-on, the material melting).
- `HEATER_x_MAXTEMP` stays below the weakest part of the hotend: a PTFE-lined heat break is rated lower than an all-metal one, so use the hotend vendor's maximum, not the material's wish.

## Post-processing and generated G-code
- PrusaSlicer/Orca run post-processing scripts with the G-code path as an argument: they execute arbitrary code. Read any downloaded script before enabling it.
- Generators writing G-code directly (pen plotters, test patterns, non-planar experiments) must: home, set units (`G21`), set absolute mode, wait for temperatures, clamp all coordinates to the build volume, and end with heaters off and the head parked.
- Validate generated G-code before a print: max/min X/Y/Z inside the volume, temperatures within material range, no extrusion before a wait.
```python
import re, sys
maxs = {"X": 0.0, "Y": 0.0, "Z": 0.0}; waited = False
for n, line in enumerate(open(sys.argv[1]), 1):
    code = line.split(";", 1)[0]
    if re.match(r"\s*(M109|M190)\b", code): waited = True
    if re.match(r"\s*G[01]\b", code):
        for ax, v in re.findall(r"([XYZ])(-?\d+\.?\d*)", code):
            maxs[ax] = max(maxs[ax], float(v))
        if " E" in code and not waited: sys.exit(f"line {n}: extrusion before temperature wait")
print(maxs)
```

## Printer hosts and automation
- Moonraker (Klipper) and OctoPrint expose HTTP APIs that can start prints and heat the machine. Uploading a file is a reversible step; starting a print is not: leave the start to the user unless they explicitly asked, and say what will run.
- Keep the host on the LAN with auth; use a VPN for remote access, not port forwarding.
- Camera plus a failure detector (spaghetti detection) is a convenience, not a fire safeguard: firmware thermal protection and a smoke detector are.

## Symptom -> first three checks
| Symptom | Check |
|---|---|
| First layer not sticking | Z offset/probe offset, bed temperature reached (`M190` waited?), bed clean (oil) |
| Layer shift | Head speed/acceleration too high, belt tension, collision with curled edges |
| Stringing | Retraction length/speed, nozzle temperature, wet filament |
| Dimensions off uniformly | Steps/mm or rotation distance, flow, slicer shrinkage compensation (ABS/ASA) |
| Holes small, outside big | Elephant foot, over-extrusion, XY compensation |
| Macro does nothing / wrong values | Uncast `params`, stale `printer.*` read (evaluation timing), lower-case variable names |
| "Thermal runaway" / "Heating failed" halt | Part fan hitting the block or sock missing; PID/MPC tuned without fan; loose thermistor or cartridge |

## Sources
- https://www.klipper3d.org/Config_Reference.html
- https://www.klipper3d.org/Command_Templates.html
- https://github.com/MarlinFirmware/Configurations (config/default/Configuration_adv.h)
- https://github.com/prusa3d/PrusaSlicer/releases
