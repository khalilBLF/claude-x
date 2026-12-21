# Design-System Engineering

Load this playbook only when its scope is relevant; routing lives in `../DESIGN.md`. The repository and installed framework versions are the authority. Section numbers are shared across playbooks. Implementation depth lives in the domains: Baseline table, cascade layers, `@scope`, anchor positioning and Tailwind v4 in `../../knowledge/domains/css-design-systems/MODULE.md` (`modern-css-baseline-2026.md`); DTCG files and Style Dictionary/Terrazzo builds in its `tokens-dtcg-pipeline.md`. This file decides what the system contains and why.

Baseline policy (web-features 3.51.0, Dec 2026): **widely available** = use freely; **newly available** = use with a fallback that keeps the task working; **not Baseline** = `@supports` enhancement only.

## 5. Design-system architecture

### 5.1 Tokens: primitive → semantic → component

1. **Primitive**: raw scales (OKLCH ramps, spacing, type sizes, radii, durations). Never referenced by components.
2. **Semantic**: intent (`color.text.secondary`, `color.surface.raised`, `color.border.control`, `color.feedback.danger.fg`, `focus.ring`, `motion.enter`). Components use only these.
3. **Component**: only for a stable public override (`button.primary.bg`, `table.row.height`); not for one-off styles.

Decision test: if changing a primitive would surprise a component author, the component used the wrong tier. Themes, brands and density modes are re-mappings of the semantic tier, never component overrides.

### 5.2 Colour system

Build in OKLCH (method in `anti-generic-art-direction.md` §3: sample the world, ramp by formula, budget the accent). Use relative colour for states (`oklch(from var(--accent) calc(l - .06) c h)`, Baseline Sept 2024), `color-mix(in oklab, …)` for tints and hairlines, and `light-dark()` with `color-scheme` for paired themes (widely available since Nov 2026). Keep base values in sRGB; raise chroma only under `@media (color-gamut: p3)`.

Roles to define, each as a pair with its measured ratio: canvas, raised, inset, text primary/secondary/disabled, control border (≥ 3:1, SC 1.4.11), accent and on-accent text, focus ring (≥ 3:1 on every ground), selection, and success/warning/danger/info each as background + foreground + icon (never hue alone). Data colours: sequential ramps vary in `L`, diverging ramps meet at a meaningful midpoint, categorical sets ≤ 8 hues separated in both hue and lightness so they survive colour-vision deficiency and greyscale print (charts: `../../knowledge/domains/data-visualization/MODULE.md`).

- Dark mode is its own mapping: lower chroma on large surfaces, ground around L 0.17–0.22 instead of pure black, elevation by lighter surfaces rather than shadows, status colours re-measured (light-mode reds usually fall below 4.5:1 on dark grounds).
- Glass, glow and gradient washes are tells T1–T2: allowed only when the direction contract names the reason and contrast is measured on the worst pixel behind the text.

### 5.3 Typography system

One family is usually enough for product UI; a second needs a distinct role (display voice, data, code); a third is exceptional. Pairing logic and Arabic/Latin pairing: `anti-generic-art-direction.md` §2; verified Arabic families: `rtl-and-multilingual-engineering.md` §7.3.

Define roles (display, title, section, body, supporting, label, metadata, code, numeric), each with family, size, weight, line height, tracking and max measure. Rules with numbers:

- Body 16 px+ on the web (Arabic often needs ~10–15 % more size and 1.6–1.9 line height); measure 60–75 Latin characters (`max-inline-size: 65ch`); never body weights under 400 on low-contrast text.
- Fluid type: `clamp(min, rem + vw|cqi, max)` with a `rem` term, so browser text zoom still scales it (pure `vw` sizes fail SC 1.4.4); cap display sizes so 200 % zoom does not push the primary action off a 320 px screen.
- `font-variant-numeric: tabular-nums` for prices, tables, timers; `lining-nums` in data, old-style only in editorial prose.
- `text-wrap: balance` on headings (widely available Nov 2026); `text-wrap: pretty` on paragraphs is safe to ship but not Baseline (no Firefox). No manual `<br>` in headings.
- Variable fonts: declare `font-weight: 100 900` in `@font-face`, `font-optical-sizing: auto` where the family has `opsz`, register custom axes as tokens; animate an axis only on a state change.
- Font fallback without layout shift: a fallback `@font-face` with `size-adjust` (Baseline Sept 2023) plus `ascent-override`/`descent-override`/`line-gap-override` (Baseline only since 14 Dec 2026, Safari 27.3; older Safari ignores them, so test its fallback render), and `font-size-adjust` (Baseline Jul 2024) to equalise x-height across families and scripts.
- Licences: confirm the exact family and version licence for the deployment model (`references/TYPE_RESOURCES.md`); "free" is not a licence.

