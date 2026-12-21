# Numerical and GPU computing

> Load when: array math and GPU work: NumPy vectorization, floating-point precision bugs, `torch.cuda`, mixed precision, CUDA OOM, `*.cu`/`*.cuh`, CMake with CUDA, Triton kernels, `torch.compile`, JAX `jit`/`vmap`, Numba, CuPy, multi-GPU (DDP/FSDP, NCCL), Slurm `sbatch` scripts, Nsight profiles, ROCm/MPS, VRAM sizing for local model inference. Skip when: dataframe pipelines, model selection, MLOps (`../data-ml/MODULE.md`); calling hosted LLM APIs, RAG (`../ai-llm-apps/MODULE.md`); general CPU profiling of app code (`../performance/MODULE.md`); shaders and rendering (`../graphics-media/MODULE.md`). Pairs with: `../data-ml/MODULE.md`, `../performance/MODULE.md`, `../systems-programming/MODULE.md`, `../ai-llm-apps/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Hardware: `nvidia-smi` (driver version, GPU model, memory, other processes), `nvidia-smi --query-gpu=compute_cap --format=csv`, `rocm-smi` for AMD, Apple: MPS. Sandbox: no GPU, so GPU steps are `NOT_RUN(unavailable)`; test logic on CPU with small shapes.
2. Software stack as one set: `python -c "import torch; print(torch.__version__, torch.version.cuda, torch.cuda.is_available())"`, `nvcc --version`, `jax.print_environment_info()`. Wheels bundle their own CUDA runtime; the driver must be new enough for it.
3. The math: shapes, dtypes, value ranges, required accuracy (relative error? bitwise equality? matching a reference?).
4. Where time goes: a profile or at least synchronized timings of the hot path, not a guess.
5. Memory: model/array sizes, batch, sequence length, peak `torch.cuda.max_memory_allocated()`.
6. Scale: one GPU, several in one box, or a cluster with Slurm; interconnect (PCIe vs NVLink).

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| CPU arrays | NumPy 2.5.5 (Python 3.12+; PyPI 2026-12-21) | Numba 0.68.1 for loops that cannot vectorize |
| GPU tensors and training | PyTorch 2.16 (2026-12-17; default wheels CUDA 13.2, also 13.4/13.5; ROCm wheels; verified 2026-12) | JAX 0.12.2 (2026-12-21; Shardy only since 0.12.1) for `jit`/`vmap`/`grad` code and TPUs |
| Faster model code | `torch.compile` first | Triton 3.9 kernel when one fused op dominates; cuTile Python (`cuda-tile` 1.9, Tile IR) on Ampere/Ada/Blackwell; CUDA C++ last |
| CUDA toolkit | 13.x (13.5 current; verified 2026-12), driver R580+ | CUDA 12.9 for Maxwell/Pascal/Volta (compute capability below 7.5), which 13.x no longer compiles for |
| Numba-style CUDA kernels in Python | `numba-cuda-mlir` 0.7 (`from numba_cuda_mlir import cuda`) for new code | `numba-cuda` is in maintenance mode (security/critical fixes through CUDA 13); built-in `numba.cuda` deprecated |
| Training precision | bf16 autocast (Ampere and newer), fp32 weights and optimizer state | fp16 + `GradScaler` on older GPUs; fp32 for small or sensitive models |
| fp32 matmul on tensor cores | Off (exact fp32) unless chosen: `torch.backends.cuda.matmul.fp32_precision = "tf32"` | Turn on for training where 10-bit mantissa inputs are acceptable |
| Profiling | `torch.profiler`, then Nsight Systems (timeline), then Nsight Compute (one kernel) | `py-spy` for Python-side stalls |
| Multi-GPU | DDP for models that fit one GPU; FSDP2 when they do not | Single GPU with gradient accumulation before adding complexity |
| Cluster | Slurm (26.05 line; verified 2026-12) with `srun`/`torchrun` | Kubernetes with GPU operator where the org already runs it |
| Local LLM inference | llama.cpp GGUF Q4_K_M or Q5_K_M; vLLM for batched serving | Q8_0 when quality matters and memory allows |

## Rules
1. Time GPU code only after `torch.cuda.synchronize()` or with CUDA events, after warm-up iterations, reporting median over many runs, because kernel launches are asynchronous and the first runs include compilation and caching.
2. Never claim a speedup without before and after numbers from the same machine, shapes and dtype.
3. Every custom kernel has a test against a plain reference (NumPy or eager PyTorch in fp64 where possible) on random data plus edge shapes: size 0, 1, non-multiples of the block size, large.
4. Compare floats with tolerances chosen per dtype (`torch.testing.assert_close`, `np.testing.assert_allclose`), never `==`, because rounding differs across devices and kernels.
5. Write device-agnostic code (`device` parameter, no hard-coded `.cuda()`), so tests run on CPU in CI and in this sandbox.
6. Keep data on the device: no `.item()`, `.cpu()`, `print(tensor)` or Python branching on tensor values inside hot loops, because each forces a sync.
7. Budget memory before running: weights + gradients + optimizer state + activations (training) or weights + KV cache + workspace (inference).
8. Pin driver, toolkit and framework wheel as a set and record them; do not mix a system CUDA with a pip CUDA without knowing which is loaded.
9. Use numerically stable formulas: `logsumexp`, max-subtracted softmax, Welford variance, pairwise or compensated sums; see `floating-point.md`.
10. Reproducibility is per platform and release: seed everything, use deterministic modes in tests, and do not promise bitwise equality across GPUs, CPU vs GPU, or versions.
11. Load model weights from `safetensors`; never unpickle untrusted checkpoints.

Expert moves:
- Classify the op before optimising: arithmetic intensity vs the GPU's FLOP/byte ratio says memory-bound (fuse, cut bytes) or compute-bound (tensor-core dtype, dims multiple of 16).
- Budget memory on paper first: Adam training is ~16 bytes/parameter (bf16 params+grads, fp32 master, m, v) before activations; inference is weights + KV cache.
- Climb a precision ladder: fp64/fp32 reference -> bf16 -> fp8 -> fp4, each step A/B'd within a loss band; norms, softmax, loss, master weights stay fp32 (`low-precision-formats.md`).
- Zero recompiles after warm-up: `TORCH_LOGS=recompiles` or `JAX_LOG_COMPILES=1`, bucket variable shapes (`jax-xla.md`).
- No host sync in the step: metrics accumulate on device, log every N steps.
- Scale out last: one GPU + gradient accumulation -> DDP -> FSDP2/tensor parallel, and confirm comm/compute overlap in Nsight before adding GPUs.
- Never "fix" a hang with `NCCL_IB_DISABLE=1`/`NCCL_P2P_DISABLE=1`: it trades the hang for a silent bandwidth collapse; find the cause with `NCCL_DEBUG=INFO` and prove bus bandwidth with nccl-tests.

## Patterns
**GPU timing harness**
```python
import torch, statistics

