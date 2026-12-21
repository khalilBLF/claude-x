# Realtime voice agents

> Read when: building or debugging a live conversational loop (tutor, assistant, phone agent): architecture choice, Pipecat or LiveKit Agents, turn detection, barge-in, OpenAI Realtime, transport, telephony, latency and cost.

## Architecture choice
| | Speech-to-speech model (OpenAI `gpt-realtime-2.1`, ElevenLabs realtime, GPT-Live) | Chained STT -> LLM -> TTS (Pipecat/LiveKit) |
|---|---|---|
| Latency | lowest, one hop | good when every stage streams |
| Control | prompt + tools only; voice tied to vendor | pick each model, voice, language, filters between stages |
| Arabic/Darja | limited to the vendor's voices and dialect handling | choose STT tuned for Arabic and a TTS with an Arabic voice |
| Text you can inspect | transcripts are side outputs | every stage logged |
| Cost | audio tokens (~600/min in, ~1,200/min out) + context re-reads | per-minute STT + LLM tokens + TTS chars |
| LLM | vendor's realtime model | any, including Claude via streaming Messages API (`../ai-llm-apps/claude-api.md`) |

For an English-learning tutor: chained is usually better (explicit transcript for feedback, pronunciation scoring on the same audio, Arabic explanations with a chosen voice). For a quick general assistant: speech-to-speech is the fastest path.

OpenAI also offers GPT-Live (`gpt-live-1`, billed per second of session time, with a backend that runs tools); WebRTC session creation bills 15 s up front, credited against usage. Check the current pricing page before quoting.

## Pipeline shape (chained)
`transport in -> VAD -> STT (streaming) -> user-turn aggregator -> LLM (streaming) -> sentence splitter -> TTS (streaming) -> transport out -> assistant-turn aggregator (records only what was played)`.
- Pipecat (1.19.0, 2026-12-18): frames flow through processors; user turn start/stop strategies (VAD, smart-turn model, `ClassifierUserTurnStrategies` since 1.15, `ExternalUserTurnStrategies` for provider turn events since 1.8); frames carry an `interruptible` flag (default true) that decides whether they survive an interruption. Turn classes moved between minors: pin the minor and read its release notes before upgrading.
- LiveKit Agents (Python 1.9.6, 2026-12-18; `@livekit/agents` JS 1.12): `AgentSession` with `stt`, `llm`, `tts`, `vad` and a turn detector (local `v1-mini` takes turn length since 1.8.12), preemptive generation (start the LLM on a preflight transcript, discard if the turn continues), custom interruption detectors for backchannels; Node agents need Node 22+.
```python
# LiveKit Agents shape (verify names against the installed version)
session = AgentSession(stt=deepgram.STT(model="nova-3"), llm=openai.LLM(model="..."),
                       tts=elevenlabs.TTS(model="eleven_flash_v2_5"), vad=silero.VAD.load())
await session.start(room=ctx.room, agent=Agent(instructions=TUTOR_PROMPT))
```

## Turn-taking
- VAD only: end turn after N ms of silence. 300-500 ms feels snappy for fluent speakers and cuts off learners; 700-1200 ms suits learners and children.
- Semantic turn detection: a small model judges whether the utterance is complete (LiveKit turn detector, Pipecat smart turn, OpenAI `semantic_vad`, Deepgram Flux). Combine with a max-silence fallback.
- Push-to-talk / hold-to-speak is the most reliable mode for pronunciation drills and noisy rooms; offer it.
- Backchannels and coughs should not interrupt: require minimum speech duration (~300 ms) or words in the interim transcript before treating speech as barge-in.
- Long silences: after ~5-8 s prompt gently once, then stop; never loop.

Provider endpointing knobs that bite (verified 2026-12-21):
| Provider | Knob | Trap |
|---|---|---|
| Deepgram streaming | `endpointing` (ms of silence before `speech_final`) | default is **10 ms**: every breath finalizes; set 300-800 for turns, or `endpointing=false` and own the turn |
| Deepgram | `utterance_end_ms` (1000 default and minimum, max 5000) | only works with `interim_results=true`; timer starts at the last finalized word's end; ignore `last_word_end: -1` |
| Deepgram | `is_final` vs `speech_final` | `is_final` = this span will not change; `speech_final` = pause detected. Concatenate `is_final` pieces until `speech_final`/UtteranceEnd, or you drop words |
| OpenAI Realtime | `turn_detection` `semantic_vad` eagerness `low/medium/high/auto` (auto = medium) or `server_vad` (`threshold`, `prefix_padding_ms`, `silence_duration_ms`; docs show 0.5/300/500 as an example, not a promise) | `create_response:false` + `interrupt_response:false` keeps VAD events but lets your code decide; `null` = manual `commit` + `response.create` |
| faster-whisper as VAD gate | `VadOptions` defaults `min_silence_duration_ms=2000`, `speech_pad_ms=400` | built for files; for turns set ~300-500 ms silence or run Silero directly |

## Barge-in mechanics
1. On confirmed user speech while the agent is speaking: stop local playback immediately (client side, not after a server round trip).
2. Cancel in-flight LLM generation and TTS synthesis for that turn (abort controllers / task cancellation).
3. Record how much audio was actually played (ms) and trim the assistant message to the words heard. OpenAI Realtime: the item-truncate client event (`conversation.item.truncate` with `audio_end_ms`; confirm in the client events reference) plus a response cancel.
4. Resume listening; do not replay the cut-off sentence unless asked.
A false barge-in (agent stops for noise) is as bad as none: tune with real recordings.

