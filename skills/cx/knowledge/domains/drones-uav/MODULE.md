# Drones and UAV software

> Load when: code or config for unmanned aircraft and vehicles: PX4 (`PX4-Autopilot`, `px4_msgs`, uXRCE-DDS), ArduPilot (Copter/Plane/Rover/Sub, Lua `scripts/*.lua`, `*.parm`), MAVLink (`pymavlink`, `mavutil`, MAVSDK, MAVROS), QGroundControl/Mission Planner param files (`*.params`), SITL (`sim_vehicle.py`, `make px4_sitl`), offboard/guided control, missions, geofence, failsafes, telemetry radios, companion computers. Skip when: ROS 2 robot stacks without a flight controller (`../robotics-ros/MODULE.md`), MCU firmware without MAVLink (`../embedded-iot/MODULE.md`), CV models only (`../computer-vision/MODULE.md`). Pairs with: `../robotics-ros/MODULE.md`, `../embedded-iot/MODULE.md`, `../networking-protocols/MODULE.md`, `../geospatial-maps/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Autopilot and exact version: PX4 tag (`param show SYS_AUTOSTART`, `ver all`) or ArduPilot (`VER` in GCS messages). Current (tags, 2026-12-21): PX4 v1.18.0; Copter/Plane 4.7.3 (2026-11-14). Parameters, modes and failsafes differ between versions and between the two stacks; 4.7 and 1.18 renamed many parameters.
2. Vehicle class, frame, MTOW and propeller size (the safety envelope).
3. Link topology: FC <-> companion (UART/USB/Ethernet), telemetry radio (SiK/RFD/ELRS MAVLink/LTE), GCS, RC receiver. Who sends heartbeats, with which system/component ids; MAVLink 2 or 1; signing on?
4. Control interface: MAVLink setpoints, MAVSDK, MAVROS, PX4 ROS 2 (uXRCE-DDS, `px4_msgs` must match the firmware tag), ArduPilot DDS or Lua scripting.
5. Failsafe configuration as actually loaded on the vehicle: RC loss, GCS/data-link loss, offboard loss, battery, EKF/position loss, geofence, Remote ID. Read parameters from the vehicle, not from a template.
6. Simulation: PX4 SITL + Gazebo (Harmonic/Jetty), ArduPilot `sim_vehicle.py`, Docker. In the sandbox SITL is the ceiling; real flight is never run.
7. Where and how it will fly: country, airspace, line of sight, people nearby, operator registration. You give pointers, not legal advice.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Autopilot for research/ROS 2 | PX4 v1.18 (`px4_msgs` tag v1.18.0; MAVLink 2 default since 1.17) | ArduPilot when you need its vehicle breadth, Lua scripting, or mature fixed-wing/rover/sub features |
| Autopilot for hobby/commercial multirotor and planes | ArduPilot Copter/Plane 4.7.x | PX4 when the airframe vendor ships it |
| High-level API (Python) | `mavsdk` 4.x (4.6.0, 2026-12-18): native C++ binding, no `mavsdk_server`; NEW API (`mavsdk.asyncio`: `Mavsdk`, `first_autopilot`, `ActionAsync(drone)`), sync API in `mavsdk` | 3.x code (`from mavsdk import System`): `mavsdk-grpc` as `import mavsdk_grpc as mavsdk`, or pin `mavsdk<4`; pymavlink for raw messages |
| Raw MAVLink (Python) | pymavlink 2.4.50 (2026-09-24, LGPLv3) | `rust-mavlink`, `gomavlib`, C headers from `mavgen` |
| ROS 2 bridge | PX4: uXRCE-DDS + `px4_msgs`; ArduPilot: its DDS interface or MAVROS | MAVROS for mixed MAVLink fleets |
| Simulation | PX4: `make px4_sitl gz_x500`; ArduPilot: `sim_vehicle.py -v ArduCopter --console --map` | Docker `px4io/px4-sitl-gazebo:v1.18.0` in CI |
| Ports in SITL | PX4: GCS UDP 14550, offboard APIs UDP 14540, simulator TCP 4560 | ArduPilot SITL: TCP 5760 (MAVProxy forwards UDP 14550) |
| Companion link | Ethernet or high-baud UART (921600) with hardware flow control | USB only for bench work (resets, disconnects) |
| Link security | MAVLink 2 signing on links that leave the airframe | Encrypted transport (WireGuard over LTE) for remote ops: signing authenticates, it does not encrypt |

## Rules
1. Safety first: props off for any bench test, firmware update, motor test or parameter change on a powered vehicle; a test that needs spinning props needs a test stand or a clear outdoor area with the pilot holding a kill switch.
2. Never arm or fly real hardware from your code without the operator's explicit yes for that exact run; generated code defaults to SITL connection strings.
3. Never bypass pre-arm checks (force arm 21196, `ARMING_CHECK=0` up to 4.6, any non-zero `ARMING_SKIPCHK` from 4.7, disabling failsafes) to "make it work"; fix the cause the PreArm message names. Force DISARM (param1 0, param2 21196) is a legitimate emergency stop.
4. Every autonomous behaviour has a working failsafe path: RC loss, data-link loss, offboard/guided command loss, low battery, position loss, geofence breach. Test each in SITL before any field test.
5. Stream setpoints continuously: PX4 offboard needs a >= 2 Hz proof-of-life stream before switching and while in offboard (else `COM_OF_LOSS_T` triggers the failsafe set by `COM_OBL_RC_ACT`); ArduPilot GUIDED stops velocity/acceleration targets after `GUID_TIMEOUT` (3 s default).
6. Frames and units: MAVLink local frames are NED (z positive DOWN, so 5 m up is `z = -5`); global altitudes say whether they are AMSL, relative to home, or terrain; angles in radians unless the field says degrees (`*_deg`); lat/lon as int32 degE7 in `*_INT` messages.
7. Wait for the vehicle's answer: check `COMMAND_ACK` result (and `MAV_RESULT_IN_PROGRESS`), mode change, and armed state from `HEARTBEAT` before the next step; a sent command is not an executed one.
8. Address messages correctly: learn `target_system`/`target_component` from the vehicle's heartbeat; your own ids must be unique on the network (GCS conventionally 255, companion its own id).
9. A pilot with RC must always be able to take over: keep RC override enabled (PX4 `MAN_OVERRIDE_SPD` since 1.18; ArduPilot mode switch), never map a channel your code also drives.
10. Geofence and altitude limit match the operating area and the legal ceiling (EU open category: 120 m above ground) before any autonomous flight; use `FENCE_*` (ArduPilot) / `GF_*` (PX4).
11. Pin firmware versions and parameter sets per vehicle in git (`*.parm`, `*.params` diffs reviewed); upgrade on the vehicle (first boot converts) and export a fresh file, because an old file loaded by name sets nothing for renamed parameters. Traps: PX4 1.17 `PWM_*_TRIM` -> `PWM_*_CENTER` (not migrated); 1.18 `COM_RC_OVERRIDE` -> `MAN_OVERRIDE_SPD`, `EKF2_EN_BOOT` -> `EKF2_SENS_EN`, GPS offsets -> `SENS_GPS{0,1}_*`; Copter 4.7 SI renames (`RTL_ALT` cm -> `RTL_ALT_M`, `WPNAV_*` -> `WP_*`, `SYSID_THISMAV` -> `MAV_SYSID`, `SRn_*` -> `MAV(n+1)_*`), `ARMING_CHECK` -> `ARMING_SKIPCHK` with inverted bits, a customised `ATC_INPUT_TC` x0.66.
12. Logs are evidence: keep `.ulg` (PX4) / `.bin` dataflash (ArduPilot) for every test and review them (vibration, EKF innovations, battery sag) before the next flight.
13. Legal: point to the regulator (EASA/national authority in the EU; in Algeria the defence ministry's CNSAPB under Presidential Decree 21-285 and the October 2025 decree), state that it is not legal advice, and never help evade Remote ID, registration or no-fly restrictions.

**Expert moves.**
- Build everything in SITL with the same connection string and parameters as the vehicle; diff the vehicle's params against SITL before field tests.
- Use the autopilot's position controller (position or velocity setpoints) instead of writing your own attitude loops; attitude/thrust setpoints only when you own the full control stack and its failsafes.
- Stamp setpoints with the autopilot's time base (`TIMESYNC`); drop ones older than ~200 ms on the companion.
- Request message rates explicitly (`MAV_CMD_SET_MESSAGE_INTERVAL`, `MAV_CMD_REQUEST_MESSAGE`; PX4 1.18 removed older request commands) instead of relying on default streams.
- Vibration kills estimators: check `VIBE` (ArduPilot) / `vehicle_imu_status` (PX4) clipping before tuning anything; soft-mount the FC, balance props.
- Battery failsafes in mAh (calibrated current sensor) plus a time-to-home reserve; voltage sags under load. Missions: library upload, read back, compare.

## Patterns
**MAVSDK-Python 4.x (`mavsdk.asyncio`): guarded offboard velocity control (SITL).**
```python
import asyncio
from mavsdk.asyncio import Mavsdk, Configuration, ComponentType
from mavsdk.asyncio.plugins.action import ActionAsync
from mavsdk.asyncio.plugins.offboard import OffboardAsync, OffboardError, VelocityNedYaw
from mavsdk.asyncio.plugins.telemetry import TelemetryAsync

