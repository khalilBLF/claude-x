# Device-to-cloud link: MQTT, TLS on MCUs, time, provisioning, fleet OTA, EU rules

> Read when: firmware talks to a broker or cloud (PubSubClient, esp-mqtt, AWS IoT, HiveMQ, EMQX, Mosquitto), TLS or certificates on an MCU, "MQTT disconnects every few minutes", messages lost during outages, reconnect storms, device identity and provisioning, staged OTA across a fleet, or selling a connected product in the EU (RED EN 18031, Cyber Resilience Act). Verified 2026-12-21.

Broker-side automation (Home Assistant discovery, Zigbee2MQTT) belongs to domain `home-automation`; cloud ingestion and APIs to `backend`.

## Library defaults that cause field bugs (read from source)
| Library | Default | Consequence | Set instead |
|---|---|---|---|
| PubSubClient 2.8 (Arduino) | buffer 256 B (`MQTT_MAX_PACKET_SIZE`, header + topic + payload) | `publish()` returns `false` for a 300 B JSON; nothing logs it | `client.setBufferSize(1024)` and check every return value |
| PubSubClient 2.8 | keep-alive 15 s, socket timeout 15 s | a block in `loop()` longer than 1.5 x 15 s gets the client dropped by the broker | keep `loop()` passes short; `setKeepAlive()` above your worst pause |
| PubSubClient 2.8 | MQTT 3.1.1, publishes QoS 0 only (subscribes QoS 0/1) | "QoS 1" telemetry is fire-and-forget | esp-mqtt, arduino-mqtt or an MQTT 5 client when delivery matters |
| esp-mqtt (IDF, Registry `espressif/mqtt` 1.2.0) | keep-alive 120 s, reconnect 10 s, network timeout 10 s, buffer 1024 B, task stack 6 KB | long keep-alive hides dead links for up to 180 s | `session.keepalive` 30-60 s on NAT/cellular links |
| esp-mqtt | QoS 1/2 publishes made while offline are queued in a RAM outbox and dropped after 30 s (`OUTBOX_EXPIRED_TIMEOUT_MS`) | QoS 1 is not store-and-forward across outages; long outages also grow the heap | persist readings yourself (ring buffer in flash/LittleFS), set `outbox.limit` (bytes), `CONFIG_MQTT_SKIP_PUBLISH_IF_DISCONNECTED` when stale data is worthless |

## MQTT semantics a senior engineer relies on
- Keep-alive: the broker drops a client that sends nothing for 1.5 x keep-alive (MQTT 5 MQTT-3.1.2-22). If CONNACK carries Server Keep Alive, the client must use that value. Pick keep-alive below the shortest NAT/firewall idle timeout on the path; cellular NATs can be minutes.
- Client ID is identity: a second connection with the same ID takes over the session and kicks the first. Two devices sharing an ID (cloned firmware, ID from a constant) flap forever, each reconnect killing the other. Derive the ID from the eFuse MAC or the certificate CN. AWS IoT Core also limits CONNECT to 1 per second per client ID and client IDs to 128 bytes.
- Sessions: MQTT 5 Session Expiry Interval absent = 0, so subscriptions and queued QoS 1 messages vanish at disconnect. Set an expiry (and Clean Start 0) only if the broker should hold commands for a sleeping device, and budget broker memory for it.
- Last Will: retained `online=false` on `.../status`, and publish retained `online=true` right after CONNACK. The Will fires on keep-alive timeout, not instantly.
- QoS 1 means at-least-once: duplicates happen after reconnect. Commands carry an ID and the device dedupes (keep the last N IDs); every command gets an ack on a reply topic with the same ID.
- Retained messages for state, never for commands: a retained "open valve" replays on every reconnect.
- Topic design: `org/site/device-id/kind` with the device ID in the path so broker ACLs can pin each device to its own subtree (`%c`/`%u` patterns in Mosquitto ACLs, policy variables in AWS IoT).
- Payload: fixed-size structs or CBOR when bandwidth or energy matters; JSON only with a bounded parser and a schema version field.

## Reconnect without storms
- Exponential backoff with full jitter: delay = random(0, min(cap, base x 2^n)), base 1-2 s, cap 5-15 min. A fleet that reconnects on a fixed 10 s timer after a broker restart is a self-made DDoS.
- Separate the layers: Wi-Fi up -> IP -> DNS -> TCP -> TLS -> MQTT CONNACK. Log which step failed and its error code; "MQTT failed" is not a diagnosis.
- After N failures, reconnect Wi-Fi; after M, reboot into a known state; record the reason in NVS before rebooting so it reaches the next heartbeat.
- Never block `setup()`/`app_main` on connectivity: local control (buttons, relays, safety cut-offs) runs without a network.

