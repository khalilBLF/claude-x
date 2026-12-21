# Camera calibration and geometry

> Read when: calibrating a camera or a stereo pair, undistorting, measuring in pixels or the world, estimating pose (PnP), building a bird's-eye view (homography), or porting calibration code to OpenCV 5.

Facts from the OpenCV 5.0 Python calibration tutorial and the opencv.org OpenCV 5 page (checked 2026-12-19); thresholds marked as rules of thumb are practice, not documented limits. Own words.

## Capture the calibration set well (most failures start here)
- Pattern: a printed chessboard on a rigid flat board (glass, aluminium, foam board); measure the real square size with calipers and use it in metres or millimetres consistently.
- `patternSize` is the count of inner corners, not squares: an 8x8-square board is `(7, 7)`. Asymmetric sizes (e.g. 9x6) avoid 180° ambiguity.
- ChArUco (chessboard plus ArUco markers) when views are partial or the lens is wide: corners are identified even when the board is cut off at the image edge.
- 15-30 sharp views (rule of thumb): board in every region of the frame including corners, tilted up to about ±45° in both axes, at several distances. Corners of the image constrain distortion; a set of only centred, frontal views gives a good RMS and a bad model.
- Same resolution, focus and zoom as deployment; autofocus off. Intrinsics scale with resolution: if you later resize by s, scale fx, fy, cx, cy by s (distortion coefficients stay).
- No motion blur: fixed board, good light, short exposure.

## Calibrate
```python
import cv2 as cv, numpy as np
cols, rows, square = 9, 6, 0.025                     # inner corners, metres
objp = np.zeros((cols * rows, 3), np.float32)
objp[:, :2] = np.mgrid[0:cols, 0:rows].T.reshape(-1, 2) * square
obj_pts, img_pts = [], []
crit = (cv.TERM_CRITERIA_EPS + cv.TERM_CRITERIA_MAX_ITER, 30, 0.001)
for path in paths:
    gray = cv.cvtColor(cv.imread(path), cv.COLOR_BGR2GRAY)
    ok, corners = cv.findChessboardCorners(gray, (cols, rows), None)
    if not ok: continue
    img_pts.append(cv.cornerSubPix(gray, corners, (11, 11), (-1, -1), crit)); obj_pts.append(objp)
rms, K, dist, rvecs, tvecs = cv.calibrateCamera(obj_pts, img_pts, gray.shape[::-1], None, None)
```
- `findChessboardCornersSB` is a more robust detector with sub-pixel accuracy built in; try it when the classic detector misses boards.
- The first return value is the RMS reprojection error in pixels. Rule of thumb: well under 1 px for a decent setup; compute per-view errors with `projectPoints` and drop views far above the median, then recalibrate.
- Check the result visually: undistort an image with straight lines near the edges (door frames, tiles); curved lines mean a bad model even with a small RMS.
- Save `K`, `dist`, image size, model type and RMS together (YAML/JSON); a K without its image size is a trap.

## Distortion models
| Lens | Model | Call |
|---|---|---|
| Normal (< ~90° FOV) | 5 coefficients (k1,k2,p1,p2,k3) | default `calibrateCamera` |
| Wide angle | rational model (8 coefficients) | `flags=cv.CALIB_RATIONAL_MODEL` |
| Fisheye (very wide) | equidistant fisheye | `cv.fisheye.calibrate`, `cv.fisheye.initUndistortRectifyMap` |
- `cv.fisheye.*` expects object points shaped `(N, 1, 3)` float64 and image points `(N, 1, 2)`; the usual "assertion failed" comes from shapes, not from the data.
- Do not mix models: coefficients from one model are meaningless in the other's functions.

