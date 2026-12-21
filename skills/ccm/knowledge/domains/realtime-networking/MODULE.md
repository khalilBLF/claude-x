# Realtime features and network code

> Load when: WebSocket/SSE/WebTransport/WebRTC code or config (`ws`, `socket.io`, Phoenix Channels, SignalR, `EventSource`, `RTCPeerConnection`, LiveKit, mediasoup, coturn, Yjs, Automerge), chat, presence, rooms, live cursors, reconnect/resume, Redis/NATS fan-out, proxies dropping connections, TCP/UDP sockets, HTTP/2-3, gRPC streaming. Skip when: architecture choice only, plain REST (`backend`), MQTT firmware (`embedded-iot`), voice pipelines (`speech-voice`), game state sync (`multiplayer-netcode`). Verified: 2026-12-21.

Transport choice and CRDT-vs-OT: `../architecture/concurrency-realtime.md`; this module is the implementation layer.

## Inspect first
1. Versions: `npm ls ws socket.io socket.io-client @socket.io/redis-adapter yjs @hocuspocus/server mediasoup`; Socket.IO client and server majors must match.
2. Every hop (CDN, platform proxy, LB, nginx/Caddy) has its own idle timeout and Upgrade handling: read `nginx.conf`/`Caddyfile`/`fly.toml`/`render.yaml`.
3. Instance count and cross-instance fan-out (Redis/NATS/Postgres adapter); one instance in dev hides every fan-out bug.
4. Auth at connect: where the token comes from (cookie, `Sec-WebSocket-Protocol`, query string), how expiry is handled on a live socket.
5. Message contract: typed envelope with `type`, `id`, `seq`, or ad-hoc strings? Does client reconnect resume from a cursor?
6. Serverless host? Vercel/Netlify functions cannot hold WebSockets: managed service (`managed-edge-realtime.md`) or a long-running process.
7. WebRTC: `iceServers` config, TURN on TCP/TLS 443?, `chrome://webrtc-internals` dumps.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Node WS server | `ws` 8.23 (2026-12-19) with `noServer` + own upgrade handler | uWebSockets.js for very many sockets per box (native) |
| Rooms, acks, fallback, Redis scaling | Socket.IO 4.8.4 (2026-09) | Raw `ws` for non-browser clients |
| Node WS client | global `WebSocket` (stable since Node 22.4) | `ws` for custom headers/agents |
| Python / Elixir / .NET | Starlette `WebSocket` or `websockets`; Phoenix Channels; SignalR | Django Channels in Django |
| Server push only | SSE with `id:` + heartbeat comment | WebSocket when the client sends often |
| Heartbeat | ping 25 s, dead after 2 missed | 15 s on aggressive NAT |
| Reconnect | full jitter, base 1 s, cap 30 s, reset after 60 s stable | |
| Fan-out | Redis pub/sub if Redis runs; Redis Streams/NATS JetStream for replay | Postgres `LISTEN/NOTIFY`: low volume, < 8000-byte payloads |
| WebRTC media | SFU: LiveKit (server 1.x, Agents 1.9) or mediasoup v3 (3.34) | P2P mesh for 2-3 peers only |
| TURN | coturn with time-limited REST credentials, UDP 3478 + TLS 443 | Managed TURN |
| Collaborative text | Yjs 13.6 (v14 only as pre-release tags) + Hocuspocus 4.11 (Node 22+) | Automerge 3.6 for JSON docs with history |
| WebTransport | Baseline since Safari 26.4 (March 2026); keep a WebSocket fallback | Datagrams/media where you own both ends |

