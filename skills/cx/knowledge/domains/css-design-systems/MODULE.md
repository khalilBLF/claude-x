# CSS architecture and design systems

> Load when: design tokens (`*.tokens.json`, W3C DTCG format, Style Dictionary, Terrazzo, Figma variables), theming and dark mode, Tailwind v4 `@theme`/`@custom-variant`/`@utility`, cascade layers, `@scope`, container and style queries, `:has()`, anchor positioning, `light-dark()`, OKLCH colour scales, component variants (cva, tailwind-variants), specificity or z-index wars, multi-brand/multi-tenant themes, logical properties. Skip when: framework/data wiring (`../frontend/MODULE.md`), RTL text/bidi (`../arabic-rtl-i18n/MODULE.md`), motion (`../web-animation/MODULE.md`), a11y audits (`../accessibility-a11y/MODULE.md`), visual taste decisions (`../../../design/DESIGN.md`). Verified: 2026-12-21.

## Inspect first
1. Styling system and version: Tailwind (`@import "tailwindcss"` = v4; `tailwind.config.js` + `@tailwind` = v3), CSS Modules, vanilla-extract, Panda, Sass. Never add a second system.
2. Token source of truth: `tokens/*.tokens.json` (DTCG), Figma variables export, Style Dictionary config, or hard-coded values. `grep -rnoE "#[0-9a-fA-F]{6}|rgb\(" src | wc -l` measures token bypass.
3. Theme mechanism: `prefers-color-scheme` only, class/`data-theme` on `<html>`, server cookie; where the inline anti-flash script lives; `color-scheme` declared?
4. Cascade: `@layer` order statement, unlayered CSS next to Tailwind, `!important` count, selectors deeper than 3 levels, z-index values (`grep -rn "z-index\|z-\[" src`).
5. Browser floor: `browserslist`/`package.json` targets, analytics share of Safari < 26 and Firefox ESR. Decides which 2026 features need `@supports`.
6. Physical properties in RTL products: `node "${CLAUDE_SKILL_DIR}/kit/rtl.mjs"`.

## Defaults
| Choice | Default (verified 2026-12) | Deviate when |
|---|---|---|
| Token format | W3C DTCG 2025.10 (first stable, 2025-10-28): `.tokens.json`, `$value`/`$type`, `{group.token}` aliases, colours as `{ colorSpace, components, hex }` objects, themes/brands in a `.resolver.json` | legacy Style Dictionary `value`/`type` files: migrate in one PR |
| Token build | Style Dictionary 5.8 or Terrazzo CLI 2.11 (`tz build`) to CSS variables + TS | Tailwind-only app with < 50 tokens: write `@theme` by hand |
| Tiers | primitive (`blue-600`) -> semantic (`color.bg.accent`) -> component (`button.bg`) | components read only semantic or component tokens |
| Colour | OKLCH scales, contrast checked per pair | brand gives exact hex for logo colours: keep as primitives |
| Tailwind | 4.3.5: `@theme` for tokens that make utilities, `@theme inline` when values are `var()` of runtime theme vars, `@custom-variant dark` for class/attribute themes | v3 codebase: upgrade tool first, separately |
| Dark mode | semantic variables swapped under `[data-theme="dark"]` + `color-scheme`, system default, choice in cookie | single-file widgets: `light-dark()` (Baseline widely 2026-11) |
| Layer order | `@layer reset, base, tokens, components, utilities, overrides;` declared once, first | Tailwind owns `theme, base, components, utilities`: put yours inside those |
| Component scoping | CSS Modules or `@scope` (Baseline 2026-03) | design system shipped to unknown apps: Shadow DOM or prefixed classes |
| Responsive components | container queries (widely); style queries (Baseline 2026-05) for variants | page-level layout: media queries |
| Positioning popups | anchor positioning (Baseline 2026-12-08, Safari 27) with Floating UI fallback under `@supports not (anchor-name: --a)` | must support Safari < 27 without JS: fallback first |
| Direction | logical properties and Tailwind `ms-/me-/ps-/pe-`, `inset-s-/inset-e-` (4.2 deprecates `start-*`/`end-*`) | intentionally physical: comment why |

