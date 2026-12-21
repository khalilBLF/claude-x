# Verification and build flows

> Read when: writing or migrating cocotb tests, running Verilator/Icarus/GHDL, adding formal checks, scripting an open-source or Vivado build, or programming a board.

Facts verified 2026-12-19/21: cocotb 2.0 upgrade guide and release notes (2.0.0 on 2025-09-12), cocotb 2.1.0 (PyPI 2026-08-30; its Verilator Makefile enforces `VLT_MIN := 5.036`), Verilator changes (5.054 on 2026-11-01), nextpnr, Apicula, OSS CAD Suite and openFPGALoader READMEs. Latest tags 2026-12: Yosys 0.72, nextpnr 0.11.1, GHDL 6.1.0, Icarus 13, openFPGALoader 1.2.0, SymbiYosys 0.72, VUnit 4.7.1, Vivado 2026.2. Own words.

## cocotb 2.x: what changed and how to write tests now
| 1.x | 2.x |
|---|---|
| `cocotb.fork(coro)` | `cocotb.start_soon(coro)` (does not run immediately; `await NullTrigger()` if you relied on that) |
| `await cocotb.start(coro)` | `cocotb.start_soon(coro)` |
| `@cocotb.coroutine` + `yield` | `async def` + `await`; `yield [a, b]` -> `await First(a, b)` (2.1: `select`) |
| `Timer(10, units="ns")`, `Clock(..., units=)` | `unit="ns"`; `Timer(0)` no longer allowed |
| `Clock(dut.clk, 10, units="ns").start()` passed to `start_soon` | `Clock(dut.clk, 10, unit="ns").start()`; the clock owns its task, `Clock.stop()` exists |
| `BinaryValue`, `.integer`, `.signed_integer`, `.binstr` | `LogicArray`, `.to_unsigned()`, `.to_signed()`, `str(v)` |
| `TestFailure`, `TestError` | `assert cond, msg`, plain exceptions |
| `TestFactory` | `@cocotb.parametrize(...)` (stackable in 2.1) |
| `task.kill()`, `await Join(task)` | `task.cancel()`, `await task` |
| `handle.setimmediatevalue(v)` | `handle.set(Immediate(v))` |
| Makefile `MODULE`, `TOPLEVEL`, `TESTCASE` | `COCOTB_TEST_MODULES`, `COCOTB_TOPLEVEL`, `COCOTB_TESTCASE` |
| `runner.build(verilog_sources=...)` | `runner.build(sources=[...])` (compiled in the given order) |
2.1 adds `select`/`gather` (replacing `First`/`Combine`), `TaskManager` for structured concurrency, `@cocotb.skipif`/`@cocotb.xfail`, Python 3.14 support, and drops Python 3.6-3.8. LogicArray indexing follows the declared range (`downto` by default): slicing code written for `BinaryValue` strings can silently pick the wrong bits.

```python
import cocotb
from cocotb.clock import Clock
from cocotb.triggers import RisingEdge, ClockCycles

@cocotb.test()
async def counts_up(dut):
    Clock(dut.clk, 10, unit="ns").start()
    dut.rst.value = 1
    await ClockCycles(dut.clk, 3)
    dut.rst.value = 0
    for expected in range(1, 20):
        await RisingEdge(dut.clk)
        assert dut.count.value.to_unsigned() == expected % 16, f"cycle {expected}"
```
- Drive inputs after an edge (or on the falling edge) and sample after `RisingEdge` + `ReadOnly()` when you need settled values; races between testbench writes and DUT reads are the top source of flaky cocotb tests.
- Seed: cocotb prints `COCOTB_RANDOM_SEED`; record it in failures and rerun with it.
- Prefer a Python runner (`cocotb_tools.runner`) inside pytest for CI; Makefile flow still works and its `sim` target now fails on test failures.
- Scoreboards: model the DUT in Python, compare transactions, not waveforms; use `cocotbext-*` packages (AXI, UART, SPI) instead of hand-written bus drivers when they match the protocol and licence.

