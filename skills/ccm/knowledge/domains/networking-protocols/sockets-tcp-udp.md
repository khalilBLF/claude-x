# Sockets, TCP and UDP semantics

> Read when: writing or reviewing socket code in any language, decoding an errno, choosing close/shutdown behaviour, sizing listeners, designing a UDP protocol, or crossing NATs. Verified: 2026-12-19.

## 1. Timeouts by language (what you get if you set nothing)
| Runtime | Default | Set it with |
|---|---|---|
| Python `socket` | blocks forever | `socket.create_connection((h, p), timeout=5)` then `s.settimeout(30)`; asyncio: `asyncio.wait_for(...)` / `asyncio.timeout()` |
| Go `net` | `net.Dial` no timeout; reads block forever | `net.Dialer{Timeout}` + `DialContext(ctx)`; `SetReadDeadline` before each read (deadlines are absolute times, not durations) |
| Node `net` | no timeout | `net.connect({timeout})` or `socket.setTimeout(ms)`: the `timeout` event only notifies, you must `destroy()` |
| Java | `Socket.connect` blocks; `soTimeout` 0 = infinite | `connect(addr, ms)`, `setSoTimeout(ms)`; `HttpClient.newBuilder().connectTimeout(...)` |
| Rust tokio | none | `tokio::time::timeout(dur, fut)` around connect/read/write |
| C | blocking calls forever | non-blocking connect + `poll()` with timeout; `SO_RCVTIMEO`/`SO_SNDTIMEO` for blocking sockets |
| .NET | `Socket` none; `HttpClient` 100 s total | `CancellationToken` with timeout; `SocketsHttpHandler.ConnectTimeout` |

Kernel bounds when the app sets nothing (Linux): active connect gives up after ~131 s (`tcp_syn_retries`=6); unacknowledged data is retried for at least ~924 s (`tcp_retries2`=15); idle connections are never probed unless `SO_KEEPALIVE` is on.

## 2. Errno decoder
| Error | What happened on the wire | First move |
|---|---|---|
| `ECONNREFUSED` | RST in reply to SYN: host up, nothing listening (or a firewall that rejects) | Check listener address (`ss -ltnp`), port, family; 127.0.0.1 vs 0.0.0.0 vs `::` |
| `ETIMEDOUT` on connect | SYNs unanswered | Firewall drop, wrong IP/route, dead AAAA; capture for SYN without SYN-ACK |
| `EHOSTUNREACH` / `ENETUNREACH` | ICMP unreachable or no route | `ip route get <ip>`; VPN/route tables; IPv6 without a route |
| `ECONNRESET` | RST received mid-connection | Peer crashed, closed with unread data, idle-killed by LB/NAT, or `SO_LINGER` 0; find the RST's sender in a capture |
| `EPIPE` | Writing after the peer closed (and you already got RST) | Treat as closed; in C suppress `SIGPIPE` (`MSG_NOSIGNAL`, `signal(SIGPIPE, SIG_IGN)`) |
| `EADDRINUSE` (bind) | Port held by a listener or TIME_WAIT sockets without `SO_REUSEADDR` | `SO_REUSEADDR`; find holder with `ss -ltnp` |
| `EADDRNOTAVAIL` (connect) | No free ephemeral port for that 4-tuple, or binding to an address you do not own | Pool connections; more source IPs; check `ip_local_port_range` |
| `EMFILE` / `ENFILE` | Out of file descriptors | Raise `LimitNOFILE`; find leaks (`ls /proc/<pid>/fd | wc -l`) |
| `EAGAIN`/`EWOULDBLOCK` | Non-blocking socket has nothing (read) or no buffer (write) | Wait for readiness; never busy-loop |
| `EINTR` | Signal interrupted a blocking call | Retry the call (most runtimes already do) |
| `EMSGSIZE` (UDP) | Datagram bigger than the path/interface allows with DF set | Smaller payloads; PMTU handling |

## 3. Reading and writing correctly
- `recv(n)` returns 1..n bytes, or 0 at orderly close (EOF). Zero is not "no data yet"; it means the peer finished sending.
- Write loops: `send` may accept part of the buffer. Python `sendall`, Go `Write` (loops internally on blocking conns), Node `write()` returns false when the buffer is above `highWaterMark`: wait for `drain`, otherwise memory grows without bound.
- Framing choices: length prefix (simple, binary-safe, cap the length), delimiter (escape or forbid the delimiter; cap the line length: Node `readline` has no cap), self-describing (protobuf with length prefix, CBOR). Avoid "read until timeout" framing.
- Test harness: a fake transport that delivers bytes one at a time, and one that glues several frames together. Both must produce the same message sequence.

## 4. Closing
| Call | Effect | Use |
|---|---|---|
| `shutdown(SHUT_WR)` | Sends FIN, you can still read | "I'm done sending, give me your answer" |
| `close()` with unread data in receive buffer | Kernel sends RST, peer may lose data it sent | Drain or read to EOF first |
| `SO_LINGER {1, 0}` + close | Immediate RST, unsent data discarded, no TIME_WAIT | Deliberate abort only |
| `SO_LINGER {1, N}` | `close()` blocks up to N s for data to be acked | Rarely worth it; prefer app-level ack |
- TIME_WAIT (60 s on Linux) protects against stale segments; it is on whichever side sends FIN first. A server that closes first collects TIME_WAIT per client; HTTP lets the client close first.
- `tcp_tw_reuse` default 2 = loopback only (verified on the kernel sysctl doc); `tcp_tw_recycle` no longer exists.

