# Embedded Linux (Raspberry Pi, SBCs, Yocto, Buildroot)

> Load when: Linux on a device: Raspberry Pi/CM4/CM5, BeagleBone, i.MX, Rockchip, Jetson; `config.txt`/`cmdline.txt`, device tree (`*.dts`, `*.dtbo`, `dtoverlay=`), Yocto (`*.bb`, `*.bbappend`, `local.conf`, `meta-*`), Buildroot (`*_defconfig`, `BR2_*`), U-Boot, OTA (RAUC, SWUpdate, Mender), read-only rootfs, SD wear, systemd units on devices, libgpiod/`smbus2`/`spidev`, cross-compiling for ARM. Skip: MCU firmware/RTOS (`embedded-iot`), servers (`linux-servers-networking`), ROS nodes (`robotics-ros`). Verified: 2026-12-21.

## Inspect first
1. Board and kernel: `cat /proc/device-tree/model; uname -a; cat /etc/os-release`. Raspberry Pi 5 GPIO lives on RP1, a different chip from Pi 4.
2. Image origin: Raspberry Pi OS/Debian (apt, mutable; Bookworm or Trixie, no supported in-place upgrade between them) vs Yocto (`bitbake-layers show-layers`, `LAYERSERIES_COMPAT`) vs Buildroot (`BR2_` version).
3. Storage: SD, eMMC, NVMe, raw NAND (UBI/UBIFS). `lsblk -o NAME,SIZE,FSTYPE,MOUNTPOINTS`, `findmnt /`: is `/` read-only? where do writes go (logs, DBs, swap)?
4. Boot chain: Pi firmware (`/boot/firmware/config.txt`, `cmdline.txt`, `autoboot.txt`) or U-Boot (`fw_printenv`, `bootcount`, `bootlimit`), secure boot state.
5. Update path: RAUC/SWUpdate/Mender, container updates, or "ssh and apt upgrade" (= no update path).
6. Hardware access in code: `/sys/class/gpio` (deprecated), `/dev/gpiochipN` + libgpiod, `/dev/i2c-N`, `/dev/spidevB.C`, `/dev/mem` (dangerous), and which user runs it.
7. Services: `systemctl list-units --type=service`, watchdog and restart policy, `systemd-analyze blame`.
8. Power: clean shutdown path? brown-outs? Pi `vcgencmd get_throttled`: `0x1` under-voltage now, `0x10000` it happened since boot, `0x4`/`0x40000` throttled, `0x8` soft temperature limit.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Prototype / < 50 units | Raspberry Pi OS Lite (Debian-based), `config.txt` overlays, systemd services | Fleet or certification: build your own image |
| Product image | Yocto 6.0 Wrynose (LTS to 2030-04, 6.0.5) or Scarthgap 5.0 (LTS to 2028-04, 5.0.22). Kirkstone 4.0 ended 2026-04-27: BSPs still on it get no community fixes | Buildroot for a small single-purpose image without package management |
| Buildroot | 2025.02.x LTS (3 years, 2025.02.21); next LTS 2027.02 | Latest quarterly (2026.11) when you need newer packages and will track it |
| Kernel | Vendor BSP on a kernel.org LTS (6.18 or 6.12, EOL Dec 2028) | CIP SLTS (10 years, 6.12-cip to mid-2035) for industrial lifetimes |
| OTA | A/B (symmetric) image updates with bootloader fallback: RAUC 1.15.2 (verity bundles), SWUpdate 2026.12, or Mender Client 6.0 | Single-partition only with recovery partition and tested rollback; never `apt upgrade` as fleet OTA |
| Root filesystem | Read-only rootfs (ext4 ro or squashfs + dm-verity) + separate `/data` partition | Dev images rw |
| Logs | journald `Storage=volatile` (RAM) with `RuntimeMaxUse`, ship logs off-device | Persistent with `SystemMaxUse` cap on eMMC/NVMe |
| GPIO | libgpiod v2 (C `libgpiod`, Python `gpiod` 2.x, CLI `gpioset`/`gpioget`/`gpiomon`); `gpiozero` for Pi prototypes | Kernel driver (gpio-keys, leds-gpio, pwm) for anything timing- or boot-critical |
| I2C/SPI | Kernel driver via device tree overlay when one exists (IIO, hwmon, rtc) | Userspace `smbus2`/`spidev` for unsupported parts |
| Process supervision | systemd unit, `Restart=on-failure`, `WatchdogSec=` + `sd_notify`, `RuntimeWatchdogSec=` for the hardware watchdog | busybox init on tiny Buildroot images |
| Cross-compile | Yocto SDK (`bitbake <image> -c populate_sdk`) or Buildroot toolchain; Go `GOOS=linux GOARCH=arm64`; Rust target + target linker | Build on device only for one-offs |

