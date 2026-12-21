# Preference tuning and RL with verifiable rewards (DPO, GRPO)

> Read when: going beyond SFT: DPO on chosen/rejected pairs, GRPO/RLVR with programmatic rewards (math, code tests, JSON validity, format), writing reward functions for TRL, reading DPO/GRPO training metrics, vLLM generation during RL, or diagnosing reward hacking and collapse. Verified 2026-12-21: TRL 1.20.0 docs (DPO, GRPO), TRL `grpo_config.py` on main.

## 1. Which method
| Goal | Method | Needs |
|---|---|---|
| Format, style, task skill from demonstrations | SFT (LoRA) | good outputs |
| "Prefer A over B" behaviour (tone, refusal style, concision) | DPO | pairs from the same prompt that differ mainly in the target property |
| Skills with a checkable answer (math, code passing tests, schema-valid tool calls, extraction matching ground truth) | GRPO (RL with verifiable rewards) | a reward function in code and prompts the model sometimes solves |
| Model already good, needs reliability | rejection sampling + SFT on passing samples | a verifier; often cheaper than RL and a good first step |
Start every preference or RL run from an instruct (or your SFT) checkpoint and with the same chat template; RL from a base model mostly learns to format.

## 2. DPO in TRL 1.x
- Data: `{"prompt", "chosen", "rejected"}`, standard strings or conversational message lists (explicit prompt recommended); map other column names with `dataset.map`.
- Defaults: `beta` 0.1 (higher = stay closer to the reference), `loss_type` `["sigmoid"]`, `learning_rate` 1e-6, `max_length` 1024. With a LoRA adapter the docs suggest ~1e-5 because only adapter weights learn.
- Reference model: `ref_model=None` uses the initial policy; `precompute_ref_log_probs=True` computes reference log-probs once so the reference need not stay in memory (not with `sync_ref_model` or an `IterableDataset`).
- Combine losses with `loss_type=["sigmoid", "sft"]` and `loss_weights` when chosen log-probabilities fall during training: the NLL term keeps the preferred answers likely.
- Watch: `rewards/margins` should grow; `rewards/accuracies` rising toward 1 on train with flat eval = memorized pairs; `logps/chosen` and `logps/rejected` both falling = the model is moving probability mass elsewhere (check outputs for degeneration).
- Data traps: chosen systematically longer than rejected teaches verbosity (check the length ratio and balance it); pairs that differ in many ways teach noise; pairs whose "chosen" came from a different model family teach that family's style. Label noise above roughly 20-30% erases the signal (rule of thumb: audit 50 pairs by hand).

## 3. GRPO in TRL 1.x: defaults that decide the run
| `GRPOConfig` field | Default | Note |
|---|---|---|
| `learning_rate` | 1e-6 | full-weight default; LoRA usually needs more (start ~1e-5, measure) |
| `num_generations` (G) | 8 | completions per prompt; `generation_batch_size` must be divisible by it |
| `max_completion_length` | 512 | too short for reasoning tasks: watch `completions/clipped_ratio` |
| `loss_type` | `"dapo"` (token-level normalization) | `"dr_grpo"` divides by a constant (set it to the max completion length) to remove length bias |
| `scale_rewards` | `"group"` (divide advantages by group std) | `False` removes std scaling; `"batch"` uses batch-level std |
| `beta` (KL) | 0.0: no KL term, no reference model | set > 0 only if drift from the base hurts your regression evals |
| `epsilon` / `epsilon_high` | 0.2 / falls back to `epsilon` | asymmetric clipping via `epsilon_high` |
| `num_iterations` | 1 | > 1 reuses each generation batch for several updates |
| `temperature` | 1.0 | lower values cut exploration: all-equal groups appear |
| `mask_truncated_completions` | False | True excludes cut-off completions from the loss |
| `steps_per_generation` / `generation_batch_size` | fall back to grad accumulation / effective batch | - |

Reward functions (the contract):
```python
def correctness(completions, ground_truth, **kwargs):          # dataset columns arrive as kwargs
    return [1.0 if extract(c) == gt else 0.0 for c, gt in zip(completions, ground_truth)]

def fmt(completions, **kwargs):                                # conversational data: lists of messages
    return [1.0 if valid_json(c) else 0.0 for c in completions]  # return None for samples it does not judge

trainer = GRPOTrainer(model=MODEL, reward_funcs=[correctness, fmt], args=GRPOConfig(..., reward_weights=[1.0, 0.2]),
                      train_dataset=ds)   # ds: prompt (+ ground_truth column)
```
- Always accept `**kwargs`: TRL passes `prompts`, `completions`, `completion_ids`, `trainer_state`, logging callables and every dataset column except `prompt`. A narrow signature raises `TypeError`.
- Rewards sum across functions (weighted by `reward_weights`); `async def` reward functions run concurrently (good for judge or sandbox calls).
- Generation: `use_vllm=True` (install `trl[vllm]`); `vllm_mode="colocate"` is the default (shares GPUs; tune `vllm_gpu_memory_utilization`, sleep mode), `"server"` runs `vllm serve` on separate GPUs. With vLLM, importance-sampling correction for train/inference mismatch is on (`sequence_mask`).
- Tool-using rollouts: cap `max_tool_calling_iterations` (no limit by default).

## 4. Reading a GRPO run (symptom -> first checks)
| Metric / symptom | Meaning | Action |
|---|---|---|
| `frac_reward_zero_std` high (most groups all-0 or all-1) | no learning signal: prompts too hard or too easy | filter prompts to those the model solves sometimes (pass rate between ~10% and ~90% at G=8, rule of thumb); raise temperature slightly |
| `completions/clipped_ratio` high | answers cut at `max_completion_length` and scored as failures | raise the length, or `mask_truncated_completions=True` |
| Reward climbs, task eval flat | reward hacking (format points without correctness, test gaming) | read 20 completions; make the correctness reward dominant; add negative checks |
| `completions/mean_length` grows without accuracy gains | length bias | `loss_type="dr_grpo"`, length penalty reward |
| `entropy` collapses early | exploration gone, outputs identical within groups | higher temperature, `entropy_coef` / adaptive entropy, fewer `num_iterations` |
| `clip_ratio/*` high | updates constantly clipped: LR too high or `num_iterations` too many | lower LR; `num_iterations=1` |
| General skills drop | drift with `beta=0` | small `beta`, mix SFT replay, shorter run |

## 5. Expert moves
- Write the verifier before anything else and unit-test it on 50 hand-labelled completions: a reward bug is learned perfectly.
- Separate format reward (small weight) from correctness reward (dominant), or the model maximizes format.
- Hold out prompts from the same distribution and evaluate pass@1 with the serving template every N steps; training reward is not an eval.
- Rejection-sampling SFT first (sample G, keep passing ones, SFT on them): cheap, stable, and often most of the gain; RL afterwards polishes.
- Log 5 full completions per eval step to disk; most RL failures are obvious in text before they show in curves.
- Budget compute in generated tokens: steps x prompts per step x G x mean completion length; generation dominates GRPO wall time.

## Sources
- TRL GRPO Trainer docs (v1.20.0) - https://huggingface.co/docs/trl/grpo_trainer
- TRL `GRPOConfig` source (defaults) - https://github.com/huggingface/trl/blob/main/trl/trainer/grpo_config.py
- TRL DPO Trainer docs - https://huggingface.co/docs/trl/dpo_trainer
