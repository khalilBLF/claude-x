# Chart libraries and large data

> Read when: choosing or upgrading a chart library (D3, Observable Plot, ECharts, Recharts, Vega-Lite, Chart.js, uPlot, visx, deck.gl, Plotly; Python: matplotlib, Plotly, Altair, seaborn, datashader), charts that are slow or crash with many points, streaming/real-time charts, server-side chart rendering, or exporting charts. Verified: 2026-12-21 (npm/PyPI versions; ECharts 6 feature notes; Recharts 3.0, Plotly.js 4, plotly.py 7 migration guides; Matplotlib 3.11 notes).

## 1. Library trade-offs
| Library | Renders | Strength | Watch out |
|---|---|---|---|
| D3 7 (modules) | whatever you write | full control, scales/shapes/axes/geo/time utilities | you build interaction, a11y and responsiveness yourself |
| Observable Plot 0.6 | SVG | concise grammar, sensible defaults, faceting, `tip` and pointer interaction | SVG mark limits; still 0.x: pin and read release notes |
| ECharts 6 | Canvas or SVG | breadth (finance, graph, matrix, custom series), `dataZoom`, sampling, progressive rendering, SSR to SVG string, runtime theme switching and dark mode | big bundle unless tree-shaken; HTML tooltips are an XSS sink |
| Recharts 3 | SVG (React) | idiomatic React composition, `accessibilityLayer` on by default | SVG limits; 3.0 removed internal state props (`CategoricalChartState`), `activeIndex`, `alwaysShow`/`isFront`; z-order by render order until 3.4 added `zIndex` |
| Vega-Lite 6 / vega-embed 7 | Canvas or SVG | JSON specs (store, diff, generate), Altair in Python | spec expressions: treat external specs as code |
| Chart.js 4 | Canvas | simple, small API, decimation plugin | limited chart types; custom a11y |
| uPlot 1.6 | Canvas | very fast time series with tiny bundle | low-level API; time series focus |
| visx 4 | SVG (React) | D3 primitives as React components | you assemble charts yourself |
| deck.gl 9 | WebGL | millions of points, GPU aggregation, maps | WebGL context limits on mobile; bigger learning curve |
| Plotly | SVG + WebGL (`scattergl`) | scientific charts, Python parity | large bundle; use partial bundles |

Upgrade notes worth knowing:
- ECharts 6 rebuilt the default theme with design tokens (charts look different after upgrade; a v5 theme file keeps the old look), added runtime theme switching and dark mode via `setTheme`, chord charts, beeswarm/jitter on scatter axes, broken (axis break) axes, a matrix coordinate system, dynamic custom-series registration, and better default axis label layout. Read the v6 upgrade guide for other breaking changes.
- Plotly.js 4 (2026-08; bundled by plotly.py 7): mapbox traces/layout removed (`scattermap`/`choroplethmap`/`densitymap`, `layout.map`, bundle `plotly-map.min.js`); CSS Color 4 parsing, so `rgb()` with 0-1 fractions now renders near-black and hex without `#` or `hsv()` silently fall back to defaults; overlaying axes default `tickmode: 'sync'`; `splom` axes `matches: true`; auto text contrast now WCAG-based; Node 22+ for Node-side rendering; Chart Studio link options removed and the "Share chart" (`sendChartToCloud`) modebar button is **on by default**: set `config: { showSendToCloud: false }` on internal dashboards so nobody uploads confidential data with one click.
- vega-embed 8.0.0 (2026-12-20) moves to vega-tooltip 2: pin `vega`, `vega-lite`, `vega-embed` together and retest custom tooltip handlers.
- Recharts 3: minimum React 16.8, TypeScript 5, Node 18; `Customized` children no longer receive internal props (use hooks); multiple Y axes ordered by `yAxisId`; legend order may change (`itemSorter`); `Pie` `blendStroke` removed; `recharts-scale` and `react-smooth` dependencies dropped.

## 2. SVG vs Canvas vs WebGL
| Marks on screen | Technology | Why |
|---|---|---|
| < ~1-5k | SVG | DOM events, CSS, crisp text, accessible nodes |
| ~5k to a few 100k | Canvas | one bitmap; hit-testing done by the library |
| > ~100k-1M | WebGL | GPU; aggregation on GPU (deck.gl, `scattergl`) |
Rules of thumb: measure on the slowest target device with CPU throttling. Mixed approach: canvas for data marks, SVG/HTML overlay for axes, labels and focusable elements.

