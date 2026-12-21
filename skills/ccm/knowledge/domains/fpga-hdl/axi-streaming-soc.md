# AXI, AXI-Stream, register maps and FPGA SoC integration

> Read when: writing or reviewing an AXI4, AXI4-Lite or AXI4-Stream master/slave, a valid/ready pipeline, skid buffer or packet FIFO; generating a CSR/register map; connecting PL logic to a Zynq/MPSoC/Versal or Agilex/Cyclone SoC processor (DMA, interrupts, cache coherency); chasing a hang, lost beat or duplicated beat on a bus. Linux drivers and device trees on the processor side belong to domain `embedded-linux`.

## Handshake rules that every bug violates
A transfer happens on a clock edge where both VALID and READY are high. Everything else follows from five rules (AMBA AXI; AMD's AXI Protocol Checker PG101 names a check for each):
1. VALID must never depend on READY. A source may not wait for READY before asserting VALID (otherwise two blocks that each wait for the other deadlock). READY may wait for VALID.
2. Once VALID is high it stays high until the handshake (`AXI_ERRM_*VALID_STABLE`), and the payload (address, data, strobes, IDs, LAST, USER) stays stable while VALID is high and READY low (`*_STABLE` checks).
3. VALID is low in the first cycle after reset deasserts (`*VALID_RESET`); a reset in the middle of a burst needs both sides reset together.
4. Write response: BVALID only after both the AW handshake and the last W beat (`AXI_ERRS_BRESP_AW`/`_WLAST`). AW and W are independent channels: data may arrive before the address, and a slave must cope with either order.
5. Beat counts match lengths: read beats equal ARLEN+1 with RLAST on the last (`AXI_ERRS_RDATA_NUM`), write beats equal AWLEN+1 with WLAST (`AXI_ERRM_WDATA_NUM`).
AXI4-Lite: single-beat transfers, data width 32 or 64, no EXOKAY response, but rules 1-4 still apply. WSTRB still matters: a byte write from a CPU must not clobber the other bytes of the register.

## Pipelines and the skid buffer
- Throughput is one beat per clock only if READY can be high every cycle. Registering READY (to break the long combinational path from the far sink back to the source) costs one beat of storage: that is the skid buffer.
- A pipeline stage that registers data and VALID but passes READY combinationally is fine for short chains; on a long chain READY becomes the critical path. Insert a skid buffer every few stages or at module boundaries.

```systemverilog
module axis_skid #(parameter int W = 32) (
  input  logic clk, rst_n,
  input  logic [W-1:0] s_data, input  logic s_valid, output logic s_ready,
  output logic [W-1:0] m_data, output logic m_valid, input  logic m_ready);
  logic [W-1:0] skid_q; logic skid_v;
  assign s_ready = !skid_v;                    // registered: no path from m_ready
  always_ff @(posedge clk) begin
    if (!rst_n) begin m_valid <= 1'b0; skid_v <= 1'b0; end
    else if (m_ready || !m_valid) begin        // output register free this cycle
      m_valid <= skid_v || s_valid;
      m_data  <= skid_v ? skid_q : s_data;
      skid_v  <= 1'b0;
    end else if (s_valid && s_ready) begin     // output stalled: park the beat
      skid_q <= s_data; skid_v <= 1'b1;
    end
  end
endmodule
```
Carry TLAST/TKEEP/TUSER in `W` with the data. Verify it with a randomized cocotb test that toggles `m_ready` and `s_valid` every cycle and checks order and count, plus the SVA below.

## AXI-Stream conventions that teams trip on
- TLAST marks packet ends; a block that drops or adds a beat must fix TLAST too. Packet FIFOs (store-and-forward) are needed when the sink must not start before the whole packet exists (checksums, drop on error).
- TKEEP marks valid bytes in the last beat; null bytes elsewhere break most consumers. If a core does not support TKEEP, pad to full beats.
- Widths: convert with a dedicated width converter and know the byte order (byte 0 in bits [7:0]); a "simple" `{a, b}` concatenation reverses lanes.
- Backpressure must reach the true source. A source that cannot stall (ADC, video input) needs a FIFO sized for the longest sink stall plus an overflow flag that software can read; never drop silently.
- Video: AXI4-Stream video uses TUSER(0) as start of frame and TLAST as end of line.

## Register maps (CSRs)
- One source of truth: describe registers once (SystemRDL with PeakRDL, or a YAML/JSON spec) and generate RTL, C headers, Python/cocotb models and docs. Hand-maintained address lists in RTL and driver drift.
- Access types explicit: RW, RO, W1C (write-1-to-clear for status/IRQ flags), W1S, RC (read-clears, avoid: a debugger read changes state), WO pulses (self-clearing command bits).
- Honor WSTRB per byte; return SLVERR (or a defined value) for unmapped addresses instead of hanging. A slave that never answers an unmapped read hangs the CPU.
- A version/ID register at offset 0 and a scratch register for bus tests save bring-up hours.
- Registers that drive logic in another clock domain cross with the CDC rules of `cdc-resets-timing.md` (handshake for multi-bit settings, toggle pulse for commands).

## SoC integration (processor + programmable logic)
| Decision | Expert default | Why |
|---|---|---|
| Control path | AXI4-Lite slave on a general-purpose master port | low bandwidth, simple, one address window |
| Bulk data | DMA (AXI DMA / MCDMA, or your own AXI4 master) into DDR; never CPU-copy through AXI-Lite | each CPU access through AXI-Lite is an uncached bus round trip: fine for registers, hopeless for buffers |
| Coherency | Non-coherent high-performance ports + explicit cache maintenance in the driver; coherent ports (Zynq ACP, MPSoC HPC with CCI) only when buffers are small and frequent | coherent ports cost bandwidth and add snoop latency; non-coherent ones need flush/invalidate or uncached buffers |
| Interrupts | level-sensitive IRQ from a W1C status register, with an enable mask | edge IRQs get lost on missed edges; level + W1C survives |
| PL clock | from the PS clock outputs or a board oscillator into an MMCM; reset from the PS reset block, synchronised per domain | PL resets must stay asserted until clocks are stable |
| Bitstream load at runtime | FPGA manager (Linux) or boot image; partial reconfiguration only with decoupling of the region's AXI ports | an un-decoupled region drives garbage onto the interconnect during reconfiguration |
| Address map | fixed in the hardware design, exported to the device tree / headers by tooling | hand-copied base addresses are the classic "reads 0xDEADBEEF" bug |

HLS (Vitis HLS, Intel HLS) is fine for datapaths behind AXI-Stream with AXI-Lite control; keep handshake and CDC logic in RTL where you can read it, and verify the generated core with the same cocotb tests as RTL.

## Verification for bus logic
- Use bus functional models instead of hand-written drivers: `cocotbext-axi` (AXI, AXI-Lite, AXI-Stream masters/slaves/RAM models), vendor VIP, or the AXI Protocol Checker IP in simulation and hardware.
- Randomize backpressure: toggle READY and VALID pseudo-randomly; most bugs appear only when the sink stalls on the beat with LAST or when AW arrives after W.
- Formal is cheap here. Core properties:
```systemverilog
// source side: valid holds and payload is stable until accepted
assert property (@(posedge clk) disable iff (!rst_n) s_valid && !s_ready |=> s_valid && $stable(s_data));
// no beat lost or duplicated: count in == count out over the run (cover + scoreboard)
```
Run `sby` prove on skid buffers, FIFOs, arbiters and CSR blocks; cover a full-then-empty sequence so the proof is not vacuous.

## Expert decisions in one place
1. VALID never waits for READY; check every `assign *valid = ... *ready` in review.
2. Skid buffer at module boundaries and every few stages of a long valid/ready chain.
3. CSRs generated from one description; W1C for interrupt status; SLVERR on unmapped addresses.
4. DMA for bulk data; cache maintenance explicit on non-coherent ports.
5. Every AXI block gets randomized backpressure tests and an SVA/formal handshake proof.
6. Overflow counters on every place data can be dropped; never drop silently.

## Symptom -> first three checks
| Symptom | Checks |
|---|---|
| Bus hangs, CPU stuck on a load | unmapped address with no response; BVALID before AW+W; VALID waiting for READY somewhere in the chain |
| Lost or duplicated beats under load only | payload changes while VALID && !READY; skid buffer logic; READY asserted while internal FIFO full |
| DMA data stale or corrupted in Linux | missing cache invalidate/flush on non-coherent port; buffer not DMA-mapped; wrong address width |
| Packets merge or split downstream | TLAST dropped in a width converter or FIFO; TKEEP ignored |
| Timing fails on a READY net | combinational READY through many stages: insert skid buffers |

## Sources
- https://docs.amd.com/r/en-US/pg101-axi-protocol-checker/AXI-Protocol-Checks-and-Descriptions
- AMBA AXI spec IHI0022E A3.3.1 ("VALID ... must not be dependent on the READY signal"), quoted at https://community.arm.com/support-forums/f/architectures-and-processors-forum/7288/in-axi-interface-is-the-valid-signal-of-the-master-dependent-on-the-slave-s-ready-signal
