# Design (built with the code)

## Unslop
- One spacing scale (4/8 px), one grid, one radius scale.
- No purple glow, neon gradients or glassmorphism by default. No emoji in UI; one line-icon set (lucide).
- Color only with purpose: brand accent, status, tier separation.
- Real context instead of filler: current period from system date, the user's next action, today's numbers. Dashboards: numbers first, each with a comparison.
- 1-2 font families. Arabic needs an Arabic-designed face (IBM Plex Sans Arabic, Cairo, Tajawal), never a Latin fallback; no letter-spacing on Arabic (it breaks joined letters) and a taller line-height than Latin text.
- Body contrast >= WCAG AA 4.5:1 in both themes.

## Motion and UX (only motion that carries meaning)
- Feedback < 400 ms (optimistic UI, skeletons). Micro-interactions 150-300 ms, ease in/out, never linear.
- Touch targets >= 44x44 px (the WCAG 2.2 AA floor, 2.5.8, is 24x24 CSS px or equivalent spacing). One primary action per screen; isolate the recommended option.
- No animation on actions repeated daily. Motion is interruptible. Open from the trigger's origin. Stagger 30-50 ms, cap 10 items.
- End every key flow on a clear success state with the next step.
- Exaggeration/3D tilt only on hero/marketing. Respect `prefers-reduced-motion`.

## Flat design fix
Change the background, not the layout; pick one (CSS/SVG under ~50 KB) and recheck contrast: grainy gradient, paper texture, dot/blueprint grid (SaaS), contour lines, blurred dark-overlay photo, halftone (food/editorial), single-hue landscape (wellness/finance). At most one "wow" effect: lazy-loaded, paused off-screen, off for reduced motion.

## RTL / i18n
- `<html dir="rtl" lang="ar">`, switch `dir` with the language toggle.
- Logical properties only: `ms-* me-* ps-* pe-* start-* end-*`, `margin-inline-start`, plus `rtl:` variants. (`preflight` warns on physical classes such as ml-, pr-, left-, text-left.)
- Mirror arrows/chevrons/progress; not logos, media controls, numbers.
- `Intl.NumberFormat` / `Intl.DateTimeFormat` per locale; phone numbers and codes in `dir="ltr"` spans.
- All strings in dictionary files.
- Verify, do not eyeball: `rtl.mjs` lists physical left/right styling with its logical replacement; a `check rtl` step in flows catches Arabic text forced left, letter-spacing on Arabic, RTL phone/email inputs and sideways overflow; keyboard steps (`tab to`, `expect focus visible`) prove the main path without a mouse.

## Theme and responsive
- Set `color-scheme: light dark` (or per theme) on `:root` so native controls follow the theme: date pickers, selects, scrollbars and autofill are unreadable in dark mode without it (seen in a real run).
- CSS variables/tokens, no hard-coded colors in components. Default to system preference, manual toggle, persisted. Check text, borders, disabled, charts, transparent images, focus rings.
- Review with `smoke --shots` (phone + desktop, light + dark on one image); check ~1920 px and tablet manually when they matter. Fluid layout, `clamp()` type, no fixed heights on text containers.


## Deeper design work
For substantial user-facing work (new product surface, redesign, design system, complex interaction), open `design/DESIGN.md` and only the one playbook it routes to. Behavioral acceptance stays in `features.json`: design specs and screenshots never replace executable flows. `smoke --shots` and `design/scripts/ud-check.mjs` are complementary evidence; neither proves usability or WCAG conformance.