## 3. Reduce data before drawing
**Server side first.**
```sql
-- 1 point per bucket, sized to the chart: ~ width_px buckets
SELECT date_bin(interval '5 minutes', ts, timestamptz '2026-01-01') AS bucket,
       min(v) AS lo, max(v) AS hi, avg(v) AS mean, count(*) AS n
FROM metrics WHERE ts >= $1 AND ts < $2 AND series_id = $3
GROUP BY 1 ORDER BY 1;
```
Pick the bucket so `(to - from) / bucket` is about the chart's pixel width; keep pre-aggregated rollups (minute/hour/day) for long ranges.

**Client side: min/max per pixel column (keeps spikes).**
```ts
export function minMaxPerPixel(xs: Float64Array, ys: Float64Array, x0: number, x1: number, px: number) {
  const out: number[] = []; const w = (x1 - x0) / px;
  for (let i = 0, b = 0; b < px; b++) {
    const end = x0 + (b + 1) * w; let lo = Infinity, hi = -Infinity, ilo = -1, ihi = -1;
    for (; i < xs.length && xs[i] < end; i++) { if (ys[i] < lo) { lo = ys[i]; ilo = i; } if (ys[i] > hi) { hi = ys[i]; ihi = i; } }
    if (ilo < 0) continue;                                     // empty bucket stays a gap
    const [a, c] = ilo < ihi ? [ilo, ihi] : [ihi, ilo];        // keep time order
    out.push(xs[a], ys[a]); if (c !== a) out.push(xs[c], ys[c]);
  }
  return out;                                                  // flat [x, y, x, y, ...]
}
```
LTTB (largest-triangle-three-buckets) preserves visual shape for smooth series with fewer points (ECharts `sampling: 'lttb'`, Chart.js decimation `algorithm: 'lttb'`); min/max is safer for monitoring where a single spike matters. Property-test either: global min and max survive; point count <= 2 x buckets.

## 4. Moving and parsing big data
- Typed arrays and columnar layouts (`{ t: Float64Array, v: Float32Array }`) instead of arrays of objects: less memory, faster loops, transferable to workers without copying.
- Apache Arrow IPC from the server (or DuckDB-WASM in the browser for ad-hoc aggregation over Parquet/Arrow) for tables of 10^5+ rows.
- Parse, filter and aggregate in a Web Worker; post back only the reduced series (transfer `ArrayBuffer`s).
- Paginate tables behind charts; never ship the raw table just to draw an aggregate.

## 5. Real-time charts
- Fixed-size ring buffer per series; drop or aggregate old points beyond the window.
- Coalesce incoming messages; render at most once per `requestAnimationFrame` (or 4-10 times per second for dashboards: humans do not read 60 fps numbers).
- Update imperatively (`chart.setOption({ series: [{ data }] }, { lazyUpdate: true })`, uPlot `setData`) outside React state.
- Turn off animations for streaming series; pause updates when the tab is hidden (`visibilitychange`) and resync on return.
- Show connection state and data latency; a frozen chart that looks live is worse than a visible "paused".

## 6. Server-side rendering and export
- Static or emailed charts: render to SVG on the server (ECharts SSR mode produces an SVG string without a DOM; Plot can render with a provided `document`, for example from a DOM shim; Vega has a headless view API). Rasterize to PNG with a headless browser or an SVG rasterizer when needed.
- In Next/Nuxt, client-only chart components (`dynamic(() => import(...), { ssr: false })` in a client component) avoid `window` errors; reserve the height to prevent CLS.
- Export: PNG from canvas `toBlob` (scale by `devicePixelRatio`), SVG by serializing the node with inlined styles and fonts; always offer CSV of the plotted (aggregated) data with the filters applied.
- Fonts: Arabic labels need the webfont loaded before drawing on canvas (`document.fonts.ready`) or the canvas caches fallback glyphs.

