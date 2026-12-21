# Arabic NLP (MSA, dialects, Algerian darja, Arabizi)

> Load when: processing Arabic text with code: normalization levels, tokenization and clitics, morphology, dialect identification, Algerian darja in Arabic or Latin script (Arabizi: `3`=ع `7`=ح `9`=ق), Arabic-French code-switching, transliteration, Arabic spell checking or fuzzy matching, Arabic text classification/sentiment/NER, choosing and evaluating Arabic LLMs, embeddings and tokenizers; libraries `camel-tools`, `transformers` with AraBERT/CAMeLBERT/MARBERT/DziriBERT, `sentence-transformers`. Skip when: RTL layout, UI strings, plurals, collation and the shared search key (`../arabic-rtl-i18n/MODULE.md`), search engine operations (`../search-retrieval/MODULE.md`), RAG pipelines (domain `rag-systems`), speech (`../speech-voice/MODULE.md`). Pairs with: `../arabic-rtl-i18n/MODULE.md`, `../ai-llm-apps/MODULE.md`, `../data-ml/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Which Arabic: MSA (news, forms), dialect (social media, chat, reviews), Algerian darja specifically, Arabizi (Latin letters and digits), French and Arabic mixed in one sentence. Sample 200 real inputs and count each; the mix decides every later choice.
2. Encoding and junk: mojibake (`Ø§Ù„`), presentation forms from PDFs (U+FB50-FEFF), invisible marks (RLM, ZWNJ, tatweel), Persian/Urdu look-alikes (ی ک ہ vs ي ك ه), Arabic-Indic digits.
3. The task's tolerance to folding: classification and search want aggressive normalization; generation, display, names and legal text keep the original.
4. Existing normalization code: is the same function used at training, indexing and inference? Copies in JS and Python that disagree are the most common silent bug.
5. Model stack: which tokenizer (vocab coverage of Arabic and Arabizi), which pretrained model, which license (CAMeL morphology databases for MSA/EGY are GPL v2 data; code is MIT).
6. Evaluation data: is there a labelled set in the real mix (darja, Arabizi, French)? Translated English test sets misrepresent the task.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Toolkit | camel-tools 1.6.0 (MIT code, verified 2026-12): `normalize_unicode`, `dediac_ar`, `normalize_alef_ar`, `normalize_alef_maksura_ar`, `normalize_teh_marbuta_ar`, `CharMapper.builtin_mapper("arclean")`, `simple_word_tokenize` | pyarabic is GPL: read for ideas, do not vendor |
| Normalization | three named levels (display, model, match) defined once and shared (below) | one level only when the product truly needs one |
| Classifier on MSA | fine-tune an Arabic BERT (CAMeLBERT, AraBERT) | LLM zero/few-shot only to bootstrap labels |
| Classifier on Algerian social text | DziriBERT (Apache-2.0, about 1M Algerian tweets, Arabic and Latin script) or MARBERT-style dialect models | multilingual model if French dominates |
| Dialect ID | camel-tools `DialectIdentifier.pretrained()` (26 labels incl. `ALG` Algiers; Maghreb: ALG, BEN, FES, RAB, SFX, TRI, TUN; not on Windows; `camel_data -i dialectid-model26`, 274.5 MB) | country-level task: train a char n-gram classifier on your own data |
| Embeddings | multilingual models evaluated on your Arabic data (see `embeddings-and-llm-evaluation.md`) | Arabic-specific models when they win on your eval |
| LLM | shortlist from HELM Arabic (Dec 2025) and QIMMA (Apr 2026), then decide on your own darja/MSA set | domain or dialect fine-tune when prompts fail |
| Transliteration (machine) | Buckwalter/HSB via `CharMapper.builtin_mapper("ar2bw")` for internal tooling | names for users: local French-style romanisation |

## Rules
1. Never strip non-ASCII or use ASCII-only character classes on text that can contain Arabic. JS `\w`/`\b` are ASCII-only even with `u`; `[\p{L}\p{N}]+` splits vocalized words into letters (`مُحَمَّد` -> م ح م د): tokenize with `[\p{L}\p{M}\p{N}]+` and `u`, then strip marks. Python `\w` is Unicode but excludes harakat, so sklearn's default `token_pattern` `(?u)\b\w\w+\b` returns nothing on fully vocalized text: dediacritize first.
2. Define normalization levels once, version them, apply the same level at training, indexing and inference; store the original text untouched.
3. Remove diacritics with the full range (U+0610-061A, U+064B-065F, U+0670, U+06D6-06ED) or `dediac_ar`; the common `[\u064B-\u0652]` misses superscript alef, maddah and hamza marks. `dediac_ar` keeps tatweel: remove U+0640 separately (`arclean` does both).
4. Fold Persian/Urdu look-alikes (ی ک ه variants) and Arabic-Indic digits before anything that compares strings.
5. "Remove accents" recipes fold Arabic silently: NFD/NFKD + drop `Mn` (also sklearn `strip_accents='unicode'`, uncased BERT tokenizers) turn أ إ آ into ا, ؤ into و, ئ into ي; `strip_accents='ascii'` deletes Arabic entirely. Use them only as a deliberate match-level fold.
6. Normalize digits before parsing or validating: Python `\d`, `int()` and `isdigit()` accept Arabic-Indic digits (`int('٣٤') == 34`), JS `Number('٣')` is `NaN`, so the two stacks disagree.
7. Treat Arabizi as its own script: map digits to letters only inside tokens that mix letters and digits (`3likom`), never globally, or prices and phone numbers turn into letters.
8. Identify language per token for code-switched text; a sentence-level label ("French") hides the darja words that carry sentiment.
9. Choose tokenizers by measured fertility (tokens per word) and unknown rate on your own sample; English-centric models (`bert-base-uncased`, `all-MiniLM-L6-v2`) are wrong for Arabic, and `transformers.pipeline("sentiment-analysis"|"ner"|"zero-shot-classification")` without `model=` silently loads English checkpoints.
10. Evaluate on native, in-domain, dialect-matched data; machine-translated benchmarks miss morphology and culture (OALL v2 dropped them; QIMMA, 2026, also removes broken items before scoring).
11. Keep ta marbuta, alef maqsura and hamza folding out of anything that is displayed, stored as a legal name or used as a unique key; folding is for matching and modelling only.
12. Report results per variety (MSA, darja-Arabic-script, Arabizi, French-mixed), never one blended number.
13. Check data licenses: CAMeL MSA/EGY morphology databases and MLE disambiguators are GPL v2 data, MSA `s31` is LDC-licensed, GLF/LEV databases are CC BY 4.0 (from `camel_data -l`, 2026-12).

**Expert moves**
- Clitic segmentation (و+ب+ال+word) before bag-of-words models gains more than fancier classifiers on small data; for transformers, let the subword tokenizer handle it.
- For darja, character n-grams (2-5) beat word features because spelling varies wildly (`واش`, `wach`, `wesh`, `ouech`).
- Build a small Arabizi-to-Arabic-script dictionary from your own data (top 5,000 tokens) instead of a generic transliterator; most volume is a few hundred words.
- Keep an explicit list of French words commonly written in Arabic script in Algeria (`طاكسي`, `بورطابل`, `فاكتورة`) for normalization and spell checking.
- Measure tokenizer fertility before choosing an LLM for cost: Arabic often costs more tokens per word than English, which changes context limits and price.
- Disagree with your labels: inter-annotator agreement on dialect sentiment is often low; measure it (kappa) before chasing model gains.

## Patterns
**Normalization levels (Python, camel-tools).**
```python
import re
from camel_tools.utils.normalize import (normalize_unicode, normalize_alef_ar,
    normalize_alef_maksura_ar, normalize_teh_marbuta_ar)
