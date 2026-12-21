# Accessibility engineering (WCAG 2.2 AA)

> Load when: making UI usable with keyboard, screen readers, zoom or voice control; WCAG 2.2 / EN 301 549 / European Accessibility Act (EAA) / ADA audits, VPAT/ACR, accessibility statements; ARIA roles and APG widgets (combobox, tabs, menu, dialog, grid, tree); focus management; live regions, `ariaNotify`; axe-core, `@axe-core/playwright`, `toMatchAriaSnapshot`, eslint-plugin-jsx-a11y; NVDA/JAWS/VoiceOver/TalkBack, Arabic screen readers. Skip when: visual polish only (`../css-design-systems/MODULE.md`), form validation logic (`../forms-validation/MODULE.md`), motion (`../web-animation/MODULE.md`). Pairs with: `../frontend/MODULE.md`, `../arabic-rtl-i18n/MODULE.md`, `../testing/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Component source of truth: native elements, a headless library (React Aria Components, Radix, Ark, Headless UI, Angular CDK) or hand-rolled ARIA. Hand-rolled combobox/menu/grid = first audit target.
2. Root: `<html lang>` present and correct per locale; `dir` set by `../arabic-rtl-i18n/MODULE.md`; one `<main>`, landmarks, heading outline (`h1` once, no skipped levels in content).
3. Focus: global `outline: none`/`outline-hidden` without a `:focus-visible` replacement; sticky headers/cookie bars that cover focused items (2.4.11); route-change focus handling in SPAs.
4. `grep -rnE "onClick=|@click|on:click" src | grep -E "<(div|span|li|td|img)"`: click handlers on non-interactive elements.
5. Existing automation: axe in Playwright/Vitest, eslint-plugin-jsx-a11y (6.10.2), Storybook a11y addon, Lighthouse. Read the disabled rules list: suppressed rules hide debt.
6. Legal target: EU market with consumer e-commerce/banking/e-books/transport/telecoms = EAA; public sector = national laws on EN 301 549; US = ADA/Section 508. Note who signs the accessibility statement.

## Defaults
| Choice | Default (verified 2026-12) | Deviate when |
|---|---|---|
| Conformance target | WCAG 2.2 AA (W3C Rec 2023-10-05); EU: EN 301 549 v4.1.1 (published 2026-09-02, adopts WCAG 2.2 AA; OJEU citation expected 2027-01-22) | contract names 2.1 AA: still build to 2.2, report against 2.1. US public entities: ADA Title II rule = WCAG 2.1 AA by 2027-04-26 (population >= 50k) / 2028-04-26 (smaller, special districts) after DOJ's 2026-04-20 interim extension |
| Widgets | Native HTML first (`button`, `a href`, `dialog`, `details`, `select`, `input type`), then a headless library with APG behaviour (React Aria Components 1.23) | none of these fit: hand-roll from the APG pattern and test with 2 screen readers |
| Modal | `<dialog>` + `showModal()` or `command="show-modal"` invokers (Baseline 2025-12); `closedby="any"` for light dismiss (Baseline 2026-12-14) | must support Safari < 27.3: handle backdrop click in JS |
| Announcements | Visible status text + `role="status"` region that exists before updates; `ariaNotify()` (Baseline newly 2026-09-14: Chrome 141, Firefox 150, Safari 27) with the region as fallback | assertive only for errors that block the task |
| Hover cards / tooltips | `popover` + anchor positioning, opened on focus as well as hover; `interestfor` invokers are Chrome-only (not Baseline) | content needed to act: make it a click-opened popover |
| Target size | 24x24 CSS px minimum (2.5.8); 44x44 for primary touch actions | inline links in text are exempt |
| Focus indicator | `:focus-visible` outline >= 2px, 3:1 against adjacent colours, `outline-offset: 2px` | never remove without an equal replacement |
| Automated gate | `@axe-core/playwright` 4.14 with tags `wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa` per route and per opened state | component library: Storybook + axe per story |
| Structure test | Playwright `toMatchAriaSnapshot` (role + name tree) on key screens | static pages: axe only |
| Screen reader matrix | NVDA + Firefox/Chrome, VoiceOver + Safari (macOS, iOS), TalkBack + Chrome; JAWS + Chrome for enterprise | Arabic product: add Arabic voices on each (`screen-readers-arabic.md`) |

## Rules
1. Use the native element that has the behaviour; ARIA only adds semantics, never keyboard support. WebAIM Million 2026: pages with ARIA averaged 59.1 errors vs 42 without.
2. Every interactive element has an accessible name that contains its visible label text, starting with it (2.5.3 Label in Name), because voice users say what they see.
3. Icon-only buttons and links get a name (`aria-label`, visually hidden text, or `<title>` in the SVG with `role="img"`); decorative SVG/icons get `aria-hidden="true"` and `focusable="false"`. Empty buttons are on 30.6% of home pages.
4. Never put `aria-hidden="true"` on, or around, a focusable element; use `inert` to hide a subtree from both focus and the tree.
5. Keyboard: everything operable with Tab/Shift+Tab, Enter/Space, Esc, arrows inside composites. No positive `tabindex`; composites (tabs, menus, listboxes, grids, toolbars) are ONE tab stop with roving `tabindex` or `aria-activedescendant`.
6. Focus is visible (2.4.7), never fully hidden by sticky UI (2.4.11: add `scroll-padding-block` equal to sticky header height), and moved deliberately: into opened dialogs, back to the opener on close, to the new `h1` or main on SPA route change, to the error summary or first invalid field on failed submit.
7. Text contrast 4.5:1 (3:1 for >= 24px, or >= 18.66px bold); UI parts and focus rings 3:1 (1.4.11). Low contrast text is the #1 failure (83.9% of home pages).
8. Content reflows at 320 CSS px wide and 400% zoom without two-dimensional scrolling (1.4.10); never block zoom (`user-scalable=no`, `maximum-scale=1`).
9. Status changes the user did not focus (cart count, "saved", search result count) are announced through a live region or `ariaNotify`, at most one message per user action, and never steal focus.
10. Dragging always has a single-pointer alternative (2.5.7): sortable lists get move buttons or a menu; sliders accept clicks and arrows.
11. Authentication allows paste and password managers and avoids puzzles (3.3.8): no `onPaste` blocking, `autocomplete="current-password"`/`"one-time-code"`, no cognitive CAPTCHA without an alternative.
12. Help links/chat appear in the same relative order on every page (3.2.6); data entered earlier in a flow is prefilled or selectable (3.3.7).
13. Motion: honour `prefers-reduced-motion` and give a pause control for anything moving > 5 s (2.2.2); details in `../web-animation/MODULE.md`.
14. Automated passes are never a conformance claim: axe finds a subset. Report "no automatically detectable violations" plus what was tested by hand.

**Expert moves.**
- Build the accessibility tree first: write the `toMatchAriaSnapshot` YAML for a screen before styling it; the role/name tree is the contract.
- Pick roving tabindex for lists the user scans (tabs, toolbar, radio group) and `aria-activedescendant` when focus must stay in a text input (combobox, editable grid).
- Treat `aria-live` regions as infrastructure: mount one polite and one assertive region at app root at load, then change text; a region inserted together with its text is usually silent.
- On SPA navigation focus the page `h1` with `tabindex="-1"` and update `document.title`; announce only if focus cannot move.
- Size hit areas with a pseudo-element (`::after { inset: -8px }`) instead of growing the visual icon, keeping 24px spacing to neighbours.
- In RTL, Left/Right arrow meaning flips for horizontal composites (tabs, sliders, menubars): map keys by `getComputedStyle(el).direction`, not by key name.
- Test with 400% zoom plus a 320px viewport and with Windows forced colours (`@media (forced-colors: active)`): borders drawn with `box-shadow` or background images vanish there.
- Budget a manual screen-reader pass per release on the 3-5 money paths (sign-in, search, checkout, account) rather than per page.

## Patterns
**Accessible icon button and toggle**
```tsx
<button type="button" aria-pressed={on} onClick={toggle} className="size-11 grid place-items-center">
  <svg aria-hidden="true" focusable="false">{/* icon */}</svg>
  <span className="sr-only">{t('mute')}</span>
