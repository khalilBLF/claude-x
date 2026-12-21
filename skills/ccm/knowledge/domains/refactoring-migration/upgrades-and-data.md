# Major upgrades and data/API migrations (deep file)

Open for a runtime or framework major upgrade, replacing a dependency, or changing a schema, API, event or file format that something else reads.

## Major upgrade playbook
1. **Inventory.** Current and target versions (`stack.mjs`, lockfile), every major in between, peer dependencies and plugins that pin the old major, runtime requirement of the target (Vitest 5, fast-check 5 and Lighthouse 13 need Node >= 22; Playwright 1.65+ no longer tests Node 20). Node 20 is out of the active LTS lines (22, 24, 26 per nodejs.org on 2026-12-18).
2. **Read the official guide for each hop.** List the breaking changes that apply to this repo (grep for each removed API). Note new defaults, not just removals: defaults change behavior silently.
3. **Order.** Runtime/toolchain first (Node, Python, JDK, Go directive) -> build tooling -> core framework -> framework plugins and UI libraries -> test tooling. One family per slice.
4. **Automate.** Run the official codemod/upgrade command for that hop; commit its output alone.
5. **Fix by hand** what the codemod left: compile errors, then test failures, then deprecation warnings that become errors next major.
6. **Prove.** `gate.mjs`, `smoke.mjs --prod --browser --flows`, `feat.mjs verify --passed`, `bundle.mjs` (frameworks change chunking), `load.mjs` on hot routes when the runtime changed.
7. **Repeat** for the next hop. Keep the app releasable between hops.
Rules: never `--force`/`--legacy-peer-deps` to silence peer conflicts without stating the risk; never upgrade the lockfile wholesale in the same slice as a major; read the installed package's types/docs after upgrading, not your memory of the old API.

Upgrade traps seen in this ecosystem (verified 2026-12):
| Tool | Hop | Trap |
|---|---|---|
| Test runners | Vitest 4 -> 5, Jest 29 -> 30, pytest 8 -> 9, pytest-asyncio 0.x -> 1.x, Playwright 1.62-1.66, fast-check 4 -> 5 | the full tables (call history cleared before each test, removed matchers, `event_loop` fixture gone, reporters writing files, lost test collection) live in `../testing/runner-upgrades.md`; compare total test counts before and after |
| Lighthouse | 12 -> 13 | audit ids replaced by insight audits; Node >= 22.19 |
| web-vitals | 4 -> 5+ | `onFID` removed |
| k6 | 1.x -> 2.x | removed CLI flags and executor; Go module path `go.k6.io/k6/v2` for extensions; cloud abort exit code 97 |
| Go | 1.26 -> 1.27 | `go test` runs the `stdversion` vet check; traceback headers include pprof labels |

## Replacing a dependency
- Write an adapter interface for what the app actually uses (often 5-10 functions), move callers to it, then swap the implementation behind it (branch by abstraction).
- Characterize old behavior through the adapter (formats, error types, time zones, rounding) and run the same tests against the new implementation.
- `pkg.mjs <new>` before installing; check license, maintenance, bundle size (`bundle.mjs`), install scripts.
- Remove the old package only after no import remains (`knip` for JS/TS).

## Schema and data migrations (expand/contract)
Assume old and new code run at the same time during a deploy, and that rollback of code does not roll back data.
| Step | Example: rename `users.fullname` -> `users.display_name` |
|---|---|
| Expand | add nullable `display_name`; deploy code that writes both and reads `coalesce(display_name, fullname)` |
| Backfill | batches by id range: `UPDATE users SET display_name = fullname WHERE id BETWEEN $a AND $b AND display_name IS NULL`; checkpoint; sleep between batches; restartable |
| Verify | `count(*) WHERE display_name IS NULL` = 0; checksum or sample compare old vs new |
| Switch reads | read only `display_name`; keep dual-write one more release |
| Contract | stop writing `fullname`; in a later release drop it (after backup) |
Lock costs of each DDL statement, batched backfill code and per-ORM notes: `../databases/migrations.md` (do not duplicate here). `dbcheck.mjs` flags destructive or locking statements for Prisma, Drizzle, Supabase, SQL, Alembic and Django migrations.
Large migrations (Stripe's pattern): dual-write, backfill, switch reads, switch writes, delete old; compare old and new read paths in production with a Scientist-style experiment before switching; ramp by percentage; keep each change small.

## API, event and file-format migrations
- Additive changes first (new optional fields, new endpoints); tolerant readers that ignore unknown fields and handle unknown enum values.
- Version when semantics change (`/v2`, a header, or a new event type); run both until consumers move; measure old-version traffic before removing.
- Mobile apps and POS terminals in the field update slowly (in Algeria, offline-first POS installs may stay on an old build for months): keep old API versions until telemetry shows they are gone, or ship a forced-update path first.
- Events/queues: consumers deployed before producers emit the new shape; messages already in the queue stay in the old shape.
- Files and caches: write a version number into persisted formats; readers handle the previous version; invalidate caches whose shape changed (versioned cache keys).
- Contract tests (`can-i-deploy`) or `api.mjs` against the published OpenAPI catch breaking changes before deploy.

## Rollback reality
- Code rollback is safe only while the old code can read the current data. Expand steps keep that true; contract steps end it.
- Before a contract or destructive step: verified backup, restore tested on a copy, the user's explicit yes (iron law 9).
- Record in DECISIONS.md: which steps are reversible, the point of no return, the restore procedure.

## Sources
- https://stripe.com/se/blog/online-migrations
- https://www.martinfowler.com/bliki/ParallelChange.html
- https://www.martinfowler.com/bliki/BranchByAbstraction.html
- Test-runner upgrade details: ../testing/runner-upgrades.md (sources there)
- https://fast-check.dev/docs/migration-guide/from-4.x-to-5.x/
- https://grafana.com/docs/k6/latest/release-notes/v2.0.0.md
- https://developer.chrome.com/blog/lighthouse-13-0
- https://go.dev/doc/go1.27
- https://nodejs.org/dist/index.json (release lines)
