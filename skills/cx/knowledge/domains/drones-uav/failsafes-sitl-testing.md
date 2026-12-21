# Failsafes, geofence and SITL testing

> Read when: configuring or reviewing failsafes, geofence and battery reserves; setting up PX4 or ArduPilot SITL locally or in CI; injecting faults; reviewing flight logs before the next flight. Verified: 2026-12-21.

## 1. Failsafe matrix: decide each row before flying
| Event | PX4 (params to read) | ArduPilot Copter (params to read) | Sensible default action |
|---|---|---|---|
| RC loss | `COM_RC_LOSS_T` (0.5 s), `NAV_RCL_ACT` (default 2 Return; 1 Hold, 3 Land, 5 Terminate, 6 Disarm, 7 Hold without failsafe; no "disabled" in 1.18), exceptions in `COM_RCL_EXCEPT` | `FS_THR_ENABLE` (1 RTL, 3 Land, 4 SmartRTL or RTL, 5 SmartRTL or Land, 6 DO_LAND_START or RTL, 7 Brake or Land; 0 off), `FS_THR_VALUE`, `FS_OPTIONS` | Return, or Land if no position |
| GCS / data link loss | `NAV_DLL_ACT` (default 0 = disabled), `COM_DL_LOSS_T` (10 s) | `FS_GCS_ENABLE` (1 RTL, 3 SmartRTL or RTL, 4 SmartRTL or Land, 5 Land: NOT the RC numbering), `FS_GCS_TIMEOUT` (5 s, 2-120); only `MAV_GCS_SYSID` senders count | Continue mission if autonomous and fenced, else Return |
| Offboard/companion loss | `COM_OF_LOSS_T` (1 s), `COM_OBL_RC_ACT` (default 0 Position mode; 3 Return, 4 Land, 5 Hold) | `GUID_TIMEOUT` (3 s: stop), companion heartbeat watchdog in Lua or companion | Hold/Loiter, then Return |
| Low battery | `BAT_LOW_THR`, `BAT_CRIT_THR`, `BAT_EMERGEN_THR`, `COM_LOW_BAT_ACT` (default 0 = WARN ONLY; 3 = distance-aware return + critical return + emergency land, needs `BATn_CAPACITY`) | `BATT_LOW_VOLT/MAH`, `BATT_CRT_VOLT/MAH`, `BATT_FS_LOW_ACT`, `BATT_FS_CRT_ACT` | Warn -> Return -> Land |
| Position/EKF loss | `COM_POS_FS_*`, EKF checks | `FS_EKF_ACTION`, `FS_EKF_THRESH`, dead-reckoning failsafe | Land (or AltHold for pilot) |
| Geofence breach | `GF_ACTION`, `GF_MAX_HOR_DIST`, `GF_MAX_VER_DIST` | `FENCE_ENABLE`, `FENCE_TYPE`, `FENCE_ALT_MAX`, `FENCE_RADIUS`, `FENCE_ACTION` | Return; hard ceiling below legal limit |
| Vibration, crash | Crash/flip detection params | Vibration failsafe, `FS_CRASH_CHECK` | Disarm on crash |
| Remote ID loss (PX4 1.18) | new in-flight failsafe | per Remote ID module config | As regulation requires |
| Motor failure | `MOTFAIL_*` (PX4 1.18 `MOTFAIL_OFF` replaced low/high offsets) | frame-dependent | Land |

- Values above: PX4 v1.18.0 `commander_params.yaml` and Copter 4.7.3 `Parameters.cpp`. PX4's defaults leave data-link loss disabled and battery on warn-only: an autonomous vehicle needs both set. Several names were renamed in PX4 1.17/1.18 and in Copter 4.7, and a saved file loaded by name skips renamed ones (QGroundControl on 1.18, any GCS on 4.7): probe `renamed-flight-params`.
- ArduPilot: after a Radio/Battery/GCS/Terrain failsafe changes the mode, the vehicle stays in that mode until the pilot changes it; the GCS failsafe stays inactive if no GCS ever connected.
- Return altitude above the highest obstacle on the way home, below the legal ceiling.
- A failsafe that triggers Land over water, roads or people is not safe: plan rally points.

## 2. Battery planning
- Thresholds in mAh consumed (calibrated current sensor) beat voltage-only thresholds that sag under load and recover at hover.
- Reserve = time to return from the farthest point against the expected wind + landing + 20-30% margin. Compute it per mission, not once.
- Li-ion vs LiPo: different voltage curves; set per-cell thresholds from the pack's datasheet; cold weather cuts capacity.
- Log `BAT`/`battery_status` and compare predicted vs actual consumption after each flight.

## 3. Geofence design
- Inclusion polygon around the operating area + exclusion polygons for no-go zones + max altitude + max distance from home.
- Fence breach margin: the vehicle needs room to stop; set the fence inside the legal/physical boundary by stopping distance (speed^2 / 2a plus GPS error).
- Upload the fence with the mission protocol (`mission_type=FENCE`), read it back, and arm only when the autopilot reports fence enabled (pre-arm check).

