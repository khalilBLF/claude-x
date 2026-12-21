# URDF/xacro, Gazebo simulation, MoveIt 2 and distro migration

> Read when: writing or fixing a robot description (`*.urdf`, `*.xacro`, `*.srdf`, `*.sdf`, meshes), simulating in Gazebo (gz sim) with `ros_gz`/`gz_ros2_control`, setting up MoveIt 2 for an arm, or porting a package Humble -> Jazzy -> Lyrical. Verified: 2026-12-21.

## URDF that simulates and plans correctly
- One root link (`base_link`, or `base_footprint` above it for mobile bases). Every other link has exactly one parent joint.
- Units are SI: metres, kilograms, radians. CAD meshes exported in millimetres need `scale="0.001 0.001 0.001"` or re-export; a robot 1000x too big is the classic symptom.
- Visual mesh: detailed (DAE/GLB/STL). Collision: primitives or a decimated convex mesh. A 200k-triangle collision mesh makes the planner and the physics crawl.
- Joint `<limit>`: `effort` and `velocity` are required for revolute/prismatic joints; continuous joints have no position limits (ros2_controllers JTC wraps their angles since Jazzy).
- `<origin>` of joints from CAD frames, not eyeballed; put each sensor frame at the optical/measurement centre (camera optical frames use z forward, x right, y down: add a `*_optical_frame` child rotated `-pi/2 0 -pi/2`).
- Meshes referenced as `package://my_robot_description/meshes/x.stl` and installed in CMake: `install(DIRECTORY urdf meshes launch config DESTINATION share/${PROJECT_NAME})`. Gazebo resolves meshes through `GZ_SIM_RESOURCE_PATH`: when meshes are missing in gz but fine in RViz, add the package's share parent dir to it (environment hook or `SetEnvironmentVariable` in launch).
- Validate: `xacro robot.urdf.xacro > /tmp/r.urdf && check_urdf /tmp/r.urdf`; view in RViz with `joint_state_publisher_gui` before simulating.

## Inertia (most "robot explodes or sinks" bugs)
| Shape (mass m) | Ixx | Iyy | Izz |
|---|---|---|---|
| Box x,y,z | m(y^2+z^2)/12 | m(x^2+z^2)/12 | m(x^2+y^2)/12 |
| Cylinder r, h (axis z) | m(3r^2+h^2)/12 | same as Ixx | m r^2/2 |
| Sphere r | 2 m r^2/5 | same | same |
- Put these in xacro macros (`box_inertia`, `cylinder_inertia`) so mass changes update the tensor.
- Inertia must be positive and satisfy the triangle inequality (Ixx + Iyy >= Izz, and permutations); tiny masses (1e-5 kg) on wheels or casters make the solver unstable. Use real masses (weigh the parts).
- The `<inertial><origin>` is the centre of mass, often not the link origin.
- Links without `<inertial>` are dropped or merged when the URDF is converted for Gazebo; fixed-joint chains are lumped into the parent, so sensors on fixed joints need `<gazebo reference>` tags and sometimes `preserveFixedJoint` where supported.
- Casters: a frictionless sphere (`<mu1>0</mu1><mu2>0</mu2>` in its `<gazebo reference>`) avoids the "robot drags sideways" problem of a fixed caster wheel.

## URDF 1.2 (Lyrical)
`<robot version="1.2">` enables `quat_xyzw` in origins, `<capsule>` geometry, and `acceleration`, `deceleration`, `jerk` in `<limit>`. RViz's Robot Model display does not draw capsules yet. Keep version 1.0 files if they must load on Jazzy.

## Gazebo with ROS 2
| ROS 2 | Gazebo | Gazebo EOL |
|---|---|---|
| Humble | Fortress (official pairing) | May 2027 |
| Jazzy | Harmonic | May 2029 |
| Kilted (EOL) | Ionic | Dec 2026 |
| Lyrical | Jetty (`sudo apt install ros-lyrical-ros-gz`) | May 2031 |
- Gazebo Classic (gazebo11, `gazebo_ros_pkgs`, `libgazebo_ros_*.so` plugins) reached EOL in January 2025. Porting means: SDF/URDF plugin names change to `gz-sim-*-system`, sensors move into the world's sensor system, topics cross via `ros_gz_bridge`.
- ros2_control in sim: `<gazebo><plugin filename="libgz_ros2_control-system.so" name="gz_ros2_control::GazeboSimROS2ControlPlugin"><parameters>$(find my_pkg)/config/controllers.yaml</parameters></plugin></gazebo>` and the hardware plugin `gz_ros2_control/GazeboSimSystem`. Binaries match the paired Gazebo only; other combinations build from source.
- Bridge with a YAML file instead of long argument strings:
```yaml
- ros_topic_name: /scan
  gz_topic_name: /scan
  ros_type_name: sensor_msgs/msg/LaserScan
  gz_type_name: gz.msgs.LaserScan
  direction: GZ_TO_ROS
- ros_topic_name: /clock
  gz_topic_name: /clock
  ros_type_name: rosgraph_msgs/msg/Clock
  gz_type_name: gz.msgs.Clock
  direction: GZ_TO_ROS
```
  Run `ros2 run ros_gz_bridge parameter_bridge --ros-args -p config_file:=bridge.yaml`.
