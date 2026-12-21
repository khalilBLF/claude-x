# Point clouds, lidar and depth cameras

> Read when: processing lidar or depth-camera point clouds in Python/C++: Open3D, PCL, `*.pcd`/`*.ply`/`*.las`/`*.laz`/KITTI `*.bin`; downsampling, normals, plane and ground removal, clustering, registration (ICP, FPFH + RANSAC), depth image to points, lidar-camera projection, 3D detection or semantic segmentation (OpenPCDet, Pointcept/PTv3). ROS `PointCloud2` plumbing lives in domain `robotics-ros`; aerial lidar to terrain models (PDAL, DEM) in domain `geospatial-maps`.

Facts checked 2026-12-21: Open3D 0.20.0 on PyPI (2026-09-16; tutorials still labelled 0.19), its point-cloud, ICP and global-registration tutorials; laspy 2.7.0; Pointcept (MIT, v1.7.0 March 2026) and OpenPCDet (Apache-2.0, v0.6.0, last changelog 2023) READMEs. Own words.

## Pick the tool
| Need | Pick | Note |
|---|---|---|
| Python processing, registration, visualisation | Open3D (MIT) | `open3d` 0.20 wheels need Python 3.10+; headless servers render offscreen only |
| C++ pipelines, many classic filters | PCL | heavy build; Open3D C++ is the lighter alternative |
| Aerial/terrestrial LAS/LAZ, terrain | laspy (`pip install "laspy[lazrs]"` for LAZ) or PDAL | survey CRS and scale/offset live in the LAS header |
| 3D detection (cars, people) on driving lidar | OpenPCDet model zoo (PointPillars, CenterPoint, PV-RCNN) | research code, no release since 2022: pin commit, expect CUDA build work |
| Semantic/instance segmentation, pre-training | Pointcept (PTv3, Sonata, Concerto) | MIT code; check each dataset's and checkpoint's terms |
| Huge clouds for viewing | Potree/COPC tiles | do not load 1e9 points into Open3D |

