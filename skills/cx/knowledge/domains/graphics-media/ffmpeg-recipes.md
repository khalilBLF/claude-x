# ffmpeg recipes for shorts and media pipelines

> Read when: writing or fixing ffmpeg/ffprobe commands or code that shells out to them: probing, transcoding, 9:16 crops, burning or muxing subtitles (Arabic included), transcription with the whisper filter, loudness, ducking, keyframes, cutting, concat, thumbnails, GIFs, hardware encoders, HDR phone clips. Checked against FFmpeg 9.1 docs and changelog on 2026-12-18.

## Ground rules
- Check the build before relying on a filter: `ffmpeg -hide_banner -buildconf`, `ffmpeg -hide_banner -h filter=subtitles`. `subtitles` needs `--enable-libass`; `drawtext` needs libfreetype + libharfbuzz, its `text_shaping` needs libfribidi; `whisper` needs FFmpeg 8.0+ and `--enable-whisper` (whisper.cpp). Static builds differ: say which build a recipe needs.
- Scripted runs: `-hide_banner -nostdin -y` (or `-n` to refuse overwrite), check the exit code, keep stderr for the error.
- From code, pass an argument array (`spawn('ffmpeg', args)`, `subprocess.run([...], check=True)`), never a shell string. Progress: `-progress pipe:1 -nostats` and parse `out_time_us=`.
- Order matters: input options go before their `-i`; output options before the output file.

## Probe
```bash
ffprobe -v error -show_format -show_streams -of json in.mp4 > probe.json
ffprobe -v error -select_streams v:0 -show_entries stream=codec_name,profile,pix_fmt,width,height,r_frame_rate,avg_frame_rate,color_space,color_transfer,color_primaries:stream_side_data=rotation -of json in.mp4
ffprobe -v error -select_streams v:0 -skip_frame nokey -show_entries frame=pts_time -of csv=p=0 in.mp4   # keyframe times
```
- `r_frame_rate` differs from `avg_frame_rate` -> variable frame rate (phone recordings): convert to CFR before editing or syncing.
- `color_transfer` `arib-std-b67` (HLG) or `smpte2084` (PQ) -> HDR: tone-map to SDR before mixing with graphics.
- Rotation side data: ffmpeg auto-rotates on decode by default; do not rotate again.

## Normalize inputs (do once, edit the results)
```bash
# Phone clip -> CFR 30 fps, SDR 8-bit 4:2:0, 48 kHz audio, editing-friendly GOP (1 s)
ffmpeg -i phone.mov -vf "fps=30,format=yuv420p" -c:v libx264 -crf 16 -preset medium -g 30 -keyint_min 30 -sc_threshold 0 \
  -c:a aac -b:a 192k -ar 48000 norm.mp4
# HDR (HLG/PQ) iPhone clip -> SDR BT.709 (needs libzimg: zscale)
ffmpeg -i hdr.mov -vf "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p" \
  -c:v libx264 -crf 18 -c:a copy sdr.mp4
# Voice for transcription (whisper.cpp wants 16 kHz mono)
ffmpeg -i voice.wav -ac 1 -ar 16000 voice16k.wav
```

## Delivery encodes
```bash
# Shorts / Reels / TikTok master: H.264 High, BT.709 tagged, fast start
ffmpeg -i render.mp4 -c:v libx264 -crf 18 -preset slow -profile:v high -pix_fmt yuv420p \
  -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv \
  -g 15 -bf 2 -c:a aac -b:a 192k -ar 48000 -movflags +faststart final.mp4
# Fix only the tags (pixels already BT.709, file mis-tagged): no re-encode of colour, cheap
ffmpeg -i in.mp4 -c copy -bsf:v h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1 out.mp4
# AV1 for the web (SVT-AV1) and a WebM fallback
ffmpeg -i in.mp4 -c:v libsvtav1 -crf 32 -preset 6 -pix_fmt yuv420p -c:a libopus -b:a 128k out.webm
```
- YouTube's published upload guidance: MP4, moov at front, H.264 High, 2 consecutive B-frames, closed GOP of half the frame rate, 4:2:0, BT.709, AAC-LC/Opus at 48 kHz; 1080p SDR about 8 Mbps at 24-30 fps, 12 Mbps at 48-60 fps. CRF 18-20 at `slow` usually lands near or above that for motion graphics.
- `-g 15` at 30 fps = half the frame rate. x264 GOPs are closed unless `-x264-params open-gop=1`.
- Odd dimensions fail with `yuv420p`: scale with `-2` (`scale=1080:-2`).
- Tags (`-colorspace` etc.) only label pixels. To convert, use `colorspace=all=bt709` or `zscale`; to fix a wrong label, use the bitstream filter above.

