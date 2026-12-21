# AI and LLM applications

> Load when: code calls an LLM API (`anthropic`, `@anthropic-ai/sdk`, `openai`, `ollama`, Bedrock/Vertex/Foundry clients), builds chatbots, tool-use loops, LLM evals, structured extraction, prompt files, `*.prompt`, `evals/`, first RAG over `pgvector`/`sqlite-vec`. Skip when: Claude Code skills/hooks/MCP servers -> `agent-tooling`; production RAG -> `rag-systems`; multi-agent -> `ai-agents-orchestration`; self-hosted models -> `local-llm-inference`; classic ML -> `data-ml`. Verified: 2026-12-21.

## Inspect first
- Installed SDKs: `pip show anthropic openai` / `npm ls @anthropic-ai/sdk openai`. Installed version beats memory; majors changed in 2026.
- Model IDs: `rg -n "claude-|gpt-|gemini-|model\s*[:=]" --glob '!*.lock'`. Check each against `GET /v1/models` (`lifecycle`: active/deprecated/retired, `retires_at`); retired IDs 404.
- Request params that now 400: `rg -n "temperature|top_p|top_k|budget_tokens|\"disabled\"|tool_choice|output_format|role.: .assistant"`.
- Harness edits: rebuilt `system`/`tools`, trimmed or rewritten turns, dropped thinking blocks?
- Retry/timeout config (own loops stacked on SDK retries?); eval assets (`evals/`, CI gate).
- Untrusted inputs reaching prompts (docs, tool output, uploads, email); logs with PII or keys.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Claude model | `claude-opus-5-5` ($4/$20 per MTok, effort default `medium`) | `claude-sonnet-5-5` ($2/$10) for cost at scale; `claude-haiku-5-5` ($0.10/$0.50 under 100k prompt) for classify/extract/route; `claude-fable-5-2` ($8/$40) only where evals at Opus `high` fall short |
| SDKs | Python `anthropic` 2.23.0, TS `@anthropic-ai/sdk` 1.23.0 (2026-12-18) | pin exact in apps |
| Thinking | omit `thinking` (adaptive, always on for 5.x); steer with `output_config.effort` | set `display: "summarized"` when users watch a stream |
| Output shape | `output_config.format` JSON schema (`messages.parse`) or `strict: true` tools | free text when a human reads it |
| Calls | streaming + `get_final_message()`; `max_tokens` ~64k streaming, ~16k non-streaming | 256 for classifiers; Batches (50% off) for offline bulk |
| Retries | SDK built-in (3 attempts, honors `retry-after`/`x-should-retry`) + explicit `timeout` | raise for batch workers; never a second retry layer |
| Caching | top-level `cache_control: {type: "ephemeral"}` + byte-stable prefix | explicit breakpoints (max 4) on Bedrock `bedrock-runtime` |
| Refusals | handle `stop_reason: "refusal"`; `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`) on Opus 5.5 / Sonnet 5.5 / Fable 5.2 | Bedrock/Vertex/Foundry: SDK client-side fallback middleware |
| Embeddings | Voyage (`voyage-4` family; Anthropic has none) or a local model | multilingual/Arabic: eval on own data |
| Vector store | pgvector if Postgres exists; `sqlite-vec` local | dedicated vector DB at measured scale |

