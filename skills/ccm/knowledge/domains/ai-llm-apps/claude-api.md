# Claude API: current facts (verified 2026-12-21 on platform.claude.com)

> Read when: writing, reviewing or migrating code that calls the Claude API directly: model choice, per-model request rules, preserved thinking, refusals and fallbacks, caching, structured outputs, batches, errors, token counting. Re-check the Models API before hard-coding any number below.

## Current models
| Model | API ID | Input / output per MTok | Cache read | Default effort | `thinking: disabled` |
|---|---|---|---|---|---|
| Claude Fable 5.2 | `claude-fable-5-2` | $8 / $40 | $0.20 (0.025x) | `high` | 400 |
| Claude Opus 5.6 | `claude-opus-5-6` | $4 / $20 | $0.20 (0.05x) | `medium` | 400 (thinking always on) |
| Claude Sonnet 5.6 | `claude-sonnet-5-6` | $2 / $10 | $0.10 (0.05x) | `medium` | 400, and `between_tools` is a 400 too (thinking always on) |
| Claude Opus 5.5 | `claude-opus-5-5` | $4 / $20 | $0.20 (0.05x) | `medium` | 400 |
| Claude Sonnet 5.5 | `claude-sonnet-5-5` | $2 / $10 | $0.10 (0.05x) | `high` | 400; use `{"type":"between_tools"}` (effort <= `high`) |
| Claude Haiku 5.5 | `claude-haiku-5-5` | $0.10 / $0.50 (prompt <= 100k); $0.50 / $2.50 above | 0.1x | `medium` | allowed at effort <= `high` |

Opus/Sonnet 5.6 (released 2026-12-21, current): 1M context, 128K max output, knowledge cutoff Oct 2026; same prices as 5.5; omitting `thinking` still thinks (adaptive); `effort` is the only thinking control; `thinking.display: "updates"` beta `thinking-display-updates-2026-08-18` streams progress updates inside `thinking` blocks (an empty `thinking_delta` roughly every second). Sonnet 5.6 in Claude Code costs ~10% more than 5.5 at defaults.
The 5.5 models and Fable 5.2: 1M context, 128K max output, knowledge cutoff Jun 2026, adaptive thinking when `thinking` is omitted, thinking `display` default `"omitted"` (empty thinking text; set `"summarized"` to show reasoning), `budget_tokens` = 400.
- Haiku 5.5 over 100k prompt tokens: the higher rate applies to the whole request, and cache reads and writes count toward the threshold.
- Cache writes: 1.25x input (5 min TTL), 2x (1 h). Batch: 50% off input and output; stacks with caching.
- `inference_geo: "us"`: 1.1x on every token type (4.6+ only; earlier models 400 on the field).
- Fast mode (`speed: "fast"`): Opus 5.6 and Opus 5.5 $8/$40, Fable 5.2 $16/$80; not on Batches; switching speed invalidates the cache below tools.
- Lifecycle: `GET /v1/models` returns `lifecycle` (`active`/`deprecated`/`retired`), `deprecated_at`, `retires_at`, plus `max_input_tokens`, `max_tokens`, `capabilities`. Retired IDs return 404 `not_found_error`.
- Retired (Dec 2026): Sonnet 4.5 (2026-11-30), Sonnet 4, Opus 4, Opus 4.1, all 3.x. Deprecated: Opus 4.5 (retires 2027-01-22). Still active: Opus 5.5, Sonnet 5.5, Opus 5, 4.8, 4.7, 4.6, Sonnet 5, 4.6, Haiku 4.5, Fable 5/5.1.
- Bedrock IDs take `anthropic.` (Fable 5.2: `global.`/`us.anthropic.` on `bedrock-runtime`); Vertex uses bare IDs for 4.6+.

