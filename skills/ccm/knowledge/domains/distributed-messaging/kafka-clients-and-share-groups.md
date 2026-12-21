# Kafka from the application side: clients, consumer groups, share groups

> Read when: choosing or migrating a Kafka client (KafkaJS, `@confluentinc/kafka-javascript`, `confluent-kafka`, `aiokafka`, Java), consumers that rebalance or double-process, offset commits, sizing partitions, using share groups ("queues for Kafka") as a work queue, resetting offsets, lag alerts. Broker upgrades, producer defaults and Kafka 4.x facts live in `../data-engineering/streaming-cdc.md`; generic consumer idempotency in `consumer-patterns.md`. Verified: 2026-12-19.

## 1. Client choice (verified 2026-12)
| Language | Default | Notes |
|---|---|---|
| Java/Kotlin | `org.apache.kafka:kafka-clients` matching your broker line (4.x) | Reference client; first to get new protocols; the only client with share groups so far |
| Node.js | `@confluentinc/kafka-javascript` 1.11.x (librdkafka) | KafkaJS-compatible API under `require('@confluentinc/kafka-javascript').KafkaJS` |
| Node.js legacy | `kafkajs` | No release since 2.2.4 (2023-02-27): plan the migration |
| Python | `confluent-kafka` 2.16.x (librdkafka) | `aiokafka` 0.15.x for pure asyncio stacks; check feature gaps before choosing |
| Go | `confluent-kafka-go` (librdkafka, cgo) or a pure-Go client | Pick one per org; mixed clients mean mixed defaults (next section) |

### KafkaJS -> `@confluentinc/kafka-javascript` traps
- KafkaJS settings move inside a `kafkaJS: { ... }` block; librdkafka keys (`partitioner`, SSL files, tuning) sit outside it.
- `acks`, `compression`, `timeout` are per producer, not per `send()`; default `acks` is -1 (all).
- `fromBeginning`, `autoCommit`, `autoCommitInterval` are per consumer, not per `subscribe()`/`run()`; `autoCommitThreshold` is gone.
- No custom partitioners or assignors; `eachBatch` batch size is not configurable; `heartbeat()` is unnecessary; `stop` is unsupported (disconnect).
- `rebalanceTimeout` defaults to 300000 ms and also sets the max poll interval.
- Errors: branch on `error.code`, not class names or `instanceof`.
- Transactions: `producer.transaction()`; `sendOffsets` takes the consumer object, not `consumerGroupId`.

### librdkafka defaults that differ from Java (CONFIGURATION.md, checked 2026-12-21)
| Key | librdkafka | Consequence |
|---|---|---|
| `enable.idempotence` | `false` (Java: `true` since 3.0) | retries after a timeout can duplicate and reorder within a partition: set `true` in every confluent-kafka (Python/Go/JS) producer; it forces `acks=all` and a safe in-flight limit |
| `partitioner` | `consistent_random` (CRC32) | see below |
| `auto.offset.reset` | `largest` (= latest) | same trap as Java |
| `acks` | `-1` (all) | fine; do not lower it to `1` "for speed" on business events |

### Partitioner mismatch (the silent ordering bug)
Java clients hash keys with murmur2; librdkafka-based clients default to `partitioner=consistent_random` (CRC32). Two services producing the same key with different client families write it to different partitions, and per-key ordering is gone without an error. When Java and librdkafka producers share a keyed topic, set `partitioner=murmur2_random` on the librdkafka side and test that one key lands on one partition from both.

## 2. Consumer group mechanics that cause duplicates
| Setting | Default | Trap |
|---|---|---|
| `max.poll.interval.ms` | 300000 (5 min) | A batch that takes longer gets the member kicked out; its partitions are reassigned and the batch is processed again |
| `session.timeout.ms` | 45000 | Long GC pauses or blocked event loops look like a dead member |
| `enable.auto.commit` | true | Commits on a timer regardless of whether async work finished (main module trap) |
| `auto.offset.reset` | `latest` | A new group skips the existing backlog; set `earliest` deliberately |

- New rebalance protocol (KIP-848): GA since 4.0, opt in with `group.protocol=consumer`; assignments are computed broker-side and incremental, so one member joining no longer stops every consumer. Kafka 4.3 logs a recommendation to move off `classic`, which will be deprecated later. Classic consumers: use the cooperative-sticky assignor and static membership (`group.instance.id`) to survive rolling restarts.
- Long handlers: cap `max.poll.records`, process asynchronously with `pause()`/`resume()` on the partitions while work runs, keep polling, commit only completed offsets.
- Parallelism inside a partition: shard in memory by key (one in-flight per key), commit the lowest fully completed offset. Never parallelise a partition by record without key sharding if order matters.

## 3. Committing offsets
- The committed offset is the next one to read: commit `last_processed + 1` when committing explicit maps (Java `commitSync(Map)`), or the client re-delivers the last record after a restart.
- At-least-once: process, then commit; make the effect idempotent (inbox table or version guard, `consumer-patterns.md`).
- Effectively exactly-once into a database: store `(topic, partition, offset)` in the same DB transaction as the effect; on assignment `seek()` to the stored offset +1 and ignore Kafka's committed offsets.
- Kafka-to-Kafka exactly-once: transactional producer with a stable `transactional.id` per instance, offsets sent in the transaction, downstream readers `isolation.level=read_committed`. Any HTTP call or DB write in the handler is outside the transaction.

