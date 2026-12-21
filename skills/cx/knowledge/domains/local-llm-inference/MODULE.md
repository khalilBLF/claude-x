# Local LLM inference

> Load when: running open-weight models on own hardware: llama.cpp (`llama-server`, GGUF), Ollama (`Modelfile`, `OLLAMA_*`), vLLM, SGLang, LM Studio, MLX (`mlx_lm`), `llama-cpp-python`; quantization (GGUF Q4_K_M/IQ, AWQ, GPTQ, FP8), VRAM/RAM sizing, context length cost, batching/throughput, OpenAI-compatible local servers, home servers, a local voice "Jarvis" assistant. Skip when: hosted APIs (`ai-llm-apps`), training (`llm-finetuning`), retrieval design (`rag-systems`), GPU kernels (`numerical-gpu`). Verified: 2026-12-21.

## Inspect first
- Hardware: `nvidia-smi` (VRAM, driver), `rocm-smi`, Apple `sysctl hw.memsize` + chip; CPU cores/AVX; RAM; disk speed (model load time).
- What serves today and how it is started: compose files, systemd units, `ollama ps`, `curl localhost:11434/api/ps`, `llama-server` flags, `vllm serve` flags. Which port, which interface (`127.0.0.1` vs `0.0.0.0`), any auth.
- Model files: format (GGUF / safetensors / AWQ / GPTQ / MLX), quant type, size on disk, context length in metadata, chat template present?
- Workload: concurrent users, prompt length (RAG/agents = long), output length, latency target (time to first token, tokens/s), languages (Arabic costs more tokens).
- Versions: `pip show vllm sglang mlx-lm llama-cpp-python ollama`; `llama-server --version`; `ollama -v`. Defaults moved in 2025-2026 (ports, auto-fit, flash attention auto); installed version beats memory.

## Defaults
| Situation | Default (verified 2026-12-21) | Notes |
|---|---|---|
| Single user, laptop/desktop, any OS | Ollama or llama.cpp `llama-server` with GGUF Q4_K_M | Q5_K_M/Q6_K when memory allows; Q8_0 ~ lossless |
| Apple Silicon | MLX (`mlx` 0.33.0, `mlx-lm` 0.32.2) or llama.cpp Metal | raise wired memory for big models (`sudo sysctl iogpu.wired_limit_mb=N`) |
| Many concurrent users, NVIDIA | vLLM 0.35.0 (`vllm serve`) | FP8/AWQ/GPTQ weights; tensor parallel across GPUs |
| Agent/RAG workloads with shared prefixes, structured output | SGLang 1.0.1 (radix prefix cache) | default port 30000 |
| GUI for non-developers | LM Studio (`lms server start`, `http://localhost:1234`, no auth unless a token is enabled) | not for multi-user production |
| Python in-process | `llama-cpp-python` 0.3.38 | set `n_ctx` (default 512!) and `n_gpu_layers` (default 0 = CPU) |
| API shape | OpenAI-compatible `/v1/chat/completions` from every engine | vLLM also serves `/v1/messages`, `/v1/responses`, `/v1/embeddings` |
| Exposure | bind `127.0.0.1`; remote access via VPN (WireGuard/Tailscale) or reverse proxy with auth | never publish 11434/8000/8080 to the internet |

