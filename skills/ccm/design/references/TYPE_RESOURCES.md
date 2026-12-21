# Type Systems & Font Research

A practical field guide for choosing, pairing, implementing, and validating type. Typography is not decoration placed on top of layout: it changes hierarchy, density, tone, readability, localization cost, and performance.

## 1. Start with the reading job

Before opening a font directory, define:

- **Primary reading context:** scanning labels, reading long-form prose, interpreting numbers, entering data, or reading expressive display text.
- **Reading conditions:** screen size, distance, likely lighting, content length, and whether users can zoom or resize text.
- **Language coverage:** every script, diacritic, punctuation mark, numeral system, and mixed-direction case the product must support.
- **Brand voice:** a short list of useful adjectives grounded in the product (for example: calm, precise, warm, technical). Avoid vague goals such as “modern”.
- **Technical constraints:** file size, hosting model, offline use, embedded app use, supported browsers, and font-display requirements.
- **License scope:** website, client work, SaaS product, mobile app, desktop app, server rendering, user-generated content, document export, or logo/marketing use.

A typeface that looks excellent in a specimen can fail in a dense table, at 14 CSS px, in Arabic, or with real user content. Decide from representative text and actual UI components.

## 2. A disciplined font-selection process

1. Write a one-sentence typographic brief and list the scripts and language combinations required.
2. Select no more than 3–5 candidate families initially. A large shortlist creates superficial comparison rather than careful testing.
3. Compare candidates in the same specimen: page title, two-line heading, paragraph, UI label, button, form error, long number, currency, date, code, and a dense data row.
4. Test regular, medium, semibold, bold, italic, and variable axes only when those styles are actually needed.
5. Test the real interface at narrow, medium, and wide widths, plus the minimum supported text scaling or zoom behavior.
6. Compare fallback rendering and font loading, not just the ideal fully-loaded state.
7. Verify script coverage, shaping, diacritics, punctuation, numerals, and the font's license from the font's own distribution source.
8. Record the chosen family, rejected alternatives, role assignments, fallback stack, license evidence, and date checked in `DESIGN.md` or `DESIGN-RESEARCH.md`.

### A pairing is a role relationship

A pairing should create useful contrast without making the interface feel like two unrelated products. Pair by role and measurable behavior, not by a fashionable “serif + sans” formula.

Check:

- Different roles are perceptibly distinct at the sizes where users see them.
- Similar x-height, width, stroke contrast, rhythm, and proportions do not create accidental near-matches.
- Both families contain the necessary scripts and weights, or the fallback behavior is intentionally designed.
- Heading breaks and paragraph density remain acceptable at all target widths.
- Numerals and punctuation look coherent where the families meet.
- The second family adds a real function: e.g. editorial voice, code/data clarity, or a brand display role.

A single well-chosen family with a controlled weight and size system is usually stronger than a collection of unrelated fonts.

## 3. Typography anatomy and evaluation

Evaluate the features that change actual use:

- **x-height and proportions:** influence apparent size and density; judge in context, not from a font label.
- **Counters and apertures:** open forms may help small-size clarity, but must still suit the visual voice.
- **Stroke contrast and weight distribution:** very fine details can disappear at small sizes or low-quality displays.
- **Width and spacing:** condensed styles save space but can harm scanning; extended styles can create uneven headings and button labels.
- **Punctuation and numerals:** test commas, decimal points, parentheses, currency, minus signs, slashes, and tabular alignment.
- **Italic and bold:** confirm real designed styles rather than browser-synthesized forms when the family provides them.
- **Variable axes:** use `wght`, `wdth`, `opsz`, or other axes only when the family supports them and the design has a reason. Confirm axis ranges and browser behavior.
- **Optical sizing:** where available, compare intended optical sizes rather than assuming one outline is optimal at every scale.
- **Line length and leading:** choose by language, font metrics, content complexity, and viewport. Do not apply one rigid measure to every surface.

## 4. Arabic and multilingual type QA

Arabic support is a shaping and composition requirement, not a font-name checkbox. Test at least:

```text
العربية: تُشرقُ الشمسُ فوقَ المدينةِ، وتبدأُ رحلةٌ جديدة.
الأرقام: 0123456789 — ٠١٢٣٤٥٦٧٨٩
المختلط: إصدار Pro 2.4 — السعر: 1,250.50 USD
الاتجاه: البريد name@example.com / الرابط https://example.com/a?b=1 / الهاتف +213 555 12 34 56
التشكيل والهمزات: تَحْتَفِلُ ٱلْمَدِينَةُ بِٱلْعِيدِ — مسؤول، شؤون، سأل، يقرأ، بيئة — الإنترنت لا يعمل؛ لماذا؟
الترقيم: «النصّ العربي» (v2.1) — [A/B] — ١٢٪
```

Then inspect:

- Contextual joining and shaping at word boundaries.
- Hamza forms, alef variants, taa marbuta, yaa/alef maqsura, lam-alef, and relevant ligatures.
- Harakat and stacked marks at small sizes and heavier weights.
- Arabic punctuation and paired quotation/bracket behavior.
- Arabic and Latin runs within the same line, including URLs, email, IDs, code, and product names.
- Arabic-Indic versus Latin digits, and locale-specific date/currency formatting.
- Text selection, cursor movement, copy/paste, placeholders, truncation, and ellipsis.
- Fallback fonts when a selected family lacks one required glyph.
- Line wrapping and baseline alignment between Arabic and Latin fonts.

Use `dir="rtl"` for the document or relevant region and logical CSS properties for layout. Use `<bdi>` or `dir="auto"` where direction is data-dependent. Do not reorder characters manually to make a screenshot look right.

## 5. Font loading and implementation

- Prefer WOFF2 for web delivery when supported by the deployment setup.
- Ship only required families, weights, and character subsets. Do not accidentally omit Arabic marks or Latin characters needed in mixed content.
- A variable font may reduce the number of files, but verify total transfer size and actual supported axes.
- `font-display`: `swap` for brand and display faces that must appear (pair it with a metric-matched fallback, or the swap shifts layout); `optional` for body text when a fast first render matters more than the web font on a slow first visit (no swap, no shift); never `block` for body text.
- Metric-matched fallback: measure the web font, then a fallback `@font-face` over a local face with `size-adjust` (Baseline 2023) and `ascent-override`/`descent-override`/`line-gap-override` (Baseline 14 Dec 2026; Safari before 27.3 ignores them). Tools such as Capsize or the framework's font loader (Next.js `next/font`) compute the values; never guess them.
- Preload only a truly critical font file used above the fold; excessive preloads compete with more important assets.
- Avoid loading weights that the interface never uses. Browser-synthesized weight/italic can produce inconsistent output.
- Preserve user zoom, text resizing, and OS accessibility settings. Do not convert text into images or lock text size for visual fidelity.
- For privacy-sensitive or offline products, consider self-hosting only when the font license and deployment terms explicitly allow it.
- Test font failure: blocked CDN, offline launch, slow network, missing glyph, and cache-cold first visit.

## 6. Licensing: verify the exact use, not the marketing label

Never infer a license from “free”, “open”, “free for commercial use”, a marketplace badge, or a download page summary. Inspect the exact family/version license and its applicable terms.

Check whether the license permits:

- Commercial use and client work.
- Web embedding and the chosen hosting method.
- Self-hosting, CDN delivery, and redistribution of font files.
- Embedding inside iOS/Android/desktop applications or distributing in application packages.
- Server-side rendering, image generation, PDFs, video, or other output generation.
- User-generated content or a product that lets customers select/use the font.
- Subsetting, modification, variable-font processing, or conversion.
- The intended number of domains, page views, seats, or devices where applicable.

Keep a copy or stable URL of the exact license and the date it was checked. If the terms are unclear, use a font with a clearly compatible license or obtain permission from the foundry. Do not redistribute font binaries merely because they are downloadable.

**Important examples of differing models:** Google Fonts publishes families under their individual open-source licenses; verify the license file for the selected family. Fontshare's catalog can contain different license arrangements, so inspect the individual family license. Adobe Fonts web use is tied to its hosted embed service; its documentation says web font files cannot simply be self-hosted and its web subscription terms do not grant direct embedding in desktop/mobile applications. These are examples, not substitutes for checking the current terms for the exact project.

