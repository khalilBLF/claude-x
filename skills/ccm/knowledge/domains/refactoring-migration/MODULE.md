# Refactoring and migration

> Load when: restructuring code without changing behavior, renames/moves across many files, splitting modules, replacing a library or subsystem, framework or runtime major upgrades, codemods, schema/API/format migrations, understanding or modernizing legacy code; signals "refactor", "upgrade to vN", "migrate from X to Y", "clean up", "legacy", deprecation warnings. Skip when: the change intentionally alters behavior (run it as FEATURE) or is a one-line rename an editor does safely. Pairs with: `../../../modes/refactor.md` (the REFACTOR procedure; this module is its toolbox), domains `testing`, `code-review`, `performance`. Verified: 2026-12-21.

## Inspect first
1. `git status --short` and the diff: the user's uncommitted work stays untouched.
2. `node "${CLAUDE_SKILL_DIR}/kit/stack.mjs"`: current versions; for upgrades, the exact target version and its official migration guide/changelog (every major between current and target).
3. Map before cutting: `node .claude/ultron/map.mjs` (routes, models, env, orphans), `node "${CLAUDE_SKILL_DIR}/scripts/repo-intel.mjs"`, `context-pack.mjs --query "<symbol>"` for call sites.
4. Consumers of what moves: importers, public exports, HTTP/GraphQL clients, mobile apps (old versions live for months), serialized formats (DB JSON columns, caches, queues, files), env vars, CLI flags, generated code.
5. Test net on the touched area: which tests and `features.json` flows cover it; baseline `gate.mjs` verdict (pre-existing red is reported, not mixed in).
6. Official automation first: framework codemods/upgrade commands named in the migration guide.
7. History of odd code: `git log -L :funcName:path`, `git blame -w -C` before "simplifying" it.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Safety net | characterization tests + `features.json` characterization flows, green on old code first | pure mechanical rename verified by the type checker |
| Slice size | one transformation per slice (move, rename, extract, swap behind adapter, bump one dependency) | - |
| Many call sites (> ~10) | codemod: official framework codemod > ast-grep 0.51 (structural, multi-language) > jscodeshift 17.4 (JS/TS AST) / libcst 1.10 (Python, keeps formatting) / OpenRewrite 8.x (JVM recipes) (all verified 2026-12-21) | < 10 sites: LSP rename/manual edits |
| Major upgrades | one major at a time, runtime first, then framework, then plugins | security fix only available in a later major: jump with extra testing |
| Changing persisted data or public APIs | expand -> migrate -> contract (parallel change) across separate deploys | internal-only, single-deploy code with no persisted state |
| Replacing a subsystem | strangler fig at a routing seam; branch by abstraction inside a codebase | tiny subsystem fully covered by tests: replace in one slice |
| Dead code and deps | knip 6.57 (JS/TS) (verified 2026-12); language linters elsewhere; runtime evidence before deleting | - |
| Boundaries/cycles | dependency-cruiser 18.9 (verified 2026-12) rules in CI | madge for a quick cycle check |
| Feature-flag cleanup at scale | flag-removal tooling such as Uber's Piranha, else ast-grep rules | - |

## Rules
1. No structural change before a characterization net is green on the old code (`modes/refactor.md` step 2).
2. Never mix behavior change, formatting, dependency upgrades and restructuring in one slice; each is reviewed and reverted separately.
3. Every slice compiles, passes focused tests and `gate.mjs --fast`; a red slice is reverted, not patched forward.
4. Preserve observable semantics: error types/messages callers match on, ordering, rounding, time zones, side-effect timing, transaction boundaries, serialization, public exports, log/metric names.
5. Prefer mechanical transformations (LSP rename, codemods) over hand edits for repetitive changes; review the generated diff and run the suite like any other code.
6. Upgrade one major version at a time, reading the official migration guide for that exact hop; run its codemods first, then fix the rest by hand.
7. Persisted data and external contracts change only by expand/contract over separate deploys; never rename a column, field, enum value, queue message or endpoint in one step.
8. Remove an old path only with proof it is unused: search (including strings, reflection, config, templates), tests, and runtime evidence (logs/metrics showing zero calls) where available.
9. Every step keeps a rollback; a data transformation that cannot be reversed needs a backup/restore path and the user's explicit yes.
10. Weird legacy code is presumed deliberate until history or a test proves otherwise.
11. Refactor only what the task needs; log other smells as follow-ups instead of drive-by edits (iron law 7).
12. Do not upgrade "while you are there": dependency bumps are their own task with their own evidence.

