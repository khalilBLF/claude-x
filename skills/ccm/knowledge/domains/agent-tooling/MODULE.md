# Agent tooling: extending coding agents

> Load when: writing or fixing Claude Code skills (`SKILL.md`), hooks (`settings.json` `hooks`, `hooks/hooks.json`), plugins (`.claude-plugin/plugin.json`, `marketplace.json`), subagents (`.claude/agents/*.md`), slash commands, MCP servers or clients (`@modelcontextprotocol/*`, `mcp` Python), Claude Agent SDK apps, `CLAUDE.md`/`AGENTS.md`, agent context/tool design, agent evals. `claude -p` scripts, `claude-code-action`. Skip when: app only calls an LLM API -> `ai-llm-apps`; multi-agent app design -> `ai-agents-orchestration`. Verified: 2026-12-21.

## Inspect first
- `claude --version` (npm latest 2.1.353, 2026-12-21); docs give a minimum version per field.
- Extension files: `ls -a .claude .claude/{skills,agents,commands} .claude-plugin 2>/dev/null`; `.mcp.json`, `CLAUDE.md`, `AGENTS.md`.
- Hook config in all layers: `~/.claude/settings.json`, `.claude/settings.json`, `.claude/settings.local.json`, plugin `hooks/hooks.json`, skill/agent frontmatter `hooks:`. They merge.
- Plugin: `claude plugin validate ./plugin-dir` (`--strict` in CI).
- MCP: `claude mcp list`, `claude mcp get <name>`, `/mcp` in a session; SDK versions `npm ls @modelcontextprotocol/server @modelcontextprotocol/sdk` / `pip show mcp`.
- Agent SDK: `npm ls @anthropic-ai/claude-agent-sdk` / `pip show claude-agent-sdk`.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Reusable instructions | Skill `.claude/skills/<name>/SKILL.md` (skills beat `.claude/commands/` on name clash) | always-on facts -> `CLAUDE.md` (< 200 lines) or path-scoped `.claude/rules/` |
| Deterministic enforcement | Hook (`PreToolUse` deny, `PostToolUse` format/lint) | judgment calls -> `prompt`/`agent` hook types or a skill |
| Isolated heavy work | Subagent with restricted `tools` | frequent back-and-forth with the user -> stay in main thread |
| Sharing | Plugin in a marketplace | one repo only -> commit `.claude/` |
| External system access | MCP server: Streamable HTTP (remote) or stdio (local) | a CLI exists and output is small -> call the CLI |
| MCP spec | 2026-07-28 (verified 2026-12; stateless core) | clients that only speak 2025-11-25: check SDK back-compat |
| MCP TS SDK | v2 `@modelcontextprotocol/server` / `client` 2.6.0 (verified 2026-12) | v1 `@modelcontextprotocol/sdk` 1.32.3 is maintenance-only |
| MCP Python SDK | `mcp` 2.4.0 (`MCPServer` from `mcp.server`) | stuck on v1: pin `mcp>=1.28,<2` |
| Embedding Claude Code in an app | Claude Agent SDK: `@anthropic-ai/claude-agent-sdk` 0.3.353 / `claude-agent-sdk` 0.2.200 | hosted loop + sandbox: Managed Agents (`ai-agents-orchestration`); no built-in tools: own loop |
| Project instructions file | `CLAUDE.md`; Claude Code also reads `AGENTS.md` | multi-agent repos: keep one source and import with `@path` |

