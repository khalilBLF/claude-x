# OT security with IEC 62443 for small and mid-size plants

> Read when: securing a plant network, PLCs, HMIs, gateways or remote access; designing zones and conduits; reviewing a vendor's OT product or an integrator's architecture; preparing for an audit or a customer asking for IEC 62443; responding to a suspected OT incident. Verified: 2026-12-19.

## The standard in one screen
| Role | Parts that apply | What they give you |
|---|---|---|
| Asset owner (the plant) | 2-1, 2-2, 2-3, 2-4, 3-2, 3-3 | security programme, patching, risk assessment, zone/conduit design |
| Integration service provider | 2-1, 2-3, 2-4, 3-2, 3-3 | how the integrator designs, delivers and maintains the system |
| Product supplier | 3-2, 3-3, 4-1, 4-2 | secure development lifecycle (4-1), component requirements (4-2) |
- **Zone**: assets grouped by risk, criticality, function, location or owner. **Conduit**: the grouped communication channels between zones, with shared requirements.
- **Security levels**: SL1 casual or coincidental violation; SL2 intentional, simple means, low resources; SL3 sophisticated means, moderate resources, IACS-specific skills; SL4 sophisticated, extended resources, highly motivated. SL-T is the target from the risk assessment (3-2), SL-C the capability of a system (3-3) or component (4-2), SL-A what is actually achieved in operation.
- **Seven foundational requirements**: identification and authentication control, use control, system integrity, data confidentiality, restricted data flow, timely response to events, resource availability.
- **Maturity levels** for processes: initial, managed, defined, improving.
- When native capability is short of the target, compensating countermeasures (network isolation, procedures, monitoring) close the gap; document them.

## Zone and conduit design for a typical plant
| Zone | Contains | Conduits allowed |
|---|---|---|
| Safety | safety PLCs, safety relays, SIS | hardwired to process; read-only status to control zone |
| Control cell(s) | PLCs, remote I/O, drives, local HMI | Modbus/Profinet/EtherNet/IP inside the cell only |
| Supervisory | SCADA servers, engineering workstation, historian collector | OPC UA / vendor protocol to cells, initiated from supervisory |
| OT DMZ | historian replica, MQTT broker or OPC UA aggregator, patch/AV relay, jump host | IT pulls from DMZ; nothing from IT reaches cells directly |
| Enterprise IT | ERP, MES front ends, office | to DMZ only |
- Rule of thumb: no connection may skip a zone; a firewall (or at least an ACL switch) enforces each conduit with explicit source, destination, protocol and direction.
- Engineering workstations are the crown jewels: they can reprogram everything. Separate account, no e-mail/browsing, USB control, backups offline.
- Wireless in plants (Wi-Fi bridges, 4G routers installed by vendors): inventory them; each one is a conduit that may bypass every firewall.

## Hardening checklist for controllers and HMIs
- [ ] Default passwords changed; per-person accounts on HMIs/SCADA and engineering tools; no shared "admin".
- [ ] Controller protection features on: program/know-how protection and access levels (for example S7-1200/1500 protection levels, PUT/GET access left disabled unless required), physical key switch in RUN on controllers that have one.
- [ ] Unused services off: web servers, FTP, Telnet, SNMP v1/v2c, discovery protocols on interfaces facing other zones.
- [ ] Firmware at a supported, patched version; vendor advisories subscribed; patches tested on a spare or simulator first, applied in maintenance windows.
- [ ] Time synced (NTP from inside OT); logs from firewalls, SCADA, Windows hosts collected centrally.
- [ ] Backups of every controller program, HMI project, switch/firewall config; one copy offline; restore tested.
- [ ] Asset inventory: device, firmware, IP, zone, owner, criticality; passive discovery tools rather than active scans on fragile devices.

## Remote access done right
- Vendors and staff connect to a jump host in the OT DMZ through VPN with MFA; sessions are approved per job, time-limited, and recorded.
- No permanent always-on vendor tunnels, no remote desktop tools installed directly on HMIs, no port forwards to PLCs, HMIs or Node-RED.
- Write access (program downloads, setpoint changes) only from the engineering workstation inside OT; remote users get read-only by default.
- A 4G/LTE router in a cabinet counts as remote access: same rules, same logging, or remove it.

## Protocol security quick map
| Protocol | Native security | What to do |
|---|---|---|
| Modbus TCP | none | keep inside a cell; Modbus/TCP Security (TLS 1.2+, port 802, roles in certificates) where supported |
| Modbus RTU | none (physical access) | lock cabinets; isolate field segments |
| OPC UA | strong when configured | SignAndEncrypt, no `None` policy, no anonymous, managed trust lists |
| MQTT / Sparkplug | TLS + credentials at the broker | TLS, per-node credentials, topic ACLs, broker in DMZ |
| Vendor PLC protocols | varies; often weak by default | enable the vendor's secure communication mode; restrict by firewall |

## Building a product for OT customers (supplier view)
- Customers increasingly ask for IEC 62443-4-1 (secure development lifecycle) and 4-2 (component capability, SL-C) evidence: threat model, secure defaults, signed firmware, vulnerability handling process, SBOM, hardening guide.
- Secure defaults matter more than features: no default passwords, encrypted protocols on, insecure ones off.
- EU Cyber Resilience Act for products with digital elements sold in the EU: reporting of actively exploited vulnerabilities from 2026-09-11, main obligations from 2027-12-11. An Algerian supplier exporting gateways or controllers to the EU falls under it.
- EU Machinery Regulation (EU) 2023/1230 replaces Directive 2006/42/EC and applies from **2027-01-20** to machines placed on the EU market: "protection against corruption" makes it mandatory that cyber attacks or faulty connected devices cannot compromise safety functions, safety-related software counts as a safety component, and instructions may be digital (paper on request). A machine builder's remote-access module, firmware update path and HMI are now part of the safety case: document how each is protected and how changes to safety software are logged.

## When something looks wrong
1. Safety first: the process must stay safe; operators follow existing procedures (manual mode, safe shutdown) before anyone investigates.
2. Preserve evidence: do not wipe or reinstall the engineering PC or HMI; capture firewall and switch logs; note times.
3. Isolate at conduits (DMZ links, remote access), not by pulling cables inside running cells.
4. Compare controller programs with known-good backups (online vs offline compare) to detect unauthorised changes.
5. Recover from offline backups; change credentials used on affected hosts; review how the attacker got in before reconnecting.
6. Report as your sector and law require (national CERT; CRA reporting for products in scope).

## Sources
- https://gca.isa.org/hubfs/ISAGCA%20Quick%20Start%20Guide%20FINAL.pdf
- https://dragos.com/blog/isa-iec-62443-concepts
- https://www.modbus.org/docs/MB-TCP-Security-v36_2021-07-30.pdf
- https://digital-strategy.ec.europa.eu/en/policies/cyber-resilience-act
- https://www.pilz.com/en-PL/support/law-standards-norms/manufacturer-machine-operators/machinery-regulation
- https://open62541.org/doc/master/_sources/security/policies.rst.txt
