# Agent frameworks in 2026: exact APIs and traps

> Read when: writing or reviewing code on LangGraph 1.x, Claude Agent SDK, OpenAI Agents SDK, Pydantic AI, Google ADK, CrewAI or smolagents, or wiring MCP servers as agent tools. Verified: 2026-12-19 on official docs; versions from PyPI/npm that day.

## Versions (2026-12-19)
| Package | Version |
|---|---|
| `langgraph` (Py) / `@langchain/langgraph` | 1.3.5 / 1.8.1 |
| `langchain-core` | 1.9.5 |
| `claude-agent-sdk` (Py) / `@anthropic-ai/claude-agent-sdk` | 0.2.200 / 0.3.353 |
| `openai-agents` (Py) / `@openai/agents` | 0.28.0 / 0.24.0 |
| `pydantic-ai` | 2.83.0 |
| `google-adk` | 2.17.1 |
| `crewai` | 1.15.54 |
| `smolagents` | 1.26.1 |
| `mcp` (Py SDK) | 2.4.0 |

## 1. LangGraph 1.x
- `StateGraph(State)`; each state key has its own reducer: `Annotated[list[str], operator.add]` appends; no reducer = replace. `MessagesState` uses `add_messages` (appends new, replaces same-id messages).
- Fan-out: return `Send("node", substate)` objects from a conditional edge (map-reduce). `Command(update=..., goto=...)` updates state and routes in one return (annotate `Command[Literal["next"]]`); static edges from that node still run.
- `recursion_limit`: top-level config key (`config={"recursion_limit": 50}`), not inside `configurable`; default 1000 steps since 1.0.6; exceeding raises `GraphRecursionError`. Old code that relied on the 25 default as a safety net now runs 40x longer before stopping: set it explicitly.
- Persistence: `builder.compile(checkpointer=...)`; `InMemorySaver` (dev), `SqliteSaver` (local), `PostgresSaver`/`AsyncPostgresSaver` (`langgraph.checkpoint.postgres`, call `setup()` to create tables); `thread_id` in `configurable` (keep under 255 chars for Postgres).
- `interrupt(value)` pauses and returns the value to the caller; resume with `graph.invoke(Command(resume=x), config_with_same_thread_id)`. Needs a checkpointer and the same thread id. The node restarts from its beginning on resume: code before `interrupt` runs twice (make it idempotent). Do not wrap `interrupt` in a bare `try/except` (it works by raising). Multiple interrupts in one node match by index: keep their order stable.
- `langgraph.prebuilt.create_react_agent` is deprecated in v1: use `langchain.agents.create_agent` (`system_prompt=` instead of `prompt=`); old HITL types (`HumanInterrupt`, `ActionRequest`) moved to `InterruptOnConfig`/`HITLRequest` in `langchain.agents.middleware.human_in_the_loop`.
- Python: LangGraph needs 3.10+, `langchain` 1.5 / `langchain-core` 1.8 need 3.11+ (migration guide).

## 2. Claude Agent SDK (Python names; TS uses camelCase)
- `query(prompt, options)` = one exchange in a new session; `ClaudeSDKClient` = multi-turn session with `interrupt()`.
- `ClaudeAgentOptions` controls: `max_turns`, `max_budget_usd` (client-side estimate, can overshoot: leave headroom), `allowed_tools` (auto-approve list, does not restrict), `disallowed_tools` (bare name removes the tool; scoped rule like `"Bash(rm *)"` denies in every mode incl. `bypassPermissions`), `permission_mode` (`default`, `acceptEdits`, `plan`, `dontAsk`, `bypassPermissions`, `auto`), `can_use_tool` (called only when the permission flow falls through to a prompt: use a `PreToolUse` hook for checks on pre-approved tools), `hooks`, `agents` (sub-agents), `mcp_servers`, `setting_sources` (`[]` disables filesystem settings; default loads them), `model`, `fallback_model`, `effort`, `thinking`.
- `AgentDefinition(description, prompt, tools, disallowedTools, model, maxTurns, permissionMode, ...)` uses camelCase field names; snake_case keywords raise `TypeError`.
- `ResultMessage`: `subtype` in `success`, `error_during_execution`, `error_max_turns`, `error_max_budget_usd`, `error_max_structured_output_retries`; `total_cost_usd`, `num_turns`, `is_error`. In streaming input mode cost and usage are cumulative: read the latest, do not sum.
- In-process tools: `@tool(name, description, schema, annotations=ToolAnnotations(readOnlyHint=True))` + `create_sdk_mcp_server(name, version, tools)`; allow them as `mcp__<server>__<tool>`.
- Products: API-key auth, `setting_sources=[]`, per-tenant working directory and sandbox; never `bypassPermissions` outside a disposable sandbox.

