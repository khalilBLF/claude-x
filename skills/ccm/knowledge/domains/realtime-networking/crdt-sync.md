# CRDT collaboration and offline sync

> Read when: implementing collaborative editing or offline-first sync with Yjs, Hocuspocus, y-websocket, y-indexeddb or Automerge; persisting/compacting CRDT documents; presence cursors; authorizing documents.

When to use a CRDT at all (vs server-serialized ops) is decided in `../architecture/concurrency-realtime.md`. Stock, money, seat booking and anything with an invariant stay server-authoritative.

## Versions (npm, verified 2026-12-21)
- `yjs` 13.6.33 is `latest` (MIT); Yjs 14 is published only as pre-release tags of the same package (`next` 14.0.0-8, `beta` 14.0.0-16): a plain `npm i yjs@next` silently moves you to 14. Do not mix 13 and 14 documents or providers in one app; pin exact versions.
- Hocuspocus 4 stable (May 2026; server and provider 4.11.0): Node 22+, also runs on Bun/Deno/Cloudflare Workers; wire protocol compatible with v3 providers.
- `@automerge/automerge` 3.6.0 (2026-12-18); `@automerge/automerge-repo` 3.0.0 for sync and storage.

## Yjs model in one screen
- `const doc = new Y.Doc()`; shared types: `doc.getText('body')`, `doc.getMap('meta')`, `doc.getArray('items')`, `Y.XmlFragment` for ProseMirror/Tiptap.
- Every change emits a binary update: `doc.on('update', (update, origin) => ...)`. Updates are commutative and idempotent: apply in any order, any number of times (`Y.applyUpdate(doc, update)`).
- Sync = exchange state vectors (`Y.encodeStateVector`) and send the missing diff (`Y.encodeStateAsUpdate(doc, remoteStateVector)`).
- Group local edits in `doc.transact(() => {...}, origin)` so observers fire once and undo works per action; pass an `origin` to tell local from remote changes.
- `Y.UndoManager(type, { trackedOrigins })` undoes only the local user's changes.
- Awareness (`y-protocols/awareness`) carries cursors, selection, name, color: ephemeral, never persisted, expires when a client stops updating. Presence UI only.

## Server with Hocuspocus (v4)
```ts
import { Server } from '@hocuspocus/server';
import { Database } from '@hocuspocus/extension-database';
const server = new Server({
  port: 1234,
  async onAuthenticate({ token, documentName, connection }) {
    const user = await verifySession(token);            // throw = connection refused
    const role = await roleFor(user.id, documentName);  // per-document ACL
    if (!role) throw new Error('forbidden');
    if (role === 'viewer') connection.readOnly = true;
    return { user };                                     // becomes context in other hooks
  },
  extensions: [new Database({
    fetch: async ({ documentName }) => loadState(documentName),          // Uint8Array | null
    store: async ({ documentName, state }) => saveState(documentName, state),
  })],
});
server.listen();
```
- Check the installed version's hook payloads: in v4 `requestHeaders` is a web `Headers` (`.get('authorization')`), `request` is a web `Request`, and store hooks use `lastContext`/`lastTransactionOrigin`.
- Scale out with the Redis extension (cross-instance update relay); identify Redis-originated changes via structured transaction origins (`source: 'redis'`), not magic strings.
- Store is debounced by the server; treat it as a snapshot writer, and keep it idempotent.
- y-websocket server is the minimal alternative; it has no auth hooks: wrap the upgrade yourself.

## Persistence and compaction
- Two shapes: (a) snapshot only: store `Y.encodeStateAsUpdate(doc)` per document on debounce; (b) append-only update log: insert each update row, then compact.
- Compaction: load all rows, `Y.mergeUpdates(rows)` (or apply to a doc and re-encode), write one row and delete the merged ones in one transaction. Run when row count passes a threshold.
- Garbage collection (`doc.gc`, default on) drops deleted content but keeps small tombstone structs; documents grow with history. Turning gc off (needed for snapshots/version history) makes growth unbounded: budget storage and archive.
- Store a derived plain-text/JSON projection next to the binary state for search, previews and exports; never parse binary state in SQL.
- Back up the binary state like any other user data; test restore by loading into a fresh `Y.Doc`.

## Client wiring
```ts
const doc = new Y.Doc();
const local = new IndexeddbPersistence(`doc:${id}`, doc);     // y-indexeddb: offline cache
const provider = new HocuspocusProvider({ url: WS_URL, name: id, document: doc, token: getToken });
provider.on('synced', () => enableEditor());                   // avoid showing an empty doc first
```
- Bind editors through official bindings (`y-prosemirror`/Tiptap Collaboration, `y-codemirror.next`, `y-monaco`); do not diff text yourself.
- Load from IndexedDB first, then sync; show an explicit "offline, changes saved on this device" state.
- On logout, clear the IndexedDB database for that user: CRDT caches hold full document content.
- Token refresh: pass a function, and close/reconnect on 4001-style auth failures.

## Automerge notes
- JSON-like documents with full history; good for app state (lists, records) and local-first apps; `automerge-repo` gives storage adapters (IndexedDB, filesystem) and network adapters (WebSocket, BroadcastChannel).
- Every change is retained: plan document size; split large collections into many documents with links rather than one giant doc.
- Use `Automerge.view`/history for audit-style "who changed what"; still enforce authorization at the sync server.

## Offline op queues without CRDT
For forms, carts, orders and POS (server-authoritative):
1. Write the op locally (`{opId: uuid, type, payload, createdAt}`) and apply optimistically.
2. Sync in order with retries + backoff; server applies each `opId` once (unique constraint) and returns the canonical result.
3. On rejection, roll back that op and show why; never silently drop.
4. Pull server changes since a cursor after pushing.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Text duplicated after reconnect | editor content set from DB/HTML on load and also synced from Yjs | Yjs is the only source; initialize content only when the doc is empty server-side |
| Doc grows to many MB | update log never compacted; gc off | compaction job; keep gc on unless versioning |
| Edits vanish for other users only | two instances without Redis extension | add Redis relay; test with 2 instances |
| Viewer can still edit | ACL checked in UI only | `connection.readOnly = true` server-side |
| "Unexpected end of array" / decode errors | mixing Yjs majors, or two copies of `yjs` bundled | single `yjs` version (`npm ls yjs`), dedupe in bundler |
| Cursors of departed users linger | awareness not cleared on disconnect | rely on awareness timeout; remove state on `beforeunload` |
| Upgrade to Hocuspocus 4 breaks auth hook | `requestHeaders` now web `Headers` | `.get('authorization')` |
| Data lost on server restart | store debounce never fired before exit | flush on SIGTERM; shorter debounce; append-only log |

## Sources
- Yjs on npm: https://registry.npmjs.org/yjs/latest
- Hocuspocus authentication and upgrade guides: https://tiptap.dev/docs/hocuspocus/guides/authentication , https://tiptap.dev/docs/hocuspocus/getting-started/upgrade
- Hocuspocus 4 stable: https://tiptap.dev/blog/release-notes/hocuspocus-4-stable-release
- Automerge monthly update (versions): https://automerge.org/blog/2026-august/
