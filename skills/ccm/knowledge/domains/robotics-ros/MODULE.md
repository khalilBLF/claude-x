# Robotics and ROS 2

> Load when: ROS 2 code or robots: `package.xml`, `CMakeLists.txt` with `ament_cmake`, `setup.py`/`setup.cfg` with `ament_python`, `*.launch.py`/`*.launch.xml`, `*.urdf`/`*.xacro`/`*.sdf`, Nav2 or MoveIt 2 YAML, `ros2_control` configs, micro-ROS firmware; rclcpp, rclpy, tf2, QoS, Gazebo (gz sim), odometry, IMU/EKF fusion, motor PID, encoders. Skip when: bare firmware with no ROS (`../embedded-iot/MODULE.md`), PCB work (`../electronics-pcb/MODULE.md`), PLC cells (`../industrial-automation/MODULE.md`). Flight controllers/MAVLink: `../drones-uav/MODULE.md`; boards, kernels, PREEMPT_RT images: `../embedded-linux/MODULE.md`. Pairs with: `../embedded-iot/MODULE.md`, `../computer-vision/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Distro: `echo $ROS_DISTRO`, Dockerfile `FROM ros:<distro>`, CI images. Support: Humble to May 2027, Jazzy (Ubuntu 24.04) to May 2029, Kilted EOL (final sync 2026-11-30), Lyrical to May 2031 (Tier 1: Ubuntu 26.04, Windows 11; Noble is Tier 3, so no binaries). A Kilted project must move now.
2. Middleware and discovery: `RMW_IMPLEMENTATION` (default Fast DDS), `ROS_DOMAIN_ID`, `ROS_AUTOMATIC_DISCOVERY_RANGE` / `ROS_STATIC_PEERS` (replaced `ROS_LOCALHOST_ONLY`). `rmw_zenoh_cpp` is Tier 1 since Kilted and needs a router (`ros2 run rmw_zenoh_cpp rmw_zenohd`); Humble and newer distros cannot talk over Zenoh. Fast DDS 3 (Kilted+) reads `FASTDDS_DEFAULT_PROFILES_FILE`.
3. Graph: `ros2 node list`, `ros2 topic info -v /topic` (QoS per endpoint), `ros2 doctor --report`, `view_frames`, `rqt_graph`.
4. TF tree: one parent per frame, REP 105 chain `map -> odom -> base_link`, exactly one publisher of each transform (EKF or the diff drive controller, never both).
5. Time: `use_sim_time` on every node when a simulator publishes `/clock`; mixed clocks give `TF_OLD_DATA` and extrapolation errors.
6. Executors and callback groups: anything that waits inside a callback.
7. Velocity message type on each side of `cmd_vel` (`Twist` vs `TwistStamped`), units (m/s, rad/s), frames, timeouts.
8. Build: `rosdep install --from-paths src -yi`, then `colcon build --symlink-install`; package.xml vs CMake deps.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Distro | Jazzy LTS (most packages) or Lyrical LTS (to 2031) | Humble only for a 22.04 fleet until May 2027 |
| Simulator | Gazebo Harmonic (Jazzy), Jetty (Lyrical), via `ros_gz` | Gazebo Classic is EOL (Jan 2025): migrate |
| Hardware interface | `ros2_control` + `ros2_controllers` (diff_drive, joint_trajectory) | custom node only for odd buses; still publish `JointState` |
| Navigation | Nav2 with `robot_localization` EKF feeding `odom -> base_link` | SLAM Toolbox for mapping, AMCL for `map -> odom` |
| Manipulation | MoveIt 2 + `moveit_configs_utils`, ros2_control JTC | Servo for teleop/visual servoing |
| MCU bridge | micro-ROS (XRCE-DDS agent) on ESP32/RP2040/STM32/Teensy | plain serial protocol + host node when RAM < ~32 KB or no RTOS |
| Language | C++ (`rclcpp`) for drivers, control loops, components; Python for orchestration, tools, tests | Python control only above ~10 ms periods with no hard deadline |
| Executor | `SingleThreadedExecutor`; Lyrical `EventsCBGExecutor` (10-15% less CPU per release notes) | `MultiThreadedExecutor` + callback groups when callbacks must overlap |
| QoS | Sensors: publisher reliable, subscriber `SensorDataQoS` (REP 2003); maps, `robot_description`, `tf_static`: reliable + transient local | best effort both sides over lossy Wi-Fi |

## Rules
1. Never block a callback (sleep, sync service call, `spin_until_future_complete`, long loops), because a single-threaded executor then stops every timer and subscription of that node; use `call_async` + a future callback, or a reentrant/separate callback group on a `MultiThreadedExecutor`.
2. Choose QoS per topic and check both ends with `ros2 topic info -v`, because a reliable subscriber silently receives nothing from a best-effort publisher, and a volatile subscriber never gets a latched map.
3. Look up transforms with a timeout or at `TimePointZero` for latest, and stamp outputs with the input's stamp, because `now()` without waiting fails with extrapolation errors on every timing jitter.
4. Keep one publisher per TF edge and one tree; set `enable_odom_tf: false` on the drive controller when an EKF publishes `odom -> base_link`, because two publishers make the robot jump.
5. Give every link that has collision geometry a physically plausible `<inertial>` (mass > 0, inertia from the shape formula), because simulators drop or explode bodies without it.
6. Use SI units and REP 103 axes (x forward, y left, z up; rad, m/s), because unit mixups show up only as "the robot spins the wrong way".
7. Match the velocity type end to end: Jazzy `diff_drive_controller` takes `TwistStamped`, Nav2 publishes `TwistStamped` by default from Kilted (`enable_stamped_cmd_vel`), twist_mux has `use_stamped`; a mismatch means no motion and no error.
8. Put a command timeout on every actuator path (controller `cmd_vel_timeout`, firmware watchdog), because a dropped link otherwise leaves the last velocity running.
9. Hard safety (E-stop, bumpers, current limits) lives in hardware/firmware, never only in a ROS node, because nodes crash and DDS can stall.
10. Declare every parameter with type and range; read them once in `on_configure` or through a parameter callback that validates, because undeclared params are silently ignored.
11. Use lifecycle nodes for drivers and anything Nav2 manages, so bring-up order and reconnects are explicit.
12. Keep RT loops allocation-free: preallocate messages, no logging per cycle (`RCLCPP_*_THROTTLE`), no `std::string` building in the control path.
13. On Kilted+ replace `ament_target_dependencies()` with `target_link_libraries(... PUBLIC pkg::target)` (deprecated; fine on Humble/Jazzy, so version-guard shared code).

**Expert moves.** (a) Budget the loop before coding: `n_joints x bus frame time + controller update` < period (10 ms at the default 100 Hz). (b) Tune gains only after zero overruns and execution-time std dev < 100 µs. (c) Hardware faults return `return_type::ERROR` and trigger `fallback_controllers`; never log-and-continue. (d) Hardware plugins: no `export_*_interfaces` overrides, no `double*` handles, `get_optional()` not `get_value()` (all deprecated in Jazzy, removed in Lyrical); `set_value(0.0)`, since `set_value(0)` throws on a double interface in Lyrical. (e) Wi-Fi or fleet: Zenoh router or discovery server from day one; namespaced robots remap `/tf:=tf`. (f) Calibrate odometry (5 m straight, 10 turns) before touching EKF or Nav2 gains. (g) Every hardware bug becomes a bag + `launch_testing` case before the fix. (h) Measure sensor mounting, never guess: 2 degrees of lidar yaw smears maps.

## Patterns
**Non-blocking service call from a callback (rclpy).**
```python
self.cli = self.create_client(Trigger, 'arm/home', callback_group=MutuallyExclusiveCallbackGroup())
def on_button(self, msg):
    if not self.cli.service_is_ready(): self.get_logger().warn('arm/home not ready'); return
    fut = self.cli.call_async(Trigger.Request())
    fut.add_done_callback(lambda f: self.get_logger().info(f'home: {f.result().success}'))
