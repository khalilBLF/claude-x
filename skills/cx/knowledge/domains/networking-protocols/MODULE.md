# Networking protocols and socket code

> Load when: code speaks a protocol on the wire: raw sockets (`socket`, `net`, `dgram`, `net.Dial`, `tokio::net`, BSD `connect/recv/send`), TCP/UDP framing, binary protocol parsers, DNS resolvers (`dnspython`, `miekg/dns`), TLS setup (`ssl.SSLContext`, `tls.Config`, `rustls`, ALPN, SNI, mTLS, ECH), HTTP keep-alive pools, HTTP/2, HTTP/3/QUIC, NAT/idle timeouts, keepalives, MTU, captures (`tcpdump`, `tshark`, `*.pcap`), "connection reset", "broken pipe". Skip when: WebSocket/SSE/WebRTC apps (`../realtime-networking/MODULE.md`), host firewall/VPN/routing (`../linux-servers-networking/MODULE.md`), MQTT firmware (`../embedded-iot/MODULE.md`). Pairs with: `../security/MODULE.md`, `../performance/MODULE.md`, `../debugging/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Which side you are and what you speak: client, server, proxy; transport (TCP, UDP, QUIC, Unix socket); framing (length prefix, delimiter, TLV, HTTP); who else is on the path (NAT, LB, proxy, CDN, VPN).
2. Every timeout on the path (yours, the peer's idle close, LB/NAT timers) as a list in seconds; the smallest wins.
3. Runtime defaults you inherit: `sysctl net.ipv4.tcp_keepalive_time net.ipv4.tcp_retries2 net.ipv4.ip_local_port_range net.core.somaxconn`; language defaults (Python sockets block forever; Go `net.Dial` has no deadline; Node `net` sockets have no timeout).
4. Name resolution: which resolver (`/etc/resolv.conf`, systemd-resolved, container DNS), A vs AAAA, how long the app caches results, whether it re-resolves on reconnect.
5. TLS: library and version (`openssl version`, Go version, `python -c "import ssl;print(ssl.OPENSSL_VERSION)"`), verification mode, SNI, ALPN list, client certs, CA bundle source.
6. Evidence: a capture beats logs; `ss -tni` for live sockets; pcaps from both ends if possible. Sandbox: loopback, namespaces and `tc netem` (root) only.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Message framing on TCP | 4-byte big-endian length prefix + max frame size check | Delimiter only for text protocols with escaping; HTTP/2 or gRPC when you can use a real protocol |
| Timeouts | connect 3-10 s, per-read idle 30-60 s, overall deadline per request | Long streams: idle timeout + app heartbeat instead of a total |
| Liveness | Application heartbeat every 15-25 s, dead after 2-3 missed | `TCP_USER_TIMEOUT` (Linux, RFC 5482) to bound unacked data; OS keepalive only as backstop |
| UDP payload | <= 1200 bytes per datagram (QUIC's minimum path MTU) | Path MTU discovered (PLPMTUD) on paths you control |
| NAT keepalive for UDP flows | every 15-25 s | RFC 4787 floor is 2 min, recommended 5 min, but cheap home/CGN boxes use less |
| Reliable datagrams / mobile | QUIC (HTTP/3 or a QUIC library) | Raw UDP when late data is useless |
| TLS | 1.3 preferred, 1.2 floor; system or `certifi` CA store; hostname verification on | Pinning only with a rotation plan and backup pin |
| TLS key exchange | Library default; OpenSSL 3.5+ offers `X25519MLKEM768` + `X25519` by default | Restrict only for a documented compliance reason |
| TLS library line | OpenSSL 4.x (4.0 on 2026-04-14, 4.1.1 current): ECH, no SSLv3, no engines, no fixed-version `TLSv1_2_method()`-style functions | 3.5 for builds whose engines or removed APIs are not ported yet |
| HTTP client | One pooled client per process, idle timeout below the server's | Per-request connections in short CLIs |
| Address family | Dual stack, Happy Eyeballs (RFC 8305) | IPv4-only after measuring broken IPv6 |

## Rules
1. TCP is a byte stream: never assume one `send` arrives as one `recv`. Read until the frame is complete (length prefix or delimiter), and loop writes until every byte is accepted (`sendall`, `write` loop, `io.Copy`), because segmentation and coalescing change with load, MTU and Nagle.
2. Every blocking network operation has a bound: connect, each read, each write, and the whole exchange. An unbounded read on a half-dead peer hangs a worker forever.
3. Cap every length field before allocating (`if n > MAX_FRAME: close`), because a hostile or corrupted 4-byte length asks for 4 GiB.
4. Liveness is the application's job: OS keepalive defaults to 7200 s idle + 9 x 75 s probes; send app heartbeats below the smallest idle timer on the path.
5. Retry only idempotent operations, with exponential backoff + full jitter and a retry budget; a reset after the request left may mean the server already acted.
6. A pooled keep-alive connection can be closed by the server at any moment; set the client idle timeout below the server's (and the LB's) and retry once on "connection reset before response" only for idempotent requests.
7. Resolve names at connect time, honour TTL, try every returned address (IPv6 and IPv4 with Happy Eyeballs), and never pin a resolved IP for the life of the process, because DNS-based failover and load balancing stop working.
8. Never turn off certificate or hostname verification; fix the chain, CA bundle, SNI or clock.
9. Byte order and widths are explicit at the boundary: `struct.pack('!I')`, `binary.BigEndian`, `htons/ntohl`; never write a C struct to the wire.
10. Close deliberately: half-close (`shutdown(SHUT_WR)`) when the protocol needs "I'm done sending"; drain reads before close; avoid `SO_LINGER` 0 (it sends RST and discards unsent data) except for deliberate aborts.
11. UDP code assumes loss, duplication, reordering and spoofed sources: sequence numbers, idempotent handling, rate limits, and never answer a small request with a big response to an unverified address (amplification).
12. Fuzz every parser (`atheris`, `cargo fuzz`, Go fuzzing) before it faces the internet.
13. On failure log addresses, family, phase (DNS, connect, TLS, request, response), elapsed time and errno.
14. Capture only with the owner's consent, only the needed flows.

**Expert moves.**
- Debug by phase timing: DNS, TCP connect (1 RTT), TLS (1 RTT on 1.3), first byte. `curl -w '%{time_namelookup} %{time_connect} %{time_appconnect} %{time_starttransfer}\n'` tells you which phase to fix before you read any code.
- RST = someone killed the connection (a TTL differing from the peer's real packets exposes an injecting middlebox); timeout = packets vanished (MTU, firewall, routing). Different fixes.
- `TIME_WAIT` (60 s on Linux) lives on the side that closes first: let clients close, reuse pooled connections.
- Ephemeral ports 32768-60999 = ~28k connections per (src IP, dst IP, dst port): a proxy to one backend runs out first; pool or add IPs.
- HTTP/2 still stalls every stream on one lost TCP segment; HTTP/3 wins on lossy mobile paths, rarely in a datacenter.
- New protocol: version byte + message type in the first frame, and a defined "unsupported version" reply.

## Patterns
**Length-prefixed framing (Python asyncio).**
```python
MAX = 1 << 20
async def read_frame(r: asyncio.StreamReader, idle: float = 60) -> bytes:
    hdr = await asyncio.wait_for(r.readexactly(4), idle)
    n = int.from_bytes(hdr, 'big')
    if n > MAX: raise ProtocolError(f'frame {n} > {MAX}')
    return await asyncio.wait_for(r.readexactly(n), idle)
