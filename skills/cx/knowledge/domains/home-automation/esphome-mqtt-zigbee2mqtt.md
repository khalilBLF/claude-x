# ESPHome, MQTT discovery and Zigbee2MQTT

> Read when: writing ESPHome device YAML, upgrading ESPHome, publishing MQTT discovery from your own firmware or service, configuring Mosquitto, or running/migrating Zigbee2MQTT. Verified: 2026-12-21 (ESPHome 2026.12.2, Zigbee2MQTT 2.14.4, Mosquitto 2.1.4, paho-mqtt 2.2.0).

**Factory images are not device configs.** Vendor or "ESPHome Web" factory YAMLs (`dashboard_import:`, `name_add_mac_suffix: true`, improv) ship without API encryption or OTA password on purpose so HA can adopt them; the adopted per-device config must add both. Review the adopted file, not the factory template.

## 1. ESPHome device skeleton
```yaml
substitutions: { name: garage-door, friendly: Garage door }
esphome:
  name: ${name}
  friendly_name: ${friendly}
esp32:
  board: esp32-c3-devkitm-1
  framework: { type: esp-idf }
logger: { level: INFO }
api:
  encryption: { key: !secret garage_api_key }   # 32-byte base64, unique per device
ota:
  - platform: esphome
    password: !secret garage_ota
wifi:
  ssid: !secret wifi_ssid
  password: !secret wifi_password
  ap: { password: !secret fallback_ap }          # with web_server: captive portal since 2026.11
safe_mode:
```
- `api: reboot_timeout` defaults to 15 min: with no authenticated client the device reboots. Standalone nodes (MQTT-only, or fully local logic) set `reboot_timeout: 0s`.
- `wifi: reboot_timeout` behaves the same for lost Wi-Fi; keep it for real nodes, it fixes stuck radios.
- Generate keys with the dashboard or `openssl rand -base64 32`; rotate by flashing over the old key (`--prompt-ota-key`/`old_key` options arrived in 2026.11 for changed OTA keys).

## 2. Patterns that matter in real homes
**Interlocked relays (covers, motors, two-direction valves).**
```yaml
switch:
  - platform: gpio
    pin: GPIO4
    id: up
    interlock: [down]
    interlock_wait_time: 500ms
    restore_mode: ALWAYS_OFF
  - platform: gpio
    pin: GPIO5
    id: down
    interlock: [up]
    interlock_wait_time: 500ms
    restore_mode: ALWAYS_OFF
cover:
  - platform: time_based
    name: Shutter
    open_action: [switch.turn_on: up]
    open_duration: 18s
    close_action: [switch.turn_on: down]
    close_duration: 17s
    stop_action: [switch.turn_off: up, switch.turn_off: down]
```
Software interlock is a convenience; motors that can be damaged need an electrical interlock (changeover relay wiring) too.

**Sensor hygiene.**
```yaml
sensor:
  - platform: sht4x
    temperature:
      name: Temperature
      filters: [sliding_window_moving_average: {window_size: 5, send_every: 5}, delta: 0.1]
    update_interval: 12s
```
- `delta`/`throttle`/`heartbeat` filters cut traffic; `heartbeat` keeps a value alive for consumers that expect periodic updates.
- Binary sensors from contacts: `delayed_on`/`delayed_off` 20-100 ms debounce; mmWave presence: hold time at the sensor, not in HA.

**Local logic that survives HA being down.** Put the essential behaviour on the device (`on_press`, `on_value_range`, `interval`) and let HA override via a template switch or `number` entity. Thermostat-style control: ESPHome `climate: platform: thermostat` with `min_heating_off_time`, `min_heating_run_time`, `heat_deadband`.

**Boot state.** `restore_mode` per switch/light: `ALWAYS_OFF` for heat, water and motors; `RESTORE_DEFAULT_OFF` for lights. Check the GPIO's boot glitch on the chip (`../embedded-iot/esp32.md`): strapping pins can pulse relays during boot.

## 3. ESPHome upgrade notes (2026.11)
- Minimum ESP-IDF is now 5.1; pins to 5.0.x must go. OpenThread on ESP32 needs IDF 5.5.5+.
- `http_request` actions no longer block the main loop; inside scripts use `mode: queued`/`parallel` if repeated runs must not be skipped.
- MQTT messages above the default size (8 KB ESP8266, 16 KB LibreTiny, 32 KB ESP32) are dropped unless `max_payload_size` is raised.
- `web_server`: REST access to internal entities needs `include_internal: true`; cross-site access to web OTA, `/metrics` and `/events` needs `allowed_origins`.
- `delay`/`wait_until`/`script.wait` are rejected inside MQTT `on_json_message` and similar callbacks.
- `canbus.send` constant payloads are limited to 8 bytes; `esphome: devices:` entries need `relation:`.
- Read the changelog of every release between your version and the target; breaking changes ship monthly.

