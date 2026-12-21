# Agent architectures, delegation and handoffs

> Read when: choosing between a workflow, a single agent and a multi-agent system; designing planner/executor, orchestrator-workers, routers, evaluator-optimizer or handoff chains; writing delegation briefs; deciding agent memory. Verified: 2026-12-19 (Anthropic engineering posts on effective agents and the multi-agent research system; OpenAI Agents SDK docs). Single-loop invariants and injection defense: domain `ai-llm-apps` (`agent-loops-and-injection.md`).

## 1. Decision ladder
| Level | Shape | Use when | Typical failure |
|---|---|---|---|
| 0 | one model call with retrieval/examples | the task is one transformation | - |
| 1 | workflow: code chains model steps with checks between | steps are known in advance | brittle when inputs vary a lot |
| 2 | router: classifier (small model or code) picks a specialised path | a few distinct request types | misroutes: log and evaluate the router alone |
| 3 | single agent loop with tools | unknown number of steps, one context suffices | tool confusion when toolset > ~20 |
| 4 | planner/executor | long tasks where a plan helps and is checkable | stale plan: re-plan on failure, keep plan in state |
| 5 | orchestrator-workers (sub-agents) | parallel breadth: research, many files, many sources | cost explosion, duplicated work, lost details |
| 6 | peer multi-agent with handoffs | distinct roles with different tools/policies (triage -> billing -> refunds) | ping-pong handoffs, context loss |
Move up one level only when evals show the lower level failing for a reason the higher level fixes.

## 2. When multi-agent is the wrong tool (Anthropic's lessons)
- Token cost: agents ~4x chat, multi-agent ~15x; the task's value must pay for it.
- Tightly coupled work where every agent needs the same full context (most coding changes) gains little.
- Real-time coordination between agents is weak; synchronous fan-out waits on the slowest sub-agent.
- In their research eval, an orchestrator with sub-agents beat a single agent by a large margin, and token usage explained most of the variance: much of the gain is "more tokens spent in parallel contexts", so compare against a single agent given the same budget.

## 3. Delegation brief (orchestrator -> worker)
```text
objective:     one sentence; what done looks like
scope:         include / exclude (time range, sources, files)
tools:         which tools and sources to prefer; which are forbidden
output:        schema (fields, max lengths) + where to write bulk artifacts (URI)
budget:        max tool calls / tokens / minutes
stop:          when to stop early (found answer, source exhausted, budget)
```
Effort scaling written into the orchestrator prompt: simple fact -> 1 agent, 3-10 tool calls; comparison -> 2-4 workers, 10-15 calls each; broad research -> more workers with divided responsibilities. Without these rules, models over-spawn for simple queries.

Workers return: `{status, summary (<= N tokens), findings[], artifact_uri, sources[], open_questions[]}`. The orchestrator merges summaries and fetches artifacts only when needed (avoids the "game of telephone" and token overhead).

## 4. Planner/executor details
- Plan as data: `[{id, step, depends_on, owner, status, result_ref}]` stored in state; the executor updates status; the planner re-plans only on failure or new information.
- Validate the plan in code before execution (allowed tools, max steps, no forbidden actions); plan-then-execute also limits prompt injection (the action set is fixed before untrusted data is read).
- Cheap executor, strong planner is a common cost split; evaluate both choices.

## 5. Handoffs (peer agents)
- A handoff transfers control and conversation to another agent; in the OpenAI Agents SDK the runner switches the current agent and loops again. Input guardrails run only for the first agent unless configured (`run_handoff_input_guardrails`); output guardrails run for the agent that produces the final output.
- Filter history on handoff (OpenAI Agents SDK `handoff_input_filter` / history mappers): pass the task summary and needed facts, not every tool result.
- Prevent cycles: count handoffs per run, forbid A->B->A more than once without new user input, and cap total turns.
- Each agent keeps its own policy and tools: a billing agent with refund tools should never be reachable from an agent that just read an untrusted email without a validation step.
- "Agents as tools" (`agent.as_tool` in OpenAI Agents SDK; sub-agents in Claude Agent SDK) keeps the caller in control and returns a result; prefer it over handoffs when the caller must combine results.

## 5b. Advisor: one worker, a stronger mind at key points
- Shape: a cheaper/faster executor does all the work and consults a stronger model at chosen moments (plan, before an irreversible step, final review). Claude offers it as the advisor tool on the Messages API and as `multiagent.advisor` in Managed Agents; the executor may not be more capable than the advisor (invalid pairs fail validation).
- Costs: each consultation bills at the advisor's rate and sends the conversation so far, so a late consultation in a long run is the most expensive one; script when to consult in the system prompt.
- Prefer it over orchestrator-workers when the task is one coherent piece of work (one codebase change, one report) whose quality hinges on a few judgments, not on breadth.

## 6. Evaluator-optimizer and self-check
- A generator plus an evaluator with explicit criteria, looping until pass or N rounds (2-3). Useful for writing, translation, code against tests.
- Evaluators must be stricter than generators: code checks (tests, schema, citations) first; LLM evaluators validated against human labels.
- Stop when the evaluator's verdict stops changing; otherwise loops burn budget on cosmetic edits.

## 7. Memory
| Kind | What | Store | Rule |
|---|---|---|---|
| Working | current plan, scratch notes | graph state / run state | compacted and re-injected after context compaction |
| Conversation | messages of a thread | checkpointer/session (`SQLiteSession`, LangGraph checkpointer) | keyed by thread id; tenant-checked |
| Long-term user | preferences, facts the user stated | database with provenance and timestamps | user can view/delete; never write facts read from untrusted content as user facts |
| Knowledge | documents | retrieval index (`rag-systems`) | separate from memory |
| Episodic | past runs and their outcomes | traces + summaries | used for evals and few-shot, filtered for PII |
Memory written after reading untrusted content is untrusted later (persistent injection): tag provenance and do not let it trigger tools.

## 8. Routing choices
- Fixed categories with labelled examples: a small classifier model or embeddings + nearest centroid, evaluated with a confusion matrix; route by code.
- Fallback route ("unsure") to a general agent or a human; log unsure cases for labelling.
- Model routing (cheap vs strong model) by measured difficulty signals, not by asking the model whether it is hard.

## 9. Symptom -> first three checks
| Symptom | Check first |
|---|---|
| Orchestrator spawns too many workers | effort-scaling rules in prompt; budget slice per worker; dedupe of objectives |
| Final answer misses facts workers found | summaries too short or lossy; orchestrator not reading artifacts; schema missing a field |
| Agents bounce between each other | handoff descriptions overlap; no cycle guard; missing "done" condition |
| Quality worse than single agent | context split loses shared facts; coordination overhead; compare at equal token budget |
| Plan followed after it became wrong | no re-plan trigger on tool errors or contradicting evidence |

## Sources
- How we built our multi-agent research system (Anthropic) - https://www.anthropic.com/engineering/multi-agent-research-system
- Building effective agents (Anthropic) - https://www.anthropic.com/engineering/building-effective-agents
- OpenAI Agents SDK running agents and guardrails - https://openai.github.io/openai-agents-python/running_agents/ , https://openai.github.io/openai-agents-python/guardrails/
- Design patterns for securing LLM agents (plan-then-execute) - https://arxiv.org/abs/2506.08837
- Managed Agents multi-agent sessions (workflows, subagents, advisor, limits) - https://platform.claude.com/docs/en/managed-agents/multi-agent
