# Theming architecture and Tailwind v4 in depth

> Read when: a Tailwind class does not apply, adding dark mode or a theme switcher, supporting high contrast or forced colours, building multi-brand themes in Tailwind v4, writing `@theme`/`@custom-variant`/`@utility`, migrating Tailwind 3 themes, or debugging a theme that flashes, mismatches on hydration, or ignores an override. Verified: 2026-12-21.

## Theme state model
Three user choices: `light`, `dark`, `system` (default). Store the explicit choice; never store the resolved value for `system`.
| Where | What | Why |
|---|---|---|
| Cookie `theme=light|dark` (absent = system) | server renders `data-theme` on `<html>` | first paint correct, no hydration mismatch for explicit choices |
| Inline head script | resolves `system` with `matchMedia` before paint | server cannot know the OS setting |
| `matchMedia('(prefers-color-scheme: dark)').addEventListener('change', …)` | live follow when on `system` | OS switches at sunset |
| `localStorage` | only for static sites without a server | not readable on the server |
Optional: Client Hint `Sec-CH-Prefers-Color-Scheme` lets the server know the OS setting on later requests in Chromium browsers (send `Accept-CH` and `Vary`); keep the inline script for the first request and other engines.

```ts
// theme toggle (any framework)
export function setTheme(choice: 'light' | 'dark' | 'system') {
  if (choice === 'system') document.cookie = 'theme=; Max-Age=0; Path=/';
  else document.cookie = `theme=${choice}; Path=/; Max-Age=31536000; SameSite=Lax`;
  const dark = choice === 'dark' || (choice === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}
```
Announce the change to screen readers only if the control does not already expose its state (a radio group or `aria-pressed` toggle does).

## CSS structure for themes
```css
:root, [data-theme=light] { color-scheme: light; --surface-1: oklch(0.99 0 0); --text-1: oklch(0.22 0.01 260); }
[data-theme=dark] { color-scheme: dark; --surface-1: oklch(0.19 0.01 260); --text-1: oklch(0.95 0 0); }
@media (prefers-contrast: more) { :root { --border-1: oklch(0.35 0 0); --text-2: var(--text-1); } }
@media (forced-colors: active) {
  .btn { border: 1px solid ButtonText; }            /* backgrounds and shadows vanish in forced colours */
  .icon { forced-color-adjust: auto; }
}
```
- Scope a theme to a subtree (`<section data-theme="dark">`) for marketing bands or embedded widgets; set `color-scheme` there too.
- Elevation in dark mode: each surface level slightly lighter (`--surface-1..4`); shadows nearly invisible, so add borders.
- Images and illustrations: provide dark variants via `<picture><source media="(prefers-color-scheme: dark)">` only when the theme follows the OS; with a user override, swap by `data-theme` in CSS (`content`/background) or in components.
- Charts and canvas read resolved colours via `getComputedStyle(document.documentElement).getPropertyValue('--text-1')` after theme change, not at import time.
- Forced colours (Windows contrast themes): use system colour keywords (`Canvas`, `CanvasText`, `ButtonText`, `Highlight`, `LinkText`), keep real borders/outlines on controls, never `forced-color-adjust: none` on whole components.

## Tailwind v4 APIs that matter (4.3.5)
| API | Use |
|---|---|
| `@theme { --color-brand-500: oklch(...) }` | tokens that generate utilities (`bg-brand-500`) and CSS variables |
| `@theme inline { --color-bg: var(--surface-1) }` | utilities emit `var(--surface-1)` directly, so runtime theme overrides on any subtree work |
| `@theme static` | emit every theme variable even if unused (JS reads them) |
| `--color-*: initial;` inside `@theme` | remove the default palette; `--*: initial` removes the whole default theme |
| `@custom-variant dark (&:where([data-theme=dark], [data-theme=dark] *));` | dark variant from an attribute (or `.dark` class) instead of media query |
| `@utility name { … }` | custom utilities that sort and accept variants; replaces v3 `@layer utilities` |
| `@variant dark { … }` inside CSS | apply a variant in authored CSS; 4.3 allows stacked (`hover:focus`) and compound (`hover, focus`) |
| `@source "../packages/ui"`, `@source not "…"` | include or exclude scanned paths (monorepo UI packages are missed otherwise) |
| `@plugin`, `@config` | load v3-style plugins or JS config during migration |
Shared brand theme: a package exporting `theme.css` with `@theme { … }`, imported after `@import "tailwindcss"` in each app.

