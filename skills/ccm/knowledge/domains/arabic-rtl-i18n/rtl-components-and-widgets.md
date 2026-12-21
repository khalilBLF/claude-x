# RTL inside components: libraries, portals, scroll, keyboard, canvas, editors, email

> Read when: the page is `dir="rtl"` but a component still renders or behaves LTR: UI kits (MUI, Radix/shadcn, Ant Design, Mantine), dialogs/popovers/portals, carousels, sliders, tabs and menus driven by arrow keys, horizontal scrollers, virtualized lists, charts, canvas/SVG text, rich-text and code editors, maps, date pickers, HTML email, animations and gestures. Markup basics, Intl, plurals and mirroring rules live in MODULE.md; plain-text bidi, search and input in `text-search-input.md`; PDFs and native mobile in `print-pdf-mobile.md`. Verified: 2026-12-19 (MDN scrollLeft and getTextInfo, MUI RTL guide, Radix Direction Provider, Embla options, Chart.js legend docs).

## Why components break when the page is right
`dir` on `<html>` fixes CSS layout, but three things do not inherit it:
1. **JavaScript that computes geometry** (carousels, sliders, virtual scrollers, drag handles, tooltips) uses `left`, `clientX`, `scrollLeft` and assumes LTR.
2. **Keyboard handlers** map ArrowRight to "next". In RTL, "next" is ArrowLeft for horizontal widgets (WAI-ARIA APG reverses horizontal arrow keys in RTL); vertical keys and Home/End do not change.
3. **Portals** render under `document.body` and lose an ancestor `dir` set on a subtree (MUI notes that portaled components such as Dialog do not inherit `dir` from their parents).

## Getting direction right in code
- Read direction from the element, not the language: `getComputedStyle(el).direction` (or `el.matches(':dir(rtl)')`) handles embedded LTR widgets inside RTL pages.
- From a locale tag: `(loc.getTextInfo?.() ?? loc.textInfo)?.direction` with `loc = new Intl.Locale(tag)` (Node 22.24 has only the `textInfo` getter, checked 2026-12-21), falling back to a list `ar fa he ur ps sd ckb yi dv ug`. Never `tag.startsWith('ar')` scattered through code: one `dirOf(locale)` helper.
- Keep one source of truth: the locale provider sets `<html dir>`, and UI-kit providers receive the same value (below). Mismatch = mirrored CSS with LTR keyboard and popover logic.

## UI kits: what each needs (2026)
| Kit | What to do | Trap |
|---|---|---|
| MUI (`@mui/material`) | `dir="rtl"` on `html`; `createTheme({ direction: 'rtl' })`; Emotion cache with `prefixer` + `rtlPlugin` from `@mui/stylis-plugin-rtl` (styled-components: `StyleSheetManager stylisPlugins`) | Without the stylis plugin, `sx`/styled physical properties stay LTR; keep a rule physical with `/* @noflip */`; Dialog/Popover need `dir` again via portals |
| Radix primitives (and shadcn/ui on top) | Wrap the app in `Direction.Provider dir={dir}` | Primitives take direction from the provider/prop, so Tabs, Slider, Menu, RadioGroup keyboard and Slider fill stay LTR without it; shadcn source uses Tailwind classes you own: replace `ml-/mr-/left-/right-` with logical utilities |
| Ant Design | `ConfigProvider direction="rtl"` | Also pass the locale; some third-party Ant add-ons ignore the provider |
| Mantine | `DirectionProvider` plus `dir` on `html` | Same portal caveat for modals |
| Headless/own components | Logical CSS + direction-aware JS (sections below) | Unit-test keyboard nav in both directions |
Rule of thumb: CSS-in-JS kits need a build-time flip plugin; utility-CSS kits need logical utilities; every kit with keyboard logic needs the provider.