```

**Sensor subscription and latched map (rclcpp).**
```cpp
scan_sub_ = create_subscription<sensor_msgs::msg::LaserScan>(
  "scan", rclcpp::SensorDataQoS(), std::bind(&Node::onScan, this, _1));
map_sub_ = create_subscription<nav_msgs::msg::OccupancyGrid>(
  "map", rclcpp::QoS(1).reliable().transient_local(), std::bind(&Node::onMap, this, _1));
```

**TF lookup that tolerates latency.**
```cpp
try {
  auto t = tf_buffer_->lookupTransform("base_link", scan.header.frame_id,
                                       scan.header.stamp, rclcpp::Duration::from_seconds(0.05));
} catch (const tf2::TransformException & e) { RCLCPP_WARN_THROTTLE(get_logger(), *get_clock(), 2000, "%s", e.what()); return; }
```
Python: `self.buffer.lookup_transform(target, source, rclpy.time.Time(), timeout=Duration(seconds=0.1))`.

**Sim launch.** `gz_sim.launch.py`, `robot_state_publisher` with `ParameterValue(Command([...]), value_type=str)`, `use_sim_time: True` on every node, a `/clock` bridge, `ros_gz_sim create -topic robot_description`, then `spawner`; skeleton in `urdf-sim-moveit.md`.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| `ros2 topic echo` shows data, node gets nothing | QoS mismatch (reliable sub, best-effort pub) | `SensorDataQoS` on the sub; check `ros2 topic info -v` |
| Map/`robot_description` never arrives to late node | Volatile subscriber on a transient-local topic | Subscriber `transient_local()` + reliable |
| Node freezes after first service call | Sync `call()` / spin inside a callback | `call_async` + done callback, separate callback group |
| `Lookup would require extrapolation into the future` | Lookup at `now()` with no wait, or clock mix | Lookup at msg stamp with timeout; `use_sim_time` everywhere |
| Robot jumps/teleports in RViz | Two publishers of `odom -> base_link` | One publisher; `enable_odom_tf: false` or EKF `publish_tf: false` |
| Nav2 runs, robot never moves | `Twist` vs `TwistStamped` mismatch | Align `enable_stamped_cmd_vel`, twist_mux `use_stamped`, controller input |
| Robot falls through floor / flies in gz | Missing or tiny `<inertial>` | Mass + inertia formulas; check with gz "View > Inertia" |
| Robot spins when told to go straight | Wheel separation/radius wrong, or one motor/encoder inverted | Measure, calibrate (10 m straight, 10 turns), fix sign in firmware |
| Nodes on two PCs do not see each other | Domain id, discovery range, firewall, multicast blocked on Wi-Fi | Same `ROS_DOMAIN_ID`, `ROS_STATIC_PEERS` or Zenoh router, open UDP |
| Controller spawner times out | `controller_manager` not up, wrong `<parameters>` path, missing `use_sim_time` | Check gz plugin tag, YAML path, `ros2 control list_controllers` |
| `Unable to parse the value of parameter robot_description as yaml`, or a URDF cut short | launch `yaml.safe_load`s a raw xacro `Command`: `: ` raises, ` #` truncates | Wrap in `ParameterValue(..., value_type=str)` |
| Lyrical build fails in a hardware plugin or controller | removed handle/export APIs, `uint8[]` now `rosidl::Buffer<uint8_t>` | `ros2-control-hardware-rt.md` |
| Controller YAML key has no effect | parameter removed (`has_*_limits`, `use_stamped_vel`, `enable_feedforward`), silently ignored | Jazzy+: `.NAN` limits, `TwistStamped`; Kilted+: `feedforward_gain` |
| Plugin/controller "not found" | pluginlib XML name differs from URDF `<plugin>` or not exported | Match `pkg/Class`; `pluginlib_export_plugin_description_file` |
| micro-ROS entity creation fails on MCU | Static memory limits (max publishers/subs/services) or message > MTU*history | Raise limits in the `.meta`, use best effort, smaller messages |
| Oscillating wheel speed | PID on noisy encoder derivative, loop period jitter | Derivative on filtered measurement, fixed-rate loop on MCU |
| EKF drifts or explodes | Same quantity fused twice, zero/huge covariances, wrong frames | Fuse each axis from one source; realistic covariances; `two_d_mode` |

