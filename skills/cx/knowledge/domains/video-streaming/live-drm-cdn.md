# Live streaming, DRM and CDN delivery

> Read when: building live channels (ingest, transcoding, LL-HLS/LL-DASH, DVR, WebRTC broadcast), protecting content (signed URLs, EME/DRM, key rotation), configuring CDN caching, or estimating and cutting delivery cost.

## Pick the latency tier
| Tier | Typical glass-to-glass | Stack | Cost profile |
|---|---|---|---|
| Standard HLS/DASH | ~15-30 s (3 segments of 4-6 s + encode + CDN) | segmenter + CDN | cheapest per viewer, cache-friendly |
| Reduced-latency HLS | ~6-10 s | 2 s segments, `liveSyncDurationCount` 3 | more requests, still cheap |
| LL-HLS / LL-DASH | ~2-5 s | 1 s parts (Apple recommendation) or CMAF chunks, blocking playlist reload, origin support | needs a capable origin/CDN |
| WebRTC | < 0.5 s | WHIP ingest, SFU (LiveKit, mediasoup), WHEP or SDK playback | SFU egress per viewer; scale by cascading SFUs |
| Media over QUIC | sub-second, CDN-like fan-out | relays (Cloudflare MoQ beta: draft-18, still serves 16/14) | experimental in 2026; relay tokens sit in URL paths, so scrub access logs |
Pick the slowest tier the product tolerates; each step down in latency costs reliability and money. Betting, auctions, co-watching and live shopping justify WebRTC; concerts and sports usually do not.

## Ingest
- RTMP: universal from OBS/encoders, TCP, H.264/AAC (Enhanced RTMP adds HEVC/AV1 in newer tools); use RTMPS.
- SRT: UDP with retransmission and AES encryption (`passphrase`); `latency` = RTT multiplier x path RTT, so retransmissions fit inside it. Haivision's conservative table by worst sustained loss: ≤1% x3 (floor 60 ms when RTT ≤ 20 ms), 3% x4, 7% x6, 10-12% x8, 21% x10, 25% x13, 27-30% x14, 40% x30. Measure RTT and loss on the real path first (the stats show both); set the same latency on both ends (the higher wins). Beats RTMP over lossy long-haul links.
- WHIP (RFC 9725): WebRTC ingest over HTTP signaling, from browsers and WebRTC-native encoders; pairs with SFUs (`../realtime-networking/webrtc.md` owns ICE/TURN/SFU internals).
- Stream keys: per channel, revocable, never in client code; rotate on leak; rate-limit connects.
- Redundancy: two encoders to two ingest points; the packager switches on failure without restarting playlists (discontinuity tags when timelines break).

## Live packaging
- Sliding window media playlists (for example 5-10 minutes for DVR, more on request); `EXT-X-PROGRAM-DATE-TIME` on segments for sync, clipping and ad insertion.
- Discontinuities: `EXT-X-DISCONTINUITY` when the encoder restarts or timestamps jump; `EXT-X-DISCONTINUITY-SEQUENCE` when old ones slide out.
- Ads and markers: SCTE-35 cues mapped to `EXT-X-DATERANGE`; server-side ad insertion stitches ad segments into the playlist (watch for codec/ladder mismatches between ads and content).
- End of event: `EXT-X-ENDLIST` turns the playlist into VOD; keep segments available for the replay window.

## LL-HLS specifics (Apple spec and RFC 8216bis drafts)
- Parts: `EXT-X-PART-INF:PART-TARGET` (1 s recommended; at least the p95 RTT, preferably 3x); `PART-HOLD-BACK` ≥ 3x part target.
- Blocking playlist reload: clients request `?_HLS_msn=N&_HLS_part=M`; the origin holds the request until that part exists. The CDN cache key must include these params and must allow the origin to answer slowly.
- `EXT-X-PRELOAD-HINT` lets clients request the next part before it exists; origins must hold, not 404, those requests.
- Delta updates (`CAN-SKIP-UNTIL`, `_HLS_skip=YES`) for playlist windows longer than two minutes (Apple SHOULD); `CAN-SKIP-UNTIL` at least 6x target duration.
- `EXT-X-RENDITION-REPORT` for each other rendition so players switch without an extra playlist round trip.
- Players: hls.js with `lowLatencyMode: true`; Safari native; test with real CDN paths, not only origin.

## LL-DASH
- CMAF chunks (e.g. 0.5-1 s inside 2-6 s segments) delivered with HTTP chunked transfer as they are encoded; `availabilityTimeOffset` in the MPD tells players chunks arrive early; a `ServiceDescription` latency target lets dash.js catch up by adjusting playback rate.
- The CDN must pass chunked responses through without buffering whole segments.