Theme namespaces drive utilities: `--color-*`, `--font-*`, `--text-*`, `--font-weight-*`, `--tracking-*`, `--leading-*`, `--breakpoint-*`, `--container-*`, `--spacing` (single base, utilities multiply it), `--radius-*`, `--shadow-*`, `--ease-*`, `--animate-*`. Never letter-space Arabic: do not apply `tracking-*` utilities to Arabic text (see `../arabic-rtl-i18n/MODULE.md`).

## Class detection: why a class "does not work"
Tailwind scans files as plain text (it skips `.gitignore`d paths, `node_modules`, binaries, CSS and lock files) and generates only complete class names it finds.
| Situation | Fix |
|---|---|
| `bg-${color}-500`, `"text-" + tone`, `class="bg-{c}-500"` | a map of complete strings per variant; or `@source inline("{hover:,}bg-{red,green}-{100..900..100}")` (brace expansion, ranges) |
| Classes come from a CMS/DB at runtime | they can never be scanned: safelist the closed set with `@source inline()`, or style from data attributes/tokens instead |
| UI package in a monorepo or a built dependency | `@source "../../packages/ui"` (explicit sources include ignored paths) |
| Huge legacy dir slows the build or bloats CSS | `@source not "../src/legacy"`; `@source not inline(...)` blocks specific classes |
| Several stylesheets, each for one app area | `@import "tailwindcss" source(none);` then explicit `@source` per sheet |
| `@apply`/`@variant` inside a Vue/Svelte `<style>` block or a CSS module | `@reference "../app.css";` first: the file cannot see your theme otherwise, and `@reference` adds no CSS |
`theme()` is deprecated: read `var(--color-brand-500)` or use `--spacing(4)` / `--alpha(var(--color-fg) / 50%)`.

## Recent changes that make old advice wrong
- 4.3.4 (2026-11): `@tailwindcss/turbopack` loader for Next.js. 4.3.1 (2026-06): `m-0`/`left-0` emit `0` and `m-1` emits `var(--spacing)` instead of `calc(var(--spacing) * n)`: expect CSS snapshot diffs, not visual ones.
- 4.2 (2026-02): logical utilities `pbs-/pbe-`, `mbs-/mbe-`, `inline-/block-` sizes, `inset-s-/inset-e-/inset-bs-/inset-be-`; `start-*`/`end-*` deprecated in favour of `inset-s-*`/`inset-e-*`. New palettes mauve, olive, mist, taupe. `@tailwindcss/webpack` package.
- 4.3 (2026-05): `scrollbar-{auto,thin,none}`, `scrollbar-thumb-*`/`scrollbar-track-*`, `scrollbar-gutter-*`, `zoom-*`, `tab-*`, `@container-size`, stacked/compound `@variant`.
- v4 itself: no `tailwind.config.js` by default, `@import "tailwindcss"`, renamed shadow/radius/blur scales, `outline-none` -> `outline-hidden`, border default `currentColor`; see `../frontend/MODULE.md` for the full migration list.

## Variants for components
- `cva`/`tailwind-variants`: keep variant maps typed and small; compound variants for real combinations only.
- Prefer data attributes for state: `data-[state=open]:rotate-180`, `aria-expanded:bg-muted`, `aria-invalid:border-danger`. Styling from ARIA state keeps visuals and accessibility in sync.
- `group-*`/`peer-*` and `has-[…]` replace most JS-driven parent styling; `@container` + `@md:` variants for container queries.
- `tailwind-merge` resolves conflicting classes in component APIs that accept `className`; configure it with your custom theme keys or it drops valid custom utilities.

## Hydration and SSR traps
- Reading `localStorage` or `matchMedia` during render guarantees a mismatch; render from the cookie (server) and let the inline script fix `system`.
- `suppressHydrationWarning` on `<html>` only, because the inline script changes its attribute before React hydrates.
- Theme-dependent text ("Switch to dark") rendered on the server must use the same source; otherwise render the icon state after mount.
- Static export: no cookies at request time, so the inline script is the only path; keep it under 1 KB and first in `<head>`.

## Sources
- https://tailwindcss.com/docs/theme
- https://tailwindcss.com/docs/dark-mode
- https://raw.githubusercontent.com/tailwindlabs/tailwindcss/main/CHANGELOG.md (4.2.0-4.3.5 read 2026-12-21)
- https://tailwindcss.com/docs/detecting-classes-in-source-files ; https://tailwindcss.com/docs/functions-and-directives
- web-features 3.51.0 data (Apache-2.0): https://registry.npmjs.org/web-features/
