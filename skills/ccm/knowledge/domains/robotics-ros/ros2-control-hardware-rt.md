# ros2_control hardware components, real-time tuning, middleware and replay testing

> Verified: 2026-12-21. Read when: writing or porting a `hardware_interface` plugin (Actuator/Sensor/System), moving a robot from Humble to Jazzy/Kilted/Lyrical ros2_control APIs, tuning `ros2_control_node` for real time (priority, memory lock, CPU pinning, overruns, diagnostics), choosing Zenoh vs Fast DDS for a fleet or Wi-Fi, or building bag-replay and mock-hardware CI.

## Hardware component: the Jazzy+ shape (Humble code does not port as-is; on Lyrical the old forms no longer compile)
| Humble habit | Jazzy and later | Why it matters |
|---|---|---|
| Override `export_state_interfaces()` / `export_command_interfaces()` and keep `std::vector<double>` buffers | Delete both overrides and buffers: interfaces are created from the `<ros2_control>` tag by `on_export_*_interfaces()`; read/write with `set_state("joint1/position", v)`, `get_command("joint1/velocity")` | Two sources of truth (URDF tag and your vectors) drift; names are fully qualified `<joint>/<interface>` (with prefix if any) |
| `double v = handle.get_value();` | `auto v = handle.get_optional();` (or `bool get_value(double&)`); check `set_value()`'s `bool` | Async controllers/hardware can make a value momentarily unavailable; the unchecked form is deprecated |
| `on_init(const HardwareInfo & info)` | `on_init(const HardwareComponentInterfaceParams & params)` (preferred in Kilted, the signature in Lyrical), info at `params.hardware_info`; call the base `on_init` first | `params.executor` (weak_ptr) adds your own node to the CM executor |
| `thread_priority` in `HardwareInfo` | `async_params` in `HardwareComponentParams` | Deprecated field |
| Extra values (driver temperature, bus errors) as fake joints | `export_unlisted_state_interface_descriptions()` (also command) | Keeps the URDF honest; values reachable via `get_state`/`set_state` |
| `StateInterface(name, iface, &member)` | handles own their value; the `double*` constructor and `operator bool()` are gone in Lyrical (`is_valid()`) | there is no member to point at any more |
| `set_value(0)` | `set_value(0.0)`: Lyrical throws `std::runtime_error` when the literal's type differs from the handle's (handles may now be `float32`, `int*`, `uint*`, `bool`) | an integer literal crashes the loop at runtime, not at compile time |
| Status topic built by hand in `read()` | `init_hardware_status_message()` (non-RT, preallocate) + `update_hardware_status_message()` (RT, no allocation) with `status_publish_rate` in `<hardware>` | Publishing from the loop is the classic jitter source |

Lifecycle duties (one job each, so bring-up and recovery are explicit):
- `on_init`: parse and validate URDF params (`info.hardware_parameters`), check joint/interface counts and names; no I/O.
- `on_configure`: open the bus (serial, CAN, EtherCAT master), verify the device answers; `on_cleanup` closes it.
- `on_activate`: read current positions, set commands equal to them (or zero velocity), enable power/torque; `on_deactivate` disables torque before anything else.
- `read()`/`write()`: copy between the device and the interfaces, return `return_type::ERROR` on a real fault (this triggers fallback controllers, see below), never throw for routine timeouts.
- `on_error`: put the device in a safe state; assume it can be called from any state.

Blocking I/O rule: `read()` + `write()` + every controller `update()` must fit the period (10 ms at the default 100 Hz). A serial round trip at 115200 baud for a 20-byte frame is ~2 ms each way plus device latency; two motors over one UART at 1 kHz cannot work. Options in order: raise baud/use CAN or EtherCAT; batch all joints in one frame; run the bus in a background thread and swap a lock-free double buffer in `read()`/`write()`; mark the component async (its own thread at its own rate) and accept one cycle of extra latency. Set `hardware_synchronization.expect_blocking_read_write` only when the hardware itself paces the loop.

Packaging checks that catch most "plugin not found": `PLUGINLIB_EXPORT_CLASS(pkg::Class, hardware_interface::SystemInterface)` after the namespace closes; plugin XML `name="pkg/Class"` identical to the URDF `<plugin>`; `pluginlib_export_plugin_description_file(hardware_interface pkg.xml)` in CMake; `<depend>pluginlib</depend>`; a gmock load test copied from `test_generic_system.cpp` that loads your plugin by name.

