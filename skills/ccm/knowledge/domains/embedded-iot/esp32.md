# ESP32 deep dive (ESP-IDF + Arduino-ESP32)

Open when the task touches ESP-IDF/Arduino-ESP32 internals: versions, partitions, NVS, OTA, sleep, radio, panics. Verified: 2026-12-18.

## Version matrix (verified 2026-12)
| Arduino-ESP32 core | Built on ESP-IDF | Official PlatformIO `platform-espressif32` |
|---|---|---|
| 2.0.17 | 4.4.7 | up to 7.1.x (Arduino stayed on 2.0.17) |
| 3.3.12 | 5.5.5 | 8.0.0 |
| 4.0.0 (Nov 2026) | 6.1.1 | 9.0.0 (Nov 2026) |
- pioarduino fork (`https://github.com/pioarduino/platform-espressif32/releases/download/<ver>/platform-espressif32.zip`) filled the 3.x gap; projects may still use it. Do not mix it with the official platform in one env.
- Pin: `platform = espressif32@9.0.0` (or the exact URL). Bare `espressif32` floats to the newest major.
- Read the core version actually used: `pio pkg list` or `ESP_ARDUINO_VERSION_MAJOR` in code; branch with `#if ESP_ARDUINO_VERSION_MAJOR >= 3` only for libraries that must support both.

## Migration checklists
IDF 5.x -> 6.x:
- Legacy drivers removed: ADC (`driver/adc.h`), DAC, I2S legacy, Timer Group, PCNT, MCPWM, RMT legacy, temp sensor. New headers: `esp_adc/adc_oneshot.h` + `esp_adc/adc_cali_scheme.h`, `driver/gptimer.h`, `driver/i2s_std.h`, `driver/rmt_tx.h`/`rmt_rx.h`, `driver/pulse_cnt.h`, `driver/mcpwm_prelude.h`.
- Default warnings fail the build; fix warnings, use `CONFIG_COMPILER_DISABLE_DEFAULT_ERRORS` only as a temporary bridge.
- Picolibc is the default libc (`CONFIG_LIBC_NEWLIB` restores Newlib); check `printf` float formatting and any newlib-specific calls.
- MbedTLS 4 + PSA Crypto: raw `mbedtls_*` primitives are being phased out; prefer `esp_tls`, `esp_https_ota`, PSA APIs.
- `wifi_provisioning` -> `network_provisioning`; cJSON and esp-mqtt now come from the Component Registry (`idf.py add-dependency ...`, commit `dependencies.lock`).
- New: EIM installer replaces `export.sh` flows; `CMakePresets.json` + `idf.py --preset`; ESP32-C5/C61 fully supported.
- `esp_https_ota` refuses plain HTTP unless `CONFIG_ESP_HTTPS_OTA_ALLOW_HTTP` (testing only).
Arduino core 3.x -> 4.0 (official migration guide; GCC 15.1, `.c` files compile as C23):
- HTTPS: `HTTPClient::begin("https://...")` without a CA now fails (`HTTPC_ERROR_CONNECTION_REFUSED`) instead of skipping checks; use `begin(url, ca)` or `useBuiltinCACertBundle()`, with a synced clock.
- Mbed TLS 4: finite-field DHE, `TLS_RSA_*` (no forward secrecy) and curves under 250 bits are gone: old brokers/servers that offer only those fail the handshake. Legacy `mbedtls_sha256_*`/`aes_*`/`entropy_*`/`ctr_drbg_*` removed.
- BLE rewritten stack-agnostic: global `BLE` object replaces `BLEDevice` statics, handles by value (`.` not `->`), lambdas replace callback classes, `BLEAddress` -> `BTAddress`, `server.start()` after all services. BluetoothSerial API changed too.
- WiFiProv prebuilt libs enable only provisioning Security 2 (SRP6a); Security 0/1 fail at runtime unless built as an IDF component.
- Zigbee on SDK 2.x: `Zigbee.role(...)` then `addEndpoint()` then `begin()`; state moves to the `nvs` partition, so in-place upgrades lose the network (plan a re-join).
- Removed: `vTaskDelayUntil()` (use `xTaskDelayUntil`), `EXT_RAM_ATTR`, `esp_deep_sleep_enable_gpio_wakeup()`, IDF 5 legacy driver headers. SSE moves to `WebServer::enableSSE()`. `analogReadMilliVolts()` returns `int32_t`; `ledcWrite` accepts 0..2^bits inclusive.
- Upgrade one board first, keep the last 3.3.x build for rollback, check every library's 4.x support.
Arduino core 2.x -> 3.x: LEDC is pin-based (`ledcAttach(pin, freq, bits)`, `ledcWrite(pin, duty)`); `timerBegin(freqHz)`, `timerAttachInterrupt(t, fn)`, `timerAlarm(t, ticks, autoreload, count)`; RMT/SigmaDelta pin-based; `hallRead` removed; `WiFiServer::available()` -> `accept()`; `flush()` no longer clears RX (use `clear()`); BLE uses `String` and `BLEScanResults*`.

