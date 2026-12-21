# Offline data and sync

> Read when: storing app data on the device (IndexedDB with `idb` or Dexie, OPFS, SQLite WASM), designing schema migrations, queuing writes while offline, replaying them safely, resolving conflicts, picking a sync engine, handling quota and eviction, or coordinating several tabs. Verified: 2026-12-19 (idb 8.0.4, dexie 4.4.7 on npm; WebKit storage policy pages).

## 1. Pick the storage
| Need | Storage | Notes |
|---|---|---|
| Tiny preferences (theme, last tab) | `localStorage` | synchronous, blocks the main thread, a few MB, strings only |
| Records, queues, blobs, offline catalog | IndexedDB (`idb` thin wrapper; Dexie for indexes, compound queries, `liveQuery`) | async, transactional, large quota |
| HTTP responses for offline pages/assets | Cache Storage (via the service worker) | keyed by request |
| Relational queries, joins, full-text offline | SQLite WASM on OPFS (Origin Private File System) in a worker | heavier download; best for data-heavy apps |
| Large files the user edits | OPFS (`navigator.storage.getDirectory()`) | sync access handles only in workers |
| Collaborative documents | CRDT (Yjs/Automerge) persisted to IndexedDB | see `../realtime-networking/crdt-sync.md` |

## 2. IndexedDB that survives releases
- Version every schema change; write the upgrade as an ordered ladder (`if (oldVersion < 2) ...; if (oldVersion < 3) ...`) so any old client can jump to current.
- Data transforms in an upgrade use the upgrade transaction (`transaction.objectStore(...)`); keep them short. Long migrations: mark data as "needs migration" and migrate lazily after open.
- `blocked` / `versionchange`: another tab holds an older connection. Close the DB on `versionchange` (`db.close()` and ask that tab to reload), otherwise the upgrade waits forever.
- Transactions auto-commit as soon as no request is pending when control returns to the event loop: never `await fetch()` or timers inside one. Pattern: read -> close -> network -> new write transaction.
- Use indexes for every query path (`createIndex('byUpdatedAt', 'updatedAt')`); `getAll(range, count)` and cursors with ranges for pagination.
- Keys: client-generated UUIDv7 (time-ordered) so records exist before the server sees them and sort by creation.
- Dexie: declare schema per version (`db.version(3).stores({ notes: 'id, updatedAt, [folderId+updatedAt]' }).upgrade(tx => ...)`); `liveQuery` makes UI reactive to local writes from any tab.
- Test migrations: `fake-indexeddb` in Vitest/Jest; create a DB at each historical version with fixture data, open with the current code, assert data.

## 3. The outbox pattern
```
user action -> local write (entity + outbox op) in ONE transaction -> UI updates from local data
            -> flusher sends ops in order with Idempotency-Key = opId
            -> 2xx or "already applied": delete op, store server version
            -> network error/5xx/429: keep op, back off (1s, 2s, 4s ... cap 5 min, jitter)
            -> 4xx validation/permission: stop that op, mark entity "needs attention", show the user
```
- Ordering: ops for the same entity must replay in order; ops for different entities may run in parallel with a small cap.
- Server side: a dedupe table keyed by `(user_id, op_id)` with the stored result, so a replay returns the same answer (`../api-design/MODULE.md`).
- Triggers: app start, `online` event, `visibilitychange` to visible, after each new op, and Background Sync (`sync` event) in Chromium as a bonus.
- Never let the outbox grow silently: show a pending count and the oldest unsent age; alert in telemetry when it exceeds a threshold.
- IDs that the server rewrites (temporary -> permanent) force you to patch references in other ops; avoid by letting the client choose the permanent id.

## 4. Conflicts: choose per entity
| Entity type | Policy | Implementation |
|---|---|---|
| User's own notes/settings, single device mostly | Last writer wins per field | send changed fields with client timestamps; server keeps per-field `updated_at` (use server receive time if clocks are untrusted) |
| Shared records (orders, tickets) | Optimistic concurrency | send `version`; server rejects stale with 409 + current state; client shows a merge/resolve UI |
| Counters, inventory, money | Server-authoritative operations | send intents (`increment by 1`, `reserve 2`), never absolute values; server validates |
| Rich text, whiteboards, lists edited together | CRDT | Yjs/Automerge; not hand-rolled |
| Append-only logs (field reports, readings) | No conflict | unique client ids; server inserts |
Write the table for your app before coding; conflicts found in production are data loss reports.

