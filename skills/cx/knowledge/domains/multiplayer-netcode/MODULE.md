# Multiplayer netcode

> Load when: networked game state: authoritative servers, tick/send rates, client prediction and reconciliation, snapshot interpolation, lag compensation (hit rewind), rollback (GGPO/GGRS), lockstep RTS, bandwidth budgets, delta/quantized snapshots, interest management, cheating; Colyseus (`colyseus`, `@colyseus/schema`), Nakama (`nakama-common`, match handlers), Mirror (`[Command]`, `[SyncVar]`), Unity Netcode for GameObjects (`NetworkBehaviour`, `NetworkVariable`, `[Rpc]`), Unreal replication (`UFUNCTION(Server`, `DOREPLIFETIME`, Iris), Godot `@rpc`/`MultiplayerSynchronizer`/ENet, LiteNetLib, `geckos.io`. Skip when: engine loops, physics, saves, single-player (`../game-dev/MODULE.md`); chat, presence, CRDT docs, WebRTC calls, WebSocket fleet scaling (`../realtime-networking/MODULE.md`). Pairs with: `../game-dev/MODULE.md`, `../realtime-networking/MODULE.md`, `../security/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Framework and version (`package.json`, `Packages/manifest.json`, `Assets/Mirror`, `*.Build.cs`, `project.godot`, Nakama match handlers); version decides the API (Colyseus 0.18 client is `@colyseus/sdk`; NGO 3.0 needs Unity 6.7; Nakama 3.43 match tokens need an expiry).
2. Authority map: for each state field (position, health, ammo, score, inventory) who writes it: server, owner, host, or "whoever sent last". Client-written = cheat surface.
3. Clocks: tick rate, client send rate, snapshot rate, interpolation delay, input buffer, as constants; missing constants = frame-rate-coupled netcode.
4. Every client->server message: rate, validation, channel.
5. Bytes: average and worst snapshot size, per-client kbps, packet size vs ~1200 B; log before optimising.
6. Topology: dedicated, host, relay, P2P or distributed authority; regions.
7. Test harness: headless server, bots, network conditioner; none = no claim about feel.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Topology | Dedicated authoritative server, clients send inputs only | Fighting: rollback (2-3 frames input delay at 60 Hz, ~4-8 players); co-op: host/relay with server checks; RTS with 1000s of units: lockstep through a relay (detects lag switches) |
| Simulation | Fixed tick (30-64 Hz action, 10-20 Hz MMO/strategy), integer tick numbers everywhere | 120+ Hz only for competitive shooters with budget for it |
| Own player | Client prediction + reconciliation (replay unacked inputs) | Turn-based/slow games: wait for server |
| Remote entities | Snapshot interpolation, render delay 2-3 send intervals + jitter (20 Hz -> 100-150 ms; 3 intervals survive 2 lost packets) | Extrapolate only short (<= 1 interval) for vehicles/projectiles with known motion |
| Hits | Server-side lag compensation (rewind hitboxes to shooter's view), capped rewind | Slow projectiles: simulate on server, predict visuals only |
| Transport | UDP with reliability layer (ENet, KCP, LiteNetLib, Steam/Epic relays) | Browser: WebSocket (TCP head-of-line) or WebTransport/WebRTC data channel unreliable |
| Serialization | Bit-packed, quantized, delta vs last acked baseline | JSON only for lobby/menus, never per-tick state |
| Interest | Per-client relevancy (distance, room, team, line of sight) before encoding | Small arena (<= 16 entities): send all |
| Node server (2026) | Colyseus 0.18: `setFixedTimestep`, `defineInput`, `@colyseus/sdk` `Predict`, `allowRewindState` | Nakama 3.43 for accounts, matchmaker, leaderboards, storage |
| Unity | NGO 2.x on Unity <= 6.6, 3.0 on 6.7 LTS; gameplay `[Rpc]`s with `InvokePermission = Owner` (default is Everyone); Mirror (MIT, KCP) | Netcode for Entities for DOTS and built-in prediction |
| Unreal | Replicated properties with conditions, Unreliable RPCs for streams, Character Movement prediction | Iris (beta, opt-in) or Replication Graph for large player counts |
| Godot | High-level `@rpc` + ENet; `MultiplayerSynchronizer` for low-rate state | Custom `PacketPeerUDP` + own snapshots for fast action games |

## Rules
1. Clients send intent (inputs, button states, aim, tick number), never results (position, hit, damage, score, currency); the server recomputes, because a client value is attacker-controlled.
2. Run the server on a fixed tick with an accumulator and number everything by tick, not wall time, because variable dt makes the same input produce different worlds on client and server.
3. Share one pure movement function `step(state, input, dt)` between client and server, because prediction is only as good as its match with the server.
4. Every input carries a sequence/tick; the server acks the last processed one in each snapshot; the client replays only unacked inputs from the authoritative state, because without acks you rubber-band or double-apply.
5. Correct prediction errors by snapping the sim and blending the render over 100-200 ms (hard snap beyond ~2 m).
6. Remote entities render in the past between two received snapshots; size the buffer from measured jitter, and when it runs dry hold or briefly extrapolate, never speed through history.
7. Lag compensation rewinds hit volumes to `server time - one-way latency - interpolation delay`, cap the rewind window (Valve keeps 1 s; most games cap far lower), and re-validate line of sight now, because uncapped rewind rewards lag switching.
8. Separate channels: unreliable sequenced for state and inputs (send the last N inputs redundantly in each packet), reliable ordered for events (spawn, chat, purchases), because one lost reliable packet stalls a TCP-like stream.
9. Keep payloads under ~1200 B; split by entity priority instead of letting IP fragment (one lost fragment loses the datagram).
10. Budget bandwidth before features: bytes/entity x relevant entities x send rate x 8 = bits/s per client; multiply by clients for server egress.
11. Validate every message server-side: schema, size, rate per client, magnitude (speed, aim delta), cooldowns, ownership; drop and count violations rather than trusting or crashing.
12. Never send what the client may not know (enemies behind walls, hidden cards): anything sent is visible to a wallhack.
13. Determinism (lockstep/rollback): fixed-point or identical builds, sim-owned PRNG, sorted iteration, no wall clock, checksums every N ticks.
14. Decide upfront what happens when the host leaves: migrate, pause with timeout, or dedicated.
15. Never claim "feels good" without a run at 100-150 ms RTT, 20-30 ms jitter, 1-3% loss.

**Expert moves.**
- Tick and send rates are different knobs: simulate at 60, send snapshots at 20-30 with interpolation; pay bandwidth only where players notice.
- Delay-based input buffering on the server (1-2 ticks) absorbs client jitter; time-dilate the client (speed up/slow down a few %) to keep its inputs arriving just ahead of the server tick instead of hard resyncs.
- Quantize everything: position at mm-cm per bounded range, angles to 9-16 bits, smallest-three quaternions (29 bits vs 128); delta against the last acked snapshot.
- Rank entities by priority accumulators (distance, relevance, time since last sent) and fill the packet budget; far entities update at lower rates automatically.
- Rewind hitboxes only, never full physics: a `tick -> pose` ring buffer of 300-500 ms.
- Pick the model before code (Fiedler): pure client/server tolerates ~50-100 ms; prediction + lag comp for competitive shooters; rollback for fighting games; lockstep/rollback stay at ~4-8 players. One game cannot be both FPS-grade and fighting-grade.
- Rollback: 2-3 frames input delay at 60 Hz plus up to ~7-8 frames of rollback; if 8 resimulated frames miss the frame budget, raise input delay.
- Log bytes per message type; the biggest win is usually sending less often, not compressing harder.

## Patterns
**Server tick with input buffer (TypeScript, engine-agnostic).**
```ts
const TICK_HZ = 30, DT = 1 / TICK_HZ;
let acc = 0, last = performance.now(), tick = 0;
setInterval(() => {                          // timer wakes often; the sim advances in fixed DT
  const now = performance.now(); acc += Math.min((now - last) / 1000, 0.25); last = now;
  while (acc >= DT) {
    for (const p of players.values()) {
      const input = p.inputs.take(tick) ?? p.lastInput;   // missing input: repeat last, never wait
      p.state = step(p.state, sanitize(input), DT);       // same step() as the client
      p.lastAcked = input.seq;
    }
    history.push(tick, snapshotPoses());     // for lag compensation, ring buffer ~0.5 s
    if (tick % 2 === 0) sendSnapshots(tick); // 15 Hz snapshots from a 30 Hz sim
    tick++; acc -= DT;
  }
}, 1000 / (TICK_HZ * 2));
```
`sanitize` clamps axes to [-1, 1], rejects NaN, enforces one input per tick and cooldowns.

**Client reconciliation.**
```ts
onSnapshot(s => {
  me.state = s.you.state;                            // authoritative
  pending = pending.filter(i => i.seq > s.you.lastAcked);
  for (const i of pending) me.state = step(me.state, i, DT); // replay
  me.renderOffset = lerpTowards(me.renderOffset, prevRender - render(me.state)); // smooth, decays over ~150 ms
});
```

**Interpolation buffer.** Snapshots keyed by server tick; render at `serverTickEstimate - delayTicks` between the two around it (slerp rotations); estimate the server tick from a smoothed offset, not one packet.

**Lag-compensated hit (server).**
```ts
const viewTick = clamp(cmd.tick - interpDelayTicks(cmd.client), tick - MAX_REWIND_TICKS, tick);
const poses = history.at(viewTick);              // client-sent tick is clamped, never trusted
const hit = raycast(cmd.origin, cmd.dir, poses);  // origin checked against the shooter's server position
if (hit && lineOfSightNow(shooter, hit.target)) applyDamage(hit);
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Own player rubber-bands every few seconds | Client and server `step` differ (dt, float order, collision) or acks missing | Shared step, fixed DT, ack last input seq, log prediction error size |
| Remote players stutter | Latest snapshot rendered, or buffer smaller than jitter | Render in the past, 2-3 snapshots deep, adaptive delay |
| "I shot him first" complaints | No lag compensation or wrong rewind time | Rewind to `cmd tick - interp delay`, same interp delay the client used |
| Shot around the corner | Rewind favours shooter by design | Cap rewind, LOS re-check now, hit confirm visuals server-driven |
| Speed hack | Server applies every input or client dt | One input per tick per client, server dt |
| Everything freezes after a packet loss spike | Per-tick state on a reliable ordered channel (head-of-line) | Unreliable sequenced for state; redundant inputs |
| Bandwidth explodes with players | Full state to all, JSON, no relevancy | Interest management, quantization, acked deltas |
| Desync in lockstep/rollback after minutes | Unseeded `Math.random`, hash-map order, float across platforms | Sim-owned PRNG, sorted iteration, fixed-point, checksums |
| Rollback stutter on mid PCs | Resimulation too slow | More input delay, cheaper save/restore |
| Match dies when host quits | Listen server, no migration | Dedicated, or relay + migration |
| Unity clients edit health or move others | `NetworkVariable` write permission `Owner`; `[Rpc(SendTo.Server)]` left at `InvokePermission.Everyone` | Server write permission; `InvokePermission.Owner` or sender check |
| Unreal client kicked under packet loss | Per-tick data in Reliable RPCs overflows the reliable buffer | Unreliable RPCs or replicated properties for streams |

