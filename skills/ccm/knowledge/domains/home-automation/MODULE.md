# Home automation

> Load when: smart-home configs and code: Home Assistant (`configuration.yaml`, `automations.yaml`, `packages/`, blueprints, Jinja templates, `custom_components/`, HACS), ESPHome YAML, MQTT discovery, Mosquitto, Zigbee2MQTT, ZHA, Z-Wave JS UI, Matter/Thread; lights, motion, presence, thermostats, covers, relays. Skip when: MCU firmware in C/C++ (`../embedded-iot/MODULE.md`), plant/PLC (`../industrial-automation/MODULE.md`), the server under HA (`../linux-servers-networking/MODULE.md`). Pairs with: `../embedded-iot/MODULE.md`, `../security/MODULE.md`, `../networking-protocols/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. HA version and install type: Settings > About, or `ha core info` / `docker inspect`. Core and Supervised lost support in 2025.12, and 32-bit builds stopped; supported = HA OS or Container (Container has no apps/add-ons).
2. Config source: UI-managed (`.storage/`, editor-written automations.yaml) vs hand YAML (`packages/`); never hand-edit `.storage/`.
3. Radios and bridges: Zigbee coordinator model + stack (ZHA or Zigbee2MQTT and its version), Z-Wave controller + Z-Wave JS UI, Thread border routers (HA, Apple, Google, Nest, Echo), Matter fabrics.
4. MQTT: broker (Mosquitto 2.1.4 current), auth/ACL, discovery prefix (`homeassistant`), birth/LWT topics, who retains what: `mosquitto_sub -v -t 'homeassistant/#' --retained-only`.
5. Every automation that touches the same entity (search the entity id across automations, scripts, Node-RED, blueprints, device-side automations in ESPHome/Z2M/vendor apps). Fights start here.
6. Per device: what the relay switches (load in W), state after power loss, local or cloud, battery or mains router.
7. Automation traces and `home-assistant.log`: which trigger fired, which condition stopped it.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Hub | Home Assistant 2026.12.x on HA OS, at least 2026.12.2 (critical security fixes; 2026.12.3 on 2026-12-19, core needs Python 3.14.2+) | Container when the box runs other services |
| DIY devices | ESPHome 2026.12.x (2026.12.2) native API with `encryption: key` (32-byte base64) | MQTT component when non-HA consumers need the data |
| Zigbee | Zigbee2MQTT 2.14.x (2.14.4; engines Node 22.2+, 24 or up to 26.2) for device breadth and MQTT reuse | ZHA for fewer moving parts (no broker) |
| Z-Wave | Z-Wave JS UI 11.x (11.28.1, Node 24.18.1+) with the HA Z-Wave integration | — |
| New Wi-Fi-free devices | Matter over Thread with 2+ border routers on one Thread network | Zigbee for cheap sensors and rich device support today |
| Matter features | 1.5 (Nov 2025): cameras, closures; 1.6 (June 2026): NFC commissioning, cross-ecosystem sharing (verified 2026-12) | Check what the controller actually supports, not the spec |
| Automation storage | UI editor or `packages/<room>.yaml` with `id:` on every automation | Node-RED only when flows are already there |
| Remote access | Home Assistant Link (formerly Cloud) or a VPN | never port-forward admin UIs |
| Backups | Encrypted HA backups, key off-box, off-site copy | — |

## Rules
1. Mains (230 V/50 Hz in Algeria and Europe) wiring is for a qualified electrician: never instruct live work, always say isolate at the breaker and verify dead with a tester; specify certified relays/modules for the load, fuse ratings and enclosures; details in `../embedded-iot/hardware-safety.md`.
2. Safety functions (smoke, CO, water-heater thermostat cut-out, gas, garage-door obstruction) stay in certified hardware; an automation may notify or add a second layer, never be the only one.
3. One owner per actuator: a device has exactly one automation (or a small state machine) that decides its state; other automations request through a helper (`input_select`, `input_boolean`), because two automations writing the same light fight forever.
4. Pick the automation `mode` deliberately: motion lights `restart`, notifications `single`, queue-able actions `queued` with `max`; the default `single` drops retriggers with a warning.
5. Never rely on a long `delay`/`wait` surviving a restart or reload; use `timer` helpers (with `restore: true`) or `input_datetime` + a time trigger for anything over a few minutes.
6. Every template handles `unknown`/`unavailable`: `states('sensor.x') | float(0)` or an `availability:` template; bare `| float` raises an error and stops the automation.
7. Use hysteresis and minimum on/off times for heating, cooling, pumps and fans (e.g. on below 20.5 °C, off above 21.5 °C, min 5 min run), because flapping wears compressors and relays.
8. Manual override everywhere: the wall switch works locally (binding/decoupled mode); an override flag pauses automation for a set time.
9. Local first: essential functions never depend on a cloud-only device.
10. Every automation, script and helper has a stable `id`/`unique_id` and a descriptive alias; entities from MQTT discovery always carry `unique_id`, or the UI cannot manage them.
11. Secrets live in `secrets.yaml` (`!secret`) for HA and ESPHome; never in YAML committed to git; `.gitignore` covers `secrets.yaml`, `.storage/`, `*.db`, backups.
12. Before an upgrade read the backward-incompatible changes and take a backup.
13. Never change the user's live system (restart, reload, firmware flash, pairing, factory reset) without their explicit yes; give the steps and the expected result instead.

**Expert moves.**
- Model rooms as state machines: `input_select.living_mode` = `auto | manual | movie | away`; triggers change the mode, one automation maps mode + sensors to devices. Conflicts disappear.
- Distinguish who changed a device: `trigger.to_state.context.user_id` set = a human in the UI; `context.parent_id` set = an automation; neither = physical switch. Use it to start manual overrides automatically.
- Debounce in the trigger (`for:`) or at the source (ESPHome `delayed_on/off`), never with extra automations.
- Presence: combine phone zone, router/Wi-Fi and per-room mmWave/BLE; GPS alone lags by minutes.
- Zigbee mesh: mains-powered routers every few metres, coordinator on a USB extension away from USB 3 ports and SSDs, Zigbee channel 15, 20 or 25 away from busy 2.4 GHz Wi-Fi; never pick channels by guess, look at the Wi-Fi scan.
- Matter: one device, many controllers (multi-admin); commission into the controller you trust most first, then share. Thread needs IPv6 and mDNS on the LAN segment the border routers use: VLAN separation breaks it unless mDNS and routes are handled.
- Recorder: exclude chatty entities, keep `purge_keep_days` near its default 10; long-term statistics need `state_class`.
- 2026.12: use the native "Button pressed" (double/triple/quadruple) and "Button held" triggers instead of parsing action events; multi-outlet ZHA/Matter devices became one device per outlet, so re-check device-id based automations after upgrading.
- Size every switched load: I = P / 230 V (a 2000 W heater draws 8.7 A); the relay or plug's continuous rating must exceed it with margin, inductive and heating loads need more (`../embedded-iot/hardware-safety.md`).

## Patterns
**Motion light that does not fight manual use.**
```yaml
- id: hall_motion_light
  alias: Hall light on motion
  mode: restart
  triggers:
    - trigger: state
      entity_id: binary_sensor.hall_motion
      to: "on"
  conditions:
    - condition: state
      entity_id: input_boolean.hall_manual_override
      state: "off"
    - condition: numeric_state
      entity_id: sensor.hall_illuminance
      below: 30
  actions:
    - action: light.turn_on
      target: { entity_id: light.hall }
      data: { brightness_pct: "{{ 20 if now().hour < 6 else 80 }}" }
    - wait_for_trigger:
        - trigger: state
          entity_id: binary_sensor.hall_motion
          to: "off"
          for: "00:02:00"
      timeout: "00:30:00"
    - action: light.turn_off
      target: { entity_id: light.hall }
