# Research and Design Notes — Claude Code Max 10.1.0

## Scope decisions

This release is intentionally a software engineering skill. It includes interface design because
UI quality is part of software delivery. It excludes product management, market research, pricing,
marketing, growth, company operations, and unrelated business functions.

## Skill packaging and context design

Anthropic's skill guidance describes a folder with a required `SKILL.md` and optional scripts,
references, and assets, with progressive disclosure: metadata, the main instructions, then linked
resources loaded only when needed. This package follows that pattern: a concise central router and
specialist playbooks rather than a giant always-loaded prompt. Sources:

- Anthropic, *Skill authoring best practices*: https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices
- Anthropic, *How Claude Code works*: https://code.claude.com/docs/en/how-claude-code-works
- Anthropic, *Models, usage, and limits in Claude Code* (27 Oct 2026): https://support.claude.com/en/articles/14552983-models-usage-and-limits-in-claude-code
- Anthropic, *Prompt caching*: https://platform.claude.com/docs/en/build-with-claude/prompt-caching
- Anthropic, *The Complete Guide to Building Skills for Claude*: https://resources.anthropic.com/hubfs/The-Complete-Guide-to-Building-Skill-for-Claude.pdf
- Anthropic, *Equipping agents with Agent Skills*: https://www.anthropic.com/research/equipping-agents-for-the-real-world-with-agent-skills
- Anthropic, *Steering Claude Code: skills, hooks, rules, subagents and more* (18 Jun 2026): https://claude.com/resources/articles/steering-claude-code-skills-hooks-rules-subagents-and-more

## Security baseline

The application security playbook points to OWASP ASVS 5.0.0 as a structured verification
requirements baseline. The stable ASVS 5.0.0 release was published 30 May 2025. It is a framework
for requirements and verification, not a guarantee of security. Sources:

- OWASP ASVS overview: https://asvs.owasp.org/
- OWASP ASVS downloads: https://asvs.owasp.org/downloads/

## Accessibility baseline

The preserved design library uses WCAG 2.2 as a reference baseline. WCAG is technology-neutral;
its success criteria must be interpreted and tested in the actual implementation. Automated scans
cover only a subset. Source: https://www.w3.org/TR/wcag/

## Engineering principles

The new playbooks operationalize several cross-domain principles:

- Evidence before edits; preserve user changes.
- Explicit contracts and invariants at boundaries.
- Small reversible changes with regression tests.
- Least privilege and server-side authorization.
- Bounded retries, timeouts, concurrency, and resource use.
- Measurement before performance optimization.
- Reproducible builds and compatibility-aware migrations.
- PASS / FAIL / NOT_RUN evidence; no false green status.

These are synthesized engineering practices, not claims that any single source mandates every
implementation detail. Repository-specific conventions and installed tool versions remain
authoritative.


## Context-efficiency research (reviewed 2026-12-02)

The token strategy is based on documented Claude behavior, with an explicit boundary between controls implemented by this package and controls owned by Claude Code or the API runtime:

- **Skill loading:** Anthropic documents that skill metadata is available for discovery, while the full `SKILL.md` and linked resources are loaded progressively when relevant. This supports a short router and task-specific references rather than a monolithic prompt.
- **Agentic loop:** Claude Code gathers context, acts, and verifies; tool results become additional context. This supports narrow retrieval and concise command output while retaining diagnostic evidence.
- **Session hygiene:** Claude Code's usage guidance recommends `/clear` between unrelated tasks and `/compact` for continuing the same task; paths and narrow symbols are preferable to pasting large files.
- **Subagents:** Use only for independent discovery/review where the compact result is worth the additional agent context and orchestration overhead. They are not a default fan-out strategy.
- **Prompt caching:** Anthropic's API documentation describes caching stable prompt prefixes to reduce repeated processing cost. Cache behavior is provider/runtime controlled, does not eliminate context-window occupancy, and is not enabled by a skill file.

Official sources:

- Anthropic, *Skill authoring best practices*: https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices
- Anthropic, *How Claude Code works*: https://code.claude.com/docs/en/how-claude-code-works
- Anthropic, *Models, usage, and limits in Claude Code* (27 Oct 2026): https://support.claude.com/en/articles/14552983-models-usage-and-limits-in-claude-code
- Anthropic, *Prompt caching*: https://platform.claude.com/docs/en/build-with-claude/prompt-caching

