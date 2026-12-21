# micro-ROS bridges and motor control loops

> Read when: an MCU drives motors or reads sensors for a ROS 2 robot: micro-ROS on ESP32/RP2040/STM32/Teensy, `micro_ros_platformio`, `micro_ros_espidf_component`, XRCE-DDS agent, encoders, H-bridges, PWM, PID, wheel speed loops. Verified: 2026-12-21.

## Split of responsibilities
| Layer | Runs | Rate | Owns |
|---|---|---|---|
| MCU firmware | hardware timer ISR or RTOS task | 200-1000 Hz | PWM, encoder counting, wheel speed PID, current limit, command watchdog, E-stop input |
| Bridge (micro-ROS or serial) | MCU <-> host | 20-100 Hz | wheel setpoints in, wheel position/velocity + IMU out |
| ros2_control / nodes | host | 50-200 Hz | kinematics, odometry, limits, Nav2 |
Never close a fast loop across the bridge (host PID on MCU encoder data over Wi-Fi): latency jitter of tens of milliseconds makes it oscillate.

## micro-ROS or a plain serial protocol?
| Pick micro-ROS when | Pick a serial protocol + host node when |
|---|---|
| MCU has RTOS-class RAM (ESP32, RP2040/RP2350, STM32F4/H7, Teensy 4) | small AVR/Cortex-M0 boards, very tight RAM |
| You want topics/services/params on the MCU itself | one fixed packet each way is enough (setpoints, encoder counts) |
| Several MCUs or Wi-Fi nodes join the graph | you need full control of timing and framing (COBS + CRC16 framing, sequence numbers) |
A custom serial link is not inferior: it is what most ros2_control hardware interfaces talk to. Write it with framing, CRC, version byte and a heartbeat.

## micro-ROS facts that bite
- `micro_ros_platformio` (Dec 2026): `board_microros_distro` = humble, jazzy, kilted (default) or rolling; Lyrical is not listed yet and Kilted is EOL, so set the value explicitly to match the host (normally `jazzy`). Run the agent of the same distro: `docker run -it --rm --net=host microros/micro-ros-agent:jazzy serial --dev /dev/ttyUSB0 -v6` (or `udp4 --port 8888`).
- Transports: `serial` (default), `wifi`, `wifi_nina`, `native_ethernet`, `ethernet`, `custom` (register your own read/write with `rmw_uros_set_custom_transport()`).
- All entities are statically allocated. Limits come from the colcon meta file (`board_microros_user_meta = my.meta` in platformio.ini): `RMW_UXRCE_MAX_NODES`, `..._PUBLISHERS`, `..._SUBSCRIPTIONS`, `..._SERVICES`, `..._CLIENTS`, `..._HISTORY`. The default `colcon.meta` allows 1 node, 10 publishers, 5 subscriptions, 1 service, 1 client, history 4 (Teensy 3.x uses `colcon_lowmem.meta`; Due, Zero and Nano RP2040 Connect `colcon_verylowmem.meta`). Creating one entity more than the limit fails at runtime; check every `rcl*_init` return. An rclc parameter server alone uses five services (plus an optional publisher) and `RCLC_EXECUTOR_PARAMETER_SERVER_HANDLES` executor handles: raise `RMW_UXRCE_MAX_SERVICES` to at least 5 before adding one.
- The rclc executor is sized at init (`rclc_executor_init(&exec, &support.context, N_HANDLES, &alloc)`): N must count every subscription, timer, service and client, or `add_*` fails.
- Message size: reliable streams fragment big messages only up to the stream buffer (MTU x history). Arrays (`LaserScan`, `Image`) need preallocated sequence buffers on the MCU; prefer small custom messages or `Int32MultiArray` with fixed capacity.
- The agent can restart, the USB cable can wiggle: write a state machine `WAITING_AGENT -> CREATE_ENTITIES -> CONNECTED -> DESTROY` with `rmw_uros_ping_agent(timeout_ms, attempts)` and recreate entities on reconnect; stop motors in every state except CONNECTED.
- Time: call `rmw_uros_sync_session(timeout_ms)` after connecting and stamp messages with `rmw_uros_epoch_nanos()`; an unsynced MCU stamps 1970 and TF drops the data.
- Do not publish from ISRs; set flags and publish from the executor loop. Keep `rclc_executor_spin_some` timeouts short so the control loop is not starved.
- The README says the library is "not ready for production use" and was not developed or tested for a specific use case: keep a hardware E-stop and firmware watchdog regardless.

