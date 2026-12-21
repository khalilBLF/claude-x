# Modern CSS in December 2026: what is safe, and how to use it well

> Read when: choosing whether a CSS feature can ship, replacing JS with CSS (positioning, theming, state styling, responsive components), debugging cascade/specificity, or reviewing CSS for 2026 idioms. Statuses come from the web-features 3.51.0 data package (re-read 2026-12-21); re-check for features you depend on. Verified: 2026-12-21.

## Baseline table (support versions from web-features)
| Feature | Status | Newly since | Chrome / Firefox / Safari |
|---|---|---|---|
| Cascade layers `@layer` | Widely | 2022-03 | 99 / 97 / 15.4 |
| Container size queries | Widely | 2023-02 | 105 / 110 / 16 |
| `:has()` | Widely (2026-06) | 2023-12 | 105 / 121 / 15.4 |
| CSS nesting | Widely (2026-06) | 2023-12 | 120 / 117 / 17.2 |
| `color-mix()`, `oklch()` | Widely (2025-11) | 2023-05 | 111 / 113 / 16.2, 15.4 |
| `light-dark()` | Widely (2026-11) | 2024-05 | 123 / 120 / 17.5 |
| `text-wrap: balance` | Widely (2026-11) | 2024-05 | 114 / 121 / 17.5 |
| `:user-invalid`/`:user-valid` | Widely (2026-05) | 2023-11 | 119 / 88 / 16.5 |
| `round()`, `mod()`, `rem()` | Widely (2026-11) | 2024-05 | 125 / 118 / 17.2 |
| Relative colour `oklch(from …)` | Newly | 2024-09 | 125 / 128 / 18 |
| `@property` | Newly | 2024-07 | 85 / 128 / 16.4 |
| `@starting-style`, `transition-behavior` | Newly | 2024-08 | 117 / 129 / 17.5 |
| `content-visibility` | Newly | 2025-09 | 108 / 130 / 26 |
| `@scope` | Newly | 2026-03-24 | 143 / 146 / 26.4 |
| `contrast-color()` | Newly | 2026-04-10 | 147 / 146 / 26 |
| Container style queries | Newly | 2026-05-19 | 111 / 151 / 18 |
| `field-sizing: content` | Newly | 2026-06-16 | 123 / 152 / 26.2 |
| `sibling-index()/sibling-count()` | Newly | 2026-08-18 | 138 / 154 / 26.2 |
| `text-box` (trim) | Newly | 2026-08-18 | 133 / 154 / 18.2 |
| Scroll-driven animations | Newly | 2026-10-27 | 115 / 159 / 26 |
| `scrollbar-color` | Newly | 2025-12-12 | 121 / 64 / 26.2 |
| Viewport units `dvh/svh/lvh` | Widely (2025-06) | 2022-12 | 108 / 101 / 15.4 |
| Anchor positioning | Newly | 2026-12-08 | 157 / 162 / 27 |
| Cross-document view transitions | Newly | 2026-12-08 | 126 / 162 / 18.2 |
| `attr()` typed values | Newly | 2026-12-14 | 133 / 155 / 27.3 |
| `if()` | Not Baseline | — | 137 / no / 27.3 |
| `interpolate-size` | Not Baseline | — | Chromium only |
| `text-wrap: pretty` | Not Baseline | — | 117 / no / 26 |
| `reading-flow` | Not Baseline | — | Chromium only |
| Scroll-state container queries | Not Baseline | — | Chromium only |
| Customisable `<select>` (`base-select`) | Not Baseline | — | 135 / no / 27 |
Policy: widely = use; newly = enhancement with a fallback that keeps the task working; not Baseline = `@supports` only. web.dev's January 2026 post announced anchor positioning as Baseline with Firefox 147, but web-features 3.51 (re-checked 2026-12-21) dates it 2026-12-08 (Safari 27): gate it for Safari 26 users. `text-wrap: pretty` is safe to ship anyway (unsupported browsers just wrap normally).
Check one feature from the shell: download the `web-features` package and read `features["anchor-positioning"].status` (`baseline`: `high` | `low` | `false`, plus `baseline_low_date`, `baseline_high_date`, per-browser `support`).