def write_frame(w: asyncio.StreamWriter, body: bytes) -> None:
    w.write(len(body).to_bytes(4, 'big') + body)   # then: await w.drain()
```
**Go: deadlines per operation, not per connection.**
```go
d := net.Dialer{Timeout: 5 * time.Second, KeepAlive: 30 * time.Second}
c, err := d.DialContext(ctx, "tcp", addr)         // tries all A/AAAA, Happy Eyeballs
if err != nil { return err }
c.SetReadDeadline(time.Now().Add(30 * time.Second)) // reset before each read
_, err = io.ReadFull(c, hdr[:])
```
**Node: timeout and backpressure.**
```js
const s = net.connect({ host, port, timeout: 10_000, autoSelectFamily: true });
s.on('timeout', () => s.destroy(new Error('idle timeout')));
if (!s.write(buf)) await once(s, 'drain');           // respect backpressure
```
**Linux: bound unacknowledged data on a live socket.**
```c
int ut = 30000; setsockopt(fd, IPPROTO_TCP, TCP_USER_TIMEOUT, &ut, sizeof ut); // ms
int on = 1;     setsockopt(fd, SOL_SOCKET, SO_KEEPALIVE, &on, sizeof on);
int idle = 30;  setsockopt(fd, IPPROTO_TCP, TCP_KEEPIDLE, &idle, sizeof idle);
```
**Capture the one flow that matters.**
```bash
sudo tcpdump -ni any -s 0 -w /tmp/f.pcap 'host 203.0.113.7 and port 443'
tshark -r /tmp/f.pcap -Y 'tcp.analysis.flags || tls.alert_message || dns.flags.rcode != 0'
SSLKEYLOGFILE=/tmp/keys.log curl -s https://host/ >/dev/null   # decrypt in Wireshark: TLS > (Pre)-Master-Secret log
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Works on localhost, corrupt messages in production | One `recv` assumed to be one message | Framing loop (`readexactly`, `io.ReadFull`), tests with 1-byte chunked delivery |
| Worker threads stuck for hours | Read without timeout on a dead peer | Per-read deadline + app heartbeat; `TCP_USER_TIMEOUT` |
| `ECONNRESET` on the first request after idle | Server/LB closed the pooled keep-alive connection | Client idle timeout < server's; one retry for idempotent requests |
| `EPIPE`/`SIGPIPE` kills the process | Writing to a closed socket in C | `MSG_NOSIGNAL` or ignore `SIGPIPE`; handle `EPIPE` |
| Connects hang ~2 min then fail | SYN dropped (firewall, wrong IP family, dead AAAA) | Connect timeout; Happy Eyeballs; test `curl -4`/`-6` |
| `EADDRNOTAVAIL` / "cannot assign requested address" under load | Ephemeral ports exhausted to one destination | Pool and reuse; more source/dest IPs; widen range carefully |
| Long-idle UDP or TCP flows silently die | NAT/firewall mapping expired | Keepalive below the shortest NAT timer (15-25 s UDP) |
| Small requests fine, large ones stall | PMTU black hole (ICMP blocked, tunnels) | MSS clamp, `tcp_mtu_probing=1` |
| `certificate verify failed` on some machines | Server sends no intermediate, or client lacks CA store | Serve full chain; install CA bundle; check with `openssl s_client -showcerts` |
| Verify fails only on Python 3.13+ | `create_default_context()` now sets `VERIFY_X509_STRICT` (rejects non-RFC 5280 certs, e.g. no AKI) | Reissue the cert (or internal CA) correctly; clearing the flag is a stopgap |
| TLS works by IP, fails by name (or reverse) | SNI missing or wrong `server_hostname` | Pass the hostname to the TLS layer, not the resolved IP |
| Failover works, but clients keep hitting the dead node | DNS answer cached forever in the app | Re-resolve per connect; honour TTL; JVM `networkaddress.cache.ttl` |
| gRPC/HTTP/2 calls queue though CPU idle | `SETTINGS_MAX_CONCURRENT_STREAMS` reached on one connection | More connections or channel pool; check server limit |
| HTTP/3 never used | No `Alt-Svc`/HTTPS RR, or UDP 443 blocked | Advertise h3; keep TCP fallback; check from the client network |

