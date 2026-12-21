# Encoding ladders and packaging (CMAF, HLS, DASH)

> Read when: designing an ABR ladder, choosing codecs per device, encoding renditions, packaging HLS/DASH from the same segments, adding audio languages, subtitles, I-frame playlists or thumbnails, or validating output before it reaches a CDN.

## Workflow that scales
1. Normalize the upload into a mezzanine once: constant frame rate, even dimensions, square pixels, rotation applied, BT.709 tags, audio 48 kHz stereo loudness-normalized (recipes in `../graphics-media/ffmpeg-recipes.md`). Keep it; every rendition can be rebuilt from it.
2. Encode each rung with the same GOP structure (2 s, closed, scene-cut off) and capped bitrate.
3. Package once into CMAF fMP4 segments and write both HLS and DASH manifests if you need both (Shaka Packager, GPAC, or ffmpeg's muxers), adding encryption here if DRM is used.
4. Validate (keyframes, attributes, conformance) before publishing; store renditions under content-addressed or versioned paths so CDN caches never mix old and new segments.

## Ladder design
- Start from Apple's example tables (MODULE Defaults) for H.264; HEVC SDR at 30 fps is roughly 145k (360p) to 16.8M (2160p), and Apple notes 24 fps HEVC can use about 20% less.
- Per-title (content-aware) encoding: encode a few resolutions at several bitrates, measure quality (VMAF via ffmpeg `libvmaf`), keep the convex hull (the best resolution for each bitrate), then pick rungs spaced about 1.5-2x. Cartoons and slides get far lower ladders than sports.
- Never upscale above the source; drop rungs whose resolution exceeds the mezzanine.
- Frame rate: keep source rate on rungs ≥ 540p (Apple: "same as source"), cap low rungs at ≤ 30 fps; 50/60 fps sources halve to 25/30 on low rungs.
- Low end: keep one rung at or below ~400 kbit/s for weak cellular; an audio-only rung is acceptable for radio-like content.
- Default/first variant: Apple recommends the 2000 kbit/s rung as default; players start there or from a bandwidth estimate.
- Re-ladder when the device mix or codec support changes; keep the ladder in versioned config, not in shell history.

## Codecs and containers
| Codec | Container in HLS | Where it plays (check your analytics) | Notes |
|---|---|---|---|
| H.264 High | fMP4 or TS | everywhere | keep some rungs ≤ High@4.1 for old devices (Apple) |
| HEVC Main/Main10 | fMP4 only | Apple devices, most TVs, browsers with hardware decode | needed for Apple HDR; `hvc1` sample entry, not `hev1` |
| AV1 | fMP4 only | modern Android/Chrome/Firefox; Safari only with hardware AV1 decode | Apple allows AV1 up to level 6.2 in HLS |
| AAC-LC / HE-AAC | elementary or fMP4 | everywhere | HE-AAC only below 64 kbit/s; explicit SBR signalling in fMP4 |
| Dolby Digital Plus, xHE-AAC | fMP4 | Apple, TVs | always also provide AAC stereo |
Use `avc1`/`hvc1` sample entries (parameter sets in the sample description), which Apple recommends over `avc3`/`hev1`.

CODECS strings (from Apple's spec): H.264 High 4.1 `avc1.640029`; HEVC Main10 4.1 `hvc1.2.4.L123.B0`; AAC-LC `mp4a.40.2`; HE-AAC `mp4a.40.5`; E-AC-3 `ec-3`; WebVTT `wvtt`. Generate them from the actual encode (packagers do), do not hand-type them per rung.

## Rate control per rung (x264/x265)
- `-b:v` target, `-maxrate` ~1.1x target, `-bufsize` ~2x maxrate: keeps peaks near what `BANDWIDTH` declares.
- Two-pass for VOD where encode time allows; `-preset slow` (x264) for VOD, faster presets for live.
- Keyframes: `-g` and `-keyint_min` = 2 s of frames, `-sc_threshold 0`; or `-force_key_frames "expr:gte(t,n_forced*2)"` with x264's scene-cut off. x265: `-x265-params keyint=60:min-keyint=60:scenecut=0` for 30 fps.
- Same audio encode for all rungs (encode audio once, mux into its own rendition).

## Packaging
- ffmpeg `-f hls` with `-hls_segment_type fmp4`, `-var_stream_map`, `-master_pl_name` (MODULE pattern) is fine for simple VOD without DRM; check that each variant got its own init segment.
- Shaka Packager for CMAF + HLS + DASH + DRM from pre-encoded MP4s, one stream descriptor per rendition, for example:
  `packager 'in=v1080.mp4,stream=video,init_segment=v1080/init.mp4,segment_template=v1080/$Number$.m4s' 'in=audio.mp4,stream=audio,init_segment=a/init.mp4,segment_template=a/$Number$.m4s' --segment_duration 6 --hls_master_playlist_output master.m3u8 --mpd_output manifest.mpd`
  (flags checked against the Shaka Packager v3.9 docs). For DRM add `--protection_scheme cbcs`, `--protection_systems Widevine,PlayReady,FairPlay` and a key source (`--enable_raw_key_encryption --keys label=...:key_id=...:key=...` for tests, a key server in production). `--clear_lead` defaults to 5 s, so the first segment ships unencrypted unless you set `--clear_lead 0`.
- GPAC (`MP4Box -dash`/`gpac`) is the other mature open-source packager.
- Manifests: multivariant playlist lists `EXT-X-STREAM-INF` with `BANDWIDTH`, `AVERAGE-BANDWIDTH`, `CODECS`, `RESOLUTION`, `FRAME-RATE`, `AUDIO="aud"`, `SUBTITLES="subs"`, and `EXT-X-MEDIA` entries for audio and subtitles.

## Audio and languages
- `EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",LANGUAGE="ar",NAME="العربية",DEFAULT=NO,AUTOSELECT=YES,CHANNELS="2",URI="a/ar/index.m3u8"`; one entry per language; exactly one `DEFAULT=YES` per group.
- Same sample rate across renditions (48 kHz); mixing 44.1 and 48 kHz between renditions causes switch glitches on some players.
- AAC encoder priming adds a small start offset; packagers that write edit lists keep A/V aligned; check sync on the first segment after packaging.

## Subtitles and captions
- WebVTT text files per language with `X-TIMESTAMP-MAP` (required by Apple for HLS WebVTT); the subtitle playlist must cover the whole content duration even where there is no text.
- Forced subtitles (foreign-language dialogue only): `FORCED=YES`, `AUTOSELECT=YES`.
- Arabic/RTL subtitles: WebVTT cues are plain text; the player renders bidi; test with real players because styling support varies. Burned-in captions belong to `../graphics-media/MODULE.md`.
- Live captions: CEA-608/708 embedded in the video stream or WebVTT segments; declare `CLOSED-CAPTIONS` in HLS when embedded.

## I-frame playlists and thumbnails
- Apple requires I-frame playlists (`EXT-X-I-FRAME-STREAM-INF` with `CODECS` and `RESOLUTION`, `EXT-X-I-FRAMES-ONLY`) for scrubbing; aim for ~1 frame per second dense I-frame renditions; their bitrate is roughly the normal rung's bitrate x I-frame fps / 8.
- Web scrub previews: a WebVTT "thumbnails" track pointing at sprite sheets (`sprite.jpg#xywh=0,0,160,90`) is widely supported by web players; DASH has a thumbnail adaptation set. Generate sprites with ffmpeg `fps=1/10,scale=160:-2,tile=10x10`.

## HDR
- HEVC Main10 (or Dolby Vision) in fMP4 with `VIDEO-RANGE=PQ` or `HLG` on HDR variants; always ship an SDR ladder too; tone-map SDR from the HDR master, do not just strip metadata.

## Validation
| Check | Tool |
|---|---|
| Keyframes aligned | `ffprobe -skip_frame nokey ... -show_entries frame=pts_time` per rendition, diff |
| HLS rules | Apple `mediastreamvalidator` + `hlsreport` (macOS) |
| DASH rules | DASH-IF conformance tool |
| Peaks vs attributes | sum segment sizes per segment duration, compare with `BANDWIDTH`/`AVERAGE-BANDWIDTH` (Apple: within 10% for VOD) |
| Quality | `ffmpeg -i rung.mp4 -i ref.mp4 -lavfi libvmaf -f null -` (ffmpeg built with libvmaf; scale rung to reference size first) |
| Playback | at least Safari (native), Chrome (hls.js/Shaka), one Android device, one TV |

## Traps
| Trap | Consequence | Fix |
|---|---|---|
| Phone uploads are VFR | A/V drift, uneven segments | convert to CFR in the mezzanine |
| Odd width/height after scaling | encoder error or chroma issues | `scale=-2:<h>` |
| Rotation metadata ignored | sideways video on some players | apply rotation in the mezzanine, clear the tag |
| 29.97 fps | 6.006 s segments | expected; never round EXTINF to 6.000 |
| Re-encoding the same path | CDN serves old and new segments mixed | versioned output paths |
| Different GOP settings per rung | unaligned switches | one shared encoder settings block |

## Sources
- https://developer.apple.com/streaming/hls-authoring-specification-for-apple-devices.html
- https://raw.githubusercontent.com/video-dev/hls.js/master/docs/API.md
- https://raw.githubusercontent.com/shaka-project/shaka-packager/main/docs/source/options/general_encryption_options.rst
