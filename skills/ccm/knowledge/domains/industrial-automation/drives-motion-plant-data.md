# Drives, CANopen and motion, PackML, OEE and plant data models (UNS)

> Read when: commanding a VFD or servo drive from a PLC or gateway (control word, speed reference, CiA 402 / DS402 state machine, CANopen NMT/PDO/SDO, EtherCAT/Profinet drives, PLCopen MC_* blocks, STO/SS1); building machine states (PackML), OEE or downtime tracking; designing a Unified Namespace, ISA-95 tag hierarchy, historian feed or MES/ERP boundary. Protocol wire details live in `fieldbus-protocols.md`; time-series storage design in domain `data-engineering`.

## Drives: the rules that keep people and machines safe
1. Safe Torque Off (STO) is wired to the drive's STO terminals from the safety relay or safety PLC, or sent over a safety protocol (PROFIsafe, CIP Safety, FSoE on EtherCAT). Never "stop" a drive for safety by writing a control word over standard Modbus/Profinet/EtherNet/IP. STO = stop category 0 (IEC 60204-1): torque is removed and a running motor coasts; a vertical or hanging axis falls unless a mechanical brake holds it. Use SS1 (category 1: controlled ramp, then STO) where coasting is a hazard, a safe brake control (SBC) for gravity-loaded axes, and remember STO is not an isolator: lock out the supply before electrical work.
2. Configure the drive's own communication-loss reaction (fieldbus timeout parameter -> ramp stop or coast + fault). The PLC watchdog is a second layer: if the PLC dies, only the drive's timeout stops the motor.
3. Command with a pulse protocol, not a level the network can freeze: the drive needs a fresh control word each cycle; a gateway that caches the last "run + 50 Hz" after reconnect restarts a conveyor with someone's hand in it.
4. Ramp times and current limits live in the drive parameters, versioned like code (export the parameter set to git; most vendors have a backup file or tool).
5. Speed reference scaling is per vendor: 0-16384 = 0-100 % (many Profidrive telegrams), 0-10000 = 0-100.00 %, or Hz x 100. Write the scaling in the register map and test at 25/50/100 %.
6. Read back status and actual speed, not just "command accepted"; alarm when actual differs from reference beyond a band for longer than the ramp time.

## CiA 402 (DS402) state machine: servo and many VFDs over CANopen/EtherCAT
Objects: controlword 0x6040, statusword 0x6041, modes of operation 0x6060, modes display 0x6061. Common modes: profile position 1, profile velocity 3, profile torque 4, homing 6, cyclic synchronous position 8, cyclic synchronous velocity 9.

| State | Statusword (mask) | To go forward send controlword |
|---|---|---|
| Not ready to switch on | 0x4F -> 0x00 | wait (drive self-test) |
| Switch on disabled | 0x4F -> 0x40 | Shutdown 0x06 |
| Ready to switch on | 0x6F -> 0x21 | Switch on 0x07 |
| Switched on | 0x6F -> 0x23 | Enable operation 0x0F |
| Operation enabled | 0x6F -> 0x27 | (run; bits 4-6, 8 are mode-specific) |
| Quick stop active | 0x6F -> 0x07 | Disable voltage then Shutdown |
| Fault reaction active | 0x4F -> 0x0F | wait |
| Fault | 0x4F -> 0x08 | Fault reset: rising edge on bit 7 (0x80), then 0x06 |

Expert details:
- Fault reset acts on the rising edge of bit 7: write 0x00 or 0x06 first, then 0x80 for at least one cycle, then 0x06. Holding 0x80 forever resets once and then does nothing.
- Always mask the statusword before comparing (`sw AND 16#6F`); comparing the raw word fails because warning, target-reached and manufacturer bits change.
- Set mode (0x6060) and confirm it in 0x6061 before enabling; in CSP send the current actual position as the first target, or the axis jumps.
- In CSP/CSV the PLC closes the trajectory: send a new target every cycle at the EtherCAT distributed-clock rate (typically 1-4 ms) with jitter far below the cycle; a missed cycle shows as following error.
- Following error window and timeout (0x6065/0x6066 in CiA 402) are your last software guard against a jammed axis: set them from the mechanics, never leave them at maximum.
- Homing before any absolute move; store "homed" as state that is cleared on power loss unless the encoder is absolute multi-turn.

