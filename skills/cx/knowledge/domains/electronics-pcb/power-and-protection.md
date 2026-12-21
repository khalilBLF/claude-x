# Power, protection and datasheet reading

> Read when: choosing regulators or chargers, designing an input stage (USB, DC jack, battery, 12/24 V field supply), adding ESD/TVS, reverse-polarity or inrush protection, shifting logic levels on a PCB, or extracting design limits from a datasheet. Module-level wiring rules are in `../embedded-iot/hardware-safety.md`; this file is about designing the board. Verified: 2026-12-19.

## Input stage order
connector -> ESD/TVS (at the pins) -> fuse or polyfuse -> reverse-polarity element -> inrush/soft-start (if large bulk) -> bulk capacitance -> regulators.
- TVS first so the surge is clamped before it reaches anything else; fuse before the reverse-polarity FET so a reversed source with a short still opens the fuse.
- Hot-plugging a DC supply into only ceramic input caps makes an LC circuit (cable inductance + MLCC) whose spike can pass the converter's absolute maximum; a 24 V plug-in can briefly exceed a 40 V part. Damp it with an electrolytic from VIN to ground, or a ceramic with a small series resistor, and add a TVS for field lines.
- USB devices: keep capacitance on VBUS at attach within the USB limit (10 uF for USB 2.0 devices; 100 mA unit load until configured, 500 mA max on USB 2.0); put larger bulk behind a load switch or soft-start.
- 12/24 V industrial supplies: TVS rated above the max working voltage (for example a 33 V standoff part on a 24 V line), reverse protection, and a converter rated to at least 1.5-2x nominal input.

