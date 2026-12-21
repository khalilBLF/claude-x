# WebRTC in practice

> Read when: building calls, video rooms, screen share, P2P data channels, voice transport for agents, or debugging "connects on Wi-Fi but not on 4G", one-way audio, black video, echo.

## Pieces you must ship
| Piece | What it does | Your job |
|---|---|---|
| Signaling | exchanges SDP offer/answer and ICE candidates | your own WebSocket/HTTP channel, authenticated; not part of WebRTC |
| STUN | tells a peer its public address (server-reflexive candidate) | cheap; public or self-hosted |
| TURN | relays media when direct paths fail (symmetric NAT, UDP blocked) | required in production; costs bandwidth; TCP and TLS 443 listeners |
| SFU | forwards each sender's stream to many receivers | needed past ~3-4 participants |
| Media | `getUserMedia`, codecs (Opus audio, VP8/VP9/H.264/AV1 video), DTLS-SRTP | constraints, device switching, permissions UX |

## Topology
| Topology | Upload per client | Use |
|---|---|---|
| P2P mesh | (n-1) streams | 1:1 calls, 3 peers max |
| SFU | 1 stream (or simulcast layers) | rooms, webinars, voice agents (LiveKit, mediasoup, Janus, Pion-based) |
| MCU (server mixes) | 1 | legacy devices, recording composites; CPU-heavy |
| WHIP/WHEP | ingest/playback over HTTP signaling (WHIP is RFC 9725) | broadcast from OBS/encoders, low-latency viewing |

Defaults: LiveKit (Apache-2.0, Go server 1.x, SDKs for web/mobile, Agents framework for AI voice) when you want rooms, auth tokens, recording and SDKs done; mediasoup v3 (C++ SFU behind a Node or Rust module, `mediasoup-client` in the browser; you bring the signaling) when you want a low-level SFU library inside your own server. LiveKit also covers simulcast, VP9/AV1 SVC, E2EE and JWT room tokens; recording is the separate Egress service. Managed SFU when nobody will operate UDP servers.

## Signaling flow (P2P)
1. Caller creates `RTCPeerConnection({ iceServers })`, adds tracks, `createOffer()`, `setLocalDescription()`, sends SDP over signaling.
2. Callee `setRemoteDescription(offer)`, adds tracks, `createAnswer()`, `setLocalDescription()`, sends answer.
3. Both send ICE candidates as they appear (`onicecandidate`, trickle ICE) and add received ones with `addIceCandidate`.
4. Renegotiation (adding screen share, toggling video) goes through `onnegotiationneeded`. Use the "perfect negotiation" pattern from the W3C/MDN examples: one side is polite (rolls back on glare), the other impolite, so simultaneous offers do not deadlock.
5. Queue candidates that arrive before `setRemoteDescription`; adding them early throws.

## ICE servers and coturn
Mint short-lived TURN credentials per session on your backend (TURN REST scheme supported by coturn `use-auth-secret`):
```js
import { createHmac } from 'node:crypto';
function turnCredentials(userId, secret, ttlSec = 3600) {
  const username = `${Math.floor(Date.now() / 1000) + ttlSec}:${userId}`;
  const credential = createHmac('sha1', secret).update(username).digest('base64');
  return { urls: ['turn:turn.example.com:3478?transport=udp', 'turn:turn.example.com:3478?transport=tcp',
                  'turns:turn.example.com:443?transport=tcp'], username, credential };
}
```
coturn essentials (`turnserver.conf`): `use-auth-secret`, `static-auth-secret=<from secret store>`, `realm=`, `listening-port=3478`, `tls-listening-port=443` (or 5349 behind a TCP proxy on 443), `cert`/`pkey`, `min-port`/`max-port` relay range opened in the firewall, `external-ip=<public>/<private>` behind NAT, `denied-peer-ip` for RFC 1918 and metadata ranges, `no-multicast-peers`, never `allow-loopback-peers` or `server-relay` in production.

Budget TURN bandwidth: a relayed 1 Mbit/s video call costs that traffic in and out of the TURN box for the whole call. Measure relay ratio (`candidate-pair` with `relay` type in stats) in production.

