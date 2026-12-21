# PyTorch training loops: correctness, debugging, speed, checkpoints

> Read when: writing or reviewing a PyTorch training/eval loop, fine-tuning a model, debugging a loss that will not go down (or goes NaN), running out of GPU memory, making runs reproducible or resumable, or exporting a trained model. Verified: 2026-12-19 against PyTorch 2.16 docs and the cited guides.

## 1. Correct loop skeleton (every line is there for a reason)
```python
device = "cuda" if torch.cuda.is_available() else ("mps" if torch.backends.mps.is_available() else "cpu")
model.to(device)
for epoch in range(start_epoch, epochs):
    model.train()                                   # dropout/batch-norm in train mode
    for step, (x, y) in enumerate(train_loader):
        x, y = x.to(device, non_blocking=True), y.to(device, non_blocking=True)
        with torch.autocast(device_type=device, dtype=torch.bfloat16, enabled=use_amp):
            loss = criterion(model(x), y)
        opt.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
        opt.step(); sched.step()                    # per-step schedulers (warmup/cosine) step here
    model.eval()                                    # BEFORE validation
    with torch.inference_mode():
        val = evaluate(model, val_loader)
    save_checkpoint(...)                            # section 5
```
Ordering traps: `zero_grad` once per optimizer step; `scheduler.step()` after `optimizer.step()` (reverse order skips the first LR value and warns); per-epoch schedulers (StepLR) step once per epoch; `ReduceLROnPlateau.step(val_metric)` takes the metric.
Logging: `loss.item()` forces a GPU sync every call; accumulate on-device and call `.item()` every N steps.

## 2. Debugging a model that does not learn (in this order)
(after Karpathy, "A Recipe for Training Neural Networks")
1. **Loss at init**: classification with C balanced classes should start near `-ln(1/C)` (ln 10 = 2.30 for 10 classes). Much higher: bad init or labels/logits mismatch. Set the final bias to the class prior for imbalanced data.
2. **Input-independent baseline**: train with inputs zeroed; the real model must beat it clearly, else the inputs carry no signal (or are not reaching the model).
3. **Overfit one batch** (2-8 examples, no augmentation, no regularization): loss must go to ~0. If not, the bug is in the model/loss/labels, not the data volume.
4. **Look at the exact tensors entering `model(x)`** after transforms: shapes, dtype, value range, label alignment, channel order (NCHW), normalization applied once.
5. **Batch independence**: backprop the loss of sample i only; gradients must be non-zero only for input i (catches `view`/`reshape` that mixes the batch dimension).
6. Then add regularization/augmentation back one at a time.

| Symptom | Likely cause | Check |
|---|---|---|
| Loss flat from step 0 | LR far too low/high; frozen params; `requires_grad=False`; optimizer built before `model.to()` swap or with the wrong params | `sum(p.numel() for p in params if p.requires_grad)`; grad norms per layer |
| Loss NaN after some steps | LR too high, fp16 overflow, `log(0)`/division by zero, bad sample | `torch.autograd.set_detect_anomaly(True)` for one short run (slow); bf16 instead of fp16; clip grads; `torch.isfinite` assert on batches |
| Train good, val terrible from epoch 1 | eval without `model.eval()`; different preprocessing in val; leakage reversed (val from another distribution) | run val on a train batch: must match train loss |
| Val metric jumps between identical runs | unseeded workers, `cudnn.benchmark`, nondeterministic ops | section 4 |
| `CrossEntropyLoss` errors / garbage | softmax applied before the loss (it expects raw logits); targets one-hot float when class indices expected (or vice versa); dtype `int64` needed for indices | read the loss docs' input/target shapes |
| Accuracy stuck at majority class | class imbalance; threshold 0.5 on imbalanced probs | weighted loss / sampler; PR-AUC; tune threshold on val |

