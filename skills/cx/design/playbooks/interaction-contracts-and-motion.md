# Interaction Contracts and Motion

Load this playbook only when its scope is relevant; routing lives in `../DESIGN.md`. Section numbers are shared across playbooks. Code depth lives in the domains: APG widgets and focus in `../../knowledge/domains/accessibility-a11y/aria-patterns-focus.md`, validation logic in `../../knowledge/domains/forms-validation/MODULE.md`, animation libraries and view-transition code in `../../knowledge/domains/web-animation/MODULE.md`. Baseline dates: web-features 3.51.0 (Dec 2026).

## 6. Interaction architecture and component contracts

Before building an interactive component, write its anatomy, variants, state model, keyboard and focus behaviour, responsive behaviour and error path (`component-contracts.md`). Native HTML first; a custom composite follows the WAI-ARIA APG pattern exactly.

### 6.1 States: decide each one, show each one

Rest, hover (pointer only), focus-visible, pressed, selected/current, disabled, read-only, loading/pending, empty, no results, error, success, partial/stale/offline, permission denied. A component shown only at rest is unfinished.

- Disabled vs unavailable: a disabled control is skipped by Tab and its reason is invisible to keyboard and screen-reader users. When users need to know *why* (a submit waiting for a required field), keep it enabled and explain on activation, or use `aria-disabled="true"` with visible reason text.
- Never reveal information or actions on hover alone (touch and keyboard have no hover).

### 6.2 Feedback timing (numbers to design against)

| Delay | Feedback | Rule |
|---|---|---|
| ≤ 100 ms | pressed state, toggle, local change | feels instant; no spinner |
| 100 ms – 1 s | inline pending state on the control | show it only after ~300 ms so fast responses do not flash (rule of thumb); keep the layout size stable |
| 1 – 10 s | skeleton for known shapes, spinner for actions, both with text | block duplicate submits; keep entered data |
| > 10 s | determinate progress or a stated estimate, cancel, and a way to leave and come back | never a fake percentage |

Success is shown only after the system confirms it. Optimistic UI only where rollback and its error message are designed.

### 6.3 Navigation

Links navigate, buttons act. Current location uses `aria-current="page"`. Route, filters, sort and pagination live in the URL so back, refresh and sharing work. Tabs switch peer panels inside one context; different destinations are links. Menus (`role="menu"`) are for application commands, not site navigation lists. Mobile navigation: a `<dialog>` or `popover` panel with Escape, focus moved in and returned to the toggle.

### 6.4 Dialogs, popovers and overlays

- `<dialog>` + `showModal()` for modal tasks, `popover` for non-modal layers; both render in the top layer (no z-index). Open declaratively with invoker commands: `<button commandfor="d" command="show-modal">`, `command="close"`, `command="toggle-popover"` (Baseline Dec 2025).
- Light dismiss: `popover="auto"` and `<dialog closedby="any">` (`closedby` Baseline 14 Dec 2026; before Safari 27.3 handle the backdrop click in JS). `popover="manual"` for toasts and persistent panels. `popover="hint"` (Baseline 14 Dec 2026) for tooltips that must not close an open auto popover.
- A modal moves focus in (to the first useful control, or the heading with `tabindex="-1"` when the content must be read first), keeps it inside, makes the rest inert, closes with Escape and a visible button, and returns focus to the invoker. Escape or backdrop must never discard typed data without a confirm.
- Position menus and tooltips with CSS anchor positioning (`anchor-name`, `position-anchor`, `position-area`, `position-try-fallbacks: flip-block, flip-inline`), Baseline 8 Dec 2026 (Safari 27); keep a JS positioning fallback while Safari 26 is in the support matrix.
- Animate entry and exit with `@starting-style` and `transition-behavior: allow-discrete` on `display` and `overlay` (Baseline Aug 2024).
- Hover/focus content meets SC 1.4.13: dismissible with Escape, hoverable, persistent.

### 6.5 Forms and validation

Persistent visible labels (placeholder is an example, not a label); required and optional marked in text, not colour alone; format rules stated before input. Validate on blur or submit, never on the first keystroke: `:user-invalid` (widely available May 2026) styles errors only after interaction. On a failed submit keep every valid value, show an error summary linked to each field, and move focus to the summary (long forms) or the first invalid field (short forms); field messages use the same words as the summary. Detail: `information-architecture-and-content.md` §4.3 and the `forms-validation` domain.