## Real-time loop: settings that matter
| Setting (ros2_control_node) | Default | Expert value / note |
|---|---|---|
| `update_rate` | 100 Hz | 100-250 Hz mobile bases, 500-1000 Hz arms with torque/position loops; controllers may run slower (`<ctrl>.update_rate` divides the CM rate, rounded to the nearest divisor) |
| `thread_priority` | 50 (`SCHED_FIFO`, 0-99) | keep 50-80; above the IRQ threads of the NIC/USB that feed you is a mistake |
| `lock_memory` | true on RT kernel, false otherwise | set true explicitly on any robot; page faults are millisecond stalls |
| `cpu_affinity` | none | pin the CM to an isolated core (`isolcpus`/`nohz_full` on the kernel cmdline); keep DDS/Zenoh threads elsewhere |
| `enforce_command_limits` | true | leave on; clamps to URDF joint limits |
| `handle_exceptions` | true | true in production; false in CI to crash loudly |
| `overruns.manage` / `print_warnings` | true / true (off with sim time) | read the overrun count before tuning gains |

Permissions: a `realtime` group with `rtprio 99` and `memlock unlimited` in `/etc/security/limits.conf`; in Docker add `--cap-add=sys_nice --ulimit rtprio=99 --ulimit memlock=-1`. Without them the priority request fails and you run as a normal thread. Kernels: Real-time Ubuntu / `linux-image-rt` best; `linux-lowlatency` easiest; check with `uname -a` (`PREEMPT_RT`) and measure with `cyclictest` under load (stress-ng, network, camera) before trusting any number. For kernel and board bring-up, see domain `embedded-linux`.

Diagnostics thresholds you can quote (defaults): CM periodicity mean error and std dev warn 5 Hz, error 10 Hz; controller and hardware execution time mean warn 1000 µs, error 2000 µs, std dev warn 100 µs, error 200 µs. A controller near 1 ms at 1 kHz is already over budget. Use a positive `diagnostics.*.window_duration` to judge recent behaviour instead of since-startup averages.

Failure handling: set `<controller>.fallback_controllers: [...]` so that a controller returning `ERROR` is replaced (for example JTC falls back to a "hold position" or a velocity controller commanding zero). Include the chainable controllers the fallback needs. Test this in simulation; fallback activation fails if the interfaces are not free at that instant.

