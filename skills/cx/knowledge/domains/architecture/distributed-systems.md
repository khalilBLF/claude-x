# Distributed systems realities (deep file)

Open when work crosses a process, machine or vendor boundary: remote calls, queues, webhooks, sagas, replicas, locks. The network is unreliable, delayed, duplicating and reordering; a timeout never proves the remote side did nothing.

## Timeouts
- Every remote call sets connect timeout + overall deadline. Pick the deadline from the dependency's latency distribution: choose an acceptable false-timeout rate (e.g. 0.1%) and use that percentile (p99.9) plus padding (AWS Builders' Library).
- Propagate the remaining budget downstream (gRPC deadlines, `context.Context`, `AbortSignal`, header like `x-request-deadline`); a hop never gets a fresh full timeout.
- Open connections at startup (pool warm-up) so the first requests do not pay TLS/DNS inside their deadline.
- Know what the client's timeout covers (DNS? TLS? body read?). Test with a stub that accepts the connection and never responds.

## Retries
- Retry at exactly one layer (usually the outermost client that knows the operation). Three layers each retrying 3x turn one failure into up to 27 (or more) calls.
- Exponential backoff with a cap and full jitter: `sleep = random(0, min(cap, base * 2^attempt))`. Cap total attempts (3-5) and total time (inside the caller's deadline).
- Retry budget/token bucket: allow retries while tokens remain, then fail fast; protects a struggling dependency.
- Retry only transient failures: timeouts, connection resets, 429/503 (honor `Retry-After`), 5xx for idempotent operations. Never retry 4xx validation or auth failures.
- Jitter scheduled jobs too (cron at :00 across all instances is a self-made DDoS); a fixed per-host offset keeps runs reproducible.
- Circuit breaker around a dependency that fails persistently: open after N failures in a window, half-open probes, fail fast meanwhile with a clear error or a safe fallback (never fake data).

## Idempotency
- Client generates an idempotency key per logical operation (UUIDv7/v4), sends it on every retry (`Idempotency-Key` header).
- Server stores `(key, actor, request hash) -> outcome` with a unique constraint; same key + same request returns the stored outcome; same key + different body returns 409/422.
- Natural keys beat stored keys: `UNIQUE(order_id)` on shipments makes "create shipment" idempotent for free.
- State-machine guards: `UPDATE orders SET status='shipped' WHERE id=$1 AND status='confirmed'` turns a duplicate into a no-op (check affected rows).
- Payment/courier webhooks arrive more than once and out of order: dedupe on the provider's event id, apply only forward transitions.

## Delivery semantics (no magic)
| Claim | Reality |
|---|---|
| at-most-once | ack before processing; crashes lose messages |
| at-least-once | ack after durable processing; duplicates guaranteed eventually |
| exactly-once | not end to end over a network; what you can build is effectively-once = at-least-once delivery + idempotent effects (dedupe table or natural keys) in the same transaction as the effect |
Broker "exactly-once" flags (e.g. Kafka transactions) cover only that broker's read-process-write loop, not your DB writes or HTTP calls.

## Outbox relay details
- Outbox row written in the business transaction; relay polls with `FOR UPDATE SKIP LOCKED` (or listens to logical replication/CDC) and publishes, then marks sent.
- Relay may publish twice (crash after publish, before mark): consumers dedupe on outbox id.
- Ordering: per aggregate key only; publish ordered by `(key, created_at)` and use partition/ordering keys in the broker. Global order is not available cheaply; do not depend on it.
- Retention: delete or archive sent rows on a schedule; index `WHERE sent_at IS NULL`.
- Same Postgres as the app = no broker needed for many products: consumers can read the outbox table directly as a job queue.

## Inbox / consumer pattern
```
BEGIN;
  INSERT INTO processed_messages(id) VALUES ($msg_id) ON CONFLICT DO NOTHING;  -- 0 rows -> already done
  -- apply effect only if the insert happened
COMMIT;  -- then ack the broker
```
Poison messages: after N attempts move to a dead-letter table/queue with the error; alert on dead-letter count and on queue age, not on individual failures.

## Sagas
- Use when one business operation spans modules/services/providers that cannot share a transaction.
- Orchestration (one coordinator owns state and steps) is easier to debug than choreography (services react to each other's events); prefer orchestration for 3+ steps.
- Each step: idempotent action + idempotent compensation + deadline. Compensations are business actions (refund, release stock, cancel shipment), not rollbacks; some steps are not compensable (SMS sent), so order them last.
- Persist saga state durably; a sweeper resumes or compensates stuck instances.

## Consistency models (pick per invariant)
| Model | Guarantee | Cost |
|---|---|---|
| Linearizable / strict serializable | single up-to-date copy, real-time order | needs coordination; unavailable under partition |
| Serializable | transactions behave as some serial order | coordination; Postgres `SERIALIZABLE` needs retry on 40001 |
| Snapshot isolation / repeatable read | consistent snapshot; write skew possible | Postgres `REPEATABLE READ` |
| Read committed | no dirty reads; lost updates possible without locks/version checks | Postgres default |
| Causal, read-your-writes, monotonic reads | session guarantees | available with sticky sessions/version tokens |
| Eventual | replicas converge "later" | always state the convergence mechanism and time |
- Lost update prevention: `SELECT ... FOR UPDATE`, optimistic version column (`WHERE version = $v`), or atomic `UPDATE stock SET qty = qty - $n WHERE qty >= $n`.
- Read replicas lag: after a write, read from the primary for that user (read-your-writes) for a short window.
- Jepsen's map: models that need coordination cannot stay available during partitions; do not promise both.

## Locks, leases, clocks
- Prefer DB constraints and row locks to distributed locks. Need a cross-process mutex? Postgres advisory locks (`pg_try_advisory_xact_lock`) before Redis-based locks.
- Any lease-based lock needs a fencing token (monotonic number checked by the resource), because a paused holder can wake after expiry and still write.
- Wall clocks drift and jump; never order events across machines by timestamp. Use DB sequences, per-key versions, or hybrid logical clocks if truly needed.
- Leader election: use the platform (DB lock, k8s lease); do not write your own.

## Failure tests to write
Dependency hangs; returns 500 then succeeds; connection reset after the request was sent; duplicate delivery; reordered delivery; consumer crash between effect and ack; broker restart; poison message; replica lag; clock jump. For each: assert no lost and no doubled business effect. Multi-node partitions cannot be reproduced in one sandbox: NOT_RUN(unavailable), say what stubs simulated.

## Sources
- AWS Builders' Library, Timeouts, retries and backoff with jitter: https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter
- AWS Architecture Blog, Exponential backoff and jitter: https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/
- Azure Architecture Center: Retry, Circuit Breaker, Saga patterns: https://learn.microsoft.com/en-us/azure/architecture/patterns/saga (CC-BY-4.0; ideas adapted)
- microservices.io, Transactional outbox and Idempotent consumer: https://microservices.io/patterns/data/transactional-outbox.html
- Jepsen, Consistency models: https://jepsen.io/consistency
- Kleppmann and Riccomini, Designing Data-Intensive Applications, 2nd ed. (O'Reilly, 2026): https://martin.kleppmann.com/2026/03/24/designing-data-intensive-applications-2e.html
- Stripe, Designing robust and predictable APIs with idempotency: https://stripe.com/blog/idempotency
