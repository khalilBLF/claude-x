# Browser and interaction tools

Three tools, three different questions. None produces a quality or conformance certificate.

| Tool | Answers | Needs |
|---|---|---|
| `ud-check.mjs` | Does the rendered page break deterministic rules (overflow, contrast, names, zoom, targets, focus, motion) and where does it look generic? | Playwright + Chromium; without them, markup-only checks and `NOT_RUN` |
| `ud-axe.mjs` | What does axe-core's WCAG 2.0–2.2 A/AA rule set report on this route and width? | Playwright + Chromium + `axe-core` |
| `ud-flows.mjs` | Do the authored user steps and assertions pass? | Playwright + Chromium (`--validate-only` needs nothing) |

Exit codes, all three: `0` pass, `1` failure found, `2` bad input or unsafe target, `3` **NOT_RUN** (dependency missing; the last stdout line says why). A NOT_RUN is never reported as a pass.

## Requirements

Node.js 20.11 or later. Install browser dependencies in the consuming project; the scripts resolve them from the project, `ULTRON_MODULES_DIR`, `NODE_PATH`, then the global npm root:

```bash
npm install -D playwright axe-core
npx playwright install chromium
```

`UD_CHROMIUM_PATH=/path/to/chrome` uses a system Chromium instead of the Playwright-managed one.

## 1. `ud-check.mjs` — rendered heuristic review

```bash
node scripts/ud-check.mjs ./dist/index.html
node scripts/ud-check.mjs http://127.0.0.1:3000 --widths 1440,768,390,320 --dark
node scripts/ud-check.mjs http://127.0.0.1:3000/dashboard --wait-for 'main h1' --report ./artifacts/ud-report.json
```

A local file is served from its own directory by a loopback-only static server (GET/HEAD only, `/dir/` serves `dir/index.html`, traversal and symlink escapes rejected). Loopback means `localhost`, `*.localhost`, `127.0.0.0/8` and `[::1]`; any other host needs `--allow-remote` and an environment you are authorized to test.

Rendered checks, per width and scheme, merged into one line per finding with every viewport listed:

- **Overflow:** page-level horizontal scroll (SC 1.4.10 at 320 px), with likely culprits; inner scrollers are excluded.
- **Contrast (SC 1.4.3):** text on deterministic solid backgrounds; 4.5:1, or 3:1 at ≥ 24 px or ≥ 18.5 px bold; ratios are not rounded (4.499:1 fails). Skipped, not guessed: gradients, images, filters, blend modes, translucent ancestors, disabled controls, visually hidden text.
- **Target size (SC 2.5.8):** below 24 × 24 px is a WARN only when another target sits inside its 24 px spacing circle; inline links in sentences, unstyled native checkboxes/radios and controls with a ≥ 24 px label are downgraded to INFO.
- **Keyboard (SC 2.4.7, 2.4.11):** the first 15 Tab stops; zero-size focus, no outline/box-shadow on `:focus-visible`, and focus entirely covered by a fixed/sticky element.
- **Document:** `lang`, RTL direction for Arabic/Hebrew/Persian/Urdu, title, viewport zoom (`user-scalable=no` or `maximum-scale` < 2 fails SC 1.4.4), one visible `h1`, heading skips, `<main>`.
- **Names and labels:** controls without an accessible name, fields without a label (placeholder is not one), custom roles that are not focusable, new-window links that do not say so.
- **CSS:** `transition: all`, focus outlines removed without a replacement, physical `left/right` longhands in an RTL document, `letter-spacing` on Arabic text.
- **Media, runtime, motion:** missing `alt`, images without reserved space, autoplay with sound, page errors, console errors, failed requests, and (at the widest width with `prefers-reduced-motion: reduce`) content left transparent.
- **Generic-UI tells** (`lib/generic-tells.mjs`, unit-tested): at the widest light viewport, INFO prompts T1–T6 from `playbooks/anti-generic-art-direction.md` §4 — violet gradients (OKLCH hue 265–315, chroma ≥ 0.08) and gradient text, ≥ 3 backdrop-blur panels, one default face for body and `h1`, rows of identical rounded cards or one radius on ≥ 85 % of surfaces, > 60 % centred text, emoji as icons. Review prompts, never failures; `--no-tells` or `data-ud-check="ignore-tells"` skips them.

Opt-outs for intentional cases: `data-ud-check="ignore-overflow" | "ignore-contrast" | "ignore-target" | "ignore-tells"` on a region. Up to 40 lines per level print; `--report` keeps them all. Status `PASS_WITH_REVIEW` means no hard failure, not release approval.

