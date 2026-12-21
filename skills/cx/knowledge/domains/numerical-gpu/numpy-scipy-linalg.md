# NumPy 2 and SciPy: arrays, linear algebra and sparse in practice

> Read when: writing or reviewing NumPy/SciPy code that is slow, uses too much memory, gives slightly wrong answers or warnings; solving linear systems, least squares, eigenproblems; using `scipy.sparse`; upgrading to NumPy 2 (promotion, removed aliases) or to sparse arrays; thread oversubscription with BLAS; random number generation. Verified: 2026-12-19 (NumPy 2.5, SciPy 1.18).

## 1. NumPy 2 changes that silently alter results
- NEP 50 promotion: Python scalars are "weak". `np.float32(3) + 3.0` is now float32 (was float64), and `np.array([3], np.float32) + np.float64(3)` is now float64. Code that relied on a scalar silently upgrading precision loses digits; integer ops with out-of-range Python ints now raise `OverflowError` instead of wrapping. Find spots in tests with `np._set_promotion_state("weak_and_warn")` plus `warnings.simplefilter("error")`.
- Removed names (ImportError/AttributeError at runtime): `np.float_` -> `np.float64`, `np.NaN` -> `np.nan`, `np.Inf`/`np.infty`/`np.PINF` -> `np.inf`, `np.NINF` -> `-np.inf`, `np.unicode_` -> `np.str_`, `np.string_` -> `np.bytes_`, `np.cfloat` -> `np.complex128`, `np.product`/`np.cumproduct` -> `np.prod`/`np.cumprod`, `np.alltrue`/`np.sometrue` -> `np.all`/`np.any`, `np.round_` -> `np.round`. Deprecated: `np.in1d` -> `np.isin`, `np.trapz` -> `np.trapezoid`. `ruff` rule NPY201 rewrites most of them.
- `copy=False` in `np.array` now means "never copy" and raises if a copy is needed; use `np.asarray` for "copy only if needed".

## 2. Views, copies and memory
| Operation | Result | Consequence |
|---|---|---|
| basic slicing `a[1:5, ::2]`, `reshape` of contiguous data, `.T`, `np.broadcast_to` | view | writing to it changes the original; a small view keeps the whole parent alive |
| fancy indexing `a[[1, 3]]`, boolean masks `a[a > 0]` | copy | `a[mask] += 1` works (setitem), but `b = a[mask]; b += 1` does not touch `a` |
| `reshape` of a non-contiguous view | may copy silently | use `np.shares_memory(a, b)` to check; `.copy()` when you need independence |
| broadcasting `x[:, None] - y[None, :]` | materializes an N x M array | 100k x 100k float64 = 80 GB: chunk it, or use `scipy.spatial.distance.cdist` / a KD-tree |

- Temporaries dominate memory in expressions like `a * b + c`: use `out=` and in-place ops (`np.multiply(a, b, out=buf); buf += c`), or `numexpr`/Numba for long expressions.
- Memory order matters for speed: iterate along the last axis of C-order arrays; `np.ascontiguousarray` before passing to C, BLAS or a GPU copy.
- `float32` halves memory and doubles SIMD width; accept it only when the error budget allows (`floating-point.md`).
- Integer arrays wrap on overflow without warning (`uint8` image + 10). Cast up first: `img.astype(np.int16) + 10`, then clip.

## 3. Linear algebra decision table
| Need | Use | Not this |
|---|---|---|
| Solve `A x = b` | `np.linalg.solve(A, b)` or `scipy.linalg.solve(A, b, assume_a=...)` | `inv(A) @ b`: slower and less accurate |
| Same `A`, many right-hand sides over time | `scipy.linalg.lu_factor` once, then `lu_solve` | refactoring each time |
| Symmetric positive definite (covariance, normal equations, kernels) | `scipy.linalg.cho_factor`/`cho_solve`, or `assume_a='positive definite'` | general LU (twice the work, no SPD check) |
| Least squares, more rows than columns | `np.linalg.lstsq(A, b, rcond=None)` or `scipy.linalg.lstsq` (QR/SVD based) | `inv(A.T @ A) @ A.T @ b`: squares the condition number |
| Symmetric/Hermitian eigenvalues | `np.linalg.eigh` / `scipy.linalg.eigh` (real eigenvalues, sorted) | `eig` (complex noise, unsorted) |
| A few eigen/singular values of a large or sparse matrix | `scipy.sparse.linalg.eigsh` / `svds` | dense `eig`/`svd` on the whole matrix |
| Determinant for likelihoods | `np.linalg.slogdet` | `det` (overflows/underflows to 0 or inf) |
| Matrix exponent / functions | `scipy.linalg.expm`, `logm`, `sqrtm` | elementwise `np.exp(A)` (different operation) |

`scipy.linalg.solve` (SciPy 1.18) accepts `assume_a` = `'general'`, `'symmetric'`, `'hermitian'`, `'positive definite'`, `'diagonal'`, `'tridiagonal'`, `'banded'`, `'upper triangular'`, `'lower triangular'`; with `None` it detects structure itself. It works on stacked (batched) matrices; an explicit `assume_a` is applied without checking, so a wrong guess gives wrong answers silently. It raises `LinAlgWarning` for ill-conditioned input: treat that warning as an error in tests.

