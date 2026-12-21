# OBD-II, ISO-TP and UDS

> Read when: building or reviewing a diagnostic tool: OBD-II PID reads, DTC reading/clearing, VIN, ISO-TP multi-frame transfers, UDS sessions, security access, routines, or ECU flashing flows (on a bench). Verified: 2026-12-21.

## 1. OBD-II over CAN (ISO 15765-4)
**Addressing (11-bit).** Functional request `0x7DF` (all emissions ECUs); responses `0x7E8-0x7EF`; physical request to one ECU `0x7E0-0x7E7`, which replies on request id + 8. Heavy vehicles and some cars use 29-bit addressing instead; probe both if nothing answers.
**Bitrate.** 500 kbit/s is most common for passenger cars; 250 kbit/s exists; detect by listening (error counters stay at zero on the right rate) before sending anything.
**Frame.** 8 bytes always. Request: `[len, mode, pid, pad...]`, e.g. `02 01 0C CC CC CC CC CC`. Response: `[len, mode+0x40, pid, data...]`.

| Mode | Purpose | Notes |
|---|---|---|
| 01 | Current data (PIDs) | PID 00/20/40... = bitmaps of supported PIDs; ask them first |
| 02 | Freeze frame data | Same PIDs at the moment a DTC set |
| 03 | Stored DTCs | 2 bytes per DTC; multi-frame when 3+ codes |
| 04 | Clear DTCs and stored values | Also resets readiness monitors and freeze frames: ask first |
| 07 | Pending DTCs | Detected in the current/last drive cycle |
| 09 | Vehicle info | PID 02 = VIN (17 ASCII chars, multi-frame) |
| 0A | Permanent DTCs | Cannot be cleared by mode 04 |

**Common PIDs (mode 01).**
| PID | Meaning | Formula |
|---|---|---|
| 05 | Coolant temperature | A - 40 °C |
| 0C | Engine speed | (256A + B) / 4 rpm |
| 0D | Vehicle speed | A km/h |
| 0F | Intake air temperature | A - 40 °C |
| 11 | Throttle position | 100A / 255 % |
| 2F | Fuel tank level | 100A / 255 % |
| 42 | Control module voltage | (256A + B) / 1000 V |

**DTC decoding.** First two bits of byte 1: `00` P (powertrain), `01` C (chassis), `10` B (body), `11` U (network); next two bits the first digit; remaining nibbles the rest: bytes `01 33` -> `P0133`.

