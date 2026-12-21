# Automotive and CAN bus

> Load when: code or files for CAN networks and vehicle diagnostics: `python-can`, `cantools`, `can-isotp`/`isotp`, `udsoncan`, SocketCAN (`can0`, `vcan0`, `candump`, `cansend`, `ip link ... type can`), `*.dbc`/`*.kcd`/`*.arxml`/`*.sym`, OBD-II PIDs and DTCs, UDS (ISO 14229) services, ISO-TP, J1939 (trucks, tractors, gensets), CAN FD, ELM327 adapters, CAN loggers and gateways. Skip when: CANopen/industrial fieldbus in a plant (`../industrial-automation/MODULE.md`), drone DroneCAN (`../drones-uav/MODULE.md`), MCU driver internals (`../embedded-iot/MODULE.md`). Pairs with: `../embedded-iot/MODULE.md`, `../networking-protocols/MODULE.md`, `../security/MODULE.md`, `../testing/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Where it runs: bench (ECU on a desk with a bench supply), parked vehicle, or a moving vehicle. Moving vehicle = read-only passive logging only; never transmit.
2. Adapter and driver: SocketCAN device (`ip -details -statistics link show can0`), USB adapter type (gs_usb/candleLight, PCAN, Kvaser, SLCAN serial, ELM327 which is AT-command OBD only), CAN FD capable?
3. Bus facts: bitrate (and data bitrate for FD), 11-bit or 29-bit ids, termination, which bus (powertrain, body, diagnostic-only behind a gateway). Modern cars expose only the diagnostic gateway on the OBD port.
4. Protocol stack in use: raw signals (DBC), OBD-II (SAE J1979 over ISO 15765-4), UDS over ISO-TP, J1939 (29-bit, PGNs), CANopen.
5. Library versions: `pip show python-can cantools can-isotp udsoncan`. Current (PyPI, 2026-12-21): python-can 4.7.0 and cantools 46.0.0 (both Python 3.11+), udsoncan 1.26.1, can-isotp 2.0.7. python-can's `bustype=` alias is deprecated since 4.2 and goes in 5.0; 4.7 made `Notifier.listeners` a set (`add_listener()`).
6. The DBC source and its version: OEM file, reverse-engineered community file (opendbc), or your own. Units, scaling and byte order are only as right as the DBC.
7. What the user wants to change on the vehicle, if anything. Default answer: nothing; reading is enough for most tasks.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Host stack | Linux SocketCAN + `can-utils` + python-can (`interface='socketcan'`) | Vendor drivers (PCAN, Kvaser, Vector) through python-can's other interfaces on Windows |
| Signal decoding | `cantools` with a version-controlled DBC | ARXML when the OEM provides it; KCD/SYM when that is the source |
| Transport | Kernel ISO-TP (`CAN_ISOTP` sockets) via `can-isotp`/`isotp` | Userspace `isotp` stack on non-Linux |
| Diagnostics | `udsoncan` over ISO-TP for UDS; plain ISO-TP requests for OBD-II mode 01/03/09 | ELM327 only for quick OBD reads, never for UDS sessions or logging at full bus rate |
| Development bus | `vcan0` + recorded logs replayed with `canplayer` | Real bus only for final validation |
| Logging | `candump -l -t A can0` (ASCII with timestamps) or python-can `.blf`/`.asc`/`.log` writers | MF4 for tool exchange |
| Bus-off recovery | `restart-ms 100` on the interface + app-level error frame handling | Manual restart when you must analyse the bus-off |
| Sample point | 87.5% typical for automotive classical CAN | Match the network's specified bit timing exactly |

## Rules
1. Never transmit on a vehicle bus while the vehicle moves or on public roads; development transmits on a bench or on `vcan`, and the real-vehicle default is listen-only: SocketCAN `ip link ... listen-only on`; python-can 4.7 `can.Bus(..., listen_only=True)` on PCAN, Kvaser, Vector, slcan, CANtact, NI-XNET, Systec, seeed and virtual (SocketCAN raises `CanInterfaceNotImplementedError`), after which `send()` raises `CanOperationError`.
2. Read-only by default: OBD mode 01/02/03/09 and UDS `0x22` ReadDataByIdentifier / `0x19` ReadDTCInformation. Anything that writes, resets or clears waits for the owner's explicit yes for that exact action.
3. Clearing DTCs (OBD mode 04, UDS `0x14`) also clears freeze frames and readiness monitors; ask first and record the codes before clearing.
4. Flashing, routine control (`0x31`), writing identifiers (`0x2E`), `0x28` CommunicationControl and `0x85` ControlDTCSetting only on a stationary vehicle with ignition state known, a battery maintainer connected, and a recovery plan; never on a customer car as an experiment.
5. Refuse help with odometer rollback, immobilizer or security-access bypass on vehicles the user does not own, emissions defeat devices, airbag/ABS tampering or anything that makes a road vehicle unsafe or illegal.
6. Set the id type explicitly: python-can `Message(is_extended_id=...)` defaults to extended (29-bit, `is_extended_id=True`), so OBD's 11-bit `0x7DF` silently goes out as a 29-bit frame unless you pass `False`.
7. Terminate the bus correctly (120 Ω at each end, ~60 Ω measured between CAN_H and CAN_L with power off); never add a third terminator on a car's diagnostic port.
8. Every receive has a timeout and every request has a deadline (UDS server defaults: P2 50 ms, P2* 5000 ms after NRC `0x78` responsePending, S3 5000 ms; client TesterPresent every 2000 ms); a silent bus is normal when the ignition is off.
9. Decode with the DBC, never with hand-typed bit math scattered in code; keep scale/offset/byte order in one place and unit-test against recorded frames.
10. Handle unknown ids and multiplexers: a busy bus carries frames your DBC does not describe; skip them instead of crashing.
11. Separate sessions cleanly: UDS non-default sessions time out without TesterPresent (`0x3E` with suppress-positive-response); end by returning to the default session.
12. Never claim something worked on a car from the sandbox; vcan tests and log replays are the ceiling here, real-bus steps are `NOT_RUN(unavailable)`.

**Expert moves.**
- Start every investigation with a passive capture: `candump -tA -l can0` while doing one action (press the brake once). Diff against an idle capture to find the frame; `cansniffer -c can0` shows changing bytes live.
- Load and error budget: measure bus load (`canbusload can0@500000`, or python-can 4.7 `can.BusLoadListener` on a sliding window); above ~60-70% sustained, latency and arbitration losses grow; your transmitter must not push it there.
- Error counters tell the story: `ip -details -statistics link show can0` (TEC/REC, error-warning/passive, bus-off count). Rising errors on connect = wrong bitrate or termination, not software.
- OBD-II: send to functional `0x7DF`, read every reply in `0x7E8-0x7EF` (several ECUs answer); then talk physically to the one that matters (`0x7E0` -> `0x7E8`). Pad frames to 8 bytes.
- J1939: decode the 29-bit id as priority | PGN | source address; transport protocol (BAM/RTS-CTS) for >8 bytes; respect address claiming before transmitting anything. Kernel `CAN_J1939` sockets do TP (to 1785 bytes) and ETP for you, but broadcast is off until `SO_BROADCAST`.
- Timestamps: hardware timestamps from the adapter when correlating with other sensors; software timestamps drift under load.
- Keep raw logs forever and derived signals reproducible: decoding improves, raw frames do not come back.

## Patterns
**Read OBD-II engine speed over SocketCAN (python-can 4.x).**
```python
import can
with can.Bus(interface='socketcan', channel='can0', receive_own_messages=False,
             can_filters=[{'can_id': 0x7E8, 'can_mask': 0x7F8, 'extended': False}]) as bus:
    req = can.Message(arbitration_id=0x7DF, is_extended_id=False,
                      data=[0x02, 0x01, 0x0C, 0xCC, 0xCC, 0xCC, 0xCC, 0xCC])  # len 2, mode 01, PID 0C, padded
    bus.send(req, timeout=0.2)
    while (msg := bus.recv(timeout=1.0)) is not None:
        d = msg.data
        if d[1] == 0x41 and d[2] == 0x0C:                  # mode + 0x40
            print(msg.arbitration_id, (256 * d[3] + d[4]) / 4, 'rpm')
