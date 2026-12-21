# PyTorch on GPUs

> Read when: installing or upgrading PyTorch for a GPU, fighting CUDA OOM or slow training, setting precision (TF32, bf16, fp16), making runs reproducible, using `torch.compile`, or scaling to several GPUs; also the JAX equivalents; TorchScript removal. Verified: 2026-12-21.

## Install matrix (verified 2026-12)
| Stack | What to know |
|---|---|
| PyTorch 2.16 (2026-12-17) | Default Linux wheels built with CUDA 13.2; CUDA 13.4 and 13.5 builds also published; ROCm 10.1/10.2 wheels; MPS on Apple silicon |
| Removed or going | 2.16 removed the TorchScript frontend (`torch.jit.script/trace/save/load` raise; `torch.load` refuses TorchScript archives), the legacy NCCL backend (`"nccl-legacy"`) and NNPACK; MAGMA no longer used for `lu_factor(pivot=False)`/`ldl_factor` and removed from CUDA builds in 2.17 (`torch.cuda.has_magma` becomes False); `torch.distributed.rpc` deprecated |
| Export without Python | `torch.export.export` + `torch.export.save`, AOTInductor (2.16 adds CUDA-graph support via `run_with_lazy_cuda_graphs`), `torch.compiler.precompile` for compile-once serving, ExecuTorch for edge |
| CUDA 13 driver | R580 or newer on Linux |
| Old GPUs (compute capability < 7.5: Maxwell, Pascal, Volta) | CUDA 13 cannot build for them; use CUDA 12.x builds and driver R580 branch |
| JAX 0.12.2 (2026-12-21; 0.12.1 on 2026-11-18) | `pip install -U "jax[cuda13]"` (driver 580+, SM 7.5+) or `"jax[cuda12]"` (driver 525+); ROCm on Linux x86_64 via `jax[rocm7-local]`; no supported Mac GPU path |

- Take the install command from the pytorch.org selector for the exact CUDA build; plain `pip install torch` gives the default build for the platform.
- In a CPU-only container (this sandbox) install the CPU build to avoid gigabytes of CUDA libraries.
- Check after install: `torch.cuda.is_available()`, `torch.version.cuda`, `torch.cuda.get_device_capability()`.

## Memory
- PyTorch caches freed blocks. `nvidia-smi` shows reserved memory, not what tensors use; read `torch.cuda.memory_allocated()`, `memory_reserved()`, `max_memory_allocated()`, or `torch.cuda.memory_summary()`.
- Configure the allocator with `PYTORCH_ALLOC_CONF` (the old `PYTORCH_CUDA_ALLOC_CONF` is still read for compatibility). `expandable_segments:True` reduces fragmentation when shapes vary (variable sequence lengths).
- `torch.cuda.empty_cache()` releases only unused cached blocks; it never frees tensors that are still referenced and is rarely the fix.
- Memory snapshots: `torch.cuda.memory._record_memory_history()` then `_dump_snapshot("snap.pickle")`, viewed in the PyTorch memory viz page, show which allocation stack holds memory.
- Training memory roughly: weights + gradients + optimizer state (Adam: two extra fp32 copies) + activations. For a 1B-parameter model in fp32 with Adam that is already about 16 GB before activations.
- Reduce: bf16 autocast, activation checkpointing (`torch.utils.checkpoint`), smaller micro-batch with gradient accumulation, 8-bit optimizers, FSDP sharding.
- Eval and inference under `torch.inference_mode()` so no autograd graph is kept.

## Precision settings (PyTorch 2.9+ API, verified in 2.16 docs)
```python
torch.backends.cuda.matmul.fp32_precision = "tf32"   # "ieee" = exact fp32 (the default for matmul)
torch.backends.cudnn.fp32_precision = "tf32"         # cuDNN convolutions default to tf32
```
- The older `allow_tf32` flags still work but are slated for deprecation; do not mix old and new settings in one program.
- TF32 keeps fp32 range with a 10-bit mantissa: fine for most training, wrong for code that needs fp32 accuracy (solvers, scientific code, tests against fp64 references).
- bf16 autocast for training on Ampere and newer; keep reductions, norms and losses in fp32 (autocast does this for listed ops).
- fp16 needs `torch.amp.GradScaler("cuda")` because small gradients underflow.
- Low-precision inference (fp8, int8, int4) goes through dedicated libraries or the serving engine; measure quality on your own eval set after quantizing.

