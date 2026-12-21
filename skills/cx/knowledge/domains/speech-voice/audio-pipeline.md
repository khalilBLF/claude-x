# Audio pipeline: formats, browser audio, local models

> Read when: converting or streaming audio, capturing/playing audio in the browser (AudioWorklet, MediaRecorder, autoplay, iOS Safari), running Whisper/Piper locally with VRAM limits, wake words, or building pronunciation scoring.

## Formats in one table
| Thing | Value | Why it matters |
|---|---|---|
| PCM s16le mono 16 kHz | 32,000 bytes/s; 20 ms frame = 320 samples = 640 bytes | STT default input; frame math for buffers |
| PCM 24 kHz mono | 48,000 bytes/s | OpenAI Realtime `audio/pcm` rate 24000 |
| Float32 (Web Audio) | samples in [-1, 1] | must convert before sending as s16le |
| Telephony | 8 kHz G.711 mu-law/A-law | upsample for STT; expect lower accuracy |
| Opus | runs at 48 kHz internally, 20 ms frames typical; 16-24 kbit/s is clear speech (`-application voip`) | WebRTC codec; best storage/transport codec for voice |
| WAV | 44-byte header + PCM (usually) | check header rate/channels instead of trusting file names |
| WebM/Ogg Opus, MP4/AAC | containers from `MediaRecorder` | decode with ffmpeg/PyAV server-side |

Bytes on the wire for 1 minute of 16 kHz PCM: ~1.9 MB; Opus 24 kbit/s: ~180 KB. Use Opus over mobile networks.

## Resampling and conversion
- One conversion step, at the edge, with a band-limited resampler: ffmpeg (`-ar`), `soxr`, `librosa.resample` (soxr backend), `scipy.signal.resample_poly(x, 1, 3)` for 48k -> 16k. Naive decimation aliases and hurts STT.
- Stereo to mono: average channels (`-ac 1`), do not take only the left channel (some USB mics put voice on one side).
- Normalize loudness only for playback/storage (`loudnorm`); do not add aggressive gain or noise suppression before STT: models are trained on noisy audio, and suppression artifacts (smeared consonants, gated word starts) cost more accuracy than the noise.
- Python decode of any container: `faster-whisper` uses PyAV (bundled FFmpeg libs), so it can take WebM/MP4 directly; otherwise `ffmpeg -i in.webm -ac 1 -ar 16000 -f s16le -` piped.
- Check what you got: `ffprobe -hide_banner in.webm` (codec, rate, channels, duration).

## Browser capture
- `getUserMedia` requires HTTPS (or localhost) and permission; handle `NotAllowedError`, `NotFoundError`, `NotReadableError`.
- Constraints for speech: `echoCancellation`, `noiseSuppression`, `autoGainControl` true, `channelCount: 1`. For pronunciation scoring consider `noiseSuppression: false` and compare: suppression can smear consonants.
- Streaming raw frames: `AudioWorkletNode` (runs on the audio thread; `ScriptProcessorNode` is deprecated). Post transferable `ArrayBuffer`s; batch to 20-100 ms frames before sending.
- Recording files: `MediaRecorder` with a mime chosen by `MediaRecorder.isTypeSupported(...)` from a preference list (`audio/webm;codecs=opus`, `audio/mp4`, `audio/ogg;codecs=opus`). With `start(timeslice)` only the first chunk has the container header: concatenate all chunks into one Blob before upload/decoding, or use the AudioWorklet path for streaming.
- `AudioContext({ sampleRate: 16000 })` asks the browser to resample the mic; verify `ctx.sampleRate` and fall back to resampling in the worklet.
- Stop tracks (`stream.getTracks().forEach(t => t.stop())`) when done, or the mic indicator stays on.

## Browser playback of streamed speech
- Autoplay policy: an `AudioContext` created before a user gesture starts `suspended`; create or `resume()` it in the click/tap that starts the session.
- Scheduling PCM chunks: convert to an `AudioBuffer`, start each `AudioBufferSourceNode` at `next = Math.max(next, ctx.currentTime + 0.05)`, then `next += buffer.duration`. Keep references to active sources to `stop()` them all on barge-in.
- For long sessions prefer a ring buffer in an AudioWorklet (one node, no per-chunk allocations, instant flush on interrupt).
- Compressed streams (MP3/Opus chunks from TTS): MediaSource or `decodeAudioData` per complete chunk; ask the TTS provider for PCM when the transport allows, to avoid decode gaps.
- iOS Safari: test on a real device. Audio must start from a gesture; backgrounding the page suspends capture/playback; Bluetooth headsets in call mode switch to narrowband (HFP) mic quality, which lowers STT and pronunciation accuracy: prefer wired or built-in mic for scored exercises.

## Local STT (Jarvis-style or self-hosted)
| Option | Fits | Notes |
|---|---|---|
| faster-whisper 1.2.1 (2025-10-31, still latest 2026-12; MIT, CTranslate2) | Python servers with NVIDIA GPU or CPU | `compute_type="int8_float16"` GPU, `"int8"` CPU; CUDA 12 + cuDNN 9 (CUDA 11/cuDNN 8: pin `ctranslate2==3.24.0`); `BatchedInferencePipeline` for files; Silero VAD built in |
| whisper.cpp 1.9.6 (MIT) | desktop/edge, AMD/Intel GPUs (Vulkan), Apple (Metal), no Python | input 16-bit 16 kHz WAV; `--vad` with a Silero model; `whisper-server` exposes an OpenAI-like HTTP API |
| `*.en` / distilled English models | English-only tutor STT | faster and better on English; cannot transcribe Arabic replies |

