# Synthesis idioms and language traps

> Read when: writing RTL that must infer BRAM/DSP/SRL, choosing what may appear in synthesizable files, debugging width/sign bugs, or porting between Vivado, Quartus and Yosys.

Standard inference practice for Xilinx/Altera/Lattice/Gowin and the Verilog/VHDL language rules; AMD reset facts from UG949. Own words.

## Synthesizable or simulation-only
| Construct | Synthesis | Note |
|---|---|---|
| `#5` delays | Ignored | Hides races in sim; keep out of RTL |
| `initial` block / declaration init | FPGA: register and RAM init values; ASIC: ignored | Fine for FPGA power-on values; do not rely on it for re-reset |
| `$readmemh/$readmemb` in `initial` | Memory/ROM init (Vivado, Quartus, Yosys) | Path is relative to the tool's run directory: use an absolute or project-root path |
| `$display`, `$finish`, assertions | Ignored (or need formal flow) | Wrap in `` `ifndef SYNTHESIS `` |
| `force/release`, `fork/join`, `wait`, events | Not synthesizable | Testbench only |
| Classes, queues, dynamic arrays, `real` signals | Not synthesizable | `real` is fine in parameter calculations |
| `for` with constant bounds | Unrolled | Each iteration is hardware |
| `while` / data-dependent loops | Usually rejected | Rewrite as an FSM |
| Interfaces, structs, packages, enums | Vivado/Quartus yes; Yosys native frontend partial | OSS CAD Suite ships the Slang frontend plugin for wider SV support |
| Internal tri-states (`z` on internal nets) | Converted to muxes or errors | Only at top-level IO pins |
| `casex` | Treats X in data as wildcard | Use `case inside` (SV) or `casez` with `?` |

## Width and sign rules that bite
- Verilog sizes an expression by its context: `sum9 = a8 + b8` keeps the carry, but `y8 = (a8 + b8) >> 1` computes at 8 bits and drops it; concatenation `{a8 + b8}` is self-determined and also drops it. Widen an operand explicitly: `({1'b0, a8} + b8) >> 1`.
- One unsigned operand makes the whole expression unsigned: `signed_a * unsigned_b` is unsigned multiplication. Cast with `$signed()` on every operand.
- Unsized literals are 32-bit: `cnt == 'hFF` fine, but replication and concatenation with unsized constants explode widths. Use `'0`, `'1`, `WIDTH'(value)`.
- Use `$clog2(DEPTH)` for address widths; remember a counter to DEPTH (inclusive) needs `$clog2(DEPTH+1)` bits.
- VHDL: use `ieee.numeric_std` (`unsigned`, `signed`, `resize`, `to_unsigned`); never mix with the non-standard `std_logic_arith`/`std_logic_unsigned`, which make the same operators ambiguous.
- Lint with width warnings enabled (Verilator `WIDTHTRUNC`, `WIDTHEXPAND`); each waiver needs a reason.

## Inference templates
**Simple dual-port block RAM, synchronous read, optional output register.**
```systemverilog
module sdp_ram #(parameter W = 32, D = 1024) (
  input  logic clk, we, input logic [$clog2(D)-1:0] wa, ra,
  input  logic [W-1:0] wd, output logic [W-1:0] rd);
  logic [W-1:0] mem [D];           // no reset on the array
  always_ff @(posedge clk) begin
    if (we) mem[wa] <= wd;
    rd <= mem[ra];                  // registered read -> BRAM
  end
endmodule
```
- Asynchronous read (`assign rd = mem[ra]`) maps to LUT RAM on Xilinx and to flip-flops plus muxes on parts without distributed RAM (iCE40): a 1K-deep async RAM can eat the whole device.
- Read-during-write behaviour (read-first/write-first/no-change) is set by coding style; pick one and test the collision case.
- Add an output register stage (`rd_q <= rd`) for speed: block RAM output registers are free and often needed above ~200-300 MHz.
**DSP multiply-accumulate.**
```systemverilog
logic signed [17:0] a_r, b_r; logic signed [35:0] m_r; logic signed [47:0] acc;
always_ff @(posedge clk) begin
  a_r <= a; b_r <= b;              // input registers
  m_r <= a_r * b_r;                // multiplier register
  acc <= clr ? '0 : acc + m_r;     // post-adder/accumulator
end
```
- Match operand widths to the device's DSP (e.g. 18x25 or 27x18 signed on recent Xilinx parts; iCE40 UP5K has 16x16 blocks) or the tool splits across several.
- Async resets on these registers push them into fabric (AMD UG949); use none or synchronous ones.
**Shift register / delay line.**
```systemverilog
logic [W-1:0] dly [N];
always_ff @(posedge clk) if (en) begin
  dly[0] <= din; for (int i = 1; i < N; i++) dly[i] <= dly[i-1];
end
```
- No reset, so Xilinx maps it to SRL16/SRL32 LUT shift registers; a reset forces N*W flip-flops.

## State machines
- Two-process style: `always_comb` next-state with a default assignment, `always_ff` state register. Outputs registered when they leave the module or cross into timing-critical logic.
- Encoding: let the tool choose (one-hot is usually fastest on FPGAs); force with attributes only when a measurement says so.
- Illegal states: a `default` branch alone is often optimised away. If upsets or glitches matter (radiation, safety), use the tool's safe-FSM option (Vivado `FSM_SAFE_STATE`) and verify it in the synthesis report.
- `unique case` / `priority case` tell synthesis the cases are exclusive/complete: wrong use creates silent hardware bugs that simulation only warns about.

## X handling and sim/synth agreement
- 4-state simulators propagate X; an `if (x_signal)` takes the else branch in simulation (X-optimism) while hardware takes either branch. Check reset coverage instead of trusting a green 4-state sim.
- `===` and `!==` are simulation-only comparisons; in RTL use `==`.
- Assigning `'x` as a don't-care in comb defaults lets synthesis optimise but hides missing assignments in simulation; prefer a real default value unless area matters and the logic is reviewed.
- Gate-level or post-synthesis functional simulation (Vivado `write_verilog -mode funcsim`, Yosys `write_verilog` after `synth`) catches sim/synth mismatches on critical blocks.

## Portability between toolchains
- Primitives (`BUFG`, `MMCME2_ADV`, `SB_PLL40_CORE`, `EHXPLLL`, `rPLL`) and attributes are vendor-specific: isolate them in a small `platform/` layer with one wrapper per family.
- Vendor IP (`.xci`, Qsys/Platform Designer) ties a design to one tool; keep the RTL around it generic and the IP behind a stable interface.
- Yosys reads the vendor-neutral attributes it knows and ignores others silently; check the synthesis log for "ignoring attribute" lines.
- Vendor memory macros (`xpm_memory_*`) give predictable BRAM inference on Xilinx but do not exist elsewhere: provide an inferred-RTL fallback for simulation in open tools.