## 3. Precision, memory and speed
- **bf16 autocast** on GPUs that support it (Ampere and later): same exponent range as fp32, so no `GradScaler`. **fp16** needs `torch.amp.GradScaler("cuda")` (scale -> backward -> `scaler.step(opt)` -> `scaler.update()`; unscale before clipping with `scaler.unscale_(opt)`). Old `torch.cuda.amp.autocast(...)` is deprecated: use `torch.autocast("cuda", ...)` / `torch.amp`.
- Keep the loss and softmax/normalization reductions in fp32 (autocast does this for listed ops); do not `.half()` the whole model for training.
- `torch.backends.cuda.matmul.allow_tf32` / `torch.set_float32_matmul_precision("high")` speeds fp32 matmuls on Ampere+ at small precision cost; leave default when you need bit-faithful fp32.
- **OOM triage** in order: lower batch size + gradient accumulation (divide loss by `accum_steps`, step every k batches, zero_grad after the step); activation checkpointing (`torch.utils.checkpoint`) for deep nets; bf16; free references (`del` tensors kept for logging, `.detach()` metrics, never accumulate `total_loss += loss` without `.item()`/`.detach()` = graph kept alive); `torch.cuda.max_memory_allocated()` per step to find the peak.
- **DataLoader**: `num_workers` > 0 (start at CPU cores / GPUs, measure), `pin_memory=True` with CUDA, `persistent_workers=True` for many short epochs, `prefetch_factor` (default 2) raised only if profiling shows input stalls. Low GPU utilization with a small model usually means the loader is the bottleneck: profile before buying GPUs.
- **torch.compile**: wrap after moving to device; first steps are slow (compilation) and every new input shape recompiles: pad/bucket sequence lengths or mark dynamic; graph breaks from Python side effects (prints, `.item()`, data-dependent control flow) cut the gain. Benchmark steady-state step time, not the first epoch. Leave it off while debugging correctness.
- `model.eval()` + `torch.inference_mode()` for inference (faster than `no_grad`, tensors cannot re-enter autograd).

## 4. Reproducibility (PyTorch 2.16 randomness notes)
- Seed `random`, `numpy`, `torch` (`torch.manual_seed` seeds all devices).
- DataLoader workers: pass `generator=torch.Generator().manual_seed(seed)` and a `worker_init_fn` that seeds `numpy` and `random` from `torch.initial_seed() % 2**32`; otherwise forked workers can repeat the same augmentation "random" numbers.
- `torch.backends.cudnn.benchmark = False` makes cuDNN pick algorithms deterministically (slower); `torch.use_deterministic_algorithms(True)` raises on ops with no deterministic implementation (some CUDA ops additionally need the `CUBLAS_WORKSPACE_CONFIG` environment variable the error message names).
- Even then, results differ across GPU models, driver/CUDA versions and batch sizes: compare metrics with a tolerance, record hardware with the run.

## 5. Checkpoints that actually resume
Save a dict, atomically (temp file + `os.replace`), every N steps and at epoch end:
```python
ckpt = {"model": model.state_dict(), "optimizer": opt.state_dict(), "scheduler": sched.state_dict(),
        "scaler": scaler.state_dict() if scaler else None, "epoch": epoch, "step": global_step,
        "rng": {"torch": torch.get_rng_state(), "cuda": torch.cuda.get_rng_state_all() if torch.cuda.is_available() else None,
                "numpy": np.random.get_state(), "python": random.getstate()},
        "config": cfg, "git_sha": sha}
torch.save(ckpt, tmp); os.replace(tmp, path)
```
- Model only (`state_dict`) is enough for inference; the optimizer state (Adam moments) is required to resume training without a loss spike.
- `torch.compile`d models: save `model._orig_mod.state_dict()` or strip the `_orig_mod.` prefix; DDP: save `model.module.state_dict()` from rank 0 only.
- Loading: `torch.load(path, map_location="cpu", weights_only=True)` (default since 2.6; in 2.16 legacy non-zipfile checkpoints from before 1.6 raise under it); a full-dict checkpoint with numpy RNG state needs `torch.serialization.add_safe_globals([...])` for the types it complains about, not `weights_only=False` on files you did not create.
- Share weights as `safetensors` (no code execution, memory-mappable); keep `.pt` dicts for your own resume.
- Keep the best-by-val checkpoint and the latest; delete older ones by policy (disk fills mid-run otherwise).

