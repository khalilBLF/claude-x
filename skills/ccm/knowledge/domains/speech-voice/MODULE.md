# Speech and voice apps

> Load when: apps that listen or speak: STT, TTS, voice agents, dictation, pronunciation scoring; `faster-whisper`, `whisper.cpp`, OpenAI audio/Realtime, Deepgram, AssemblyAI, ElevenLabs, Azure Speech, Piper, Pipecat, LiveKit Agents, Silero VAD, wake words; `getUserMedia`, `AudioWorklet`, `MediaRecorder`, PCM/Opus/ffmpeg, Arabic/Darja speech. Skip when: text-only LLM (`ai-llm-apps`), calls without speech AI (`realtime-networking`), music/DSP (`audio-dsp`). Verified: 2026-12-21.

## Inspect first
1. The audio path hop by hop: capture (browser `getUserMedia`/`AudioWorklet`/`MediaRecorder`, Python `sounddevice`), transport (WebSocket, WebRTC, file upload), STT, LLM, TTS, playback. Write down sample rate, channels, sample format and container at each hop.
2. Installed SDKs: `pip show faster-whisper openai deepgram-sdk elevenlabs pipecat-ai livekit-agents silero-vad`, `npm ls openai @deepgram/sdk livekit-client`; audio SDKs rename events between minors.
3. Hardware: `nvidia-smi`, `ctranslate2.get_cuda_device_count()`, `ffmpeg -version`.
4. Who speaks: learners with Darja/French/MSA accents, code-switching, children, phone audio (8 kHz). Accuracy claims mean nothing until tested on their recordings.
5. Turn-taking code: who decides end of user turn (VAD silence, semantic detector, provider endpointing), and what happens on barge-in.
6. Where audio/transcripts are stored, for how long, with what consent.
7. Provider keys in client code? (`dg_`, `sk-`, `xi-api-key`).

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Canonical internal format | 16 kHz mono PCM s16le for STT; resample once at the edge | OpenAI Realtime PCM is 24 kHz mono; telephony 8 kHz mu-law |
| Local batch STT | faster-whisper 1.2.1, `large-v3-turbo` int8_float16 on GPU, `small`/`base` int8 on CPU | whisper.cpp 1.9.6 (Vulkan/Metal/CPU, no Python) for edge |
| Streaming STT API | Deepgram Nova-3 ($0.0048/min mono, $0.0058 multilingual, verified 2026-12) or Flux for built-in turn detection | OpenAI `gpt-realtime-whisper` $0.017/min; ElevenLabs Scribe v3 Live $0.22/h; AssemblyAI STT-3.7-Realtime $0.30/session-hour (verified 2026-12) |
| Batch STT API | OpenAI `gpt-transcribe` $0.0045/min (verified 2026-12) | ElevenLabs Scribe v3 $0.20/h; Azure for `ar-DZ` locale |
| TTS API | ElevenLabs `eleven_flash_v2_5` (~100 ms, $0.04/1k chars) or `eleven_v4_turbo` (verified 2026-12) | Deepgram Aura-2 $0.030/1k chars; `gpt-4o-mini-tts` is marked deprecated |
| Local TTS | Piper (`piper-tts` 1.9.2, `piper1-gpl`: GPL, check before closed bundling) | other open models: check licence and Arabic per voice |
| Speech-to-speech | OpenAI `gpt-realtime-2.1` (audio $32 in / $64 out per 1M tokens, verified 2026-12) when one vendor is acceptable | Chained STT -> LLM -> TTS for control, Arabic voices, cost, or Claude as the brain |
| Agent framework | Pipecat 1.19 or LiveKit Agents 1.9.6 (verified 2026-12-21; pin the minor) | Hand-rolled only for a single provider and simple turns |
| Transport browser <-> agent | WebRTC (AEC, Opus, jitter buffer, NAT traversal) | WebSocket PCM for server-to-server, prototypes, telephony bridges |
| VAD | Silero VAD 6.3 (MIT, 8/16 kHz, <1 ms per chunk on CPU) | provider endpointing when the STT has it (Deepgram default is 10 ms: set it) |
| Wake word | `livekit-wakeword` (Apache-2.0, ONNX ~7 MB, ESP32 micro model) or openWakeWord | Porcupine: free tier ended 2026-06-30 |
| Pronunciation scoring | Azure Pronunciation Assessment, scripted mode | prosody, syllables, IPA only for `en-US`; content assessment retired |

