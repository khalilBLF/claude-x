# Broker semantics: the settings that decide correctness

> Read when: configuring or debugging RabbitMQ, NATS JetStream, Redis Streams or SQS consumers and producers; migrating RabbitMQ 3.x mirrored queues; choosing a broker; or checking what a broker really guarantees. Kafka producer/consumer details are in `../data-engineering/streaming-cdc.md`. Verified: 2026-12-19.

## 1. Choosing
| Need | Pick | Avoid |
|---|---|---|
| Background jobs, per-message ack, retries, DLQ, no replay | SQS, RabbitMQ quorum queue, BullMQ | Kafka (offsets are per partition, not per message, unless share groups) |
| Many independent consumers of the same events, replay from days ago | Kafka, NATS JetStream, RabbitMQ streams | plain queues (a message goes to one consumer) |
| Low-latency request/reply between services | NATS core request/reply | a durable queue per request |
| Small volume, already run Redis, OK with memory-bound retention | Redis Streams | Redis lists (`LPUSH/BRPOP`: no ack, a crash loses the job) |
| Strict per-entity order with parallelism across entities | Kafka key, SQS FIFO `MessageGroupId`, NATS subject per entity | a single global queue |
| Serverless consumers | SQS + Lambda, Cloudflare Queues | long-lived TCP consumers on functions |

## 2. RabbitMQ 4.x (docs at 4.4, verified 2026-12)
- **Classic mirrored queues were removed in 4.0.** Use quorum queues (Raft-replicated), the documented default for replicated, highly available queues. Migrating from 3.x: remove `ha-*` policy keys and `queue-mode`/lazy, switch global QoS to per-consumer prefetch, keep exclusive/transient queues classic, and replace `overflow=reject-publish-dlx` with `reject-publish`.
- **Quorum queues do not support**: exclusive queues, non-durable queues, global QoS. Since 4.3 they always support priorities (strict, 32 levels 0-31).
- **Delivery limit**: default 20 since 4.0; `x-delivery-count` header tracks failed deliveries; over the limit the message is dropped, or dead-lettered if a DLX is set. Since 4.3 only genuine failures count (an explicit `nack`/`modify` with `delivery_failed=false` does not). Setting `-1` disables it: don't.
- **Poison loops**: consumers that `basic.nack(requeue=true)` expecting the limit to save them should use `basic.reject` instead, or messages can come back indefinitely. On classic queues there is no delivery limit at all: count attempts yourself (header) and dead-letter.
- **At-least-once dead-lettering**: default dead-lettering is at-most-once (can lose during failover). For at-least-once set `dead-letter-strategy=at-least-once` **and** `overflow=reject-publish` and a DLX; it costs memory/CPU; `drop-head` overflow silently falls back to at-most-once.
- **Consumer timeout** (4.3+): unacked messages held longer than the timeout return to the queue (AMQP 0.9.1 consumers get cancelled or their channel closed); off by default globally, settable per consumer/queue/policy. It does not increment `delivery-count`.
- **Publisher side**: enable publisher confirms and wait for them (batching confirms) before marking an outbox row published; set `persistent`/delivery mode 2; handle `basic.return` for unroutable messages with `mandatory`.
- **Prefetch**: per-consumer `basic.qos(n)`; start around 10-50 for I/O-bound handlers and measure; prefetch 0 = unlimited = memory blow-up.
- **Streams** (`x-queue-type: stream`) give Kafka-like append-only replay with offsets; use them for fan-out with history, not for job queues.

## 3. NATS JetStream (verified 2026-12)
| Setting | Default | Note |
|---|---|---|
| `ack_wait` | 30 s | timer starts at delivery; no ack in time -> redelivery |
| `max_deliver` | -1 (unlimited) | set it; otherwise a poison message is redelivered forever |
| `max_ack_pending` | 1000 | in-flight cap per consumer = your backpressure knob |
| `backoff` | none | list of delays per redelivery attempt; only shapes redeliveries triggered by `ack_wait` expiry, not a bare `nak`; last entry reused if shorter than `max_deliver` |
| pull `expires` | client default about 30 s | `expires: 0` never times out: avoid |
| Dead letter | none built in | after `max_deliver` the message stays in the stream, leaves the consumer's pending list, and the server publishes `$JS.EVENT.ADVISORY.CONSUMER.MAX_DELIVERIES.<stream>.<consumer>`: subscribe to it and copy the message (by stream sequence) to a DLQ stream |

Acks: `ack` (done), `nak` (redeliver now or after a delay), `term` (never redeliver: poison), `in-progress` (reset `ack_wait` for long work). Use durable pull consumers with explicit ack for work; "most services use consume" (pull-driven).

