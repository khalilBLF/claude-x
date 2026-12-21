# Home Assistant automations, templates and integrations

> Read when: designing or debugging HA automations, scripts, scenes, blueprints, packages or Jinja templates, avoiding automation conflicts, or writing a custom integration. Verified: 2026-12-19 (HA 2026.12).

## 1. Architecture that does not fight
**Layers.**
1. Sensors and raw entities (from integrations).
2. Derived state: template sensors, `binary_sensor` groups, `bayesian`/`threshold` helpers, presence per room.
3. Mode helpers: `input_select.<room>_mode`, `input_boolean.<device>_override`, `timer.<room>_vacancy`.
4. Policy automations: one per room or device, reading layers 2-3 and writing devices.
5. User interfaces: dashboards, buttons and voice change layer 3, not devices directly, when automation is in charge.

**Detecting manual changes (to start an override).**
```yaml
- id: kitchen_manual_detect
  alias: Kitchen manual change starts override
  mode: restart
  triggers:
    - trigger: state
      entity_id: light.kitchen
  conditions:
    - "{{ trigger.to_state.context.parent_id is none }}"      # not caused by an automation
  actions:
    - action: input_boolean.turn_on
      target: { entity_id: input_boolean.kitchen_override }
    - action: timer.start
      target: { entity_id: timer.kitchen_override }
      data: { duration: "01:00:00" }
```
A timer-finished automation turns the override off. `context.user_id` not none means the change came from the UI/app; physical switches have neither user nor parent.

**Ownership audit.** Search the whole config for each `entity_id` written by `light.turn_*`, `switch.turn_*`, `climate.set_*`, `cover.*`: more than one writer without a mode helper is a bug report waiting to happen. Also check vendor apps, Zigbee direct bindings, ESPHome `on_*` actions and Node-RED.

## 2. Triggers, conditions, actions: recipes and traps
- Since 2024.10 the YAML keys are `triggers:`, `conditions:`, `actions:`, with `trigger: state` and `action: light.turn_on`; old `platform:`/`service:` still load. Keep one style per repo.
- `to: "on"` fires only on the transition; add `from:` to exclude `unavailable -> on` after restarts (`not_from: [unknown, unavailable]`).
- `for:` on a state trigger restarts when the state changes; after an HA restart the pending `for:` is lost.
- Use `id:` on triggers and branch with `condition: trigger` / `choose:` instead of three near-identical automations.
- `wait_for_trigger` / `wait_template` with `timeout:` and `continue_on_timeout:`; check `wait.trigger` afterwards to know what happened.
- Time triggers on `input_datetime` helpers survive restarts; `delay` and pending waits do not.
- `numeric_state` triggers fire when crossing the threshold, not while it stays beyond it; for hysteresis use two triggers (above high, below low) and a stored state.
- Sun: use `sun` elevation (`numeric_state` on `sun.sun` attribute `elevation`) rather than sunset offsets for light levels that vary by season, or better a real lux sensor.
- `continue_on_error: true` on non-critical actions (a notification to an offline phone) so one failure does not abort the rest.
- Parallel actions: `parallel:` for independent device calls that may be slow (cloud devices).
- 2026.12 button triggers: "Button pressed" (with number of presses: double, triple, quadruple), "Button held" (optionally repeating at an interval), "Button hold ended", and the condition "Button is being held". Support depends on the integration (ZHA covers most Zigbee remotes); existing event-based automations keep working, so migrate when you touch them.
- 2026.12 device split: multi-outlet devices in ZHA and Matter became one device per outlet (own name and area). Automations targeting `device_id` or areas need a re-check after the upgrade; entity-id targets are safer.
- History in automations: the `recorder.get_history` action (2026.12) gives an automation any entity's state history as a response variable.

