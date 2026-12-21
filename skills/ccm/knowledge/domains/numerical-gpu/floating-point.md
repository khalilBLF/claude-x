# Floating point and numerical stability

> Read when: results differ slightly between machines or runs, a test compares floats, a sum or variance drifts, a loss turns NaN or inf, choosing dtypes (fp64, fp32, tf32, bf16, fp16, fp8, int), or handling money. Verified: 2026-12-18.

## Formats at a glance
| Format | Mantissa bits (stored) | Machine epsilon | Largest finite | Typical use |
|---|---|---|---|---|
| fp64 | 52 | 2.2e-16 | 1.8e308 | Scientific code, references in tests, accumulators |
| fp32 | 23 | 1.19e-7 | 3.4e38 | Default for arrays and model weights |
| tf32 (tensor core mode) | 10 | 9.8e-4 | fp32 range | Matmuls/convolutions when enabled; inputs rounded, accumulation in fp32 |
| bf16 | 7 | 7.8e-3 | about 3.4e38 | Training and inference on modern GPUs; same range as fp32, few digits |
| fp16 | 10 | 9.8e-4 | 65504 | Inference, older GPUs; overflows easily, needs loss scaling for training |
| fp8 E4M3 / E5M2 | 3 / 2 | 0.125 / 0.25 | 448 / 57344 | Matmul inputs with per-tensor or per-block scales |

Machine epsilon is the gap between 1.0 and the next representable number: relative error of one rounding is at most half of it. About 7 decimal digits in fp32, 16 in fp64, 2-3 in bf16.

## Facts that cause most bugs
- Most decimal fractions are not representable: `0.1 + 0.1 + 0.1 != 0.3` in binary floating point.
- Addition is not associative: `(a + b) + c` can differ from `a + (b + c)`. Parallel reductions, different thread counts, GPU vs CPU and library versions change the order, so last-digit differences are normal, not bugs.
- Adding a small number to a large one loses the small one: in fp32, `16_777_216.0 + 1.0 == 16_777_216.0`.
- Subtracting nearly equal numbers cancels the correct leading digits and leaves rounding noise (catastrophic cancellation).
- NaN is not equal to anything, itself included; `x != x` detects it. A single NaN spreads through every sum, mean and matmul it touches.
- Integers in fixed-width arrays wrap silently on overflow (NumPy `int32`, `uint8` images): `np.uint8(250) + np.uint8(10) == 4`.
- Converting float to int truncates toward zero; rounding mode for `round()` in Python and NumPy is round-half-to-even.

