# FEATURE: add or change behavior in an existing codebase

The risk is not building the feature; it is breaking what works and fighting the project's conventions.

## 1. ADOPT (once per project, about 5 tool calls)
1. `node "${CLAUDE_SKILL_DIR}/scripts/init.mjs" . --dry-run`, then without `--dry-run` (skip if `status` shows it installed; it merges `.claude/settings.json` and backs up what it changes; undo `--rollback`).
2. `stack.mjs` (real versions, traps) and `map.mjs` (routes, models, env vars, who imports what). `route.mjs --task "<the feature>"` names the domain module(s); read its Rules and Failure catalog for the boundary you touch. `probe.mjs --task "<the feature>"` lists known traps already in the code you will touch.
3. Read CLAUDE.md, AGENTS.md and the README if present. Do NOT read the whole codebase: grep PROJECT_MAP.md for the area you will touch, read those files, and send ultron-scout for wide questions; on a large repository use `${CLAUDE_SKILL_DIR}/scripts/context-pack.mjs --query "..."` for bounded retrieval ("where is auth checked?", "how are API errors shaped?").
4. Baseline: `gate.mjs --fast`. Already FAIL? Tell the user, keep their failures separate from yours, never "fix" unrelated ones silently; `feat.mjs done` refuses until the gate is green, so prove characterization features with `flow.mjs <ids>` (log it in PROGRESS.md) and mark them done once it is. NOT_RUN? Say what is missing instead of treating it as green.

## 2. CONTRACT
- No features.json yet: create one with the new feature(s) plus 1-3 characterization features for existing critical flows your change touches (what works today must still work), with `paths` covering the files they depend on. Run `feat.mjs done` on them now (never mark by hand): they must pass before you change anything.
- features.json from ultron 4: `feat.mjs migrate` labels old evidence as legacy; `feat.mjs verify --passed` replaces it with full evidence.
- Existing features.json: append the new feature(s) with steps.
- Unclear requirement that changes the design: ask one question before coding.

## 3. IMPLEMENT
- Copy local patterns: the same folder layout, error shapes, validation library, naming and test style as the nearest similar feature. New dependency only with a one-line reason in DECISIONS.md.
- Scope discipline: touch only what the feature needs. No drive-by refactors, no reformatting, no "cleanup" of code you do not own in this task, no deleting code you do not understand. Note what you noticed in PROGRESS.md instead.
- Tests first for pure logic. Schema change: migration plus rollback note in DECISIONS.md (expand/contract when old and new code run side by side), then `dbcheck.mjs` (FAIL on destructive changes until backed up and documented). API change with a spec: update the spec, then `api.mjs`.
- UI changes: `knowledge/design.md`; substantial UI: `design/DESIGN.md`.

## 4. VERIFY
While iterating: `tst.mjs --affected` (tests the change can reach) and `tst.mjs --failed` after a red run; before VERIFY, `probe.mjs --changed` on your diff. `gate.mjs --fast`, `flow.mjs <new ids>`, `smoke.mjs --browser --flows` (your feature and every characterization feature), `visual.mjs` when the project has a committed baseline (an intended UI change: Read the diff images, then `--update`), `feat.mjs done <id>`. Auth, payments, data access or a large diff: ultron-reviewer on the diff, and `mutate.mjs` on the changed lines (explain or kill every survivor). Then a short summary in the user's language: what changed, evidence lines, files touched, anything not verified.
