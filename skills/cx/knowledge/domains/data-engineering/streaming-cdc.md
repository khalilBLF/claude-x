# Streaming and change data capture

> Read when: producing or consuming Kafka/Redpanda/Kinesis topics, setting up Debezium or another CDC tool on Postgres, building an outbox, writing Flink jobs, or debugging duplicates, lag, rebalances and replication-slot disk growth. Verified: 2026-12-18.

## Do you need a stream?
- Yes: sub-minute freshness that someone acts on, fan-out of the same change to several services, replaying history into a new consumer, or a database too busy for repeated bulk extracts.
- No: dashboards refreshed hourly, a single consumer, under a few hundred events/s. A Postgres outbox table polled every few seconds, or an hourly incremental extract, is cheaper to run and to debug.
- A stream adds a broker, schemas, offsets, lag alerts and replay procedures. Budget for operating them, or use a managed service.

## Kafka 4.x facts (verified 2026-12)
| Fact | Consequence |
|---|---|
| 4.0 removed ZooKeeper; KRaft only | ZooKeeper clusters migrate to KRaft on 3.9 first, then upgrade |
| 4.x clients need brokers 2.1+; message formats v0/v1 removed | Very old brokers or clients block the upgrade |
| Clients need Java 11+, brokers Java 17+ | Check the JVM on Connect workers and Streams apps |
| New consumer rebalance protocol (KIP-848) is GA | Consumers opt in with `group.protocol=consumer`; fewer stop-the-world rebalances |
| Share groups (queues, KIP-932) production-ready since 4.2 | Several consumers share one partition, records acknowledged one by one |
| 4.4: share-group dead-letter queue (KIP-1191), after `share.version` is upgraded to 2 | Poison records leave the queue instead of blocking it |
| 4.4: Kafka Streams transactional state stores (KIP-892), off by default | Opt in after testing |
| 4.4: storage directories are not forward compatible (KIP-1170) | A broker must be the same or newer version than the `kafka-storage` tool that formatted it |
| 4.4: `broker.id` deprecated (KIP-1232) | Use `node.id` in new configs |

Read the upgrade notes of every version you cross before a broker upgrade.

## Producer defaults
```properties
acks=all
enable.idempotence=true          # default since 3.0; keep it on
compression.type=zstd            # or lz4
linger.ms=10                     # small batching delay, big throughput gain
delivery.timeout.ms=120000
```
- The message key sets the partition, and order holds only within a partition: key by the entity id (order id, customer id) whose events must stay in order.
- The idempotent producer removes duplicates from its own retries only. A crash and restart of the app that re-sends still duplicates; the consumer side must dedupe.
- Transactions (`transactional.id`) give atomic read-process-write inside Kafka. Readers must set `isolation.level=read_committed` or they see aborted records.
- Topic setup: replication factor 3, `min.insync.replicas=2`, retention long enough to replay a bad week; `cleanup.policy=compact` for latest-state-per-key topics, with tombstones (null value) to delete a key.

## Consumer that does not lose or double-apply
```python
from confluent_kafka import Consumer

c = Consumer({
    "bootstrap.servers": BOOTSTRAP,
    "group.id": "orders-sink",
    "group.protocol": "consumer",        # KIP-848
    "enable.auto.commit": False,
    "auto.offset.reset": "earliest",
    "isolation.level": "read_committed",
})
c.subscribe(["app.orders"])
while True:
    msg = c.poll(1.0)
    if msg is None or msg.error():
        continue  # log errors; alert on repeated ones
    upsert_order(decode(msg.value()), offset=msg.offset())  # idempotent write
    c.commit(message=msg, asynchronous=False)                # commit after the write
```
- Commit after the sink write, never before: a crash then replays a record instead of losing it.
- The sink write is idempotent: upsert on the business key with a version guard (`WHERE incoming.version > current.version`), or record processed event ids in the same database transaction as the effect.
- Commit per batch, not per message, once throughput matters; the replay window grows by one batch.
- Keep processing time per poll below `max.poll.interval.ms`; lower `max.poll.records` for slow sinks rather than raising the interval a lot.
- Poison record: after N failures send it with its error to a dead-letter topic and move on; with share groups use the built-in DLQ (4.4).
- Alert on consumer lag in time (seconds behind), not only in records.

