# Arabic and Darja speech: STT, TTS, evaluation

> Read when: users speak Algerian/Maghrebi Darja, MSA, or mix Arabic with French/English; choosing Arabic STT/TTS; normalizing Arabic transcripts; measuring Arabic ASR quality; or Whisper returns a translation instead of a transcript.

## The real problem
Darja is not MSA. Algerian speech mixes Darja, French and English inside one sentence, has no standard spelling, and is written online in Arabic script, Latin script, or Arabizi (`3`, `7`, `9` for ع ح ق). Most "Arabic" models are trained mostly on MSA and Gulf/Egyptian media, so expect much worse accuracy on Maghrebi speech than on English. Plan for that in product design, not only in model choice.

Published numbers (research datasets, facts only, your audio will differ):
| Dataset | Setting | Result |
|---|---|---|
| CAFE (Algerian Darja + French + English code-switching, arXiv 2411.13424, CC BY-NC-SA) | Whisper-based baselines | WER 0.538, CER 0.329, MER 0.310 |
| Casablanca (8 dialects incl. Algerian, arXiv 2410.04527) | Algerian, Whisper-large-v3 zero-shot | WER ~83.5, CER ~40.5 |
| Casablanca | Algerian, fine-tuned | WER ~60.3, CER ~26.9 (better with text preprocessing) |

Takeaways: zero-shot Whisper is weak on Algerian; fine-tuning on even modest in-domain data gives large gains; CER/MER describe code-switched speech better than WER. CAFE is non-commercial (NC) and Casablanca is released for research: check each dataset's terms before training a product model on it.

## STT choices
| Need | Start with | Notes |
|---|---|---|
| Managed, Algerian locale | Azure Speech `ar-DZ` (also `ar-MA`, `ar-TN`, 18 Arabic locales) | realtime, batch and fast transcription; custom speech with labeled audio or plain text to adapt vocabulary |
| Multilingual cloud STT | OpenAI transcribe models, ElevenLabs Scribe, Deepgram, AssemblyAI | check per-language support on the provider page for *streaming* vs batch; test on your recordings |
| Self-hosted | faster-whisper / whisper.cpp with `large-v3` or `large-v3-turbo` | set `language` explicitly per session; consider fine-tuning on consented in-house data |
| English-learning app, learner answers in English | English STT; detect Arabic/French fallback separately | do not let an Arabic L1 accent push a multilingual model into the wrong language |

Language setting:
- Whisper with no language picks one from the first ~30 s; mixed audio flips between Arabic and French and may come back as a translation instead of a transcript. Set `language="ar"` (or `"fr"`) and `task="transcribe"` explicitly, and run per-segment language ID only when you really need it.
- An `initial_prompt` with typical vocabulary in the target script (place names, product words, a sample of how you write Darja) steers spelling; keep it short and never include user secrets.
- For an assistant (Jarvis-style) the user can pick "Darja" in settings: map it to `ar` + a Darja prompt + your normalizer, and log accuracy separately from MSA users.

## TTS choices
- ElevenLabs (models page, 2026-12-21): Arabic in `eleven_v4` (90+ languages, 100k chars/request), `eleven_v4_turbo` and `eleven_flash_v2_5` (~100 ms), `eleven_v3`, `eleven_v3_conversational` (~165 ms), `eleven_multilingual_v2`; only the old `eleven_turbo_v2`/`_v2_5` are deprecated (move to flash). Voices speak something close to MSA or Gulf/Levantine unless cloned from a Darja speaker with consent; test pronunciation of French loanwords in Arabic script.
- Azure neural voices exist for many `ar-*` locales including Algeria; list current names with `GET https://<region>.tts.speech.microsoft.com/cognitiveservices/voices/list` and filter by `Locale` instead of hard-coding names. SSML `<lang xml:lang="fr-FR">` switches language inside a sentence on multilingual voices.
- OpenAI TTS voices read Arabic text; accent is not Maghrebi.
- Piper/open models: few Arabic voices and almost none in Darja; check the voice licence.
- Write TTS input in the script the voice expects: Arabizi read by an Arabic voice is nonsense. Convert or pick a French voice for Latin-script French.
- Add diacritics (tashkeel) only where pronunciation is ambiguous (names, teaching content); full diacritization by an LLM can introduce errors: review teaching material by a human.