Publishing: set `Nats-Msg-Id` to your message id and the stream drops duplicates within its duplicate window; set the window at least as long as your producer retry horizon (it is a stream setting, capped by the server's `duplicate_window` limit). `Nats-Expected-Last-Subject-Sequence` gives optimistic concurrency per subject (event-sourced aggregates: subject per aggregate, publish only if nobody appended since you read).

Retention: `limits` (age/size/count), `interest` (kept while consumers have not acked), `workqueue` (removed on ack, one consumer per subject): pick per use, and always set `max_age` or `max_bytes`.

## 4. Redis Streams (verified 2026-12)
| Command | Since | Use |
|---|---|---|
| `XADD key MAXLEN ~ N * f v` | 5.0 | append; `~` approximate trimming is cheap but can leave more than N |
| `XREADGROUP GROUP g c COUNT n BLOCK ms STREAMS key >` | 5.0 | `>` = never-delivered entries; an explicit id like `0` = this consumer's own pending history (read it first on restart) |
| `XACK` | 5.0 | removes from the pending entries list (PEL); without it the PEL grows forever |
| `XPENDING key g - + n` | 5.0 | extended form shows idle time and `times_delivered` (your delivery counter) |
| `XAUTOCLAIM key g c min-idle 0-0 COUNT n` | 6.2 | reclaim entries a dead consumer held; loop on the returned cursor until `0-0` |
| `XACKDEL`, `XDELEX`; `KEEPREF`/`DELREF`/`ACKED` policies on `XADD`/`XTRIM` | 8.2 | control how deletion and trimming interact with several consumer groups |
| Idempotent `XADD` (IDMP, `XCFGSET`) | 8.6 | producer-side dedupe for at-least-once producers; `XINFO STREAM` shows duplicates counted |
| `XNACK` | 8.8 | release claimed entries back to the PEL for redelivery without acking |

Design: one sweeper per group runs `XAUTOCLAIM` with a min-idle above handler p99; entries with `times_delivered` over N go to a `stream:dlq` and get `XACK`ed. Durability depends on Redis persistence (AOF/fsync policy, replication is async): a failover can lose acknowledged writes, so do not make Redis Streams the only record of money or orders. Check the Redis version before using 8.x commands; managed Redis services lag.

## 5. Amazon SQS (verified 2026-12)
| Fact | Value |
|---|---|
| Message size | 1 byte to 1 MiB (1,048,576 bytes); larger via the Extended Client Library (S3 pointer, synchronous clients only) |
| Retention | default 4 days, 60 s to 14 days |
| Visibility timeout | default 30 s, 0 s to 12 h |
| Delay | 0 to 15 min |
| Batch | up to 10 messages per send/delete/receive batch |
| FIFO dedupe | 5-minute deduplication interval; `MessageDeduplicationId` or content-based (SHA-256 of the body, attributes ignored) |
| FIFO order | per `MessageGroupId`; one in-flight batch per group at a time, so a hot group serialises |

With Lambda event source mappings:
- Queue visibility timeout at least 6x the function timeout (plus `MaximumBatchingWindowInSeconds` if used); Lambda refuses a function timeout longer than the visibility timeout.
- `maxReceiveCount` on the source queue's redrive policy at least 5; the DLQ is configured on the SQS queue.
- `ReportBatchItemFailures`: return `{ batchItemFailures: [{ itemIdentifier: messageId }] }`; empty list = all succeeded; a throw, timeout, invalid JSON or unknown id = whole batch fails. With partial responses Lambda does not apply backoff when you return failures (it does when you throw).
- FIFO + Lambda: stop at the first failure and return it and every later message, or you break order.
- Batch window 0-300 s; maximum concurrency per event source caps fan-out into a fragile database.
- Use long polling (`WaitTimeSeconds`) for your own pollers to avoid paying for empty receives.

## 6. Kafka (pointers)
Client choice, partitioners, rebalances, commits and share-group settings: `kafka-clients-and-share-groups.md`. Producer idempotence, `acks=all`, keys and partitions, commit-after-write consumers, KIP-848 rebalance protocol, share groups (queue semantics, 4.2+) and their DLQ (4.4): `../data-engineering/streaming-cdc.md`. Two traps worth repeating here: (1) auto-commit commits offsets on a timer regardless of whether your async handler finished, so a crash loses in-flight work; (2) transactions make Kafka-to-Kafka read-process-write atomic, but a DB write or HTTP call inside the handler is outside that guarantee.

## Sources
- https://www.rabbitmq.com/docs/quorum-queues
- https://www.rabbitmq.com/docs/migrate-mcq-to-qq
- https://docs.nats.io/learn/jetstream/acknowledgment
- https://docs.nats.io/nats-concepts/jetstream/consumers
- https://docs.nats.io/reference/jetstream/api/headers.md
- https://docs.nats.io/reference/config/jetstream/limits/duplicate_window.md
- https://redis.io/docs/latest/develop/data-types/streams/
- https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/quotas-messages.html
- https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/FIFO-queues-exactly-once-processing.html
- https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-errorhandling.html
- https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-configure.html
