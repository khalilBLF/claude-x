# Claude Code headless and in CI: `claude -p`, stream-json, GitHub Actions

> Read when: scripting `claude -p` / `--print`, parsing `--output-format json|stream-json`, gating CI on Claude output, running Claude on a schedule or on PR/issue events (`anthropics/claude-code-action`), capping turns and spend, or debugging a headless run that hangs, exits 0 too early, or silently lost an MCP server. Agent SDK app design: domain `ai-agents-orchestration`. Verified 2026-12-19 on code.claude.com (headless, GitHub Actions), Claude Code 2.1.35x.

## 1. Pick the mode
| Need | Use |
|---|---|
| One-shot transform in a script (diff -> review, log -> cause) | `claude --bare -p "..." --allowedTools "..."` with stdin |
| Machine-readable answer | add `--output-format json --json-schema '<schema>'`, read `structured_output` |
| Live progress / token stream / subagent trace | `--output-format stream-json --verbose [--include-partial-messages]` |
| PR/issue bot, `@claude` mentions | `anthropics/claude-code-action@v1` |
| Your own product embedding the loop | Agent SDK (TS/Python), not shelling out |

## 2. `--bare` is the CI default (it will become the `-p` default)
- Without `--bare`, `claude -p` loads hooks, skills, commands, subagents, CLAUDE.md, auto memory and connects `.mcp.json` servers from the cwd and `~/.claude`, even in a folder never trusted, with no trust dialog. Running it on a fork or a third-party repo executes their hooks.
- `--bare` skips that discovery but still reads settings files and permission rules. Load what you need explicitly: `--append-system-prompt[-file]`, `--settings`, `--mcp-config`, `--agents`, `--plugin-dir`.
- `--bare` auth is `ANTHROPIC_API_KEY` (or `apiKeyHelper` in `--settings`); it ignores claude.ai login and `CLAUDE_CODE_OAUTH_TOKEN`. Bedrock/Vertex/Foundry keep their own credentials.
- In `--bare`, hooks do not run (not even from `--settings` or a `--plugin-dir` plugin) and Agent SDK hook callbacks do not run: a run whose safety depends on a hook must not use `--bare`. No background tasks, no system reminders (Claude is not told a file changed on disk).

## 3. Permissions when nobody is watching
- Since 2.1.302 a `-p` run with no mode set starts in Manual mode: a call that would prompt is denied unless an allow rule, a `PermissionRequest` hook or `--permission-prompt-tool` approves it.
- `--allowedTools "Bash(git commit *)"`: the space before `*` matters (`git commit*` also matches `git commit-tree`). Read-only commands (`git diff --staged`) need no rule.
- `--permission-mode dontAsk` for locked-down CI: everything not allowed is denied; `acceptEdits` auto-approves file writes and `mkdir/touch/mv/cp` only.
- Unattended with a permission host (SDK `canUseTool`, `--permission-prompt-tool`): add `--permission-prompts none` (2.1.259+) or `permissions.denyInsteadOfPrompting: true`, otherwise the run waits forever on the host. Denials land in the result's `permission_denials`.
- Bare `Bash` in `--allowedTools` is dropped in `auto` mode (the classifier judges each command). Never `--dangerously-skip-permissions` on a runner that holds secrets and reads issue/PR text.

## 4. Reading results correctly
- Exit 0 = run finished; some in-run failures (auth) still print as the result on stdout. In JSON, test `is_error` before using `result`: an API error (rate limit, failed sign-in) sets `is_error: true` while `subtype` stays `"success"`.
- `--json-schema` output is in `structured_output`; it is absent when Claude declined or failed: check presence. `format` keywords (`email`) are annotations, not enforced; invalid schema exits with `Error: --json-schema is not a valid JSON Schema`.
- stream-json: select events by `type`; a `result` can be followed by another turn (task notification), so take the last `result`. Subagent/forked-skill messages carry `parent_tool_use_id` (`null` = main thread; `forked-command-...` when you started `/skill` as the prompt). `--forward-subagent-text` adds their text/thinking.
- CI gate on the first `system/init` event: fail if `plugin_errors` or `mcp_server_errors` is non-empty. Invalid `--mcp-config` entries are skipped silently when stderr is captured; with `-p` + `--mcp-config` Claude waits for pending servers up to `MCP_TIMEOUT` (30 s default).
- `system/api_retry` events (attempt, `retry_delay_ms`, `error` category) let a wrapper show progress instead of looking hung.
- `total_cost_usd` (+ per-model breakdown) is a client-side estimate; with `--resume/--continue` it is the conversation's cumulative total, not this call's.

```bash
out=$(git diff origin/main...HEAD | claude --bare -p "List bugs as JSON." --output-format json \
  --json-schema '{"type":"object","properties":{"bugs":{"type":"array","items":{"type":"string"}}},"required":["bugs"]}' \
  --allowedTools "Read" --max-turns 6) || exit 2
jq -e '.is_error == false and has("structured_output")' <<<"$out" >/dev/null || { echo "claude failed"; exit 2; }
jq -e '.structured_output.bugs | length == 0' <<<"$out" >/dev/null || { jq -r '.structured_output.bugs[]' <<<"$out"; exit 1; }
```

