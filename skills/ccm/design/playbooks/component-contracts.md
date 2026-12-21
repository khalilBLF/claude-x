# Component Contracts

Load this playbook only when its scope is relevant; routing lives in `../DESIGN.md`. The repository and installed framework versions are the authority. Section numbers are shared across playbooks.

## 19. Component contracts and interaction coverage

Before implementing a non-trivial reusable component, write a compact contract. Use `references/COMPONENT_CONTRACTS.md`.

A component contract defines:

- Purpose and user outcome.
- Anatomy and semantic HTML element(s).
- Variants and the rule for choosing each variant.
- State model: idle, hover, focus, pressed, selected, disabled, loading, success, error, empty, and expanded/collapsed where relevant.
- Keyboard interaction and focus entry/exit behavior.
- Accessible name, role, value, status announcements, and relationships.
- Responsive behavior, content wrapping, and touch target behavior.
- RTL and mixed-direction behavior.
- Reduced-motion and forced-colors behavior.
- Error/recovery behavior and test scenarios.

Prefer native platform semantics over custom ARIA widgets. If a custom composite widget is necessary, implement and test the relevant WAI-ARIA Authoring Practices keyboard model; do not invent keyboard conventions.