## 7. Useful discovery and learning sources

| Source | Best use | Limits and cautions |
|---|---|---|
| [Typewolf](https://www.typewolf.com/) and [Typography Resources](https://www.typewolf.com/resources) | See fonts in real websites; study pairing, type classifications, and web typography resources | Inspiration and recommendations are not substitutes for testing your real content or checking licenses |
| [Fonts In Use](https://fontsinuse.com/) | Research how typefaces work in real editorial, identity, packaging, and digital contexts | Treat examples as case studies; not every treatment transfers to UI |
| [Google Fonts](https://fonts.google.com/) | Discover open-source families, scripts, axis information, and source files | Check each family’s license, language coverage, glyph set, and actual rendering |
| [Fontshare](https://www.fontshare.com/) | Discover contemporary families and inspect their specimens | Do not assume every family has identical terms; read the license attached to each family |
| [Adobe Fonts](https://fonts.adobe.com/) and [web font licensing](https://helpx.adobe.com/fonts/web/font-licensing/webfont-licensing.html) | Professional foundry catalog and hosted web-font workflow | Subscription, hosting, client, application embedding, and self-hosting rules differ; follow Adobe's current terms |
| [TypeTogether](https://www.type-together.com/) | Study professionally designed text families, language support, and foundry documentation | Commercial licensing; verify the exact desktop, web, app, and publishing license |
| [I Love Typography](https://ilovetypography.com/) | Typography history, terminology, interviews, and learning | Educational source; translate historical/print principles into screen constraints carefully |
| [OpenArabic](https://openarabic.org/) | Discover Arabic typefaces and inspect Arabic-script-oriented examples | Independent discovery resource; confirm license and coverage from the original foundry or repository |
| [Google — Readex Pro](https://blog.google/intl/ar-mena/company-news/outreach-initiatives/readex-arabic-accessibility/) | Understand a modern Arabic/Latin family developed with readability in mind | One family is not a universal solution; test the actual UI and scripts |
| [Professional Web Typography](https://prowebtype.com/) | Learn web-specific typographic concepts and implementation | Older technical details may need current browser verification |

## 8. A repeatable specimen matrix

Create a specimen page or storybook story containing the same content in each candidate family:

| Specimen | What it reveals |
|---|---|
| 48–64px hero and 24–32px heading | Display voice, wrapping, proportions |
| 16px paragraph, 3–5 lines | Reading rhythm, x-height, punctuation, measure |
| 13–14px metadata and helper text | Small-size clarity; do not use small text for essential information by default |
| Button, tab, navigation item | Short label fit, weight, alignment, localization resilience |
| Error message and long validation copy | Dense text, wrapping, tone, line height |
| Table with IDs, prices, dates, percentages | Numeral design, tabular alignment, punctuation |
| Arabic/Latin mixed paragraph | Script coverage, bidi behavior, baseline and fallback consistency |
| Very long localized label | Truncation policy, min-width behavior, responsive resilience |

Review at 100%, browser zoom 200%, narrow mobile width, and with the intended text-scaling behavior. Capture the specimen with fonts loaded and with the fallback active.

## 9. Typography release checklist

- [ ] Every required language/script renders with no tofu, broken shaping, or missing marks.
- [ ] Body copy is comfortable in the real layout and does not depend on excessive font weight or contrast tricks.
- [ ] Headings wrap naturally; no hand-inserted line break is broken at other widths.
- [ ] Labels, buttons, and form errors survive long localized text.
- [ ] Numerals, symbols, punctuation, code, and currencies are legible and aligned.
- [ ] Font loading does not cause unacceptable layout shift or blank text.
- [ ] Fallback stack is tested, not merely declared.
- [ ] Text resizing and zoom do not clip, overlap, or hide content.
- [ ] All font files and services have documented licenses matching the actual product use.
- [ ] Only necessary fonts, axes, weights, and subsets are shipped.
- [ ] The type roles and decisions are documented in the design system.
