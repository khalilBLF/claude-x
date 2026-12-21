# Long-form transcription, diarization and subtitles

> Read when: transcribing meetings, lessons, podcasts or videos longer than a few minutes; "who said what" (speaker diarization); word-level timestamps or karaoke captions; generating SRT/VTT or burned-in captions for videos and Shorts, including Arabic/RTL. Live voice agents: `realtime-voice-agents.md`. Facts verified 2026-12-19; own words.

## Decide first
| Question | If yes | Else |
|---|---|---|
| Each speaker on their own channel (stereo call recording, per-participant tracks)? | transcribe channels separately (provider multichannel option) and label by channel: no diarization error at all | diarize the mix |
| Need word-level timing (karaoke captions, edit-by-text, clip cutting)? | word timestamps + forced alignment | segment timestamps are enough for SRT |
| Audio cannot leave the machine? | faster-whisper / WhisperX + pyannote community-1 locally | hosted STT with built-in diarization (Deepgram `diarize=true`, AssemblyAI `speaker_labels`, ElevenLabs Scribe) |
| Known number of speakers? | pass it (`num_speakers`, or min/max) | let the model count, then review |

## Long-form transcription that does not drift or loop
- Whisper-family models decode 30-second windows. On long files, conditioning on the previous window's text spreads one error into repeated lines; for robustness set `condition_on_previous_text=False` and gate with VAD.
- Keep the built-in fallbacks on (temperature fallback with the compression-ratio and log-prob thresholds): a window whose output compresses too well is a repetition loop and gets re-decoded.
- Detect loops after the fact too: the same n-gram repeated 3+ times, or a segment whose text rate is far above normal speech, is a hallucination to drop or re-run.
- Throughput: batched inference (faster-whisper `BatchedInferencePipeline`, or WhisperX which batches on VAD segments) is several times faster on GPU than sequential decoding; keep `beam_size` small for drafts.
- Chunking for upload APIs: cut at VAD silences, never at fixed times (a cut mid-word corrupts both sides); keep a small overlap and de-duplicate words by timestamp at the seams; respect the provider's per-file size/duration limit.
- Language: set it when known; for Darja/French code-switching see `arabic-speech.md` before forcing one language.

## Timestamps you can trust
- Segment timestamps from Whisper are fine for subtitles. Its word timestamps (`word_timestamps=True` in faster-whisper) are derived from attention and can be early/late by a noticeable fraction of a second, worst at segment edges and after pauses.
- For word-accurate timing use forced alignment: WhisperX aligns the transcript with a language-specific wav2vec2 CTC model. Its documented limits: characters outside the alignment model's vocabulary (digits, currency like "2014." or "£13.60") get no timing, so spell numbers out or interpolate; overlapping speech is handled poorly; you need an alignment model for the language (English, French, German, Spanish, Italian have defaults; for Arabic find and test a Hugging Face wav2vec2 Arabic CTC model on your audio).
- Always re-check alignment on a few clips by ear at word level before building UI on it.

## Diarization (who spoke when)
- Local default: pyannote.audio 4.x (latest 4.2.0, 2026-12-03; Python 3.10+; needs ffmpeg for torchcodec decoding) with `pyannote/speaker-diarization-community-1`; accept the model conditions on Hugging Face and pass a token. A hosted `precision-2` model is available from pyannoteAI.
- DER (lower is better) published by pyannote, legacy 3.1 -> community-1 -> precision-2: AMI 18.8 -> 17.0 -> 12.9; DIHARD 3 21.4 -> 20.2 -> 14.7; VoxConverse 11.2 -> 11.2 -> 8.5. Expect worse on noisy classrooms, phone audio and many short turns: measure on yours.
- community-1 adds *exclusive* diarization (`output.exclusive_speaker_diarization`): one speaker at a time, the one most likely to be transcribed. Use it to label transcript words; use the regular output when you need overlaps.
- Merge words with speakers by time overlap:
```python
def label_words(words, turns):               # words: [{start, end, text}], turns: [(start, end, spk)] exclusive, sorted
    out, j = [], 0
    for w in words:
        mid = (w["start"] + w["end"]) / 2
        while j < len(turns) - 1 and turns[j][1] < mid: j += 1
        best = max(turns[max(0, j - 1): j + 2], key=lambda t: min(w["end"], t[1]) - max(w["start"], t[0]))
        out.append({**w, "speaker": best[2]})
    return out
```
  Then smooth: a run of a couple of words switching speaker inside another speaker's sentence is usually an error; merge it unless the overlap is clear (heuristic, tune on your data).
