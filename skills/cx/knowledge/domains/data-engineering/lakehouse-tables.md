# Lakehouse tables: Iceberg and Delta in production

> Read when: creating or operating Apache Iceberg or Delta Lake tables (Spark, Flink, Trino, DuckDB, Snowflake/BigQuery reading them), choosing partitions or sort order, copy-on-write vs merge-on-read, compaction, snapshot expiry, orphan files, catalogs, schema or partition evolution, concurrent writers, GDPR deletes, slow planning or a small-files problem. Verified: 2026-12-19 (Iceberg 1.12.0).

## 1. Mental model that prevents most incidents
- A table is a pointer in a catalog to one `metadata.json`; every commit writes new metadata and swaps the pointer atomically (optimistic concurrency). Data files are immutable; deletes and updates create new files or delete files.
- Nothing is physically removed until snapshots are expired and unreferenced files cleaned up. A "deleted" customer row is still readable by time travel until then: GDPR erasure = delete + expire snapshots + (for merge-on-read) rewrite or purge.
- Every engine that reads the table must support every feature the table uses (format version, delete files, types). The slowest reader sets the ceiling.

## 2. Catalog
| Choice | Use | Trap |
|---|---|---|
| REST catalog (Apache Polaris, Lakekeeper, Unity Catalog, cloud offerings) | default for multi-engine access and credential vending | pick one catalog per table; two catalogs committing to the same path fork the history |
| Hive Metastore / Glue | existing estates | commit locks; keep one writer per table where possible |
| Hadoop/file-system catalog on object storage | never for concurrent writers | it relies on atomic rename, which S3-style stores do not provide |
| Path-based read of a `metadata.json` | quick inspection | reads a frozen snapshot; it never sees later commits |

## 3. Partitioning and layout
- Iceberg hidden partitioning: partition by a transform of a real column (`days(event_ts)`, `hours(event_ts)`, `bucket(16, user_id)`, `truncate(4, sku)`); queries filter on `event_ts` and prune without a derived `dt` column that users forget to filter on.
- Default target file size is 512 MB (`write.target-file-size-bytes`) and the Parquet codec is zstd. Partition so a typical partition holds at least several target-size files per day; otherwise you manufacture small files. Never partition by a high-cardinality key: use `bucket(N, key)` or a sort order (`ALTER TABLE t WRITE ORDERED BY ...`) so min/max statistics prune.
- Partition evolution (`ALTER TABLE ... REPLACE PARTITION FIELD days(ts) WITH hours(ts)`) changes only new writes; old files keep their spec and still prune. No rewrite needed; compaction can migrate old data later.
- Delta: for new tables prefer liquid clustering (`CLUSTER BY`) over Hive-style partitions plus Z-order; it can be changed without rewriting history.

## 4. Row-level changes: copy-on-write or merge-on-read
| | Copy-on-write | Merge-on-read |
|---|---|---|
| DELETE/UPDATE/MERGE writes | rewrites every data file touched | writes small delete files (v2 position or equality deletes; v3 deletion vectors) |
| Reads | fastest | merge deletes at read time until compacted |
| Fits | daily batch upserts touching few files | frequent small changes, CDC, streaming upserts |
| Must have | nothing extra | scheduled compaction and delete-file rewrites, or reads degrade week by week |

Iceberg on Spark: set `write.delete.mode`, `write.update.mode`, `write.merge.mode` explicitly per table (`copy-on-write` or `merge-on-read`) so the behaviour is a decision, not an engine default. Flink upserts produce equality deletes: cheap to write, expensive to read; compaction is mandatory.

Format v3 (supported in Iceberg 1.12 together with deletion vectors, row lineage, variant and column default values): upgrade `format-version` only after checking every reader (Trino, Snowflake, BigQuery, DuckDB, your Spark/Flink runtimes). The upgrade is one-way.

## 5. Maintenance schedule (Iceberg)
| Job | Cadence | Settings and traps |
|---|---|---|
| Compact data files: `CALL catalog.system.rewrite_data_files(table => 'db.t', where => 'event_ts >= ...')` | hourly to daily for streamed or MoR tables | restrict to recent partitions; `partial-progress.enabled` commits in groups so a conflict does not lose hours of work; `remove-dangling-deletes` drops delete files that no longer apply |
| Rewrite position deletes: `rewrite_position_delete_files` | with compaction on MoR tables | merges small delete files, drops entries for dead data files |
| Expire snapshots: `expire_snapshots(older_than => ..., retain_last => N)` | daily | retention = max(time-travel promise, longest-running reader or stream); this is where data files finally become deletable |
| Remove orphan files: `remove_orphan_files` | weekly | default age threshold 3 days; never shorter than the longest write job, or in-flight files are deleted and the table corrupts; a changed path scheme or authority (`s3` vs `s3a`) can make live files look orphaned |
| Rewrite manifests: `rewrite_manifests` | when planning is slow | many tiny manifests from streaming commits |
| Old metadata files | per table property | `write.metadata.delete-after-commit.enabled=true` (default false) with `write.metadata.previous-versions-max` (default 100) |

