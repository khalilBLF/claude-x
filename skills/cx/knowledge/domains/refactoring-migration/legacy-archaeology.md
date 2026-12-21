# Understanding legacy and unfamiliar codebases (deep file)

Open before changing a codebase you do not know: inherited projects, no docs, no tests, a black-box service, or "why is this code like this?". Goal: an evidence-based map of the parts you will touch, fast, without reading everything.

## Order of work
1. **Inventory (read-only, minutes).** `node "${CLAUDE_SKILL_DIR}/scripts/repo-intel.mjs"` (languages, manifests, entrypoints, tests, CI), `node .claude/ultron/map.mjs` (routes, models, env, orphans -> PROJECT_MAP.md), `stack.mjs` (real versions). Read README, CLAUDE.md/AGENTS.md, CI workflows, Dockerfile/compose, deploy config: they show how the system really runs.
2. **Run it.** Install and start through the harness (`smoke.mjs`); a system you can run and observe beats any amount of reading. If it cannot run here, record why (NOT_RUN(unavailable)) and lean on tests and logs.
3. **Trace one concrete path** relevant to the task: entrypoint (route, command, job, event, UI action) -> input parsing and validation -> auth -> domain logic -> persistence and external calls -> side effects -> response and errors. Use `context-pack.mjs --query "<symbol>"` and narrow reads (`--files path --lines a-b`), not whole files.
4. **Write the map** in 10-20 lines (PROGRESS.md or DECISIONS.md): modules and responsibilities on the path, data stores, external integrations, invariants you observed, unknowns with confidence. Label inferred relationships as inferred.
5. **Characterize before change** (`../testing/MODULE.md`): golden outputs for the path you will touch.

## Evidence hierarchy (strongest first)
1. Executed behavior: a test or request you ran and its output.
2. Runtime evidence: logs, traces, loaded config, DB contents (schema dump).
3. Source and types at the installed version.
4. Tests and fixtures (may be stale).
5. Docs and comments (often outdated).
6. Names and folder structure (weakest).
When docs and code disagree, reproduce and record the drift; do not silently "fix" either.

## Git archaeology
| Question | Command |
|---|---|
| Why does this line exist? | `git blame -w -C -C -C -L 120,140 path` (ignores whitespace, follows moved/copied code), then `git show <sha>` and its PR/issue |
| How did this function evolve? | `git log -L :functionName:path/file.ts` |
| When did this string/symbol appear or vanish? | `git log -S 'symbol' --oneline` (pickaxe); `-G 'regex'` for changed lines matching |
| File history across renames | `git log --follow -p -- path` |
| Who knows this area? | `git shortlog -sn --no-merges -- path/` |
| Where is the churn (risk hot spots)? | `git log --since=1.year --format= --name-only \| sort \| uniq -c \| sort -rn \| head -20` |
| What was deleted (maybe still referenced)? | `git log --diff-filter=D --name-only --oneline -- path/` |
High churn plus high complexity plus low test coverage = where bugs live and where characterization pays off most.
Chesterton's fence: a strange check, sleep, retry or special case often fixes a past incident; find its commit before removing it.

## Finding what is really used
- Static: knip (JS/TS unused files/exports/deps), language linters for unused code, `map.mjs` orphans. Static tools miss dynamic usage.
- Dynamic usage to search for before calling anything dead: string-built imports and `require(var)`, reflection/DI containers, route tables in config, templates referencing helpers, cron/job schedulers, webhooks called by third parties, SQL views/triggers/stored procedures, feature flags.
- Runtime: access logs and metrics per endpoint/job over a representative period; coverage from running the app through its flows (`smoke.mjs --flows`) shows what executes.
- If evidence is incomplete, deprecate first (log a warning when called, or put behind a flag) and delete in a later change.

## Black-box and undocumented systems
- Characterize through the interface: record real request/response pairs in a safe environment (scrub secrets and personal data), replay them as golden tests against the replacement.
- Never probe destructively (no writes to production, no load) to learn behavior.
- Unknown files and formats: `file`, `head -c 256 | xxd`, check for magic numbers, compression, encodings. Legacy Arabic data is often Windows-1256 (or ISO-8859-6) rather than UTF-8: detect on known strings before converting, and keep the original bytes until the conversion is verified.
- Legacy databases: dump the schema (`pg_dump --schema-only`, `mysqldump --no-data`, `sqlite3 .schema`; Access/Firebird/MSSQL in old desktop POS systems need their own tools), map foreign keys (declared or implied by naming), find triggers and stored procedures that hold business rules.
- Binaries without source (firmware, closed DLLs): out of scope for code changes here; wrap behind an adapter and characterize I/O. Deep reverse engineering is its own discipline.

## Reading strategy for agents (token budget)
- Search before reading; read ranges; never whole lockfiles, build output or vendored code.
- Start from tests of the area when they exist: they are executable examples of intended behavior.
- Use `ultron-scout` (haiku) for wide searches with `path:line` evidence; `ultron-archaeologist` for undocumented legacy behavior.
- Confirm dynamic dispatch, generated code and framework conventions (file-based routing, decorators, DI) before claiming a call graph is complete.

## Output when asked to explain a codebase
Languages/frameworks with installed versions; entrypoints and processes; main modules on the relevant paths; data stores and integrations; test and CI commands; security-sensitive boundaries (auth, payments, file upload, admin); unknowns and evidence gaps. Cite `path:line`; never claim completeness from a shallow scan.

## Sources
- https://git-scm.com/docs/git-log (pickaxe `-S`, `-L` line history) and https://git-scm.com/docs/git-blame
- https://www.martinfowler.com/bliki/StranglerFigApplication.html
- https://registry.npmjs.org/knip (version 6.57.0, checked 2026-12-21)
