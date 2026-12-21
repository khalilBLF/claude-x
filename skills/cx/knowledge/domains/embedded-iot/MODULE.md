# Embedded firmware and IoT

> Load when: microcontroller firmware or connected devices: `platformio.ini`, `*.ino`, `sdkconfig*`, `idf_component.yml`, `partitions.csv`, `prj.conf`/`west.yml`, `*.ioc`, `pico_sdk_import.cmake`, MicroPython `boot.py`/`main.py`, Rust `esp-hal`/`embassy-*`/`memory.x`; ESP32, Arduino, RP2040/RP2350, STM32, nRF52, MQTT/TLS on a device, BLE, OTA, deep sleep. Skip: Linux SBC user space (`embedded-linux`), cloud backends. Verified: 2026-12-21.

## Inspect first
1. Build config: `platformio.ini` (pinned `platform`, `board`, `board_build.partitions`, `lib_deps`), or `sdkconfig.defaults` + `idf_component.yml` + `dependencies.lock`, `west.yml`/`prj.conf`, `*.ioc`.
2. Installed versions (`pio pkg list`, `idf.py --version`, `west --version`, `kit/stack.mjs`) beat memory: Arduino-ESP32 2.x/3.x/4.x APIs differ.
3. Exact chip, revision and module (ESP32 vs S3/C3/C6; flash/PSRAM size; RP2350 stepping): datasheet pin table before any GPIO.
4. What is wired: voltages, currents, pull-ups, power source. Ask if unknown; wiring errors look like firmware bugs.
5. `partitions.csv` vs flash size: OTA slots present, app fits with 10%+ headroom.
6. The crash log plus the ELF of the same build (`.pio/build/<env>/firmware.elf`, `build/<app>.elf`).
7. Hardware reachability: `ls /dev/ttyUSB* /dev/ttyACM* 2>/dev/null`. Empty in a sandbox: no flashing, serial or HIL.

## Defaults (versions verified 2026-12)
| Choice | Default | When to deviate |
|---|---|---|
| Wi-Fi/BLE MCU | ESP32-S3 (PSRAM, native USB) | C3: cheapest, no FPU. C6: Wi-Fi 6 + Thread/Zigbee. C5: 5 GHz. P4: HMI/camera, no radio. Classic ESP32: BT Classic |
| No radio, precise I/O | RP2040/RP2350 (PIO, cheap) | STM32: industrial temp, CAN, analog, low power |
| Low-power BLE | nRF52840/nRF54 + nRF Connect SDK 3.4 LTS | ESP32-C3/C6 if Wi-Fi needed |
| 5 V AVR (Uno/Nano) | Teaching or existing 5 V shields | New designs: 3.3 V MCU |
| ESP32 framework | ESP-IDF 6.1.x for products | Arduino-ESP32 4.0.0 (on IDF 6.1.1) for prototypes/library reuse; or Arduino as IDF component |
| ESP32 build | PlatformIO `platform-espressif32` 9.0.0 pinned | `idf.py` + EIM installer for pure IDF |
| Other RTOS | FreeRTOS / Zephyr 4.5.x (LTS 3.7 to 2029-07; 4.6 = LTS4, Apr 2027) | Superloop for tiny jobs |
| Pico | Pico SDK 2.3.1 + picotool | arduino-pico (earlephilhower) core for Arduino libs |
| STM32 | CubeIDE 2.x + standalone CubeMX; HAL, LL for hot paths | STM32Cube for VS Code, Zephyr |
| MicroPython | v1.29 for prototypes/teaching | Not for hard real-time |
| Storage | NVS (small key/values), LittleFS (files) | SPIFFS only in legacy projects |
| Messaging | MQTT over TLS 8883, QoS 1, LWT | ESP-NOW: local, no AP. LoRa: km range, bytes/min. BLE: phone |
| Tests | Unity via `pio test -e native` for logic | Wokwi CI / QEMU for firmware-level, HIL on the user's bench |

Algeria context: local parts are clones (ESP32 DevKit, C3 SuperMini, Uno/Nano, DHT, 5 V relay boards, TP4056). Check the USB-UART driver (CH340/CP2102), real flash size (`esptool.py flash_id`); prefer SHT3x/BME280 over DHT. Mains 230 V/50 Hz: `hardware-safety.md`.

