# Low-precision numerics: FP8, MXFP8, NVFP4 and scaled GEMMs

> Read when: FP8 or FP4 training/inference, `torch.float8_*` dtypes, torchao `convert_to_float8_training`, Transformer Engine recipes, MX formats (MXFP8/MXFP6/MXFP4), NVFP4 on Blackwell, `_scaled_mm`, amax/scale bugs, loss divergence after switching precision, choosing what stays in BF16. Serving quantized LLMs (GGUF/AWQ/GPTQ, KV cache quant): `../local-llm-inference/MODULE.md`. Verified 2026-12-19.

## The formats (what one number can hold)
| Format | Bits (sign/exp/mantissa) | Max magnitude | Scale granularity | Hardware path |
|---|---|---|---|---|
| BF16 | 1/8/7 | ~3.4e38 (fp32 range) | none needed | Ampere and newer |
| FP16 | 1/5/10 | 65504 | loss scaling for gradients | Volta and newer |
| FP8 E4M3 (`float8_e4m3fn`) | 1/4/3 | 448, no infinities | per-tensor / per-row / per-block scale | Ada (sm89), Hopper (sm90), Blackwell |
| FP8 E5M2 (`float8_e5m2`) | 1/5/2 | 57344 | same | same; more range, less precision (gradients) |
| `float8_e4m3fnuz` / `e5m2fnuz` | AMD MI300-era variants | different NaN/zero encoding and bias | | AMD CDNA3; do not mix with OCP fp8 files |
| MXFP8 | E4M3 or E5M2 elements | element max x block scale | 32 elements share one E8M0 (power-of-two) scale | Blackwell |
| MXFP4 | E2M1 elements (max 6) | | 32 elements share E8M0 | Blackwell |
| NVFP4 | E2M1 elements (max 6) | | 16 elements share an FP8 E4M3 scale, plus one FP32 scale per tensor | Blackwell: training on SM 10.0/10.3, inference SM 10.0+ |
Why NVFP4 uses blocks of 16 with E4M3 scales: an E8M0 scale can only be a power of two, so a block's largest value can land up to ~2x below the top of the E2M1 range; a finer E4M3 scale over fewer elements wastes less of the 4-bit range.

## Scaling is the whole game
- Low-precision values are only meaningful with their scale: `x_real = x_low * scale` (NVFP4: `x_e2m1 * s_block * s_global`). Losing, mismatching or transposing a scale gives plausible-looking garbage, not an error.
- Pick the scale from the absolute max (amax) so the largest value maps near the format max: `scale = amax / fmt_max`, then clamp to `[-fmt_max, fmt_max]` before the cast. Do not rely on a plain dtype cast to saturate out-of-range values; scaled-conversion helpers clamp for you.
- Granularity trade-off: per-tensor (fastest, one outlier ruins resolution for everything), per-row/per-channel (handles outlier rows), per-block 32 or 16 (MX/NVFP4: best accuracy, needs hardware block-scaled GEMMs).
- Delayed scaling (scale from an amax history of previous steps) is cheaper but lags sudden spikes; current scaling (amax of this tensor now) adds a reduction but follows the data. Spiky activations favour current or block scaling.
- Transposes need their own quantization: a tensor quantized row-wise is not correctly scaled column-wise; the backward GEMMs (`wgrad`, `dgrad`) read operands transposed, so recipes quantize them separately (and NVFP4 uses 16x16 2D blocks for weights so both orientations share scales).