```
**Safe numeric template sensor.**
```yaml
template:
  - sensor:
      - name: Net power
        unique_id: net_power_w
        unit_of_measurement: W
        device_class: power
        state_class: measurement
        state: "{{ states('sensor.solar_w') | float(0) - states('sensor.house_w') | float(0) }}"
        availability: "{{ has_value('sensor.solar_w') and has_value('sensor.house_w') }}"
```
**ESPHome relay with safe boot state and local button.**
```yaml
api:
  encryption: { key: !secret api_key }
ota:
  - platform: esphome
    password: !secret ota_password
switch:
  - platform: gpio
    id: relay
    pin: GPIO12
    restore_mode: ALWAYS_OFF      # heater/pump: never come back on after a power cut
binary_sensor:
  - platform: gpio
    pin: { number: GPIO0, inverted: true, mode: INPUT_PULLUP }
    filters: [delayed_on: 20ms]
    on_press: [switch.toggle: relay]   # works without HA or Wi-Fi
```
**MQTT device discovery (one message per device, send on HA birth).**
```json
{"dev":{"ids":["boiler-01"],"name":"Boiler","mf":"DIY"},"o":{"name":"boiler-fw","sw":"1.4.0"},
 "cmps":{"temp":{"p":"sensor","uniq_id":"boiler01_temp","stat_t":"boiler01/temp","unit_of_meas":"°C","dev_cla":"temperature"}},
 "avty_t":"boiler01/status"}
