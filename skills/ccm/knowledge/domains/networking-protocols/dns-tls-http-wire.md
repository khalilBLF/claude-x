# DNS, TLS and HTTP on the wire

> Read when: a name resolves wrong or slowly, a TLS handshake fails, mTLS or ALPN misbehaves, HTTP connections are reused badly, HTTP/2 streams stall, or HTTP/3 is not used. Verified: 2026-12-21 (OpenSSL 4.1.1 tag, Python 3.13 ssl docs, CERT VU#767506).

## 1. DNS as a client sees it
**Resolution chain.** App -> libc/getaddrinfo (or the runtime's own resolver: Go's pure-Go resolver, Node `dns.lookup` uses getaddrinfo on the libuv threadpool, `dns.resolve*` does not) -> local stub (systemd-resolved 127.0.0.53, container DNS 127.0.0.11, Kubernetes CoreDNS) -> recursive resolver -> authoritative servers.

**Caches at every layer.** The answer TTL counts down in each cache. Negative answers (NXDOMAIN/NODATA) are cached for the SOA minimum/negative TTL. Runtimes add their own: JVM `networkaddress.cache.ttl`, browsers, HTTP client pools that keep the connection (and thus the old IP) open for hours.

**Facts that bite**
- `getaddrinfo` is blocking. In Node every `dns.lookup` uses one of the 4 default libuv threads; slow DNS starves `fs` and crypto work. Raise `UV_THREADPOOL_SIZE` or use `dns.resolve4/6` plus your own cache.
- Kubernetes `ndots:5`: a name with fewer than 5 dots is tried against every search domain first; `api.example.com` becomes 4+ failed lookups before the real one. Use a trailing dot (`api.example.com.`) or lower `ndots` in `dnsConfig`.
- UDP answers above the advertised EDNS buffer come back truncated (TC=1); the client must retry over TCP 53. Firewalls that block TCP 53 break large answers (DNSSEC, many TXT records). The DNS flag day guidance settled on a 1232-byte EDNS buffer.
- A and AAAA are separate queries; a broken AAAA (address that does not answer) makes clients without Happy Eyeballs wait for a connect timeout.
- CNAME chains add round trips; a CNAME at the zone apex is forbidden (providers offer ALIAS/flattening).
- HTTPS/SVCB records (RFC 9460) carry ALPN (`h3`), port, IP hints and the ECH config; browsers use them to go straight to HTTP/3. `dig HTTPS example.com` shows them.
- Encrypted DNS: DoT (853/TCP), DoH (443), DoQ; corporate networks may block or intercept them. A client that hard-codes DoH bypasses split-horizon internal names.

**Debug commands**
```bash
dig +trace example.com                  # walk from the root
dig @ns1.provider.net example.com A     # ask the authority directly
dig example.com AAAA +norecurse @<resolver>   # is it cached there?
resolvectl query example.com            # what systemd-resolved returns
getent ahosts example.com               # what libc (the app) sees, nsswitch included
```

## 2. TLS handshakes
**TLS 1.3 (1 RTT).** ClientHello carries key shares, SNI, ALPN, supported versions; server answers ServerHello + encrypted extensions + certificate + Finished in one flight. Resumption with a PSK; optional 0-RTT early data (replayable).
**TLS 1.2 (2 RTT).** Still everywhere on embedded and legacy servers; disable RSA key exchange and CBC suites; require ECDHE + AEAD.

| Failure | Meaning | Fix |
|---|---|---|
| `unable to get local issuer certificate` / `x509: certificate signed by unknown authority` | Missing intermediate on the server, or the client lacks the root | `openssl s_client -showcerts`: count certificates; serve the full chain; install CA bundle (Alpine/distroless often lack `ca-certificates`) |
| `hostname mismatch` / `certificate is valid for X, not Y` | Name not in SAN (CN is ignored by modern clients) | Issue with the right SANs; pass the hostname, not the IP, to the TLS layer |
| `certificate has expired` or `not yet valid` on one box only | Clock wrong | NTP; the cert is often fine |
| `handshake failure` alert 40 | No common version/cipher/group, or client cert required | Compare `openssl s_client -tls1_2/-tls1_3`; check server min version and client cert |
| `unrecognized_name` alert 112 | Server has no cert for the SNI sent | Send SNI; fix server vhost |
| `no_application_protocol` alert 120 | ALPN lists do not overlap (e.g. gRPC client wants `h2`, proxy offers only `http/1.1`) | Enable h2 on the proxy hop or change ALPN |
| `bad certificate` / `certificate required` (alert 116, TLS 1.3) | mTLS: client sent no cert or one the server does not trust | Load client cert + key; correct CA on server |
| Handshake hangs after ClientHello | Large ClientHello (post-quantum key shares) dropped by a buggy middlebox or MTU problem | Test without hybrid groups only as a diagnosis; fix the path, do not ship the downgrade |

- Post-quantum hybrid key exchange is on by default in modern stacks (OpenSSL 3.5 offers `X25519MLKEM768`); its key share makes the ClientHello exceed one typical packet, which exposed middlebox bugs in 2024-2025. If a handshake hangs only on new clients, suspect this.
- Session tickets: rotate ticket keys; with many servers behind an LB, share keys or accept fewer resumptions.
- Certificate pinning: pin the public key (SPKI) of an intermediate or your own CA, with a backup pin, and ship an update path; pinning a leaf breaks on every renewal (90 days or less now; CA/Browser Forum ballots are shortening lifetimes further).
- mTLS identity: authorize on SAN URI/DNS (SPIFFE IDs in meshes), not on "the cert verified".
- ECH (RFC 9849): published in March 2026; the config is distributed in the HTTPS DNS record; clients fall back to the outer (public) SNI when it fails. OpenSSL 4.0 (2026-04-14) ships ECH.
- OpenSSL 4.0 removals that break old code at build or run time: SSLv3 and SSLv2-format ClientHello, the whole ENGINE API (hardware keys move to providers), fixed-version method functions (`TLSv1_2_method()` and friends: use `TLS_method()` + `SSL_CTX_set_min_proto_version`), `ASN1_STRING` now opaque, deprecated TLS elliptic curves and explicit EC parameters disabled at compile time, no `atexit()` cleanup. Current line 4.1.x (4.1.1).
- Python 3.13+: `ssl.create_default_context()` adds `VERIFY_X509_STRICT` and `VERIFY_X509_PARTIAL_CHAIN`; certificates from home-made CAs that break RFC 5280 (no Authority Key Identifier, missing key usage on the CA) start failing on upgrade. Fix the CA, do not clear the flag in production. Minimum protocol has been TLS 1.2 since 3.10.

**Commands**
```bash
openssl s_client -connect host:443 -servername host -alpn h2,http/1.1 -showcerts </dev/null
openssl s_client -connect host:443 -servername host -tls1_3 -groups X25519 </dev/null   # isolate PQ share
curl -v --tlsv1.3 --http2 https://host/  ;  curl --resolve host:443:203.0.113.7 https://host/
openssl x509 -in cert.pem -noout -text | grep -A1 'Subject Alternative Name'
```

## 3. HTTP/1.1 connection management
- Keep-alive pools: the server's idle timeout (nginx `keepalive_timeout` default 75 s, Node `server.keepAliveTimeout` default 5 s, many LBs 60 s) races the client's reuse. Client idle timeout must be shorter; otherwise the first request after idle hits a socket the server is closing and gets `ECONNRESET`/`socket hang up`.
- Node behind an LB: set `server.keepAliveTimeout` above the LB idle timeout and `headersTimeout` above that, or the app closes connections the LB still uses (502s).
- Responses must be fully read (or the connection discarded) before reuse; leaving a body unread poisons the pool (Go: always `io.Copy(io.Discard, resp.Body); resp.Body.Close()`).
- Pipelining is dead; one request per connection at a time. Parallelism = pool size; size it from target RPS x latency.

## 4. HTTP/2
- One TCP connection, many streams. Limits: `SETTINGS_MAX_CONCURRENT_STREAMS` (often 100-250), per-stream and connection flow-control windows (65,535 bytes initial; servers usually raise them). A slow consumer of one stream can stall the whole connection if the connection window is not replenished.
- `GOAWAY` tells clients to stop opening streams on that connection; requests with stream ids above `last_stream_id` were not processed and are safe to retry.
- Behind an L4 load balancer all requests of a client stick to one backend; balance at L7 or open several connections.
- h2c (cleartext) is used between proxies and gRPC backends; browsers only do h2 over TLS with ALPN.
- Header compression (HPACK) state is per connection; huge cookies or headers hit `SETTINGS_MAX_HEADER_LIST_SIZE` -> `431` or stream reset.
- Reset floods: Rapid Reset (CVE-2023-44487) used client RST_STREAM; MadeYouReset (CVE-2025-8671, published 2025-08-13) makes the server reset streams (malformed frames, flow-control errors) while it keeps processing them, escaping the concurrent-stream cap. Servers you write or embed must count and rate-limit resets in both directions and stop work on reset streams.

## 5. HTTP/3
- Discovery: `Alt-Svc: h3=":443"; ma=86400` on an HTTP/1.1/2 response, or the DNS HTTPS record. The first visit is usually not h3.
- Needs UDP 443 open both ways and server support (nginx, Caddy, HAProxy, Envoy, Cloudflare all ship it); keep TCP serving.
- Debug: `curl --http3-only -v https://host/` (curl built with HTTP/3), Chrome `chrome://net-export` (h3 sessions), Wireshark with a key log.
- Gains: no TCP head-of-line blocking, 1-RTT (0-RTT resumed) setup, connection migration on network change. On clean, low-latency links gains are small; measure.

## 6. Proxies and the wire
- `X-Forwarded-For`/`Forwarded` are only trustworthy from your own proxy hops; PROXY protocol v2 carries the client address at L4 (both sides must agree, or the first bytes look like garbage).
- CONNECT tunnels (HTTPS proxies): the proxy sees only host:port; corporate TLS interception replaces certificates: clients need the corporate CA, and pinning fails by design.
- Hop-by-hop headers (`Connection`, `Upgrade`, `Keep-Alive`, `TE`, `Transfer-Encoding`) are not forwarded; WebSocket needs explicit proxy config (`../realtime-networking/MODULE.md`).

## Sources
- RFC 9849 TLS ECH: https://rfc-editor.org/rfc/rfc9849.html
- OpenSSL 3.5 release notes: https://www.openssl-library.org/news/openssl-3.5-notes/
- RFC 9000 QUIC: https://www.rfc-editor.org/rfc/rfc9000.html
- OpenSSL 4.0.0: https://www.helpnetsecurity.com/2026/04/14/openssl-4-0-0-released/
- Python ssl docs: https://docs.python.org/3/library/ssl.html
- CERT VU#767506 (MadeYouReset): https://kb.cert.org/vuls/id/767506