- Speaker labels are anonymous (`SPEAKER_00`). Naming them needs enrolment (a short known sample per person and embedding similarity) or a human pass; never guess names from content in sensitive settings.
- Report DER with its breakdown (missed speech, false alarm, speaker confusion) and say whether a forgiveness collar was used; numbers without that are not comparable.

## Subtitles: formats
- SRT: numbered cues, `HH:MM:SS,mmm --> HH:MM:SS,mmm` (comma), text, blank line. No styling standard; maximum compatibility (YouTube, editors, ffmpeg).
- WebVTT: file starts with `WEBVTT`, times use a dot (`00:00:01.500`), supports cue settings (position, alignment) and is what browsers' `<track>` reads.
- ASS/SSA: rich styling (fonts, outline, karaoke `\k` tags); best source for burned-in captions.
- Professional delivery (Netflix) uses TTML/IMSC; SRT is for the web and social.

## Subtitles: timing and layout rules
Netflix's guides are the most widely copied reference:
- Event duration at least 5/6 s (20 frames at 24 fps), at most 7 s; maximum two lines, prefer one.
- Arabic: 42 characters per line; reading speed up to 20 characters/second for adults, 17 for children (SDH: 23 and 20); no space before `،` `؟` `!`; use the single ellipsis character; dual speakers: hyphen + space per line.
- Arabic line breaks: never split verb and subject, adjective and noun, the two parts of an idafa, a preposition and its noun, or a number and its counted noun; avoid one lonely word on line 2 (bottom-heavy pyramid shape).
Build cues from aligned words: start a cue at a word start, add words while the line stays <= 42 characters, the cue <= 2 lines and <= 7 s and the reading speed fits; end at punctuation or a pause > ~0.5 s when possible; never let a cue start before its first word is spoken.

## Arabic and RTL rendering
- Mixed Arabic + Latin/numbers in one line reorders under the bidi algorithm: a line that starts with a Latin word or ends with punctuation can display in the wrong order. Prefix such lines with RIGHT-TO-LEFT MARK (U+200F) and test in the actual player.
- Burned-in captions need a font with Arabic shaping and the renderer must shape (libass with HarfBuzz does). Example: `ffmpeg -i in.mp4 -vf "subtitles=subs.srt:force_style='FontName=Noto Sans Arabic,FontSize=14'" -c:a copy out.mp4`, with the font installed. Check that letters join; disconnected letters mean no shaping.
- Darja written in Arabic script vs Latin "Arabizi" (with 3, 7, 9): pick one per product and normalise; mixing both in one caption track confuses readers and search.

## Short vertical videos (Reels, Shorts, TikTok)
- Captions of 1-4 words per cue with word-level highlight read better on phones than full sentences; build them from aligned words, not segment text.
- Keep captions inside the safe area: the platform UI covers the bottom and right edges; place them around the lower-middle third and preview on a phone.
- Always proofread names, numbers and dialect words; caption errors are the most visible quality signal in short videos.

## Verify
- Text: WER/CER after normalisation on a held-out set (`arabic-speech.md` has the normaliser).
- Speakers: DER on 5-10 annotated minutes of your real audio, plus a count check (predicted vs true number of speakers).
- Timing: for 20 random words, compare aligned start to a hand-marked start; report median and worst offset.
- Files: parse the SRT/VTT you produce with a real parser (ffmpeg can read both) and play it in the target player; check no overlaps, no zero-length cues, increasing times.

## Symptom -> first three checks
| Symptom | Check first |
|---|---|
| Same sentence repeated for minutes | `condition_on_previous_text` on?; VAD off?; music/silence segment? |
| Captions run ahead of the voice | word timestamps from attention not alignment?; VAD padding?; resampling changed duration? |
| Two speakers merged into one | overlapping speech?; `num_speakers`/min/max given?; phone-quality mono where channels existed? |
| Speaker flips every few words | merging with non-exclusive output?; no smoothing?; very short turns in noisy audio? |
| Numbers have no timing in WhisperX | digits outside alignment vocabulary: spell out or interpolate |
| Arabic captions show broken letters or wrong order | font without Arabic shaping?; renderer without shaping?; missing RLM on mixed lines? |
| Subtitles flash too fast | reading speed above 20 cps (17 for children)?; cue shorter than 5/6 s? |

## Sources
- https://pypi.org/project/pyannote-audio/4.0.4/
- https://pyannote.ai/blog/community-1
- https://github.com/m-bain/whisperX (BSD-2-Clause)
- https://partnerhelp.netflixstudios.com/hc/en-us/articles/215517947-Arabic-Timed-Text-Style-Guide (facts only)
- https://partnerhelp.netflixstudios.com/hc/en-us/articles/215758617 (facts only)