```
Publish to `homeassistant/device/boiler01/config` when `homeassistant/status` says `online` (random delay), with LWT `offline` on `boiler01/status`.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Light turns off while people are still moving | `mode: single` + `delay`; retriggers dropped | `mode: restart` or `wait_for_trigger ... for:` |
| Automation stops with "ValueError: ... float got invalid input 'unavailable'" | Bare `| float`/`| int` filter | `float(0)`, `has_value()`, availability templates |
| Two automations toggle a device back and forth | Two owners; or automation + device-side binding | Single owner + mode helper; remove the duplicate rule |
| Heater ON after a power cut | Relay default/restore state | `restore_mode: ALWAYS_OFF` (ESPHome) or device power-on behaviour setting |
| Timer-based off never happens after HA restart | `delay` lost on restart | `timer` helper with `restore: true`, or time trigger on `input_datetime` |
| Zigbee devices drop randomly | Coordinator RF noise (USB 3), channel overlap with Wi-Fi, too few routers | USB extension, channel change, add mains routers |
| Button presses ignored after Z2M 2.0 upgrade | Legacy `sensor.*_action` disabled | Event entities / MQTT device triggers, or `legacy_action_sensor: true` temporarily |
| Ghost MQTT entities that never die | Retained discovery config left on the broker | Publish empty retained payload to the config topic |
| MQTT entities unavailable after HA restart | Discovery not re-sent; no birth handling | Re-send on `homeassistant/status` = `online` |
| ESPHome device reboots every 15 min | `api: reboot_timeout` 15 min with no HA connection | Fix the connection/key, or set `reboot_timeout: 0s` for standalone nodes |
| Matter device commissions, then unreachable | IPv6/mDNS blocked between VLANs; one Thread border router | Same L2 for border routers and HA, or mDNS reflector + routes; 2+ border routers |
| Reverse proxy returns 400 | `use_x_forwarded_for` without `trusted_proxies` | List the proxy IPs in `trusted_proxies` |
| Database grows to GBs, UI slow | Recorder logs every chatty sensor | Exclude entities, lower purge days, fix `state_class` |

## Security
General: `../security/MODULE.md`.
- No port-forward to 8123, MQTT 1883, Z2M frontend 8080, Z-Wave JS UI 8091, ESPHome dashboard 6052; use HA Link or a VPN.
- Update promptly: HA 2026.12.2 fixed critical vulnerabilities; HACS custom integrations run with full HA privileges, so install only maintained, reviewed repos.
- MQTT: no anonymous access (Mosquitto 2.x default refuses anonymous unless configured), per-device users + ACLs, TLS 8883 when the broker is reachable beyond one host.
- ESPHome: API encryption key and OTA password per device; `web_server` off or with auth; since 2026.11 cross-origin access to web OTA needs `allowed_origins`, keep it empty.
- IoT VLAN without internet for local-only devices and cameras.
- Long-lived tokens: one per client, revoked when unused, never committed.
- Locks, garage doors, alarms: PIN or confirmation; no voice control without a PIN.

## Performance
- Trigger on specific entities; templates iterating `states` re-render on every change. Push beats polling.
- ESPHome: `throttle`/`delta` filters on sensors, `update_interval` matched to need (60 s for temperature).
- Zigbee: limit power-plug reporting; Zigbee groups for many lights.
- Recorder on SSD; another database only when SQLite measurably struggles (and pruned before migrating).

## Verify
| Check | Command | Verdict |
|---|---|---|
| HA config | `ha core check` (HA OS) or `docker exec homeassistant python -m homeassistant --script check_config -c /config` | PASS/FAIL |
| YAML lint | `yamllint -d relaxed config/` (HA tags like `!secret`, `!include` need a custom yamllint rule or `--no-warnings`) | PASS/FAIL |
| ESPHome | `esphome config device.yaml` then `esphome compile device.yaml` | PASS/FAIL |
| Templates | Developer tools > Template with the entity `unavailable` | renders without error |
| MQTT | `mosquitto_sub -v -t 'homeassistant/#'` while the device boots; HA restart re-creates entities | PASS/FAIL |
| Custom integration | `pytest` + `pytest-homeassistant-custom-component`; `ruff`; hassfest action | PASS/FAIL |
| Behaviour | Automation trace for a simulated trigger (Developer tools > States set) | expected path |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain home-automation` | no high findings |
| Real devices | user flips the switch / walks past the sensor with the trace open | user only; NOT_RUN(unavailable) here |

