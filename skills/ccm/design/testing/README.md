# Ultimate Design — Tool and Archetype Test Plan

`fixtures/smoke.html` is a small accessible form used to exercise the tools; it is a harness, not a visual reference. `fixtures/flows.sample.json` drives it.

## 1. Tool tests (no browser needed)

```bash
node scripts/ud-validate.mjs
node --test tests/
node scripts/ud-check.mjs testing/fixtures/smoke.html   # without Chromium: markup checks, then NOT_RUN (exit 3)
```

## 2. Sample flow, axe scan and rendered audit

```bash
npm install -D playwright axe-core && npx playwright install chromium
python3 -m http.server 4173 --bind 127.0.0.1 --directory testing/fixtures &
node scripts/ud-flows.mjs testing/fixtures/flows.sample.json --report ./artifacts/flows.json
node scripts/ud-axe.mjs testing/fixtures/smoke.html --report ./artifacts/axe.json
node scripts/ud-check.mjs testing/fixtures/smoke.html --widths 1440,390,320 --dark
```

Expected on the fixture: the flow passes, axe reports no violation, `ud-check` reports no FAIL. Anything else is a tool regression or an environment problem; read the message before changing the fixture.

## 3. Five-archetype challenge

A meaningful evaluation of this skill builds one real project per family; each has its own acceptance tests, not one shared visual rubric.

| Archetype | Core design challenge | States that must be shown and tested |
|---|---|---|
| SaaS dashboard | Dense data, filters, permissions, freshness, narrow-width tables | Empty, loading, error, stale data, keyboard-only filtering, 320 px table access |
| Ecommerce | Discovery, variants, honest pricing, checkout recovery | No results, unavailable variant, validation error, shipping and tax disclosure, cart persistence |
| RTL Arabic service | Arabic hierarchy, mixed-direction data, locale formats, form clarity | Arabic only, Arabic + Latin IDs and URLs, long labels, `ar-DZ` numbers and dates, 390 px, screen reader in Arabic |
| Editorial / documentation | Long reading, navigation, code scanning, deep links | Long article, TOC, code overflow, text zoom 200 %, print if required |
| Creative / portfolio | Distinctive direction without losing navigation, speed or comfort | Reduced motion, keyboard exploration, mobile art direction, image failure, slow 4G |

For each project record commit, browser and OS, routes, viewports, tasks, test data, tools, findings, screenshots and limits. Do not say the skill is "validated across five product types" until those five projects exist and were reviewed independently.

## 4. Minimum release evidence

- The project's own build, type, lint and test commands.
- `ud-check` on representative routes and widths; `ud-axe` where axe-core is installed; `ud-flows` for the critical path and one recovery path.
- A keyboard-only pass through the core workflow and a screen-reader pass on the target platforms.
- 200 % zoom, 320 px reflow, reduced motion and forced colors where applicable.
- A small usability round, or the stated reason it did not happen.
- An issue log with severity, evidence and every unresolved risk; NOT_RUN items listed as not run.
