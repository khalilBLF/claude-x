# Distributed messaging

> Load when: services talk through a broker or queue: Kafka/Redpanda, RabbitMQ (`amqplib`, `pika`, `aio-pika`, MassTransit, Spring AMQP), NATS JetStream (`nats`, `@nats-io/jetstream`), Redis Streams (`XADD`, `XREADGROUP`), Amazon SQS/SNS/EventBridge, BullMQ/Celery as queues, Cloudflare Queues; outbox/inbox tables, sagas, dead-letter queues, retries, ordering, partition keys, consumer lag, poison messages, event schemas. Skip when: CDC/analytics pipelines and Flink (`../data-engineering/streaming-cdc.md`), browser realtime (`../realtime-networking/MODULE.md`), sending email/push (`../messaging-notifications/MODULE.md`). Pairs with: `../architecture/distributed-systems.md` (theory: timeouts, consistency, sagas), `../backend/MODULE.md`, `../databases/MODULE.md`, `../observability-sre/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Broker and client versions: lockfile, `docker-compose*.yml`, Helm values. RabbitMQ 4.x? Kafka 4.x (KRaft)? NATS server with JetStream? Redis 8.x? SQS standard or FIFO?
2. Every publish site: is it in the same DB transaction as the state change (dual write) or via an outbox? `grep -rnE "publish\(|producer\.send|sendMessage|basic_publish|xadd|js\.publish" src`.
3. Every consumer: ack mode (auto vs manual), when it acks (before or after the side effect), concurrency/prefetch, retry and DLQ path, what makes it idempotent.
4. Message envelope: id, type, version, occurred_at, correlation/causation ids, partition/ordering key. Missing id = no dedupe possible.
5. Queue/stream config as code: retention, max length, DLX/redrive, visibility timeout vs handler timeout, `max_deliver`, delivery limit.
6. Ordering assumptions: does any consumer assume global order, or order across keys or topics?
7. Observability: lag in seconds, DLQ depth, redelivery rate, age of oldest message; alerts exist?
8. Replay story: can you re-drive a DLQ or rewind a consumer without double side effects?

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Work queue (jobs, commands) | SQS standard, RabbitMQ quorum queue, or BullMQ on Redis | Kafka only if you also need replay/fan-out |
| Event log (many consumers, replay) | Kafka (`../data-engineering/streaming-cdc.md`) or NATS JetStream | Redis Streams for small, single-region, memory-bounded streams |
| Delivery guarantee | At-least-once + idempotent consumer | "exactly once" only inside one Kafka cluster with transactions |
| Publish path | Transactional outbox + relay (poller or CDC) | direct publish when no DB state changes with it |
| Consume path | Inbox/processed-ids table in the same transaction as the effect | natural idempotency (upsert with version guard) |
| RabbitMQ queue type | Quorum queues + publisher confirms + manual ack, per-consumer prefetch | classic for transient, exclusive, reply queues; streams for replay |
| NATS consumer | Durable pull consumer, explicit ack, `max_deliver` set, `ack_wait` > p99 work time | ordered ephemeral consumer for read-only replay |
| SQS + Lambda | Partial batch response (`ReportBatchItemFailures`), visibility timeout at least 6x function timeout, `maxReceiveCount` at least 5 | FIFO when per-group order is a requirement |
| Ordering | Per entity key (partition key, `MessageGroupId`, subject per entity) + version check | single partition only for tiny volumes |
| Retries | Bounded, exponential backoff with jitter, then DLQ with the error attached | never infinite requeue |
| Schemas | Versioned envelope + registry or contract tests; additive changes only | breaking change = new type/topic version |
| Kafka clients | Java `kafka-clients`; Node `@confluentinc/kafka-javascript` 1.11 (KafkaJS frozen at 2.2.4, 2023); Python `confluent-kafka` 2.16 (verified 2026-12) | `aiokafka` for pure asyncio |
| Work queue on existing Kafka | Share groups (production-ready 4.2, DLQ 4.4), Java consumers | Per-key order needed: consumer groups |

## Rules
1. Assume every message can arrive twice, late, and out of order, because every broker here is at-least-once under failure (redelivery after crash, ack timeout, rebalance, producer retry).
2. Never publish and write the DB as two independent steps; use an outbox written in the same transaction, because one of the two will fail alone.
3. Ack only after the side effect is durably committed, because acking first loses the message on a crash.
4. Make the consumer idempotent with a stored message id (unique constraint) in the same transaction as the effect, or with a version-guarded upsert, because broker dedupe windows are short and partial.
5. Bound redelivery (`max_deliver`, delivery limit, `maxReceiveCount`, attempt counter) and route failures to a DLQ with error, attempts and original metadata, because a poison message otherwise blocks or burns the queue.
6. Keep the handler's worst case below the redelivery timer (visibility timeout, `ack_wait`, `max.poll.interval.ms`, consumer timeout), or extend it while working, because otherwise a second consumer starts the same job.
7. Choose the ordering key deliberately (aggregate id) and never assume order across keys, partitions, queues or retries; reject stale versions in the consumer.
8. Apply backpressure with prefetch/`max_ack_pending`/max concurrency sized to the downstream's capacity, because unlimited in-flight messages turn a slow database into an outage.
9. Bound every queue and stream (retention, `MAXLEN`/`MINID`, max length with overflow policy, DLQ alarm), because an unbounded backlog becomes a disk or memory incident.
10. Version events: additive changes only, consumers ignore unknown fields, a new type or topic version for breaking changes, because producers and consumers deploy at different times.
11. Put ids and small facts in messages, not whole large documents or secrets; fetch by id when the data is big or sensitive (SQS max message size is 1 MiB).
12. Carry `trace_id`/correlation id in headers and log message id + attempt on every handle, because "where did this message go" is the first incident question.
13. Treat "exactly once" claims as scoped: Kafka transactions cover Kafka-to-Kafka; FIFO dedupe covers a 5-minute send window; effects outside the broker still need idempotency.
14. Test redelivery, duplicate, reorder and poison cases in CI against a real broker container, because mocks always deliver once and in order.

**Expert moves.**
- Pick the delivery contract first (work queue vs replayable log vs pub/sub), then the broker; most "Kafka problems" are work-queue needs on a log.
- Alert on lag in seconds (age of oldest unprocessed message) and DLQ growth, never on message counts alone.
- Set redelivery timers from measured handler p99 x 2-3 (visibility timeout, `ack_wait`, lock duration, `max.poll.interval.ms`), and heartbeat or `RENEW` long work.
- One partitioner per keyed Kafka topic: Java murmur2 vs librdkafka `consistent_random` silently splits a key across partitions; librdkafka producers also default to `enable.idempotence=false`: turn it on.
- Size keyed partitions up front: adding partitions remaps keys and breaks per-key order.
- Separate retry tiers (immediate, delayed, DLQ) with attempt counts in headers; re-drive DLQs with a tool, not by hand.
- Prove "exactly once" by killing the consumer between effect and ack in a test; if the effect happens twice, it is at-least-once.
- Keep the outbox relay ordered per aggregate (partition the relay or single writer per key), not merely `SKIP LOCKED`.

## Patterns
**Outbox write and relay (Postgres).**
```sql
-- in the business transaction
INSERT INTO outbox (id, aggregate_type, aggregate_id, type, payload) VALUES (gen_random_uuid(), 'order', $1, 'order.paid.v1', $2);
-- relay (several workers safe): claim a batch, publish with confirms, then mark
WITH b AS (SELECT id FROM outbox WHERE published_at IS NULL ORDER BY created_at
           LIMIT 100 FOR UPDATE SKIP LOCKED)