## Rules
1. Components never contain raw colours, spacing or radii: only semantic/component tokens. A raw hex in a component breaks dark mode and rebrands.
2. Semantic names describe role, not value (`--color-text-muted`, not `--gray-500`); a theme changes values, never names.
3. One alias direction: component -> semantic -> primitive. No primitive references a semantic token, no cycles (DTCG makes circular `$extends` invalid).
4. Declare `color-scheme` for every theme (`:root { color-scheme: light dark }`, `[data-theme=dark] { color-scheme: dark }`); without it form controls and scrollbars stay light and `light-dark()` always picks light.
5. Resolve the theme before first paint: server-rendered attribute from a cookie, or a blocking inline `<head>` script; never in `useEffect` (flash of wrong theme on every load).
6. Every text/background token pair used together passes 4.5:1 (3:1 for large text, borders of controls, focus rings) in every theme; test pairs in CI, not by eye.
7. Declare the layer order once, before any layered rule; unlayered styles beat every layer, and `!important` reverses layer order (an important rule in the first layer beats one in the last).
8. Do not fight specificity with `!important` or ID selectors; move the rule to a later layer or lower the other selector with `:where()`.
9. Use container queries for components that appear in different widths; a card must not ask the viewport how wide it is.
10. z-index comes from a small token scale (base, dropdown, sticky, overlay, toast); popovers and dialogs use the top layer, not `z-index: 9999`.
11. Theme values from users or tenants (brand colours) are parsed and re-serialised as colours before reaching CSS, never interpolated as raw strings.
12. Feature policy: Baseline widely available = use freely; newly available = progressive enhancement with a working fallback; not Baseline = `@supports` only (status from web-features data, not memory).
13. Tailwind sees source as plain text: never build class names by interpolation (`bg-${c}-500`, `"text-" + tone`); map variants to complete strings or safelist with `@source inline("bg-{red,green}-{100,600}")` (brace expansion).
14. Full-height app shells use `100dvh` (widely available since 2025-06) or `100svh`, with `100vh` only as the fallback line: on phones `100vh` is taller than the visible area.

**Expert moves.**
- Generate colour ramps in OKLCH with fixed lightness steps per shade (e.g. 0.97 ... 0.25) so "600 on 50" has predictable contrast across hues; then prove it with a contrast table in CI.
- Dark theme is a separate semantic mapping, not inverted primitives: raise surface lightness with elevation (higher = lighter) and drop chroma for large areas.
- Use `oklch(from var(--accent) calc(l - 0.08) c h)` (relative colour, Baseline 2024) for hover/active states instead of adding 3 tokens per colour.
- Model variants as `data-variant`/`data-size` attributes styled in CSS (or style queries on a custom property) instead of concatenated class strings; the DOM then documents state for tests and devtools.
- Keep the token count small: about 30-60 semantic colour tokens for a product UI; more means designers are encoding components in the semantic tier.
- Register animatable custom properties with `@property { syntax; inherits: false }`: non-inheriting variables avoid restyling every descendant when they change.
- Put `container-type: inline-size` on a wrapper that has a definite width; on a shrink-to-fit element (flex item, inline-block, absolutely positioned) it collapses to zero width.
- Ship a theme matrix in visual tests: light, dark, forced colours, RTL, 200% text, for each core component.
- Clamp ramp chroma into sRGB (or P3 with an sRGB fallback) at build time (culori `clampChroma`/`toGamut`): an out-of-gamut `oklch()` is mapped by the browser and can shift hue between engines.
- Contrast gates use WCAG 2.x maths (4.5:1 / 3:1): that is what audits and EN 301 549 test. APCA is a design aid while WCAG 3 is a draft, never the pass/fail number.