## Security
- DDS/Zenoh traffic is open by default: anyone on the network and domain can publish `cmd_vel`. Use SROS2 (`ros2 security` keystores, `ROS_SECURITY_ENABLE=true`, `ROS_SECURITY_STRATEGY=Enforce`) or keep the robot on an isolated network and expose only a gateway.
- Never bridge a robot's domain to the Internet: VPN or authenticated bridge (Zenoh TLS/ACL). `rosbridge`/Foxglove ports are remote-control endpoints: localhost or auth.
- Validate command ranges in the controller (velocity, joint limits), since any node can publish; Nav2's collision monitor is an extra layer, never the E-stop (rule 9).

## Performance
- Large messages (images, point clouds): composable nodes in one container with intra-process comms (`use_intra_process_comms(true)`) and `std::unique_ptr` publish; Lyrical `rosidl::Buffer` keeps `uint8[]` data on a GPU/accelerator backend (rmw_fastrtps_cpp or rmw_zenoh_cpp).
- Fast DDS shared memory works only between processes on one host; Wi-Fi multicast discovery storms: use discovery server, static peers or Zenoh.
- Control loops: ros2_control `update_rate` 100-1000 Hz with a `PREEMPT_RT` kernel for hard timing; keep Python out of the loop.
- Measure: `ros2 topic hz`, `ros2 topic bw` (several topics at once in Lyrical), `ros2_tracing`, `top -H` per thread; Lyrical bags publish `events/rosbag2_messages_lost`: a lossy recording shows up at once.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Build + unit tests | `colcon build --symlink-install && colcon test && colcon test-result --verbose` | PASS/FAIL |
| Lint | `ament_lint_auto` in CMake (`ament_cmake_cpplint`, `ament_flake8`, `ament_mypy`) | PASS/FAIL |
| URDF valid | `xacro robot.urdf.xacro > /tmp/r.urdf && check_urdf /tmp/r.urdf` | PASS/FAIL |
| QoS match | `ros2 topic info -v /scan` both ends compatible | PASS/FAIL |
| TF tree | `ros2 run tf2_tools view_frames`; `ros2 run tf2_ros tf2_echo map base_link` | one tree, no gaps |
| Controllers | `ros2 control list_controllers` shows `active` | PASS/FAIL |
| Integration | `launch_testing` with a bag or gz headless (`gz sim -s -r`) | needs ROS install, else `NOT_RUN(unavailable)` |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain robotics-ros` | leads to review |
Say which checks ran in sim, on hardware, or not at all; sim is no proof of motor direction, current or braking.

## Review checklist
- [ ] Distro supported (Kilted is EOL); no API removed in the target distro.
- [ ] No blocking call in callbacks; QoS per topic, checked on both ends.
- [ ] TF: one tree, one publisher per edge, timed lookups, input stamps; `use_sim_time` everywhere in sim.
- [ ] Inertial on every collision link; `check_urdf` passes.
- [ ] Command timeouts on every actuator, E-stop in hardware, `TwistStamped` end to end.
- [ ] Parameters declared and validated; no removed controller keys; deps in `package.xml` too.

## Go deeper
- `nav2-control-fusion.md`: open for Nav2 config, ros2_control and diff drive, odometry, `robot_localization` EKF, frames, tuning and bring-up order.
- `micro-ros-motor-control.md`: open for micro-ROS on ESP32/Pico/STM32, encoders, motor drivers, PID loops, anti-windup, MCU timing.
- `ros2-control-hardware-rt.md`: open for writing a `hardware_interface` plugin, the Kilted -> Lyrical behaviour changes, real-time `ros2_control_node` settings and diagnostics thresholds, fallback controllers, Zenoh/discovery for fleets and Wi-Fi, bag replay and mock-hardware CI.
- `urdf-sim-moveit.md`: open for URDF/xacro, inertia, Gazebo Harmonic/Jetty with `ros_gz` and `gz_ros2_control`, MoveIt 2 setup, Kilted-to-Lyrical migration items.

## Sources
- https://discourse.openrobotics.org/t/ros-2-lyrical-luth-released/55021
- https://raw.githubusercontent.com/ros2/ros2_documentation/rolling/source/Releases/Release-Kilted-Kaiju.rst
- https://raw.githubusercontent.com/ros2/ros2_documentation/rolling/source/Releases/Release-Lyrical-Luth.rst
- https://raw.githubusercontent.com/ros2/ros2_documentation/jazzy/source/Concepts/Intermediate/About-Quality-of-Service-Settings.rst
- https://discourse.openrobotics.org/t/new-rep-2003-sensor-data-and-map-qos-settings/35758
- https://discourse.openrobotics.org/t/notice-nav2-migrated-to-twiststamped-to-replace-twist-for-cmd-vel-topics/40944
- https://control.ros.org/jazzy/doc/ros2_controllers/doc/migration.html
- https://control.ros.org/master/doc/ros2_control/doc/migration.html
- https://raw.githubusercontent.com/ros2/launch_ros/rolling/launch_ros/launch_ros/utilities/evaluate_parameters.py
- https://gazebosim.org/docs/latest/releases/
- https://control.ros.org/master/doc/ros2_control/controller_manager/doc/userdoc.html
- https://github.com/ros2/rmw_zenoh
- https://discourse.openrobotics.org/t/preparing-for-final-kilted-sync-and-patch-release-2026-11-30/60246