from camel_tools.utils.dediac import dediac_ar
LOOKALIKE = str.maketrans({"ی": "ي", "ک": "ك", "ە": "ه", "ہ": "ه", **{chr(0x660 + i): str(i) for i in range(10)},
                           **{chr(0x6F0 + i): str(i) for i in range(10)}})
MARKS = re.compile("[\u0640\u200c-\u200f\u202a-\u202e\u2066-\u2069\u061c]")

def norm_display(s): return MARKS.sub("", normalize_unicode(s)).translate(LOOKALIKE)
def norm_model(s):   return dediac_ar(norm_display(s))                 # keep letters distinct
def norm_match(s):   return normalize_teh_marbuta_ar(normalize_alef_maksura_ar(
                            normalize_alef_ar(norm_model(s)))).lower()
NORM_VERSION = "ar-norm-3"   # store with every index and model
```
The shared search key for product search lives in `../arabic-rtl-i18n/text-search-input.md`; keep `norm_match` identical to it or call one implementation.

**Token regex that keeps Arabic (JS).** `text.match(/[\p{L}\p{M}\p{N}]+/gu)`: `\p{M}` is required even if you strip diacritics afterwards, or vocalized words split. `Intl.Segmenter('ar', {granularity: 'word'})` also keeps marks attached.

**Arabizi detection and conversion (sketch).**
```python
ARABIZI = re.compile(r"(?=\w*[a-z])(?=\w*[23579])[a-z0-9']{2,}", re.I)
DIGITS = {"2": "ء", "3": "ع", "5": "خ", "7": "ح", "9": "ق"}
def arabizi_token_to_ar(tok, lexicon):            # lexicon learned from your data first
    if tok.lower() in lexicon: return lexicon[tok.lower()]
    return None                                    # unknown: keep Latin, do not guess letter by letter
