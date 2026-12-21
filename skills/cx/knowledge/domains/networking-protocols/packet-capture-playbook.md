# Packet capture playbook

> Read when: you need proof of what crossed the wire: resets, retransmissions, stalls, TLS alerts, DNS answers, HTTP/2 or QUIC behaviour; capturing on servers, containers or Kubernetes; decrypting TLS/QUIC with key logs. Verified: 2026-12-19.

## 1. Before capturing
- Get the owner's yes; captures contain credentials, cookies and personal data. Filter to the flow, cap size, delete after analysis.
- Write down the question ("who sends the RST?", "does the SYN-ACK come back?"). A capture without a question is a haystack.
- Capture on both ends when you can: one side only shows what arrived there, not what was sent.
- Time sync both hosts (NTP) if you will compare timestamps.

## 2. tcpdump recipes
```bash
sudo tcpdump -D                                            # list interfaces
sudo tcpdump -ni any -s 0 -w /tmp/a.pcap 'host 10.0.0.5 and tcp port 5432'
sudo tcpdump -ni eth0 -w /tmp/ring.pcap -C 100 -W 10 'port 443'   # ring buffer: 10 x 100 MB
sudo tcpdump -ni any 'tcp[tcpflags] & (tcp-rst) != 0'              # resets only, live
sudo tcpdump -ni any 'udp port 53' -vv                             # DNS decoded inline
sudo tcpdump -ni any 'icmp or icmp6'                               # unreachables, too-big messages
sudo tcpdump -ni any 'tcp[tcpflags] & tcp-syn != 0 and tcp[tcpflags] & tcp-ack = 0'  # new connections
```
- `-n` avoids DNS lookups that slow capture and add their own traffic. `-s 0` keeps full packets (default on modern tcpdump). `-i any` on Linux uses the "cooked" link type and loses MACs; use the real interface for L2 questions.
- Capture filters (BPF, at capture time) are not display filters (Wireshark syntax, at read time). Keep capture filters coarse, slice later.
- High rates: `-B 8192` (KiB buffer), write to fast disk, narrow the filter; check "packets dropped by kernel" at the end.

## 3. tshark: answer questions from a file
```bash
tshark -r a.pcap -q -z conv,tcp                         # who talked, bytes, duration
tshark -r a.pcap -q -z expert                           # retransmissions, zero windows, resets summarised
tshark -r a.pcap -Y 'tcp.flags.reset==1' -T fields -e frame.time_relative -e ip.src -e ip.ttl -e tcp.stream
tshark -r a.pcap -Y 'tcp.analysis.retransmission' -q -z io,stat,1   # retransmits per second
tshark -r a.pcap -Y 'dns' -T fields -e dns.qry.name -e dns.flags.rcode -e dns.a -e dns.aaaa
tshark -r a.pcap -Y 'tls.handshake.type==1' -T fields -e tls.handshake.extensions_server_name -e tls.handshake.extensions_alpn_str
tshark -r a.pcap -Y 'tls.alert_message' -T fields -e ip.src -e tls.alert_message.desc
tshark -r a.pcap -q -z follow,tcp,ascii,3               # reassemble stream 3
```