## Schemas
- Use a schema registry (Avro or Protobuf; JSON Schema if the team insists) with backward compatibility, so new consumers can read old data and producers cannot ship breaking changes silently.
- Allowed changes: add an optional field with a default. Not allowed: rename, retype, remove a required field. Those need a new topic version (`app.orders.v2`) and a migration period.
- Event envelope: `event_id` (UUID), `event_type`, `occurred_at` (UTC), `entity_id`, `version`, `payload`. The id makes dedupe possible everywhere downstream.

## Outbox pattern
1. The service writes its business row and an `outbox` row (`id`, `aggregate_type`, `aggregate_id`, `type`, `payload`, `created_at`) in one transaction.
2. Debezium (outbox event router) or a poller publishes outbox rows to the topic keyed by `aggregate_id`.
3. Consumers dedupe on the outbox `id`.
4. Delete or partition-drop old outbox rows on a schedule.
This avoids the dual-write bug where the database commit succeeds and the publish fails, or the other way round.

## Debezium on Postgres
Debezium 3.8 is the current stable series (3.8.0.Final, 2026-12-17); connectors need Java 17+ and Kafka Connect 3.1+, Debezium Server/Operator/Outbox/Quarkus extension need Java 21+ (verified 2026-12-21).
- Source database: `wal_level = logical` (Postgres 19 raises it automatically with the first slot; see `../databases/postgres.md`), a dedicated user with replication rights and `SELECT` on captured tables, and a publication listing only those tables.
- The connector holds a replication slot. While the connector is down the slot keeps all WAL, and the primary's disk fills.
  - Set `max_slot_wal_keep_size` (default -1 = unlimited) to cap retained WAL; a slot that falls further behind can no longer continue and needs a re-snapshot, which is better than a full disk.
  - Postgres 18 adds `idle_replication_slot_timeout` (default 0 = off) to invalidate slots unused for that long.
  - Monitor `pg_replication_slots` (`wal_status`, `safe_wal_size`, `inactive_since`) and alert well before the cap.
  - On low-write databases enable connector heartbeats so the slot's confirmed position keeps moving.