Cost sanity (verify pricing before quoting): Realtime audio ~600 input tokens/min of user speech, ~1,200 output/min of assistant speech, so `gpt-realtime-2.1` ~ $0.019/min in + $0.077/min out before context re-reads; a chained pipeline is usually cheaper and swappable.

## Rules
1. Pick one internal format and resample once with a real resampler (ffmpeg/soxr/`scipy.signal.resample_poly`); never decimate by dropping samples or label 48 kHz data as 16 kHz.
2. Stream every stage: STT partials, LLM tokens, TTS per sentence or clause. Optimize time from end of user speech to first audio byte, not total time.
3. On barge-in (user speech starts while the agent talks): stop playback within ~200 ms, cancel the LLM and TTS requests, and trim the assistant message in history to what was actually heard.
4. End of turn = VAD silence + semantic/turn model, tuned per audience; language learners pause mid-sentence, so use longer silence thresholds or a turn model before cutting them off.
5. Keep echo cancellation on: browser `echoCancellation: true`, WebRTC transport, or a headset/AEC library for a local assistant; otherwise the agent transcribes itself.
6. Gate Whisper-family models with VAD and drop empty segments; they hallucinate text ("thank you", subtitles credits) on silence and music.
7. Set the language when known; for code-switched Darja/French do not force one language blindly; evaluate on local recordings with CER/MER (`arabic-speech.md`).
8. Never ship provider API keys to clients; mint short-lived tokens server-side (OpenAI Realtime client secrets, Deepgram `POST /v1/auth/grant` default 30 s TTL, ElevenLabs single-use tokens).
9. Meter audio seconds and characters per user and per provider; enforce daily minute caps before the bill does.
10. Treat recordings as sensitive personal data: explicit consent, short retention (delete raw audio after processing by default), no vendor training opt-in, region-aware providers.
11. For pronunciation feedback, score against the reference text (forced alignment / scripted assessment), not free STT WER: STT language models "correct" learner errors and hide them.
12. Browser audio needs a user gesture: create or `resume()` the `AudioContext` inside the click handler, and feature-detect `MediaRecorder.isTypeSupported` instead of hardcoding mime types.

**Expert moves**
- Budget voice-to-voice per hop and log every timestamp per turn; the end-of-turn decision (200-800 ms) is usually the biggest lever, not the LLM.
- Normalize text for TTS in code per locale (money, dates, phone numbers, Arabic digits) and turn the provider normalizer off when you do (`tts-production.md`).
- Chunk TTS on clause boundaries, small first chunk, with `previous_text`/`next_text` or one WebSocket context: latency without robotic seams.
- Request the channel's native format (8 kHz mu-law for telephony, PCM for WebRTC); never MP3 resampled per packet.
- Judge STT on users' own recordings (CER/MER per accent), not vendor WER tables; TTS by round-trip CER + blind native listening.
- Cache and pre-render every fixed utterance; real-time synthesis only for dynamic text.
- Voice bots in the EU say they are an AI in the first turn (AI Act Art. 50, from 2026-08-02); cloned voices need stored consent.

## Patterns
Latency budget for a chained agent (typical, measure yours): capture+uplink 50-150 ms, end-of-turn decision 200-800 ms, STT final 100-300 ms, LLM first token 200-600 ms, TTS first byte 100-250 ms, playout buffer 50-100 ms; aim for < ~1.2 s voice-to-voice. Log each timestamp per turn.

AudioWorklet capture to 16 kHz PCM16 frames (browser):
```js
// worklet.js
class Pcm16 extends AudioWorkletProcessor {
  process([input]) {
    const ch = input[0]; if (!ch) return true;
    const out = new Int16Array(ch.length);
    for (let i = 0; i < ch.length; i++) out[i] = Math.max(-1, Math.min(1, ch[i])) * 0x7fff;
    this.port.postMessage(out.buffer, [out.buffer]);
    return true;
  }
}
registerProcessor('pcm16', Pcm16);
// main.js, inside a click handler
const ctx = new AudioContext({ sampleRate: 16000 });      // browser resamples the mic
await ctx.audioWorklet.addModule('/worklet.js');
const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
const node = new AudioWorkletNode(ctx, 'pcm16');
node.port.onmessage = (e) => ws.readyState === 1 && ws.bufferedAmount < 256_000 && ws.send(e.data);
ctx.createMediaStreamSource(stream).connect(node);
```
If a browser ignores `sampleRate`, read `ctx.sampleRate` and resample in the worklet.

