# Computer vision

> Load when: code sees with a camera or image model: `cv2`/`opencv-python(-headless)`, `ultralytics` (YOLO), `torchvision`, `timm`, `supervision`, `onnxruntime`, TensorRT (`*.engine`, `trtexec`), OpenVINO (`*.xml`/`*.bin`), `*.onnx`, `*.pt` detectors, `data.yaml`, COCO/YOLO/VOC annotations, CVAT/Label Studio exports; tasks: detection, segmentation, tracking, OCR pipelines, camera calibration, undistortion, homography, pose, RTSP/webcam/video analytics, edge inference (Jetson, Raspberry Pi, Intel NPU), mAP evaluation, lidar/depth point clouds (`open3d`, `*.pcd`/`*.ply`, KITTI `*.bin`, ICP, 3D detection). Skip when: generic image resize/transcode for web or video editing (`../graphics-media/MODULE.md`), tabular ML (`../data-ml/MODULE.md`), multimodal LLM API calls (`../ai-llm-apps/MODULE.md`), GPU kernel tuning (`../numerical-gpu/MODULE.md`). Robots and drones consuming detections: `../robotics-ros/MODULE.md`, `../drones-uav/MODULE.md`; camera boards (V4L2, GStreamer on Linux SBCs): `../embedded-linux/MODULE.md`. Pairs with: `../data-ml/MODULE.md`, `../numerical-gpu/MODULE.md`, `../performance/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Versions: `python -c "import cv2; print(cv2.__version__)"` (4.x vs 5.x changes DNN and calibration modules), `ultralytics`, `torch`, `onnxruntime` and `ort.get_available_providers()`, TensorRT, OpenVINO. Only one of `opencv-python`/`-headless`/`-contrib` may be installed.
2. Licences of every model and library in the product path: Ultralytics YOLO is AGPL-3.0 or paid Enterprise; check pretrained weights' licences and dataset terms too.
3. The image path end to end: decode (BGR/RGB, EXIF rotation), resize/letterbox, normalisation, layout (HWC/CHW), dtype, then postprocess back to original pixel coordinates.
4. Data: where images come from (camera, phone uploads, video), label format (YOLO normalised cxcywh, COCO absolute xywh top-left, VOC xyxy), class map, how train/val/test were split.
5. Metric and target: which mAP (COCO 0.50:0.95 vs mAP50), per-class numbers, latency budget per frame on the actual hardware.
6. Deployment target: CPU, NVIDIA GPU/Jetson, Intel CPU/GPU/NPU, mobile; batch size; input resolution; FPS and number of streams.
7. Camera facts: resolution, lens (wide/fisheye), calibration files, mounting, lighting, motion blur.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| OpenCV | pin 4.x for existing code; 5.x (5.0 June 2026, 5.1 Nov 2026) for new work (verified 2026-12) | stay on 4.x until calibration/DNN call sites are ported |
| Server/headless install | `opencv-python-headless` | `opencv-contrib-python-headless` when contrib modules are needed |
| Detector, permissive licence needed | RF-DETR (code and N/S/M/L detection weights Apache-2.0; larger sizes PML), YOLOX (Apache-2.0) | Ultralytics YOLO26 when AGPL release of the whole project or an Enterprise licence is acceptable |
| Detector, licence OK | Ultralytics YOLO26 (Jan 2026; optional NMS-free head via export `nms=False`) | YOLO11 for existing pipelines |
| Inference runtime | ONNX Runtime 1.32 with explicit providers | TensorRT 11.x on NVIDIA for max FPS; OpenVINO 2026.x on Intel; CoreML/LiteRT on mobile |
| Point clouds | Open3D 0.20 (MIT): crop, voxel downsample, normals, RANSAC planes, ICP | PCL in C++; Pointcept/OpenPCDet for learned 3D segmentation/detection |
| Tracking/annotation utils | `supervision` (MIT) | tracker built into the detector package |
| Labeling | CVAT or Label Studio, export COCO JSON as the master format | YOLO txt derived from COCO, never hand-edited in two places |
| Evaluation | `pycocotools` COCOeval (AP@[.50:.95], AP50, AP75, S/M/L) | task-specific metrics (MOTA/HOTA for tracking, CER for OCR) |
| Video I/O | `cv2.VideoCapture` for files/webcams; PyAV or GStreamer for RTSP at scale | NVDEC/VA-API decode when CPU decode is the bottleneck |

## Rules
1. Decide one channel order per pipeline stage and convert once at the boundary: OpenCV decodes BGR, PIL/torchvision/most pretrained models expect RGB, because swapped channels drop accuracy quietly instead of erroring.
2. Check `cv2.imread` and `VideoCapture.read()` results (`None`, `ok=False`) before use, because OpenCV returns None on a bad path instead of raising.
3. Keep axis conventions straight: NumPy shape is `(h, w, c)`, OpenCV sizes and points are `(x, y)` / `(w, h)` (`cv2.resize(img, (w, h))`), because a swapped pair still runs and silently distorts.
4. Reproduce training preprocessing exactly at inference (letterbox vs stretch, pad colour, size, mean/std, RGB, CHW, float32), and map boxes back by undoing scale and pad, because a mismatch costs accuracy that no tuning recovers.
5. Apply EXIF orientation consistently in training and inference (`cv2.imread` rotates by EXIF by default; PIL needs `ImageOps.exif_transpose`), because phone photos otherwise train on rotated images.
6. Do arithmetic on images in float or with saturating OpenCV ops (`cv2.add`, `cv2.convertScaleAbs`), never raw `uint8` NumPy maths, because NumPy wraps 250 + 10 to 4.
7. Split datasets by source (video, camera, session, scene), not by frame, and deduplicate near-identical images, because neighbouring frames in both train and val inflate mAP.
8. Report the metric with its definition (COCO AP@[.50:.95] vs AP50, image size, conf threshold) and per-class results, because a single mAP number hides the class that fails.
9. Evaluate with a low confidence threshold (around 0.001) and the deployment NMS settings; choose the operating threshold separately on validation data for the precision/recall the product needs.
10. Benchmark latency on the target device with warm-up and the full pipeline (decode -> preprocess -> infer -> postprocess), because model-only GPU numbers hide CPU-bound pre/postprocessing.
11. Pass ONNX Runtime providers explicitly and log `session.get_providers()`, because a missing CUDA/TensorRT library falls back to CPU without failing.
12. Build TensorRT engines on the target GPU/TensorRT version and keep the ONNX source, because engines are not portable across GPU architectures or versions unless built compatible.
13. Treat camera streams of people as personal data: retention limits, no face recognition or identity tracking unless the user has a lawful basis, blur when storing.
14. Check licences before shipping: Ultralytics states that trained YOLO models fall under AGPL-3.0 by default and that commercial closed products need an Enterprise licence; say so before building on it.

**Expert moves.** (a) Try classical OpenCV and a zero-shot model (SAM 3, Grounding DINO) on 100 real field images before planning training. (b) Foundation models label, small models ship: auto-label, human review, distill to a real-time detector. (c) Size the input from the smallest object (>= ~10-16 px at model input) or tile with SAHI. (d) Fix labels and splits before hyperparameters; bucket 50 errors per type before retraining. (e) Per-class AP and the miss rate at the operating point, not one mAP. (f) Inspection: lighting and fixture first, then anomaly detection trained on good parts. (g) Profile decode/pre/post before blaming the model; most "slow GPU" pipelines are CPU-bound.

## Patterns
**Robust image load (RGB, EXIF, error).**
```python
import cv2, numpy as np
def load_rgb(path: str) -> np.ndarray:
    img = cv2.imread(path, cv2.IMREAD_COLOR)          # applies EXIF orientation, BGR
    if img is None:
        raise FileNotFoundError(f"unreadable image: {path}")
    return cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
