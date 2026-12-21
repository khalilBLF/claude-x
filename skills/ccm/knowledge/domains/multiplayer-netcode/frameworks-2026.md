# Multiplayer frameworks in 2026: Colyseus, Nakama, Mirror, Unity NGO, Godot

> Read when: the project uses Colyseus, Nakama, Mirror, Netcode for GameObjects, Unreal replication or Godot high-level multiplayer and you need the authority API, the version traps and the mistakes each one invites. Verified: 2026-12-21 (Colyseus 0.18 post + npm, Nakama CHANGELOG 3.43.1 + authoritative docs, NGO 2.7 API docs + 3.0 post, Mirror README, Unreal Iris docs + Epic forum, Godot docs source).

## Picking one
| Need | Pick | Watch out |
|---|---|---|
| Browser/JS game, rooms, state sync, TS on both ends | Colyseus 0.18 | WebSocket transport: design for 100-200 ms interp delay |
| Accounts, social, matchmaker, leaderboards, storage + authoritative matches | Nakama 3.43 (Go server; TS/Lua/Go runtime) | Match loop is your code; you still write prediction/interp on the client |
| Unity, open source, dedicated servers, proven | Mirror (MIT) | README lists prediction as researching and lag compensation beta; a `PredictedRigidbody` component ships for physics objects |
| Unreal Engine | Built-in replication + Character Movement prediction; Iris opt-in | Server RPC parameters are client-controlled; Reliable RPC queue overflow disconnects |
| Unity first-party, GameObjects | NGO 2.x (Unity <= 6.6) / 3.0 (Unity 6.7 LTS+) | 3.0 pulls Netcode for Entities as a dependency; script updater renames namespaces |
| Unity, DOTS, competitive shooters | Netcode for Entities | Built-in prediction/interp; ECS learning curve |
| Godot 4 | High-level `@rpc` + ENet, `MultiplayerSpawner`/`MultiplayerSynchronizer` | No built-in prediction/lag comp; RPC trust is on you |
| Rust/Bevy fighting game | GGRS (`bevy_ggrs`) rollback | Determinism is your job |

