# Hardware, radios and legal pointers

> Read when: wiring a flight controller, companion computer, GNSS/compass, telemetry radio or power system; sizing a radio link; preparing bench tests; or when a user asks what is allowed in the EU or Algeria. Verified: 2026-12-21. This file gives pointers, not legal advice.

## 1. Bench safety (non-negotiable)
- Props off for: firmware flashing, parameter changes, motor direction tests, ESC calibration, any code test that can arm.
- With props on: test stand or tether, clear area, the pilot holds a kill switch (RC switch mapped to motor kill/emergency stop), batteries in a LiPo bag, a second person watching.
- Never power a vehicle from USB alone and assume ESCs are off: some boards power servo rails or ESC signals from USB.
- Lithium packs: balance charge, never above the per-cell limit on the pack's label (4.20 V for standard LiPo), always supervised (AMA); not flying for more than a week -> storage charge about 3.8 V/cell, never stored full, at roughly 10-26 °C (Freefly); retire puffed or damaged packs per the maker's and local disposal rules; never short balance leads.
- Firmware generated or modified by you is flown first in SITL, then on a tethered or very low-risk test, never first in a populated area.

## 2. Flight controller and companion wiring
- One telemetry port per consumer: TELEM1 to the radio, TELEM2 to the companion (921600 baud, flow control where supported), or Ethernet on boards that have it (Pixhawk 6X/5X class).
- Logic levels: FC UARTs are 3.3 V; a Raspberry Pi/Jetson UART is 3.3 V too, but USB-UART adapters and some radios differ: check before connecting.
- Common grounds between FC, companion and peripherals; separate clean power (BEC) for the companion, never from a servo rail shared with servos.
- Companion boot must not glitch FC inputs: no GPIO wired to the FC that floats during boot.
- Serial port protocols are parameters (`SERIALx_PROTOCOL` on ArduPilot, `MAV_x_CONFIG`/`SER_*` on PX4): a mismatch looks like a dead cable.
- DroneCAN (UAVCAN v0) for GPS, compass, ESCs and power monitors removes many serial pitfalls; check node ids and termination.

## 3. GNSS and compass
- Mount the GNSS/compass on a mast away from power wires, ESCs and the companion's Wi-Fi; motor current creates magnetic fields that track throttle (check compass-motor interference with a CompassMot/power-based calibration).
- Calibrate outdoors away from steel; re-calibrate after moving components.
- Set antenna lever arms (PX4 1.18 per-receiver `SENS_GPS{0,1}_*` offsets and delays; ArduPilot `GPS_POS*`) when using dual GPS or GPS yaw.
- RTK for centimetre accuracy needs a base station or NTRIP corrections over the telemetry link; inject via `GPS_RTCM_DATA`.

## 4. Telemetry radios and link budget
| Link | Typical use | Notes |
|---|---|---|
| SiK 433/868/915 MHz | GCS telemetry within a few km | Low bandwidth (air rate tens of kbit/s); frequency must be legal where you fly |
| ELRS/CRSF with MAVLink | RC + telemetry | Telemetry bandwidth small; prioritise messages |
| RFD-class long-range modems | 10+ km | Higher power: check regulations |
| Wi-Fi | Short-range, high bandwidth (video, logs) | Interference, range drops fast |
| LTE/5G | BVLOS-style links (where permitted) | Latency spikes, NAT: use a VPN, signing, and a hard link-loss failsafe |
- Antennas: orientation and polarisation match on both ends; keep them away from carbon and metal; measure RSSI/noise margin during range tests (rule of thumb: at least 10 dB fade margin).
- Radio frequency and power are regulated per country: buy the band licensed for your country, and in Algeria the CNSAPB requires communication equipment on frequencies authorized in Algeria.
- Reduce telemetry load before blaming range: fewer messages at lower rates.

## 5. Power system
- Size ESCs and wiring for peak current with margin; measure with a current sensor, log it, and compare to the pack's C rating.
- Voltage sag at full throttle triggers early battery failsafes when thresholds are voltage-only: use mAh thresholds.
- Power module calibration (voltage and current scale) against a multimeter and a known charge; wrong current scale makes mAh failsafes meaningless.

## 6. Regulatory pointers (not legal advice)
**European Union (EASA, open category).**
- Maximum height 120 m above ground; classes C0 (< 250 g), C1 (< 900 g), C2 (< 4 kg), C3 and C4 (< 25 kg); subcategories A1 (over people allowed but not assemblies, for C0/C1), A2 (close to people, C2: 30 m horizontal, 5 m with low-speed mode), A3 (far from people, C3/C4: 150 m horizontal from uninvolved people and urban areas).
- Registration of the operator for C1-C4, and for C0 with a camera or sensor unless it is a toy; online A1/A3 training and test for C1/C3/C4; additional A2 theory and self-training for C2; minimum age 16 (a state may lower it to 12 within that state; none for a C0 toy).
- Remote identification required in the open category with limited exceptions.
- Drones without a class label placed on the market before 31 December 2023, and privately built drones: under 250 g fly as A1, 250 g-25 kg as A3.
- Anything outside these (BVLOS, heavier, over assemblies) is the specific category with an operational authorization: point the user to their national aviation authority.

**Algeria (press reports of official texts; verify with the authority).**
- Framework: Presidential Decree 21-285; an executive decree and inter-ministerial orders published in Journal officiel n° 72 of 30 October 2025.
- Authority: the Centre national des systèmes d'aéronefs sans pilote à bord (CNSAPB), under the Ministry of National Defence, is the sole body issuing approvals; it began operating in March 2026.
- Owners had to declare drones by 30 April 2026; undeclared drones are illegal and may be seized; import needs prior authorization before purchase abroad; individuals may hold one drone for leisure; companies need a renewable approval after a security investigation.
- Technical conditions reported: marking/electronic identification, geolocation, safety beacon, communication on frequencies authorized in Algeria.
- Do not advise bringing a drone into Algeria in luggage or flying without CNSAPB approval; direct the user to the CNSAPB.

**Always:** recommend the user check the current rules with the authority, local airspace maps (airports, military zones), insurance, and privacy law for cameras. Refuse help with flying in restricted airspace, disabling Remote ID, or surveillance of people.

## Sources
- EASA open category: https://www.easa.europa.eu/en/node/119320
- Algeria, MDN announcement (ObservAlgérie, 2026-03-26): https://observalgerie.com/2026/03/26/misc/drones-en-algerie-le-ministere-de-la-defense-fait-une-annonce-importante/
- Algeria, import and use rules (ObservAlgérie, 2025-11-06): https://observalgerie.com/2025/11/06/societe/algerie-voici-les-regles-pour-limportation-et-lutilisation-de-drones/
- PX4 v1.18 release notes (GPS lever arms, failsafes): https://docs.px4.io/v1.18/en/releases/1.18.html
- LiPo storage: https://freeflysystems.com/knowledge-base/what-are-the-recommended-battery-storage-voltages ; AMA LiPo safety: https://amablog.modelaircraft.org/amaeducation/?p=2156
