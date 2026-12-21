# Ultimate Design — Reference Library

A curated index for choosing the right source for the right design question. This is not a list of visual templates. Standards and platform systems guide behavior and constraints; galleries guide visual exploration; research organizations guide usability reasoning.

**Reviewed:** 2026-12-21 (Apple WWDC26 session 250, NN/g methods overview, Linear refresh, Vercel guidelines, Recent, cAnon and Tufte pages re-opened). Re-check changing platform, API, browser, and standard guidance when a project depends on it. Use `ADAPTIVE_DESIGN_STRATEGY.md` to select the right kind of reference and calibrate the degree of novelty to task risk.

## 1. Usability, user needs, and content

| Source | Best used for | What to extract | What not to infer |
|---|---|---|---|
| [Apple — Design Principles (WWDC26)](https://developer.apple.com/videos/play/wwdc2026/250/) | Balancing purpose, agency, responsibility, familiarity, flexibility, simplicity, craft, and delight | Treat principles as a trade-off framework; simplicity is not minimalism | These are platform design principles, not a universal visual style |
| [Nielsen Norman Group — Qualitative User-Research Methods (20 Nov 2026)](https://www.nngroup.com/articles/qual-research-methods/) | Choosing interviews, contextual inquiry, usability tests, and diary studies | Match the method to the question; distinguish observed behavior from stated preference | Qualitative findings explain how/why in context; they do not estimate population prevalence by themselves |
| [Nielsen Norman Group — 10 Usability Heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) | Reviewing feedback, control, consistency, error prevention, recognition, and help | Practical review questions for interaction and usability | Heuristics are not a complete usability test or a product-specific design system |
| [GOV.UK — Making Prototypes](https://www.gov.uk/service-manual/design/making-prototypes) | Choosing prototype fidelity and testing alternatives before production commitment | Build the smallest prototype that can answer the current design question | Prototype guidance is not a requirement to use the GOV.UK visual language |
| [GOV.UK — Government Design Principles](https://www.gov.uk/guidance/government-design-principles) | User needs, simplicity, evidence, iteration, inclusion, service thinking, and sustainability | Start with user needs; design with data; do the hard work to make it simple; be consistent without being uniform | Public-service content tone and visual identity do not automatically suit a commercial product |
| [GOV.UK — Content Design](https://guidance.publishing.service.gov.uk/writing-to-gov-uk-standards/plan-manage-content/understand-content-design/) | Task-focused content structure and plain language | Design content around what users need to know or do | Government style rules are not universally transferable |
| [GOV.UK Design System](https://design-system.service.gov.uk/) | Robust production patterns for forms, validation, errors, navigation, and content | Clear component guidance and documented behavior | Its visual style is intentionally specific to GOV.UK; borrow behavior, not branding |

## 1A. Professional design traditions and critique lenses

| Designer / reference | Best used for | Principle to adapt | Caution |
|---|---|---|---|
| [Dieter Rams — Vitsœ](https://www.vitsoe.com/gb/about/good-design) | Product clarity, honesty, restraint, durable craft | Make usefulness and product truth legible; remove details that obstruct the task | Minimalism is not a universal aesthetic and should not remove useful context |
| [Josef Müller-Brockmann — Grid Systems in Graphic Design](https://www.canonreferences.com/alandala/grid-systems-in-graphic-design) | Editorial structure, alignment, visual rhythm | Derive a grid from the content and use it to organize relationships | A grid is a tool, not a constraint against justified variation |
| [Edward Tufte — The Visual Display of Quantitative Information](https://www.edwardtufte.com/book/the-visual-display-of-quantitative-information/) | Analytical charts and data-heavy communication | Preserve data context, reduce redundant decoration, and label precisely | Data-ink reduction is not a universal rule for every explanatory graphic or brand surface |
| [Don Norman — design writing and books](https://jnd.org/books/) | Signifiers, mapping, feedback, constraints, and mental models | Make actions discoverable and outcomes predictable | A conceptual lens still needs testing with real users |

## 2. Accessibility and interaction standards

| Source | Best used for | What to extract | Important limit |
|---|---|---|---|
| [WCAG 2.2](https://www.w3.org/TR/WCAG22/) | Normative web accessibility requirements | Success criteria, levels, definitions, and exceptions | Applicable criteria depend on the content and conformance scope; use the normative text |
| [W3C WAI — Understanding WCAG 2.2](https://www.w3.org/WAI/WCAG22/Understanding/) | Understanding intent, rationale, examples, and failure modes | How criteria apply in realistic interfaces | Understanding documents explain the standard; they are not substitutes for the normative text |
| [axe-core Developer Guide](https://github.com/dequelabs/axe-core/blob/develop/doc/developer-guide.md) | Integrating automated accessibility rules into development and test workflows | Use automated rule results as a defect-discovery aid and review incomplete cases | axe-core detects a subset of accessibility issues; it is not a conformance certificate |
| [WAI-ARIA Authoring Practices Guide](https://www.w3.org/WAI/ARIA/apg/) | Keyboard and assistive-technology behavior for custom widgets | Dialog, menu, tabs, combobox, grid, tree, and other interaction patterns | APG examples are design/implementation guidance; test the actual component and assistive technologies |
| [W3C WAI — Dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) | Modal focus placement, containment, Escape, and return focus | Expected keyboard/focus behavior | A dialog is not automatically accessible because it has `role="dialog"` |
| [W3C WAI — Combobox pattern](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/) | Autocomplete and suggestion behavior | Focus model, selection, and keyboard handling | Native `<select>` or `<input>` may be better than a custom combobox |
| [W3C — Target Size Minimum (2.5.8)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum) | Minimum pointer-target requirements for WCAG 2.2 AA | 24 × 24 CSS px baseline and defined exceptions | 24px is not a universal comfort target; larger controls are often preferable |
| [W3C — Focus Not Obscured (2.4.11)](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum) | Sticky bars, dialogs, focus visibility in view | Ensure author-created content does not fully obscure focused controls | This criterion has a defined minimum threshold; stronger focus visibility is beneficial |

## 3. Platform and production design systems

| Source | Best used for | What to extract | What not to copy |
|---|---|---|---|
| [Apple Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/) | Apple platform conventions, navigation, layout, type, accessibility, motion, controls | Familiar interaction patterns and platform-specific behavior | Apple visual styling without a reason; use platform guidance only on relevant platforms |
| [Apple HIG — Design Principles](https://developer.apple.com/design/human-interface-guidelines/design-principles/) | Simplicity, familiarity, flexibility, craft, delight | How to balance recognizability and polish | “Delight” as decoration disconnected from user value |
| [Apple HIG — Typography](https://developer.apple.com/design/human-interface-guidelines/typography) | Legibility, Dynamic Type, font choice, hierarchy | Text scaling and platform-aware typography | Apple point sizes cannot be copied directly into web CSS |
| [Apple HIG — Layout](https://developer.apple.com/design/human-interface-guidelines/layout) | Visual hierarchy, grouping, progressive disclosure, adaptive layout | Content order, alignment, context, and adaptable structures | Apple-specific components on non-Apple platforms without an adaptation |
| [Material Design](https://m3.material.io/) | Android and cross-platform component behavior, adaptive layout, color, motion, accessibility | Semantic component patterns and platform adaptation | Material's default look as a universal brand system |
| [Microsoft Fluent 2 — Accessibility](https://fluent2.microsoft.design/accessibility) | Inclusive design, focus, responsive structure, contrast, language | Concrete accessibility checkpoints | A statement that a component library is accessible does not validate the product using it |
| [Linear — A calmer interface for a product in motion (12 Mar 2026)](https://linear.app/now/behind-the-latest-design-refresh) | De-noising a dense product interface and evolving shared components incrementally | Preserve useful density while lowering emphasis on navigation chrome and redundant separators | Linear describes its own rationale; the article is not independent usability evidence |
| [Vercel — Web Interface Guidelines](https://vercel.com/design/guidelines) | Operational checks for keyboard, focus, state feedback, no-dead-end screens, and responsive behavior | Review the whole interaction lifecycle, not just its default screenshot | Living framework-agnostic/React/Next.js recommendations; not a normative standard |
| [Playwright — Best Practices](https://playwright.dev/docs/best-practices) | Reliable browser tests and user-visible locators | Prefer role/name and other user-facing locators; isolate tests | A passing test covers only its assertions and environment |
| [Radix Primitives](https://www.radix-ui.com/primitives) | Unstyled accessible React primitives and state/focus behavior | Keyboard support, focus management, RTL support, composability | Treating a primitive as a full finished design system |
| [Shopify Polaris](https://shopify.dev/docs/api/polaris) | Commerce/admin interface patterns and content guidance | Production-grade workflows and conventions | Its merchant-specific terminology and visual language outside its context |

## 4. Visual inspiration and live-work galleries

Use these to find visual possibilities, not to infer that an interface is usable or accessible. Browse with a precise question (hero structure, navigation, art direction, data density, mobile composition, motion) rather than “show me beautiful websites”.

| Source | Strongest use | Suggested way to inspect |
|---|---|---|
| [Awwwards](https://www.awwwards.com/) | Highly art-directed websites, experimental composition, interactions, animation | Study the full experience and identify what is content-led versus pure spectacle |
| [The FWA](https://thefwa.com/) | Experimental digital craft and interactive storytelling | Inspect how the concept, interaction, and content work together |
| [Recent](https://recent.design/) | Curated digital work across web, interface, identity, typography, and motion; it states that it takes the place of Godly | Use as a cross-medium discovery feed; filter by the exact design question |
| [Recent — About](https://recent.design/info) | Understanding the scope and editorial intent of Recent | Verify current scope rather than relying on old “Godly” references |
| [SiteInspire](https://www.siteinspire.com/websites) | Curated whole websites, typographic and layout approaches, categories and styles | Compare whole-page rhythm and structural differences |
| [Land-book](https://land-book.com/) | Landing pages, brand sites, ecommerce and section-level visual examples | Compare hero, content sequence, proof, pricing, and footer as one system |
| [One Page Love](https://onepagelove.com/) | Single-page sites, landing-page sections, and focused examples | Study an individual section's role in the narrative, not just its appearance |
| [Mobbin](https://mobbin.com/) | Real product screens, app patterns, website screens, and user flows | Follow the full user journey; note states and edge cases, not only the best-looking screen |

## 5. Typography and type research

| Source | Best used for | What to extract | Caution |
|---|---|---|---|
| [Typewolf](https://www.typewolf.com/) and [Typography Resources](https://www.typewolf.com/resources) | Typography used in real websites, font pairing, web typography learning | Real-world specimens, classifications, and type research leads | Verify the current font files, language coverage, and license independently |
| [Fonts In Use](https://fontsinuse.com/) | Typography in editorial, identity, packaging, and digital work | Contextual examples of type in actual communication | A print or identity specimen does not prove small-screen UI performance |
| [Google Fonts](https://fonts.google.com/) | Discovering and testing families across scripts | Family metadata, supported styles, variable axes, and source license files | Check each family’s license and glyph coverage; do not assume all families are identical |
| [Fontshare](https://www.fontshare.com/) | Contemporary font discovery and specimen comparison | Family personality, styles, and available weights | Read the individual family license; catalog licensing is not necessarily uniform |
| [Adobe Fonts licensing](https://helpx.adobe.com/fonts/web/font-licensing/webfont-licensing.html) | Understanding a hosted commercial web-font service | Hosting, embedding, client, and app-use limits | Follow the current subscription terms; hosted web rights do not imply local font-file redistribution |
| [TypeTogether](https://www.type-together.com/) | Professional type-family design and multilingual typography | Foundry documentation, family structure, language design | Confirm the exact license needed for web, app, and redistribution |
| [I Love Typography](https://ilovetypography.com/) | Typography history and foundational knowledge | Terminology, historical context, type criticism | Translate print principles into responsive screen constraints carefully |
| [OpenArabic](https://openarabic.org/) | Discovering Arabic-script typefaces | Arabic-specific type samples and discovery leads | Verify the font and license at the original foundry or repository |
| [Google — Readex Pro](https://blog.google/intl/ar-mena/company-news/outreach-initiatives/readex-arabic-accessibility/) | Arabic/Latin type design and readability context | A real multilingual family to include in test specimens | Test the exact weights, text, and product UI rather than assuming a universal best choice |

See `TYPE_RESOURCES.md` for font evaluation, Arabic/Latin specimen strings, loading, licensing, and release checklists.

## 6. Frontend, rendering, and performance references

| Source | Best used for | What to extract |
|---|---|---|
| [web-features (npm registry)](https://registry.npmjs.org/web-features/) and its [explorer](https://web-platform-dx.github.io/web-features-explorer/) | The Baseline status behind every "Baseline since" date in this skill (3.51.0, Dec 2026) | `features[id].status.baseline` (`high`/`low`/`false`), `baseline_low_date`, per-browser `support` |
| [MDN — CSS Logical Properties](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Logical_properties_and_values) | Internationalized and writing-mode-aware layout | Flow-relative spacing, borders, and positioning |
| [MDN — Container Queries](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Containment/Container_queries) | Components that adapt to their own available width | Container-based responsive behavior and fallbacks |
| [MDN — prefers-reduced-motion](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/%40media/prefers-reduced-motion) | Motion preference support | Reduce or replace non-essential animation and avoid hidden content |
| [MDN — View Transition API](https://developer.mozilla.org/en-US/docs/Web/API/View_Transition_API) | Page and state transitions | Progressive enhancement, DOM transition lifecycle, browser support |
| [Design Tokens Community Group — Format 2025.10](https://www.designtokens.org/tr/2025.10/format/) | Cross-tool token exchange and stable token syntax | Use an explicit format version and validate with the target toolchain | The community-group format is not a W3C Recommendation or W3C Standards Track specification |
| [web.dev — Core Web Vitals thresholds](https://web.dev/articles/defining-core-web-vitals-thresholds) | LCP, INP, and CLS targets and measurement philosophy | Field metric thresholds and the distinction between lab and field performance |
| [web.dev — Font best practices](https://web.dev/articles/font-best-practices) | Font loading and layout-shift trade-offs | `font-display` strategy and early delivery considerations |

## 7. Current case-study notes

See `REFERENCE_CASE_STUDIES.md` for a structured analysis of Linear's 2026 interface refresh, Vercel's interface guidelines, Apple's WWDC26 design principles, and GOV.UK's prototyping guidance. These examples include the source-stated rationale, transferable mechanism, adaptation ideas, and evidence limits.

## 8. How to use the library

1. Start with the product and audience question, not a preferred gallery.
2. Select at least one source for visual exploration and one for interaction/behavior.
3. Inspect a small number of relevant examples deeply.
4. Record the pattern, why it works, what does not transfer, and your adaptation.
5. Re-check every borrowed interaction against accessibility and platform guidance.
6. Keep source URLs and inspection date in the project research notes.
7. Do not copy a site's exact layout, graphics, copy, code, or branded treatment. Extract general principles and create a product-specific system.

## 9. Research currency notes

- Standards and platform guidance can change. Re-open the official source when a project has compliance or platform release dependencies.
- WCAG 2.2 is the baseline referenced by this skill; verify whether a jurisdiction, contract, or product requirement specifies additional obligations.
- Apple's HIG is a living resource; re-check the relevant platform page rather than relying on cached guidance.
- Recent's own info page explains that it expanded beyond websites and took the place of Godly; older tutorials may still refer to `godly.website`.
