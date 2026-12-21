# Clock domain crossing, resets and timing closure

> Read when: a signal crosses clocks, an async FIFO or handshake is needed, resets misbehave, constraints are written or reviewed, or timing fails.

Facts from AMD UG949/UG903 (CDC constraints, ASYNC_REG, reset guidance) checked 2026-12-19; the rest is standard digital-design practice. Own words.

## Pick the crossing by what crosses
| What crosses | Structure | Constraint (Vivado) | Trap |
|---|---|---|---|
| Slow level, 1 bit (enable, mode) | 2-flop synchroniser, 3 at high frequency or for MTBF | `set_false_path -to` first sync flop, `ASYNC_REG` on the chain | Source must come straight from a flop: combinational logic before the sync can glitch |
| Single-cycle pulse | Toggle in source -> 2-flop sync -> edge detect in destination (`xpm_cdc_pulse`) | false path on the sync input | Pulses closer than a few destination cycles merge |
| Multi-bit value that changes rarely | Handshake req/ack (`xpm_cdc_handshake`) or "data + synced enable" mux | `set_max_delay -datapath_only` on data bits | Data must be stable until ack returns |
| Counter / pointer (+1 per source clock) | Gray code, sync each bit (`xpm_cdc_gray`) | `set_max_delay -datapath_only` (source period) or `set_bus_skew` | Gray only works if the value moves by one step per source clock |
| Stream of data | Async FIFO (`xpm_fifo_async`, or reviewed RTL) | Gray pointer paths with datapath-only max delay | Depth power of two; full/empty must be conservative |
| Independent bits | `xpm_cdc_array_single` | false path | Never use it for a bus whose bits must be read together |
| Reset | Reset synchroniser per domain (`xpm_cdc_async_rst` / `xpm_cdc_sync_rst`) | false path into the async pins of the bridge | One bridge per domain, release order explicit |
XPM macros: set `DEST_SYNC_FF` (2-10) for MTBF; they carry their own constraints and `ASYNC_REG`, and `report_cdc` recognises them.

## Rules of thumb that catch most CDC bugs
- One synchroniser per signal per destination domain. Synchronising the same source in two places gives two different values for a cycle (divergence), and recombining separately synchronised bits later (reconvergence) is a bus crossing in disguise.
- No logic between the last source flop and the first sync flop.
- Constrain per path. UG949: once any path between two clocks needs `set_max_delay -datapath_only`, `set_clock_groups` cannot be used between those clocks and `set_false_path` may cover only the other paths. A blanket `set_clock_groups -asynchronous` therefore silently removes the skew bound from your gray pointers; `report_methodology` flags it as TIMING-24 and `report_exceptions -ignored` lists the overridden constraints (UG906).
- Max-delay value: the source clock period is usually enough; with a large period ratio use the smaller of the two periods to cut latency.
- `ASYNC_REG = "TRUE"` on every flop of the synchroniser chain keeps them together and stops optimisation from merging them; set it in RTL (`(* ASYNC_REG = "TRUE" *)`) so it survives refactors.
- Run `report_cdc` (and `report_synchronizer_mtbf` where supported) after synthesis, review every warning, and waive only with a written reason.
- Open-source flows have no CDC checker: keep crossings in a small set of reviewed modules, name the flops (`*_meta`, `*_sync`), and test them with randomised clock ratios in simulation and formal where possible.

## Async FIFO essentials
- Pointers are N+1 bits for depth 2^N; the extra MSB distinguishes full from empty.
- Convert binary to gray in the owning domain and register it before it crosses; synchronise gray into the other domain with 2+ flops.
- Empty (read side): synced write gray == read gray. Full (write side): synced read gray equals write gray with the two MSBs inverted.
- Flags are pessimistic by design (they lag): never "fix" that by using unsynchronised pointers.
- Almost-full/almost-empty from synced pointers absorb the latency; size depth for the burst plus 2-3 synchroniser cycles each way.

