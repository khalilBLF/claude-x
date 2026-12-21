# Software and system architecture

> Load when: shaping a new product or service, drawing module/service boundaries, choosing sync vs async, adding a queue, cache, event bus, read model or realtime channel, multi-tenancy, scaling or offline-first work, writing an ADR; files `docs/adr/*`, multi-service `docker-compose.yml`, queue/worker config, `render.yaml`/k8s manifests. Skip when: endpoint/contract design (`api-design`), schema and indexes (`databases`), a local change with no boundary impact. Pairs with: siblings below, `backend`, `performance`. Verified: 2026-12-21.

## Inspect first
1. Deployables and processes: `docker-compose*.yml`, `Procfile`, `render.yaml`, k8s/helm, monorepo `apps/*`. Count web, worker, cron and realtime processes.
2. Module map and import direction: `node "${CLAUDE_SKILL_DIR}/kit/map.mjs"` writes PROJECT_MAP.md at the target repo root (grep it, do not read it whole). Look for cycles and cross-module deep imports.
3. Data ownership: which module writes which tables (grep table/model names across modules); shared tables written by two modules are the first smell.
4. Existing async machinery: job queue (BullMQ, Solid Queue, Oban, Celery, Laravel queue, pg-boss), outbox tables, cron, webhooks in/out.
5. Decisions already made: `docs/adr/`, `doc/architecture/decisions/`, README "architecture" section. Do not silently reverse an ADR; supersede it.
6. The real numbers: requests/s, data size, tenants, team size, monthly budget, hosting limits (cold starts, connection caps, no persistent disk on free tiers). If unknown, ask once, then state assumptions in the ADR.

## Defaults
| Choice | Default (2026-12) | Deviate when |
|---|---|---|
| Deployable shape | Modular monolith: one repo, one deployable web app + one worker process, one Postgres | a module needs independent scaling, release cadence, security isolation or a different runtime, AND a team can own it on call |
| Module cut | business capability (catalog, orders, payments, shipping, inventory, accounts) | technical layers only inside a module |
| Inter-module calls | in-process public API (one entry file per module) | in-process domain events for side effects that may grow (notifications, analytics) |
| Background work | DB-backed job queue in the same Postgres | Redis/BullMQ or a broker (RabbitMQ, NATS, Kafka) when throughput, fan-out to other services or retention demands it |
| Cross-process events | transactional outbox + idempotent consumers | CDC (Debezium) at high volume |
| Long-running flows | saga state on the owning row + per-step deadline + sweeper job | durable execution (Temporal, Restate, DBOS) once a flow has many timers, human waits or crosses services (rule of thumb: > ~5 steps) |
| Consistency | strong inside one transaction; eventual across modules with a named convergence mechanism | user-visible invariant spans modules: keep it in one module |
| Caching | none until measured; then cache-aside with TTL + invalidation on write | CDN/HTTP caching for public pages first; write-through for hot strict reads |
| Read side | same DB + indexes, then materialized views | CQRS with a separate read store only for very different read shapes or scale |
| Realtime | SSE for server-to-client, WebSocket for bidirectional; managed realtime (e.g. Supabase Realtime) for a small team | WebRTC only for media or peer-to-peer |
| Multi-tenancy | shared schema, `tenant_id` on every row + Postgres RLS | schema- or DB-per-tenant for regulation or very large tenants |
| Scaling path | vertical -> fix queries/indexes -> cache -> read replicas -> queues -> partitioning -> sharding (last) | |
| Offline-first (POS, field apps) | local SQLite/IndexedDB is the device's source; append-only op log synced with idempotent server ops | CRDT library (Yjs/Automerge) only for collaborative free-form data |
| Decisions | ADR per expensive-to-reverse choice, `docs/adr/NNNN-title.md` (MADR-style) | |

## Rules
1. Start as a modular monolith; any extraction into a service needs an ADR naming the forcing reason and the operational owner.
2. Dependencies point one way: domain code imports no framework, ORM, HTTP or vendor SDK types; modules call each other only through their public entry. Enforce with a tool (dependency-cruiser, import-linter, ArchUnit, deptrac, Go `internal/`).
3. Each piece of data has exactly one writing module; others read through its API or a published event.
4. Never pair "write DB" and "publish message / call external API" as two independent steps when losing either breaks an invariant: write the intent to an outbox in the same transaction.
5. Every consumer and job handler is idempotent and tolerates duplicates and reordering (at-least-once is the real guarantee).
6. No cross-service ACID: multi-step business flows are sagas with explicit compensations and a stuck-state alarm.
7. Every remote call has a deadline, bounded retries with exponential backoff and jitter at one layer only, and is safe to retry (idempotency key). Details: `distributed-systems.md`.
8. Every queue and buffer is bounded with defined overload behavior (reject, shed, slow the producer).
9. Caches declare owner, key (including tenant/user when data is scoped), TTL, invalidation trigger and stampede guard.
10. Tenant identity comes from the authenticated session, never from the request body; isolation is enforced in the DB (RLS) or one mandatory scoped data layer, and tested across tenants.
11. Cost is a requirement: estimate the monthly cost of each new component (Redis, broker, extra service, managed realtime, per-call AI/API usage) before adding it; prefer what the existing Postgres can do.
12. Write an ADR (context, options, decision, consequences, revisit trigger) for each decision that is expensive to reverse; keep it under a page.