## Rules
1. Minimise flash writes: no swap on SD, `noatime`, logs in RAM, databases on a partition tuned for writes; consumer SD wear-levels poorly and dies from small writes.
2. Assume power is cut at any moment: read-only root, atomic file replace, journaling data partition.
3. Updates are A/B and atomic: write the inactive slot, switch once, boot with a try counter, mark good only after a health check, fall back automatically.
4. Sign update bundles and verify on device before install; restrict accepted signers, because an update channel is root code execution.
5. Use libgpiod (`/dev/gpiochipN`), finding chips by label and lines by name: sysfs GPIO is deprecated and numbers change (Pi 5's header chip moved from `gpiochip4` to `gpiochip0`).
6. Describe hardware in device tree overlays and let kernel drivers own it; never poke registers through `/dev/mem` (root, races drivers).
7. Every long-running program is a systemd unit with a non-root user in the right groups (`gpio`, `i2c`, `spi`, `dialout`), `Restart=`, and a watchdog it pets only when healthy.
8. Pin everything that makes the image (layer commits, `SRCREV`s, Buildroot version, toolchain); no `${AUTOREV}`/`latest`: fleets must rebuild years later.
9. Production images ship without debug logins: no empty root password, no `debug-tweaks`, console off or protected.
10. Per-device identity and secrets are provisioned at manufacture or first boot (TPM/secure element if present), never in the shared image.
11. Read the SoC's power and thermal limits: Pi 5 throttles when hot or under-volted, and on anything but a 5 V 5 A supply limits downstream USB to 600 mA (1.6 A with 5 A); check `get_throttled` before blaming software.
12. Without an RTC, time is invalid at boot: TLS fails until NTP syncs; order such services `After=time-sync.target`.
13. Take every stable/LTS kernel update for the branch you ship: the kernel CNA assigns CVEs to nearly every fix and advises against cherry-picking, so CVE-by-CVE triage cannot keep up.

**Expert moves.**
- Budget flash writes: `/proc/diskstats` sectors written per hour x lifetime before choosing SD vs eMMC/NVMe or industrial pSLC.
- Make the data partition the only writable thing; put `/etc` changes in an overlay or bind mounts from `/data`; then factory reset is "format /data".
- Mark-good health checks cover what customers need (app up, network and update server reachable), not "booted".
- Keep the update client and trust anchors in both slots; ship a deliberately broken build to a bench device every release.
- Kernel drivers over userspace bit-banging: a 1 kHz Python loop jitters by milliseconds; hard timing goes to hardware PWM, SPI DMA or an MCU co-processor.
- On Yocto, share `sstate-cache` and `DL_DIR` across builds/CI with a hash equivalence server; first builds take hours, incremental ones minutes.
- Treat the board vendor's BSP kernel as a liability: track how far it is from mainline LTS and whether security fixes land.

## Patterns
**Device service (systemd, with watchdog).**
```ini
[Unit]
Description=Sensor gateway
After=network-online.target time-sync.target
Wants=network-online.target
StartLimitIntervalSec=0
[Service]
Type=notify
User=gateway
SupplementaryGroups=gpio i2c
ExecStart=/usr/bin/gateway --config /data/gateway.toml
Restart=on-failure
RestartSec=2
WatchdogSec=30
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=/data/gateway
[Install]
WantedBy=multi-user.target
```
The app calls `sd_notify("READY=1")` once initialised and `WATCHDOG=1` from its main loop only while healthy (Python: socket write to `$NOTIFY_SOCKET`). Notifications are accepted from the main PID only: a shell wrapper must `exec` the app, or set `NotifyAccess=all`. Without `RestartSec` (100 ms default) and `StartLimitIntervalSec=0`, five fast failures (5 in 10 s) leave the unit dead until reboot.

**GPIO with libgpiod v2 (Python `gpiod` 2.x).**
```python
import glob, gpiod
from gpiod.line import Direction, Value

def chip_by_label(prefix: str) -> str:            # pick the chip by label, never by number
    for path in sorted(glob.glob("/dev/gpiochip*")):
        with gpiod.Chip(path) as chip:
            if chip.get_info().label.startswith(prefix):
                return path
    raise RuntimeError(f"no gpiochip labelled {prefix}*")

with gpiod.request_lines(chip_by_label("pinctrl-rp1"), consumer="relay",
        config={17: gpiod.LineSettings(direction=Direction.OUTPUT, output_value=Value.INACTIVE)}) as req:
    req.set_value(17, Value.ACTIVE)
```
For buttons request `edge_detection=Edge.FALLING` with `debounce_period` and block on `req.read_edge_events()` instead of polling. Check labels on the target with `gpiodetect` (Pi 4: `pinctrl-bcm2711`, Pi 5: `pinctrl-rp1`); this is the v2 API, v1 code (`gpiod.Chip(...).get_line()`) does not run on it.

**Read-only root.** Prototype: `raspi-config` -> Performance -> Overlay file system. Product: Yocto `IMAGE_FEATURES += "read-only-rootfs"` (+ `overlayfs-etc`), `/data` with `noatime`; config writes are `tmp + fsync + rename + fsync(dir)`.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| SD card read-only or corrupt after months | Write wear (logs, swap, DB) and power cuts | Volatile journal, no swap, ro root, `/data` on durable storage, industrial card/eMMC |
| `FileNotFoundError: /dev/gpiochip4` on Pi 5 after update | RP1 header chip renamed to `gpiochip0` | Look up chip by label (`pinctrl-rp1`); `gpiodetect` |
| `echo 17 > /sys/class/gpio/export` fails or wrong pin | sysfs GPIO deprecated; global numbers offset per kernel | libgpiod with chip + offset |
| `RPi.GPIO` errors on Pi 5 | Library targets the old SoC registers | `gpiozero` (lgpio backend), `gpiod`, or `rpi-lgpio` shim |
| I2C device missing in `i2cdetect -y 1` | Bus not enabled (`dtparam=i2c_arm=on`), wiring/pull-ups, wrong address | Enable overlay, check 3.3 V and pull-ups, scan both buses |
| Device stuck in reboot loop after OTA | New slot fails, no try counter/fallback | Bootloader boot counter + mark-good after health check |
| Fleet bricked by update | Unsigned/unverified bundle, or single-slot write interrupted | Signed A/B bundles, verity format, staged rollout |
| TLS fails right after boot | No RTC, clock at 1970 | Wait for `time-sync.target`, RTC, or fake-hwclock as a floor |
| Random crashes under load | Under-voltage or thermal throttling | `get_throttled`, Pi 5: 5 V 5 A PSU, active cooling |
| Cross-compiled binary: `GLIBC_2.xx not found` | Built against newer glibc than target | Build with the target SDK/sysroot or static/musl |
| `Illegal instruction` on Pi Zero/1 | Built for ARMv7/v8; Pi Zero/1 are ARMv6 | Target armv6 (Pi OS armhf is ARMv6 hard-float) |
| Yocto build differs between machines | `AUTOREV`, unpinned layers, host contamination | Pin `SRCREV`s and layer commits, `buildhistory`, CI from clean |
| BitBake parse errors in an old layer (`_append`, `RDEPENDS_${PN}`) | Pre-Honister override syntax | `:append`, `RDEPENDS:${PN}`; `scripts/contrib/convert-overrides.py` |
| `pip install` fails: `externally-managed-environment` | PEP 668 on Raspberry Pi OS since Bookworm | venv (`--system-site-packages` for apt GPIO libs) or apt packages |
| Watchdog kills a notify service that does ping | Pings come from a child of a shell wrapper | `exec` the binary or `NotifyAccess=all` |
| USB disk/modem resets on Pi 5 | Non-5 A supply: downstream USB capped at 600 mA | 5 V 5 A USB-PD supply or powered hub |

## Security
Baseline hardening of Linux hosts: `../linux-servers-networking/hardening-checklist.md`. Device-specific:
- No default or shared passwords; per-device credentials; SSH keys only.
- Signed updates with restricted signer certificates (RAUC `allowed-signer-cns` since 1.15); prefer RAUC verity bundles (1.15.2 fixed CVE-2026-34155 for plain bundles over 2 GiB).
- Secure/verified boot where the SoC supports it; dm-verity for ro root; disable U-Boot console interruption in production (`bootdelay=-2` or env lock). Pi 4/5 secure boot writes the hash of your RSA-2048 key into OTP (one-time, cannot be undone): only on the owner's explicit yes, via Raspberry Pi's Secure Boot Provisioner.
- Serial console and JTAG disabled or authenticated in production; services as dedicated users with sandboxing, GPIO via udev groups, not root.
- Keep the update client, kernel and OpenSSL patched; Yocto 6.0 replaced `cve-check` with `sbom-cve-check` and emits SPDX 3.0 SBOMs: publish them per release (EU CRA readiness).

## Performance
- Boot time: `systemd-analyze critical-chain`, mask unused units, avoid `systemd-networkd-wait-online` unless needed, initramfs only when required.
- CPU: governor (`schedutil`) vs fixed performance for latency; `isolcpus` + `SCHED_FIFO` for soft real-time; PREEMPT_RT is mainline since Linux 6.12. Prove latency with `cyclictest` under `stress-ng` load (worst case, not average); zram, never swap on flash.
- I/O: batch writes, larger commit intervals on data partitions, f2fs or ext4 tuned for flash; measure with `iostat -dx 5` and `/proc/diskstats`.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Device tree overlay builds | `dtc -@ -I dts -O dtb -o my.dtbo my-overlay.dts` (warnings reviewed) | PASS/FAIL |
| Overlay applies | `fdtoverlay -i base.dtb -o out.dtb my.dtbo`; on device `ls /proc/device-tree/...` | PASS/FAIL |
| GPIO lines | `gpiodetect`, `gpioinfo <chip>` show expected labels/consumers | PASS/FAIL |
| Buses | `i2cdetect -y 1`, `ls /dev/spidev*` | device present |
| Units | `systemd-analyze verify app.service`, `systemd-analyze security app.service` | no errors |
| Image build | `bitbake <image>`; `bitbake -c testimage <image>` (QEMU) / Buildroot `make` + `qemu-system-aarch64` | PASS/FAIL |
| OTA bundle | `rauc info bundle.raucb` (signature, compatible); SWUpdate `swupdate -c -i image.swu` | PASS/FAIL |
| Rollback | Install a deliberately failing image on a bench device; it must fall back | PASS/FAIL |
| Power-cut | 100+ random power cuts during writes/updates on a bench rig; always boots | PASS/FAIL |
| Flash wear | Sectors written/hour from `/proc/diskstats` x lifetime < card endurance | within budget |
Hardware steps are `NOT_RUN(unavailable)` in a sandbox: give the user the exact commands.

## Review checklist
- [ ] Root read-only (or a plan), writable data isolated, no swap on SD, volatile or capped logs; power-cut tested.
- [ ] A/B signed updates with boot counter, post-boot health check, rollback proven on a bench device.
- [ ] No empty/default passwords, debug image features or open consoles in production configs.
- [ ] GPIO via libgpiod by chip label; hardware in device tree; no sysfs GPIO or `/dev/mem`.
- [ ] Services non-root, sandboxed, `RestartSec` + start limit set, watchdog pinged by the main PID.
- [ ] Layers, `SRCREV`s, release and kernel LTS pinned; cross-compiled against the target sysroot and arch.

## Go deeper
- `yocto-buildroot.md`: open for Yocto Wrynose/Scarthgap layers and recipes, `devtool`, sstate, SBOM/CVE, Buildroot LTS workflow, choosing between them, cross-compiling.
- `ota-storage-boot.md`: open for A/B updates (RAUC, SWUpdate, Mender), U-Boot counters, Pi `tryboot`, read-only rootfs, flash wear, power-loss safe writes.
- `peripherals-userspace.md`: open for device tree overlays, Pi `config.txt`, libgpiod v2, I2C/SPI/UART/PWM from userspace, udev permissions, Pi 5/RP1 traps.

## Sources
- Yocto releases: https://endoflife.date/yocto ; Wrynose 6.0: https://www.cnx-software.com/2026/05/14/yocto-project-6-0-wrynose-released-with-linux-6-18-lts/
- Buildroot LTS: https://buildroot.org/lts.html ; RAUC: https://rauc.readthedocs.io/en/stable/changes.html ; Mender Client 6.0: https://mender.io/blog/mender-client-6.0-released
- Kernel LTS: https://www.kernel.org/category/releases.html ; kernel CVEs: https://docs.kernel.org/process/cve.html ; CIP SLTS: https://cip-project.org/blog/2025/05/26/cip-is-now-supporting-five-slts-kernels
- Pi docs: https://www.raspberrypi.com/documentation/computers/configuration.html ; secure boot: https://www.raspberrypi.com/documentation/security/security-architecture.html
- systemd.service: https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html