## Undistort efficiently
- `cv.getOptimalNewCameraMatrix(K, dist, (w, h), alpha, (w, h))`: alpha 0 keeps only valid pixels (crops), alpha 1 keeps all pixels with black borders; it also returns the valid ROI.
- For video, build maps once with `cv.initUndistortRectifyMap(K, dist, None, newK, (w, h), cv.CV_16SC2)` and call `cv.remap` per frame; calling `cv.undistort` per frame recomputes the maps every time.
- Detections made on the distorted image can be corrected point-wise with `cv.undistortPoints(pts, K, dist, P=newK)` instead of undistorting whole frames.

## Conventions
- OpenCV camera frame: x right, y down, z forward (into the scene). OpenGL looks down -z with y up; ROS optical frames match OpenCV, ROS body frames do not. Convert explicitly and test with a known pose.
- `rvec` is a Rodrigues rotation vector; `cv.Rodrigues(rvec)` gives the 3x3 matrix. `solvePnP` returns the transform from object (world) to camera coordinates; the camera position in the world is `-R.T @ t`.
- Pixel centres: OpenCV treats pixel (0,0) centre at coordinate 0.0; some libraries use 0.5. Matters for sub-pixel work and when mixing libraries.

## Pose from known points (PnP)
- `cv.solvePnP(obj_pts, img_pts, K, dist, flags=...)`: `SOLVEPNP_IPPE` for planar targets (markers, boards), `SOLVEPNP_SQPNP` or `ITERATIVE` for general; `solvePnPRansac` when some correspondences are wrong.
- Planar targets seen nearly frontally have a pose ambiguity (flip); IPPE returns both solutions, pick by reprojection error or temporal consistency.
- Pass the distortion coefficients (or undistorted points with zero distortion), never distorted points with zero distortion.

## Homography and measuring on a plane
- A homography maps one plane to another: valid for floors, documents, sports fields, conveyor belts; invalid for objects with height above the plane (their tops project wrongly).
- `cv.findHomography(src, dst, cv.RANSAC, 3.0)` with at least 4 well-spread points; more points and RANSAC for robustness. Undistort points first if the lens distorts.
- Bird's-eye view: `cv.warpPerspective(img, H, (W, H_out))`; measure distances in the warped plane in real units by choosing `dst` points in millimetres times a scale.
- Speed estimation from video: track the object's ground-contact point (bottom centre of the box), map it through H, divide distance by the frame time from timestamps, smooth over several frames.

## Stereo
- Calibrate each camera alone first, then `cv.stereoCalibrate(..., flags=cv.CALIB_FIX_INTRINSIC)` with synchronised image pairs; `cv.stereoRectify` then `initUndistortRectifyMap` per camera.
- Depth error grows with the square of distance and shrinks with focal length and baseline (Z^2 / (f*B) times disparity error): pick the baseline for the working range.
- `StereoSGBM`: `numDisparities` multiple of 16 covering the nearest object, `blockSize` odd 3-11, `P1 = 8*cn*bs^2`, `P2 = 32*cn*bs^2` as a start; filter with a WLS filter (contrib) or confidence masks.
- Hardware sync matters: unsynchronised cameras on moving scenes give wrong depth no matter how good the calibration is.

## OpenCV 5 notes
- 5.0 split the old `calib3d` module into `3d` (geometry), `calib` (calibration) and `stereo`; C++ includes and module dependencies change. The 5.0 Python tutorial still calls `cv.findChessboardCorners`, `cv.calibrateCamera`, `cv.getOptimalNewCameraMatrix`, `cv.initUndistortRectifyMap`, so most Python code ports unchanged: run the calibration tests after upgrading anyway.
- New multi-camera calibration: `calibrateMultiview` and `registerCameras` for rigs of several cameras.
- The ArUco API moved into the main module in 4.7 (`cv.aruco.ArucoDetector`, `cv.aruco.CharucoDetector`, board objects constructed directly); 4.6-era code using `cv.aruco.detectMarkers` free functions and `CharucoBoard_create` needs porting. Boards generated by older versions with an even number of rows may need the legacy pattern setting.