- Deletes arrive as a delete event plus a tombstone; sinks must apply them (soft-delete column or real delete).
- `REPLICA IDENTITY FULL` only on tables where consumers need the full old row; it increases WAL volume.
- Initial snapshot of a large table: run it off-peak or use incremental snapshots via a signal table, so the source is not locked or overloaded.
- Failover: slots live on the primary only unless synchronized. Postgres 17+ failover slots: create the slot with the `failover` option of `pg_create_logical_replication_slot` (or the connector's equivalent setting), and on the standby set `sync_replication_slots = on`, `hot_standby_feedback = on`, a physical `primary_slot_name` and a `dbname` in `primary_conninfo`; list that physical slot in `synchronized_standby_slots` on the primary so the connector never reads WAL the standby lacks. Only slots showing `synced = true` before promotion survive. Without this, plan a re-snapshot after every failover, or changes are lost silently.
- Never drop a slot or reset connector offsets on someone's production database without their yes and a re-snapshot plan.

## Flink
Flink 2.3 (2026-06-25) is the documented stable line; PyFlink 2.4.0 reached PyPI on 2026-12-20, so read the 2.4 release notes before upgrading jobs with state (verified 2026-12-21).
- Checkpoints give exactly-once state inside Flink; exactly-once into Kafka uses the transactional sink. Any other external sink needs idempotent writes keyed by a stable id.
- Event time with watermarks; decide the allowed lateness and route later records to a side output instead of dropping them silently.
- Flink SQL 2.3 added `FROM_CHANGELOG` / `TO_CHANGELOG` for converting between append streams and changelogs; upsert sinks that rely on `SinkUpsertMaterializer` now need an explicit `ON CONFLICT` clause, so check the release notes when upgrading.
- Keep state bounded: TTL on keyed state, windows that close, no unbounded joins between two streams.
- Size parallelism to the number of source partitions; more task slots than partitions sit idle.

## Kinesis Data Streams limits (verified 2026-12)
| Limit | Value |
|---|---|
| Write per shard (provisioned) | 1 MB/s or 1,000 records/s |
| Read per shard | 2 MB/s; GetRecords 5 calls/s, up to 10,000 records or 10 MB per call |
| Record size | up to 10 MiB |
| Retention | 24 hours to 365 days |
| On-demand new stream | 4 MB/s write, 8 MB/s read, scales up |
Several consumers polling one shard share the 2 MB/s and 5 calls/s; use enhanced fan-out for many consumers (up to 20 registered consumers per stream on provisioned/On-demand Standard, 50 on On-demand Advantage). A `GetRecords` call that returns 10 MB throttles the shard for the next 5 seconds. Throttling (`ProvisionedThroughputExceeded`) means retry with backoff and more shards or a better key spread.

## Streaming failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Duplicates in the sink after a deploy | Offsets committed after an at-least-once replay; sink appends | Upsert with version guard or processed-id table |
| Data missing after consumer crash | Auto-commit or commit before the write | Manual commit after the write |
| One partition lags, others idle | Hot key (one big customer) | Better key (add a sub-key where order allows), more partitions planned ahead |
| Out-of-order updates overwrite newer state | Different keys for the same entity, or multi-partition replay | Key by entity id; version guard in the sink |
| Endless rebalancing | Slow processing over `max.poll.interval.ms`, flapping pods | Smaller batches, `group.protocol=consumer`, fix liveness probes |
| Postgres disk full | Inactive CDC slot retaining WAL | `max_slot_wal_keep_size`, alerts, heartbeat; drop dead slots with owner's yes |
| CDC stops after failover | Slot not present on the new primary | Postgres 17+ failover slots synced to the standby, or re-snapshot runbook |
| Consumer group commits nothing / replays everything | auto-commit default in kafka-python/aiokafka/confluent_kafka plus crash, or no `group.id` | disable auto commit, commit after the write (probe `kafka-python-commit-before-process`) |
| Consumers fail after a producer deploy | Incompatible schema change | Registry with backward compatibility; versioned topic |
| Reads include aborted data | `read_uncommitted` consumer on a transactional topic | `isolation.level=read_committed` |
| Kinesis throttling | Shard over 1 MB/s or 1,000 records/s | Spread keys, add shards or on-demand mode |
| Upgraded broker will not start on old disks | Storage formatted by a newer `kafka-storage` tool (4.4) | Format with the broker's own version or upgrade the broker |

## Verify
- Local: run a single-node broker only where the sandbox allows containers; otherwise test consumer logic with an in-memory fake and fixtures, and mark broker tests `NOT_RUN(unavailable)`.
- Replay test: process a fixture twice; sink row count and checksum unchanged.
- Crash test: stop the consumer between write and commit; after restart no row is missing or doubled.
- Lag and slot alerts exist and were seen firing once in a test.

## Sources
- https://kafka.apache.org/blog/2026/10/22/apache-kafka-4.4.0-release-announcement/
- https://debezium.io/releases/
- https://www.postgresql.org/docs/18/runtime-config-replication.html
- https://www.postgresql.org/docs/18/logicaldecoding-explanation.html (slot synchronization)
- https://flink.apache.org/2026/06/25/apache-flink-2.3.0-release-announcement/
- https://docs.aws.amazon.com/streams/latest/dev/service-sizes-and-limits.html
