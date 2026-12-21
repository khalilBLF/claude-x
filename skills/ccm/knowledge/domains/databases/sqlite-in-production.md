# SQLite in production: settings, locking, migrations, backups

> Read when: SQLite is the main database of a web app, desktop, mobile, POS or offline-first client; `database is locked` / `SQLITE_BUSY`; the `-wal` file keeps growing; backing up or replicating a live SQLite file (Litestream, libSQL/Turso, Cloudflare D1, LiteFS); migrating an SQLite schema; choosing SQLite vs Postgres. Verified: 2026-12-19 against sqlite.org (transactions, WAL pages).

## 1. When it is the right server database
- One machine, one writer at a time, data fits on local disk: SQLite removes the network hop, the pool and an ops dependency. Many reads, modest write rate with short write transactions is the sweet spot; measure your own write mix before promising numbers.
- Not on network filesystems: WAL needs shared memory between processes on one host, so NFS/EFS/SMB volumes and "two containers mounting one file" break locking. One replica, a persistent local volume.
- Pick Postgres instead when you need several app servers writing, row-level security, rich concurrent writes, or managed HA (`postgres.md`).

## 2. Open every connection the same way
Some settings live in the file, most are per connection; set them in one `open()` helper:
```sql
PRAGMA journal_mode = WAL;      -- persistent; readers no longer block the writer
PRAGMA busy_timeout = 5000;     -- per connection: wait for locks instead of failing at once
PRAGMA foreign_keys = ON;       -- per connection: OFF by default, so FKs are silently not enforced
PRAGMA synchronous = NORMAL;    -- in WAL: fast; the last commits may roll back after power loss
```
Keep `synchronous = FULL` for data where a lost last commit matters more than latency (ledgers, payments on a POS). Run `PRAGMA optimize` periodically (see the pragma docs for the variant your version recommends). Check settings at startup and refuse to run if `foreign_keys` reads 0.

## 3. Locking: why `busy_timeout` alone does not fix "database is locked"
- Transactions are `DEFERRED` by default: a transaction that starts with a `SELECT` holds a read snapshot; when it later writes, SQLite tries to upgrade, and if another connection has written meanwhile the write fails with `SQLITE_BUSY` (in WAL: `SQLITE_BUSY_SNAPSHOT`). Waiting cannot help, because the snapshot is stale.
- Fix: start every transaction that may write with `BEGIN IMMEDIATE` (in WAL, `IMMEDIATE` and `EXCLUSIVE` behave the same). It takes the write lock up front, so `busy_timeout` can do its job.
  - better-sqlite3: `db.transaction(fn).immediate(args)`.
  - Python `sqlite3`: the legacy default opens a deferred transaction implicitly before DML; use `isolation_level=None` and issue `BEGIN IMMEDIATE` yourself, or Python 3.12+ `autocommit` control with explicit begins.
  - ORMs: check what they emit (`BEGIN` is deferred).
- One writer: route all writes through a single connection (or a mutex/queue) and give reads their own connections. Most "locked" reports come from many pooled connections fighting for the write lock.
- Keep write transactions milliseconds long: no HTTP calls, no file uploads, no user think time inside.

## 4. WAL growth and checkpoints
- The WAL is merged back into the database by checkpoints, automatically once it reaches 1000 pages (about 4 MB at the default page size).
- A reader that never finishes (an open cursor/iterator, a long report, a leaked transaction) stops checkpoints from completing: the WAL grows without bound and reads slow down. Close statements, finish read transactions, and run heavy reports on a backup copy.
- Monitor the `-wal` file size; in a quiet window `PRAGMA wal_checkpoint(TRUNCATE)` resets it.
- Never delete `-wal`/`-shm` files by hand while the database is in use: committed data may live only in the WAL.