## 16:9 -> 9:16
```bash
# Centre crop (loses the sides)
ffmpeg -i in.mp4 -vf "crop=ih*9/16:ih,scale=1080:1920" -c:a copy out.mp4
# Crop following a fixed subject position (x as a fraction of the free width)
ffmpeg -i in.mp4 -vf "crop=ih*9/16:ih:(iw-ih*9/16)*0.3:0,scale=1080:1920" -c:a copy out.mp4
# Fit inside with blurred fill (keeps the whole frame)
ffmpeg -i in.mp4 -filter_complex "[0:v]split[a][b];[a]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20:2[bg];[b]scale=1080:-2[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,format=yuv420p" -c:a copy out.mp4
# Fit inside with solid bars
ffmpeg -i in.mp4 -vf "scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=#0b1020" out.mp4
```

## Subtitles
Burn-in with libass (handles Arabic shaping and bidi through HarfBuzz/FriBidi):
```bash
ffmpeg -i in.mp4 -vf "subtitles=subs.ass:fontsdir=./fonts" -c:a copy out.mp4
ffmpeg -i in.mp4 -vf "subtitles=subs.srt:fontsdir=./fonts:force_style='Fontname=Noto Naskh Arabic,Fontsize=18,Outline=3,Alignment=2,MarginV=180'" out.mp4
ffmpeg -i subs.srt subs.ass          # convert, then edit styles
```
Minimal ASS for a 1080x1920 short (sizes are in PlayRes pixels):
```
[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Main,Noto Naskh Arabic,84,&H00FFFFFF,&H0000D2FF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,6,0,2,60,60,420,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:01.20,Main,,0,0,0,,مرحبا بكم
```
- `Fontname` must be the font's family name as fontconfig sees it: `fc-scan --format '%{family}\n' fonts/NotoNaskhArabic-Bold.ttf`. A mismatch silently falls back (look for `fontselect` lines in the log).
- Colours are `&HAABBGGRR` (alpha first, 00 = opaque, then blue, green, red).
- Keep `Spacing` 0 for Arabic. Write text in logical order; never pre-reverse it.
- Karaoke word highlight: `{\k40}` tags (centiseconds) switch from `SecondaryColour` to `PrimaryColour` per word; libass supports them. For richer word animation use Remotion instead.
- `wrap_unicode` (default on except native ASS) needs libass 0.17.0+ built with libunibreak.
- `drawtext` for one-off titles: needs `text_shaping=1` (default when built with fribidi), an Arabic `fontfile`, and `textfile=` for user text instead of escaping. `text_align=MC` centres; `y_align=baseline` aligns rows.
- Soft subtitles (toggleable): MP4 `-c:s mov_text`, MKV `-c:s ass` or `srt`: `ffmpeg -i in.mp4 -i subs.srt -map 0 -map 1 -c copy -c:s mov_text -metadata:s:s:0 language=ara out.mp4`.

## Transcription with the whisper filter (FFmpeg 8.0+)
```bash
ffmpeg -i voice.wav -vn -af "whisper=model=models/ggml-small.bin:language=ar:queue=3:destination=subs.srt:format=srt" -f null -
```
Options: `model` (required, whisper.cpp ggml file), `language` (default `auto`), `queue` (default 3), `use_gpu` (true), `gpu_device`, `destination` (file or AVIO URL; overwritten), `format` `text|srt|json`, `max_len`, `vad_model` (Silero) with `vad_threshold`/`vad_min_speech_duration`/`vad_min_silence_duration`. A larger `queue` gives better context but higher latency. Output is segment-level: for word-by-word captions use whisper.cpp token timestamps or Remotion's whisper CLI.

## Loudness
Two-pass EBU R128 normalisation (target -14 LUFS / -1 dBTP for shorts):
```bash
#!/usr/bin/env bash
set -euo pipefail
in="$1"; out="$2"; I=-14; TP=-1; LRA=11
json=$(ffmpeg -hide_banner -nostdin -i "$in" -af "loudnorm=I=$I:TP=$TP:LRA=$LRA:print_format=json" -f null - 2>&1 | sed -n '/^{/,/^}/p')
m() { printf '%s' "$json" | jq -r ".$1"; }
ffmpeg -hide_banner -nostdin -y -i "$in" -c:v copy \
  -af "loudnorm=I=$I:TP=$TP:LRA=$LRA:measured_I=$(m input_i):measured_TP=$(m input_tp):measured_LRA=$(m input_lra):measured_thresh=$(m input_thresh):offset=$(m target_offset):linear=true" \
  -c:a aac -b:a 192k -ar 48000 -movflags +faststart "$out"
```
- Filter defaults are broadcast-oriented (I -24, LRA 7, TP -2); always set targets.
- Single pass (no `measured_*`) runs in dynamic mode (audible pumping on music); two passes with `linear=true` apply one gain when the targets allow it.
- loudnorm resamples to 192 kHz internally: always set `-ar 48000`.
- Measure without changing: `ffmpeg -i final.mp4 -af ebur128=peak=true -f null -` and read the Summary (Integrated loudness I, True peak).