## TLS on microcontrollers
- Time first: ESP-IDF's mbedTLS ignores certificate valid-from/valid-to by default (`CONFIG_MBEDTLS_HAVE_TIME_DATE=n`). Turning date checks on requires a valid clock before the first handshake (SNTP or an RTC), or every connection fails as "not yet valid" after boot.
- Root of trust: `esp_crt_bundle_attach` (Mozilla bundle subset) or pin the exact CA your broker chains to. Pin the CA, not the leaf: leaf certificates rotate (Let's Encrypt leaves live 90 days or less) and pinned leaves brick fleets. Keep two CAs (current + next) in firmware before a CA migration.
- Memory per connection: IDF defaults to asymmetric buffers, IN 16384 B and OUT 4096 B (`MBEDTLS_SSL_IN_CONTENT_LEN`/`OUT`). `CONFIG_MBEDTLS_DYNAMIC_BUFFER` frees them between records at some CPU cost. Lower the IN size only if the server negotiates Maximum Fragment Length or you control record sizes, otherwise handshakes fail with large certificate chains.
- Reuse sessions (TLS session tickets/resumption) on duty-cycled devices: a full handshake (certificate chain + ECDHE/RSA) costs far more CPU, bytes and radio-on time than a resumed one; measure both on the device.
- Arduino-ESP32 4.0 (Mbed TLS 4): `HTTPClient::begin("https://...")` with no CA now fails instead of skipping checks; finite-field DHE and `TLS_RSA_*` suites are gone, so servers offering only those fail the handshake.
- `esp_https_ota` refuses plain HTTP unless `CONFIG_ESP_HTTPS_OTA_ALLOW_HTTP` (testing only). Never ship `setInsecure()` or `skip_cert_common_name_check = true`; arduino-esp32 4.0's own `ESP_HostedOTA` calls `setInsecure()` for co-processor images, so do not reuse that pattern.

## Device identity and provisioning
| Option | Strength | Use when |
|---|---|---|
| Shared fleet password/token in firmware | none: one dump compromises every device | never |
| Per-device token in encrypted NVS | revocable per device; readable if flash encryption is off | small fleets, behind flash encryption |
| Per-device X.509 client cert, key in encrypted NVS | mutual TLS, per-device revocation | default for products |
| Key in hardware (Digital Signature peripheral on ESP32-S2/S3/C3/C5/C6/H2/P4, not on classic ESP32 or C2; secure element such as ATECC608 or SE050, nRF CryptoCell/KMU) | key never leaves silicon; survives flash readout | anything holding money, locks, or safety functions |
- Factory flow: generate the key on the device (or in an HSM at the line), sign the CSR, store the cert, record serial -> cert fingerprint. Never generate all keys on a laptop and copy them around.
- Wi-Fi onboarding: BLE or SoftAP provisioning, IDF `network_provisioning` security 1 with a per-device proof-of-possession (X25519 + AES-256-CTR) or security 2 (SRP6a + AES-256-GCM, verifier stored on the device, credentials on a QR sticker); never security 0 or a null PoP in products (Arduino-ESP32 4.0 prebuilt libraries enable only security 2); time-limited (provisioning window closes after a few minutes or on first success), factory reset by long press.

## Fleet OTA rollout
1. Build once, sign once; the version string and a monotonically increasing build number come from CI, never by hand.
2. Device-side gate: new image boots pending-verify, runs a self-test (radio up, broker reachable, peripherals answer, no crash for N minutes), only then marks valid (`esp_ota_mark_app_valid_cancel_rollback`, MCUboot `boot_write_img_confirmed`).
3. Server-side rings: internal devices -> 1% -> 10% -> 50% -> 100%, with automatic halt when crash rate, rollback rate or heartbeat loss exceeds the previous version's baseline.
4. Respect the device: download on mains power or above a battery threshold, resume ranges after a drop, verify the signature before switching slots, and never OTA during an actuation.
5. Anti-rollback only for security fixes: the eFuse counter is finite per chip (ESP32 32 steps, ESP32-C2 4, ESP32-C5 9, most others 16 in the IDF Kconfig) and one bump locks out older images on every device.
6. Bootloader updates are the dangerous ones: only on chips whose ROM supports a recovery bootloader (ESP32-C5, C61, P4, S31 in IDF soc caps; `CONFIG_BOOTLOADER_RECOVERY_ENABLE`, activated by an eFuse); otherwise treat the bootloader as fixed for the product's life.

## Selling connected devices in the EU (and why the firmware design changes)
- Radio Equipment Directive delegated act (EU) 2022/30 applies since 1 August 2025 to internet-connected radio equipment: network protection, personal-data protection, fraud protection. Harmonised standards EN 18031-1/-2/-3. In practice: no universal default passwords, secure update mechanism, protected stored credentials, minimal exposed services.
- Cyber Resilience Act (EU) 2024/2847: since 11 September 2026 manufacturers must report actively exploited vulnerabilities and severe incidents through ENISA's Single Reporting Platform (early warning within 24 h, notification within 72 h, final report within 14 days of a fix for vulnerabilities, one month for incidents). Full application from 11 December 2027: security updates through a declared support period (expected minimum 5 years unless the product's expected use is shorter) and an SBOM in the technical documentation.
- UK PSTI regime (since 29 April 2024): no universal default or easily guessable passwords, published information on how to report security issues, and a published minimum security update period.
- Firmware consequence: per-device credentials, signed OTA that actually works in the field, an SBOM of components (`esp-idf-sbom create build/project_description.json`, SPDX or CycloneDX; `cargo cyclonedx` for Rust), checked against known CVEs with `esp-idf-sbom check`, and a vulnerability intake. Legal reading belongs to a qualified person; see domain `privacy-compliance`.

## Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Disconnects every 1-3 min | keep-alive vs NAT idle timeout | `loop()`/task blocked longer than 1.5 x keep-alive | duplicate client ID on another device |
| Two devices keep kicking each other | client ID derived from a constant | cloned NVS/config image | broker logs "session taken over" (0x8E) |
| Large publishes silently missing | PubSubClient buffer 256 B | broker max packet size | topic + payload > buffer after a firmware change |
| TLS fails only right after boot | date checks on but no SNTP yet | CA bundle lacks the broker's root | free heap or largest block too small for IN 16 KB + OUT 4 KB buffers plus the handshake |
| TLS fails after months in the field | broker changed CA or chain | expired intermediate in a pinned chain | clock drift with date checks on |
| Readings lost during outages | QoS 1 assumed to persist (esp-mqtt drops after 30 s) | no local ring buffer | publish called while disconnected and discarded |
| Fleet down after broker restart | reconnect without jitter | CONNECT rate limits (AWS 1/s per client ID) | TLS handshakes saturating broker CPU |

## Sources
- PubSubClient 2.8 source (`PubSubClient.h`, README limitations): https://github.com/knolleary/pubsubclient
- esp-mqtt source (`mqtt_config.h`, Kconfig outbox options): https://github.com/espressif/esp-mqtt
- ESP-IDF mbedTLS Kconfig (time/date check, content lengths, dynamic buffer): https://github.com/espressif/esp-idf/blob/master/components/mbedtls/Kconfig
- ESP-IDF bootloader Kconfig (secure version size per chip, recovery bootloader): https://github.com/espressif/esp-idf/tree/master/components/bootloader
- MQTT 5.0 (OASIS): https://docs.oasis-open.org/mqtt/mqtt/v5.0/os/mqtt-v5.0-os.html
- AWS IoT Core quotas: https://docs.aws.amazon.com/general/latest/gr/iot-core.html
- EU CRA implementation timeline: https://digital-strategy.ec.europa.eu/en/factpages/cyber-resilience-act-implementation ; reporting: https://digital-strategy.ec.europa.eu/en/policies/cra-reporting
- CRA manufacturer obligations (Bootlin, facts only): https://bootlin.com/blog/cyber-resilience-act-cra-obligations-for-manufacturers/
- UK PSTI guidance: https://www.gov.uk/guidance/regulations-consumer-connectable-product-security
- ESP-IDF provisioning security schemes: https://docs.espressif.com/projects/esp-idf/en/v5.5/esp32/api-reference/provisioning/provisioning.html
- esp-idf-sbom: https://github.com/espressif/esp-idf-sbom
- Arduino-ESP32 3.x to 4.0 migration (HTTPClient, Mbed TLS 4, WiFiProv): https://docs.espressif.com/projects/arduino-esp32/en/latest/migration_guides/3.x_to_4.0.html
- Regulation (EU) 2022/30 factsheet (UK gov): https://www.gov.uk/government/publications/radio-equipment-regulations-2017/regulation-eu-202230-factsheet
