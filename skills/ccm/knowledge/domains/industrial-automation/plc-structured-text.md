# IEC 61131-3 Structured Text that survives the plant

> Read when: writing or reviewing PLC code in ST/SCL (CODESYS, TwinCAT, TIA Portal, OpenPLC), designing function blocks, state machines, alarms, analog scaling, PID loops, retain data, or testing PLC logic before commissioning. Verified: 2026-12-19.

## The scan cycle decides everything
- Classic cycle: read input image -> run tasks in order -> write output image -> housekeeping (comms, diagnostics). Inputs do not change during a scan; outputs leave only at the end.
- Consequences: a pulse shorter than one scan can be missed (use hardware counters or fast inputs); writing an output twice in a scan only keeps the last value; a loop that waits for an input to change (`WHILE NOT Sensor DO END_WHILE`) never ends and trips the watchdog.
- Multiple tasks: data shared between a fast and a slow task can change mid-scan of the slow task; copy it once at the top, and keep writers of a variable in one task.
- Measure cycle time (max, not only average) after each change; add margin against the task watchdog.

## Data types and their traps
| Type | Trap | Do |
|---|---|---|
| `INT` (16-bit) | wraps at 32767 -> -32768 (or faults) on counters and scaled values | `DINT` for counters and products; check ranges before multiply |
| `REAL` (32-bit float, 24-bit mantissa) | totalisers stop increasing past about 16.7 million units when increments are small; `=` comparisons fail | `LREAL` or integer accumulators split into whole + fraction; compare with a tolerance |
| `TIME` | size is implementer-specific; where it is 32-bit milliseconds it overflows after about 24.8 days | `LTIME` or `DT` for long durations; never accumulate uptime in `TIME` |
| `STRING` | fixed default length (often 80); silent truncation | declare `STRING(n)`; ed. 4 adds `UCHAR`/`USTRING` (UTF-8) for Arabic/French text once your runtime supports them |
| `BOOL` from analog | `Level > 50.0` chatters around the threshold | hysteresis: separate on/off thresholds plus a delay timer |
| Arrays | out-of-range index stops the CPU on many runtimes | bounds-check computed indexes; use `LOWER_BOUND/UPPER_BOUND` where supported |
| Division | divide by zero faults or returns garbage depending on runtime | guard every division by a variable |

## Function block design
- One FB instance per physical device (motor, valve, pump): inputs (commands, feedbacks, permissives), outputs (drive signals, status, alarms), no global variable access inside. The FB is then testable and reusable.
- Device FB contract: `Enable`, `CmdStart`, `CmdStop`, `Reset`, `Permissive`, `Interlock`, feedbacks; outputs `Run`, `Running`, `Fault`, `FaultCode`. Feedback supervision: commanded on but no running feedback within `T#3S` -> fault, de-energise.
- Use `VAR_IN_OUT` only for large structures to avoid copies; never let two callers share one instance.
- Initialise on first scan explicitly (a `FirstScan` flag) instead of trusting declaration defaults after an online change.
- `RETAIN`/`PERSISTENT` only for what must survive power loss or download (counters, recipes, calibration). Retained state machine steps restart machines in the middle of a sequence after power returns: usually wrong.

## State machines
- `CASE` on an enumerated state; each state sets what it needs and decides transitions; actions derived from state after the `CASE`.
- Step timer: one `TON` with `IN := (state = prevState)` style reset (compare with the state from the last scan) gives "time in current step" for timeouts.
- Every waiting state has a timeout leading to a fault state with a fault code; every fault needs a reset path that requires the cause to be cleared.
- On E-stop, mode change or comm loss: go to a defined state, drop outputs, require a new start command (no automatic resume).

## Edges, latches and timers
- `R_TRIG`/`F_TRIG` instances called every scan; the edge output is true for one scan only, so consume it in the same scan.
- `SR` (set dominant) vs `RS` (reset dominant): stop and fault signals must win, so latches for running states are reset dominant.
- Timers: call every scan, condition on `IN`; `TON` for delays and supervision, `TOF` for run-on, `TP` for fixed pulses. Changing `PT` while running behaves differently per runtime: avoid.

## Analog inputs
```iecst
FUNCTION ScaleAI : REAL
VAR_INPUT raw, rawMin, rawMax : INT; euMin, euMax : REAL; END_VAR
VAR_OUTPUT fault : BOOL; END_VAR
fault := (raw < rawMin - 200) OR (raw > rawMax + 400);     (* wire break / over-range margins per card *)
ScaleAI := euMin + (INT_TO_REAL(raw - rawMin) * (euMax - euMin)) / INT_TO_REAL(rawMax - rawMin);
END_FUNCTION
```
- Raw ranges differ per card and vendor (for example 0-27648 on Siemens analog modules, 0-32767 or 4000-20000 elsewhere): take them from the module manual.
- 4-20 mA per NAMUR NE43: 3.8-20.5 mA is measurement (clamp 3.8-4.0 and 20.0-20.5 as under/over-range), <= 3.6 mA or >= 21.0 mA is a failure signal (wire break, transmitter fault): set quality Bad and alarm, never scale it into a value.
- Filter in the PLC only what the card does not already filter; a first-order filter needs the real task period.

## PID in a PLC
- Run the PID block in a cyclic task whose period equals the block's sample time parameter; a PID in the free-running main task with variable scan time gives a gain that changes with load.
- Engineering units on PV and SP; output in % to the actuator; limits and anti-windup enabled in the block.
- Bumpless manual/auto transfer: track the manual output into the integrator while in manual.
- Tune with the process: open-loop step test, then conservative gains; record the final parameters in the version-controlled project.

## Alarms that operators trust
- Each alarm is actionable, has a defined response, and a priority; standing and chattering alarms get fixed, not hidden (ISA-18.2 / IEC 62682 philosophy).
- Alarm on deviation with delay and hysteresis; latch until acknowledged; first-out capture for trips so the cause is visible.
- Alarm text says what is wrong and where, in the operator's language (Arabic and French for Algerian sites): keep texts in the HMI's text lists, not in PLC strings.

## Code organisation and version control
- Follow a naming convention (PLCopen coding guidelines style): prefixes for types and scopes, units in names (`rTankLevel_m`, `tFillTimeout`).
- Export to text for git: PLCopen XML, TwinCAT `.TcPOU` files, TIA Portal Openness/SIMATIC SD exports, CODESYS PLCopen export. Review diffs as code.
- Before download: upload and compare with the online program; plan online changes (retain, instance data) and have a rollback.

## Testing PLC logic before the plant
- Simulators: CODESYS simulation, TwinCAT usermode runtime, PLCSIM (Advanced) for S7-1500, OpenPLC on a PC.
- Unit tests: TcUnit (TwinCAT), CODESYS Test Manager or a small test POU that drives inputs and asserts outputs per state; for logic reviewed outside the IDE, model the state machine in Python and test the transition table.
- Test cases per device FB: start, stop, feedback timeout, interlock drop while running, reset with cause present, power loss with retain.
- Commissioning: I/O check (each signal, each direction), interlock test with the safety responsible person, then sequences at low speed.

## Sources
- https://webstore.iec.ch/en/publication/68533
- https://en.wikipedia.org/wiki/IEC_61131-3
- https://infosys.beckhoff.com/content/1033/ioanalogmanual/3904850187.html (NAMUR NE43 ranges)