UPDATE outbox o SET published_at = now() FROM b WHERE o.id = b.id RETURNING o.*;   -- publish inside this tx, commit after confirms
```
Per-key order across relay workers needs the relay to partition by `aggregate_id` (or a single relay); `SKIP LOCKED` alone can reorder two events of one order.

**Idempotent consumer (inbox).**
```sql
BEGIN;
INSERT INTO inbox (consumer, message_id) VALUES ('billing', $1) ON CONFLICT DO NOTHING;  -- 0 rows -> duplicate: COMMIT, ack, stop
UPDATE accounts SET balance = balance + $2 WHERE id = $3;
COMMIT;  -- then ack the broker
```

**RabbitMQ consumer (amqplib).**
```ts
await ch.assertQueue('billing', { durable: true, arguments: { 'x-queue-type': 'quorum', 'x-dead-letter-exchange': 'dlx' } });
await ch.prefetch(20);
await ch.consume('billing', async (m) => {
  if (!m) return;
  try { await handle(JSON.parse(m.content.toString())); ch.ack(m); }
  catch (e) { log.error({ id: m.properties.messageId, err: e }); ch.reject(m, false); } // to the DLX; delayed retry via TTL queue, cap on x-death
}, { noAck: false });
```

**SQS + Lambda partial batch (TypeScript).**
```ts
export const handler: SQSHandler = async (event) => {
  const batchItemFailures: { itemIdentifier: string }[] = [];
  for (const r of event.Records) {
    try { await process(JSON.parse(r.body)); } catch { batchItemFailures.push({ itemIdentifier: r.messageId }); }
  }
  return { batchItemFailures };   // FIFO: stop at the first failure and return it plus all unprocessed
};
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Order paid in DB, no `order.paid` event | Dual write, publish failed after commit | Outbox + relay |
| Event published, DB rolled back | Publish inside transaction before commit | Outbox; publish after commit only via relay |
| Same job runs twice concurrently | Visibility timeout/`ack_wait` shorter than the job | Raise it (SQS+Lambda: 6x timeout), heartbeat/extend, idempotency |
| Queue pinned at 100% CPU, same message forever | `nack(requeue=true)` loop: on RabbitMQ 4.3+ nack no longer counts toward the quorum delivery-limit | `basic.reject` or reject to DLX with an `x-death` cap; classic queues: own attempt header |
| Messages vanish on consumer crash | Auto-ack (`noAck: true`, `auto_ack=True`) | Manual ack after commit |
| Whole SQS batch reprocessed | Handler throws on one record | `ReportBatchItemFailures` and return failed ids |
| Updates applied out of order | Different keys/partitions, retries reorder | Key by aggregate id; version guard in consumer |
| Redis memory grows without bound | `XADD` without `MAXLEN`/`MINID`; never `XACK` | Trim; ack; reclaim pending with `XAUTOCLAIM` |
| Redis consumer group stuck, pending grows | Crashed consumer's PEL never reclaimed | `XAUTOCLAIM` sweeper with min idle time; dead-letter after N deliveries |
| NATS message redelivered forever | `max_deliver` default -1 (unlimited) | Set `max_deliver` + `backoff`; handle the max-deliveries advisory as DLQ |
| Consumer lag climbs after deploy | Slower handler, prefetch too high, rebalance storms | Profile handler; lower prefetch; Kafka `group.protocol=consumer` |
| New consumer crashes on old events | Breaking schema change | Additive changes; upcaster; topic `v2` |
| Duplicate side effects despite FIFO | Retry after the 5-minute dedupe window, or effect outside SQS | Consumer-side idempotency |

