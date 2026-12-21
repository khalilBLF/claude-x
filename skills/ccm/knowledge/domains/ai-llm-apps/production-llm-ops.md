# Production LLM operations: limits, streaming, telemetry, cost, rollout

> Read when: an LLM feature goes to real users: 429s or "ramp" errors under load, choosing fallbacks across models/providers, streaming answers to a browser through proxies, tracing calls with OpenTelemetry, per-tenant cost accounting, response caching, prompt/model rollout and canaries, or input/output guardrails. API parameter facts: `claude-api.md`; injection: `agent-loops-and-injection.md`. Verified 2026-12-19 on platform.claude.com (rate limits) and the OpenTelemetry GenAI semantic-conventions repo.

## 1. One gateway module, not SDK calls everywhere
Every call goes through one function/package that owns: model registry (id, provider, price, context), prompt version, budgets, retries, timeouts, telemetry, redaction. Feature code passes `task`, `tenant`, `inputs`; it never names a model string. This is what makes rollouts, fallbacks and cost reports possible later. Commercial/OSS gateways (LiteLLM, cloud AI gateways) are fine if you can read their retry and logging behaviour; do not stack their retries on SDK retries.

## 2. Rate limits as an engineering input (Claude API)
| Fact | Consequence |
|---|---|
| Token bucket, continuously refilled; 60 RPM may be enforced as 1 req/s | bursts 429 even under the minute limit: smooth with a client-side limiter |
| Default ITPM counts `input_tokens` + `cache_creation_input_tokens`, not cache reads | 80% cache hit at 2M ITPM ~ 10M total input/min: caching is a throughput lever, not only cost |
| Ramp limits: after a sharp rise, 429 `rate_limit_error` with `error.details.error_code: "ramp_limit_exceeded"` even under ITPM/OTPM; ceiling grows one step per minute; Batches exempt | ramp launches and backfills gradually; send bulk work through Batches |
| Spend cap: 429 with `error_code: "enforced_spend_limit_reached"`, no `retry-after`, lasts until the 1st of next month or a tier change | do not retry; page a human; degrade the feature |
| User-set Console spend limit: HTTP 400 `invalid_request_error` ("You have reached your specified API usage limits") | treat as config alarm, not a bad request bug |
| Headers `anthropic-ratelimit-{requests,tokens,input-tokens,output-tokens}-{limit,remaining,reset}`; reset is RFC 3339; token remaining rounded to 1,000 | drive an adaptive concurrency limiter from `remaining`, not from guesses |

