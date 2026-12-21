# Hardware reality the firmware must respect

Open before giving wiring advice, choosing pins, powering loads, or touching batteries and mains. The firmware cannot fix a wiring error; it only hides it until something burns. Verified: 2026-12-18.

## Answer format for any wiring question
Give a table, never prose alone:
| Part pin | MCU pin | Signal voltage | Supply (V, peak mA) | Needs |
|---|---|---|---|---|
| HC-SR04 ECHO | GPIO18 | 5 V out | 5 V, ~15 mA | divider 1k/2k to 3.3 V |
| Relay module IN | GPIO26 | 3.3 V | 5 V coil, ~70-90 mA | module with transistor + diode, separate 5 V |
Then: common ground stated, total current vs supply rating, what happens at boot (pin state), and what to measure with a multimeter before powering the MCU. Check figures in the part's datasheet.

## Logic levels
| Family | Output high | Input high threshold | Max on a pin |
|---|---|---|---|
| ESP32 (VDD 3.3 V) | >= 0.8 VDD (2.64 V) | >= 0.75 VDD (2.475 V) | VDD + 0.3 V (abs. supply max 3.6 V) |
| 5 V TTL (74HCT, many modules) | >= 2.7 V | >= 2.0 V | 5 V |
| 5 V CMOS (74HC, WS2812 at 5 V) | ~VDD | ~0.7 VDD = 3.5 V | 5 V |
| ATmega328P at 5 V | ~VDD | 0.6 VCC = 3.0 V | VCC + 0.5 V |
- 3.3 V -> 5 V TTL input: works directly. 3.3 V -> 5 V CMOS input: out of spec; use a 74AHCT125/74HCT245 buffer (classic fix for WS2812 data).
- 5 V -> 3.3 V input: never direct on ESP32, RP2040 or nRF. Use a divider (1 k over 2 k gives 3.33 V; fine for slow signals), a 74LVC buffer powered at 3.3 V (5 V-tolerant inputs), or a translator.
- I2C between 3.3 V and 5 V: BSS138 MOSFET shifter or PCA9306; pull-ups on each side to that side's voltage. Many "5 V" I2C modules already carry 10 k pull-ups to 5 V: remove them or power the module at 3.3 V if it supports it.
- RP2040: not 5 V tolerant. RP2350: 5 V-tolerant GPIO only with IOVDD powered (check the datasheet before relying on it). Uno/Nano (ATmega328P at 5 V) reads 3.3 V as high with only ~0.3 V margin: fine on a bench, use a buffer for noisy or long lines.

## Current limits
| MCU | Per pin | Package total |
|---|---|---|
| ESP32 | drive strength 0-3 ~ 5/10/20/40 mA source (default 20 mA), ~28 mA sink | 1200 mA cumulative IO (abs. max) |
| RP2040 | configurable 2/4/8/12 mA drive (4 mA default) | low total limit: check datasheet "Pin specifications" |
| ATmega328P | 40 mA abs. max, design for <= 20 mA | 200 mA through VCC/GND |
- GPIO drives logic, LEDs (with resistor: R = (Vsupply - Vf) / I) and transistor gates. Nothing else.
- Relay coils, motors, solenoids, buzzers > 20 mA, LED strips: through a transistor or driver. Logic-level N-MOSFET (fully on at Vgs = 3.3 V per its datasheet curve, not just "logic level" in the name) with 100-330 ohm gate resistor and 100 k gate pull-down so the load is off while the MCU boots.

## Inductive loads and motors
- Every relay coil, solenoid, motor and valve gets a flyback diode across it (cathode to +): 1N4148 for small coils, 1N400x/Schottky for motors. Without it, the turn-off spike kills the transistor or resets the MCU.
- Cheap 5 V relay boards: usually active-LOW with an optocoupler fed from the board's VCC. Driven from a 3.3 V MCU with VCC = 5 V, "HIGH" (3.3 V) may not fully turn the opto off. Use boards rated for 3.3 V control, or the JD-VCC split (opto from 3.3 V, coil from separate 5 V, jumper removed), or a transistor stage.
- Motors: use a MOSFET H-bridge driver (TB6612FNG, DRV8833-class) rather than L298N (bipolar, drops roughly 2 V, wastes heat). Steppers: A4988/DRV8825/TMC with current limit set before connecting.
- Servos and motors on a separate supply from the MCU; join grounds at one point; 470-1000 uF bulk capacitor at the motor supply; ferrite/RC snubber for brushed motor noise.
- Brown-outs when a motor starts are a power problem, not a firmware problem.

## Pull-ups, buttons, long wires
- I2C: external pull-ups required; 4.7 k for 100 kHz short buses, 2.2 k for 400 kHz or more capacitance. Internal pulls (~45 k on ESP32) are too weak. Keep I2C under ~1 m; longer needs a bus extender or RS-485/CAN.
- Buttons: switch to GND with pull-up (internal is fine for short wires); debounce in firmware; 100 nF + Schmitt input for noisy panels. ESP32 GPIO34-39 have no internal pulls.
- Wires leaving the box (sensors in a garden, industrial inputs): series resistor 100-330 ohm, TVS or clamp diodes, optocoupler for 12/24 V signals, shielded cable, RS-485 for long runs.
- Floating inputs read random values and draw extra current in sleep: tie every unused input.