## Rules
1. Authenticate in the HTTP upgrade, before `handleUpgrade`; a socket authenticated after opening lets anonymous clients hold resources.
2. No long-lived tokens in WS/SSE URLs (proxy and CDN logs); use the SameSite session cookie or a one-time 30-60 s ticket. Socket.IO: `auth: { token }` travels in the handshake packet, `query` lands in the URL.
3. Check `Origin` against an allowlist; browsers send cookies on cross-site WebSocket, and CORS does not apply (CSWSH). Go: never `CheckOrigin` returning `true` (gorilla) or `InsecureSkipVerify` (coder/websocket).
4. Re-authorize on every room join and on token expiry; close with an app code (4000-4999, e.g. 4001 `token_expired`) so the client refreshes instead of looping.
5. Validate every inbound frame against a schema and a size cap (`maxPayload` in `ws`, default 100 MiB: lower it to what the protocol needs).
6. Send heartbeats from the server and also time out on the client; TCP will not tell either side that a phone went into a tunnel.
7. State-changing messages carry a client id (dedupe), streams a sequence number (resume); delivery is at-least-once, handlers idempotent.
8. Bound every per-connection send queue (`ws.bufferedAmount`, Socket.IO `volatile` for droppable updates); on overflow coalesce to latest state or disconnect the slow consumer.
9. Fan out through a broker, never by looping over "all instances". Publish to per-room channels, not one global channel every node filters.
10. Disconnects are normal (deploys, CDN releases, autostop): clients resync from snapshot + cursor; nothing important lives only in socket memory.
11. Drain on SIGTERM: stop accepting, send a close (1012 service restart or 1001 going away), wait up to the platform grace period, then exit.
12. Do not trust presence or "online" flags for authorization, billing or locks; they are leases.
13. WebRTC always ships TURN with TCP/TLS 443 fallback; mobile and corporate networks block UDP often enough to break STUN-only.
14. Version payloads (`v` field) and only add fields; old tabs stay open for days.

**Expert moves:**
- Chat: server `seq` per conversation + `client_msg_id` unique index = ordering, gaps, retry dedupe (`chat-presence-systems.md`).
- Receipts and unread as per-member cursors (`last_read_seq`), never per-message rows; batch cursor writes.
- Small rooms fan out on write; large channels fan out on read to current viewers; consistent-hash a conversation to one instance to coalesce reads.
- Presence per connection with TTL, publish transitions only, debounce offline 10-30 s, subscribe to on-screen users only.
- Push offline users after a short delay, cancelled if read elsewhere; collapse per conversation.
- Load-test reconnect storms after a deploy, not only steady state.

## Patterns
`ws` with auth at upgrade, heartbeat and backpressure:
```js
import { WebSocketServer } from 'ws';
const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
server.on('upgrade', async (req, socket, head) => {
  if (!ALLOWED_ORIGINS.has(req.headers.origin)) return socket.destroy();
  const user = await userFromCookie(req).catch(() => null);
  if (!user) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); return socket.destroy(); }
  wss.handleUpgrade(req, socket, head, (ws) => { ws.user = user; wss.emit('connection', ws, req); });
});
wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (data, isBinary) => handle(ws, data, isBinary)); // schema-validate inside
});
const beat = setInterval(() => wss.clients.forEach((ws) => {
  if (!ws.isAlive) return ws.terminate();
  ws.isAlive = false; ws.ping();
}), 25_000);
wss.on('close', () => clearInterval(beat));
function send(ws, msg) {
  if (ws.bufferedAmount > 1_000_000) return ws.close(4008, 'slow_consumer');
  ws.send(JSON.stringify(msg));
}
```

Client reconnect with full jitter and resume cursor:
```js
let attempt = 0, lastSeq = 0;
function connect() {
  const ws = new WebSocket(`${URL}?since=${lastSeq}`); // cursor only, never a token
  ws.onopen = () => { setTimeout(() => { attempt = 0; }, 60_000); };
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.seq <= lastSeq) return; lastSeq = m.seq; apply(m); };
  ws.onclose = (e) => {
    if (e.code === 4001) return refreshTokenThen(connect);
    const cap = Math.min(30_000, 1000 * 2 ** attempt++);
    setTimeout(connect, e.code === 1012 ? Math.random() * 1000 : Math.random() * cap);
  };
}
addEventListener('online', () => connect()); // plus a client-side idle timeout
```

nginx in front of WebSocket and SSE:
```nginx
map $http_upgrade $connection_upgrade { default upgrade; '' close; }
location /ws/ {
  proxy_pass http://app; proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection $connection_upgrade;
  proxy_read_timeout 120s;   # default 60s closes quiet sockets; heartbeat must be shorter
}
location /events/ { proxy_pass http://app; proxy_buffering off; proxy_cache off; gzip off; }
```

