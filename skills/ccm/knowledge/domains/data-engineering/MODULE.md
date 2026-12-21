# Data engineering pipelines

> Load when: moving and modelling data between systems: `dbt_project.yml`, `models/**/*.sql`, `snapshots/`, `profiles.yml`, Airflow/Dagster/Prefect jobs that load warehouses, `MERGE`/upsert loads, backfills, Snowflake, BigQuery, Redshift, Databricks, ClickHouse, Iceberg/Delta tables, Kafka/Redpanda/Kinesis topics, Debezium/CDC, Flink, Spark jobs, data contracts, warehouse cost. Skip when: dataframe code, notebooks, pandera, ML training (`../data-ml/MODULE.md`); OLTP schema, indexes, migrations (`../databases/MODULE.md`); app message queues for jobs (`../backend/MODULE.md`). Pairs with: `data-ml`, `databases`, `observability-sre`. Verified: 2026-12-21.

Dataframe/DuckDB/orchestrator versions live in `data-ml`; this module covers loads, models, streams and their correctness.

## Inspect first
1. Stack: `dbt --version` (2.x = Rust engine `dbt` package; 1.x = `dbt-core` + adapter), orchestrator files (`dags/`, `definitions.py`, `flows/`), warehouse and table format, streaming pieces (Kafka/Kinesis topics, Debezium connectors, Flink jobs).
2. For every table you touch: its grain ("one row per order line per day"), its unique key, event time vs load time, timezone of timestamps, and how late data can arrive.
3. Load style today: full rebuild, append, merge, partition overwrite? Is a rerun of yesterday safe? Has anyone backfilled?
4. Volumes and freshness: rows/day, GB scanned per run, the freshness the consumer actually needs (hourly batch covers most dashboards).
5. Pain: duplicates, missing rows, failed nights, the bill, upstream schema breaks.
6. Sandbox: usually no warehouse or broker. Prove SQL on DuckDB fixtures; warehouse runs are `NOT_RUN(unavailable)` with the command handed over. Never print `profiles.yml` secrets.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Cadence | Batch incremental (hourly/daily) | Streaming only for a real sub-5-minute freshness need or event-driven actions |
| Transform | dbt v2 (`pip install dbt` 2.0.20, free, dbt Labs' proprietary licence; verified 2026-12-21) | `dbt-core` 1.12.8 (Apache-2.0) when packages/adapters are not v2-ready; `dbt-oss` 2.0.15 is the Apache-2.0 v2 runtime |
| Orchestrator | Dagster + dagster-dbt (assets); versions in data-ml | Airflow 3.4 where it already runs (Airflow 2 is end of life since 2026-04-22; verified 2026-12) |
| Warehouse | Postgres or DuckDB while data fits one machine | BigQuery (spiky, serverless), Snowflake (mixed teams, per-second compute), ClickHouse 26.11 (event analytics, sub-second; verified 2026-12) |
| Lake tables | Apache Iceberg 1.12 (verified 2026-12) on object storage | Delta Lake 4.x on Databricks |
| Event log | Kafka 4.4 (KRaft only, verified 2026-12) or a managed Kafka API | Kinesis on AWS-only small flows; Postgres outbox + poller below a few hundred events/s |
| CDC | Debezium 3.8.0.Final (2026-12-17) on Postgres logical replication | Managed connectors for SaaS sources; `updated_at` cursor only when deletes do not matter |
| Stream processing | Flink 2.3 (2.4.0 just released: read notes first) | Kafka Streams inside a JVM service; warehouse micro-batches for simple rollups |
| Files | Parquet + zstd, partition by date, 128 MB-1 GB files | CSV/JSON only at the landing edge |
| Data tests | dbt `unique`/`not_null`/`relationships`/`accepted_values`, `dbt freshness`, contracts on public models | Great Expectations if a data team owns suites |
| Time | Store UTC; convert at the presentation layer | Local business-day columns derived explicitly with a named timezone |

## Rules
1. Every load is idempotent: running the same interval twice leaves the same table, because orchestrators retry and people rerun. Use `MERGE` on the unique key or delete+insert / partition overwrite of the interval, never blind append in a retryable job.
2. Declare grain and unique key per model and test them (`unique` + `not_null`), because duplicates are the most common data bug and they inflate every sum downstream.
3. Parameterize by the logical interval (`data_interval_start/end`, partition date), never `now()`, so backfills and reruns are deterministic.
4. Incremental models re-read a lookback window and filter on load time, because late events arrive with old event timestamps; keep `--full-refresh` possible and documented.
5. Land raw data unchanged and append-only with `_loaded_at`, source file or offset, so any model can be rebuilt by replay.
6. Delivery between systems is at-least-once; make sinks idempotent (dedupe on key + version/LSN/offset). Exactly-once is effectively-once: `../architecture/distributed-systems.md`.
7. Schema changes are contracts: additive is fine; renames and type changes ship as a new column or version with consumers told first. Kafka topics use a schema registry with backward compatibility.
8. Dev and CI write to their own schema/dataset, never prod; CI builds `state:modified+` with `--defer` to prod artifacts.
9. Cost is correctness: required partition filters, explicit column lists, auto-suspend, byte caps. A query that scans the whole table every hour is a bug.
10. Checks fail the run: zero rows, stale source, null spike or count mismatch vs source stops downstream models instead of publishing bad numbers.
11. Never change a production table, topic or connector (drop, truncate, reset offsets, delete slots) without the owner's yes and a stated rollback.

**Expert moves**
- Airflow 3 bare cron (`@daily`) gives `data_interval_start == data_interval_end`: pin `CronDataIntervalTimetable` or `interval=`, or interval-filtered loads return 0 rows (`orchestration-and-backfills.md`).
- Prove idempotency on one interval (run twice: count + checksum equal) before any backfill; cap backfill `--max-active-runs` so daily freshness holds.
- Prefer one set-based statement (or a dbt microbatch range) over N orchestrator runs for a pure-SQL backfill.
- Quality gates block publishing (blocking asset checks / failing tests); consumers keep yesterday's good data.
- Grain + unique key + lookback on load time for every incremental; dedupe the merge source with `QUALIFY ROW_NUMBER()`.
- CDC: cap slot WAL (`max_slot_wal_keep_size`), alert on slot lag, and sync failover slots (Postgres 17+) or CDC dies silently at the next failover.
- Model additivity: balances and stock levels are semi-additive (never sum across days); distinct counts and ratios are non-additive (recompute per grain, or mergeable HLL sketches).
- BigQuery: `CREATE OR REPLACE`/DML resets the 90-day long-term storage clock; nightly full rebuilds of history pay active storage forever.

## Patterns
**Idempotent merge with in-batch dedupe** (Snowflake/BigQuery/Databricks/DuckDB have `QUALIFY`; Postgres: wrap `ROW_NUMBER()` in a subquery):
```sql
MERGE INTO analytics.orders AS t
USING (
  SELECT * FROM staging.orders_batch
  QUALIFY ROW_NUMBER() OVER (PARTITION BY order_id
          ORDER BY updated_at DESC, _source_lsn DESC) = 1
) AS s
ON t.order_id = s.order_id
WHEN MATCHED AND s.updated_at >= t.updated_at THEN UPDATE SET
  status = s.status, amount = s.amount, updated_at = s.updated_at
WHEN NOT MATCHED THEN INSERT (order_id, status, amount, updated_at)
  VALUES (s.order_id, s.status, s.amount, s.updated_at);
```
The `updated_at >=` guard stops an older replayed row from overwriting a newer one.

**dbt incremental with lookback** (interval syntax per warehouse; `dbt.dateadd` is portable):
```sql
{{ config(materialized='incremental', unique_key='order_id',
          incremental_strategy='merge', on_schema_change='append_new_columns') }}
select order_id, status, amount, updated_at, _loaded_at
from {{ ref('stg_orders') }}
{% if is_incremental() %}
where _loaded_at > (select {{ dbt.dateadd('day', -3, 'max(_loaded_at)') }} from {{ this }})
{% endif %}
```
For large event facts use `incremental_strategy='microbatch'` with `event_time`, `batch_size='day'`, `lookback` and `begin`: each day is its own retryable, backfillable batch.

**Daily partition overwrite**: compute one day from raw and replace exactly that partition (`insert_overwrite` on BigQuery/Spark, delete+insert elsewhere), so reruns cannot double count.

**Change history**: dbt snapshots (SCD type 2) for slowly changing dimensions, configured in YAML; streaming CDC keeps full history in raw. Details in `dbt-warehouse.md`.

**Outbox to stream**: the app writes the event row in the same transaction as the business row; Debezium streams the outbox table; consumers dedupe on event id. Details in `streaming-cdc.md`.

**Reconciliation model**: per day, source count vs target count and sum of a money column; a difference above tolerance fails the build.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Totals double after a retry or rerun | Append-only insert; dbt `merge` without `unique_key` (= append) | Merge on the key or partition overwrite per interval; `unique` test |
| Yesterday's late events never appear | Incremental filter on `max(event_time)` with no lookback | Filter on `_loaded_at` with a lookback; microbatch `lookback` |
| Daily totals off at midnight | Day boundary taken in session or local time vs UTC data | Store UTC, derive business date with an explicit timezone, test boundary rows |
| v1 project fails in dbt v2: unknown keys, `--models`, packages, seed types | v2 strict validation; deprecations now errors | `dbt-autofix`, `--select`, `anchors:`, `--use-v2-parser` on 1.12 (`dbt-warehouse.md`) |
| Airflow 3 DAG import errors | Old imports and task code that touched the metadata DB | `from airflow.sdk import dag, task`; use the REST API instead of DB sessions |
| Postgres primary runs out of disk | CDC connector down, its replication slot keeps WAL | Set `max_slot_wal_keep_size`; alert on slot lag; drop dead slots with the owner's yes |
| ClickHouse shows duplicates in `ReplacingMergeTree` | Dedup happens only during background merges | `FINAL` or `argMax` per key at read time; never trust merge timing |
| BigQuery bill spike from `SELECT * ... LIMIT 10` | Billed by columns scanned; `LIMIT` does not reduce bytes | Name columns, `require_partition_filter`, `maximum_bytes_billed`, table preview |
| Snowflake credits burn overnight | Large auto-suspend, BI keep-alive queries | `AUTO_SUSPEND = 60`, resource monitor with suspend action |
| Slow queries, thousands of tiny files | Streaming writes or partitioning by hour + high-cardinality key | Compact (Iceberg `rewrite_data_files`, Delta `OPTIMIZE`), partition by date only |
| Whole lake table replaced by one day of data | Spark static overwrite: `INSERT OVERWRITE` without `PARTITION`, or `mode("overwrite").partitionBy(...)` | `writeTo(t).overwritePartitions()`, dynamic mode, Delta `replaceWhere` |
| Consumer reprocesses, endless rebalances | Offset committed before the write, or processing exceeds `max.poll.interval.ms` | Commit after the sink write; idempotent sink; smaller `max.poll.records`; `group.protocol=consumer` |
| Kafka 4 client cannot talk to the cluster | 4.x clients need brokers 2.1+; no ZooKeeper | upgrade brokers; KRaft migration on 3.9 first |
| Airflow 3 daily DAG succeeds with 0 rows | bare cron -> zero-length data interval | pin `CronDataIntervalTimetable` |
| Rows silently vanish in a mart | Inner join on a nullable or mismatched key | `relationships` test; count before/after each join |
| Join fans out, sums inflated | Joining facts at different grains | Aggregate to a common grain first; assert row count unchanged |
| Monthly users far above reality | Daily distinct counts summed | Recompute per grain or HLL sketches |

## Security
- One service identity per tool: loader writes raw only, transformer reads raw and writes analytics, BI reads marts only.
- Credentials through `env_var()` in `profiles.yml` or a secret manager; key-pair or OAuth over passwords; nothing in git or logs.
- PII: collect less, hash or tokenize at ingestion, masking policies or policy tags on columns, and deletion requests that reach raw, snapshots, topics (compaction tombstones) and backups.
- CDC user: replication right plus `SELECT` on captured tables only; publication limited to those tables.
- Kafka: TLS plus SASL, ACLs per topic and consumer group, no plaintext listener beyond localhost.
- dbt v2 downloads ADBC drivers from the dbt Labs CDN on first run: pre-cache them offline or stay on 1.x.

## Performance
- Prune first: partition by date, cluster/sort by the common filter key, select only needed columns.
- Incremental over full rebuild for large facts; full rebuild small dimensions.
- Check fan-out with counts before and after joins; pre-aggregate before joining big tables.
- Parquet files 128 MB-1 GB; compact streaming output on a schedule.
- Kafka partitions cap consumer parallelism; size for peak, batch with `linger.ms` and `compression.type=zstd` or `lz4`.
- Warehouses: scale up for one heavy query, out for concurrency; dbt v2 `--batch-tests` cuts test queries.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Project parses and compiles | `dbt parse` ; `dbt compile --static-analysis strict` | PASS/FAIL |
| SQL logic on fixtures | DuckDB target (`dbt build --target ci_duckdb`) or `duckdb < test.sql` with tiny CSVs | PASS/FAIL |
| Tests on changed models | `dbt build --select state:modified+ --defer --state <prod-artifacts>` | PASS/FAIL or NOT_RUN(unavailable) |
| Idempotency | Run the same interval twice; `count(*)` and a column checksum identical | PASS/FAIL |
| Late data | Insert a late row with old event time, rerun, row appears exactly once | PASS/FAIL |
| Reconciliation | Source vs target count and money sum per day within tolerance | PASS/FAIL |
| Stream sink | Kill consumer mid-batch, restart, duplicate count on key = 0 | PASS/FAIL or NOT_RUN |
| Code gate + probes | `kit/gate.mjs .`; `kit/probe.mjs . --domain data-engineering` | PASS/FAIL |
| Warehouse/broker unreachable | - | NOT_RUN(unavailable) + commands to run |

## Review checklist
- [ ] Grain and unique key stated and tested; a rerun of the same interval changes nothing.
- [ ] Incremental: lookback, filter on load time, full refresh works; no `now()`; intervals from the orchestrator (Airflow 3 timetable pinned).
- [ ] Raw append-only with load metadata; timestamps UTC, business day explicit.
- [ ] Freshness, row-count and reconciliation checks fail the run.
- [ ] Partition filters, column lists, auto-suspend and byte caps in place.
- [ ] Least-privilege identities, secrets via env/secret manager, PII masked; CDC slots capped; consumers commit after writing; breaking schema changes versioned.

## Go deeper
- `dbt-warehouse.md`: open for dbt v1 to v2 upgrade, incremental strategies per warehouse, snapshots, dimensional modelling (fact types, additivity, late dimensions), contracts, CI, BigQuery/Snowflake/ClickHouse cost and dedupe.
- `streaming-cdc.md`: open for Kafka 4.x clients, share groups, Debezium on Postgres, failover slots, outbox, Flink, Kinesis limits, effectively-once sinks.
- `lakehouse-tables.md`: open for Iceberg/Delta: catalogs, partitioning, CoW vs MoR, compaction/expiry schedule, schema evolution, GDPR deletes.
- `orchestration-and-backfills.md`: open for Airflow 3 timetables/data intervals, removed context keys, backfill CLI and capacity, Dagster partitions, blocking asset checks, quality gates.
- Siblings: `data-ml`, `databases`, `distributed-messaging` (app queues), `workflow-automation` (Temporal), `time-series-forecasting`.

## Sources
- https://docs.getdbt.com/docs/dbt-versions/dbt-upgrade/upgrading-to-v2
- https://docs.getdbt.com/docs/dbt-licensing
- https://kafka.apache.org/blog/2026/10/22/apache-kafka-4.4.0-release-announcement/
- https://www.postgresql.org/docs/18/runtime-config-replication.html
- https://cloud.google.com/bigquery/pricing
- https://airflow.apache.org/docs/apache-airflow/stable/installation/supported-versions.html
- https://airflow.apache.org/docs/apache-airflow/stable/authoring-and-scheduling/timetable.html
