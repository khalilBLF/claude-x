# Large-scale changes: ratchets, shards, agent fan-out, burn-down

> Read when: a refactor or migration touches more than ~50 files, several owners or packages, or cannot land in one reviewable PR: repo-wide API replacement, strict-mode adoption, lint rule rollout, framework-wide pattern swap, deprecating an internal module, many agents or subagents working in parallel on one migration.

A small refactor is a sequence of commits. A large one is a campaign: it must stay mergeable every day for weeks while other people keep changing the code. The tools are different.

## 1. Shape the campaign before touching code
1. Define the old pattern precisely enough to count it (an ast-grep rule, a grep, a lint rule) and record the starting number.
2. Define "done": the count reaches zero and a rule forbids new occurrences. Without the forbidding rule the count climbs back.
3. Land the enabling change first and alone: the new API, adapter or codemod, with tests. Every later shard depends only on it.
4. Pilot by hand on 3-5 deliberately different call sites (simple, tricky, test code, generated code) before automating; the pilot finds the cases the rule must handle.
5. Write down the transformation spec in the repo (`docs/migrations/<name>.md`): before/after examples, edge cases, what to do when unsure. Humans, codemods and agents all work from it.

## 2. Ratchets: stop the bleeding, then drain
A ratchet lets the count go down and never up, so the migration cannot regress while it is in progress.

| Need | Tool |
|---|---|
| Roll out a new ESLint rule on a dirty codebase | bulk suppressions: `eslint --suppress-rule <rule>` (or `--suppress-all`) writes `eslint-suppressions.json` (commit it); new violations fail; ESLint errors when recorded suppressions no longer occur until you run `--prune-suppressions`, which is the ratchet click |
| Python lint baseline | `ruff check --add-noqa` adds per-line `noqa` with codes; then forbid new ones in review and burn them down |
| Stricter types in steps | TypeScript: separate tsconfig/project per migrated folder with `strict`, or a budget of `@ts-expect-error`; mypy: `[[tool.mypy.overrides]]` per module with `strict = true`; pyright: strict paths |
| Anything grep-able | a CI script that counts occurrences and fails if the count exceeds a committed number; lower the number in the same PR that removes occurrences |
| Internal API deprecation | mark it: JSDoc `@deprecated` (editors strike it through; `@typescript-eslint/no-deprecated` reports uses), Python 3.13 `@warnings.deprecated` (type checkers flag uses); then a lint/import rule that blocks new importers (`no-restricted-imports`, import-linter contracts) |

## 3. Shard so each piece is independently safe
- Shard by owner (CODEOWNERS) or package, so one team reviews each PR; 100-500 changed lines per shard is a good target.
- Each shard compiles, passes its own tests, and can be reverted alone. No shard depends on another shard, only on the enabling change.
- Keep the codemod in the repo and regenerate a shard instead of resolving rebase conflicts by hand: conflicts in mechanical edits are a reason to re-run, not to merge manually.
- Mechanical and manual edits go in separate commits; reviewers check the script plus a sample, then read the manual commits fully.
- Freeze nothing: other teams keep shipping. The ratchet, not a code freeze, protects the migration.

## 4. Agent fan-out (Claude subagents or parallel sessions)
1. One orchestrator owns the spec, the shard list and the burn-down; workers own one shard each in their own `git worktree` and branch (see `../git/MODULE.md`).
2. Give each worker the spec, two worked examples and the shard's file list; not the whole repository. Smaller context gives more consistent edits and cheaper runs.
3. Every worker runs the same verify gate before reporting: typecheck, lint with the new rule, the shard's tests, and the old-pattern count for its files equal to zero.
4. Workers report failures as classes ("dynamic import of the module", "mock depends on old signature"), not just files. The orchestrator updates the spec or the codemod and re-runs the affected shards; never let each worker invent its own fix for the same class.
5. Sample-review outputs per directory and per failure class; a codemod or agent that is 98% right on 2,000 sites still makes 40 wrong edits.
6. Stop and escalate when a class of sites needs a product decision (behavior would change); do not let workers decide semantics.

## 5. Prove behavior did not change
- Characterize before, compare after (MODULE pattern). For pure transformations, compare compiled output, API snapshots (`api-extractor`, public type declarations) or serialized responses before and after.
- Dual-run in production for risky swaps (Scientist-style experiment): run old and new paths on the same input for a sampled share of reads, return the old result, log mismatches without personal data, fix mismatches until the rate is zero over a meaningful volume, then switch. Never dual-run writes or calls with side effects.
- Keep the old implementation callable behind a flag until the new one has run in production for at least one full business cycle (month-end, payroll day, peak traffic).

## 6. Track and finish
- Publish the burn-down (count per day and per owner) where the teams see it; a stalled curve means a hard case nobody owns.
- The long tail is the real work: the last 5% of sites (dynamic usage, generated code, other repos, configuration and docs) takes as long as the first 95%. Plan owners for it on day one.
- Finish means deleting: the old API, the adapter, the flag, the suppressions file entries, the ratchet script, the spec's "temporary" notes. An unfinished migration leaves two ways to do everything, which is worse than either.

## 7. Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Count of old pattern rises during the migration | no rule forbids new uses | ratchet in CI before draining |
| Endless rebase conflicts on shards | hand-edited mechanical changes on a moving base | regenerate shards from the codemod on each rebase |
| Shards blocked waiting on each other | shards depend on each other instead of on the enabling change | land the enabling change first; re-cut shards by owner |
| Workers produce inconsistent edits for the same case | spec silent on that case; each worker improvised | stop, add the case and an example to the spec, re-run those shards |
| Migration "done" but old code still present | deletion never scheduled | make deletion an explicit final shard with an owner and date |
| Production differs after a "pure" refactor | dynamic usage or reflection not covered by the codemod | dual-run comparison on reads; search strings and config for the old names |
| Type-strictness rollout stalls | everything switched on at once, thousands of errors | per-folder strict configs, ratchet on error count |

## Sources
- ESLint bulk suppressions: https://eslint.org/docs/head/use/suppressions ; announcement: https://eslint.org/blog/2025/04/introducing-bulk-suppressions/
- Ruff configuration (`--add-noqa`): https://docs.astral.sh/ruff/configuration/
- Python `warnings.deprecated` (3.13, PEP 702): https://docs.python.org/3/library/warnings.html
- GitHub Scientist (MIT; experiment pattern cited): https://github.com/github/scientist
- Google eng-practices, Small CLs (CC-BY 3.0, shard sizing adapted): https://google.github.io/eng-practices/review/developer/small-cls.html
