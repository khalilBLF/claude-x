# Arabic normalization, tokenization, morphology and spell checking

> Read when: writing or reviewing an Arabic text normalizer, splitting clitics, running morphological analysis with camel-tools, choosing a subword tokenizer, measuring tokenizer fertility, building Arabic spell checking or fuzzy matching.

## Character map: decide each row explicitly
| Class | Code points | Display | Model | Match |
|---|---|---|---|---|
| Presentation forms (PDF copy) | U+FB50-FDFF, U+FE70-FEFF | NFKC | NFKC | NFKC |
| Tatweel (kashida) | U+0640 | remove | remove | remove |
| Harakat, shadda, sukun, tanwin | U+064B-0652 | keep | remove | remove |
| Maddah, hamza above/below marks, other marks | U+0653-065F | keep | remove | remove |
| Superscript alef | U+0670 | keep | remove | remove |
| Quranic annotation marks | U+0610-061A, U+06D6-06ED | keep | remove | remove |
| Alef variants أ إ آ ٱ | U+0623, 0625, 0622, 0671 | keep | keep or fold (test both) | fold to ا |
| Alef maqsura ى vs ya ي | U+0649 / U+064A | keep | keep | fold to ي |
| Ta marbuta ة vs ha ه | U+0629 / U+0647 | keep | keep | fold to ه |
| Hamza on seats ؤ ئ | U+0624, 0626 | keep | keep | optional fold to و ي |
| Persian/Urdu look-alikes ی ک ہ ە | U+06CC, 06A9, 06C1, 06D5 | fold | fold | fold |
| Arabic-Indic digits ٠-٩, Persian ۰-۹ | U+0660-0669, U+06F0-06F9 | locale choice | ASCII | ASCII |
| Bidi/format marks (LRM RLM ALM, isolates, embeddings, ZWNJ) | U+200C-200F, U+202A-202E, U+2066-2069, U+061C | remove in data | remove | remove |
| Arabic punctuation ، ؛ ؟ ٪ ٫ ٬ | U+060C, 061B, 061F, 066A-066C | keep | tokenize as punctuation | remove |

camel-tools 1.6.0 behaviour (checked by running it): `dediac_ar` removes diacritics but keeps tatweel; `CharMapper.builtin_mapper("arclean")` removed both diacritics and tatweel in our test; `normalize_unicode` defaults to NFKC. Pin the version and keep golden tests, because a library change silently moves every downstream number.

## Library defaults that fold, split or delete Arabic (run on CPython 3 and Node, 2026-12-21)
| Call | Input | Result | Consequence |
|---|---|---|---|
| Python `re.findall(r"(?u)\b\w\w+\b", s)` (sklearn `token_pattern` default) | `مُحَمَّد يَأْكُلُ` | `[]` | vocalized words vanish from TF-IDF/Count features |
| Python `re.sub(r"[^\w\s]", "", s)` | same | `محمد يأكل` | acts as dediacritization (keeps tatweel, which is `Lm`) |
| JS `s.match(/[\p{L}\p{N}]+/gu)` | `مُحَمَّد` | `م`,`ح`,`م`,`د` | words split at every mark; add `\p{M}` |
| JS `s.split(/\W+/)` | any Arabic | `["", ""]` | everything deleted |
| `Intl.Segmenter("ar", {granularity:"word"})` | `مُحَمَّد يَأْكُلُ` | two words, marks kept | safe JS word split |
| NFD/NFKD then drop category `Mn` | `أ إ آ ؤ ئ` | `ا ا ا و ي` | hamza seats folded: fine for match keys, wrong for names and display |
| sklearn `strip_accents="unicode"` / `"ascii"` | Arabic | hamza folded / Arabic deleted (NFKD then ASCII) | never `"ascii"` on Arabic |
| Python `int("٣٤")`, `re.fullmatch(r"\d+", "٠٥٥٠")` | Arabic-Indic digits | `34`, match | Python accepts; JS `Number("٣")` is `NaN`: normalize digits before validating |
| `unicodedata.normalize("NFKC", "ﻻ ﷲ")` | presentation forms | `لا الله` | NFKC repairs PDF ligatures; run it first |

Uncased multilingual BERT tokenizers strip accents the same NFD way, so `bert-base-multilingual-uncased` sees أ and ا as one letter: prefer cased or Arabic models.

Alef folding for models: folding helps small-data classifiers and retrieval; large pretrained models were trained on unfolded text, so folding can hurt them. Run both on your validation set.

## Word tokenization and clitics
Arabic attaches conjunctions, prepositions, the article and pronouns: `وبالمدرسة` = و + ب + ال + مدرسة; `كتابهم` = كتاب + هم.
| Need | Tool | Note |
|---|---|---|
| Split on whitespace and punctuation | camel-tools `simple_word_tokenize` | Unicode-aware; keeps `3likom` and mixed `وbonjour` as one token (observed), handle those separately |
| Clitic segmentation (D3 style) | camel-tools `MorphologicalTokenizer` with a disambiguator | needs a morphology DB (`camel_data -i light` or specific packages) |
| Subword for neural models | the model's own tokenizer | never pre-segment for a pretrained transformer unless it was trained that way (some AraBERT versions expect Farasa segmentation: read the model card) |
| JavaScript | `[\p{L}\p{M}\p{N}]+` with `u`; `Intl.Segmenter("ar", {granularity: "word"})` | `\w` and `\b` are ASCII-only in JS |

