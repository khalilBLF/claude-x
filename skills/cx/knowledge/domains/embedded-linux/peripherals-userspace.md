# Peripherals from Linux userspace: device tree, GPIO, I2C, SPI, UART, PWM

> Read when: wiring sensors, relays, displays or buses to a Linux SBC: writing device tree overlays, editing Raspberry Pi `config.txt`, using libgpiod v2, `smbus2`, `spidev`, serial ports, PWM, or fixing permissions and Pi 5 (RP1) breakage. Electrical safety (voltages, currents, relays) lives in `../embedded-iot/hardware-safety.md`. Verified: 2026-12-19.

## 1. Decide: kernel driver or userspace?
| Need | Prefer | Why |
|---|---|---|
| Sensor with a mainline driver (BME280, many ADCs, RTCs, IMUs) | Device tree overlay + IIO/hwmon/rtc driver; read `/sys/bus/iio/devices/...` | Correct timing, power management, shared bus locking |
| Buttons, LEDs | `gpio-keys` (input events), `gpio-leds`/`pwm-leds` (sysfs LED class) | Debounce and triggers in kernel; survives app crashes |
| Simple relays, enable pins, one-off chips | libgpiod line request from the app | Easy, no kernel work |
| Precise waveforms (servo, LED strips, IR) | Hardware PWM, SPI/PIO-based drivers, or an MCU co-processor | Userspace timing jitter is milliseconds under load |
| Unsupported I2C/SPI chip | `smbus2`/`spidev` from userspace, later a driver if it ships widely | Fast iteration |

## 2. Device tree overlays
- The device tree describes hardware the kernel cannot probe. An overlay is a fragment applied on top of the base DTB at boot (Pi firmware `dtoverlay=`, U-Boot `fdt apply`, or merged at build time with `fdtoverlay`).
- Minimal overlay enabling an I2C sensor with a kernel driver:
```dts
/dts-v1/;
/plugin/;
/ {
    compatible = "brcm,bcm2712";               /* match your SoC (Pi 5); Pi 4 is "brcm,bcm2711" */
    fragment@0 {
        target = <&i2c1>;
        __overlay__ {
            #address-cells = <1>;
            #size-cells = <0>;
            status = "okay";
            pressure@76 {
                compatible = "bosch,bme280";
                reg = <0x76>;
            };
        };
    };
};
```
Build: `dtc -@ -I dts -O dtb -o bme280.dtbo bme280-overlay.dts`; install to `/boot/firmware/overlays/` and add `dtoverlay=bme280` to `/boot/firmware/config.txt` (Pi), or add it to `KERNEL_DEVICETREE`/the bootloader overlay list (Yocto/U-Boot).
- Check what the kernel actually got: `dtc -I fs -O dts /sys/firmware/devicetree/base | less` (or `/proc/device-tree`), `dmesg | grep -i -e bme280 -e i2c`, `ls /sys/bus/i2c/devices/`.
- The Pi firmware already ships many overlays (`/boot/firmware/overlays/README` lists parameters): use `dtoverlay=i2c-sensor,bme280` style parameters before writing your own.
- Labels (`&i2c1`) differ between SoCs and kernels; read the base `.dts` for your board instead of copying overlays from blog posts for another Pi.

## 3. Raspberry Pi `config.txt` essentials
Location: `/boot/firmware/config.txt` on current Raspberry Pi OS (older images used `/boot/config.txt`).
```ini
dtparam=i2c_arm=on        # I2C on header pins 3/5 -> /dev/i2c-1
dtparam=spi=on            # SPI0 -> /dev/spidev0.0, /dev/spidev0.1
enable_uart=1             # header UART; serial console controlled by cmdline.txt
dtoverlay=pwm-2chan       # hardware PWM on GPIO 18/19 (check overlay README for pins)
dtoverlay=gpio-shutdown   # button to GPIO3 for clean shutdown
```
- Conditional sections (`[pi4]`, `[pi5]`, `[all]`) let one image serve several boards.
- Serial console: remove `console=serial0,115200` from `cmdline.txt` when the app owns the UART.
- Pi 5: header GPIO, PWM, I2C, SPI and UART come from the RP1 I/O chip over PCIe. Libraries that wrote Pi 4 registers directly (`RPi.GPIO`, old `pigpio` daemon) do not work; `gpiozero` (lgpio backend), libgpiod and kernel drivers do. The header chip is `gpiochip0` (label `pinctrl-rp1`) on current kernels; early Pi 5 kernels exposed it as `gpiochip4`, so code that hardcoded either number breaks across updates.

