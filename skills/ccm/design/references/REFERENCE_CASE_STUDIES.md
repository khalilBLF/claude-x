# Reference Case Studies — Transferable Design Reasoning

These are documented examples for design reasoning, not templates to reproduce. The notes distinguish source-stated intent from our interpretation. A company's description of its own redesign is useful primary-source evidence about its design rationale, but it is not automatically independent proof of usability or business impact.

**Inspected:** 2026-12-02; Linear, Vercel (24 px minimum, 44 px on mobile) and WWDC26 session 250 re-opened 2026-12-21. Re-open each source before relying on it in a later project; interfaces and guidance change.

## 1. Linear — reduce competition for attention in a dense product

**Source:** Charlie Aufmann and Maxime Heckel, “A calmer interface for a product in motion,” 12 March 2026. [Original article](https://linear.app/now/behind-the-latest-design-refresh)

### What the team documents

- Feature growth had created more controls, states, and workflow-specific exceptions, contributing to a crowded and inconsistent product.
- The refresh sought to preserve useful information density without making the interface feel overwhelming.
- Navigation and orientation elements were visually reduced so the current work area became more prominent.
- Repeated icons and colored treatments were reduced where they no longer added enough recognition value.
- Borders and separators were softened or removed where their presence did not clarify a meaningful relationship.
- The team used feature flags and a development toolbar to compare old and new behavior incrementally while the shared system evolved.

### Transferable mechanism

A dense interface needs a hierarchy of attention. Not every visible element deserves equal contrast, size, color, or decoration. Visual structure should clarify relationships and orientation, but supporting chrome should recede when the user is engaged in the task itself.

### Product-specific adaptations

- In a dashboard, let the active work surface dominate while navigation, metadata, and secondary actions remain discoverable but quieter.
- In a code or document editor, preserve persistent orientation and tool access, but avoid giving every toolbar item the same visual emphasis.
- In multi-route products, standardize the placement of repeated page-level actions so users do not relearn each route.
- When changing shared components, use incremental rollout or feature flags where the existing architecture supports them; compare old and new behavior under realistic tasks.

### What not to copy / evidence limit

Do not imitate Linear's dark palette, iconography, rounded tabs, exact sidebar proportions, or visual identity. The article reports the team's rationale and process; it does not publish controlled evidence that every change improved task completion for every user group.

## 2. Vercel — operational guidelines as a practical review checklist

**Source:** [Vercel Web Interface Guidelines](https://vercel.com/design/guidelines), a living, non-exhaustive collection. [Inspection source](https://vercel.com/design/guidelines)

### What the guidelines emphasize

- Keyboard operation and visible, unobscured focus.
- Deliberate focus management for dialogs and overlays.
- Respect for browser zoom and paste behavior.
- Loading feedback that preserves the action's label.
- URL-backed state for shareable, refresh-safe navigation where appropriate.
- Optimistic updates only when failure can be reconciled through rollback or Undo.
- Destructive-action safeguards, reduced-motion support, and gestures with alternatives.
- Clear empty/error states, useful next steps, stable skeletons, tabular numbers for comparison, and status cues that do not rely on color alone.

### Transferable mechanism

A mature interface checklist should cover the whole lifecycle of an interaction: before activation, while work is pending, after success, after failure, when no data exists, when the user returns, and when the preferred input method is unavailable.

### Product-specific adaptations

- Convert relevant guidelines into component acceptance criteria rather than pasting them as global commandments.
- Choose URL state for meaningful shareable views; do not encode ephemeral or sensitive state in a URL without considering privacy.
- Use optimistic updates only when the product can reconcile rejected operations and communicate rollback clearly.
- Keep visible labels and accessible names aligned, but allow concise visible labels when the accessible name needs contextual clarification.
- Treat framework-specific suggestions as implementation options, not universal web requirements.

### What not to copy / evidence limit

The page is a living set of Vercel-authored guidelines, not a normative standard. Some values or recommendations may be specific to Vercel's products and stack. For accessibility conformance, use the applicable WCAG success criteria and platform/ARIA guidance, not this page alone. For example, the page's 44px mobile hit-area advice is an ergonomic recommendation; WCAG 2.2 SC 2.5.8 has a 24 CSS px minimum criterion with defined exceptions.

## 3. Apple — simplicity is not the same as minimalism

**Sources:** [Apple Human Interface Guidelines — Design principles](https://developer.apple.com/design/human-interface-guidelines/design-principles) and [WWDC26: Principles of great design](https://developer.apple.com/videos/play/wwdc2026/250/).

### What Apple documents

The 2026 design-principles presentation organizes its guidance around purpose, agency, responsibility, familiarity, flexibility, simplicity, craft, and delight. It explicitly says there is no single formula that guarantees a perfect solution: principles can compete, and the designer must reason about the trade-off. In its simplicity discussion, Apple distinguishes simplicity from minimalism; hiding functionality in one place can make an interface look minimal without making it easier to use. It also notes that adding information or context can make a control simpler to understand.

### Transferable mechanism

Simplicity means reducing the effort required to understand and act—not minimizing the number of visible elements. A short label, clear hierarchy, meaningful status, and recoverable action may require more interface, not less.

### Product-specific adaptations

- Add context to a destructive or irreversible action when it helps the user understand the consequence.
- Keep a frequently used control visible when hiding it would increase memory burden or repeated navigation.
- Use progressive disclosure for advanced options, but do not bury essential functionality behind unexplained modes.
- Make undo and recovery visible where they create meaningful user agency.
- Treat delight as a product emotion and interaction quality, not decorative motion added to every element.

### What not to copy / evidence limit

Do not copy Apple platform components into unrelated web products without adapting to the target platform. Apple's principles are a design framework, not a checklist whose items must all be maximized at once.

## 4. GOV.UK — prototype fidelity should follow the research question

**Source:** [GOV.UK Service Manual — Making prototypes](https://www.gov.uk/service-manual/design/making-prototypes).

### What the guidance documents

Prototypes can range from sketches to working code. Use them to explore, share, and test different approaches before committing to production; choose fidelity according to what needs to be learned. Code prototypes can provide more realistic user-research conditions than rough sketches when interaction matters.

### Transferable mechanism

Build the cheapest prototype capable of answering the current high-value question. Do not spend production-level effort before the uncertain decision is tested.

### Product-specific adaptations

- Use a paper or low-fidelity prototype to test information architecture and terminology.
- Use a clickable prototype to test task order and discoverability.
- Use a coded prototype to test responsive behavior, timing, focus, animation, or realistic system feedback.
- Test two directions under equivalent tasks and content; record the hypothesis before observing.

### What not to copy / evidence limit

The manual's service context and statutory obligations are specific to UK government services. Transfer the prototyping principle, not the government's visual language or policy requirements.

## 5. Cross-reference synthesis

| Design problem | Source-backed pattern | How to adapt | Guardrail |
|---|---|---|---|
| Dense interface feels noisy | Linear reduces attention competition and unnecessary separators | Rank elements by task relevance; soften secondary chrome | Do not hide navigation or essential status |
| Components feel complete only in screenshots | Vercel's checklist covers loading, empty, error, focus, keyboard, and recovery | Define component state contracts and test them | Treat Vercel guidance as informative, not normative |
| Minimal UI feels confusing | Apple distinguishes simplicity from minimalism | Add necessary labels, context, and recovery affordances | Do not add clutter or over-explain routine actions |
| Design decision is uncertain | GOV.UK recommends prototypes to explore alternatives | Choose fidelity based on the question and test cost | Do not confuse prototype feedback with live-product validation |

## 6. Rules for applying case studies

1. State the project question before reading a case study.
2. Capture the source's claim separately from your interpretation.
3. Extract the mechanism, not the exact visual expression.
4. Check the mechanism against the project's accessibility, platform, content, and performance requirements.
5. Decide what to adapt, reject, or prototype.
6. Record the inspection date and source URL in the project's research file.
7. Never use a design team's self-reported rationale as proof of measured business or usability outcomes unless the source provides such evidence and its method.