**Without a browser** (`NOT_RUN`, exit 3): the markup itself is checked (`lib/static-html.mjs`): `lang`/`dir`, charset, title, viewport zoom, heading skips and empty headings, `img` without `alt`, buttons and links with no name in the markup, autoplay with sound, `transition: all` and removed focus outlines in inline CSS, generic copy. Client-rendered apps show little here; that is expected, and nothing rendered is claimed.

Known limits: contrast ignores positioned overlays that are not DOM ancestors; one Tab sequence is not a keyboard audit; reduced-motion checks cannot judge canvas/WebGL; console and network errors may come from third parties; screenshots prove nothing about comprehension; `networkidle` is capped at 5 s.

## 2. `ud-axe.mjs` — axe-core rules

```bash
node scripts/ud-axe.mjs ./dist/index.html
node scripts/ud-axe.mjs http://127.0.0.1:3000/settings --widths 1440,390 --wait-for 'main h1' --report ./artifacts/axe.json
```

Default tags `wcag2a,wcag2aa,wcag21a,wcag21aa,wcag22aa` (axe-core 4.14.1 is current, Dec 2026). Each width is a separate scan; repeat for routes, themes, locales and open states (menus, dialogs, errors). `incomplete` results need a human decision and are not violations. axe finds a subset of WCAG failures; manual testing still decides conformance.

## 3. `ud-flows.mjs` — authored user-flow smoke tests

```json
{
  "baseUrl": "http://127.0.0.1:4173",
  "flows": [
    {
      "name": "Create a workspace",
      "path": "/smoke.html",
      "viewport": { "width": 390, "height": 844 },
      "steps": [
        { "action": "expectVisible", "target": { "by": "role", "role": "heading", "name": "Request a workspace" } },
        { "action": "fill", "target": { "by": "label", "value": "Workspace name" }, "value": "Research Studio" },
        { "action": "click", "target": { "by": "role", "role": "button", "name": "Create workspace" } },
        { "action": "expectVisible", "target": { "by": "text", "value": "Workspace “Research Studio” is ready." } },
        { "action": "screenshot", "name": "created", "fullPage": true }
      ]
    }
  ]
}
```

```bash
node scripts/ud-flows.mjs ./testing/flows.json --validate-only
node scripts/ud-flows.mjs ./testing/flows.json --report ./artifacts/flows.json
```

Actions: `goto`, `click`, `fill`, `press`, `check`, `uncheck`, `selectOption`, `expectVisible`, `expectHidden`, `expectText`, `expectValue`, `expectUrl`, `expectEnabled`, `expectDisabled`, `expectChecked`, `expectUnchecked`, `expectCount`, `waitFor`, `screenshot`. Flow options: `path`, `viewport`, `locale`, `colorScheme`, `reducedMotion`.

- Targets: `role` (with a non-empty `name`), `label`, `placeholder`, `text`, `testId`, or a CSS `selector` as the last resort. Matching is exact by default (`"exact": false` to relax). Live regions (`role="status"`, `alert`) take no name from their content: target them by `text` or `selector`.
- An action target must resolve to exactly one element; the runner waits up to the step timeout for that, then fails with the count it saw. Fix an ambiguous target; do not hide it.
- Every path and `goto` stays on the base origin; off-origin top-level navigations are aborted at runtime and fail the flow. Cross-origin subresources are not blocked.
- Declarative JSON only: no script evaluation. Each flow gets a fresh browser context.
- Use synthetic data: screenshots and reports keep what the page shows.

## 4. Package validator and tests

```bash
node scripts/ud-validate.mjs     # required files, relative links, DESIGN.md routes, version marker, JSON and JS syntax
node --test tests/               # tests/index.js loads every *.test.mjs; no browser needed
```

The tests cover the static server boundary, loopback policy, scenario validation, the tell classifier, the markup-only checks and the NOT_RUN contract. They pass with or without Chromium.

## Manual release checklist

- [ ] Complete the primary task with keyboard only; focus always visible and never hidden under sticky UI.
- [ ] Dialogs: focus moves in, stays in (modal), Escape closes without losing input, focus returns to the invoker.
- [ ] Errors: summary plus inline messages, linked to fields, announced once.
- [ ] 200 % zoom, 320 CSS px reflow, and the SC 1.4.12 text-spacing overrides without clipping.
- [ ] Contrast on gradients, images and video checked by eye or a picker.
- [ ] Reduced motion and forced colors (Windows contrast themes).
- [ ] A real RTL render with mixed Arabic/Latin data, numbers and URLs.
- [ ] Screen reader on the target platforms (NVDA or JAWS + Chrome/Edge, VoiceOver + Safari, TalkBack + Chrome).
