# Nav2, ros2_control and odometry fusion

> Read when: a mobile robot must drive itself: diff drive or Ackermann base, `ros2_control` hardware interface, odometry, IMU + wheel fusion with `robot_localization`, AMCL/SLAM, Nav2 params, "robot does not move / drifts / oscillates". Verified: 2026-12-21.

## Bring-up order (do not skip a layer)
1. **Motors and encoders** on the MCU: each wheel turns the right way for a positive command, encoder counts up for forward, closed-loop speed works with a fixed setpoint (see `micro-ros-motor-control.md`).
2. **ros2_control**: `ros2 control list_hardware_interfaces` shows `velocity` command and `position`/`velocity` state per wheel; `ros2 control list_controllers` shows `joint_state_broadcaster` and the drive controller `active`.
3. **Odometry**: drive 2 m straight and 360 degrees in place by teleop; `/odom` must agree with a tape measure to a few percent before going further.
4. **Fusion**: EKF publishes `odom -> base_link`; the controller does not.
5. **Localization**: SLAM Toolbox (mapping) or AMCL + map_server (`map -> odom`).
6. **Nav2**: lifecycle manager brings servers up; send goals from RViz; then tune.
Each layer is debugged alone. Tuning Nav2 on top of bad odometry wastes days.

## Frames (REP 105) and who publishes them
| Edge | Publisher | Notes |
|---|---|---|
| `map -> odom` | AMCL or SLAM Toolbox | jumps allowed; corrects drift |
| `odom -> base_link` | EKF (`robot_localization`) or drive controller, one of them | continuous, never jumps |
| `base_link -> base_footprint` | robot_state_publisher (fixed joint) | footprint at ground for 2D nav |
| `base_link -> laser`, `-> imu_link`, `-> camera_link` | robot_state_publisher from URDF | measured, not guessed: a 2 degree lidar yaw error smears maps |
| `odom -> base_link` in sim | gz `OdometryPublisher` or controller | do not also run the EKF TF |
Check: `ros2 run tf2_tools view_frames`; every frame has one parent; `tf2_echo map base_link` updates.

## ros2_control for a diff drive base
- URDF `<ros2_control name="base" type="system">` with `<hardware><plugin>my_pkg/MyBaseHardware</plugin>` (real) or `gz_ros2_control/GazeboSimSystem` (sim), each wheel joint with `<command_interface name="velocity"/>` and `<state_interface name="position"/>`, `<state_interface name="velocity"/>`.
- Hardware interface lifecycle: `on_init` (read URDF params, size buffers), `on_configure` (open the serial/CAN link), `on_activate` (zero commands), `read()` and `write()` every cycle at `update_rate`. No allocation, no blocking I/O longer than the period in `read/write`: keep a background thread for the bus and swap buffers.
- `diff_drive_controller` keys: `left_wheel_names`, `right_wheel_names`, `wheel_separation`, `wheel_radius`, multipliers for fine calibration, `odom_frame_id`, `base_frame_id`, `enable_odom_tf`, `cmd_vel_timeout`, `pose_covariance_diagonal`, `twist_covariance_diagonal`, linear/angular limits.
- Since Jazzy the controller input is `TwistStamped`, and the `has_velocity_limits`-style booleans are gone: set a limit to `.NAN` to disable it.
- Kilted `pid_controller`: `enable_feedforward` removed (use `feedforward_gain`), `antiwindup` + `i_clamp_*` deprecated in favour of `antiwindup_strategy`, state publisher off by default (`activate_state_publisher`).
- Lyrical diff drive: `publish_rate` removed, `tf_frame_prefix_enable` deprecated (`tf_frame_prefix: ""`, or `"~"` for the node namespace), new service to reset odometry. Removed keys are silently ignored, so grep your YAML (probe `removed-controller-params`).
- Covariances: never all zeros (the EKF treats zero as "perfect"); typical start: twist x 1e-3, yaw rate 1e-2; huge values (1e6) for axes the robot cannot measure.

## Calibrating odometry (10 minutes, saves days)
| Test | Measure | Correct |
|---|---|---|
| Drive 5 m straight at low speed | tape distance vs `/odom` x | `wheel_radius` (both wheels) |
| 10 turns in place | real angle vs odom yaw | `wheel_separation` (effective, bigger than geometric on skid/tracked bases) |
| Straight line drifts left/right | one wheel radius differs | per-side radius multiplier |
| Turns in place but odom shows translation | wheel sign or joint order | fix in firmware/URDF, not with a multiplier |