## 3. OpenAI Agents SDK
- `Agent(name, instructions, tools, handoffs, output_type, ...)`; run with `Runner.run` (async), `Runner.run_sync`, `Runner.run_streamed`.
- Loop: call model -> final output ends; handoff switches agent and loops; tool calls run and loop. `max_turns` exceeded raises `MaxTurnsExceeded` (`exc.run_data` keeps the partial run); `max_turns=None` disables the limit (never in production). `error_handlers={"max_turns": ...}` can turn it into a graceful result.
- Guardrails: `@input_guardrail` / `@output_guardrail` return `GuardrailFunctionOutput(output_info, tripwire_triggered)`; tripwires raise `InputGuardrailTripwireTriggered` / `OutputGuardrailTripwireTriggered`. Input guardrails run in parallel with the agent by default, so tools may already have run when the tripwire fires: use `run_in_parallel=False` for agents with side-effect tools. Input guardrails apply to the first agent only unless `RunConfig(run_handoff_input_guardrails=True)`.
- Tool guardrails wrap function tools (`tool_input_guardrails`, `tool_output_guardrails`); handoffs and hosted tools bypass them.
- Function tools: `@function_tool` (also exposed as `@tool` in current docs); `agent.as_tool(...)` for agents-as-tools; `needs_approval=True` pauses before execution without an approval callback.
- Sessions: `SQLiteSession("id")` passed as `session=`; not combinable with `previous_response_id`/`conversation_id` in the same run.
- `RunConfig`: `tool_not_found_behavior` (default raises `ModelBehaviorError`), `tool_execution.max_function_tool_concurrency`, `handoff_input_filter`, tracing switches (`trace_include_sensitive_data` for PII control).