Voice + music with ducking (music drops under speech), then normalise the result:
```bash
ffmpeg -i voice.wav -i music.mp3 -filter_complex \
 "[1:a]volume=0.35[m];[m][0:a]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=400[duck];[0:a][duck]amix=inputs=2:duration=first:normalize=0[a]" \
 -map "[a]" -ar 48000 mix.wav
```
`amix` normalises input levels by default (`normalize=1`), which makes the voice quieter as inputs are added: set `normalize=0` and control gains yourself.

## Cut, join, extract
```bash
# Fast seek + exact cut by re-encoding (frame accurate)
ffmpeg -ss 00:01:05.200 -i in.mp4 -t 12.5 -c:v libx264 -crf 18 -c:a aac out.mp4
# Lossless but keyframe-bound (may start early or with frozen frames)
ffmpeg -ss 65 -i in.mp4 -t 12.5 -c copy out.mp4
# Join files with identical codecs/params (list.txt lines: file 'a.mp4')
ffmpeg -f concat -safe 1 -i list.txt -c copy joined.mp4
# Join different sources (re-encode)
ffmpeg -i a.mp4 -i b.mp4 -filter_complex "[0:v][0:a][1:v][1:a]concat=n=2:v=1:a=1[v][a]" -map "[v]" -map "[a]" out.mp4
# Thumbnail at 3 s, and a representative frame
ffmpeg -ss 3 -i in.mp4 -frames:v 1 -q:v 2 thumb.jpg
ffmpeg -i in.mp4 -vf "thumbnail=300,scale=1080:-2" -frames:v 1 best.png
# Image sequence (code-drawn frames) to video
ffmpeg -framerate 30 -i frames/%05d.png -c:v libx264 -crf 18 -pix_fmt yuv420p -movflags +faststart seq.mp4
# Good-looking GIF
ffmpeg -i clip.mp4 -filter_complex "fps=15,scale=540:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4" out.gif
```
- With `-ss` before `-i`, `-t` is a duration; `-to` after `-i` is a position.
- concat demuxer requires the same codec, resolution, pixel format, timebase and audio layout in every file; otherwise use the filter.

## Keyframes
- Fixed GOP: `-g N -keyint_min N -sc_threshold 0` (x264). Keyframe every second at 30 fps: `N=30`.
- Keyframes at exact times (scene cuts, HLS segments): `-force_key_frames "expr:gte(t,n_forced*2)"` or a list `-force_key_frames 0,4.2,9.8`.
- Seeking previews (scrubbing in an editor UI) is smoother with short GOPs; delivery files can keep half-frame-rate GOPs.

## Hardware encoders
| Encoder | Typical quality flags | Notes |
|---|---|---|
| `h264_nvenc` / `hevc_nvenc` / `av1_nvenc` | `-preset p5 -tune hq -rc vbr -cq 23 -b:v 0` | presets `p1` (fast) to `p7` (best); FFmpeg 9.0 removed deprecated NVENC options and pre-11.1 SDK support |
| `h264_videotoolbox` / `hevc_videotoolbox` | `-q:v 60` or `-b:v 10M` | macOS; add `-tag:v hvc1` for HEVC in MP4 for Apple players |
| `h264_qsv` / `hevc_qsv` | `-global_quality 23` | Intel; needs oneVPL runtime |
| `h264_vaapi` | `-vaapi_device /dev/dri/renderD128 -vf format=nv12,hwupload -qp 23` | Linux Intel/AMD |
| `h264_amf` | `-quality quality -rc cqp -qp_i 22 -qp_p 24` | AMD; check option names with `-h encoder=h264_amf` |
Hardware encoders are much faster but need more bitrate than x264 `slow` for equal quality on flat-colour motion graphics (banding). Check names with `ffmpeg -hide_banner -h encoder=<name>`; cloud sandboxes rarely have the device.

## Untrusted input
- `-protocol_whitelist file,pipe` (add `http,https,tcp,tls` only on purpose) for any input you did not create; HLS and concat lists can point at URLs and local files.
- `-safe 1` (default) on the concat demuxer; never `-safe 0` with user lists.
- Prefix user file names with `file:` so a name starting with `-` is not parsed as an option.
- Cap work: `-t` max duration, `-fs` max output size, a timeout around the process, and container memory limits.

## Sources
- https://ffmpeg.org/download.html (9.1 "Gauss", 2026-11-20) ; https://raw.githubusercontent.com/FFmpeg/FFmpeg/master/Changelog
- https://ayosec.github.io/ffmpeg-filters-docs/8.1/Filters/Video/subtitles.html , https://ayosec.github.io/ffmpeg-filters-docs/8.1/Filters/Video/drawtext.html , https://ayosec.github.io/ffmpeg-filters-docs/8.1/Filters/Audio/whisper.html
- https://www.ffmpeg.org/doxygen/trunk/af__loudnorm_8c_source.html (option defaults)
- https://dev.to/masonwritescode/two-pass-loudness-normalization-with-ffmpeg-loudnorm-the-right-way-1nm3 (facts only)
- https://support.google.com/youtube/answer/1722171?hl=en
- https://www.phoronix.com/news/FFmpeg-9.0-Released (NVENC removals)
