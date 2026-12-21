# Serving engines: flags, traps, clients, benchmarks

> Read when: configuring or debugging llama.cpp `llama-server`, Ollama, vLLM, SGLang, MLX, LM Studio or llama-cpp-python; pointing an OpenAI-compatible client at a local server; tuning concurrency/batching; benchmarking; multi-GPU. Verified: 2026-12-19 (llama.cpp server README, Ollama FAQ, vLLM docs, SGLang server args, mlx-lm README, llama-cpp-python API; PyPI vllm 0.35.0, sglang 1.0.1, mlx-lm 0.32.2, llama-cpp-python 0.3.38, ollama (Python) 0.6.5).

## 1. Engine choice
| Need | Engine |
|---|---|
| One user, simplest install, model library | Ollama |
| Full control of GGUF serving, CPU/GPU split, embeddings, any OS | llama.cpp `llama-server` |
| Many concurrent users on NVIDIA/AMD, OpenAI + Anthropic-shaped APIs, multi-LoRA | vLLM |
| Agents/RAG with heavy shared prefixes, structured output, high throughput | SGLang |
| Mac-native speed and fine-tuning on Apple Silicon | MLX (`mlx_lm`) |
| GUI, model discovery, quick local server for apps | LM Studio |
| Embed the model inside a Python process | llama-cpp-python (or transformers for prototyping) |

## 2. llama.cpp `llama-server`
| Flag | Default | Trap |
|---|---|---|
| `--port` | 9931 in current README (many guides say 8080) | clients pointed at 8080 fail: always set |
| `--host` | loopback | `0.0.0.0` without `--api-key`/`--api-key-file` = open server |
| `-c` | 0 = model's trained context | huge models' 128k+ KV may not fit; `--fit on` (default) adjusts, `--fit-ctx` floor 4096 |
| `-np` | auto | each slot needs its own share of KV |
| `-ngl` | auto | `all`/number to force; check logs for offloaded layer count |
| `-fa` | auto | KV quant types need flash attention |
| `-ctk/-ctv` | f16 | `q8_0` halves KV memory |
| `--jinja` | on | uses the GGUF chat template; required for tool calling |
| `-hf repo[:quant]` | quant Q4_K_M | downloads mmproj too unless `--no-mmproj` |
| `--metrics` | off | Prometheus endpoint for dashboards |
| `-cb` | on | continuous batching across slots |
| `--cache-reuse` | 0 (off) | set e.g. 256 to reuse KV chunks of a shifted prompt (chat history edits) |
| `-md` + `--spec-draft-n-max` | unused / 3 | speculative decoding with a small same-family draft GGUF (`--draft-max` was removed) |
| `--cpu-moe` / `--n-cpu-moe N` | off | MoE expert tensors to CPU RAM; keep attention on GPU |
| `--api-key` | none | required before any non-loopback `--host` |
Embeddings and reranking models can be served too (OpenAI-compatible embeddings route); run them as a separate server instance from the chat model.

## 3. Ollama
- Binds `127.0.0.1:11434`; `OLLAMA_HOST` changes it. No authentication: front it with a proxy or VPN for remote use.
- Context default 4096 for all models unless `OLLAMA_CONTEXT_LENGTH` or per-request `options.num_ctx`; long RAG prompts are silently cut at the front otherwise.
- `OLLAMA_NUM_PARALLEL` default 1 (requests queue; `OLLAMA_MAX_QUEUE` 512); raising it multiplies context memory. On Apple's MLX backend, unset lets Ollama pick a conservative value from memory.
- Current release v0.40.21 (2026-12-04); v0.40.16 made `/v1/responses` respect `truncation` instead of silently truncating.
- `OLLAMA_MAX_LOADED_MODELS` default 3 x GPUs (3 on CPU); models unload after 5 minutes (`keep_alive`, `OLLAMA_KEEP_ALIVE`).
- `OLLAMA_FLASH_ATTENTION` auto when supported; `OLLAMA_KV_CACHE_TYPE` f16/q8_0/q4_0 (global, needs FA).
- `OLLAMA_ORIGINS`: browser origins allowed besides localhost; never `*`.
- Structured output: `format` accepts a JSON schema on the native API; validate anyway.
- Custom models: `Modelfile` with `FROM ./model.gguf`, `TEMPLATE` matching training, `PARAMETER num_ctx 16384`, `PARAMETER stop "<|im_end|>"`; `ollama create name -f Modelfile`.
- Pin tags (`model:8b-instruct-q4_K_M`); bare names follow `latest` and change under you.

## 4. vLLM (0.35.0)
- `vllm serve <hf-id-or-path>`; OpenAI routes (`/v1/chat/completions`, `/v1/completions`, `/v1/responses`, `/v1/embeddings`, audio), Anthropic-style `/v1/messages`, `/v1/models`, `/health`, `/metrics`.
- Memory: `--gpu-memory-utilization` is the fraction of the GPU vLLM takes for weights + KV pool; unset it is 1.0 with the extensible KV cache (on by default on CUDA/ROCm) and 0.92 otherwise, so two vLLM instances (or vLLM next to an embedder) need explicit fractions that sum below 1. `--max-model-len` caps context so the KV pool can hold at least one full sequence; set it to what you need, or `auto` / `-1` for the longest that fits.
- Offload when it barely fits: `--cpu-offload-gb N` (GiB of weights per GPU kept in CPU RAM; slower, PCIe-bound), `--kv-offloading-size` with backend `native` or `lmcache` (KV to CPU; off by default).
- Speculative decoding: `--speculative-config` JSON with `method` `ngram` (prompt lookup, no draft), `suffix`, `draft_model`, EAGLE or MTP heads; aimed at inter-token latency at low-to-medium QPS; lossless with the standard rejection sampler (the FLy verifier is lossy).
- `--kv-cache-dtype fp8` doubles KV capacity on supported GPUs; `-tp N` splits across N GPUs (same node; N divides attention heads).
- Chat template: models without one error on every chat request unless `--chat-template` is given.
- Tools: `--enable-auto-tool-choice --tool-call-parser <family>` (hermes, mistral, llama3_json, qwen3_xml, deepseek_v3, openai, ...; check the list for your model); `tool_choice="required"` and named functions supported with a parser.
- Reasoning models: `--reasoning-parser` separates reasoning from content.
- Multi-LoRA: `--enable-lora` with adapters; requests name the adapter as the model.
- `--enforce-eager` disables CUDA graphs and torch.compile: debugging only (slower).
- `--api-key` protects the OpenAI routes, but `/health` stays unauthenticated by design; do not expose the port publicly anyway.