## Pins that bite (check the exact chip datasheet)
| Chip | Strapping | Avoid / reserved | Notes |
|---|---|---|---|
| ESP32 | 0, 2, 5, 12 (MTDI), 15 (MTDO) | 6-11 flash; 16/17 on PSRAM modules | 34-39 input-only, no pulls; ADC2 unusable while Wi-Fi runs |
| ESP32-S3 | 0, 3, 45, 46 | 26-32 flash/PSRAM; 33-37 on octal flash/PSRAM modules | 19/20 native USB |
| ESP32-C3 | 2, 8, 9 | 12-17 flash | 18/19 native USB; single core, no FPU |
| ESP32-C6 | 4, 5, 8, 9, 15 | flash pins per module | 12/13 native USB |
- GPIO12 high at boot on classic ESP32 selects 1.8 V flash: brownout-like boot loops.
- Native-USB boards (S3, C3, C6) print nothing on `Serial` unless USB CDC on boot is enabled (`-DARDUINO_USB_CDC_ON_BOOT=1`, or the board option).
- S3 N16R8-style modules need octal memory mode in PlatformIO (`board_build.arduino.memory_type = qio_opi`) or PSRAM init fails.

## Partition tables
4 MB flash, two OTA slots, FS and core dump (sizes sum to 0x400000):
```csv
# Name,   Type, SubType,  Offset,   Size
nvs,      data, nvs,      0x9000,   0x5000
otadata,  data, ota,      0xe000,   0x2000
app0,     app,  ota_0,    0x10000,  0x1E0000
app1,     app,  ota_1,    0x1F0000, 0x1E0000
spiffs,   data, spiffs,   0x3D0000, 0x20000
coredump, data, coredump, 0x3F0000, 0x10000
```
- App partitions must be 64 KB aligned. `otadata` is 0x2000. PlatformIO: `board_build.partitions = partitions.csv`; IDF: `CONFIG_PARTITION_TABLE_CUSTOM`.
- Arduino's LittleFS uses the partition labelled `spiffs` by default; keep the label or pass the label to `LittleFS.begin()`.
- Bigger bootloader (secure boot, verbose logs) can overlap the table at 0x8000: raise `CONFIG_PARTITION_TABLE_OFFSET` and shift all offsets.
- Changing the table on deployed devices requires a serial reflash; OTA cannot repartition. Plan slots with 20%+ growth.

## NVS
```c
esp_err_t err = nvs_flash_init();
if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
  ESP_ERROR_CHECK(nvs_flash_erase());   // loses stored settings: log it
  err = nvs_flash_init();
}
ESP_ERROR_CHECK(err);
```
- Keys and namespaces: max 15 ASCII chars. Strings max 4000 bytes incl. NUL. Call `nvs_commit()`; without it data may be lost.
- NVS is for many small values; big blobs or files -> FAT/LittleFS on wear levelling.
- Arduino `Preferences` wraps NVS: same limits; `begin(ns, readOnly)` then `end()`.
- Without NVS encryption, anyone with the board can read Wi-Fi passwords and tokens from flash.