## 4. Partition count
- Consumer parallelism per group is capped by partitions: `partitions >= max(consumers you will run at peak, peak throughput / throughput one consumer sustains)`.
- Adding partitions later remaps keys (`hash(key) % n` changes): per-key order breaks across the change and compacted topics split a key's history. Size keyed topics for the next 2 years up front; unkeyed topics can grow freely.
- Too many partitions cost broker memory, file handles and recovery time; do not create thousands "just in case" on a small cluster.
- Hot partitions come from skewed keys (one tenant, one popular product): watch per-partition lag and bytes-in, split the hot key (`tenant:shard`) when ordering allows.

## 5. Share groups: Kafka as a work queue
Share groups (KIP-932) let many consumers read the same partitions with per-record acknowledgement: early access in 4.0, available from 4.1, production-ready in 4.2, dead-letter queue in 4.4 (KIP-1191, after `share.version=2`).

| Use share groups when | Stay with consumer groups when |
|---|---|
| Independent jobs, more consumers than partitions, per-record retry | Per-key ordering matters |
| Slow, uneven job durations | Stream processing, aggregation, joins |
| You already run Kafka and want queue semantics without RabbitMQ/SQS | Non-Java consumers (share consumers are Java-only for now) |

Settings (per group, defaults from Confluent's share consumer docs):
| Setting | Default | Meaning |
|---|---|---|
| `share.acknowledgement.mode` | `implicit` | Records ack'd on next `poll()`/commit; use `explicit` to ACCEPT/RELEASE/REJECT each record |
| `share.record.lock.duration.ms` | 30000 | Acquisition lock; expiry redelivers the record to another consumer |
| `share.delivery.count.limit` | 5 (min 2) | Attempts before the record is archived (or dead-lettered with DLQ on) |
| `share.partition.max.record.locks` | 2000 | In-flight records per partition; at the limit fetches return nothing |
| `share.auto.offset.reset` | `latest` | A new share group ignores the backlog unless you set `earliest` or `by_duration:<d>` |

Rules for share consumers:
- Keep work under the lock duration or send `RENEW` (4.2+, enabled by `share.renew.acknowledge.enable`) for long jobs; otherwise a second consumer runs the same job.
- `REJECT` poison records explicitly instead of letting them burn all attempts; with the 4.4 DLQ, alert on DLQ topic growth.
- No ordering guarantee: members process records of one partition at the same time.
- Still at-least-once: lock expiry, crashes and rebalances redeliver; the handler stays idempotent.

## 6. Operating consumers
- Lag in time beats lag in messages: alert on "age of the oldest unprocessed record" per group (or lag divided by consume rate), because 10,000 messages is seconds on one topic and hours on another.
- Inspect: `kafka-consumer-groups.sh --bootstrap-server <b> --describe --group <g>` (per-partition current offset, log end, lag, owner).
- Replay or skip: stop every member of the group, then `kafka-consumer-groups.sh --group <g> --topic <t> --reset-offsets --to-datetime 2026-12-18T00:00:00.000 --dry-run`, review, re-run with `--execute`. Offsets cannot be reset while members are active.
- All CLI tools accept `--bootstrap-server` and `--command-config` since 4.2 (KIP-1147): pass SASL/TLS settings via a properties file, not shell history.

## 7. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Same records processed twice after deploys | Rebalance on restart (classic, no static membership) | Commit after processing? | Handler longer than `max.poll.interval.ms` |
| One key's events out of order | Two producer client families, different partitioners | Partitions added recently | Parallel processing without key sharding |
| New consumer group saw nothing | `auto.offset.reset=latest` / `share.auto.offset.reset=latest` | Wrong topic or ACL | Group id reused with old offsets |
| Lag grows on one partition only | Hot key | Slow record (poison) blocking the partition | That member's host |
| Share consumer jobs run twice | Lock duration shorter than job | No `RENEW` | Crash before ack |
| Migration to confluent JS broke ordering | `partitioner` default changed | Settings left inside/outside `kafkaJS` wrongly | `eachBatch` assumptions |

## Sources
- Apache Kafka 4.0.0 release (KIP-848 GA, share groups early access, Java 11/17): https://kafka.apache.org/blog/2025/03/18/apache-kafka-4.0.0-release-announcement/
- Apache Kafka 4.2.0 release (share groups production-ready, RENEW, KIP-1147): https://kafka.apache.org/blog/2026/02/17/apache-kafka-4.2.0-release-announcement/
- Apache Kafka 4.3.0 release (KIP-1274 classic protocol recommendation): https://kafka.apache.org/blog/2026/05/22/apache-kafka-4.3.0-release-announcement/
- Apache Kafka 4.4.0 release (share group DLQ, KIP-1191): https://kafka.apache.org/blog/2026/10/22/apache-kafka-4.4.0-release-announcement/
- Confluent share consumers (settings and defaults): https://docs.confluent.io/platform/current/clients/share-consumers.md
- Confluent JavaScript client migration guide: https://docs.confluent.io/kafka-clients/javascript/current/migration.md
- librdkafka configuration (defaults: partitioner, enable.idempotence, max.poll.interval.ms 300000, session.timeout.ms 45000): https://raw.githubusercontent.com/confluentinc/librdkafka/master/CONFIGURATION.md