### 5.4 Layout, grid and spacing

- Choose the grid from the catalogue in `anti-generic-art-direction.md` §5 (asymmetric, unit grid, marginalia, ledger, tool-first, time axis); a centred 12-column column plus card grid is the generated default and needs a written reason.
- Spacing scale of 8–10 steps on a 4 px base; optical adjustments are allowed and documented, not silently hard-coded.
- `subgrid` (widely available Mar 2026) so card rows and form rows share parent tracks; named `grid-template-areas` for asymmetric compositions; `minmax(0, 1fr)` and `min-width: 0` on flex/grid children that hold long words, URLs or Arabic strings.
- Components respond to their container, not the viewport: `container-type: inline-size` + `@container` and `cqi` units (widely available); container style queries (`@container style(--density: compact)`, Baseline May 2026) let a parent switch a child's variant without classes.
- `@layer reset, tokens, base, components, utilities` for predictable overrides; `@scope (.card) to (.card-content)` (Baseline Mar 2026) for donut-scoped component styles; `field-sizing: content` (Baseline Jun 2026) for growing inputs, with a `max-block-size`.
- Logical properties everywhere direction can flip (`margin-inline-start`, `inset-inline-end`, `border-start-start-radius`).
- Breakpoints where the content breaks, checked at 1440, 1024, 768, 390 and 320 px; DOM order must stay the reading order when the grid recomposes.

### 5.5 Responsive behaviour

For each section and component, write what changes at narrow widths: columns, navigation, visibility (progressive disclosure, never removal of a capability), target sizes, image crop, table strategy, sticky elements and safe-area insets (`env(safe-area-inset-*)`). Tables: scroll container with a visible edge cue, priority columns, or row-to-card with header labels repeated; choose by whether users compare across rows (keep the table) or read one record (cards). Use `dvh`/`svh` (widely available) for full-height panels so mobile browser chrome does not hide actions.

### 5.6 Surfaces and elevation

At most three elevation levels (flat, raised, overlay), each defined by surface lightness plus a border or shadow; in dark mode elevation is a lighter surface. Separate with space first, hairlines second, containers third; "a card around everything" is tell T4. No stacked translucent panels.

### 5.7 Icons and controls

One icon family, one stroke weight per size, icons aligned to the text cap height; icon-only buttons have an accessible name and a tooltip, decorative icons `aria-hidden="true"`. Native controls first; `accent-color` themes checkboxes and radios (not Baseline: absent on Chrome Android, harmless where unsupported). Never invent a widget role without its full keyboard model.

### 5.8 Imagery and data visualisation

Every image must explain, prove, identify or set a deliberate mood. Never invent customer logos, UI screenshots, testimonials or metrics (tell T9). Record source and licence; set `width`/`height` or `aspect-ratio`, focal point and mobile crop. Informative images get alt text that says what the image contributes; decorative ones `alt=""`. Charts answer one named question, label units, range and source, and carry a text or table equivalent.

## 20. Token interoperability and governance

For cross-tool exchange use the Design Tokens Community Group **Format Module 2025.10** (first stable version; a community report, not a W3C Recommendation or Standards Track specification). Colours are objects (`{"colorSpace": "oklch", "components": [...], "hex": "#…"}`), not strings. Read `references/TOKEN_INTEROPERABILITY.md` before claiming compatibility, and `../../knowledge/domains/css-design-systems/tokens-dtcg-pipeline.md` to build platform outputs.

## Appendix A — Starter token scaffold

Fill values from the direction contract. The values are a deliberately plain scaffold (warm paper ground, green-ink accent), not an aesthetic; replace hue, chroma and faces per product. Every value is inside sRGB, so no fallback is needed in Baseline browsers.