</button>
```
Name stays constant ("Mute") while `aria-pressed` carries state; do not also swap the label to "Unmute".

**Live region mounted at startup + ariaNotify upgrade**
```ts
// <div id="sr-status" role="status" class="sr-only"></div> rendered in the root layout
export function announce(msg: string) {
  const d = document as Document & { ariaNotify?: (m: string, o?: { priority?: 'normal' | 'high' }) => void };
  if (d.ariaNotify) return d.ariaNotify(msg);
  const el = document.getElementById('sr-status')!;
  el.textContent = ''; requestAnimationFrame(() => { el.textContent = msg; });
}
```

**Route change focus (React Router / Next client navigation)**
```tsx
useEffect(() => { const h = document.querySelector<HTMLElement>('main h1');
  h?.setAttribute('tabindex', '-1'); h?.focus({ preventScroll: false }); }, [pathname]);
```

**Sticky header vs focus (2.4.11)**: `html { scroll-padding-block-start: var(--header-h); }` plus `scroll-margin-block-start` on anchored targets.

**Disclosure without ARIA**: `<details name="faq"><summary>…</summary>…</details>` gives keyboard, state and find-in-page; `name` makes an exclusive accordion.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Keyboard users cannot reach a control | `div`/`span` with `onClick`, `a` without `href` | `<button type="button">` or `<a href>` |
| Focus ring invisible | `outline: none` / Tailwind `outline-hidden` on `:focus` | `:focus-visible` ring 2px, 3:1, offset |
| Screen reader says "button" only | icon without name, SVG not hidden | `sr-only` text or `aria-label`; `aria-hidden` on SVG |
| VoiceOver reads hidden menu items | off-screen panel only `opacity:0`/`translate` | `hidden`, `inert`, or `display:none` when closed |
| Focus lands behind a modal | custom overlay, no trap, background not inert | `<dialog>.showModal()`; restore focus to opener |
| Nothing announced after "Add to cart" | live region rendered with the message, or toast only visual | persistent `role="status"` region; `ariaNotify` |
| Tab order jumps around | positive `tabindex`, CSS `order`/grid reordering | DOM order = visual order; remove positive values |
| Page unusable at 200%+ zoom | fixed heights, `vh` containers, zoom disabled | intrinsic sizing, `min-height`, allow zoom |
| Voice control "click Search" fails | `aria-label="Submit query"` differs from visible "Search" | name starts with the visible text |
| Arabic page read in English voice | `lang="en"` default or missing | `<html lang="ar">`; `lang="en"` on English spans |
| axe passes, users still blocked | dynamic states never scanned | scan after opening menus/dialogs; manual SR pass |
| Combobox announces nothing while typing | `aria-activedescendant` points to unmounted or id-less option | stable ids; `aria-expanded`, `aria-controls` on the input |
| Reader says "button" but Tab never reaches it | `role="button"` on a `span`/`div`/`li` without `tabindex` | native `<button>`; else `tabIndex={0}` + Enter/Space |
| Label on a `div` is never spoken | `aria-label` on a generic element (prohibited in ARIA 1.2) | visible/sr-only text, or a role that takes a name (`img`, `group`, `region`) |

## Security
- Accessible CAPTCHAs: offer a non-cognitive path (passkeys, email link, invisible risk scoring); never audio-only plus image-only.
- Do not leak private data into `aria-label`/`title` that screen readers and DOM scrapers read even when visually masked (full card or ID numbers).
- Overlay widgets ("accessibility toolbars" injected by third-party script) add a script supply-chain risk and do not create conformance; fix the source.
- General controls: `../security/MODULE.md`.

## Performance
- Large live trees: virtualised lists keep `aria-setsize`/`aria-posinset` so screen readers announce "item 40 of 500".
- `inert` and `content-visibility: auto` keep off-screen DOM cheap without hiding it from find-in-page; `hidden="until-found"` is not Baseline (Chrome, Firefox only).
- Hydration gaps: buttons rendered before JS must work (form posts, links) or be disabled with a reason; an inert-looking button that ignores clicks during hydration fails keyboard and SR users first.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Static lint | `npx eslint .` with `jsxA11y.flatConfigs.recommended` (React) or `eslint-plugin-vuejs-accessibility` | PASS/FAIL |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain accessibility-a11y` | findings to fix or justify |
| Axe per route and state | Playwright + `new AxeBuilder({ page }).withTags([...]).analyze()`; `expect(violations).toEqual([])` | PASS/FAIL; NOT_RUN(unavailable) without a browser |
| Design gate | `node "${CLAUDE_SKILL_DIR}/design/scripts/ud-axe.mjs" http://localhost:3000 --widths 1365,390` | PASS/FAIL |
| Accessibility tree | `await expect(page.getByRole('main')).toMatchAriaSnapshot(...)` | PASS/FAIL |
| Keyboard path | Playwright: only `page.keyboard.press('Tab'/'Enter'/'Escape')` completes the main flow; assert `document.activeElement` after dialog close | PASS/FAIL |
| Zoom/reflow | viewport 320x800 + `page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)` | PASS/FAIL |
| Contrast and forced colours | axe `color-contrast`; `page.emulateMedia({ forcedColors: 'active' })` + screenshot | PASS/FAIL |
| Screen readers | manual script in `testing-and-compliance.md` | report by hand; never claim unrun |