## Text normalization (before scoring, search, or caching)
Apply the same function to references and hypotheses; keep the raw text for display.
1. Unicode NFKC; remove tatweel `ـ` (U+0640) and zero-width characters.
2. Remove diacritics U+064B-U+0652 (and U+0670 superscript alef) for scoring.
3. Unify alef forms `أ إ آ ٱ` -> `ا`; optionally `ى` -> `ي`, `ة` -> `ه` (document the choice: it inflates "accuracy").
4. Convert Arabic-Indic digits `٠-٩` and Persian digits to ASCII, or the reverse, consistently.
5. Normalize punctuation (`،` `؛` `؟`) and collapse whitespace; lowercase Latin script.
6. Do not transliterate between scripts automatically for scoring; a word in Latin script and the same word in Arabic script should count as a mismatch only if your product requires one script. Prefer a per-language-span metric (MER) for code-switched speech.

```python
import re, unicodedata
DIAC = re.compile(r"[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]")
def norm_ar(s: str) -> str:
    s = unicodedata.normalize("NFKC", s).replace("\u0640", "")
    s = DIAC.sub("", s)
    s = re.sub("[أإآٱ]", "ا", s).replace("ى", "ي")
    s = s.translate(str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789"))
    s = re.sub(r"[،؛؟.,!?]", " ", s)
    return re.sub(r"\s+", " ", s).strip().lower()
```

## Evaluation you can trust
- Build a test set from your own users (with consent): 30-60 minutes per dialect group, real devices, real noise, at least 20 speakers, both genders and ages. Transcribe it with one written spelling guide for Darja and French loanwords.
- Report CER and WER after normalization, plus MER for code-switched clips, per dialect and per device type. Keep the normalizer versioned with the scores.
- Track task metrics that matter more than WER: intent accuracy for an assistant command, and for tutoring whether the learner's answer was judged correctly.
- Re-run the set whenever you change model, prompt, normalizer, or audio pipeline; a 2-point CER regression on Darja can hide inside an overall improvement.
- Review a random sample of errors by a native Darja speaker; automatic metrics miss "correct but translated" outputs.

## Product patterns for a Maghrebi audience
- Let the user answer in Darja, French, or English; detect, then respond in the user's language choice, not the detected one.
- For an English tutor, explain in Darja/French text but keep the scored speech in English; scoring Arabic-accented English with an `en-US` assessor is fine, but show feedback on sounds Arabic speakers often merge (p/b, v/f, short vowels, final consonant clusters) rather than raw phoneme scores.
- Show the transcript and allow quick correction; store corrections (with consent) as fine-tuning data.
- Phone and Bluetooth audio lose high frequencies; Arabic emphatics and French nasals suffer first, so prefer the built-in mic for scored tasks.

## Privacy
Voice is personal data. Algeria: Law No. 18-07 of 10 June 2018, amended by Law No. 25-11 of 24 July 2025 (DLA Piper summary): express consent, a DPO, a prior impact assessment for high-risk processing, and transfers abroad only with the national authority's authorisation (art. 44) unless a derogation such as express consent applies (art. 45). A cloud STT/TTS outside Algeria is such a transfer: get express consent that names it, or self-host (details: domain `privacy-compliance`, `algeria-18-07.md`). GDPR applies to EU users. Keep retention short, let users delete recordings, opt out of vendor training.

## Sources
- CAFE dataset: https://arxiv.org/abs/2411.13424
- Casablanca dataset: https://arxiv.org/abs/2410.04527
- Azure Speech language support: https://learn.microsoft.com/en-us/azure/ai-services/speech-service/language-support?tabs=stt
- ElevenLabs models: https://elevenlabs.io/docs/overview/models.mdx
- Algeria Law 18-07 as amended by Law 25-11 (facts): https://www.dlapiperdataprotection.com/index.html?c=DZ&t=law
