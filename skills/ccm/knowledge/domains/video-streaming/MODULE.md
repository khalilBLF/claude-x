# Video streaming (HLS, DASH, CMAF, live)

> Load when: adaptive streaming or live video: `*.m3u8`, `*.mpd`, CMAF/fMP4 segments, ABR ladders, `ffmpeg -f hls`/`-f dash`, Shaka Packager, MediaConvert, `hls.js`, `shaka-player`, `dashjs`, `video.js`, `media-chrome`, Mux, Cloudflare Stream, IVS, LL-HLS, RTMP/SRT/WHIP ingest, WebRTC broadcast with LiveKit/mediasoup, DRM (Widevine, FairPlay, PlayReady, EME), CDN caching and egress cost, player QoE. Skip when: editing or rendering a single video file (`../graphics-media/MODULE.md`), video calls and SFU internals (`../realtime-networking/webrtc.md`), speech captions generation (`../speech-voice/MODULE.md`). Pairs with: `../graphics-media/ffmpeg-recipes.md`, `../devops-cloud/MODULE.md`, `../performance/MODULE.md`, `../frontend/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. VOD, live, or both; the latency the product needs (seconds of glass-to-glass) and the audience size; these pick the protocol.
2. The pipeline end to end: upload/ingest (RTMP, SRT, WHIP, file) → transcoder (ffmpeg, MediaConvert, a vendor) → packager → origin/storage → CDN → player. Note who owns each hop.
3. One real multivariant playlist and one media playlist: `curl -s <master.m3u8>`; check `CODECS`, `RESOLUTION`, `FRAME-RATE`, `AVERAGE-BANDWIDTH`, `EXT-X-INDEPENDENT-SEGMENTS`, target duration, audio groups, subtitles.
4. Keyframe alignment per rendition: `ffprobe -v error -select_streams v:0 -skip_frame nokey -show_entries frame=pts_time -of csv=p=0 <rendition>`; the same timestamps must appear in every rung.
5. Player and versions: `npm ls hls.js shaka-player dashjs video.js media-chrome @mux/mux-player`; its config object (buffer, ABR, capping, DRM); error handling; teardown on route change.
6. CDN and origin headers: `curl -sI` a playlist and a segment: `Cache-Control`, `Content-Type`, `Access-Control-Allow-Origin`, `Age`/cache status, signed URL params.
7. DRM and auth: licence server URLs, key rotation, token lifetime, which devices must play (Safari/iOS, Android, smart TVs).
8. Bill: egress GB per month, cache hit ratio, storage of renditions; video cost is mostly delivered bits.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Packaging | CMAF fMP4 segments, HLS (+ DASH from the same segments if Android TV/Smart TV players need it) | MPEG-TS only for legacy set-top boxes |
| Segments | 6 s target, IDR every 2 s, every segment starts on an IDR, aligned across all renditions (Apple HLS authoring spec) | 2-4 s segments for faster live start; LL-HLS parts below |
| Video codecs | H.264 High ladder for reach; add HEVC (fMP4 only) and/or AV1 (fMP4) rungs for bandwidth savings | single-codec AV1 only for controlled device fleets |
| Ladder (16:9 H.264) | Apple example: 416x234@145k, 640x360@365k, 768x432@730k/1100k, 960x540@2000k, 1280x720@3000k/4500k, 1920x1080@6000k/7800k; default variant 2000k | per-title/content-aware ladders when catalogue size justifies analysis |
| Rate control | constrained VBR: target + `maxrate` ≈ 1.1x + `bufsize` ≈ 2x maxrate | CRF only for archives, never for ABR rungs |
| Audio | AAC-LC stereo, 48 kHz, 96-160 kbit/s, separate audio rendition group | HE-AAC only below 64 kbit/s; Dolby/multichannel as extra renditions |
| Web player | hls.js 1.7.5 for HLS; Shaka Player 5.3.9 for DASH+HLS+DRM; dash.js 5.3.0 (npm, 2026-12) | native `<video>` HLS on iOS Safari when MSE/ManagedMediaSource is missing |
| Player UI | Video.js 10.10 (10 GA 2026-10-01, composable HTML/React; hls.js engine with Mux) or media-chrome 4.19 | vendor player when the vendor also does analytics/DRM |
| Live, broadcast scale | HLS with 2-6 s segments; LL-HLS (1 s parts) for ~2-5 s latency | WebRTC (WHIP ingest, SFU, WHEP/SDK playback) for sub-second interactive audiences |
| Live ingest | SRT or RTMP from encoders/OBS; WHIP for browser and WebRTC-native encoders | vendor SDK ingest |
| DRM | CMAF `cbcs` encryption, Widevine + FairPlay + PlayReady through a multi-DRM licence service | ClearKey/AES-128 only as a deterrent, never for licensed content |
| Hosted | Mux, Cloudflare Stream, AWS (MediaConvert/MediaLive/IVS) when there is no video team | self-host when volume makes vendor per-minute pricing dominate |
| Media over QUIC | experiment only: Cloudflare MoQ relays are beta (draft-18 recommended, 2026-12) | production once IETF drafts settle |

## Rules
1. Align keyframes across every rendition: fixed GOP equal to 2 s of frames, closed GOP, scene-cut keyframes off (`-sc_threshold 0`) or forced at the same times; misaligned rungs stall or glitch on every ABR switch.
2. Start every segment with an IDR and declare `EXT-X-INDEPENDENT-SEGMENTS`; keep `EXTINF` sums within one frame of real duration.
3. Encode rungs with capped bitrate (maxrate/bufsize) and write truthful `BANDWIDTH` (peak) and `AVERAGE-BANDWIDTH`; Apple requires VOD peak within 10% of `BANDWIDTH` and recommends peak no more than 200% of average. Lying attributes make ABR pick rungs the network cannot carry.
4. Give every variant `CODECS`, `RESOLUTION` and `FRAME-RATE`; players filter on them before downloading anything.
5. Build ladders without near-duplicate rungs (about 1.5-2x bitrate steps), never above source resolution or frame rate, with a low rung ≤ ~400 kbit/s for weak mobile links.
6. Keep audio in its own rendition group and identical across video rungs, so video switches never re-buffer audio; loudness-normalize once at the mezzanine (`../graphics-media/ffmpeg-recipes.md`).
7. Player config is product code: cap level to player size, bound the back buffer (hls.js defaults `backBufferLength: Infinity`), handle fatal errors with recovery, destroy the instance on unmount.
8. Check `Hls.isSupported()` (MSE/ManagedMediaSource) first and fall back to native HLS, not the other way round, so ABR, analytics and DRM behave alike wherever hls.js runs.
9. Cache by content type: segments immutable with long TTL; VOD playlists long TTL; live media playlists TTL at most half the target duration; LL-HLS blocking-reload query params (`_HLS_msn`, `_HLS_part`) must be part of the cache key.
10. Send CORS headers on playlists, segments, keys and licence responses for MSE players; restrict origins when content is protected.
11. Protect paid content with short-lived signed URLs or cookies at the CDN plus DRM; HLS AES-128 with a key URL anyone can fetch is not protection.
12. Instrument QoE from player events: startup time, rebuffer ratio, average bitrate, rung switches, fatal errors per session; send CMCD (CTA-5004-B, hls.js/Shaka/dash.js `cmcd` config) so CDN logs join player sessions.
13. Treat uploads as hostile: probe and transcode in a sandbox with limits, never trust container metadata (see `../graphics-media/MODULE.md` Security).

Expert moves:
- Ladder from the content, not a template: animation and screen recordings reach 1080p quality at a fraction of sports bitrates; drop rungs that a convex-hull test shows are dominated.
- The top rung drives the bill: capping 1080p at a measured-quality bitrate and adding HEVC/AV1 rungs for capable devices cuts egress more than any CDN discount.
- Live latency is a sum: encoder GOP + segment or part duration x hold-back + CDN + player buffer; LL-HLS needs `PART-HOLD-BACK` ≥ 3x part target (Apple recommends 1 s parts and parts ≥ 3x p95 RTT).
- Start at the default (2000k) rung or a bandwidth estimate, not the top: the first segment sets time-to-first-frame.
- Smart TVs and old Android sticks run out of memory first: bound buffers, test on the weakest device.
- WebRTC for thousands of viewers costs SFU egress per viewer; hybrid: interactive "stage" on WebRTC, audience on LL-HLS.

## Patterns
**One-pass ladder to HLS fMP4 with ffmpeg (30 fps source; GOP = 2 s).**
```bash
ffmpeg -i mezz.mp4 -filter_complex \
 "[0:v]split=3[a][b][c];[a]scale=-2:1080[v0];[b]scale=-2:720[v1];[c]scale=-2:360[v2]" \
 -map "[v0]" -c:v:0 libx264 -b:v:0 6000k -maxrate:v:0 6600k -bufsize:v:0 13200k \
 -map "[v1]" -c:v:1 libx264 -b:v:1 3000k -maxrate:v:1 3300k -bufsize:v:1 6600k \
 -map "[v2]" -c:v:2 libx264 -b:v:2 365k  -maxrate:v:2 400k  -bufsize:v:2 800k \
 -map 0:a:0 -c:a aac -b:a 128k -ar 48000 -ac 2 \
 -preset slow -profile:v high -pix_fmt yuv420p -g 60 -keyint_min 60 -sc_threshold 0 \
 -f hls -hls_time 6 -hls_playlist_type vod -hls_segment_type fmp4 -hls_flags independent_segments \
 -master_pl_name master.m3u8 \
 -var_stream_map "v:0,agroup:aud v:1,agroup:aud v:2,agroup:aud a:0,agroup:aud,default:yes" \
 -hls_segment_filename "out/%v/seg_%04d.m4s" "out/%v/index.m3u8"