## Determinism and seeds
```python
import random, numpy as np, torch
def seed_all(seed):
    random.seed(seed); np.random.seed(seed); torch.manual_seed(seed)  # also seeds CUDA

torch.use_deterministic_algorithms(True)          # raise on non-deterministic ops
torch.backends.cudnn.benchmark = False            # fixed algorithm choice

def seed_worker(worker_id):
    s = torch.initial_seed() % 2**32
    np.random.seed(s); random.seed(s)

g = torch.Generator(); g.manual_seed(0)
loader = DataLoader(ds, batch_size=64, shuffle=True, num_workers=4,
                    worker_init_fn=seed_worker, generator=g)
```
- Some ops raise under deterministic mode; the error says which and, for cuBLAS, which workspace environment variable to set. `warn_only=True` only warns, and fused attention kernels then still run non-deterministically.
- PyTorch promises no reproducibility across releases, platforms, or CPU vs GPU. Tests compare with tolerances; only same-machine regression runs may expect identical results.

## Speed
1. Feed the GPU: `DataLoader(num_workers>0, pin_memory=True, persistent_workers=True)`, `.to(device, non_blocking=True)`; watch GPU utilisation in `nvidia-smi dmon`.
2. Remove syncs: no `.item()`, `.tolist()`, `print` of tensors or data-dependent Python `if` per step; log every N steps.
3. `torch.compile(model)`: fuses elementwise ops and reduces Python overhead. First call compiles (slow); recompiles on new shapes, so mark dynamic dims or pad to buckets. Check graph breaks with `TORCH_LOGS="graph_breaks"`.
4. `mode="reduce-overhead"` uses CUDA graphs for small-batch inference; `mode="max-autotune"` tries more kernel configs at longer compile time.
5. Attention: `torch.nn.functional.scaled_dot_product_attention` picks fused Flash/efficient/cuDNN kernels when dtypes and shapes allow.
6. Convolutions: `model.to(memory_format=torch.channels_last)` with bf16/fp16.
7. Profile before tuning:
```python
from torch.profiler import profile, ProfilerActivity
with profile(activities=[ProfilerActivity.CPU, ProfilerActivity.CUDA], record_shapes=True) as prof:
    train_step()
print(prof.key_averages().table(sort_by="cuda_time_total", row_limit=15))
prof.export_chrome_trace("trace.json")
```

## Several GPUs
| Situation | Use |
|---|---|
| Model fits one GPU, want throughput | DDP via `torchrun --nproc-per-node=N train.py` |
| Model or optimizer state does not fit | FSDP2 (`fully_shard`) sharding params, grads, optimizer state |
| Inference of a large LLM | A serving engine with tensor parallelism (vLLM, SGLang) rather than hand-written sharding |
| Several nodes | `torchrun --nnodes` with a rendezvous endpoint, or `srun` under Slurm |

- Every rank runs the same code; only rank 0 logs and saves; `DistributedSampler` with `set_epoch(epoch)` each epoch.
- Save sharded checkpoints with `torch.distributed.checkpoint` for FSDP; test resume before a long run.
- Hangs: set `NCCL_DEBUG=INFO`, check all ranks reach the same collective, and that `NCCL_SOCKET_IFNAME` points at the right interface.
- Gradient accumulation with DDP: wrap non-final micro-steps in `model.no_sync()`.

## Apple MPS and AMD ROCm
- MPS (`device="mps"`): good for development; some ops fall back to CPU (`PYTORCH_ENABLE_MPS_FALLBACK=1`); 2.16 moved attention to Metal kernels and added deterministic ops. No fp64 on MPS.
- ROCm builds use the same `torch.cuda` API names; check the GPU architecture is on the ROCm support list before buying or deploying.

## JAX in one screen
- Pure functions + `jax.jit` for compilation, `jax.grad` for derivatives, `jax.vmap` for batching; randomness through explicit keys (`jax.random.key`, `split`).
- First call per input shape compiles; keep shapes static or bucketed. Python side effects inside `jit` run only at trace time.
- `jax.block_until_ready(x)` before stopping a timer, for the same async reason as CUDA.
- Default dtype is float32; enable float64 with `jax.config.update("jax_enable_x64", True)` when the math needs it.
- Memory: JAX preallocates most GPU memory by default; set `XLA_PYTHON_CLIENT_PREALLOCATE=false` when sharing the GPU.

## Sources
- https://pytorch.org/blog/pytorch-2-16-release-blog/
- https://docs.pytorch.org/docs/2.16/notes/cuda.html
- https://docs.pytorch.org/docs/2.16/notes/randomness.html
- https://docs.jax.dev/en/latest/installation.html
- PyTorch 2.16.0 release notes (backwards-incompatible changes, deprecations): https://newreleases.io/project/pypi/torch/release/2.16.0
