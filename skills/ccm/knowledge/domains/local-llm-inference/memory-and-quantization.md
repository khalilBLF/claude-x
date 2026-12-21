# Memory math and quantization formats

> Read when: deciding which model and quant fit a GPU/Mac/CPU box, estimating KV cache for a context length and concurrency, choosing between GGUF K-quants, IQ quants, AWQ, GPTQ, FP8 or MLX, making your own quant (imatrix), or offloading layers/experts to CPU. Verified: 2026-12-19 (llama.cpp quantize README, Ollama FAQ, llama.cpp server README; PyPI: llmcompressor 0.16.0, gptqmodel 7.15.0, autoawq 0.2.9 last released 2025-05).

## 1. Weights
`GB ~= params (billions) x bits_per_weight / 8`

GGUF bits per weight measured on Llama-3.1-8B (llama.cpp quantize README):
| Quant | bpw | 8B size (GiB) | tg tok/s in that table | Use |
|---|---|---|---|---|
| F16 | 16.0 | 14.96 | 29 | master copy, reference quality |
| Q8_0 | 8.50 | 7.95 | 51 | near-lossless; embeddings/small models |
| Q6_K | 6.56 | 6.14 | 59 | quality-first when memory allows |
| Q5_K_M | 5.70 | 5.33 | 67 | good balance |
| Q4_K_M | 4.89 | 4.58 | 72 | default sweet spot |
| IQ4_XS | 4.46 | 4.17 | 78 | slightly smaller than Q4_K_M, needs imatrix to shine |
| IQ3_M | 3.76 | 3.52 | 70 | memory-starved; test quality |
| Q2_K / IQ2_* | 2.4-3.2 | 2.2-3.0 | ~80 | last resort; large quality loss |
Token generation speed rises as size falls because decode is bandwidth bound; prompt processing speed depends more on compute.

Rough totals at Q4_K_M (weights only): 3-4B ~2-2.5 GB, 7-9B ~4.5-5.5 GB, 12-14B ~7-9 GB, 27-32B ~16-20 GB, 70B ~40-43 GB. Add KV cache and 0.5-1.5 GB runtime.

## 2. KV cache
`bytes per token = 2 (K and V) x n_layers x n_kv_heads x head_dim x bytes_per_element`
Read `n_layers` (`num_hidden_layers`), `n_kv_heads` (`num_key_value_heads`), `head_dim` (or hidden_size / num_attention_heads) from `config.json` or GGUF metadata.

| Model shape | Per token f16 | 8k ctx | 32k ctx | 128k ctx |
|---|---|---|---|---|
| 32 layers, 8 KV heads, dim 128 (Llama-3.1-8B class) | 128 KiB | 1 GiB | 4 GiB | 16 GiB |
| 80 layers, 8 KV heads, dim 128 (70B class) | 320 KiB | 2.5 GiB | 10 GiB | 40 GiB |
Multiply by concurrent sequences (Ollama: `OLLAMA_NUM_PARALLEL`; llama.cpp: slots; vLLM pages it dynamically but the pool is fixed by `--gpu-memory-utilization`). KV q8_0 halves it, q4_0 quarters it (Ollama: `OLLAMA_KV_CACHE_TYPE`, needs flash attention; llama.cpp `-ctk/-ctv`; vLLM `--kv-cache-dtype fp8`). Sliding-window and hybrid-attention models (some Gemma, Qwen3-Next style) need less: trust the engine's reported KV size over the formula.

## 3. Formats by engine
| Format | Engines | Notes |
|---|---|---|
| GGUF (K-quants, IQ-quants) | llama.cpp, Ollama, LM Studio, llama-cpp-python | single file, CPU+GPU split, metadata includes chat template |
| AWQ (4-bit, activation-aware) | vLLM, SGLang | good for GPU serving; AutoAWQ's last PyPI release is 2025-05: new quants usually via LLM Compressor |
| GPTQ | vLLM, SGLang, GPTQModel (7.15.0) | 4/8-bit, calibration data matters |
| FP8 (W8A8) | vLLM, SGLang on Hopper/Ada+ | near-lossless, fast on modern GPUs; LLM Compressor 0.16.0 produces it |
| bitsandbytes 4-bit/8-bit | transformers, vLLM (limited) | convenient for experiments and QLoRA, slower for serving |
| MLX (4/8-bit) | mlx-lm on Apple Silicon | `mlx_lm.convert --model <hf> -q`; community `mlx-community/*` repos |
| EXL3 | ExLlamaV3 (1.7.4) | NVIDIA, single-user speed focus |

## 4. Making your own GGUF quant
```bash
python convert_hf_to_gguf.py ./merged --outtype bf16 --outfile model-bf16.gguf
llama-imatrix -m model-bf16.gguf -f calib.txt -o imatrix.dat        # calib text in your languages (Arabic, French...)
llama-quantize --imatrix imatrix.dat model-bf16.gguf model-Q4_K_M.gguf Q4_K_M
```
- Always from 16/32-bit; `--allow-requantize` degrades quality.
- Keep vision projectors (mmproj) in bf16/q8.
- `--leave-output-tensor` keeps `output.weight` unquantized for a little quality at some size.
- `--target-size` / `--target-bpw` pick types to hit a budget.
- Calibration text from your real domain and languages: generic English calibration can hurt Arabic.

## 5. Quality check for a quant (do not trust vibes)
1. Perplexity or KL divergence vs the bf16 model on your own text (`llama-perplexity`, with `--kl-divergence` against saved base logits).
2. Your task eval (20-100 prompts) through the real server: exact-match/structured checks plus a few judged answers; include Arabic and code if users need them.
3. Tool-calling and JSON validity rate: small quants break formats before they break prose.

## 6. When it does not fit
| Option | Cost |
|---|---|
| Smaller quant (Q4_K_M -> IQ4_XS -> IQ3_M) | quality, mostly for low-resource languages and reasoning |
| Shorter context / fewer parallel slots | features |
| KV cache q8_0 | small quality cost, usually negligible |
| Partial GPU offload (`-ngl N`, Ollama automatic split) | speed drops toward CPU speed as more layers leave the GPU |
| MoE: keep expert tensors in RAM, attention on GPU (llama.cpp tensor overrides; see server README for the current flags) | good speed for big MoE if RAM bandwidth is decent |
| Smaller model | capability |
CPU-only decode speed ~ RAM bandwidth / model bytes: dual-channel DDR5 (~60-90 GB/s) with a 4.6 GB model gives on the order of 10-15 tok/s at best.

## 7. Apple Silicon notes
- Unified memory is shared; macOS caps GPU-wired memory: raise with `sudo sysctl iogpu.wired_limit_mb=N` (N above model size, below total RAM; resets on reboot; needs macOS 15+ for MLX wiring).
- MLX: `--max-kv-size` gives a rotating fixed-size KV cache (less RAM, lower quality on long inputs); `mlx_lm.cache_prompt` saves a reusable prefix cache.
- Bandwidth differs by chip tier (base vs Pro vs Max vs Ultra); it predicts decode speed better than core count.

## Sources
- llama.cpp quantize README - https://github.com/ggml-org/llama.cpp/blob/master/tools/quantize/README.md
- llama.cpp server README (KV cache types, fit) - https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md
- Ollama FAQ (KV cache type, parallel memory) - https://docs.ollama.com/faq
- mlx-lm README - https://github.com/ml-explore/mlx-lm
- PyPI JSON API for llmcompressor, gptqmodel, autoawq, exllamav3 (checked 2026-12-19)
