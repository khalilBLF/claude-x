# Claude Code extension reference

> Read when: you need exact field names, events, exit codes, or layout rules for skills, hooks, subagents, slash commands, plugins, CLAUDE.md. Verified 2026-12-21 on code.claude.com; npm `@anthropic-ai/claude-code` 2.1.353. Fields added recently state a minimum version in the docs: check `claude --version` before relying on one.

## Skills
Locations (name clash: enterprise > personal > project; plugin skills are namespaced `plugin:skill`):
`~/.claude/skills/<name>/SKILL.md` (personal), `.claude/skills/<name>/SKILL.md` (project, commit it),
nested `<subdir>/.claude/skills/` (loads on demand), `--add-dir` dirs, plugin `skills/<name>/SKILL.md`.
Reserved names: `synced`, `anthropic-skills` and anything starting `anthropic-skills:`.

| Field | Meaning |
|---|---|
| `name` | command name; defaults to directory name |
| `description` | what + when; drives auto-loading; key use case first |
| `when_to_use` | extra trigger text; with description capped at 1,536 chars in the listing |
| `argument-hint`, `arguments` | autocomplete hint; named positional args for `$name` |
| `disable-model-invocation` | `true`: only the user can run it; description not in context |
| `user-invocable` | `false`: hidden from `/` menu, Claude-only |
| `allowed-tools` / `disallowed-tools` | tools usable without prompt / denied while active |
| `model`, `effort` | model for the turn (`inherit` ok); `low`..`max` |
| `context: fork`, `agent`, `background` | run in a subagent (no chat history); agent type; `false` waits |
| `hooks`, `paths`, `shell` | scoped hooks; globs that activate the skill; `bash`/`powershell` for `!` |
| `metadata`, `license`, `compatibility` | informational (compatibility <= 500 chars) |
Outside Claude Code (claude.ai upload, Skills API) only `name`, `description`, `license`, `compatibility`,
`metadata`, `allowed-tools` are allowed; other keys are a hard error. Keep portable skills to those.

Loading: descriptions always in context; body loads on invocation and stays in the conversation. On auto-compaction
Claude Code re-attaches recent skills, first 5,000 tokens each, 25,000 tokens total. Edits to personal/project skills
apply live; `/reload-skills` if a new one does not appear.