def bench(fn, *args, warmup=10, iters=50):
    for _ in range(warmup):
        fn(*args)
    torch.cuda.synchronize()
    times = []
    for _ in range(iters):
        start, end = torch.cuda.Event(enable_timing=True), torch.cuda.Event(enable_timing=True)
        start.record(); fn(*args); end.record()
        torch.cuda.synchronize()
        times.append(start.elapsed_time(end))  # milliseconds
    return statistics.median(times)
```
`torch.utils.benchmark.Timer` does the same with statistics built in.

**Reference test for a kernel**
```python
@pytest.mark.parametrize("n", [0, 1, 127, 128, 129, 1_000_003])
def test_fused_matches_reference(n, device):
    x = torch.randn(n, device=device, dtype=torch.float32)
    expected = reference(x.double()).float()
    torch.testing.assert_close(fused(x), expected, rtol=1e-5, atol=1e-6)
```

**VRAM estimate for transformer inference**
- Weights: parameters x bytes per parameter (bf16 = 2, Q8 about 1.06, Q4_K_M about 0.6).
- KV cache per token = 2 x layers x KV heads x head_dim x bytes. Qwen3-8B (36 layers, 8 KV heads, head_dim 128, fp16): 2 x 36 x 8 x 128 x 2 = 147,456 bytes = 144 KiB per token; a 32k context is about 4.8 GB per sequence.
- Add 10-20% for activations, CUDA context and fragmentation.
- Qwen3-8B in practice (published GGUF files, 2026-12): bf16 16.4 GB, Q8_0 8.7 GB, Q5_K_M 5.9 GB, Q4_K_M 5.0 GB. So Q4_K_M with 8k context fits an 8 GB GPU; bf16 with 32k context needs about 22 GB.
- 70B class models at Q4_K_M are about 42.5 GB of weights: two 24 GB GPUs or CPU offload.

**Mixed precision training step**
```python
with torch.autocast(device_type="cuda", dtype=torch.bfloat16):
    loss = model(batch).loss