## Security
General web and crypto rules: `../security/MODULE.md`. Protocol-level:
- Verification on: `ssl.create_default_context()`, Go default `tls.Config{ServerName}`, never `CERT_NONE`, `InsecureSkipVerify`, `check_hostname = False`.
- TLS 1.3 0-RTT data is replayable: accept it only for idempotent requests, or disable it.
- mTLS: verify the client chain against a dedicated CA and authorize on a SAN/identity, not merely "has a cert".
- Amplification: UDP servers must not send more than ~3x the bytes received to an unvalidated address (QUIC's rule); validate with a token or a handshake first.
- Parser DoS: length caps, nesting caps, total bytes per connection, connection-rate limits per IP; slow-loris defence (header/read deadlines).
- HTTP/2 stream-abuse attacks: Rapid Reset (CVE-2023-44487, client resets) and MadeYouReset (CVE-2025-8671, Aug 2025: the client provokes server-sent resets with malformed or flow-control-violating frames while the server keeps working on them). Patch servers and cap concurrent streams and resets in both directions per connection.
- Request smuggling: reject requests carrying both `Content-Length` and `Transfer-Encoding`.
- ECH (RFC 9849, March 2026; in OpenSSL 4.0) hides SNI: SNI-based filtering stops working.
- Pcaps and `SSLKEYLOGFILE` files hold secrets: delete after use, never commit.

## Performance
Measure first: `ss -tni` (rtt, cwnd, retrans, `delivery_rate`), `nstat -az | grep -i retrans`, `iperf3 -c host -P 4` and `-R`, `tshark -z io,stat,1`.
- Reuse connections: a TLS 1.3 handshake costs 1 RTT plus CPU; on a 150 ms path every fresh connection adds 300 ms (TCP + TLS) before the first byte.
- Batch small writes; `sendmmsg`/`recvmmsg` and GSO/GRO for high-rate UDP.
- Throughput per flow <= window / RTT: 64 KiB on a 100 ms path caps at ~5 Mbit/s; check `tcp_rmem`/`tcp_wmem` autotuning first.
- BBR helps lossy long paths; it does not fix one round trip per message (pipeline instead). Bufferbloat shows only under load: `ping` during `iperf3`.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Framing | unit test feeding the parser 1 byte at a time and frames glued together | PASS/FAIL |
| Hostile input | fuzz the decoder (`python -m atheris`, `go test -fuzz=Fuzz`, `cargo fuzz run`) for a fixed time | no crash/hang = PASS |
| Timeouts | test server that accepts and never answers; client fails within the bound | PASS/FAIL |
| Loss/latency | `sudo tc qdisc add dev lo root netem delay 100ms loss 2%` then the integration test; `tc qdisc del dev lo root` | PASS/FAIL, needs root else NOT_RUN |
| TLS | `openssl s_client -connect host:443 -servername host -alpn h2,http/1.1 -showcerts </dev/null` | chain ok, `Verify return code: 0` |
| DNS | `dig +short A host`, `dig +short AAAA host`, `dig HTTPS host` vs `dig @authoritative` | consistent = PASS |
| Phases | `curl -so /dev/null -w '%{time_namelookup} %{time_connect} %{time_appconnect} %{time_starttransfer}\n' URL` | each under budget |
| Capture review | `tshark -r f.pcap -q -z expert` | no unexplained retrans/RST |
| Probes, gate | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain networking-protocols`; `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` | PASS/FAIL |
Real paths (ISP, mobile, CGNAT) are NOT_RUN(unavailable): hand over the capture command.

## Review checklist
- [ ] Partial reads and partial writes/backpressure handled on every path.
- [ ] Connect, read, write and total timeouts set below the path's idle timers; heartbeat below the smallest.
- [ ] Length fields capped before allocation; parser fuzzed.
- [ ] Retries only for idempotent operations, jittered backoff, budget.
- [ ] DNS re-resolved per connect; all addresses and both families tried.
- [ ] TLS verification and hostname check on; SNI and ALPN set; full chain served.
- [ ] Explicit byte order; no raw structs on the wire; version field in the protocol.
- [ ] UDP: sequence numbers, payload <= 1200 bytes, no amplification.
- [ ] Errors logged with phase, addresses, errno and elapsed time.

## Go deeper
- `sockets-tcp-udp.md`: open for socket API semantics per language, errno table, shutdown/linger/TIME_WAIT, listener backlog, keepalive and `TCP_USER_TIMEOUT`, UDP design, NAT traversal and QUIC adoption.
- `dns-tls-http-wire.md`: open for resolver behaviour, caching, negative TTL, EDNS/TCP fallback, HTTPS/SVCB records, TLS 1.3 handshake and failures, ALPN/SNI/ECH/mTLS, HTTP/1.1 vs 2 vs 3 connection management and their traps.
- `packet-capture-playbook.md`: open for tcpdump/tshark/Wireshark recipes, display filters for the common failures, TLS and QUIC decryption with key logs, reading TCP expert flags, captures in containers and Kubernetes.
- Siblings: `../realtime-networking/MODULE.md`, `../linux-servers-networking/network-diagnosis.md`.

## Sources
- https://docs.kernel.org/networking/ip-sysctl.html
- https://www.rfc-editor.org/rfc/rfc4787
- https://www.rfc-editor.org/rfc/rfc5382
- https://www.rfc-editor.org/rfc/rfc9000.html
- https://rfc-editor.org/rfc/rfc9849.html
- https://www.openssl-library.org/news/openssl-3.5-notes/
- https://www.helpnetsecurity.com/2026/04/14/openssl-4-0-0-released/
- https://kb.cert.org/vuls/id/767506
- https://docs.python.org/3/library/ssl.html