```
**Letterbox and box un-mapping.**
```python
def letterbox(img, size=640, pad=114):
    h, w = img.shape[:2]
    r = min(size / h, size / w)
    nw, nh = round(w * r), round(h * r)
    out = np.full((size, size, 3), pad, np.uint8)
    top, left = (size - nh) // 2, (size - nw) // 2
    out[top:top + nh, left:left + nw] = cv2.resize(img, (nw, nh), interpolation=cv2.INTER_LINEAR)
    return out, r, left, top
def unletterbox(xyxy, r, left, top, w, h):
    x1, y1, x2, y2 = (xyxy - [left, top, left, top]) / r
    return np.clip([x1, y1, x2, y2], 0, [w, h, w, h])
```
**ONNX Runtime with explicit providers.**
```python
import onnxruntime as ort
sess = ort.InferenceSession("det.onnx", providers=["CUDAExecutionProvider", "CPUExecutionProvider"])
assert "CUDAExecutionProvider" in sess.get_providers(), sess.get_providers()
x = letterbox(rgb)[0].astype(np.float32).transpose(2, 0, 1)[None] / 255.0   # NCHW, RGB, 0-1
outputs = sess.run(None, {sess.get_inputs()[0].name: x})
```
**Latest-frame reader for live streams.**
```python
import threading
class Latest:
    def __init__(self, src):
        self.cap, self.frame, self.lock = cv2.VideoCapture(src), None, threading.Lock()
        threading.Thread(target=self._run, daemon=True).start()
    def _run(self):
        while True:
            ok, f = self.cap.read()
            if not ok: break                       # reconnect logic goes here
            with self.lock: self.frame = f
    def read(self):
        with self.lock: return None if self.frame is None else self.frame.copy()
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| `NoneType has no attribute shape` | `imread` failed (path, non-ASCII path on Windows, unsupported format) | Check None; `cv2.imdecode(np.fromfile(p, np.uint8), …)` for unicode paths |
| Accuracy much lower in production than val | BGR/RGB swap, stretch vs letterbox, missing normalisation | Shared preprocessing function, golden-image test |
| Boxes offset or scaled wrong | Letterbox pad/scale not undone, xywh vs xyxy confusion | Unletterbox; assert on a known image |
| Images rotated in training | EXIF ignored by PIL or stripped | `exif_transpose` or OpenCV decode for both stages |
| Live stream lags seconds behind | Decoder buffer, processing slower than FPS | Latest-frame thread, drop frames, hardware decode |
| mAP great, field results poor | Leakage across splits, val not like deployment | Split by source, field-like test set |
| GPU idle, low FPS | CPU decode/resize/NMS bottleneck, batch 1 | Profile stages, GPU preprocessing, batching, async |
| ONNX Runtime slow | Silent CPU fallback | Explicit providers, check `get_providers()` |
| TensorRT engine fails to load | Built on another GPU or TRT version | Rebuild on target; keep ONNX |
| Calibration undistort warps badly | Too few/poorly spread views, wrong square size or pattern size | 15+ views covering corners and tilts, inner-corner count, RMS check |
| Saturated or wrapped pixel values | `uint8` arithmetic | float32 then clip, or `cv2.add` |
| `cv2.imshow` crashes on server | Headless build or no display | Write images/video to files instead |
| `ValueError: not enough values to unpack` at `findContours` | OpenCV 3 three-value unpacking | `contours, hierarchy = cv2.findContours(...)` |
| mAP lower than the framework's own report | Evaluated at a deployment conf (0.25) | Evaluate at conf ~0.001; choose the operating threshold separately |
| Small objects never detected | Too few pixels after resize | Larger `imgsz` or SAHI tiling (`training-foundation-models.md`) |
| Lidar points land beside objects in the image | `T_cam_lidar` inverted, frame axes mixed, unsynced timestamps | Overlay on edges; keep `z_cam > 0` (`point-clouds-3d.md`) |