## Security
Baseline in `../security/MODULE.md`. Broker-specific:
- Authenticate every client (SASL/SCRAM or mTLS for Kafka, per-app users and vhosts in RabbitMQ, NATS accounts/NKeys, Redis ACL users, IAM least privilege per queue); no shared admin credentials in apps.
- Authorise per topic/subject/queue: producers cannot consume and vice versa; separate accounts per environment.
- TLS in transit; brokers not on public addresses; management UIs behind SSO/VPN.
- Messages are input: validate schema and authorisation inside the consumer; never deserialize native objects (Java serialization, pickle) from a queue.
- Keep PII and secrets out of payloads and DLQs, or encrypt fields; DLQs are read by humans during incidents.

## Performance
- Batch publish and ack (Kafka `linger.ms`, SQS `SendMessageBatch`/`DeleteMessageBatch` up to 10, RabbitMQ multiple ack); long polling for SQS.
- Size consumer concurrency to the slowest dependency; measure handler p99, not broker throughput.
- Partition count caps Kafka consumer parallelism per group; key skew makes one partition the bottleneck: watch per-partition lag.
- Prefer small messages; compress large ones (zstd/lz4 on Kafka) or store payload in object storage and send a pointer.
- Load test with `node "${CLAUDE_SKILL_DIR}/kit/load.mjs"` against the publish endpoint while watching lag and DLQ.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Broker up locally | `docker run -d -p 5672:5672 rabbitmq:4-management` / `nats-server -js` / `redis-server` / LocalStack SQS | needs Docker, else `NOT_RUN(unavailable)` |
| Duplicate | deliver the same message twice (and concurrently) -> one effect | PASS/FAIL |
| Crash before ack | kill consumer after effect, before ack -> redelivered, no second effect | PASS/FAIL |
| Poison | message that always throws -> DLQ after N attempts, queue keeps flowing | PASS/FAIL |
| Reorder | v2 then v1 of one entity -> state stays v2 | PASS/FAIL |
| Outbox | DB commit with broker down -> event published after broker returns | PASS/FAIL |
| Lag/DLQ alerts | config grep for alarms on age-of-oldest and DLQ depth | present/missing |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain distributed-messaging` | leads to review |
| Gate | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` | PASS/FAIL |
Say which checks ran against a real broker and which used mocks; a mock-only run is not PASS for delivery semantics.

