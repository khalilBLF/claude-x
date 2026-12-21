# ARIA widget recipes and focus management

> Read when: building or fixing a composite widget (combobox/autocomplete, menu button, tabs, listbox, grid, tree, toolbar, toast, carousel, dialog) by hand or reviewing a headless library's output; focus is lost, trapped or invisible; SPA route changes; deciding between roving tabindex and `aria-activedescendant`. Verified: 2026-12-21.

## First decide: do you need ARIA at all
| Need | Use | Why not ARIA |
|---|---|---|
| Show/hide section, FAQ | `<details>/<summary>` (+ `name` for one-open accordion) | state, keyboard, find-in-page built in |
| Modal question | `<dialog>` + `showModal()` | top layer, inert background, Esc, focus return |
| Dropdown of links or actions | `popover` + `popovertarget` button | light dismiss and expanded state wired by browser |
| Pick one of few options | `<select>` or radio group (`fieldset` + `legend`) | mobile pickers, typeahead, SR support for free |
| On/off setting | `<input type="checkbox" role="switch">` | native checked state, label click |
| Navigation menu of a site | `<nav>` + list of links + disclosure buttons | APG "menu" role is for app command menus, not site nav |
Hand-roll only what remains: combobox with async results, tabs, tree, grid, multi-select listbox, toolbar.

## Composite focus: two models
| | Roving tabindex | `aria-activedescendant` |
|---|---|---|
| DOM focus | moves to each item (`tabindex="0"` on current, `-1` on others) | stays on container or input |
| Use for | tabs, toolbar, radio group, menu, tree, grid cells | combobox (focus must stay in the text box), large virtual lists |
| Scroll into view | automatic with `focus()` | you must call `scrollIntoView({ block: 'nearest' })` |
| Pitfall | forgetting to remember last active item on re-entry | referenced id not in DOM (virtualised) = silent |

```ts
// Roving tabindex for a horizontal composite, direction-aware
function onKey(e: KeyboardEvent, items: HTMLElement[], i: number) {
  const rtl = getComputedStyle(e.currentTarget as Element).direction === 'rtl';
  const next = rtl ? 'ArrowLeft' : 'ArrowRight', prev = rtl ? 'ArrowRight' : 'ArrowLeft';
  let j = i;
  if (e.key === next) j = (i + 1) % items.length;
  else if (e.key === prev) j = (i - 1 + items.length) % items.length;
  else if (e.key === 'Home') j = 0; else if (e.key === 'End') j = items.length - 1; else return;
  e.preventDefault();
  items[i].tabIndex = -1; items[j].tabIndex = 0; items[j].focus();
}
```

## Recipes (APG behaviour, condensed)
**Tabs.** `role="tablist"` (+ `aria-label`), `role="tab"` buttons with `aria-selected`, `aria-controls`; panels `role="tabpanel"` + `aria-labelledby` + `tabindex="0"` when the panel has no focusable content. Arrows move between tabs; activation on focus only when panels render instantly (no fetch), else manual activation with Enter/Space.

**Menu button (app actions).** Button `aria-haspopup="menu"`, `aria-expanded`, `aria-controls`; `role="menu"` with `role="menuitem"` children; Enter/Space/ArrowDown open and focus first item, ArrowUp opens on last; typeahead by first letter; Esc closes and returns focus to the button; Tab closes and moves on. Never put form inputs or headings inside `role="menu"`.

**Combobox with listbox popup.** Input `role="combobox"`, `aria-expanded`, `aria-controls="lb"`, `aria-autocomplete="list"`, `aria-activedescendant` = highlighted option id; popup `role="listbox"` with `role="option"` + `aria-selected`. Down opens/moves, Enter selects, Esc closes then clears, Alt+Down opens without moving. Announce result counts politely after debounce ("12 results"), not on every keystroke. Keep options mounted while highlighted.

**Listbox (multi-select).** `aria-multiselectable="true"`; Space toggles, Shift+arrows extend; expose selection with `aria-selected` on every option (true or false), not only on selected ones.

**Grid (interactive table).** Use only when cells are interactive (spreadsheet, date picker); plain data stays `<table>`. One tab stop, arrows move cell focus, Enter/F2 edit mode, Esc leaves edit mode. Sortable column headers: `<button>` inside `th` with `aria-sort` on the `th`.

**Tree.** `role="tree"` / `treeitem` with `aria-expanded` on parents, `aria-level/setsize/posinset` when lazily loaded; Right opens or moves to child, Left closes or moves to parent (flip in RTL).

**Toast / snackbar.** Render text into the pre-mounted polite region; keep visible >= 5 s and pause on hover/focus (2.2.1); an action in a toast also exists elsewhere (keyboard users cannot reach a vanished toast). Errors that block the task go inline, not in a toast.

**Carousel.** Auto-rotation stops on hover, focus and with a visible pause button (2.2.2); slides are `role="group"` + `aria-roledescription="slide"` + "3 of 7" labels; hidden slides `inert`.

**Dialog.** Prefer `<dialog>`. Initial focus: the first field, or the least destructive button for confirmations, or the dialog itself (`tabindex="-1"`) for long content. `aria-labelledby` its heading. On close return focus to the invoker; if it no longer exists (deleted row), focus the next logical item or the list heading.

## Focus rules that catch most bugs
1. Never `focus()` on mount of every component; only on user-caused context changes (open, close, navigate, submit error).
2. Removed element had focus? Move focus before removal (delete row, close panel), else focus falls to `body` and SR users restart from the top.
3. Visible focus ring must survive `overflow: hidden` clipping and dark mode; `outline` beats `box-shadow` because forced-colours mode keeps outlines.
4. Do not trap focus outside true modals; non-modal popovers close on Tab-out or let Tab continue.
5. Skip link as the first focusable element targeting `main` with `tabindex="-1"`.
6. Disabled controls: native `disabled` removes them from tab order and from SR browse discovery in some readers; for submit buttons prefer `aria-disabled="true"` + an explanation, so users learn why.

## Names and descriptions
- Name priority: `aria-labelledby` > `aria-label` > native label/content > `title`. Use `aria-labelledby` to reuse visible text, keeping translations in one place.
- `aria-describedby` for hints and errors (read after the name and role); `aria-errormessage` support is still uneven across readers: pair it with `aria-describedby`.
- Do not stuff role or state into names ("button to close", "selected tab"); readers add them.
- `aria-label` on a `div`/`span` without a role is ignored by most readers.

## Live regions in practice
- Region must exist in the DOM before content changes; changing `textContent` (not `innerHTML` of a large tree) is most reliable.
- `role="status"` = polite, `role="alert"` = assertive; do not add `aria-live` to the same element again.
- Clear then set (one frame apart) to repeat the same message.
- `ariaNotify(message, { priority: 'high' })` queues speech without DOM; Baseline newly available 2026-09-14 (Chrome/Edge 141, Firefox 150, Safari 27, web-features 3.51): keep the DOM region as fallback for older engines.
- One announcement per user action; a debounced search announces only the final count.

## Sources
- https://www.w3.org/WAI/ARIA/apg/patterns/
- https://web.dev/blog/web-platform-04-2026
- https://caniuse.com/mdn-api_document_arianotify
- https://www.w3.org/WAI/standards-guidelines/wcag/new-in-22/
