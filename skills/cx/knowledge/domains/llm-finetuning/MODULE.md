# LLM fine-tuning

> Load when: fine-tuning or adapting an open-weight LLM: SFT, LoRA/QLoRA/DoRA, DPO/GRPO, `trl`, `peft`, `unsloth`, `axolotl` YAML, `bitsandbytes`, chat templates for training, dataset prep/dedup, `lm_eval`, "fine-tune vs RAG", GPU memory for training, base-model licences. Skip when: serving a model (`local-llm-inference`), retrieval (`rag-systems`), classic PyTorch/tabular training (`data-ml`), calling hosted APIs (`ai-llm-apps`). Verified: 2026-12-21.

## Inspect first
- Versions: `python -c "import trl,peft,transformers,accelerate,bitsandbytes as b;print(trl.__version__,peft.__version__,transformers.__version__,accelerate.__version__,b.__version__)"`. TRL 1.x renamed/removed several 0.x args (`max_seq_length` -> `max_length`); installed version beats memory.
- Hardware: `nvidia-smi --query-gpu=name,memory.total,compute_cap --format=csv`. bf16 needs compute capability >= 8.0; FlashAttention-2/3 needs Ampere/Hopper+. Cloud sandbox: no GPU, so a CPU smoke test is the ceiling.
- Base model: repo id, pinned `revision`, `LICENSE` file, `tokenizer_config.json` `chat_template`, `generation_config.json` (EOS ids), context length.
- Data: row count, format (`messages` / `prompt`+`completion` / `text`), token-length histogram against `max_length`, duplicates, overlap with eval sets, PII.
- Existing evals: task-specific held-out set? baseline numbers for the untuned model and for a prompted frontier model?

## Defaults
| Choice | Default (verified 2026-12-19, PyPI) | When to deviate |
|---|---|---|
| Trainer | TRL 1.20.0 `SFTTrainer` + `SFTConfig`; transformers 5.27.1 | Unsloth 2026.12.13 for 1 GPU speed/VRAM; Axolotl 0.22.0 for YAML-driven multi-GPU runs |
| Adapter | PEFT 0.22.0 LoRA, `target_modules="all-linear"`, `r=16`, `lora_alpha=16..32`, dropout 0 | QLoRA (4-bit base) when bf16 weights do not fit; DoRA (`use_dora=True`) only if evals beat LoRA; full FT only with lots of data and GPUs |
| LR / epochs | 1e-4 to 2e-4 for LoRA (TRL SFT default 2e-5 is for full FT), 1-3 epochs, warmup 5-10%, cosine/linear | DPO and GRPO default 1e-6 (full weights); with LoRA start ~1e-5 |
| Effective batch | 16 (e.g. 2 x 8 accumulation) | smaller data -> 8 |
| Loss | only on assistant tokens: `assistant_only_loss=True` (messages) or prompt-completion data | continued pretraining: full sequence |
| Length | `max_length` set from the p99 of your token lengths (TRL default 1024 truncates) | packing (`packing=True`, `bfd`) for many short samples |
| Precision | bf16 weights (`model_init_kwargs={"dtype": torch.bfloat16}`; unset = float32) | fp16 only on pre-Ampere GPUs |
| Eval | own held-out task set + `lm_eval` 0.4.13 regression on a few general tasks | - |
| Preference | `DPOTrainer` (beta 0.1, sigmoid loss) on an instruct/SFT checkpoint with same-prompt pairs | `GRPOTrainer` only with a programmatic reward (G=8, `loss_type="dapo"`, beta 0); rejection-sampling SFT first |