```
Digit conventions vary (8 for غ and 6 for ط appear too); learn them from your corpus.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Arabic words vanish from features | ASCII regex or `encode("ascii", "ignore")`; JS `\w` | Unicode classes `[\p{L}\p{N}]` with `u`; never strip non-ASCII |
| Same word counted as 3 tokens | alef/hamza variants, tatweel, diacritics, Persian ya | normalization level for modelling, applied everywhere |
| Search finds item in app but not in model eval | JS and Python normalizers differ | one spec + shared golden tests in both languages |
| Prices become letters ("3 000" -> "ع 000") | global digit replacement for Arabizi | convert only mixed letter-digit tokens via lexicon |
| Classifier great on test, bad on users | test set MSA or translated; users write darja/Arabizi | collect and label real samples per variety |
| Dialect ID says Moroccan for Algerian | city-level model confuses Maghreb neighbours; short texts | `predict(..., output='country')` or `'region'`; require >= 5 words; own classifier |
| Vocalized text (Quran, lessons) vanishes from TF-IDF or splits into letters | Python `\w` / JS `\p{L}` exclude harakat | dediacritize first, or add `\p{M}` to the token class |
| `أسامة`/`اسامة`, `مسؤول`/`مسوول` merged in stored names | NFD + drop-`Mn` accent stripping | fold only in match keys |
| Arabic sentiment all "POSITIVE 0.99" | `pipeline("sentiment-analysis")` defaulted to English SST-2 | pass an Arabic model id + revision |
| LLM costs 2-3x the estimate | tokenizer fertility on Arabic | measure tokens per word on a sample before choosing |
| Embedding search returns wrong-script matches | English-only embedding model | multilingual/Arabic model chosen by your eval |
| Punctuation left in tokens (`،`, `؛`, `؟`) | `string.punctuation` is ASCII only | add Arabic punctuation U+060C, U+061B, U+061F, U+066A-066D |
| Names mangled on display | ta marbuta/alef folding applied to stored value | fold only in match keys |
| GPL obligations discovered late | bundled CAMeL MSA morphology DB | check `camel_data -l` licenses before shipping |

## Security
- Text from users carries bidi controls and invisible characters that spoof content (filenames, usernames); strip U+202A-202E and U+2066-2069 in identifiers (`../security/MODULE.md`).
- Moderation: darja insults and religious terms are context-heavy; DziriBERT's model card warns its mask predictions can be offensive; filter generated text before showing users.
- Prompt injection works in Arabic and Arabizi too; do not assume a non-English prompt filter catches it (`../ai-llm-apps/MODULE.md`).
- Personal data in social text (phone numbers in Arabic-Indic digits, names in two scripts): normalize digits before PII scanning (`../privacy-compliance/MODULE.md`).

## Performance
- Precompile regexes and `str.maketrans` tables; normalizing 1M short texts in pure Python takes seconds, not minutes.
- camel-tools morphological analysis is per word and slower; cache analyses by word type (Zipf: a few thousand types cover most tokens).
- Dialect ID and BERT models: batch inputs (32-128), truncate to the useful length (tweets rarely need > 128 tokens).
- Download CAMeL data once per image (`camel_data -i light` or specific packages) and set `CAMELTOOLS_DATA` to a cached path in CI.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Normalization goldens | pytest with pairs: `أَحْمَد`->`احمد`, `إحمـــد`->`احمد`, `مدرسة`->`مدرسه` (match level), `٠٥٥٠`->`0550`, `ی`->`ي` | PASS/FAIL |
| Cross-language parity | same golden file run by Python and JS normalizers and tokenizers (include vocalized `مُحَمَّد` and `٣٤`) | PASS/FAIL |
| Tokenizer fit | fertility and unknown rate on 1,000 real lines per variety | numbers reported |
| Per-variety metrics | F1 for MSA, darja-Arabic, Arabizi, mixed | reported separately |
| Dialect ID | confusion matrix on your labelled Maghreb sample | PASS if meets target |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain arabic-nlp` | no high findings |
| Model downloads | CAMeL data / HF models need network | `NOT_RUN(unavailable)` offline, with the commands |