```css
@layer reset, tokens, base, components, utilities;

@layer tokens {
  :root {
    color-scheme: light dark;
    --hue-ground: 95;  --hue-accent: 165;
    --color-canvas:         light-dark(oklch(.975 .006 var(--hue-ground)), oklch(.19 .008 var(--hue-ground)));
    --color-surface:        light-dark(oklch(.995 .003 var(--hue-ground)), oklch(.23 .009 var(--hue-ground)));
    --color-text-primary:   light-dark(oklch(.22 .008 var(--hue-ground)),  oklch(.94 .006 var(--hue-ground)));
    --color-text-secondary: light-dark(oklch(.43 .01 var(--hue-ground)),   oklch(.78 .008 var(--hue-ground)));
    --color-border:         color-mix(in oklab, var(--color-text-primary) 16%, transparent); /* decorative hairline, not a control border */
    --color-accent:         light-dark(oklch(.45 .08 var(--hue-accent)),   oklch(.78 .09 var(--hue-accent)));
    --color-accent-hover:   oklch(from var(--color-accent) calc(l - .05) c h);
    --color-accent-ink:     light-dark(oklch(.99 0 0), oklch(.18 0 0));
    --color-focus:          light-dark(oklch(.5 .15 255), oklch(.78 .11 255));
    --color-success:        light-dark(oklch(.48 .11 150), oklch(.8 .12 150));
    --color-warning:        light-dark(oklch(.52 .11 70),  oklch(.84 .12 80));
    --color-danger:         light-dark(oklch(.5 .17 27),   oklch(.75 .14 25));
    --font-body: system-ui, sans-serif;            /* replace: see anti-generic §2 */
    --font-display: var(--font-body);
    --font-mono: ui-monospace, monospace;
    --text-sm: .875rem; --text-md: 1rem; --text-lg: 1.125rem; --text-xl: 1.375rem; --text-2xl: 1.75rem;
    --text-display: clamp(2.5rem, 1.6rem + 4.5cqi, 5.5rem);
    --line-body: 1.55; --line-body-ar: 1.8;
    --space-1: .25rem; --space-2: .5rem; --space-3: .75rem; --space-4: 1rem; --space-6: 1.5rem;
    --space-8: 2rem; --space-12: 3rem; --space-16: 4rem;
    --radius-sm: .125rem; --radius-md: .375rem;    /* decide corners from the material (T4) */
    --shadow-raised: 0 1px 2px oklch(0 0 0 / .06), 0 8px 24px oklch(0 0 0 / .08);
    --ease-standard: cubic-bezier(.2, 0, 0, 1);
    --ease-spring: linear(0, .25 9%, .69 22%, .96 36%, 1.03 48%, 1.01 63%, 1); /* linear() widely available; a custom property cannot fall back */
    --duration-fast: 120ms; --duration-normal: 220ms;
    --content-max: 76rem; --focus-width: 2px;
  }
}

@layer reset {
  :where(*, *::before, *::after) { box-sizing: border-box; }
  :where(button, input, select, textarea) { font: inherit; }
}

@layer base {
  body { margin: 0; color: var(--color-text-primary); background: var(--color-canvas); font-family: var(--font-body); line-height: var(--line-body); }
  :lang(ar) { line-height: var(--line-body-ar); letter-spacing: 0; }
  :where(h1, h2, h3) { text-wrap: balance; }
  :where(a, button, input, select, textarea, summary, [tabindex]):focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: 2px;
  }
  ::selection { color: var(--color-accent-ink); background: var(--color-accent); }
  @media (prefers-reduced-motion: no-preference) { html { scroll-behavior: smooth; } }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; scroll-behavior: auto !important; }
  }
  @media (forced-colors: active) { :where(button, [role="button"]) { border: 1px solid ButtonText; } }
}
```

Measured (WCAG 2, OKLCH → sRGB, Dec 2026) against canvas / surface. Light: text 16.1 / 17.1, secondary 7.5 / 8.0, accent 6.6 / 7.0, focus 5.7 / 6.0, success 5.8, warning 5.3, danger 6.1, on-accent ink 6.9. Dark: text 15.5 / 14.2, secondary 9.2 / 8.4, accent 9.6 / 8.8, focus 9.2 / 8.5, success 10.3, warning 11.2, danger 7.8, on-accent ink 9.8. `--color-border` is a decorative hairline; give form controls a border ≥ 3:1 (SC 1.4.11). Re-measure every value you change, in both modes.