Fan-out: Socket.IO `@socket.io/redis-adapter` (`createShardedAdapter` needs Redis 7+; sticky sessions still required for polling) or the Redis Streams adapter when you need `connectionStateRecovery`. Raw `ws`: nodes subscribe to `room:<id>` channels they have members for; last N messages per room in a Redis Stream for catch-up.

SSE through proxies: `text/event-stream`, `Cache-Control: no-cache`, `X-Accel-Buffering: no`, `: ping` comment every 15-25 s, `id:` per event, replay from `Last-Event-ID`, no compression middleware.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Sockets close every ~60 s when idle | nginx `proxy_read_timeout` 60 s default, ALB 60 s idle, HAProxy `timeout tunnel` | Server ping < shortest idle timeout; raise proxy timeout |
| Handshake 400/426, or Socket.IO stuck on polling | Proxy drops `Upgrade`/`Connection` headers or uses HTTP/1.0 | `proxy_http_version 1.1` + header map; CDN WebSocket toggle |
| Socket.IO "Session ID unknown" with >1 instance | Polling requests hit different instances | Sticky sessions, or `transports: ['websocket']` |
| Users on instance A miss messages from B | No adapter/broker | Redis/NATS fan-out; 2 instances in tests |
| Close code 1006, no reason | Died without a close frame (proxy kill, network loss, crash) | Proxy/platform logs; heartbeat; not an app error code |
| Server melts on reconnect after deploy | Socket loss + no jitter = thundering herd | Full jitter; 1012 close + short random delay; staged deploy |
| Memory climbs with a few bad clients | Unbounded send buffers to slow consumers | Cap `bufferedAmount`, coalesce, disconnect 4008 |
| Mobile clients look online but get nothing | Dead TCP after radio sleep; no client-side timeout | Client idle timeout; reconnect on `online`/`visibilitychange` |
| SSE events arrive in bursts or only at the end | Proxy buffering or gzip middleware | `X-Accel-Buffering: no`, `proxy_buffering off`, skip compression |
| 7th tab never connects (SSE) | HTTP/1.1 ~6 connections per origin | HTTP/2; share via `BroadcastChannel`/`SharedWorker` |
| Duplicate chat messages after reconnect | Client resends without id; server replays overlap | Client message ids + server dedupe; `seq <= last` ignored |
| Revoked user keeps receiving updates | Auth only at connect | Recheck on expiry; server closes with 4001 |
| Video works on Wi-Fi, fails on 4G/office | No TURN, or TURN only on UDP | TURN over TCP and TLS 443 (`webrtc.md`) |
| Socket.IO state recovery never recovers | Redis pub/sub adapter lacks it, or no event sent yet | Redis Streams/Mongo adapter; send an initial event |
| Cloudflare drops quiet sockets or 524 | Idle close; Cloudflare restarts on releases | Heartbeat ~30 s; reconnect |
| Browser gRPC bidi stream will not work | Browsers lack HTTP/2 trailers access for bidi gRPC | gRPC-Web/Connect server streaming, or WebSocket |

## Security
- Hijacking and token leaks: rules 1-3 (`EventSource` cannot set headers: cookie or one-time ticket).
- Authorization per message: a user who joined room A can still send `{room: "B"}`; check membership on every write, not only at join.
- DoS: `maxPayload`, per-connection rate limit (token bucket), max connections per user/IP, max rooms per socket, `perMessageDeflate` off or bounded.
- TURN abuse: time-limited credentials, `--denied-peer-ip` for private ranges, never `--allow-loopback-peers` in production; otherwise it relays into your network.
- Sync servers: authorize each document in `onAuthenticate`; clients can name any doc.

## Performance
Measure first: connections per instance, messages/s, p95 end-to-end latency (`sentAt`), event-loop lag (`monitorEventLoopDelay`), `bufferedAmount`.
- Serialize once per broadcast, not per recipient.
- Batch high-frequency updates (cursors, positions) to 10-30 Hz and send latest-state, not every delta.
- Per-socket memory dominates at scale; keep `perMessageDeflate` off unless bandwidth-bound (ws warns of memory fragmentation).
- OS limits (`ulimit -n`, proxy ephemeral ports): `websocket-scaling.md`.

