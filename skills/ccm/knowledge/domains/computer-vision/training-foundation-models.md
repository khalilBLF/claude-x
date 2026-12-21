# Training detectors and using vision foundation models

> Read when: deciding between zero-shot foundation models (SAM 3, Grounding DINO, CLIP/SigLIP, DINOv2) and training a small detector; auto-labeling with a big model; fine-tuning YOLO/RF-DETR on a custom dataset; small objects, class imbalance or plateaued mAP; industrial defect inspection with few or no defect images; scene-text OCR. Export and runtimes live in `inference-deployment.md`; splits and COCO metrics in `video-data-eval.md`; document OCR in domain `pdf-documents-ocr`; multimodal LLM calls in domain `ai-llm-apps`.

## Pick the approach by data and latency
| Situation | Approach | Why |
|---|---|---|
| New task, no labels, offline or low FPS | open-vocabulary model: SAM 3 (text/exemplar prompts, images and video), Grounding DINO | works today; measure it on 100 field images before promising anything |
| Real-time on edge, fixed classes | fine-tune a small detector (RF-DETR S/M, YOLOX, YOLO26 if AGPL/Enterprise is fine) | 10-100x faster than foundation models |
| No labels, real-time needed | auto-label with a foundation model, human review, then train the small detector (distillation) | combines both; the big model never ships |
| Few or no defect images (inspection) | anomaly detection trained on good parts only (anomalib: PatchCore, EfficientAD) | defects are rare and varied; a detector needs examples of each |
| Search, dedupe, "find similar" | embeddings (CLIP / SigLIP 2 for text-image, DINOv2 for image-image) + vector index | no training; see domain `search-retrieval` for the index |
| Few-shot classification | linear probe or kNN on DINOv2/SigLIP embeddings | strong with tens of images per class |
| Measuring, counting fixed parts under controlled light | classical OpenCV (threshold, contours, template matching) | deterministic, explainable, fast; try it before deep learning |

Facts to check before choosing: SAM 3 is 848M parameters, needs Python 3.12+, PyTorch 2.7+, CUDA 12.6+, ships under Meta's custom "SAM License" (read it for your use), and SAM 3.1 (March 2026) speeds up multi-object video tracking. SAM 2 code and checkpoints are Apache-2.0. Grounding DINO and DINOv2 are Apache-2.0. Ultralytics YOLO-World/YOLOE inherit Ultralytics' AGPL/Enterprise terms.

## Auto-labeling pipeline that does not poison the dataset
1. Run the foundation model with recall-oriented settings (low score threshold) on a diverse sample.
2. Import proposals into CVAT/Label Studio as pre-annotations; humans accept, fix or delete. Never train on unreviewed pseudo-labels for the validation or test sets.
3. Measure label quality: a second annotator on 5-10 % of images; track the disagreement rate per class.
4. Train the small model; compare it with the foundation model on the frozen test set; keep both numbers in the model card.
5. Hard-case loop: send low-confidence and disagreeing frames from production back to labeling.

## Fine-tuning recipe (detectors)
- Start from COCO-pretrained weights; train from scratch only with very large data.
- Dataset: aim for hundreds of labeled instances per class across varied scenes, lighting and cameras before tuning anything; diversity beats count. Add some background images with no objects (Ultralytics suggests up to about 10 %) to cut false positives.
- Input size follows object size: the smallest object you must detect should cover at least roughly 10-16 pixels at the model's input. If not, raise `imgsz` (cost grows with its square) or tile.
- Small objects in large images: sliced inference (SAHI, MIT) with 20-25 % overlap and merged predictions, and train on tiles of the same size; a 4K frame resized to 640 erases them.
- Augmentation: mosaic and scale jitter help small data; Ultralytics turns mosaic off for the last epochs (`close_mosaic`) so the model sees full images; geometric augmentations must keep labels valid (flip changes left/right classes, rotation breaks axis-aligned boxes).
- Class imbalance: report per-class AP first; oversample rare classes or collect more; class-weighted loss second. A 0.9 mAP with a dead rare class is a failed model.
- Training length: from pretrained, 100-300 epochs with early stopping on validation mAP; if train loss falls and val mAP plateaus early, it is data, not epochs.
- Do not tune learning rate or architecture until labels are reviewed and the split is right; most "model" problems are label problems.
- Fix seeds, log dataset hash, class map, image size, weights origin and licence with every run.

## Error analysis before retraining
Bucket every false positive and false negative on the validation set:
| Bucket | Typical fix |
|---|---|
| Missed small objects | higher input size, tiling, more small examples, scale augmentation that keeps them |
| Localization (IoU 0.1-0.5) | label consistency (box tightness guide), higher resolution |
| Class confusion | merge or redefine classes, more examples of the confusable pair |
| Duplicates | NMS IoU threshold, class-agnostic NMS for overlapping classes |
| Background false positives | background images, hard-negative mining from production |
| Label errors | relabel; never "fix" with thresholds |
A confusion matrix plus 50 viewed errors per bucket tells more than any hyperparameter sweep.

## Segmentation and video with SAM-family models
- Box-prompted masks are the most reliable prompt: run your detector, then SAM on each box for masks (detector speed + SAM quality).
- Video: prompt once, propagate with the model's memory; re-prompt on drift or occlusion. Check memory growth on long videos.
- For deployment on edge, distill SAM outputs into a small segmentation model (YOLO-seg class, or a U-Net) trained on reviewed masks.

## Industrial inspection
- Light and fixture first: fixed camera, fixed distance, diffuse or dome light for shiny parts, polarizers for glare, a part stop. A good setup turns a hard ML problem into thresholding.
- Anomaly detection: train on a few hundred good images; set the anomaly threshold on a validation set that contains real defects; report pixel and image-level AUROC and, more importantly, the miss rate at the chosen false-reject rate.
- Keep a golden part and image for daily self-test; drift in light or focus shows up as score drift before it shows up as escapes.

## Scene text OCR
Detection + recognition pipelines (PaddleOCR, Apache-2.0; docTR, Apache-2.0) beat Tesseract on photos; Arabic needs a model trained for Arabic script and right-to-left output order (see domain `arabic-nlp`). Crop and rectify (perspective transform from the detected quadrilateral) before recognition; measure CER per script.

## Symptom -> first three checks
| Symptom | Checks |
|---|---|
| mAP plateaus early, train loss keeps falling | label consistency; split leakage or val unlike field; class definitions overlap |
| Small objects never detected | object pixels at model input; tiling; augmentation scale range |
| Many false positives in production | background images; hard negatives from production; operating threshold chosen on val |
| Zero-shot model fine in demo, poor on site | prompt wording and exemplars; domain gap (lighting, angle); measure on site images, then fine-tune or distill |
| Anomaly scores drift over weeks | lighting/focus change; camera moved; golden-part self-test |

## Sources
Licences re-checked 2026-12-21 (LICENSE files and PyPI metadata): SAM 2, Grounding DINO, DINOv2, anomalib 2.9, PaddleOCR 3.8, docTR 1.2 Apache-2.0; SAHI 0.15 and supervision 0.34 MIT; rfdetr 1.13 Apache-2.0 for the package (larger weights PML, see `inference-deployment.md`).
- https://github.com/facebookresearch/sam3
- https://pypi.org/project/sahi/
- https://pypi.org/project/anomalib/
