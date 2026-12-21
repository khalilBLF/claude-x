# Claude Code Max Design — interface engineering subsystem (Claude Code Max 10.1.0)

This folder is the interface-design and frontend-implementation subsystem of Claude Code Max. It covers UX, visual direction, design systems, frontend implementation, Arabic/RTL, accessibility, motion, and rendered verification. It does not introduce product management, market research, monetization, or business planning.

## Progressive design routing

`DESIGN.md` is a compact router (deliberately not named SKILL.md: a skill package may contain only one SKILL.md). Open only the playbook that resolves the current design uncertainty:

- `playbooks/brief-and-design-routing.md` — task framing, constraints, and design route.
- `playbooks/reference-research.md` — reference selection and source-grounded analysis.
- `playbooks/art-direction-and-prototyping.md` — visual direction and uncertainty-led prototypes.
- `playbooks/anti-generic-art-direction.md` — the anti-generic method: outside-web references, named concept, morphological box, OKLCH colour, Arabic/Latin type pairing, non-default grids, motion personality, generic-AI-UI tell checklist.
- `playbooks/usability-and-reference-intelligence.md` — usability evidence and synthesis.
- `playbooks/information-architecture-and-content.md` — hierarchy, navigation, and content.
- `playbooks/design-system-engineering.md` — tokens, typography, color, grids, responsive rules.
- `playbooks/surface-patterns-and-visual-quality.md` — page and product-surface patterns.
- `playbooks/interaction-contracts-and-motion.md` — states, behavior, motion, and feedback.
- `playbooks/rtl-and-multilingual-engineering.md` — Arabic, RTL, bidi, and localization.
- `playbooks/accessibility-engineering.md` — semantic, keyboard, focus, and assistive-technology requirements.
- `playbooks/component-contracts.md` — reusable component behavior and acceptance criteria.
- `playbooks/implementation-workflow.md` — implementation and release gates.
- `playbooks/visual-quality-and-verification.md` — critique, visual checks, and evidence reporting.

Specialist references remain in `references/`; tools, fixtures, and tests remain in their original folders. Do not load every playbook or reference for a small CSS/component change.

## Validation

```bash
node scripts/ud-validate.mjs
node --test tests/*.test.mjs   # or: node --test tests/  (tests/index.js loads every *.test.mjs)
```

Browser tools require Playwright/Chromium (resolved from the project, `ULTRON_MODULES_DIR`, NODE_PATH, then the global npm root). `ud-axe` additionally requires `axe-core`. Without them the tools exit 3 with `NOT_RUN` (never a pass); `ud-check` still runs its markup-only checks. Automated findings are limited evidence, not proof of usability or WCAG conformance. Release history and validation evidence live in the root `CHANGELOG.md` and `VALIDATION.md`.