## 3b. Claude Managed Agents (hosted harness, beta)
- Objects: **agent** (model, system prompt, tools, MCP servers, skills; versioned, created once and referenced by id), **environment** (Anthropic cloud sandbox or self-hosted), **session** (a running instance; stateful, history kept server-side until you delete it), **events** over SSE (send user turns and tool results, steer or interrupt). Endpoints `/v1/agents`, `/v1/environments`, `/v1/sessions`; header `managed-agents-2026-04-01` (SDKs add it).
- Built-in tools: bash, file read/write/edit/glob/grep, web search/fetch (domain allow/blocklists), MCP servers. Platforms: Claude API, Amazon Bedrock, Claude Platform on AWS, Google Cloud (Anthropic managed). Not ZDR or HIPAA eligible (self-hosted under legacy ZDR excepted).
- Multi-agent: `"multiagent": {"type": "multiagent_20261001"}` with `workflows` (on by default: Claude writes a program the server runs in the background; for many parallel pieces), `subagents` (on by default: persistent threads you can follow up), `advisor` (off by default; `{"type": "enabled", "model": "<id>"}`; the agent's model may not be more capable than the advisor). Bedrock offers only the legacy `coordinator` type.
- Rosters: `predefined_agents` per feature (bare id, `{"type":"agent","id","version"}`, `{"type":"self"}`), up to 20 each; set `inline_agents` to disabled to allow only listed agents. Limits: one delegation level, 25 concurrent child threads per session (advisor and workflow threads excluded); all listed agents must pin the same `inference_geo` or none.
- Cost: every agent bills tokens; set a session budget at creation (cannot be added later; runs pause at the cap); advisor calls bill at the advisor's rate and resend the whole conversation. Steer when workflows start in the system prompt ("start a run when asked to review more than a few contracts"); never "always use a workflow".
- Agents are configuration: create/update them outside the request path (version-controlled files), store the id, start sessions per task; sessions copy settings at creation.

## 4. Others in one line each
- **Pydantic AI**: typed agents (`output_type` as a Pydantic model), dependency injection for tools, provider-agnostic; good for validated outputs in Python services.
- **Google ADK**: Google's agent kit with multi-agent composition and Gemini-first tooling; check the provider adapters you need.
- **CrewAI**: role/task "crews"; quick prototypes; inspect generated prompts and set iteration limits before production.
- **smolagents** (Hugging Face): small code-writing agents; code execution must run in a sandbox (remote executor or container), never in the host process for untrusted tasks.
- **Mastra / Vercel AI SDK** (TS): agents and workflows in TypeScript apps (`@mastra/core` 1.91.0, `ai` 7.1.16); same rules on limits and approvals.

## 5. MCP servers as agent tools
- Pin versions (`npx -y pkg@1.4.2`, `uvx pkg==1.4.2`) or run from a vetted container image digest; `npx -y pkg` pulls whatever is latest at start time.
- Allowlist tools per agent: Claude Agent SDK `allowed_tools` / `disallowed_tools`; OpenAI Agents SDK filters on the server object: `tool_filter=create_static_tool_filter(allowed_tool_names=[...], blocked_tool_names=[...])` (allow list applied first) or a callable receiving `ToolFilterContext` (`run_context`, `agent`, `server_name`); one server instance per agent when policies differ. Expose read-only tools to agents that read untrusted content.
- OpenAI Agents SDK approvals: `require_approval` on `MCPServerStdio`/`MCPServerSse`/`MCPServerStreamableHttp` (`"always"`, per-tool dict, or a callable); names match exactly and tools a server adds later run without approval unless you chose `"always"`. `cache_tools_list=True` avoids `list_tools()` on every run (call `invalidate_tools_cache()` after server upgrades). `HostedMCPTool` (Responses API runs the tools) goes in `tools`, with `require_approval` inside `tool_config`.
- Credentials per server, least privilege, from a secret store; never one god-token shared by all agents.
- Remote MCP over HTTP: authenticate, check `Origin` for local HTTP servers, and treat tool descriptions as untrusted (tool poisoning). Server-building details: domain `agent-tooling` (`mcp-servers.md`).
- Budget tool output: large MCP results flood every later turn; paginate and summarize at the server.

## 6. Symptom -> first three checks
| Symptom | Check first |
|---|---|
| LangGraph loop runs for minutes | `recursion_limit` unset (default 1000) or put inside `configurable`; exit edge condition |
| Resume starts from scratch | different `thread_id`; in-memory checkpointer after restart; checkpointer not passed to `compile` |
| Approval prompt never shows (Claude Agent SDK) | tool pre-approved by `allowed_tools`/mode so `can_use_tool` is skipped: use a hook |
| `TypeError` creating a sub-agent | snake_case fields on `AgentDefinition` |
| OpenAI guardrail fires after a tool side effect | parallel input guardrail; set `run_in_parallel=False` |
| Handoff target ignores safety checks | input guardrails only on first agent; enable for handoffs or add tool guardrails |

## Sources
- LangGraph graph API, interrupts, persistence, v1 migration - https://docs.langchain.com/oss/python/langgraph/graph-api , https://docs.langchain.com/oss/python/langgraph/interrupts , https://docs.langchain.com/oss/python/langgraph/persistence , https://docs.langchain.com/oss/python/migrate/langgraph-v1
- Claude Agent SDK Python reference - https://code.claude.com/docs/en/agent-sdk/python
- OpenAI Agents SDK running agents, guardrails, tools - https://openai.github.io/openai-agents-python/running_agents/ , https://openai.github.io/openai-agents-python/guardrails/ , https://openai.github.io/openai-agents-python/tools/
- Claude Managed Agents overview and multi-agent sessions - https://platform.claude.com/docs/en/managed-agents/overview , https://platform.claude.com/docs/en/managed-agents/multi-agent
- OpenAI Agents SDK MCP - https://openai.github.io/openai-agents-python/mcp/
- PyPI JSON API and npm registry (versions re-checked 2026-12-21)