## WebRTC broadcast notes
- Simulcast from the publisher (3 layers) lets the SFU pick per viewer; SVC (VP9/AV1) does the same in one stream.
- Recording/rebroadcast: SFU egress to HLS (LiveKit Egress, or an ffmpeg/GStreamer pipeline) for the large passive audience.
- Viewer counts beyond a single SFU need cascading or a CDN tier; budget server egress per viewer-minute.

## DRM
| Piece | What it is | Trap |
|---|---|---|
| EME + CDM | browser API and content decryption module | needs HTTPS; behaviour differs by browser |
| Widevine | Chrome, Android, many TVs; security levels L1 (hardware) and L3 (software) | licence policies often allow HD/UHD only on L1 |
| FairPlay | Safari/iOS/tvOS | needs Apple's FairPlay Streaming credentials and a certificate endpoint |
| PlayReady | Edge/Windows, many TVs | SL2000 vs SL3000 robustness for UHD |
| CENC schemes | `cenc` (AES-CTR) and `cbcs` (AES-CBC pattern) | FairPlay needs `cbcs`; package once with `cbcs` to cover the three systems on current devices, check legacy devices that only do `cenc` |
- Licence proxy: player → your licence endpoint (checks session, entitlement, concurrency, geo) → DRM vendor; return licence with short validity for rentals, persistent licences only for offline features.
- Key rotation for long live events; separate keys per quality tier (SD/HD/UHD) when policies differ.
- Output protection: HDCP requirements in licences cause black video on non-compliant displays; surface a clear error.
- Shaka: `drm.servers` map per key system; hls.js: `emeEnabled: true` + `drmSystems` (`licenseUrl` per key system).

## Signed delivery without DRM
- Signed URLs per object do not fit HLS well (hundreds of segment URLs); use signed cookies or path-prefix tokens covering the asset folder, with short TTL refreshed by the app.
- Bind tokens to path and expiry; add IP or session binding only when users do not roam networks often (mobile switches IPs).
- Keep the multivariant playlist uncacheable per user if it embeds tokens, or put tokens in cookies so playlists stay cacheable.

## CDN caching
| Object | Cache-Control | Notes |
|---|---|---|
| Media segments (VOD and live) | long, `immutable` | versioned paths make purges unnecessary |
| Init segments | long | change path when encoding changes |
| VOD playlists | long (hours/days) | version path on re-encode |
| Live media playlist | ≤ half target duration (e.g. 1-2 s for 4 s segments) | request collapsing at the edge protects origin |
| LL-HLS playlist with `_HLS_*` params | short, param-aware cache key | origin must support blocking |
| 404 for a not-yet-available live segment | do not cache, or ~1 s | a cached 404 stalls every viewer of that edge |
- Origin shield (one tier between edges and origin) for live and for object storage origins; watch the hit ratio per object type.
- `Content-Type`: `application/vnd.apple.mpegurl` (or `application/x-mpegURL`) for m3u8, `video/mp4` / `video/iso.segment` for fMP4 segments, `application/dash+xml` for MPD, `text/vtt` for WebVTT.
- CORS on all of it for MSE players; `Range` support for byte-range playlists.

## Cost
- Egress ≈ viewers x hours x average delivered bitrate: 1 Mbit/s for one hour = 450 MB. 10,000 viewer-hours at 3 Mbit/s ≈ 13.5 TB.
- Levers in order: top-rung bitrate and level capping, HEVC/AV1 rungs for capable devices, per-title ladders, cache hit ratio (origin egress is billed twice), storage lifecycle for old renditions.
- Live transcoding is billed per channel-hour (vendors) or by CPU/GPU (self-hosted): turn channels off when idle; transcode only the rungs your audience uses.

## Symptom → first three checks
| Symptom | Check first |
|---|---|
| Live drifts further behind over time | player not catching up (playback-rate catch-up off); encoder slower than real time; playlist TTL too long |
| Viewers stall together at the same moment | cached 404/410 for an upcoming segment; origin restart; encoder gap without discontinuity |
| LL-HLS clients poll like normal HLS | origin lacks blocking reload; CDN strips query params |
| DRM fails only on Safari | `cenc` instead of `cbcs`; FairPlay certificate URL; licence response format |
| 403 halfway through a movie | token TTL shorter than the session without refresh |

## Sources
- https://developer.apple.com/streaming/hls-authoring-specification-for-apple-devices.html
- https://developers.cloudflare.com/moq/index.md
- https://doc.haivision.com/SRT/1.5.3/Haivision/rtt-multiplier
- https://raw.githubusercontent.com/video-dev/hls.js/master/docs/API.md