## Resets
- AMD recommends synchronous resets when a reset is needed: DSP48 and block RAM have only synchronous resets, async resets around multipliers push registers out of the DSP into slices, and async resets risk corrupting BRAM contents.
- External/async reset input -> per-domain synchroniser (async assert, sync deassert) -> drive the domain's registers from the synchronised signal. Use a true async reset path only when the logic must reset while its clock is stopped.
- Reset only what needs a known state: FSM state, valid bits, counters that gate behaviour. Datapath pipelines and RAM arrays usually do not; the valid bit makes their content irrelevant.
- FPGA registers get their initial value from the bitstream at configuration on common families, so power-on values can come from declarations; this is not true for ASIC ports of the same RTL.
- Hold logic in reset until PLL/MMCM `locked` is high and stable; include `locked` in the reset bridge input.
- Release order across domains: if domain B consumes A's output, release A after (or hold B's consumers) so B never sees half-reset traffic.
- High reset fan-out is a timing problem: replicate the synchronised reset or pipeline it a few stages (it is a level, latency is free).

## Constraint recipes (SDC/XDC)
```tcl
# Primary and generated clocks
create_clock -name sys_clk -period 8.000 [get_ports sys_clk_p]
# MMCM/PLL outputs are derived automatically in Vivado; in other tools:
create_generated_clock -name clk_div2 -source [get_ports sys_clk_p] -divide_by 2 [get_pins pll_inst/CLKOUT1]

# Source-synchronous / system-synchronous IO: model the external device
set_input_delay  -clock sys_clk -max 2.5 [get_ports {adc_d[*]}]
set_input_delay  -clock sys_clk -min 0.5 [get_ports {adc_d[*]}]
set_output_delay -clock sys_clk -max 1.8 [get_ports {dac_d[*]}]

# Truly static configuration inputs (dip switches): false path is fine
set_false_path -from [get_ports {dip[*]}]
```
- Never use `set_false_path` to "fix" a timing failure on a synchronous path; fix the RTL or the clock relationship.
- Multicycle paths (`set_multicycle_path -setup N` plus `-hold N-1`) only where a clock enable really guarantees N cycles; forgetting the hold adjustment creates hold violations.
- Check the constraint set: Vivado `check_timing` / `report_methodology` (no clock, unconstrained IO, generated clocks); nextpnr prints achieved Fmax per clock domain and warns about unconstrained clocks.

## Timing closure triage
1. Confirm the failure is real: constrained correctly, correct clock relationship, not a false CDC path.
2. Read the worst paths: logic levels, net fanout, routing vs logic delay ratio, crossing of SLR/clock regions. `report_design_analysis -logic_level_distribution` shows the level histogram per clock group; `report_qor_suggestions` proposes fixes you can review and apply.
3. Logic-dominated: pipeline, restructure (one-hot FSM, precomputation, balanced adder trees), use DSP/BRAM output registers.
4. Routing-dominated: high fanout (replicate/`max_fanout`), congestion (utilization > ~80% in a region), long distances to hard blocks (add a register near the block).
5. Hold violations: usually clocking problems (gated/derived clocks, wrong generated-clock definitions) or IO; the router fixes small ones itself.
6. Only then: tool strategies, physical optimisation, floorplanning (pblocks). Record what changed and the WNS before/after each step.

## Symptom -> first checks
| Symptom | Check |
|---|---|
| Rare corrupted words in a FIFO | Pointer gray conversion registered? Datapath-only max delay present? Clock groups hiding it? |
| Works at one temperature, fails at another | Unconstrained paths, CDC without synchroniser, IO delays missing |
| Logic stuck after reset only sometimes | Reset deassert not synchronised, PLL `locked` not in reset, release order |
| Timing worse after adding a reset | Reset fan-out, registers pushed out of DSP/BRAM |
| `report_cdc` "unknown" or "unsafe" crossings | Hand-written sync without `ASYNC_REG`, logic before sync, bus synchronised per bit |
