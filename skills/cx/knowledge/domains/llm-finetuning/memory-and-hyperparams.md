# GPU memory math and hyperparameters

> Read when: deciding whether a model fits a GPU for training, choosing LoRA vs QLoRA vs DoRA vs full fine-tuning, setting rank/alpha/LR/epochs/batch, fixing OOM or slow training, or choosing Unsloth/Axolotl/multi-GPU. Verified: 2026-12-19 (PEFT 0.22.0, TRL 1.20.0, Unsloth docs, PyPI).

## 1. Memory budget (estimate before renting a GPU)
Training memory = weights + trainable-parameter state + activations + framework overhead (CUDA context, fragmentation: budget 1-2 GB plus 10-20%).

| Component | Bytes per parameter (P = model params) |
|---|---|
| Weights bf16 | 2 |
| Weights 4-bit NF4 (QLoRA, double quant) | ~0.5-0.6 (scales included) |
| Full FT, mixed precision AdamW | ~16 per trainable param: bf16 weight 2 + fp32 master 4 + Adam moments 8 + grad 2 |
| LoRA trainable state | same ~16 bytes, but only for adapter params (usually 0.1-2% of P) |
| 8-bit Adam (bitsandbytes) | moments ~2 instead of 8 |

Worked examples (weights + optimizer only, before activations):
- 8B full FT: 8e9 x 16 = ~128 GB -> multi-GPU with FSDP/ZeRO, or do not.
- 8B LoRA bf16: 16 GB weights + < 1 GB adapter state -> 24 GB card is tight at long sequence, 40-48 GB comfortable.
- 8B QLoRA: ~5 GB weights -> fits 16 GB with gradient checkpointing at 2-4k tokens.
- 70B QLoRA: ~40 GB weights -> one 80 GB GPU.

Activations scale with micro-batch x sequence length x hidden size x layers. Gradient checkpointing (TRL `SFTConfig` default on) recomputes them in backward: large memory cut for roughly one extra forward pass of compute. Long context (8k-32k) training is activation-bound: reduce micro-batch to 1, keep accumulation, use FlashAttention and Liger kernels, then consider sequence parallelism.

Inference after training (serving sizing) is in domain `local-llm-inference` (KV cache formula).

## 2. Which method
| Method | Pick when | Watch out |
|---|---|---|
| LoRA (bf16 base) | default; weights fit in bf16 | target all linear layers, not only q/v |
| QLoRA (4-bit base) | VRAM-bound; same recipe as LoRA | slightly slower and marginally less accurate; merge into a bf16 copy, not the 4-bit one |
| DoRA (`use_dora=True`) | LoRA plateaus on evals at higher rank | more compute; not usable with mixed-adapter batching |
| rsLoRA (`use_rslora=True`) | ranks >= 64 | scale becomes alpha/sqrt(r): re-tune LR/alpha |
| PiSSA / EVA / OLoRA init (`init_lora_weights="pissa_niter_16"`, `"eva"`, `"olora"`) | faster convergence experiments | evaluate vs default; PiSSA changes base weights' residual, save accordingly |
| Full fine-tune | large data (100k+ quality rows), big compute, need max quality | ~16 bytes/param; LR ~1e-5..2e-5; catastrophic forgetting risk higher |
| DPO | you have chosen/rejected pairs for behaviour | start from an instruct/SFT checkpoint; TRL default LR 1e-6 (LoRA ~1e-5), beta 0.1 (`preference-and-rl.md`) |
| GRPO | reward computable by code (tests pass, answer matches, format valid) | default LR 1e-6, G=8, beta 0; reward hacking: inspect samples, add format and length checks |

## 3. Hyperparameter starting points (LoRA/QLoRA SFT)
| Param | Start | Adjust when |
|---|---|---|
| `r` | 16 (8-32) | underfits after LR/data fixed -> 32-64 |
| `lora_alpha` | r or 2r | effect too strong at inference -> halve alpha (scales the update) |
| `target_modules` | `"all-linear"` (q,k,v,o,gate,up,down) | memory -> attention + MLP subset, measure loss |
| `lora_dropout` | 0 | small data overfitting -> 0.05-0.1 |
| LR | 2e-4 (Unsloth) / 1e-4 (TRL guidance for adapters) | loss spikes -> halve; plateau high -> raise once |
| Epochs | 1-3 | train loss < ~0.2 and eval loss rising -> fewer |
| Effective batch | 16 (2 x 8) | tiny data -> 8; very noisy loss -> 32 |
| Warmup | 5-10% of steps | - |
| Weight decay | 0.01 | overfitting -> up to 0.1 |
| `max_length` | p99 of token lengths | memory -> drop the long tail instead of truncating answers |

Rule of thumb on steps: total optimizer steps = rows x epochs / effective batch. Under ~100 steps the run barely moves; over a few thousand on a narrow task, expect memorization unless data is large and varied.

## 4. Throughput levers (measure tokens/s and GPU util)
1. bf16 everywhere; no fp32 model load (`model_init_kwargs={"dtype": torch.bfloat16}`).
2. Packing (`packing=True`, strategy `bfd` default; `bfd_split` keeps overflow; `wrapped` cuts mid-sample) for many short samples; or `padding_free=True` (FlashAttention 2/3 only).
3. Liger kernels (fused RMSNorm/RoPE/SwiGLU/cross-entropy; `liger-kernel` 0.8.7) cut memory for big vocabularies.
4. Unsloth (single GPU): its own patched kernels and gradient checkpointing; good VRAM headroom; also exports GGUF directly.
5. Multi-GPU: `accelerate launch` with FSDP (or DeepSpeed ZeRO-3) for full FT; data parallel for LoRA when the model fits per GPU. Axolotl wraps these in YAML (`axolotl train config.yml`, `axolotl merge-lora config.yml --lora-model-dir=...`).
6. Dataloader: tokenize once (`datasets` map with `num_proc`), cache to disk; GPU util < 60% often means CPU-bound collation or heavy padding.

## 5. Symptom -> first three checks
| Symptom | Check first |
|---|---|
| OOM at first step | fp32 load; micro-batch x length; gradient checkpointing off |
| OOM after N steps | one very long sample; eval batch larger than train batch; memory fragmentation (`PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True`) |
| Loss flat from step 0 | labels all masked; LR too low for LoRA; adapter not attached (`print_trainable_parameters()` shows 0) |
| Loss drops in stairs at epoch boundaries | memorization; fewer epochs; more data variety |
| Eval loss good, outputs bad | template mismatch at inference; sampling settings; EOS issue |
| Slow (low tokens/s) | padding waste (enable packing), dataloader, no FlashAttention, CPU offload active |

## 6. Cost estimate before running
- GPU-hours ~ (tokens per epoch x epochs) / measured tokens/s. Measure tokens/s with a 20-step run, never guess from model size.
- Prefer a cheap 1-3B model for pipeline debugging and data ablations; move to the target size only for final runs.
- Checkpoint to durable storage every N steps on spot/preemptible GPUs; resume needs optimizer + scheduler + RNG state (domain `data-ml`, `pytorch-training.md`).

## Sources
- PEFT LoRA developer guide (options, init methods, DoRA, merging caveats) - https://huggingface.co/docs/peft/developer_guides/lora
- TRL SFT docs (packing strategies, padding_free, defaults) - https://huggingface.co/docs/trl/sft_trainer
- Unsloth LoRA hyperparameters guide - https://unsloth.ai/docs/get-started/fine-tuning-llms-guide/lora-hyperparameters-guide
- Axolotl getting started - https://docs.axolotl.ai/docs/getting-started.html