## Encoders
- Counts per wheel revolution = encoder lines (PPR) x 4 (quadrature, both edges of both channels) x gear ratio. Write it down; most "wrong distance" bugs are a missing x4 or a gear ratio from the shop listing instead of a measured one.
- Count in hardware: ESP32 PCNT, STM32 timer encoder mode, RP2040/RP2350 PIO program. Software interrupts on every edge lose counts above a few tens of kHz edge rate and steal CPU from the loop.
- Use a 32-bit or 64-bit accumulated count, handle 16-bit hardware counter wrap with a signed difference each period.
- Speed estimation: at high speed, counts per fixed period; at low speed, time between edges (1/T); blend or switch with hysteresis. Low-pass the result before the derivative term.
- Hall encoders on cheap gear motors (N20, JGA25-370 class, 7-11 PPR before gearing) are fine for wheels; magnetic absolute encoders (AS5600 class) for joints.

## Motor drivers (pick by current and voltage)
| Driver class | Use | Watch |
|---|---|---|
| TB6612FNG / DRV8833 | small 6-12 V gear motors, about 1 A continuous | stall current of the motor often exceeds the driver: measure it |
| BTS7960 / VNH-class modules | 12-24 V, tens of amps | heat sinking, current sense pin for stall detection |
| L298N | avoid for new work | bipolar, drops about 2 V, heats |
| ESC + BLDC with FOC (SimpleFOC, ODrive/moteus class) | quiet, efficient wheels and joints | encoder calibration, tuning current loop first |
- PWM at 20 kHz or more is inaudible; check the driver's maximum PWM frequency and dead time. Slow decay (brake) gives a more linear speed vs duty curve than fast decay (coast).
- Supply: battery -> fuse -> E-stop contactor or switch on motor power -> drivers; logic on its own regulator; bulk capacitor at each driver; common ground star point. Electrical details in `../electronics-pcb/power-and-protection.md`.

## Speed loop that behaves
```c
// Fixed-rate (e.g. 500 Hz) from a hardware timer. Units: rad/s in, duty -1..1 out.
typedef struct { float kp, ki, kd, kff, ks, i, prev_meas, d_filt, alpha, out_min, out_max; } pid_ctl_t;
float pid_step(pid_ctl_t *p, float setpoint, float meas, float dt) {
  float err = setpoint - meas;
  float ff = p->kff * setpoint + (setpoint > 0 ? p->ks : setpoint < 0 ? -p->ks : 0); // feedforward does most work
  float d = -(meas - p->prev_meas) / dt;            // derivative on measurement: no kick on setpoint steps
  p->d_filt += p->alpha * (d - p->d_filt);            // first-order low-pass on D
  p->prev_meas = meas;
  float u = ff + p->kp * err + p->i + p->kd * p->d_filt;
  float sat = u > p->out_max ? p->out_max : u < p->out_min ? p->out_min : u;
  if (sat == u || (u > p->out_max && err < 0) || (u < p->out_min && err > 0))
    p->i += p->ki * err * dt;                         // conditional integration = anti-windup
  return sat;
}
```
- Tune in this order: feedforward (`kff` from duty needed per rad/s at steady state, `ks` to break static friction), then P until slight overshoot, then I to remove the remaining error. Velocity loops rarely need D.
- Reset the integrator and output when the command watchdog trips or the motor is disabled, or the wheel lurches on re-enable.
- Clamp acceleration of the setpoint (ramp) on the MCU too: Nav2 limits do not protect against a teleop node publishing 2 m/s instantly.
- Watchdog: no fresh setpoint within 200-500 ms -> setpoint 0 and brake. Log the trip.
- Position loops (arms, pan-tilt): cascade position P (outer, slower) over velocity PI (inner, faster), inner loop at least 5-10x the outer bandwidth.

## IMU and sensor fusion on the MCU side
- Read IMUs at a steady rate using their FIFO or data-ready interrupt; publish `sensor_msgs/Imu` with covariance arrays filled (set `orientation_covariance[0] = -1` if you do not provide orientation).
- Calibrate gyro bias at standstill on boot (robot must not move for 1-2 s); temperature changes in an Algerian summer move the bias, so re-estimate when stationary.
- Mount the IMU near the rotation centre, rigidly, away from motor magnets; record its frame in the URDF.

## Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Agent sees no client | same distro agent/firmware | baud/port, transport in platformio.ini | `RMW_UXRCE` limits and entity init return codes |
| Works then stops after minutes | reconnect state machine missing | heap/stack overflow (watermarks) | power dip on motor start resets MCU |
| Wheel speed oscillates | loop period jitter | noisy speed estimate (no filter, 1/T at high speed) | kp too high without feedforward |
| One wheel slower at same command | motor/gearbox mismatch | encoder sign or missing counts | per-wheel feedforward |
| Robot lurches when enabled | integrator not reset | stale setpoint | PWM pins float during boot (pull-downs on driver inputs) |

## Sources
- https://github.com/micro-ROS/micro_ros_platformio
- https://components.espressif.com/components/micro-ros/micro_ros_espidf_component
- https://raw.githubusercontent.com/micro-ROS/micro_ros_platformio/main/metas/colcon.meta
- https://raw.githubusercontent.com/ros2/rclc/rolling/rclc_parameter/README.md
- https://control.ros.org/kilted/doc/ros2_controllers/doc/migration.html