Retry policy: one layer (the SDK's), exponential backoff with jitter, honour `retry-after`, cap attempts and total wall time; classify by `error.type` + `error_code`, never by message text.

## 3. Fallbacks that do not silently change the product
- Your gateway falls back only on availability errors: timeouts, 5xx/overloaded, rate limits after retries. Never on 400 (your bug) or schema failures (prompt bug): a second model hides them.
- Refusals (`stop_reason: "refusal"`, HTTP 200) are a separate path: on Opus/Sonnet 5.6, Opus 5.5, Sonnet 5.5 or Fable 5.2 send `fallbacks: "default"` with beta `server-side-fallback-2026-07-01` (only safety refusals trigger it, never 429/5xx); on Bedrock/Vertex/Foundry use the SDK client-side fallback middleware. Log `stop_details.category` and the answering model; alert on refusal rate per route (false positives are product bugs too).
- Thinking blocks are bound to the model and conversation: after a model switch they are dropped (unbilled), so the fallback answers without earlier reasoning; keep the harness append-only (`claude-api.md`).
- A fallback model is a different product: run the eval set on it, keep provider-specific prompt variants, and tag every response with the model that produced it.
- Prefer same-provider downgrade (Opus -> Sonnet) before cross-provider; cross-provider breaks tool-call formats, structured-output guarantees and caching (cold cache = higher latency and cost).
- Circuit-break a failing route for N seconds instead of paying a timeout on every request.

## 4. Timeouts and cancellation
- Four clocks: connect (~5-10 s), time-to-first-token (set from your p99 TTFT, e.g. 30-60 s with thinking), idle gap between stream events, total wall time. A single 10-minute total timeout lets a stalled stream hold a worker for 10 minutes.
- Propagate user cancellation upstream: when the browser disconnects or the user presses stop, abort the provider request (`AbortController` / closing the stream) so generation stops instead of running to `max_tokens`.
- Check the stream really ended (`message_stop`); an error event can arrive after HTTP 200 and SDKs do not retry it.

## 5. Streaming to browsers
- Browser -> your server (auth, budget, redaction) -> provider. Never stream from the browser with a provider key.
- SSE through proxies: disable buffering (`X-Accel-Buffering: no` on nginx, no compression middleware buffering), send a comment heartbeat every ~15 s so idle-timeouts (often 60 s on load balancers) do not cut long thinking phases, set `Cache-Control: no-cache`.
- Render incrementally but sanitize the final Markdown/HTML (model output is untrusted); do not auto-load images or links from output (exfiltration via URL).
- Persist the final message server-side when the stream completes, not when the client acknowledges; mobile clients drop.

## 6. Telemetry with OpenTelemetry GenAI conventions (status: Development)
- Span `gen_ai.client.inference`, name `{gen_ai.operation.name} {gen_ai.request.model}` (e.g. `chat claude-sonnet-5-6`), kind CLIENT. Required: `gen_ai.operation.name` (`chat`, `embeddings`, `execute_tool`, `invoke_agent`, `retrieval`, ...), `gen_ai.provider.name` (`anthropic`, `openai`, `aws.bedrock`, `gcp.vertex_ai`, `ollama`, ...). On error `error.type`.
- Recommended: `gen_ai.request.model`, `gen_ai.request.max_tokens`, `gen_ai.response.model`, `gen_ai.response.id`, `gen_ai.response.finish_reasons`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`, `gen_ai.usage.cache_read.input_tokens`, `gen_ai.usage.cache_write.input_tokens`, `gen_ai.usage.reasoning.output_tokens`, `gen_ai.conversation.id` (only a real id, never a generated UUID).
- Mapping trap: OTel `gen_ai.usage.input_tokens` SHOULD include cached tokens; Anthropic's `usage.input_tokens` excludes them. Emit `input_tokens + cache_read_input_tokens + cache_creation_input_tokens`, and the cache counts as their own attributes, or your hit ratio and cost dashboards are wrong.
- Metrics (seconds): `gen_ai.client.inference.duration`, `gen_ai.client.inference.time_to_first_chunk`, `gen_ai.client.inference.time_per_output_chunk`; token counters `gen_ai.client.inference.usage.*`.
- Content capture is opt-in: `OTEL_INSTRUMENTATION_GENAI_CAPTURE_CONTENT` = `NO_CONTENT` (default) | `SPAN_ONLY` | `EVENT_ONLY` | `SPAN_AND_EVENT`. Keep `NO_CONTENT` in production unless traces are access-controlled and PII-redacted; prompts are user data.
- Conventions are still moving (they left the main semconv repo for `semantic-conventions-genai`): pin your instrumentation version and keep attribute names in one place. Cardinality rules: domain `observability-sre`.

## 7. Cost accounting that matches the invoice
- Price per call = `input x p_in + cache_write x p_in x (1.25 for 5 min | 2 for 1 h) + cache_read x p_read + output x p_out`, x0.5 for Batches, x1.1 for `inference_geo: "us"`. `p_read` is per model: 0.1x input on most, 0.05x on Opus/Sonnet 5.6 and 5.5, 0.025x on Fable 5.2. Thinking tokens are output tokens. Haiku 5.5 prompts over 100k (cache reads count) bill the whole request at the higher tier. A refused-then-fallback call bills both attempts (`usage.iterations`). Keep prices in the model registry with an effective date.
- Attribute by tenant, feature and prompt version; alert on cost per successful task, not per call (retries and agent loops hide there).
- Budget guards in code: per request (`max_tokens`, max turns), per user/day, per tenant/month; reject before calling, not after.
- `count_tokens` on the target model before pricing a feature; Arabic and code tokenize heavier than English prose.

## 8. Response caching
- Exact cache key = hash(model id, prompt version, normalized inputs, tool set, output schema). Any part missing = stale or cross-version answers.
- Semantic (embedding-similarity) caches return a neighbour's answer: only for FAQ-like, non-personal, non-tenant data, with a high threshold tuned on labelled near-miss pairs, tenant id in the key, and a TTL. Never for numbers, prices, account data, or anything with a date.
- Prompt caching (provider prefix cache) and response caching are different layers; do both.

## 9. Prompts and models as deployable config
- Prompts live in files with an id/version; every log line and span carries it. A prompt edit is a deploy: eval gate in CI (`evals.md`), then rollout.
- Rollout: shadow (new prompt/model runs, output discarded, compared offline) -> canary 1-5% with online metrics (task success, thumbs, escalation rate, cost/task, p95 latency) -> full. Keep the previous version one flag-flip away.
- Model upgrades: re-run evals and re-tune effort; dated snapshot ids are pinned, aliases move.

## 10. Guardrails: where they pay
| Guard | Use when | Cheap form |
|---|---|---|
| Input classifier (topic, abuse, injection hints) | public chat, tools with side effects | small model with a fixed label schema, run in parallel with the main call, cancel main on block |
| Output schema validation | anything parsed by code | structured outputs + local validation of numeric/length limits |
| Grounding check (claims vs sources) | medical, legal, religious, finance | require citation ids that exist in retrieved set; refuse when none |
| PII redaction | logs, traces, analytics | redact before telemetry export, not after storage |
A guard that runs serially adds its full latency; measure false-block rate on real traffic, it is a product bug too.

## 11. Symptom -> first three checks
| Symptom | Check |
|---|---|
| 429 at launch though under limits | `error_code` (`ramp_limit_exceeded`?); burst shape vs token bucket; uncached input share |
| Latency spikes every few minutes | cache TTL expiry (5 min) on bursty traffic; cold fallback route; retries visible in spans |
| Dashboard cost != invoice | cached tokens double-counted or missing; thinking not counted as output; Batches discount ignored |
| Streams cut at ~60 s | proxy/LB idle timeout; missing heartbeat; buffering middleware |
| Quality dropped with no deploy | alias moved to a new snapshot; fallback route active; prompt version mismatch in logs |
| Refusals on benign traffic | `stop_details.category` per route; prompt wording near a classifier category; `fallbacks` set? |
| 400s appear mid-conversation after a harness change | system/tools rebuilt per turn or history trimmed (preserved-thinking prefix check); MCP tool list changed on reconnect |

## Sources
- Claude API rate limits (headers, cache-aware ITPM, ramp and spend limits) - https://platform.claude.com/docs/en/api/rate-limits
- OpenTelemetry GenAI client inference conventions - https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/client-inference.md
- OpenTelemetry GenAI spans and content capture - https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/gen-ai-spans.md
- Claude pricing (cache multipliers per model, batches, Haiku 5.5 tier, inference_geo) - https://platform.claude.com/docs/en/about-claude/pricing
- Server-side refusal fallback - https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback/server-side-fallback
