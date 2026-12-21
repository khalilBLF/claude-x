# TTS in production: text normalization, chunking, prosody, caching, evaluation, disclosure

> Read when: an app speaks to users at scale (voice agent replies, audiobooks/lessons, IVR, read-aloud, Arabic/Darja voices): numbers and dates read wrongly, choppy or monotone streamed speech, mispronounced names, TTS bill or latency too high, choosing output formats per channel, evaluating voices, cloning a voice, or EU AI Act disclosure for synthetic speech. Live loop mechanics: `realtime-voice-agents.md`; formats/ffmpeg: `audio-pipeline.md`. Verified 2026-12-19 on ElevenLabs API reference and DLA Piper's summary of the EU AI Act Article 50 guidelines.

## 1. Text normalization is your job, before the TTS call
TTS engines guess at "1/2", "3-4 pm", "DZD 1 500,00", "Dr.", "#12", URLs and emojis, and the guess differs per voice, language and model. Normalize deterministically in code, per locale, then send words:
| Input | Normalize to (example, fr/ar/en as needed) |
|---|---|
| Money `1 500,00 DA` / `$12.5k` | "mille cinq cents dinars" / "twelve and a half thousand dollars" |
| Dates `12/03/2026` | resolve DMY vs MDY from the locale, then speak the month name |
| Times `14h30`, `2:30pm` | "quatorze heures trente" / "two thirty p m" |
| Phone/OTP/IDs | digit groups with pauses ("zero five five, one two...") |
| Ordinals, units `5 km/h`, `3x` | spoken units ("five kilometres per hour", "three times") |
| Abbreviations/brands | lexicon table owned by the product ("SNTF", "CCP", product names) |
| Markdown, emojis, URLs, code | strip or replace with a phrase ("link sent in the chat") |
- LLM-generated replies: instruct the model to write for the ear (no lists, no tables, no URLs, numbers in words for small counts), and still run the normalizer: prompts are not guarantees.
- Arabic: Eastern (`٠١٢`) and Western digits both appear; normalize digits first, then verbalize with the right gender/case agreement (numbers in Arabic agree with the counted noun) or keep digits when the engine reads them correctly on your tests. Add diacritics (tashkeel) only for words the voice mispronounces; full diacritization of MSA text helps some engines and hurts Darja. Text-side rules: domain `arabic-nlp`.
- Provider switches exist (ElevenLabs `apply_text_normalization`: `auto` | `on` | `off`): turn the provider's normalizer off when you normalize yourself, so the two do not fight, and test both ways on your hard set.

## 2. Pronunciation control
- Names and domain words go in a pronunciation dictionary/lexicon (ElevenLabs `pronunciation_dictionary_locators`, max 3 per request, applied in order; SSML `<phoneme>`/`<sub>` on engines that support SSML such as Azure). Keep the lexicon in the repo with tests.
- Code-switched sentences (Darja + French): one voice that handles both, or split by language span and keep the same speaker identity; a monolingual voice reads French words with Arabic phonetics (or the reverse).
- Measure: a "hard sentences" set (names, numbers, mixed language) rendered on every voice/model change and listened to by a native speaker; automate a first pass with round-trip STT (section 5).

## 3. Chunking for streaming without robotic prosody
- Chunk on sentence/clause boundaries (`. ! ? ؟ ; :` or ~120-200 chars), never on a fixed token count: mid-phrase cuts reset intonation and produce audible seams.
- First chunk small (one clause) for latency; later chunks larger for natural prosody.
- Give the engine context: ElevenLabs `previous_text`/`next_text` (or `previous_request_ids`/`next_request_ids`, max 3, which take precedence) keep intonation continuous across separately requested chunks; WebSocket streaming input keeps one context for the whole reply.
- Keep one voice, model, `seed` (0-4294967295; determinism not guaranteed) and voice settings per conversation; switching mid-reply changes timbre.
- Barge-in: every chunk request carries a turn id; cancel in-flight requests and drop queued audio for the old turn (`realtime-voice-agents.md`).

