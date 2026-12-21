# Handoff
> Generated: <YYYY-MM-DD HH:MM> · Project: <name> · Mode: <BUILD|FEATURE|FIX|REFACTOR|AUDIT|SHIP> · Session summary: <one sentence>

Written for an agent that has never seen this conversation. Be specific: paths, lines, exact error text. Keep it under ~60 lines. The next session reads this first (`status` shows it), continues, then deletes it.

## Goal / non-goals
- Goal: <the end state, not the current sub-task>
- Non-goals: <what must not be changed>

## Repository state
- Branch / last commit: <branch, sha>
- Uncommitted changes: <files, or none>
- Runtime and key versions: <from stack.mjs>

## Current state (evidence only)
| Check | Verdict | Evidence (command, report path) |
|---|---|---|
| feat list | <x/y verified, STALE/REGRESSED/UNVERIFIED> | `node .claude/ultron/feat.mjs list` |
| gate | <PASS/FAIL/NOT_RUN(why)> | |
- Broken: <exact symptom + the command that shows it>

## Files in play
| Path | Why it matters |
|---|---|

## Decisions and invariants
- <decision | why | rejected alternative> (full log in DECISIONS.md)

## Tried, and why it failed (most important section; do not repeat without new evidence)
1. <hypothesis> -> <change> -> <result and the root reason it did not work>

## Best current theory
<what you now believe is the cause, with evidence>

## Next exact action (step 1 must be startable immediately)
1. <command or edit, with path>

## Constraints
<user preferences, environment limits (network, OS, cloud sandbox), things ruled out>