## 4. GPIO with libgpiod v2
- Character device `/dev/gpiochipN`; a *line request* owns lines until released (closing the request or process exit returns them). Two processes cannot drive the same line: the second request fails with `EBUSY`, which is a feature.
- CLI (v2 syntax): `gpiodetect`; `gpioinfo -c gpiochip0`; `gpioset -c gpiochip0 17=1` (v2 holds the line until killed: `-z` daemonizes, `-p <period>` sets a minimum hold time, `-t` toggles, `-i` takes further set commands; lines can be given by name, e.g. `gpioset GPIO17=1`); `gpioget -c gpiochip0 27`; `gpiomon -c gpiochip0 -e falling 27`. v1 positional syntax (`gpioset gpiochip0 17=1`) differs; check `gpioset --version`.
- Python `gpiod` 2.x (PyPI 2.6.0, Nov 2026; libgpiod 2.3.2). Raspberry Pi OS blocks system-wide `pip install` (PEP 668, since Bookworm): use a venv, with `--system-site-packages` when you also need apt-installed `lgpio`/`rpi-lgpio`. Distro packages can still be libgpiod v1: check before copying v2 code. v2 API: `gpiod.request_lines(path, consumer=..., config={offset: gpiod.LineSettings(...)})` as a context manager; `set_value`, `get_value`, `set_values`/`get_values` for several lines; edge events via `LineSettings(edge_detection=Edge.BOTH, debounce_period=timedelta(milliseconds=10))` and `request.read_edge_events()` (block on the request's file descriptor with `select`/`poll` to wait with a timeout).
- C: `gpiod_chip_open`, `gpiod_line_settings_new`, `gpiod_line_config_add_line_settings`, `gpiod_chip_request_lines`, `gpiod_line_request_set_value`; free every object; check return values.
- Line names: boards with `gpio-line-names` in their device tree let you look up `GPIO17` by name (`gpiofind` in v1, `gpioinfo` names in v2): more robust than offsets across board revisions.
- Active-low and bias: set `active_low=True` and `bias=Bias.PULL_UP` in `LineSettings` rather than inverting in app code; whether bias is supported depends on the pin controller.
- Default state at boot: a line is not under your control until the app starts; for relays that must be off at boot, set the pin state in the device tree (`gpio-hog`) or Pi `config.txt` (`gpio=17=op,dl`) and choose hardware with safe defaults (pull-down on the driver input).

## 5. I2C
- Enable the bus, then `i2cdetect -y 1` (address map; `UU` = claimed by a kernel driver, which is fine). Some devices only ACK reads; `i2cdetect -r` changes the probe method.
- Python: `smbus2.SMBus(1)` as a context manager; `read_i2c_block_data(addr, reg, n)`, `write_byte_data(addr, reg, val)`; use `i2c_rdwr` with `i2c_msg` for devices that need repeated-start transactions without SMBus framing.
- Bus speed: default 100 kHz; `dtparam=i2c_arm_baudrate=400000` for fast mode when all devices and wiring support it.
- Errors: `OSError: [Errno 121] Remote I/O error` = no ACK (address, wiring, power, missing pull-ups, device busy/clock stretching). Pull-ups are usually on the Pi side (1.8 kΩ on GPIO2/3 of the Pi header); do not add 5 V pull-ups: the Pi GPIOs are 3.3 V only.
- Two drivers on one device (kernel driver bound + userspace access) race: unbind the driver or use its sysfs/IIO interface.

## 6. SPI
- `/dev/spidevB.C` (bus, chip select). Python `spidev`: `spi.open(0, 0); spi.max_speed_hz = 1_000_000; spi.mode = 0; spi.xfer2([...])`.
- Mode (CPOL/CPHA), bit order and max clock come from the device datasheet; start slow (1 MHz), raise after verifying with a logic analyser.
- Transfer size limit: spidev has a default buffer size (module parameter `bufsiz`, 4096 bytes by default); larger transfers fail or need the parameter raised.
- Displays and LED strips: prefer kernel drivers (fbtft/DRM tiny drivers, SPI-based LED drivers) or DMA-capable libraries; Python loops are too slow for full-frame refreshes.

## 7. UART
- Pi names: `/dev/serial0` symlinks to the header UART (which hardware UART depends on model and Bluetooth config). Pi 3/4: the full PL011 is used by Bluetooth unless `dtoverlay=disable-bt` (or `miniuart-bt`); the mini UART's baud tracks the core clock.
- Python `pyserial`: `serial.Serial("/dev/serial0", 115200, timeout=0.5)`; always set a timeout; frame protocols with length + CRC; never `readline()` without a timeout on a device that may go silent.
- USB-serial adapters: name them by `/dev/serial/by-id/...` (stable) instead of `/dev/ttyUSB0` (order changes with plug order) or write a udev rule with a symlink.
- Users need the `dialout` group; ModemManager may probe new serial ports and steal bytes: mask it or add a udev `ID_MM_DEVICE_IGNORE=1` rule on devices that do not need it.

## 8. PWM
- Hardware PWM via overlay exposes `/sys/class/pwm/pwmchipN/`: `echo 0 > export`, then `period` and `duty_cycle` in nanoseconds, then `enable`. Pi 5 has its own PWM channel mapping on RP1: check the overlay README for the model.
- Servos need 50 Hz (20 ms period) and 1-2 ms pulses; software PWM from Python jitters visibly. Use hardware PWM, a PCA9685-style I2C PWM board, or an MCU.

## 9. Permissions and udev
- Groups on Raspberry Pi OS: `gpio`, `i2c`, `spi`, `dialout`, `video`; add the service user to the needed groups (`SupplementaryGroups=` in the unit) instead of running as root.
- Custom images: udev rules, e.g. `SUBSYSTEM=="gpio", KERNEL=="gpiochip*", GROUP="gpio", MODE="0660"`; reload with `udevadm control --reload && udevadm trigger`.
- `/dev/mem` access requires root and maps physical memory: never needed for GPIO on current kernels; remove code that uses it.

## 10. Symptom -> first checks
| Symptom | First checks |
|---|---|
| `Device or resource busy` requesting a line | Another process or kernel driver holds it: `gpioinfo` shows the consumer |
| Line request works but pin does not move | Wrong chip (Pi 5 header is RP1), pin muxed to another function by an overlay, `active_low` mismatch |
| Button events bounce or miss | Missing pull-up/bias, no debounce period, polling instead of edge events |
| `Errno 121` on I2C | Address (7-bit vs 8-bit datasheet notation), wiring, power, pull-ups |
| SPI reads all 0xFF/0x00 | Mode, CS line, MISO wiring, clock too fast, device not powered |
| Garbled UART | Baud mismatch, mini UART clock scaling, Bluetooth owning the PL011, console still on the port |
| Works as root only | Group membership, udev rule, unit `User=` without `SupplementaryGroups=` |

## Sources
- https://pypi.org/project/gpiod/ (Python gpiod v2 request API, 2.6.0)
- https://www.raspberrypi.com/news/using-python-with-virtual-environments-the-magpi-148/ (PEP 668 on Raspberry Pi OS)
- https://github.com/raspberrypi/linux/pull/6144 (Pi 5 RP1 gpiochip0 alias)
- https://www.raspberrypi.com/documentation/computers/configuration.html (config file locations)
Facts only; prose and code are original.