Memory reference: faster-whisper large-v2 on GPU fp16 ~4.5 GB, int8 ~2.9 GB (README benchmark); whisper.cpp RAM: tiny ~273 MB, base ~388 MB, small ~852 MB, medium ~2.1 GB, large ~3.9 GB. `large-v3-turbo` has far fewer decoder layers than large-v3 and is the usual speed/quality default; measure WER on your speakers before choosing.

faster-whisper defaults that change results (read from `transcribe.py`; check your installed version):
| Parameter | Default | Set to |
|---|---|---|
| `WhisperModel.transcribe(vad_filter=...)` | `False` | `True` for anything not pre-segmented (`BatchedInferencePipeline` defaults to `True`) |
| `beam_size` | 5 | 1 for interactive turns (lower latency, small WER cost); 5 for files |
| `condition_on_previous_text` | `True` | `False` for long or noisy files (stops loop propagation) |
| `compression_ratio_threshold` / `log_prob_threshold` / `no_speech_threshold` | 2.4 / -1.0 / 0.6 | keep; they drive the temperature fallback that re-decodes loops |
| `hallucination_silence_threshold` | `None` | e.g. 2 (s) to skip silent gaps with invented text; only works with `word_timestamps=True` |
| `VadOptions.min_silence_duration_ms` / `speech_pad_ms` | 2000 / 400 | 300-500 / 100-200 for conversational turns |

`transcribe()` returns a lazy generator: decoding runs while you iterate. Consume it (`list(segments)`) inside the worker thread; `await asyncio.to_thread(model.transcribe, ...)` alone still decodes on the event loop.

Real-time factor (RTF) = processing time / audio duration. Interactive use needs RTF well below 1 including VAD and queueing; on CPU-only boxes use `small`/`base` int8 and short utterances.

## Local TTS
- Piper (`piper-tts` 1.9.2 2026-12-15, GPL-3.0, embeds espeak-ng for phonemes; import `piper_tts` since 1.9.0, old `piper` import deprecated): fast on CPU/Raspberry Pi; each voice has its own licence: check `docs/LICENSING.md` and the voice card before commercial use.
- Other open TTS models: check the licence of code and weights separately, Arabic support, and whether voices were trained on consented data.
- Stream sentence by sentence; cache frequent phrases (greetings, drill prompts) as audio files.

## Wake words
- `livekit-wakeword` (Apache-2.0): train custom phrases with synthetic TTS data on a GPU, run an ONNX model (~7 MB, ~1 ms per 80 ms step on one CPU thread, Python 3.11+) or a 451 KB TFLite micro model on ESP32; its older openWakeWord-based models are not compatible.
- openWakeWord: still usable; check the licence of each pre-trained model before shipping.
- Porcupine (Picovoice): free tier discontinued 2026-06-30, paid only.
- Tune on hours of negative audio (TV, Darja conversation, kitchen noise); report false accepts per hour and false rejects per 100 tries.

## Pronunciation assessment (English learners)
- Azure Pronunciation Assessment: scripted (reference text: accuracy, fluency, completeness, prosody, overall) or unscripted (no completeness). Granularity Phoneme/Word/FullText; syllable scores, IPA alphabet, `NBestPhonemeCount` and prosody only for `en-US`; prosody needs Speech SDK 1.35+; content assessment retired from SDK 1.46 (grade vocabulary/grammar with an LLM instead); use continuous mode past 30 s, where `EnableMiscue` is unsupported (diff recognized vs reference text yourself to tag omissions/insertions); Go SDK unsupported.
- DIY: forced alignment of the reference text plus a phoneme recognizer (CTC phoneme models on Hugging Face) to compute per-phoneme goodness scores; more work, no per-minute fee, needs your own evaluation against teacher ratings.
- Show learners the 1-3 most important errors per utterance with audio examples; scores without a target sound do not teach.
- Validate any scorer against a small set rated by a teacher (correlation, false alarm rate on native/fluent speakers).

## Sources
- faster-whisper README/benchmarks: https://pypi.org/project/faster-whisper ; defaults: https://github.com/SYSTRAN/faster-whisper/blob/master/faster_whisper/transcribe.py
- whisper.cpp README v1.9.6: https://raw.githubusercontent.com/ggml-org/whisper.cpp/v1.9.6/README.md
- Silero VAD README: https://raw.githubusercontent.com/snakers4/silero-vad/v6.2.3/README.md
- Piper releases and repo: https://github.com/OHF-Voice/piper1-gpl/releases , https://github.com/OHF-Voice/piper1-gpl
- LiveKit WakeWord: https://github.com/livekit/livekit-wakeword
- Porcupine free tier end (forum, facts only): https://community.home-assistant.io/t/porcupine-free-tier-shutdown-alternatives-for-home-assistant-voice-users/1012382
- Azure pronunciation assessment: https://learn.microsoft.com/en-us/azure/ai-services/speech-service/how-to-pronunciation-assessment
- OpenAI Realtime conversations (24 kHz PCM): https://developers.openai.com/api/docs/guides/realtime-conversations