## Rules
1. A skill `description` decides whether it ever loads: lead with the use case and trigger words; `description` + `when_to_use` are capped at 1,536 chars in the listing. Body < 500 lines; detail goes to files referenced from SKILL.md with "open when".
2. Frontmatter starts on line 1 of SKILL.md, or it is treated as content. Unknown fields are ignored silently: typos fail open.
3. Side-effecting workflows (deploy, send, publish) get `disable-model-invocation: true`: only the user triggers them and the description leaves the context (zero listing cost).
4. Reference bundled files via `${CLAUDE_SKILL_DIR}` (skills) or `${CLAUDE_PLUGIN_ROOT}` (plugins); never relative to cwd. Persist state in `${CLAUDE_PLUGIN_DATA}`, never in `${CLAUDE_PLUGIN_ROOT}` (replaced on update).
5. Hooks that enforce policy use exit 2 (stderr fed to Claude) or JSON `permissionDecision: "deny"`, plus `onFailure: "block"` (v2.1.295+; no effect on Stop/SubagentStop/TaskCompleted/TeammateIdle or async hooks) so a crash/timeout (600 s default) also blocks. Exit 1 is non-blocking: it lets the action through.
6. Hook JSON decision fields go inside `hookSpecificOutput` with `hookEventName`; misplaced top-level fields are ignored without error (`claude --debug` shows "unrecognized keys").
7. Stop hooks that force continuation must exit early when input `stop_hook_active` is true; Claude Code overrides after 8 consecutive blocks.
8. Hook scripts: read JSON from stdin with `jq`/a parser, quote every variable, use absolute paths (`"$CLAUDE_PROJECT_DIR"/...`), fail closed on unparsable input, never `eval` tool input.
9. Subagents get the minimum `tools` (reviewers: no Edit/Write). Descriptions short (all custom descriptions > 15,000 tokens warns); detail in the body.
10. MCP tool outputs stay small: paginate/filter/truncate with a hint on how to narrow. Claude Code warns above 10,000 tokens and caps at 25,000 by default (`MAX_MCP_OUTPUT_TOKENS`).
11. MCP stdio servers write protocol only to stdout; all logs go to stderr. One stray `print` corrupts the stream.
12. MCP tool errors return a result with an actionable message (what was wrong, a valid example), not a stack trace or bare code.
13. Plugin component paths start with `./` and stay inside the plugin root (`..` fails validation); everything except `plugin.json` lives at the plugin root, not inside `.claude-plugin/`.
14. Bump plugin `version` for every release users must receive: a set `version` pins users to it.
15. Never trust skill/hook/MCP config from an untrusted repo: review `allowed-tools`, hooks, and `.mcp.json` before running Claude Code there; `claude -p` without `--bare` runs them with no trust dialog.

**Expert moves**
- Prove a skill with numbers: trigger eval (~20 queries with near-misses, 3 runs, pass at 0.5, 60/40 split) plus skill-on/off A/B on pass rate and tokens (`skill-design-and-evals.md`).
- Non-negotiable skill rules go in the first ~5k tokens of SKILL.md: after compaction only that much is re-attached.
- "Must always" belongs to a hook or permission rule; skills and CLAUDE.md are advice. Policy hooks fail closed (deny/exit 2 + `onFailure: "block"`) and ship with fixture tests.
- Deterministic steps become bundled scripts whose output is the only token cost; prose is for judgment.
- Headless/CI: `--bare`, exact `--allowedTools`, `--max-turns` + `--max-budget-usd`, gate on `is_error` and on `system/init` `plugin_errors`/`mcp_server_errors` (`headless-ci-automation.md`).
- Any job reading issue/PR/web text loses one leg of the trifecta: no secrets, no write token, or no egress.
- MCP: design tools from eval transcripts; match the client's spec revision before an SDK major upgrade.

## Patterns
**SKILL.md that triggers and stays cheap:**
```yaml
---
name: release-notes
description: Draft release notes from merged PRs and tags. Use when the user asks for a changelog, release notes, or "what changed since vX".
allowed-tools: Bash(git log *) Bash(git tag *)
---
1. Run `git log --oneline $(git describe --tags --abbrev=0)..HEAD`.
2. Group by type; for format rules open `${CLAUDE_SKILL_DIR}/reference/format.md`.
```
`$ARGUMENTS`, `$0..$N`, named `arguments`; `` !`cmd` `` injects output before Claude reads it (non-zero exit aborts: `|| true`). `context: fork` runs it in a subagent with no chat history: the body must be a full task.

**Hook: block a dangerous command (PreToolUse, Bash):**
```bash
#!/bin/bash
cmd=$(jq -er '.tool_input.command // ""') || { echo '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"unreadable input"}}'; exit 0; }
case "$cmd" in *"rm -rf"*|*"git push --force"*)
  jq -n --arg r "Blocked: $cmd" '{hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:$r}}';;
esac
exit 0
```
`permissionDecision`: `allow|deny|ask|defer`; `updatedInput` rewrites args; `PostToolUse` may return `updatedToolOutput`. The `if` field narrows but is best-effort: enforce with permissions.