## Rules
1. Never block the loop or a task with long `delay()`/busy-waits: `millis()`/`esp_timer` state machines, or tasks blocking on queues/notifications.
2. Compare times with unsigned subtraction: `(uint32_t)(millis() - start) >= period`. `millis() > start + period` breaks at the 49.7-day wrap.
3. ISRs: short, `IRAM_ATTR` on them and callees (data `DRAM_ATTR`) on ESP32, only `...FromISR` calls, no print/malloc/delay/float; hand off via queue or notification + `portYIELD_FROM_ISR`.
4. Keep the task watchdog on; critical tasks subscribe and reset only after real progress, never from a timer ISR or idle helper.
5. No heap allocation in steady state: allocate at init, reuse buffers, no `String` building in loops; track the largest free block, not only free heap.
6. Before using any GPIO, check: strapping role, input-only, flash/PSRAM use, ADC unit (ESP32 ADC2 vs Wi-Fi), boot glitches, 3.3 V maximum (no 5 V on ESP32/RP2040/nRF).
7. Flash is finite: write only on change, coalesce, estimate writes/day x lifetime vs endurance.
8. OTA = two app slots + rollback + image signature check + HTTPS + mark-valid only after a self-test. One-slot OTA is not OTA. IDF 6.2 enables rollback by default but confirms on startup: products set `..._ROLLBACK_CONFIRM_BY_APP`.
9. Every network call has a timeout; reconnect with exponential backoff + full jitter; local function keeps working offline. Library defaults bite: PubSubClient 256 B buffer and QoS 0 publish only; esp-mqtt drops offline QoS 1 after 30 s (`device-cloud-link.md`).
10. Pin platform/framework, exact `lib_deps`, commit `dependencies.lock`/`Cargo.lock`. Unpinned `platform = espressif32` silently changes core majors.
11. Treat radio, serial and MQTT input as hostile: bounds-check lengths, `snprintf` not `sprintf`, fixed-size parsers.
12. Never burn eFuses, enable secure boot or flash-encryption release mode without the user's explicit yes: irreversible, a mistake bricks the chip.
13. Firmware is never the only safety layer for heat, mains, motors or batteries: hardware fuses, thermal cut-offs and protection ICs come first.
14. No "works on the device" without a run on the device. Without hardware: build + host tests + simulator; HIL = `NOT_RUN(unavailable)`.

Expert moves:
- Budget first: mAh/day from duty cycle, flash writes/day x years vs endurance, 25% stack/heap margin, worst-case ISR latency (us).
- Ship the field-failure path: reset reason, retained-RAM breadcrumbs, crash upload, crash-loop safe mode (`fault-triage-and-field-debug.md`).
- Decode, never guess: fault registers/backtrace vs the exact ELF, on the release build.
- One owner task per peripheral behind a bounded queue; no bus shared via locks across tasks/ISRs.
- Prove timing with a GPIO toggle on a logic analyzer; logs shift it.
- Staged OTA 1% -> 10% -> 100%, auto-halt when crash/rollback rate beats the previous version; anti-rollback eFuse bumps only for security fixes (ESP32-C2 has 4).
- C/IDF vs `no_std` Rust: decided by the stacks you need (Matter, certified Wi-Fi), not taste.