## Security
General web/app security: `../security/MODULE.md`. Netcode-specific:
- Authority: server owns outcomes; client RPCs that accept any peer must read the sender id and check ownership/role before touching state.
- Rate and shape limits per message type; disconnect on sustained violations; never allocate from a client-sent length without a cap.
- Hide information server-side (fog of war, PVS, team-only data); encryption does not stop wallhacks.
- Timestamps and ticks from clients are hints: clamp to a window around the server's estimate (lag-switch and backtrack cheats exploit trust here).
- Replay/spoofing: session tokens at connect, per-connection sequence numbers, encrypted transports where offered.
- DDoS: hide server IPs behind relays (Steam Datagram Relay or equivalent); drop unauthenticated packets cheaply.
- Client anti-cheat only raises cost; server validation and statistics are the floor.

## Performance
- Budget example: 32 relevant entities x 20 B x 30 Hz = ~154 kbps per client; 64 clients = ~9.8 Mbps egress.
- Server tick CPU: 30 Hz = 33 ms budget; stay < 50% at peak players.
- Node/C# servers: no per-tick allocations (GC pauses become hitches).
- Naive interest management is O(n^2): spatial hash, relevancy every few ticks.
- Track snapshot size p99, tick duration p99, RTT/jitter/loss per client.

## Verify
| Check | Command / tool | Verdict |
|---|---|---|
| Latency/jitter/loss | Linux: `sudo tc qdisc add dev lo root netem delay 75ms 15ms loss 2%` (remove: `tc qdisc del dev lo root`); Windows: clumsy; Unity: Network Simulator (Multiplayer Tools) | playable at 150 ms RTT / 2% loss |
| Prediction parity | Headless test: same input stream through client and server `step` -> identical state per tick | PASS/FAIL |
| Determinism | Run the sim twice (and on two platforms) with recorded inputs, compare per-tick checksums | PASS/FAIL |
| Bandwidth | Log bytes/s per client with N bots; compare to budget | within budget |
| Cheat inputs | Bots sending 10x inputs/tick, NaN axes, teleport positions, future ticks | rejected and counted |
| Load | N headless bot clients against a headless server, tick p99 | < 50% of tick budget |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain multiplayer-netcode` | leads confirmed |
Real-region RTT, console certification and relay behaviour are `NOT_RUN(unavailable)` in a sandbox; say so.

## Review checklist
- [ ] Clients send inputs with tick/seq; no client-authored positions, hits, scores or currency.
- [ ] Fixed server tick, shared `step`, acked inputs, smooth correction.
- [ ] Remote entities interpolated with a jitter-sized buffer.
- [ ] Lag compensation rewinds hitboxes with a clamped window; LOS re-checked.
- [ ] Unreliable channel for state/inputs, reliable for events; packets < ~1200 B.
- [ ] Bandwidth budget written down and measured; quantized deltas; interest management.
- [ ] Every RPC validates sender, ownership, rate and ranges.
- [ ] Hidden information never leaves the server.
- [ ] Determinism checks for lockstep/rollback/replays; tested under netem/clumsy with numbers.

## Go deeper
- `prediction-and-lag-compensation.md`: open for prediction/reconciliation, clock sync and time dilation, interpolation math, lag compensation limits, rollback and lockstep, anti-cheat.
- `bandwidth-and-serialization.md`: open for budgets, bit packing, quantization, smallest-three, acked deltas, priority accumulators, interest management, MTU, transports.
- `frameworks-2026.md`: open for Colyseus 0.18, Nakama 3.43, Mirror, NGO 2.x/3.0, Unreal replication/Iris, Godot: authority APIs, pitfalls, version traps.

## Sources
- https://gafferongames.com/post/snapshot_compression/
- https://gafferongames.com/post/snapshot_interpolation
- https://developer.valvesoftware.com/wiki/Lag_Compensation
- https://colyseus.io/blog/colyseus-018-is-here/
- https://discussions.unity.com/t/netcode-for-gameobjects-3-0-0-is-now-available/1736792/1
- https://github.com/MirrorNetworking/Mirror
- https://raw.githubusercontent.com/heroiclabs/nakama/master/CHANGELOG.md
- https://raw.githubusercontent.com/godotengine/godot-docs/master/tutorials/networking/high_level_multiplayer.rst
- https://github.com/pond3r/ggpo
- https://mas-bandwidth.com/choosing-the-right-network-model-for-your-multiplayer-game/
- https://heroiclabs.com/docs/nakama/concepts/multiplayer/authoritative/
- https://docs.unity3d.com/Packages/com.unity.netcode.gameobjects@2.7/api/Unity.Netcode.RpcAttribute.html
