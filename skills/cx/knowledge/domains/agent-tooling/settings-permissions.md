# Claude Code settings, permission rules and workspace trust (verified 2026-12-19 on code.claude.com)

> Read when: writing or reviewing `.claude/settings.json`, `settings.local.json`, managed settings, `permissions.allow/ask/deny`, `defaultMode`, sandbox or headless (`claude -p`, Agent SDK) setups; a rule "does not work"; a repo you did not write ships `.claude/` or `.mcp.json`.

Rules are enforced by Claude Code, not the model: text in CLAUDE.md never grants or revokes anything. Minimum
versions below are from the docs; check `claude --version`.

## Scopes and precedence
| Level (highest first) | File | Notes |
|---|---|---|
| Managed | `managed-settings.json`, MDM, server-managed (claude.ai console) | nothing local overrides a managed key, except a few stricter-wins keys |
| Command line | `--settings <file-or-json>` | one session; cannot set managed/global keys |
| Project local | `.claude/settings.local.json` | yours; kept at the git repo root; auto-added to global git excludes when Claude Code writes it |
| Shared project | `.claude/settings.json` | committed; read from the primary working dir, no parent fallback |
| User | `~/.claude/settings.json` | all projects on this machine |

- Scalar keys: highest level wins. List keys (`permissions.allow`, `deny`, ...) MERGE across levels.
- Environment variables are not a level: each variable/key pair has its own order (`ANTHROPIC_MODEL` beats `model` from any file).
- Stricter-wins exceptions (honoured from lower scopes even against managed): `permissions.blockReadsOutsideWorkingDirectories`, `blockWritesOutsideWorkingDirectories`, `disableClaudeAiConnectors`, a lower `maxEffortLevel`, and a few more.
- `permissions.defaultMode` `auto` / `bypassPermissions` are ignored from project and local files (v2.1.257+); set them in user/managed settings or pass `--permission-mode`.
- Files are strict JSON (no comments, no trailing commas). `"$schema": "https://json.schemastore.org/claude-code-settings.json"` gives editor validation (may lag new keys). Most edits hot-reload; `model` and effort are read at start.
- Debug order: `/status` (Setting sources line) -> `claude doctor` (rejected entries) -> `/permissions` (each rule with its source file).

## How a call is decided
1. Rules evaluate deny -> ask -> allow; the first match in that order wins. Specificity does not matter: `deny: Bash(aws *)` beats `allow: Bash(aws s3 ls)`, and any `ask` beats an `allow`.
2. A deny at ANY level blocks: a user deny beats a project allow, `--allowedTools` cannot beat a managed deny.
3. A PreToolUse hook `allow` never overrides a matching deny or ask rule. A hook that exits 2 blocks even an allowed call. Pattern for "everything except X": `allow: ["Bash"]` plus a PreToolUse hook that rejects X.
4. Bare deny (`Bash`, `WebFetch`, glob `mcp__*`) removes the tool from Claude's context; a scoped deny (`Bash(rm *)`) keeps it and refuses matching calls.
5. In auto mode, an `allow` from a hook defined in a skill, command or subagent is ignored (v2.1.345+); only settings-file hooks can approve.
6. "Yes, and don't ask again" writes an allow rule to `.claude/settings.local.json`; it cannot outrank an `ask` from project or managed settings.

