# Locale routing, SEO, SSR formatting and the translation pipeline

> Read when: choosing how a multilingual (ar-DZ / fr-DZ / en) site picks and remembers the locale, setting up `/ar` `/fr` routes, hreflang and caching, fixing hydration mismatches from dates/numbers, organizing message catalogs, adding extraction/missing-key checks to CI, or translating with an LLM or vendor. Verified: 2026-12-19 (Google Search Central, next-intl, FormatJS, i18next docs, MDN; Node 22.24 for Intl outputs).

## 1. Locale negotiation: one order, applied everywhere
1. Explicit locale in the URL (`/ar/...`, `/fr/...`): always wins and is what you link, cache and index.
2. Signed-in user's saved preference (DB), applied by redirecting to that URL prefix.
3. Cookie remembering the last explicit choice.
4. `Accept-Language` (first visit only, as a suggestion).
5. Default locale (`ar-DZ` for an Algerian audience).
next-intl's proxy does 1 -> cookie -> `accept-language` -> `defaultLocale`, and updates the cookie when the user visits another prefix. Since Next.js 16 its file is `proxy.ts` (was `middleware.ts`); the default matcher skips `api`, `trpc`, `_next`, `_vercel` and any path containing a dot, so routes like `/u/jane.doe` need an explicit matcher.

Rules:
- Never pick language from IP/geo alone: Algerians abroad, French speakers in Algeria and VPN users get the wrong one, and crawlers (mostly US IPs) may never see `/ar`.
- A language switcher links to the same page in the other locale (same path, other prefix), not the home page, and writes the cookie/profile.
- If one URL can return different languages (cookie or header negotiation without a prefix), send `Vary: Cookie` / `Vary: Accept-Language` or make the response private, or a CDN will serve Arabic to French users. Prefixed URLs avoid this entirely: prefer them.
- Locale codes: BCP 47 in code and URLs (`ar-DZ`, `fr-DZ`); filenames may use `ar_DZ` for gettext/Android; normalize at the boundary. Fallback chain `ar-DZ -> ar -> default`, defined once.
- Server work without a request (emails, SMS, push, PDFs, cron) uses the user's stored locale and time zone, never the server's.

## 2. SEO for multilingual pages (Google Search Central)
- Each language version lists every version, including itself, with `hreflang`; links must be reciprocal or Google ignores them.
- Codes: ISO 639-1 language, optional ISO 3166-1 alpha-2 region (`ar-DZ`, `fr-DZ`); a region alone is invalid. Add `x-default` for the fallback/selector page.
- Pick one method (HTML `<link rel="alternate">`, HTTP `Link` headers, or sitemap) and generate it from the same route table that builds the pages.
- Google detects a page's language from its content: neither `hreflang` nor `lang` tells it the language, so an `/ar` page whose body is still French is a French page. Translate titles, meta descriptions, `alt` text and structured data too.
- Canonical URL of each locale page points to itself, never to the default-language page (that tells Google to drop the translation).
- `<html lang dir>` per page (MODULE rule 1); `og:locale` / `og:locale:alternate` for link previews.