async def main(url="udpin://0.0.0.0:14540"):          # SITL default for APIs
    sdk = Mavsdk(Configuration.create_with_component_type(ComponentType.GROUND_STATION))
    await sdk.add_any_connection(url)
    drone = await sdk.first_autopilot(10.0)
    if drone is None: raise RuntimeError("no autopilot")
    action, offb, telem = ActionAsync(drone), OffboardAsync(drone), TelemetryAsync(drone)
    async for h in telem.subscribe_health():
        if h.is_global_position_ok and h.is_home_position_ok: break
    await action.arm()
    await offb.set_velocity_ned(VelocityNedYaw(0, 0, 0, 0))   # setpoint BEFORE start
    try: await offb.start()
    except OffboardError: await action.disarm(); raise
    for _ in range(50):                                  # keep streaming (>= 2 Hz; here 10 Hz)
        await offb.set_velocity_ned(VelocityNedYaw(1.0, 0, -0.5, 0))  # -0.5 = climb
        await asyncio.sleep(0.1)
    await offb.stop(); await action.land()
```
**pymavlink: connect, wait, command with ACK.**
```python
from pymavlink import mavutil
m = mavutil.mavlink_connection('udpin:0.0.0.0:14550', source_system=245)
m.wait_heartbeat(timeout=10)                              # sets m.target_system/component
m.mav.command_long_send(m.target_system, m.target_component,
    mavutil.mavlink.MAV_CMD_SET_MESSAGE_INTERVAL, 0,
    mavutil.mavlink.MAVLINK_MSG_ID_GLOBAL_POSITION_INT, 200_000, 0, 0, 0, 0, 0)