## Comparing results
- Use relative plus absolute tolerance: `|actual - expected| <= atol + rtol * |expected|`.
- `np.testing.assert_allclose` defaults to `rtol=1e-7, atol=0` (NumPy 2.5): too strict for fp32 and fails near zero; pass tolerances explicitly.
- `torch.testing.assert_close` picks defaults by dtype; still state them when the computation is long (many accumulation steps widen the error).
- Python scalars: `math.isclose(a, b, rel_tol=..., abs_tol=...)`; `abs_tol` is needed when the expected value can be 0.
- Starting points (adjust to the algorithm's length and conditioning):

| dtype under test | rtol | atol |
|---|---|---|
| fp64 | 1e-12 | 1e-12 |
| fp32 | 1e-5 | 1e-6 |
| tf32 matmul | 1e-3 | 1e-3 |
| bf16 | 1e-2 | 1e-2 |
| fp16 | 1e-3 | 1e-3 |

- Compute the reference in fp64 from the same inputs, then cast; comparing fp32 kernel against fp32 reference hides shared errors.
- For a large output, report the max absolute error, max relative error and the index where they occur; one bad element matters more than the mean.
- Tests must not depend on bitwise equality across devices or library versions.

## Stable formulas
**Softmax and log-sum-exp**: subtract the max before exponentiating.
```python
def logsumexp(x, axis=-1):
    m = np.max(x, axis=axis, keepdims=True)
    return np.squeeze(m, axis) + np.log(np.sum(np.exp(x - m), axis=axis))

def softmax(x, axis=-1):
    z = x - np.max(x, axis=axis, keepdims=True)
    e = np.exp(z)
    return e / np.sum(e, axis=axis, keepdims=True)
```
Use library versions (`scipy.special.logsumexp`, `torch.logsumexp`, `torch.log_softmax`) and combine log-softmax with NLL rather than taking `log(softmax(x))`.

**Variance**: never `mean(x**2) - mean(x)**2` on data with a large mean. Use two passes (`mean`, then mean of squared deviations) or Welford's online update:
```python
def welford(xs):
    n, mean, m2 = 0, 0.0, 0.0
    for x in xs:
        n += 1
        d = x - mean
        mean += d / n
        m2 += d * (x - mean)
    return mean, (m2 / (n - 1) if n > 1 else float("nan"))
```
Parallel chunks combine with Chan's formula; libraries (`np.var`, `torch.var`) already handle this.

**Sums**: `np.sum` uses pairwise summation (error grows like log n instead of n); `math.fsum` is exact-rounded for Python floats; Kahan compensation for hand-written loops; accumulate fp16/bf16 data in fp32.

**Others**
- `np.log1p(x)` and `np.expm1(x)` for x near 0.
- `np.hypot(a, b)` instead of `sqrt(a*a + b*b)` (no overflow).
- Sigmoid and softplus: use library functions, which branch on sign to avoid overflow.
- Solve linear systems with `np.linalg.solve` / `lstsq`, never by forming an explicit inverse; check `np.linalg.cond` when results look unstable.
- Distances: `||a - b||^2 = ||a||^2 + ||b||^2 - 2a.b` is fast but cancels for close points; clamp at 0 before `sqrt`, or compute differences directly when precision matters.
- Avoid comparing floats for loop termination (`while x != 1.0`); use counts or tolerances.

## NaN and inf hunting
1. Find the first bad value: `torch.autograd.set_detect_anomaly(True)` for backward (slow, debug only), or assert `torch.isfinite(t).all()` after each stage; NumPy: `np.seterr(all="raise")` turns overflow and invalid operations into exceptions.
2. Usual causes: `log(0)`, division by zero in normalisation (add epsilon to the denominator, not the numerator), `sqrt` of a tiny negative from rounding, fp16 overflow above 65504, exploding gradients (clip with `clip_grad_norm_`), bad input data (NaN in the dataset).
3. Fix at the cause; `nan_to_num` only hides the problem.

## Dtype choice
- fp32 by default for arrays and weights; fp64 for scientific results, ill-conditioned problems, and reference implementations.
- bf16 for training compute on GPUs that support it; keep master weights, optimizer state, norms, softmax and losses in fp32.
- fp16 only with loss scaling (training) or for inference on GPUs without bf16.
- TF32 changes fp32 matmul accuracy to about 3 decimal digits on inputs; PyTorch now keeps fp32 matmuls exact unless you opt in (see `pytorch-gpu.md`). Turn it off for scientific code and accuracy tests.
- Integers: choose widths from the maximum possible value, not typical values; counts and indices over 2^31 need int64.
- Timestamps: int64 nanoseconds or datetime types, never float seconds when sub-microsecond order matters (fp64 seconds since 1970 resolve only about 0.2 microseconds).

## Money and exact decimals
- Never binary floats for currency: store integer minor units (centimes, cents) or `Decimal` / SQL `NUMERIC`.
- Python: `Decimal("0.10")` from strings, not from floats; set the rounding mode explicitly (`ROUND_HALF_EVEN` for banking, `ROUND_HALF_UP` where regulations say so) and quantize at defined points.
- Exact rationals: `fractions.Fraction` when values like 1/3 must stay exact.
- Currencies differ in minor units (some have 0 or 3 decimals); keep the currency code beside the amount.

## Sources
- https://docs.python.org/3/tutorial/floatingpoint.html
- https://numpy.org/doc/stable/reference/generated/numpy.testing.assert_allclose.html
- https://docs.pytorch.org/docs/2.16/notes/cuda.html
- https://docs.pytorch.org/docs/2.16/notes/randomness.html
