# REFACTOR: behavior-preserving structural change

Any part that intentionally alters behavior is split out and run as FEATURE.

The risk is silent behavior drift. The defence is a characterization net that is green before the first edit and green after every slice.

## 1. Protect the baseline
1. `git status --short` and the diff: commit or set aside nothing that is the user's without asking. Read CLAUDE.md/AGENTS.md and manifests; run `stack.mjs` and `map.mjs`.
2. Harness: `init.mjs .` if missing (SKILL.md section 0). Baseline `gate.mjs`: already FAIL or NOT_RUN? Report it and keep it separate from your work (`feat.mjs done` refuses on a red gate: prove characterization with `flow.mjs <ids>` until it is green).
3. Find every consumer of what you will move: callers, public APIs, serialized formats, DB schema, env vars, CLI flags, generated code. `ultron-scout` for wide searches; `ultron-archaeologist` (specialist) for undocumented legacy behavior.

## 2. Characterize behavior (before any change)
- In `features.json`, add 1-5 characterization features for the flows the refactor touches, with `paths` covering the files they depend on. Run `feat.mjs done <id>` on each now: they must pass on the old code.
- Add focused tests for relied-upon but undocumented behavior (edge cases, error shapes, ordering, rounding, time zones). A test you write against the old code and that passes is the contract.
- Upgrades: read the official migration guide of the exact versions involved and list the breaking changes that apply; run the vendor's codemod (e.g. `npx @next/codemod@canary upgrade latest`) as its own slice, then fix what it leaves. One major at a time.

## 3. Set a narrow target
Write in DECISIONS.md: intended boundary, non-goals, invariants that must hold, success tests, rollback limit. Data or format changes get an expand/contract plan (add new, dual-write or adapt, migrate, switch reads, remove old) with a restore path.

## 4. Refactor in reversible slices
- One cohesive transformation per slice: move, rename, extract, swap an implementation behind an adapter, or upgrade one dependency. Never mix formatting, framework upgrades, schema redesign and behavior changes in one slice.
- Strangler or adapter when old and new must coexist; keep both observable during the transition.
- After each slice: focused tests, `gate.mjs --fast`, `flow.mjs <characterization ids>`. Red? Revert the slice, do not patch forward blindly.
- Commit at slice boundaries only if the user wants commits. Tidy First: keep structural and behavioral changes in separate commits, and label them (`refactor(structure): ...` changes no behavior, `feat:`/`fix:` changes behavior), so a reviewer can verify a structure-only commit by "tests unchanged and green".
- Domain traps: `route.mjs --task "<the migration>"` names `refactoring-migration` plus the stack's module; read their Failure catalogs.

## 5. Verify the whole
`gate.mjs` (full), `feat.mjs verify --passed` (every verified feature re-proven; anything REGRESSED is a FAIL of this refactor), `smoke.mjs --browser --flows` for UI-facing changes, `visual.mjs` against the pre-refactor baseline (record it with `--update` in step 2 if none exists: a behavior-preserving refactor should change zero pixels), `load.mjs` before and after when performance could move, and where relevant compare serialization, query plans and performance before vs after. ultron-reviewer on the full diff; `ultron-database` or `ultron-security` when the change crosses those boundaries.

## 6. Remove obsolete code last
Prove old callers are gone (search plus the tests), delete dead paths, re-run the gate, inspect the final diff for generated files and accidental changes.

## 7. Deliver
Behavior preserved (evidence lines), structural change in 3 lines, migration status, rollback limits, NOT_RUN checks and residual risks.

## Stop conditions
Stop and reassess if characterization is inadequate, an irreversible data transformation is unplanned, compatibility assumptions are unknown, or repeated fixes widen the change beyond the agreed scope. Never force-push, reset, delete data or deploy as part of a refactor without the user's explicit yes.
