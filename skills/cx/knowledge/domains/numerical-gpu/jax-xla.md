# JAX and XLA in practice: tracing, recompiles, sharding, PRNG, memory

> Read when: `import jax`, `jax.jit`/`vmap`/`grad`/`scan`, `pmap` or `shard_map`, `NamedSharding`/`PartitionSpec`/`make_mesh`, `jax.random`, Flax/Optax/Orbax/Equinox code, `ConcretizationTypeError` or `TracerBoolConversionError`, slow first steps or constant recompiles, TPU/GPU OOM under JAX, multi-host training. Verified 2026-12-19.

## Version facts (verified 2026-12)
- JAX 0.12.2 reached PyPI 2026-12-21 (read its changelog entry before upgrading); 0.12.1 released 2026-11-18 (0.12.0 on 2026-10-19). Pin `jax` and `jaxlib`/plugin wheels together; minor releases break things.
- Shardy is the only partitioner: legacy GSPMD support was removed in 0.12.1 and `jax_use_shardy_partitioner` does nothing. Custom partitioning rules that only implement GSPMD callbacks now raise `NotImplementedError`.
- 0.12.1 breaking: executables serialized with `serialize_executable` by 0.12.0 or older fail to load (`ValueError`); closed-over non-scalar constants are passed as executable inputs (`jax_use_simplified_jaxpr_constants` on); `jax.sharding.SingleDeviceSharding` deprecated (`make_single_device_sharding`); some `jax.random` samplers changed `out_sharding` handling; `jax.random.poisson(method="exact")` values can differ for `lam >= 10`.
- Pending (unreleased at last read): `jnp.dot` with `a.ndim >= 2` and `b.ndim > 2` deprecated (use `jnp.matmul` or `jnp.tensordot(axes=(-1, -2))`), `jnp.linalg.qr(mode="full")` deprecated.
- `jax.pmap` has been built on `jit` + `shard_map` since 0.8.0 (the old-implementation opt-out ran until 2026-01-15). New code: `jax.jit(jax.shard_map(...))` with a `Mesh` and `jax.P` specs. `jax.device_put_sharded`/`device_put_replicated` are deprecated.

## The tracing model (where most bugs come from)
1. `jit` traces the Python function once per signature: input shapes, dtypes, shardings, static argument values, pytree structure. Python code runs at trace time only: `print`, list appends, `time.time()` and global mutation happen once, not per call. Use `jax.debug.print` for runtime values.
2. Python `if`/`while` on a traced value fails (`TracerBoolConversionError`/`ConcretizationTypeError`). Use `jnp.where` (both sides computed), `lax.cond`/`lax.switch` (one branch runs), `lax.while_loop`/`lax.fori_loop`/`lax.scan` (scan when you need gradients through a loop).
3. `static_argnames` for values that change the program (layer count, mode flags). Each distinct value compiles again; never mark a float hyperparameter or a step counter static.
4. Arrays are immutable: `x.at[i].set(v)`, `.add`, `.max`. Out-of-bounds index updates are dropped and out-of-bounds reads are clamped, not errors.
5. Python containers become pytrees: dataclasses need registration (Flax/Equinox do it); a changed pytree structure (new dict key) is a new signature = recompile.

## Recompilation and dispatch costs
- Detect: `JAX_LOG_COMPILES=1` (or `jax.config.update("jax_log_compiles", True)`) prints every compile; compiles after warm-up are bugs until proven otherwise.
- Usual causes: varying batch or sequence length (bucket to a few padded sizes, mask the padding), Python scalars that should be arrays, changing static args, weak-type vs strong-type inputs (`1.0` vs `jnp.float32(1.0)`), new pytree structure, different input sharding.
- Persistent compilation cache: set `jax_compilation_cache_dir` so restarts reuse compiled programs; the cache is per JAX version and hardware.
- Inspect a program ahead of time: `lowered = jax.jit(f).lower(*args)`, `compiled = lowered.compile()`, then `compiled.cost_analysis()` and `compiled.memory_analysis()` before burning hours on a run.
- Dispatch is asynchronous: time with `jax.block_until_ready(out)` after a warm-up call, same rule as CUDA events in PyTorch.
- Put the whole training step (forward, grad, optimizer update) inside one `jit`; many small jitted calls per step pay dispatch and host round trips.

## Sharding (Explicit, Auto, Manual)
| Mode | How | Use when |
|---|---|---|
| Explicit (default axis type of `jax.make_mesh`) | shardings are part of array types: `jax.typeof(x)` shows `float32[8@X,4@Y]`; ambiguous ops error and need `out_sharding=` | default for new code: no silent resharding |
| Auto | `AxisType.Auto` axes, `@jax.sharding.auto_axes`, hints via `jax.lax.with_sharding_constraint` | let the compiler choose inside a region |
| Manual | `jax.shard_map(f, mesh=..., in_specs=..., out_specs=...)`: per-device code with explicit collectives (`lax.psum`, `lax.psum_scatter`, `lax.all_gather`, `lax.ppermute`) | custom communication, ring attention, pipeline schedules |
Core calls: `mesh = jax.make_mesh((4, 2), ("data", "model"))`, `jax.set_mesh(mesh)` (also a context manager), `jax.NamedSharding(mesh, jax.P("data", None))`, `jax.device_put(x, sharding)`, `jax.reshard(x, jax.P(...))`. `P(("X", "Y"))` shards one array axis over two mesh axes; omitted mesh axes replicate.
- Data parallel: batch on `"data"`, parameters replicated. FSDP: parameters also sharded on `"data"`; JAX inserts the all-gathers. Tensor parallel: weight matrices split on `"model"`; keep the two matmuls of an MLP sharded so one reduction follows the pair.
- Multi-host: call `jax.distributed.initialize()` first in every process; build global arrays with `jax.make_array_from_process_local_data`; every process must run the same jitted program in the same order or the job hangs.
- `x[0]` on an array sharded on its first axis is a global gather (and can fail across hosts); read local data through `x.addressable_shards`.
- Moving from `pmap`: `pmap` drops the mapped axis, `shard_map` keeps it with local size 1, so reductions without `axis`, `dot` and reshapes inside need review; wrong input shardings now raise instead of being resharded silently.