## 7. Python charts (reports, notebooks, apps)
| Need | Default (PyPI, 2026-12-21) | Traps |
|---|---|---|
| Static/report figures, PDFs, e-mail PNGs | matplotlib 3.11.2, OO API (`fig, ax = plt.subplots()`), `Agg` backend on servers | pyplot keeps every figure alive: `plt.close(fig)` after `savefig` in loops and handlers, or build `matplotlib.figure.Figure()` directly (not tracked by pyplot, thread-friendlier) |
| Arabic labels in matplotlib | 3.11 shapes and reorders Arabic itself (libraqm): pass the logical string with an Arabic font (Noto Naskh Arabic, Amiri, Cairo) | `arabic_reshaper` + `python-bidi` pre-processing now renders **backwards**; no multi-font fallback (missing glyphs show Last Resort boxes), so set `font.family` to a font that has both scripts; text pixels changed in 3.11, so rebaseline image tests |
| Interactive HTML / Dash | Plotly 7.2 (plotly.js 4) | static export needs Kaleido >= 1 **and a Chrome install** (`kaleido_get_chrome` / `kaleido.get_chrome_sync()`; Orca and Kaleido 0.x unsupported, `engine=` argument removed); `to_html` per chart embeds several MB of plotly.js unless `include_plotlyjs="cdn"` or once per page |
| Declarative / notebook exploration | Altair 6.4 (Vega-Lite) | > 5,000 rows raises `MaxRowsError` by design: aggregate first or `alt.data_transformers.enable("vegafusion")` (transforms run in Python, 100k-row limit after transforms; `to_dict(format="vega")`); `disable_max_rows()` embeds the whole table in the spec |
| Millions of points | datashader 0.19 (rasterize, then plot the image) / HoloViews | never scatter 10^6 raw points into matplotlib or Plotly SVG |
- Statistical defaults: seaborn 0.13 computes aggregates (mean +- 95% CI bootstrap by default in `barplot`/`lineplot`); state the error bar (`errorbar=("ci", 95)` / `"sd"`) in the caption or set it explicitly.
- Colour: matplotlib 3.11 adds colour-blind-safe sequences `okabe_ito`, `petroff6`, `petroff8` (opt-in): `plt.rcParams["axes.prop_cycle"]` or a cycler built from `matplotlib.color_sequences["okabe_ito"]`.

## 8. React integration patterns
- Keep chart options memoized by their inputs; pass a stable options object so wrappers (`echarts-for-react` and similar) do not call `setOption` with `notMerge` every render.
- Let D3 compute (scales, shapes, layouts) and React render SVG for small charts; for canvas, own a ref and draw in an effect keyed on data + size.
- Size: a parent with explicit height; `ResizeObserver` for width; Recharts `ResponsiveContainer` needs a parent with a definite height or it renders 0 px.
- Long lists of charts (one per product): virtualize and lazy-mount when scrolled into view (`IntersectionObserver`).

## 9. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Chart takes seconds to appear | raw rows shipped | SVG with too many marks | sync parsing on main thread |
| Pan/zoom stutters | re-render through React state | animations on | no pre-aggregated resolution levels |
| Chart height 0 | parent has no height | rendered while hidden (tabs) -> call `resize()` when shown | SSR placeholder never hydrated |
| Tooltip shows wrong series | stale closure in formatter | dataset order changed | `encode` mapping |
| Exported PNG blurry or missing Arabic glyphs | DPR not applied | fonts not loaded before draw | SVG export without inlined fonts |
| Plotly colours turned black/default after upgrade | `rgb()` with 0-1 fractions | hex without `#` | `hsv()` strings (plotly.js 4 CSS Color 4 parsing) |
| Python report job memory climbs per chart | pyplot figures never closed | figures in a list/dict kept alive | `Agg` not selected on a headless server |

## Sources
- https://echarts.apache.org/handbook/en/basics/release-note/v6-feature/
- https://github.com/recharts/recharts/wiki/3.0-migration-guide
- npm registry and PyPI versions read 2026-12-21: https://registry.npmjs.org/, https://pypi.org/
- Plotly.js v4 migration - https://plotly.com/javascript/guides/migrating-to-v4/; plotly.py v7 - https://plotly.com/python/v7-migration/
- Matplotlib 3.11 what's new - https://matplotlib.org/stable/release/prev_whats_new/whats_new_3.11.0
- Altair large datasets - https://altair-viz.github.io/user_guide/large_datasets.html; Kaleido (PyPI) - https://pypi.org/project/kaleido/
