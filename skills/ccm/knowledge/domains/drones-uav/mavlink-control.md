# MAVLink and vehicle control

> Read when: writing a ground station, companion-computer controller, mission uploader or telemetry bridge with MAVLink, MAVSDK, pymavlink or MAVROS; porting MAVSDK-Python 3.x to 4.x; controlling PX4 offboard or ArduPilot GUIDED. Verified: 2026-12-21.

## 1. MAVLink in one page
- Messages (telemetry, setpoints) are fire-and-forget; commands (`COMMAND_LONG`/`COMMAND_INT`) expect a `COMMAND_ACK`. Some exchanges are protocols with their own handshake: missions, parameters, files (FTP), camera, gimbal.
- Every packet carries sender `sysid`/`compid`; targeted messages carry `target_system`/`target_component`. 0 means broadcast. Vehicle autopilot is usually `compid 1` (`MAV_COMP_ID_AUTOPILOT1`).
- MAVLink 2 adds extensions (new trailing fields), 24-bit message ids, and signing; PX4 defaults to MAVLink 2 since v1.17 (`MAV_PROTO_VER`), v1 only on explicit opt-in.
- `HEARTBEAT` at 1 Hz from every component: type, autopilot, base/custom mode, system status, armed flag (`MAV_MODE_FLAG_SAFETY_ARMED`). Losing it for a few seconds is how both sides detect link loss.
- `COMMAND_INT` carries lat/lon as int32 degE7 without float precision loss: prefer it for positions; `COMMAND_LONG` floats lose ~1 m at large coordinates.

## 2. Command discipline
```python
def command(m, cmd, *params, timeout=3.0, retries=3):
    p = list(params) + [0] * (7 - len(params))
    for confirmation in range(retries):
        m.mav.command_long_send(m.target_system, m.target_component, cmd, confirmation, *p)
        ack = m.recv_match(type='COMMAND_ACK', blocking=True, timeout=timeout)
        while ack and ack.command != cmd:                     # ignore ACKs for other commands
            ack = m.recv_match(type='COMMAND_ACK', blocking=True, timeout=timeout)
        if ack is None: continue                              # retry with confirmation+1
        if ack.result == mavutil.mavlink.MAV_RESULT_IN_PROGRESS:
            continue                                          # long-running: keep waiting in real code
        return ack.result
    raise TimeoutError(f'no ACK for command {cmd}')
```
- Increment `confirmation` on retries so the vehicle can tell a retry from a new command.
- Results: `ACCEPTED`, `TEMPORARILY_REJECTED` (try later), `DENIED` (not in this state), `UNSUPPORTED`, `FAILED`, `IN_PROGRESS`, `CANCELLED`. Each needs its own handling.
- Arm: `MAV_CMD_COMPONENT_ARM_DISARM` param1=1; the vehicle runs pre-arm checks. The special force value in param2 bypasses checks: do not use it in application code.
- After a mode change or arm, confirm from the next `HEARTBEAT` (custom mode, armed flag), not only from the ACK.

## 3. Streams and rates
- Ask for what you need: `MAV_CMD_SET_MESSAGE_INTERVAL` (param1 msg id, param2 interval in microseconds; -1 disables). One-shot: `MAV_CMD_REQUEST_MESSAGE`. PX4 1.18 removed older deprecated request commands.
- ArduPilot also has per-port stream-rate parameters (`SRn_*` up to 4.6, `MAV(n+1)_*` from 4.7); GCS software may override them on connect.
- ArduPilot 4.7 ids: own id `MAV_SYSID` (was `SYSID_THISMAV`); only senders whose sysid is `MAV_GCS_SYSID` (default 255, a range with `MAV_GCS_SYSID_HI`) count as GCS for the GCS failsafe, RC overrides and manual control. A companion on another sysid neither keeps the GCS failsafe alive nor gets its RC overrides accepted.
- Do not request every message at 50 Hz on a radio link: airtime saturates and commands get delayed. Telemetry: position 5-10 Hz, attitude 10-20 Hz on wired companion links, 2-4 Hz on SiK radios.

