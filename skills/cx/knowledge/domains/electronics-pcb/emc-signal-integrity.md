# Layout for EMC and signal integrity: stackups, return paths, high-speed pairs, pre-compliance

> Read when: placing and routing a board that has USB, Ethernet, a radio module, a switching regulator, long cables or fast clocks; choosing a stackup; a board failed (or must pass) radiated/conducted emissions or ESD; a fast bus misbehaves only on the PCB; reviewing a layout before ordering. Not for regulator selection or connector protection parts (see `power-and-protection.md`).

## The one model that explains most failures
Every signal is a loop: current goes out on the trace and returns on the nearest reference plane, directly under the trace for anything above ~100 kHz. Radiated emission grows with loop area and with frequency squared; susceptibility follows the same loop. So:
- A gap, slot, split or a row of vias that cuts the plane under a fast trace forces the return around it: big loop, antenna, crosstalk. Check every plane layer under every fast net, not just the routed layer.
- Changing layers changes the reference. Put a ground via within ~5 mm (TI USB guideline: within 200 mil of the signal via) of every layer change of a fast signal so the return can follow.
- Cables are the antennas. A board with clean traces still fails if common-mode noise reaches a cable: filter and decouple at the connector, bond shields to chassis ground at the entry, keep noisy circuits away from connector edges.

## Stackup decisions
| Board | Stackup | Why |
|---|---|---|
| MCU + sensors, slow buses, 2 layers | bottom almost all ground pour, route top; short jumpers on bottom only where forced | a solid bottom plane is the difference between passing and failing |
| USB HS, Ethernet, radio module, buck converter near analog | 4 layers: SIG / GND / PWR (or GND) / SIG, 1.6 mm, thin prepreg between L1-L2 | every fast trace has an adjacent plane; JLC 4-layer is cheap enough that 2-layer for these is false economy |
| Fast parts on both outer layers | SIG / GND / GND / SIG with power as pours on signal layers | both outer layers referenced to ground; no plane-to-plane return problem |
| DDR, PCIe, USB 3, MIPI | 6+ layers, fab-controlled impedance, simulation | follow the SoC vendor's layout guide literally; see domain `embedded-linux` for the board-support side |

Rules: a power plane is a poor reference (returns jump through decoupling caps); avoid routing fast signals referenced to it. Do not split ground into "analog" and "digital" on mixed-signal boards with one ADC: one ground, partitioned placement (analog parts over the analog area, digital elsewhere), and no digital trace crossing the analog area. Split only with a reason the ADC datasheet gives.

## Controlled impedance and high-speed pairs
| Interface | Target | Layout numbers that matter |
|---|---|---|
| USB 2.0 HS (480 Mbit/s) | 90 ohm differential +/-15% (45 ohm single-ended) | no AC caps, no polarity swap, no test points or stubs on D+/D-, ESD at the connector, keep it short and over unbroken ground |
| USB 3.x SuperSpeed | 90 ohm +/-15%, AC caps on TX (0402 or smaller) | intra-pair skew tiny (TI: 5 mil), via stubs < 15 mil, void the plane under cap pads |
| 10/100 Ethernet (magnetics to PHY) | 100 ohm differential | magnetics (or RJ45 with integrated magnetics) at the board edge; plane cut-outs under the magnetics exactly as the PHY/magnetics vendor guide draws them |
| Single-ended clocks, SPI > 20 MHz | 50 ohm, series termination 22-33 ohm at the driver | route as short as possible; stub-free |

- Get trace width and gap from the fab's impedance calculator for their stackup (JLC publishes stackups and a calculator), then set KiCad net classes with those values; a generic calculator with a guessed dielectric is off by 10-20 %.
- When a trace is a transmission line: its one-way delay exceeds roughly 1/6 of the signal's rise time (rule of thumb). Delay = 3.34 ps/mm x sqrt(er_eff): FR-4 microstrip (er_eff ~3.0-3.4) about 5.8-6.2 ps/mm, stripline (er ~4.2-4.6) about 6.8-7.2 ps/mm. A 1 ns edge is "long" past ~25 mm; a 200 ps edge (fast MCU GPIO, USB HS) past ~5 mm. Edge rate, not clock frequency, decides.
- Spacing: other signals at least 3x the trace-to-plane height from a fast trace (TI USB guide: 30 mil from other signals, 50 mil from clocks); 5W between pairs. Bends at 135 degrees or arcs; route pairs symmetric, uncoupled sections as short as possible.
- Slow the edges you do not need fast: lower GPIO drive strength or slew setting in firmware, 22-100 ohm series resistors on SPI/SDIO/parallel buses near the driver. This is the cheapest EMC fix there is.

## Switching regulators: placement beats parts
1. Hot loop first: input cap, high-side switch, low-side switch (or diode) and their ground return as one tiny loop on the top layer, ground via cluster right at the cap ground pad. This loop carries the fast di/dt; its area is your conducted and radiated noise.
2. Switch node: as small as the current allows (it is a dV/dt antenna); no copper pour flooding it; nothing sensitive under or near it on any layer.
3. Feedback: from the output cap (Kelvin), routed away from the inductor and switch node, divider near the IC's FB pin.
4. Inductor: shielded type near anything sensitive; dot (start of winding) to the switch node reduces near-field coupling.
5. Input filter for long DC cables: ferrite or small inductor + cap (pi filter) at the connector, damped (see `power-and-protection.md` on hot-plug ringing).
6. Spread-spectrum mode on the regulator or MCU clock lowers peak emission by several dB at no layout cost; enable it when available and the application tolerates jitter.