## 2. ISO-TP (ISO 15765-2) in one page
| Frame | First nibble | Content |
|---|---|---|
| Single (SF) | 0 | length 1-7, data |
| First (FF) | 1 | 12-bit total length, first 6 data bytes |
| Consecutive (CF) | 2 | sequence number 0-F (wraps), 7 data bytes |
| Flow control (FC) | 3 | status (0 continue, 1 wait, 2 overflow), block size, STmin |
- The receiver of a First Frame must send Flow Control quickly (the sender's N_Bs wait is commonly 1000 ms; check the ECU spec); a raw-socket reader that never sends FC sees only the first frame (probe `vin-request-without-isotp`). For OBD the tester sends FC to the responding ECU's physical id (reply `0x7E8` -> FC on `0x7E0`), not to `0x7DF`.
- STmin is the minimum gap between consecutive frames (0x00-0x7F = 0-127 ms, 0xF1-0xF9 = 100-900 µs); honour it when sending.
- Kernel ISO-TP sockets (`CAN_ISOTP`) handle all of this with tx/rx ids per socket; `can-isotp` (Python) wraps them; set padding and the extended/mixed addressing mode the ECU expects.
- The classic 12-bit First Frame length caps a message at 4095 bytes; ISO 15765-2:2016 adds a 32-bit length (up to 2^32-1) and CAN FD frames up to 64 bytes. Both ends must agree on the link frame size and padding.

## 3. UDS (ISO 14229) essentials
| SID | Service | Typical use |
|---|---|---|
| 0x10 | DiagnosticSessionControl | 0x01 default, 0x02 programming, 0x03 extended |
| 0x11 | ECUReset | 0x01 hard reset: only when the user approved |
| 0x14 | ClearDiagnosticInformation | `14 FF FF FF` clears all groups: ask first |
| 0x19 | ReadDTCInformation | 0x02 by status mask, 0x04/0x06 snapshots and extended data |
| 0x22 | ReadDataByIdentifier | VIN `F190`, software numbers `F188`/`F195` (OEM dependent) |
| 0x27 | SecurityAccess | seed (odd sub-function) / key (even); OEM algorithm |
| 0x28 | CommunicationControl | disables normal messages: only during programming flows |
| 0x2E | WriteDataByIdentifier | writes configuration: owner yes + backup of the old value |
| 0x31 | RoutineControl | start/stop/result of ECU routines (erase memory, self tests) |
| 0x34/0x36/0x37 | RequestDownload / TransferData / RequestTransferExit | flashing |
| 0x3E | TesterPresent | keep non-default sessions alive; `3E 80` suppresses the response |
| 0x85 | ControlDTCSetting | stops DTC recording during flashing; turn back on afterwards |

**Responses.** Positive SID = request + 0x40 (`0x62` for `0x22`). Negative: `7F <SID> <NRC>`.
| NRC | Meaning | Client action |
|---|---|---|
| 0x10 | generalReject | stop |
| 0x11 / 0x12 | service / sub-function not supported | wrong service or session |
| 0x13 | incorrect message length or format | fix request |
| 0x22 | conditionsNotCorrect | vehicle state (speed, engine running): do not force |
| 0x31 | requestOutOfRange | wrong DID or parameters |
| 0x33 | securityAccessDenied | unlock first, authorised only |
| 0x35 / 0x36 / 0x37 | invalid key / attempts exceeded / delay not expired | stop and wait; never brute-force |
| 0x78 | responsePending | keep waiting (P2* timing), do not resend |
| 0x7E / 0x7F | not supported in active session | switch session first |

**Timing.** Server defaults P2 50 ms and P2* 5000 ms (the ECU can announce others in its DiagnosticSessionControl response; udsoncan uses them when `use_server_timing` is True, its default). The session falls back to default if no request arrives within S3server (5000 ms): send TesterPresent at the S3client period (default 2000 ms).

## 4. Designing a safe diagnostic tool
- Read paths first and separately; write/clear/reset/flash commands live behind an explicit `--allow-write` flag plus an interactive confirmation naming the ECU and the action (probes `uds-write-without-gate`, `dtc-clear-without-confirmation`, which also catches python-OBD `commands.CLEAR_DTC` and ELM327 `04`).
- Connection to the ECU: `IsoTPSocketConnection('can0', isotp.Address(...))` since udsoncan 1.21 (older code passed `rxid`/`txid`); `Client(..., request_timeout=)` is kept only for backward compatibility: set timeouts in the config.
- Pre-conditions check before any write: ignition on, engine off, vehicle stationary (speed PID 0D = 0), battery voltage above a threshold (PID 42 or the ECU's DID), user confirmation.
- Log every request and response with timestamps; keep a backup of every DID you overwrite.
- Never iterate seeds/keys to discover an algorithm on a vehicle: lockout timers and permanent ECU states exist.
- Flash flows: programming session -> security access -> `0x85` off -> `0x28` -> erase routine -> download/transfer/exit -> check routine -> reset -> `0x85` on; a power drop mid-flash can brick the ECU, so a stable supply is mandatory.
- For emissions-relevant ECUs, flashing modified calibrations can be illegal; tools must not offer emissions-defeat features.

## 5. udsoncan practice
```python
cfg = dict(udsoncan.configs.default_client_config)
cfg['request_timeout'] = 2          # overall per request (default 5)
cfg['p2_timeout'] = 1               # before first response (default 1)
cfg['p2_star_timeout'] = 5          # after 0x78 (default 5)
cfg['data_identifiers'] = {0xF190: udsoncan.AsciiCodec(17)}
with Client(conn, config=cfg) as c:
    c.change_session(udsoncan.services.DiagnosticSessionControl.Session.extendedDiagnosticSession)
    dtcs = c.get_dtc_by_status_mask(0x08).service_data.dtcs   # confirmed DTCs
    c.change_session(udsoncan.services.DiagnosticSessionControl.Session.defaultSession)
```
- `udsoncan` raises `NegativeResponseException` with the NRC: handle 0x78 inside the library (it already waits on P2*) and map others to user messages.
- Codecs per DID in config; unknown DIDs return raw bytes only if configured.
- Unit tests: a fake ISO-TP connection (`udsoncan.connections.QueueConnection`) or a small UDS server on vcan.

## 6. ELM327-class adapters
- AT command interface over serial/Bluetooth: fine for OBD-II mode 01/03/09 reads; slow, often clones with incomplete command sets; not suitable for logging a busy bus or for UDS flashing.
- Always `ATZ`, `ATE0` (echo off), `ATSP0` (auto protocol) or a fixed protocol, and parse `NO DATA`, `CAN ERROR`, `BUS INIT` responses.

## Sources
- OBD-II PIDs: https://en.wikipedia.org/wiki/OBD-II_PIDs
- Unified Diagnostic Services: https://en.wikipedia.org/wiki/Unified_Diagnostic_Services
- Linux SocketCAN (ISO-TP, filters): https://docs.kernel.org/networking/can.html
- ISO 15765-2 (frame types, STmin, lengths): https://en.wikipedia.org/wiki/ISO_15765-2
- UDS timing parameters: https://uds.readthedocs.io/en/latest/_sources/pages/knowledge_base/time_parameters.rst.txt
- udsoncan source (config defaults, IsoTPSocketConnection, Client): https://github.com/pylessard/python-udsoncan ; can-isotp socket API: https://github.com/pylessard/python-can-isotp