## Randomness
- Keys are explicit values: `key = jax.random.key(0)` (typed key; legacy `PRNGKey` returns a `uint32[2]` array). Every consumer gets its own subkey: `key, sub = jax.random.split(key)`; per-step streams with `jax.random.fold_in(key, step)`.
- Reusing a key gives identical numbers: two dropout masks or two initialisations silently equal, no error. Split before every use, and never derive keys from Python `random` or wall-clock time inside a jitted function.
- Sharded random generation needs the partitionable generator; otherwise sharding non-key dimensions raises `NotImplementedError`.

## Precision defaults that surprise people
- 64-bit is off by default: `jnp.array(np.float64_data)` becomes float32 (and int64 becomes int32) with only a warning. Enable `jax_enable_x64` at startup for double precision work, before any array is created.
- Matmul and convolution precision on accelerators may use reduced-precision passes (TF32 on NVIDIA, bf16 passes on TPU) by default. For numerics that need full fp32: `precision=jax.lax.Precision.HIGHEST` per op or `jax.default_matmul_precision("highest")` in a scope; measure the speed cost.
- Mixed precision: keep parameters and optimizer state in float32, compute in bfloat16 (Flax `dtype`/`param_dtype`); keep softmax, norms and losses in float32 (`floating-point.md`).

## Memory
- The GPU client preallocates a large fraction of device memory at start: other processes see the GPU as full. `XLA_PYTHON_CLIENT_PREALLOCATE=false` or `XLA_PYTHON_CLIENT_MEM_FRACTION=.5` when sharing a GPU (tests, notebooks, two jobs).
- `jax.jit(step, donate_argnums=(0,))` (or `donate_argnames`) lets XLA reuse the old train state's buffers for the new one: without it, peak memory holds two copies of parameters and optimizer state. Never read a donated array afterwards.
- Activation memory: `jax.checkpoint` (remat) on transformer blocks with a policy (save matmul outputs, recompute elementwise) trades up to one extra forward pass of compute for large memory cuts; `lax.scan` over layers keeps compile time flat as depth grows.
- `compiled.memory_analysis()` gives the peak before you hit OOM on a pod.

## Debugging and profiling
- `jax.config.update("jax_debug_nans", True)` re-runs the failing op un-jitted and raises at the first NaN (slow: tests and repro runs only); `jax_debug_infs` likewise.
- `jax.experimental.checkify` adds runtime checks (index, NaN, user predicates) that survive `jit`.
- `with jax.disable_jit():` to step through with a debugger; behaviour around side effects changes, so confirm the fix under `jit` again.
- Profile: `with jax.profiler.trace("/tmp/trace"):` around a few warm steps, open in Perfetto/TensorBoard; look for host gaps between steps (input pipeline), all-gather/reduce-scatter time vs compute (sharding), and recompiles.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Each step slow, CPU busy, GPU idle | recompiling: shapes/static args/pytree change | `JAX_LOG_COMPILES=1`, bucket shapes, remove changing static args |
| `TracerBoolConversionError` | Python `if` on a traced value | `jnp.where`, `lax.cond`, or mark the argument static if truly static |
| Same random values in two places | key reused | `split`/`fold_in` before each use |
| Results differ from NumPy at 1e-3 | float32 default or reduced matmul precision | `jax_enable_x64`, `Precision.HIGHEST` for the check |
| OOM though model "fits" | no donation (two train states), activations, preallocation | `donate_argnums`, remat, mem fraction |
| `NotImplementedError` in custom partitioning after upgrade | GSPMD removed in 0.12.1 | implement the Shardy rule |
| Old serialized executables fail to load | format version 3 since 0.12.1 | re-serialize with the new JAX |
| Multi-host job hangs at first collective | processes ran different programs or missed `jax.distributed.initialize()` | identical code path everywhere, initialize first |
| pmap code wrong after upgrade | rank-preserving `shard_map` semantics under the new `pmap` | port to `jit(shard_map)` and recheck reductions |

## Verify
| Check | Command |
|---|---|
| Versions | `python -c "import jax; jax.print_environment_info()"` |
| No recompiles after warm-up | run 20 steps with `JAX_LOG_COMPILES=1`, expect compiles only in step 1 |
| Numerics | compare to a NumPy float64 reference with `np.testing.assert_allclose` and dtype-aware tolerances |
| Sharding as intended | `jax.typeof(x)` / `x.sharding` on inputs, params and outputs |
| Memory | `jax.jit(step).lower(...).compile().memory_analysis()` vs device memory |
| CPU-only sandbox | run tests with `JAX_PLATFORMS=cpu`; GPU/TPU steps `NOT_RUN(unavailable)` |

## Sources
- JAX changelog (0.12.1, 0.12.0, unreleased deprecations): https://docs.jax.dev/en/latest/changelog.html
- Migrating to the new `jax.pmap`: https://docs.jax.dev/en/latest/migrate_pmap.html
- JAX sharding guide (make_mesh, AxisType, set_mesh, typeof, reshard, shard_map): https://docs.jax.dev/en/latest/parallel.html
