# Writing GPU kernels

> Read when: a profile shows one op or fusion dominating and `torch.compile` does not fix it; writing or reviewing Triton, CUDA C++ (`*.cu`), Numba CUDA or CuPy kernels; setting up CMake for CUDA; profiling with Nsight; submitting GPU jobs to Slurm; cuTile Python; Numba-CUDA-MLIR. Verified: 2026-12-21.

## Choose the tool
| Need | Tool |
|---|---|
| Fuse elementwise and reduction ops in PyTorch code | `torch.compile` (generates Triton for you) |
| Custom fused op (attention variant, fused norm, quantized matmul) from Python | Triton 3.9 (most mature, AMD too) |
| Tile-level kernels from Python on NVIDIA only | cuTile Python (`pip install "cuda-tile[tileiras]"`, 1.9.0, Apache-2.0): `@ct.kernel`, `ct.load`/`ct.store` tiles, `ct.launch`; compiles to Tile IR; needs driver r580+ and CUDA 13.1+; the `tileiras` 13.2 compiler targets Blackwell and Ampere/Ada (Hopper announced, not yet). Young: keep a Triton or eager reference |
| Full control: warp-level primitives, shared-memory layouts, a C++ library | CUDA C++ with CCCL (Thrust, CUB, libcu++) |
| Quick NumPy-style loop on GPU in Python | Numba-CUDA-MLIR (`pip install "numba-cuda-mlir[cu13]"`, `from numba_cuda_mlir import cuda`), or CuPy `ElementwiseKernel`/`RawKernel` |
| Linear algebra, FFT, sparse | Libraries first: cuBLAS, cuFFT, cuSPARSE (through PyTorch/CuPy), never hand-written |

Write a kernel only after a profile, and keep the reference implementation beside it.

## Mental model
- A kernel runs as a grid of blocks; each block has threads; threads execute in warps of 32 (64-wide wavefronts on many AMD GPUs).
- Global memory is large and slow; shared memory is small, per block and fast; registers are per thread. Most kernels are limited by memory bandwidth, not arithmetic.
- Coalescing: neighbouring threads should read neighbouring addresses, so one warp's loads become few wide transactions. Strided or random access wastes bandwidth.
- Divergence: threads of one warp taking different branches run both paths.
- Occupancy: registers and shared memory per block limit how many warps are resident; more is not always faster, but very low occupancy cannot hide memory latency.
- Arithmetic intensity (FLOPs per byte moved) decides compute-bound vs memory-bound; fusing ops raises it by reusing data while it is in registers or shared memory.

## Triton template (3.9)
```python
import torch, triton, triton.language as tl

@triton.jit
def scale_add_kernel(x_ptr, y_ptr, out_ptr, alpha, n, BLOCK: tl.constexpr):
    pid = tl.program_id(axis=0)
    offs = pid * BLOCK + tl.arange(0, BLOCK)
    mask = offs < n                                  # guards the tail block
    x = tl.load(x_ptr + offs, mask=mask)
    y = tl.load(y_ptr + offs, mask=mask)
    tl.store(out_ptr + offs, alpha * x + y, mask=mask)

def scale_add(x, y, alpha):
    assert x.is_cuda and x.shape == y.shape and x.is_contiguous() and y.is_contiguous()
    out = torch.empty_like(x)
    n = x.numel()
    grid = lambda meta: (triton.cdiv(n, meta["BLOCK"]),)
    scale_add_kernel[grid](x, y, out, alpha, n, BLOCK=1024)
    return out
```
- Every load and store that can go past the end carries a mask; test sizes that are not multiples of `BLOCK`.
- `@triton.autotune(configs=[...], key=["n"])` searches block sizes and warps; cache keys should be the dims that change performance.
- Reductions: load a row into a block (`BLOCK >= row length` or loop over chunks), reduce with `tl.max`/`tl.sum` in fp32 even for bf16 inputs.
- Triton 3.9 removed block pointers (`tl.make_block_ptr`, `tl.advance`, `boundary_check`), requires Python 3.11+ and dropped RDNA1/RDNA2 (gfx10) GPUs (verified 2026-12); port to tensor descriptors (`tl.make_tensor_descriptor` or host-side `TensorDescriptor`), and stay on Triton 3.8 for gfx10.
- Register the kernel as a custom op (`torch.library.triton_op` or `torch.library.custom_op`) so `torch.compile` and autograd treat it properly; write the backward or a reference for gradcheck.

## CUDA C++ essentials
```cpp
#include <cuda_runtime.h>
#include <cstdio>
#include <cstdlib>

#define CUDA_CHECK(call) do { cudaError_t e = (call); if (e != cudaSuccess) { \
  std::fprintf(stderr, "%s:%d %s\n", __FILE__, __LINE__, cudaGetErrorString(e)); std::exit(1); } } while (0)

__global__ void saxpy(int n, float a, const float* __restrict__ x, float* __restrict__ y) {
  for (int i = blockIdx.x * blockDim.x + threadIdx.x; i < n; i += blockDim.x * gridDim.x)
    y[i] = a * x[i] + y[i];                          // grid-stride loop handles any n
}

void run(int n, float a, const float* dx, float* dy, cudaStream_t s) {
  int threads = 256, blocks = (n + threads - 1) / threads;
  saxpy<<<blocks, threads, 0, s>>>(n, a, dx, dy);
  CUDA_CHECK(cudaGetLastError());                   // launch errors
  CUDA_CHECK(cudaStreamSynchronize(s));             // execution errors (in tests/debug)
}
```
- Check every API call and every launch; execution errors appear only at the next synchronizing call.
- Shared memory tiles for reuse (matrix transpose, stencils); pad tiles by one element to avoid bank conflicts.
- Use streams to overlap copies (from pinned host memory) with kernels; the default stream serialises.
- Prefer CUB block/warp primitives (`cub::BlockReduce`, `cub::DeviceScan`) to hand-written reductions and scans.
- Debug: `compute-sanitizer --tool memcheck ./app` for out-of-bounds and races (`--tool racecheck`); build with `-lineinfo` for source lines in profiles.

