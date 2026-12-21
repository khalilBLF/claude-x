# Orchestration, scheduling semantics and backfills (Airflow 3, Dagster)

> Read when: writing or reviewing Airflow 3.x DAGs or Dagster assets/jobs that load or transform warehouse data, migrating Airflow 2 DAGs, choosing schedules and data intervals, planning a backfill or rerun, gating downstream work on data-quality checks, or a scheduled run "succeeded" with no data. dbt specifics: `dbt-warehouse.md`; durable app workflows (Temporal): domain `workflow-automation`. Verified 2026-12-19 on Airflow 3.4.1 docs (upgrade guide, timetables, backfill) and Dagster API docs.

## 1. The run contract every task must meet
- Input: a logical interval (or partition key) passed in by the orchestrator. Output: exactly the rows for that interval, replaced idempotently (merge on key, or delete+insert / overwrite of that partition).
- Consequences: retries are safe, two runs of the same interval converge, a backfill is "run these N intervals", and a run never reads the wall clock (`now()`, `date.today()`) for what to process.
- Tasks are thin: they call warehouse SQL, dbt, Spark or a container. Heavy Python inside the scheduler/worker process makes retries, memory and upgrades your problem.

## 2. Airflow 3 scheduling semantics (the trap that silently loads nothing)
| Setting | Airflow 2 default | Airflow 3 default |
|---|---|---|
| bare cron / `@daily` in `schedule=` | `CronDataIntervalTimetable`: run covers [previous tick, this tick) | `CronTriggerTimetable` (`create_cron_data_intervals = False`): `data_interval_start == data_interval_end` == trigger time |
| `logical_date` | start of the window (run happens one period later) | equals `data_interval_start`; for trigger timetables that is the trigger time |
| catchup | `True` | `False` (`catchup_by_default`) |
- A DAG written as `WHERE ts >= '{{ data_interval_start }}' AND ts < '{{ data_interval_end }}'` with `schedule="@daily"` selects zero rows on Airflow 3 and reports success. Fix one of: `schedule=CronDataIntervalTimetable("0 0 * * *", timezone="UTC")`; `CronTriggerTimetable("0 0 * * *", timezone="UTC", interval=timedelta(days=1))` (interval ends at the trigger time); or set `[scheduler] create_cron_data_intervals = True` before upgrading.
- Switching an existing DAG from a trigger to a data-interval timetable skips one scheduled run: pin the timetable explicitly first, then change the flag.
- Removed context keys: `execution_date`, `next_ds`, `next_ds_nodash`, `prev_ds`, `prev_ds_nodash`, `yesterday_ds*`, `tomorrow_ds*`, `prev_execution_date*`, `next_execution_date`. Use `logical_date`, `data_interval_start/end`, or compute neighbours from them.
- Other Airflow 3 breaks: task code may not open metadata-DB sessions (use the REST API `/api/v2` or the Task SDK); SubDAGs gone (TaskGroups, assets); SLAs removed (Deadline Alerts); `xcom_pull()` without `task_ids` only looks at the current task; imports move to `airflow.sdk` (`dag`, `task`, `Asset`, `BaseHook`); datasets are now assets (`airflow.sdk.Asset`). Run `ruff check --select AIR301,AIR302` (breaking) and `AIR311,AIR312` (recommended) with ruff >= 0.13.1 before upgrading.
- Airflow 2 is end of life since 2026-04-22: upgrade path is 2.x latest -> fix ruff AIR findings -> 3.x with timetables pinned.

## 3. Backfills that do not hurt production
- Airflow 3 backfills are first-class (UI: Trigger -> Backfill; CLI `airflow backfill create --dag-id d --from-date 2026-01-01 --to-date 2026-03-31 --reprocess-behavior failed --max-active-runs 4 [--run-backwards]`).
- `--reprocess-behavior`: `none` only creates missing runs; `failed` also reruns failed ones; `completed` reruns everything. A running/queued run is never duplicated.
- `--max-active-runs` is the capacity lever, separate from the DAG's own: keep it low enough that scheduled runs still meet their freshness target. `--run-backwards` fills recent months first (useful for dashboards).
- Before a big backfill: prove idempotency on one interval (run it twice, compare count + checksum); estimate cost (bytes scanned per interval x intervals); check upstream retention (raw data or Kafka topics may not reach that far back); freeze schema changes; tell consumers numbers will move.
- Warehouse-native alternative: for a single SQL model, a dbt `microbatch` backfill (`--event-time-start/--event-time-end`) or one set-based `INSERT ... SELECT` over the range is usually far cheaper than N orchestrator runs (one scan instead of N). Use per-interval runs when you need per-interval retries and lineage.

