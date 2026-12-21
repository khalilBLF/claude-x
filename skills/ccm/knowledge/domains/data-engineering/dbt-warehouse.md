# dbt and warehouse specifics

> Read when: writing or reviewing dbt models, upgrading dbt v1 to v2, choosing an incremental strategy, building snapshots or contracts, setting up dbt CI, or chasing BigQuery/Snowflake/ClickHouse cost and duplicate problems. Verified: 2026-12-18.

## dbt v1 or v2
| Question | Answer (verified 2026-12-21, upgrade guide + PyPI) |
|---|---|
| What does `pip install dbt` give? | dbt v2 (2.0.20): self-contained binary, free, under dbt Labs' own licence agreement (PyPI: proprietary) |
| Apache-2.0 options | dbt 1.x (`dbt-core` 1.12.8 + adapter; 1.13 in beta) or `dbt-oss` 2.0.15 (v2 open-source runtime) |
| v2 adapters | Snowflake, BigQuery, Redshift, Databricks; DuckDB (CLI); ClickHouse beta; Spark (CLI) public preview |
| Connection layer | ADBC drivers, downloaded from the dbt Labs CDN on first run and cached |
| Mixed fleets | v2 writes a v12 manifest that v1 reads: `state:modified` and `--defer` work across both, so migrate job by job |

Stay on 1.12 when a needed adapter or package is not v2-ready, when tooling parses v1 log output, or when the organisation requires an OSS licence and `dbt-oss` lacks what you need.

