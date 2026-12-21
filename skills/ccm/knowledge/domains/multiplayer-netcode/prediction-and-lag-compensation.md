# Prediction, interpolation, lag compensation, rollback, anti-cheat

> Read when: tuning how the game feels under latency: clock sync, client prediction and reconciliation, interpolation buffers, lag-compensated hits, rollback or lockstep, and cheat-resistant authority. Verified: 2026-12-21 (Valve lag compensation, Gaffer snapshot articles, mas-bandwidth network model guide).

## 1. Time: one clock, measured in ticks
- The server tick counter is the only clock. Clients estimate `serverTick` from snapshots: `estimate = lastSnapshotTick + (now - arrival) / tickMs`, smoothed (EMA over ~20 samples), with outliers dropped.
- RTT: ping/pong with the client's send time echoed; keep the minimum over a sliding window as the "true" path delay and the spread as jitter.
- Client input timeline runs **ahead** of the server: `clientTick = serverTickEstimate + ceil((RTT/2 + inputBuffer) / tickMs)`, so its input for tick T arrives just before the server simulates T.
- Keep it aligned with **time dilation**: when the server reports the client's inputs arriving too late (buffer empty) or too early (buffer deep), run the client sim a few percent faster or slower for a while. Hard resyncs only on large drift (> ~250 ms).
- Server input buffer: 1-2 ticks of slack per client. If input for T is missing, repeat the last input (and mark it predicted); when the real one arrives late, drop it, do not rewind the whole server.

## 2. Client prediction and reconciliation
What to predict: own movement, own weapon recoil/animations/sounds, projectile visuals, UI cooldowns. What not to predict: damage, kills, pickups that others contest, currency. Show predicted hits as "pending" (hit marker sound may play, health bar waits).

Loop per client frame:
1. Sample input -> `Input{ seq, tick, axes, buttons, aim }`, push to `pending`, send the last 3-5 inputs in one unreliable packet (redundancy beats retransmit).
2. Apply `step(state, input, DT)` locally at once.
3. On snapshot: set authoritative state for tick `ackTick`, drop inputs with `seq <= lastAcked`, replay the rest.
4. Compute visual error `oldRender - newRender`; add it to a render offset that decays exponentially (half-life ~50-100 ms). Never move the collision body by the offset.

Traps:
- Replaying with a different `dt` or a variable frame time diverges immediately. Fixed DT on both sides.
- Physics engines are not rewindable cheaply: predict a kinematic character controller, not rigid-body piles. For predicted vehicles keep the state small (position, velocity, rotation, angular velocity).
- Replaying 30+ inputs per snapshot at high RTT costs CPU: bound `pending` (e.g. 1 s of inputs) and drop beyond, which forces a snap.
- Predicted spawns (projectiles) get temporary client ids; the server's spawn message carries the client's temporary id so the client can merge instead of duplicating.
- Misprediction logging: record error magnitude per correction; a constant small error means a client/server rule mismatch, spikes mean collisions with other players (expected).