## 4. Dagster equivalents
- Partitions: `DailyPartitionsDefinition(start_date=..., timezone="UTC")` on assets; the partition key (`context.partition_key` / time window) is the interval. Backfills are launched per partition range from the UI or CLI and inherit retries per partition.
- Gate on quality: `@asset_check(asset=orders, blocking=True)`; a failed ERROR-severity result stops downstream assets in the same run (no result emitted = downstream proceeds with a warning, so always emit one). Use `AssetCheckResult(passed=..., severity=AssetCheckSeverity.WARN)` for soft checks.
- Freshness: attach `FreshnessPolicy` to assets (the `build_*_freshness_checks` builders are superseded).
- Scheduling: declarative automation (`AutomationCondition.eager()`, `.on_cron(...)`) instead of hand-written sensors for "materialize when upstream updates"; sensors remain for external events (file landed, API signal).
- dbt: `dagster-dbt` maps each model to an asset; dbt is an extra, not a dependency: `dagster-dbt[dbt-core]` pins dbt-core 1.x (`<1.13`), `dagster-dbt[dbt]` pulls dbt v2 (PyPI metadata of dagster-dbt 0.29.35, 2026-12-18). dbt tests become asset checks.

## 5. Dependencies and triggers
| Need | Airflow 3 | Dagster |
|---|---|---|
| Run after another pipeline's data lands | asset-aware scheduling (`schedule=[Asset("s3://.../orders")]`) | asset dependency + eager automation |
| Wait for an external file/table | deferrable sensor (`deferrable=True` where supported) with `timeout` | sensor with cursor |
| Fan out per customer/table | dynamic task mapping (`.expand()`), capped `max_active_tis_per_dag` | dynamic partitions / multi-asset |
| Cross-team contract | publish an asset + freshness expectation | `FreshnessPolicy` + asset checks |
- Every sensor has a timeout and a failure path; an infinite poke holds a worker slot (use deferrable sensors on Airflow).
- Cap fan-out concurrency (pools in Airflow) so 500 mapped tasks do not open 500 warehouse sessions.

## 6. Quality gates that stop bad data, not just report it
Order per run: source freshness -> load -> volume (row count vs trailing 7-day median, fail beyond e.g. +-50% unless explained) -> keys (`unique`, `not_null`) -> reconciliation (count and money sum vs source) -> publish (swap/merge into the consumer table). A failed gate leaves consumers on yesterday's good data. Alert with the interval, the check, observed vs expected, and the runbook link.

## 7. Operating it
- Retries: 2-3 with exponential delay for transient warehouse/API errors; zero for logic errors (they fail identically). Task timeouts below the next schedule tick.
- One DAG per data product, owners in tags; failure alerts go to the owner, not a shared channel nobody reads.
- Keep DAG files import-cheap: no warehouse/API calls at parse time (the DAG processor parses them constantly).
- Secrets via connections/secret backends, never in DAG code; per-environment connections so dev cannot write prod.
- Measure: run duration per interval, queue time, data freshness at the consumer (the SLO that matters), cost per run.

## 8. Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Airflow 3 daily DAG succeeds with 0 rows | trigger timetable: zero-length data interval | explicit `CronDataIntervalTimetable` or `interval=` |
| `KeyError: 'execution_date'` / template renders empty | removed context keys | `logical_date`, `data_interval_*` |
| DAG did not catch up after pause | `catchup` now False by default | backfill the gap explicitly |
| Backfill starved daily runs | backfill `max_active_runs` too high | lower it; run backwards; off-peak window |
| Backfill doubled totals | non-idempotent task (append) | merge/overwrite per interval; prove with a rerun test |
| Downstream ran on bad data | non-blocking checks, or no result emitted | blocking checks that always emit; publish step after gates |
| Scheduler slow, DAG parse timeouts | network/DB calls at import time | move to task runtime |
| Task cannot query metadata DB after upgrade | Airflow 3 forbids DB sessions in tasks | REST API v2 / Task SDK |

## Sources
- Upgrading to Airflow 3 - https://airflow.apache.org/docs/apache-airflow/stable/installation/upgrading_to_airflow3.html
- Airflow timetables - https://airflow.apache.org/docs/apache-airflow/stable/authoring-and-scheduling/timetable.html
- Airflow backfill - https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/backfill.html
- Dagster asset checks API - https://dagster.io/docs/api/dagster/asset-checks