Delta equivalents: `OPTIMIZE` (compaction/clustering), `VACUUM` (deletes unreferenced files older than the retention, 7 days by default; going lower is blocked unless you disable the safety check, and breaks readers and streams older than it), `REORG TABLE t APPLY (PURGE)` to physically remove rows hidden by deletion vectors before a GDPR deadline.

Streaming writers commit once per checkpoint: a Flink job checkpointing every 10 s makes 8,640 snapshots and at least as many small files per day per writer. Use a 1-5 minute checkpoint interval for lake sinks and compact behind it.

## 6. Writes that stay idempotent
- Plain `INSERT INTO` / `append` from a retried Spark task or rerun job duplicates rows. Use `MERGE INTO` on the key, or overwrite exactly the interval's partitions.
- Spark `INSERT OVERWRITE` on Iceberg follows `spark.sql.sources.partitionOverwriteMode`: in the default static mode, an overwrite without a `PARTITION` clause replaces the whole table. Prefer the DataFrame v2 API: `df.writeTo("db.t").overwritePartitions()` (dynamic) or `.overwrite(condition)`.
- Concurrent writers retry on conflict; a long MERGE racing a compaction of the same partitions can fail repeatedly. Schedule compaction away from the partitions being written, or compact only partitions older than the lateness window.
- Flink to Iceberg is exactly-once per checkpoint; restarting from an old savepoint after commits went through can replay, so keep sinks keyed (upsert mode with equality fields) when that is possible.

## 7. Schema evolution
- Iceberg tracks columns by ID: rename is metadata-only and safe; drop then re-add the same name creates a new column (old values do not come back). Widening promotions (int to long, float to double, decimal precision up) are allowed; narrowing is not.
- Importing existing Parquet (`add_files`, `migrate`, `snapshot` procedures) from writers that did not store field IDs needs a name mapping (`schema.name-mapping.default`), or columns read as null after a rename.
- Delta needs column mapping mode `name` before renames or drops; enabling it upgrades the table protocol, which older readers then cannot read.
- Upstream schema drift: land raw as-is, evolve the curated table deliberately (`mergeSchema`/`accept-any-schema` only on raw tables).

## 8. Diagnose with metadata tables
```sql
-- small files: average and count per partition (Spark/Trino syntax varies slightly)
SELECT partition, count(*) AS files, avg(file_size_in_bytes)/1048576 AS avg_mb
FROM db.events.files GROUP BY partition ORDER BY files DESC LIMIT 20;
-- commit rate and who writes
SELECT committed_at, operation, summary['added-data-files'] FROM db.events.snapshots
ORDER BY committed_at DESC LIMIT 50;
-- delete-file debt on merge-on-read tables
SELECT content, count(*) FROM db.events.all_delete_files GROUP BY content;
```
Thresholds that should page someone: average file under 32 MB in hot partitions, more than a few thousand snapshots, delete files per data file growing day over day, planning time above a few seconds.

## 9. Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Queries get slower every week, storage keeps growing | no snapshot expiry or compaction | schedule section 5 jobs; alert on snapshot count and average file size |
| Table corrupt, "file not found" after cleanup | orphan cleanup with too short an age, or path scheme changed | keep the 3-day default or longer than the longest write; restore files from object versioning |
| Whole table replaced by one day of data | `INSERT OVERWRITE` in static mode without `PARTITION` | `overwritePartitions()` or dynamic mode; test on a copy |
| Duplicates after a job retry | append semantics | MERGE on key or partition overwrite; `unique` test downstream |
| Trino/Snowflake cannot read the table after an upgrade | format v3 or a new feature unsupported there | check readers before `format-version=3`; keep a v2 copy for laggards |
| Commit conflicts, writers fail at night | compaction and MERGE on the same partitions | partial progress, compact cold partitions, serialize writers per table |
| Deleted personal data still queryable | time travel and unexpired snapshots, deletion vectors not purged | expire snapshots, rewrite/purge, document the erasure path end to end |
| Renamed column reads as null after import | Parquet without field IDs | name mapping before import |
| Thousands of tiny files from a stream | checkpoint every few seconds, partition by hour plus key | longer checkpoints, coarser partitions, compaction |

## Sources
- Iceberg maintenance (expire snapshots, orphan files 3-day default, metadata properties, compaction, delete-file rewrites): https://iceberg.apache.org/docs/latest/maintenance/
- Iceberg table properties (target file size 512 MB, zstd): https://iceberg.apache.org/docs/latest/configuration/
- Iceberg 1.12.0 release notes (v3 features, Spark/Flink versions): https://iceberg.apache.org/releases/