### Upgrade path
1. On 1.12, clear every deprecation warning first; v2 turns them into errors.
2. Run `dbt parse --use-v2-parser` on 1.12 to see v2 parse failures without changing anything else.
3. Run `dbt-autofix` (dbt Labs' helper) to rewrite deprecated YAML and config.
4. Fix what v2 rejects at parse time:
   - unknown or misspelled config keys, unused `dbt_project.yml` paths, duplicate keys;
   - top-level YAML anchors: move them under `anchors:`; self-referencing anchors are not supported;
   - missing macros, generic tests or `var()`s now fail at `parse`, not `compile`;
   - duplicate docs block names across packages;
   - `--models`/`-m`: the upgrade guide says both "warns and does nothing" and "errors", so treat it as broken: use `--select`/`-s`; `--partial-parse` flags are ignored with a warning;
   - custom keys in `meta`: read them with `config.meta_get()` / `config.meta_require()`.
5. Check behaviour changes: seeds may infer date/timestamp columns (pin with `column_types` and reseed with `--full-refresh`); `dbt build` runs all unit tests first; compile continues past an error and skips only downstream nodes; `dbt clean` no longer deletes outside the project.
6. Packages: compatible when `require-dbt-version` includes 2.0.0 or the hub shows the v2 badge; `dbt_utils`, `audit_helper`, `dbt_external_tables`, `dbt_project_evaluator` already are.
7. Threads: on Snowflake and Databricks v2 manages parallelism and a set `threads` is only a cap (lower it on timeouts or rate limits); on BigQuery and Redshift a set value is respected, `--threads 0` or unset lets v2 choose.
8. Run v1 and v2 side by side on the same commits, compare row counts and checksums of key models, then switch jobs.

### v2 features worth using
- `--static-analysis strict`: validates columns and types before running; required for column-level lineage. Default is `baseline` (warnings only).
- `dbt check` with SQL rules in `checks/` (for example every public model has an owner); runs on every `dbt build`.
- `dbt lint` (SQLFluff-compatible rule codes, `--fix`).
- `--batch-tests`: groups compatible tests per model into fewer queries.
- `dbt freshness`: one command for source and model freshness.
- Unit tests with `compute: local` run on DuckDB (experimental, needs `DBT_ENGINE_EXPERIMENTAL_LOCAL_UNIT_TESTS=true`).

## Incremental strategies
| Strategy | Use for | Supported on (dbt docs, 2026-12) |
|---|---|---|
| `merge` | Upsert by `unique_key` (SCD1) | Postgres, Redshift, BigQuery, Snowflake, Databricks, Spark, DuckDB; not ClickHouse |
| `delete+insert` | Key not perfectly unique, or merge unsupported | Postgres, Redshift, Snowflake, Databricks, DuckDB, ClickHouse; not BigQuery |
| `insert_overwrite` | Replace whole date partitions | BigQuery, Snowflake, Databricks, Spark, ClickHouse |
| `microbatch` | Large time series, per-period retry and backfill | all major adapters except ClickHouse |
| `append` | Immutable logs only, where duplicates are impossible or handled later | most adapters; not BigQuery |

- Without `unique_key`, `merge` behaves like `append`: duplicates on every rerun (probe `dbt-merge-without-unique-key`).
- `incremental_predicates` limit the scan of the target during a merge (for example only the last 7 days), which matters on large tables.
- `merge_update_columns` / `merge_exclude_columns` keep columns such as `first_seen_at` from being overwritten.
- `on_schema_change`: `append_new_columns` for additive upstream changes; `fail` for contracted models.
- Microbatch: set `event_time` on the model and on its upstream models so dbt filters inputs per batch; backfill with `--event-time-start` / `--event-time-end`; failed batches retry alone.

## Snapshots (SCD type 2)
```yaml
snapshots:
  - name: customers_snapshot
    relation: source('app', 'customers')
    config:
      schema: snapshots
      strategy: timestamp          # check + check_cols when no reliable updated_at
      unique_key: id
      updated_at: updated_at
      hard_deletes: new_record     # ignore | invalidate | new_record
      dbt_valid_to_current: "cast('9999-12-31' as timestamp)"
```
- Current row: `dbt_valid_to` is null (or the sentinel above, which makes range joins simpler).
- Point-in-time join: `fact.event_at >= s.dbt_valid_from and fact.event_at < coalesce(s.dbt_valid_to, '9999-12-31')`.
- Snapshots ignore `--full-refresh` so history is kept; losing the snapshot table loses history that the source no longer has, so back it up.
- Snapshot from raw or a light staging view, not from a heavily transformed model whose logic may change.
- `unique_key` must be truly unique in the source or the snapshot multiplies rows; test the source first.

## Contracts, versions, ownership
- Public models (`access: public`) get `contract: {enforced: true}` with `data_type` per column, so a change that drops or retypes a column fails the build instead of breaking consumers.
- Breaking change: add a model version (`versions:` with `latest_version`), keep the old one with a `deprecation_date`, and tell consumers.
- Give marts an `owner`/`group`; enforce it with a v2 `dbt check` rule.

## Layering
| Layer | Materialization | Content |
|---|---|---|
| sources | - | Raw tables declared with `loaded_at_field` and freshness |
| staging `stg_` | view | One per source table: rename, cast, dedupe, no joins |
| intermediate `int_` | ephemeral or view | Joins and reusable logic |
| marts `fct_`/`dim_` | table or incremental | Business grain, tested, documented, contracted when public |

## Dimensional modelling decisions (where marts go wrong)
| Fact type | Grain | Measures | Load |
|---|---|---|---|
| Transaction | one row per event (order line, payment) | fully additive | append/merge on event id |
| Periodic snapshot | one row per entity per period (daily balance, stock on hand) | **semi-additive**: sum across entities, never across time (use last value or average over days) | overwrite one period per run |
| Accumulating snapshot | one row per process instance (order: placed, paid, shipped, delivered) | milestone dates + lag columns | merge on instance key; row updated as milestones arrive |
| Factless | event with no measure (attendance, eligibility) | `count(*)` | append |
- Non-additive measures: store numerator and denominator, compute ratios after aggregation (averaging daily conversion rates is wrong). Distinct counts do not add up across days or partitions (daily users summed is not monthly users): recompute at each grain or keep mergeable sketches (BigQuery `HLL_COUNT.INIT/MERGE/EXTRACT`, Snowflake `HLL_ACCUMULATE`/`HLL_COMBINE`/`HLL_ESTIMATE`, ClickHouse `uniqCombinedState`/`uniqCombinedMerge`), accepting a small, precision-dependent error.
- Surrogate keys: deterministic hashes of the business key (`dbt_utils.generate_surrogate_key([...])`), never sequences/identity columns, so a full rebuild produces the same keys and downstream joins survive.
- Late-arriving dimension (fact arrives before its customer/product row): join to an "unknown"/inferred member (`-1` key or a stub row created from the fact) and repair on the next run; never inner-join it away. Point-in-time joins to SCD2 use the fact's event time, not load time.
- Role-playing dates (order, ship, delivery) join one date dimension several times; a business-calendar dimension (fiscal periods, holidays, Ramadan/Eid flags) beats date arithmetic scattered across models.
- One-big-table marts for BI are fine, but build them from the star, at the star's grain, with the same tests.

## CI
```bash
dbt build --select state:modified+ --defer --state ./prod-artifacts --target ci
```
- Download the last production `manifest.json` into `./prod-artifacts` before the run.
- CI target writes to a schema named after the PR and is dropped afterwards.
- Add `--static-analysis strict` where all adapters used support it, and `dbt check`.
- Keep a fixture DuckDB target for unit tests that must run without warehouse credentials.

## BigQuery
- On-demand compute bills bytes scanned at $6.25 per TiB (first 1 TiB per month free; verified 2026-12). Each table referenced costs at least 10 MB.
- `LIMIT` does not reduce bytes; selecting fewer columns, partition filters and clustering do.
- Partition by date, cluster by the common filter keys; set `require_partition_filter = true` on large tables.
- Cap runaway queries with `maximum_bytes_billed` (per job, or in the dbt profile).
- Storage untouched for 90 days drops to the long-term rate (about half), per partition. Queries and copies do not reset the clock; loads, DML and `CREATE OR REPLACE` do. A big history table rebuilt as a dbt `table` every night never reaches long-term pricing: make it incremental or partition-overwrite only recent partitions.
- Dataset storage billing: logical (default) or physical (compressed bytes, includes time travel/fail-safe). Physical active storage costs ~1.74x logical per GiB, so it pays when the compression ratio is above ~1.7-2x and time travel is short; check `INFORMATION_SCHEMA.TABLE_STORAGE` before switching.
- Editions (slots) vs on-demand: on-demand at $6.25/TiB suits spiky low volume; steady heavy workloads move to editions with autoscaling slots (Standard $0.04, Enterprise $0.06 per slot-hour pay-as-you-go in us-central1, verified 2026-12) once monthly scan spend exceeds the equivalent baseline.
- Use a dry run to see bytes before running an expensive query.

## Snowflake
- Warehouses bill per second with a 60-second minimum on every start or resume (verified 2026-12); many tiny jobs each resuming a warehouse pay a minute each, so batch them.
- Cloud services are charged only above 10% of that day's warehouse usage.
- `AUTO_SUSPEND = 60`, `AUTO_RESUME = TRUE`; resource monitors with a suspend action at the budget.
- Separate warehouses for loading, transforming and BI so one cannot starve or inflate the other.
- Scale up for a single heavy model; multi-cluster only for concurrency.
- Clustering keys only on very large tables with a stable filter pattern; reclustering is serverless spend.

## ClickHouse
- `ReplacingMergeTree(version)` removes duplicates only during background merges; read with `FINAL` or aggregate with `argMax(col, version)` per key.
- `ORDER BY` is the primary index: put low-cardinality filter columns first.
- Insert in batches (thousands of rows or more), or use async inserts; one row per insert creates too many parts.
- Materialized views fire on insert only and see only the inserted block, not the whole table.
- dbt-clickhouse has no `merge` strategy; use `delete+insert`, `insert_overwrite` or `append` into a Replacing table.

## Postgres or DuckDB as the warehouse
- Postgres is fine up to tens of GB of analytics data: use a separate database or replica, `BRIN` indexes on time columns, and partitioned tables for large facts.
- DuckDB reads Parquet on object storage directly; good for single-user analytics and CI fixtures, not for many concurrent writers.

## Sources
- https://docs.getdbt.com/docs/dbt-versions/dbt-upgrade/upgrading-to-v2
- https://docs.getdbt.com/docs/build/incremental-strategy
- https://docs.getdbt.com/docs/build/snapshots
- https://cloud.google.com/bigquery/pricing
- https://docs.snowflake.com/en/user-guide/cost-understanding-compute
