# Accessible and RTL charts

> Read when: making charts usable with screen readers, keyboards, touch, low vision or colour-vision deficiency; adding text alternatives and data tables; reduced motion; building charts for Arabic (RTL) or mixed Arabic/French pages; formatting numbers, currencies (DZD) and dates on axes. General RTL rules live in `../arabic-rtl-i18n/MODULE.md`; this file covers chart-specific parts.

## 1. Text alternatives (two parts)
W3C's complex-images guidance: a chart needs a short description that identifies it and a long description with the essential data (values, scales, trends), visible to everyone, typically as a data table.
| Chart kind | Short (label) | Long |
|---|---|---|
| Static SVG | `<svg role="img" aria-labelledby="title desc">` with `<title>` (chart name + takeaway) and `<desc>` (what is plotted) | table below or behind a disclosure |
| Canvas | `role="img"` + `aria-label` on the canvas, or `aria-hidden="true"` on it with the figure caption | table/CSV link next to it |
| Interactive dashboard widget | `<figure role="group">` + `<figcaption>` | table view toggle ("Chart / Table") with the same filters |
- Do not put the long description in `aria-describedby` if it is structured (tables, lists): screen readers read it as one flat paragraph.
- The takeaway sentence is the most useful accessibility feature; write it from the data (generated: "Orders rose 48% from March to May"), not as "Chart of orders".
- Keep axis tick labels as real text (SVG `<text>` or HTML), not baked into images.

## 2. Keyboard and touch
- Interactive charts expose values without hover: arrow keys move a focus marker across points (one tab stop for the chart, arrows inside), with a live region announcing "May 12: 1,240 orders".
- Recharts 3 has `accessibilityLayer` on by default (keyboard navigation of tooltips); keep it on and test it. ECharts has an `aria` option that generates a description and can add decal patterns; Plot and D3 charts need you to add focus handling.
- Tooltips open on tap and on focus, close on Escape, and do not trap focus.
- Brushing/zoom has button alternatives (preset ranges, reset).
- Hit targets for touch: at least 24x24 CSS px for selectable points or legend items (WCAG 2.2 target size minimum).

## 3. Vision: contrast, colour vision, motion
- WCAG 1.4.1: information not conveyed by colour alone: add direct labels, shapes, dash patterns or texture (ECharts `aria.decal`).
- WCAG 1.4.11: graphical objects needed to understand the chart (lines, bars, focus indicators) need 3:1 contrast against adjacent colours; text needs 4.5:1 (3:1 for large).
- Adjacent stacked segments: separate with a 1-2 px background-coloured stroke so similar colours stay distinguishable.
- Test with Chrome DevTools "Emulate vision deficiencies" (protanopia, deuteranopia, tritanopia, achromatopsia) and in dark mode.
- `prefers-reduced-motion: reduce`: disable chart entry animations and animated transitions (ECharts `animation: false`, Recharts `isAnimationActive={false}`).
- Zoom to 200% and 400% (reflow): chart and its table stay usable; text does not overlap.

## 4. RTL chart layout
Decide once per product and apply consistently:
| Element | Recommended in Arabic UI | Notes |
|---|---|---|
| Title, subtitle, legend, notes | right-aligned, legend at the start (right) | follow page `dir` |
| Y axis (values) | on the right side | ECharts `yAxis.position: 'right'`; Recharts `<YAxis orientation="right" />`; Plot `y: { axis: 'right' }` |
| Category axis (bars) | first category at the right (mirrored order) for non-ordered categories | horizontal bar charts: labels on the right side |
| Time axis | product decision: many Arabic dashboards keep time increasing left-to-right like numeric scales; mirroring (time increasing to the left) follows reading direction. Whichever you choose, apply it to every chart and to sparklines | ECharts `xAxis.inverse: true` to mirror; D3: swap the range `[width, 0]` |
| Tooltip | anchored with logical start/end; text right-aligned | - |
| KPI deltas | arrow icons must not be mirrored when they mean up/down; left/right arrows meaning previous/next must be mirrored | - |
Never mirror the chart by CSS `transform: scaleX(-1)`: text becomes unreadable and hit-testing breaks.

## 5. Bidi in labels and tooltips
- Mixed labels ("المبيعات Q3 2026", "CIB / EDAHABIA") reorder unexpectedly: wrap the variable parts in `<bdi>` in HTML, or insert FSI (U+2068) ... PDI (U+2069) in strings drawn to canvas/SVG.
- SVG `<text>`: set `direction="rtl"` (or inherit from a `dir="rtl"` ancestor) and use `text-anchor` logically (`end` at the right edge in RTL); test in Chrome, Firefox and Safari because SVG bidi support differs.
- Canvas: `ctx.direction = 'rtl'` before `fillText`, and `textAlign: 'start' | 'end'`.
- Python: matplotlib 3.11+ shapes Arabic and applies bidi itself; drop `arabic_reshaper`/`get_display` (they now reverse the text) and pick a font with Arabic glyphs. Older matplotlib still needs the reshaper route; branch on `matplotlib.__version__` if both must work.
- Numbers with units and signs (`-12%`, `+3.5 pts`): keep the number+sign+unit together in an isolate so the minus does not jump to the other side.

## 6. Digits, numbers, currency, dates
- Arabic digits: `Intl.NumberFormat('ar-DZ')` produces Latin digits (0-9) in common runtimes, while `ar-EG`/`ar-SA` produce Arabic-Indic digits by default; force with the `-u-nu-latn` or `-u-nu-arab` extension (`new Intl.NumberFormat('ar-u-nu-latn')`). Check the output in the target runtime (ICU versions differ) and keep axes, tooltips and tables consistent.
- Currency: `new Intl.NumberFormat('fr-DZ', { style: 'currency', currency: 'DZD', maximumFractionDigits: 0 })`; DZD amounts are usually shown without centimes.
- Compact: `{ notation: 'compact' }` gives localized "k/M" or Arabic words; verify the width fits the axis.
- Dates: `Intl.DateTimeFormat('ar-DZ', { month: 'short' })` month names differ by region (Maghreb uses French-derived month names in some locales, e.g. جانفي for January); confirm with users which naming they expect. Islamic calendar labels when needed: `ar-SA-u-ca-islamic-umalqura`.
- Time zone: Algeria is `Africa/Algiers` (UTC+1, no DST); format bucket labels in the same zone used for SQL bucketing.
- Week start: Saturday or Sunday in many Arabic locales vs Monday in `fr-FR`: weekly buckets must use the business's week definition, consistently in SQL and on the axis (`Intl.Locale.prototype.getWeekInfo` where available, or configuration).

## 7. Testing checklist
1. Screen reader pass (NVDA + Firefox or VoiceOver + Safari): chart name and takeaway announced; table reachable; values readable via keyboard.
2. Keyboard only: tab into the chart, arrows move, Escape closes tooltip, focus visible.
3. CVD emulation and grayscale: series still distinguishable.
4. Reduced motion: no animations.
5. RTL screenshots (light/dark, phone/desktop) via `kit/visual.mjs` and `kit/rtl.mjs`.
6. Locale formatting unit tests: same value through axis, tooltip and table formatters gives the same string.
7. 200% zoom: no clipped labels.

## Sources
- https://www.w3.org/WAI/tutorials/images/complex/
- https://github.com/recharts/recharts/wiki/3.0-migration-guide
- https://echarts.apache.org/handbook/en/basics/release-note/v6-feature/