Expert moves:
- Arithmetic before technology: Little's law, utilization under ~70%, fan-out tail math size pools and queues (`capacity-and-cost-math.md`).
- A boundary is data ownership, not code: single writer per table before any extraction; no forcing reason + owner + cost = stay a module (`evolving-boundaries.md`).
- Replace by strangling with dual-run diffs, never a big-bang rewrite.
- Tenant context per transaction (`set_config(..., true)`), RLS forced for owner roles, tenant-scoped uniques, cross-tenant tests (`multi-tenancy.md`).
- "Exactly once" = idempotency key + unique constraint + at-least-once delivery.
- Fitness functions in CI (dependency direction, latency and cost budgets); an ADR without one is a wish.

## Patterns
Modular monolith layout (any language):
```
src/modules/orders/        index.ts (public API) · domain/ · app/ (use cases) · infra/ (db, http)
src/modules/inventory/     index.ts · ...
src/modules/shipping/      index.ts · providers/yalidine.ts (adapter behind an interface)
src/platform/              db, queue, auth, config, logging (shared kernel, no business rules)
rule: modules/* may import platform/* and other modules' index only
```

Transactional outbox:
```sql
BEGIN;
  UPDATE orders SET status = 'confirmed' WHERE id = $1 AND status = 'new';
  INSERT INTO outbox (id, topic, key, payload) VALUES (uuidv7(), 'order.confirmed', $1, $2); -- PG18+: time-ordered ids
COMMIT;
-- relay: SELECT ... FROM outbox WHERE sent_at IS NULL ORDER BY created_at
--        LIMIT 100 FOR UPDATE SKIP LOCKED; publish; UPDATE outbox SET sent_at = now() ...
```
Consumers dedupe with a `processed_messages(message_id PRIMARY KEY)` insert in the same transaction as their effect.

Sync vs async:
| Use sync request/response when | Use async (job/event) when |
|---|---|
| the caller needs the result to continue (price, stock check, auth) | work can finish after the response (email, SMS, shipment label, PDF, AI call) |
| it completes well inside the user's latency budget | it is slow, flaky or rate-limited (courier APIs, payment webhooks) |
| failure must be shown immediately | retries over minutes or hours are acceptable |

Saga for a COD order (orchestrated, each step idempotent): create order (new) -> reserve stock -> phone confirmation (human task, timeout 48h -> cancel + release stock) -> create courier shipment -> delivered or returned (-> restock). Store saga state on the order row; a scheduled job finds orders stuck past each step's deadline.

CQRS only when reads and writes differ sharply in shape or scale (e.g. a search/analytics view): write model in Postgres, projection updated from the outbox, rebuildable from scratch. Martin Fowler's warning stands: for most systems CQRS adds risky complexity.

Cache-aside with stampede guard: read cache -> miss -> single-flight lock per key (or request coalescing) -> load -> set with TTL plus jitter -> return; on write: update DB, then delete the key.

Offline-first POS: each sale is a client-generated UUID op written locally first; sync pushes ops in order, server applies each op once (unique op id), returns server-assigned numbers (invoice no.) and authoritative stock; conflicts on stock resolve by server rules, never by last-write-wins on counters.

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| "Distributed monolith": every change deploys 3 services | split by layer or along a chatty boundary | merge back; split by capability with its own data |
| Event published but DB rolled back (or the reverse) | dual write | outbox in the same transaction |
| Duplicate shipments/charges after a retry | non-idempotent consumer or API call | idempotency key + unique constraint |
| Retry storm takes the dependency down | retries at every layer, no jitter, no budget | retry at one layer, backoff+jitter, retry budget, circuit breaker |
| Queue age grows all day | consumers slower than producers, poison message | scale consumers, dead-letter after N attempts, alert on age |
| Stale data shown after update | cache not invalidated or replica lag | delete key on write; read-your-writes from primary for the writer |
| Cache miss stampede after deploy | all keys expire at once | TTL jitter, single-flight, warm critical keys |
| Tenant A sees tenant B's data | missing filter/cache-key scope, session `SET` reused by the pool, owner bypasses RLS | RLS forced, `set_config(..., true)`, tenant in cache keys, cross-tenant test |
| Free-tier DB connection errors under light load | one connection per serverless invocation | pooler (PgBouncer/Supavisor), smaller pools |
| Orders stuck in "confirming" forever | saga step without timeout | deadlines per step + sweeper job + alert |
| Realtime clients miss messages after reconnect | no resume cursor | sequence numbers + catch-up from last seen id (`concurrency-realtime.md`) |
| Bill grows faster than users | always-on extras, per-request AI/API calls | budget per component, cache/batch, kill idle services |