## 4. Output format per channel (decode nothing twice)
| Channel | Request | Why |
|---|---|---|
| Browser via WebRTC | PCM at the transport rate (often 24 or 48 kHz) into the track | Opus encoding happens in WebRTC; MP3 adds decode latency |
| Browser plain playback | MP3/Opus chunks to MediaSource or decode per chunk | small bandwidth |
| Telephony (Twilio Media Streams, SIP) | 8 kHz mu-law | carriers are 8 kHz; resampling 44.1 kHz MP3 per packet wastes CPU and adds latency |
| Files (lessons, audiobook) | 44.1/48 kHz WAV master, Opus/MP3 delivery, loudness-normalized | quality and consistent volume |
Check the provider's format list and tier (ElevenLabs: high-rate PCM/WAV and 192 kbps MP3 need higher plans). Loudness for long-form: normalize to a fixed integrated loudness with two-pass loudnorm (domain `audio-dsp`).

## 5. Cost and latency levers
- Cache by hash(normalized text, voice, model, settings, format): greetings, menus, fixed lesson sentences, error messages. Measure your repeat rate from logs before sizing the cache.
- Pre-render static content offline (lessons, IVR prompts) and stream only the dynamic part; never pay real-time rates for text known at build time.
- Bill is per character: strip markdown and stage directions before sending; cap reply length in the LLM prompt (voice answers of 1-3 sentences).
- Latency: keep the TTS WebSocket open across turns, start TTS on the first clause, choose the provider's low-latency model for turns and the high-quality model for pre-rendered content.
- Track per turn: text length, time to first audio byte, total synthesis time, cache hit, characters billed.

## 6. Evaluating voices (before picking or changing one)
- Round-trip intelligibility: synthesize the hard set, transcribe with a strong STT, compute CER/WER against the input text; regressions point at mispronunciations and skipped words (engines occasionally drop or repeat words on long inputs).
- Listening test: 5-10 native listeners, blind, randomized order, rate naturalness 1-5 (MOS-style) and "would you keep listening"; 20-30 sentences per voice. Automatic MOS predictors are a screening tool, not a verdict, and are weak on Arabic dialects.
- Check long-form drift (pace and pitch change over minutes), number reading, code-switching, and loudness consistency across chunks.
- Re-run on every model/voice upgrade; vendors update models under the same name.

## 7. Voice cloning, consent and disclosure
- Clone only a consenting speaker's own voice; store the signed consent (scope, duration, revocation) with the voice id; delete the voice on revocation. Never clone public figures or users' contacts from uploaded audio.
- EU AI Act Article 50 (applies from 2 August 2026): providers of systems generating synthetic audio must mark outputs in a machine-readable, detectable way (watermarks, metadata, provenance; systems on the market before that date had until 2 December 2026); deployers publishing deepfakes (e.g. speech in a real person's voice) must disclose their artificial origin; voice bots must tell people at the point of interaction that they are talking to an AI and answer honestly when asked. Put the disclosure in the first spoken turn, not only in the terms.
- Keep provider-side watermarks/metadata intact (do not strip them during re-encoding when the law or contract needs them); log which voice and model produced each file.
- Children's voices and voices of minors in lessons: parental consent and the strictest retention.

## 8. Symptom -> first three checks
| Symptom | Check |
|---|---|
| "1/2" read as "one slash two", prices wrong | normalizer missing or provider normalizer fighting yours; locale of the number format; hard-set test |
| Robotic seams between sentences | fixed-size chunks; no `previous_text`/`next_text` or WebSocket context; voice settings changed mid-reply |
| Names mispronounced | no lexicon entry; wrong language code; code-switching voice |
| Words skipped or repeated on long text | chunk too long; round-trip CER on that sentence; try a shorter chunk |
| Telephony audio crackles or lags | MP3/44.1 kHz resampled per packet instead of requesting 8 kHz mu-law |
| TTS bill doubles | markdown/URLs sent as text; no cache; long LLM replies |
| Volume jumps between chunks or lessons | no loudness normalization; different voices/models per chunk |

## Sources
- ElevenLabs text-to-speech API (output_format, previous_text/next_text, request ids, apply_text_normalization, pronunciation dictionaries, seed) - https://elevenlabs.io/docs/api-reference/text-to-speech/convert
- DLA Piper, The EU's new guidelines on AI transparency (Article 50) - https://www.dlapiper.com/en-gb/insights/publications/2026/08/the-eus-new-guidelines-on-ai-transparency