## Review checklist
- [ ] Each actuator has one owner; overrides through helpers; no device-side duplicate rule.
- [ ] Modes chosen per automation; long waits use timers/helpers that survive restart.
- [ ] Templates safe for `unknown`/`unavailable`; numeric sensors have `unique_id`, `device_class`, `state_class`.
- [ ] Heating/cooling/pumps have hysteresis and minimum run times; safe power-on state.
- [ ] Local fallback for essential functions (wall switch, binding).
- [ ] Mains work flagged for an electrician; certified hardware for loads; safety functions not automation-only.
- [ ] Secrets in `secrets.yaml`; API encryption, OTA passwords, MQTT auth/ACL.
- [ ] No admin UI or broker port-forwarded; remote via Link or VPN.
- [ ] Upgrade notes read, backup taken.

## Go deeper
- `ha-automations-yaml.md`: open for automation architecture (state machines, override detection, scenes vs scripts), trigger/condition/action recipes, template pitfalls, blueprints, packages, restart safety, custom integration basics.
- `esphome-mqtt-zigbee2mqtt.md`: open for ESPHome device YAML patterns and 2026.x breaking changes, MQTT discovery payloads and retain policy, Mosquitto config, Zigbee2MQTT 2.x configuration and migration.
- `radios-matter-thread-zwave.md`: open for choosing Zigbee vs Z-Wave vs Matter/Thread vs Wi-Fi, mesh planning, channels, coordinators, Thread border routers and VLANs, Matter commissioning and multi-admin.
- Siblings: `../embedded-iot/hardware-safety.md` (mains, relays), `../embedded-iot/esp32.md` (chip pins), `../linux-servers-networking/home-lab.md` (VLANs, UPS).

## Sources
- https://www.home-assistant.io/blog/2026/12/02/release-202612/
- https://www.home-assistant.io/integrations/mqtt/
- https://www.home-assistant.io/docs/automation/modes/
- https://home-assistant.io/blog/2025/05/22/deprecating-core-and-supervised-installation-methods-and-32-bit-systems/
- https://esphome.io/blog/2026/11/18/esphome-2026-11/
- https://esphome.io/components/api/
- https://github.com/Koenkk/zigbee2mqtt/discussions/24198
- https://csa-iot.org/newsroom/matter-1-6-enables-more-intuitive-setup-multi-ecosystem-experiences-and-context-driven-control/
- https://mosquitto.org/2026/
