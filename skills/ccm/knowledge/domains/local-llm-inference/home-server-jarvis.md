# Home inference server and a local "Jarvis" assistant

> Read when: setting up a home/office box that serves local models to several devices, exposing it safely, keeping it running, or building a local voice assistant (wake word, speech-to-text, LLM with tools, text-to-speech) that controls apps or a smart home. Verified: 2026-12-19 (Ollama FAQ, llama.cpp server README, vLLM docs). Speech details: domain `speech-voice`; agent architecture: domain `ai-agents-orchestration`.

## 1. Hardware tiers (decode speed follows memory bandwidth)
| Budget tier | Memory | Comfortable models (Q4_K_M, 8-16k ctx) | Notes |
|---|---|---|---|
| Mini PC / CPU only | 32-64 GB RAM | 3-8B dense; small MoE | 5-15 tok/s; fine for summaries, slow for chat |
| One 12-16 GB GPU | VRAM 12-16 GB | 8-14B dense | the common hobby tier |
| One 24 GB GPU | 24 GB | 27-32B dense, 8B with long context | good quality/price |
| 2 x 24 GB or one 48 GB | 48 GB | 70B at Q4 (tight), MoE mid-size | tensor parallel or llama.cpp split |
| Apple Silicon 64-192 GB unified | most of RAM | 70B Q4, big MoE | quiet, low power; prompt processing slower than big NVIDIA |
Also budget: idle power (24/7 box), noise, PSU headroom for GPU spikes, fast NVMe for model loads, UPS if it controls the house.

## 2. Service layout
```text
[clients: phone, laptop, home automation] --VPN/LAN--> [reverse proxy: TLS + auth] --> 127.0.0.1:<engine port>
                                                          |-> chat model server (Ollama / llama-server / vLLM)
                                                          |-> embeddings server (separate instance)
                                                          |-> web UI (optional)
```
- Engines bind `127.0.0.1`; only the proxy listens on the LAN/VPN interface.
- Remote access: WireGuard or Tailscale-style VPN first; public exposure only behind an authenticating proxy, rate limits, and logs; never port-forward 11434/8000/8080 on the router.
- Docker: give the container the GPU explicitly (compose `deploy.resources.reservations.devices` with `driver: nvidia` and `capabilities: [gpu]`, or `--gpus all`) and verify inside with `nvidia-smi`; publish ports as `127.0.0.1:11434:11434`.
- systemd: `Restart=on-failure`, environment in an override file (`systemctl edit ollama`), logs in journald; preload the main model at boot with a warm-up request.
- Disk: models are large; keep a models directory on its own volume; record hashes; prune old tags.

## 3. Monitoring and upkeep
- Metrics: llama.cpp `--metrics`, vLLM `/metrics` (Prometheus), GPU exporter for temperature/power/memory; alert on GPU memory near full, temperature, error rate, queue length.
- Health check: `/v1/models` plus one tiny chat completion every few minutes (catches a loaded-but-broken model).
- Updates: engine upgrades change defaults (ports, context, fit behaviour); upgrade on a schedule, re-run your benchmark and eval prompts, keep the previous version to roll back.
- Multi-user fairness: per-user API keys at the proxy, rate limits, max tokens per request; one runaway agent loop otherwise monopolizes the GPU.

## 4. Voice assistant pipeline
```text
mic -> wake word -> VAD (end of speech) -> STT (streaming or short-chunk) -> LLM (fast, tool-capable)
    -> tool calls (validated) -> answer text -> TTS (sentence by sentence, streaming) -> speaker
                         barge-in: new speech stops TTS and cancels generation
```
Latency budget for "feels instant": ~1-1.5 s from end of speech to first audio. Typical split: VAD tail 200-400 ms, STT 200-500 ms on GPU for a short utterance, LLM TTFT 150-400 ms, first TTS chunk 100-300 ms. Levers: small model for the conversational turn (3-8B), keep it loaded (`keep_alive`), cached stable prefix (system prompt + tools first), short answers by instruction, start TTS on the first sentence, run STT/LLM/TTS on the GPU without contention (or STT on a second device).

Language: test STT on your own recorded speech (Darija/Arabic/French code-switching varies widely by model); let the LLM answer in the user's language and dialect named in the system prompt; TTS voices for Arabic dialects are limited, so test intelligibility with users.

## 5. Tools and safety for an assistant that acts
- Small, typed toolset: `lights_set(room, on, brightness)`, `timer_start(minutes)`, `calendar_today()`, `notes_add(text)`, `media_play(query)`; not `http_request(url)` or `shell(cmd)`.
- Validate every argument in code (room in allowlist, brightness 0-100); idempotent actions; log each call.
- Confirmation in code for risky actions (unlock door, open garage, buy, send message, disarm alarm): the tool returns "needs confirmation", the assistant asks, and only a fresh user utterance (or a phone tap) confirms; the model cannot confirm itself.
- Speaker identity: voice is spoofable (recordings, TV); risky actions require a second factor (phone approval, PIN on a device), never "voice match" alone.
- Untrusted text (web pages, emails, messages read aloud) never reaches the tool-calling turn unfiltered: summarize in a separate call without tools (lethal-trifecta rule, domain `ai-llm-apps`).
- Home automation API tokens live in the tool server, scoped to the needed entities; the model never sees them.
- Memory: store user facts in a local database with provenance (said by user vs inferred vs read from a document); show and allow deletion.

## 6. Local tool calling that works
- Use models with native tool-calling training and the engine's parser (vLLM `--enable-auto-tool-choice --tool-call-parser <family>`, SGLang `--tool-call-parser auto`, llama.cpp `--jinja`, Ollama `tools` in the chat API).
- Keep tool descriptions short and distinct; 5-10 tools; route rarely used tools behind a second step.
- Constrain arguments with JSON schema (structured output / grammar) where the engine supports it; still validate.
- Measure on 50 recorded commands: correct tool, correct args, no hallucinated tool, latency; small quants and 3B models fail argument formats first.

## 7. Symptom -> first three checks
| Symptom | Check first |
|---|---|
| Assistant answers slowly only on first use each hour | model unloaded (keep-alive), GPU power state, cold disk |
| Hears itself and loops | echo cancellation off, no barge-in gating, TTS audio reaching the mic |
| Wrong room/device toggled | ambiguous entity names; no argument allowlist; model guessing ids instead of names |
| Works on LAN, not from phone outside | VPN client off; proxy bound to wrong interface; DNS |
| Strangers' requests in logs | port forwarded or published on 0.0.0.0; rotate keys, close port, add VPN |

## Sources
- Ollama FAQ (binding, keep-alive, parallelism) - https://docs.ollama.com/faq
- llama.cpp server README (metrics, api key, jinja) - https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md
- vLLM tool calling - https://docs.vllm.ai/en/latest/features/tool_calling.html
- SGLang server arguments (api key before exposing) - https://docs.sglang.io/advanced_features/server_arguments.html