## Regulator selection
| Need | Choose | Watch |
|---|---|---|
| 5 V -> 3.3 V, < 300 mA, noise-sensitive | LDO | heat = (Vin - Vout) x I |
| 1S Li-ion -> 3.3 V, radio MCU | low-dropout, low-Iq LDO rated for radio peaks, or buck-boost | below ~3.4-3.5 V cell voltage an LDO falls out of regulation under load |
| 12/24 V -> 3.3/5 V | synchronous buck | inductor saturation current > peak, input cap ripple current, layout of the hot loop |
| 1S Li-ion -> 5 V (LED strips, USB out) | boost with true load disconnect | a plain boost leaks the battery to the output through inductor and diode when "off" |
| Very low average current (sensor nodes) | nano-Iq LDO or buck with sleep mode | output current limit is low; check startup with the radio |
| Analog reference / ADC | LDO or reference after the switcher, LC filter | switcher ripple at the ADC aliases into readings |
Class notes (verify each part's datasheet before use):
- AMS1117/LM1117 class: about 1 V or more dropout and milliamp-level quiescent current; fine from 5 V USB, wrong for batteries; stability depends on output cap ESR and value from the datasheet.
- Low-dropout CMOS LDOs (ME6211, AP2112, XC6220 class): ~100-250 mV dropout, tens of uA Iq, ceramic-stable. Check the current rating covers radio TX peaks.
- Ultra-low-Iq LDOs (HT73xx, XC6206 class): uA quiescent but limited current and slower transient response; add bulk capacitance for radio bursts or they droop.
- Module bucks (MP1584, LM2596 boards) are convenient for prototypes; LM2596 is an old, slow, large non-synchronous part; prefer modern synchronous bucks on a custom board.

## Li-ion charging and power path
- Linear chargers (TP4056 class, MCP73831 class) burn (Vusb - Vbat) x Icharge: at 5 V, 3.0 V cell, 1 A that is 2 W in a small package. Lower the program resistor (500 mA or less) on small boards or choose a switching charger.
- Running the load while charging with a simple charger confuses end-of-charge detection. Add a power path: P-MOSFET from battery to the system rail, gate held off by VBUS, Schottky from VBUS to the system rail; or use a charger with built-in power path.
- Protection: a cell protection IC with dual MOSFET (DW01 + 8205-class pair) or a protected cell for over-charge, over-discharge and short. The charger is not the protection.
- Temperature: wire the NTC/TS pin; if the charger lacks one, block charging in firmware above the cell's limit. Indoor rooms in an Algerian summer reach 35-40 C and sealed boxes in sun go far higher.
- Battery sense: divider switched by a MOSFET (or high values like 1 M / 1 M with 100 nF at the ADC) so it does not drain the cell; calibrate the ESP32 ADC with the eFuse calibration API.

## ESD, surge and over-current
| Port | Typical protection |
|---|---|
| USB 2.0 data | low-capacitance TVS array at the connector (USBLC6-2 class), then the PHY; shield to ground through RC or directly per your EMC plan |
| GPIO to a header or cable | series 100-330 ohm + TVS or clamp diodes to rails; RC for slow signals |
| 12/24 V digital input | divider or optocoupler + TVS; Schmitt-trigger input; debounce |
| RS-485 / CAN | transceiver with high ESD rating plus TVS for long field cables; 120 ohm termination at both ends |
| Power output to a user device | polyfuse or eFuse/load switch with current limit |
- TVS standoff voltage above the highest normal line voltage, clamping voltage below the protected part's absolute maximum: check both columns in the TVS datasheet.
- ESD current must return to ground through a short, wide path; a TVS with a long trace to ground protects nothing.

## Reverse polarity
| Method | Loss | Use |
|---|---|---|
| Series Schottky | 0.3-0.5 V x I | low current, simple |
| P-MOSFET high side, gate to ground via resistor, zener Vgs clamp | I^2 x Rds(on) | most battery and DC jack inputs up to tens of volts |
| Ideal-diode controller + N-MOSFET | tiny | high current, also blocks reverse current |
| Fuse + shunt diode | blows the fuse | cheap, crude; device stays off until fuse is replaced |

## MOSFETs and switching loads on a board
- Use Rds(on) specified at the gate voltage you actually have (2.5 V or 3.3 V), not Vgs(th): threshold is where it barely conducts. AO3400A-class N-FETs specify Rds(on) at 2.5 V and are common JLC Basic parts.
- Gate: 100 ohm series, 100 k pull-down so loads stay off during MCU reset and boot.
- Freewheel diode across inductive loads; snubber for long motor leads.
- High-side switching of 12/24 V from 3.3 V logic needs a P-FET with an NPN/N-FET level stage, or a high-side switch IC.

## Level shifting on a PCB
| Signal | Part class | Why |
|---|---|---|
| I2C, 1-wire (open drain) | BSS138 + pull-ups, or PCA9306 | bidirectional open drain; pull-ups on both sides |
| UART, SPI, PWM, WS2812 data | direction-fixed buffer (74LVC1T45/74AHCT1G125 class) | fast, clean edges, defined direction |
| Mixed bus with auto direction | TXS0108E | drives high-impedance loads only; keep external pull-up current under 1 mA, pull-downs 50 k or more |
| Push-pull auto direction | TXB0108 | only weak pulls (> 50 k): not for I2C or boards with normal pull-ups |
Avoid auto-direction shifters when you can name the direction of each line.

## Reading a datasheet like a designer
1. **Ordering information**: suffixes decide package, temperature grade, output voltage, tape and reel. Order the right one.
2. **Absolute maximum ratings**: damage limits. Never design to them; ESD and transients must stay below them too.
3. **Recommended operating conditions**: the box your design must stay inside (supply, temperature, input levels).
4. **Electrical characteristics**: read the test conditions column. Use min/max, not typ. A "typ 5 uA" quiescent current with "max 15 uA" over temperature means budget 15.
5. **Typical performance curves**: dropout vs current, efficiency vs load, capacitance vs bias. They show behaviour the tables hide; they are typical, so leave margin.
6. **Pin description**: what must be tied (EN, NC vs DNC, exposed pad to GND?), internal pulls, 5 V tolerance.
7. **Application circuit and layout guidelines**: copy them unless you can say why not. The layout section is where switchers and RF succeed or fail.
8. **Footnotes, errata sheets and app notes**: silicon bugs and the real limits live there.
9. **Thermal data**: theta_JA depends on the test board; your 2-layer board with little copper is worse.
10. **Revision history**: check you have the latest; second-source parts with the same name can differ (pinout, enable polarity, stability).
When a clone or second source replaces a part (common with LCSC alternates), diff the two datasheets on pinout, enable polarity, output cap requirements and absolute maximums.

## Sources
- https://www.ti.com/lit/scea054
- https://www.beyondlogic.org/usbnutshell/usb2.shtml (USB 2.0 10 uF VBUS limit, unit loads; facts only)
- https://www.analog.com/en/resources/technical-articles/how-not-to-damage-your-switching-regulator-demo-board.html
- https://jlcpcb.com/capabilities/pcb-capabilities
- https://www.kicad.org/blog/2026/03/Version-10.0.0-Released/
