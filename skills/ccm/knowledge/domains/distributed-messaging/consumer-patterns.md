# Consumer patterns: retries, DLQ, sagas, backpressure, schemas

> Read when: designing a consumer that must not double-apply or lose work, adding retry tiers or a dead-letter re-drive, writing a saga, sizing concurrency, evolving event schemas, or auditing an "exactly once" claim. Basic outbox/inbox SQL and theory are in `../architecture/distributed-systems.md`; this file is the implementation layer. Verified: 2026-12-19.

## 1. Consumer skeleton (every broker)
```text
receive(msg)
  ctx = trace_from(msg.headers); log(msg.id, msg.type, attempt)
  if not schema_ok(msg): dead_letter(msg, "schema") ; ack ; return          # never retry a message that can never parse
  BEGIN
    if not inbox_insert(consumer, msg.id): COMMIT ; ack ; return            # duplicate
    if stale(msg.entity_version): COMMIT ; ack ; return                     # reordered/old
    apply_effect(msg)                                                       # DB writes only
    outbox_insert(follow_up_events)                                         # never publish directly here
  COMMIT
  ack(msg)
on transient error: retry with backoff (broker-native delay), attempt += 1
on permanent error or attempt > N: dead_letter(msg, error, attempt) ; ack
```
- Classify errors: **permanent** (validation, 4xx from a dependency, missing entity that will never exist) goes straight to DLQ; **transient** (timeouts, 5xx, 429, deadlocks, serialization failure 40001) retries.
- External HTTP side effects (charge, email) cannot join your DB transaction: send them with an idempotency key derived from `msg.id` and record the result, or emit an outbox command to a dedicated sender.
- Never call `sleep()` inside the handler to back off: it holds the delivery slot and the redelivery timer keeps running. Use the broker's delay.

## 2. Broker-native delayed retry
| Broker | Mechanism |
|---|---|
| SQS | `ChangeMessageVisibility` on the received message to the backoff delay, then don't delete it; `ApproximateReceiveCount` attribute is the attempt counter; redrive policy sends it to the DLQ after `maxReceiveCount` |
| NATS JetStream | `nak` with a delay, or consumer `backoff` list for `ack_wait` expiries; `max_deliver` bounds it; `term` for poison |
| RabbitMQ | quorum queue delivery-limit + DLX for the final stop; for delays, a retry exchange with per-tier queues using message TTL whose DLX routes back to the work queue (e.g. 10 s, 1 min, 10 min tiers), or the delayed-message plugin if installed |
| Redis Streams | leave unacked; sweeper `XAUTOCLAIM`s after min-idle; `times_delivered` from `XPENDING` decides DLQ |
| Kafka | retry topics per tier (`orders.retry.1m`, `orders.retry.10m`) consumed by a delaying consumer, then `orders.dlt`; or share groups with their DLQ (4.4) |
| BullMQ | `attempts` + `backoff: { type: 'exponential', delay }`; failed set is the DLQ |

Retry topic caveat (Kafka): moving a message to a retry topic gives up its order relative to later messages with the same key. If per-key order matters, either block the partition (pause) or park all later messages of that key until the failed one resolves.

## 3. Dead-letter queues that people can operate
- Store with the message: original topic/queue, key, headers, payload, error class and message, stack hash, attempt count, first and last failure time, consumer name and version.
- Alert on DLQ depth > 0 for money/order flows, on growth rate elsewhere; never on each failure.
- Re-drive is a procedure, not a script someone writes during the incident: filter by error class, fix the bug first, re-drive in small batches with rate limits, verify idempotency first (re-driven messages are duplicates of attempts that may have half-succeeded). SQS has a built-in DLQ redrive to the source queue; RabbitMQ shovels can move messages back; for others write a tested `redrive` command.
- Expire or archive DLQ contents on a schedule; they contain user data.

## 4. Ordering in practice
- Ordering key = the aggregate whose invariants matter (order id, account id). Never the tenant id if one tenant is huge: a hot key serialises the whole tenant.
- Parallelism inside one consumer while keeping per-key order: hash the key to N in-process lanes, each lane processes sequentially. Kafka consumers that hand records to a thread pool without lanes reorder silently.
- Versions beat order: carry `entity_version` (monotonic per aggregate) and apply only if `incoming > stored`; then reordering becomes harmless for state updates. For deltas (balance += x) you need either strict order per key or event ids applied exactly once via the inbox.
- Cross-aggregate workflows never rely on order between keys: model them as a saga with explicit state.