## 4. MQTT discovery from your own code
- Topic: `<prefix>/<component>/[<node_id>/]<object_id>/config`, prefix `homeassistant`. Prefer one device-discovery message: component `device`, root `dev` + `o` (origin, required) + `cmps` map; each component has `p` (platform) and `unique_id`.
- Send discovery when HA publishes `online` on `homeassistant/status` (add a random delay); retained discovery works but leaves ghost entities when devices die.
- Availability: `avty_t` with LWT `offline` set at connect, `online` published retained after connect; `availability_mode` defaults to `latest`.
- Removal: empty retained payload to the config topic (device topic removes the whole device). Deleting the entity in HA does not delete the discovery payload.
- State topics: retain state (so HA has a value after restart), never retain commands (a retained `ON` command replays on every reconnect).
- Abbreviations (`stat_t`, `cmd_t`, `uniq_id`, `dev_cla`, `unit_of_meas`) shrink payloads for small MCUs; full names are fine elsewhere.

```python
# paho-mqtt 2.x, publish discovery on HA birth
def on_message(c, _u, m):
    if m.topic == "homeassistant/status" and m.payload == b"online":
        threading.Timer(random.uniform(1, 5), publish_discovery, args=(c,)).start()
c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="boiler01")
c.will_set("boiler01/status", "offline", qos=1, retain=True)
c.username_pw_set(user, password); c.tls_set()
c.on_message = on_message
c.connect(host, 8883, keepalive=60)
c.subscribe("homeassistant/status")
c.publish("boiler01/status", "online", qos=1, retain=True)
```

## 5. Mosquitto essentials
```
# /etc/mosquitto/conf.d/local.conf
listener 1883 127.0.0.1
listener 8883
cafile /etc/mosquitto/certs/ca.crt
certfile /etc/mosquitto/certs/server.crt
keyfile /etc/mosquitto/certs/server.key
allow_anonymous false
password_file /etc/mosquitto/passwd
acl_file /etc/mosquitto/acl
persistence true
```
```
# acl: each device only its own subtree; HA reads all
user homeassistant
topic readwrite #
user boiler01
topic readwrite boiler01/#
topic write homeassistant/device/boiler01/config
topic read homeassistant/status
```
- `mosquitto_passwd -c /etc/mosquitto/passwd homeassistant` (then without `-c` for more users).
- Persistence keeps retained messages and sessions across restarts; without it every retained state vanishes.

## 6. Zigbee2MQTT 2.x
- Bare-metal Node: 2.14.4's `engines` accepts Node 22.2+, 24 or up to 26.2 (Node 20 is gone); check `engines` in the release you install. The HA app/Docker image bundles its own.
- 2.0 breaking changes still bite on upgrades from 1.x: `sensor.*_action` entities disabled (use event entities or MQTT device triggers; `homeassistant: legacy_action_sensor: true` only as a bridge), click sensors and entity attributes removed, status topic `homeassistant/status`, `bridge/state` is JSON, legacy MQTT API topics removed, permit join capped at 254 s, `serial.adapter` must often be set explicitly (`zstack`, `ember`, `deconz`, `zigate`, `zboss`).
- Back up `data/` (`coordinator_backup.json`, `database.db`, `configuration.yaml`) before upgrades; the coordinator backup lets you move to a new adapter without re-pairing in many cases.
- Network key, PAN ID and extended PAN ID: generated per install (`GENERATE`); never copy a sample config's keys.
- OTA updates of devices: schedule them, one at a time, devices on mains preferred; a failed OTA can leave a bulb needing re-pair.
- Bindings and groups in Z2M let a remote control lights directly (works when HA is down); document them, or they become invisible second owners.

```yaml
# configuration.yaml (Z2M) essentials
homeassistant: { enabled: true }
mqtt: { server: mqtts://broker.lan:8883, user: z2m }   # password from env ZIGBEE2MQTT_CONFIG_MQTT_PASSWORD or secret.yaml
serial: { port: /dev/serial/by-id/usb-...-if00-port0, adapter: ember }
advanced: { network_key: GENERATE, pan_id: GENERATE, ext_pan_id: GENERATE, channel: 20, log_level: info }
frontend: { enabled: true, host: 127.0.0.1 }
```
Use `/dev/serial/by-id/...`, never `/dev/ttyUSB0` (renumbers after reboots).

## Sources
- ESPHome 2026.11 release post: https://esphome.io/blog/2026/11/18/esphome-2026-11/
- ESPHome native API component: https://esphome.io/components/api/
- HA MQTT discovery: https://www.home-assistant.io/integrations/mqtt/
- Zigbee2MQTT 2.0 breaking changes: https://github.com/Koenkk/zigbee2mqtt/discussions/24198 ; releases: https://www.github.com/Koenkk/zigbee2mqtt/releases
- Mosquitto releases: https://mosquitto.org/2026/
