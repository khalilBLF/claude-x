# Design QA Matrix

Use this matrix to choose tests according to the surface and risk. A check marked “manual” cannot be considered complete from a static analyzer alone.

| Surface | Required states/areas | Responsive review | Interaction/accessibility review | Content/data review |
|---|---|---|---|---|
| Marketing page | Hero, nav, proof, features, pricing if present, footer, 404 | Wide, tablet, narrow phone, 320px reflow | Keyboard, mobile nav, CTA, reduced motion | Real proof, factual claims, link destinations |
| SaaS dashboard | Shell, filters, table/chart, details, create/edit, empty/error/loading | Wide, compact, narrow, zoom, short height | Keyboard, dialogs, menus, sort, filters, bulk action, focus restoration | Long names, large numbers, no data, stale data, permissions |
| Ecommerce | Listing, product detail, variant, cart, checkout, confirmation | Desktop, tablet, phone, keyboard-open | Filter, sort, variant, quantity, remove/undo, form validation | Price, inventory, shipping, tax, return policy, true imagery |
| Booking/transact | Search, selection, details, review, confirmation | Narrow phone, zoom, time/date picker | Keyboard picker, errors, back/forward, duplicate submit | Date/time zone, total price, availability, cancellation terms |
| Editorial/docs | TOC, anchors, body, code, tables, footnotes, search | Long measure, phone, print, zoom | Keyboard anchors, copy controls, heading structure | Reading order, citations, update date, code correctness |
| Portfolio/experience | Hero, work gallery, detail, transition, contact | Wide, tablet, narrow phone, low bandwidth | Focus, navigation, pause/reduced motion, fallbacks | Work attribution, image alt, media captions |
| Arabic/RTL | All relevant components | RTL at all target widths | RTL focus order, dialog, menus, forms, screen-reader language | Mixed bidi, fonts, locale formats, translated copy |

## Severity rubric

- **Critical:** blocks the primary task, causes data loss, exposes sensitive information, creates a security risk, or makes a core interaction impossible for a user group.
- **High:** major functional, content, accessibility, or responsive defect with no reasonable workaround.
- **Medium:** meaningful friction, confusing hierarchy, inconsistent state, or defect affecting a subset of users/tasks.
- **Low:** polish issue with limited task impact.
- **Observation:** a hypothesis or subjective critique requiring evidence before changing the design.

Always include reproduction steps, affected route/component, expected behavior, observed behavior, impact, evidence (screenshot/log/video if available), and a recommended fix.

## Evidence labels for reports

- **Verified:** reproduced or directly measured in the current build.
- **Observed:** visible/usable issue identified during inspection but not quantified.
- **Heuristic:** risk inferred from established guidance; needs validation.
- **Not tested:** no evidence available; do not imply pass.
- **Not applicable:** include a reason.
