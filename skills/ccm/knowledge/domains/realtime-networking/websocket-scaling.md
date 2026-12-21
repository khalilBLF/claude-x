# Scaling WebSockets and network fundamentals

> Read when: sockets drop through a proxy/CDN/platform, you run more than one instance, plan capacity, drain on deploy, or write raw TCP/UDP, HTTP/2-3, gRPC streaming or long-polling code.

## Idle timeouts on the path (verified 2026-12 where marked)
| Hop | Behavior | What to do |
|---|---|---|
| nginx | closes if upstream sends nothing for `proxy_read_timeout` (default 60 s) (verified) | ping < 60 s or raise to 120-300 s on the WS location only |
| HAProxy | `timeout tunnel` governs upgraded connections; often set to 60 s in templates | set `timeout tunnel 1h` + app heartbeat |
| AWS ALB / NLB | ALB idle 60 s default (configurable); NLB TCP idle 350 s (facts from websocket.org guide) | heartbeat; raise ALB idle timeout |
| Cloudflare proxy | closes idle WebSockets after an unstated period (commonly observed ~100 s); restarts servers on code releases, killing sockets; Proxy Read Timeout 125 s (Enterprise-configurable), Proxy Idle 900 s, client HTTP/2 idle 400 s (verified) | ping every ~30 s; reconnect is mandatory |
| Render | no fixed WS timeout; sockets close when the instance is replaced; SIGTERM then 30 s grace, extendable to 300 s; LB assigns each new connection to a random instance (verified) | drain within the grace; no in-memory state assumptions |
| Fly Proxy | does not close idle WebSockets; deploys restart Machines and end connections; autostop sends close 1012 (verified) | handle 1012 with fast random retry; `auto_stop_machines = "off"` for always-on realtime |
| Vercel/Netlify functions | cannot hold a WebSocket | separate long-running service or managed realtime |
| Mobile carrier NAT | 30-120 s idle mappings typical | 25 s heartbeat; client timeout |
| Corporate proxies | may block `Upgrade` or kill long responses | WSS on 443 only; long-polling fallback (Socket.IO) |

Always use `wss://` on 443: many middleboxes kill or tamper with plaintext `ws://` upgrades.

## Graceful drain (Node)
```js
let draining = false;
process.on('SIGTERM', () => {
  draining = true;                       // readiness probe now fails
  server.close();                        // stop new HTTP + upgrades
  for (const ws of wss.clients) ws.close(1012, 'restart');
  setTimeout(() => process.exit(0), 25_000).unref(); // under the platform grace
});
server.on('upgrade', (req, socket) => { if (draining) socket.destroy(); });
```
Clients receiving 1012 reconnect after `random(0..1000) ms`; others use full jitter. Stagger instance restarts (rolling deploy) so only a fraction reconnects at once.

## Fan-out designs
| Broker | Delivery | Replay | Fits | Traps |
|---|---|---|---|---|
| Redis pub/sub | at-most-once, only to currently subscribed nodes | none | chat/presence when Redis already runs | a node that reconnects to Redis missed everything meanwhile; one global channel makes every node process every message |
| Redis sharded pub/sub (Redis 7+) | same, spread across cluster shards | none | Redis Cluster | needs `SSUBSCRIBE`-aware client; Socket.IO `createShardedAdapter` |
| Redis Streams | at-least-once with consumer groups, or fan-out reads with `XREAD` | `XADD ... MAXLEN ~ N` keeps a bounded log | resume after reconnect | trim the stream or memory grows; ids are the cursor |
| NATS core / JetStream | core: at-most-once, very fast; JetStream: persisted, acks, replay | JetStream | many services, many subjects, edge | JetStream needs storage planning; subject wildcards are an authorization surface |
| Postgres `LISTEN/NOTIFY` | delivered on commit to listening sessions | none | low volume when only Postgres exists | payload < 8000 bytes (send ids, fetch rows); needs a dedicated session connection, not a transaction-mode pooler (PgBouncer transaction mode breaks LISTEN) |
| Managed (Supabase Realtime, Ably, Pusher, Cloudflare Durable Objects) | vendor-defined | vendor-defined | small team, no ops | price per message/connection; check how RLS/auth applies to channels |

Room routing: node subscribes to `room:<id>` when its first local member joins and unsubscribes when the last leaves. Message envelope: `{v, room, seq, id, type, data, sentAt}`. Per-room `seq` comes from `INCR room:<id>:seq` or the stream id, never from a node clock.

Sticky sessions are only for transport continuity (Socket.IO long polling); they are not a delivery mechanism and break when instances are replaced.