## Review checklist
- [ ] Input mix measured (MSA, darja, Arabizi, French)
- [ ] Normalization levels defined, versioned, shared, tested in each language
- [ ] No ASCII-only regex or encoding on Arabic paths
- [ ] Full diacritic range; tatweel and bidi marks removed where intended
- [ ] Arabizi handled per token with a learned lexicon
- [ ] Tokenizer/model chosen by measured fit; no English-only models
- [ ] Evaluation on native, dialect-matched data, reported per variety
- [ ] Licenses of models and CAMeL data checked
- [ ] Display/stored values keep original spelling

## Go deeper
- `normalization-and-tokenization.md`: open for the character-level map, clitics and morphology with camel-tools, subword tokenizers and fertility measurement, spell checking and fuzzy matching for Arabic.
- `dialects-arabizi-codeswitching.md`: open for Algerian darja features, Arabizi conventions and conversion, token-level language ID, French loanwords, transliteration of names, building labelled data.
- `embeddings-and-llm-evaluation.md`: open for picking Arabic embeddings and LLMs, native benchmarks (OALL v2, HELM Arabic, ArabicMTEB), building an in-house eval, prompting and fine-tuning notes for Arabic.

## Sources
- https://camel-tools.readthedocs.io/en/latest/api/utils/normalize.html
- https://camel-tools.readthedocs.io/en/stable/api/dialectid.html
- https://huggingface.co/blog/leaderboard-arabic-v2
- https://crfm.stanford.edu/2025/12/18/helm-arabic.html
- https://huggingface.co/blog/tiiuae/qimma-arabic-leaderboard
- https://scikit-learn.org/stable/modules/generated/sklearn.feature_extraction.text.TfidfVectorizer.html
- https://huggingface.co/alger-ia/dziribert
- https://arxiv.org/pdf/2105.07400
- camel-tools 1.6.0 behaviour (`dediac_ar`, `arclean`, `ar2bw`, `simple_word_tokenize`, `camel_data -l` licenses) checked by running it, 2026-12-19; Python/Node Unicode behaviour (rules 1, 5, 6) checked by running it, 2026-12-21
