# Accessibility Engineering

Load this playbook only when its scope is relevant; routing lives in `../DESIGN.md`. Section numbers are shared across playbooks. This file holds the design-time decisions and exact thresholds; implementation recipes (APG widgets, live regions, SPA focus, axe/Playwright setup, screen-reader scripts, EAA/EN 301 549) live in `../../knowledge/domains/accessibility-a11y/MODULE.md`.

## 11. Accessibility baseline

Target **WCAG 2.2 AA** unless the project names a stricter one. A distinctive direction (`anti-generic-art-direction.md`) never lowers it. Decide these at design time; retrofitting them costs a redesign.

### 11.1 Numbers to design against (WCAG 2.2, normative)

| SC | Requirement | Design consequence |
|---|---|---|
| 1.4.3 Contrast (AA) | text 4.5:1; large text 3:1 = ≥ 24 px, or ≥ 18.5 px bold (14 pt bold); ratios are **not rounded** (4.499:1 fails) | build every text role pair, in both modes, at ≥ 4.6:1 so token edits do not drop it under; placeholder and disabled-but-readable text count |
| 1.4.11 Non-text (AA) | 3:1 for input borders, toggle states, focus indicators, chart marks needed to understand the data, against adjacent colours | a 1 px hairline input border usually fails; give fields a ≥ 3:1 border or a filled well with a 3:1 edge |
| 1.4.1 Use of colour (A) | colour is never the only cue | links in body text need an underline (or 3:1 against body text plus a hover/focus cue); errors get an icon and text |
| 1.4.4 / 1.4.10 Resize, Reflow (AA) | 200 % text zoom; no 2-D scroll at 320 CSS px wide (or 256 px tall for horizontal text) | never `user-scalable=no` or `maximum-scale` < 2; fixed-height text boxes and `vh` panels break first |
| 1.4.12 Text spacing (AA) | survive line-height 1.5, paragraph spacing 2 em, letter-spacing 0.12 em, word-spacing 0.16 em | no fixed heights on text containers, no clipping `overflow: hidden` on labels |
| 1.4.13 Hover/focus content (AA) | dismissible (Esc), hoverable, persistent | tooltips and `popover="hint"` close on Esc and stay while the pointer moves onto them |
| 2.2.2 Pause (A) | anything that moves, blinks or auto-updates > 5 s and starts with other content needs pause/stop/hide | carousels, marquees, looping hero video: a visible pause control |
| 2.3.1 Flashes (A) | ≤ 3 flashes in any 1 s | no strobe transitions, no flashing alerts |
| 2.4.7 / 2.4.11 Focus (AA) | focus visible; not **entirely** hidden by author content | sticky header height → `scroll-padding-block-start`; cookie bars and chat bubbles must not cover the focused control |
| 2.4.13 Focus appearance (AAA, aim for it) | indicator area ≥ a 2 CSS px perimeter of the control, and ≥ 3:1 between the same pixels focused vs unfocused | 2 px solid outline + 2 px offset in a colour 3:1 against the ground meets it on most surfaces |
| 2.5.7 Dragging (AA) | single-pointer alternative to every drag | sortable lists get move buttons or a menu; maps get +/- and arrow keys |
| 2.5.8 Target size (AA) | 24 × 24 CSS px, or no other target inside a 24 px circle centred on it; inline links in text exempt | icon buttons 24 px minimum with 8 px gaps; primary touch actions 44–48 px |
| 3.2.6 Consistent help (A) | help mechanism in the same relative order on every page | fix the place of contact/chat/FAQ in the shell, not per page |
| 3.3.7 / 3.3.8 (A / AA) | no re-entry of data given earlier in the flow; no cognitive test to log in | prefill or offer "same as billing"; allow paste and password managers; passkeys or email links |
| 4.1.3 Status messages (AA) | results that appear without focus change are announced | design a visible status line for saves, counts and errors, not only a toast |

SC 4.1.1 Parsing is obsolete in 2.2: do not cite it.

### 11.2 Contrast practice

