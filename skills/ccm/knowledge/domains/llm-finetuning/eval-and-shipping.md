# Evaluating, shipping and licensing a fine-tune

> Read when: deciding whether a fine-tune is better, running lm-evaluation-harness, using an LLM judge on fine-tune outputs, diagnosing overfitting or forgetting, merging/exporting/serving adapters, or checking base-model licence obligations. Verified: 2026-12-19 (lm-eval 0.4.13 on PyPI, harness interface docs, PEFT 0.22.0).

## 1. Three layers of evaluation
1. **Task eval (decides shipping)**: held-out real inputs from the target use, scored by code checks first (schema valid, field accuracy, exact match, citation present, language correct), then a validated judge for the rest. Compare: base model, base + best prompt, frontier model + prompt, tuned model.
2. **Regression eval (catches forgetting)**: a handful of general tasks run through `lm_eval` on base vs tuned with identical settings. A drop of several points on general tasks with a gain on the task is a trade the product owner must accept explicitly.
3. **Serving eval (catches export bugs)**: the same task set sent to the real endpoint (vLLM / llama.cpp / Ollama) after merge + quantize. Quantization and template differences show up only here.

## 2. lm-evaluation-harness that gives comparable numbers
```bash
pip install "lm_eval[hf]"            # extras per backend: [vllm], [api]
lm_eval --model hf --model_args pretrained=./merged,dtype=bfloat16 \
  --tasks ifeval,gsm8k --apply_chat_template --batch_size auto \
  --log_samples --output_path runs/tuned --seed 0,1234,1234,1234
# same command with pretrained=<base> for the baseline; same harness version for both
lm_eval --model local-chat-completions --tasks gsm8k \
  --model_args model=my-model,base_url=http://127.0.0.1:8000/v1/chat/completions,num_concurrent=4 \
  --apply_chat_template      # tests the served model; chat-completions backends are generate-only (no loglikelihood tasks)
```
- `--apply_chat_template` for instruct/chat models; it auto-enables `--fewshot_as_multiturn`. Mixing templated and untemplated runs makes numbers incomparable.
- `--limit` is "for testing only": never report numbers from a limited run.
- `--log_samples` and read 20 failures: answer-extraction regexes often fail on a tuned model's new format, which looks like a capability drop.
- Pin the harness version and task versions in the report; task configs change between releases.
- Loglikelihood (multiple-choice) tasks need a backend that returns logprobs (`hf`, `vllm`, `local-completions`), not `local-chat-completions`.

## 3. LLM-as-judge on fine-tunes: pitfalls
- **Self-preference / teacher bias**: a judge from the same family as the distillation teacher prefers outputs that sound like the teacher. Use a different family or validate against human labels.
- **Position bias** in pairwise A/B: run both orders, count a win only when both agree.
- **Verbosity bias**: tuned models that got longer "win" without being better; add a length-controlled check or a rubric item for concision.
- **Reference leakage**: the judge sees the reference answer that is also in training data, so it rewards memorization. Keep judge references from the held-out split only.
- **Scale drift**: Likert 1-10 scores move with judge version; prefer binary checks per failure mode with 2-4 labelled examples, validated on 100+ human-labelled cases (TPR/TNR), judge model and prompt pinned. General method: domain `ai-llm-apps`, `evals.md`.
- **Noise**: sample N >= 3 generations per input when sampling is on; treat differences inside run-to-run spread as no change.

## 4. Overfitting and forgetting: diagnosis
| Signal | Meaning | Action |
|---|---|---|
| Train loss < ~0.2, eval loss rising | memorization | stop earlier (best checkpoint), fewer epochs, lower LR, more varied data |
| Loss drops in stairs at each epoch | the model is memorizing seen samples | 1 epoch, more data, dedup check |
| Outputs repeat training answers verbatim for new inputs | overfit or near-duplicate prompts | dedup prompts; higher dropout; fewer steps |
| Task up, general eval down sharply | catastrophic forgetting | lower r/alpha/LR, fewer steps, replay slice of general data, or accept with sign-off |
| Model stops following system prompt | trained without system prompts | include production system prompt in samples |
| Refuses more / less than base | refusal style learned from data | audit refusals in training set |

## 5. Merge, export, serve
- **Merge**: load the base in bf16 (not 4-bit), `PeftModel.from_pretrained(base, adapter).merge_and_unload()`, assign the result, save with the tokenizer (template included). Merging into quantized weights is lossy; repeated merge/unmerge accumulates error.
- **Export to GGUF**: convert the merged HF folder with llama.cpp's converter, then quantize from the 16-bit GGUF (never requantize a quantized file); keep an f16/bf16 GGUF as the master. Unsloth can save GGUF directly. Check the chat template embedded in the GGUF matches training.
- **Serve adapters without merging**: vLLM multi-LoRA (`--enable-lora`, request `model` = adapter name) or SGLang `--lora-paths`; one base GPU for many fine-tunes. Adapter rank above the server's max LoRA rank fails to load: check the server flag.
- **Ollama**: `FROM ./model.gguf` plus a `TEMPLATE`/`PARAMETER stop` matching the training template; or `ADAPTER` for a LoRA on a matching base.
- **Version the artifact**: adapter + base revision + tokenizer + template hash + eval report in one release folder; a model card stating data sources, intended use, known failure modes and the licence chain.

## 6. Base-model licences (read the LICENSE at your pinned revision; this table is orientation)
| Family (as of 2026-12) | Licence | Obligations that bite |
|---|---|---|
| Llama 4 | Llama 4 Community License (text verified 2026-12-21) | > 700M monthly active users: request a licence from Meta; display "Built with Llama"; keep the attribution in a "Notice" file; any model created, trained or fine-tuned with Llama materials **or their outputs** must start its name with "Llama"; Acceptable Use Policy incorporated by reference (read it for regional or use restrictions) |
| Gemma 4 | Apache-2.0 (Google, 2026-03) | keep licence and notices |
| Gemma 3 and earlier | Gemma Terms of Use | use restrictions must flow down to your users; models trained on Gemma synthetic outputs count as derivatives |
| Qwen3 | Apache-2.0 | notices |
| Qwen2.5 (some sizes, e.g. 72B) | Qwen License | 100M MAU threshold; attribution wording |
| Mistral Small 3.x | Apache-2.0 | notices; some Mistral models use a non-production licence |
| gpt-oss | Apache-2.0 + usage policy | notices |
Practical rules: record the licence of the base and of every dataset in the model card; a fine-tune does not remove upstream obligations; datasets with non-commercial licences (CC BY-NC) make the model unshippable commercially in most legal readings, so ask the user's legal owner rather than deciding.

## Sources
- lm-evaluation-harness README and CLI interface - https://github.com/EleutherAI/lm-evaluation-harness , https://github.com/EleutherAI/lm-evaluation-harness/blob/main/docs/interface.md
- PEFT merging caveats - https://huggingface.co/docs/peft/developer_guides/lora
- llama.cpp quantize README (requantize warning) - https://github.com/ggml-org/llama.cpp/blob/master/tools/quantize/README.md
- Gemma 4 Apache 2.0 announcement - https://opensource.googleblog.com/2026/03/gemma-4-expanding-the-gemmaverse-with-apache-20.html
- Llama 4 Community License text - https://raw.githubusercontent.com/meta-llama/llama-models/main/models/llama4/LICENSE
- Licence comparison for the non-Llama rows (facts only, third-party summary; read each LICENSE) - https://www.beri.net/article/open-weight-model-licenses-llama-gemma-4-apache-2-0-qwen-gpt-oss-mau-acceptable-use-checklist
