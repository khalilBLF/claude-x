# Reference Research and Maintenance

Load this playbook only when its scope is relevant; routing lives in `../DESIGN.md`. The repository and installed framework versions are the authority. Section numbers are shared across playbooks.

## 2. Research before art direction

Research is purposeful, bounded, and comparative. Do not browse randomly or use the same gallery for every brief.

### 2.1 Select references by the question

Use `references/REFERENCE_LIBRARY.md` as the starting index. Load only the specialist guides needed for the current task:

- `ADAPTIVE_DESIGN_STRATEGY.md` — calibrate visual novelty, density, predictability, and design-system depth to user needs and task risk.
- `VISUAL_FOUNDATIONS.md` and `TYPE_RESOURCES.md` — art direction, composition, typography, font pairing, licensing, and multilingual type QA.
- `UX_PATTERNS.md` and `COMPONENT_CONTRACTS.md` — product flows, semantics, state models, keyboard behavior, and interaction acceptance criteria.
- `RTL_CHECKLIST.md` — Arabic, bidirectional text, locale formats, and mixed-direction content.
- `QA_MATRIX.md` — risk-based release checks and verification scope.
- `USABILITY_RESEARCH_PLAYBOOK.md` — selecting and running user research methods.
- `REFERENCE_ANALYSIS_CARDS.md` and `REFERENCE_CASE_STUDIES.md` — extracting transferable principles and separating source claims from interpretation.
- `TOKEN_INTEROPERABILITY.md` — token exchange and governance across tools.
- `EXPERIMENTS_AND_METRICS.md` — product outcomes, experiment design, and responsible measurement.

Do not load every guide for a small change. Typical research sources include:

- Award-led and experimental digital work: Awwwards, The FWA, Recent.
- Carefully curated whole websites and visual systems: SiteInspire, Land-book.
- Landing pages and individual sections: One Page Love.
- Real mobile and web product screens and flows: Mobbin.
- Production interaction and component behavior: Apple HIG, Material Design, Fluent, Shopify Polaris, GOV.UK Design System, Radix, WAI-ARIA APG.
- Usability principles and research framing: Nielsen Norman Group and government service-design guidance.

A visually striking showcase is a source of composition, typography, and motion ideas—not proof that a control is usable. A production design system is evidence for behavior and consistency—not an instruction to adopt its brand appearance.

### 2.2 Research protocol

For a large task, inspect 5–8 strong references across at least three distinct visual families and more than one source type. For a small component, inspect 2–4 relevant references. Fewer, well-chosen references are better than a large unsorted moodboard.

For each reference, record:

- Name and direct URL; date inspected if freshness matters.
- Why it is relevant to this product and this particular design question.
- What works: hierarchy, rhythm, type, palette, imagery, interaction, motion, responsive composition, content sequence, or feedback.
- Why it likely works: the user need or perception it supports.
- What does **not** transfer: different audience, product, device, information density, business model, or accessibility constraints.
- What principle can be adapted without copying the source's identity.

Inspect the live experience where possible, not only a thumbnail. Look at the initial viewport, one meaningful middle section, footer or terminal state, mobile width, and at least one real interaction. For product flows, follow the complete task path and observe error, loading, empty, and success states where available.

### 2.3 Decompose, do not clone

Extract independent design decisions: one source may inform typographic hierarchy, another navigation, another dense-data behavior, and another motion timing. Do not reproduce a recognizable page, distinctive composition, illustration, copy, or brand treatment wholesale. Do not copy proprietary assets or use a reference's screenshot as the output itself. Preserve the user's own brand and product logic.

### 2.4 Turn research into decisions

Create a short reference matrix:

| Question | Reference evidence | Principle to adapt | Product-specific interpretation |
|---|---|---|---|
| What problem are we solving? | Concrete pattern observed | Why it works | How it changes here |

At the end, state which reference principles were adopted and which were deliberately rejected. If research access is unavailable, say so and base the direction on supplied materials plus established standards; never fabricate inspected references.

## 15. Reference and standards maintenance

`references/REFERENCE_LIBRARY.md` contains the curated source index; `REFERENCE_CASE_STUDIES.md` provides documented examples and transferable mechanisms; `VISUAL_FOUNDATIONS.md`, `UX_PATTERNS.md`, `RTL_CHECKLIST.md`, `QA_MATRIX.md`, `TYPE_RESOURCES.md`, `REFERENCE_ANALYSIS_CARDS.md`, `COMPONENT_CONTRACTS.md`, `USABILITY_RESEARCH_PLAYBOOK.md`, `TOKEN_INTEROPERABILITY.md`, and `EXPERIMENTS_AND_METRICS.md` provide deeper working guides. Use primary/official sources for standards, platform behavior, and component semantics. Inspiration galleries are for visual exploration. Verify current guidance when a project depends on a changing browser feature, platform guideline, legal requirement, or standard revision. Record the date and source for any important externally-derived requirement.

Do not reproduce long passages from reference material. Summarize the principle in your own words and link to the original source. Do not assume a gallery's featured site is accessible, performant, usable, or appropriate to copy.

## 24. Version and reference maintenance

For every release of this skill or of an adopted design system, update the root `CHANGELOG.md`, `VALIDATION.md` and the relevant reference review date. Prefer official primary sources for standards and platform behavior; use professional research for methods and inspiration sites for exploration. Note whether each item is normative, informative, empirical or inspirational. Remove stale or redirecting URLs, and do not claim a source was inspected unless it was actually opened during the current research pass.