## Review checklist
- [ ] No dual writes: outbox or a single atomic step.
- [ ] Manual ack after commit; idempotent consumer with stored ids or version guards.
- [ ] Bounded retries with backoff; DLQ with error metadata and a re-drive procedure.
- [ ] Redelivery timers above handler p99; long jobs heartbeat or extend.
- [ ] Ordering key chosen; consumers reject stale versions.
- [ ] Prefetch/concurrency sized; queues and streams bounded; lag and DLQ alarms.
- [ ] Versioned envelope with id, type, version, timestamps, trace ids.
- [ ] Per-app credentials and ACLs; TLS; no PII/secrets in payloads.
- [ ] Integration tests with a real broker for duplicate, crash, poison, reorder.

## Go deeper
- `broker-semantics.md`: open for per-broker facts and settings: RabbitMQ 4.x quorum queues, NATS JetStream acks and limits, Redis Streams PEL and 8.x commands, SQS/FIFO/Lambda numbers, Kafka pointers.
- `consumer-patterns.md`: open for inbox/outbox variants, retry tiers and DLQ re-drive, sagas with timeouts, backpressure sizing, schema evolution, "exactly once" claims audit.
- `kafka-clients-and-share-groups.md`: open for Kafka client choice and KafkaJS migration, partitioner mismatch, rebalance and commit traps, partition sizing, share groups (queues) settings, offset resets and lag ops. Broker upgrades: `../data-engineering/streaming-cdc.md`.

## Sources
- https://www.rabbitmq.com/docs/quorum-queues
- https://www.rabbitmq.com/docs/migrate-mcq-to-qq
- https://docs.nats.io/learn/jetstream/acknowledgment
- https://docs.nats.io/reference/jetstream/api/headers.md
- https://redis.io/docs/latest/develop/data-types/streams/
- https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/quotas-messages.html
- https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/FIFO-queues-exactly-once-processing.html
- https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-errorhandling.html
- https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-configure.html
- https://docs.confluent.io/platform/current/clients/share-consumers.md
- https://docs.confluent.io/kafka-clients/javascript/current/migration.md
