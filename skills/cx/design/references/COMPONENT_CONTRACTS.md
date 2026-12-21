# Component Contracts

A reusable component is not just a visual rectangle. It is a semantic, behavioral, responsive, and stateful contract.

## 1. Component specification template

```text
COMPONENT:
PURPOSE / USER OUTCOME:
WHEN TO USE:
WHEN NOT TO USE:
ANATOMY:
SEMANTIC ELEMENTS:
ACCESSIBLE NAME / ROLE / VALUE:
VARIANTS:
STATE MODEL:
KEYBOARD MODEL:
FOCUS ENTRY / EXIT / RESTORATION:
SCREEN-READER ANNOUNCEMENTS:
VALIDATION / ERROR / RECOVERY:
RESPONSIVE BEHAVIOR:
TOUCH / POINTER BEHAVIOR:
RTL / MIXED-DIRECTION BEHAVIOR:
REDUCED-MOTION BEHAVIOR:
FORCED-COLORS BEHAVIOR:
CONTENT LENGTH / LOCALIZATION LIMITS:
TEST SCENARIOS:
KNOWN LIMITATIONS:
```

### Filled example (shape to copy, not content)

```text
COMPONENT:            FAQ accordion
PURPOSE:              scan questions, open one answer, deep-link to it
WHEN NOT TO USE:      content users must compare side by side (use a table) or read in full (plain sections)
SEMANTIC ELEMENTS:    <details name="faq" id="q-refunds"><summary>Question text</summary>…</details>
                      (no heading inside <summary>: some screen readers drop it; put a heading above each group)
                      (name = exclusive group, Baseline Sept 2024; find-in-page and #fragment navigation
                      open a closed <details> in Chromium per the HTML spec: verify the other engines you support)
ACCESSIBLE NAME:      the summary text; expanded/collapsed comes from <details>, no ARIA added
KEYBOARD:             Tab to each summary, Enter/Space toggles; no arrow keys (it is not a tab list)
FOCUS:                stays on the summary when toggled
STATES:               closed, open, hover (pointer only), focus-visible, one-open-at-a-time
RESPONSIVE:           full width under 600 px; 70ch max measure for answers
RTL:                  marker sits at inline-start (::marker / logical padding); chevron flips with :dir(rtl)
REDUCED MOTION:       height animation (interpolate-size, Chromium only) disabled; instant open
FORCED COLORS:        summary keeps a 1px border in ButtonText; marker visible
CONTENT LIMITS:       question ≤ 2 lines at 320 px in Arabic and French
TESTS:                keyboard toggle, exclusive open, hash deep link, 320 px Arabic, forced colours
```

## 2. State inventory

Include only states relevant to the component, but explicitly decide whether each applies.

| State | Questions |
|---|---|
| Rest | Is the purpose and affordance clear? |
| Hover | Is this a pointer enhancement rather than the only way to reveal information? |
| Focus-visible | Is focus apparent and unobscured? |
| Pressed / active | Is activation acknowledged without confusing it with selection? |
| Selected / current | Is state programmatically exposed and visually distinct? |
| Disabled | Is the reason or alternative clear? Could an unavailable action instead be explained? |
| Loading | Is the current operation clear? Is duplicate submission prevented? |
| Success | Is completion, next step, and persistence clear? |
| Error | Is the issue identified with a useful recovery action? |
| Empty | Is the absence of data explained, with a relevant next step? |
| Expanded / collapsed | Is state exposed and keyboard operation predictable? |
| Offline / stale | Is data freshness or connectivity limitation clear where relevant? |

## 3. Common component rules

### Buttons

- Use a native `<button>` for actions and `<a>` for navigation.
- Define one primary action per task region; secondary and destructive actions should not compete visually.
- Make the full intended hit area interactive. Do not make a decorative container appear clickable.
- Prevent duplicate submissions while a request is pending; preserve the user's entered data after recoverable failure.
- A destructive action needs a clear label and an appropriately placed confirmation or undo strategy based on reversibility and impact. Do not add confirmation to every low-risk action.

### Forms

- Every field has a persistent programmatic label; placeholders are hints, not labels.
- State required/optional status before submission where practical.
- Use the right input type, autocomplete token, and input mode.
- Explain constraints before error where they are non-obvious.
- Validate at a point that helps users recover without interrupting typing. Avoid error messages before the user has had a reasonable chance to enter a value.
- On submit failure, preserve valid input, summarize errors, associate field errors, and move focus or announce the error summary intentionally.
- For asynchronous validation, expose pending and result states without announcing every keystroke.

### Dialogs and popovers

- Prefer native or established accessible primitives over custom role-only widgets.
- A modal dialog needs an accessible name, appropriate focus placement, contained keyboard navigation, a close path, and focus restoration.
- A non-modal popover must not unexpectedly trap focus. Hover/focus-triggered supplementary content must meet applicable WCAG content-on-hover-or-focus behavior, including dismissibility, hoverability, and persistence.
- Do not cover focused controls with sticky or persistent author-created content.

### Menus, tabs, and comboboxes

- Follow the keyboard model from the relevant WAI-ARIA Authoring Practices Guide pattern when using a custom widget.
- Do not use ARIA roles to make an arbitrary `div` behave like a widget without implementing its keyboard and state behavior.
- Use tabs only when they switch peer panels in a single context; use links when changing location or route.
- Keep focus, selection, and activation semantics distinct.

### Tables and data views

- Use semantic table markup for tabular data, with headers associated to cells.
- Provide a clear empty, loading, stale, and error state.
- Keep sorting state and direction announced; preserve access to row actions at narrow widths.
- Avoid turning a table into cards if doing so destroys comparisons or header relationships; choose a mobile adaptation based on task.

## 4. Acceptance tests

Each component contract should produce at least:

- One happy-path interaction.
- One keyboard-only path.
- One error/recovery path if errors can occur.
- One disabled/loading/empty state if applicable.
- One narrow viewport state.
- One RTL or long-localization state where the product supports it.
- One reduced-motion/forced-colors check where relevant.

A component is not “done” because its default screenshot looks correct.

## 5. ARIA and pattern references

- WAI-ARIA Authoring Practices Guide: https://www.w3.org/WAI/ARIA/apg/
- WCAG 2.2: https://www.w3.org/TR/WCAG22/
- MDN ARIA: https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA
