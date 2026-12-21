# Concurrency and realtime (deep file)

Open for: choosing async vs threads vs processes vs actors, locks and deadlocks, backpressure and pool sizing, WebSockets/SSE/WebRTC, presence, ordering, reconnection, collaborative editing, offline sync. Language-specific syntax lives in `../languages/` cards.

## Choose the concurrency model
| Workload | Model | Notes |
|---|---|---|
| Many concurrent I/O waits (HTTP, DB) | async/await event loop (Node, Python asyncio, Dart) or virtual threads/goroutines (Java 21+, Go) | never block the loop; one blocking call stalls every request |
| CPU-heavy work (PDF, image, hashing, reports) | worker threads/processes/isolates, or a job queue | Python default build: processes, not threads; Node: `worker_threads` |
| Shared mutable state with many writers | single owner (actor, GenServer, Swift actor, one goroutine) receiving messages | serializes access without locks; watch mailbox growth |
| Short critical sections on in-memory data | mutex/RWMutex | measure before RW locks; they are slower under write contention |
| Cross-process coordination | database (row locks, unique constraints, advisory locks) | not in-process locks: they do not span instances |

Sizing: Little's law, in-flight = arrival rate x latency. A pool of 10 DB connections at 50 ms per query serves about 200 queries/s; more threads than connections only adds queueing. Size DB pools for the database (Postgres handles tens to low hundreds of connections; use a pooler for serverless/many instances), not for the request count.

## Structured concurrency
- Child tasks live inside a scope that waits for them and cancels siblings on failure: `asyncio.TaskGroup`, Kotlin `coroutineScope`, Swift task groups, Go `errgroup`, Java `StructuredTaskScope` (still preview in Java 27: check the JDK before use), JS `Promise.all` + shared `AbortController`.
- Fire-and-forget only through a supervised mechanism (job queue, supervisor, hosted service) that logs failures.
- Cancellation is cooperative: check it in loops, pass tokens to I/O, release resources in `finally`/`defer`. A timeout around a call does not stop the work unless cancellation propagates.

## Locks and deadlocks
- Deadlock needs all four: mutual exclusion, hold-and-wait, no preemption, circular wait. Break circular wait with one global lock order (e.g. lock rows/accounts in ascending id order).
- Never hold a lock across network I/O, user callbacks or `await` of unknown duration.
- Database deadlocks: Postgres detects and aborts one transaction (`40P01`); retry the whole transaction, and update rows in a consistent order (`ORDER BY id` in `SELECT ... FOR UPDATE`).
- `SERIALIZABLE` transactions fail with `40001` under contention by design: wrap in a bounded retry loop.
- Stock decrement without races: `UPDATE products SET stock = stock - $n WHERE id = $id AND stock >= $n` and check the affected row count. No read-modify-write in application code.
- Livelock and starvation: add jitter to retries; use fair queues for multi-tenant work so one tenant cannot starve others.

## Backpressure
- Every queue, channel and buffer has a bound. When full: block the producer (in-process), reject with 429/503 + `Retry-After` (HTTP), or shed low-priority work. Unbounded queues turn overload into memory exhaustion and hour-long latencies.
- Bound fan-out: semaphores or limited worker pools (`p-limit`, `errgroup.SetLimit`, `asyncio.Semaphore`).
- Slow consumers in streaming: per-connection send buffers with a cap; on overflow drop, coalesce (send latest state) or disconnect.
- Watch queue age (oldest item), not queue length alone.

## Realtime transport choice
| Need | Use | Watch for |
|---|---|---|
| Server pushes updates (order status, dashboard, notifications) | SSE (`text/event-stream`) | auto-reconnect with `Last-Event-ID`; HTTP/1.1 browsers cap ~6 connections per origin (HTTP/2 fixes); proxies must not buffer (`X-Accel-Buffering: no` for nginx) |
| Bidirectional low-latency (chat, live POS sync, games) | WebSocket (RFC 6455) | auth on upgrade (cookie or short-lived token), heartbeats, LB idle timeouts, no auto-reconnect: you build it |
| Audio/video, P2P data | WebRTC | needs STUN and usually TURN (bandwidth cost); signaling over WebSocket |
| Low traffic, simple | polling with ETag/If-None-Match | cheapest to operate; fine at tens of seconds latency |
| Small team, Postgres/Supabase stack | managed realtime (Supabase Realtime, similar services) | check per-message and connection pricing and RLS enforcement on channels |