## Horizontal scrolling, carousels, virtualization
- `scrollLeft` in RTL: 0 at the start (rightmost) and increasingly **negative** toward the end (CSSOM View, all current engines). Code that clamps `scrollLeft >= 0` or computes progress as `scrollLeft / max` breaks. Normalize: `const pos = isRtl ? -el.scrollLeft : el.scrollLeft`.
- Prefer `scrollBy({ left: isRtl ? -dx : dx })` or `el.scrollIntoView({ inline: 'start' })` (logical) over writing `scrollLeft`.
- CSS scroll-snap carousels follow `dir` for free; JS carousels need the option: Embla `direction: 'rtl'` **and** `dir="rtl"` on the container (both required); Swiper reads `dir="rtl"` on its container. Swipe-to-next is a swipe toward the right in RTL.
- Horizontal virtualizers (TanStack Virtual and similar): offsets are computed from `scrollLeft`; check the library's RTL flag and test that the first item renders at the right edge after mount and after resize.
- Pointer math: in RTL a slider value is `(rect.right - e.clientX) / rect.width`; drag deltas invert. Using `inset-inline-start` for the thumb keeps CSS right, but the value calculation must still flip.

## Popovers, tooltips, menus
- Placement libraries distinguish side and alignment. Floating UI's `-start/-end` alignment follows RTL; sides `left`/`right` are physical: compute `side = isRtl ? 'left' : 'right'` for "trailing" submenus.
- Submenus open toward the inline end (left in RTL); the chevron that marks them mirrors.
- CSS anchor positioning has logical keywords (`position-area: inline-end`, `span-inline-start`): prefer them over `left`/`right` areas.

## Keyboard and focus
- Horizontal roving tabindex (tabs, toolbars, menubar, radio groups, carousels): swap ArrowLeft/ArrowRight in RTL. Grids: column movement swaps, row movement does not.
- Text inputs: the browser already moves the caret in visual order; never re-implement arrow handling in inputs.
- Shortcuts with physical meaning (`[` / `]` for previous/next) are a product decision; keep them, but label them in the help screen.

## Canvas, SVG, WebGL text
- Canvas 2D: set `ctx.direction = 'rtl'` (or `'inherit'` from the canvas element) and `ctx.textAlign = 'start'`; shaping works, but you own bidi of mixed runs: draw labels with isolate marks or measure runs separately.
- SVG `<text>`: add `direction="rtl"` / `unicode-bidi` as needed and `text-anchor="start"`; `text-anchor` follows the text direction, so `end` aligns left in RTL.
- WebGL/game text (signed-distance-field fonts, bitmap fonts) usually has no shaping: Arabic appears as disconnected isolated letters. Shape with a HarfBuzz build (harfbuzzjs) or render text to a 2D canvas texture first; never ship unshaped Arabic glyph strings.
- Charts: keep time and numeric axes LTR (MODULE mirroring table); right-align legends and tooltips text. Chart.js has `plugins.legend.rtl` and `textDirection`; check the tooltip page for its equivalents. Category bar charts may read right-to-left on request (axis `reverse`), and the y-axis then moves to the right.

