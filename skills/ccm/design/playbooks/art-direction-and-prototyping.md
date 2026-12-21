# Art Direction and Prototyping

Load this playbook only when its scope is relevant; routing lives in `../DESIGN.md`. The repository and installed framework versions are the authority. Section numbers are shared across playbooks.

## 3. Find a differentiated visual world

AI-generated interfaces often converge on familiar combinations. Avoiding a list of clichés is not enough; it can merely create a new cliché. The generative method (source fields outside web design, a named concept, Gerstner's morphological box, a constraint set) and the T1–T10 tell table live in `anti-generic-art-direction.md`; this section frames and selects.

### 3.1 Diagnose the category rut

Write privately:

1. The common visual formula in this category.
2. The predictable “anti-template” response.
3. The most likely generic AI aesthetic.
4. Which parts of the existing product or brand must remain recognizable.

Use the first three as warning signals, not absolute bans. A convention may be appropriate if it communicates a familiar task well or is explicitly requested.

### 3.2 Generate distinct candidate worlds

Create 5–7 directions (use the source-field table and morphological box in `anti-generic-art-direction.md` §1) derived from the audience's environment, cultural references, materials, tools, publications, architecture, rituals, notation, or visual history. Candidates must differ in structural logic, not merely hue. Span at least three material or graphic families (for example: archival print, industrial marking, textile pattern, scientific diagram, photographic editorial, architecture, natural forms, cartography, or digital instrument panels).

For each candidate define:

- A one-sentence metaphor or thesis.
- Why it relates to the audience and the product's actual mechanism.
- Typographic character and hierarchy.
- Ground, surface, ink, accent, and material behavior.
- Grid, density, whitespace, image treatment, and composition.
- Interaction and motion implications.
- The risk of becoming a generic costume or harming clarity.

Do not default to the literal object named by the product. Do not dress an operational app as a cockpit or terminal just because it is technical. Do not force a cultural motif onto a product where it has no authentic relationship.

### 3.3 Select with an explicit scorecard

Score the top three directions from 1–5 on:

- **Audience resonance:** recognizable and appropriate to the actual people.
- **Product legibility:** the visual world makes the product's purpose easier to understand.
- **Distinctiveness:** difficult to predict from category alone.
- **Extensibility:** works across the required pages and states, not only a hero.
- **Craft feasibility:** implementable with available assets, stack, and time.
- **Accessibility resilience:** still works with larger text, high contrast, reduced motion, and RTL where required.

Reject a direction with a serious weakness in legibility, extensibility, or accessibility even if it is visually striking. If the leading directions are close, combine their underlying principles or test two small prototypes; do not use arbitrary randomness as a substitute for judgment.

### 3.4 Define one signature move

Choose one memorable, buildable expression of the product's mechanism. It may be a data treatment, visual metaphor, interaction, navigation behavior, unusual but useful composition, or a recurring visual motif. It must:

- Be relevant to the product, not merely decorative.
- Be understandable without a long explanation.
- Survive responsive layouts and reduced motion.
- Have a fallback and not block the primary task.
- Be used consistently enough to become recognizable, not repeated on every component.

### 3.5 The direction contract

Write this before implementation. Every line must describe a decision, not a mood.

```text
CONCEPT      two-to-four-word name: <source material> + <product mechanism>
THESIS       the idea the surface owns and the convention it refuses
AUDIENCE     the person, context, task, and trust requirement
WORLD        the source world and the principles extracted from references
PALETTE      sampled ground/ink/accent, OKLCH ramps, light + dark mapping, P3 boost if any
TYPE         families and roles, pairing axis, Arabic/Latin pair, variable axes, licence
GRID         container, columns, alignment, density, and responsive changes
COMPOSITION  first viewport / main screen, desktop and mobile
SIGNATURE    distinctive move, location, and fallback
CONSTRAINTS  3–5 hard rules that remove defaults (e.g. no cards; accent < 5 % of pixels)
MOTION       personality, durations, easing/spring, reduced-motion alternative
VOICE        language, tone, terminology, sample real copy
PROOF        facts or product behavior that support the design's claims
```

Run the tell scan (`ud-check` INFO "Generic-UI tell" lines plus T7–T10 by eye) and the guessability test: could someone predict this design from the category name alone? If yes, make the direction more specific. Run the content removal test: with text and imagery temporarily removed, does the composition still have a coherent system? Run the logo swap test: could a competitor replace the logo without the design feeling wrong? If yes, strengthen product-specific structure rather than adding decoration.

For a substantial project, show the contract and one genuinely different alternative to the user before a costly build when their input is available. For small tasks, decide and proceed.

## 16. Prototype before committing to a visual direction

For work with meaningful uncertainty, do not polish the first direction immediately. Create the cheapest artifact that can answer the current question.

### 16.1 Choose fidelity by the question

| Question | Smallest useful prototype |
|---|---|
| Is the information architecture understandable? | Paper outline, sitemap, or low-fidelity wireframe |
| Can users discover the primary action? | Clickable wireframe with real labels |
| Does the visual direction feel right? | Two or three small hero/screen compositions using realistic content |
| Does a complex workflow make sense? | Clickable task prototype with states and representative data |
| Does the interaction meet timing/feedback needs? | Functional component prototype in the target stack |
| Will the system scale across routes and locales? | A representative page plus one dense, one empty, one error, and one narrow-screen state |

Use a prototype to answer a named question. Do not build a polished prototype with no decision attached to it. GOV.UK's service guidance recommends using prototypes to explore and test different approaches before committing to production implementation; choose the prototype fidelity appropriate to the question. See `references/USABILITY_RESEARCH_PLAYBOOK.md`.

### 16.2 Compare directions fairly

When comparing two directions, keep the user task, content, data, viewport, and prototype fidelity comparable. Change the design variable being tested, not five variables at once. Record the hypothesis before observing results. Do not ask “Which looks nicer?” when the real question is task clarity, trust, comprehension, or brand fit.

### 16.3 Prototype exit criteria

Move to production implementation only when:

- The primary user task and success state are explicit.
- The information hierarchy has no unresolved high-severity ambiguity.
- The direction is coherent across at least one narrow and one wide composition.
- High-risk interaction patterns have been modeled, including errors and recovery.
- The team knows which decisions are evidence-based and which remain hypotheses.