loss.backward()
optimizer.step(); optimizer.zero_grad(set_to_none=True)
```
fp16 needs `torch.amp.GradScaler("cuda")` around backward and step; bf16 does not.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Benchmark shows impossibly fast GPU time | Timing without synchronization | CUDA events or `synchronize()`; warm-up; median |
| `CUDA out of memory` with plenty "reserved" | Fragmentation in the caching allocator | `PYTORCH_ALLOC_CONF=expandable_segments:True` (old name `PYTORCH_CUDA_ALLOC_CONF` still read); smaller batch; checkpointing |
| Memory not released after `del` + `empty_cache()` | Live references (lists, closures, autograd graph) | Drop references; `no_grad()` for eval; `empty_cache` frees only unused cached blocks |
| `no kernel image is available for execution on the device` | Binary not built for this compute capability (CUDA 13 dropped below 7.5) | Build for the right `-arch`, or use CUDA 12.9 builds for old GPUs |
| `torch.cuda.is_available()` is False | CPU wheel installed, driver too old for the wheel's CUDA, no GPU in container | Install the matching wheel; driver R580+ for CUDA 13; `--gpus all` / device plugin |
| CUDA error points at an unrelated line | Errors surface asynchronously at the next sync | Rerun with `CUDA_LAUNCH_BLOCKING=1` to find the real kernel |
| Results differ run to run on the same GPU | Atomics or non-deterministic algorithms, `cudnn.benchmark=True` | `torch.use_deterministic_algorithms(True)` in tests, `cudnn.benchmark=False`; follow the error message's cuBLAS workspace hint |
| Loss becomes NaN in fp16 | Overflow above 65504 or underflow in gradients | bf16, or `GradScaler`; keep softmax/norm in fp32 |
| Sum of many float32 values drifts | Accumulation error | Pairwise (`np.sum` does this), float64 accumulator, Kahan |
| Training slower on GPU than CPU | Tiny tensors, Python loop, host sync per step, data loader starved | Batch work, `torch.compile`, `pin_memory=True`, more `num_workers` |
| NumPy int math wraps silently | Fixed-width integer overflow (`int32` image or count arrays) | Upcast before arithmetic; check ranges |
| `AttributeError: np.float_` / `copy=False` ValueError | NumPy 2 removals and stricter `copy` semantics | `np.float64`; `np.asarray` where a copy is acceptable |
| Numbers shift slightly after NumPy 2, no error | NEP 50: `np.float32(3) + 3.0` stays float32 | explicit dtypes; `np._set_promotion_state("weak_and_warn")` in tests |
| Sparse math wrong after switching to `csr_array` | `*` is elementwise on sparse arrays (matrix product on `csr_matrix`) | `@` for products everywhere |
| Triton kernel fails after upgrading to 3.9 | Block pointers removed; Python 3.10 dropped | Port to tensor descriptors; Python 3.11+ |
| Numba CUDA deprecation warnings | Built-in target deprecated; `numba-cuda` now maintenance-only | `numba-cuda-mlir` (`from numba_cuda_mlir import cuda`) |
| `torch.jit.script/trace` raise after upgrade | TorchScript frontend removed in PyTorch 2.16 | `torch.export` + AOTInductor, ONNX, ExecuTorch |
| Multi-GPU job "works" but scales badly | `NCCL_IB_DISABLE`/`NCCL_P2P_DISABLE` left from a workaround | remove; `NCCL_DEBUG=INFO`; nccl-tests bus bandwidth |
| JAX step slow, GPU idle, CPU busy | Recompiling every call (shapes, static args, pytree changes) | `JAX_LOG_COMPILES=1`; bucket shapes (`jax-xla.md`) |
| Multi-GPU job hangs at start | NCCL cannot find peers: firewall, wrong interface, mismatched ranks | `NCCL_DEBUG=INFO`, `NCCL_SOCKET_IFNAME`, same world size everywhere |

## Security
- `safetensors` for weights; `torch.load` only on files you created, with `weights_only=True`.
- Install frameworks from the official index (pytorch.org selector, PyPI, NVIDIA/AMD indexes), never from random wheel links.
- Inference endpoints cap input shape, batch and context length, because one large request can exhaust GPU memory for everyone.
- Shared GPU servers: separate users and containers; do not run untrusted CUDA code or models with `trust_remote_code` without review.

## Performance
- Know the bound: compare achieved FLOP/s and bytes/s with the GPU's peaks (roofline). Elementwise ops are memory-bound: fuse them. Matmuls are compute-bound: use tensor-core dtypes and dims that are multiples of 8 (16 for int8).
- Batch work to saturate the GPU; many small kernels lose to launch overhead (CUDA graphs or `torch.compile(mode="reduce-overhead")`).
- Move data once, overlap copies with compute (`non_blocking=True` with pinned memory), keep layout contiguous or `channels_last` for convolutions.
- Profile in order: `torch.profiler` table, Nsight Systems timeline for gaps and syncs, Nsight Compute for one kernel's occupancy and memory throughput.
- On CPU: vectorize with NumPy, avoid temporaries with `out=`, use `float32` when accuracy allows, check BLAS threads (`threadpoolctl`).

## Verify
| Check | Command | Verdict |
|---|---|---|
| Correctness on CPU | `pytest -q` with reference and tolerance tests, device fixture = cpu | PASS/FAIL |
| Correctness on GPU | same tests with device = cuda on a GPU machine | PASS/FAIL or NOT_RUN(unavailable) |
| Speed | harness above: median ms before vs after, same shapes, plus profile excerpt | number or NOT_RUN |
| Memory | `torch.cuda.max_memory_allocated()` at peak vs budget | PASS/FAIL |
| Determinism (tests) | run twice with seeds and deterministic mode, `assert_close` | PASS/FAIL |
| Code gate + probes | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs" .`; `kit/probe.mjs . --domain numerical-gpu` | PASS/FAIL |