## 6. Fine-tuning pretrained models
- Freeze then unfreeze: train the new head first (higher LR), then unfreeze with a lower LR or discriminative LRs per layer group.
- Use the model's own preprocessing (tokenizer, image processor, normalization mean/std); a mismatch silently costs accuracy.
- Parameter-efficient (LoRA/adapters via PEFT) when the full model does not fit or many task variants are needed; merge adapters for serving if latency matters.
- Pin the hub revision (commit hash); refuse `trust_remote_code=True` without review (see MODULE Security).
- Small data: strong augmentation and early stopping on a real validation split beat more epochs.

## 7. Evaluation and export
- Evaluate on the full validation set every epoch (not a running average of train-batch losses); log the metric that drives the decision (MODULE rule 5), plus the baseline.
- Calibration matters when probabilities feed decisions: check a reliability curve; temperature-scale on validation.
- Export: `torch.export` / ONNX (`torch.onnx.export(..., dynamo=True)` in recent versions) for non-Python serving; compare exported vs eager outputs on a fixed batch with `torch.testing.assert_close` and a tolerance before shipping.
- **PyTorch 2.16 removed the TorchScript frontend**: `torch.jit.script`, `torch.jit.trace`, `torch.jit.save`/`load` now raise, and `torch.load` refuses TorchScript archives. Migrate: `torch.export.export(model, example_args)` + `torch.export.save` for a Python-free graph, AOTInductor for compiled C++ serving, ExecuTorch for mobile/edge, ONNX for non-PyTorch runtimes. Old `.pt` TorchScript artifacts must be re-exported from source weights with a pre-2.16 environment if the code is gone.
- 2.16 also: optimizers and LR schedulers raise `ValueError` for out-of-range hyperparameters (configs that silently "worked" now fail at construction), and `Optimizer.load_state_dict` warns that it will stop casting state to the parameter dtype (bf16 params with fp32 Adam moments: check after resume).
- Serving: same preprocessing artifact as training, `model.eval()`, batch requests, warm up (first call compiles/allocates).

## 8. Sandbox reality
No GPU in the cloud sandbox: run the loop on CPU with a tiny model/subset (2-20 batches) to prove shapes, loss decrease on one batch, checkpoint save/load round-trip and eval code; mark full training NOT_RUN(unavailable) with the exact command and expected hardware.

## Review checklist
- [ ] `model.train()` / `model.eval()` switched around validation; `inference_mode` for eval
- [ ] `zero_grad` once per step; scheduler stepped in the right place
- [ ] bf16 without scaler, or fp16 with `GradScaler` (unscale before clip)
- [ ] Loss inputs: raw logits, correct target dtype/shape
- [ ] Workers seeded via generator + worker_init_fn
- [ ] Checkpoint includes optimizer, scheduler, scaler, step, RNG; written atomically; loads with `weights_only=True`
- [ ] Device chosen at runtime; CPU smoke test passes
- [ ] Overfit-one-batch test exists for new architectures

## Sources
- PyTorch 2.16 reproducibility notes: https://docs.pytorch.org/docs/2.16/notes/randomness.html (BSD-3-Clause; facts and recipe adapted)
- PyTorch AMP package (2.16): https://docs.pytorch.org/docs/2.16/amp.html (BSD-3-Clause; facts)
- PyTorch 2.16.0 release notes (TorchScript removal, torch.load, optimizer changes): https://newreleases.io/project/pypi/torch/release/2.16.0 (facts)
- A. Karpathy, A Recipe for Training Neural Networks (2019): https://karpathy.github.io/2019/04/25/recipe/ (facts, own words)
