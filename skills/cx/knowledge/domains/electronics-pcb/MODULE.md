# Electronics and PCB design for firmware engineers

> Load when: designing or reviewing a circuit or board: `*.kicad_sch`, `*.kicad_pcb`, `*.kicad_pro`, `*.kicad_dru`, `*.kicad_jobset`, SKiDL Python, atopile `*.ato`/`ato.yaml`, BOM/CPL CSVs for JLCPCB/LCSC, Gerbers; power budgets, regulators, decoupling, USB-C, ESD, reverse polarity, Li-ion charging, datasheet reading, pin maps that firmware must match. Skip: breadboard module wiring (`embedded-iot` hardware-safety), enclosure CAD, Linux SoC bring-up (`embedded-linux`), ESPHome devices (`home-automation`). Verified: 2026-12-21.

## Inspect first
1. Tool and version: `(generator_version "...")` in `.kicad_sch`/`.kicad_pcb`; KiCad 10.0.x is current (10.0.9, 2026-12-12). Files saved by a newer major version do not open in an older one: the whole team uses one major.
2. Power tree: every rail, its source, its worst-case current (radio bursts, motor stall, LED full white), regulator type and dissipation.
3. Everything that leaves the board: USB, DC jack, battery, sensors on cables, relays, antennas. Each needs a protection decision.
4. Pin map source of truth: schematic net labels vs firmware (`pins.h`, `.ioc`, devicetree overlay, ESPHome YAML, `board.json`). Strapping/boot pins, ADC channels, 5 V tolerance, alternate functions.
5. Fab and assembly target: JLCPCB/PCBWay capability page, layer count, assembly side, Basic vs Extended parts, stock levels, second sources.
6. Datasheets for every IC and the reference design of the MCU/module: absolute maximum vs recommended conditions, application circuit, layout guidelines, errata.
7. ERC/DRC state: `kicad-cli sch erc`, `kicad-cli pcb drc --schematic-parity`; which violations were excluded and why.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| EDA | KiCad 10.0.x (design variants, graphical DRC rule editor, jobsets via `kicad-cli jobset run`) | stay on 9.0.x only if a collaborator cannot upgrade; never mix |
| Layers | 2 layers for simple MCU + sensors | 4 layers (SIG/GND/PWR/SIG) for USB high speed, RF modules, switchers near analog, dense BGA/QFN; cheap at JLC |
| Passives | 0603 (hand rework possible) | 0402 for density; 0805/1206 for >50 V or high power resistors |
| Fab rules | JLC 2-layer absolute 0.10/0.10 mm track/space; design at 0.15/0.15 mm, via 0.3 mm drill / 0.6 mm pad | finer only when the routing needs it |
| Assembly | JLCPCB Economic, one side, Basic parts first | Standard for double-sided or fine-pitch; each unique Extended part adds a loading fee (about $3) |
| Rails | buck converter when (Vin - Vout) x I exceeds ~0.5 W or on battery; LDO for low noise and small loads | low-Iq LDO or buck-boost for 1S Li-ion (3.0-4.2 V) to 3.3 V |
| USB-C power sink | 5.1 kohm pull-down on CC1 and on CC2, separately | PD controller for more than 5 V |
| USB-UART | CH340C/CH343 class (no crystal on CH340C, cheap, many sources) | CP2102N/FT231X when the driver story matters on locked PCs |
| ESD at connectors | TVS array (USBLC6-2 class) at the connector, before series parts | bigger TVS for 12/24 V field lines |
| Wireless | pre-certified module (ESP32-C3/S3, nRF52 modules) with the vendor antenna keep-out | chip-down RF only with an RF engineer and lab |
| Scripted capture | SKiDL 3.1 (MIT, 2026-12-20, netlists for KiCad 5-10) | atopile 0.15 (MIT, pre-release, parametric picking) |
| Automation | `kicad-cli` in CI; IPC API + `kicad-python` 0.9 for scripting a running KiCad | SWIG `pcbnew` bindings: deprecated since 9.0, removal planned for 11.0; no new code on them |