## Verify
| Check | How | Verdict |
|---|---|---|
| Handshake and auth | integration test: no cookie -> 401, bad Origin -> rejected, valid -> open | PASS/FAIL |
| Protocol | test client sends malformed, oversized, wrong-room messages | server stays up, rejects correctly |
| Resume | kill mid-stream, reconnect with `since=seq`: no gap, no duplicate | PASS/FAIL |
| Fan-out | two app instances + Redis in test; client on A receives publish from B | no Redis/Docker in sandbox -> NOT_RUN(unavailable) |
| Heartbeat | fake timers: silent client terminated after 2 intervals | PASS/FAIL |
| Slow consumer | client that never reads; server memory bounded, socket closed 4008 | PASS/FAIL |
| SSE through proxy | `curl -N -H 'Accept: text/event-stream' <url>` shows events and pings live | PASS/FAIL |
| Load | k6 or Artillery WebSocket scenario (check its WS module); ramp connections, watch p95 and memory | budget met or FAIL |
- Bug fixes: failing protocol test first (`kit/redgreen.mjs`); probes: `kit/probe.mjs --domain realtime-networking`.
- Real mobile networks, TURN relaying and CDN behavior are NOT_RUN(unavailable) here; give the user `chrome://webrtc-internals` steps.

## Review checklist
- [ ] Auth and Origin checked during upgrade; no token in URL.
- [ ] Every inbound message schema-validated, size-capped, rate-limited, room membership checked.
- [ ] Server ping below every idle timeout on the path; client dead-connection timeout.
- [ ] Reconnect uses full jitter and resumes from a cursor; handlers idempotent.
- [ ] Per-connection send buffer bounded with a defined overflow action.
- [ ] Fan-out works with 2+ instances; tested.
- [ ] SIGTERM drain: close code, wait within grace period.
- [ ] SSE unbuffered, uncompressed, heartbeat, `id:` resume; WebRTC TURN on TLS 443 with ephemeral credentials.
- [ ] Payloads versioned; old clients tolerated.

## Go deeper
- `websocket-scaling.md`: open for proxy/LB/platform timeout tables, fan-out with Redis/NATS/Postgres, graceful drain, OS limits, raw networking (TCP/UDP, framing, keepalive, HTTP/2-3, gRPC streaming, long polling).
- `webrtc.md`: open for signaling, ICE/STUN/TURN and coturn config, SFU choice (LiveKit, mediasoup), simulcast, data channels, debugging with webrtc-internals.
- `crdt-sync.md`: open for Yjs/Hocuspocus/Automerge implementation, persistence and compaction, awareness/presence, auth hooks, offline op queues.
- `managed-edge-realtime.md`: open for Durable Objects (hibernation), Supabase Realtime (limits, channel RLS, DB broadcast, Postgres Changes limits), hosted pub/sub.
- `chat-presence-systems.md`: open for chat products: ids and per-conversation seq, receipt/unread cursors, fan-out by size, history storage, reconnect sync, typing/presence, push handoff, attachments, moderation, E2EE.

## Sources
- RFC 6455: https://www.rfc-editor.org/rfc/rfc6455
- nginx WebSocket proxying: https://freenginx.org/hg/nginx-site/file/tip/xml/en/docs/http/websocket.xml
- Node.js WebSocket client: https://nodejs.org/en/learn/getting-started/websocket
- ws API doc: https://raw.githubusercontent.com/websockets/ws/HEAD/doc/ws.md
- Socket.IO releases, state recovery, Redis adapter: https://github.com/socketio/socket.io/releases , https://socket.io/docs/v4/connection-state-recovery , https://socket.io/docs/v4/redis-adapter/
- Cloudflare WebSockets and limits: https://developers.cloudflare.com/network/websockets/ , https://developers.cloudflare.com/fundamentals/reference/connection-limits/
- Render: https://render.com/docs/websocket ; Fly: https://fly.io/learn/websockets-workers-cron.md
- Safari 26.4 (WebTransport): https://webkit.org/?p=17862
- Yjs npm: https://registry.npmjs.org/yjs/latest ; Hocuspocus 4: https://tiptap.dev/blog/release-notes/hocuspocus-4-stable-release ; Automerge: https://automerge.org/blog/2026-august/
- Discord message storage: https://discord.com/blog/how-discord-stores-trillions-of-messages