## 4. Display filters for common failures
| Question | Filter |
|---|---|
| Handshakes that never complete | `tcp.flags.syn==1 && tcp.flags.ack==0` then check for a matching SYN-ACK per stream |
| Resets and who sent them | `tcp.flags.reset==1` (compare `ip.ttl` with that host's normal packets: a different TTL suggests a middlebox injected it) |
| Receiver cannot keep up | `tcp.analysis.zero_window || tcp.analysis.window_full` |
| Loss | `tcp.analysis.retransmission || tcp.analysis.fast_retransmission || tcp.analysis.lost_segment` |
| PMTU black hole | Large segments retransmitted repeatedly with no ACK while small ones pass; `icmp.type==3 && icmp.code==4` or `icmpv6.type==2` present or missing |
| Slow server | `http.time > 1` or `tcp.time_delta > 1` inside a stream (needs "calculate conversation timestamps") |
| DNS errors | `dns.flags.rcode != 0`; slow DNS: `dns.time > 0.2` |
| TLS failures | `tls.alert_message`; ClientHello without ServerHello in the same stream |
| HTTP/2 resets | `http2.type==3` (RST_STREAM), `http2.type==7` (GOAWAY) |
| QUIC | `quic`; version negotiation `quic.version==0` |

## 5. Reading a TCP stream like an expert
1. Statistics > Conversations: pick the stream with the problem (duration, bytes).
2. Statistics > TCP Stream Graphs > Stevens/tcptrace: flat lines = stall; gaps followed by retransmits = loss; data flowing up to the receive window line = receiver-limited.
3. Round-trip time from the handshake: SYN to SYN-ACK measured at the client = network RTT; time from request to first response byte minus RTT = server think time.
4. Retransmission timeouts that double (200 ms, 400 ms, 800 ms ...) mean no ACKs at all: path or peer is gone, not "slow".
5. Window scale is negotiated in the SYN; a capture started mid-connection shows wrong window sizes. Start captures before the connection.
6. Duplicate ACKs + fast retransmit = moderate loss, recovered quickly; RTO retransmits = severe or tail loss.

## 6. Decrypting TLS and QUIC
- Clients that honour `SSLKEYLOGFILE` (curl, Firefox, Chrome, Node with `--tls-keylog=file`, Python 3.8+ `ssl` via `context.keylog_filename`, Go via `tls.Config{KeyLogWriter}`) write per-session secrets. Wireshark: Preferences > Protocols > TLS > (Pre)-Master-Secret log filename. Works for TLS 1.3 and QUIC.
- Embed keys into the capture for sharing: `editcap --inject-secrets tls,keys.log in.pcap out.pcapng`. The result is now a secret.
- Server private keys only decrypt RSA key exchange (TLS 1.2 without ECDHE); modern traffic needs key logs.
- Never enable key logging in production builds; gate it on a debug flag and an explicit path.

## 7. Containers and Kubernetes
```bash
# host network namespace of a container (Docker)
pid=$(docker inspect -f '{{.State.Pid}}' web); sudo nsenter -t "$pid" -n tcpdump -ni any -w /tmp/web.pcap
# Kubernetes ephemeral debug container sharing the pod network
kubectl debug -it pod/web --image=nicolaka/netshoot --target=web -- tcpdump -ni any -w /tmp/p.pcap
kubectl cp web:/tmp/p.pcap ./p.pcap -c <debugger-container>
```
- Capture on the node's veth for a pod when you have node access; CNI overlays (VXLAN, Geneve) add 50+ bytes and show inner packets only after Wireshark decodes the tunnel.
- Service meshes (Envoy sidecars) terminate TLS; capture between app and sidecar on loopback to see plaintext, or use the mesh's own tap/access logs.

## 8. When you cannot capture
- `ss -tnip 'dst 203.0.113.7'`: per-socket RTT, retransmits, cwnd, bytes acked.
- `nstat -az | grep -E 'Retrans|ListenOverflows|ListenDrops|TCPTimeouts|RcvbufErrors'` before and after a test run.
- eBPF tools (bcc/bpftrace) `tcpretrans`, `tcpconnect`, `tcplife`, `tcpdrop` show kernel events per socket with low overhead (root, BTF-enabled kernel).
- `curl -w` phase timings and `strace -f -e trace=network -T` for a single client process.

## 9. Writing up evidence
State: capture point, filter, time window, the frames that prove the claim (frame numbers), and the conclusion. Attach a trimmed pcap (`editcap -r in.pcap out.pcap 100-180`) instead of the full one, without key logs unless the reader needs them and is authorized.

## Sources
- Linux kernel ip-sysctl documentation (counters and defaults): https://docs.kernel.org/networking/ip-sysctl.html
- RFC 9000 QUIC: https://www.rfc-editor.org/rfc/rfc9000.html