## Patterns
- ISR -> task: `vTaskNotifyGiveFromISR(worker, &woken); portYIELD_FROM_ISR(woken);` in the ISR, `ulTaskNotifyTake(pdTRUE, portMAX_DELAY)` in the task (`rtos-concurrency.md`).
- Task stacks: IDF `xTaskCreate` depth is BYTES (vanilla FreeRTOS: words); size from `uxTaskGetStackHighWaterMark()` at worst load + 25%. Arduino `loop()` runs on core 1.
- Debounce: ignore edges 20-50 ms after a change, or sample every 5 ms and require N equal reads.
- Testable split: pure logic (parsers, state machines, math) in `lib/` with no `Arduino.h`/IDF includes, behind small HAL interfaces; `[env:native]` with `platform = native`, `test_framework = unity`, `-Wall -Wextra -Werror`.
- Deep sleep: state in `RTC_DATA_ATTR`/NVS; isolate unused RTC GPIOs; sensors on a switched rail.
- ADC: calibration API, median of samples, avoid the non-linear ends; precision needs an external ADC.
- MQTT: client ID from eFuse MAC, retained LWT `online=false`, retained state (never retained commands), `org/site/device/kind` topics, QoS 1 + dedupe, commands acked on a reply topic.
- Provisioning: no hardcoded SSIDs; BLE/SoftAP `network_provisioning` security 1 (PoP) or 2, time-limited; factory reset by long press.
- API moves (`esp32.md`): core 3.x `ledcAttach(pin, freq, bits)`, `timerBegin(freqHz)`; core 4.0 = IDF 6.1.1; IDF 6 removed legacy ADC/DAC/I2S/PCNT/MCPWM/RMT drivers, warnings = errors, Picolibc, MbedTLS 4/PSA, cJSON/esp-mqtt in the Registry.
- Ticks are not ms: IDF defaults to `CONFIG_FREERTOS_HZ=100` (`vTaskDelay(1000)` = 10 s), Arduino-ESP32 to 1000. Always `pdMS_TO_TICKS(ms)`.

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| Resets when Wi-Fi starts, "Brownout detector was triggered" | Supply sags on TX bursts: thin cable, weak LDO, no bulk cap | 500 mA+ supply, 10-100 uF at the module, short cable. Never disable brownout |
| Will not boot or flash once a part is wired | Strapping pin held (ESP32 GPIO0/2/5/12/15; GPIO12 high selects 1.8 V flash) | Move the part, or make its idle level match the strap |
| `task_wdt: Task watchdog got triggered` | Loop or task never yields; blocking I/O | Yield (`vTaskDelay`), split work, timeouts |
| Guru Meditation `LoadProhibited`, `EXCVADDR` near 0 | NULL/freed pointer | Decode with the same ELF; fix ownership |
| "A stack overflow in task X" / "Stack canary watchpoint" | Task stack too small (bytes in IDF) | Raise stack per high-water mark; big buffers off stack |
| Crash only during flash write/OTA ("Cache error") | ISR or its data in flash while cache disabled | `IRAM_ATTR`, `DRAM_ATTR`, `ESP_INTR_FLAG_IRAM` |
| ADC2 reads time out with Wi-Fi on (ESP32) | ADC2 shared with Wi-Fi | Use ADC1 pins (GPIO32-39) |
| Fine for hours, then malloc fails | Heap fragmentation | Preallocate, no `String`, log largest block |
| I2C device missing or bus hangs | No pull-ups, 5 V pull-ups, wrong address (7 vs 8-bit), stuck SDA | 2.2-10 k to 3.3 V, scan, 9-clock bus recovery, timeouts |
| `ledcSetup`/`timerAlarmWrite` not declared | Core 2.x code on core 3.x/4.x | Port (`esp32.md`) or pin the old platform |
| Deep sleep draws mA, not uA | Dev-board LDO/USB chip/LED, floating pins, powered sensor | Bare module, isolate GPIOs, switch sensor power |
| Relay/motor switching resets the board | Back-EMF, ground bounce | Flyback diode, driver, own supply |
| OTA image always rolls back | App never calls `esp_ota_mark_app_valid_cancel_rollback()` | Mark valid after self-test passes |
| Bad OTA never rolls back (IDF 6.2) | Default confirm-on-startup marks valid before `app_main` | `CONFIG_BOOTLOADER_APP_ROLLBACK_CONFIRM_BY_APP` |
| MQTT drops every 1-3 min, or two devices kick each other | Keep-alive above NAT timeout / loop blocked > 1.5x keep-alive / duplicate client ID | Shorter keep-alive, non-blocking loop, ID from eFuse MAC |
| Large MQTT publish silently missing | PubSubClient buffer 256 B incl. header | `setBufferSize()`, check `publish()` return |
| "could not open port" / downloads hang (sandbox) | No USB device or network | `NOT_RUN(unavailable)`; build + native tests; user flashes |
| HardFault/`IMPRECISERR`, crash moves when a print is added | Corruption, overflow, buffered bus write | `fault-triage-and-field-debug.md` |

## Security
General: `../security/MODULE.md`.
- Readout/cloning: flash encryption + Secure Boot v2 + NVS encryption in production; development mode first, release mode only on the owner's yes (rule 12).
- Malicious OTA: signed images (minimum `CONFIG_SECURE_SIGNED_APPS_NO_SECURE_BOOT`), HTTPS with the CA bundle (never `setInsecure()`), version check; anti-rollback `secure_version` (finite eFuse steps, `esp32.md`).
- Per-device revocable credentials (client certs, key in DS peripheral/secure element when stakes are high); broker ACLs per device, no anonymous MQTT.
- Local surface: no default AP password, time-limited provisioning, JTAG/UART download off in production where possible, no debug shells in release.
- IDF mbedTLS skips certificate dates by default (`CONFIG_MBEDTLS_HAVE_TIME_DATE=n`); enabling it needs SNTP/RTC time before the first handshake. Pin the CA, never the leaf.
- Products sold in the EU: RED delegated act (EN 18031-1/-2/-3) applies since 2025-08-01; CRA vulnerability/incident reporting since 2026-09-11, full CRA from 2027-12-11 (SBOM, support period). UK PSTI bans universal default passwords (`device-cloud-link.md`).