## 4. SITL setups
**PX4**
```bash
git clone --recursive https://github.com/PX4/PX4-Autopilot.git && cd PX4-Autopilot && git checkout v1.18.0
make px4_sitl gz_x500                         # Gazebo; QGC connects on UDP 14550, APIs on 14540
PX4_SIM_SPEED_FACTOR=4 make px4_sitl gz_x500  # faster than real time (lockstep)
export PX4_PARAM_COM_OF_LOSS_T=1              # parameter override at start
docker run --rm -it px4io/px4-sitl-gazebo:v1.18.0   # CI image named in the 1.18 notes
```
**ArduPilot**
```bash
git clone --recurse-submodules https://github.com/ArduPilot/ardupilot.git && cd ardupilot
Tools/environment_install/install-prereqs-ubuntu.sh -y && . ~/.profile
sim_vehicle.py -v ArduCopter --console --map           # MAVProxy; SITL TCP 5760, UDP 14550 out
sim_vehicle.py -v ArduCopter -w --speedup 5            # wipe params, faster
```
- Multi-vehicle PX4: instances take API ports 14540-14549 sequentially.
- Gazebo (gz) Harmonic or Jetty match current ROS 2 distros; Gazebo Classic is EOL.
- In a cloud sandbox without GPU, run headless (`HEADLESS=1` for PX4 Gazebo) and expect slower than real time.

## 5. Fault injection in SITL
| Fault | PX4 | ArduPilot |
|---|---|---|
| RC loss | stop the joystick/manual input; or `failure rc_signal off` (failure injection, needs `SYS_FAILURE_EN=1`) | MAVProxy `param set SIM_RC_FAIL 1` |
| GPS loss | `failure gps off` | `param set SIM_GPS1_ENABLE 0` (current master/4.7 autotest name) |
| Battery | `SIM_BAT_DRAIN` = seconds from 100% to 0% (default 60); the simulated pack stops at `SIM_BAT_MIN_PCT` (default 50%), so lower it or the low-battery failsafe never fires | `param set SIM_BATT_VOLTAGE 10.5` |
| Wind | Gazebo world wind plugin | `param set SIM_WIND_SPD 10` |
| Companion crash | kill your offboard process | kill the script / stop GUIDED targets |
| Data link loss | stop the GCS | close MAVProxy link |
Parameter names for SITL faults change between versions: list them (`param show SIM_*`, `param show SYS_FAILURE*`) before scripting tests.

## 6. Tests in CI
- One scenario per failsafe: start SITL, arm, take off to 10 m, inject fault, assert the mode transition and landing/disarm within a deadline, collect the log as an artifact.
- Assertions read telemetry (MAVSDK `telemetry.flight_mode()`, `in_air()`, `armed()`), not log text.
- Keep SITL images pinned by tag; record autopilot version in test output.
- Flaky SITL tests usually mean timing assumptions: wait on telemetry conditions with timeouts, never on fixed sleeps.

## 7. Log review before the next flight
- PX4 `.ulg`: Flight Review (web) or `pyulog` (`ulog_info`, `ulog_params`); look at vibration (accel clipping), EKF innovation test ratios, battery voltage under load, actuator saturation, RC/link loss events.
- ArduPilot `.bin`: MAVExplorer or `mavlogdump.py`; `VIBE` (clip counts), `XKF4` innovations, `BAT`, `RCOU` saturation, `ERR` and `EV` messages.
- Red flags (rules of thumb, not autopilot limits): motor outputs near max in hover (underpowered), clipping, compass variance spikes when motors spin (interference), GPS HDOP > 1.5 or satellites < 10 at takeoff.

## Sources
- ArduPilot failsafe landing page and GCS failsafe: https://ardupilot.org/copter/docs/failsafe-landing-page.html , https://ardupilot.org/copter/docs/gcs-failsafe.html
- PX4 offboard and simulation: https://docs.px4.io/main/en/flight_modes/offboard.html , https://docs.px4.io/main/en/simulation/
- PX4 v1.18 release notes: https://docs.px4.io/v1.18/en/releases/1.18.html
- PX4 v1.18.0 parameter definitions: https://github.com/PX4/PX4-Autopilot/blob/v1.18.0/src/modules/commander/commander_params.yaml , battery simulator: https://github.com/PX4/PX4-Autopilot/blob/v1.18.0/src/modules/simulation/battery_simulator/battery_simulator_params.yaml
- ArduPilot Copter 4.7.3 parameters: https://github.com/ArduPilot/ardupilot/blob/Copter-4.7.3/ArduCopter/Parameters.cpp ; renames: https://ardupilot.org/copter/docs/common-param-name-changes.html