**Subagent file** `.claude/agents/security-reviewer.md`: frontmatter `name`, `description: Reviews diffs for injection, authz and secrets issues. Use proactively after auth or API changes.`, `tools: Read, Grep, Glob`, `model: sonnet`, `effort: medium`; body = its system prompt ("Return path:line, severity, fix. No edits.").
Subagents nest up to 3 levels by default (`CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`); remove `Agent` from `tools` to stop nesting. Plugin subagents ignore `hooks`, `mcpServers`, `permissionMode`.

**MCP server (TS SDK v2 2.6.0; v1 passed a raw shape, v2 takes a schema object):**
```ts
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
const server = new McpServer({ name: "orders", version: "1.0.0" });
server.registerTool("orders_search", { description: "Search orders by customer or status. Max `limit` rows.",
  inputSchema: z.object({ query: z.string(), limit: z.number().int().max(50).default(10) }) },
  async ({ query, limit }) => ({ content: [{ type: "text", text: JSON.stringify(await search(query, limit)) }] }));
await server.connect(new StdioServerTransport());
```
Register: `claude mcp add --transport stdio orders -- node dist/server.js` or `--transport http orders https://host/mcp`; `--scope project` writes `.mcp.json`.

**Tool and context design:** few task-shaped namespaced tools, readable fields, default page sizes, errors that teach, destructive tools annotated; just-in-time retrieval by id; subagents return 1-2k token summaries (`mcp-servers.md`, `token-efficiency.md`).

**Agent SDK:** `query({ prompt, options })`; omitted `settingSources` loads user/project/local settings, CLAUDE.md and skills like the CLI: pass `[]` (+ `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`) for reproducible or multi-tenant runs. Restrict via `allowedTools`, `hooks` callbacks, `agents`, `mcpServers`. Products must use API-key auth, not claude.ai login.

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| Skill never auto-loads | vague description, `disable-model-invocation: true`, frontmatter not on line 1 | intent+trigger description; trigger eval |
| Skill aborts on invoke | `!` command exited non-zero or denied by permissions | `|| true`, add to `allowed-tools` |
| Hook "does nothing" | JSON at wrong level, exit 1 instead of 2, shell profile echoes text before JSON | `hookSpecificOutput`, exit 2, guard profile output with `[[ $- == *i* ]]` |
| Claude never stops | Stop hook without `stop_hook_active` guard | exit 0 when true |
| Plugin component missing | path without `./`, outside root, manifest key replaced default dir | `claude plugin validate`; list default dir |
| Users stuck on old plugin | `version` not bumped | bump it |
| MCP server "connected" but no tools / garbage | logs on stdout, crash on startup | stderr logging; run under the Inspector |
| MCP client errors after SDK upgrade | 2026-07-28 removed `initialize`, sessions, `Mcp-Session-Id` | upgrade both ends or pin; test real client |
| Read-only subagent edits files | `tools` omitted (inherits all) | explicit `tools` |
| SDK agent uses dev's personal settings | default `settingSources` | `settingSources: []` |
| Cloud sandbox: hooks fail on missing `jq` | tool not installed | `command -v`; Node/Python hooks |

## Security
- Hooks run arbitrary shell with your privileges: review hooks in every repo you open; exec form; quote. Project frontmatter hooks run only after workspace trust (`-p` is not trust).
- Skill `allowed-tools` grants silent permission: exact commands (`Bash(git log *)`), never `Bash(*)`.
- MCP servers: least-privilege credentials, input validation, tenant scoping, confirmed destructive tools; third-party tool text is untrusted (tool poisoning); local HTTP binds localhost + checks `Origin` (`mcp-servers.md`).
- Secrets: `sensitive: true` userConfig, never literal tokens in `.mcp.json`. Multi-tenant Agent SDK: per-tenant filesystem, `settingSources: []`, no auto memory.

