# KiCad workflow, fabrication and assembly (JLCPCB/LCSC), sourcing from Algeria

> Read when: setting up or reviewing a KiCad 9/10 project, writing DRC rules, generating Gerbers/drill/BOM/CPL, ordering PCBs or PCBA from JLCPCB (or similar), choosing parts by stock and cost, or planning around slow imports. Verified: 2026-12-19.

## Project hygiene
- One KiCad major version per project (10.0.x current; 10.0.9 on 2026-12-12). Record it in the README. Saving in 10 upgrades the files for good.
- Project-local libraries: `sym-lib-table` and `fp-lib-table` in the project folder with paths through `${KIPRJMOD}`, so the repo opens on any machine. Never point at an absolute path in your home folder.
- Commit `.kicad_pro`, `.kicad_sch`, `.kicad_pcb`, `.kicad_dru`, `.kicad_jobset`, the project libraries and 3D models you made. Ignore `*-backups/`, `fp-info-cache`, `.kicad_prl` (local view state), `*.lck`.
- Use symbol fields consistently: `MPN`, `Manufacturer`, `LCSC PN` (the field name JLCPCB's KiCad guide uses), `Alt1`, `DNP`. KiCad 10 design variants let one schematic produce, say, a sensor and a no-sensor BOM without copies.
- Hierarchical sheets for repeated blocks (one per motor driver, per channel); KiCad 10 design blocks reuse layout too.
- Annotate before updating the PCB; never leave `U?`/`R?` references: BOM, CPL and back-annotation break.

## Board setup before routing
1. Stackup: layer count, thickness (JLC FR-4 options 0.4-2.0 mm common, 1.6 mm default choice), copper weight; take impedance-controlled stackups from the fab's calculator.
2. Constraints in Board Setup from the fab capability page, with margin. JLC standard: 1-2 layer 0.10/0.10 mm track/space minimum (4+ layer 0.09/0.09), via 0.15 mm hole / 0.25 mm pad minimum (below 0.15 mm only on boards <= 1 mm with ENIG/OSP), PTH annular ring 0.25 mm recommended on 2-layer (0.18 absolute; multilayer 0.20/0.15), copper to routed edge 0.2 mm (V-cut 0.4 mm), silkscreen 0.15 mm line, 1.0 mm text height. Impedance control from 4 layers, +/-10% standard. KiCad's default project leaves `min_track_width` at 0 and relies on net-class values: set both from the fab page.
3. Net classes: `Power` (wide tracks), `USB` (90 ohm differential pair, names ending `_P`/`_N` or `+`/`-`), `HV` (extra clearance).
4. Custom rules in `board.kicad_dru` (KiCad 10 also has a graphical editor that writes the same language):
```
(version 1)
(rule "HV clearance"
  (condition "A.hasNetclass('HV')")
  (constraint clearance (min 2.5mm)))
(rule "Power track width"
  (condition "A.hasNetclass('Power')")
  (constraint track_width (min 0.5mm)))
```
Clearance and creepage for mains come from the safety standard for the product, not from a forum post.

## Layout habits that prevent respins
- Place by schematic blocks: connectors and mechanics first (fixed by the enclosure), then the MCU/module, then power, then the rest. Route power and critical signals first.
- Module antennas over the board edge or over a keep-out with no copper on any layer, as the module datasheet draws it.
- Ground: pour on both sides, stitch with vias (more near RF and switchers), no isolated islands.
- Silkscreen: pin 1, polarity of diodes/LEDs/electrolytics, connector pinout, board name + revision + date, test point labels.
- Fiducials and tooling holes when assembled in panels; mounting holes not connected to signal ground unless designed so.
- Run DRC continuously; fix, do not exclude. Exclusions get a comment saying why.

## Outputs
| Output | KiCad 10 CLI | Notes |
|---|---|---|
| ERC | `kicad-cli sch erc --exit-code-violations` | run in CI |
| DRC + parity | `kicad-cli pcb drc --schematic-parity --exit-code-violations --format json` | exit 5 on violations |
| Gerbers | `kicad-cli pcb export gerbers` (`--board-plot-params` reuses saved plot settings) | copper, mask, silk, paste, Edge.Cuts |
| Drill | `kicad-cli pcb export drill --format excellon --generate-map` | PTH and NPTH |
| Placement | `kicad-cli pcb export pos --format csv --units mm --side both --exclude-dnp` | then map columns to the assembler's names |
| All at once | `kicad-cli jobset run --stop-on-error -f fab.kicad_jobset board.kicad_pro` | outputs defined once, reproducible |
- JLCPCB asks for Gerbers, a BOM (Comment, Designator, Footprint, LCSC PN) and a CPL (Designator, Mid X, Mid Y, Layer, Rotation). Their Fabrication Toolkit plugin produces both from KiCad. Whatever generates them, open the assembly preview and check every part's position, rotation and polarity: rotation offsets between KiCad footprints and the assembler's library models are routine.
- Always open the Gerbers in a viewer before ordering; check board outline closed, no missing mask openings, drills present.

## JLCPCB cost model (checked 2026-12)
| Item | Economic | Standard |
|---|---|---|
| Setup | $8.18 | $25.56 one side / $51.12 two sides |
| Stencil | $1.53 | $8.21 / $16.42 |
| SMT joints | $0.0016 per joint | tiered from $0.0016 |
| Extended part loading | $3.07 per unique Extended part | $1.53 per Basic/Extended part |
| Through-hole by hand | $3.58 per order + per joint | same; Standard adds handling (from $14.93) and storage fees |
- Basic parts carry no loading fee: on a board with 20 unique parts, 8 Extended parts add about $24 before any part cost. Swap to Basic equivalents first (resistors, caps, common diodes and MOSFETs are mostly Basic).
- Only parts matched to their library are placed; unmatched lines are left empty. Consignment of your own parts and global sourcing exist when a part is not stocked.
- Orders above 30 boards need a panel (max 250 x 250 mm); Economic needs mouse-bite panels. KiKit automates panels from KiCad.
- Prices move with exchange rates and promotions: re-check the page before quoting a cost.

## Scripting KiCad
- CI and batch outputs: `kicad-cli` only (headless, versioned with KiCad). Add `--refill-zones` to DRC.
- Editor automation and plugins: the IPC API through `kicad-python` (needs a running KiCad). SWIG `pcbnew` bindings are deprecated since 9.0 with removal planned for 11.0: port action plugins now.

## Choosing parts that exist next month
- Filter the parts library by Basic and by stock; prefer parts with thousands in stock and several manufacturers for the same function.
- Keep two alternates per non-trivial part in the BOM (`Alt1`, `Alt2`), already checked for pinout and footprint compatibility.
- Pin-compatible cheaper families exist for common chips (GD32/APM32/CH32 vs STM32, CH340 vs CP2102), but clocks, flash wait states, USB behaviour and errata differ: test firmware on the substitute before switching production.
- Avoid parts marked NRND/EOL and parts only one distributor stocks.

## Working from Algeria
- Hobby electronics shops sell common modules and through-hole/0805+ parts; for anything else expect import by courier. Design so that a local repair is possible: standard connectors, 0603 or larger passives, no BGA unless required, test points.
- Order PCBs with assembly (PCBA) so that small SMD parts arrive mounted instead of buying reels; order extra bare boards and a stencil for local rework.
- Batch orders: one consolidated shipment of boards + spare parts + alternates is cheaper and faster than several small parcels; plan for customs delays and check current import rules with the courier before large or radio-containing shipments.
- Choose modules that are easy to get and replace: ESP32-C3/S3 modules, RP2040/RP2350 boards, CH340-based USB-UART, TP4056-class chargers, AMS1117 (from 5 V) and low-Iq LDOs (battery), AO3400A/AO3401A MOSFETs, SS34 Schottky.
- Keep a local stock of the jellybeans you use in every design (0603 R/C kit, 100 nF, 10 uF, 1N4148W, LEDs, headers) so a single missing part does not wait for a parcel.
- Wireless products: use pre-certified modules and check the national approval process before selling.

## Pre-order checklist
- [ ] ERC/DRC clean with fab constraints; parity OK.
- [ ] Gerbers checked in a viewer; outline closed; drills present.
- [ ] BOM has LCSC PN for every placed part; DNP parts marked and excluded.
- [ ] CPL rotations verified in the assembly preview; polarity marks match.
- [ ] Stock checked on order day; alternates ready.
- [ ] Board name, revision and date on silkscreen; test points and programming header accessible.

## Sources
- https://jlcpcb.com/capabilities/pcb-capabilities
- https://jlcpcb.com/help/article/pcb-assembly-price
- https://jlcpcb.com/help/article/PCB-Assembly-FAQs
- https://jlcpcb.com/help/article/how-to-generate-bom-and-centroid-files-from-kicad-8
- https://docs.kicad.org/10.0/en/cli/cli.html
- https://dev-docs.kicad.org/en/apis-and-binding/pcbnew/
- https://www.kicad.org/blog/2026/03/Version-10.0.0-Released/
- https://www.kicad.org/blog/2026/12/KiCad-10.0.9-Release/
