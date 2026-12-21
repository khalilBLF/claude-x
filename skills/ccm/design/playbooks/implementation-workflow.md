# Implementation Workflow and Release Gates

Load this playbook only when its scope is relevant; routing lives in `../DESIGN.md`. The repository and installed framework versions are the authority. Section numbers are shared across playbooks.

## 12. Performance and implementation quality

Performance is part of perceived quality; the visual direction must fit the budget, not the reverse. Targets are Core Web Vitals at the 75th percentile of field data: LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1. Lab runs (Lighthouse, DevTools) diagnose; they do not prove field results. Engineering depth: `../../knowledge/domains/performance/MODULE.md`.

Design decisions that set those numbers:

- **LCP:** the hero image is a real `<img>` (not a CSS background), with `fetchpriority="high"`, no `loading="lazy"`, AVIF/WebP via `srcset`/`sizes` at the displayed size; a text hero beats any image. Preload at most one font file (the hero face).
- **CLS:** every image, video, embed and ad slot has `width`/`height` or `aspect-ratio`; web fonts use metric-matched fallbacks (`design-system-engineering.md` §5.3); banners and toasts overlay instead of pushing content.
- **INP:** no long main-thread task on interaction; hover and scroll effects in CSS, not JS listeners; a whole animation framework for one transition is not justified.
- **Rendering cost:** `backdrop-filter` blur, large `box-shadow` spreads, full-page `filter` and multiple WebGL canvases are paid on every frame; budget them (tell T2 is also a performance tell). `content-visibility: auto` with `contain-intrinsic-size` for long below-the-fold sections (Baseline Sept 2025).
- **Virtualisation** only past a few hundred rows; it breaks find-in-page and screen-reader counts unless `aria-rowcount`/`aria-setsize` are kept.
- Secrets and private data never in client bundles, screenshots or analytics; untrusted rich text is sanitised before render; auth forms allow paste and password managers.

## 13. Implementation workflow

### Pass A — Inspect
Routes, dependencies, tokens, components, assets, tests, and any project `DESIGN.md` or brand guide. Run the current product and take "before" screenshots at the widths of Pass D. List what must survive and the defects by severity.

### Pass B — Plan
Brief and unknowns (`brief-and-design-routing.md` §1) → tasks and content hierarchy → references when the surface is new → mode, direction contract and signature move → responsive rules, tokens, component contracts, states, acceptance criteria. Complex behaviour gets a state table or cheap prototype first (§16).

### Pass C — Build (in this order, because each layer depends on the one before)
1. Semantic HTML and the task flow working without styling.
2. Tokens, type, grid, surfaces, responsive recomposition.
3. Every component state and the keyboard model.
4. Imagery, then motion, last, with their reduced-motion paths.
5. Tests for the key interactions and the regressions you fixed.

### Pass D — Verify

1. Run the build, type checks, lint, unit tests, and relevant integration tests available in the project.
2. Start the app in a browser and inspect at wide, medium, and narrow widths. Include 320 CSS px where reflow is applicable.
3. Capture screenshots at minimum: 1440×900, 1024×768 or tablet-equivalent, 390×844, and 320×640. Adapt sizes to the product and device.
4. Inspect first viewport, middle content, bottom, all key routes, and all meaningful interaction states.
5. Run `scripts/ud-check.mjs` (rendered heuristics + screenshots), `scripts/ud-axe.mjs` (axe rules) and `scripts/ud-flows.mjs` (authored critical path). Exit 3 / `NOT_RUN` means the browser stack is missing: report those checks as not run (the markup-only lines still count as evidence), never as passed. Review every line; a clean run is not accessibility certification.
6. Keyboard test and inspect focus, dialogs, menus, forms, errors, responsive states, RTL, reduced motion, and dark theme when applicable.
7. Fix all reproducible critical/high issues. Re-run after fixes. Do not suppress warnings simply to produce a clean report.

### Pass E — Critique and iterate

Use a 1–5 score as an internal review aid, not as an objective guarantee:

- Task clarity and product truth.
- Information hierarchy and navigation.
- Visual distinctiveness and fit to direction.
- Typography and multilingual quality.
- Color and contrast.
- Layout, responsive behavior, and density.
- Components, states, and interaction feedback.
- Accessibility and inclusive behavior.
- Performance and implementation robustness.
- Content quality and trust.

A serious accessibility, security, functional, or product-truth defect blocks release regardless of average score. If any design category is below 4, identify the cause and improve it when within scope. Do not inflate scores or claim that a numerical score means users will prefer the design.

### Pass F — Record and deliver

Update or create `DESIGN.md` in the project with:

- Product and audience brief.
- Chosen world, thesis, and signature move.
- Reference sources and principles extracted.
- Tokens and typography roles.
- Layout rules and breakpoints.
- Components, variants, and interaction contracts.
- RTL/localization rules.
- Accessibility and performance targets.
- Known gaps, assumptions, and verification evidence.

For larger work, add `DESIGN-RESEARCH.md` containing the reference matrix and decision rationale. Keep screenshots and test reports in a predictable folder if the repository uses such artifacts. Do not commit generated screenshots or reports unless project conventions call for them.

Final response: say what changed, give the design direction and signature move, identify files/routes, report tests actually run and their results, and list any unresolved assumptions or blockers. Do not claim browser, keyboard, screen-reader, performance, or WCAG tests that were not actually run.

## 14. Release gates

A design is ready for handoff only when the applicable gates have evidence:

| Gate | Minimum acceptance |
|---|---|
| Product | Primary user job is clear; content and product facts are truthful |
| Direction | Visual thesis is coherent, specific, extensible, and documented |
| System | Semantic tokens and reusable component rules exist where needed |
| Responsive | No unintended page-level overflow; content and tasks remain usable at target widths |
| Interaction | Primary paths work; relevant states and recovery paths are implemented |
| Accessibility | Semantic structure, keyboard operation, focus, labels, contrast checks, and motion preferences reviewed |
| Quality | No known critical/high defects; console/build/test results inspected |
| Delivery | Design decisions and verification status documented; limitations disclosed |

A gate may be marked **not applicable** only with a reason. A test may be marked **not run**; do not relabel that as passed.