## Patterns
**Tokens to Tailwind v4 with runtime themes (shadcn-style, no flash)**
```css
@import "tailwindcss";
@custom-variant dark (&:where([data-theme=dark], [data-theme=dark] *));
:root { color-scheme: light dark; --bg: oklch(0.99 0 0); --fg: oklch(0.21 0.01 260); --accent: oklch(0.55 0.2 262); }
[data-theme=dark] { color-scheme: dark; --bg: oklch(0.18 0.01 260); --fg: oklch(0.96 0 0); --accent: oklch(0.72 0.15 262); }
@theme inline { --color-bg: var(--bg); --color-fg: var(--fg); --color-accent: var(--accent); }
@layer components { .btn-primary { background: var(--color-accent); color: var(--color-bg); } }
```
```html
<script>/* first thing in <head>, inline, tiny */
const t = document.cookie.match(/(?:^|; )theme=(light|dark)/)?.[1]
  ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
document.documentElement.dataset.theme = t;</script>
```
Server frameworks: read the same cookie and render `data-theme` on `<html>`; put `suppressHydrationWarning` only on `<html>`.

**Layer order and taming third-party CSS**
```css
@layer reset, vendor, base, components, utilities, overrides;
@import url("datepicker.css") layer(vendor);   /* vendor can no longer beat your components */
```

**Container + style query component**
```css
.card-wrap { container: card / inline-size; }
@container card (inline-size > 32rem) { .card { grid-template-columns: 10rem 1fr; } }
@container style(--density: compact) { .card { padding: var(--space-2); } }
```

**Anchored tooltip with fallback**
```css
.trigger { anchor-name: --tip; }
.tip { position: fixed; position-anchor: --tip; position-area: block-start; position-try-fallbacks: flip-block, flip-inline; }
@supports not (anchor-name: --a) { .tip { /* JS positioning class applied by Floating UI */ } }
```

**Form state without JS**: `form:has(:user-invalid) .submit-hint { display: block; }` (`:user-invalid` widely available 2026-05).

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| White flash then dark theme | theme read in `useEffect`/after hydration | cookie + server attribute or inline head script |
| Dark theme with white scrollbars/inputs | no `color-scheme` | set it per theme |
| `light-dark()` always light | `color-scheme` not set on the element or ancestor | `:root { color-scheme: light dark }` |
| Tailwind utility ignored | your CSS is unlayered (beats all layers) | move it into `@layer components` or `@utility` |
| Dark override on a subtree ignored by utilities | `@theme` (not `inline`) captured `var()` at `:root` | `@theme inline` for runtime variables |
| Vendor CSS overrides your components | vendor loaded later, same specificity | `@import ... layer(vendor)` early in order |
| Card layout broken in sidebar only | viewport media queries in a reused component | container queries |
| Element with `container-type` has zero width | size containment on shrink-to-fit element | give a definite width or containerise the parent |
| Rebrand needs 400 file edits | raw colours in components | semantic tokens; probe `tw-arbitrary-colour` |
| Tokens build fails after DTCG upgrade | `"16px"` dimension strings, `"#hex"` colour strings, `value` without `$` | `{ "value": 16, "unit": "px" }`, colour objects, `$value` |
| Popover behind header | `z-index` arms race, `overflow: hidden` parents | top layer (`popover`, `<dialog>`) |
| RTL layout mirrored wrong | `left/right`, `start-*` deprecated utilities mixed | logical properties, `inset-s-*` |
| Colour works for `red`, missing for `teal` | interpolated class never generated | full class map or `@source inline()`; probe `tw-dynamic-class-name` |
| `@apply` fails in Vue/Svelte `<style>` or CSS module (v4) | that file cannot see your theme | `@reference "../app.css";` at the top (no CSS duplicated) |
| Classes from a workspace UI package missing | package outside scan roots or `.gitignore`d | `@source "../../packages/ui"` |
| Bottom bar hidden under phone toolbar | `100vh` shell | `100dvh` / `100svh` |

## Security
- CSS injection: tenant/user colours become valid colour strings via a parser (culori, colorjs.io) or a strict regex for `#rrggbb`/`oklch(...)`; never write user text into `<style>` or `style=` (attribute-selector exfiltration, `url()` beacons, UI redress).
- CSP: prefer stylesheets over inline `style` attributes where `style-src` excludes `'unsafe-inline'`; the anti-flash script needs a nonce or hash.
- Do not hide security-relevant UI (consent, price breakdown) with theme tokens that tenants control without a contrast floor.
- General controls: `../security/MODULE.md`.