## Security
- Models and datasets from the internet are code: PyTorch `.pt` pickles execute on load; prefer `weights_only=True`, safetensors or ONNX, and verify hashes.
- Image decoders parse untrusted input: keep OpenCV/Pillow patched, cap image dimensions before decode (decompression bombs), decode in a worker with limits.
- RTSP URLs carry credentials: keep them in secrets, never in logs or exported configs.
- Video of people: minimise retention, restrict access, disclose cameras; face/identity features need explicit legal review.
- Licences are a legal risk: AGPL (Ultralytics) obligations apply to networked/SaaS use per Ultralytics' terms; record each model's licence in the repo.

## Performance
- Resize once, as early as possible, to the model's input; avoid repeated colour conversions and copies (`np.ascontiguousarray` once before the runtime).
- Use FP16 on GPU (TensorRT/ORT CUDA), INT8 only with a calibration set and an accuracy check against FP32.
- Batch multiple streams; run decode, inference and postprocessing in separate threads/processes with bounded queues that drop old frames.
- Skip work: motion gating, lower FPS for static scenes, region-of-interest crops, tracking between detection frames.
- Jetson/edge: measure power mode and thermals; sustained FPS after throttling is the real number.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Preprocessing parity | golden image through train and inference preprocessing, `np.allclose` | PASS/FAIL |
| Model parity | same input to PyTorch and ONNX/TensorRT, compare outputs (atol ~1e-3 FP32, looser FP16) | PASS/FAIL |
| Accuracy | `pycocotools` COCOeval on the held-out set, per-class AP | report numbers and definition |
| Latency | full-pipeline timing on target with warm-up, p50/p95 per frame | meets budget or FAIL |
| Calibration | RMS reprojection error and visual check of undistorted straight lines | report RMS; outliers removed |
| Stream soak | run the live pipeline for 30+ min: memory flat, latency stable, reconnects work | PASS/FAIL |
| Unit tests | `pytest -q` on geometry helpers (letterbox round-trip, format conversions) | PASS/FAIL |
No camera or GPU in the sandbox: mark those checks `NOT_RUN(unavailable)` and say which ran on CPU.