### 6.6 Tables and dense data

Real `<table>` markup when headers relate to cells. Text aligned to the reading start, numbers to the end edge with `tabular-nums`, units in the header, not in every cell. Sortable headers expose `aria-sort`; bulk selection shows a count and the actions it enables. Row actions are always visible or in a visible "more" button, never hover-only. Narrow screens: horizontal scroll with a visible edge cue and a sticky first column when users compare rows; cards with repeated labels when they read one record.

### 6.7 System status and recovery

Important results persist inline; a toast is never the only record, and an auto-dismissing toast that carries an error or an action fails keyboard and screen-reader users (it vanishes before they reach it). Reversible destructive actions get undo (5–10 s window, rule of thumb); irreversible ones get a confirmation that names the object and consequence ("Delete workspace 'Northwind' and its 14 projects?"). Every failure preserves context and offers the next action (retry, edit, contact).

## 8. Motion and animation

Motion communicates state, continuity, hierarchy or feedback; it is never a tax on attention. Pick one personality first (`anti-generic-art-direction.md` §6) and derive tokens from it.

### 8.1 Motion tokens

- Durations: immediate feedback 100–160 ms; menus and tooltips 120–220 ms; dialogs and sheets 180–350 ms; large spatial changes only as long as comprehension needs. Exits run ~20–30 % faster than entries (rule of thumb).
- Easing: one standard curve (e.g. `cubic-bezier(.2, 0, 0, 1)`), one exit curve, optionally one spring written with `linear()` (widely available Jun 2026). A custom property holding `linear()` cannot fall back; declare the literal cubic-bezier first on the property where old engines matter. Spring bounce 0–0.15 for UI (Apple: 0 is the versatile default, ~0.3 is clearly bouncy, > 0.4 looks exaggerated); no overshoot on `opacity`.

### 8.2 Rules

- Animate `transform`, `opacity`, `filter`, `clip-path`; never layout properties; never `transition: all`.
- Hover effects only under `@media (hover: hover) and (pointer: fine)`.
- One or two authored moments per surface; the same fade-up on every section is tell T8.
- No scroll hijacking, no persistent parallax, ≤ 3 flashes per second (SC 2.3.1), and a pause control for anything that moves for more than 5 s (SC 2.2.2).
- `prefers-reduced-motion: reduce`: remove spatial movement, keep instant or opacity-only feedback, never leave entrance-animated content invisible.

### 8.3 Platform motion features (Dec 2026)

| Feature | Status | Use for | Guardrail |
|---|---|---|---|
| Same-document View Transitions (`startViewTransition`, `view-transition-name`, `-class`, `match-element`) | Baseline Oct 2025 | tab, filter and list changes; shared-element morphs | feature-detect; restore focus and scroll; skip under reduced motion |
| View transition types (`:active-view-transition-type()`) | Baseline Jan 2026 | forward/back direction | mirror the direction in RTL |
| Cross-document View Transitions (`@view-transition { navigation: auto; }`) | Baseline 8 Dec 2026 (Firefox 162) | MPA page continuity, same origin | keep it short; `<link rel="expect" blocking="render">` (Baseline Dec 2026) only for above-the-fold targets |
| Scroll-driven animations (`animation-timeline: scroll()/view()`) | Baseline Oct 2026 (Firefox 159) | reading progress, reveals tied to position | never gate visibility on it; respect reduced motion |
| `@starting-style`, `transition-behavior: allow-discrete` | Baseline Aug 2024 | entry/exit of dialogs, popovers, `display` toggles | test the close path with Escape |
| `interpolate-size` / `calc-size()` | Chromium only | animating to `height: auto` | progressive enhancement |
| Element-scoped view transitions, scroll-state queries | Chromium only | local morphs, stuck-header styling | decoration only |

Every feature keeps history behaviour and a no-animation path. Disable view transitions under reduced motion:

```css
@media (prefers-reduced-motion: reduce) {
  ::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*) { animation: none !important; }
}
```