VAD-gated local transcription (FastAPI side, per utterance):
```python
from faster_whisper import WhisperModel
model = WhisperModel("large-v3-turbo", device="cuda", compute_type="int8_float16")  # load once
def transcribe(pcm16: bytes, lang: str | None):
    audio = np.frombuffer(pcm16, np.int16).astype(np.float32) / 32768.0
    segs, info = model.transcribe(audio, language=lang, vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 500}, condition_on_previous_text=False, beam_size=1)
    return " ".join(s.text for s in segs if s.no_speech_prob < 0.6), info.language
```
Call it via `asyncio.to_thread`/a process pool, never on the event loop.

Sentence-chunked TTS: buffer LLM tokens until `[.!?؟]\s` or ~120 chars, send that chunk to streaming TTS, queue audio chunks in order, and keep a cancel handle per turn for barge-in.

ffmpeg: STT format `ffmpeg -i in.webm -ac 1 -ar 16000 -c:a pcm_s16le out.wav` (raw: `-f s16le out.pcm`); storage `-c:a libopus -b:a 24k -application voip out.ogg`.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Voice sounds chipmunk or slow-motion | sample-rate label wrong (48k sent as 16k) | read `ctx.sampleRate`; resample once; assert rate in the protocol header |
| Loud static instead of speech | Float32 sent where Int16 expected, or endianness wrong | convert `[-1,1]` floats to s16le; document format |
| Transcript "Thank you for watching" on silence | Whisper hallucination on non-speech | VAD gate, `no_speech_prob` filter, `condition_on_previous_text=False` |
| Agent answers itself in a loop | no echo cancellation, speaker into mic | AEC on, WebRTC transport, headset, or mute mic while speaking (worse UX) |
| Phone agent keeps talking after interruption | TTS already queued at Twilio | send `clear`; trim history to the last echoed `mark` |
| Agent cuts the learner off mid-sentence | silence threshold too short; Deepgram `endpointing` left at 10 ms; only `speech_final` text kept | 300-800 ms endpointing, buffer `is_final` pieces, semantic turn model, push-to-talk |
| Silence on iOS Safari, works on desktop | `AudioContext` created outside a gesture or suspended | create/`resume()` in the tap handler; check `ctx.state` |
| `MediaRecorder` throws or saves unplayable files | hardcoded `audio/webm` mime; timeslice chunks are not standalone files | `isTypeSupported` probe; concatenate all chunks before decoding |
| First reply takes 3-5 s | full LLM text and full TTS file awaited | stream tokens, TTS per clause, warm connections |
| faster-whisper `cudnn`/`libcublas` errors | CTranslate2 needs CUDA 12 + cuDNN 9 | matching libs or older CTranslate2 |
| Darja comes back as MSA or a French translation | model translates/normalizes dialect | segment-level language, fine-tuned model, CER (`arabic-speech.md`) |
| Realtime bill far above estimate | growing context re-sent each turn | trim history, close idle sessions, cap minutes |
| Transcript lags more each minute | STT slower than real time | measure RTF; bound buffers; smaller model/GPU |
| Pronunciation score high for wrong sounds | free STT guessed the word | scripted assessment, phoneme scores |

## Security
- Keys: server-minted ephemeral tokens only (rule 8), TTL as short as the session.
- Transcripts are untrusted LLM input: voice-triggered tools need the same confirmations as text.
- Voice cloning: only a consenting speaker's own voice, consent stored (`tts-production.md`).
- Always-on devices: local until the wake word, visible indicator, no ambient upload.
- Storage: encrypted, short-lived signed URLs, deleted with the account; minors: parental consent.
- WebSocket audio: authenticate at upgrade, cap session length and bytes.