## robot_localization EKF (2D base)
```yaml
ekf_filter_node:
  ros__parameters:
    frequency: 50.0
    two_d_mode: true
    publish_tf: true            # then diff drive enable_odom_tf: false
    world_frame: odom
    odom_frame: odom
    base_link_frame: base_link
    odom0: /diff_drive_controller/odom
    odom0_config: [false, false, false,  false, false, false,
                   true,  false, false,  false, false, true,
                   false, false, false]   # vx and vyaw only
    imu0: /imu/data
    imu0_config: [false, false, false,  false, false, false,
                  false, false, false,  false, false, true,
                  false, false, false]    # yaw rate only
    imu0_remove_gravitational_acceleration: true
```
The 15 booleans are x y z, roll pitch yaw, vx vy vz, vroll vpitch vyaw, ax ay az.
- Fuse each physical quantity from one source. Wheel pose and wheel velocity together double-count; absolute yaw from a magnetometer indoors (motors, steel) usually hurts.
- Use `differential: true` when fusing two absolute pose sources.
- IMU frame: the `imu_link` transform must reflect how the chip is mounted; a wrong axis turns yaw rate into roll rate.
- GPS: second EKF with `world_frame: map` plus `navsat_transform_node`; outdoors in Algeria plain GNSS gives several metres, enough for waypoints in fields, not for rows of crops.
- Check: drive a square and come back; fused odom should close better than raw wheel odom. If not, a sensor is mis-framed or over-trusted.

## Nav2 choices (from the Nav2 tuning guide)
| Robot | Planner | Controller |
|---|---|---|
| Circular diff drive, indoor | NavFn or Smac 2D | RPP, or MPPI when people move around |
| Non-circular diff/omni | Smac Lattice | MPPI or DWB |
| Ackermann, legged | Smac Hybrid-A* | RPP or MPPI |
| Needs to face path first | any | Rotation Shim in front of the main controller (skip with kinematically feasible planners) |
- Footprint polygon for non-circular robots; `robot_radius` only for round ones.
- Inflation: make a smooth gradient through aisles (larger `inflation_radius`, lower `cost_scaling_factor`) so paths stay centred; a thin band makes planners hug walls.
- Sensor layers: `ObstacleLayer` for 2D lidar, `VoxelLayer` for depth cameras, Spatio-Temporal Voxel Layer for 3D lidars.
- `cache_obstacle_heuristic` in Smac speeds replanning only in static maps with one goal.
- Collision Monitor between controller and base for stop/slowdown zones; velocity smoother with acceleration limits the motors can really deliver; commands above them make the base lag the plan and wheels slip, which corrupts odometry.
- MPPI got about 45% faster in Kilted (Eigen rewrite); on a Raspberry Pi 4/5 start with RPP and lower `controller_frequency` (10-20 Hz) before choosing MPPI.

## Version traps
- Kilted: `TwistStamped` default (`enable_stamped_cmd_vel`), error codes declared differently in YAML, `ComputePathThroughPoses`/`NavigateThroughPoses` take `nav_msgs/Goals`, Route Server added, Docking works with static infrastructure.
- Jazzy diff_drive_controller requires `TwistStamped` while Nav2 Jazzy defaults to `Twist`: set `enable_stamped_cmd_vel: true` on Nav2 nodes (and `use_stamped: true` in twist_mux), or insert a converter. Teleop and joystick nodes need their stamped option too (check the node's parameters for your distro).
- Lyrical (Nav2 1.5.x): custom servers and plugins derive from `nav2::LifecycleNode` (header-only `nav2_ros_common`) instead of `nav2_util::LifecycleNode`; create clients, publishers and action servers through the node factories (`node->create_client(...)`, not `make_shared<nav2::ServiceClient>`), and a blocking call becomes `client->invoke(request, timeout)`. 1.5.4 removed the goal-received callback argument of the Simple Action Server (delete the extra `nullptr`).
- Lyrical additions worth using: Adaptive Goal Checker (coarse then fine), `PauseResumeController` BT node, MPPI delay compensation and asymmetric acceleration limits, Dynamic Window Pure Pursuit, a much faster Inflation Layer, collision monitor exclusion zones. Kilted added the Loopback Simulator (velocity commands become odometry): use it to test BTs and planners without localization error.
- Lifecycle manager `bond_timeout` too short on slow boards makes servers flap: raise it instead of disabling bonds.

## Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Goal accepted, robot does not move | `ros2 topic info -v /cmd_vel` types match | controller `active`, `cmd_vel_timeout` | hardware `write()` reaches MCU (log counts) |
| Robot oscillates near path | controller frequency vs odom rate | odometry noise/latency | lookahead / critic weights |
| "Robot is out of bounds of the costmap" | global costmap size vs map | `map -> odom` present | footprint frame |
| Path through obstacles | obstacle source topic/QoS | sensor frame in TF | `clearing`/`marking` flags, max range |
| AMCL lost after turns | `odom -> base_link` drift in rotation | lidar TF yaw | `alpha` motion noise params |
| `transform_tolerance` warnings | clock sync between PCs (chrony) | `use_sim_time` mismatch | CPU starvation (`top -H`) |

## Sources
- https://docs.nav2.org/tuning/index.html
- https://control.ros.org/jazzy/doc/ros2_controllers/doc/migration.html
- https://control.ros.org/kilted/doc/ros2_controllers/doc/migration.html
- https://discourse.openrobotics.org/t/nav2-kilted-release/44079
- https://discourse.openrobotics.org/t/nav2-lyrical-release-key-features/57666
- https://discourse.openrobotics.org/t/nav2-large-refactor-and-user-migration-required-for-lyrical-and-newer/44431
- https://discourse.openrobotics.org/t/nav2-lyrical-1-5-4-breaking-api-change/60876
- https://discourse.openrobotics.org/t/notice-nav2-migrated-to-twiststamped-to-replace-twist-for-cmd-vel-topics/40944