## Units, frames and formats (most bugs live here)
- Units: lidar SDKs and KITTI give metres; depth cameras give integer depth images with a scale (Intel RealSense D400 default 1 depth unit = 1 mm, read it from the device, do not assume); LAS stores scaled integers (real = int * scale + offset from the header). Every threshold below assumes metres: a cloud in millimetres needs every radius x1000.
- Frames: camera optical frame is x right, y down, z forward; most automotive lidar frames are x forward, y left, z up (KITTI velodyne, OpenPCDet's unified box `(x, y, z, dx, dy, dz, heading)`). Write the frame name next to every array and every 4x4 transform (`T_cam_lidar` maps lidar points into the camera frame).
- KITTI `*.bin`: flat little-endian float32 `(x, y, z, intensity)`: `np.fromfile(p, np.float32).reshape(-1, 4)`; nuScenes sweeps carry 5 floats. A wrong column count silently scrambles the cloud.
- PCD/PLY keep extra fields (intensity, ring, time) only if the reader supports them: Open3D's legacy `PointCloud` keeps xyz, colours and normals; use the tensor API (`o3d.t.geometry.PointCloud`) for custom attributes such as intensity.
- Colours in Open3D are float RGB in 0-1, not BGR uint8 from OpenCV.

## Depth image to points and points to image
- Back-projection with intrinsics (fx, fy, cx, cy) of the depth stream: `z = depth * scale; x = (u - cx) * z / fx; y = (v - cy) * z / fy`; drop `z == 0` (no return). Use the depth stream's intrinsics, or align depth to colour first and use the colour intrinsics: mixing them shifts every point.
- Open3D: `o3d.geometry.PointCloud.create_from_depth_image(depth, intrinsic, depth_scale=1000.0, depth_trunc=3.0)` (depth_scale is units per metre, so 1000 for millimetre images).
- Lidar to image: `p_cam = T_cam_lidar @ [x, y, z, 1]`, keep `z_cam > 0` (points behind the camera project onto the image mirrored), then `u = fx * x/z + cx`, `v = fy * y/z + cy`, keep `0 <= u < w`, `0 <= v < h`. Undistort with the camera's distortion model or project with `cv2.projectPoints(pts, rvec, tvec, K, dist)`.
- Validate an extrinsic by overlaying projected points on edges (poles, building corners) in several frames; a 1° rotation error moves points about 17 cm at 10 m.
- Lidar and camera timestamps differ: on a moving vehicle compensate ego-motion or pair frames within a few milliseconds; spinning lidars also smear a moving scene across one sweep.

## Classic pipeline and starting parameters (metres)
| Step | Open3D call | Start with | Why |
|---|---|---|---|
| Crop to region | `crop(o3d.geometry.AxisAlignedBoundingBox(min, max))` | the working volume | cuts noise and time first |
| Downsample | `voxel_down_sample(voxel_size=v)` | v = 2-5x the sensor's point spacing at range (tutorials use 0.05 for room scans) | uniform density makes every radius meaningful |
| Outliers | `remove_statistical_outlier(nb_neighbors=20, std_ratio=2.0)` or `remove_radius_outlier` | tune by viewing removed points | lidar ghosts, mixed pixels at depth edges |
| Normals | `estimate_normals(KDTreeSearchParamHybrid(radius=2*v, max_nn=30))` then `orient_normals_towards_camera_location()` | radius about 2x voxel | point-to-plane ICP and FPFH need them |
| Ground/plane | `segment_plane(distance_threshold=0.01-0.05, ransac_n=3, num_iterations=1000)` | returns `(a, b, c, d)` and inlier indices | repeat on the remainder for several planes; on sloped terrain use a ground filter (CSF, PDAL SMRF) |
| Objects | `cluster_dbscan(eps, min_points)` | eps 2-3x voxel, min_points 10 | label -1 is noise; DBSCAN is O(n log n) at best: downsample first |

## Registration
- Coarse then fine. Global: FPFH features (`compute_fpfh_feature`, radius about 5x voxel, `max_nn=100`) + `registration_ransac_based_on_feature_matching` (distance 1.5x voxel, `RANSACConvergenceCriteria(100000, 0.999)`), or the faster `registration_fgr_based_on_feature_matching` (0.5x voxel). Fine: `registration_icp` point-to-plane with threshold about 0.4x voxel (values from Open3D's global-registration tutorial).
- ICP converges only from a nearby start: it defaults to 30 iterations and needs an initial transform within its threshold. Point-to-plane needs target normals (estimate them, or Open3D raises an error); it converges in fewer iterations than point-to-point on structured scenes.
- Read `fitness` (inlier correspondences / target points, higher is better) and `inlier_rmse` together: high fitness with a large threshold can mean a wrong but loose fit. Re-evaluate at a tight threshold with `evaluate_registration`.
- Degenerate scenes (long corridors, tunnels, flat fields) are unobservable along some axis: ICP "converges" to a slide. Add another sensor (IMU/odometry) or check the Hessian's smallest eigenvalue.
- Multi-way alignment (many scans): pose graph with loop closures (`o3d.pipelines.registration` pose-graph optimisation), not chained pairwise ICP, which drifts.

## Learning on point clouds
- Data first: label in the sensor's frame; keep the frame, sensor model, mounting height and point density per dataset; a model trained on a 64-beam lidar degrades on a 16-beam one.
- Detection: PointPillars for speed on edge (Jetson deployments exist via TensorRT), CenterPoint for accuracy; evaluate with the dataset's own metric (KITTI AP by difficulty, nuScenes NDS/mAP, Waymo mAPH): numbers are not comparable across them.
- Segmentation: PTv3-class backbones in Pointcept lead public benchmarks; sparse-convolution dependencies (spconv, torch-scatter) must match your CUDA and PyTorch exactly: build a pinned container once.
- Augment in 3D consistently: rotate points and boxes together around z, flip y with heading, scale; global rotation about x/y breaks gravity-aligned data.

## Symptom -> first three checks
| Symptom | Checks |
|---|---|
| Normals or clusters look random | units (mm vs m) against the radius; voxel size; uneven density not downsampled |
| ICP returns identity or a wrong pose | initial transform too far; threshold too small; missing target normals with point-to-plane |
| Projected lidar points offset on the image | `T_cam_lidar` direction inverted; frame convention (x forward vs z forward); timestamps |
| Depth cloud scaled wrong or warped | depth scale; depth vs colour intrinsics after alignment; zero depth not removed |
| KITTI cloud looks like noise | wrong column count or dtype in `reshape` |
| Pipeline slow on a 1M-point cloud | no crop/downsample first; radius searches with huge radii; DBSCAN on raw points |

## Sources
- https://www.open3d.org/docs/release/tutorial/geometry/pointcloud.html
- https://www.open3d.org/docs/release/tutorial/pipelines/icp_registration.html
- https://www.open3d.org/docs/release/tutorial/pipelines/global_registration.html
- https://github.com/Pointcept/Pointcept
- https://github.com/open-mmlab/OpenPCDet
- https://pypi.org/project/open3d/
