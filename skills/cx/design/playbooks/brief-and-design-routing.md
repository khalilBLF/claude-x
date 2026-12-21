# Brief and Design Routing

Load this playbook only when its scope is relevant; routing lives in `../DESIGN.md`. Section numbers are shared across playbooks.

## Non-negotiables

1. **Product truth.** Never invent facts, features, customers, logos, reviews, metrics, prices, awards, security claims or integrations. Missing proof → demonstrate the mechanism or mark proposed copy as proposed.
2. **Direction before components.** A new or brand-led surface gets the direction engine (`anti-generic-art-direction.md` §1: source fields, named concept, morphological box, constraints) before any card or button is written. Adjectives ("clean, modern, premium") are not a direction.
3. **States are part of the design.** Empty, loading, error, success, disabled and long-content states are designed with the default, not after it.
4. **Responsive means re-composed** at 1440, 768, 390 and 320 px, not shrunk.
5. **Render, inspect, repair.** Code not seen in a browser is not finished; when no browser exists, say NOT_RUN.
6. **Evidence stays separate.** Automated findings, human judgment and assumptions are reported apart; a passing script is not WCAG conformance or usability.

## 0. Route the work

| Request | Workflow |
|---|---|
| New landing page / website | Brief → audience questions → references (`reference-research.md`) → direction → content structure → tokens → build → verify |
| New app / dashboard / tool | Brief → jobs and workflows → IA → interaction model and states → direction → tokens/components → build → verify |
| Redesign | Capture current screens and paths → list what must survive (brand equity, learned behaviour) → diagnose by severity → redesign → before/after at the same widths |
| Visual refinement | Read the existing tokens and components → list issues by severity → fix inside the system → regression screenshots |
| Critique only | Inspect the rendered UI and flows → findings with severity, location, evidence, impact and fix (`references/QA_MATRIX.md`); no edits unless asked |
| Single component | Host system first → contract (`component-contracts.md`) → build → keyboard, states, RTL, narrow width |
| Design system | Audit surfaces → primitives, semantic tokens, component contracts, content rules, contribution and deprecation rules |

### Surface mode: the dominant job sets the defaults

Classify by what this screen is for, not by company category; a developer-tools company still has a Persuade page.

| Mode | Optimise for | Density | Grid starting point | Motion | Novelty budget |
|---|---|---|---|---|---|
| **Persuade** (marketing, launch, pricing, storefront) | relevance, proof, one next action | airy, editorial measure | asymmetric or tool-first hero | one authored moment | high |
| **Operate** (SaaS, dashboard, editor, admin) | recognition, control, speed, recovery | dense, 13–14 px secondary text allowed, 16 px body | stable shell + content rails | state-only, 100–200 ms | low in controls, expressive in identity |
| **Read** (docs, reports, articles, learning) | comprehension, navigation, reference | 60–75 ch measure | reading column + margin notes | almost none | medium (type-led) |
| **Experience** (campaign, portfolio, story) | the work itself, without losing navigation | varies | art-directed, but DOM order = reading order | authored, with reduced-motion path | highest |
| **Transact** (checkout, booking, signup) | confidence, total cost, validation, privacy | focused, one column on mobile | single task column + summary rail | feedback only | lowest |

Transact can coexist with Persuade or Operate; it wins wherever money, identity or consent is at stake. Calibrate novelty against task risk with `references/ADAPTIVE_DESIGN_STRATEGY.md`.

### Build strategy

- Existing repository: read `package.json`, framework, routing, styling system, tokens, components and tests first; extend the stack. A second styling system needs a demonstrated reason.
- New project: the smallest robust stack. A static page needs no framework; a multi-route app with real data needs more than one HTML file.
- Design-only request: deliver the contract, wireframe or prototype asked for; do not silently build the application.
- Existing component library (Radix, React Aria, shadcn/ui, MUI…): keep its behaviour and accessibility, restyle through tokens; do not replace proven primitives to look bespoke.

## 1. The brief

Small change: fill it silently. Substantial product or redesign: show a short version when it aligns scope.

```text
PRODUCT        what it is, its differentiating mechanism, maturity
PEOPLE         primary users, expertise, accessibility needs, languages and locale (e.g. ar-DZ + fr-DZ)
CONTEXT        device, environment, frequency, urgency, connectivity, stakes
JOB            what the user must accomplish on this surface
PRIMARY ACTION the next action that matters; secondary actions ranked
CONTENT        confirmed copy, data, assets, proof, policies
SYSTEM         framework, routes, APIs, components, browser and platform targets
SUCCESS        observable outcome (task done, error rate, comprehension)
UNKNOWN        assumptions and the decisions they could flip
```

Ask only when a wrong assumption would change architecture, behaviour, compliance or brand direction, and ask the fewest questions that settle it; otherwise state the assumption and proceed. Never ask for what the brief or repository already says.

### Evidence order

User research, support issues and analytics → existing product, content and brand → platform conventions and standards (WCAG 2.2, HIG, Material, APG) → live references for this exact surface → professional judgment marked as hypothesis. Galleries never overrule user evidence, accessibility or requirements; absent research is stated, not invented.