## Request rules per model (the 400s that bite migrations)
| Old pattern | Rule now | Where it 400s |
|---|---|---|
| `temperature`, `top_p`, `top_k` | removed in `anthropic-version: 2026-10-21` | every model on that version (SDKs send it; raw HTTP must send it) |
| `thinking: {type: "enabled", budget_tokens}` | omit `thinking`; `output_config.effort` | 4.7+ (deprecated on Opus/Sonnet 4.6) |
| `thinking: {type: "disabled"}` / `{type: "between_tools"}` | `output_config.effort: "low"` | Opus/Sonnet 5.6 (both), Opus 5.5, Sonnet 5.5 (`disabled` only), Fable; Opus 5/Haiku 5.5 at `xhigh`/`max` |
| `tool_choice: {type: "any"}` / `{type: "tool"}` | `auto` + named tool in the prompt + `strict: true`, or structured outputs | Opus/Sonnet 5.6, Opus 5.5, Sonnet 5.5, Fable 5.1/5.2 (also `count_tokens`, Batches) |
| Prefilled last assistant turn | structured outputs / system prompt | 4.6+ |
| `output_format` beta | `output_config.format` | without the old beta header |
| `document` block in an assistant turn; non-empty `citations` on a user text block | do not send | 2026-10-21 |
| `web_search_20250305` / `web_fetch_20250910` | `web_search_20260318` / `web_fetch_20260318` (dynamic filtering) | old ones still work; new ones need 4.6+ |
| `client.beta.files` / `beta.skills` + beta header | GA `client.files` / `client.skills` | beta returns old response shapes |
| `nullable: true` and other non-standard JSON Schema keywords | `anyOf: [{...}, {"type": "null"}]` | Opus/Sonnet 5.6 |
| `computer_20251124` (+ `fine-grained-tool-streaming-2025-05-14`) | `computer_toolset_20260801`; `eager_input_streaming: true` per tool | Opus/Sonnet 5.6 |
| MCP server `name` with `:` or other non `[A-Za-z0-9_-]` chars (`localhost:8080`) | ASCII letters, digits, `-`, `_` | Opus/Sonnet 5.6 |
| Batch `max_tokens` > 128,000 with `output-300k-2026-03-24` | keep <= 128,000 (header has no effect; request `errored`) | Opus/Sonnet 5.6 |
Forced tool use on models that allow it skips thinking: the response starts with the call.
New on 5.6: structured-output mismatch returns HTTP 200 `stop_reason: "schema_enforcement_failed"` (Bedrock: 400 / `error` event); `model_context_window_exceeded` when a response fills the context; up to 256 strict tools per request (was 20; not for MCP/computer/browser toolsets). Opus 5.6 needs 30-day retention unless the org has ZDR.

## Preserved thinking: harnesses must be append-only
Thinking blocks from 5.x models carry a fingerprint of everything before them (`system`, `tools`, messages). A later request whose prefix differs fails the check: 400 "bound to a different conversation" on Fable 5.2 and Opus/Sonnet 5.6 (default); on Opus 5.5, Sonnet 5.5 and Haiku 5.5 a 400 or no error (stale blocks then reach the model and are billed).
| Counts as an edit | Not compared |
|---|---|
| any change to `system` or `tools` (one word of a tool description) | `model`, `effort`, `max_tokens`, `tool_choice`, `thinking.display` |
| changing, inserting, moving or deleting an earlier message | JSON key order, `cache_control` markers |
| removing a middle thinking block (oldest/newest/all may go) | server-side compaction and context editing |
Safe harness: build `system`/`tools` once per conversation; resend each assistant turn exactly (empty thinking text included); put instruction changes in a `{"role": "system"}` message appended to `messages` (must follow a user turn, never `messages[0]`; not on Sonnet 5); pin MCP tool lists; let server compaction summarize. Control: `thinking.block_binding.prefix_mismatch_behavior` = `"error"` | `"drop_block"` (beta `thinking-binding-controls-2026-08-01`); use `drop_block` only on a conversation that already failed, never globally.

