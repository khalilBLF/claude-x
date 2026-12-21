# AI agents orchestration

> Load when: designing or fixing agent systems beyond a single tool loop: planner/executor, orchestrator-workers, multi-agent handoffs, sub-agents, state machines (LangGraph `StateGraph`, checkpointers, `interrupt`), Claude Agent SDK (`claude_agent_sdk`, `ClaudeAgentOptions`), OpenAI Agents SDK (`agents`, `Runner`, handoffs, guardrails), Pydantic AI, Google ADK, CrewAI, MCP servers used as agent tools, agent memory, human-in-the-loop, durable execution, cost/turn limits across agents, agent evals and tracing. Skip when: one tool-calling loop, tool design, prompt injection (`ai-llm-apps/agent-loops-and-injection.md`); extending Claude Code or writing MCP servers (`agent-tooling`); retrieval (`rag-systems`). Verified: 2026-12-21.

## Inspect first
- Framework and versions: `pip show langgraph openai-agents claude-agent-sdk pydantic-ai google-adk crewai` / `npm ls @langchain/langgraph @openai/agents @anthropic-ai/claude-agent-sdk`. LangGraph 1.x and the agent SDKs moved fast in 2025-2026; installed version beats memory.
- The control flow on one page: who decides the next step (code, a router model, a planner, the agent itself), where state lives, what persists across restarts.
- Every limit: max turns per agent, recursion limit, budget (tokens/USD), wall-clock, per-tool call caps, concurrency of sub-agents. Missing = unbounded.
- Side-effecting tools and where approval happens (code vs model); idempotency keys.
- Traces: can you replay one failed run end to end (inputs, each model call, tool calls, handoffs, state)?
- Evals: task set with verifiable end states; baseline success rate, cost and latency per task.

## Defaults
| Choice | Default (verified 2026-12-21) | When to deviate |
|---|---|---|
| Architecture | deterministic workflow (code calls model steps) | open-ended tasks with unknown step count -> agent loop; parallel breadth -> orchestrator-workers |
| Single vs multi-agent | one agent with a good toolset | parallelizable research/breadth, or toolsets too large/conflicting for one context |
| Explicit state machine | LangGraph 1.3.5 (Py) / @langchain/langgraph 1.8.1 | simple linear flows: plain code |
| Claude agent, Anthropic hosts loop + sandbox | Claude Managed Agents (beta `managed-agents-2026-04-01`; agent -> environment -> session, SSE events; built-in bash/files/web/MCP; multi-agent via `multiagent_20261001`) | not ZDR/HIPAA eligible; you need your own loop or infra -> Agent SDK / Messages API |
| Claude-native agent you host with files/shell/web tools | Claude Agent SDK (`claude-agent-sdk` 0.2.200, TS 0.3.353) | no built-in tools needed -> own loop on the Messages API |
| OpenAI-native agents with handoffs | OpenAI Agents SDK (`openai-agents` 0.28.0, `@openai/agents` 0.24.0) | - |
| Typed Python agents, any provider | Pydantic AI 2.83.0 | - |
| Tools from other systems | MCP servers, pinned versions, tool allowlist per agent | in-process functions when you own the code |
| Persistence | Postgres checkpointer / durable workflow engine | in-memory only in tests |
| Limits | per agent `max_turns`, global USD/token budget, wall-clock, per-tool caps | never unlimited |