"Generated" is not "heard": OpenAI's `response.output_audio.done` also fires on interrupted or cancelled responses and never means local playback finished. Know what was heard from the player:
| Transport | Stop playback | Know what was played |
|---|---|---|
| Browser WebSocket/PCM | `stop()` every scheduled source or flush the worklet ring buffer | count samples handed to the output (`played_ms`) |
| OpenAI Realtime | `response.cancel`, then stop local playout | `conversation.item.truncate` with `audio_end_ms` measured at the player |
| Twilio Media Streams (bidirectional) | send `{"event":"clear"}`: drops all buffered audio and unsent DTMF | send a `mark` after each TTS chunk; Twilio echoes it when that chunk finished playing (or immediately when `clear` dropped it): trim history to the last echoed mark |

## Transport
| Transport | Use | Notes |
|---|---|---|
| WebRTC | browser/mobile to agent | AEC/NS/AGC, Opus, jitter buffer, NAT traversal; LiveKit/Daily or direct OpenAI WebRTC (`/v1/realtime/calls`) |
| WebSocket PCM | server to server, prototypes, Raspberry Pi assistant | no jitter buffer or AEC: add your own; base64 inflates JSON audio ~33%, send binary frames when the API allows |
| SIP / telephony | phone agents | 8 kHz mu-law/A-law; Twilio outbound `media` payload = base64 raw `audio/x-mulaw` 8000 Hz, no WAV header (header bytes play as a click); LiveKit SIP; answering-machine and DTMF handling |
OpenAI Realtime sessions end at 60 minutes: tutors and call centres must reconnect with a summary of the conversation, not rely on one socket.
Browsers never get your API key: mint a client secret (OpenAI `POST /v1/realtime/client_secrets`), Deepgram grant token, or ElevenLabs single-use token on your server per session, or proxy audio through your backend.

## Prompts and content for voice
- Short sentences, no markdown, no lists, numbers written how they should be spoken; tell the LLM it is speaking.
- First sentence fast: ask the LLM to lead with a short acknowledgement; TTS starts on it.
- Tutor pattern: keep a hidden structured channel (JSON tool call or side text) for corrections and scores, and a spoken channel for the conversation; do not speak JSON.
- Language switching: instruct which language to answer in; for Arabic explanations pick a TTS voice that supports Arabic and test diacritic-free text pronunciation (`arabic-speech.md`).
- Tools in voice: say something before slow tools ("let me check"), run tools in parallel, time out at a few seconds.

## Latency checklist
- Measure per turn: `speech_end`, `stt_final`, `llm_first_token`, `tts_first_byte`, `first_audio_played`. Print a waterfall for slow turns.
- Region: put the agent near the users and the providers (for Algeria, EU regions usually win; measure RTT).
- Warm connections; reuse HTTP/2 or WebSocket sessions to STT/TTS; pre-load VAD/turn models at worker start, not per call.
- LLM: smallest model that passes the tutor evals; low max output tokens; cached system prompt.
- TTS: streaming endpoint, PCM or Opus output matching the transport to avoid transcoding.

## Cost control
- Cap session length and daily minutes per user; end idle sessions (silence > N minutes).
- Speech-to-speech: context grows every turn and is re-billed (cached input is far cheaper: $0.40 vs $32 per 1M for `gpt-realtime-2.1`); keep instructions/tools static at the start, summarize old turns, set truncation retention.
- Chained: STT billed per audio minute or session hour (AssemblyAI streaming bills connection time, not audio sent: close idle sockets); TTS billed per character: avoid speaking long texts the user can read.
- Log provider usage per turn with user id and session id (no audio content in logs).

## Testing voice agents
- Scripted audio fixtures (TTS-generated and real recordings) fed through the transport; assert transcripts, tool calls and timing.
- Eval set for the tutor: correction accuracy, false corrections on correct speech, turn cut-offs per 10 minutes, barge-in success rate.
- Simulated users with another LLM + TTS for load and regression, plus a weekly listen to real anonymized sessions (with consent).
- Without audio devices in the sandbox: unit-test the turn state machine and cancellation with fake frames; mark live tests NOT_RUN(unavailable).

## Sources
- OpenAI realtime costs and GPT-Live billing: https://developers.openai.com/api/docs/guides/realtime-costs , https://developers.openai.com/api/docs/guides/voice-latency-cost
- OpenAI Realtime conversations (audio/pcm 24 kHz, semantic_vad): https://developers.openai.com/api/docs/guides/realtime-conversations
- OpenAI WebRTC guide: https://developers.openai.com/api/docs/guides/voice-webrtc?voice-api=realtime
- LiveKit Agents releases: https://github.com/livekit/agents/releases
- Pipecat releases: https://github.com/pipecat-ai/pipecat/releases
- AssemblyAI pricing (session-hour billing): https://www.assemblyai.com/pricing.md
- ElevenLabs single-use tokens: https://elevenlabs.io/docs/api-reference/tokens/create
- OpenAI VAD: https://developers.openai.com/api/docs/guides/realtime-vad.md
- Deepgram endpointing and UtteranceEnd: https://developers.deepgram.com/docs/endpointing , https://developers.deepgram.com/docs/utterance-end
- Twilio Media Streams messages (clear, mark, mulaw/8000): https://www.twilio.com/docs/voice/media-streams/websocket-messages.md