## Rules
1. Write the power budget before choosing regulators: per rail, sum peak currents x 1.3-1.5 margin, because Wi-Fi TX, motor starts and LED white are what brown out a board.
2. Compute linear regulator heat: P = (Vin - Vout) x I, junction rise = P x theta_JA from the datasheet for your copper area, because SOT-223/SOT-23 LDOs from 12 V reach shutdown at tens of mA.
3. Decouple every supply pin with the datasheet value (usually 100 nF) placed nearest the pin with its own via to ground, plus bulk per rail, because distant caps do nothing at high frequency.
4. Derate MLCCs for DC bias and temperature: a small-package X5R loses much of its capacitance at rated voltage, so check the maker's curve or pick a larger case/voltage, and use X7R/X5R (not Y5V) for decoupling.
5. Keep one unbroken ground plane under signals; never route a fast signal across a gap, because the return current detours and radiates.
6. Put ESD protection, series resistors or polyfuses and reverse-polarity protection on every connector a user touches, because that is where boards die.
7. Fix every boot/strapping pin with resistors and keep loads off them, because a sensor pulling a strap low bricks the board only on some power-ups.
8. Add a programming/debug header (SWD/JTAG or UART + EN/BOOT), test points on every rail and on key signals, and a current-measurement jumper, because bring-up without them means cutting traces.
9. Name nets as the firmware names pins and generate or diff the pin map from the netlist, because swapped TX/RX and wrong ADC channels are the most common respin.
10. Check every footprint against the datasheet land pattern and pin-1 marking, and preview assembly rotation in the fab's viewer, because library footprints and CPL rotations are often wrong.
11. Run ERC to zero errors and DRC with the fab's rules loaded, plus schematic parity; justify each exclusion in its comment, because a default rule set (or zero minimums) passes boards no fab can make.
12. Prefer parts with stock, several sources and active lifecycle; record two alternates in the BOM, because single-source parts stop production (and imports to Algeria can take weeks).
13. Read datasheets correctly: absolute maximum is a damage limit, not an operating point; design to min/max over temperature, not typical.
14. Bring up with a current-limited supply, one block at a time, measuring rails before inserting the MCU, because a short at 5 A burns copper while a 100 mA limit only warms it.
15. Keep mains, Li-ion packs and high-energy circuits to certified modules unless qualified; see `../embedded-iot/hardware-safety.md`.

**Expert moves.** (a) Four layers as soon as there is USB HS, Ethernet, a radio or a switcher above ~1 A: cheaper than one respin. (b) Check the return path of every fast net on every plane layer before routing the rest; a ground via within ~5 mm of each layer change. (c) Edge rate, not clock, decides "high speed": a trace is a transmission line once its delay passes ~1/6 of the rise time; delay = 3.34 ps/mm x sqrt(er_eff), about 5.8-6.2 ps/mm for FR-4 microstrip and 6.8-7.2 ps/mm stripline. (d) Lay out the buck hot loop (input cap, switches, ground) first. (e) Footprint 0 ohm series resistors on fast buses and common-mode choke/pi-filter pads on every cable, so EMC fixes are BOM changes. (f) Impedance from the fab's own stackup calculator; USB 90 ohm and Ethernet 100 ohm differential. (g) Copy module antenna keep-outs and PHY layout guides literally. (h) Pre-scan cables with a current clamp before booking a lab; aim for 6 dB margin.

## Patterns
**Power budget (fill one per product).**
| Rail | Source | Load | Typical mA | Peak mA | Regulator | Margin |
|---|---|---|---|---|---|---|
| 3V3 | 1S Li-ion via LDO (100 mV dropout at 500 mA) | ESP32-S3 module | 40 | 500 (TX burst) | 600 mA LDO | 20% (raise) |
| 5V | USB-C | WS2812 x 30 | 20 | 1800 (white) | none, USB limit 1.5 A | fails: limit brightness |
Then: battery life = capacity x 0.7 / average current, and every rail's worst case checked against the input source limit.

**LDO heat check.** 12 V in, 3.3 V out, 150 mA: P = 8.7 x 0.15 = 1.3 W. With theta_JA ~ 60-100 C/W for a small package: rise 80-130 C. Verdict: use a buck (or a 5 V pre-regulator), not a bigger LDO.

**USB-C 5 V sink.** CC1 -> 5.1 k -> GND, CC2 -> 5.1 k -> GND (two resistors). VBUS -> polyfuse -> TVS -> bulk 10 uF. D+/D- through a TVS array at the connector; route as a 90 ohm differential pair, short, no stubs, over solid ground.