## Rules
1. Write the eval set and score the baselines (base model, base + best prompt, frontier model + prompt) before building training data, because without them you cannot tell if the fine-tune helped.
2. Fine-tune for behaviour (format, style, dialect, tool-call shape, latency/cost of a smaller model); use RAG or tools for facts that change, because weights memorize facts unreliably and go stale.
3. Use the exact chat template of the model you train and the same template at serve time (TRL, vLLM, GGUF metadata, Ollama `TEMPLATE`), because a template mismatch looks like "the fine-tune made it worse".
4. Every training sample ends with the template's end-of-turn/EOS token and that token is in the loss, because a masked EOS gives a model that never stops.
5. Mask prompt/user/system tokens from the loss for chat SFT, because training on user turns teaches the model to write questions.
6. Dedup (exact + near-dup) before the train/eval split and check eval-set n-gram overlap, because duplicates across the split inflate scores and memorize.
7. Split by source unit (conversation, customer, document), never by row, for the same reason as rule 6.
8. Pin `revision` of base model and dataset, seeds, and library versions in the run record; save the adapter config and tokenizer with every checkpoint.
9. Keep the best checkpoint by eval metric, not the last; evaluate every N steps on a fixed slice.
10. Read the base model licence at the pinned revision before training and before shipping; some flow down to models trained on their outputs.
11. Never train on data you may not use (customer chats without consent, other vendors' API outputs whose terms forbid training); scrub PII and secrets first.
12. Report GPU runs that did not happen as NOT_RUN; a CPU smoke on a tiny model proves the pipeline, not the quality.

**Expert moves.** (a) A 300-2,000 example clean set beats 50k noisy rows for narrow tasks; read 50 samples by hand before training. (b) Overfit one batch first: loss -> ~0 in 50-100 steps proves masking/labels are wired. (c) Train loss < 0.2 with rising eval loss = memorization: cut epochs or LR before adding data. (d) Raise `r` only after LR and data are right; rank is rarely the bottleneck. (e) QLoRA for training, then merge the adapter into the bf16 base (not into 4-bit weights) before quantizing for serving. (f) Many task variants: serve one base + many LoRAs (vLLM multi-LoRA) instead of N merged models. (g) Mix a small replay slice of general instruction data when the tuned model must stay a generalist. (h) Compare tuned vs base on the same harness version, template and few-shot setting, or the delta is noise. (i) RL needs signal: if most GRPO groups score all-0 or all-1 (`frac_reward_zero_std` high), fix prompt difficulty before touching hyperparameters. (j) Unit-test reward functions on hand-labelled completions before training; a reward bug is learned perfectly.

## Patterns
**SFT + LoRA (TRL 1.x):**
```python
import torch
from datasets import load_dataset
from peft import LoraConfig
from trl import SFTConfig, SFTTrainer

ds = load_dataset("json", data_files={"train": "train.jsonl", "eval": "eval.jsonl"})  # {"messages": [...]}
cfg = SFTConfig(output_dir="out", max_length=2048, assistant_only_loss=True, packing=False,
                learning_rate=1e-4, num_train_epochs=2, per_device_train_batch_size=2,
                gradient_accumulation_steps=8, warmup_steps=20, lr_scheduler_type="cosine",
                eval_strategy="steps", eval_steps=50, save_steps=50, load_best_model_at_end=True,
                metric_for_best_model="eval_loss", seed=42,
                model_init_kwargs={"dtype": torch.bfloat16, "revision": "<commit-sha>"})
peft = LoraConfig(r=16, lora_alpha=32, target_modules="all-linear", lora_dropout=0.0, task_type="CAUSAL_LM")
SFTTrainer(model="Qwen/Qwen3-1.7B", args=cfg, train_dataset=ds["train"], eval_dataset=ds["eval"],
           peft_config=peft).train()
```
`assistant_only_loss` needs `{% generation %}` markers in the template; TRL patches known families (e.g. Qwen3), others need a template that has them (`chat_template_path`). QLoRA: pass a `BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_compute_dtype=torch.bfloat16)` as `quantization_config` in `model_init_kwargs`.

**Merge for export:** `merged = PeftModel.from_pretrained(base_bf16, "out/checkpoint-best").merge_and_unload()` then `merged.save_pretrained("merged")`; it is not in place (assign it). Then convert/quantize for serving (`local-llm-inference`).

**Decision: fine-tune or not**
| Need | First try | Fine-tune when |
|---|---|---|
| Answers from company docs | RAG with citations | never for the facts themselves |
| Strict JSON/tool-call shape | structured outputs / constrained decoding | small local model still breaks schema on evals |
| Tone, dialect (Darija), brand voice | system prompt + 5 examples | evals plateau below target |
| Cheaper/faster at volume | smaller model + prompt | small model fails evals, big model passes: distil (check teacher terms) |
| Classification/extraction | prompt a small model | > ~100k calls/day or latency SLO; an encoder classifier may beat an LLM |

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Model never stops, rambles into a new "User:" turn | EOS masked (pad = eos + LM collator) or missing from samples | separate pad token or TRL collator; check labels of one decoded sample |
| Tuned model worse than base in the app | serve-time template differs; double BOS; no generation prompt | same template everywhere; `add_generation_prompt=True`; `add_special_tokens=False` after templating |
| Loss stuck at ~same value | labels all -100 (masking too broad), LR 2e-5 with LoRA | inspect masks; LR 1e-4..2e-4 |
| Loss NaN / spikes | fp16 overflow, LR too high, bad samples (empty, huge) | bf16; lower LR; filter lengths |
| Great eval, bad production | eval duplicates of train, synthetic eval, contamination | dedup before split; real held-out traffic |
| General skills collapsed | too many epochs / LR, narrow data | fewer steps, replay slice, lower r/alpha |
| `TypeError: max_seq_length` | TRL 1.x rename | `max_length` |
| CUDA OOM at step 1 | seq length x batch, no gradient checkpointing, fp32 load | `dtype=bfloat16`, smaller batch + accumulation, QLoRA, Liger kernels |
| Merged model quality drop | merged into 4-bit weights | merge into bf16 base, quantize after |
| Answers truncated mid-JSON after tuning | samples longer than `max_length` cut their endings | raise `max_length` or drop long rows |
| GRPO `TypeError: ... unexpected keyword argument` | reward function without `**kwargs` | accept `**kwargs` (TRL passes dataset columns and state) |
| GRPO reward up, task eval flat | reward hacking or format reward dominating | read completions; correctness reward dominant; held-out pass@1 |
| DPO: chosen log-probs fall with rejected | displacement of probability mass | add `"sft"` to `loss_type` with `loss_weights`; lower LR/beta tuning |

## Security
- Base weights and datasets are supply chain: pin revisions, prefer `safetensors`, refuse `trust_remote_code=True` without review (domain `data-ml`, `security`).
- Training data leaks: models regurgitate rare strings; strip secrets, keys, emails, phone numbers; never train on other tenants' data for a shared model.
- `push_to_hub` defaults to the account/org visibility: set `hub_private_repo=True` for anything trained on private data.
- Poisoning: who can write to the training set? Review diffs of data like code; keep provenance per row.

## Performance
- Memory first (`memory-and-hyperparams.md`): bf16 LoRA ~2 bytes/param for weights; QLoRA ~0.5-0.6; full FT with AdamW ~16 bytes/param before activations.
- Levers in order: bf16, gradient checkpointing (TRL default on), packing or `padding_free` (FlashAttention only), Liger kernels (0.8.7), Unsloth on one GPU, shorter `max_length`, then more GPUs (FSDP/DeepSpeed via accelerate 1.16.0).
- Measure tokens/s and GPU util (`nvidia-smi dmon`); < 60% util usually means a dataloader or padding problem.

## Verify
| Check | Command / method | Verdict |
|---|---|---|
| Template + masking | decode one batch: print tokens with label != -100; EOS present, user text absent | PASS/FAIL |
| Overfit one batch | `max_steps=100` on 8 samples, loss -> near 0 | PASS/FAIL |
| CPU smoke | tiny model, `max_steps=5`, save + reload adapter, generate once | PASS/FAIL |
| Dedup/contamination | exact hash + MinHash dups = 0 across split; eval n-gram overlap report | PASS/FAIL |
| Task eval | held-out set, tuned vs baselines, N >= 3 seeds if judge-based | PASS/FAIL/NOT_RUN(unavailable) |
| Regression | `lm_eval --model hf --model_args pretrained=merged --tasks <few> --apply_chat_template --log_samples --output_path runs/` vs base | PASS/FAIL/NOT_RUN(unavailable) |
| Licence | `LICENSE` at pinned revision read; obligations listed in README | PASS/FAIL |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain llm-finetuning` | PASS/FAIL |
Full GPU training in the sandbox is NOT_RUN(unavailable): give the exact command and expected VRAM.

## Review checklist
- [ ] Baselines (base, prompted, frontier) scored on the same eval set before training.
- [ ] Data deduped before split; split by source unit; eval overlap checked.
- [ ] Template identical in training and serving; EOS in loss; prompt tokens masked.
- [ ] `max_length` covers p99 lengths; no silent truncation of answers.
- [ ] LR/epochs in LoRA ranges; best checkpoint by eval kept.
- [ ] Revisions, seeds, versions recorded; adapter + tokenizer saved together.
- [ ] Adapter merged into bf16 base before quantization.
- [ ] Licence obligations (naming, attribution, MAU caps, use policy) met.
- [ ] Private data -> private hub repo; PII scrubbed.

## Go deeper
- `data-and-templates.md`: open for dataset formats, cleaning, dedup (MinHash), contamination checks, chat templates, masking, EOS/BOS traps, synthetic data.
- `memory-and-hyperparams.md`: open for GPU memory math, LoRA vs QLoRA vs DoRA vs full, hyperparameter tables, packing, multi-GPU, Unsloth/Axolotl specifics.
- `eval-and-shipping.md`: open for lm-eval-harness usage, LLM-as-judge pitfalls, overfitting/forgetting diagnosis, merging, export, multi-LoRA serving, base-model licences.
- `preference-and-rl.md`: open for DPO and GRPO (RL with verifiable rewards): TRL defaults, reward-function contract, vLLM generation, reading `frac_reward_zero_std`/`clipped_ratio`/entropy, reward hacking.

## Sources
- TRL SFTTrainer docs (v1.20.0) - https://huggingface.co/docs/trl/sft_trainer
- TRL GRPO and DPO docs - https://huggingface.co/docs/trl/grpo_trainer , https://huggingface.co/docs/trl/dpo_trainer
- Llama 4 licence text - https://raw.githubusercontent.com/meta-llama/llama-models/main/models/llama4/LICENSE
- PEFT LoRA developer guide - https://huggingface.co/docs/peft/developer_guides/lora
- Unsloth LoRA hyperparameters guide - https://unsloth.ai/docs/get-started/fine-tuning-llms-guide/lora-hyperparameters-guide
- lm-evaluation-harness CLI - https://github.com/EleutherAI/lm-evaluation-harness/blob/main/docs/interface.md
- Axolotl getting started - https://docs.axolotl.ai/docs/getting-started.html
- Gemma 4 under Apache 2.0 - https://opensource.googleblog.com/2026/03/gemma-4-expanding-the-gemmaverse-with-apache-20.html
- Package versions: PyPI JSON API `https://pypi.org/pypi/<name>/json` (checked 2026-12-19)