```iecst
sw := Statusword AND 16#006F;
IF (Statusword AND 16#004F) = 16#0008 THEN          (* Fault *)
    Controlword := SEL(resetPulse, 16#0006, 16#0080);
ELSIF (Statusword AND 16#004F) = 16#0040 THEN       (* Switch on disabled *)
    Controlword := 16#0006;
ELSIF sw = 16#0021 THEN Controlword := 16#0007;     (* Ready to switch on *)
ELSIF sw = 16#0023 AND EnableReq THEN Controlword := 16#000F;
ELSIF sw = 16#0027 AND NOT EnableReq THEN Controlword := 16#0007;
END_IF
```
`resetPulse` comes from an `R_TRIG` on the operator's reset button so bit 7 rises once per request. On Linux masters see domain `embedded-linux` for RT kernels and `robotics-ros` for `ros2_control` EtherCAT drivers.

## CANopen (CiA 301) in a machine: what the drive expects from the master
The CiA 402 objects above ride on CANopen (or on EtherCAT as CoE, same object dictionary). Vehicle CAN and J1939 belong to domain `automotive-can`.

| Service | CAN-ID (node-ID 1-127) | Notes |
|---|---|---|
| NMT command | 0x000 | 2 bytes: command, node (0 = all). 0x01 start, 0x02 stop, 0x80 pre-operational, 0x81 reset node, 0x82 reset communication |
| SYNC / EMCY | 0x080 / 0x080 + node | EMCY carries an error code; error register 0x1001, history 0x1003 |
| TPDO1-4 (drive -> master) | 0x180 / 0x280 / 0x380 / 0x480 + node | params 0x1800-0x1803, mapping 0x1A00-0x1A03 |
| RPDO1-4 (master -> drive) | 0x200 / 0x300 / 0x400 / 0x500 + node | params 0x1400-0x1403, mapping 0x1600-0x1603 |
| SDO server -> client / client -> server | 0x580 + node / 0x600 + node | configuration, confirmed, one object at a time |
| Heartbeat / boot-up | 0x700 + node | state byte: 0x00 boot-up, 0x04 stopped, 0x05 operational, 0x7F pre-operational |

- A node boots into **pre-operational**: SDO works, PDOs do not. A drive that answers SDO reads but never sends TPDOs or accepts RPDOs was never sent NMT start (0x01): the most common "dead drive" call.
- Configure PDO mapping only in pre-operational, in order: disable the PDO (set bit 31 of its COB-ID in 0x14xx/0x18xx sub 1), set mapping count 0, write entries, write the count, re-enable. Classic CAN PDOs carry at most 8 bytes; a mapping that exceeds it is refused.
- Heartbeat over node guarding: producer time 0x1017 in ms on every node, consumer 0x1016 on the master with about twice the producer time; react to a missing heartbeat like a comm loss (drive side too: set its own reaction).
- Send controlword + target in one RPDO after a SYNC and read statusword + actual position in one TPDO, so state and value are coherent; never poll the statusword by SDO in the control loop.
- CiA 301 bit rates include 1000/800/500/250/125/50 kbit/s; bus length falls as rate rises (rule of thumb: about 25 m at 1 Mbit/s, about 500 m at 125 kbit/s). Terminate both ends with 120 ohm; check 60 ohm between CAN_H and CAN_L with power off.
- Python (`canopen` 2.4.x on `python-can` 4.7) is fine for commissioning and test benches; closed-loop CSP needs a real-time master (PLC, EtherCAT master on an RT kernel).

## PLCopen motion blocks (MC_*): the behaviour rules people get wrong
- `Execute` blocks (MC_MoveAbsolute, MC_Home, MC_Reset) read their inputs on the **rising edge** only; changing `Position` while `Execute` stays TRUE does nothing. To retarget, use a new edge (or a second instance with `BufferMode` Aborting).
- `Done`, `Error`, `CommandAborted` are mutually exclusive. If `Execute` falls before the move ends, the move still completes and the result output is TRUE for **one cycle only**: latch it or you miss it.
- A new rising edge is accepted only when `Busy` is FALSE; `CommandAborted` on the first block is normal when a second block takes the axis.
- Block errors clear when `Execute` falls; axis errors need `MC_Reset`. `Enable` blocks (MC_Power, MC_ReadActualPosition) act while TRUE and report `Valid`/`Status`.
- One instance per command per axis, called every scan, never inside a conditional branch (same rule as timers).