## OTA with rollback
IDF <= 6.1: enable `CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE` (off by default). IDF 6.2 (beta, Dec 2026) turns rollback on by default (`CONFIG_BOOTLOADER_APP_ROLLBACK`) with confirm mode `..._CONFIRM_ON_STARTUP`, which marks the image valid just before `app_main`: a build that hangs or crashes in your code no longer rolls back. Products choose `CONFIG_BOOTLOADER_APP_ROLLBACK_CONFIRM_BY_APP` (the old `..._ENABLE` name maps to it). New image boots as `ESP_OTA_IMG_PENDING_VERIFY`; if it resets before confirming, the bootloader marks it aborted and returns to the old slot.
```c
const esp_partition_t *run = esp_ota_get_running_partition();
esp_ota_img_states_t st;
if (esp_ota_get_state_partition(run, &st) == ESP_OK && st == ESP_OTA_IMG_PENDING_VERIFY) {
  if (self_test_ok())   // Wi-Fi up, broker reachable, key peripherals answer
    esp_ota_mark_app_valid_cancel_rollback();
  else
    esp_ota_mark_app_invalid_rollback_and_reboot();
}
```
- Download with `esp_https_ota` (TLS, CA bundle `esp_crt_bundle_attach`), compare `esp_app_desc_t.version` first, refuse downgrades.
- Signed images: Secure Boot v2 signs and verifies; without secure boot, `CONFIG_SECURE_SIGNED_APPS_NO_SECURE_BOOT` still verifies OTA signatures. Keep the signing key off the device and out of git.
- Anti-rollback: `CONFIG_BOOTLOADER_APP_ANTI_ROLLBACK` + `CONFIG_BOOTLOADER_APP_SECURE_VERSION`; eFuse-backed, limited increments (`BOOTLOADER_APP_SEC_VER_SIZE_EFUSE_FIELD`: ESP32 32, C2 4, C5 9, others 16). Rollback works only between images with the same secure version. Bump only for security fixes.
- Arduino: `HTTPUpdate` (HTTPS pull) or `ArduinoOTA` (LAN push, set a password); 4.0 adds an OTA `onPrepare()` callback. Both write the inactive slot; rollback still needs the IDF calls above (available in Arduino too).
- Recovery bootloader (`CONFIG_BOOTLOADER_RECOVERY_ENABLE`, ROM support on C5, C61, P4, S31; activated by burning `ESP_EFUSE_RECOVERY_BOOTLOADER_FLASH_SECTOR`) makes bootloader OTA survivable; other chips have no fallback if a bootloader write is interrupted. Avoid bootloader OTA unless required.

## Sleep and power (ESP32 datasheet figures)
| Mode | Typical | Keeps |
|---|---|---|
| Light sleep | 0.8 mA | RAM, CPU state; Wi-Fi association with modem sleep |
| Deep sleep (RTC timer + RTC memory) | 10 uA | `RTC_DATA_ATTR` vars only |
| Deep sleep + ULP running | 150 uA | ULP program |
| Hibernation (RTC timer only) | 5 uA | nothing but the timer |
- Wake from deep sleep is a reset: `setup()`/`app_main` run again; branch on `esp_sleep_get_wakeup_cause()`.
- Wake sources: `esp_sleep_enable_timer_wakeup(us)`, ext0 (one RTC GPIO level), ext1 (several RTC GPIOs), touch, ULP; RISC-V chips (C3/C6) use GPIO deep-sleep wakeup on their low-power-capable pins.
- Hold output levels through sleep with `gpio_hold_en`/`rtc_gpio_hold_en`; isolate unused pins to stop leakage.
- Real battery life: sum (active mA x s + sleep uA x s) per cycle; Wi-Fi association plus TLS handshake is usually the biggest energy item (seconds of active radio; measure it): reuse sessions, batch readings, consider ESP-NOW to a mains-powered gateway.
- FreeRTOS tick in IDF defaults to 100 Hz: `vTaskDelay(1)` is 10 ms. Always write `vTaskDelay(pdMS_TO_TICKS(ms))`.

## Radio notes
- Wi-Fi: event driven. On `WIFI_EVENT_STA_DISCONNECTED` schedule reconnect with backoff; never spin on `WiFi.status()` in `setup()` without a timeout. `WiFi.setSleep(false)` lowers latency at power cost.
- ESP-NOW: connectionless, ~250-byte frames on the classic protocol (check your IDF for the v2 payload size); all peers must share the Wi-Fi channel, so with STA mode the channel follows the router. Encrypted peer count is limited.
- BLE: NimBLE stack uses far less RAM than Bluedroid; prefer it (NimBLE-Arduino on Arduino). Classic BT exists only on the original ESP32.
- Wi-Fi + BLE coexist on one radio: time-sliced, so throughput and scan latency drop; budget RAM (both stacks easily take 100+ KB).
- Regulatory domain: if the device misses APs on channels 12/13 (common outside the US), set the Wi-Fi country for the deployment (`esp_wifi_set_country_code`, e.g. "DZ").