## Effort
- `output_config: {"effort": "low"|"medium"|"high"|"xhigh"|"max"}`; sending the default = omitting it. Set it explicitly: Opus 5.6, Sonnet 5.6, Opus 5.5 and Haiku 5.5 default to `medium`; Sonnet 5.5 and Fable 5.2 to `high`. The same level on 5.6 does not mean the same thinking as on 5.5: re-run evals when you migrate.
- Starting points: chat/classify `low`; agentic coding `medium` on Sonnet 5.6/5.5, `high` on Fable 5.2 (gains above uneven, keep `max` for ceiling tests).
- At `high`+ Claude more often uses all of `max_tokens` (thinking + text). Effort barely changes answer length: set length in the prompt. Thinking spend: `usage.output_tokens_details.thinking_tokens`.
- A top-level effort or thinking change invalidates the messages cache level; keep it constant in long cached sessions.
- Task budgets (beta `task-budgets-2026-03-13`, `output_config.task_budget`, min 20,000 tokens) let an agent pace itself; advisory, unlike `max_tokens`.

## Refusals and fallback
- `stop_reason: "refusal"` = HTTP 200, billed, `stop_details` {`category`, `explanation`}; only then is `stop_details` non-null.
- Server-side: `betas=["server-side-fallback-2026-07-01"]` + `fallbacks="default"` (routes by refusal category) or an array of up to 3 `{model}` entries from the permitted list. Only safety-classifier refusals trigger it (not 429/5xx). Each attempt bills at its own model's price (`usage.iterations`); TTFB includes the declined attempt; a `fallback` block marks the handover in streams. Requested models: Fable 5.2, Opus/Sonnet 5.6, Opus 5.5, Sonnet 5.5 (not Haiku 5.5). Sonnet 5.6 categories: `cyber`/`frontier_llm` -> Sonnet 5, `cryptanalysis` (new) and `bio` -> Sonnet 5.5, `reasoning_extraction`/`general_harms` -> none; named fallbacks for Sonnet 5.6 only `claude-sonnet-5-5`, `claude-sonnet-5`. Claude API and Google Cloud (Anthropic managed) only; not with Batches. Elsewhere: SDK client-side fallback middleware.
- Thinking blocks are model-bound: a fallback model drops (unbilled) blocks it cannot read.

## Structured outputs
```json
"output_config": {"format": {"type": "json_schema", "schema": {
  "type": "object", "properties": {"name": {"type": "string"}},
  "required": ["name"], "additionalProperties": false}}}
```
- Helpers: Python `client.messages.parse(output_format=PydanticModel)` -> `parsed_output`; TS `zodOutputFormat(schema)` with `client.messages.parse()`.
- Stripped constraints (`minimum`, `maximum`, `minLength`, `maxLength`, `multipleOf`): helpers validate locally; raw schemas get no validation, so validate yourself.
- Limits: 20 strict tools (256 on Opus/Sonnet 5.6), 24 optional params, 16 union-type params per request; first use of a schema is slower (grammar cached 24 h).
- Not with citations or prefill. Enum casing may differ: compare case-insensitively. `refusal` may violate the schema; `max_tokens` gives invalid JSON.

## Prompt caching
- Automatic: top-level `"cache_control": {"type": "ephemeral"}` (not on Bedrock `bedrock-runtime`: 400, use explicit). Explicit: up to 4 breakpoints (automatic takes one); 1 h entries before 5 min entries.
- Invalidation: tool definitions -> everything; web search/citations toggle or `speed` -> system + messages; `tool_choice`, images, thinking, effort -> messages.
- Minimum prefix: 512 tokens (all 5.x incl. Haiku 5.5); 1,024 (Opus 4.8, Sonnet 5, Sonnet 4.6); 2,048 (Opus 4.7); 4,096 (Opus 4.5/4.6, Haiku 4.5). Below it: no error, no cache.
- Lookback 20 blocks per breakpoint (a run of consecutive `tool_use` or `tool_result` blocks counts as one).
- Total input = `cache_read_input_tokens + cache_creation_input_tokens + input_tokens`. Cache hits do not count against rate limits.
- Pre-warm: `max_tokens: 0` with an explicit breakpoint on the shared block, same thinking/effort as real calls; rejected with `stream`, structured outputs, forced `tool_choice`, or in Batches.
- Matching is byte-exact per organization (and per workspace on the Claude API): sort JSON keys; Go and Swift randomize map order.

