# Screen readers in practice, including Arabic and RTL

> Read when: testing with NVDA, JAWS, VoiceOver or TalkBack; a screen reader reads something different from what the page shows; the product ships Arabic (or Arabic + French/English) and must be usable by blind Arabic speakers; writing `aria-label`, alt text or live messages in Arabic. Verified: 2026-12-21.

## The matrix worth testing
| Reader | Pair with | Why this pair | Toggle |
|---|---|---|---|
| NVDA (free, Windows) | Firefox and Chrome | largest free user base; strict about markup | Ctrl+Alt+N; NVDA key = Insert or CapsLock |
| JAWS (Windows) | Chrome | enterprise, banking, government users | Insert is the JAWS key |
| VoiceOver (macOS) | Safari only | other browsers on macOS give unrepresentative results | Cmd+F5; VO = Ctrl+Option |
| VoiceOver (iOS) | Safari | most mobile SR users; gestures expose touch-target and order bugs | accessibility shortcut (triple-click side button) |
| TalkBack (Android) | Chrome | majority phone platform in Algeria and much of MENA | volume-key shortcut if enabled in settings |
Minimum per release: NVDA+Firefox and VoiceOver+iOS Safari; add TalkBack for any mobile-first market.

## Commands you need for a 15-minute pass
| Task | NVDA / JAWS | VoiceOver macOS | VoiceOver iOS / TalkBack |
|---|---|---|---|
| Next heading / landmark | H / D (NVDA), R (JAWS landmarks) | VO+Cmd+H; rotor VO+U | rotor (two-finger twist on iOS; reading controls on TalkBack) then swipe down |
| List all elements | NVDA+F7; JAWS Insert+F6 (headings) / Insert+F7 (links) | VO+U | rotor |
| Form fields | F, Tab; Enter switches NVDA to focus mode | VO+Cmd+J | rotor "Form controls" |
| Activate | Enter / Space | VO+Space | double tap |
| Read from here | NVDA+Down | VO+A | two-finger swipe down (iOS) |
| Capture output | NVDA Tools > Speech Viewer | VoiceOver Utility > caption panel | n/a: record the screen with audio |
Browse vs focus mode: NVDA and JAWS intercept letters in browse mode. Composite widgets with correct roles switch automatically; a custom widget without roles leaves users stuck in browse mode where arrows read text instead of moving your selection.

## What readers really do (surprises that change code)
- Speech follows DOM (logical) order, not visual order: CSS `order`, `row-reverse`, absolute positioning and grid placement do not change reading order. Using `flex-direction: row-reverse` to "fix" RTL makes speech order disagree with what sighted RTL users see.
- `display: none`, `visibility: hidden`, `hidden`, `inert` remove content; `opacity: 0`, `clip`, off-screen transforms do not.
- `title` attributes are not reliably read and never on touch; never the only name.
- Tables: readers announce row/column headers only with real `<th>` (with `scope`) and no `role="presentation"`; layout grids built from `div`s lose this.
- Placeholder is not a label: some readers skip it after typing, and it disappears visually.
- Disabled buttons are skipped in Tab order; users cannot discover why. Prefer visible guidance plus `aria-disabled`.
- Live regions announced while the user is typing can be cut off; announce after a pause (debounce 500-800 ms).
- iOS VoiceOver groups text split across many inline elements into separate swipes ("Total", "1.500", "DA"): keep a price in one text node or give the group `role="text"` only on iOS-tested code (non-standard, harmless elsewhere).

## Arabic and RTL specifics
**Voices.** NVDA ships eSpeak NG (Arabic support but robotic, weak on undiacritised words); Windows OneCore Arabic voices sound far better: tell testers to select one. VoiceOver and TalkBack use the system Arabic voice; on Android the Arabic Google TTS voice data may need downloading. A reader without an Arabic voice spells or skips Arabic: record which voice was used in test notes.

