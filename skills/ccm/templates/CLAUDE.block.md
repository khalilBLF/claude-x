<!-- ultron:start (managed by Claude Code Max; edit outside this block) -->
## How work is done here (ultron harness)
- Orient: `node .claude/ultron/status.mjs` · next: `node .claude/ultron/feat.mjs next` · what runs here: `node .claude/ultron/doctor.mjs`
- One feature at a time from features.json; only `node .claude/ultron/feat.mjs done <id>` marks it verified (gate + acceptance steps, signed evidence; `--commit` only if asked). Verdicts: PASS, FAIL, NOT_RUN(reason); NOT_RUN is never a pass.
- While coding: `gate.mjs --fast`; per feature: `flow.mjs <id>`; before delivery: `smoke.mjs --prod --browser --shots --audit --flows` and `preflight.mjs`. Also as needed: `visual`, `load`, `pr`, `dbcheck` (before migrations), `api`, `bundle`, `rtl`, `preview <url>` (all `node .claude/ultron/<tool>.mjs`).
- Tests, typecheck, lint, builds, installs: `node .claude/ultron/q.mjs <command>` (compact result, full log on disk). Never run dev servers in the foreground; smoke/flow start and stop the app.
- Context: search, then read ranges (a large-file Read returns an outline); never re-read unchanged files; no code dumps or recaps in chat.
- Versions: trust `stack.mjs`, AGENTS.md and installed package docs over memory. Never weaken tests or silence type/lint checks; fix the cause.
- Secret files (.env*, keys) are not read; destructive, publish and deploy commands need the user's yes, one command at a time.
- Each verified feature: one line in PROGRESS.md (done, evidence, next); decisions in DECISIONS.md.
<!-- ultron:end -->
