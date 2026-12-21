# Bandwidth, serialization and transports

> Read when: snapshots are too big, server egress costs too much, packets fragment, or you are choosing a transport (UDP/ENet/KCP, WebSocket, WebTransport, WebRTC) and an encoding (bit-packing, quantization, deltas, interest management). Verified: 2026-12-19.

## 1. Budget first
```
per-client bps = sum over relevant entities (bits per entity update) x send rate
server egress  = per-client bps x clients (+ ~28 B IPv4/UDP header per packet, 48 B IPv6)
```
| Scenario | Numbers | Result |
|---|---|---|
| Arena shooter | 12 players x 16 B x 30 Hz | ~46 kbps/client, ~0.6 Mbps egress |
| Battle royale zone | 40 relevant x 20 B x 20 Hz | 128 kbps/client, 100 clients = 12.8 Mbps |
| Same, naive JSON | 40 x 120 B x 20 Hz | 768 kbps/client: mobile players drop |
| Gaffer demo | 901 cubes, 60 Hz, raw floats | 17.37 Mbps; target 256 kbps |

Header overhead matters at high packet rates: 60 packets/s x 28 B = 13.4 kbps before any payload. Coalesce messages per tick into one datagram.

Mobile reality: plan for 100-300 kbps sustained down and much less up; cellular jitter is large, so size interpolation buffers from field data.

## 2. Encode less
Order of wins (largest first):
1. **Do not send it**: relevancy/interest management, team-only data, static data referenced by id.
2. **Send it less often**: per-entity send rate from a priority accumulator (below); idle entities send nothing.
3. **Delta against an acked baseline**: only changed fields, relative to the last snapshot the client confirmed receiving.
4. **Quantize**: fixed-point integers in known ranges.
5. **Bit-pack**: write exactly the bits each field needs.
6. **Entropy coding**: rarely worth it per packet; consider for large reliable blobs (level state, join snapshot) with zstd/dictionaries.

### Quantization table
| Field | Encoding | Bits |
|---|---|---|
| Position in a 1 km x 1 km map, 1 cm precision | `round((x - min) * 100)` per axis, 0..100000 | 17 per axis |
| Position, Gaffer's bounded scheme | 512 values per metre in a bounded box | 50 total for x,y,z |
| Height in a 64 m range, 1 cm | | 13 |
| Yaw only (top-down, FPS body) | `round(yaw / 2pi * 2^n)` | 9-12 |
| Aim pitch | clamp [-90, 90] | 10-12 |
| Quaternion, smallest-three | 2-bit index of largest component + three 9-10-bit components (others are within ±1/sqrt(2)) | 29-32 vs 128 raw |
| Velocity | per-axis range clamp, 8-11 bits, or omit at high send rates and derive from positions | 0-33 |
| Health 0-100 | | 7 |
| Boolean flags | bit field | 1 each |
| Entity index delta in a sorted list | variable-length (small gaps cheap) | ~5.5 average in Gaffer's test |

Rules: quantize on the server *before* simulating the next tick with the value (or both sides quantize identically), otherwise the client predicts from more precision than it receives and drifts. Keep a "dequantize(quantize(x))" helper shared by client and server.

### Bit writer (TypeScript sketch)
```ts
class BitWriter {
  private buf = new Uint32Array(375); private word = 0; private bits = 0; private i = 0; // 1500 B max
  write(value: number, n: number) {           // n <= 32, value is an unsigned int < 2^n
    for (let k = n - 1; k >= 0; k--) {
      this.word = (this.word << 1) | ((value >>> k) & 1);
      if (++this.bits === 32) { this.buf[this.i++] = this.word >>> 0; this.word = 0; this.bits = 0; }
    }
  }
  bytes(): Uint8Array { /* flush partial word, return a view, check length <= MTU budget */ return new Uint8Array(); }
}
```
Bit-by-bit loops are fine for tens of entities; for hundreds use word-level shifts. Libraries: in .NET use spans and `BinaryPrimitives`; in Rust `bitcode`/`bincode`-style crates; in TS, `@colyseus/schema` already gives field deltas plus `t.quantized()`/`t.angle()` since schema 5.0.

### Delta against acked baseline
- Every snapshot has a sequence number; the client acks the highest received (piggyback on input packets, plus an ack bitfield of the previous 32 to survive loss).
- Server keeps the last ~1 s of snapshots per client; encodes the new snapshot relative to the newest acked one; if none is acked within the window, sends a full snapshot.
- Encoding per entity: `changed` bit, then per-field changed bits, then values (or deltas of values when they are small). Deleted entities: explicit removal list against the baseline.
- Never delta against "the last snapshot I sent": with loss, client and server disagree on the baseline and state corrupts silently.