No source supports a universal 100x quota increase. This release therefore optimizes measurable context inputs and avoids claiming a fixed multiplier.


## Token-efficiency release measurements

The previous 2.0.0 root engineering router was 21,610 bytes and its monolithic design instruction was 68,633 bytes. In 3.1.0, the root router is 8,109 bytes and the design router is 3,146 bytes. This is a measured source-size reduction of about 62.5% for the engineering entrypoint and about 87.5% for the combined entrypoints on a design task. These are byte-size comparisons, not actual model-token or subscription-usage measurements. The detailed guides remain available on demand, so the reduction is not equivalent to deleting the underlying expertise.


## 6.0.0 platform facts (checked 2026-12-02 against Claude Code documentation)

These facts drove concrete changes; re-check them when Claude Code changes.

- **Upload rules.** Outside Claude Code (claude.ai uploads, the Skills API) only `name`, `description`, `license`, `compatibility`, `metadata` and `allowed-tools` are accepted in SKILL.md frontmatter; other keys are a hard error. Anthropic's own validator (skill-creator `quick_validate.py`) also rejects more than one `SKILL.md` per package, a description over 1,024 characters or containing angle brackets, and a non-kebab-case name. Consequence: the nested design SKILL.md of 3.1.0 was renamed to DESIGN.md, and skill-scoped `hooks` frontmatter is not used (the harness installs project hooks through `init.mjs` instead, which works for uploaded skills too). Source: https://code.claude.com/docs/en/skills
- **Listing and compaction budgets.** The combined description text is truncated at 1,536 characters in the skill listing; once invoked, a skill body stays in context, and after compaction the most recent invocation is re-attached keeping its first 5,000 tokens. Consequence: the router keeps the iron laws and verdict rules near the top and stays around 3.8k tokens. Source: same page.
- **`${CLAUDE_SKILL_DIR}`** expands to the folder containing SKILL.md; `${CLAUDE_PROJECT_DIR}` to the project root (used by the installed hooks). Source: same page.
- **Subagents** in `.claude/agents/` are watched and picked up within seconds without a restart (except directories added with `--add-dir`). Supported fields include `name`, `description`, `tools`, `disallowedTools`, `model`, `maxTurns`, `effort`, `color`. Consequence: the restart instruction was removed. Source: https://code.claude.com/docs/en/sub-agents
- **Hooks** edited in settings files are normally picked up by a file watcher; Stop exit 2 or `decision: "block"` keeps Claude working; PreToolUse `permissionDecision: "deny"` blocks a call. Source: https://code.claude.com/docs/en/hooks
- **Cloud sandboxes** route HTTPS through a policy proxy with a preset CA bundle; 403/407 are policy denials not to be retried, and TLS verification must not be disabled. Playwright browsers may be preinstalled under `PLAYWRIGHT_BROWSERS_PATH`. Observed in the validation environment of this release; see `knowledge/cloud.md`.

## 6.0.0 measurements

Root router 3.1.0: 8,109 bytes (but unusable: upload rejected). Root router 5.0.1: 10,408 bytes. Root router 6.0.0: about 13.4 KB (~3.8k estimated tokens), which carries the 5.x enforcement rules, the 3.1 context rules and the knowledge map in one file under the 5k re-attach budget. The design router is opened only for substantial UI work. Byte sizes are not tokenizer measurements.

## 6.1.0 platform facts (checked 2026-12-02)