## 3. Interpolation buffer math
- Render time = `serverTickEstimate - delay`. Valve's classic default is 100 ms at 20 updates/s (two snapshot intervals, survives one lost packet). Glenn Fiedler's rule of thumb is three intervals (survives two consecutive losses): 300-350 ms at 10 pps, ~150 ms at 30 pps, ~85 ms at 60 pps.
- Adaptive delay: track jitter (p95 inter-arrival deviation) and target `delay = k * interval + jitterP95`; move delay slowly (a few ms per second) so remote players do not speed up or slow down visibly.
- Interpolate positions linearly, or Hermite when you send velocity; slerp rotations; snap discrete states (animation state, alive/dead) at the snapshot boundary.
- Buffer underrun (no snapshot after render time): extrapolate at most one interval with last velocity, then freeze. Long extrapolation looks worse than a pause (Fiedler's 200 ms extrapolation test was poor).
- Teleports: send a teleport counter/flag so the client snaps instead of lerping across the map.

## 4. Lag compensation (server-side rewind)
- Valve's model: when a usercmd arrives, the server moves other players' hitboxes back to where the shooter saw them, i.e. `command time = server time - packet latency - client interpolation delay`, runs the hit test, then restores. Source keeps 1 s of history (`sv_maxunlag`, default and max 1) and by default compensates players only; `LAG_COMPENSATE_HITBOXES` rewinds positions and hitboxes.
- Your implementation: ring buffer of `(tick, entityId, pose/hitbox AABBs)` for the max rewind; the client sends the tick it was rendering (`renderTick`) with the fire command; the server clamps it to `[now - maxRewind, now]` and checks it against its own RTT estimate (± jitter) for that client.
- Choose `maxRewind` by design, not physics: 150-250 ms keeps "favour the shooter" fair for most players; above it, high-ping players must lead targets. Document it for players.
- Side effects you accept: victims die behind cover ("shot around the corner"); peeker's advantage (the peeker sees the defender first by roughly one-way latency + interp delay). Mitigate with higher tick/send rates and lower interp delay, not with more rewind.
- Re-validate cheap invariants at current time: shooter alive, weapon ready, ammo, fire rate, origin within tolerance of the shooter's server position, LOS not blocked by now-closed doors.
- Projectiles: either simulate on the server from the fire tick (fast-forward the projectile by the latency it "missed") or rewind on impact; pick one and keep visuals predicted.
- Never compensate movement-blocking collision for everyone; only the hit query.

## 5. Rollback (GGPO-style)
- Fit: 2-4 players, deterministic simulation, tiny state (fighting games, platform fighters, some sports/racing). Each peer simulates every frame with local input immediately and *predicts* remote input (repeat last). When the real remote input arrives and differs, load the saved state at that frame and resimulate to now.
- Budget: save state every frame (memcpy-able structs, no pointers); resimulation of N frames must fit in one frame alongside rendering. Common tuning: 2-3 frames of input delay at 60 Hz (Fiedler) plus up to ~7-8 frames of rollback window; beyond the window, stall (wait for input) rather than desync. Player count stays small: ~4-8, rarely up to 32.
- Render only the final frame of a resimulation; suppress sounds/particles for frames that were rolled back unless they still happen ("effects confirmed on the confirmed frame").
- Desync detection: checksum (e.g. CRC of the serialized state) on confirmed frames, exchange every N frames, log the first differing frame and dump both states.
- Libraries: GGPO (C++, MIT), GGRS (Rust, used with Bevy via `bevy_ggrs`). They give session management, input exchange and spectators; determinism is still your job.
- Rollback over a relay/server is fine; the server need not simulate, but then it cannot arbitrate cheating beyond input validation.

## 6. Deterministic lockstep (RTS, large unit counts)
- Peers exchange only commands, scheduled for execution a fixed number of turns ahead (turn = e.g. 100-200 ms holding several sim ticks). Bandwidth is independent of unit count; latency is hidden by instant local feedback (acknowledge sounds, move markers).
- Requirements: bit-identical simulation everywhere. Fixed-point math or a single compiler/arch with strict FP; no `Math.random`, no wall clock, no hash-map iteration order, no multithreaded reduction order, stable sort with total order on ties (sort by entity id).
- Late joiners and reconnects need a full state snapshot or a replay from the start; decide early, it shapes save-state design.
- Cheating surface: map hacks (every peer has full state). Accept it, or move to a server-authoritative model with fog of war.
- Pure peer-to-peer lockstep lets a lag switch stall everyone indefinitely; run it through a relay with its own clock that times out and drops the laggard (Fiedler's recommendation), or a simulation server when rewards and progression must be secure.
- Test: record command streams, run the sim headless twice and on every target platform, compare per-tick checksums in CI.

## 7. Choosing a model
| Game | Model | Why |
|---|---|---|
| FPS/TPS, 2-64 players | Server-authoritative, prediction + interpolation + lag comp | Cheat resistance, scales with relevancy |
| Fighting, 1v1 | Rollback P2P or relayed | Frame-exact local feel, tiny state |
| RTS, 1000s of units | Lockstep | Bandwidth ~ commands, not units |
| Co-op PvE, casual | Host/relay authoritative, light validation | Cheap hosting; cheating hurts only friends |
| MMO | Server-authoritative zones, 5-20 Hz, heavy interest management | Thousands of entities per zone |
| Physics sandbox with many bodies | Server-authoritative, state sync with priority; or distributed authority per object | Rollback of big physics is too costly |

## Anti-cheat
Floor (server):
- Authority: inputs only; the server computes movement, hits, inventory, economy.
- Rate: one input per tick per client; inputs for future ticks beyond the buffer are dropped; tick/time fields clamped.
- Magnitude: max speed with tolerance for lag bursts (accumulate a "movement budget" over 1-2 s rather than per-tick hard limits, which false-positive on jitter); aim delta per tick; fire rate; reload state.
- Information: send only relevant/visible entities (PVS, distance, team); send enemy positions slightly late or with reduced precision outside view if the design allows; audio cues computed server-side.
- Economy: purchases and loot are reliable server-side transactions with idempotency (see `../payments-commerce/MODULE.md` when real money is involved).

Detection (statistics, offline): reaction-time distributions, aim snap angular velocity, headshot ratios vs rank, impossible knowledge (pre-aiming through walls repeatedly). Flag for review, ban in waves; instant bans teach cheat authors which check fired.

Client side: integrity checks, obfuscation, commercial kernel-level anti-cheat for competitive PC titles. These raise cost but are bypassed; never rely on them for authority. Keep any client checks out of the gameplay path so false positives do not break legit players.

Abuse cases to test explicitly: lag switch (hold packets then flood), backtrack (send old render ticks to rewind further), speed hack (client clock faster), teleport (position packets), duplicated transactions (replay reliable messages), oversized/NaN payloads.

## Sources
- https://developer.valvesoftware.com/wiki/Lag_Compensation (facts)
- https://gafferongames.com/post/snapshot_interpolation (facts)
- https://github.com/pond3r/ggpo (MIT; concepts)
- https://colyseus.io/blog/colyseus-018-is-here/ (facts)
- https://mas-bandwidth.com/choosing-the-right-network-model-for-your-multiplayer-game/ (facts: input delay, player counts, relay lockstep)