ack = m.recv_match(type='COMMAND_ACK', blocking=True, timeout=3)
if not ack or ack.result != mavutil.mavlink.MAV_RESULT_ACCEPTED: raise RuntimeError(ack)
```
**ArduPilot Lua.** `function update() ... return update, PERIOD_MS end; return update()`: always reschedule, or the script stops; skeleton in `mavlink-control.md`.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Offboard start rejected / vehicle drops out of offboard | No setpoint before start or stream < 2 Hz | Send setpoint first, stream continuously at 10-50 Hz |
| Commanded "up 5 m", vehicle descends | NED z positive down | Negate: up = negative z |
| Copter in GUIDED stops after 3 s | Velocity targets not refreshed within `GUID_TIMEOUT` | Stream at >= 2-5 Hz |
| Commands ignored silently | Wrong target ids, MAVLink 1 vs 2, signing mismatch | Learn ids from heartbeat; check `MAV_PROTO_VER`, signing keys |
| `COMMAND_ACK` DENIED/TEMPORARILY_REJECTED on arm | Pre-arm failure (GPS, EKF, calibration, RC, battery) | Read `STATUSTEXT` and fix the cause; never force-arm |
| Servo centres wrong after PX4 1.17 upgrade | `PWM_*_TRIM` replaced by `PWM_*_CENTER`, not migrated | Re-set centres |
| Manual takeover feels different after 1.18 | Override now speed-based (`MAN_OVERRIDE_SPD`) | Re-check override behaviour in SITL |
| Copter 4.7 feels sluggish on sticks | `ATC_INPUT_TC` rescaled | Multiply a customised 4.6 value by 0.66 |
| `from mavsdk import System` fails after a fresh install | `mavsdk` 4.x is the native binding with a new API | `mavsdk<4` or `mavsdk-grpc`, or port (pattern above) |
| Old `.param`/`.parm` loaded, RTL height or failsafe unchanged | renamed parameters (4.7 SI units, PX4 1.18) set nothing | Export a fresh file after the on-vehicle upgrade |
| ROS 2 topics empty with PX4 | `px4_msgs` version differs from firmware; agent not running | Match tags; run `MicroXRCEAgent` on the right port |
| Toilet-bowling / position drift | Compass interference, bad vibration, wrong GPS lever arm | Compass calibration away from metal; vibration check; per-GPS offsets |
| Link drops at range | Antenna orientation, power, airtime overload | Lower stream rates; better antennas; check RSSI/noise |
| GCS failsafe never triggers | ArduPilot GCS failsafe is inactive until a GCS has connected once | Verify `FS_GCS_ENABLE`, connect GCS before flight |

## Security
General: `../security/MODULE.md`.
- MAVLink without signing accepts commands from anyone who can reach the port: never expose 14550/14540/5760 to the internet; VPN for LTE links; MAVLink 2 signing on radios (32-byte key; `SETUP_SIGNING` only over USB/wired, never broadcast; details in `mavlink-control.md`).
- Companion computers: no default passwords, SSH keys only, firewall the MAVLink router, sign software updates.
- Remote ID must stay on where required; PX4 1.18 can failsafe on Remote ID loss.
- Never write code that disables geofence/Remote ID, spoofs position or targets people, property or restricted airspace.
- Treat waypoint and mission files from others as untrusted: validate altitudes, geofence and speed before upload.

## Performance
- Telemetry budget: SiK radios at 57600/64k air rate carry little; set rates per message (`SET_MESSAGE_INTERVAL`), drop what you do not use.
- Companion control loops at 20-50 Hz; heavier vision at lower rates feeding setpoints, never blocking the setpoint stream (separate task/thread).
- High-rate IMU logging only when tuning; PX4 1.18 rotates logs by default (`SDLOG_MAX_SIZE` 1024 MB per file). SITL speed-up: `PX4_SIM_SPEED_FACTOR`, `--speedup` (lockstep keeps them deterministic).

## Verify
| Check | Command | Verdict |
|---|---|---|
| Build | `make px4_sitl` / `./waf configure --board sitl && ./waf copter` | PASS/FAIL |
| SITL mission | `make px4_sitl gz_x500` (or `sim_vehicle.py -v ArduCopter`) + your script against it | completes, lands, disarms |
| Failsafes | In SITL: kill the companion, stop RC (`param set` sim RC loss / MAVProxy `rc` off), drain battery sim, breach fence | expected action each time |
| Lua | `sim_vehicle.py` with `SCR_ENABLE=1`, script in `scripts/` | no "script stopped" messages |
| Params | diff vehicle `.params` vs reviewed baseline | only intended changes |
| Logs | PX4 Flight Review / `pyulog`; ArduPilot `mavlogdump.py`, MAVExplorer | vibration, EKF ok |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain drones-uav` | no high findings |
| Real flight | operator only, checklist, legal area | NOT_RUN(unavailable) here, never claimed |