**Expert moves.**
- Count before cutting: express the old pattern as a rule (ast-grep/grep/lint), record the number, and forbid new uses (ratchet) before draining; done = zero plus the rule.
- Land the enabling change (new API, adapter, codemod) alone first; every later slice depends only on it.
- Pilot by hand on 3-5 deliberately different sites, then automate; a 98%-correct codemod on 2,000 sites is still 40 bad edits, so sample per directory.
- Regenerate mechanical slices on rebase instead of hand-resolving conflicts.
- Dual-run risky swaps on reads (old result returned, mismatches logged) until mismatches are zero over a full business cycle.
- Budget the long tail: the last 5% (dynamic usage, other repos, config, docs) takes as long as the first 95%.
- Before a framework bump, pin every default the new major flips (Django 6 `DEFAULT_AUTO_FIELD`, SQLAlchemy 2.1 PostgreSQL driver) so the bump changes nothing; flip each default later as its own slice.
- Finish by deleting the old path, adapter, flag and suppressions; two ways of doing everything is worse than either.

## Patterns
**Characterization (golden master).** Run the old code over many representative inputs (fixtures, recorded requests, property-generated cases), store outputs, assert the new code produces identical outputs. Include error cases and ordering. Delete or convert to normal tests once the refactor lands.

**Parallel change on a function or field.**
```
expand:   add newApi() (or new column/field); old delegates to new, or dual-write
migrate:  move callers/readers one slice at a time; backfill data in batches
contract: when usage is zero (search + metrics), delete old API/column in a later deploy
```

**Branch by abstraction.** Introduce an interface over the old implementation; switch callers to the interface; build the new implementation behind it (flag-controlled); compare both in tests or shadow mode; flip; delete the old implementation and, if useless, the abstraction.

**Strangler fig.** Put a facade/proxy in front of the legacy system; route one endpoint, page or job at a time to the new code; keep both observable; compare responses for the same input (shadow reads, Scientist-style experiments); retire legacy routes as traffic reaches zero.

**Online data migration (Stripe four steps).** Dual-write to old and new -> backfill old rows into new (restartable batches) -> switch reads to new (verify by comparing old vs new results) -> switch writes to new only -> remove old code and data. Verify counts and checksums at each step; ramp by percentage.

**Codemod workflow.** Write the transform against small input/output fixtures -> dry run on the repo and read a sample of the diff -> run -> typecheck, lint, tests -> commit the codemod output separately from manual follow-ups -> keep the codemod script in the PR description so reviewers can re-run it. Details: `codemods.md`.

**Major upgrade loop.** Read the guide for current->next major; bump only that package family; run official codemods; fix compile errors; fix deprecation warnings that will become errors next major; `gate.mjs`, `smoke.mjs --flows`, `feat.mjs verify --passed`; commit; next hop. Details: `upgrades-and-data.md`.

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| Tests green, production broke after refactor | net did not cover the changed behavior (error shapes, ordering, serialized format) | Characterize those outputs; add contract tests; diff serialization before/after |
| Huge diff, reviewer cannot tell what changed | formatting + moves + logic mixed | Split: format-only commit, move-only commit (`git diff -M --color-moved`), logic commit |
| Codemod compiled but semantics changed | pattern matched more than intended (shadowed names, different overloads) | Narrow the pattern, add negative fixtures, review samples per directory |
| jscodeshift reformats whole files | printer reflowed code | Pass `toSource` options matching the repo style, run the formatter after, keep the formatting in a separate commit |
| Upgrade skipped majors and nothing works | breaking changes of several majors stacked | Go back; one hop at a time |
| Peer dependency conflicts after bump | plugins not yet compatible with the new major | Check each plugin's supported range; wait or replace; do not force-install with `--force`/`--legacy-peer-deps` silently |
| Column rename caused downtime | old app version still running during deploy reads the old name | Expand/contract: add, dual-write, backfill, switch, drop later |
| Backfill locks the table or runs for hours | one big `UPDATE` | Batches by primary key range with checkpoints and sleeps; run outside the deploy |
| Old clients crash on new enum value | consumers without a default branch | Add values only after consumers tolerate unknowns; version the API |
| "Unused" code deleted, feature broke | dynamic usage (reflection, string-built imports, templates, cron, external callers) | Search strings and config; check logs/metrics; delete behind a flag first |
| Refactor slowed hot path | new abstraction layer, queries moved into loops | `load.mjs`/benchmarks before and after for perf-sensitive paths |
| Arabic text garbled after migrating a legacy DB | source in a Windows code page (Arabic Windows-1256) read as UTF-8 or Latin-1 | Convert explicitly with the right source encoding; verify on known strings |

## Security
- Re-check security-relevant semantics after moves: auth middleware order, route guards, CSRF, input validation and output encoding must survive extraction and renames (tests for 401/403 on protected routes).
- Upgrades change security defaults (cookie flags, CORS, CSP, template escaping, TLS versions): read the security section of each migration guide.
- Codemods execute code: run only transforms you wrote or from the official project; jscodeshift accepts a transform URL: do not run unreviewed remote transforms.
- Replacing a dependency is a supply-chain event: `pkg.mjs` the new one, check license, maintenance and install scripts.
- Migrations touching personal data keep encryption, retention and access rules; backups made for migration are protected and deleted after. General: `../security/MODULE.md`.