## Morphology with camel-tools
- Install data per need: `camel_data -l` lists packages with sizes and licenses. Morphology databases exist for MSA (`msa-r13` GPL v2, `msa-s31` LDC), Egyptian (`egy-r13` GPL v2), Gulf and Levantine (`glf-01`, `lev-01` CC BY 4.0); there is no Maghrebi/Algerian database in that list, so for darja use MSA analysis only as a weak fallback.
- Analyzer gives all analyses per word (lemma, POS, features); a disambiguator (MLE or BERT-based) picks one in context. BERT disambiguators are about 440 MB each.
- Use lemmas or stems for sparse models and keyword analytics; keep surface forms for neural models.
- Cache per word type; most corpora have a long tail but a short head.
- `camel_data` downloads need network; in CI, cache the data directory and set `CAMELTOOLS_DATA`.

## Subword tokenizers and fertility
Fertility = subword tokens per whitespace word. Measure on 1,000 lines per variety (MSA, darja Arabic script, Arabizi, French-mixed):
```python
from transformers import AutoTokenizer
def fertility(name, lines):
    tok = AutoTokenizer.from_pretrained(name, revision=PINNED_SHA)
    words = sum(len(l.split()) for l in lines)
    toks = sum(len(tok(l, add_special_tokens=False)["input_ids"]) for l in lines)
    unk = sum(tok(l)["input_ids"].count(tok.unk_token_id) for l in lines) if tok.unk_token_id is not None else 0
    return toks / words, unk
```
Read the numbers as: higher fertility = shorter effective context and higher LLM cost per word; a nonzero unknown rate (WordPiece models) means characters the model never saw (often Arabizi digits or rare letters). Choose the model with good fertility on your dominant variety and an acceptable rate on the others.

Hugging Face downloads: pin `revision` to a commit hash and do not pass `trust_remote_code=True` for tokenizers unless reviewed (`../data-ml/MODULE.md`).

## Spell checking and fuzzy matching
Arabic error patterns differ from English:
- Letter confusions: ة/ه, ى/ي, أ/إ/ا/آ, ض/ظ, ذ/ز/د, ث/ت/س, ق/ك/ء (dialect pronunciation), ط/ت.
- Missing or extra spaces around clitics: `عبد الله`/`عبدالله`, `ما شاء الله`/`ماشاءالله`, `إن شاء الله`/`انشاء الله`.
- Letter elongation for emphasis: `بزااااف` -> collapse runs of 3+ identical letters to 1-2.
- Dialect has no standard spelling; a "correct" darja form is a frequency choice, not a rule.

Approach:
1. Build a frequency lexicon from your own clean text at the match normalization level.
2. Candidate generation by edit distance 1-2 on normalized forms (SymSpell-style delete index for speed), with weighted costs: substitutions within a confusion set cost less (e.g. 0.3) than arbitrary ones.
3. Rank by lexicon frequency and context (n-gram or a small LM); never auto-correct names, brands and French words.
4. For search, prefer fuzzy matching at query time over rewriting stored text (`../search-retrieval/MODULE.md` for engine-side fuzziness, `../arabic-rtl-i18n/text-search-input.md` for the search key).

```python
import re
ELONG = re.compile(r"(\w)\1{2,}")
def squeeze(s): return ELONG.sub(r"\1", s)        # بزااااف -> بزاف
CONFUSABLE = [set("ةه"), set("ىي"), set("أإاآ"), set("ضظ"), set("ذزد")]
def sub_cost(a, b): return 0.3 if any(a in c and b in c for c in CONFUSABLE) else 1.0
```
Collapsing to one letter also merges legitimate doubled letters in Latin text (`cool` -> `col`); apply only to Arabic-script tokens or require 3+ repeats as above.

## Golden test file (share across Python and JS)
| Input | Model level | Match level |
|---|---|---|
| `أَحْمَد` | `أحمد` | `احمد` |
| `إحمـــد` | `إحمد` | `احمد` |
| `مدرسة` | `مدرسة` | `مدرسه` |
| `مصطفى` | `مصطفى` | `مصطفي` |
| `کتاب` | `كتاب` | `كتاب` |
| `٠٥٥٠ ١٢` | `0550 12` | `0550 12` |
| `\u200fمرحبا\u2069` | `مرحبا` | `مرحبا` |
Store it as JSON next to both implementations and run it in both test suites.

## Sources
- https://camel-tools.readthedocs.io/en/latest/api/utils/normalize.html
- camel-tools 1.6.0 functions and `camel_data -l` output checked by running them, 2026-12-19
- https://scikit-learn.org/stable/modules/generated/sklearn.feature_extraction.text.TfidfVectorizer.html (token_pattern, strip_accents NFKD; 1.10.0)
