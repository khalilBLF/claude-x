# Players, ABR and quality of experience

> Read when: choosing or configuring a web/TV video player (hls.js, Shaka Player, dash.js, Video.js 10, media-chrome, vendor players), tuning ABR and buffers, fixing playback errors per browser/device, or adding QoE analytics.

## Choosing
| Need | Pick (versions verified 2026-12) |
|---|---|
| HLS only, small bundle, maximum control | hls.js 1.7.5 (Apache-2.0) + your UI |
| DASH and HLS, DRM across Widevine/PlayReady/FairPlay, offline | Shaka Player 5.3.9 (Apache-2.0) |
| DASH reference behaviour, LL-DASH | dash.js 5.3.0 (BSD-3-Clause) |
| Player UI and skins | Video.js 10 (GA 2026-10-01: composable custom elements + React components, Tailwind/CSS styling; uses hls.js by default with Mux, a smaller "SPF" engine not yet default) or media-chrome 4.19 (web components) |
| Vendor-integrated | the vendor's player when you rely on its analytics, DRM or ads |
Video.js 10 is a rewrite, not a drop-in upgrade from v8: treat v8 plugins and skins as needing a port. Mux Player for Web is in maintenance mode (security and bug fixes for at least 18 months) and Mux now points new web projects to Video.js 10.

## Attach order and platforms
- Check `Hls.isSupported()` (or Shaka's `isBrowserSupported()`) first; fall back to native `<video src=m3u8>` only when MSE is unavailable. Native HLS skips your ABR config, analytics hooks and error recovery.
- iOS/iPadOS: Safari plays HLS natively everywhere; WebKit also offers `ManagedMediaSource` on recent versions, which MSE players can use. WebKit requires either `disableRemotePlayback` on the video element or an AirPlay-capable alternative source when using ManagedMediaSource.
- Autoplay: `muted playsinline autoplay`; play() returns a promise, so catch the rejection and show a play button.
- Smart TVs (Tizen, webOS, Android TV WebViews): old Chromium versions, strict memory, MSE `QuotaExceededError`; bound buffers, test on hardware, avoid newest JS syntax without transpiling for the TV target.

## hls.js settings that matter (defaults from the API doc)
| Option | Default | Production advice |
|---|---|---|
| `capLevelToPlayerSize` | `false` | `true`: do not fetch 1080p for a 360 px player |
| `maxBufferLength` | 30 (s) | 30 is fine on desktop; 15-20 on TVs |
| `maxMaxBufferLength` | 600 (s) | lower (60-120) on memory-limited devices |
| `backBufferLength` | `Infinity` | 30-90 s; Infinity grows memory on long live sessions |
| `maxBufferSize` | 60 MB | lower on TVs |
| `liveSyncDurationCount` | 3 (segments) | latency vs stall trade-off; LL-HLS uses part hold-back instead |
| `lowLatencyMode` | `true` | keep on for LL-HLS streams; harmless for normal HLS |
| `startLevel` | `undefined` (auto) | leave auto or pin to the default rung |
| `abrEwmaDefaultEstimate` | 500000 (bit/s) | raise for known fast audiences so the first segments are sharper |
| `emeEnabled` | `false` | `true` plus `drmSystems` when using DRM |
| `enableWorker` | `true` | keep: demuxing off the main thread |
Error recovery pattern: on fatal `NETWORK_ERROR` call `startLoad()`, on fatal `MEDIA_ERROR` call `recoverMediaError()` (`swapAudioCodec()` exists for user agents that mishandle HE-AAC vs AAC; if the same media error repeats right away, give up instead of looping), otherwise `destroy()` and show an error with a retry.

## Shaka Player essentials
- `player.configure({ streaming: { bufferingGoal, rebufferingGoal, bufferBehind }, abr: { defaultBandwidthEstimate, restrictions: { maxHeight } }, drm: { servers: { 'com.widevine.alpha': url, 'com.apple.fps': url } } })`.
- Attach once per element (`new shaka.Player(); await player.attach(video)`), `await player.load(uri)`, and `await player.destroy()` on teardown.
- Listen to `error` events; `error.severity` CRITICAL means playback stopped.
- Use its `abr.restrictions` and `streaming` settings rather than filtering variants yourself.

## ABR behaviour
- Throughput estimators are fooled by small segments served from cache (too fast) and by slow first bytes (too slow). Do not judge ABR on localhost; throttle to real profiles.
- Up-switch hysteresis prevents oscillation; if users see quality pumping, check rung spacing (too close) before tuning the estimator.
- Start-up: a good first frame within ~1-2 s matters more than the start rung; preconnect to the CDN (`<link rel="preconnect">`), keep the multivariant playlist small, put the init segment and first segment on the hot path.
- Seeking: segments of 6 s mean seeks land on 2 s IDRs inside them; I-frame playlists make scrubbing smooth on Apple players.

## QoE metrics (define them once, measure per session)
| Metric | Definition |
|---|---|
| Startup time | play intent → first frame rendered |
| Exit before start | sessions that leave before first frame |
| Rebuffer ratio | stall time / (stall + play time); stalls after seek counted separately |
| Average bitrate and rung switches | from level-switched events |
| Dropped frames | `video.getVideoPlaybackQuality()` dropped/total |
| Fatal errors | per 1000 sessions, by browser/device/CDN |
- CMCD (Common Media Client Data) lets the player send buffer length, bitrate and session id to the CDN in query args or headers; hls.js (`cmcd`), Shaka (`cmcd`) and dash.js (`streaming.cmcd`) support it; the current revision is CTA-5004-B (May 2026). Useful for joining player and CDN logs.
- Tag every event with player version, manifest URL host, device class and CDN; regressions usually come from one of those.

## Page integration
- Poster image and `preload="metadata"` for lists of videos; lazy-create players only when visible; one active player at a time on feeds.
- React/Vue: create the player in an effect, destroy it in the cleanup; key the component by source URL so a new source gets a fresh instance.
- Media Session API for lock-screen controls; Picture-in-Picture where supported; keyboard controls and captions toggle for accessibility.
- Do not put `hls.js` in server-side rendered code paths (it needs `window` and MSE): dynamic import on the client.

## Symptom → first three checks
| Symptom | Check first |
|---|---|
| Black video, audio plays | codec not supported (HEVC/AV1 without HW), `CODECS` missing, DRM output restrictions (HDCP) |
| Infinite spinner at start | CORS on playlist/segments; 403 from signed URLs (clock skew, path mismatch); mixed content (http segments on https page) |
| Quality never goes above 480p | `capLevelToPlayerSize` with a small element; over-stated `BANDWIDTH`; ABR restrictions |
| Stalls every few minutes on live | `liveSyncDurationCount` too small; playlist caching too long; encoder slower than real time |
| Works once, breaks after navigation | previous player not destroyed; MediaSource attached twice |
| Memory error on TV | back buffer unbounded; too many players; large `maxBufferSize` |

## Sources
- https://raw.githubusercontent.com/video-dev/hls.js/master/docs/API.md
- https://www.mux.com/blog/video-js-v10-is-ready-for-your-mux-videos
- https://www.cta.tech/standards-news/cta-updates-common-media-client-data/
- https://registry.npmjs.org/ (hls.js 1.7.5, shaka-player 5.3.9, dashjs 5.3.0, video.js 10.10.0, media-chrome 4.19.5)