## PackML: one state model for every machine
ISA-TR88.00.02 (PackML) gives 17 states: Stopped, Starting, Idle, Suspending, Suspended, Unsuspending, Execute, Stopping, Aborting, Aborted, Clearing, Holding, Held, Unholding, Completing, Complete, Resetting. Acting states (ending in -ing) finish by themselves; wait states (Idle, Execute, Held, Suspended, Complete, Stopped, Aborted) need a command or event. Modes: Production, Maintenance, Manual, plus user modes, each enabling a subset of states.
- Use it even on a single machine: SCADA, OEE and line integration then read one `State`/`Mode`/`StopReason` instead of per-machine bits.
- Held = internal problem the machine waits on (operator, material jam); Suspended = external starvation/blockage (upstream empty, downstream full). This split is what makes OEE losses attributable.
- Abort is driven by the E-stop/safety chain (reflecting it, not implementing it); Stop is a controlled stop.
- PackTags: `Command.*`, `Status.*`, `Admin.*` (counts, stop reasons, warnings); publish `Admin.ProdProcessedCount`, `ProdDefectiveCount` and `StopReason` for OEE.

## OEE that operators believe
OEE = Availability x Performance x Quality, with:
- Availability = run time / planned production time (planned stops such as breaks or no orders are excluded from the base, not counted as losses).
- Performance = (ideal cycle time x total count) / run time. Ideal cycle time is the nameplate or validated best rate, never the average; performance above 100 % means the ideal is wrong.
- Quality = good count / total count, counted at the first pass (reworked parts are not good).
- Count at the machine, timestamp in UTC at the source, compute per shift and per order; short stops under a threshold (e.g. 2-5 min) go to performance loss, longer ones need a reason code from a short, owned list (10-20 codes, not 200).
- Common lies: counting from the HMI's increments (lost on restart) instead of a PLC counter delta with rollover handling; mixing planned downtime into availability; one global ideal rate for every product.

## Plant data: ISA-95 hierarchy and a Unified Namespace
- Name data by where it lives in the plant, ISA-95 style: `enterprise/site/area/line/cell/asset/metric` (for example `acme/oran/packing/line2/filler/state`). Keep names stable; the tag in the PLC can change, the published path should not.
- UNS = one MQTT broker hierarchy (or a few, bridged) where every system publishes its current state and others subscribe; the PLC and SCADA stay authoritative, the UNS is a distribution layer. Writes back to the plant go through the PLC's validated command interface (see MODULE Rules 2 and 9), never by setting a UNS value.
- Sparkplug B vs plain MQTT + JSON: Sparkplug gives state (birth/death), typed metrics and rebirth; plain JSON is easier for IT consumers. A common split: Sparkplug from edge to the SCADA/host, republished as readable JSON per ISA-95 path for IT.
- Every value carries value, unit, source timestamp and quality. Map OPC UA StatusCode classes (Good, Uncertain, Bad) to the quality field; a stale or Bad value must never look like a valid zero on a dashboard.
- Store-and-forward at the edge (disk buffer sized for the longest expected outage, e.g. 24-72 h) with original timestamps; the historian must accept late data in order of source time.
- Historian: record on change with deadband (e.g. 0.5 % of span for analogs), always record state and counter changes, keep raw data for the regulatory period, downsample only for dashboards.
- MES/ERP boundary (ISA-95 Level 3/4): orders, recipes and material consumption cross it as transactions with acknowledgement and idempotent ids, not as tags; a re-sent order must not start a second batch.

## Symptom -> first three checks
| Symptom | Checks |
|---|---|
| Drive ignores enable | statusword masked state; mode set and confirmed in 0x6061; STO input energised |
| CANopen drive answers SDO but no PDOs | NMT start sent (heartbeat byte 0x05?); PDO COB-ID bit 31 still set; mapping count written last |
| MC_Move "did nothing" | `Execute` already TRUE (no new edge); `Busy` of a previous command; axis not powered (MC_Power `Status`) |
| Fault reset does nothing | bit 7 edge (was it already 1?); fault still present (read error code 0x603F); STO/DC bus |
| Axis jumps on enable in CSP | first target not equal to actual position; wrong mode; units/scaling factor |
| Conveyor restarted alone after network blip | drive comm-loss reaction; cached run command in gateway; restart without operator reset |
| OEE above 100 % or swinging | ideal cycle time; counter rollover/reset; planned stops counted as losses |
| Dashboard shows 0 during an outage | quality flag dropped in the pipeline; no store-and-forward; stale data shown as value |

## Sources
- https://webhelp.kollmorgen.com/akd2g/english/Content/AKD2G%20CANopen/Device%20Control.htm
- https://media.hms-networks.com/image/upload/v1701953901/Documents/Whitepapers/Ixxat_CANopen-Protocol-Whitepaper_EN.pdf
- https://infosys.beckhoff.com/content/1033/bx5100/2519205899.html
- https://infosys.beckhoff.com/content/1033/tcplclibmc2/458355339.html
- https://www.pilz.com/en-ES/support/lexicon/articles/200448
- https://download.sew-eurodrive.com/download/html/31967477/en-EN/37572773003.html
