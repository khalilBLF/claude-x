# Modbus, OPC UA, MQTT Sparkplug B and Node-RED gateways

> Read when: reading or writing field devices over Modbus RTU/TCP, wiring RS-485, building or securing an OPC UA server/client, publishing plant data with MQTT Sparkplug B, or building a Node-RED/Python gateway between PLCs and IT. Verified: 2026-12-19.

## Modbus essentials
| FC | Name | Limit per request |
|---|---|---|
| 01 / 02 | Read coils / discrete inputs | 2000 bits |
| 03 / 04 | Read holding / input registers | 125 registers |
| 05 / 06 | Write single coil / register | 1 |
| 15 (0x0F) | Write multiple coils | 1968 bits |
| 16 (0x10) | Write multiple registers | 123 registers |
| 23 (0x17) | Read/write multiple registers | 125 read / 121 write |
- Addresses on the wire are 0-based per table. Manuals mix notations: `40001` = holding register 0, `30001` = input register 0, `00001` = coil 0, `10001` = discrete input 0; some write `400001` (6-digit). Write the map as `FC03 @ 0x0064 (dec 100)`.
- Exception codes: 01 illegal function, 02 illegal data address (wrong offset or read spans a gap), 03 illegal data value, 04 server device failure, 06 server busy, 0A/0B gateway path/target problems. An 02 on a block read often means one register in the middle does not exist: split the read.
- 32-bit values use two registers; byte order inside a register is big-endian by the spec, word order is device-specific ("ABCD", "CDAB", "BADC", "DCBA" in manuals). Test with a known value before trusting a map.
- Scaling: many devices send integers with an implied decimal (`235` = 23.5 C) or a scale register; write the factor in the map.
- RTU framing: frames separated by at least 3.5 character times of silence, characters inside a frame no more than 1.5 apart; above 19200 baud the spec fixes t3.5 = 1.750 ms and t1.5 = 750 us. CRC-16 sent low byte first. USB-RS485 adapters and OS latency break these gaps: adapters with automatic direction control, low-latency serial driver setting.
- Addresses: 1-247 per device, 0 = broadcast (writes only, nobody answers; the master waits a 100-200 ms turnaround), 248-255 reserved. Response timeout is typically 1 s or more at 9600 baud; set it per device, not globally tiny.
- Serial format: the spec's default is 8 data bits, even parity, 1 stop (8E1); no parity requires 2 stop bits (8N2); many devices ship 8N1 anyway. All devices on a bus must match.
- Modbus TCP: MBAP header with transaction id and unit id; port 502. Through a TCP-to-RTU gateway the unit id selects the serial slave; direct TCP devices often ignore it or expect 1 or 255.
- pymodbus API by release: 3.10 `device_id=`/`device_ids=` (were `slave=`/`slaves=`), `ModbusDeviceContext` (was `ModbusSlaveContext`), `convert_from_registers(regs, data_type, word_order)`/`convert_to_registers` (payload builder/decoder removed); 3.11 reverted the 3.10 bit-order change; 3.12 `no_response_expected` returns `None`; 3.13 `RemoteDeviceContext` and datastore get/setValues removed; 3.14-3.15 TLS takes only `sslctx`. Current 3.16.3 (2026-12-04, Python 3.10+): pin it.

## RS-485 wiring that works the first time
- Twisted pair for D0/D1 plus a common wire tied to protective earth at one point; daisy chain, no stars, no termination on a drop cable.
- Termination at the two physical ends only. The Modbus serial spec allows 150 ohm 0.5 W, and prefers 120 ohm 0.25 W in series with 1 nF when the line is biased; plain 120 ohm matching the cable is the common practice. Never more than two terminators.
- Biasing only if a device needs it, at one point (usually the master): pull-up D1 to 5 V and pull-down D0 to common, 450-650 ohm each. Other devices must not bias.
- 32 devices are always allowed without a repeater; 1/8-load transceivers allow more. Up to 1000 m at 9600 baud with AWG26 or thicker (spec figure); lower the baud for long runs.
- A/B labels are swapped between vendors: if nothing answers, swap A/B before anything else.
- Shield grounded at one end; isolated transceivers when devices sit on different earth potentials (pumps, separate buildings) to avoid ground loops destroying ports.
- Diagnose with a USB-RS485 adapter and a Modbus master tool at the slave's address and format; then an oscilloscope on A-B for reflections.