## Rich-text and code editors
- Set direction per block, not per editor: each paragraph gets `dir="auto"` (or the editor's per-node direction) so an Arabic note with an English line renders both correctly. A single `dir="rtl"` on the editor root right-aligns English paragraphs and scrambles punctuation.
- Store the chosen direction in the document model when the user sets it explicitly; auto-detect only for unset blocks.
- Code editors: code stays LTR. CodeMirror 6 can detect direction per line (`EditorView.perLineTextDirection`) for Arabic comments/strings; Monaco's RTL support is limited, so keep Arabic content outside it or accept LTR lines.
- Markdown preview: render with `dir="auto"` on block elements; code blocks forced `dir="ltr"`.

## Forms widgets that need explicit direction
- Date/time pickers, phone inputs with country selects, OTP fields: pass `dir`/locale props; OTP and phone digits stay LTR even inside RTL forms (MODULE rule 4). Calendar grids mirror (week starts on the right); the month arrows mirror too.
- Input masks (`dd/mm/yyyy`) on an RTL field: put the input itself in `dir="ltr"` and the label RTL.
- Number steppers: minus on the inline start, plus on the inline end, both directions.

## Animations and gestures
- `translateX` values do not flip: drive slide-in from the inline start with a sign (`x: isRtl ? 40 : -40`) or with logical CSS (`inset-inline-start` transitions, `@starting-style` with logical properties).
- `transform-origin: left` and `background-position: left` are physical; use `:dir(rtl)` overrides.
- Swipe-back gestures and drawers: the drawer slides from the inline start (right in RTL); iOS/Android system back gestures already flip.
- View transitions that slide pages should reverse direction in RTL, otherwise "forward" navigation slides backwards.

## Maps and media
- Map labels in Arabic need text shaping in the renderer: check whether your map library requires an RTL text plugin or ships shaping; missing it shows disconnected letters on the map only.
- Map controls (zoom, compass) are not mirrored; attribution stays where the provider requires.
- Video players: timeline and playback controls stay LTR (MODULE table); captions use `dir="auto"` cues.

## HTML email
- Many mail clients ignore logical properties and `:dir()`: in email templates only, emit physical `align="right"` / `text-align: right` chosen per locale, plus `dir="rtl"` on `<html>`, `<body>` and the main table cell.
- Mixed content (order numbers, prices, emails) still needs `dir="ltr"` spans; test in at least one desktop Outlook rendering service if Outlook users matter.
- Plain-text alternative: isolates as in `text-search-input.md`.

## Testing components in both directions
- Storybook/visual tests: add a global toolbar for `dir` and render every story twice; screenshot with real Arabic + Latin + digits content.
- Playwright: `test.use({ locale: 'ar-DZ' })` and assert `await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')`; for widgets, press ArrowLeft and assert the *next* item is selected.
- Unit tests for geometry helpers with both `isRtl` values (scroll normalization, slider value, placement side).

## Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Dialog/menu content LTR on an RTL page | Portal outside the `dir` subtree | Kit provider direction missing | CSS-in-JS flip plugin missing |
| ArrowRight goes to the previous tab | No direction provider for the kit | Custom roving-tabindex ignores dir | Direction read from `lang` instead of computed `dir` |
| Carousel starts at the wrong end / jumps | Option `direction: 'rtl'` set without `dir` (or the reverse) | Code clamps `scrollLeft >= 0` | Slide offsets computed from `left` |
| Progress/scroll indicator stuck at 0 or negative | Negative `scrollLeft` not normalized | Max scroll computed as `scrollWidth - clientWidth` without sign | Virtualizer RTL flag off |
| Submenu opens off-screen | Side `right` hardcoded | Flip middleware missing | Container `overflow` clips |
| Arabic letters disconnected in a chart/map/game | Renderer without shaping | Font lacks Arabic joining forms | Text drawn per character |
| Rich text: English line right-aligned with broken punctuation | `dir="rtl"` on the editor root | No per-block `dir="auto"` | Direction not stored in the model |

## Sources
- MDN, Element.scrollLeft (negative values in RTL): https://developer.mozilla.org/en-US/docs/Web/API/Element/scrollLeft (facts)
- MDN, Intl.Locale.prototype.getTextInfo: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/Locale/getTextInfo (facts)
- MUI, Right-to-left support: https://mui.com/material-ui/customization/right-to-left/ (facts)
- Radix Primitives, Direction Provider: https://www.radix-ui.com/docs/primitives/utilities/direction-provider (facts)
- Embla Carousel options (`direction`): https://www.embla-carousel.com/api/options/ (facts)
- Chart.js legend configuration (`rtl`, `textDirection`): https://www.chartjs.org/docs/latest/configuration/legend.html (facts)