## Radio modules and antennas
- Copy the module vendor's keep-out exactly: no copper on any layer under or beside the antenna, module edge at the board edge, antenna pointing out. A ground pour 2 mm too close detunes a PCB antenna and can cost a large part of the range.
- Ground stitching vias around RF areas and along board edges, spaced under about 1/20 of the wavelength in the board at the highest frequency you care about (about 3 mm at 2.4 GHz in FR-4).
- Keep switchers, USB and cameras away from the antenna end; route the module's supply with its own decoupling as the datasheet shows.
- Chip-down RF needs a matched feed line (50 ohm), a matching network footprint (pi pads populated after measurement) and a VNA. Without those, use a module.

## Crystals, clocks and analog front ends
- Crystal: inner layer ground under it, no other signal on any layer below, guard ring tied to ground with vias, traces < 5 mm. Load caps per the formula in MODULE.md.
- ADC inputs: RC anti-alias filter at the pin (the C is the charge reservoir for the sampling cap, typically 1-10 nF), source impedance within the datasheet limit, reference pin decoupled exactly as specified. Route analog away from switch nodes and digital buses; a 1 LSB error on a 12-bit 3.3 V ADC is 0.8 mV, easily coupled from a nearby edge.
- Thermocouples, load cells, strain gauges: use an instrumentation amplifier or a dedicated ADC with PGA (HX711/ADS1220 class), differential routing, RC filtering on both legs.

## ESD and immunity
- ESD current must exit to chassis or ground at the connector: TVS within a few mm of the pins, its ground via directly at the pad, then the series parts. Anything after a long trace is already damaged.
- Metal enclosures: bond the connector shell to chassis ground at the entry; tie chassis to circuit ground at one point near the I/O (a direct bond or an RC of 1 Mohm || few nF per your EMC plan).
- Reset and boot pins near connectors pick up ESD: RC filter on reset, short traces, no long run along the board edge.

## Pre-compliance before you pay a lab
| Test | Cheap setup | What fails it |
|---|---|---|
| Radiated (30 MHz-1 GHz) | near-field probe set + spectrum analyzer or SDR, scan the board and cables; then a cable current clamp | harmonics of clocks and switchers on cables; the cable clamp reading predicts the far field better than probing the board |
| Conducted (150 kHz-30 MHz) | LISN on the DC/AC input + analyzer | switcher fundamental and harmonics without input filter |
| ESD | ESD gun if you can borrow one; otherwise check design rules above | unprotected connector, long TVS ground path |

Know the limits you aim at. FCC 47 CFR 15.109(a) (Class B, 3 m): 100 / 150 / 200 / 500 uV/m = 40 / 43.5 / 46 / 54 dBuV/m for 30-88 / 88-216 / 216-960 / above 960 MHz; Class A (10 m) 90 / 150 / 210 / 300 uV/m. CISPR 32 / EN 55032 Class B radiated at 10 m: 30 dBuV/m quasi-peak (30-230 MHz), 37 dBuV/m (230-1000 MHz); conducted mains 66-56 dBuV QP / 56-46 AV (0.15-0.5 MHz), 56 / 46 (0.5-5 MHz). A 3 m pre-scan reads about 10 dB higher than 10 m (far field, 20 log 10/3). Leave 6 dB margin and confirm the edition your market requires.

## Expert decisions in one place
1. Four layers whenever there is USB HS, Ethernet, a radio or a switcher above ~1 A; the cost difference is smaller than one respin.
2. Review the return path of every fast net layer by layer before routing anything else.
3. Edge rate decides "high speed", not clock: compute rise-time critical length for every MCU GPIO that leaves the chip fast.
4. Lay out the buck hot loop before placing the rest; it is the board's loudest antenna.
5. Series resistors footprinted on every fast bus (0 ohm by default) so EMC fixes are a BOM change, not a respin.
6. Footprint a common-mode choke (0 ohm bypass) and pi-filter pads on every cable interface.
7. Copy module antenna keep-outs and PHY layout guides literally; deviations need a measurement.

## Symptom -> first three checks
| Symptom | Checks |
|---|---|
| Fails radiated emissions at clock harmonics | cable current with a clamp; plane gaps under clock/USB traces; series termination and slew settings |
| Wi-Fi range poor only on the custom board | antenna keep-out copper; module at the board edge; switcher or USB near the antenna |
| USB HS falls back to full speed or drops | impedance from the fab stackup, not guessed; stubs/test points; ESD part capacitance (low-capacitance array) |
| ADC noisy only when the motor or radio runs | shared ground return path; RC at ADC pin; supply ripple on reference |
| Board resets during ESD test on a USB port | TVS placement and ground via; reset pin filtering; shield bonding |

## Sources
- https://ti.com/lit/pdf/slla414 (TI, High-Speed Layout Guidelines for USB)
- https://www.ecfr.gov/current/title-47/chapter-I/subchapter-A/part-15/subpart-B/section-15.109 (FCC radiated limits)
- https://rfessentials.com/resources/rf-glossary/class-b-cispr/ (CISPR 32 Class B summary, facts only)
