# ULTRON Design: interface engineering router

The UI/UX and frontend-design subsystem of Claude Code Max (not product management). Opened from the root `SKILL.md` for substantial user-facing work; routine UI follows `../knowledge/design.md` alone. Inspect the actual repository, content, assets, stack and existing design system before choosing patterns. Behavioral acceptance stays in `features.json`.

## Route to ONE playbook (open a second only when the task truly crosses into it)

| Need | Read |
|---|---|
| Brief, constraints, surface mode and build strategy | `playbooks/brief-and-design-routing.md` |
| External references, research protocol, source maintenance | `playbooks/reference-research.md` |
| Differentiated visual direction and prototypes | `playbooks/art-direction-and-prototyping.md` |
| Make it NOT look generic/AI-made: source fields, named concept, morphological box, OKLCH colour, type pairing (Arabic/Latin), non-default grids, motion personality, tell checklist | `playbooks/anti-generic-art-direction.md` |
| Usability research and turning references into knowledge | `playbooks/usability-and-reference-intelligence.md` |
| Information architecture, content hierarchy, forms copy | `playbooks/information-architecture-and-content.md` |
| Tokens, color, type, grids, responsive rules, token interop, starter scaffold | `playbooks/design-system-engineering.md` |
| Landing, dashboard, checkout, editorial, ecommerce, mobile surfaces; anti-slop checks | `playbooks/surface-patterns-and-visual-quality.md` |
| Component states, navigation, overlays, forms, tables, feedback, motion | `playbooks/interaction-contracts-and-motion.md` |
| Arabic, RTL, bidi, locale formatting | `playbooks/rtl-and-multilingual-engineering.md` |
| Semantics, keyboard, focus, contrast, assistive technology | `playbooks/accessibility-engineering.md` |
| Reusable component contract before building one | `playbooks/component-contracts.md` |
| Performance, build passes and release gates | `playbooks/implementation-workflow.md` |
| Measurement, tooling, quality review and rendered verification | `playbooks/visual-quality-and-verification.md` |

## Specialist references (only when a playbook points to them)
In `references/`: `VISUAL_FOUNDATIONS.md`, `TYPE_RESOURCES.md` (visual and type), `UX_PATTERNS.md`, `COMPONENT_CONTRACTS.md` (UX and components), `RTL_CHECKLIST.md`, `QA_MATRIX.md`, `REFERENCE_LIBRARY.md`, `REFERENCE_ANALYSIS_CARDS.md`, `REFERENCE_CASE_STUDIES.md` (inspiration), `USABILITY_RESEARCH_PLAYBOOK.md`, `TOKEN_INTEROPERABILITY.md`, `ADAPTIVE_DESIGN_STRATEGY.md`, `EXPERIMENTS_AND_METRICS.md`.

## Minimal quality loop
1. Inspect routes, components, styles and tokens, assets, content, runtime and tests.
2. Define the user task, hierarchy, primary action, meaningful states, responsive behavior and visual direction (new or brand-led surfaces: a named concept and constraints from `playbooks/anti-generic-art-direction.md`).
3. Reuse sound primitives; extend the existing system instead of creating a competing one.
4. Implement semantic, responsive, keyboard-operable behavior and every relevant loading, empty, error, disabled and success state.
5. Verify rendered output: `smoke --shots` (contact sheet), `node "${CLAUDE_SKILL_DIR}/design/scripts/ud-check.mjs" <url|file> --widths 1440,768,390,320 --dark --out .ultron/shots/ud` (screenshots plus heuristics), `design/scripts/ud-axe.mjs` with axe-core, keyboard, reduced motion, RTL. Read the screenshots, resolve or justify every "Generic-UI tell" line; exit 3 = NOT_RUN, never a pass.
6. Report visual judgment, functional results, automated findings, manual checks and unverified items separately.

## Context discipline
Never load all playbooks or references. A routine CSS fix needs no research galleries or case studies. Keep screenshots, logs and findings bounded, and never present automated scans as proof of usability or WCAG conformance.