## 3. SSR and hydration: format deterministically
- Server ICU (Node) and each browser ship different CLDR versions: separators, `RLM`/`ALM` marks, month names and currency spacing can differ, producing hydration mismatches and flicker.
- Always pass locale and `timeZone` explicitly (`Africa/Algiers` or the user's zone); a server in UTC and a phone in UTC+1 render different dates around midnight. In next-intl, set `timeZone` (and `now` where relative times render) in the request config.
- Either format on the server and send strings, or send ISO/numbers and format only on the client after mount; do not do both for the same value.
- Relative time ("منذ 5 دقائق") changes every second: render it client-side or freeze `now` per request.
- Cache `Intl` instances per (locale, options); constructing them per row is a measurable cost on long tables.
- Week data for calendars from CLDR, not hard-coded Sunday/Monday: for `ar-DZ` it is `{ firstDay: 6, weekend: [5, 6], minimalDays: 1 }` (Saturday start, Friday-Saturday weekend). Node 22.24 exposes only the older `weekInfo` getter (`getWeekInfo` is `undefined` there, checked 2026-12-21); current browsers ship `getWeekInfo()`: `const wi = loc.getWeekInfo?.() ?? loc.weekInfo`, with a CLDR-derived fallback table.

## 4. Message catalogs that translators can get right
- Keys are semantic and stable (`checkout.pay_button`), not the English text; one key = one complete sentence or UI string.
- Every message carries a description for translators: where it appears, max length, what each placeholder holds (`{count}` items vs money). FormatJS `description`, gettext `#.` comments, ARB `@key.description`, i18next via a context file or TMS notes.
- Placeholders are named and typed (`{name}`, `{amount, number, ::currency/DZD}`), never positional `%s` chains that word order breaks.
- Markup inside a message as tags the code maps (`t.rich('terms', { link: (c) => <a href="/terms">{c}</a> })`), never raw HTML strings rendered with `innerHTML`.
- Gender: ICU `select` on a known grammatical gender, or neutral phrasing; Arabic second-person forms differ for m/f, so imperative UI text ("اضغط" vs "اضغطي") needs a deliberate choice (neutral noun phrases like "الضغط على..." or a gender field).
- Plurals: six Arabic categories (MODULE rule 7; probe `arabic-plural-two-forms`).
- No string concatenation and no translated fragments joined in code (probe `concatenated-translations`); lists via `Intl.ListFormat` (Arabic uses "و" joining rules CLDR knows).
- Missing translation at runtime: fall back along the chain and log the key once; never render raw keys to users in production.

## 5. Extraction and CI gates
| Stack | Extract | Gate |
|---|---|---|
| i18next | `npx i18next-cli extract` (keeps existing translations) | `npx i18next-cli status` exits non-zero in CI when a language misses translations |
| FormatJS / react-intl | `formatjs extract "src/**/*.{ts,tsx}" --out-file lang/en.json` (quote globs; set `--id-interpolation-pattern` when messages have no explicit id) | `formatjs verify --source-locale en --missing-keys --extra-keys --structural-equality lang/*.json`; `formatjs compile` also validates ICU syntax |
| next-intl | messages are plain JSON per locale | key-diff script + type-safe keys (augment `AppConfig`/`Messages` types) so a missing key fails `tsc` |
| Flutter | `flutter gen-l10n` from ARB | treat untranslated-messages output as a failure |
| gettext | `xgettext`/`msgmerge` | `msgfmt --check` (format string and plural checks) |
- `--structural-equality` catches the expensive bug: a translation that dropped or renamed `{count}` or a plural branch. Run it on every catalog PR, including ones from translators or LLMs.
- Pseudo-locale builds (FormatJS `--pseudo-locale` needs `--ast`) plus the RTL pass in `print-pdf-mobile.md` catch hard-coded strings and truncation before translators start.

## 6. Translating with an LLM or a vendor
- Send: the source string, its description, placeholders marked as do-not-translate, a glossary (product names, legal terms, chosen Darija/MSA forms), target locale with register ("MSA, neutral, polite; Algerian audience; Western digits"), and max length.
- Receive into a staging catalog; run the same `verify`/`status` gates plus: ICU parses, placeholder set identical, no Latin-only output for `ar`, length within limit, no bidi control characters except intended isolates.
- Human review is mandatory for payment, legal, medical and religious text; spot-check the rest by back-translation of a sample.
- Keep a translation memory (approved pairs) and reuse it in the prompt for consistency; changing a source string invalidates its translations (track by key + source hash).
- MSA vs Darija: UI and legal text in MSA (understood by all literate users, searchable); marketing and onboarding may use Darija deliberately. Never mix both in one screen by accident.
- Arabizi (Darija in Latin letters with digits: 3 = ع, 7 = ح, 9 = ق) appears in user input and search: do not auto-transliterate for display; for search, optionally index a transliterated key alongside the Arabic key (`text-search-input.md`).

## 7. Algeria-specific defaults that routing touches
- Default `ar-DZ`, secondary `fr-DZ`; English only if the audience needs it. Digits Western (`ar-DZ` CLDR default `latn`), currency DZD with no decimals (MODULE Patterns).
- One time zone (`Africa/Algiers`, UTC+1, no DST) simplifies display, but store UTC.
- Weekend Friday-Saturday matters for delivery estimates, "business days" and scheduling copy.

## Symptom -> first three checks
| Symptom | Check |
|---|---|
| French users see Arabic pages from the CDN | negotiation on an unprefixed URL; missing `Vary`; cached redirect |
| `/ar` pages not indexed | hreflang not reciprocal; canonical points to default locale; body content not translated |
| Hydration warning on dates/prices | missing `timeZone`; server/browser ICU differences; relative time rendered on the server |
| Translator broke a message | no `--structural-equality`/`status` gate; placeholders positional; no description |
| Calendar starts on the wrong day | hard-coded week start; `getWeekInfo` called on Node 22 (only `weekInfo` there) without fallback |
| Locale flips after login | profile locale not applied to the URL; cookie and profile disagree |

## Sources
- Google Search Central, Localized versions of your pages: https://developers.google.com/search/docs/specialty/international/localized-versions (facts)
- next-intl, Proxy/middleware: https://next-intl.dev/docs/routing/middleware (MIT; facts)
- FormatJS CLI: https://formatjs.github.io/docs/tooling/cli/ (MIT; facts)
- i18next, Extracting translations: https://www.i18next.com/how-to/extracting-translations (facts)
- MDN, Intl.Locale.prototype.getWeekInfo(): https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/Locale/getWeekInfo (CC-BY-SA 2.5; facts only)