## 5. Pulling changes down
- Delta sync: `GET /changes?since=<cursor>` returning upserts and tombstones (deletes) with a server-issued cursor (monotonic sequence, not client time).
- Tombstones are mandatory: without them deleted rows live forever on devices.
- Apply a page of changes in one IndexedDB transaction and store the new cursor in the same transaction.
- Full resync path for when the cursor is too old (server returns 410): wipe and reload, preserving unsent outbox ops.
- Permissions change server-side: the delta must also remove records the user can no longer see.

## 6. Sync engines
When the app is offline-first at its core (field work, POS, notes, CRM on the road), a sync engine replaces hand-written outbox + delta code. Options in the ecosystem include PowerSync, ElectricSQL, Zero/Replicache, RxDB, Dexie Cloud and Triplit; they differ in backend (Postgres logical replication, own server, CouchDB-style), conflict model, licensing and hosting. Evaluate on: authorization model (row-level rules enforced server-side), partial replication (sync only the user's slice), schema migration story, behaviour with 10x your data on a low-end Android, and exit cost. Verify the current status and license of any engine before adopting it.

## 7. Quota, persistence and eviction
- `navigator.storage.estimate()` gives usage and quota; check before large downloads.
- Default mode is best-effort: the browser may evict under storage pressure, least recently used origin first. `navigator.storage.persist()` asks for persistent mode; Chromium grants based on engagement/installation, WebKit by heuristics such as being a Home Screen web app; Firefox may prompt.
- WebKit (Safari 17+): an origin may use up to about 60% of disk in browser apps (15% in other apps embedding WebKit), with an overall cap of 80% (20% for other apps); eviction is per origin, least recently used first, skipping origins with an active page or persistent mode.
- Safari's tracking prevention deletes all script-writable storage (IndexedDB, localStorage, service worker registrations and caches) for sites not interacted with in 7 days of Safari use; Home Screen web apps keep their own day count and should not lose first-party data. Treat browser-tab Safari storage as a cache, never the only copy.
- Handle `QuotaExceededError` on every write: drop expendable caches first, then tell the user.
- Blobs (photos taken offline): compress before storing, upload as soon as online, delete local copies after confirmed upload.

## 8. Multi-tab coordination
- One syncer: `navigator.locks.request('outbox-flush', { ifAvailable: true }, async (lock) => { if (lock) await flush(); })`.
- Fan out changes: `BroadcastChannel('db')` messages after writes; Dexie `liveQuery` handles this for you.
- Schema upgrades: listen for `versionchange` in every tab and close; otherwise one stale tab blocks all users' upgrades on that device.
- SharedWorker can own a single SQLite/IndexedDB connection for all tabs where supported; check support on iOS before relying on it.

## 9. Security of local data
- Anyone with the device or an XSS on the origin can read IndexedDB: no tokens, secrets or full card data; limit personal data to what offline use needs.
- Encrypting at rest with a key stored next to the data adds nothing; real protection needs a user-derived key (passphrase) and a recovery story.
- Logout wipes local databases and caches; shared/kiosk devices: offer "do not keep data on this device".
- The server re-validates every replayed op: offline clients can be modified.

## 10. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Upgrade never finishes | another tab blocking (`versionchange` not handled) | exception in upgrade ladder | upgrade awaiting network |
| Lost offline edits | ops deleted before 2xx | eviction (Safari 7-day, best-effort mode) | logout wiped outbox without warning |
| Duplicates on server | no idempotency key/dedupe table | opId regenerated on retry | two tabs flushing at once |
| Deleted items reappear | no tombstones | cursor saved before data applied | stale cache layer overwriting |
| App slow with big local data | missing index | huge objects in hot store | main-thread JSON parsing; move to a worker |

## Sources
- https://webkit.org/blog/14403/updates-to-storage-policy/
- https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/
- npm registry versions (idb 8.0.4, dexie 4.4.7) read 2026-12-19: https://registry.npmjs.org/