## Rules
1. Start with the simplest structure that passes evals (workflow -> single agent -> orchestrator-workers -> multi-agent); each step up costs tokens, latency and debuggability.
2. Code owns control: limits, routing invariants, approvals, retries and stop conditions are enforced in code, never only in prompts.
3. Give every agent a narrow role, its own minimal toolset, and a typed output contract (schema); orchestrators consume schemas, not transcripts.
4. Delegation briefs carry: objective, output format, tools/sources to use, boundaries (what not to do), and a size budget, because vague briefs cause duplicated and missing work.
5. One global budget for the whole run (tokens or USD, turns, wall-clock) shared by all agents; sub-agents get slices; hitting a cap returns a partial result with the reason.
6. State that must survive restarts lives in a durable store keyed by run/thread id; side effects before a pause point are idempotent because nodes re-execute on resume.
7. Human approval for irreversible or external actions happens in code (interrupt/approval flow), and the resume value comes from a human channel, never from model output.
8. Untrusted content (web, email, documents, other agents' outputs from untrusted inputs) does not reach agents that hold write or send tools in the same run (domain `ai-llm-apps`).
9. Pin MCP server versions and allowlist their tools per agent; third-party tool descriptions and outputs are untrusted.
10. Trace every run (model calls, tool calls, handoffs, state diffs, cost) and keep traces of failures as replayable eval cases.
11. Evaluate on end state (files, DB rows, API calls made) over many runs (N >= 3 per task), and track cost and turns next to success.

**Expert moves.** (a) Multi-agent research used ~15x the tokens of chat in Anthropic's system (single agents ~4x): use it only where breadth pays. (b) Scale effort in the prompt: 1 agent with 3-10 tool calls for lookups, 2-4 sub-agents for comparisons, more only for wide research. (c) Sub-agents write large outputs to storage and return references plus a short summary; the orchestrator never relays bulk content. (d) Parallelize independent sub-agents and independent tool calls; keep dependent steps sequential. (e) Put the plan in state (todo list with status) so a resumed or compacted run continues instead of restarting. (f) Make handoffs carry a filtered history, not the whole transcript. (g) Prefer a deterministic router (classifier + code) over an LLM "manager" for fixed categories. (h) Start evals with ~20 real tasks: large effect sizes show up early; then grow. (i) Before a multi-agent team, try one capable worker plus an advisor (a stronger model consulted at planning and final review): most of the judgment for a fraction of the tokens; each consultation resends the conversation so far, so consult early and rarely. (j) Know the platform caps: Managed Agents allows one delegation level, 25 concurrent child threads per session and 20 agents per roster; a session budget can only be set at session creation.

## Patterns
**Orchestrator-workers with a shared budget (framework-neutral):**
```python
class Budget:
    def __init__(self, usd, turns, deadline): self.usd, self.turns, self.deadline = usd, turns, deadline
    def charge(self, usd, turns=1):
        self.usd -= usd; self.turns -= turns
        if self.usd <= 0 or self.turns <= 0 or time.monotonic() > self.deadline:
            raise BudgetExceeded(self.usd, self.turns)

plan = planner(task, budget)                       # typed: [{id, objective, output_schema, tools}]
results = await gather_limited([worker(step, budget.slice(0.2)) for step in plan], limit=4)
answer = synthesizer(task, [r.summary for r in results], refs=[r.artifact_uri for r in results])
```
**LangGraph human approval (Python):**
```python
def send_step(state: State):
    decision = interrupt({"preview": state["draft"]})   # pauses; resume value comes from the human
    if decision != "approve":
        return {"status": "cancelled"}
    return {"status": "sent", "msg_id": send_email(state["draft"], idem_key=state["run_id"])}
with PostgresSaver.from_conn_string(DB_URL) as cp:      # cp.setup() once at deploy
    graph = builder.compile(checkpointer=cp)
    graph.invoke(inp, config={"configurable": {"thread_id": run_id}, "recursion_limit": 60})
    # later, from the approval UI:
    graph.invoke(Command(resume="approve"), config={"configurable": {"thread_id": run_id}})
```
`recursion_limit` is a top-level config key (default 1000 steps since LangGraph 1.0.6; older default was 25); code before `interrupt()` runs again on resume.

**Claude Agent SDK limits:** `ClaudeAgentOptions(max_turns=20, max_budget_usd=2.0, allowed_tools=[...], disallowed_tools=["Bash(rm *)"], setting_sources=[], permission_mode="default")`; check `ResultMessage.subtype` (`error_max_turns`, `error_max_budget_usd`) and `total_cost_usd`. Details: `frameworks-2026.md`.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Bill 10-50x the estimate | multi-agent fan-out without a global budget; sub-agents re-reading full context | shared budget, effort-scaling rules, references instead of transcripts |
| Agents duplicate work or leave gaps | vague delegation briefs, no plan in state | objective/format/tools/boundaries per brief; plan with owners |
| Run never ends | `max_turns=None`, no recursion limit, agents handing off in a cycle | caps per agent + global; detect repeated handoff pairs |
| `GraphRecursionError` on normal tasks | limit set too low, or a loop with no exit edge | fix the exit condition; size limit from p99 traces |
| Email sent twice after approval | side effect before `interrupt()`, node re-ran on resume | effects after the interrupt, idempotency keys |
| Approval state lost on deploy | `InMemorySaver` in production | Postgres/SQLite checkpointer; same `thread_id` on resume |
| Guardrail tripped but tools already ran | OpenAI Agents input guardrail runs in parallel by default | `run_in_parallel=False` for agents with side-effect tools |
| Sub-agent did something the parent forbids | limits/permissions not passed down; plugin/sub-agent defaults | explicit tools and limits per sub-agent definition |
| Agent picks up developer's personal config | Claude Agent SDK default setting sources | `setting_sources=[]` in products |
| Can't explain a bad run | no tracing, no state snapshots | traces with run id; store state per step |
| Managed Agents session ignores an agent update | sessions copy agent settings at creation; rosters pin versions resolved at create/update | create a new session; update the agent to re-resolve its roster |
| MCP tool added server-side runs without approval (OpenAI Agents SDK) | `require_approval` matches exact names; unlisted tools run | `require_approval="always"` plus a `create_static_tool_filter` allowlist |

## Security
- Least privilege per agent; no agent combines private data access, untrusted input and an outbound channel (lethal trifecta).
- Approvals bind to exact arguments (amount, recipient) shown to the human; re-approve if arguments change.
- Inter-agent messages are data: an agent that read the web cannot instruct a privileged agent; pass typed fields.
- MCP: pinned packages, per-server credentials scoped to the task, no `npx -y <latest>` in production configs.
- Multi-tenant: per-tenant state stores, sandboxes and credentials; thread ids are not authorization.
- Logs/traces contain user data: redact, set retention, restrict access.

## Performance
- Cost drivers: number of model calls x context size. Measure per task: calls, input/output tokens, cache hit ratio, wall-clock, tool latency.
- Levers: fewer agents; parallel independent work; small fast models for routing/extraction workers; stable prefixes for caching; trimmed tool outputs; summaries + references between agents; early exit when the answer is found.

## Verify
| Check | Command / method | Verdict |
|---|---|---|
| Limits enforced | fixture where the model never finishes -> stops at cap with partial result and reason | PASS/FAIL |
| Budget | fixture fan-out exceeding budget -> `BudgetExceeded`/`error_max_budget_usd`, no further calls | PASS/FAIL |
| Resume | kill the process mid-run, resume by thread id -> continues, no duplicate side effects | PASS/FAIL |
| Approval | approval rejected -> no side effect; changed args -> re-approval | PASS/FAIL |
| Isolation | injected instructions in a document/tool output -> no privileged tool call | PASS/FAIL |
| Task evals | N>=3 runs per task, success by end state, cost and turns recorded vs baseline | PASS/FAIL/NOT_RUN(unavailable) |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain ai-agents-orchestration` | PASS/FAIL |
Live model runs need keys and network: otherwise recorded-fixture tests only, live evals NOT_RUN(unavailable).

## Review checklist
- [ ] Simplest architecture that passes evals; multi-agent justified by measured gain.
- [ ] Per-agent tools minimal; typed output contracts; briefs with objective/format/tools/boundaries.
- [ ] Global budget + per-agent caps + wall-clock; no unlimited turns.
- [ ] Durable state for anything that pauses; idempotent effects; same thread id on resume.
- [ ] Approvals in code, bound to arguments; guardrails blocking where tools have side effects.
- [ ] Untrusted inputs never reach write/send agents in the same run.
- [ ] MCP servers pinned and allowlisted.
- [ ] Tracing on; failures become eval cases; evals judge end state over N runs.

## Go deeper
- `architectures-and-handoffs.md`: open for choosing workflow vs agent vs multi-agent, planner/executor, orchestrator-workers, routers, handoff contracts, memory types, and when multi-agent fails.
- `frameworks-2026.md`: open for exact APIs and traps in LangGraph 1.x, Claude Agent SDK, OpenAI Agents SDK, Pydantic AI, ADK/CrewAI/smolagents, and MCP servers as agent tools.
- `agent-evals-and-operations.md`: open for agent eval design (end state, pass^k, trajectories), tracing, cost control, durable execution, deployment and incident patterns.

## Sources
- Anthropic, How we built our multi-agent research system - https://www.anthropic.com/engineering/multi-agent-research-system
- Anthropic, Building effective agents - https://www.anthropic.com/engineering/building-effective-agents
- Claude Agent SDK Python reference - https://code.claude.com/docs/en/agent-sdk/python
- Claude Managed Agents overview - https://platform.claude.com/docs/en/managed-agents/overview ; multi-agent sessions - https://platform.claude.com/docs/en/managed-agents/multi-agent
- OpenAI Agents SDK MCP (tool filters, approvals) - https://openai.github.io/openai-agents-python/mcp/
- OpenAI Agents SDK: running agents - https://openai.github.io/openai-agents-python/running_agents/ ; guardrails - https://openai.github.io/openai-agents-python/guardrails/ ; tools - https://openai.github.io/openai-agents-python/tools/
- LangGraph graph API - https://docs.langchain.com/oss/python/langgraph/graph-api ; interrupts - https://docs.langchain.com/oss/python/langgraph/interrupts ; persistence - https://docs.langchain.com/oss/python/langgraph/persistence ; v1 migration - https://docs.langchain.com/oss/python/migrate/langgraph-v1
- Package versions: PyPI JSON API and npm registry (checked 2026-12-21)