## 4. Offboard (PX4) vs GUIDED (ArduPilot)
| Topic | PX4 offboard | ArduPilot GUIDED |
|---|---|---|
| Entry | Stream setpoints (>= 2 Hz proof of life) first, then switch mode | Switch to GUIDED, then send targets |
| Loss of stream | After `COM_OF_LOSS_T` (1 s) -> failsafe per `COM_OBL_RC_ACT`; over ROS 2 only the `OffboardControlMode` keep-alive counts, so no failsafe fires when a node keeps it alive but stops sending setpoints: watchdog your own setpoint loop | After `GUID_TIMEOUT` (3 s) velocity/accel targets stop; attitude -> level hover |
| Setpoints | `SET_POSITION_TARGET_LOCAL_NED` / `_GLOBAL_INT` (type_mask selects pos/vel/acc/yaw), `SET_ATTITUDE_TARGET`; ROS 2: `OffboardControlMode` + `TrajectorySetpoint` | Same MAVLink messages; `GUID_OPTIONS` bits change behaviour (thrust semantics, yaw, S-curves) |
| Takeoff | Arm in offboard with a climbing setpoint, or use Takeoff mode then switch | `MAV_CMD_NAV_TAKEOFF` in GUIDED after arming |
| Without GPS | Needs some position/attitude source (VIO, mocap, flow) | `GUIDED_NOGPS` accepts attitude targets only |

**type_mask cheat.** Set bits IGNORE fields: velocity-only control ignores position and acceleration bits; mixing NaN and type_mask inconsistently is a common silent failure. Use library helpers (MAVSDK `set_velocity_ned`, MAVROS setpoint topics) unless you need raw control.

**Frames.** `MAV_FRAME_LOCAL_NED` (origin at EKF origin), `MAV_FRAME_BODY_OFFSET_NED`/`MAV_FRAME_BODY_NED` (vehicle-relative), `MAV_FRAME_GLOBAL_RELATIVE_ALT_INT` (alt above home). PX4 ROS 2 uses NED/FRD in `px4_msgs`, while ROS uses ENU/FLU (REP 103): convert explicitly at the boundary (`px4_ros_com` frame transforms) and test with a known motion.

## 5. MAVSDK
- `pip install mavsdk` (4.x, 4.6.0 on 2026-12-18) is the native binding: it calls C++ MAVSDK through a C wrapper, no `mavsdk_server`, no gRPC, and a NEW API. Two front ends in one wheel: `mavsdk` (synchronous, callbacks and threads) and `mavsdk.asyncio`.
- 3.x code (`from mavsdk import System`, `await drone.connect(system_address=...)`, `drone.action.arm()`, `from mavsdk.offboard import ...`) fails against 4.x with a migration hint. Keep it running with `pip install mavsdk-grpc` + `import mavsdk_grpc as mavsdk` (still released, tracks MAVSDK v4) or pin `mavsdk<4` (frozen); probe `mavsdk-grpc-api-on-v4`.
- 4.x shape: `sdk = Mavsdk(Configuration.create_with_component_type(ComponentType.GROUND_STATION))`, `await sdk.add_any_connection("udpin://0.0.0.0:14540")`, `drone = await sdk.first_autopilot(10.0)` (connection and discovery are separate: with several vehicles iterate `on_new_system()`/`get_systems()`). Plugins are objects built per system: `ActionAsync(drone)`, `OffboardAsync(drone)`, `TelemetryAsync(drone)` from `mavsdk.asyncio.plugins.<name>`. Streams are `subscribe_*()` async generators (`subscribe_health`, `subscribe_position`, `subscribe_flight_mode`); errors carry `e.result` (3.x: `e._result.result`).
- Plugins include `action`, `telemetry`, `offboard`, `mission`/`mission_raw`, `param`, `ftp`, `geofence`, `camera`, `gimbal`, `failure`, `remote_id`, `mavlink_direct` for anything missing.
- Telemetry streams never end: consume each in its own task and keep the latest value in shared state; awaiting one inside your control loop blocks it.
- `action.goto_location` uses AMSL altitude: add home AMSL to a relative height.
- Set rates with `telemetry.set_rate_*` before relying on fresh data.