**Reverse polarity on a DC input.** P-MOSFET in the high side (gate to ground through a resistor, zener gate-source clamp above ~12 V), loss = I^2 x Rds(on); Schottky diode only where its 0.3-0.5 V drop is acceptable.

**Crystal load caps.** C1 = C2 = 2 x (CL - C_stray), C_stray ~ 2-5 pF; CL from the crystal datasheet. Short traces, ground under the crystal, no signals routed beneath.

**CI for a KiCad repo.**
```bash
kicad-cli sch erc --exit-code-violations -o erc.rpt hw/board.kicad_sch
kicad-cli pcb drc --schematic-parity --refill-zones --exit-code-violations --format json -o drc.json hw/board.kicad_pcb
kicad-cli pcb export gerbers -o out/gerbers hw/board.kicad_pcb
kicad-cli pcb export drill -o out/gerbers hw/board.kicad_pcb
kicad-cli pcb export pos --format csv --units mm --side both --exclude-dnp -o out/cpl.csv hw/board.kicad_pcb
```
`--exit-code-violations` returns 5 on violations; `--refill-zones` stops DRC checking stale zone fills. Fabs that take them get `pcb export ipc2581` (rev C default) or `pcb export odb`. Or define all outputs once in a `.kicad_jobset` and run `kicad-cli jobset run --stop-on-error -f fab.kicad_jobset hw/board.kicad_pro`.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Board resets when Wi-Fi connects or a motor starts | Regulator or input cannot supply peaks; bulk cap missing | Power budget with peaks; bigger regulator; bulk near load; separate motor supply |
| LDO too hot to touch, then rail drops | (Vin - Vout) x I too high | Buck converter or pre-regulator |
| USB-C board powers from USB-A cable, not from C-to-C charger | One resistor shared by CC1 and CC2, or none | 5.1 k on each CC separately |
| MCU will not boot or boots randomly | Strapping pin loaded or floating; EN without RC | Resistors on straps; move loads; RC on EN per reference design |
| Unreliable I2C | Pull-ups missing, too weak or on the wrong rail | 2.2-4.7 k to the bus voltage, one set per bus |
| Crystal does not start or drifts | Wrong load caps, long traces | Load-cap formula; short layout |
| JLC places parts rotated or mirrored | CPL rotation/origin mismatch with their library | Check the assembly preview, fix rotation offsets per part |
| Order says "part not matched" | BOM lacks LCSC part numbers or wrong column names | Add LCSC column; use Basic parts where possible |
| DRC clean, fab rejects | Rules left at defaults or zero | Load fab constraints in Board Setup; re-run DRC |
| ADC readings noisy or offset | No reference decoupling, high source impedance, ADC2 used with Wi-Fi (ESP32) | RC filter, buffer, ADC1 pins, calibrate |
| Board dies at first touch in dry weather | No ESD at connector | TVS at the connector, ground the shield properly |
| Fails radiated emissions / Wi-Fi range poor | Plane gap under fast nets, big buck hot loop, copper in antenna keep-out | `emc-signal-integrity.md`: return paths, hot loop, keep-out |
| CI green, board has DRC errors | `kicad-cli` without `--exit-code-violations`, or zones not refilled | Add the flag (exit 5) and `--refill-zones` |
| DRC green, fab finds shorts or edge copper | A copper check set to `ignore` in `.kicad_pro` severities | Restore `error`; per-item exclusions with a reason |
| Reversed battery kills board | No reverse protection | P-MOSFET ideal-diode or fuse + diode |
| Firmware pin works on devkit, not on PCB | Net swapped or pin is input-only/strap/flash pin | Diff netlist vs pin map; check pin capabilities table |

## Security
- Lock debug in production: STM32 RDP level, ESP32 secure boot v2 + flash encryption + eFuse JTAG disable, nRF APPROTECT. Keep a recovery plan before burning eFuses; they are permanent.
- Do not expose UART consoles with root shells or AT command ports on external connectors.
- Gerbers, BOM and CPL uploaded to a fab are shared with a third party: no secrets on silkscreen or in BOM comments.
- Products with radios need regulatory approval in each market; pre-certified modules make this much simpler but the final product still needs testing. EU Cyber Resilience Act: reporting obligations from 2026-09-11, main obligations from 2027-12-11 for products with digital elements sold in the EU.
- Authenticate firmware updates (signed images) even on "simple" boards; see `../embedded-iot/MODULE.md`.

