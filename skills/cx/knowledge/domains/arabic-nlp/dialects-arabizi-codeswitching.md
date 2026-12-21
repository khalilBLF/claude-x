# Dialects, Algerian darja, Arabizi and Arabic-French code-switching

> Read when: users write Algerian (or other Maghrebi) dialect, Latin-script Arabic with digits (Arabizi), or mix French and Arabic in one message; building classifiers, chatbots, moderation, search or analytics over such text; transliterating names; labelling data for darja.

## What real Algerian text looks like
One review can contain: MSA phrases, darja in Arabic script (`واش راك`, `بزاف`, `مليح`), darja in Latin letters (`wach rak`, `bzaf`, `mli7`), French words in Latin script (`livraison`, `rapide`), French words in Arabic script (`ليفريزون`, `طاكسي`), Berber/Tamazight words (Latin, Tifinagh or Arabic script), emojis and elongations. Corpus work on Algerian Arabizi (Touileb and Barnes, 2021, extending the NArabizi treebank of about 1,500 sentences) annotates exactly this: tokens kept in Latin when they come from French, with code-switching into French, English, Spanish and MSA.

Practical consequences:
- One script detector per message is not enough: detect per token.
- Spelling is not standardised: the same word has 3-10 spellings across scripts.
- Sentence-level language labels are misleading; "French" messages often carry the opinion in darja.

## Arabizi conventions (Maghreb)
| Digit | Letter | Example |
|---|---|---|
| 2 | ء (hamza) | `so2al` سؤال |
| 3 | ع | `3likom` عليكم |
| 5 | خ (also written `kh`) | `5ouya` خويا |
| 7 | ح | `7ata` حتى |
| 9 | ق | `9alb` قلب |
| 6 | ط (less common) | |
| 8 | غ (less common; `gh` usual) | |
Letter clusters from French spelling: `ch` = ش, `dj`/`j` = ج, `kh` = خ, `gh` = غ, `ou` = و or vowel u, `e`/`é` vary. Vowels are written or not at the writer's whim.

Conversion strategy:
1. Detect candidate Arabizi tokens: letters plus Arabizi digits, or tokens in a known darja lexicon (`wach`, `bzaf`, `rak`, `kifach`, `normal` is French...).
2. Map with a lexicon learned from your data (pairs of Latin and Arabic spellings collected from users who write both, or labelled by annotators). Coverage of the top few thousand tokens covers most volume.
3. For unknown tokens, keep the Latin form; a character-level model (seq2seq) can transliterate, but letter-by-letter rules produce non-words.
4. Never convert numbers: `3000 da`, `0550...`, `iPhone 15` stay as they are; only mixed letter-digit tokens are candidates.
5. Keep both forms: original for display and audit, converted for features and search.

## Token-level language identification
Labels: `ar` (MSA), `dz` (darja, any script), `fr`, `en`, `ber` (Tamazight), `other`, `ne` (names/brands), `num`, `punct`, `emoji`.
- Features that work: script of the token, character n-grams (1-5), Arabizi digits, membership in small lexicons (French dictionary, darja list), neighbours' labels (CRF or a small BiLSTM/transformer tagger).
- Off-the-shelf sentence-level detectors (langdetect, langid, fastText lid) mislabel short Arabizi as unrelated languages; langdetect is also non-deterministic unless `DetectorFactory.seed` is set. Use them only on long, single-language texts.
- Tamazight (`ber`) is cheap to detect by script before any model: Tifinagh block U+2D30-2D7F, or Kabyle Latin letters `ɛ ɣ č ǧ ḍ ḥ ṛ ṣ ṭ ẓ` that French never uses; ASCII-only Kabyle needs the lexicon route like Arabizi.
- French in Arabic script (`ليفريزون`) is tagged `fr` borrowings or `dz` depending on your downstream use; decide and document.

## Models for darja and Maghrebi text
| Need | Option | Note |
|---|---|---|
| Classification on Algerian social text | DziriBERT (`alger-ia/dziribert`, Apache-2.0) | pretrained on about 1M Algerian tweets in Arabic and Latin scripts; fine-tune with your labels |
| Dialect ID across Arab cities | camel-tools `DialectIdentifier` (model26) | city labels include `ALG` (Algiers) and six other Maghreb cities; short texts confuse neighbours |
| Mixed French-heavy text | a multilingual encoder (XLM-R family) fine-tuned on your data | compare with DziriBERT on the same split |
| Generation / chat in darja | an LLM evaluated on your darja prompts | most leaderboards are MSA; test yourself (`embeddings-and-llm-evaluation.md`) |
Pin model revisions; check licenses on each model card.

## Building labelled data
- Sample from the real channel (app reviews, WhatsApp/Messenger exports with consent, comments), stratified by script mix.
- Write guidelines with darja examples for each label, including sarcasm and religious expressions (`الحمد لله` can close a complaint).
- Two annotators per item on a calibration set; compute Cohen's kappa; refine guidelines until agreement is acceptable (around 0.7 or more for sentiment), then single-annotate with spot checks.
- Keep the original text; store normalized variants separately with the normalization version.
- Remove personal data (phone numbers in any digit system, names) before sharing datasets.

## Code-switching in features and search
- Normalize French parts with French rules (lowercase, accent folding for match level: `é`->`e`) and Arabic parts with Arabic rules; do not run Arabic normalization on Latin tokens.
- Search: index both the original and the converted Arabizi form; queries in Latin should find Arabic-script items and the reverse (see `../search-retrieval/postgres-search.md` for the arabizi column approach).
- Sentiment lexicons must include darja and Arabizi entries (`mli7`, `مليح`, `khayeb`, `خايب`, `top`, `nul`).

## Names and transliteration
- Algerian civil-status names are usually romanised French-style: `Mohamed`, `Khalil`, `Djamel`, `Abdelkader`, `Fatima Zohra`, `Ouahiba`. Do not convert them to ALA-LC or Buckwalter for users.
- Matching names across scripts: compare Arabic-script normalized form and a phonetic key of the Latin form; allow known variants (`Mohamed/Mohammed/Mouhamed`, `Abdelkader/Abd el Kader/Abdel Kader`).
- Never "correct" a user's name spelling; store what was entered, add match keys.
- Machine transliteration for internal tools (logs, IDs): Buckwalter/HSB via camel-tools `CharMapper.builtin_mapper("ar2bw")`; it is lossless for Arabic script but unreadable to users.

## Chatbots and LLM prompts in darja
- Ask the model to answer in the user's variety and script ("reply in Algerian darja using Arabic script" or "in Latin script like the user"), and test with real messages; many models drift to MSA or Egyptian.
- Provide a short glossary of local terms (wilaya names, payment terms like `CCP`, `BaridiMob`, `الدفع عند الاستلام`) in the system prompt or retrieval context.
- Evaluate with native speakers on a fixed set of 50-100 prompts per release; automatic metrics are weak for dialect generation.

## Sources
- https://arxiv.org/pdf/2105.07400
- https://huggingface.co/alger-ia/dziribert
- https://camel-tools.readthedocs.io/en/stable/api/dialectid.html
