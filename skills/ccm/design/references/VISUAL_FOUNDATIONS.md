# Visual Foundations — Craft Decisions and Checks

Decisions a design agent can make and then verify on a screenshot. Each item is a test with a pass condition, not a principle to agree with. Direction and anti-generic method: `../playbooks/anti-generic-art-direction.md`; tokens: `../playbooks/design-system-engineering.md`.

## 1. Hierarchy

A screen has one first read, one second read, and everything else. Build it with at most three of: scale, weight, colour value, position, space; more levers at once read as noise.

| Check (on the real screenshot) | Pass condition |
|---|---|
| Blur to ~8 px (squint) | the primary element and the primary action are still the two strongest shapes |
| Read only headings | they tell the page's story in order; none is a slogan with no content |
| Read only buttons and links | the action model is clear; one primary action per view or step |
| Remove the largest image | the purpose is still clear in the first viewport |
| Text at 200 % | hierarchy survives; nothing overlaps or clips |
| Greyscale | state, errors and data series stay distinguishable (colour is never the only cue) |

Type scale ratios: product UI 1.125–1.25 between adjacent roles (dense tools need small steps), editorial 1.25–1.333, campaign display 1.5+ with a weight jump (e.g. 300 against 800). Adjacent roles must differ by at least ~2 px or one clear weight step, or they read as the same role (rule of thumb).

## 2. Composition and grid

- Choose the grid from the content (catalogue: anti-generic §5); a fixed 12-column template is not a decision.
- Every column has a job; every edge either aligns with another edge or is a deliberate break, repeated so it reads as rule rather than accident.
- Spacing grammar: space inside a group < space between groups < space between sections (e.g. 8 / 24 / 64 px). If inner spacing equals outer spacing, grouping disappears.
- Optical corrections are allowed and expected: round and pointed shapes overshoot the box slightly, play-icons sit right of the mathematical centre, all-caps labels need positive tracking, large display type needs negative tracking (Latin only, never Arabic).
- Asymmetry still balances: a heavy block on the start side is answered by space, a smaller block or a strong line on the other side.
- Test the composition with long translated text, missing images and empty data; the layout must still be intentional.

## 3. Perception checks (Gestalt as review questions)

- **Proximity:** would a stranger group these items the way the data groups them? Fix with spacing before adding borders.
- **Similarity:** do things that look alike behave alike? Two different actions must not share a style; one action must not have two styles.
- **Common region:** is every container earning its border? Cards around single items are tell T4.
- **Continuity:** does the eye travel the intended path (reading direction: start edge first, mirrored in RTL)?
- **Figure/ground:** is the active layer distinct without relying on blur or shadow alone?

These are tendencies, not laws; familiarity and culture override them.

## 4. Typography decisions

- One family can carry a product; a second needs a distinct role; pair by contrast on one axis and agreement on another (anti-generic §2).
- Measure 60–75 Latin characters for reading text; 45 minimum on phones; tables and labels are exempt.
- Line height: body 1.4–1.6 Latin, 1.6–1.9 Arabic; headings 1.05–1.25; tighter as size grows.
- Never fake styles: no synthetic bold or italic (`font-synthesis: none`), no mono as "technical" costume, no all caps on Arabic (it has no case) or on running text.
- Failure signals to look for in the screenshot: heading and body look like two brands; pale body text tuned for a screenshot; repeated sizes with no role; fallback font visible after load; text on a photo without a scrim or solid band.

## 5. Colour and material

- Roles before swatches: ground, surface, text levels, accent, focus, selection, status (background + foreground + icon each), data.
- Accent budget: the accent covers a small share of pixels (≤ ~5–10 % is a useful constraint) so it still means "act here".
- Check contrast on the actual rendered pair, including opacity, overlays and imagery; check hover, pressed, selected, disabled-but-readable, focus and error states in both modes.
- Texture, grain, gradients, blur and glow are allowed only when they explain material or focus, and never under body text.

Palette coherence test: clear ground/surface relationship; three legible text levels; an accent that passes contrast and is scarce; distinct status colours with non-colour cues; data colours suited to the data type; a dark (and forced-colours) mapping; a reason traceable to the design world.

## 6. Density

Density follows task frequency and expertise, not taste. High-frequency expert tools: related values visible together, compact rows (~32 px), keyboard paths. Unfamiliar or high-stakes flows: one question per step, explanation in place, generous spacing. Red flags: a hero that pushes the only useful content below the fold; cards around every small group; tight spacing between unrelated actions; dashboards with five tiles and no comparisons.

## 7. Icons and illustration

Prefer common, tested metaphors; label icons whose meaning is ambiguous, critical or rare. One library, one stroke weight per size, aligned to the text cap height. Illustration explains a process or concept; it never fills an empty card. Decorative art is hidden from assistive technology.

## 8. Image art direction brief

Before choosing or generating an image, write: narrative job (evidence, identity, instruction, mood, anchor); subject and action; viewpoint; light and colour relation to the UI; focal point and crop-safe area per aspect ratio (16:9, 4:5, 1:1); mobile crop; authenticity (real product, real people and place, or clearly illustrative); source and licence. Reject: generic AI business scenes, abstract 3D blobs, fake UI screenshots, text baked into images, mixed image styles in one product.

## 9. Traditions worth borrowing (as lenses)

- **Dieter Rams:** is every element useful and honest about the product's capability? Restraint never removes information users need. [Vitsœ — good design](https://www.vitsoe.com/gb/about/good-design)
- **Josef Müller-Brockmann:** derive the grid from the content and let it organise every page. [Grid Systems in Graphic Design (cAnon)](https://www.canonreferences.com/alandala/grid-systems-in-graphic-design)
- **Edward Tufte:** show the data with integrity, label directly, remove non-data ink in analytical charts (not a rule for every brand graphic). [The Visual Display of Quantitative Information](https://www.edwardtufte.com/book/the-visual-display-of-quantitative-information/)
- **Nielsen's heuristics:** a review checklist, not a usability test. [NN/g — 10 Usability Heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/)
- **Don Norman:** signifiers, mapping, feedback, constraints, mental models. [jnd.org — books](https://jnd.org/books/)

## 10. Final visual critique

At actual size and reduced: first 5 seconds (what, for whom, what next); first 30 seconds (structure, value, trust); repeated use (can I operate it without relearning); stress (error, long text, slow load, 320 px, zoom, missing media); identity (would a competitor's logo fit without changes? then the system is not yet specific). Fix task and hierarchy problems before decoration; finish by deleting what does not serve the direction or the task.