## Cascade layers: rules that surprise
1. Order is fixed by first appearance: write one statement `@layer reset, vendor, base, components, utilities, overrides;` at the top of the entry stylesheet.
2. Unlayered normal declarations beat all layered normal declarations, whatever the specificity.
3. `!important` inverts the order: important in `reset` beats important in `utilities`; important layered beats important unlayered. So `!important` in a reset is nearly impossible to override.
4. `@import url(x.css) layer(vendor);` puts third-party CSS in a low layer; must come before other rules (imports at top).
5. Nested layers (`components.forms`) sort inside their parent; use them for package-internal ordering.
6. Tailwind v4 already emits `@layer theme, base, components, utilities;` so custom CSS should live in `@layer components` or as `@utility`, never unlayered next to it.

## `@scope` (donut scoping)
```css
@scope (.card) to (.card__slot) {   /* styles the card but not content slotted inside */
  :scope { padding: var(--space-4); }
  a { color: var(--color-link); }
}
```
Proximity wins over source order when specificity ties: the nearest scope root's rule applies. Use for components rendered inside user content or CMS areas. Inline `<style>@scope { … }</style>` scopes to the parent element.

## Container queries done right
- `container: name / inline-size` on a wrapper with definite width; query with `@container name (inline-size > 30rem)`.
- Units `cqi`/`cqb` size type and gaps relative to the container: `font-size: clamp(1rem, 4cqi, 1.5rem)`.
- Style queries (`@container style(--tone: danger)`) work on custom properties; use them for variants passed down without extra classes.
- No container in an ancestor = query never matches; name containers to avoid matching an unexpected nearer one.

## `:has()` patterns
- Form state: `.field:has(:user-invalid) { --border: var(--color-border-danger); }`
- Layout by content: `.card:has(> img) { grid-template-rows: auto 1fr; }`
- Page state: `body:has(dialog[open]) { overflow: hidden; }` (scroll lock without JS; small scope cost acceptable here).
- Cannot nest `:has()` inside `:has()`; pseudo-elements are not allowed inside.

## Colour functions
- `oklch(L C H / a)`: perceptual lightness; equal L across hues gives similar contrast. Clamp chroma for sRGB screens; wide-gamut colours fall back automatically when out of gamut.
- Relative colour: `oklch(from var(--accent) calc(l + 0.1) c h)`, `rgb(from var(--c) r g b / 50%)`.
- `color-mix(in oklch, var(--accent) 20%, var(--bg))` for tints on any background.
- `contrast-color(var(--bg))` returns black or white for text; use for user-chosen tag colours, but keep token-designed pairs for brand UI.
- `light-dark(#fff, #111)` resolves by the element's used `color-scheme`; requires `color-scheme` to allow dark.

## Anchor positioning essentials
- `anchor-name: --x` on the trigger; `position-anchor: --x` + `position-area` (or `top: anchor(bottom)`) on the floating element (`position: absolute|fixed`).
- `position-try-fallbacks: flip-block, flip-inline` handles viewport edges; `position-visibility: anchors-visible` hides when the anchor scrolls away.
- Pair with `popover` for top layer + light dismiss; set `anchor-name`/`position-anchor` explicitly rather than relying on implicit anchors.
- `anchor-size(width)` sizes a dropdown to its trigger.

## Small 2026 wins
- `field-sizing: content` for auto-growing textareas (replaces resize observers); set `min-block-size` and `max-block-size`.
- `text-box: trim-both cap alphabetic` for optically centred buttons and badges (Latin); check Arabic, whose ascenders/descenders differ.
- `sibling-index()` for stagger delays: `transition-delay: calc(sibling-index() * 30ms)`.
- `scrollbar-gutter: stable` avoids layout shift when scroll locks toggle.
- `interpolate-size: allow-keywords` animates `height: auto` in Chromium only; elsewhere the jump is acceptable as enhancement.

## Sources
- web-features 3.51.0 data (Apache-2.0): https://registry.npmjs.org/web-features/
- https://web.dev/blog/web-platform-04-2026
- https://tailwindcss.com/docs/theme
