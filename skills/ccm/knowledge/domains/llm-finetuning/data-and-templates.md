# Training data and chat templates

> Read when: building or cleaning a fine-tuning dataset, choosing a dataset format, deduplicating, checking contamination, generating synthetic data, or debugging chat templates, loss masks, EOS/BOS and padding. Verified: 2026-12-19 (TRL 1.20.0 docs, PEFT 0.22.0).

## 1. Formats TRL accepts (pick one per dataset)
| Format | Row shape | Loss by default |
|---|---|---|
| LM, standard | `{"text": "..."}` | whole sequence |
| LM, conversational | `{"messages": [{"role": "user", ...}, {"role": "assistant", ...}]}` | whole sequence; `assistant_only_loss=True` for assistant turns only |
| Prompt-completion, standard | `{"prompt": "...", "completion": "..."}` | completion only (`completion_only_loss=None` default) |
| Prompt-completion, conversational | `{"prompt": [messages], "completion": [messages]}` | completion only |
| Pre-tokenized | `input_ids` (+ optional `labels` with -100) | as labelled |

Conversational data gets the chat template applied automatically. Prefer prompt-completion for single-turn tasks (masking is automatic) and `messages` + `assistant_only_loss=True` for multi-turn. `assistant_only_loss` needs `{% generation %}...{% endgeneration %}` in the template; TRL patches known families (Qwen3), otherwise supply a template with them via `chat_template_path`.

Tool-calling SFT: keep tool calls and tool results as structured messages (`tool_calls`, role `tool`) and let the template render them; hand-written "<tool>" strings will not match what the serving engine's tool parser expects (vLLM `--tool-call-parser`, llama.cpp `--jinja`).

## 2. Cleaning pipeline (order matters)
1. **Normalize**: Unicode NFC (NFKC only if you accept it changing Arabic presentation forms), strip control chars, unify newlines. Keep Arabic diacritics if outputs must carry them.
2. **Filter**: empty/near-empty answers, answers that are refusals you do not want learned, wrong language, broken JSON in structured targets (validate with the same schema the app uses), samples longer than `max_length` (or raise it).
3. **Scrub**: secrets (key patterns, `Authorization:` lines), emails, phone numbers, national IDs; replace with typed placeholders (`<EMAIL>`), not deletion, so the format survives.
4. **Exact dedup**: hash of normalized (lowercased, whitespace-collapsed) text of the whole sample and of the prompt alone (same prompt with different answers = label noise; keep the best answer).
5. **Near dedup**: MinHash LSH over word 5-grams, Jaccard threshold around 0.8 (tune by reading pairs just above and below). Tools: `datatrove` 0.11.0 (MinHash pipeline stages), `datasketch`.
6. **Split**: by source unit (conversation id, customer, document) after dedup. Fix the eval split forever; version it.
7. **Contamination**: n-gram overlap (e.g. 13-grams) between train and every eval/benchmark set you will report; drop overlapping train rows, never eval rows.
8. **Balance**: cap per-template/per-source counts so one generator or one customer does not dominate; check label/intent distribution against production traffic.

Read 50 random samples after every pipeline change. Most fine-tune failures are visible in the data before training.

## 3. Synthetic data that does not poison the model
- Define dimensions (intent x difficulty x language/dialect x edge case), hand-write 20-50 seeds, then generate; review a sample of every batch.
- Generate inputs from real distributions (anonymized logs) when possible; generate outputs with the strongest model you may use, then filter with code checks (schema valid, cites given source, correct language) and an LLM judge validated on human labels.
- Distillation from a hosted API: check that provider's terms on training models with its outputs before you start. Some open-weight licences (e.g. Llama's) also attach obligations to models trained on their outputs.
- Mark synthetic rows (`source: synthetic-v3`) so you can ablate them; never put synthetic rows in the eval set you use to decide shipping.
- Darija/Arabizi: models generate MSA when asked for Darija; seed with real Darija examples (Arabic and Latin script), and have a native speaker review a sample.

## 4. Chat template traps (most "fine-tune made it worse" bugs)
| Trap | Symptom | Fix |
|---|---|---|
| Train and serve templates differ (Ollama `TEMPLATE`, GGUF metadata, vLLM `--chat-template`) | good offline eval, bad app | export the tokenizer's template with the model; test the served endpoint with the eval set |
| Double BOS: `apply_chat_template(tokenize=False)` then `tokenizer(text)` adds BOS again | slight but real quality loss | `tokenizer(text, add_special_tokens=False)` or `apply_chat_template(tokenize=True)` |
| No generation prompt at inference | model continues the user turn | `add_generation_prompt=True` for inference only (never for training samples) |
| pad = eos with `DataCollatorForLanguageModeling` | never stops (EOS labels set to -100) | real pad token or TRL's collator; inspect labels |
| Base model without a template | random role formatting | set `chat_template_path` (e.g. the instruct sibling's template) and use it everywhere |
| Thinking models (Qwen3 `enable_thinking`, reasoning tags) | tuned model forgets to think or leaks tags | train with the same thinking mode you serve; keep or strip reasoning consistently |
| System prompt in training but not at serving (or reverse) | style drift | train with the production system prompt (or a few variants of it) |
| Truncation cuts the answer end (`truncation_mode="keep_start"`) | model learns to stop mid-sentence | drop or split long samples; raise `max_length` |

Check by printing one rendered sample and its label mask:
```python
batch = trainer.data_collator([trainer.train_dataset[0]])
ids, labels = batch["input_ids"][0], batch["labels"][0]
print(tok.decode(ids))                                   # full rendered sample
print(tok.decode(ids[labels != -100]))                   # only what is learned: assistant text + end-of-turn
```
The second print must contain the assistant answer and its end-of-turn token, and nothing from system/user turns.

## 5. Tokens, padding and new tokens
- `pad_token` must be set; TRL falls back to EOS, which is safe with TRL's own collator (padding masked by attention), not with the plain LM collator.
- Adding special tokens: resize embeddings and train them (`trainable_token_indices` in LoRA, or `modules_to_save=["embed_tokens","lm_head"]` at large memory cost); prefer existing reserved tokens of the model family when they exist.
- Measure lengths in tokens of the target tokenizer; Arabic often costs more tokens per word than English, so a `max_length` set from English samples truncates Arabic ones.

## 6. How much data
| Task | Clean examples that usually suffice for LoRA SFT |
|---|---|
| Output format / JSON shape | a few hundred |
| Style, tone, dialect | 1,000-5,000 |
| Narrow classification/extraction | 1,000+ per frequent class, more for rare classes |
| New domain language (continued pretraining) | millions of tokens; usually not worth it vs RAG |
Quality, coverage of edge cases and label consistency matter more than count; one wrong pattern repeated 200 times is learned perfectly.

## Sources
- TRL dataset formats and SFT options - https://huggingface.co/docs/trl/sft_trainer
- PEFT trainable tokens and LoRA options - https://huggingface.co/docs/peft/developer_guides/lora
- Unsloth train-on-responses-only notes - https://unsloth.ai/docs/get-started/fine-tuning-llms-guide/lora-hyperparameters-guide