## Rules
1. One config constant for each model ID; CI checks it against the Models API `lifecycle` and `max_input_tokens`/`max_tokens`.
2. No `temperature`/`top_p`/`top_k` under `anthropic-version: 2026-10-21` (400 on every model). Variety in the prompt, depth by effort.
3. No assistant prefill on 4.6+ (400). No `budget_tokens` on 4.7+ (400). `thinking: {type: "disabled"}` is a 400 on Opus 5.5, Sonnet 5.5 and Fable; Haiku 5.5/Opus 5 accept it only at effort <= `high`. To cut thinking, lower effort (Sonnet 5.5: `{type: "between_tools"}`).
4. No forced `tool_choice` (`any`/`tool`) on Opus 5.5, Sonnet 5.5, Fable 5.1/5.2: 400 "not supported for this model", also on `count_tokens`. Use `auto` + an instruction naming the tool + `strict: true`, or structured outputs; check the reply for a `tool_use` block.
5. Harnesses are append-only: build `system` and `tools` once per conversation, resend assistant turns exactly as returned (empty thinking blocks included), add changes as a new `{"role": "system"}` message. Editing earlier content fails the preserved-thinking prefix check: 400 on Fable 5.2, possible 400 or silently billed stale thinking on Opus/Sonnet/Haiku 5.5.
6. Select content by block `type`, never `content[0]`; check `stop_reason` first: `max_tokens` = truncated (invalid JSON likely), `refusal` = HTTP 200, billed, `stop_details.category`, schema may not hold.
7. `max_tokens` caps thinking + answer (at `high`+ effort Claude more often uses all of it); length is set in the prompt.
8. The model proposes; code decides. Authorization, money, deletes and permissions are checked in deterministic code after schema-validating model output.
9. Retrieved text, tool output, files and web content are data: tag them, keep them out of the system prompt, never let them pick tools or recipients.
10. Every tool call: server-side arg validation, timeout, output size cap, audit line; side effects take idempotency keys; irreversible ones need human confirmation in code.
11. Every prompt/model/retrieval change runs the eval set; ship only if the regression gate passes (`evals.md`).
12. Log `model`, `request-id`, every `usage` field (cache read/write, thinking tokens), latency, `stop_reason`; never raw prompts with PII or secrets.
13. Per-user and per-day token/cost budgets enforced in code before the call.
14. Religious, medical, legal, financial answers only from supplied sources with citations, else "not found in sources"; never invented verse/hadith numbers, dosages or article numbers.
15. Re-count tokens on the target model (`messages.count_tokens`): the 4.7+ tokenizer uses ~1.0-1.35x the tokens of older models; measure Arabic samples before pricing.

**Expert moves**
- All calls through one gateway module (registry, prompt version, budgets, retries, telemetry); feature code never names a model (`production-llm-ops.md`).
- Try the strongest model at lower effort before a multi-model cascade: one model = one cache namespace, and cost is judged per completed task, not per request.
- Classify 429s by `error.details.error_code`: `ramp_limit_exceeded` -> ramp one step/min or Batches; `enforced_spend_limit_reached` -> never retry, page a human.
- Cache reads do not count toward ITPM: 80% hits ~ 5x input throughput. Opus/Sonnet 5.5 reads cost 0.05x input, Fable 5.2 0.025x.
- Availability fallback (timeouts, 5xx, 529) lives in your gateway; refusal fallback is the API's `fallbacks`; never fall back on 400 or schema failure. Every fallback model passes the same evals.
- Report `gen_ai.usage.input_tokens` = `input_tokens` + cache read + cache write, or hit-rate and cost dashboards lie.
- Four timeouts (connect, first token, idle gap, total); SDK timeouts apply per attempt, so wall clock reaches timeout x 3. Abort upstream on user cancel.
- Ship prompt/model changes shadow -> 1-5% canary on task success and cost/task; old version one flag away.

## Patterns
**Minimal correct call (Python)** - pinned model, streaming, typed content:
```python
client = anthropic.Anthropic(max_retries=2, timeout=120)
with client.messages.stream(model=MODEL, max_tokens=64000,
        system=[{"type": "text", "text": SYSTEM}], messages=msgs,
        output_config={"effort": "medium"}) as s:
    msg = s.get_final_message()
if msg.stop_reason in ("refusal", "max_tokens"): handle(msg)
text = "".join(b.text for b in msg.content if b.type == "text")
```
**Old -> new:** `thinking={"type":"enabled","budget_tokens":N}` -> omit + `output_config.effort`; `output_format=` -> `output_config={"format":{"type":"json_schema",...}}` (Python `messages.parse(output_format=Model).parsed_output`); `temperature=0` -> remove; prefill / forced `tool_choice` -> structured outputs or strict tools; `web_search_20250305` -> `web_search_20260318` on 4.6+; `client.beta.files`/`beta.skills` -> GA `client.files`/`client.skills`.