### CUDA 13 changes to know (verified 2026-12)
- No offline compilation for compute capability below 7.5; old GPUs stay on CUDA 12.9.
- C++17 is required for host code compiled with nvcc.
- CCCL headers moved under `include/cccl`; use the CMake CCCL target or add that include path.
- Vector types such as `double4`, `long4` are deprecated in favour of explicitly aligned `double4_16a` / `double4_32a` variants.
- Fatbins are compressed with Zstd by default (smaller binaries; old tooling that parses fatbins may need updating).
- CUDA 13.5 is current, with Nsight Compute 2026.4 and CCCL 3.5.

### CMake
```cmake
cmake_minimum_required(VERSION 3.28)
project(kernels LANGUAGES CXX CUDA)
set(CMAKE_CUDA_STANDARD 17)
set(CMAKE_CUDA_ARCHITECTURES 80 86 89 90)   # list your targets; "native" only for local builds
add_library(kernels STATIC saxpy.cu)
target_compile_options(kernels PRIVATE $<$<COMPILE_LANGUAGE:CUDA>:-lineinfo>)
```
- Build for every architecture you deploy to, or include PTX for the newest so the driver can JIT for future GPUs.
- PyTorch C++/CUDA extensions: `torch.utils.cpp_extension` (`load` for development, `CUDAExtension` in a build) and match the CUDA major version of the installed PyTorch.

## Numba and CuPy
```python
from numba_cuda_mlir import cuda   # new code; legacy: `from numba import cuda` via numba-cuda

@cuda.jit
def saxpy(a, x, y):
    i = cuda.grid(1)
    if i < x.size:
        y[i] = a * x[i] + y[i]

threads = 256
saxpy[(x.size + threads - 1) // threads, threads](2.0, d_x, d_y)
```
- Status (PyPI READMEs, 2026-12-21): Numba's built-in CUDA target is deprecated; `numba-cuda` 0.30 is in maintenance mode (security and critical fixes through the CUDA 13 lifetime); NVIDIA directs new work to Numba-CUDA-MLIR 0.7, which keeps the `@cuda.jit` kernel API (changing the import is usually enough; extension APIs need porting because codegen moved from LLVM IR to MLIR). Pin the version: 0.x APIs move.
- After every launch check `cuda.synchronize()` in tests; in CUDA C++ check `cudaGetLastError()` right after the launch (configuration errors) and the next synchronizing call (execution errors).
- Keep arrays on the device (`cuda.to_device`) across calls; copying per call erases the gain.
- CuPy mirrors NumPy on GPU; `cupy.asnumpy` copies back. Interop with PyTorch through DLPack (`torch.from_dlpack`) without copies.

## Profiling workflow
1. Timeline: `nsys profile -o run --trace=cuda,nvtx,osrt python train.py`; look for gaps between kernels (CPU-bound, syncs), long memcpys, tiny kernels.
2. Mark regions with NVTX (`torch.cuda.nvtx.range_push/pop`) so the timeline shows your steps.
3. One kernel in depth: `ncu --set full -k regex:scale_add -c 5 python bench.py`; read memory throughput vs peak, achieved occupancy, warp stall reasons.
4. Change one thing, re-measure with the timing harness from `MODULE.md`, keep the numbers in the PR.
Profiling needs a real GPU and often admin rights for counters; in this sandbox it is `NOT_RUN(unavailable)`.

## Slurm job script
```bash
#!/bin/bash
#SBATCH --job-name=train
#SBATCH --nodes=1
#SBATCH --gpus-per-node=4
#SBATCH --cpus-per-task=32
#SBATCH --mem=0
#SBATCH --time=12:00:00
#SBATCH --output=logs/%x-%j.out
set -euo pipefail
module load cuda 2>/dev/null || true      # site specific
srun torchrun --nproc-per-node=4 train.py --config cfg.yaml
```
- Request what you use; jobs that ask for more wait longer and block others.
- Checkpoint regularly and handle the time limit (`#SBATCH --signal=USR1@300` lets the job save before it is killed).
- Test on one GPU with `--time=00:20:00` before a long multi-node run.
- Slurm 26.05 is the current release line (verified 2026-12); site configs differ, so read the cluster's own docs for partitions and GPU names.

## Sources
- cuTile Python (cuda-tile 1.9.0 README) - https://pypi.org/project/cuda-tile/
- Numba-CUDA maintenance notice and Numba-CUDA-MLIR 0.7.0 README - https://pypi.org/project/numba-cuda/, https://pypi.org/project/numba-cuda-mlir/
- https://github.com/triton-lang/triton/releases/tag/v3.9.0
- https://developer.nvidia.com/blog/nvidia-cuda-13-5-brings-nvidia-vera-rubin-ga-support
- https://docs.pytorch.org/docs/2.16/notes/cuda.html
- https://docs.jax.dev/en/latest/installation.html
- https://pytorch.org/blog/pytorch-2-16-release-blog/