## Rules
1. Size before you download: weights (bits per weight x params) + KV cache (per token x context x parallel sequences) + runtime overhead must fit in VRAM (or unified memory) with 10-15% headroom; otherwise layers spill to CPU and speed collapses.
2. Set context length explicitly on every engine (Ollama default 4096, `llama-cpp-python` 512, vLLM/SGLang/llama.cpp take the model's maximum, which can exhaust memory), because a silent default truncates long prompts or wastes memory.
3. Remember parallelism multiplies KV memory: Ollama RAM scales with `OLLAMA_NUM_PARALLEL x OLLAMA_CONTEXT_LENGTH`; llama.cpp splits/sizes KV per slot.
4. Use the model's own chat template (GGUF metadata with `--jinja`, vLLM `--chat-template` when the model lacks one) and its recommended sampling settings, because template mismatch and wrong stop tokens are the top "local model is dumb" cause.
5. Quantize from 16-bit sources, never requantize a quantized file; keep the bf16/f16 master.
6. Never expose an inference server without auth: Ollama has none; vLLM/SGLang/llama.cpp take `--api-key`, but put a reverse proxy with TLS and auth or a VPN in front anyway.
7. Load the model once per process (server or global), never per request.
8. Pin model files by hash/revision and Ollama tags (`qwen3:8b-q4_K_M`, not bare `qwen3`) so upgrades are deliberate.
9. Benchmark on your prompts and hardware (TTFT, tokens/s at your concurrency) before choosing quant/engine; report numbers with hardware, quant, context, batch.
10. Tool calling on local models: enable the engine's parser (`vllm --enable-auto-tool-choice --tool-call-parser <family>`, SGLang `--tool-call-parser auto`, llama.cpp `--jinja`), validate arguments in code, and keep the toolset small (5-10 tools).

**Expert moves.** (a) Decode is memory-bandwidth bound: tokens/s ceiling ~ bandwidth / bytes read per token (weights of active params + KV); a 4.6 GB Q4_K_M 8B on ~1 TB/s caps near 200 tok/s, expect 50-70% of it. (b) MoE models need all experts in memory but read only active ones per token: big MoE on modest GPU + lots of RAM can beat a dense model of the same quality. (c) Prefer a bigger model at Q4_K_M over a smaller one at Q8_0 at equal memory, down to ~3.5-4 bpw; below that (IQ3/IQ2) quality falls off fast, especially for Arabic and code. (d) Quantize the KV cache to q8_0 (needs flash attention) before shrinking context or weights. (e) Long context is the hidden cost: 128k tokens of KV for an 8B model is ~16 GiB at f16. (f) For many users, continuous batching (vLLM/SGLang) gives several times the aggregate throughput of Ollama-style per-model queues. (g) Keep prompts prefix-stable (system + tools first) so prefix caching hits. (h) Measure Arabic quality of a quant separately: small quants hurt low-resource languages first. (i) Big MoE on one consumer GPU: keep attention and shared layers on the GPU and push expert tensors to RAM (`llama-server --n-cpu-moe N` / `--cpu-moe`), raising N until it fits; far faster than dropping whole layers with `-ngl`. (j) Single-user latency: add speculative decoding (n-gram first, it needs no draft model) before buying hardware; batch-heavy servers gain less.

## Patterns
**Memory estimate:**
```text
weights_GB  = params_B x bits_per_weight / 8          # Q4_K_M ~4.9 bpw, Q5_K_M ~5.7, Q6_K ~6.6, Q8_0 ~8.5, F16 16
kv_bytes_per_token = 2 x n_layers x n_kv_heads x head_dim x bytes_per_elem   # f16=2, q8_0~1
kv_GB = kv_bytes_per_token x context_tokens x parallel_sequences / 1e9
total ~= weights_GB + kv_GB + 0.5-1.5 GB runtime (+ vision projector if any)
Llama-3.1-8B: 32 layers x 8 kv heads x 128 dim -> 128 KiB/token at f16 -> 8k ctx = 1 GiB, 128k = 16 GiB
```
**llama.cpp server (current README):**
```bash
llama-server -hf <user>/<repo>-GGUF:Q4_K_M -c 16384 -np 2 --host 127.0.0.1 --port 8080 \
  --api-key-file /etc/llm/key -fa on -ctk q8_0 -ctv q8_0 --metrics
```
Default port is now 9931 (older docs 8080): always pass `--port`. `-ngl` defaults to auto and `--fit on` sizes layers/context to free memory (margin `--fit-target`, 1024 MiB); `-c 0` = model's context; `--jinja` on by default.

**Ollama service settings (env, systemd override or compose):**
```text
OLLAMA_HOST=127.0.0.1:11434   OLLAMA_CONTEXT_LENGTH=16384   OLLAMA_NUM_PARALLEL=2
OLLAMA_FLASH_ATTENTION=1      OLLAMA_KV_CACHE_TYPE=q8_0      OLLAMA_KEEP_ALIVE=30m
```
Per request: `options: {"num_ctx": 16384}`; `keep_alive` overrides the 5-minute default unload.

**vLLM (multi-user):**
```bash
vllm serve Qwen/Qwen3-8B-AWQ --host 127.0.0.1 --port 8000 --api-key "$VLLM_API_KEY" \
  --max-model-len 32768 --gpu-memory-utilization 0.90 --kv-cache-dtype fp8 \
  --enable-auto-tool-choice --tool-call-parser hermes --served-model-name local-qwen
```
`--gpu-memory-utilization`: unset = 1.0 with the extensible KV cache (default on CUDA/ROCm, sized from measured memory), 0.92 otherwise; set it below 1 whenever another process (a second engine, an embedder, a desktop) shares the GPU. `--max-model-len auto` picks the longest context that fits. Use the tool parser for your model family (vLLM docs list them).

**Speculative decoding (lossless with the standard sampler):** helps single-user and low-QPS latency most. vLLM: `--speculative-config '{"method": "ngram", "num_speculative_tokens": 4, "prompt_lookup_min": 2, "prompt_lookup_max": 5}'` (no draft model; good for RAG/code where output copies input) or `"method": "draft_model"` / EAGLE / MTP heads for bigger gains. llama.cpp: `-md <small-draft.gguf>` from the same tokenizer family, `--spec-draft-n-max` (default 3). Measure acceptance and tokens/s at your concurrency; at high load it can cost throughput.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Model ignores the start of long documents | context default (Ollama 4096, llama-cpp-python 512) truncates | set `num_ctx` / `OLLAMA_CONTEXT_LENGTH` / `n_ctx` |
| Very slow (1-5 tok/s) on a GPU box | layers on CPU (`n_gpu_layers=0`, VRAM overflow), container without GPU | check `ollama ps` (CPU/GPU split), `nvidia-smi` during gen; fit model or smaller quant |
| OOM when second user connects | KV for parallel slots | fewer parallel, KV q8_0, shorter context |
| Gibberish, endless output, role tags in text | wrong chat template/stop tokens, requantized file | `--jinja`/model template; re-download proper GGUF |
| vLLM fails at start: KV cache too small | `--max-model-len` = model max (e.g. 128k) | set `--max-model-len` to need (or `auto`); FP8 KV |
| vLLM OOM or second GPU process dies | utilization defaults to 1.0 with the extensible KV cache | set `--gpu-memory-utilization` explicitly (fractions summing < 1) |
| Python app on a GPU box at CPU speed | `llama-cpp-python` `n_gpu_layers` default 0 or CPU-only wheel | `n_gpu_layers=-1`, CUDA/Metal build, check load log |
| Client gets "connection refused" on 8080 | current `llama-server` default port is 9931 | pass `--port` explicitly |
| Tool calls returned as plain text | parser not enabled / wrong family | `--enable-auto-tool-choice --tool-call-parser <family>` |
| Cold first request takes 30+ s | model unloaded (keep-alive), disk load | `keep_alive`, preload at boot, fast disk |
| Strangers using your GPU | port published on 0.0.0.0 without auth | bind localhost, VPN/proxy with auth, firewall |
| Mac: huge model swaps, slow | wired memory limit | `iogpu.wired_limit_mb`, smaller quant |

## Security
- No auth by default (Ollama) or optional auth (others): bind loopback; remote access over VPN or authenticated TLS proxy; rate limit.
- `OLLAMA_ORIGINS=*` lets any website in the user's browser call the local API: keep the default list, add exact origins.
- Model files are code-adjacent supply chain: GGUF from trusted publishers, pinned hashes; safetensors over pickles; no `--trust-remote-code` without review.
- Local does not mean private if logs, proxies or telemetry ship prompts out; check each component.
- Home assistant tools (locks, garage, purchases) need explicit confirmation and an allowlist (`home-server-jarvis.md`).

## Performance
Measure: TTFT, output tokens/s per stream, aggregate tokens/s at target concurrency, GPU util, memory. Tools: `llama-bench`, `vllm bench serve`, `/metrics` endpoints (llama.cpp `--metrics`, vLLM `/metrics`), `ollama ps`. Levers in order: everything on GPU; right quant; flash attention + KV q8_0; context sized to need; prefix-stable prompts; batching engine for concurrency; speculative decoding where supported; bigger GPU memory bandwidth.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Server up, model loaded | `curl -s 127.0.0.1:<port>/v1/models` | PASS/FAIL |
| Chat works with template | `curl` a chat completion with a system + user message; no role tags in output, stops cleanly | PASS/FAIL |
| Context really set | send a prompt of N tokens with a fact at the start, ask for it | PASS/FAIL |
| GPU offload | `ollama ps` shows 100% GPU / `nvidia-smi` memory and util during generation | PASS/FAIL |
| Not exposed | `ss -ltnp` shows 127.0.0.1 binds; from another host the port is closed | PASS/FAIL |
| Throughput | `llama-bench` or `vllm bench serve` at target concurrency, numbers recorded | PASS/NOT_RUN(unavailable) |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain local-llm-inference` | PASS/FAIL |
No GPU in the cloud sandbox: GPU numbers are NOT_RUN(unavailable); a tiny GGUF on CPU can prove wiring.

## Review checklist
- [ ] Memory math done (weights + KV x parallel + overhead) with headroom.
- [ ] Context set explicitly everywhere; parallel slots accounted for.
- [ ] Chat template and stop tokens from the model; tool parser enabled if tools used.
- [ ] Bound to localhost or behind VPN/auth proxy; no wildcard origins.
- [ ] Model loaded once; keep-alive and preload decided.
- [ ] Model tags/hashes pinned; quant chosen by measurement incl. Arabic prompts.
- [ ] Benchmarks recorded with hardware/quant/context/concurrency.

## Go deeper
- `memory-and-quantization.md`: open for VRAM/RAM math per model size, KV cache formula and tables, quant formats (GGUF K/IQ types, imatrix, AWQ, GPTQ, FP8, MLX), quality checks, CPU/MoE offload.
- `serving-engines.md`: open for engine-by-engine flags and traps (llama.cpp, Ollama, vLLM, SGLang, MLX, LM Studio, llama-cpp-python), OpenAI-compatible clients, batching, benchmarking, multi-GPU.
- `home-server-jarvis.md`: open for running a home inference server (hardware tiers, systemd/compose, remote access, monitoring) and a local voice assistant with tools.

## Sources
- llama.cpp server README - https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md
- llama.cpp quantize README (bpw table) - https://github.com/ggml-org/llama.cpp/blob/master/tools/quantize/README.md
- Ollama FAQ - https://docs.ollama.com/faq
- vLLM engine args - https://docs.vllm.ai/en/latest/configuration/engine_args.html ; online serving - https://docs.vllm.ai/en/latest/serving/online_serving/ ; tool calling - https://docs.vllm.ai/en/latest/features/tool_calling.html ; speculative decoding - https://docs.vllm.ai/en/latest/features/speculative_decoding/
- LM Studio REST quickstart (port 1234, optional token) - https://lmstudio.ai/docs/developer/rest/quickstart
- Ollama releases (v0.40.21, 2026-12-04) - https://github.com/ollama/ollama/releases
- SGLang server arguments - https://docs.sglang.io/advanced_features/server_arguments.html
- mlx-lm README - https://github.com/ml-explore/mlx-lm
- llama-cpp-python API reference - https://llama-cpp-python.readthedocs.io/en/latest/api-reference/