## Performance
Measure first: per-turn timestamps (speech end, STT final, LLM first token, TTS first byte, first audio played), real-time factor (processing time / audio time) for local STT, GPU memory (`nvidia-smi --query-gpu=memory.used --format=csv -l 1`).
- VRAM (faster-whisper README, large-v2): fp16 4.5 GB, int8 2.9 GB; 8 GB GPU with STT int8 + a 7-8B 4-bit LLM is tight (domain `local-llm-inference`).
- `BatchedInferencePipeline` for files; `beam_size=1` for interactive turns; keep provider WebSockets warm, open TTS before the LLM finishes.

## Verify
| Check | How | Verdict |
|---|---|---|
| Format contract | unit test: known WAV -> pipeline -> assert rate/channels/sample count | PASS/FAIL |
| STT accuracy | fixed eval set of local speakers (incl. accents, code-switching) -> WER/CER/MER vs baseline | no regression beyond threshold |
| Hallucination | 30 s of silence and of music -> empty transcript | PASS/FAIL |
| Latency | scripted conversation, log per-turn timestamps, p50/p95 voice-to-voice | within budget |
| Barge-in | interrupt mid-reply: playback stops < 300 ms, history trimmed | PASS/FAIL |
| Browser capture | Playwright Chromium with `--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=x.wav` | no browser -> NOT_RUN(unavailable) |
| TTS hard set | synthesize names/numbers/code-switch sentences, STT round-trip CER vs input | no regression |
- Bug fix = failing audio fixture first (`kit/redgreen.mjs`). No mic/GPU here: device tests are NOT_RUN(unavailable) + command + what to listen for.

## Review checklist
- [ ] Format per hop explicit; one resample; channel-native TTS format.
- [ ] No keys in clients; short-TTL tokens; per-user minute caps.
- [ ] VAD before Whisper; silence test; model loaded once, off the event loop.
- [ ] Streaming end to end; barge-in stops playback, cancels, trims history to what was played; endpointing set explicitly.
- [ ] TTS text normalized per locale; lexicon; fixed utterances cached.
- [ ] `AudioContext` resumed in a gesture; mime types feature-detected.
- [ ] Consent, retention, deletion; AI disclosure in the first turn.

## Go deeper
- `realtime-voice-agents.md`: open for the live loop: Pipecat/LiveKit, turn detection, barge-in, OpenAI Realtime events, transport, telephony, cost.
- `audio-pipeline.md`: open for formats, resampling, browser capture/playback (iOS Safari), local STT/TTS and VRAM, wake words, pronunciation assessment.
- `arabic-speech.md`: open for Arabic, Darja and French code-switching: providers, error rates, normalization, evaluation, voices.
- `transcription-diarization-subtitles.md`: open for long files, word alignment, diarization (pyannote), SRT/VTT/burned-in and Arabic RTL captions.
- `tts-production.md`: open for TTS text normalization, lexicons, streaming chunking and prosody, formats per channel, caching, voice evaluation, cloning consent, AI Act disclosure.
- Siblings: `audio-dsp` (DSP, loudness), `arabic-nlp` (Arabic text), `ai-llm-apps`, `realtime-networking`.

## Sources
- OpenAI: https://developers.openai.com/api/docs/guides/realtime-costs , https://developers.openai.com/api/docs/models/gpt-realtime-2.1 , https://developers.openai.com/api/docs/models/gpt-realtime-whisper , https://developers.openai.com/api/docs/models/gpt-transcribe
- Deepgram: https://deepgram.com/pricing , https://developers.deepgram.com/guides/fundamentals/token-based-authentication
- ElevenLabs: https://elevenlabs.io/docs/overview/models.mdx , https://elevenlabs.io/pricing/api
- AssemblyAI pricing: https://www.assemblyai.com/pricing.md
- faster-whisper: https://pypi.org/project/faster-whisper ; whisper.cpp: https://raw.githubusercontent.com/ggml-org/whisper.cpp/v1.9.6/README.md
- Deepgram endpointing: https://developers.deepgram.com/docs/endpointing ; Twilio: https://www.twilio.com/docs/voice/media-streams/websocket-messages.md
- Silero VAD: https://raw.githubusercontent.com/snakers4/silero-vad/v6.2.3/README.md ; LiveKit WakeWord: https://github.com/livekit/livekit-wakeword
- Azure: https://learn.microsoft.com/en-us/azure/ai-services/speech-service/how-to-pronunciation-assessment