## Bash rule matching (most bugs live here)
| Rule | Matches | Does not match |
|---|---|---|
| `Bash(npm run build)` | exactly that | `npm run build --watch` |
| `Bash(npm run *)` | `npm run test --watch`, bare `npm run` | `npm install` |
| `Bash(ls *)` | `ls -la`, `ls` | `lsof` (the space is part of the rule) |
| `Bash(ls*)` | `ls -la`, `lsof` | |
| `Bash(git * main)` | `git push origin main`, `git -c core.fsmonitor=<prog> diff main` | |
- Put `*` after the subcommand: `Bash(git log *)`, never `Bash(git *)` or `Bash(git * main)` (startup warns). `:*` equals a trailing ` *` only at the end of a rule.
- Compound commands split on `&&`, `||`, `;`, `|`, `|&`, `&`, newline: every part must be allowed. Deny/ask match any part, including inside `$( )`, subshells and loop bodies. A dangling `npm test &&` is unparseable and never auto-approved.
- Stripped before matching: `timeout`, `time`, `nice`, `nohup`, `stdbuf`, `command`, `builtin`, `noglob`; `xargs` without flags; leading env assignments (allow: only known-safe vars; deny/ask: any).
- NOT stripped: `npx`, `docker exec`, `devbox run`, `mise exec`, `direnv exec`. So `Bash(npx *)` or `Bash(docker exec *)` approves arbitrary commands. Write `Bash(devbox run npm test)`.
- Prefix rules can never auto-approve exec wrappers (`watch`, `setsid`, `ionice`, `flock`) or `find` with `-exec`/`-delete`/`-fprint`.
- A Bash rule is not a security boundary: `deny: Bash(curl *)` does not stop `/usr/bin/curl ...`, `sh -c 'curl ...'`; `Bash(git push *)` does not stop `git -C . push`. For real limits use the sandbox (OS-level fs/network) and a PreToolUse hook that parses the command.
- Parameter rules work for deny/ask on scalar inputs: `Bash(run_in_background:true)`, `Agent(model:opus)`, `Agent(isolation:worktree)`. The primary field cannot be matched (`Bash(command:rm *)` is ignored with a warning).

## File rules (Read/Edit)
gitignore syntax, four anchors:
| Pattern | Means |
|---|---|
| `//abs/path` | filesystem root (`//c/**/.env` on Windows drive C, `//**/.env` all drives) |
| `~/path` | home directory |
| `/path` | relative to the settings source: repo (project/local files), `~/.claude/` (user file!), the file's dir (`--settings`) |
| `path`, `./path` | current directory; a bare name matches at any depth (`Read(.env)` == `Read(**/.env)`) |
- Trap: `Read(/Users/alice/x)` is NOT absolute, and `Read(/secrets/**)` in user settings guards `~/.claude/secrets`. Use `//` or `~/`.
- A `Read` deny also blocks Edit/Write on that path, but not NotebookEdit: add an `Edit` deny for paths nothing may change.
- `Write(path)`, `Grep(path)`, `Glob(path)` rules are accepted and NEVER match: use `Edit(path)` / `Read(path)`.
- `.claudeignore` has no effect; move entries to `Read` deny rules.
- Read/Edit denies reach Bash only for commands Claude Code recognises (`cat`, `head`, `tail`, `sed`, `tee`, redirections). `grep -r . ` or a Python script still reads the file: secrets need the sandbox, not only a rule.
- `Edit(*)`/`Read(*)` allow rules do not reliably confine tools to the working dirs (older versions treat them as bare); use `permissions.blockReadsOutsideWorkingDirectories` / `blockWritesOutsideWorkingDirectories` (writes key: v2.1.314+; does not limit shell, MCP or hook programs).

## WebFetch, MCP, subagents
- `WebFetch(domain:example.com)` is that host only; add `WebFetch(domain:*.example.com)` for subdomains. Inner `*` never crosses a dot.
- Bare `WebFetch` allow approves fetches but does not widen the sandbox; `WebFetch(domain:*)` in allow also opens every host to sandboxed commands, in deny refuses each fetch and blocks sandbox network.
- MCP: `mcp__<server>__*` or `mcp__<server>__<tool>`. Allow rules take no specifier (a specifier makes them match nothing) and allow-globs need a literal `mcp__<server>__` prefix (`"mcp__*"` in allow is skipped). Server names: `.` and spaces become `_`; plugin servers are `mcp__plugin_<plugin>_<server>__*`. `mcp__` rules with parentheses in settings files are skipped; parameter denies for MCP go via `--disallowedTools`.
- `Agent(Explore)`, `Agent(my-reviewer)` in deny stop those subagents.