## 5. Sagas implementation
```sql
CREATE TABLE saga (id uuid PRIMARY KEY, kind text, state text NOT NULL, step int NOT NULL,
                   data jsonb NOT NULL, deadline timestamptz, version int NOT NULL DEFAULT 0, updated_at timestamptz);
-- each step: guarded transition + outbox command, in one transaction
UPDATE saga SET state='awaiting_payment', step=2, version=version+1, deadline=now()+interval '15 minutes'
WHERE id=$1 AND state='stock_reserved' AND version=$2;
```
- The orchestrator reacts to replies (events) and to **timeouts**: a sweeper picks `deadline < now()` rows and either retries the step or starts compensation. Without the timeout path, a lost reply leaves the saga stuck forever.
- Commands carry `saga_id` + `step` as idempotency key; participants dedupe on it.
- Compensations run in reverse step order and must tolerate "the forward step never happened" (compensate idempotently, treat not-found as done).
- Put non-compensable steps (emails, shipments handed to a courier) last; put pivot steps (payment capture) just before them.
- Durable-execution engines (Temporal, Restate, AWS Step Functions, Cloudflare Workflows, Vercel Workflows) implement this state machine for you; prefer one when you have many long-running workflows, and still make activities idempotent.

## 6. Backpressure and sizing
- Little's law: in-flight = throughput x latency. 200 msg/s at 50 ms per message needs about 10 concurrent handlers; set prefetch/`max_ack_pending`/max concurrency near that, not 1000.
- Size against the bottleneck: if the DB allows 20 connections for this service, consumer concurrency above about 20 only adds waiting and timeouts, which then trigger redeliveries (duplicate storm).
- When the downstream slows: lower concurrency (adaptive limiter), let the queue absorb the backlog, alert on age of oldest message. Do not "fix" lag by raising redelivery timeouts alone.
- Producers need limits too: bounded in-memory buffers with blocking or rejection; a fire-and-forget producer that buffers unboundedly dies with OOM during a broker outage.
- Autoscale consumers on queue age/lag, with a ceiling that respects the downstream.

## 7. Schema evolution
- Envelope (CloudEvents-style or your own): `id`, `type` (`order.paid`), `schema_version` or versioned type (`order.paid.v2`), `source`, `occurred_at` (UTC), `subject`/entity id, `entity_version`, `trace_id`, `data`.
- Tolerant reader: consumers ignore unknown fields and default missing optional ones; never fail on an extra field.
- Allowed without coordination: add optional field with a default. Needs a new version: rename, type change, required field removal, semantic change of an existing field.
- Rollout of a breaking change: consumers that understand v1 and v2 deploy first, then producers emit v2 (or both), then v1 retires after retention passes. An upcaster at the consumer edge converts v1 to v2 so business code sees one shape.
- Contract tests (schema registry compatibility check, or consumer-driven contracts) in CI of both producer and consumer.
- Replays read old events: keep upcasters as long as the oldest retained event.

## 8. Auditing an "exactly once" claim
Ask, in order:
1. Where can duplicates enter? Producer retry, relay crash after publish, consumer crash after effect before ack, rebalance, DLQ re-drive, manual replay.
2. Which of those does the broker feature cover? (Kafka idempotent producer: its own retries; Kafka transactions: Kafka-to-Kafka; SQS FIFO: sends within 5 minutes; NATS `Nats-Msg-Id`: within the stream duplicate window; Redis 8.6 IDMP: producer side.)
3. For every effect outside the broker (DB rows, HTTP calls, emails), what dedupes it? If the answer is "nothing", the system is at-least-once with visible duplicates.
4. Is the dedupe record written atomically with the effect? A dedupe check before and a write after is a race.
5. How long are dedupe records kept, versus the longest possible redelivery (retention + DLQ re-drive window)?

## 9. Observability per consumer
Metrics: received, succeeded, retried, dead-lettered (by error class), handler latency p50/p99, lag in seconds / age of oldest, in-flight. Logs: message id, type, key, attempt, outcome, duration. Traces: continue the producer's trace from headers (W3C `traceparent`) so one request shows its async tail.

## 10. Testing against real brokers
- Testcontainers (or Docker Compose in CI) for RabbitMQ, NATS, Redis, Kafka/Redpanda; LocalStack or ElasticMQ for SQS.
- Cases per consumer: duplicate delivery, concurrent duplicate, crash between effect and ack (kill the process), poison message, out-of-order versions, broker restart mid-flow, slow downstream (backpressure holds, no duplicate storm).
- Assert effects in the database, not log lines.

## Sources
- https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-errorhandling.html
- https://docs.nats.io/learn/jetstream/acknowledgment
- https://www.rabbitmq.com/docs/quorum-queues
- https://redis.io/docs/latest/develop/data-types/streams/