Spawner flags worth knowing: `--param-file` (controllers no longer read the CM's YAML since Jazzy), `--activate-as-group` for chained controllers, `--inactive` to preload, `--switch-asap`/`--no-switch-asap` (switch inside the RT loop or outside it), `--controller-ros-args` (the only way to remap a controller once the CM stops forwarding its own ros-args in Lyrical), `--no-unload-on-configure-failure`.

## Kilted -> Lyrical: what changes behaviour, not only the build
| Change | Consequence | Do |
|---|---|---|
| `switch_controller` is `strict` by default (`defaults.switch_controller.strictness`) | one bad controller in a switch request fails the whole request | fix the request; `best_effort` only on purpose |
| `configure_controller` accepts only `unconfigured`; spawner skips configured ones | re-spawning an inactive controller silently keeps old params | `cleanup_controller` first, or spawner `--reconfigure` |
| A failing controller deactivates its whole chain | a chained diff drive + PID stops together | give the chain a `fallback_controllers` entry |
| Spawner unloads a controller that fails configure | gone from `list_controllers` | read the configure error |
| Controller `thread_priority` removed | async controller runs at default priority | `async_parameters.thread_priority` |
| `auto_declare()` deprecated | warnings in every custom controller | `declare_parameter()` (throws if declared twice) or generate_parameter_library |
| Chainable `on_export_state_interfaces()` / `on_export_reference_interfaces()` removed | custom chainable controllers fail to build | `on_export_*_interfaces_list()` returning shared pointers |
| `HANDLE_DATATYPE` gained 64-bit ints (ABI) | stale binaries crash | rebuild all plugins |
| JTC `constraints.goal_time` default 10 s; negative waits forever, 0 = no grace | a trajectory that ends late now aborts after 10 s | set it per arm; `action_execution_timeout` is removed |
| JSB stops publishing `dynamic_joint_states` | dashboards go blank | `state_interfaces_broadcaster` |
| `JointGroup*Controller`, `controller_manager.test_utils` deprecated | warnings | `forward_command_controller` + `interface_name`; `controller_manager_testing` |
New: JTC `allow_trajectory_replacement`, `max_deceleration_on_cancel`, `positions_upsampling.enable` (low-rate learned policies); odometry reset service.

## Middleware for fleets and Wi-Fi
| Situation | Choice | Key settings |
|---|---|---|
| Single robot, wired, one host | default Fast DDS, shared memory | nothing to tune |
| Robot + laptop over Wi-Fi | Zenoh (`RMW_IMPLEMENTATION=rmw_zenoh_cpp`) or Fast DDS discovery server | Zenoh: router per host, remote nodes `ZENOH_CONFIG_OVERRIDE='mode="client";connect/endpoints=["tcp/<robot-ip>:7447"]'` |
| Many robots, one operator station | Zenoh routers bridged (`connect` block in the router config) or one domain per robot + gateway | namespace every robot; remap `/tf:=tf`, `/tf_static:=tf_static` so each robot has its own tree |
| Large images/points on one host | Zenoh shared memory or Fast DDS SHM + composable nodes | Zenoh SHM: enable `transport/shared_memory/enabled` on router and sessions; default pool 48 MiB, threshold 512 B; size `/dev/shm` (Docker default 64 MB is too small: `--shm-size`) |

Zenoh facts that bite: discovery needs the router (multicast off by default); `ZENOH_ROUTER_CHECK_ATTEMPTS` unset = one check, `0` waits forever, negative skips (nodes still connect to a router started later); the default router config listens on `tcp/[::]:7447` only and crashes on IPv4-only hosts: replace (not add) it with `tcp/0.0.0.0:7447`; Humble cannot exchange data with Iron+ over Zenoh (type hashes in key expressions), it discovers and then silently drops; SHM must be enabled in every session that exchanges data; call `rclcpp::shutdown()` before exit (never inside composable nodes) or the Zenoh runtime can panic at teardown; there is a known issue where under heavy CPU load some service calls or transient-local samples can be dropped (rmw_zenoh issue #978): keep maps and `robot_description` republishable, and retry service calls with a timeout. Never mix RMWs across processes that must talk.

## Record, replay, mock: CI without the robot
- rosbag2 records MCAP by default (since Iron). Record everything a regression needs: sensors, `/tf`, `/tf_static`, `/clock` in sim, controller states. Record on a separate disk; compress (`--compression-mode message --compression-format zstd`) only if CPU is free.
- Replay: `ros2 bag play run.mcap --clock` and `use_sim_time:=true` on every node under test. Transient-local topics (`/map`, `/tf_static`, `/robot_description`) need `--qos-profile-overrides-path` with `durability: transient_local` or late subscribers miss them.
- `mock_components/GenericSystem` as the `<plugin>` mirrors commands to states: run the real controller YAML in CI with it. Options (all default off/0): `calculate_dynamics` (integrate velocity/acceleration commands), `position_state_following_offset`, `mock_sensor_commands`/`mock_gpio_commands` (inject sensor values from a test node), `disable_commands` (feedback stops: tests your fault path), per-interface `initial_value`.
- `launch_testing`: start the stack, assert on topics (`/odom` rate, TF available within N s, controllers `active`) and exit codes; keep timeouts 3-5x the measured startup time to avoid flaky CI.
- Golden-bag tests for perception and EKF: replay a 30-60 s bag, compare outputs (pose error, detection count) to stored metrics with tolerances, not to exact values.

## Expert decisions (beyond MODULE's expert moves)
- One `ros2_control_node` per real-time domain; perception and planning live in other processes.
- Wheels: `cmd_vel_timeout` 0.25-0.5 s. Arms: JTC `stopped_velocity_tolerance`, goal tolerances and `goal_time` set per arm (Jazzy+ applies the tolerances sent with the action goal); never defaults on a heavy arm.

## Symptom -> first three checks
| Symptom | Checks |
|---|---|
| `Loader for controller ... not found` / plugin not found | plugin XML name vs URDF `<plugin>`; `pluginlib_export_plugin_description_file`; `ros2 pkg prefix` of the package in the sourced overlay |
| Controllers active, joints do not move | `ros2 control list_hardware_interfaces` (claimed?); `get_command` names fully qualified; hardware `on_activate` enabled torque |
| Periodic jerks every few seconds | overrun count; `lock_memory`; logging or allocation in `read`/`write` |
| "Could not set thread priority" warning | limits.conf group and re-login; Docker `sys_nice`/rtprio; running as a systemd unit without `LimitRTPRIO` |
| Works wired, lost topics on Wi-Fi | multicast blocked; switch to Zenoh client mode or discovery server; MTU/fragmentation of large messages |
| Replay shows empty map | transient-local QoS override missing; RViz without `use_sim_time` |

## Sources
- https://control.ros.org/master/doc/ros2_control/hardware_interface/doc/writing_new_hardware_component.html
- https://control.ros.org/kilted/doc/ros2_control/doc/migration.html
- https://control.ros.org/master/doc/ros2_control/doc/migration.html
- https://discourse.openrobotics.org/t/ros2-control-in-lyrical-luth-whats-new/59593
- https://control.ros.org/master/doc/ros2_control/controller_manager/doc/userdoc.html
- https://github.com/ros2/rmw_zenoh