## Modes
| Mode | Behaviour |
|---|---|
| `default` (Manual) | prompts for edits, most shell, network |
| `acceptEdits` | auto-accepts edits and `mkdir`/`touch`/`mv`/`cp` inside working dirs |
| `plan` | explores read-only; hook/mod `allow` cannot approve writes |
| `auto` | classifier reviews actions instead of prompts |
| `dontAsk` | denies anything that would prompt; only allow-listed tools run (good for CI) |
| `bypassPermissions` | skips prompts, even writes to `.git`/`.claude`; containers/VMs only |
- Lock out: `permissions.disableBypassPermissionsMode: "disable"`, `permissions.disableAutoMode: "disable"` (managed for orgs; works from any scope).
- Unattended in another mode: `permissions.denyInsteadOfPrompting: true` (user/managed).
- `allowManagedPermissionRulesOnly` (managed) makes managed the only source of rules.

## Workspace trust and untrusted repos
- Project `permissions.allow` and `additionalDirectories` wait for the trust dialog; `deny`/`ask` apply at once. A tracked `settings.local.json` is treated as repository-supplied and also waits.
- Without trust of the exact folder (parent trusted, or `claude -p`/SDK which shows no dialog), settings-file hooks, the `env` block, `apiKeyHelper` and project skill hooks/`allowed-tools` STILL RUN; in `-p` `.mcp.json` servers connect without asking.
- Headless in a repo you did not write: `--setting-sources user` (skips project settings and `.mcp.json`), or `--bare` (skips project hooks, skills, commands, subagents, `.mcp.json`; `env` still applies), plus `--settings '{"disableAllHooks": true}'` (user-file `false` can be overridden by the project), and `disabledMcpjsonServers` for named servers.
- `--add-dir` grants file access, not configuration: only its skills, commands, subagents and `enabledPlugins`/`extraKnownMarketplaces` load; CLAUDE.md only with `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1`.
- Cloud sessions read the committed project file but not your user or local file; managed files on your device do not reach them, server-managed settings do.

## Recipes
Team `.claude/settings.json`:
```json
{ "$schema": "https://json.schemastore.org/claude-code-settings.json",
  "permissions": {
    "allow": ["Bash(npm run lint)", "Bash(npm run test *)", "Bash(git diff *)", "Bash(git log *)"],
    "ask":   ["Bash(git push *)", "Bash(npm publish *)"],
    "deny":  ["Read(./.env)", "Read(./.env.*)", "Read(./secrets/**)", "Edit(./secrets/**)", "Bash(curl *)"] } }
```
CI review job: `claude -p "<task>" --permission-mode dontAsk --setting-sources user --allowedTools "Read" "Grep" "Glob" "Bash(git diff *)"` (no edit tools, untrusted project config off).

## Symptom -> first checks
| Symptom | Check |
|---|---|
| Allowed command still prompts | an `ask` anywhere (project/managed); a compound part not allowed; wrapper not stripped (`npx`); `*` before subcommand |
| Deny rule "ignored" | command spelled another way (`/bin/rm`, `sh -c`, `git -C`); rule written as `Grep(...)`/`Write(...)`; single `/` anchor |
| Team allow rules do nothing for a teammate | folder not trusted yet; key scope is user/managed only (see settings reference Scope column) |
| `bypassPermissions` default not applied | set in project/local file; org set `disableBypassPermissionsMode` |
| Whole settings file ignored | invalid JSON (comment, trailing comma); `claude doctor` |
| MCP allow rule never matches | specifier added; server name has `.`/`__`; plugin prefix missing |
| Hook allows but call still prompts | matching ask rule; plan mode write; skill-scoped hook in auto mode |

## Sources
- Configure permissions: https://code.claude.com/docs/en/permissions
- Settings files and precedence: https://code.claude.com/docs/en/settings
- Hooks reference (exit codes, decision control): https://code.claude.com/docs/en/hooks
