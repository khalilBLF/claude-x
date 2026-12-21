# Surface Patterns and Visual Quality

Load this playbook only when its scope is relevant; routing lives in `../DESIGN.md`. The repository and installed framework versions are the authority. Section numbers are shared across playbooks.

## 9. Surface playbooks

### 9.1 Persuade: marketing and landing pages

- First screen communicates product, intended audience, differentiated value, credible proof, and primary action.
- Choose a hero composition from the content: product working, typographic statement, real object, editorial image, search/booking tool, comparison, map, or narrative. Do not repeat a single centered headline + two buttons + screenshot formula across projects; pick a grid from the catalogue in `anti-generic-art-direction.md` §5 (asymmetric, unit grid, marginalia, ledger, tool-first, time axis).
- Replace the 3-up feature-card row with a structure that shows how features relate: a ledger of capabilities, a worked example, a before/after of one task, or one lead feature with supporting notes.
- Order sections around the user's unanswered questions. Every section should advance understanding or action; merge thin sections instead of padding the page.
- Use real proof. If proof does not exist, demonstrate the product or explain the mechanism rather than fabricating social proof.
- Explain pricing plainly. Plan names and feature differences must be real. Avoid false urgency and manipulative dark patterns.
- Navigation should be small enough to scan and the main action should remain reachable.

### 9.2 Operate: dashboards and SaaS tools

- Ambition shows as precision: aligned numbers, honest freshness ("updated 2 min ago"), fast keyboard paths; not theatrical chrome.
- Shell from the IA: sidebar when there are more than ~5 persistent areas or they grow, top navigation for a small fixed set (rule of thumb), tabs only for peer views, a command palette (`⌘K`/`Ctrl K`) as an accelerator, never the only route.
- Filters sit next to the data they scope and are reflected in the URL; active filters are visible as removable chips with a "clear all".
- A KPI shows its comparison period and unit; a chart without a question is decoration.
- Density modes only where users ask for them (compact ~32 px rows, comfortable ~44 px); secondary text never below 12 px.
- Design onboarding, empty, no results, import, permission denied, offline, stale and partial-failure states as screens, not afterthoughts.
- Dark mode is a separate mapping of the same semantic roles (`design-system-engineering.md` §5.2).

### 9.3 Transact: checkout, booking, signup

- The full total (tax, shipping, fees) is visible before the payment step; a cost that first appears on the last screen is the costliest checkout defect.
- Guest checkout unless an account is truly required; steps named and countable; progress saved; every error recoverable without re-entry (SC 3.3.7).
- Inputs carry the right `autocomplete` tokens (`name`, `email`, `tel`, `street-address`, `postal-code`, `cc-number`, `cc-exp`, `cc-csc`, `one-time-code`), `inputmode` and `enterkeyhint`; one field per value (never split a card number or OTP into boxes that break paste).
- No surprise fees, preselected consent, fake countdowns or scarcity, or obstructive cancellation.
- The virtual keyboard must not cover the focused field or the submit button: test at 390 × 664 (844 minus a keyboard), keep the primary action in the flow rather than `position: fixed` at the bottom.
- A final review screen for consequential or paid submissions, naming what happens on confirm.

### 9.4 Read: documentation and editorial

- Prioritize readable measure, clear hierarchy, table of contents, meaningful anchors, code examples, footnotes, and search.
- Maintain a consistent reading column while allowing diagrams, tables, and code to use appropriate width.
- Design print styles and copy affordances where useful.
- Provide a clear way back to the document structure and related content.

### 9.5 Experience: portfolio, campaign, interactive story

- Let the work, image, or story lead; keep navigation and controls legible.
- Use immersive techniques only when they strengthen the content. Provide reduced-motion and low-bandwidth alternatives.
- Make the next step discoverable. A beautiful dead end is not a finished experience.
- Ensure focus, keyboard, mobile, loading, and error states remain usable.

### 9.6 Ecommerce

- Product listing: filter/sort state, result count, product comparison cues, stock truth, and predictable card structure.
- Product detail: variant selection, price, shipping, availability, imagery, specifications, return information, and add-to-cart feedback.
- Cart: editable quantity, remove/undo, subtotal clarity, availability changes, and a transparent route to checkout.
- Checkout: reduce distractions but never hide costs, policies, or essential controls.
- Product imagery and copy must accurately represent the product and its variants.

### 9.7 Mobile and native apps

- Follow platform conventions (Apple HIG, Material 3) unless a tested reason departs: back gesture and system back, tab bars vs navigation drawers, sheet behaviour.
- Targets: 44 × 44 pt (Apple), 48 × 48 dp (Android); on the web WCAG 2.2 AA needs 24 × 24 CSS px or spacing, and 44–48 px is the comfort target for primary touch actions, not a WCAG threshold.
- Safe areas (`viewport-fit=cover` + `env(safe-area-inset-*)`), Dynamic Type / font scale up to 200 %, keyboard avoidance, orientation, and reduced motion are part of the layout, not QA afterthoughts.
- Primary actions in the thumb zone on phones (bottom half), destructive ones away from it.
- Test on real devices or emulators; a resized desktop browser does not validate native behaviour.

## 10. Visual quality: anti-template and anti-slop checks

Use these as review prompts, never as universal prohibitions. A visual convention is acceptable when it belongs to the direction and improves communication. The full tell table (T1–T10: violet gradients, glass, default face, uniform cards, centred everything, emoji icons, slogan copy, uniform fade-ups, fabricated proof, neon dark mode) with the replacement for each is `anti-generic-art-direction.md` §4; `ud-check.mjs` reports T1–T6 automatically as INFO lines.

Common default patterns worth challenging:

- Repeated identical cards for every type of content.
- Generic gradient washes, glass panels, glowing borders, or blur without a reason.
- Same hero layout for every marketing page.
- Monospace used only as a shortcut for “technical”.
- Every section using the same eyebrow label and fade-up entrance.
- Repeated arbitrary numbered labels, arrow suffixes, or decorative metrics.
- Decorative sparklines, progress rings, icons, or status colors with no informational role.
- Unsubstantiated trust strips, fake testimonials, fabricated customer logos, or invented performance numbers.
- One palette or typeface reused regardless of the client's world.
- Interface copy that is all slogans and no specific information.

Run five reviews:

1. **Squint test:** blur the page. Does hierarchy remain obvious?
2. **Content test:** hide imagery and decoration. Is the purpose and sequence still clear?
3. **Swap test:** replace the logo with a competitor's. Does the system still feel specifically made for this product?
4. **Deletion test:** remove one ornament, one repeated component, or one section. Does the design become stronger?
5. **Tell scan:** read the `ud-check` "Generic-UI tell" lines; each one is either fixed or justified in the direction contract.

The goal is not maximal novelty. The goal is appropriate, ownable design with disciplined restraint.