## Media constraints and devices
- `getUserMedia` needs a secure context (HTTPS or localhost) and a user gesture for good UX; handle `NotAllowedError` (denied), `NotFoundError` (no device), `NotReadableError` (device busy, common on Windows).
- Audio for speech: `{ echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }`. Turn AEC off only for music.
- Re-enumerate devices on `devicechange`; replace tracks with `RTCRtpSender.replaceTrack()` (no renegotiation).
- iOS Safari: video elements need `playsinline` and `muted` for autoplay; remote audio needs a prior user gesture; backgrounding the tab can suspend capture.
- Simulcast (`sendEncodings` with `rid`s) lets the SFU pick a layer per receiver; SVC (VP9/AV1 `scalabilityMode`) where supported.

## Data channels
- `createDataChannel('x', { ordered: false, maxRetransmits: 0 })` for game state/cursors (latest wins); default ordered+reliable for chat/files.
- Keep messages small (16 KiB is the safe interoperable size); chunk files and watch `bufferedAmount` + `bufferedamountlow` for backpressure.
- Data channels still need TURN on hostile networks; they ride the same ICE connection.

## Debugging
| Symptom | Cause | Fix |
|---|---|---|
| Works on LAN, fails on cellular/office | no TURN, or TURN UDP only | TURN TCP + TLS 443; check `relay` candidates exist |
| ICE `failed` after minutes | network change, NAT rebinding | `restartIce()` on `iceconnectionstatechange` = `failed`/`disconnected` timeout |
| One-way audio | remote side autoplay blocked; track muted; asymmetric firewall | play after gesture; check `inbound-rtp` bytes rising on both sides |
| Echo | AEC off, or remote audio played through a different output than AEC references | keep AEC on; avoid routing remote audio through Web Audio graphs that bypass AEC |
| Black video | track ended, camera busy, codec mismatch | check `track.readyState`, `outbound-rtp` frames encoded, SDP codecs |
| `InvalidStateError` on `addIceCandidate` | candidate before remote description | queue candidates |
| Glare: both peers stuck | simultaneous offers | perfect negotiation |
| High latency audio | jitter buffer growth, TURN far away | TURN/SFU region near users (for Algeria: measure EU regions first) |

Tools: `chrome://webrtc-internals` (dump and attach to the bug), `about:webrtc` in Firefox, `pc.getStats()` fields to log every 5-10 s: `candidate-pair` `currentRoundTripTime` and local/remote candidate types, `inbound-rtp` `jitter`/`packetsLost`/`jitterBufferDelay`, `outbound-rtp` `qualityLimitationReason`, transport `availableOutgoingBitrate`.

## Security
- DTLS-SRTP encryption is mandatory in WebRTC; the SFU still sees media unless you add end-to-end encryption (insertable streams / SFrame-style, supported by LiveKit E2EE).
- Authenticate signaling and room joins; room ids are not secrets. LiveKit uses signed JWT access tokens with per-room grants: mint server-side with short TTL.
- Browsers hide local IPs behind mDNS host candidates; do not try to defeat that.
- Recording and voice-agent transcripts are personal data: consent, retention and region rules (`../speech-voice/MODULE.md`).

## Verify
- Unit-test signaling state machine with fake peers (offer/answer order, candidate queueing, glare).
- Headless browser test with fake devices: Chromium flags `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream`, two pages in one room, assert `inbound-rtp.bytesReceived` grows. Without a browser in the sandbox: NOT_RUN(unavailable).
- TURN check: Trickle ICE sample page or `turnutils_uclient` from coturn against your TURN with fresh credentials; force relay with `iceTransportPolicy: 'relay'` in a test build.

## Sources
- RFC 9725 WHIP: https://www.rfc-editor.org/rfc/rfc9725
- coturn manual (TURN REST credentials, peer restrictions): https://manpages.ubuntu.com/manpages/noble/man1/coturn.1.html
- LiveKit Agents releases: https://github.com/livekit/agents/releases
- mediasoup v3 docs: https://mediasoup.org/documentation/v3
- Safari 26.4 WebRTC/WebTransport notes: https://webkit.org/?p=17862