## Crash triage (rows not already in MODULE.md's failure catalog)
| Output | Meaning | First move |
|---|---|---|
| `(InstrFetchProhibited)` | Jump to a bad address (dangling callback/function pointer) | Check callbacks, vtables, stack corruption |
| `(IllegalInstruction)` | Task function returned without `vTaskDelete(NULL)`, or flash read issue | Add `vTaskDelete`, check flash mode/voltage |
| `***ERROR*** A stack overflow in task X` (default canary) / `Stack canary watchpoint triggered (X)` (`..._WATCHPOINT_END_OF_STACK`) | Task stack overflow | Raise stack (bytes), shrink locals |
| `Stack smashing protect failure!` | Buffer overrun on stack | Find the array write; bounded copies |
| `CORRUPT HEAP: Bad tail at 0x...` | Heap overrun / use-after-free | Comprehensive heap poisoning, host tests with sanitizers |
| Interrupt WDT timeout on CPUn | ISR/critical section over `CONFIG_ESP_INT_WDT_TIMEOUT_MS` (300 ms, 800 with PSRAM) | Shorten ISR/critical sections |
Decode against the exact ELF: `idf.py monitor` does it; PlatformIO `monitor_filters = esp32_exception_decoder` + `build_type = debug`; manually `xtensa-esp32-elf-addr2line -pfiaC -e firmware.elf <PC> ...` (RISC-V: `riscv32-esp-elf-addr2line`, MEPC = fault PC, MTVAL = bad address). Field: `esp_reset_reason()` + boot counter in NVS, core dump to flash + `idf.py coredump-info` (`fault-triage-and-field-debug.md`).

## Useful sdkconfig knobs
`CONFIG_ESP_TASK_WDT_TIMEOUT_S`, `CONFIG_ESP_TASK_WDT_PANIC`, `CONFIG_ESP_MAIN_TASK_STACK_SIZE`, `CONFIG_FREERTOS_HZ`, `CONFIG_ESP_SYSTEM_PANIC` (print+reboot default), `CONFIG_FREERTOS_WATCHPOINT_END_OF_STACK`, `CONFIG_COMPILER_STACK_CHECK_MODE`, `CONFIG_SPIRAM`, `CONFIG_LOG_DEFAULT_LEVEL`, `CONFIG_COMPILER_OPTIMIZATION_SIZE`. Put project choices in `sdkconfig.defaults` (committed), not a hand-edited `sdkconfig`.

## Testing without the board
- `pio test -e native` for pure logic (Unity), with `millis()`, GPIO and I2C stubbed behind interfaces.
- QEMU: `idf_tools.py install qemu-xtensa qemu-riscv32`, then `idf.py qemu monitor` / `idf.py qemu gdb`: CPU, memory, some peripherals, no radio.
- Wokwi CI: `wokwi.toml` points at the built `.bin`/`.elf`; `wokwi-cli --timeout 10000` with `WOKWI_CLI_TOKEN`; free plan 50 simulation minutes per rolling 30 days, 5 min per session; heap options (`heap_min_free`) catch slow leaks. No token or network: `NOT_RUN(unavailable)`.

## Sources
- ESP-IDF v6.0 release post: https://developer.espressif.com/blog/2026/03/idf-v6-0-release/
- ESP-IDF v6.1 OTA, fatal errors, NVS: https://docs.espressif.com/projects/esp-idf/en/v6.1/esp32/api-reference/system/ota.html , https://docs.espressif.com/projects/esp-idf/en/v6.1/esp32/api-guides/fatal-errors.html , https://docs.espressif.com/projects/esp-idf/en/v6.1/esp32/api-reference/storage/nvs_flash.html
- ESP-IDF Kconfig (rollback modes v6.1.1 vs v6.2, secure version sizes, recovery bootloader): https://github.com/espressif/esp-idf/tree/master/components/bootloader
- Arduino-ESP32 migration 3.x to 4.0 and 2.x to 3.0: https://docs.espressif.com/projects/arduino-esp32/en/latest/migration_guides/3.x_to_4.0.html , https://docs.espressif.com/projects/arduino-esp32/en/latest/migration_guides/2.x_to_3.0.html
- PlatformIO platform-espressif32 releases: https://github.com/platformio/platform-espressif32/releases
- ESP32 datasheet: https://documentation.espressif.com/esp32_datasheet_en.pdf
- Wokwi CI: https://docs.wokwi.com/wokwi-ci/getting-started