## Review checklist
- [ ] Channel order, layout, dtype and normalisation identical in training and inference.
- [ ] `imread`/`read()` failures handled; EXIF handled the same everywhere.
- [ ] `(w, h)` vs `(h, w)` correct at every OpenCV call; boxes mapped back through letterbox.
- [ ] Dataset split by source; duplicates removed; label format conversions tested.
- [ ] Metric named with its definition; per-class results; operating threshold chosen on val.
- [ ] Explicit runtime providers; engines built on target; latency measured end to end.
- [ ] Model, weights and dataset licences recorded; AGPL implications stated.
- [ ] Personal data in video handled (retention, access, no identity features without review).

## Go deeper
- `inference-deployment.md`: open for export to ONNX/TensorRT/OpenVINO, runtime providers, quantization, NMS and postprocessing, OpenCV 5 DNN engines, model licensing choices.
- `calibration-geometry.md`: open for camera calibration practice, fisheye, ChArUco, undistortion maps, homography, PnP, stereo, OpenCV 5 module split.
- `training-foundation-models.md`: open for zero-shot vs fine-tune decisions, SAM 3/Grounding DINO/DINOv2/SigLIP use and licences, auto-labeling, detector fine-tuning recipe, small objects and SAHI, error analysis, anomaly-based inspection, scene-text OCR.
- `video-data-eval.md`: open for RTSP/video pipelines, tracking, label formats and conversions, dataset splits, COCO evaluation details, drift monitoring.
- `point-clouds-3d.md`: open for lidar/depth point clouds: units and frames, depth back-projection, lidar-camera projection, Open3D pipeline parameters, ICP/FPFH registration, 3D detection and segmentation stacks.

## Sources
- https://opencv.org/opencv-5/
- https://phoronix.com/news/OpenCV-5.1-Released
- https://docs.opencv.org/5.0/py_tutorials/py_calib3d/py_calibration/py_calibration.html
- https://www.ultralytics.com/license
- https://docs.ultralytics.com/models/yolo26/
- https://github.com/roboflow/rf-detr
- https://www.open3d.org/docs/release/tutorial/pipelines/global_registration.html
- https://pypi.org/project/onnxruntime
- https://onnxruntime.ai/docs/api/python/api_summary.html
- https://docs.nvidia.com/deeplearning/tensorrt/latest/getting-started/release-notes-11/11.4.0.html
- https://raw.githubusercontent.com/cocodataset/cocodataset.github.io/master/dataset/detection-eval.htm
