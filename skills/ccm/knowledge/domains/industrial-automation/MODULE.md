# Industrial automation (PLC, fieldbus, SCADA, OT security)

> Load when: PLC or plant-floor software: IEC 61131-3 Structured Text (`*.st`, `*.scl`, `*.TcPOU`, PLCopen XML), CODESYS/TIA Portal/TwinCAT/OpenPLC projects, Modbus RTU/TCP (`pymodbus`, `modbus-serial`, `libmodbus`), CANopen/EtherCAT drives (CiA 301/402, `canopen`), PLCopen `MC_*` motion, OPC UA (`asyncua`, `node-opcua`, `open62541`), MQTT Sparkplug B (`spBv1.0`), Node-RED `flows.json`/`settings.js`, SCADA/HMI tags, historians, interlocks, IEC 62443 zones. Skip when: consumer IoT with no plant (`../embedded-iot/MODULE.md`), home Modbus/MQTT in Home Assistant (`../home-automation/MODULE.md`), robot software (`../robotics-ros/MODULE.md`), vehicle CAN/J1939 (`../automotive-can/MODULE.md`). Pairs with: `../electronics-pcb/MODULE.md`, `../security/MODULE.md`, `../realtime-networking/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Architecture: controllers (brand, runtime, firmware), I/O, drives, HMI/SCADA, gateways, broker, historian; draw it on Purdue levels with every connection and its protocol.
2. Safety functions: list E-stops, guards, light curtains, overtravel, pressure/temperature trips; for each, where it is implemented (hardwired relay, safety PLC, standard PLC, software). Anything safety-related in standard code or a gateway is the first finding.
3. Tag/register map: address, function code, data type, word order, scaling, units, read/write, owner. No map = no review.
4. Writers: which clients can write setpoints, coils or modes, from which network, with which authentication.
5. Code source of truth: exported text (ST/PLCopen XML/SCL) in git, or only in the controller? Compare online vs offline before editing.
6. Comms health: polling rates, timeouts, retries, heartbeats, what each side (PLC, drive, gateway) does when the link drops.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Language | ST for logic, math, state machines; LD for simple interlocks electricians maintain; SFC for long sequences | FBD for continuous process loops (PID blocks) |
| Program shape | Fixed-scan cyclic task; one `CASE` state machine per unit; outputs written once at the end of the scan | event tasks only for fast I/O |
| Standard | IEC 61131-3 ed. 4 (2025-05: UTF-8 `UCHAR`/`USTRING`, Instruction List removed; Annex B lists changes) | vendor dialects (SCL, TwinCAT OOP) when the plant uses them |
| Field devices | Modbus RTU over RS-485: one master, daisy chain, terminator at both ends only, bias 450-650 ohm once at the master | Modbus TCP, Profinet/EtherNet/IP, EtherCAT when the PLC brand standardises on it |
| Plant data to IT | OPC UA `SignAndEncrypt` (Aes128_Sha256_RsaOaep, Basic256Sha256, Aes256_Sha256_RsaPss or ECC_nistP256_AesGcm) and user authentication | MQTT Sparkplug B 3.0 for many sites/devices into one SCADA/historian |
| Gateway | Python (`pymodbus` 3.16.3, Python 3.10+; `asyncua` 2.2, Python 3.11+) or Node-RED 5.0.x with `adminAuth` and HTTPS | vendor IoT gateway when supported |
| Broker | MQTT over TLS (8883), per-client credentials and topic ACLs, no anonymous | — |
| Non-critical control on cheap hardware | OpenPLC or CODESYS runtime on an SBC | never for safety functions |
| Security frame | IEC 62443 zones and conduits, target security level per zone | — |

## Rules
1. Implement safety functions (E-stop, guard interlocks, overtravel, pressure trips) in hardwired circuits or safety-rated controllers designed to IEC 61508/62061/ISO 13849, never only in standard PLC code, HMI, Node-RED, Python or over Modbus/MQTT, because a crash, scan overrun or network loss must not remove protection. E-stop is stop category 0 or 1 (IEC 60204-1): STO = category 0 (motor coasts; hanging axes fall without a brake), SS1 = category 1 (ramp, then STO).
2. Check permissives and interlocks inside the PLC; an HMI, SCADA or gateway only requests, because any client on the network can write.
3. Write each physical output in exactly one place per scan, because two writers mean the last rung silently wins.
4. Call timer and edge FB instances (`TON`, `TOF`, `R_TRIG`) unconditionally every scan with `IN` set from the condition, because a timer called inside an `IF` never sees its input fall and never resets.
5. Make outputs fail safe: de-energise on fault, on comm loss (heartbeat with timeout) and on controller stop; motors need an explicit restart after a trip.
6. Document Modbus addresses as function code + 0-based PDU address, because "40001" is a 1-based notation for holding register 0 and off-by-one reads look plausible.
7. Define and test word order for every 32/64-bit value with a known pattern (write 123.456, read it back), because devices disagree and a swapped float still looks like a number.
8. Scale raw values in one place with range checks and wire-break detection (NAMUR NE43: 3.8-20.5 mA is measurement, <= 3.6 or >= 21.0 mA is a failure signal), because a broken wire reads as zero flow, not as an error.
9. Validate every remote write in the PLC (range, mode, rate of change) and log who wrote what, because IT-side bugs become physical motion.
10. Poll only what is needed, group contiguous registers (FC03: 125 max), one master per RS-485 bus, device ids 1-247 (0 = broadcast, no reply), because polling storms cause timeouts that look like device faults.
11. Never expose OPC UA `SecurityPolicy None` or anonymous login in production; manage certificate trust lists explicitly, because `asyncua` servers enable `NoSecurity` and accept all client certificates unless configured.
12. Sparkplug: register NDEATH as the MQTT Will with `bdSeq`, use clean session, keep `seq` 0-255 per edge node, honour `Node Control/Rebirth`, report by exception, because the host relies on these to mark data stale.
13. Keep controllers off the Internet; remote access through a VPN/jump host in a DMZ with MFA and per-session approval, because Modbus and most PLC protocols have no authentication.
14. Version control exported PLC code and HMI projects; record online changes and compare online vs offline before download, because the controller is often newer than any file.
15. Timestamp at the source in UTC with NTP-synced clocks, because historians and alarms are useless with drifting local times.

**Expert moves.** (a) STO wired or over a safety protocol (PROFIsafe, CIP Safety, FSoE); the drive's own comm-loss reaction set and tested by pulling the cable. (b) CiA 402: mask the statusword (0x6F, or 0x4F for fault/disabled), pulse bit 7 for fault reset, seed CSP with actual position; on CANopen send NMT start 0x01 (pre-operational nodes answer SDO but exchange no PDOs). (c) PLCopen `MC_*` read inputs on the `Execute` rising edge and show `Done` for one cycle if `Execute` already fell: latch results. (d) PackML state + stop reason as each machine's interface; Held (internal) vs Suspended (starved/blocked) keeps losses attributable. (e) OEE from PLC counter deltas with rollover handling, ideal cycle time per product, planned stops outside the base. (f) Publish ISA-95 paths with value, unit, source timestamp and quality; the UNS distributes, the PLC decides. (g) Group Modbus reads; at 19200 baud (11 bits/byte) a 125-register read is ~150 ms on the wire. (h) Edge store-and-forward (24-72 h) with source timestamps.

## Patterns
**ST state machine with timers called every scan.**
```iecst
tFill(IN := (state = FILLING), PT := T#30S);       (* called every scan *)
rStart(CLK := StartPB);
CASE state OF
  IDLE:    IF rStart.Q AND Permissive THEN state := FILLING; END_IF
  FILLING: IF LevelHigh THEN state := DONE;
           ELSIF tFill.Q THEN state := FAULT; END_IF
  DONE, FAULT: IF ResetPB THEN state := IDLE; END_IF
END_CASE
FillValve := (state = FILLING) AND Permissive AND NOT EStopActive;  (* single write *)
```

**Modbus TCP read with pymodbus 3.16 (`device_id`, typed conversion).**
```python
from pymodbus.client import AsyncModbusTcpClient
async def read_flow(host: str) -> float:
    async with AsyncModbusTcpClient(host, port=502, timeout=2, retries=2) as c:
        rr = await c.read_holding_registers(address=100, count=2, device_id=1)  # doc: 40101-40102
        if rr.isError():
            raise IOError(rr)
        return c.convert_from_registers(rr.registers, data_type=c.DATATYPE.FLOAT32, word_order="big")
```
Since 3.10, `slave=` became `device_id=` and the payload builder/decoder classes were removed in favour of `convert_to/from_registers`.

**OPC UA server with no unencrypted endpoint (asyncua).**
```python
server = Server()
await server.init()
server.set_security_policy([ua.SecurityPolicyType.Basic256Sha256_SignAndEncrypt,
                            ua.SecurityPolicyType.Aes256Sha256RsaPss_SignAndEncrypt])
server.set_identity_tokens([ua.UserNameIdentityToken])   # no anonymous
await server.load_certificate("server_cert.der"); await server.load_private_key("server_key.pem")
```
Client: `await client.set_security_string("Basic256Sha256,SignAndEncrypt,client_cert.der,client_key.pem")`.

**Sparkplug B topics.** `spBv1.0/<group>/NBIRTH|NDATA|NDEATH|NCMD/<edge_node>`, `spBv1.0/<group>/DBIRTH|DDATA|DDEATH|DCMD/<edge_node>/<device>`; host state on `spBv1.0/STATE/<host_id>` (retained, QoS 1, JSON `{"online": true, "timestamp": ...}`). Details in `fieldbus-protocols.md`.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Value off by a constant register or reads a neighbour | 1-based "4xxxx" number used as 0-based address | Address = number - 40001 for holding registers; document FC + PDU address |
| Float reads as 1.2e-38 or huge | Word order swapped | Set word order per device; test with a known value |
| Timer never fires a second time | Timer FB called inside an `IF` | Call every scan with `IN := condition` |
| Output flickers or ignores a command | Output written in two places | One assignment per output; collect requests first |
| RS-485 timeouts and CRC errors | Missing termination/bias, star wiring, two masters, wrong parity | Daisy chain, 120 ohm both ends, one bias, check 8E1 vs 8N1/8N2 |
| Gateway hammers PLC, HMI slow | Every tag at 100 ms, one register per request | Group reads, slower rates for slow values, report by exception |
| Historian flat line after cable break | No wire-break detection | NE43 range check, quality flag, alarm |
| Sparkplug host marks node offline/stale randomly | Will not set, `bdSeq` mismatch, clean session false, two clients same id | NDEATH as Will with matching `bdSeq`; unique client ids |
| OPC UA client fails with `BadSecurityChecksFailed` | Certificate not in trust list or clock skew | Trust the cert explicitly; NTP |
| Node-RED edited by anyone on the LAN | Default editor has no auth | `adminAuth` (bcrypt), HTTPS, management network only |
| Plant stops after PLC download | Online changes lost, offline copy stale | Upload/compare first |
| Machine moves after comm restored | Latched command resumes | Commands time out; restart needs operator action |
| Servo never enables / fault reset ignored | Raw statusword compare; bit 7 held high | Mask statusword; rising edge on bit 7 (`drives-motion-plant-data.md`) |
| CANopen drive answers SDO, sends no PDO | Node left pre-operational; PDO COB-ID bit 31 set | NMT start 0x01; remap in pre-op, re-enable PDO |

## Security
- IEC 62443 frame: zones (cell, area, DMZ) and conduits; target security level per zone from a risk assessment (3-2); controls from system (3-3) and component (4-2) requirements (`ot-security-62443.md`).
- No direct IT-to-PLC path: DMZ with a historian/broker replica; firewall rules per conduit allowing only the needed protocol and direction.
- Modbus/TCP has no authentication: keep it inside a cell zone, or use Modbus/TCP Security (TLS, port 802) where devices support it; never port-forward 502.
- OPC UA: avoid `Basic128Rsa15` and `Basic256` (deprecated, known attacks); certificates with expiry plans; role-based write permissions.
- MQTT: TLS, unique credentials per edge node, ACLs so an edge node publishes only its own `spBv1.0/<group>/+/<edge_node>/#` topics.
- Node-RED: `adminAuth`, `httpNodeAuth` for dashboards and HTTP endpoints, HTTPS, `credentialSecret` set, no function nodes running unreviewed code from the network.
- Offline backups of controller programs survive ransomware on the engineering PC.
- EU Cyber Resilience Act (reporting from 2026-09-11, main obligations 2027-12-11): applies when you sell gateways or controllers in the EU, not to an in-house plant script.
- EU Machinery Regulation 2023/1230 applies from 2027-01-20 (replaces 2006/42/EC): builders must show remote access, updates and connected devices cannot corrupt safety functions; safety software is a safety component.

## Performance
- Scan time budget: measure max and average cycle time on the controller; keep heavy loops (array processing, string building) out of the fast task or split them across scans.
- Report by exception with deadbands (Sparkplug, OPC UA subscriptions with `SamplingInterval` and deadband filters) instead of cyclic full dumps.

## Verify
| Check | Command / tool | Verdict |
|---|---|---|
| PLC logic | vendor simulator (PLCSIM, CODESYS simulation, TwinCAT usermode) with test cases per state and interlock | PASS/FAIL |
| ST unit tests | CODESYS Test Manager, TcUnit, or a Python model of the state machine | PASS/FAIL |
| Modbus map | `pymodbus` client against a simulator/server with known values per register; word-order test | PASS/FAIL |
| OPC UA endpoints | list endpoints with an OPC UA client (UaExpert, `asyncua` `uals`/`uaclient` tools) | no `None` policy, no anonymous |
| MQTT/Sparkplug | subscribe to `spBv1.0/#` with a test client; kill the edge process -> NDEATH received | PASS/FAIL |
| Node-RED | open the editor from another host without credentials | must be refused |
| Network | port scan from the IT zone toward controllers (authorised test only) | nothing reachable but the conduits |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain industrial-automation` | leads to review |
Never test against a running plant without the operator's written approval; simulate first. Say what ran on a simulator and what on hardware.

## Review checklist
- [ ] Safety functions hardwired or safety-rated; stop category chosen per hazard; none depend on standard code or the network.
- [ ] Interlocks in the PLC; each output written once; timers/edges/MC_* called every scan.
- [ ] Comm loss -> safe state in PLC and drive; commands time out; restart needs an operator.
- [ ] Register map: FC, 0-based address, type, word order, scaling, units; raw values range-checked.
- [ ] OPC UA current policies only, no anonymous; Sparkplug Will/`bdSeq`/clean session/rebirth; Node-RED `adminAuth`.
- [ ] No PLC reachable from IT or Internet; PLC code in git, online/offline compared before download.

## Go deeper
- `plc-structured-text.md`: open for IEC 61131-3 ST patterns, scan-cycle traps, data types, retain, FB design, PID blocks, PLCopen practices, testing PLC code.
- `fieldbus-protocols.md`: open for Modbus RTU/TCP details and wiring, OPC UA modelling and security, MQTT Sparkplug B 3.0 rules, Node-RED gateways.
- `drives-motion-plant-data.md`: open for VFD/servo control, STO/SS1, CiA 402 state machine, CANopen NMT/PDO/SDO/heartbeat, PLCopen `MC_*` rules, PackML, OEE, ISA-95/UNS, historian and MES boundaries.
- `ot-security-62443.md`: open for IEC 62443 zones, conduits, security levels, remote access, hardening checklists, incident basics for small plants.

## Sources
- https://webstore.iec.ch/en/publication/68533
- https://sparkplug.eclipse.org/specification/
- https://open62541.org/doc/master/_sources/security/policies.rst.txt
- https://raw.githubusercontent.com/pymodbus-dev/pymodbus/dev/API_changes.rst
- https://nodered.org/docs/user-guide/runtime/securing-node-red
- https://www.pilz.com/en-ES/support/lexicon/articles/200448
- https://www.modbus.org/docs/MB-TCP-Security-v36_2021-07-30.pdf
- https://digital-strategy.ec.europa.eu/en/policies/cyber-resilience-act