## Review checklist
- [ ] Native elements; no click handlers on non-interactive elements.
- [ ] Every control has a name containing its visible label; icons hidden from AT.
- [ ] Composites are one tab stop with arrow keys (direction-aware in RTL).
- [ ] Focus visible, not obscured, moved on dialog open/close, route change, failed submit.
- [ ] Contrast 4.5:1 / 3:1; works in forced colours; zoom allowed; reflows at 320px.
- [ ] Dynamic results announced once via a pre-mounted region or `ariaNotify`.
- [ ] Targets >= 24px; drag has a click alternative; paste and password managers allowed.
- [ ] `lang` correct on root and on foreign-language runs.
- [ ] Axe clean on every route and opened state; aria snapshot updated deliberately.

## Go deeper
- `aria-patterns-focus.md`: open for APG widget recipes (combobox, menu button, tabs, listbox, grid, tree, toast, dialog), roving tabindex vs activedescendant code, focus restoration and SPA focus rules.
- `screen-readers-arabic.md`: open for the screen reader matrix and key commands, what each reader really announces, Arabic/RTL voices, `lang` switching, digits and tashkeel, Arabic test script.
- `testing-and-compliance.md`: open for axe/Playwright CI setup and fixture, aria snapshots, manual audit script, EAA scope and dates, EN 301 549, accessibility statements and ACR/VPAT.

## Sources
- https://www.w3.org/WAI/standards-guidelines/wcag/new-in-22/
- https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html
- https://www.w3.org/WAI/ARIA/apg/patterns/
- https://webaim.org/projects/million/ (2026 report: 56.1 errors per home page, 95.9% with detected failures)
- https://www.federalregister.gov/documents/2026/04/20/2026-07663/extension-of-compliance-dates-for-nondiscrimination-on-the-basis-of-disability-accessibility-of-web
- https://playwright.dev/docs/accessibility-testing
- https://playwright.dev/docs/aria-snapshots
- https://web.dev/blog/web-platform-04-2026
- https://caniuse.com/mdn-api_document_arianotify
- https://www.deque.com/blog/en-301-549-v4-1-1-is-final-what-changed-what-it-means-and-what-you-should-do/
- https://www.consilium.europa.eu/en/policies/accessibility-goods-services/
- https://www.legislation.gov.uk/eudr/2019/882/body/adopted/data.pdf
- web-features 3.51.0 Baseline data (Apache-2.0): https://registry.npmjs.org/web-features/
