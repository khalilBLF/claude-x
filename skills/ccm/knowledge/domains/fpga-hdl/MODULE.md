# FPGA and HDL

> Load when: hardware description and FPGA flows: `*.v`, `*.sv`, `*.svh`, `*.vhd`/`*.vhdl`, `*.xdc`, `*.sdc`, `*.pcf`, `*.lpf`, `*.cst`, `*.qsf`, Vivado/Quartus Tcl, `*.sby`, cocotb tests (`import cocotb`, `Makefile` with `TOPLEVEL_LANG`/`COCOTB_TOPLEVEL`), Verilator/Icarus/GHDL, Yosys/nextpnr/openFPGALoader, Amaranth/SpinalHDL/Chisel output; tasks: RTL, testbench, timing closure, clock domain crossing, resets, FIFOs, UART/SPI/I2C cores, bitstream. Skip when: MCU firmware (`../embedded-iot/MODULE.md`), Linux drivers/device tree on the SoC's CPU (`../embedded-linux/MODULE.md`), GPU kernels (`../numerical-gpu/MODULE.md`), ASIC sign-off. Pairs with: `../testing/MODULE.md`, `../embedded-iot/MODULE.md`, `../systems-programming/MODULE.md`. Verified: 2026-12-19.

## Inspect first
1. Target device and toolchain: part number (speed grade, package), vendor tool and version (Vivado 2026.2 current, Quartus Prime, Radiant/Diamond, Gowin EDA) or open flow (Yosys + nextpnr). Synthesis attributes and primitives are vendor-specific.
2. Clocks: every clock source (pins, PLL/MMCM outputs), frequencies, which are related, and every place a signal crosses between them.
3. Constraint files: `create_clock` for every input clock, generated clocks, IO delays, CDC exceptions. Unconstrained clocks make timing reports meaningless.
4. Reset scheme: polarity, sync vs async, where it is synchronised, what actually needs reset.
5. Language and dialect: Verilog-2005, SystemVerilog subset the tools accept, VHDL-2008 or -93; mixed-language boundaries.
6. Verification setup: testbenches (SV, cocotb version, VUnit), simulator (Verilator 5, Icarus, GHDL, Questa/XSIM), formal (SymbiYosys), CI.
7. Latest reports: timing summary (WNS/TNS/WHS), utilization, CDC report, critical warnings in synthesis logs (latches, multi-driven, inferred clocks).

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Language | SystemVerilog (synthesizable subset) or VHDL-2008, house style wins | Verilog-2005 for maximum open-tool compatibility |
| Lint | `verilator --lint-only -Wall` on every RTL change | vendor linter/Spyglass when available |
| Simulation | Verilator 5.054 (`--binary --timing`) + cocotb 2.x for Python tests | Icarus 13 for quick 4-state sims; GHDL 6.1 for VHDL; vendor sim for encrypted IP |
| cocotb | 2.1.0 (2026-08-30), compatible with 2.0; its Makefiles refuse Verilator < 5.036 | pin 1.9.x only for legacy suites, plan the 2.0 migration |
| Formal | SymbiYosys `prove`/`cover` on protocol blocks and FIFOs | none for pure datapath glue |
| Open flow | OSS CAD Suite (dated build pinned): Yosys 0.72, nextpnr 0.11.1 (iCE40, ECP5, Nexus, Gowin, GateMate), openFPGALoader 1.2.0 | vendor flow for Xilinx/Altera production |
| CDC | Vendor macros (Xilinx `xpm_cdc_*`) or one reviewed sync library | hand-written only with `ASYNC_REG` and constraints |
| Reset | Reset only control state; external reset through a synchroniser per domain, then used synchronously (AMD: DSP/BRAM have only sync resets) | true async reset when the clock may be absent during reset |
| Clocking | Dedicated clock pins -> PLL/MMCM -> global buffers; clock enables for slow logic | never fabric-divided or gated clocks |