## Connection lifecycle (WebSocket/SSE)
1. Authenticate at connect; re-check authorization per channel subscribe; drop or downgrade when the session expires or the user loses access.
2. Heartbeat every 15-30 s (ping/pong or a comment line for SSE) to beat proxy idle timeouts and detect dead peers.
3. Reconnect with exponential backoff + full jitter; cap the delay; reset after a stable period. Thousands of clients reconnecting at once after a deploy is a self-inflicted outage without jitter.
4. Resume: every message carries a per-stream sequence number; client sends the last seen number on reconnect; server replays from a bounded log or tells the client to refetch a snapshot.
5. Graceful shutdown: stop accepting, tell clients to reconnect elsewhere, drain.
6. Horizontal scale: a pub/sub fan-out layer (Postgres `LISTEN/NOTIFY` for small loads, Redis pub/sub/streams, NATS) so any node can deliver to any client; sticky sessions are not a delivery mechanism.

## Ordering and duplicates
- Order exists only per stream/key: sequence numbers per room/order/document, not global timestamps.
- Clients apply messages idempotently (ignore seq <= last applied) and buffer gaps briefly before requesting a resync.
- Optimistic UI: client sends an op with a client-generated id; server echo with the same id confirms; rejection rolls back that op only.

## Presence
- Presence is approximate: heartbeat-based leases with TTL (e.g. 30-60 s), stored in memory/Redis, broadcast as diffs. Never use presence for authorization or billing.
- Multiple tabs/devices = multiple connections per user; aggregate by user id.

## Collaborative editing and offline sync
| Approach | When | Notes |
|---|---|---|
| Server-serialized ops (single writer per document/row) | forms, POS carts, orders, inventory | simplest; server is the referee; works with offline op queues |
| OT (operational transformation) | central-server text editors | correct transforms are hard; use an existing engine, never hand-roll |
| CRDT (Yjs, Automerge) | peer-to-peer or offline-heavy free-form collaborative data (rich text, whiteboards, notes) | Yjs and Automerge are MIT; tombstones grow documents; plan compaction; authorization still server-side |
- Counters and stock are not CRDT-friendly for business invariants (you cannot sell stock you do not have): keep them server-authoritative and sync ops, not states.
- Offline POS: local DB first, op log with client UUIDs, background sync with retry and backoff, server dedupes by op id, server returns canonical numbering (invoice numbers must be gap-checked per legal rules: check the Algerian invoicing requirement before designing numbering).
- Clock: never trust device time for ordering or legal timestamps; record both device time and server receive time.

## Tests that catch these bugs
- Concurrency: run the operation N times in parallel (e.g. 50 concurrent "buy last item"), assert invariants (stock never negative, one winner). Go: `-race`; Java: jcstress for low-level code; deterministic schedulers/fake clocks where available (`testing/synctest`, virtual time in coroutine tests).
- Realtime: disconnect mid-stream and resume; duplicate and reorder messages; expire the session while connected; 1,000 simulated reconnects with jitter; slow consumer.
- These are local simulations; real network partitions and mobile radio drops are NOT_RUN(unavailable) in a sandbox.

## Sources
- RFC 6455, The WebSocket Protocol: https://www.rfc-editor.org/rfc/rfc6455
- HTML Living Standard, Server-sent events: https://html.spec.whatwg.org/multipage/server-sent-events.html
- MDN, Using server-sent events: https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events (CC-BY-SA 2.5 text: facts only)
- Yjs docs: https://docs.yjs.dev/ (MIT) and Automerge: https://automerge.org/ (MIT)
- AWS Builders' Library, Avoiding insurmountable queue backlogs: https://aws.amazon.com/builders-library/avoiding-insurmountable-queue-backlogs/
- PostgreSQL docs, Explicit locking and deadlocks: https://www.postgresql.org/docs/current/explicit-locking.html
