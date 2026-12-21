# Visual Quality and Verification

Load this playbook only when its scope is relevant; routing lives in `../DESIGN.md`. Section numbers are shared across playbooks.

## 21. Measurement and responsible optimisation

Choose metrics with `references/EXPERIMENTS_AND_METRICS.md`: one product outcome, one user outcome, one guardrail, and the window, decided before instrumenting. Track task success, time on task, error and recovery rate, comprehension and accessibility defects only when they answer a named question. No personal content, credentials, payment data or free text in analytics events or screenshots. Never optimise a dark pattern (forced continuity, fake urgency, hidden fees, obstruction, manipulative defaults). Performance targets are in `implementation-workflow.md` §12.

## 22. Tooling: what each check can prove

| Check | Proves | Cannot prove |
|---|---|---|
| `node scripts/ud-validate.mjs`, `node --test tests/` | the design package is consistent; tool logic works (no browser) | anything about your product |
| `ud-check.mjs <file|url> --widths 1440,768,390,320 --dark` | deterministic rule breaks in the rendered page (overflow, contrast on solid grounds, names, zoom, 2.5.8 targets with the spacing exception, focus hidden under sticky UI, reduced-motion visibility), screenshots, generic-UI tells T1–T6 | contrast on images/gradients, full keyboard support, comprehension, originality |
| `ud-axe.mjs <file|url>` | axe-core's WCAG A/AA rule subset per width | conformance; states you did not open |
| `ud-flows.mjs scenario.json` | the authored steps and assertions pass | paths and states nobody wrote |

Status vocabulary in reports: **PASS** (ran, nothing failed), **FAIL** (ran, failure with evidence), **NOT_RUN** (could not run: say why, e.g. "Chromium missing"; exit code 3), **N/A** (with the reason). A NOT_RUN is never summarised as a pass; when the browser stack is missing, `ud-check` still runs the markup-only checks and those lines are evidence.

Read every screenshot, not only the report. Visual regression needs baselines from the same OS, browser, fonts and device scale factor; review intentional diffs, never bulk-update snapshots. Before release, choose the matrix (widths × states × locales × themes × input methods × assistive tech) from `references/QA_MATRIX.md`.

## 23. Quality review: evidence, not taste alone

Score the Pass E dimensions (`implementation-workflow.md`) 1–5, each tagged **Observed** (seen in the running UI), **Measured** (repeatable test or metric), **Source-backed** (cited standard or platform rule), **Hypothesis**, or **Not assessed**. A critical defect is reported on its own line whatever the average; never a naked total, never "100/100" or "no issues" for a real interface. State the routes, states, widths, themes, locales and tools that were actually covered.

## Appendix B — Verification tools

Setup, exit codes, every check and its known limits: `scripts/README.md`. The tools have separate scopes; none proves WCAG conformance, usability, visual quality or business logic.