- Measure with the WCAG 2 formula on the rendered colours (`ud-check` does solid backgrounds; check gradients, images and video by picker). OKLCH equal `L` gives similar perceived lightness, not equal WCAG ratios.
- **APCA is advisory only.** It was removed from the WCAG 3 draft in July 2023; the WCAG 3 Working Draft of 10 Sep 2026 still says the contrast algorithm "is yet to be determined". Use it as a second opinion where WCAG 2 misleads (dark mode, thin or very large type): its bronze guidance is about Lc 75 minimum and Lc 90 preferred for body text, Lc 60 other content text, Lc 45 large headings, Lc 30 any text. Ship colours that pass WCAG 2.2 **and** read well by APCA; never label APCA results "WCAG 3".
- `contrast-color()` (Baseline Apr 2026) picks black or white; it does not guarantee 4.5:1 on mid-lightness brand colours. Measure the result.
- Dark mode: text on `oklch(.19 …)` grounds hits 15:1 easily; the failures are secondary text, disabled-but-readable text, borders (1.4.11) and status colours reused from light mode.

### 11.3 Focus, keyboard and structure decisions

- Native first: `<button>`, `<a href>`, `<dialog>` + `showModal()`, `popover`, `<details name>`, `<select>`, invoker `command`/`commandfor` (Baseline Dec 2025), `closedby` (Baseline 14 Dec 2026; older Safari needs a JS backdrop handler). They ship focus, Escape and top-layer behaviour that hand-rolled ARIA gets wrong.
- Design the focus ring as a token (`--focus-width: 2px`, `outline-offset: 2px`, one colour that is 3:1 on every ground including dark mode and brand fills); never remove it without a replacement of equal strength.
- One `<h1>`, no skipped levels in content, landmarks (`header`, `nav`, `main`, `footer`), a skip link when the shell has more than a few Tab stops before content.
- DOM order = visual order. CSS `order`, `grid-auto-flow: dense` and absolute placement that reorder content break keyboard and reading order (1.3.2, 2.4.3); asymmetric grids must keep the source order meaningful.
- Composite widgets (tabs, menus, listboxes, grids) are one Tab stop with arrow keys; in RTL the meaning of Left/Right flips (`../../knowledge/domains/accessibility-a11y/aria-patterns-focus.md`).

### 11.4 User preferences and modes

- `prefers-reduced-motion: reduce`: remove spatial movement, keep instant or opacity-only feedback, never leave entrance-animated content at `opacity: 0`.
- `prefers-contrast: more` (Baseline): strengthen borders, remove translucency and blur, raise secondary text.
- `forced-colors: active` (Windows contrast themes): authored colours are replaced by system colours (`Canvas`, `CanvasText`, `LinkText`, `ButtonText`, `Highlight`, `GrayText`); `box-shadow` and non-`url()` background images are dropped, so state drawn only with shadows or gradients disappears. Keep a real `border` (a `transparent` border becomes visible) and test with `page.emulateMedia({ forcedColors: 'active' })`.
- `color-scheme: light dark` on `:root` so native controls and scrollbars follow the theme; a user toggle overrides `prefers-color-scheme`.

### 11.5 Manual checks no tool replaces

Keyboard-only run of the primary task; 200 % zoom and 320 px reflow; SC 1.4.12 bookmarklet; forced colours; reduced motion; focus under sticky UI; drag alternatives; a screen-reader pass on the target platforms (Arabic voices for Arabic products). Record what ran and what did not; an axe or `ud-check` pass is "no automatically detectable violations", never "accessible".

Sources: WCAG 2.2 Understanding documents for 1.4.3, 2.4.13 and 2.5.8 (https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html, https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html, https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html); WCAG 3 Working Draft 10 Sep 2026 (https://www.w3.org/TR/wcag-3.0/); A. Roselli, "WCAG3 Contrast as of April 2026" (https://adrianroselli.com/2026/04/wcag3-contrast-as-of-april-2026.html); Baseline dates from web-features 3.51.0.