Substitutions: `$ARGUMENTS`, `$ARGUMENTS[N]`/`$N` (0-based), `$name`, `${CLAUDE_SKILL_DIR}`, `${CLAUDE_PROJECT_DIR}`,
`${CLAUDE_SESSION_ID}`, `${CLAUDE_EFFORT}`, plugin-only `${CLAUDE_PLUGIN_ROOT}`/`${CLAUDE_PLUGIN_DATA}`. No placeholder
-> `ARGUMENTS: <value>` is appended. Escape a literal `$` as `\$`.
Dynamic context: `` !`cmd` `` at line start or after whitespace, or a ```` ```! ```` block. Output is inserted as plain
text. Non-zero exit aborts the invocation; commands are checked against permissions; `disableSkillShellExecution`
blocks them. To pre-approve a bundled script, use the identical path in body and `allowed-tools`:
`allowed-tools: Bash("${CLAUDE_SKILL_DIR}/scripts/render.sh" *)`.

Evaluate a skill: prompts that should and should not trigger it, run in fresh sessions, compared with the skill off.
`/skill-doctor` lists skills that cost context and are rarely used.

## Slash commands
`.claude/commands/<name>.md` still works with the same frontmatter except `name` and `paths`, and Claude can invoke
them. New work: skills (only skills support supporting files). Convert by moving to `.claude/skills/<name>/SKILL.md`.

## Hooks
Config: `~/.claude/settings.json`, `.claude/settings.json`, `.claude/settings.local.json`, managed policy, plugin
`hooks/hooks.json` (wrapped in a top-level `"hooks"` key), skill/agent frontmatter. All merge; identical handlers run once.
Types: `command`, `http` (POST event JSON), `mcp_tool`, `prompt` (single-turn model decision), `agent` (experimental).

Events: session `SessionStart`, `SessionEnd`, `Setup`; turn `UserPromptSubmit`, `UserPromptExpansion`, `Stop`,
`StopFailure`, `Interrupt`; tool `PreToolUse`, `PermissionRequest`, `PermissionDenied`, `PostToolUse`,
`PostToolUseFailure`, `PostToolBatch`; agents `SubagentStart`, `SubagentStop`, `TaskCreated`, `TaskCompleted`,
`TeammateIdle`; config `InstructionsLoaded`, `ConfigChange`, `CwdChanged`, `DirectoryAdded`, `FileChanged`,
`WorktreeCreate`, `WorktreeRemove`; `PreCompact`, `PostCompact`, `PreModelSwitch`, `PostModelSwitch`; MCP
`Elicitation`, `ElicitationResult`; `Notification`, `MessageDisplay`, `PreSkillShellCommand`.

Exit codes: `0` success (JSON on stdout applied; plain stdout becomes context on `UserPromptSubmit`,
`UserPromptExpansion`, `SessionStart`, `PostModelSwitch`). `2` blocks on blocking events, stderr goes to Claude.
Other codes: non-blocking error, action proceeds unless `onFailure: "block"`. Exceptions: `PermissionRequest`
ignores exit 2 (use the `decision` object); `WorktreeCreate` fails on any non-zero; `Elicitation` exit 2 declines.
With exit 2, JSON `continue: false` on `Stop`/`SubagentStop` ends the turn; even `permissionDecision: "allow"` does
not let a `PreToolUse` call through.

JSON output: universal `continue`, `stopReason`, `systemMessage`, `terminalSequence`; event fields inside
`hookSpecificOutput` with `hookEventName`: `permissionDecision` (`allow`/`deny`/`ask`/`defer` on PreToolUse),
`permissionDecisionReason`, `additionalContext` (<= 10,000 chars each), `updatedInput` (PreToolUse; inside
`decision` for PermissionRequest), `updatedToolOutput` (PostToolUse), `retry: true` (PermissionDenied). Top-level
`decision: "block"` + `reason` on events such as `Stop` and `TaskCreated`.

Matchers: `*`/empty = all; plain names or `A|B`/`A,B` = exact; any other character = unanchored JS regex (use
`^...$`). MCP tools: `mcp__<server>__<tool>`; plugin servers `mcp__plugin_<plugin>_<server>__<tool>`. The `if`
field takes one permission rule and is best-effort.
Timeouts: command/http/mcp_tool 600 s; prompt 30 s; agent 60 s; `UserPromptSubmit` 30 s; `MessageDisplay` 10 s;
`SessionEnd` shares 1.5 s. A timed-out `PreToolUse` hook does not block unless `onFailure: "block"` (command/http
v2.1.295+, `mcp_tool` v2.1.328+; ignored on `Stop`, `SubagentStop`, `TaskCompleted`, `TeammateIdle` and on background
hooks). Background: `async: true` runs without blocking; `asyncRewake: true` runs in background and wakes Claude on
exit 2; skill-frontmatter hooks may set `once: true` (removed after first success).
SessionStart output: `additionalContext`, `initialUserMessage` (first turn in `-p`, SDK, cloud), `sessionTitle`,
`watchPaths` (absolute paths for `FileChanged`), `reloadSkills: true` (rescan skills a hook just installed). On resume or
fork (v2.1.251+) its input carries `seconds_since_last_response`, `context_tokens`, `prompt_cache_likely_expired`,
`estimated_cache_write_usd`: warn before an expensive cold resume. `CLAUDE_ENV_FILE` (SessionStart, Setup, CwdChanged,
FileChanged) persists `export` lines for later Bash commands.
Input (stdin JSON): `session_id`, `transcript_path`, `cwd`, `permission_mode`, `hook_event_name`, tool events add
`tool_name`, `tool_input`, `tool_use_id`; `agent_id`/`agent_type` inside subagents; Stop adds `stop_hook_active`.
Env: `CLAUDE_PROJECT_DIR`, `CLAUDE_PLUGIN_ROOT`, `CLAUDE_PLUGIN_DATA`, `CLAUDE_PLUGIN_OPTION_<KEY>`, `CLAUDE_EFFORT`,
`CLAUDE_CODE_REMOTE="true"` in cloud sessions. `OTEL_*` and `CLAUDE_CODE_OAUTH_TOKEN` are stripped.
Debug: `/hooks` browser; `claude --debug` then search the log for "Hook output does not start with {" (shell profile
printing text) or "Hook JSON output had unrecognized keys" (fields at the wrong level); `Ctrl+O` transcript view.
Admin controls: `allowManagedHooksOnly`, `allowedHttpHookUrls`, `httpHookAllowedEnvVars`; `disableAllHooks` cannot
disable managed hooks. Stop-loop cap: 8 consecutive blocks (`CLAUDE_CODE_STOP_HOOK_BLOCK_CAP`).

## Subagents
Locations by priority: managed > `--agents` flag > `.claude/agents/` > `~/.claude/agents/` > plugin `agents/`.
Scanned recursively; identity is the `name` field (unique, <= 256 chars, no `:`). Only `name` and `description`
are required; camelCase fields; unknown fields ignored.
Fields: `tools`, `disallowedTools`, `model` (`sonnet`/`opus`/`haiku`/`fable`/full ID/`inherit`), `permissionMode`
(`default`, `acceptEdits`, `auto`, `dontAsk`, `bypassPermissions`, `plan`), `maxTurns`, `skills` (preloaded),
`mcpServers`, `hooks`, `memory` (`user`/`project`/`local`), `background`, `isolation: worktree`, `effort`, `color`,
`initialPrompt`, `omitClaudeMd`, `autoCompactWindow` (>= 100000).
Model resolution: per-call parameter > `model` field > `CLAUDE_CODE_SUBAGENT_MODEL` > parent's model.
Built-ins: Explore (read-only search), Plan (read-only), general-purpose (all tools), plus helper agents. Explore and
Plan skip CLAUDE.md. Nesting depth 3 by default; concurrency at least 20 (`CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS`).
Each subagent starts fresh: its system prompt (the file body), the delegation message, CLAUDE.md (unless omitted),
preloaded skills. Write the delegation message as a complete brief. Edits to agent files hot-reload.

## Plugins
Layout: only `plugin.json` goes in `.claude-plugin/`. At the plugin root: `skills/`, `commands/`, `agents/`,
`hooks/hooks.json`, `.mcp.json`, `.lsp.json`, `output-styles/`, `workflows/`, `themes/`, `monitors/monitors.json`,
`bin/` (on the Bash PATH while enabled; claude.ai and Cowork refuse plugins with a top-level `bin/`). A `CLAUDE.md`
at the plugin root is not loaded: put instructions in a skill.
Manifest: optional; `name` (kebab-case) is the only required key. Names starting `claude-`, `anthropic-` or reading
as official are rejected by validate. `version` pins users until changed. `engines: {"claude-code": ">=x"}` needs
2.1.323+ (older versions reject the key). `userConfig` options (strict objects: `type`, `title`, `description`
required; `sensitive: true` -> credential store). Reference values as `${user_config.KEY}` (MCP/LSP config, exec-form
hook args, skill/agent text) or env `CLAUDE_PLUGIN_OPTION_<KEY>` in hooks; shell-form hooks and monitors reject
`${user_config.*}`.
Path rules: every component path starts with `./`, resolves inside the root, and exists. `commands`, `agents`,
`outputStyles`, `workflows` keys replace the default directory; `skills` adds to it; `hooks`, `mcpServers`,
`lspServers` merge.
Variables: `${CLAUDE_PLUGIN_ROOT}` (changes on update, read-only use), `${CLAUDE_PLUGIN_DATA}`
(`~/.claude/plugins/data/<id>/`, survives updates, deleted on final uninstall), `${CLAUDE_PROJECT_DIR}`. Not present in
the Bash tool's environment: write them in skill/agent Markdown, where they are substituted at load.
Validate: `claude plugin validate ./plugin` -> passed / passed with warnings / failed; `--strict` fails on warnings.
Marketplace entries may add components when `strict` is true (default); with `strict: false` plus a `plugin.json`
that declares components, loading fails with "conflicting manifests". The manifest's `version` overrides the entry's.

## CLAUDE.md and AGENTS.md
- Loaded every session from the project root (`CLAUDE.md` or `.claude/CLAUDE.md`), parents, and on demand from
  subdirectories; Claude Code can read `AGENTS.md` instead of CLAUDE.md.
- Target < 200 lines per file; path-scoped `.claude/rules/*.md` load only for matching files. `@path` imports expand
  (max 4 hops) but still cost context.
- Write verifiable, specific instructions ("API handlers live in `src/api/handlers/`"), not slogans. Contradictions
  make Claude pick one arbitrarily: run `/doctor prompt-audit` to find them.
- Auto memory: Claude's own notes, first 200 lines or 25 KB of `MEMORY.md` loaded per session.
- Instructions are non-deterministic; anything that must always happen belongs in a hook or permission rule.

## Sources
- Skills - https://code.claude.com/docs/en/skills
- Hooks reference - https://code.claude.com/docs/en/hooks ; hooks guide - https://code.claude.com/docs/en/hooks-guide
- Subagents - https://code.claude.com/docs/en/sub-agents
- Plugin manifest reference - https://code.claude.com/docs/en/plugins-reference
- Memory (CLAUDE.md, AGENTS.md, rules) - https://code.claude.com/docs/en/memory
- Best practices - https://code.claude.com/docs/en/best-practices
- anthropics/skills, skill template and spec (Apache-2.0) - https://github.com/anthropics/skills