## 3. Priority and interest
Priority accumulator (per client, per entity):
```
each tick:   acc[e] += basePriority(e) * relevance(e, client)   // closer, visible, in combat = higher
packet fill: sort entities by acc desc; write until byte budget; reset acc of written entities to 0
```
Result: important entities update every tick, far ones every few ticks, and the packet never exceeds the budget. Force-include the client's own entity and anything it interacts with.

Interest management:
- Spatial hash/grid (cell = view radius / 2); a client subscribes to its cell and neighbours; hysteresis (enter at R, leave at 1.2R) to avoid flapping.
- Rooms/zones/teams for hard partitions; per-field visibility for secret data (only the owner sees own inventory, ammo of others hidden).
- Colyseus 0.18 has `StateView` (per-client views) with `StateView.subscribe()`; Mirror has interest management components; NGO uses network visibility (`CheckObjectVisibility`/`NetworkShow`/`NetworkHide`).
- Recompute relevancy every 3-10 ticks, not every tick; it is usually the server's top CPU cost after physics.

## 4. Packets and transports
- Payload target <= ~1200 B: IPv6 minimum MTU is 1280 and tunnels/VPNs/mobile carriers shave headers. Above the path MTU, IP fragments; one lost fragment loses the datagram, and some networks drop fragments entirely.
- Reliability over UDP needs: sequence numbers, ack bitfields, resend for reliable messages only, ordering per channel, congestion awareness (back off send rate when RTT rises sharply or loss climbs).

| Transport | Use | Notes |
|---|---|---|
| ENet | Godot default high-level peer; C/C++ games | Channels, reliable/unreliable/sequenced; UDP only (forward the UDP port) |
| KCP | Mirror default (kcp2k); low-latency reliable UDP | Trades bandwidth for latency; tune window/interval |
| LiteNetLib | C#/.NET custom servers | Reliable/unreliable/sequenced channels, NAT punch helpers |
| Steam Networking Sockets / relays | PC on Steam | Relay hides server IPs (DDoS protection), P2P with NAT traversal |
| WebSocket | Browser, turn-based, slow action | TCP: head-of-line blocking under loss; fine for lobbies, card games, Colyseus rooms at moderate rates |
| WebTransport (HTTP/3) | Browser real-time with datagrams | Unreliable datagrams + streams; check browser support for your audience and keep a WebSocket fallback |
| WebRTC data channel | Browser P2P or client-server unreliable | `{ ordered: false, maxRetransmits: 0 }` for state; needs signaling and TURN (see `../realtime-networking/webrtc.md`); geckos.io wraps it for Node servers |

Browser games over WebSocket: send inputs at tick rate, keep messages small, and expect stalls during loss; design for 100-200 ms interpolation delay. If the game needs twitch-level aiming, use WebTransport/WebRTC datagrams.

## 5. Encryption and integrity
- Authenticate at connect (token from your backend/Nakama session), derive a per-connection key, and encrypt/authenticate datagrams (DTLS, Steam sockets, or AEAD with a nonce from the packet sequence). Unauthenticated UDP is spoofable.
- Reject packets with stale or wildly future sequence numbers (replay window, e.g. 1024).
- Cap decode work: max entities per packet, max string length, max array length; fail closed.

## 6. Measuring
- Log per message type: count/s and bytes/s per client, snapshot size histogram (p50/p99), % full snapshots (high = acks lost or window too short).
- Watch server egress per region; it is often the largest hosting cost after CPU.
- A replay recorder (inputs + snapshots) doubles as a bandwidth benchmark: re-encode recorded sessions after each encoding change and compare bytes.

## Sources
- https://gafferongames.com/post/snapshot_compression/ (facts: 17.37 Mbps start, 256 kbps target, smallest-three 29 bits, 512 values/m, relative index ~5.5 bits)
- https://gafferongames.com/post/snapshot_interpolation (facts)
- https://colyseus.io/blog/colyseus-018-is-here/ (facts: schema 5.0, `t.quantized()`, `StateView.subscribe()`)
- https://github.com/MirrorNetworking/Mirror (facts: KCP default, MIT)
- https://raw.githubusercontent.com/godotengine/godot-docs/master/tutorials/networking/high_level_multiplayer.rst (facts: ENet, UDP only)