## Performance
Token cost is the metric: `node "${CLAUDE_SKILL_DIR}/kit/tokens.mjs"`, `/context`, `/skill-doctor`. Levers: short descriptions (always loaded), lean bodies, small MCP outputs, stable tool order (prompt cache), subagents for log-heavy work, `/clear` between tasks (`token-efficiency.md`).

## Verify
| Check | Command | Verdict |
|---|---|---|
| Plugin manifest and paths | `claude plugin validate ./plugin --strict` | PASS/FAIL / NOT_RUN(no claude) |
| Hook logic | pipe fixture JSON: `echo '{"tool_input":{"command":"rm -rf /"}}' \| ./hook.sh; echo $?` and assert output/exit | PASS/FAIL |
| Hook wiring | `claude --debug` then trigger; `/hooks` lists it | PASS / NOT_RUN(no interactive session) |
| Skill triggering | trigger-eval script over `claude -p` stream-json (`skill-design-and-evals.md`) | PASS/FAIL / NOT_RUN(no claude) |
| MCP server protocol | `npx @modelcontextprotocol/inspector` (2.20.0) or SDK client test calling each tool | PASS/FAIL |
| MCP in Claude Code | `claude mcp add ...` then `claude mcp get <name>` shows connected | PASS / NOT_RUN(unavailable) |
| Code gate | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` | PASS/FAIL |
| Agent behavior | eval tasks with verifiable end state (`ai-llm-apps` evals) | PASS/FAIL |

## Review checklist
- [ ] Skill description: intent + triggers + boundary, <= 1,024 chars; body lean; deep files one level deep with "open when".
- [ ] Frontmatter names exact (camelCase agents, kebab skills); side-effect skills `disable-model-invocation: true`; `allowed-tools` exact commands.
- [ ] Hooks: stdin parsed, quoted, absolute paths, deny/exit 2 + `onFailure: "block"`; Stop hooks guard `stop_hook_active`.
- [ ] Subagents have explicit minimal `tools`; Agent SDK production sets `settingSources`.
- [ ] Plugin: `./` paths, only `plugin.json` in `.claude-plugin/`, `version` bumped, validate passes.
- [ ] MCP: stdout clean, outputs paginated, errors actionable, destructive tools confirmed, SDK/spec match client; no secrets in `.mcp.json`/settings.
- [ ] CI: `--bare`, exact tools, turn/budget caps, `is_error` gate, action `@v1` inputs.

## Go deeper
- `claude-code-extensions.md` - open for field tables: skill frontmatter, hook events/exit codes, subagents, plugin layout.
- `mcp-servers.md` - open when building/upgrading an MCP server or client: 2026-07-28 changes, transports, auth, testing.
- `settings-permissions.md` - open for settings scopes, allow/ask/deny matching traps, modes, workspace trust.
- `token-efficiency.md` - open when context is heavy or delegation/compaction decisions matter.
- `skill-design-and-evals.md` - open for description formula, progressive-disclosure budgets, degrees of freedom, trigger and output evals, router skills.
- `headless-ci-automation.md` - open for `claude -p`, `--bare`, json/stream-json parsing, unattended permissions, `claude-code-action@v1`, CI cost caps.
- Siblings: `ai-agents-orchestration` (multi-agent systems, Agent SDK apps), `ai-llm-apps` (API, evals), `security`.

## Sources
- Claude Code skills, hooks, subagents, plugins, MCP, memory - https://code.claude.com/docs/en/skills , https://code.claude.com/docs/en/hooks , https://code.claude.com/docs/en/sub-agents , https://code.claude.com/docs/en/plugins-reference , https://code.claude.com/docs/en/mcp , https://code.claude.com/docs/en/memory
- Agent SDK - https://code.claude.com/docs/en/agent-sdk/overview ; headless - https://code.claude.com/docs/en/headless ; GitHub Actions - https://code.claude.com/docs/en/github-actions
- Skill authoring best practices - https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices
- MCP 2026-07-28 changelog - https://modelcontextprotocol.io/specification/2026-07-28/changelog
- Anthropic, Writing effective tools for agents - https://www.anthropic.com/engineering/writing-tools-for-agents
- Anthropic, Effective context engineering for AI agents - https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents
- anthropics/skills (Apache-2.0 for many skills; ideas adapted: skill structure) - https://github.com/anthropics/skills