## 5. Listeners
- Backlog: `listen(fd, n)` is capped by `net.core.somaxconn` (4096 since Linux 5.4, 128 before). Overflow drops SYNs (`nstat -az TcpExtListenOverflows`), which looks like random 1 s / 3 s connect delays (SYN retransmit).
- `SO_REUSEPORT`: several processes share one port with kernel load balancing; only same-user processes can join. Good for UDP servers and multi-process accept.
- Dual stack: bind `::` with `IPV6_V6ONLY=0` (Linux default) to accept IPv4-mapped addresses, or bind both families explicitly. Log the real family.
- Accept loops never die on one bad `accept()` error (`EMFILE` especially): back off briefly and continue.

## 6. Keepalive, user timeout and heartbeats
- `SO_KEEPALIVE` + `TCP_KEEPIDLE`/`TCP_KEEPINTVL`/`TCP_KEEPCNT` per socket (Linux) override the 7200/75/9 defaults. Go's `net.Dialer.KeepAlive` defaults to 15 s idle; Node `setKeepAlive(true, ms)`.
- Keepalive only probes an idle connection. If data is queued but unacked (peer vanished mid-write), keepalive does nothing; `TCP_USER_TIMEOUT` bounds that case and also caps keepalive when set.
- Application heartbeats detect what TCP cannot: a stuck peer process with a healthy kernel, a proxy that keeps TCP alive but stopped forwarding. Design: ping every T, declare dead after 2-3 T without any inbound traffic (any message counts), T below every idle timer on the path.

## 7. UDP protocol design checklist
1. Payload <= 1200 bytes unless you implement PMTU discovery; IP fragmentation loses the whole datagram if one fragment drops and many networks drop fragments.
2. Header: version, type, connection or session id (not the source address: NAT rebinding and mobile networks change it), sequence number, ack/ack-bitfield if reliability is needed.
3. Loss: retransmit with RTT-based timeout (RFC 6298 style: SRTT + 4*RTTVAR, min ~200 ms for LAN, back off on loss); for media, prefer FEC or simply skip.
4. Congestion: pace sends and back off on loss; blasting UDP at line rate breaks shared links and gets rate-limited.
5. Security: authenticate before you reply with anything large (anti-amplification <= 3x until the address is validated); rate-limit per source; DTLS or QUIC for confidentiality instead of inventing crypto.
6. Socket buffers: high-rate receivers raise `SO_RCVBUF` (bounded by `net.core.rmem_max`) and watch drops in `nstat -az UdpRcvbufErrors`.
7. Checksums: UDP's 16-bit checksum misses some corruption; add an app CRC for long-lived binary data when the payload matters.

If you find yourself building 2-5 above, you are rebuilding QUIC: use a QUIC library (quic-go, quinn, msquic, aioquic, OpenSSL 3.5+ server QUIC) unless the protocol must stay trivially simple.

## 8. NAT traversal and keepalive numbers
- RFC 4787: UDP mapping timeout MUST NOT be under 2 minutes and SHOULD be 5+ minutes; real home routers and carrier NAT often use 30-60 s. Send keepalives every 15-25 s on idle UDP flows that must stay reachable.
- RFC 5382: established TCP mappings MUST last 2 h 4 min idle; cloud load balancers and firewalls commonly cut at 350 s to 1 h. Heartbeat below the smallest you know.
- Endpoint-independent mapping is what makes hole punching work; symmetric NAT (common in carrier NAT) defeats it: plan a relay (TURN-style) path.
- Hole punching recipe: both peers register with a rendezvous server, learn each other's public address, send simultaneously, keep sending until one packet arrives, then keepalive. Always ship the relay fallback.

## 9. QUIC in practice
- Clients pad Initial packets to at least 1200 bytes; servers send at most 3x the received bytes before address validation (padding and retransmissions count against that budget, so a large certificate chain plus loss can cost an extra round trip: keep server chains short).
- Idle timeout is negotiated (`max_idle_timeout`); keep the connection alive with PING frames when the app needs it open.
- Only clients migrate (RFC 9000); servers can refuse migration. Connection IDs, not 4-tuples, identify a connection, so load balancers must route by CID (QUIC-LB) or keep one server per client address.
- UDP 443 is blocked on some enterprise networks: every HTTP/3 deployment keeps TCP fallback and advertises h3 via `Alt-Svc` or the DNS HTTPS record.
- Kernel UDP receive buffers are small by default; QUIC libraries log warnings when they cannot enlarge them; raise `net.core.rmem_max`/`wmem_max` on servers.

## 10. Testing the unhappy network
```bash
sudo tc qdisc add dev lo root netem delay 80ms 20ms loss 1% duplicate 0.5% reorder 2%   # root needed
sudo tc qdisc change dev lo root netem loss 30%     # flap
sudo tc qdisc del dev lo root
sudo iptables -A INPUT -p tcp --dport 9000 -j DROP  # black-hole a port (or nft equivalent); remove after
```
- Toxiproxy (MIT) puts latency, bandwidth caps, timeouts and resets between your service and a dependency without root.
- Test matrix per client: server never answers; server answers half a frame then stalls; server resets mid-stream; DNS returns a dead AAAA first; 2% loss with 100 ms RTT. Each must end within its timeout with a phase-tagged error.

## Sources
- Linux kernel ip-sysctl documentation: https://docs.kernel.org/networking/ip-sysctl.html
- RFC 4787 (NAT UDP): https://www.rfc-editor.org/rfc/rfc4787 ; RFC 5382 (NAT TCP): https://www.rfc-editor.org/rfc/rfc5382
- RFC 9000 QUIC: https://www.rfc-editor.org/rfc/rfc9000.html
- OpenSSL 3.5 notes: https://www.openssl-library.org/news/openssl-3.5-notes/
- QUIC 3x budget includes padding and retransmissions (quotes RFC 9000): https://arxiv.org/pdf/2211.02421