## Training recipes that work (2026)
- FP8 with torchao (stable): `convert_to_float8_training(model, config=Float8LinearConfig.from_recipe_name("tensorwise"|"rowwise"|"rowwise_with_gw_hp"), module_filter_fn=...)`, then `torch.compile` the model (without compile the casts and scale math eat the gain). Tensorwise is fastest; rowwise handles outliers better; `rowwise_with_gw_hp` keeps the weight-gradient GEMM in high precision and is the most accurate. Composes with FSDP2 (FP8 weight all-gather with tensorwise).
- Filter modules: skip `Linear` layers whose in or out features are not divisible by 16, and the final layer/LM head. Reported gains grow with GEMM size: up to ~1.25x end to end for an 8B model on 8 GPUs, ~1.5x for 405B on 512 GPUs; small shapes can be slower than BF16. Measure your model, do not assume.
- MXFP8 training (torchao prototype, `MXFP8TrainingOpConfig` + `quantize_`, nightly builds) targets Blackwell, with up to ~2x GEMM speedup over BF16 reported on B200.
- NVFP4 pretraining (NVIDIA, 12B model, 10T tokens) matched FP8 within ~1-1.5% validation loss with this recipe: keep under ~15% of linear layers in BF16 (first two and last eight blocks in their run), attention, embeddings, output head and norms in original precision; random Hadamard transform on the wgrad GEMM inputs; stochastic rounding on gradients only; 2D 16x16 weight scaling; switching the forward pass to higher precision shortly before learning-rate decay recovered most of the gap. NVFP4 training in torchao is still emulation-grade (prototype).
- Keep in high precision regardless of recipe: master weights and optimizer state (FP32), loss and softmax/normalization statistics, the router of MoE models, small layers where the cast overhead exceeds the GEMM.

## Inference precision choices
| Goal | Usual choice | Watch |
|---|---|---|
| Datacenter GPU, quality first | FP8 weights + activations (per-channel or block scales), FP8 KV cache when supported | validate on your eval set, not perplexity alone |
| Blackwell, throughput | NVFP4 or MXFP4 weights with FP8 activations | calibration data must match production prompts |
| Consumer/local | GGUF / AWQ / GPTQ int4-int8 (`../local-llm-inference/MODULE.md`) | quant type per tensor matters (embeddings, output head) |
| Small models, CPU | int8 dynamic quantization | accuracy check per task |

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Loss diverges a few hundred steps after enabling FP8 | outlier activations with per-tensor or delayed scaling | rowwise/current scaling, keep the offending layers in BF16, check amax history length |
| FP8 run is slower than BF16 | small or non-multiple-of-16 GEMMs, no `torch.compile`, cast overhead | filter small layers, compile, benchmark per layer |
| NaN right after a cast | value above 448 (E4M3) cast without clamping; e4m3fn has no infinity | scale by amax, clamp, then cast |
| Numbers off by a constant factor | scale applied twice, or reciprocal scale passed where the kernel expects scale | one helper owns scale convention; unit test round trip `dequant(quant(x)) ~ x` |
| Checkpoint from AMD MI300 FP8 loads wrong on NVIDIA | fnuz vs OCP encodings | convert through BF16 with the right source dtype |
| `RuntimeError` about unsupported dtype on GPU | FP8 GEMM needs sm89+, MX/NVFP4 need sm100 | check `torch.cuda.get_device_capability()`; fall back to BF16 |
| Eval drops only on long contexts after KV cache quantization | KV scale calibrated on short prompts | calibrate on long sequences, keep some layers in higher precision |

## Verify
- Round-trip test per kernel: `assert_close(dequant(quant(x)), x, rtol, atol)` with tolerances derived from the format (E4M3 has 3 mantissa bits: relative error up to ~6% per element before scaling effects).
- A/B the same seed and data: BF16 vs low precision for N steps; compare loss curves with a tolerance band, then downstream evals (coding and long-context tasks degrade first).
- Throughput claims: tokens/s and step time median after warm-up, same batch and sequence length, same GPU, with the profile showing the GEMMs actually ran in the low-precision path.
- No sm89+/sm100 GPU in the sandbox: numerics can still be tested by emulation on CPU (`float8` dtypes exist on CPU for casts); speed is `NOT_RUN(unavailable)`.

## Sources
- NVIDIA Transformer Engine 2.19, NVFP4 recipe (format, block size, scales, RHT, stochastic rounding, 2D weight scaling, GPU support): https://docs.nvidia.com/deeplearning/transformer-engine-releases/release-2.19/features/low_precision_training/nvfp4/nvfp4.html
- "Pretraining Large Language Models with NVFP4" (NVIDIA, arXiv 2509.25149, CC BY 4.0): https://arxiv.org/html/2509.25149v2
- torchao training workflows (float8 recipes, filters, FSDP2, MXFP8, NVFP4 status, reported speedups): https://docs.pytorch.org/ao/main/workflows/training.html