## 5. SGLang (1.0.1)
- `python -m sglang.launch_server --model-path <id> --port 30000` (default port 30000); `--api-key` before binding beyond localhost.
- `--mem-fraction-static` (auto, fallback 0.88): lower on OOM. `--context-length` defaults to the model config.
- `--tp-size`, `--dp-size` for tensor/data parallel; `--chunked-prefill-size` (-1 disables) trades TTFT vs throughput.
- `--tool-call-parser auto` and `--reasoning-parser auto` detect from the chat template.
- Radix prefix cache reuses shared prefixes across requests: keep system prompt and tools first and stable.

## 6. MLX, LM Studio, llama-cpp-python
- `mlx_lm.generate --model mlx-community/<repo> --prompt ...`; `mlx_lm.chat`; `mlx_lm.server` for an HTTP server; `mlx_lm.convert --model <hf> -q` to quantize; LoRA fine-tuning supported (see its LORA doc). Large models: raise `iogpu.wired_limit_mb`.
- LM Studio: server at `http://localhost:1234` (`lms server start` or the Developer toggle); no authentication unless you enable an API token (sent as a bearer token); native REST `/api/v1/` plus OpenAI- and Anthropic-compatible routes; convenient, single-user.
- llama-cpp-python: `Llama(model_path=..., n_ctx=16384, n_gpu_layers=-1, flash_attn=True)`; defaults are `n_ctx=512` and `n_gpu_layers=0` (CPU only). Install a GPU build (CUDA/Metal wheels or `CMAKE_ARGS`), otherwise it runs on CPU silently. `Llama.from_pretrained(repo_id, filename)` downloads from the Hub.

## 7. OpenAI-compatible clients against local servers
```python
from openai import OpenAI
client = OpenAI(base_url="http://127.0.0.1:8000/v1", api_key=os.environ["LOCAL_LLM_KEY"], timeout=120, max_retries=1)
r = client.chat.completions.create(model="local-qwen", messages=msgs, max_tokens=800)
```
- `model` must equal the served name (`--served-model-name`, Ollama tag, llama.cpp alias); list with `/v1/models`.
- Sampling: local models need their recommended temperature/top_p (model card); engine defaults differ (vLLM can use the model's `generation_config.json`).
- Set `max_tokens` and a client timeout; local generation can run long.
- Ollama's OpenAI-compatible endpoint is convenient, but context length is not a per-request OpenAI parameter: set it server-side (`OLLAMA_CONTEXT_LENGTH` or the Modelfile).
- Streaming over a reverse proxy: disable proxy buffering (nginx `proxy_buffering off`) or tokens arrive in bursts.

## 8. Concurrency and benchmarking
- Measure at the concurrency you expect: per-stream tokens/s falls as batch grows while aggregate rises; pick the point that meets your per-user latency SLO.
- Tools: `llama-bench` (llama.cpp, raw pp/tg), `vllm bench serve` (vLLM, request-level load), or a script replaying your real prompts with N concurrent clients; record TTFT p50/p95, tokens/s per stream and aggregate, errors.
- Prefix-heavy workloads (RAG/agents): compare with and without prefix caching; order prompts so the stable part comes first.
- Report: engine + version, model + quant, GPU/CPU, context, concurrency, prompt/output lengths.

## 9. Multi-GPU
- Tensor parallel (vLLM `-tp`, SGLang `--tp-size`) for one model larger than one GPU, same node, fast interconnect preferred.
- Data parallel (replicas) for throughput when the model fits on one GPU.
- llama.cpp splits layers across GPUs (`--split-mode`, `--tensor-split`); mixed GPU sizes work but the slowest bounds speed.
- Consumer GPUs over PCIe: tensor parallel gains are smaller than on NVLink; measure.

## Sources
- llama.cpp server README - https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md
- Ollama FAQ - https://docs.ollama.com/faq
- vLLM online serving - https://docs.vllm.ai/en/latest/serving/online_serving/ ; engine args - https://docs.vllm.ai/en/latest/configuration/engine_args.html ; tool calling - https://docs.vllm.ai/en/latest/features/tool_calling.html ; speculative decoding - https://docs.vllm.ai/en/latest/features/speculative_decoding/
- LM Studio REST quickstart - https://lmstudio.ai/docs/developer/rest/quickstart ; Ollama releases - https://github.com/ollama/ollama/releases
- SGLang server arguments - https://docs.sglang.io/advanced_features/server_arguments.html
- mlx-lm README - https://github.com/ml-explore/mlx-lm
- llama-cpp-python API reference - https://llama-cpp-python.readthedocs.io/en/latest/api-reference/