## Rules
1. Sequential blocks use nonblocking `<=` only; combinational blocks use blocking `=` only (`always_ff` / `always_comb`), because mixing them creates simulation races and sim/synth mismatch.
2. Every combinational block assigns every output on every path (default assignment at the top, `default:` in `case`), because a missing path infers a latch.
3. Use `always @*` / `always_comb` / VHDL-2008 `process(all)`, never hand-written sensitivity lists, because a missing signal makes simulation lie while synthesis ignores the list.
4. One clock per always block, clocks only from clock resources; slow logic uses a clock enable, because fabric-made clocks have skew and glitches that timing analysis cannot fix.
5. A single-bit signal crosses domains through a 2+ flop synchroniser marked `ASYNC_REG` (Xilinx); multi-bit data uses a handshake, a gray-coded counter or an async FIFO, never per-bit synchronisers, because bits resolve on different cycles.
6. Every crossing gets a constraint chosen per path: `set_false_path` for synchronised single bits, `set_max_delay -datapath_only` (source period) or `set_bus_skew` for gray/multi-bit buses. `set_clock_groups -asynchronous` or a clock-to-clock false path takes precedence over every `set_max_delay` between those clocks and silently drops the gray-pointer skew bound (AMD UG949).
7. Synchronise reset deassertion in each domain; do not reset datapath registers or RAMs that do not need it, because reset fan-out costs timing and blocks BRAM/DSP/SRL inference.
8. Constrain every input clock with `create_clock` and every external interface with IO delays, then treat "unconstrained paths" and "no clock" warnings as errors.
9. Code that must synthesise has no `#` delays, `$display` logic, `initial` stimulus or `force`; testbench-only code lives in separate files, because synthesis drops it silently.
10. Size every assignment explicitly and run lint with width warnings on, because Verilog silently truncates and extends (`WIDTHTRUNC`/`WIDTHEXPAND`).
11. Infer memories and DSPs from the vendor's template (synchronous read for BRAM, registers around multipliers), because a small style change turns a BRAM into thousands of LUTs.
12. Never claim timing closure without the post-route timing report: WNS >= 0 and WHS >= 0 on all clocks, zero unconstrained endpoints.
13. Pin assignments and IO standards come from the board's schematic or master constraint file, because the wrong `IOSTANDARD` or bank voltage can damage the FPGA or the peripheral.
14. Do not program flash/eFUSEs or change configuration modes without the user: loading SRAM (`openFPGALoader -b board top.bit`) is reversible, writing flash (`-f`) persists and eFUSEs are permanent.
15. On valid/ready buses VALID never depends on READY, and VALID plus payload hold until the handshake, because violations deadlock or lose beats only under backpressure.

**Expert moves.** (a) Classify each crossing (level bit, pulse, bus, stream) before writing RTL, then constrain each path; never one blanket clock-group exception. (b) Reset only control state; datapath and RAM unreset so BRAM/DSP/SRL infer. (c) Read the critical path's logic levels and fanout before touching tool strategies; pipeline or replicate first. (d) Skid buffers at module boundaries so READY is registered. (e) Registers generated from one description (SystemRDL/PeakRDL): RTL, C header, docs agree. (f) DMA for bulk data with explicit cache maintenance on non-coherent ports. (g) Randomized backpressure plus a formal handshake proof for every AXI block, FIFO and arbiter. (h) Lint with width warnings on every commit; a WIDTHTRUNC is a bug until shown otherwise.

