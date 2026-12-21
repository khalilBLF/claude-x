# Evolving boundaries: strangler migrations, extracting or merging services, splitting shared data, fitness functions

> Read when: replacing a legacy system piece by piece, "should we split this into a microservice", extracting a module/service from a monolith, merging services back, two modules writing the same tables, a big-bang rewrite proposal, enforcing architecture rules in CI, ADR lifecycle, team ownership boundaries. Verified 2026-12-19.

## Decide with forcing reasons, not taste
Extract a service only when at least one of these is true and measured, and a team will own it on call:
| Forcing reason | Evidence to collect first |
|---|---|
| Independent scaling | the module's resource profile differs (CPU-bound image work vs I/O-bound API) and scaling the whole app costs real money |
| Independent release cadence | its changes are blocked by, or block, unrelated releases every week |
| Security/compliance isolation | it handles payment card data, health data or secrets that must live in a smaller blast radius |
| Different runtime | it needs GPU, a different language, or a long-running process the web tier cannot host |
| Fault isolation | its failures (memory leaks, third-party SDK crashes) take the whole app down |
Not forcing reasons: "cleaner code", "microservices are modern", a new framework, team size under ~8 engineers per service. Those are solved by module boundaries inside the monolith.

## Merge back when
- Two services change together in most PRs, or call each other synchronously in a chain for most requests (a distributed monolith).
- One service has no team or on-call owner.
- The network hop dominates latency and both sides share the database anyway.
Merging is legitimate architecture work: move the code into one deployable as two modules with the same public interfaces, then delete the network layer.

## Strangler migration (replacing a legacy system or module)
1. Set the outcome and the order: which capabilities move first, and what "done" means for each. Like-for-like rewrites of everything fail: much legacy behaviour is unwanted and impossible to specify.
2. Put a routing seam in front: a proxy, gateway route, or an in-process facade that decides per request/feature whether old or new handles it. Route by capability (all of "invoices"), then by tenant or percentage inside it.
3. Move the smallest valuable slice first; ship it; learn the data and integration traps before the big pieces.
4. Transitional architecture is expected and temporary: anti-corruption layers translating old models, sync jobs, dual reads. Give each a removal ticket and an owner.
5. Compare before you switch: shadow traffic or dual-run (new path computes, old path answers, diff the results and log mismatches) until the mismatch rate is zero for real traffic, then flip.
6. Delete the old path. A strangler that never removes the old system doubles the maintenance forever.

## Branch by abstraction (inside one codebase)
1. Introduce an interface in front of the thing being replaced; route all callers through it (no behaviour change, merge it).
2. Build the new implementation behind the same interface, toggled per tenant/feature flag.
3. Migrate callers by flipping the flag gradually; keep both implementations under the same contract tests.
4. Remove the old implementation and the flag. Long-lived branches are avoided entirely.

## Splitting shared data (the hard part of every extraction)
When two modules write the same table, extraction is blocked until one owns it:
1. Pick the owner (the module whose invariants the data protects). Others stop writing: route their writes through the owner's public API (in-process first).
2. Readers that need the data get it through the owner's API or an event-fed read model (outbox events, rebuildable projection). Read-only cross-module joins are acceptable temporarily; writes are not.
3. Move the table to the owner's schema (or database) only after no other module touches it: verify with query logs (`pg_stat_statements` per role) or by revoking other roles' privileges in staging.
4. For physical moves: backfill + change-data-capture or outbox replication, a verification job comparing counts and checksums per key range, then switch reads, then writes, then stop replication. Keep a rollback path until a full business cycle (month-end, payroll) has passed.
5. Foreign keys across the new boundary become references by id plus a reconciliation job; decide what happens when the referenced row disappears.

## Fitness functions: architecture rules as tests
| Rule | Tool / check | Fails when |
|---|---|---|
| Module dependency direction | dependency-cruiser, import-linter, ArchUnit, deptrac, Go `internal/` | a module imports another module's internals |
| Single writer per table | SQL grants per module role, or a test scanning repository code for table names per module | two modules write the same table |
| Latency budget | load test in CI (`kit/load.mjs --p95 800`) | p95 of a key route regresses beyond the budget |
| Cost budget | monthly estimate per new component in the ADR; billing alert per service/tenant | spend exceeds the budget line |
| No synchronous chains | tracing check: max sync hops per request | a request crosses more than 2 services synchronously |
| Tenant isolation | cross-tenant tests (`multi-tenancy.md`) | any cross-tenant read succeeds |
Run them in CI so the architecture cannot erode quietly; an ADR that has no fitness function is a wish.

## ADRs over time
- One decision per ADR, status `proposed -> accepted -> superseded by NNNN`; never edit an accepted ADR's decision, write a new one.
- Every ADR has a revisit trigger in numbers ("re-evaluate when queue depth p95 > 10k or team > 3 squads") so reversals are planned, not argued.
- Link the PR that implements it and the fitness function that guards it.

## Team boundaries
- Conway's law is real: module and service boundaries follow team communication. Align each module with one owning team; a module owned by "everyone" decays first.
- Cross-team contracts are versioned APIs or events (`../api-design/MODULE.md`, `../distributed-messaging/MODULE.md`), never shared tables or shared internal libraries with business logic.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Rewrite 18 months in, nothing shipped | big-bang replacement | strangler: route slice by slice, ship each |
| Old and new systems disagree silently | no dual-run comparison | shadow/dual-run with mismatch logging before each flip |
| Extracted service still needs the monolith's DB | data ownership not split first | single writer, API/event reads, then move tables |
| Every feature touches four services | boundaries along technical layers | merge back, re-cut by capability |
| Transitional sync jobs still running years later | no removal owner | removal ticket per transitional piece, tracked like debt |
| Architecture rules drift after the review | rules only in docs | fitness functions in CI |

## Sources
- Martin Fowler, Strangler Fig Application: https://martinfowler.com/bliki/StranglerFigApplication.html