```
Set `-g`/`-keyint_min` to 2x the source fps. Then run the keyframe check (Inspect first 4) per rung and the Verify table.

**hls.js with recovery, capping and teardown.**
```js
import Hls from 'hls.js';
export function attach(video, src) {
  if (Hls.isSupported()) {
    const hls = new Hls({ capLevelToPlayerSize: true, backBufferLength: 30, maxBufferLength: 30 });
    hls.on(Hls.Events.ERROR, (_e, d) => {
      if (!d.fatal) return;
      if (d.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
      else if (d.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
      else hls.destroy();
    });
    hls.loadSource(src); hls.attachMedia(video);
    return () => hls.destroy();                       // call on unmount / route change
  }
  if (video.canPlayType('application/vnd.apple.mpegurl')) { video.src = src; return () => { video.removeAttribute('src'); video.load(); }; }
  throw new Error('HLS unsupported');
}
```
Autoplay needs `muted` + `playsinline` on mobile; unmute on a user gesture.

**LL-HLS media playlist essentials.**
```
#EXT-X-TARGETDURATION:4
#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES,PART-HOLD-BACK=3.0,CAN-SKIP-UNTIL=24
#EXT-X-PART-INF:PART-TARGET=1.0
#EXT-X-PART:DURATION=1.0,URI="seg120.p0.m4s",INDEPENDENT=YES
#EXT-X-PRELOAD-HINT:TYPE=PART,URI="seg120.p1.m4s"
```
Origin holds blocking requests until the part exists; the CDN never collapses requests that differ in `_HLS_msn`/`_HLS_part`.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Stall or green/garbled frames on quality switch | IDRs not aligned across rungs; scene-cut keyframes | Fixed GOP, `-sc_threshold 0`, forced keyframes; re-check with ffprobe |
| Constant rebuffering on decent networks | `BANDWIDTH` understated (uncapped VBR/CRF rungs) | maxrate/bufsize; measure peaks; rewrite attributes |
| Player stuck on lowest rung | Over-stated `BANDWIDTH`, or ABR estimate poisoned by slow first segment | Truthful attributes; start at default rung; check CDN TTFB |
| Fullscreen 4K in a 320 px player | No level capping | `capLevelToPlayerSize` / Shaka `restrictions` |
| Memory climbs on long live sessions, TV crashes | Unbounded back buffer | `backBufferLength` 30-90 s |
| Works in Chrome, fails in Safari | HEVC in TS, `avc3`/`hev1` sample entries, missing CODECS | HEVC/AV1 in fMP4; `avc1`/`hvc1`; full attributes |
| CORS error in console, native Safari fine | MSE player fetches segments | CORS headers on playlists, segments, keys |
| Live playlist frozen for some viewers | CDN caches media playlist too long | TTL ≤ half target duration |
| LL-HLS latency like normal HLS | blocking reload unsupported at origin/CDN or query stripped from cache key | origin support; cache key includes `_HLS_msn`/`_HLS_part` |
| Video plays muted or not at all on iPhone | autoplay without `muted`/`playsinline` | add both; unmute on tap |
| Two players fight, audio doubles after navigation | hls.js/Shaka not destroyed on unmount | destroy in cleanup |
| Subtitles missing on Apple TV/AirPlay | IMSC or wrong WebVTT setup | WebVTT with `X-TIMESTAMP-MAP`, playlist for the whole duration |
| First seconds play unencrypted on DRM titles | Shaka Packager `--clear_lead` defaults to 5 s | `--clear_lead 0` unless a clear lead is wanted |
| DRM works on Android, fails on Safari | `cenc` (CTR) only; FairPlay not configured | `cbcs`; FairPlay certificate + licence flow |
| Egress bill spikes | hotlinking, no level cap, top rung too fat, low cache hit | signed URLs, capping, ladder review, origin shield |

## Security
General: `../security/MODULE.md`.
- Signed URLs/cookies with short TTL bound to the asset path (and optionally IP/session); rotate signing keys; never put a long-lived token in a playlist that gets cached.
- Key and licence servers authenticate the viewer and the entitlement per request; log decisions, never licence payloads or tokens.
- DRM raises effort, not certainty: add watermarking (session/forensic) for premium live events.
- Upload/ingest: authenticated stream keys per channel, revocable; size/duration/codec limits; transcode in isolated workers (`-protocol_whitelist`, no network for untrusted inputs).
- CORS: allow only your player origins for protected content; wildcard is fine for public free content.

## Performance
Measure: QoE (startup, rebuffer ratio, bitrate) per device class; CDN hit ratio and origin requests; encoder speed (fps vs real time) for live.
- Longer segments: fewer requests and better compression, slower rung switches.
- Origin shield or tiered caching before object storage; pre-warm popular VOD.
- Live encoders: hardware encoders (NVENC/QSV/VideoToolbox) for many channels, x264 `veryfast`-`medium` per CPU budget; keep encode speed ≥ 1.0x with headroom.
- Per-title encoding pays back on large catalogues; small ones keep the Apple ladder.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Keyframe alignment | ffprobe keyframe list per rung (Inspect first 4), diff | identical = PASS |
| Playlist conformance | Apple `mediastreamvalidator <url>` then `hlsreport` (macOS HTTP Live Streaming Tools) | no MUST violations |
| Attributes vs reality | measured peak/avg per rung vs `BANDWIDTH`/`AVERAGE-BANDWIDTH` | within 10% |
| Headers | `curl -sI <playlist>` and `<segment>`: Content-Type, Cache-Control, CORS | as designed |
| Player | Playwright page with the player: `currentTime` advances, no fatal error events, throttled network switches rungs | PASS/FAIL or NOT_RUN(unavailable) |
| DASH | DASH-IF conformance validator on the MPD | PASS/FAIL |
| Gate | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` | PASS/FAIL |
Device matrix (iOS Safari, Android, smart TVs), DRM licences and CDN behaviour under load are NOT_RUN(unavailable) here; list devices and URLs for the user.

## Review checklist
- [ ] Fixed, aligned GOPs; segments start on IDR; independent-segments tag.
- [ ] Rungs capped; truthful BANDWIDTH/AVERAGE-BANDWIDTH; CODECS/RESOLUTION/FRAME-RATE present.
- [ ] Ladder: no duplicates, no upscaling, low rung for weak links.
- [ ] Audio rendition group; WebVTT subtitles for the full duration.
- [ ] Player: capping, bounded buffers, fatal-error recovery, destroy on unmount, muted+playsinline autoplay.
- [ ] CDN TTLs per type; LL-HLS cache key; CORS.
- [ ] Signed URLs + DRM for paid content; keys/licences authenticated.
- [ ] QoE metrics and cost per delivered GB tracked.

## Go deeper
- `ladders-packaging.md`: open for encoding ladders and packaging: per-title, codecs and device support, CMAF/HLS/DASH packaging with ffmpeg and Shaka Packager, subtitles, I-frame playlists, thumbnails, validation.
- `players-qoe.md`: open for players: hls.js/Shaka/dash.js/Video.js 10 config, ABR tuning, iOS/ManagedMediaSource, smart TVs, error recovery, analytics and QoE metrics.
- `live-drm-cdn.md`: open for live and protection: ingest (RTMP/SRT/WHIP), LL-HLS and LL-DASH, WebRTC broadcast, DVR windows, DRM (EME, cbcs, FairPlay), CDN caching, signed URLs and cost control.

## Sources
- Apple HLS authoring specification: https://developer.apple.com/streaming/hls-authoring-specification-for-apple-devices.html
- hls.js API and defaults: https://raw.githubusercontent.com/video-dev/hls.js/master/docs/API.md
- Video.js 10 GA (Mux): https://www.mux.com/blog/video-js-v10-is-ready-for-your-mux-videos
- Cloudflare MoQ (beta): https://developers.cloudflare.com/moq/index.md
- npm registry (player versions): https://registry.npmjs.org/