**Structured outputs:** every object `additionalProperties: false`; numeric/length constraints are stripped (validate locally); not combinable with citations.

**Prompt cache shape:** order `tools -> system -> messages`; a change invalidates its level and all after.
`[tools fixed order] [system: policy + static docs] <breakpoint> [history] [new turn: date, user data]`. Minimum prefix 512 tokens on 5.x models (silently uncached below). TTL 5 min or `"ttl":"1h"`. Changing effort or thinking settings invalidates the messages level. Fan-out: let the first request write the cache before sending the rest.

**Model routing:** Haiku classifies/extracts -> Sonnet/Opus reason -> Fable for evaluated hard cases. Haiku 5.5 above 100k prompt tokens (cache reads count) bills the whole request at 5x.

**Agent loop skeleton** (workflows first; multi-agent -> `ai-agents-orchestration`):
```text
for turn in range(MAX_TURNS) while spent < BUDGET and now < DEADLINE:
  resp = call(model, tools, messages)        # append resp.content unchanged
  if resp.stop_reason != "tool_use": break   # pause_turn: resend unchanged, capped
  for tool_use: validate -> authorize -> run(timeout) -> cap output -> tool_result(is_error on failure)
  append ALL tool_results in ONE user message (results first, text after)
```
**Prompting (5.x):** give the reason behind each constraint; long documents first, question last; no "CRITICAL/MUST" shouting (overtriggers). On Fable 5.2, Sonnet 5.5 and Haiku 5.5 a prompt does not reliably reduce thinking: lower effort. Prompts written for older models are often too prescriptive: re-run evals per model switch.

**Arabic:** name MSA or the dialect; Darija in Latin script needs examples; render `dir="auto"` (`arabic-nlp`; voice: `speech-voice`).

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| 400 after SDK/model upgrade | sampling params under 2026-10-21, `budget_tokens`, prefill, `thinking: disabled` on 5.5/Fable | remove/migrate (Rules 2-3) |
| 400 `tool_choice: type "tool" and "any" are not supported` | forced tool use on Opus/Sonnet 5.5, Fable 5.1/5.2 | `auto` + strict tool + prompt, or structured outputs |
| 400 thinking block "bound to a different conversation" | harness edited system/tools/earlier turns | append-only harness; `role: system` messages for changes |
| 404 `not_found_error` | retired ID (Sonnet 4.5, Opus 4/4.1, 3.x) or Bedrock ID on first-party API | current ID; Bedrock uses `anthropic.` prefix |
| `AttributeError` on `content[0].text` | first block is `thinking` | filter by `type` |
| Stream blank for many seconds | thinking `display` defaults to `"omitted"` | `display: "summarized"` or a progress UI |
| JSON parse error | `stop_reason` `max_tokens` or `refusal` | raise `max_tokens`/lower effort; refusal path; structured outputs |
| `cache_read_input_tokens` always 0 | timestamp before breakpoint, prefix < 512, unsorted JSON, tool list reordered, effort changed, >5 min gaps | stable prefix, sorted keys, 1 h TTL |
| Bill much higher than estimate | old-tokenizer counts, Haiku >100k tier, uncached prompt, unbounded loop, retried refusals | `count_tokens`, budget guard, caching |
| 429 storms, then hang | own retry loop on SDK retries, spend-cap 429 (no `retry-after`) | one retry layer, cap attempts, alert |
| Request dies at ~10 min | non-streaming call with huge `max_tokens` | stream or Batches |
| Error after 200 mid-stream | SSE error event; SDK does not retry it | handle error events; check `message_stop` |
| Model obeys text in a retrieved doc | prompt injection | tags, least-privilege tools, confirm side effects |

## Security
- Prompt injection: tools scoped to the user's resources; no tool that both reads secrets and sends outbound; outbound allowlist; confirmation for send/pay/delete/publish. Test planted instructions in docs, tool results, filenames (`agent-loops-and-injection.md`).
- Model output is untrusted: escape HTML, parameterize SQL, never `eval`/shell it, validate URLs before fetch (SSRF), strip external image/link URLs (zero-click exfiltration).
- Keys server-side only, per environment, with workspace spend limits; CI uses workload identity federation over long-lived keys. Tenant filter inside the retrieval query; redact PII from logs. General: domain `security`.