## Review checklist
- [ ] Timings synchronized, warmed up, median reported, before and after on the same setup.
- [ ] Custom kernels tested against a reference on edge shapes with dtype-aware tolerances.
- [ ] Code runs on CPU for tests; GPU-only paths marked and reported as NOT_RUN where no GPU.
- [ ] No host syncs in hot loops.
- [ ] dtype and accumulation precision explicit; stable formulas used.
- [ ] Memory budget written down; fits with margin.
- [ ] Driver, CUDA, framework versions recorded together.
- [ ] Weights loaded via safetensors; input sizes capped on services.

## Go deeper
- `pytorch-gpu.md`: PyTorch 2.16 on GPUs: install matrix, allocator, TF32 and precision settings, determinism, `torch.compile`, DDP/FSDP, data loading, JAX equivalents.
- `cuda-kernels.md`: writing kernels: Triton 3.9 template, cuTile Python, Numba-CUDA-MLIR, CUDA C++ 13.x basics (indexing, memory hierarchy, coalescing, CMake), Nsight, Slurm.
- `floating-point.md`: IEEE 754 formats and ranges, tolerances per dtype, catastrophic cancellation, stable sums, softmax and variance, integer overflow, decimal for money.
- `jax-xla.md`: open for JAX: tracing rules, recompiles, explicit/auto/manual sharding (`make_mesh`, `shard_map`), pmap migration, PRNG keys, x64 and matmul precision, donation/remat, 0.12 breaking changes.
- `low-precision-formats.md`: open for FP8/MXFP8/NVFP4: formats and scales, torchao float8 recipes, NVFP4 training recipe, what stays BF16, scale bugs.
- `numpy-scipy-linalg.md`: open for CPU numerics: NumPy 2 promotion (NEP 50) and removed names, views vs copies and broadcast memory, solve/lstsq/Cholesky/eigh decision table, conditioning, sparse arrays vs matrices (`*` semantics), BLAS oversubscription, `default_rng`.
- Siblings: `../data-ml/MODULE.md`, `../llm-finetuning/MODULE.md` (LoRA/QLoRA), `../local-llm-inference/MODULE.md` (serving, GGUF quants), `../performance/profilers.md`.

## Sources
- https://pytorch.org/blog/pytorch-2-16-release-blog/
- https://docs.pytorch.org/docs/2.16/notes/cuda.html
- https://docs.pytorch.org/docs/2.16/notes/randomness.html
- https://docs.jax.dev/en/latest/installation.html
- https://developer.nvidia.com/blog/nvidia-cuda-13-5-brings-nvidia-vera-rubin-ga-support
- https://huggingface.co/Qwen/Qwen3-8B
- https://docs.jax.dev/en/latest/changelog.html
- https://docs.pytorch.org/ao/main/workflows/training.html