## Verilator 5
- `verilator --lint-only -Wall top.sv` for lint. Fix or waive with `/* verilator lint_off RULE */ ... lint_on`, scoped to the lines, with a reason comment. Warnings worth never waiving: `LATCH`, `MULTIDRIVEN`, `COMBDLY`, `WIDTHTRUNC` on real data.
- `--binary --timing` builds an executable from an SV testbench with delays and events; no C++ harness needed. `--trace-fst` (or `--trace`) for waves; `--threads N` for big designs.
- Verilator is 2-state: X and Z do not exist in simulation, so reset bugs that leave X in a 4-state simulator may pass here. Build with `--x-assign unique --x-initial unique` and run with `+verilator+rand+reset+2` to randomise initial values and flush out missing resets.
- Coverage: 5.054 split `--coverage-branch` from `--coverage-line`; scripts that relied on line coverage implying branch coverage need the new flag.
- cocotb 2.x requires Verilator >= 5.036; pin the version in CI (OSS CAD Suite nightly or a container) because behaviour moves monthly.

## Icarus, GHDL, mixed language
- Icarus: `iverilog -g2012 -Wall -o sim tb.sv dut.sv && vvp sim` (`-g2012` for SystemVerilog features it supports; classes and many SV constructs are not supported). 4-state, event-driven, good for small testbenches.
- GHDL: `ghdl -a --std=08 *.vhd; ghdl -e --std=08 tb; ghdl -r --std=08 tb --wave=tb.ghw`. With the Yosys GHDL plugin (in OSS CAD Suite) VHDL also goes through the open synthesis flow.
- Mixed Verilog/VHDL simulation needs a commercial simulator, or converting one side; plan the boundary early.

## Formal with SymbiYosys
```ini
[tasks]
prove
cover
[options]
prove: mode prove
cover: mode cover
depth 20
[engines]
smtbmc
[script]
read -formal fifo.sv
prep -top fifo
[files]
fifo.sv
```
- Put properties under `` `ifdef FORMAL ``: `assume` on inputs (protocol rules), `assert` on outputs/state (never overflow, count == writes - reads), `cover` that interesting states are reachable (full, empty, wrap).
- `prove` (k-induction) may fail with an unreachable counterexample: add invariants relating internal state, not more assumes.
- Formal shines on FIFOs, arbiters, bus protocol adapters and counters; datapaths with multipliers blow up, test those in simulation.

## Open-source build flows (OSS CAD Suite)
```bash
# iCE40 (Project IceStorm)
yosys -p 'synth_ice40 -top top -json top.json' top.v
nextpnr-ice40 --up5k --package sg48 --json top.json --pcf top.pcf --asc top.asc
icepack top.asc top.bin
# ECP5 (Project Trellis)
yosys -p 'synth_ecp5 -top top -json top.json' top.v
nextpnr-ecp5 --25k --package CABGA256 --json top.json --lpf top.lpf --textcfg top.config
ecppack top.config top.bit
# Gowin (Project Apicula, Tang Nano 9K)
yosys -p 'read_verilog top.v; synth_gowin -json top.json'
nextpnr-himbaechel --json top.json --write pnr.json --device GW1NR-LV9QN88PC6/I6 --vopt family=GW1N-9C --vopt cst=top.cst
gowin_pack -d GW1N-9C -o top.fs pnr.json
```
- nextpnr architectures: iCE40, ECP5, Nexus, Gowin (himbaechel), NanoXplore NG-Ultra, GateMate; Cyclone V, MachXO2 and Xilinx 7-series are experimental. Production Xilinx/Altera work stays on vendor tools.
- Add `--freq <MHz>` (or constrain clocks in a Python/SDC file supported by the arch) so nextpnr reports pass/fail against your target instead of just "max frequency".
- `source oss-cad-suite/environment` activates the bundle; pin the dated archive in CI.

## Vivado non-project batch build
```tcl
read_verilog -sv [glob rtl/*.sv]
read_xdc constr/top.xdc
synth_design -top top -part xc7a35ticsg324-1L
opt_design; place_design; phys_opt_design; route_design
report_timing_summary -file out/timing.rpt
report_utilization    -file out/util.rpt
report_cdc            -file out/cdc.rpt
write_bitstream -force out/top.bit
```
Run with `vivado -mode batch -source build.tcl -notrace`; fail CI by parsing WNS/WHS from the timing report. Keep generated IP (`.xci`) in source control, not the generated output.

## Programming boards (openFPGALoader, Apache-2.0)
- `openFPGALoader --detect` (add `-f` to show flash), `--list-boards`, `--list-cables`.
- `openFPGALoader -b <board> top.bit` loads SRAM (lost at power-off, safe for testing); `-f` writes flash (persists). `-c <cable>` when only the JTAG adapter is known.
- Ask before writing flash on someone's board; never touch eFUSE/key programming.
