# Video pipelines, datasets and evaluation

> Read when: reading or writing video (files, webcams, RTSP), tracking or counting objects, converting label formats, splitting a dataset, computing or comparing mAP, or monitoring a deployed model.

Facts from the COCO detection evaluation page and the OpenCV forum thread on VideoCapture buffering (checked 2026-12-19); the rest is field practice. Own words.

## Reading video
- Check what the build supports first: `print(cv2.getBuildInformation())` (FFmpeg, GStreamer, V4L2 lines). `opencv-python` wheels include FFmpeg but not GStreamer.
- Webcams at high resolution: request MJPG before size, or the camera falls back to a low-FPS raw mode: `cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))`, then width/height/FPS; read back with `cap.get` to see what you actually got.
- RTSP: the decoder queues frames, `read()` returns the oldest one, and a slow consumer falls seconds behind; `CAP_PROP_BUFFERSIZE` is not honoured by every backend. Use a reader thread that keeps only the latest frame (pattern in `MODULE.md`), and force TCP if UDP drops packets: environment `OPENCV_FFMPEG_CAPTURE_OPTIONS="rtsp_transport;tcp"` before opening.
- Reconnect: streams die; on `ok=False` release, back off (1, 2, 4 ... s, capped) and reopen; alert after N failures. Log stream URL without credentials.
- Timestamps: use `CAP_PROP_POS_MSEC` or container PTS (PyAV) for time maths, not frame index times nominal FPS; phone and IP-camera video is often variable frame rate. `CAP_PROP_FRAME_COUNT` is an estimate for many containers.
- Scale: for many streams use PyAV/GStreamer/NVIDIA DeepStream or a decode service with hardware decoders (NVDEC, VA-API, Jetson `nvv4l2decoder`); CPU decode of several 1080p H.264/H.265 streams saturates cores before inference does.

## Writing video
- `cv2.VideoWriter` fails silently: check `isOpened()`, pass frame size `(w, h)` exactly matching every frame, BGR uint8 3-channel (or `isColor=False`), and a fourcc the build supports (`mp4v` is common; H.264 `avc1` depends on the build).
- For web-playable H.264 output, pipe raw frames to `ffmpeg` (`-f rawvideo -pix_fmt bgr24 -s WxH -r FPS -i - -c:v libx264 -pix_fmt yuv420p out.mp4`) instead of relying on OpenCV codecs.

## Tracking and counting
- Tracking-by-detection (ByteTrack, BoT-SORT; `model.track()` in Ultralytics, `sv.ByteTrack` in supervision) links per-frame detections into IDs. Tune for the real FPS: lost-track buffer in frames, match threshold, detection confidence fed to the tracker (lower than the display threshold).
- ID switches come from occlusion, low FPS and missed detections; counting must tolerate them: count line crossings of the track's anchor point (bottom centre) with hysteresis, not "new ID appeared".
- Skipping detection on some frames is fine with a motion model, but re-detect at least a few times per second.
- Evaluate trackers with MOT metrics (HOTA, IDF1, MOTA) on labelled sequences, not by eye on one video.

## Label formats
| Format | Box | Coordinates | Traps |
|---|---|---|---|
| YOLO txt | `class cx cy w h` | normalised 0-1 to image size | One file per image; empty file = negative image; class ids from 0 matching `data.yaml` order |
| COCO JSON | `bbox: [x, y, w, h]` | absolute pixels, top-left corner | `category_id` arbitrary (often from 1); `iscrowd`; `area` used by S/M/L metrics |
| Pascal VOC XML | `xmin ymin xmax ymax` | absolute pixels, historically 1-based | `difficult` flag; per-image files |
- Keep one master format (COCO JSON is the most complete) and generate others; test conversions with a round trip on real files and draw converted boxes on a few images before training.
- Normalised coordinates use the original image size, after EXIF rotation. Labels made on rotated previews and images loaded unrotated (or the reverse) produce shifted boxes that still "look trained".
- Class map changes (merging/splitting classes) need re-export of every split, not a sed on ids.

## Labeling quality
- Write a labeling guide with edge cases (occluded, truncated, reflections, groups), example images, and what counts as "ignore".
- Review a sample of each annotator's work; measure agreement on a shared subset; fix the guide, then the labels.
- Label errors cap the reachable accuracy and bias evaluation; a cleaned validation set is worth more than more training images.
- Model-assisted pre-labeling speeds work but anchors annotators on the model's mistakes: review those boxes, do not just accept them.

## Splits that do not lie
- Group by source (video, camera, site, day, patient, document) and split groups, never individual frames; adjacent frames are near-duplicates.
- Remove near-duplicates across splits with perceptual hashes or embedding similarity.
- Keep a frozen test set that mirrors deployment (cameras, lighting, seasons); never tune on it.
- Stratify so rare classes appear in every split; report counts per class per split.

## COCO evaluation, precisely
- AP (= mAP in COCO's wording) averages precision over 10 IoU thresholds 0.50:0.05:0.95 and over categories; AP50 is the PASCAL VOC-style metric, AP75 the strict one.
- Size buckets by area: small < 32^2, medium between 32^2 and 96^2, large > 96^2 pixels; at most 100 detections per image; recall sampled at 101 points.
- Run `pycocotools.cocoeval.COCOeval(gt, dt, "bbox")` (`"segm"` for masks) with detections at a low confidence threshold; a high threshold truncates the PR curve and lowers AP.
- Framework validators (Ultralytics `val`) compute similar but not identical numbers; when comparing with papers or another framework, use pycocotools on the same JSON.
- Always add: per-class AP, AP by size, the confusion matrix, and precision/recall at the chosen operating threshold. Small-object failures hide inside a decent overall AP.
- Small objects in large images: tiled inference (sliced prediction with overlap and merged NMS) usually beats raising the input size of the whole image.

## Monitoring in production
- Log inputs cheaply: brightness, blur (variance of Laplacian), resolution, camera id; alert on shifts.
- Log outputs: detections per frame, class frequencies, confidence histograms; a drop in mean confidence often precedes visible failure.
- Sample frames (with privacy rules) for periodic relabeling; retrain on the hard cases and re-run the frozen test set before shipping a new model.
- Keep model version, preprocessing version and thresholds in every result record so regressions are traceable.
