# Managed and edge realtime: Durable Objects, Supabase Realtime, hosted pub/sub

> Read when: the app runs on serverless/edge (Vercel, Netlify, Cloudflare Workers) or Supabase and needs chat, presence, live updates or multiplayer rooms without running a WebSocket fleet; choosing between Durable Objects, Supabase Realtime and hosted pub/sub; or debugging limits, auth and bills on them. Self-hosted `ws`/Socket.IO stays in `MODULE.md` and `websocket-scaling.md`. Facts verified 2026-12-19; own words.

## Choose
| Need | Pick | Why | Watch |
|---|---|---|---|
| Rooms with server logic (game state, doc sync, rate limits per room) on Cloudflare | Durable Object per room + WebSocket Hibernation | one single-threaded owner per room, strong ordering, no fleet | duration billing when it cannot hibernate; per-object throughput |
| Supabase app: live rows, chat, presence | Supabase Realtime: Broadcast (+ Presence) | no extra infra, auth via RLS on `realtime.messages` | plan limits; revocation lag; Postgres Changes scaling |
| "Tell the browser a row changed" with few listeners | Supabase Postgres Changes | zero code on the write path | RLS check per subscriber per change; single-threaded |
| Fan-out to very many clients, no room logic | Hosted pub/sub (Ably, Pusher and similar) | global edge, presence, history built in | price per message and connection; vendor protocol |
| Server on Vercel/Netlify functions | any of the above; functions cannot hold sockets | | do not try long-polling loops in functions |

Rule of thumb: logic that must be serialized per room (who won, what the doc looks like) belongs in one owner (a Durable Object, or your own process); pure notification fan-out belongs in a broker.

## Cloudflare Durable Objects with WebSocket Hibernation
How it works: the Worker routes each room to one object (`env.ROOM.idFromName(roomId)`), the object accepts the socket with `this.ctx.acceptWebSocket(server)`, and the runtime may evict the object from memory between messages while keeping the sockets open. Handlers `webSocketMessage(ws, msg)` and `webSocketClose(ws, code, reason, wasClean)` run when traffic arrives.
```ts
import { DurableObject } from 'cloudflare:workers';
export class Room extends DurableObject {
  async fetch(req: Request) {                       // the Worker already checked auth and Origin
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);               // hibernatable; never server.accept()
    server.serializeAttachment({ userId: req.headers.get('x-user-id'), since: Date.now() });
    return new Response(null, { status: 101, webSocket: client });
  }
  async webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer) {
    const me = ws.deserializeAttachment();          // in-memory fields are gone after hibernation
    const out = JSON.stringify({ from: me.userId, body: validate(msg) });
    for (const peer of this.ctx.getWebSockets()) if (peer !== ws) peer.send(out);
  }
  async webSocketClose(ws: WebSocket, code: number, reason: string) { ws.close(code, reason); }
}
```
Facts that change designs:
- Hibernation evicts the object and resets in-memory state; the constructor runs again on the next event. Keep the constructor cheap and rebuild state from `ctx.storage` and socket attachments.
- `serializeAttachment` holds per-socket state across hibernation, up to 16,384 bytes serialized; store bigger data in storage and keep only its key. Changing the attached object does nothing until you call `serializeAttachment` again; attachments vanish when either side closes.
- No duration (GB-s) charges while hibernated. Anything that keeps the object awake keeps the meter running: pending `setTimeout`/`setInterval`, alarms, in-flight requests, and outgoing WebSockets (only incoming sockets hibernate; an outgoing one blocks eviction for up to 15 minutes).
- Protocol ping frames are answered automatically without waking the object or calling `webSocketMessage`: do not implement app-level ping/pong that wakes it every 25 s unless you need RTT. Clients still need their own dead-connection timeout.
- On a client Close frame, call `close()` in `webSocketClose` unless you already closed; 1006 has no frame to answer.
- Deploys: code updates disconnect hibernatable sockets in some update modes (immediate, or a deferred update hitting its max delay) and always disconnect non-hibernatable ones. Clients must reconnect with jitter and resume from a cursor, exactly as with your own servers.
- Validate and authenticate in the Worker before forwarding to the object: both Worker and object requests are billed, and the object should only see trusted, typed traffic.
- Batch tiny updates (cursor moves) into one frame every 50-100 ms; one object serves thousands of clients only if per-message work is small.
- Local dev: very old wrangler/Miniflare versions delivered events but did not hibernate; test billing-sensitive behavior on a real deploy.

## Supabase Realtime
Three features on one socket: **Broadcast** (ephemeral messages to a topic), **Presence** (shared state per client), **Postgres Changes** (logical replication of table changes).

Limits by plan (verified 2026-12; check before promising capacity):
| Limit | Free | Pro |
|---|---|---|
| Concurrent connections | 200 | 10,000 |
| Messages per second | 100 | 2,500 |
| Channel joins per second | 100 | 2,500 |
| Channels per connection | 100 | 100 |
| Presence keys per object | 10 | 10 |
| Broadcast payload | 256 KB | 3,000 KB |
| Postgres Changes payload | 1,024 KB | 1,024 KB |