- Launch skeleton (Jazzy/Lyrical):
```python
sim = IncludeLaunchDescription(PythonLaunchDescriptionSource(
    PathJoinSubstitution([FindPackageShare('ros_gz_sim'), 'launch', 'gz_sim.launch.py'])),
    launch_arguments={'gz_args': '-r empty.sdf'}.items())
rsp = Node(package='robot_state_publisher', executable='robot_state_publisher',
           parameters=[{'robot_description': ParameterValue(Command(['xacro ', xacro_file]), value_type=str),
                        'use_sim_time': True}])
spawn = Node(package='ros_gz_sim', executable='create', arguments=['-topic', 'robot_description'])
```
  Bridge `/clock` (YAML above), then `controller_manager spawner` with `--param-file`. `ParameterValue` matters: launch passes a raw substitution through `yaml.safe_load`, which raises on `: ` and silently drops everything after ` #` in the URDF.
- Sensors need the matching world systems (`gz-sim-sensors-system` with a render engine for lidar/camera, `gz-sim-imu-system` for IMU). No system = no data, no error.
- Headless CI: `gz sim -s -r --headless-rendering world.sdf` on a machine with EGL; GPU lidar needs a render engine even headless.
- Sim truth: Gazebo friction, motor models and latency are idealised. Tune Nav2 in sim, then re-tune speed and acceleration on the real robot.

## MoveIt 2 setup that works the first time
1. Generate the config package with MoveIt Setup Assistant from a URDF that passes `check_urdf`; commit the SRDF (groups, end effector, disabled collision pairs from the sampler).
2. Load it in launch with `MoveItConfigsBuilder("my_robot", package_name="my_robot_moveit_config").to_moveit_configs()` and pass `.to_dict()` to `move_group` and RViz.
3. `joint_limits.yaml`: set `has_acceleration_limits: true` with real `max_acceleration` per joint. Time parameterization needs acceleration limits; zero or missing values give failed or absurd trajectories.
4. `moveit_controllers.yaml`: a `FollowJointTrajectory` controller whose joint list equals the ros2_control `joint_trajectory_controller` joints, same order and names.
5. Planners: OMPL (default, sampling, random paths), Pilz industrial planner (`PTP`, `LIN`, `CIRC`: deterministic, best for pick-and-place cells and anything near people), STOMP/CHOMP for smoothing. Use Pilz for repeatable industrial moves.
6. IK: KDL is the default and fails near singularities and on 5-DOF arms; try `pick_ik` or TRAC-IK (if available for your distro) and set `kinematics_solver_timeout`.
7. Start with velocity/acceleration scaling 0.1 on hardware; raise after the arm runs a full cycle under supervision.
8. Collision objects for the table, walls and fixtures from the start; an empty planning scene plans through the table.
- MoveIt Servo for jogging/teleop: needs a controller that accepts streaming commands (JTC or a forward command controller) and a sane `incoming_command_timeout`.
- Python: MoveItPy (`moveit_py`) for scripted tasks; the `move_group` C++ interface for production nodes.

## Migration traps
| From -> To | Break | Fix |
|---|---|---|
| Humble -> Jazzy | `tf2_geometry_msgs/tf2_geometry_msgs.h` and other `tf2_*/*.h` headers removed | include the `.hpp` versions |
| Humble -> Jazzy | `rclcpp/qos_event.hpp` removed | `rclcpp/event_handler.hpp` |
| Humble -> Jazzy | subscription callbacks taking `std::shared_ptr<MessageT>` (non-const) removed | `std::shared_ptr<const MessageT>` or `const MessageT &` |
| Humble -> Jazzy | diff_drive input is `TwistStamped`; JTC `start_with_holding`, `open_loop_control` removed | see `nav2-control-fusion.md` |
| Humble -> Jazzy | Gazebo Classic gone; Gazebo comes as `gz_*_vendor` packages | port plugins to gz sim |
| Jazzy -> Kilted/Lyrical | `ament_target_dependencies` deprecated | `target_link_libraries(tgt PUBLIC pkg::pkg_target)`; no mixing keyword and plain forms on a target |
| Jazzy -> Kilted/Lyrical | Nav2 `TwistStamped` default, `nav_msgs/Goals`, error-code YAML | follow Nav2 migration guide |
| Kilted -> Lyrical | C++ `uint8[]` fields (images, point clouds, `UInt8MultiArray`) are `rosidl::Buffer<uint8_t>`, no longer `std::vector<uint8_t>` | rebuild and fix code that takes the field as a `std::vector` |
| Kilted -> Lyrical | ros2_control handle/export APIs removed, Nav2 `nav2::LifecycleNode` | `ros2-control-hardware-rt.md`, `nav2-control-fusion.md` |
| Kilted -> Lyrical | new: `EventsCBGExecutor` (`component_container --executor-type events-cbg`), rclpy `AsyncNode` (`rclpy.experimental`), YAML type tags (`!!float`), `ament_cmake_ros_core::ament_ros_defaults`, `robot_state_publisher` `use_robot_description_topic`, rosbag2 `--max-bag-files` and record services | adopt when useful |
- Python packages: Ubuntu 24.04 and 26.04 forbid `pip install` into the system Python (PEP 668); use rosdep keys or a venv that does not shadow ROS packages.
- Rebuild from clean after switching distro: `rm -rf build install log`; stale CMake caches point at the old `/opt/ros`.

## Sources
- https://raw.githubusercontent.com/ros2/ros2_documentation/rolling/source/Releases/Release-Jazzy-Jalisco.rst
- https://raw.githubusercontent.com/ros2/ros2_documentation/rolling/source/Releases/Release-Lyrical-Luth.rst
- https://raw.githubusercontent.com/ros2/ros2_documentation/rolling/source/Releases/Release-Kilted-Kaiju.rst
- https://control.ros.org/jazzy/doc/gz_ros2_control/doc/index.html
- https://control.ros.org/jazzy/doc/ros2_controllers/doc/migration.html
- https://gazebosim.org/docs/latest/releases/
- https://www.therobotreport.com/gazebo-classic-robotics-simulator-reaches-end-of-life/