## Errors, retries, timeouts
| Status | Type | Retry? |
|---|---|---|
| 400 | `invalid_request_error` (incl. Console spend limit) | no, fix request |
| 401 / 403 / 404 | auth / permission / `not_found_error` | no |
| 402 | `billing_error` | no |
| 409 | `conflict_error` | yes |
| 413 | `request_too_large` (Messages and count_tokens 128 MB, Batches 256 MB, Files 500 MB) | no |
| 429 | `rate_limit_error` or spend cap | yes, but a spend cap has no `retry-after`: cap attempts, alert |
| 500 / 504 / 529 | `api_error` / `timeout_error` / `overloaded_error` | yes unless `x-should-retry: false` |
- SDK: 2 retries (3 attempts), backoff 0.5-8 s, honors `retry-after`/`x-should-retry`, retries connection errors, 408, 409, 429, >= 500. Timeout is per attempt (Python seconds, TS milliseconds; default 10 min). Stream error events are never retried; Python raises `APIStatusError`, a dropped connection a transport error.
- The SDK refuses non-streaming calls expected to exceed 10 minutes: stream or use Batches.
- Log the `request-id` header (`_request_id` on SDK responses, `request_id` on exceptions).

## Batches
- Up to 100,000 requests or 256 MB; most finish < 1 h; expire after 24 h (expired not billed); results kept 29 days.
- Results come in any order: key on `custom_id` (`^[a-zA-Z0-9_-]{1,64}$`). Types: `succeeded`, `errored`, `canceled`, `expired`.
- Cache hits best effort: identical `cache_control` blocks in every request, 1 h TTL for long batches.

## Token counting and tools
- `client.messages.count_tokens(...)`: free, own rate limit, estimate; supports system, messages, client tools, images, PDFs; rejects server tools/MCP connector. Re-count per model generation (4.7+ tokenizer ~1.0-1.35x older ones).
- Tool overhead per request on 5.5 models: 286 tokens (`auto`/`none`), plus definitions. Tool `name` matches `^[a-zA-Z0-9_-]{1,128}$`; write 3-4+ sentences per description.
- Return all `tool_result` blocks of one assistant turn in one user message (results first); `is_error: true` with a fix hint.
- Server tools: web search $10 per 1,000 searches + tokens; errors come back as HTTP 200 result blocks with an `error_code`, not exceptions.
- Embeddings: none from Anthropic; docs point to Voyage (`voyage-4`, `-large`, `-lite`, `voyage-code-4`, open `voyage-4-nano`).

## Minimal TS shape
```ts
import Anthropic from "@anthropic-ai/sdk";
const client = new Anthropic({ maxRetries: 2, timeout: 120_000 });
const msg = await client.messages.stream({ model: MODEL, max_tokens: 64000,
  system: [{ type: "text", text: SYSTEM }], messages,
  output_config: { effort: "medium" } }).finalMessage();
if (msg.stop_reason === "refusal" || msg.stop_reason === "max_tokens") handle(msg);
const text = msg.content.filter(b => b.type === "text").map(b => b.text).join("");
```

## Sources
- Models overview - https://platform.claude.com/docs/en/models/overview ; deprecations - https://platform.claude.com/docs/en/about-claude/model-deprecations
- Pricing - https://platform.claude.com/docs/en/about-claude/pricing ; versioning - https://platform.claude.com/docs/en/api/versioning
- Thinking configuration - https://platform.claude.com/docs/en/build-with-claude/thinking/reference/configuration ; adaptive thinking - https://platform.claude.com/docs/en/build-with-claude/adaptive-thinking
- Forced tool use - https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools
- Prefix checks - https://platform.claude.com/docs/en/build-with-claude/preserved-thinking/prefix-checks
- Server-side fallback - https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback/server-side-fallback
- Opus/Sonnet 5.6 (2026-12-21) - https://platform.claude.com/docs/en/models/sonnet-5-6/migration-guide ; https://platform.claude.com/docs/en/models/sonnet-5/overview (lineup table)
- Prompt caching - https://platform.claude.com/docs/en/build-with-claude/prompt-caching ; errors - https://platform.claude.com/docs/en/api/errors
- Structured outputs - https://platform.claude.com/docs/en/build-with-claude/structured-outputs ; batches - https://platform.claude.com/docs/en/build-with-claude/batch-processing