## Patterns
**Register, combinational next-state, reset synchroniser (SystemVerilog).**
```systemverilog
module rst_sync (input logic clk, arst_n, output logic srst_n);
  (* ASYNC_REG = "TRUE" *) logic [1:0] s;
  always_ff @(posedge clk or negedge arst_n)
    if (!arst_n) s <= '0; else s <= {s[0], 1'b1};
  assign srst_n = s[1];                       // async assert, sync deassert
endmodule

typedef enum logic [1:0] {IDLE, RUN, DONE} state_t;
state_t st, st_n;
always_comb begin
  st_n = st;                                  // default: no latch
  unique case (st)
    IDLE: if (start) st_n = RUN;
    RUN:  if (cnt == LAST) st_n = DONE;
    DONE: st_n = IDLE;
    default: st_n = IDLE;
  endcase
end
always_ff @(posedge clk) if (!srst_n) st <= IDLE; else st <= st_n;
```
**Single-bit sync + constraint (Xilinx).**
```systemverilog
(* ASYNC_REG = "TRUE" *) logic [1:0] flag_meta;
always_ff @(posedge clk_dst) flag_meta <= {flag_meta[0], flag_src};
```
```tcl
create_clock -period 10.000 -name clk_a [get_ports clk_a]
create_clock -period 6.400  -name clk_b [get_ports clk_b]
set_false_path -to [get_cells -hier -filter {NAME =~ *flag_meta_reg[0]}]
set_max_delay -datapath_only -from [get_cells -hier *wptr_gray_reg*] -to [get_cells -hier *wptr_sync0_reg*] 10.000
```
**Open flow (iCE40).**
```bash
yosys -p 'synth_ice40 -top top -json top.json' top.sv
nextpnr-ice40 --up5k --package sg48 --json top.json --pcf top.pcf --asc top.asc
icepack top.asc top.bin && iceprog top.bin     # or openFPGALoader -b <board> (see --list-boards)
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Sim passes, hardware wrong | Sensitivity list, blocking in seq, `#` delays, X-optimism | `always_comb`/`always_ff`, lint, gate-level or Verilator 4-state-aware tests |
| Synthesis warns "latch inferred" | Incomplete assignment in comb block | Default assignments, full `case` with `default` |
| Random corrupted values across clocks | Unsynchronised or per-bit-synced bus | Handshake / async FIFO / gray code + constraints |
| Works on the bench, fails warm or on other boards | Timing not met or unconstrained | `create_clock` all clocks, close WNS/WHS, check unconstrained report |
| Huge LUT count for a small RAM | Async read or reset on RAM array | Sync read template, no reset on array |
| Glitches on derived clock | Clock from logic (counter/AND gate) | PLL/MMCM or clock enable |
| Reset release breaks state machines | Async deassert not synchronised | Reset synchroniser per domain |
| `MULTIDRIVEN`/"multiple drivers" | Same reg written in two always blocks | One writer per signal |
| Board does nothing after programming | Wrong pins/IOSTANDARD, clock pin not a clock-capable pin, loaded SRAM then power-cycled | Check master XDC/PCF, write flash when intended |
| cocotb test errors after upgrade | 2.0 removed `cocotb.fork`, `BinaryValue`, `TestFailure`, `@cocotb.coroutine` | `start_soon`, `LogicArray`, `assert`, `async def` |
| Hold violations after route | Clock skew, gated clocks, IO paths | Fix the clocking, not with added delay buffers in RTL |
| Async FIFO corrupts words after a "clean-up" of the XDC | `set_clock_groups -asynchronous` added between its clocks | Per-path constraints; `report_methodology` TIMING-24 and `report_exceptions -ignored` show the override |
| Bus hangs or beats lost only under backpressure | VALID waits for READY, payload changes while stalled, no response for unmapped address | Handshake rules, skid buffer, SLVERR default (`axi-streaming-soc.md`) |
| Reset never takes effect / synthesis error on reset | Async edge and `if` polarity disagree | `negedge rst_n` with `if (!rst_n)` |

## Security
- Bitstreams embed design IP: never commit vendor-encrypted IP sources or license files; keep `*.lic` and license servers out of repos and CI logs.
- Production devices: use bitstream encryption/authentication where the part supports it; key programming (eFUSE/BBRAM) is irreversible, user-only.
- JTAG and debug cores (ILA/SignalTap) in shipped bitstreams expose internals: strip them from release builds.
- Downloaded IP cores and Tcl scripts run with your tool's full privileges: read them before `source`.
- Electrical safety: IO bank voltages must match the attached hardware; check before loading a bitstream that drives external pins.