## Security
- Trust boundaries are explicit in the diagram; internal network location is never authentication: service-to-service calls carry credentials (mTLS, signed tokens).
- Inbound webhooks (payment, courier): verify signature on the raw body, then enqueue; never act on unverified payloads (`../../dz.md` for Chargily).
- Events and logs carry ids, not PII or secrets; payload schemas are versioned.
- Tenant isolation enforced below the application (RLS) plus tests; admin/back-office is a separate role with audit logging.
- Outbound calls from user input (webhooks, URL fetchers) go through an SSRF-safe egress.
- General controls: `../security/MODULE.md`.

## Performance
Measure first: RED per endpoint (rate, errors, duration p50/p95/p99), USE per resource (utilization, saturation, errors), queue age and DB slow-query log. Locally: `kit/load.mjs --routes /api/health,/api/orders --p95 800`. Levers in order: remove N+1 and missing indexes, move slow work off the request path, cache read-heavy data, add read replicas, batch external calls. Sharding is a last resort.

## Verify
| Claim | Proof | Verdict |
|---|---|---|
| Dependency direction holds | dependency-cruiser / import-linter / ArchUnit / deptrac rule run in CI; `kit/map.mjs` shows no cross-module deep imports | PASS / FAIL; NOT_RUN(empty) if no rule exists yet (add one) |
| Outbox and consumers are idempotent | test: deliver the same message twice and out of order; assert one effect | PASS / FAIL |
| Retries/timeouts behave | fault test with a stub that hangs/500s; assert deadline and bounded attempts | PASS / FAIL |
| Tenant isolation | test querying as tenant A for B's ids returns nothing (DB-level) | PASS / FAIL |
| Scaling claim | `kit/load.mjs` budgets against the local production build | PASS / FAIL; NOT_RUN(unavailable) without a runnable build |
| Main flows work end to end | `kit/flow.mjs` / `kit/smoke.mjs` | PASS / FAIL |
| Decision recorded | ADR file exists and is linked from the PR | PASS / FAIL |

Multi-node behavior (partitions, clock skew, broker failover) cannot be reproduced in a single sandbox: NOT_RUN(unavailable); state what was simulated with stubs.

## Review checklist
- [ ] New service or split has an ADR with forcing reason, owner and cost.
- [ ] No module imports another module's internals or writes its tables.
- [ ] DB write + publish/external call uses an outbox (or a documented reason it is safe).
- [ ] Handlers/consumers idempotent; duplicate and reorder tests exist.
- [ ] Remote calls have deadline, bounded jittered retries at one layer, circuit breaking where needed.
- [ ] Queues bounded; dead-letter and queue-age alert.
- [ ] Cache keys include tenant/user scope; invalidation path exists.
- [ ] Tenant id from auth context; RLS or scoped layer; cross-tenant test.
- [ ] Offline/realtime clients resume without loss or duplicates.

## Go deeper
- `distributed-systems.md`: open for timeouts/retries/idempotency math, delivery semantics, consistency models, sagas, outbox relay details, distributed locks, clocks.
- `concurrency-realtime.md`: open for async/threads/actors, locks and deadlocks, backpressure, WebSockets/SSE/WebRTC, presence, ordering, reconnection, CRDT vs OT, offline sync.
- `capacity-and-cost-math.md`: open to size pools/workers/queues, check utilization, fan-out tails, availability and error budgets, retry amplification, cache value, storage growth and monthly cost.
- `multi-tenancy.md`: open for SaaS isolation models (pool/schema/silo), Postgres RLS rules (FORCE, BYPASSRLS, transaction-scoped context, views, covert channels via uniques), noisy-neighbour fairness, tenant export/deletion/silo moves, isolation tests.
- `evolving-boundaries.md`: open to extract or merge services, run a strangler migration, split shared tables, branch by abstraction, write fitness functions, keep ADRs alive.
- Siblings: `distributed-messaging` (brokers, consumers), `realtime-networking`, `api-design`, `databases`, `devops-cloud`.

## Sources
- Martin Fowler, MonolithFirst: https://martinfowler.com/bliki/MonolithFirst.html
- Martin Fowler, CQRS: https://martinfowler.com/bliki/CQRS.html
- Azure Architecture Center, cloud design patterns (Saga, CQRS, Retry, Circuit Breaker, Cache-Aside, Queue-Based Load Leveling, Strangler Fig): https://learn.microsoft.com/en-us/azure/architecture/patterns (CC-BY-4.0 docs, MIT code; ideas adapted)
- Transactional outbox, microservices.io (Chris Richardson): https://microservices.io/patterns/data/transactional-outbox.html
- AWS Builders' Library, Timeouts, retries and backoff with jitter (Marc Brooker): https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter
- Designing Data-Intensive Applications, 2nd ed. (Kleppmann, Riccomini, O'Reilly, March 2026): https://martin.kleppmann.com/2026/03/24/designing-data-intensive-applications-2e.html
- Jepsen consistency models: https://jepsen.io/consistency
- MADR (Markdown Architectural Decision Records): https://adr.github.io/madr/ (MIT/CC0; template idea adapted)
- PostgreSQL 19 docs, row security and UUID functions: https://www.postgresql.org/docs/current/ddl-rowsecurity.html , https://www.postgresql.org/docs/current/functions-uuid.html