Conditioning rule: you lose about `log10(cond(A))` significant digits. `np.linalg.cond(A)` of 1e10 in float64 leaves about 6 trustworthy digits; in float32 nothing. Rescale columns, regularize (ridge), or reformulate before blaming the solver.

`check_finite=True` (default) scans inputs for NaN/inf; turning it off saves time but NaN input can then crash or hang the LAPACK call.

## 4. Sparse: arrays, not matrices
SciPy is moving from the `spmatrix` interface to sparse arrays (`csr_array`, `coo_array`, ...) and expects to deprecate sparse matrices. The semantics differ, and mixing them breaks math silently:
| | `csr_matrix` (legacy) | `csr_array` |
|---|---|---|
| `A * B` | matrix product | elementwise product |
| `A ** 2` | matrix power | elementwise; use `scipy.sparse.linalg.matrix_power` |
| shape of `csr_x([1, 2, 3])` | `(1, 3)` | `(3,)` (1-D allowed) |
| `A.sum(axis=0)` | 2-D matrix | 1-D dense result |
| `.A`, `.H`, `getrow` | exist | gone: `toarray()`, `conj().T`, `A[[i], :]` |
| constructors | `eye`, `identity`, `diags` | `eye_array`, `diags_array(..., offsets=...)` |

Always use `@` for matrix products in both, and port one module at a time with tests.
- Build with `coo_array` (or `lil`/`dok` for incremental edits), convert once to CSR (row slicing, mat-vec) or CSC (column slicing, sparse direct solvers); never insert into CSR in a loop.
- `A.toarray()` on a 1e6 x 1e6 matrix is 8 TB: anything that densifies (`A + 1`, `np.exp(A)`) must be ruled out.
- Solvers: `spsolve` for moderate systems; iterative `cg` (SPD), `gmres`/`bicgstab` (general) with a preconditioner (`spilu`) for large ones; check the `info` return value, which reports non-convergence instead of raising.

## 5. Threads and parallelism
- NumPy/SciPy call a multithreaded BLAS (OpenBLAS, MKL, Accelerate). With `multiprocessing`, joblib, Dask or a web server running N workers, each worker also starts one BLAS thread per core: N x cores threads, slower than serial. Limit inside workers with `threadpoolctl.threadpool_limits(1)` or `OMP_NUM_THREADS=1` (set before NumPy is imported).
- Check what is loaded: `np.show_config()` and `threadpoolctl.threadpool_info()`.
- Results can differ in the last bits between BLAS builds and thread counts (different summation order). Compare with tolerances, never hashes of float outputs.

## 6. Random numbers
- Use `rng = np.random.default_rng(seed)` and pass `rng` down; legacy `np.random.seed` + module functions share one global state, so a library call in between changes your stream.
- Parallel streams: `np.random.SeedSequence(seed).spawn(n)` -> one generator per worker; never seed workers with `seed + i` in tight loops of different libraries.
- `scipy.sparse.random_array` and newer SciPy APIs take `rng=`; old `random_state=` code paths still use the legacy global state.

## 7. Vectorize, then compile
1. Replace Python loops with whole-array ops, `np.einsum(..., optimize=True)` for tensor contractions, `np.add.at` for scatter-add with repeated indices (`a[idx] += 1` counts duplicates once).
2. Still a loop with data-dependent control flow: Numba `@njit(cache=True)` (first call compiles: exclude it from timings), or Cython.
3. Measure each step with `timeit`/`pyperf` on realistic sizes; a vectorized version that allocates N x N temporaries can be slower than the loop it replaced.

## 8. Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Results changed after NumPy 2 upgrade, no error | NEP 50 scalar promotion | explicit dtypes/casts; promotion warnings in tests |
| `MemoryError` on a simple expression | broadcast materialization or temporaries | chunking, `out=`, specialized routine |
| Sparse code gives wrong numbers after "modernizing" | `*` became elementwise on sparse arrays | `@` everywhere; tests on small dense equivalents |
| Least-squares coefficients unstable | normal equations, ill-conditioned design | `lstsq`/QR, scaling, regularization |
| `eig` returns complex values for a symmetric matrix | general solver on tiny asymmetry | `eigh` on `(A + A.T) / 2` |
| 64-core box, pool of 64 workers, slower than one | BLAS oversubscription | one BLAS thread per worker |
| Iterative solver returns garbage silently | ignored `info` (non-convergence) | check `info`, set `rtol`/`maxiter`, precondition |
| Counts low after `a[idx] += 1` | duplicate indices applied once | `np.add.at(a, idx, 1)` or `np.bincount` |

## Sources
- NumPy 2.0 migration guide (NEP 50, removed and deprecated members): https://numpy.org/devdocs/numpy_2_0_migration_guide.html
- `scipy.linalg.solve` (SciPy 1.18: `assume_a` values, batching, `check_finite`, `LinAlgWarning`): https://docs.scipy.org/doc/scipy/reference/generated/scipy.linalg.solve.html
- SciPy sparse arrays and the migration guide from spmatrix: https://docs.scipy.org/doc/scipy/reference/sparse.html , https://docs.scipy.org/doc/scipy/reference/sparse.migration_to_sparray.html