## Performance
Measure first: `esp_timer_get_time()` deltas, `vTaskGetRunTimeStats()`, `heap_caps_get_largest_free_block()`, `idf.py size-components`, logic analyzer for bus timing, power profiler (PPK2) for current.
- DMA for SPI displays, I2S audio, ADC continuous; PIO on RP2040/RP2350 for custom protocols (WS2812, extra UARTs).
- Hot ISR/code in IRAM; big buffers in PSRAM only when bandwidth allows (slower, not DMA-capable on every chip).
- No FPU (RP2040, ESP32-C3): fixed-point in hot paths; ESP32/S3 FPU is single-precision only.
- Power: light sleep + DFS (`esp_pm`) when idle; deep sleep for periodic sensing; batch uploads (Wi-Fi connect dominates energy).
- Lower log level in release; UART logging at 115200 costs ~87 us/byte; IDF Log V2 (`CONFIG_LOG_VERSION_2`) shrinks binaries, V1 keeps stack use lowest.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Build every env | `pio run` / `idf.py build` / `west build` | PASS/FAIL |
| Host unit tests | `pio test -e native` | PASS/FAIL; no tests -> `NOT_RUN(empty)` |
| Static analysis | `pio check` (cppcheck/clang-tidy), warnings as errors | PASS/FAIL |
| Size/partition fit | `pio run -t size`, `idf.py size` vs `partitions.csv` | PASS/FAIL |
| Simulation | Wokwi CI (`wokwi-cli`, token + network) or `idf.py qemu monitor` | PASS/FAIL, else `NOT_RUN(unavailable)` |
| On device | flash, monitor, exercise | user only; sandbox `NOT_RUN(unavailable)` |
- `kit/gate.mjs` does not detect PlatformIO/IDF: add `{"gate":{"commands":[{"name":"build","run":"pio run"},{"name":"native-tests","run":"pio test -e native"}]}}` to `.ultron/config.json`.
- Bench test: one command (`pio run -t upload -t monitor`) plus the log lines that mean PASS.

## Review checklist
- [ ] No long `delay()`/busy-wait in loop or tasks; timeouts on all I/O; unsigned `millis()` deltas; `pdMS_TO_TICKS` for every RTOS delay.
- [ ] ISRs short, ISR-shaped, in IRAM (ESP32), FromISR calls only; shared data via queue/atomic/`volatile`.
- [ ] No steady-state heap growth; stack high-water marks checked; watchdog on, fed on real progress.
- [ ] GPIOs checked (strapping, input-only, flash, ADC2, 3.3 V); flyback diodes; hardware protection on mains/battery parts.
- [ ] Flash writes rate-estimated; OTA two slots, rollback confirmed by app, signed, HTTPS with a pinned CA.
- [ ] No secrets in source, per-device credentials; input length-checked; platform and libraries pinned; HIL status honest.

## Go deeper
- `esp32.md`: open for ESP-IDF/Arduino-ESP32 partitions, NVS, OTA/rollback, sleep, radio, panic logs, IDF 6 / Arduino 4 migration.
- `rtos-concurrency.md`: open when ISRs/tasks share data: volatile vs atomic, critical sections, priorities, watchdogs, DMA buffers.
- `hardware-safety.md`: open before wiring advice: logic levels, currents, pull-ups, power budgets, relays/motors, Li-ion, mains 230 V.
- `rp2040-stm32.md`: open for RP2040/RP2350 (Pico SDK, PIO, dual core), STM32 (Cube, HAL/LL, clocks, DMA), nRF/Zephyr basics.
- `embedded-rust.md`: open for `no_std` Rust: esp-hal 1.3 stable vs `unstable`, Embassy, RTIC, probe-rs, defmt, flip-link, porting C.
- `fault-triage-and-field-debug.md`: open for HardFault/CFSR decoding, ESP core dumps, probes, watchpoints, reset reasons, crash-loop safe mode.
- `device-cloud-link.md`: open for MQTT limits and semantics, reconnect storms, TLS on MCUs, device identity, fleet OTA, EU RED/CRA, UK PSTI.
- Siblings: domains `systems-programming` (UB, sanitizers), `embedded-linux` (Pi/SBC, Yocto), `home-automation` (ESPHome, Matter), `electronics-pcb`, `security`.

## Sources
- ESP-IDF v6.0 release (2026-03-20): https://developer.espressif.com/blog/2026/03/idf-v6-0-release/
- ESP-IDF v6.1 OTA guide: https://docs.espressif.com/projects/esp-idf/en/v6.1/esp32/api-reference/system/ota.html
- Arduino-ESP32 4.0.0 (IDF 6.1.1): https://github.com/espressif/arduino-esp32/releases/tag/4.0.0 ; platform-espressif32 9.0.0: https://github.com/platformio/platform-espressif32/releases
- ESP-IDF Kconfig sources (tick rate, watchdogs, rollback, mbedTLS): https://github.com/espressif/esp-idf/tree/master/components
- Zephyr releases and LTS schedule: https://docs.zephyrproject.org/latest/releases/index.html ; Pico SDK: https://github.com/raspberrypi/pico-sdk/releases
- ESP32 datasheet: https://documentation.espressif.com/esp32_datasheet_en.pdf
- EU CRA timeline: https://digital-strategy.ec.europa.eu/en/factpages/cyber-resilience-act-implementation