## Performance
Behavior-preserving should also mean performance-preserving on hot paths: run `load.mjs` and `bundle.mjs` before and after when the refactor touches request paths or client code, and compare query counts and `EXPLAIN` plans for moved data access. Upgrades can shift performance both ways (new GC, new compiler): measure, do not assume. Details: `../performance/MODULE.md`.

## Verify
| Claim | Command | Verdict |
|---|---|---|
| Baseline captured | characterization tests + `feat.mjs done <char-ids>` on old code | PASS required before slice 1 |
| Each slice safe | focused tests, `gate.mjs --fast`, `flow.mjs <char-ids>` | PASS, else revert slice |
| Whole refactor preserved behavior | `gate.mjs`, `feat.mjs verify --passed`, `smoke.mjs --browser --flows` | any REGRESSED = FAIL |
| Zero visual change | `visual.mjs` against the pre-refactor baseline | PASS = no pixel diff |
| Migration safe | `dbcheck.mjs`; row counts/checksums old vs new; restore path tested | PASS / FAIL |
| API compatible | `api.mjs` against the published OpenAPI; contract tests (`can-i-deploy`) | PASS / FAIL |
| Upgrade complete | no deprecation warnings in test/build logs (`q.mjs` output) for the new major | PASS / FAIL |
NOT_RUN honestly: no browser (visual/smoke), no DB server (dbcheck on SQL only), no production metrics to prove "unused" (say so; delete behind a flag instead).

## Review checklist
- [ ] Characterization tests existed and were green before the first structural change
- [ ] Each commit/slice does one kind of change; formatting separated
- [ ] No intended behavior change hidden in the refactor (or it is split out and described)
- [ ] Public exports, error shapes, ordering, serialization unchanged or versioned
- [ ] All callers/consumers updated (search includes strings, config, templates)
- [ ] Codemod script included and its output reviewed on samples
- [ ] Upgrade followed the official guide hop by hop; codemods run; deprecations cleared
- [ ] Persisted-data changes follow expand/contract with a backfill plan and rollback
- [ ] Old code removed only with evidence of zero use
- [ ] Auth/validation still applied after moves
- [ ] Perf-sensitive paths measured before/after
- [ ] Docs, `.env.example`, ADR/DECISIONS updated

## Go deeper
- `codemods.md`: open when a change spans many files: ast-grep, jscodeshift, libcst, OpenRewrite and official framework codemods with exact shapes.
- `upgrades-and-data.md`: open for a framework/runtime major upgrade, dependency replacement, or a schema/API/format migration with expand/contract and backfills.
- `ecosystem-upgrade-traps.md`: open for Next.js 16, React 19, Express 5, Tailwind 4, ESLint 10, Python 3.13/3.14 (asyncio loop), Django 6 (BigAutoField default), Pydantic 2, SQLAlchemy 2/2.1 (psycopg 3 default) and CJS->ESM upgrades: what each codemod misses and the silent default changes. TypeScript 6/7: `../languages/typescript-javascript.md`; test runners (Vitest 5, Jest 30, pytest 9): `../testing/runner-upgrades.md`.
- `large-scale-changes.md`: open when a migration spans ~50+ files, several owners or parallel agents: ratchets (ESLint bulk suppressions, ruff `--add-noqa`, per-folder strictness), sharding, agent fan-out with worktrees, dual-run, burn-down and finishing.
- `legacy-archaeology.md`: open to understand an unfamiliar or legacy codebase before changing it (git archaeology, tracing, black-box characterization).
- Siblings: `../databases/migrations.md` (DDL lock costs, backfills), `../testing/MODULE.md` (characterization), `../code-review/MODULE.md`, `../git/MODULE.md`, `../architecture/MODULE.md` (target boundaries).

## Sources
- Martin Fowler, refactoring catalog and bliki (cited only, copyright): https://refactoring.com/catalog/ , https://www.martinfowler.com/bliki/ParallelChange.html , https://www.martinfowler.com/bliki/BranchByAbstraction.html , https://www.martinfowler.com/bliki/StranglerFigApplication.html
- Stripe, Online migrations at scale (cited): https://stripe.com/se/blog/online-migrations
- ast-grep rewrite guide: https://ast-grep.github.io/guide/rewrite-code.html
- jscodeshift README (MIT): https://raw.githubusercontent.com/facebook/jscodeshift/main/README.md
- OpenRewrite changelog: https://docs.openrewrite.org/changelog
- Uber, Piranha stale flag removal (cited): https://www.uber.com/blog/piranha/
- Microsoft Azure Architecture Center, strangler fig pattern: https://learn.microsoft.com/en-us/azure/architecture/patterns/strangler-fig
- Django 6.0 release notes: https://docs.djangoproject.com/en/6.0/releases/6.0/ ; SQLAlchemy 2.1 migration: https://docs.sqlalchemy.org/en/21/changelog/migration_21.html
- Versions: npm registry and PyPI APIs, queried 2026-12-21: https://registry.npmjs.org , https://pypi.org
