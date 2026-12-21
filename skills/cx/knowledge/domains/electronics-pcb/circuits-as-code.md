# Circuits as code, pin-map checks and hardware CI

> Read when: describing circuits in Python with SKiDL or in `.ato` with atopile, reviewing KiCad files as text in a pull request, checking that firmware pin configs match the schematic, or adding CI to a hardware repository. Verified: 2026-12-19.

## When code beats a schematic editor
| Use code (SKiDL/atopile) | Keep the schematic editor |
|---|---|
| Repeated channels (16 sensor inputs, LED matrices, relay banks) | One-off boards with few repeated blocks |
| Parametric blocks (divider for a target voltage, LED resistor per colour) | Reviewers who read schematics, not Python |
| Variants generated from one source | Team without Python habits |
| Design review in git diffs | Heavy analog/RF where a drawing explains intent |
Both routes end in KiCad layout. Neither replaces reading datasheets or a human review of the generated schematic.

## SKiDL (3.1.0 of 2026-12-20, MIT, KiCad 5-10)
```python
from skidl import Part, Net, ERC, generate_netlist, subcircuit, KICAD10, TEMPLATE, POWER

@subcircuit
def divider(vin, vout, gnd, r_top='100k', r_bot='47k'):
    r1, r2 = 2 * Part('Device', 'R', dest=TEMPLATE, footprint='Resistor_SMD:R_0603_1608Metric')
    r1.value, r2.value = r_top, r_bot
    vin & r1 & vout & r2 & gnd

vbat, vsense, gnd = Net('VBAT'), Net('VBAT_SENSE'), Net('GND')
vbat.drive = POWER; gnd.drive = POWER      # tell ERC these nets are driven by a supply
divider(vbat, vsense, gnd)
ERC()                                      # read every warning before generating
generate_netlist(tool=KICAD10)             # then PCB editor: File > Import > Netlist
```
- Give every part a `footprint`; a netlist without footprints imports as nothing useful.
- Name nets exactly as the firmware names the signals (`I2C_SDA`, `MOTOR_L_PWM`); the pin-map check below depends on it.
- Python makes math explicit: compute the divider ratio and assert it in the script (`assert 3.3 >= 4.2 * 47/(100+47)`), so a value change that would overdrive the ADC fails the build.
- SKiDL must find KiCad symbol libraries: `KICAD10_SYMBOL_DIR` (3.1 falls back to `KICAD_SYMBOL_DIR` for every version) or `lib_search_paths`; KiCad 10 `.kicad_symdir` libraries load since 3.0. Pin the library version in CI so pin numbers do not change underneath. `skidl-part-search --show-sources` prints which libraries and paths it used.
- `generate_schematic()`/`generate_svg()` (KiCad 6+; 3.0 moved placement and routing into the `schematizer` package and dropped `netlistsvg`) give reviewers a picture; still review the netlist diff. KiCad 5 schematic output is gone in 3.0.

## atopile (0.15.x, MIT, pre-release)
- Declarative `.ato` modules with units, tolerances and assertions; the compiler solves constraints, picks parts (JLC-oriented) and updates a `.kicad_pcb`; `ato build` runs it; packages come from packages.atopile.io.
- The language changed sharply between releases (current docs show a new block syntax). Read the version the project pins and the current docs before writing any `.ato`; do not write syntax from memory or from older examples.
- Parametric picking chooses real parts: review the generated BOM for stock, Basic vs Extended, and voltage ratings, as you would a human choice.
- Treat it as a fast-moving tool: lock the compiler version in the repo and upgrade deliberately.

## Reviewing KiCad files as text
KiCad files are S-expressions and diff badly by eye. Look for these strings in a PR:
| Text | Meaning | Action |
|---|---|---|
| `(property "Reference" "U?"` | unannotated symbol | annotate before PCB update |
| `(dnp yes)`, `(in_bom no)`, `(on_board no)` | part left out | confirm intent; BOM/CPL follow |
| `(generator_version "9.0")` vs `"10.0"` | files saved by different majors | align the team |
| `(rule ` in `.kicad_dru`, `"min_track_width"`, `"min_clearance"` in `.kicad_pro` | DRC limits | compare with the fab |
| footprint changed on a part with an `LCSC PN` | BOM and footprint may disagree | re-check package |
| `(exclusions` / `"drc_exclusions"` in `.kicad_pro` | silenced DRC | each needs a reason |
For visual review, render both revisions (`kicad-cli sch export svg`, `kicad-cli pcb export svg`) and compare images; netlist diffs (`kicad-cli sch export netlist`) show connectivity changes plainly.

## Firmware pin map vs schematic
The most common respin cause for firmware engineers is a pin that the firmware uses differently from the board. Check mechanically:
1. Export the netlist as XML: `kicad-cli sch export netlist --format kicadxml -o board.xml board.kicad_sch` (check `--help` for your version's format names).
2. Extract the MCU's pins: each `<net name="...">` holds `<node ref="U1" pin="..." pinfunction="GPIO21"/>`.
3. Compare with the firmware's map (header `#define`, devicetree overlay, `.ioc`, ESPHome YAML).
```python
import re, sys, xml.etree.ElementTree as ET
nets = {}
for net in ET.parse(sys.argv[1]).getroot().iter('net'):
    for node in net.iter('node'):
        if node.get('ref') == 'U1':
            m = re.search(r'(?:GPIO|IO|P[A-K])(\d+)', node.get('pinfunction') or '')
            if m: nets[net.get('name').lstrip('/')] = int(m.group(1))
fw = {k: int(v) for k, v in re.findall(r'#define\s+PIN_(\w+)\s+(\d+)', open(sys.argv[2]).read())}
for name, gpio in sorted(fw.items()):
    if nets.get(name) != gpio:
        print(f'MISMATCH {name}: firmware GPIO{gpio}, schematic {nets.get(name)}')
```
4. Then check each used pin against the chip's restrictions (flash pins, input-only pins, straps, ADC2 with Wi-Fi on classic ESP32: table in `../embedded-iot/esp32.md`; RP2040 is not 5 V tolerant; STM32 BOOT0 and SWD pins). Encode them as a small dict in the script so CI fails on a forbidden pin.

## CI for a hardware repository
- Run in the official `kicad/kicad` container image with a pinned version tag matching the project's major.
- Steps: ERC (fail on errors), DRC with parity (fail on violations), export Gerbers/drill/BOM/CPL as artifacts, render schematic and board SVG/PDF for reviewers, run the pin-map script, run SKiDL/atopile builds when present.
- Name artifacts with the git describe output and put the same string on the silkscreen through the title block's `${REVISION}` text variable, so every physical board maps to a commit.
- Never let CI upload to a fab or order: ordering is a human step that spends money.

## Sources
- https://pypi.org/project/skidl/ and SKiDL HISTORY.md (3.0.0, 3.1.0): https://github.com/devbisme/skidl
- https://raw.githubusercontent.com/atopile/atopile/main/README.md
- https://docs.atopile.io/atopile/essentials/1-the-ato-language
- https://docs.kicad.org/10.0/en/cli/cli.html
