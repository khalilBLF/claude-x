# Inference and deployment

> Read when: exporting a vision model, choosing a runtime (ONNX Runtime, TensorRT, OpenVINO, OpenCV DNN, mobile), quantizing, writing postprocessing/NMS, or choosing a detector with a licence that fits the product.

Facts verified 2026-12-19/21: onnxruntime 1.32.0 (2026-11-13) and its Python API docs, TensorRT 11.4 release notes (11.5.0 on PyPI 2026-11-17), OpenVINO 2026.5.1 (2026-12-09), opencv-python 5.1.0 (2026-11-17), ultralytics 8.4.251 and rfdetr 1.13.2 on PyPI, opencv.org OpenCV 5 page and Phoronix on 5.1, Ultralytics YOLO26 docs and licence page, RF-DETR and YOLOX repositories. Own words.

## Choose the model with the licence first
| Model family | Licence (as published) | Fit |
|---|---|---|
| Ultralytics YOLO26 / YOLO11 | AGPL-3.0 or paid Enterprise; Ultralytics states trained models are AGPL by default and that SaaS, embedded and closed products need Enterprise | Fast to train; legal review before any closed or hosted product |
| RF-DETR | Code and N/S/M/L detection plus all segmentation sizes Apache-2.0; Atto/Femto/Pico/XL/2XL and NAS under PML 1.0 | Permissive choice at small/medium sizes |
| YOLOX | Apache-2.0 | Older but permissive, simple export |
| torchvision detection models | BSD-3 code; check each weight's dataset terms | Baselines, research |
Record model, weights source, licence and dataset terms in the repo (`MODELS.md`). Weights trained on a dataset with non-commercial terms inherit that restriction in practice: ask before shipping.

## Export
- Ultralytics: `yolo export model=best.pt format=onnx imgsz=640` (also `engine`, `openvino`, `coreml`, `tflite`...). YOLO26 has an optional one-to-one head that removes NMS; its docs show `nms=False` in the export example for that path. Inspect the exported output shape before writing postprocessing: older YOLO heads output `(1, 4+C, N)` and need a transpose and NMS, end-to-end heads output final boxes.
- Plain PyTorch: `model.eval()`, trace with a real-sized dummy input, set the opset your runtime supports, declare dynamic batch/size only if you need them (static shapes optimise better on TensorRT and NPUs), then `onnx.checker.check_model` and a numerical comparison against PyTorch.
- Numerical parity test after every export: same preprocessed tensor into PyTorch and the runtime; compare with `np.allclose(atol≈1e-3)` FP32, looser for FP16; compare final detections (IoU match), not only raw tensors.
- Keep the ONNX file as the source of truth; engines and compiled blobs are build artifacts per target.

## ONNX Runtime
- Since 1.10 the Python API expects explicit providers for non-CPU targets; pass them in priority order and fail loudly if the accelerator is missing:
```python
sess = ort.InferenceSession(path, providers=[("TensorrtExecutionProvider", {"trt_fp16_enable": True, "trt_engine_cache_enable": True, "trt_engine_cache_path": "trt_cache"}), "CUDAExecutionProvider", "CPUExecutionProvider"])
print(sess.get_providers())
```
- Nodes an earlier provider cannot run fall to the next one; many CPU fallbacks inside a GPU graph mean copies back and forth. Check the verbose log once (`ort.set_default_logger_severity(0)`) when performance is unexpectedly bad.
- CPU: set `SessionOptions.intra_op_num_threads` to the physical cores you own (containers report host cores), `graph_optimization_level = ORT_ENABLE_ALL`.
- GPU: use IO binding to keep inputs/outputs on device when chaining models; avoid NumPy round-trips per frame.
- Package choice: install exactly one of `onnxruntime`, `onnxruntime-gpu`, `onnxruntime-openvino`, etc.; two in one environment shadow each other.
- 1.32 needs Python >= 3.11; pin the version together with CUDA/cuDNN versions it was built for.

## TensorRT
- Build on the target: `trtexec --onnx=model.onnx --saveEngine=model.engine` (plus shape ranges for dynamic inputs). Engines are tied to GPU architecture and TensorRT version unless built with hardware/version compatibility, which has its own caveats in the release notes.
- TensorRT 11 made strongly typed networks the default and removed weak-typing APIs: precision follows the tensor types in the network. Older recipes that relied on builder precision flags need an FP16 ONNX or explicit Q/DQ nodes; `trtexec --stronglyTyped` is accepted but no longer changes anything.
- INT8: calibrate or use Q/DQ from a quantization toolkit with a few hundred representative images from the deployment domain; always compare mAP with FP16/FP32 on the validation set.
- Jetson: JetPack fixes the TensorRT version; build engines on the device (or an identical one) and cache them; set the power mode before benchmarking.

## OpenVINO (Intel CPU/GPU/NPU)
- `import openvino as ov; m = ov.convert_model("model.onnx"); ov.save_model(m, "model.xml")`; `ov.Core().compile_model(m, "AUTO")` or a specific device (`"CPU"`, `"GPU"`, `"NPU"`).
- Use the top-level `openvino` API; older `openvino.runtime` / Model Optimizer examples are outdated.
- NPU and GPU prefer static shapes; compile once at startup (first compile is slow), reuse the compiled model.
- INT8 with NNCF post-training quantization; validate accuracy as for TensorRT.

## OpenCV DNN in 5.x
- 5.0 rebuilt the DNN engine (ONNX operator coverage reported to rise from about 22% to over 80%) and added `engine=` selection on `readNet*`: `ENGINE_CLASSIC` (old engine, the path to CUDA/OpenVINO backends), `ENGINE_NEW` (CPU only at 5.0), `ENGINE_AUTO` (default: new, fall back to classic), `ENGINE_ORT` (needs an ORT-enabled build).
- Phoronix reports that 5.1 (Nov 2026) removed the classic engine: code that used `cv2.dnn` with the CUDA backend must be re-tested on 5.1 or moved to ONNX Runtime/TensorRT.
- OpenCV DNN is convenient for CPU-only, dependency-light deployments; for GPU throughput use a dedicated runtime.

## Pre- and postprocessing that must match training
- Input: channel order, letterbox vs stretch, pad value, size (multiple of the model stride, often 32), mean/std, scale (`/255`), layout NCHW, dtype float32/float16, contiguous memory.
- Output: decode format (cx,cy,w,h vs x1,y1,x2,y2), apply sigmoid only if the export did not, class-aware vs class-agnostic NMS, IoU threshold (0.45-0.7 typical), confidence threshold per product need, top-k cap.
- NMS implementations: `torchvision.ops.batched_nms` (class-aware), `cv2.dnn.NMSBoxes` (takes x,y,w,h boxes), runtime plugins (TensorRT EfficientNMS). Different implementations give slightly different results: test against the training framework's predictions.
- Map back: subtract pad, divide by scale, clip to the original image, convert to the consumer's format.

## Benchmarking honestly
- Warm up (first runs include allocation, engine/autotune work), then time many iterations; on GPU synchronise before reading the clock (`torch.cuda.synchronize()`, or rely on the runtime's blocking `run`).
- Report p50/p95 per frame for the full pipeline and the model alone, input resolution, batch, precision, device, power mode, and runtime versions.
- Measure throughput with the real number of streams; one stream at batch 1 hides queueing.
- Thermal throttling on edge devices: run for minutes, not seconds.