## Review checklist
- [ ] SITL by default; real vehicle only behind an explicit flag and the operator's yes.
- [ ] Heartbeat wait, ids, ACK + HEARTBEAT confirmation, timeouts on every receive; setpoints streamed.
- [ ] NED signs and altitude frames; failsafes and fence set and SITL-tested; no force-arm; RC takeover kept.
- [ ] Firmware, params and library major versions pinned; renames handled.
- [ ] Ports not exposed, signing/VPN off-airframe; Remote ID on; legal pointer without legal advice.

## Go deeper
- `mavlink-control.md`: open for MAVLink 2 framing, ids, commands vs messages, ACK/retry, rates, offboard/guided control in PX4 vs ArduPilot, MAVSDK 4.x migration, pymavlink recipes, missions, signing.
- `failsafes-sitl-testing.md`: open for the failsafe matrix (PX4 and ArduPilot parameters), geofence, battery planning, SITL setups and CI, fault injection, log review.
- `hardware-radios-legal.md`: open for flight controller and companion wiring, telemetry radios and link budgets, GNSS/compass placement, power, bench safety, and the EU/Algeria regulatory pointers.

## Sources
- PX4 v1.18 release notes: https://docs.px4.io/v1.18/en/releases/1.18.html ; v1.17: https://docs.px4.io/main/en/releases/1.17.html
- PX4 offboard mode: https://docs.px4.io/main/en/flight_modes/offboard.html ; simulation ports: https://docs.px4.io/main/en/simulation/
- ArduPilot: https://discuss.ardupilot.org/t/copter-4-7-0-released/144650 ; renames: https://ardupilot.org/copter/docs/common-param-name-changes.html
- MAVLink signing: https://mavlink.io/en/guide/message_signing.html
- MAVSDK 4.x migration: https://mavsdk.mavlink.io/main/en/python/migration.html ; https://pypi.org/project/mavsdk/
- EASA open category: https://www.easa.europa.eu/en/node/119320 ; Algeria: `hardware-radios-legal.md`