## 5. Schema rules that differ from Postgres
| Topic | SQLite reality | Do |
|---|---|---|
| Types | Flexible typing: a column declared INTEGER happily stores `'abc'` | `CREATE TABLE ... STRICT` (3.37+) on new tables; add `CHECK` constraints |
| Keys | `INTEGER PRIMARY KEY` aliases the rowid; `AUTOINCREMENT` only prevents id reuse and costs extra writes | Plain `INTEGER PRIMARY KEY` unless reuse is a real problem; UUIDv7 text if ids leave the device |
| Dates | No date type | One convention everywhere: ISO-8601 UTC text or Unix integer, never both |
| Money | REAL is binary float | Integer minor units |
| JSON | `json_*` functions built in; binary JSONB storage since 3.45 | Real columns for fields you filter on; expression indexes on `json_extract` otherwise |
| Case/accents | `NOCASE` and `LIKE` case folding are ASCII-only: Arabic and other scripts are not folded | Store a normalized search column (see `../arabic-rtl-i18n/MODULE.md`) or use FTS5 |
| ALTER TABLE | Add/rename/drop column exist; no change of type or constraints in place | 12-step rebuild: new table, copy, drop, rename, inside a transaction with `foreign_keys` off, then `PRAGMA foreign_key_check` |

Migration tools (Drizzle, Prisma, Alembic batch mode, Django) generate table rebuilds for many changes: read the generated SQL, because a rebuild copies the whole table and can drop data if a column mapping is wrong. Back up before running it on a real device fleet.

## 6. Backups and replication
- Never `cp` a live database file: the copy can miss WAL contents or be torn. Use the online backup API (`sqlite3 app.db ".backup backup.db"`, driver `backup()` methods) or `VACUUM INTO 'snapshot.db'` (compacted copy).
- Continuous: Litestream streams WAL changes to object storage for point-in-time restore (follow its docs on checkpoint settings). LiteFS and libSQL/Turso embedded replicas replicate to other nodes; Cloudflare D1 offers SQLite semantics as a service. Each has its own consistency model and limits: read the provider docs before assuming read-your-writes.
- Restore drill: restore to a scratch path, `PRAGMA integrity_check`, row counts, open with the app. A backup never restored is a hope.
- Offline clients (mobile, POS): the local file is not the source of truth for money. Sync through an outbox of operations with idempotent ids (`../pwa-offline/MODULE.md`, `../architecture/concurrency-realtime.md`).

## 7. Tests
- `:memory:` creates a separate database per connection: a pool of 5 sees 5 empty databases. Use one connection, a shared-cache URI, or a temp file per test.
- Tests on SQLite say nothing about Postgres-only behaviour (locking, `ON CONFLICT` variants, JSON operators, RLS). If production is Postgres, run integration tests on Postgres.

## 8. Symptom -> first three checks
| Symptom | Check first |
|---|---|
| `database is locked` / `SQLITE_BUSY` under light load | Deferred transaction upgrading to write? `busy_timeout` set on every connection? Many writer connections? |
| `-wal` file in gigabytes | Long-lived reader or leaked statement; checkpoints blocked; backup tool holding a read |
| Orphan rows despite FOREIGN KEY clauses | `PRAGMA foreign_keys` never enabled on that connection |
| `'12a'` stored in a numeric column | Non-STRICT table, no CHECK |
| Lost recent writes after a crash | `synchronous` setting on a power-loss-prone device; app deleted `-wal` |
| Corrupt or empty restore | File copied while live; never tested restore |
| Works on one container, breaks on two | Shared volume over the network; two writers on one file |

## Sources
- SQLite transactions (`DEFERRED` default, upgrade failure, IMMEDIATE in WAL): https://sqlite.org/lang_transaction.html
- SQLite WAL mode (network filesystems, checkpoint starvation, 1000-page auto checkpoint, `synchronous=NORMAL`): https://sqlite.org/wal.html
- SQLite release history (STRICT, JSONB versions): https://sqlite.org/changes.html
