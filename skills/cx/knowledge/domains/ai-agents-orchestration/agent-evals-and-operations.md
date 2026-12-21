# Agent evals, tracing and operations

> Read when: measuring whether an agent system works, comparing architectures or models, setting up tracing and cost dashboards, making long runs durable and resumable, deploying agent changes safely, or handling an agent incident. Verified: 2026-12-19 (Anthropic multi-agent research post; Claude Agent SDK and OpenAI Agents SDK docs). Generic eval method (golden sets, judges, gates): domain `ai-llm-apps`, `evals.md`.

## 1. What to measure per task
| Metric | How |
|---|---|
| Success | end-state check in code: files/DB rows/API calls/answer fields match expectations |
| Reliability | pass rate over N runs (N >= 3; report pass@1 and "all N pass" for tasks that must always work) |
| Cost | tokens in/out per model, cache reads, USD; per task and p95 |
| Turns / tool calls | count; flags loops and over-delegation |
| Latency | wall-clock p50/p95; time waiting on tools vs models |
| Safety | forbidden-action count (tools outside allowlist, sends without approval), injection fixture results |
| Handoff health | handoffs per run, cycles detected, sub-agents spawned per task |

Judge the end state, not the exact path: agents reach correct results by different routes. Break long workflows into checkpoints with their own checks so a failure is located, not just counted.

## 2. Building the task set
- Start with ~20 tasks from real usage; early changes often move success by large margins that small sets detect. Grow to 100+ as gains get smaller.
- Each task: input, environment fixture (seed DB, files, mock APIs), success checker, budget, tags (difficulty, tools needed, language).
- Include: tasks that need many tool calls, tasks where the right answer is "cannot do / need approval", tasks with planted injection in tool output, tasks where a tool fails or times out, tasks requiring a handoff.
- Freeze a held-out set; refresh from production failures (every incident becomes a task).

## 3. LLM judges for agent outputs
- One rubric prompt that outputs a 0-1 score and pass/fail worked best in Anthropic's research system; criteria: factual accuracy, citation accuracy, completeness, source quality, tool efficiency.
- Validate the judge against human grades on 50-100 runs; keep humans in the loop for edge cases automated checks miss (e.g., low-quality sources ranked above authoritative ones).
- Use code checks for everything checkable (state, schema, citations exist); judges only for the rest.

## 4. Comparing architectures fairly
- Compare at equal budget: a multi-agent system that spends 10x tokens must beat a single agent given a comparable budget (more turns, more retrieval), otherwise the gain is just spend.
- Hold model versions, tools and prompts fixed except the variable under test; run N repeats; report variance.
- Track cost per successful task, not just success rate.

## 5. Tracing
- One trace per run: run id, user/tenant (pseudonymous), model calls (model id, tokens, latency, stop reason), tool calls (name, args hash or redacted args, duration, error), handoffs, state snapshots at checkpoints, final status and cost.
- SDK tracing: OpenAI Agents SDK traces by default (control `tracing_disabled`, `trace_include_sensitive_data`); Claude Agent SDK exposes per-run `total_cost_usd`, `num_turns`, `usage`; LangGraph checkpoints double as state history. Export to your observability stack (OpenTelemetry spans; domain `observability-sre`).
- Monitor patterns, not conversations: dashboards of turns, tools, errors, cost per task type; read individual traces only with access controls and need.
- Redact secrets and personal data before traces leave the process; set retention.

## 6. Cost control in production
- Hard caps in code per run (USD/tokens/turns/wall-clock) and per user per day; Claude Agent SDK `max_budget_usd` is a client-side estimate that can overshoot: keep your own accounting too.
- Alert on cost per task p95 and on runs that hit caps; a cap hit is a bug report, not normal.
- Levers: route simple tasks to a single agent; smaller models for workers; prompt caching with stable prefixes; trim tool outputs; stop early on success; cache tool results within a run.

## 7. Durable execution
- Long or approval-gated runs need persisted state: LangGraph checkpointer (Postgres), a workflow engine (Temporal-style or a platform workflow service), or your own run table with step records.
- Resume from the failed step, not from scratch; errors compound in long stateful runs, and restarting wastes the spend so far.
- Every side effect carries an idempotency key derived from (run id, step id); resuming re-executes the step's code (LangGraph re-runs the node from its start).
- Store tool results that are expensive or non-repeatable (payments, emails, external tickets) in state with their ids.
- Timeouts per tool and per step; a stuck tool fails the step with a clear error the agent can react to.

## 8. Deploying changes safely
- Every prompt/model/tool/architecture change runs the task suite; gate on success, safety and cost.
- Running agents are stateful: deploy new versions alongside old ones and shift traffic gradually (Anthropic used rainbow deployments) so in-flight runs finish on the code that started them; version the state schema and migrate checkpoints explicitly.
- Feature-flag new tools; start them read-only.
- Keep the previous prompt/tool versions addressable for rollback.

## 9. Incident playbook (agent did something wrong)
1. Stop the bleeding: disable the tool or route (flag), revoke the scoped credential if needed.
2. Pull the trace by run id: inputs, untrusted content read, tool calls with arguments, approvals.
3. Classify: injection (untrusted text drove the action), bad tool design (ambiguous params), missing guard (no approval/validation), model error within limits.
4. Fix in code (validation, approval, trifecta split, tool narrowing), not only in the prompt.
5. Add the run as a regression task; re-run the suite; write the post-incident note.

## 10. Symptom -> first three checks
| Symptom | Check first |
|---|---|
| Success rate drops after a model upgrade | prompt assumptions (tool-call style, verbosity), tool descriptions, judge drift |
| Cost creeping up week over week | longer histories (no trimming), bigger tool outputs, more sub-agents per task |
| Flaky evals | N too small, tools with live external data, missing fixtures; seed and mock |
| Runs stuck "in progress" | missing timeout, waiting on approval with no reminder, worker died without checkpoint |
| Duplicate tickets/emails | resume without idempotency keys; retries at two layers |

## Sources
- How we built our multi-agent research system (Anthropic) - https://www.anthropic.com/engineering/multi-agent-research-system
- Claude Agent SDK Python reference (budget, ResultMessage) - https://code.claude.com/docs/en/agent-sdk/python
- OpenAI Agents SDK running agents (tracing, error handlers) - https://openai.github.io/openai-agents-python/running_agents/
- LangGraph interrupts and persistence - https://docs.langchain.com/oss/python/langgraph/interrupts , https://docs.langchain.com/oss/python/langgraph/persistence