## OPC UA
- Model: address space of nodes (objects, variables, methods) with NodeIds `ns=<index>;s=<id>`. Namespace indexes can change between server versions or restarts: resolve the index from the namespace URI (`NamespaceArray`) at connect time instead of hard-coding `ns=2`.
- Prefer subscriptions (monitored items with sampling interval and deadband) over polling reads; batch reads/writes when you must poll.
- Use companion specifications (machine, packaging, energy models) where your industry has one, so SCADA/MES understand the data without custom mapping.
- Security: message security mode `SignAndEncrypt`; current RSA policies `Aes128_Sha256_RsaOaep`, `Basic256Sha256`, `Aes256_Sha256_RsaPss`; current ECC policies are the AEAD ones (`ECC_nistP256_AesGcm`, `ECC_nistP256_ChaChaPoly`, and P-384/brainpool/curve25519/curve448 `_AesGcm`/`_ChaChaPoly` where the stack has them). Deprecated: `Basic128Rsa15`, `Basic256` (known attacks) and the first-generation CBC ECC policies (`ECC_nistP256`, `ECC_nistP384`, `ECC_brainpool*`, `ECC_curve25519`, `ECC_curve448` without suffix). open62541 adds the two deprecated RSA ones by default only when built with `UA_INCLUDE_INSECURE_POLICIES`.
- Users: username/password or X.509 user tokens; roles limit who can write which nodes. Disable anonymous.
- Certificates: application instance certificates with the right application URI; trust lists maintained deliberately (not "trust all"); expiry tracked. `BadCertificateUntrusted`/`BadSecurityChecksFailed` usually mean trust list or clock problems, not bugs.
- `asyncua` (Python, 2.2.0 on 2026-12-06, Python 3.11+): a new `Server()` exposes `NoSecurity` plus signed/encrypted endpoints and accepts all certificates until you call `set_security_policy([...])` and set identity tokens; `set_security_IDs` is deprecated in favour of `set_identity_tokens`.
- `open62541` (C): `UA_ServerConfig_setDefaultWithSecurityPolicies()` plus `UA_ServerConfig_addAllSecureEndpoints()` (no level-0 endpoints); avoid `UA_ServerConfig_addAllEndpoints()` in production.

## MQTT Sparkplug B 3.0 (Eclipse)
- Topic: `spBv1.0/<group_id>/<message_type>/<edge_node_id>[/<device_id>]`; ids are UTF-8 without `+`, `/`, `#`; `group_id` + `edge_node_id` unique across the system; do not rely on case to distinguish ids.
- Edge node session: CONNECT with clean session (MQTT 3.1.1) or Clean Start + Session Expiry 0 (MQTT 5); Will message = NDEATH containing `bdSeq`; then NBIRTH (seq 0, every metric with name, datatype, value, plus `bdSeq` matching the Will and `Node Control/Rebirth = false`); then DBIRTH per device.
- NDATA/DDATA carry only changed metrics (report by exception), QoS 0, not retained; `seq` increments per message from the edge node and wraps 255 -> 0.
- Host application: publishes `spBv1.0/STATE/<host_id>` retained, QoS 1, JSON `{"online": true, "timestamp": <ms>}` as its first message, with the same topic as its Will (`online: false`). Edge nodes watch it to know when to rebirth.
- When the host sees a sequence gap or a metric with no BIRTH, it can request a rebirth by writing `Node Control/Rebirth = true` in an NCMD. Implement the rebirth path in edge firmware; without it, a host restart leaves stale or missing tags.
- Metric aliases (numeric) shrink payloads after BIRTH; keep the name->alias map identical between BIRTH and DATA.
- Commands (NCMD/DCMD) are requests: the edge node validates them like any remote write and reports the result in its next DATA.

## Node-RED as a gateway
- Version line 5.x (5.0.12, 2026-12-18; 4.1.x is the maintenance line). The editor is not secured by default: set `adminAuth` (bcrypt hashes from `node-red admin hash-pw`, read-only users where possible), `https` with key/cert, `httpNodeAuth` for dashboards/HTTP-in endpoints, and a fixed `credentialSecret` so encrypted credentials survive moves.
- Bind to the management network; never port-forward 1880.
- Use the Projects feature or export `flows.json` into git; pin contrib node versions in `package.json`; review `function` nodes like code.
- Throttle polling nodes (one poll schedule per device, grouped reads); use `rbe`/filter nodes for report-by-exception; queue writes and check results.
- Keep control logic in the PLC; Node-RED moves and reshapes data, raises notifications, and requests actions that the PLC validates.

## Python gateway skeleton rules
- One asyncio task per device with its own timeout and backoff; a dead device must not stall others.
- Every read returns value + quality + timestamp; propagate bad quality instead of last good value.
- Writes go through a validation layer that knows ranges and modes, and log user, old value, new value.
- Health: publish gateway heartbeat (Sparkplug NBIRTH/NDATA or OPC UA status node) so SCADA sees gateway loss separately from device loss.

## Sources
- https://raw.githubusercontent.com/pymodbus-dev/pymodbus/dev/API_changes.rst
- https://raw.githubusercontent.com/pymodbus-dev/pymodbus/v3.16.3/pymodbus/client/mixin.py
- https://open62541.org/doc/master/_sources/security/policies.rst.txt
- https://raw.githubusercontent.com/FreeOpcUa/opcua-asyncio/master/asyncua/server/server.py
- https://sparkplug.eclipse.org/specification/version/3.0/documents/sparkplug-specification-3.0.0.pdf
- https://nodered.org/docs/user-guide/runtime/securing-node-red
- https://www.modbus.org/docs/MB-TCP-Security-v36_2021-07-30.pdf
- https://millenia.cars.aps.anl.gov/software/epics/Modbus_over_serial_line_V1_02.pdf (Modbus over Serial Line V1.02)