**Language switching.** Readers pick the voice from `lang`. Root `lang="ar"` (or `ar-DZ`) + `lang="fr"`/`lang="en"` on whole foreign phrases (product names, French UI fragments in Algerian apps). NVDA switches automatically when its "automatic language switching" setting is on and the synthesizer has the language; VoiceOver switches on `lang` too; verify TalkBack on the target device. Do not tag single brand words inside Arabic sentences: every switch adds a pause.

**Translate everything the reader speaks.** `aria-label`, `aria-roledescription`, `aria-valuetext`, visually hidden text, `alt`, live-region messages, document `title`, SVG `<title>`. These live in the same i18n catalog as visible strings, with six Arabic plural forms for counts ("3 نتائج", "11 نتيجة"): see `../arabic-rtl-i18n/MODULE.md`. An English `aria-label` on an Arabic page is read by the Arabic voice as gibberish.

**Name icons by meaning, not direction.** The back arrow is mirrored in RTL, so "left arrow" is wrong in one of the two directions: use "رجوع"/"Back", "التالي"/"Next".

**Digits and numbers.** Readers speak Western digits inside Arabic text as Arabic number words. A 10-digit phone read as one number ("خمسمائة وخمسون مليونًا...") is unusable: display phones in groups (`0550 12 34 56`, inside an LTR isolate) so speech pauses per group; codes and OTPs are best spelled digit by digit (letter-spaced groups or one digit per input). Prices: keep currency and number in one node, formatted with `Intl` (`ar-DZ` gives Western digits).

**Diacritics (tashkeel).** TTS guesses vowels; ambiguous short words in labels can be mispronounced. Add diacritics selectively on the few ambiguous words in critical labels (buttons, errors) instead of fully vocalising UI text (hurts search and readability). Never put tatweel (U+0640) or decorative bidi marks inside accessible names.

**Bidi marks in names.** RLM/LRM/FSI/PDI are silent but break voice-control matching and copy/paste: strip them from `aria-label` values and keep isolation in markup (`<bdi>`, `dir`) instead.

**Keyboard in RTL widgets.** Horizontal arrow semantics flip (see the roving tabindex code in `aria-patterns-focus.md`); vertical arrows, Home/End do not.

**Darja and French.** Algerian products often mix Arabic UI with French technical words. Decide per string which language it is in, and mark it; a French word read by the Arabic voice is mangled.

## Arabic screen reader test script (20 minutes)
1. Set the OS/browser to Arabic; pick an Arabic voice; confirm the page title is read in Arabic on load.
2. Headings list (NVDA+F7 / rotor): one `h1`, sensible outline, all in Arabic.
3. Landmarks: header, nav, main, footer announced, each nav labelled ("القائمة الرئيسية").
4. Tab through the header: every icon button speaks an Arabic name; no "button" alone.
5. Search field: label read, typing then results count announced once, with the correct plural form.
6. Open the main menu or a dialog: focus moves in, Esc closes, focus returns to the trigger.
7. Product or record page: price read as one phrase with currency; phone read in groups.
8. Form: submit empty; error summary or first error focused; each error read with its field name in Arabic.
9. Language switch to French: `lang` and voice change, focus is kept or moved to `h1`.
10. Repeat steps 4-8 on a phone with TalkBack or VoiceOver, using swipe navigation only.
Record: reader + version, browser + version, voice, pass/fail per step, and a transcript (Speech Viewer) for failures.

## Mobile app notes (native and React Native)
- React Native: `accessibilityLabel`/`accessible` on touchables, `accessibilityRole`, `accessibilityState`; `I18nManager` RTL needs a reload (see `../arabic-rtl-i18n/MODULE.md`); test font scaling at 200%.
- Flutter: `Semantics(label:, button: true)`, `MergeSemantics` for label+value rows; `Directionality` drives traversal.
- Native minimum touch targets: 44x44 pt (Apple HIG) and 48x48 dp (Material) exceed WCAG's 24 px floor: follow the platform.

## Sources
- https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html
- https://www.w3.org/WAI/ARIA/apg/patterns/
- https://webaim.org/projects/million/
- https://www.w3.org/International/questions/qa-html-dir.en.html
