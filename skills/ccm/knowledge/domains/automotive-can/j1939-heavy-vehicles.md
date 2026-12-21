# J1939 for trucks, tractors, buses and generators

> Read when: decoding or sending SAE J1939 traffic (heavy trucks, buses, agricultural and construction machines, marine engines, diesel generator sets), parsing PGNs/SPNs, handling address claiming and the transport protocol, or reading DM1 diagnostics. Verified: 2026-12-21.

## 1. Identifier layout (29-bit)
| Bits | Field | Notes |
|---|---|---|
| 28-26 | Priority (0 highest) | Control messages 3, many info messages 6 |
| 25 | Extended data page (EDP) | 0 for J1939 |
| 24 | Data page (DP) | |
| 23-16 | PDU Format (PF) | PF < 240: PDU1 (destination-specific), PF >= 240: PDU2 (broadcast) |
| 15-8 | PDU Specific (PS) | PDU1: destination address; PDU2: group extension |
| 7-0 | Source address (SA) | 0xFE = null (cannot claim), 0xFF = global (destination) |
```python
def j1939_split(can_id: int):
    prio = (can_id >> 26) & 0x7
    dp = (can_id >> 24) & 0x1
    pf = (can_id >> 16) & 0xFF
    ps = (can_id >> 8) & 0xFF
    sa = can_id & 0xFF
    pgn = (dp << 16) | (pf << 8) | (0 if pf < 240 else ps)
    dst = ps if pf < 240 else 0xFF
    return prio, pgn, sa, dst
```
- PGN strips the destination for PDU1 messages: matching by full CAN id misses the same PGN from other sources or to other destinations.
- In python-can always `is_extended_id=True` (the default) for J1939; kernel `CAN_J1939` sockets handle addressing and the transport protocol for you on Linux.
- Bitrate: 250 kbit/s classic (J1939-11), 500 kbit/s on newer networks (J1939-14); confirm by listening.

## 2. PGNs and SPNs worth knowing
| PGN (dec / hex) | Name | Example SPNs |
|---|---|---|
| 61444 / 0xF004 | EEC1 Electronic Engine Controller 1 | 190 engine speed (bytes 4-5, 0.125 rpm/bit) |
| 65262 / 0xFEEE | ET1 Engine Temperature 1 | 110 coolant temperature (1 °C/bit, -40 offset) |
| 65265 / 0xFEF1 | CCVS Cruise Control/Vehicle Speed | 84 wheel-based speed (1/256 km/h per bit) |
| 65226 / 0xFECA | DM1 Active diagnostic trouble codes | lamp status + SPN/FMI/OC list |
| 59904 / 0xEA00 | Request | ask a node to send a PGN |
| 60928 / 0xEE00 | Address Claimed | NAME (64-bit) + source address |
| 60416 / 0xEC00 | TP.CM (connection management) | BAM, RTS/CTS for > 8 byte messages |
| 60160 / 0xEB00 | TP.DT (data transfer) | 7 bytes per packet + sequence number |
- Values 0xFE (error) and 0xFF (not available) in a byte (0xFExx/0xFFxx in two-byte fields) are not measurements: filter them before scaling.
- Use a J1939 DBC (licensed SAE digital annex data, or vendor-provided) rather than typing SPN tables by hand; record the source.

## 3. Address claiming
- Before transmitting, a node claims an address with PGN 60928 carrying its 64-bit NAME; lower NAME wins conflicts. A node that loses must pick another address (if arbitrary-address capable) or go silent at 0xFE.
- Tools that transmit on a vehicle must claim an address too; never reuse an existing ECU's address.
- Listen first: collect Address Claimed messages (send a Request for 60928 to global on a bench) to map who is on the bus.

## 4. Transport protocol
- BAM (broadcast, destination 0xFF, so TP.CM appears as id `xxECFFxx`): TP.CM_BAM announces size and packet count; TP.DT packets follow 50-200 ms apart; no flow control.
- RTS/CTS (destination-specific): sender RTS, receiver CTS (how many packets), data packets, End of Msg Ack; Abort on errors/timeouts.
- DM1 with more than one active fault arrives via BAM: a decoder that only reads single frames misses faults.
- J1939-21 timeouts (as implemented in python-can-j1939): Tr 200 ms, Th 500 ms, T1 750 ms, T2 1250 ms, T3 1250 ms, T4 1050 ms; implement them or use the kernel stack.
- Linux `CAN_J1939` sockets: payloads up to 1785 bytes go out as TP automatically, larger ones as ETP (destination-specific only, up to about 111 MiB); `sockaddr_can.can_addr.j1939` takes `name`, `pgn` (max 0x3FFFF) and `addr`; broadcast is off until `SO_BROADCAST`; frames to non-local destinations are dropped unless `SO_J1939_PROMISC`; an address claim stands if nobody contests it within 250 ms.

## 5. DM1 decoding
- Bytes 1-2: lamp status (malfunction, red stop, amber warning, protect) each 2 bits plus flash bits.
- Each DTC is 4 bytes (bytes 3-6 for the first one): SPN (19 bits: 16 in bytes 3-4, the top 3 in the upper bits of byte 5), FMI (low 5 bits of byte 5), occurrence count (7 bits) plus the conversion-method bit in byte 6. The engine sheet cited below sends DM1 every 1000 ms and fills unused bytes with 0xFF.
- Show SPN + FMI with the human text from the engine maker's documentation; FMI meanings are standard (e.g. data above/below normal, open/short circuit), SPN meanings come from SAE/OEM tables.
- DM2 = previously active, DM3 = clear previously active (a write: ask first), DM11 = clear active (ask first).

## 6. Generators and off-highway notes
- Diesel generator controllers (many brands) expose engine data over J1939 and sometimes Modbus; for plant-side integration see `../industrial-automation/MODULE.md`.
- Never send start/stop or speed-control commands to an engine without the owner's explicit yes, a person at the machine, and the controller's own protections active; read-only telemetry first.
- Agricultural machines use ISOBUS (ISO 11783), built on J1939 with additional layers (virtual terminal, task controller); treat it as its own spec.

## 7. Bench safety for heavy equipment
- Work on a bench harness with the ECU powered from a current-limited 12/24 V supply where possible.
- On a real machine: parked, brakes applied, wheels chocked or implement lowered, engine off unless the test requires it, and listen-only until the transmit step is approved.
- 24 V systems: adapters must be rated for it; a 12 V-only adapter can be damaged.

## Sources
- Linux SocketCAN documentation (J1939 addressing in `sockaddr_can`): https://docs.kernel.org/networking/can.html
- python-can (extended ids default): https://pypi.org/project/python-can/
- Kernel J1939 sockets: https://docs.kernel.org/networking/j1939.html
- J1939-21 timeouts: https://github.com/juergenH87/python-can-j1939 (`j1939/j1939_21.py`)
- PGN/SPN scaling, DM1 layout (engine maker's J1939 protocol sheet): https://dsp.hatz.com/images/docu-files/SPNFMI-CAN/H50_CAN-Protokoll.pdf