**Authorization (private channels).** Create the channel with `config: { private: true }` and turn off "Allow public access" in Realtime settings; access is then decided by RLS policies on `realtime.messages`, using `realtime.topic()` for the channel name and `extension` (`'broadcast'` or `'presence'`) for the feature.
```sql
create policy "room members receive" on realtime.messages for select to authenticated
using ( extension in ('broadcast', 'presence')
  and exists (select 1 from public.room_members m
              where m.user_id = (select auth.uid()) and 'room:' || m.room_id::text = (select realtime.topic())) );
create policy "room members send" on realtime.messages for insert to authenticated
with check ( extension = 'broadcast'
  and exists (select 1 from public.room_members m
              where m.user_id = (select auth.uid()) and 'room:' || m.room_id::text = (select realtime.topic())) );
```
Permissions are evaluated at join and cached for the connection; they refresh on a new subscribe or when the client sends a new JWT. A removed member keeps receiving until the JWT expires: keep JWTs short, and on removal also broadcast a "kick" the client obeys and drop the membership row.

**Broadcast from the database** (the scalable way to publish row changes): a trigger calls `realtime.broadcast_changes(topic, event, operation, table, schema, new, old)` (`SECURITY DEFINER`, `set search_path = ''`), or call `realtime.send(payload, event, topic, private)` from SQL; `private` defaults to true. The server can also publish over REST (`POST /realtime/v1/api/broadcast/{topic}/events/{event}`). Client options: `broadcast: { self: true }` to echo to the sender (billed), `broadcast: { ack: true }` to resolve `send()` only after the server confirms.

**Postgres Changes caveats.**
- Processed on one thread to keep order: a bigger instance barely raises throughput.
- Every change is checked against every subscriber's RLS: 100 subscribers = 100 checks per write. Past roughly 3,000 concurrent subscribers on the same changes, Supabase recommends Broadcast.
- The table must be in the `supabase_realtime` publication, the role needs `select` and a matching RLS policy; otherwise inserts/updates silently never arrive.
- DELETE events bypass RLS: on an RLS table `old` carries only the primary key, even with replica identity full; DELETE filters need replica identity full. Do not put secrets in primary keys.
- Use filters and column lists so each client gets only what it renders.

**Delivery model.** Broadcast is fire-and-forget to whoever is subscribed now. Clients that were offline missed it: on (re)subscribe, fetch the current state (or rows newer than a cursor) over the normal API, then apply live events, de-duplicating by id and version.

## Hosted pub/sub (Ably, Pusher and similar)
- Auth: your server signs short-lived per-user tokens with channel capabilities; never ship the account secret.
- Use their history/rewind for catch-up instead of building replay, but keep your database as the source of truth.
- Model channel names so a capability can be scoped (`org:{id}:doc:{id}`), and do not publish from clients to channels others trust without server validation.
- Price is per message x recipient and per connection-minute: coalesce high-frequency updates and close idle tabs (`visibilitychange`).

## Patterns that hold on any provider
- Write path: commit to the database first, then publish (or publish from a DB trigger/outbox), so a message never announces data that does not exist.
- Every event carries `id`, `version` or `seq`, and the entity id: clients ignore stale versions and refetch on gaps.
- Presence is a hint (who is probably here), never an authorization or billing fact.
- Load-test the provider limits you will hit first (joins per second at a classroom start, messages per second during a live event), not only steady state.

## Symptom -> first three checks
| Symptom | Check first |
|---|---|
| Durable Object bill high with idle rooms | timers or alarms keeping it awake?; outgoing WebSocket open?; app-level ping waking it? |
| State lost randomly in a DO room | kept in memory only (hibernation evicted it)?; attachment changed without re-serialize?; constructor doing work? |
| Supabase private channel never joins | public access still allowed?; select/insert policy on `realtime.messages` matches `realtime.topic()`?; JWT set on the realtime client? |
| Inserts never arrive via Postgres Changes | table in `supabase_realtime` publication?; select grant + RLS policy?; filter typo? |
| Kicked user still sees messages | permissions cached until JWT expiry: shorten JWT, send kick event, re-check on rejoin |
| Realtime lags as users grow | Postgres Changes with many subscribers (use Broadcast)?; payload too large?; plan messages/s limit? |
| Messages lost after a deploy or reconnect | no catch-up fetch on subscribe?; no `seq`/version to detect gaps? |

## Sources
- https://developers.cloudflare.com/durable-objects/best-practices/websockets/
- https://developers.cloudflare.com/durable-objects/api/websockets
- https://supabase.com/docs/guides/realtime/limits
- https://supabase.com/docs/guides/realtime/authorization
- https://supabase.com/docs/guides/realtime/broadcast
- https://supabase.com/docs/guides/realtime/postgres-changes