## 3. Templates without surprises
| Use | Not |
|---|---|
| `states('sensor.x')` | `states.sensor.x.state` (errors if the entity does not exist yet) |
| `state_attr('climate.x', 'current_temperature')` | `states.climate.x.attributes.current_temperature` |
| `states('sensor.x') | float(0)` or `| float(none)` + availability | `| float` with no default (also on `value`, `value_json.x`, `trigger.to_state.state`) |
| `has_value('sensor.x')` | comparing to `'unavailable'` and forgetting `'unknown'` |
| `now()`, `as_timestamp()`, `today_at('07:30')` | string comparisons of times |
| `is_state('person.amine', 'home')` | `states('person.amine') == 'Home'` (states are lowercase ids, not display names) |
- Template entities need `unique_id`, `device_class`, `unit_of_measurement` and `state_class: measurement|total|total_increasing` for statistics and the energy dashboard.
- Energy counters: `total_increasing` resets to zero are handled; a value that goes down without reset corrupts statistics. Use `utility_meter` for daily/monthly splits.
- Rate-limit heavy templates: `trigger`-based template entities update only on their triggers.

## 4. Scripts, scenes, blueprints, packages
- Scripts with `fields:` act as functions; call them with `action: script.<name>` (waits) or `script.turn_on` (fire and forget).
- Scenes capture states; `scene.create` snapshots before a temporary change (e.g. doorbell flashes lights) and `scene.turn_on` restores.
- Blueprints for repeated patterns (motion light per room); keep inputs typed with selectors; version them in git.
- Packages (`homeassistant: packages: !include_dir_named packages`) keep a room's helpers, automations and templates in one file.

## 5. Restart and reload safety
- `homeassistant.reload_*` and restarts cancel running automations; state-machine designs recover because they read state, not memory.
- Startup: entities are `unavailable`/`unknown` for seconds to minutes; an automation triggered by `homeassistant` `start` should wait for key entities (`wait_template: "{{ has_value('sensor.x') }}"`, with timeout).
- Helpers restore their value across restarts; template sensors recompute; `timer` restores only with `restore: true`.

## 6. Climate, covers and other actuators
- Thermostat logic: let the device or `generic_thermostat` (with `cold_tolerance`/`hot_tolerance`, `min_cycle_duration`) do the loop; automations change set-points and modes, not relays.
- Covers: never send open and close within the same second; time-based covers need an interlock at the device (`esphome-mqtt-zigbee2mqtt.md`).
- Water valves, heaters, boilers: a watchdog automation (max on-time) plus a hardware thermal cut-out; the automation is the convenience layer.
- Notifications: actionable notifications carry an `action` id; handle the `mobile_app_notification_action` event with a matching id and check who pressed it.

## 7. Custom integrations (`custom_components/<domain>/`)
- `manifest.json` with `domain`, `name`, `version` (required for custom), `requirements` pinned, `iot_class`, `config_flow: true`; use config entries, not YAML platforms.
- Everything async: no blocking I/O in the event loop (HA logs "Detected blocking call"); wrap sync libraries with `hass.async_add_executor_job`.
- Poll through a `DataUpdateCoordinator` with one fetch for all entities; raise `UpdateFailed` so entities go unavailable instead of stale.
- Entities: `_attr_unique_id`, `_attr_has_entity_name = True`, `device_info` with stable identifiers; translations in `strings.json`.
- Tests: `pytest-homeassistant-custom-component`; CI with hassfest and the HACS action before publishing.

## 8. Debug sequence for "the automation did not run"
1. Trace exists? If no trace: trigger never fired (wrong entity id, `to:` value mismatch such as `"on"` vs `on` boolean, automation disabled, `mode: single` already running).
2. Trace stopped at a condition: read the evaluated values in the trace.
3. Action ran but device did not change: device unavailable, integration error in the log, another automation changed it back (check the logbook "triggered by").
4. Reproduce by setting states in Developer tools > States (does not change the real device) and re-reading the trace.

## Sources
- HA automation modes: https://www.home-assistant.io/docs/automation/modes/
- HA 2026.12 release notes: https://www.home-assistant.io/blog/2026/12/02/release-202612/