## Power supply and budget
- ESP32 needs a supply that can deliver >= 500 mA (datasheet) because Wi-Fi TX bursts are short and high. A USB port behind a thin cable or a breadboard rail fails this.
- Decoupling: 100 nF ceramic at every IC supply pin, plus 10-22 uF near the ESP32 module and bulk (100+ uF) where the supply enters the board.
- LDO choice: dropout must fit the input range. AMS1117-3.3 needs ~1 V+ headroom and wastes quiescent current: fine from 5 V USB, wrong from a single Li-ion cell (3.0-4.2 V). For batteries choose a low-dropout, low-Iq regulator whose current rating covers Wi-Fi peaks, or a buck-boost.
- Budget per mode, then size the battery:
  avg_mA = (I_active x t_active + I_sleep x t_sleep) / t_cycle; hours = capacity_mAh x 0.7 / avg_mA (0.7 for ageing, temperature, cutoff).
- Measure with a power profiler or a shunt + scope, not a multimeter on a sleeping/bursting device.
- Reverse-polarity protection on any user-connected supply (P-MOSFET or Schottky); polyfuse on outputs that leave the box.

## Li-ion / LiPo safety
- 1S cell: 3.0 V empty, 4.2 V full (check the cell; LiFePO4 is different: 3.65 V max). Charge only with a CC/CV charger IC; never "charge" from a plain 5 V rail.
- Protection: over-charge, over-discharge, over-current, short-circuit. TP4056 boards without the DW01 + dual-MOSFET section have none; use the protected version or a protected cell. TP4056 has no load sharing: running the device while charging confuses termination.
- Temperature (generic Li-ion, Battery University BU-410): charge only between 0 C and 45 C, discharge -20 C to 60 C; the cell's datasheet wins where it differs. Charging below freezing plates metallic lithium on the anode: lasting capacity loss and a higher failure risk, even though the pack seems to charge normally. Heat ages cells fast and raises risk. Algeria summer: a sealed box in direct sun, or a car dashboard, can exceed charge limits; add an NTC to the charger's TS pin or block charging in firmware above the cell's rated maximum, and shade/vent the enclosure.
- Battery voltage sense: high-value divider (e.g. 100 k / 100 k) + 100 nF to the ADC; switch it off with a MOSFET for uA budgets.
- No parallel cells of different charge; no unbalanced series packs without a BMS; reject swollen or dented cells; cheap 18650s often have a fraction of the printed capacity.
- Firmware: low-voltage cutoff (deep sleep below ~3.3 V under load), never PWM-charge, log temperature.

## Mains 230 V / 50 Hz (Algeria) and anything that can kill
- If the user is not qualified, the answer is: use a certified, enclosed product (smart plug, DIN-rail relay module, certified AC-DC module) and let the MCU control only low voltage. Say so plainly.
- Required for any mains-side design: fuse on Live, switch Live not Neutral, MOV for surges, creepage/clearance per the module's datasheet, enclosure with strain relief, earth on metal parts, protection by an RCD (differential breaker) upstream.
- Relay ratings: the resistive rating is not the motor/compressor/LED-driver rating; inrush and inductive loads need large derating or a contactor. Solid-state relays need heatsinks and leak current when off.
- No transformerless capacitive-dropper supplies where any low-voltage part is touchable; the "isolated" side is live.
- Measuring mains: CAT-rated meter and probes, one hand, never on an open board while powered by the user if unsure.
- Firmware layer only adds: safe default on boot (relay off, outputs pulled down, boot-glitch-free pins), watchdog that forces outputs safe, max-on timers for heaters/pumps, sensor plausibility checks. Hardware thermal fuses/cut-offs remain mandatory for heaters.

## Boot-time behaviour of pins
- Some ESP32 pins toggle or output signals during boot (UART0 TX/RX, several strapping pins). Never drive a relay, motor or heater from a pin whose boot state you have not checked on the chip's datasheet or with a scope.
- Configure output level before switching the pin to output (`gpio_set_level` then `gpio_set_direction`, or `digitalWrite` before `pinMode(OUTPUT)`), so it never glitches on.

## Before first power-on checklist
- [ ] Continuity: no short between 3.3 V, 5 V and GND.
- [ ] Supply measured unloaded and polarity checked.
- [ ] No 5 V on any 3.3 V MCU pin (measure module outputs).
- [ ] Every inductive load has its diode; drivers have gate/base pull-downs.
- [ ] Common ground between MCU, drivers and modules.
- [ ] Battery protected and charger correct for the chemistry.
- [ ] Mains section enclosed, fused, and not touched while powered.

## Sources
- ESP32 datasheet (electrical characteristics, drive strength, supply): https://documentation.espressif.com/esp32_datasheet_en.pdf
- SparkFun "Logic Levels" tutorial (facts only; license not stated on page): https://learn.sparkfun.com/tutorials/logic-levels/all
- RP2040 datasheet (pads and pin specifications): https://pip-assets.raspberrypi.com/categories/814-rp2040/documents/RP-008371-DS-2-rp2040-datasheet.pdf
- RP2350 A4 stepping and E9 erratum (Raspberry Pi): https://www.raspberrypi.com/news/rp2350-a4/
- Battery University BU-410, Li-ion charge/discharge temperature limits (facts only): https://batteryuniversity.com/article/bu-410-charging-at-high-and-low-temperatures
- Algeria mains 230 V / 50 Hz, plug types C and F (facts only): https://www.worldstandards.eu/electricity/plug-voltage-by-country/algeria/