## 6. pymavlink practice
- `mavutil.mavlink_connection('udpin:0.0.0.0:14550')` listens, `'udpout:host:14550'` sends first, `'tcp:127.0.0.1:5760'` for ArduPilot SITL, `'/dev/ttyACM0', baud=921600` for serial.
- `wait_heartbeat(timeout=...)` sets the target ids; without it `target_system` is 0.
- Always `recv_match(..., blocking=True, timeout=...)`; a lost link otherwise blocks forever.
- Mode names: `m.mode_mapping()` gives the right numbers for the connected autopilot; numeric custom modes differ between PX4 and ArduPilot.
- Set `os.environ['MAVLINK20'] = '1'` before importing `mavutil` when you need MAVLink 2 features with older dialect defaults.
- Generated code from `mavgen` is MIT; pymavlink itself is LGPLv3 (fine to link from closed tools; modifications to pymavlink must be shared).

## 7. Missions
- Upload: `MISSION_COUNT` -> vehicle requests each item (`MISSION_REQUEST_INT`) -> you send `MISSION_ITEM_INT` -> `MISSION_ACK`. Timeouts and retries per item; use MAVSDK `mission_raw` or pymavlink `mavwp` rather than writing it again.
- Item 0 is treated as home on ArduPilot; the stacks differ in such details, so always read the mission back and compare after upload.
- Validate before upload: max altitude, fence containment, distance between waypoints, speed, `NAV_RETURN_TO_LAUNCH`/landing at the end, and that the mission does not start with a takeoff to an absurd altitude.
- Geofence and rally points use the same protocol with `mission_type` set (fence, rally).

## 8. Signing
- 32-byte shared key on both ends; a 48-bit signature (SHA-256 truncated) and 48-bit timestamp (10 µs units since 2015-01-01) per packet; packets older than the last seen or more than one minute behind are rejected.
- Signing authenticates; it does not encrypt. Use it on radios and LTE links, plus a VPN for confidentiality.
- Key distribution: `SETUP_SIGNING` only over a secure link (USB, wired Ethernet), never broadcast or forwarded by routers (MAVLink spec); keys in persistent storage, stored on the SD card (PX4 1.18 activates signing only with a valid key on the SD card and rejects `SETUP_SIGNING` while armed); re-provision keys after upgrading from PX4 1.17 (`MAV_SIGN_CFG` removed).

## 9. ArduPilot Lua (on the flight controller)
```lua
local PERIOD_MS = 200
function update()
  if not arming:is_armed() then return update, 1000 end
  local loc = ahrs:get_location()
  if loc then gcs:send_text(6, string.format("alt %.1f", loc:alt() * 0.01)) end
  return update, PERIOD_MS      -- always reschedule, or the script stops
end
return update()
```
- `SCR_ENABLE 1`, reboot (creates `APM/scripts` on the SD card; SITL: `scripts/`). An error terminates that script; running out of memory terminates all scripts, and only a scripting restart or reboot brings them back, so a failsafe must never depend on a script.
- `SCR_HEAP_SIZE`: too low gives an out-of-memory pre-arm error, too high can starve terrain or even the EKF. Each script gets a fixed slice of VM instructions per run: short work per call, heavy logic on the companion.

## 10. Bridging and routing
- `mavlink-router` or `mavp2p` on the companion fans one FC link out to several clients (GCS, your app, logging); do not open the serial port from two processes.
- Give each client a unique system id; route by id, not by port guesses.
- Bridges must preserve message sequence and not re-sign or rewrite ids unless designed to.

## Sources
- PX4 offboard: https://docs.px4.io/main/en/flight_modes/offboard.html
- PX4 v1.17 and v1.18 release notes: https://docs.px4.io/main/en/releases/1.17.html , https://docs.px4.io/v1.18/en/releases/1.18.html
- ArduPilot Guided mode: https://ardupilot.org/copter/docs/ac2_guidedmode.html
- MAVLink signing: https://mavlink.io/en/guide/message_signing.html
- MAVSDK-Python on PyPI: https://pypi.org/project/mavsdk/ ; migration: https://mavsdk.mavlink.io/main/en/python/migration.html ; gRPC package: https://pypi.org/project/mavsdk-grpc/ ; pymavlink: https://pypi.org/project/pymavlink
- MAVSDK 4.x asyncio example and plugins: https://github.com/mavlink/MAVSDK/tree/main/py/mavsdk
- ArduPilot GCS parameters (MAV_GCS_SYSID): https://github.com/ArduPilot/ardupilot/blob/Copter-4.7.3/libraries/GCS_MAVLink/GCS.cpp ; Lua scripts: https://ardupilot.org/copter/docs/common-lua-scripts.html