## 5. Lifecycle traps
- Background work: after the turn, a `-p` run waits for background subagents/commands/Monitor watches; idle waiting is capped at 10 min (`CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS`, `0` = no cap). A subagent's long command that moves to the background at its timeout can let the run exit 0 before it finishes: raise `BASH_DEFAULT_TIMEOUT_MS`.
- `--max-budget-usd` stops remaining background work when hit; pair it with `--max-turns` and a job `timeout-minutes`.
- SIGTERM -> exit 143, current turn left unfinished with no result; send SIGINT (or SDK `interrupt()`) first to end the turn cleanly. `CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1` continues it on resume.
- Piped stdin is capped at 10 MB: write big inputs to a file and name the path.
- Multi-step scripts: capture `session_id` from JSON and `--resume "$id"`; `--continue` picks the most recent finished session, which races when jobs run in parallel.
- Remote MCP tasks keep running after `-p` exits; MCP calls moved to the background are lost.

## 6. GitHub Actions (`anthropics/claude-code-action@v1`)
- Modes: no `prompt` input = interactive (responds to `@claude` in comments, reviews, new issues); `prompt` set = automation (runs on any event, output in the run log unless the prompt tells it to post and it has a posting tool).
- Inputs: `anthropic_api_key` or `claude_code_oauth_token` (subscription; tied to the person who ran `claude setup-token`, so use an API key for org-wide secrets), `prompt` (text or `/skill`), `claude_args` (any CLI flags: `--max-turns`, `--model`, `--allowedTools`, `--mcp-config`), `settings`, `plugin_marketplaces` + `plugins` (`name@marketplace`), `trigger_phrase`, `use_bedrock|use_vertex|use_foundry` (OIDC, no static cloud keys).
- Keyless Claude API: workload identity federation with `anthropic_federation_rule_id` + `anthropic_organization_id` and `permissions: id-token: write` (also required for the default GitHub App auth).
- Who can trigger: issue/PR events need a user with write access (`allowed_non_write_users` + your own `github_token` to widen); bot actors are rejected unless in `allowed_bots` (scheduled runs are attributed to whoever last edited the cron: if that is a bot, list it).
- MCP tools in `claude_args --allowedTools` also decide which built-in MCP servers the action starts (inline PR comments need `mcp__github_inline_comment__create_inline_comment` there even if the skill's frontmatter lists it).
- Commits pushed with the default `GITHUB_TOKEN` do not trigger CI: omit `github_token` (app auth) or pass an app token.
- Fork PRs on public repos get no secrets: the review simply does not run there. Never switch to `pull_request_target` + checkout of the PR head to "fix" that (see domain `ci-cd-release` / `devops-cloud`).
- Scheduled workflows run from the default branch only and GitHub disables them after 60 days without repo activity on public repos.
- Migrating from `@beta`: `@v1`, drop `mode`, `direct_prompt` -> `prompt`, `max_turns`/`model` -> `claude_args`, `custom_instructions` -> `--append-system-prompt`.
- Cost: `--max-turns` in `claude_args`, `timeout-minutes` on the job, a `concurrency` group per PR, a short CLAUDE.md (read on every run).

```yaml
on: { issue_comment: { types: [created] } }
jobs:
  claude:
    if: contains(github.event.comment.body, '@claude')
    runs-on: ubuntu-latest
    timeout-minutes: 20
    concurrency: { group: claude-${{ github.event.issue.number }}, cancel-in-progress: false }
    permissions: { contents: write, pull-requests: write, issues: write, id-token: write, actions: read }
    steps:
      - uses: actions/checkout@v6
        with: { fetch-depth: 1 }
      - uses: anthropics/claude-code-action@v1
        with:
          anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}
          claude_args: --max-turns 12 --allowedTools "Read,Edit,Bash(npm test *)"
```

## 7. Security for unattended runs
- Issue bodies, PR diffs, comments and fetched pages are attacker-controlled prompt input. The lethal mix is: that input + secrets/write tokens + a way to send data out. Remove one: read-only `permissions`, no network tools, or no secrets in that job.
- Pin tool scope per job (`Read` for review jobs; no `Bash(*)`); keep the GitHub App permissions minimal (custom app with Contents/Issues/Pull requests if policy demands).
- Plugins and MCP servers installed in CI are code from a marketplace: pin versions/refs; review what a skill's `allowed-tools` silently grants.

## 8. Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| CI step green but the answer is an error text | read `result` without `is_error` | gate on `is_error == false` |
| `jq: null` on structured output | Claude declined / run failed | check `has("structured_output")`, then fail |
| Run hangs forever unattended | permission host waiting for an answer | `--permission-prompts none` or `denyInsteadOfPrompting` |
| Every tool call denied in CI | Manual mode default (2.1.302+) and no allow rules | `--allowedTools` exact rules or `--permission-mode` |
| MCP tool missing, run still exit 0 | invalid `--mcp-config` entry skipped | fail on `system/init.mcp_server_errors` |
| Exit 0 while a test command still runs | command moved to background at timeout | raise `BASH_DEFAULT_TIMEOUT_MS` |
| Hook-based guard did nothing | `--bare` disables hooks | drop `--bare` for that job or enforce with permission rules |
| `@claude` ignored | commenter lacks write access, bot actor, `/claude` instead of `@claude` | `allowed_non_write_users` / `allowed_bots`; exact trigger word |
| No CI on Claude's PR commits | pushed with `GITHUB_TOKEN` | app auth or app token |

## Sources
- Run Claude Code programmatically - https://code.claude.com/docs/en/headless
- Claude Code GitHub Actions - https://code.claude.com/docs/en/github-actions
- anthropics/claude-code-action - https://github.com/anthropics/claude-code-action