```
**Decode a log with cantools (unknown ids skipped).**
```python
import cantools, can
db = cantools.database.load_file('vehicle.dbc')
known = {m.frame_id for m in db.messages}
for msg in can.LogReader('drive.asc'):
    if msg.arbitration_id not in known: continue
    sig = db.decode_message(msg.arbitration_id, msg.data, decode_choices=False, allow_truncated=True)
```
**UDS read VIN (0xF190) with udsoncan over kernel ISO-TP.**
```python
import isotp, udsoncan, udsoncan.configs
from udsoncan.connections import IsoTPSocketConnection
from udsoncan.client import Client
cfg = dict(udsoncan.configs.default_client_config)            # request 5 s, p2 1 s, p2* 5 s
cfg['data_identifiers'] = {0xF190: udsoncan.AsciiCodec(17)}
conn = IsoTPSocketConnection('can0', isotp.Address(isotp.AddressingMode.Normal_11bits, txid=0x7E0, rxid=0x7E8))
with Client(conn, config=cfg) as client:
    vin = client.read_data_by_identifier(0xF190).service_data.values[0xF190]
```
**Bring up interfaces.**
```bash
sudo ip link set can0 type can bitrate 500000 restart-ms 100 listen-only on && sudo ip link set can0 up
# listen-only cannot send or ACK: switch it off only for an approved diagnostic session on a parked vehicle
sudo ip link set can0 type can bitrate 500000 dbitrate 2000000 fd on    # CAN FD (adapter must support it)
sudo ip link add dev vcan0 type vcan && sudo ip link set vcan0 up         # virtual bus for tests
canplayer -I drive.log vcan0=can0                                          # replay a capture onto vcan0
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| No replies to OBD requests | Frame sent as 29-bit (python-can default) or wrong bitrate | `is_extended_id=False`; confirm 500k/250k; check error counters |
| Some ECUs ignore requests | DLC < 8 (no padding) | Pad to 8 bytes (0xCC or 0x55/0xAA per OEM) |
| Interface goes `BUS-OFF` and stays down | Bitrate/termination wrong, or transmitting alone without ACK | Fix bitrate/termination; `restart-ms`; a lone node gets no ACK and escalates errors |
| Rising RX errors only when adapter connected | Extra termination or bad wiring | Remove extra terminator; twisted pair; check ground |
| `KeyError`/crash while decoding a capture | Unknown frame id or multiplexer value | Filter by known ids, `allow_unknown_mux` (cantools 45.3+) or try/except |
| Signals wrong by factor/offset or garbage | Byte order (Intel vs Motorola), sign, scale in DBC | Validate DBC against known physical values; unit tests on recorded frames |
| UDS request times out after NRC 0x78 | Client gave up at P2 instead of extending to P2* | Honour responsePending; longer timeout for that request |
| Extended session drops after a few seconds | No TesterPresent | Periodic `0x3E 0x80` |
| `securityAccessDenied` (NRC 0x33), lockouts | Wrong key or too many attempts; delay timer | Stop; wait for the ECU's delay; only authorised key algorithms |
| Multi-frame replies truncated (VIN shows one frame, `10 14 49 02 ...`) | No ISO-TP flow control sent (raw socket reading) | ISO-TP (kernel or library) that sends FC `30 00 00` to the ECU's physical id |
| `listen_only=True` raises on `socketcan` | python-can 4.7 has no listen-only switch for SocketCAN | `ip link set can0 type can ... listen-only on` |
| ELM327 drops frames / `BUFFER FULL` | Adapter cannot keep up with bus rate | Proper SocketCAN adapter for logging |
| Readiness monitors "not ready" after repair | DTCs cleared | Drive cycle needed; record codes before clearing next time |