## Performance
- Pipeline long combinational paths; read the critical path's logic levels and fanout first, then retime or add registers.
- Replicate high-fanout control signals (resets, enables) or let the tool do it (`max_fanout`), and drop unneeded resets.
- Use hard blocks: BRAM with output registers, DSP with input/output pipeline registers, SRLs for delay lines.
- Measure before tuning: `report_design_analysis -logic_level_distribution` (per clock group) and `-complexity`, then `report_qor_suggestions`; floorplanning and strategies (`Performance_Explore`) come after RTL fixes.
- Simulation speed: Verilator with `--threads` and no `--trace` on long runs; dump waves only around failures.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Lint | `verilator --lint-only -Wall -Wno-fatal top.sv` (VHDL: `ghdl -a --std=08`) | zero new warnings or each waived with a reason |
| Unit sim | `make` (cocotb Makefile) or a `cocotb_tools.runner` pytest; `verilator --binary --timing tb.sv` | PASS/FAIL, seed printed |
| Formal | `sby -f fifo.sby` | PASS / counterexample trace |
| Synth | `yosys -p 'synth_<fam> -top top'` or `vivado -mode batch -source build.tcl` | no latches, no multi-driven, utilization sane |
| Timing | post-route `report_timing_summary` / nextpnr `Max frequency` per clock | WNS >= 0, WHS >= 0, all clocks constrained |
| CDC | Vivado `report_cdc`, `report_methodology` | no unsafe crossings unwaived |
| Hardware | `openFPGALoader -b <board> top.bit` + test | user only; in sandbox `NOT_RUN(unavailable)` |
Long tool runs: `node "${CLAUDE_SKILL_DIR}/kit/q.mjs" -- vivado -mode batch -source build.tcl` keeps logs out of context.

## Review checklist
- [ ] `always_ff` with `<=`, `always_comb` with `=`; no manual sensitivity lists.
- [ ] No latches; every case has a default; widths explicit.
- [ ] Every clock from a clock resource and constrained; no fabric-gated or divided clocks.
- [ ] Every crossing synchronised by type (bit, pulse, bus, stream) and constrained per path.
- [ ] Reset synchronised per domain; datapath and RAMs not reset without need.
- [ ] Testbench-only constructs kept out of synthesised files.
- [ ] Valid/ready blocks: VALID independent of READY, payload stable while stalled, randomized backpressure tested.
- [ ] Lint, sim, (formal), synth and timing reports attached; WNS/WHS >= 0.
- [ ] Pins and IO standards match the board; no flash/eFUSE write without the user.

## Go deeper
- `cdc-resets-timing.md`: open for synchroniser types, async FIFO, XPM CDC macros, reset strategy, SDC/XDC recipes, timing closure triage.
- `verification-flows.md`: open for cocotb 2.x migration and patterns, Verilator 5, Icarus/GHDL, SymbiYosys, open toolchains per family, Vivado non-project Tcl, openFPGALoader.
- `axi-streaming-soc.md`: open for AXI4/AXI-Lite/AXI-Stream handshake rules, skid buffers, TLAST/TKEEP, CSR generation, Zynq/MPSoC/SoC integration (DMA, coherency, interrupts), bus verification and formal properties.
- `synthesis-idioms.md`: open for inference templates (BRAM, DSP, SRL, FSM), synthesizable vs simulation-only constructs, SystemVerilog/VHDL tool support, X handling.

## Sources
- https://docs.amd.com/r/en-US/ug949-vivado-design-methodology/Constraints-on-Individual-CDC-Paths
- https://docs.amd.com/r/en-US/ug949-vivado-design-methodology/Clock-Exceptions-Precedence-Over-set_max_delay
- https://docs.amd.com/r/2022.2-English/ug906-vivado-design-analysis/TIMING-24-Overridden-Max-Delay-Datapath-Only
- https://docs.amd.com/r/en-US/ug903-vivado-using-constraints/CDC-Synchronizers-and-ASYNC_REG-Property
- https://docs.amd.com/r/2023.1-English/ug949-vivado-design-methodology/Synchronous-Reset-vs.-Asynchronous-Reset
- https://www.amd.com/en/products/software/adaptive-socs-and-fpgas/vivado/vivado-whats-new.html
- https://veripool.org/guide/latest/warnings.html
- https://docs.amd.com/r/en-US/pg101-axi-protocol-checker/AXI-Protocol-Checks-and-Descriptions
- https://verilator.org/guide/latest/changes.html
- https://docs.cocotb.org/en/stable/upgrade-2.0.html
- https://docs.cocotb.org/en/v2.0.0/release_notes.html
- https://www.cocotb.org/2026/09/01/cocotb-2.1
- https://github.com/YosysHQ/nextpnr
- https://github.com/YosysHQ/oss-cad-suite-build
- https://github.com/trabucayre/openFPGALoader
