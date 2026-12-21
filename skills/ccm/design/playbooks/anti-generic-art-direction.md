# Anti-Generic Art Direction

Load this when a surface needs its own look (new product, redesign, landing page, brand-led UI) or when a render "looks like AI made it". It feeds `art-direction-and-prototyping.md` §3 with raw material and checks. Routing lives in `../DESIGN.md`.

Why this exists: models drift to the most common answer. Anthropic calls it distributional convergence: without direction, output lands on Inter/Roboto/Space Grotesk, purple gradients on white, flat backgrounds, minimal motion and cookie-cutter layouts. Tailwind's creator Adam Wathan publicly apologised (7 Aug 2025) for having made every Tailwind UI button `bg-indigo-500`, a default that then spread through generated UI. A banned-list alone makes a new cliché, so this playbook supplies a **method** (§1), the **systems** it drives (§2–§6) and a **tell check** (§4) you run on every render.

## 1. The direction engine (run once per product, ~10 minutes of thinking, then decide)

**1.1 Borrow from outside web design.** Pick 2–3 source fields the audience actually lives near. Extract structure, never costume.

| Source field | What to extract (structure) | Fits |
|---|---|---|
| Cartography, survey maps | layered density, legends as UI, insets, contour-like ramps, scale bars | logistics, data, travel, real estate |
| Newspaper / magazine make-up | multi-column measure, kickers, hairline rules, jump lines, pull quotes | content, news, docs, marketing |
| Lab notebooks, instrument panels | gridded paper, annotations, units always shown, calibration marks | science, health, fintech, devtools |
| Transit and wayfinding signage | one face at few sizes, colour = line identity, arrows with meaning | navigation-heavy apps, onboarding |
| Pharmacy / product labels, receipts | dense fact hierarchy, tabular numerals, perforation, regulatory order | commerce, checkout, billing |
| Musical scores, broadcast timing sheets | a time axis, staves = parallel tracks, measures = rhythm | scheduling, media, timelines |
| Herbarium plates, field guides | specimen + caption + index number, generous margins | catalogues, collections, education |
| Industrial safety marking | high-contrast fields, hazard semantics, stencil type | ops, monitoring, incident tools |
| Islamic geometry, square Kufic, manuscript margins | modular grids, tessellation, marginalia and commentary | Arabic-first products with a real cultural link |
| Swiss posters, Gerstner's "programmes" | grids as rules that generate many layouts | systems that must scale |

Do not use a field because it is fashionable or merely literal (a coffee app does not need coffee beans). Use the cultural fields only where the product and audience give it authenticity.

**1.2 Name the concept.** Formula: `<source material> + <product mechanism>`, two to four words, specific enough to settle arguments. Examples: invoice tool → "carbon-copy ledger" (rows, stamps, duplicate tint, no cards); Arabic reading app → "annotated manuscript" (wide inline-start margin for glosses, Naskh body, red-ink accent); on-call dashboard → "signal box" (track diagram, lever-state toggles, amber/green only for state). The name goes at the top of the direction contract (`art-direction-and-prototyping.md` §3.5).

**1.3 Morphological box (after Karl Gerstner's *Designing Programmes*).** Gerstner treated design as choosing one component per parameter from a table of options. Fill the box, circle one cell per row, and **never pick the "generated default" column without writing why**.

| Parameter | Generated default (avoid by default) | Options |
|---|---|---|
| Grid | centred 12-col, hero + 3 cards | asymmetric 5/7, Gerstner unit grid, marginalia, ledger rows, canvas-first, time axis |
| Type voice | one neutral sans everywhere | serif display + grotesque UI, mono numerals, condensed headings, variable-axis drama, Arabic Naskh/Kufi lead |
| Colour logic | indigo→violet gradient on white | one ink + one accent, material palette sampled from the source, monochrome + signal colour, duotone photography |
| Surface | rounded cards with soft shadow, glass | hairline rules, paper tints, inset wells, hard 0–2 px corners, one floating layer only |
| Density | airy marketing spacing for everything | ledger-dense, editorial measure, instrument-dense with large primary readout |
| Imagery | stock 3D blobs, abstract gradients | real product states, documentary photo, diagrams, specimen crops, typographic only |
| Motion | fade-up on every section | state-only, physical springs, editorial page turns, one authored moment |
| Signature | none | one mechanism-derived move (§3.4 of the art-direction playbook) |

**1.4 Constraint set.** Write 3–5 hard rules that make the chosen cells enforceable. Good constraints remove a default: "no card containers; group with rules and spacing", "accent covers under 5 % of pixels", "all numbers tabular and right-aligned", "corners are 0 or 2 px", "motion only on state change, never on scroll". Put them in the contract and check renders against them.

## 2. Typography pairing logic

- **Roles first:** one workhorse (UI, body) and at most one voice (display or data). A third face needs a job no other face can do.
- **Contrast on one axis, agreement on another.** Differ in structure (serif vs grotesque, humanist vs geometric, proportional vs mono) while agreeing in proportion (x-height, width) or era. Two faces that differ in everything look accidental; two that differ in nothing look like a mistake.
- **Push hierarchy with scale and weight, not colour:** display can be 3× body or more with a weight jump (e.g. 300 vs 800). Keep body 16 px+ on web, measure about 60–75 Latin characters.
- **Variable axes are expressive material.** `wght`, `wdth`, `opsz`, `slnt` and custom axes can carry the concept: Readex Pro's `HEXP` (0–100) widens letterforms for readability; Handjet's `ELSH`/`ELGR` change its pixel elements; Noto Sans Arabic has `wdth` 62.5–100. Animate an axis only for a state change, and subset or limit ranges for weight.
- **Arabic + Latin pairs.** Match the Latin x-height to the Arabic loop height, give both scripts similar ascender/descender room, match stem weight and overall width (Khatt Foundation guidance on dual-script proportions). Prefer families drawn as dual-script (both scripts designed together) over two unrelated families. Then tune with `size-adjust` / `font-size-adjust` per script and read a real mixed paragraph. Verified Google Fonts families, licences and axes are in `rtl-and-multilingual-engineering.md` §7.3.
- **Defaults to justify, not ban:** Inter, Roboto, Arial, Open Sans, Lato, Poppins, Montserrat, Space Grotesk, DM Sans, Geist and bare `system-ui` are the faces generated UI reaches for. System UI is right for many dense tools; write the reason in the contract.

## 3. Colour systems built in OKLCH

OKLCH lightness is perceptual, so changing hue keeps contrast predictable, palettes can be generated by formula, and P3 colours are expressible (Evil Martians, "OKLCH in CSS"). Method:

1. **Sample the world.** Take ground, ink and one accent from the source field (paper, signage enamel, ledger ink), not from a trend palette.
2. **Ramp by formula.** Fix hue; step `L` evenly (e.g. 0.98 → 0.18); let chroma rise to mid-ramp and fall at the ends, because maximum chroma depends on hue and lightness (P3 peaks near 0.36, sRGB near 0.32, both only at a few hues; at L 0.45 a green-teal h 165 already clips above 0.094 in sRGB). Compute the gamut edge per step instead of guessing (`oklch.com`, or Color.js `inGamut('srgb')`).
3. **Roles, then modes.** Map ramp steps to semantic tokens; build dark mode as its own mapping (lower chroma on large surfaces, no pure black under text).
4. **Budget the accent.** One dominant field plus a sharp accent reads stronger than an evenly spread palette.
5. **States by relative colour**, so one rule serves every variant.

```css
:root {
  --ink-h: 75;                                   /* sampled: iron-gall ink */
  --ground: oklch(0.97 0.012 var(--ink-h));
  --ink: oklch(0.24 0.02 var(--ink-h));
  --accent: oklch(0.55 0.16 32);                 /* rubric red: 4.8:1 on --ground */
  --accent-hover: oklch(from var(--accent) calc(l - 0.06) c h);
  --surface: light-dark(var(--ground), oklch(0.2 0.015 var(--ink-h)));
  --rule: color-mix(in oklab, var(--ink) 18%, transparent);
}
@media (color-gamut: p3) { :root { --accent: oklch(0.55 0.225 32); } } /* sRGB edge here is C 0.208, P3 0.233 */
```

Relative colour (`oklch(from …)`) has been Baseline since Sept 2024. Browsers clip out-of-gamut colours instead of mapping them (hue can shift), so keep the base value inside sRGB and raise chroma only in the P3 query; a "P3 boost" below the sRGB edge for that L and hue changes nothing. `contrast-color()` (Baseline Apr 2026) picks a readable foreground but is a convenience, not a conformance proof: check every pair against WCAG 2.2 (`accessibility-engineering.md` §11.1).

## 4. Tells of generic AI UI (scan every render)

`ud-check.mjs` reports T1–T6 as INFO "Generic-UI tell" prompts (pass `--no-tells` to skip). A tell is a question, not a defect: keep it if the contract justifies it.

| # | Tell | Why it reads generic | Do instead |
|---|---|---|---|
| T1 | Indigo/violet/purple gradients, gradient-clipped headline text | the single most repeated generated palette | colour sampled from the world (§3); emphasis through scale, weight, a real image |
| T2 | Glassmorphism on many panels, glow borders | blur as default material, hurts contrast and GPU cost | one floating layer at most; solid surfaces, rules, paper tints |
| T3 | One default sans for everything | no voice; identical to thousands of pages | a pairing with roles (§2), or a written reason for system UI |
| T4 | Uniform rounded cards, the 3-up feature row, one radius everywhere | the layout of a template, not of content | structure by content type: ledger rows, specimen plates, a lead item plus a list; corners decided by the material |
| T5 | Centred everything; centred hero + two buttons + screenshot | no alignment axis, weak reading path | hang content on a start edge; asymmetric grid; product working in the first viewport |
| T6 | Emoji as icons | inconsistent metrics and meaning across platforms | one icon family with consistent stroke, or text labels |
| T7 | Lorem-like or slogan copy ("seamless", "unlock", "supercharge") | says nothing specific; `ud-check` already flags these words | real nouns, numbers, constraints and outcomes from the product |
| T8 | Same fade-up on every section, endless hover-lift | motion as decoration, a tax on attention | §6 personality; motion only where state or space changes |
| T9 | Invented logos, testimonials, metrics, "trusted by" strips | fabricated proof destroys trust | real evidence or a demonstration of the mechanism |
| T10 | Dark mode = neon on black | inverted, harsh, low-legibility | its own mapping: dim grounds, lower chroma, tested contrast |

## 5. Layout grids beyond "centred hero + three cards"

- **Asymmetric 5/7 or 2/3/7:** content on a start edge, a narrow rail for metadata or navigation.
- **Gerstner unit grid:** Gerstner's *Capital* grid used a 10 pt unit and a 58-unit width so that 1–6 columns all divide evenly. On the web: `grid-template-columns: repeat(58, minmax(0, 1fr))` with spans of 58, 28+2+28, 18+2+18+2+18 and so on; components choose a column count inside one system.
- **Marginalia:** reading column plus a wide inline-start margin for notes, citations, figures (sidenotes on wide screens, inline on narrow).
- **Ledger / index:** rows with aligned columns instead of cards; the strongest choice for lists of comparable things.
- **Canvas-first / tool-first:** the product works in the first viewport (map, editor, calculator); marketing copy follows.
- **Time axis:** a horizontal or vertical score for schedules, histories, pipelines.
- **Bento only with rank:** unequal tiles only when items truly differ in importance.

Build with named `grid-template-areas`, `subgrid` so nested content shares the parent tracks (Baseline since 2023), and container queries so a component changes layout by the space it gets. Re-check every composition at 390 px: asymmetric grids must collapse to a deliberate order, not a stack of leftovers.

## 6. Motion personality

Choose one personality and encode it as tokens; never mix two.

| Personality | Feel | Tokens (starting points) | Moves |
|---|---|---|---|
| Precise / instrument | snaps, no overshoot | 90–160 ms, `cubic-bezier(.2,0,0,1)` | state changes, readouts, focus |
| Physical / spring | carries velocity, settles | spring bounce 0–0.15, 250–450 ms | sheets, drag, reorder |
| Editorial / calm | slow, quiet, page-like | 220–400 ms ease-out, opacity + small translate | page and view changes |
| Playful | visible bounce, one hero moment | bounce up to ~0.3, used rarely | success, empty states |

Apple's spring guidance (WWDC23 "Animate with springs"): bounce 0 is the versatile default, about 0.15 feels slightly bouncy, about 0.3 is clearly bouncy, above about 0.4 looks exaggerated for UI. On the web, approximate a spring with `linear()` stops and declare a cubic-bezier first as fallback; avoid bounce on `opacity` (overshoot flickers); animate `transform`/`opacity`; under `prefers-reduced-motion: reduce` replace movement with an instant or opacity-only change. Details and View Transitions: `interaction-contracts-and-motion.md` §8.

## 7. Gates before you call it done

1. **Category-blind test:** show the screenshot without logo or copy; could someone name the category's usual template? If yes, revisit §1.3.
2. **Tell scan:** `ud-check` output has no unexplained T1–T6; T7–T10 checked by eye.
3. **Constraint audit:** every constraint from §1.4 holds at 1440, 768 and 390 px, light and dark.
4. **Accessibility unchanged:** distinctiveness never lowers WCAG 2.2 AA contrast, focus visibility, target size or reduced-motion support.

## Sources (opened Dec 2026)
- Anthropic, "Improving frontend design through Skills": https://claude.com/blog/improving-frontend-design-through-skills
- Report of Adam Wathan's `bg-indigo-500` apology (Aug 2025): https://news.aibase.com/news/20365
- Karl Gerstner, *Designing Programmes* (morphological box, *Capital* grid): https://openlab.citytech.cuny.edu/langecomd3504fa2019/files/2018/10/Gerstner_DesigningProgrammes.pdf
- Khatt Foundation, letter proportions in dual-script fonts: https://www.khtt.net/en/page/1562/letter-proportions-in-dual-script-fonts.
- Evil Martians, "OKLCH in CSS": https://evilmartians.com/chronicles/oklch-in-css-why-quit-rgb-hsl
- WWDC23 "Animate with springs" notes: https://wwdcnotes.com/notes/wwdc23/10158
- Chrome, physics-based easing with `linear()`: https://developer.chrome.com/docs/modern-web-guidance/guides/ui-behaviors/physics-based-easing
- Baseline status pages (web-features explorer): https://web-platform-dx.github.io/web-features-explorer/