## Performance
- Current capacity: size traces with KiCad's calculator (IPC-2221 based) for the allowed temperature rise, plus margin; use pours for power.
- Switching regulators: smallest hot loop (input cap, switch, diode/low-side FET) on the top layer, feedback trace away from the inductor, follow the datasheet layout example.
- Sleep current: count every pull-up, divider, LED, LDO quiescent current and USB-UART chip; add a MOSFET switch to cut sensors and dividers in sleep.
- High speed: USB 2.0 HS and Ethernet need controlled impedance from the fab's stackup calculator; keep stubs and vias minimal.
- Thermal: copper area and thermal vias under exposed pads; check with a thermal camera or thermocouple at worst-case load.

## Verify
| Check | Command / tool | Verdict |
|---|---|---|
| ERC | `kicad-cli sch erc --exit-code-violations` | 0 errors, exclusions explained |
| DRC + parity | `kicad-cli pcb drc --schematic-parity --exit-code-violations` with fab rules | exit 0 |
| Fab outputs | Gerber viewer (KiCad GerbView or the fab's viewer), drill map | layers and holes match |
| Assembly | fab's BOM/CPL preview: every part matched, rotations right | PASS/FAIL |
| Pin map | netlist vs firmware pin config diff (script or `circuits-as-code.md`) | no mismatch |
| Bring-up | current-limited supply, rail voltages, then MCU, then peripherals | measured, logged |
Say which checks ran on files and which on hardware; a clean DRC is not a working board.

## Review checklist
- [ ] Power budget with peaks; regulator heat computed.
- [ ] Decoupling per pin, bulk per rail, MLCC derating considered.
- [ ] ESD, reverse polarity and over-current at every external connector.
- [ ] Straps, EN/reset, boot mode and programming header follow the reference design.
- [ ] Net names match the firmware pin map; no flash/input-only/strap pins misused.
- [ ] Footprints checked; pin 1 and polarity marked on silkscreen.
- [ ] ERC/DRC clean with fab rules; parity checked.
- [ ] BOM has LCSC/MPN, alternates, stock checked; CPL rotations previewed.
- [ ] Test points, current jumper, mounting holes, fiducials if assembled.
- [ ] Li-ion and mains sections follow `../embedded-iot/hardware-safety.md`.

## Go deeper
- `power-and-protection.md`: open for regulator selection, LDO vs buck numbers, battery charging and power paths, ESD/TVS, reverse polarity, inrush, level shifting at board level, datasheet reading.
- `kicad-fab-assembly.md`: open for KiCad 9/10 workflow, board setup, DRC rules, jobsets, JLCPCB capabilities and costs, BOM/CPL formats, sourcing in Algeria and cheaper alternates.
- `emc-signal-integrity.md`: open for stackup choice, return paths, USB/Ethernet impedance and spacing numbers, switcher and antenna layout, crystal/ADC routing, ESD paths, EMC pre-compliance and limits.
- `circuits-as-code.md`: open for SKiDL and atopile, netlist-to-firmware pin-map checks, reviewing KiCad files as text, CI for hardware repos.

## Sources
- https://www.kicad.org/blog/2026/03/Version-10.0.0-Released/
- https://www.kicad.org/blog/2026/12/KiCad-10.0.9-Release/
- https://docs.kicad.org/10.0/en/cli/cli.html
- https://jlcpcb.com/capabilities/pcb-capabilities
- https://jlcpcb.com/help/article/pcb-assembly-price
- https://jlcpcb.com/help/article/PCB-Assembly-FAQs
- https://pypi.org/project/skidl/
- https://ti.com/lit/pdf/slla414
- https://raw.githubusercontent.com/atopile/atopile/main/README.md
- https://digital-strategy.ec.europa.eu/en/policies/cyber-resilience-act
- https://dev-docs.kicad.org/en/apis-and-binding/pcbnew/ (SWIG deprecation, IPC API)