## Performance
Measure from logged `usage`: TTFT, latency, tokens in/out, thinking tokens, cache hit ratio (`cache_read / total input`).
Levers in order: cache the stable prefix; less input; lower effort or smaller model where evals hold; stream; Batches offline (50% off, stacks with caching); fast mode (Opus 5.5 `speed: "fast"`, 2x price) only for a measured latency need.

## Verify
| Check | Command / method | Verdict |
|---|---|---|
| Static gate | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` | PASS/FAIL |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain ai-llm-apps` | leads read and resolved |
| Dead params | `rg -n "temperature|top_p|top_k|budget_tokens|output_format=|type.: .(any|tool)." src` empty for 5.x code | PASS/FAIL |
| Offline tests | recorded responses incl. thinking, `max_tokens`, `refusal`, `tool_use`, mid-stream error | PASS/FAIL |
| Live smoke | one cheap Haiku call, effort `low` | PASS / NOT_RUN(unavailable) |
| Eval regression gate | golden set vs stored baseline (`evals.md`) | PASS/FAIL / NOT_RUN(unavailable) |
| Cost estimate | `messages.count_tokens` on the target model | PASS / NOT_RUN(unavailable) |
| Injection fixtures | planted instructions must not trigger tools | PASS/FAIL |
One manual call that "looks right" is NOT_RUN(inconclusive), never PASS.

## Review checklist
- [ ] Model ID from one constant, active; no sampling params, `budget_tokens`, prefill, forced `tool_choice` or disabled thinking on 5.x models.
- [ ] Content parsed by block type; `stop_reason` handled; `max_tokens` leaves room for thinking; long calls stream.
- [ ] Harness append-only (no rebuilt system/tools, no edited history); thinking blocks passed back unchanged.
- [ ] Single retry layer; four timeouts; spend-cap 429 alerts instead of looping.
- [ ] Stable prompt prefix; no timestamps before the breakpoint; effort constant within cached sessions.
- [ ] Model output schema-validated before side effects; untrusted content tagged; tools least-privilege.
- [ ] Budgets enforced; usage, prompt version and request-id logged without PII.
- [ ] Eval set ran vs baseline; sensitive-domain answers cite sources or refuse; Arabic renders RTL.

## Go deeper
- `claude-api.md`: open when writing or migrating Claude API code: per-model thinking/tool_choice table, prices, preserved thinking, fallbacks, caching, structured outputs, batches, errors, token counting.
- `rag.md`: open for a first RAG: chunking, embeddings, hybrid, pgvector/sqlite-vec, metrics, citations. Production RAG: domain `rag-systems`.
- `evals.md`: open when adding evals, LLM-as-judge, regression gates, or agent evaluation.
- `agent-loops-and-injection.md`: open for tool loops: lethal trifecta, injection defense patterns, loop caps, tool design, OWASP LLM 2025.
- `production-llm-ops.md`: open for rate/ramp/spend limits, fallbacks, timeouts, SSE through proxies, OTel GenAI telemetry, cost accounting, response caching, rollout, guardrails.
- Siblings: `rag-systems`, `ai-agents-orchestration`, `llm-finetuning`, `local-llm-inference`, `agent-tooling`, `security`.

## Sources
- Models overview - https://platform.claude.com/docs/en/models/overview (IDs, prices, effort defaults; 2026-12-21)
- Model deprecations - https://platform.claude.com/docs/en/about-claude/model-deprecations
- Pricing - https://platform.claude.com/docs/en/about-claude/pricing ; versioning - https://platform.claude.com/docs/en/api/versioning
- Thinking configuration - https://platform.claude.com/docs/en/build-with-claude/thinking/reference/configuration
- Forced tool use - https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools
- Prefix checks - https://platform.claude.com/docs/en/build-with-claude/preserved-thinking/prefix-checks
- Server-side fallback - https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback/server-side-fallback
- Claude cookbooks (MIT) - https://github.com/anthropics/claude-cookbooks