## Performance
- Changing a variable on `:root` restyles the whole document: scope frequently changing variables to the smallest subtree and register them with `inherits: false`.
- `:has()` re-evaluates on DOM changes; anchor it to a small subject (`.field:has(input:user-invalid)`), not `body:has(...)`.
- One CSS entry per route; Tailwind v4 emits only used utilities and theme variables (`@theme static` forces all).
- `content-visibility: auto` + `contain-intrinsic-size` for long off-screen sections (Baseline 2025-09).
- Fonts: subset, `woff2`, `font-display: swap`, size-adjusted fallbacks (`size-adjust`, `ascent-override`) to cut CLS.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Tokens build | `npx style-dictionary build` or `npx tz build` | PASS/FAIL; diff of generated CSS reviewed |
| Contrast pairs | script over resolved tokens per theme (culori `wcagContrast`) | FAIL below 4.5 / 3.0 |
| Lint | `npx stylelint "**/*.css"` (stylelint 18, config-standard 41) | PASS/FAIL |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain css-design-systems` | fix or justify |
| Physical CSS | `node "${CLAUDE_SKILL_DIR}/kit/rtl.mjs"` | advisory |
| Theme matrix | `node "${CLAUDE_SKILL_DIR}/kit/flow.mjs" --matrix` (phone+desktop x light+dark) and `kit/visual.mjs` | PASS/FAIL against approved baseline |
| No flash | Playwright: `colorScheme: 'dark'` context, screenshot at `domcontentloaded` equals final | PASS/FAIL |
| Feature support | web-features data or webstatus.dev for each newly-available feature used | documented fallback per feature |

## Review checklist
- [ ] No raw colours/spacing in components; semantic tokens only.
- [ ] DTCG files valid (`$value`, object dimensions/durations/colours, no alias cycles); no interpolated Tailwind classes.
- [ ] Theme resolved before paint; `color-scheme` per theme; system default respected.
- [ ] Contrast table passes in every theme.
- [ ] Layer order declared once; no new `!important`/ID selectors; vendors layered.
- [ ] Container queries for reusable components; no zero-width containers.
- [ ] Logical properties; no deprecated `start-*`/`end-*` utilities in new code.
- [ ] New CSS features match the Baseline policy with fallbacks.
- [ ] Tenant colours parsed, not interpolated.

## Go deeper
- `tokens-dtcg-pipeline.md`: open for DTCG 2025.10 Format, Color (colour objects) and Resolver (`.resolver.json` themes/brands) modules, tiers and naming, Style Dictionary/Terrazzo builds, versioning, multi-brand.
- `modern-css-baseline-2026.md`: open for the Baseline table (web-features 3.51.0) and how to use cascade layers, `@scope`, container/style queries, `:has()`, anchor positioning, relative colour, `contrast-color()`, `field-sizing`, `text-box`.
- `theming-and-tailwind-v4.md`: open for dark mode and multi-theme architecture, SSR without flash, forced colours, Tailwind v4 APIs, class detection (`@source inline/not`, `@reference`), 4.2-4.3 changes.

## Sources
- https://www.designtokens.org/
- https://www.designtokens.org/tr/2025.10/format/ ; https://www.designtokens.org/tr/2025.10/color/ ; https://www.designtokens.org/tr/2025.10/resolver/
- https://www.w3.org/WAI/WCAG3 ; https://tailwindcss.com/docs/detecting-classes-in-source-files
- https://www.w3.org/community/design-tokens/2025/10/28/design-tokens-specification-reaches-first-stable-version/
- https://tailwindcss.com/docs/theme
- https://tailwindcss.com/docs/dark-mode
- https://raw.githubusercontent.com/tailwindlabs/tailwindcss/main/CHANGELOG.md
- web-features 3.51.0 (Baseline data, Apache-2.0): https://registry.npmjs.org/web-features/
- https://web.dev/blog/web-platform-04-2026