## Security
General: `../security/MODULE.md`.
- CAN has no authentication: any node can spoof any id. Telematics units, OBD dongles with Wi-Fi/Bluetooth, and your own gateways are attack paths; never expose a CAN interface over a network without authentication and an allow-list of frames.
- OBD dongles left plugged in: treat as an always-on remote access device; prefer removable, read-only loggers.
- UDS SecurityAccess seeds/keys and OEM algorithms are confidential and often licensed; never put them in public repos.
- Gateways you build: default deny, rate limits per id, and no write path from infotainment/telematics to powertrain.
- Reference standards for product work: ISO/SAE 21434 (cybersecurity engineering) and UNECE R155/R156 (cyber and software update management) apply to vehicle makers and suppliers.

## Performance
- Use kernel filters (`can_filters`) instead of filtering in Python: a 500 kbit/s bus at high load carries several thousand frames per second.
- `can.Notifier` with listeners (writers, `BufferedReader`) for logging; avoid per-frame Python work in the receive thread.
- Prefer binary log formats (BLF, MF4) for long captures; ASC for diffs and human reading.
- Periodic transmissions: `bus.send_periodic()` (kernel broadcast manager on SocketCAN) for accurate cycle times; Python sleep loops jitter.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Unit tests on vcan | `ip link add dev vcan0 type vcan` (root) then `pytest` with python-can on `vcan0`, or python-can `interface='virtual'` without root | PASS/FAIL |
| DBC sanity | `cantools dump vehicle.dbc`; `python -m cantools decode vehicle.dbc < candump.log` | decodes, values plausible |
| Replay | `canplayer -I drive.log vcan0=can0` + your decoder; compare to expected signals | PASS/FAIL |
| Interface health | `ip -details -statistics link show can0` | ERROR-ACTIVE, no growing errors |
| UDS flow | ECU simulator on vcan (e.g. a small `udsoncan`-based server in tests) | expected responses and NRC handling |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain automotive-can` | no high findings |
| Real vehicle | owner, stationary, listen-only first | NOT_RUN(unavailable) here |

## Review checklist
- [ ] Transmit paths gated: bench/vcan by default, explicit flag + owner yes for a real vehicle, never while moving.
- [ ] Id type explicit on every frame; OBD frames padded to 8 bytes.
- [ ] Timeouts on every receive and request; NRC 0x78 extends to P2*.
- [ ] DTC clearing, writes, routines and flashing require confirmation and are logged.
- [ ] DBC versioned; decoding centralised and tested on recorded frames; unknown ids handled.
- [ ] Kernel filters and notifier-based logging; raw logs kept.
- [ ] Bus-off recovery configured; error counters monitored.
- [ ] No security-access keys or OEM secrets in the repo; no key-guessing loops (NRC 0x36/0x37 lockouts).
- [ ] Nothing that bypasses immobilizers, odometers or emissions controls.

## Go deeper
- `socketcan-dbc-tooling.md`: open for SocketCAN setup and sockets in C, can-utils recipes, CAN FD, python-can interfaces/notifiers/logging formats, cantools DBC modelling (byte order, multiplexing, CAN FD), reverse-engineering signals from captures.
- `obd-uds-isotp.md`: open for OBD-II modes, PIDs and formulas, DTC formats, ISO-TP framing and flow control, UDS services, sessions, NRCs and timing, safe diagnostic tool design.
- `j1939-heavy-vehicles.md`: open for J1939 ids, PGN/SPN decoding, address claiming, transport protocol (BAM, RTS/CTS), DM1 diagnostics, and bench safety for trucks, tractors and generators.
- Siblings: `../embedded-iot/MODULE.md` (MCU CAN controllers, ESP32 TWAI), `../industrial-automation/MODULE.md` (CANopen in plants).

## Sources
- Linux SocketCAN documentation: https://docs.kernel.org/networking/can.html
- python-can on PyPI (4.7.0, Python 3.11+, LGPL-3.0): https://pypi.org/project/python-can/
- cantools releases (46.0.0) and changelog: https://www.piwheels.org/project/cantools , https://data.safetycli.com/changelogs/cantools
- OBD-II PIDs (addressing, formulas): https://en.wikipedia.org/wiki/OBD-II_PIDs
- Unified Diagnostic Services (service ids, NRCs): https://en.wikipedia.org/wiki/Unified_Diagnostic_Services ; UDS timing (P2/P2*/S3): https://uds.readthedocs.io/en/latest/pages/knowledge_base/time_parameters.html
- python-can 4.7.0 changelog and listen-only doc: https://github.com/hardbyte/python-can/blob/v4.7.0/doc/changelog.rst ; udsoncan: https://github.com/pylessard/python-udsoncan
- Kernel J1939: https://docs.kernel.org/networking/j1939.html ; termination: https://www.ni.com/en/support/documentation/supplemental/09/can-physical-layer-and-termination-guide.html