## Colyseus 0.18 (released 2026-08-20, "last release before 1.0")
Server:
- Simulation: `setFixedTimestep(fn, 30)` runs the room simulation at a fixed rate and tells clients the tick rate at join; `setTimestep()` replaces `setSimulationInterval()` (old name still works).
- Inputs: `defineInput()` buffers client inputs per session, with `sanitize` to clamp values. Treat sanitize as the validation layer: clamp axes, drop NaN, enforce one input per tick.
- Lag compensation: `allowRewindState({ maxRewindMs: 500 })` records entity positions each broadcast; `rewind.lastSeenBy(sessionId)` gives the world as that client last saw it for hit tests. Lower `maxRewindMs` to your design cap (150-250 ms) rather than keeping the example value.
- Messages: `this.onMessage(type, (client, payload) => ...)`; 0.18 adds `room.request()` on the client with a returned value or `ctx.reject()` on the server, useful for purchases/inventory with explicit failure.
- `beforeUpgrade` inspects the WebSocket upgrade request before the handshake: reject missing/invalid auth there.
Client:
- `Predict.get()` and `predict.reconciler()` rewind to authoritative state, replay unacked inputs and smooth errors; remote entities interpolate ~100 ms in the past by default. Share the movement function between client and server (the release encourages it).
State:
- `@colyseus/schema` 5.0: ~2.4x faster encoder; decorator-free `schema()` syntax is default (decorators still work); at most 63 fields per Schema; `.patchOnly()`/`.fullStateOnly()`; `t.quantized()`/`t.angle()` for bandwidth; `StateView.subscribe()` for per-client collections; `t.stream()` experimental for large collections.
Packages (npm, 2026-12): server `colyseus`/`@colyseus/core` 0.18.x, client `@colyseus/sdk` 0.18.x (the old `colyseus.js` client stops at 0.16: do not mix), `@colyseus/react` hooks, `@colyseus/schema` 5.0.x.
Breaking in 0.18: `client.id` removed (use `client.sessionId`); `setMetadata()` replaces instead of merging; `@colyseus/fossil-delta-serializer` removed; `@colyseus/auth` changed its password hasher (existing email/password users must reset).
Mistakes:
- Writing `player.x = message.x` in `onMessage`: client-authoritative movement. Store the input, simulate in the fixed step.
- Putting secret fields (other players' hands, hidden roles) in shared state: use `StateView` per client.
- Heavy synchronous work in `onMessage` blocks the event loop for every room in the process.

## Nakama 3.43 (3.43.0 2026-12-14, 3.43.1 2026-12-19)
- Authoritative multiplayer = a match handler you register: `matchInit` (returns initial state, tick rate, label), `matchJoinAttempt` (accept/reject, check auth/metadata), `matchJoin`, `matchLeave`, `matchLoop` (runs every tick with the messages received since the last tick), `matchTerminate`, `matchSignal`.
- In `matchLoop`, process the queued messages as inputs, step the simulation, and `broadcastMessage` the snapshot (op codes per message type). Validate each message's op code, size and sender presence; the loop is single-threaded per match, so keep it under the tick budget.
- Budgets from Heroic Labs' docs: at most one message per tick per presence in each direction (excess may be dropped with a logged error), payloads well under the 1500 B MTU, match labels <= 2 KB and updated at most once per tick; start the tick rate low and raise it 1-2 at a time.
- Relayed matches (client-relayed messages) are not authoritative: fine for casual co-op, wrong for competitive.
- 3.43 changes that bite: match join with a session token instead of a match token now fails and match tokens must carry an expiry; `socket.processing_timeout_ms` (default 10 s) cancels slow hooks/RPCs; JS/TS match handlers are interrupted when their match stops; behind a load balancer keep `socket.proxy_count` >= 1 or client IPs (and lockouts) are wrong.
- Return `null` state from `matchLoop` to end the match; persist results through storage/leaderboard APIs inside the server, never from client reports.
- 3.41: storage version conflicts return gRPC `FAILED_PRECONDITION` (code 9) instead of `INVALID_ARGUMENT` (3): update client error handling that switched on the old code.
- Use the matchmaker for skill/region grouping; create the authoritative match from the matchmaker-matched hook so clients cannot pick match ids.

## Mirror (MIT)
- Transports built in: KCP (reliable UDP, default), Telepathy (TCP), WebSockets. Status per the README: snapshot interpolation stable, lag compensation beta.
- Authority: `[Command]` runs on the server, called by the owning client. `[Command(requiresAuthority = false)]` lets any client call it; then add a `NetworkConnectionToClient sender = null` parameter (filled by Mirror) and check what `sender` may do.
- `[SyncVar]` and `SyncList` flow server -> clients; hooks run on clients. Never let gameplay rely on client-side SyncVar writes.
- `[ClientRpc]`/`[TargetRpc]` server -> clients; send secrets only with `[TargetRpc]` to the right connection.
- `NetworkTransform` has a client-authority option ("sync direction" client to server): convenient for co-op, a speed/teleport hack for competitive games. Prefer server authority with input commands.
- Interest management components (spatial hashing, distance, team/scene) cut bandwidth; add one before the player count grows.

## Unity Netcode for GameObjects
Versions:
- NGO 1.x is deprecated in the Unity 6000.3 editor; 2.x is the line for Unity 6.x up to 6.6 (2.9 docs current in 2026).
- NGO 3.0.0 (2026-09-17) requires Unity 6.7 LTS (editor 6000.7.0b1+), adds a hard dependency on Netcode for Entities 7.0.0 (auto-installed, not yet used), renames assemblies/namespaces (`Unity.Netcode.Editor` -> `Unity.Netcode.GameObjects.Editor`, `NetworkTime` -> `Unity.Netcode.GameObjects.Timing`) and turns long-deprecated APIs into compile errors. Stay on 2.x for Unity <= 6.6.
Authority:
- `NetworkVariable<T>` write permission defaults to server; `NetworkVariableWritePermission.Owner` lets the owning client write. Use Owner only for cosmetic, client-predicted data (look direction for animation), never health, ammo, score, currency or inventory.
- RPCs: universal `[Rpc(SendTo.Server)]` (with `RpcParams`) is the supported style; 2.9 deprecated `RequireOwnership` for `InvokePermission`, the first step toward retiring `[ServerRpc]`/`[ClientRpc]`. **Universal RPCs default to `InvokePermission = RpcInvokePermission.Everyone`**: any client may call a server RPC on any player's object. Set `InvokePermission = RpcInvokePermission.Owner` (or `.Server`) on gameplay RPCs, or read `rpcParams.Receive.SenderClientId` and check ownership; never trust a `clientId` parameter the client sends (probe `ngo-serverrpc-any-client-no-sender`).
- `NetworkTransform` is server-authoritative; owner-authoritative variants (client network transform / authority mode owner) trade cheat resistance for responsiveness.
- Topologies: client-server (dedicated or host) and distributed authority (ownership spread across clients with a service): distributed authority is for co-op/casual, not competitive integrity.
- Visibility: `NetworkObject.CheckObjectVisibility`, `NetworkShow`/`NetworkHide` for interest management and secrets.
- Tools: Multiplayer Tools (Network Simulator, runtime stats), Multiplayer Play Mode (several players in one editor).
Mistakes: spawning from clients (only the server spawns), doing `IsOwner` checks for security (they run on the client), relying on `OnValueChanged` ordering across different variables.

## Unreal Engine replication (5.9)
- Server RPCs (`UFUNCTION(Server, Reliable|Unreliable)`) run on the server for the owning connection's actors, but every parameter is client-controlled: send intent (`ServerFire(AimDir, ClientTick)`), never outcomes (`ServerApplyDamage`, `ServerSetHealth`; probe `unreal-server-rpc-sets-outcome`). `WithValidation`: `_Validate` returning false disconnects the caller (impossible inputs only); clamp ranges in the implementation.
- Reliable RPCs queue until acked; flooding them (per-tick movement, aim, cosmetic spam) overflows the reliable buffer and closes the connection. Streams go Unreliable or through replicated properties (probe `unreal-reliable-rpc-for-stream`).
- Replicated properties: `UPROPERTY(ReplicatedUsing = OnRep_Health)` + `DOREPLIFETIME_CONDITION` in `GetLifetimeReplicatedProps`; conditions (`COND_OwnerOnly` for ammo/inventory, `COND_SkipOwner` for predicted values) are your information-hiding tool. Arrays of items: `FFastArraySerializer` for per-element deltas. Push model (`MARK_PROPERTY_DIRTY`) cuts server CPU for rarely changing properties.
- Character Movement Component already does prediction + reconciliation (saved moves, server corrections); custom abilities that change movement must go through its saved-move flags or you get corrections every dash. Projectiles and hitscan are your code: lag compensation is not built in for arbitrary actors.
- Relevancy and frequency: `NetCullDistanceSquared`, dormancy for static actors, per-actor net update frequency and priority; Replication Graph or Iris for large player counts.
- Iris: moved from experimental to beta in 5.7 per Epic (the 5.9 docs page still labels it experimental); compiled in but off until you opt in (`SetupIrisSupport(Target)` in Build.cs, `bUseIris = true` in Target.cs, `net.Iris.UseIrisReplication=1`); legacy replication and Replication Graph are not deprecated.
- Test with PIE "Play as Client" plus network emulation (packet lag/loss) and a dedicated server build; listen-server PIE hides authority bugs because the host is the server.

## Godot 4 high-level multiplayer
- `@rpc` defaults are `@rpc("authority", "call_remote", "reliable", 0)`: only the multiplayer authority (server unless changed) may call; runs remote-only, reliable, channel 0. `"any_peer"` lets clients call it; `"call_local"` also runs locally (host-is-player); channel goes last.
- Inside an RPC, `multiplayer.get_remote_sender_id()` returns the caller's peer id. Every `any_peer` RPC that changes state must check it (owner of the node? server-only action? rate?).
- RPC declarations must match on both peers (same node path and annotations), but argument lists are not checked: validate types and ranges inside.
- ENet: `ENetMultiplayerPeer.create_server(port, max_clients)`; UDP only (forward the UDP port). Android exports need the INTERNET permission.
- Per-frame state (positions, inputs) over `"reliable"` RPCs causes head-of-line stalls under loss: use `"unreliable_ordered"` for streams, `"reliable"` for events.
- `MultiplayerSpawner` replicates spawns from the authority; `MultiplayerSynchronizer` replicates properties configured in a `SceneReplicationConfig` (per-property spawn/sync/watch, with "always" vs "on change" replication) at its replication interval: fine for slow state, not a substitute for prediction/interpolation in action games.
- Set authority with `set_multiplayer_authority(peer_id)` on the player's input node only; keep the simulated body server-owned.
- Never decode network data with objects allowed (`bytes_to_var_with_objects`, `get_var(true)`): see `../game-dev/godot.md`.

## Sources
- https://colyseus.io/blog/colyseus-018-is-here/
- https://github.com/heroiclabs/nakama/releases
- https://github.com/MirrorNetworking/Mirror
- https://discussions.unity.com/t/netcode-for-gameobjects-3-0-0-is-now-available/1736792/1
- https://raw.githubusercontent.com/godotengine/godot-docs/master/tutorials/networking/high_level_multiplayer.rst
- Nakama CHANGELOG: https://raw.githubusercontent.com/heroiclabs/nakama/master/CHANGELOG.md ; authoritative multiplayer: https://heroiclabs.com/docs/nakama/concepts/multiplayer/authoritative/
- NGO RpcAttribute / RpcInvokePermission (2.7 API): https://docs.unity3d.com/Packages/com.unity.netcode.gameobjects@2.7/api/Unity.Netcode.RpcAttribute.html ; 2.9 deprecation thread: https://discussions.unity.com/t/ngo-2-9-0-serverrpc-deprecated-requireownership-but-invokepermission-everyone-doesnt-work-properly/1707713
- Unreal Iris: https://dev.epicgames.com/documentation/en-us/unreal-engine/introduction-to-iris-in-unreal-engine ; Epic on 5.7 Iris strategy: https://forums.unrealengine.com/t/5-7-iris-strategy/2699685
Facts only; no third-party prose or code copied.