## Capacity and OS limits
- Each socket = one file descriptor: raise `ulimit -n` (systemd `LimitNOFILE=`) above expected connections + headroom.
- A reverse proxy holds two sockets per client (client side + upstream); upstream connections from one proxy IP to one backend port are bounded by the ephemeral port range (`net.ipv4.ip_local_port_range`). Add backend IPs/ports or proxy instances when you approach ~tens of thousands per pair.
- Accept bursts after deploys: `net.core.somaxconn` and the server `backlog` bound the SYN/accept queue.
- Memory per idle socket is usually dominated by your own per-connection objects and TLS buffers; measure RSS at 1k, 10k connections and extrapolate.
- Node: one event loop per process; run one process per core (cluster or multiple instances) with a broker between them.
- Python: one worker per process with an async server (uvicorn); WebSocket handlers must never call blocking libraries.

## Long polling done right
- Hold the request open up to ~25 s (below the shortest proxy timeout), respond 204/empty on timeout, client immediately re-polls with its cursor.
- Return everything after the cursor in one response; cap batch size.
- Use it as a fallback, or as the primary channel when corporate networks block upgrades.

## Raw transport notes
- **TCP is a byte stream**, not messages: frame it yourself (4-byte length prefix, or newline-delimited JSON with a max line length). A single `read` can return half a message or three messages.
- **Nagle + delayed ACK** add up to tens of ms to small writes: `socket.setNoDelay(true)` (Node), `TCP_NODELAY` elsewhere, for interactive protocols. Batch writes yourself instead.
- **TCP keepalive** defaults are hours on Linux (`tcp_keepalive_time` 7200 s): useless for liveness. Use application heartbeats.
- **UDP** gives datagrams with loss, duplication and reordering; you add sequence numbers, acks for what matters, and pacing. Keep datagrams under ~1200 bytes to avoid IP fragmentation on typical paths. Use it for games/voice where late data is worthless; otherwise prefer QUIC.
- **Timeouts**: separate connect, idle/read and total deadlines; a TCP connect to a blackholed IP hangs until the OS gives up (often > 1 min).
- **DNS**: Node `dns.lookup` uses the libuv threadpool (default 4 threads) and does not cache; heavy outbound connects can stall on it. Reuse connections (keep-alive agents) and respect TTLs when you cache.
- **TLS**: terminate at the proxy, but keep `X-Forwarded-Proto`/`Forwarded` trusted only from that proxy. Self-hosted: automate renewal (Caddy, certbot); check SNI and full chain with `openssl s_client -connect host:443 -servername host`.
- **HTTP/2**: multiplexes streams over one TCP connection (removes the 6-per-origin SSE limit); head-of-line blocking at the TCP layer remains. WebSocket over HTTP/2 (RFC 8441) exists, but most stacks still use the HTTP/1.1 upgrade.
- **HTTP/3/QUIC**: UDP 443, no TCP head-of-line blocking, connection migration across networks; needs UDP open on the path and server support. WebTransport rides on it.
- **gRPC streaming**: HTTP/2 long-lived streams pin to one backend behind an L4 load balancer; use L7 (Envoy, nginx `grpc_pass`, cloud L7 LB) or client-side balancing. Set deadlines on every call and client keepalive pings within what the server allows (servers reject over-eager pings with `GOAWAY`/`too_many_pings`). Browsers get unary and server streaming only (gRPC-Web, Connect).
- **MQTT** for devices: QoS 1 + idempotent handlers, LWT, keepalive ~60 s; firmware side in `../embedded-iot/MODULE.md`. Bridge MQTT to browsers through the broker's WebSocket listener or your backend, never by exposing device topics publicly.

## Debugging connections
- Browser DevTools Network -> WS -> Messages shows frames; close code and reason appear in the `close` event.
- `curl -i -N -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: SGVsbG8sIHdvcmxkIQ==' https://host/ws` should return `101 Switching Protocols`; a 200/400/426 tells you which hop ate the upgrade.
- Close 1006 = no close frame (network/proxy/crash); 1001 going away; 1008 policy violation; 1009 message too big; 1011 server error; 1012 service restart; 4000-4999 are yours.
- Count reconnects per client per hour as a metric; a spike after a deploy or CDN change is the first signal of a timeout mismatch.

## Sources
- nginx WebSocket proxying: https://freenginx.org/hg/nginx-site/file/tip/xml/en/docs/http/websocket.xml
- Cloudflare connection limits: https://developers.cloudflare.com/fundamentals/reference/connection-limits/
- Render WebSockets: https://render.com/docs/websocket ; Fly WebSockets: https://fly.io/learn/websockets-workers-cron.md
- websocket.org timeout guide (facts only): https://websocket.org/guides/troubleshooting/timeout/
- Socket.IO Redis adapter (sharded, Redis 7+): https://socket.io/docs/v4/redis-adapter/
- RFC 6455 close codes: https://www.rfc-editor.org/rfc/rfc6455
