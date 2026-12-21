# Chart selection and encoding

> Read when: deciding which chart answers a question, choosing encodings and colours, annotating, avoiding misleading scales, showing uncertainty, or laying out a dashboard so people read it correctly. Library mechanics are in `libraries-and-large-data.md`; accessibility and RTL in `accessible-and-rtl-charts.md`.

## 1. Question -> chart
| Question | First choice | Good alternatives | Avoid |
|---|---|---|---|
| How did X change over time? | Line (one to ~6 series, direct labels) | Area for a single total; bars for few discrete periods; small multiples for many series | spaghetti of 10+ lines; 3D |
| Which categories are biggest? | Horizontal bar, sorted | Dot plot (lollipop) when values are close and far from zero | pie with many slices; unsorted bars |
| How is X distributed? | Histogram (choose bin width deliberately) | Box plot for comparing groups; beeswarm/strip for < ~1k points; ECDF for precise percentiles | bar of means only (hides spread) |
| Do two measures move together? | Scatter (+ trend line, + density for big n) | Hexbin/heatmap when overplotted; connected scatter for time | dual-axis line |
| Composition of a whole | 100% stacked bar | Stacked bar when totals matter; treemap for hierarchies with many parts | pie > 5 slices; stacked lines |
| Change between two points | Slope chart / dumbbell | Bar of differences | two separate pies |
| Ranking over time | Bump chart | Small multiples | animated race as the only view |
| Part of a funnel or flow | Funnel bar (sorted stages) | Sankey for many-to-many flows | 3D funnels |
| Where? | Choropleth of rates; proportional symbols for counts | Hex/tile maps for equal-area regions | choropleth of raw counts (maps population) |
| A single number with context | KPI tile: value, delta vs comparison period, sparkline | Bullet chart against target | gauge dials |

## 2. Encoding strength
Most to least precise for quantities: position on a common scale > position on unaligned scales > length > angle/slope > area > colour saturation/lightness > colour hue. So:
- Put the comparison that matters on a shared position axis.
- Use colour for categories (hue) or for a secondary magnitude (lightness), not for the main comparison.
- Area encodings (bubbles, treemaps) are for rough magnitude only: label exact values.
- Bubble size must map value to area (radius = sqrt(value)), never to radius.

## 3. Scales that tell the truth
- Bars, areas and stacked charts: zero baseline always. Lines: a non-zero baseline is fine when the variation is the story; show the axis values clearly.
- Log scales for data spanning orders of magnitude (growth, latency): label ticks in real units (1, 10, 100) and say "log scale".
- Same y-range across small multiples unless each panel's shape is the point (then say "independent scales").
- Percent vs percentage points: label differences correctly ("+3 pts", not "+3%").
- Per-capita or per-order normalization before comparing regions or stores of different size.
- Time axis: equal spacing for equal time; missing periods stay as gaps; the current partial period is styled differently (dashed/lighter) or excluded.
- Cumulative charts always go up: use them for "total so far", not for growth comparisons.

## 4. Colour
- Categorical: at most ~8 hues; assign colours to categories consistently across every chart in the product (a map `category -> colour`), and reserve one emphasis colour plus grey for "everything else".
- Sequential: one hue, light (low) to dark (high), perceptually uniform (viridis/cividis-like ramps from d3-scale-chromatic); dark mode needs its own ramp direction check.
- Diverging: two hues around a meaningful midpoint (0, target, average), with a neutral centre.
- Never rely on red/green alone (the most common colour-vision deficiency); add shape, position, labels or a blue/orange pair.
- Text on coloured marks: choose label colour per mark luminance; check 4.5:1 for text, 3:1 for marks against background.
- Validate the palette in a CVD simulator (Chrome DevTools Rendering > Emulate vision deficiencies) and in grayscale.

## 5. Annotation and labels
- Title = the takeaway; subtitle = what is measured, unit, period, filter state.
- Direct-label series at the line end; drop the legend when direct labels fit.
- Annotate events that explain changes (launch, outage, price change) with a vertical rule and a short label.
- Axis ticks: 4-7 ticks, rounded ("nice") values, compact notation (`12k`, `1.2M`, or `ألف`/`مليون` via `Intl` compact in Arabic locales).
- Source and "as of" timestamp under the chart for anything people will quote.

## 6. Uncertainty and small numbers
- Estimates (surveys, forecasts, A/B tests) get intervals: error bars or bands, with the confidence level stated.
- Show n per group; grey out or merge groups below a minimum count rather than plotting noisy percentages.
- Forecast lines are visually distinct (dashed) and start from the last actual point.
- Rates from tiny denominators (1 of 2 = 50%) mislead: show counts alongside.

## 7. Dashboards people read correctly
- One question per dashboard, three levels: KPI row (what is happening) -> trend charts (since when) -> breakdown tables (where/who). Put the most important KPI top-start (top-left in LTR, top-right in RTL).
- KPI tiles: value, comparison (vs previous period or target) with sign and colour that also has an icon/text, sparkline with the same period as the delta.
- Shared filters at the top, reflected in the URL and in every chart subtitle; a reset control.
- Same time range and granularity across charts unless labelled.
- Consistent category colours and number formats across the whole dashboard.
- Empty, loading and error states per widget; a widget failure never blanks the page.
- Drill-down goes from aggregate to the rows behind it (table with export), so people can check numbers.
- Refresh cadence matches data freshness; show "data as of 10:05" rather than auto-refreshing every 5 s on hourly data.

## 8. Review questions before shipping a chart
1. Can someone state the takeaway in one sentence after 5 seconds?
2. Are units, period, source and filters visible?
3. Would the chart look different if the baseline, bin size or sort order changed, and is the chosen one honest?
4. Can a keyboard or screen-reader user get the same numbers?
5. Does it still work in dark mode, on a 360 px phone, and in Arabic?

## Sources
- https://www.w3.org/WAI/tutorials/images/complex/
- https://echarts.apache.org/handbook/en/basics/release-note/v6-feature/