- **Plugins.** A plugin is a folder with `.claude-plugin/plugin.json` (only `name` required) and default component folders `skills/`, `agents/`, `commands/`, `hooks/hooks.json`; `${CLAUDE_PLUGIN_ROOT}` resolves inside hook commands; a `marketplace.json` entry with `"source": "./"` lets one repository be the marketplace and the plugin. Names starting with `claude-`/`anthropic-` are reserved. `claude plugin validate` is the authoritative check. Sources: https://code.claude.com/docs/en/plugins-reference and https://code.claude.com/docs/en/plugins/marketplace-reference.md
- **Plugin evals.** `claude plugin eval` runs cases from `evals/<case>/` (`prompt.md` frontmatter + `graders/*.md`, optional `case.yaml` with a scaffold script), three runs per case by default, with and without the plugin (Δ = what the plugin adds); `tool_used: Skill` graders are indicators excluded from the score in two-arm runs; runs use the normal Claude login and count against usage. Source: https://code.claude.com/docs/en/plugin-evals.md
- **Permission rules.** In `Bash(...)` rules a trailing ` *` also matches the bare command, and everything before the first `*` is matched literally; skill `allowed-tools` accepts `${CLAUDE_SKILL_DIR}`. Source: https://code.claude.com/docs/en/permissions and https://code.claude.com/docs/en/skills
- **GitHub Actions.** `actions/checkout@v5` and `actions/setup-node@v5` run on Node 24; `actions/upload-artifact@v5` exists. Used in the CI templates.
- **Observed in the sandbox:** Maven Central is refused by the egress proxy (403 policy), and `next/font/google` cannot reach fonts.googleapis.com; both now end NOT_RUN(unavailable) with the cause instead of FAIL. Downloading release binaries from GitHub was refused by the session's permission policy, so external scanners were tested with stub executables only.

## 6.2.0 facts (checked 2026-12-03)

- Algeria: 69 wilayas and 1,541 communes, law n° 26-06 of 4 April 2026, Journal officiel n° 25 of 5 April 2026 (decision by the Council of Ministers on 16 November 2025); original wilayas transfer powers until 31 December 2026.
- Chargily Pay V2 webhooks: header `signature`, HMAC-SHA256 hex of the raw body with the API secret key; documented examples answer 400 (missing) and 403 (mismatch); the Node example signs a re-serialized body. Source: https://dev.chargily.com/pay-v2/webhooks.md
- Yalidine: REST API at https://api.yalidine.app/v1 with API ID + API token from the merchant dashboard; coverage (wilayas, communes, desks) comes from its API.
- Claude Code transcripts: `~/.claude/projects/<project path with non-alphanumerics as dashes>/<session>.jsonl`; assistant entries carry `message.usage` (the same message id can be logged more than once) and tool_use blocks; tool results come back in user entries.

## 6.3.0 facts (checked 2026-12-03, code.claude.com docs)
- Usage model: Claude Code sends the full conversation with every request (cache reads after the first); long context, cache misses, subagents and compaction are the documented drivers of usage (costs page, "Why usage climbs in a long session").
- PostToolUse `updatedToolOutput` replaces a built-in tool's result (Bash shape: stdout, stderr, interrupted, isImage). PostToolUseFailure has only `additionalContext`: a failed command's output cannot be replaced (hooks reference).
- Bash output reaching Claude: valid results inline up to ~30,000 chars (then a file path + 2,000-char preview), failures ~10,000 chars head+tail; exit 1 is "valid" only for grep/rg/find/diff/test/git diff/git grep (tools reference).
- Read returns at most 25,000 tokens per call and refuses whole files over 256 KB without offset/limit; `allow_large` exists from v2.1.296 (tools reference).
- PreToolUse `updatedInput` without a decision can be denied in auto mode ("a hook changed this call's input after auto mode reviewed it"), and permission rules are re-evaluated on the rewritten input, so command rewriting was not used.
- PreCompact: exit 0 stdout becomes the compaction instructions (cap 10,000 chars); `systemMessage` is discarded there. `systemMessage` elsewhere is a message shown to the user.
- Auto-compact: native 1M models default to `auto` ≈ 400K (compacts near 367K); `autoCompactWindow` (settings, ≥100000) or `CLAUDE_CODE_AUTO_COMPACT_WINDOW` (env, wins) lower it; cloud docs suggest 150000 via the environment's variables; a repo's `.claude/settings.json` is read by single-repository cloud sessions.
- After compaction Claude Code re-injects project CLAUDE.md, skill descriptions, up to five recently read files (≤5k tokens each) and invoked skill bodies (≤5k each, 25k total); SessionStart hooks with the `compact` source add their output.
- Subagent frontmatter supports `model`, `effort`, `maxTurns`, `autoCompactWindow`, `omitClaudeMd` (start without CLAUDE.md files) for plugin agents too.
- `claude --plugin-dir <dir> plugin details ultron-max` measured the plugin's always-on cost at ~565 tokens (names and descriptions of 5 skills/commands and 3 agents); hooks add no model context.
- Plugin components (skills, commands, agents, hooks) never invalidate the prompt cache when enabled mid-session; CLAUDE.md edits mid-session do not either (prompt-caching page).
