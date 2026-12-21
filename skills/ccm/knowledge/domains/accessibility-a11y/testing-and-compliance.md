# Accessibility testing in CI, manual audits and EU compliance

> Read when: adding axe/Playwright checks to CI, choosing what to automate vs test by hand, writing an accessibility statement, ACR/VPAT or audit report, or answering "does the European Accessibility Act apply to us and by when". Verified: 2026-12-21.

## What automation can and cannot prove
| Layer | Tool (verified 2026-12) | Catches | Misses |
|---|---|---|---|
| Lint | eslint-plugin-jsx-a11y 6.10.2, eslint-plugin-vuejs-accessibility, Angular ESLint template a11y rules | missing alt, click on div, bad ARIA attribute names, positive tabindex | anything runtime: names from props, state |
| Rendered rules | axe-core 4.14.1 via `@axe-core/playwright` 4.14.1 (Playwright 1.66) | contrast, names, ARIA validity, labels, landmarks, `lang`, duplicate ids | focus order, keyboard traps, meaning of alt text, announcements, reflow |
| Structure | Playwright `toMatchAriaSnapshot` / `ariaSnapshot()` | role/name/state regressions (a button losing its name, a heading level change) | whether the tree is usable |
| Keyboard scripts | Playwright `page.keyboard` | unreachable controls, focus loss after close, traps | comfort, efficiency |
| Human | screen reader + keyboard + zoom passes | everything above, in context | coverage over time (sample) |
Rule of thumb: automation guards regressions; humans find the blocking issues. Never write "WCAG compliant" from automated results.

## Playwright + axe setup that does not rot
```ts
// tests/a11y/fixture.ts
import { test as base, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
export const test = base.extend<{ axe: () => AxeBuilder }>({
  axe: async ({ page }, use) => { await use(() => new AxeBuilder({ page }).withTags(TAGS)); },
});
export { expect };

// tests/a11y/routes.spec.ts
for (const path of ['/', '/ar', '/search?q=test', '/checkout']) {
  test(`axe ${path}`, async ({ page, axe }, info) => {
    await page.goto(path); await page.getByRole('main').waitFor();
    const r = await axe().analyze();
    await info.attach('axe', { body: JSON.stringify(r.violations, null, 2), contentType: 'application/json' });
    expect(r.violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`)).toEqual([]);
  });
}
test('menu open state', async ({ page, axe }) => {
  await page.goto('/'); await page.getByRole('button', { name: /menu|القائمة/i }).click();
  expect((await axe().include('#main-menu').analyze()).violations).toEqual([]);
});
```
- Scan every interactive state (menus, dialogs, error states, empty states, dark mode, RTL locale), not just page load.
- Assert on a fingerprint (rule id + targets), not whole violation objects (they contain changing HTML).
- `exclude()` drops every rule for the whole subtree: prefer `disableRules([...])` for a known issue, with a ticket link in a comment and an expiry date.
- Also run with `page.emulateMedia({ colorScheme: 'dark' })` and `{ reducedMotion: 'reduce' }`, and at 320px width.

## Aria snapshots as a contract
```ts
await expect(page.getByRole('navigation', { name: 'Main' })).toMatchAriaSnapshot(`
  - list:
    - listitem:
      - link "Home"
    - listitem:
      - link /Orders \\(\\d+\\)/
`);
```
Regenerate with `npx playwright test --update-snapshots` only in a reviewed commit; a diff in a snapshot is a UX change for screen reader users and deserves review like a visual diff.

## Keyboard regression test
```ts
test('checkout works with keyboard only', async ({ page }) => {
  await page.goto('/cart');
  await page.keyboard.press('Tab');                 // skip link
  await expect(page.getByRole('link', { name: /skip/i })).toBeFocused();
  // ...press Tab/Enter only; never page.click() in this test
  await page.getByRole('button', { name: 'Remove item' }).focus(); await page.keyboard.press('Enter');
  await expect(page.locator(':focus')).not.toHaveCount(0); // focus did not fall to body
});
```

## Manual audit script (per key flow, ~1 h)
1. Keyboard only: every action reachable, visible focus, logical order, Esc closes overlays, no trap.
2. Screen reader (one desktop, one mobile): names, roles, states, announcements, headings and landmarks.
3. Zoom 200% and 400%; viewport 320px; text spacing override (bookmarklet applying 1.5 line-height, 0.12em letter, 0.16em word, 2em paragraph). Scripts that do not use letter spacing, like Arabic, conform with the properties that exist for them (1.4.12 exception).
4. Forced colours (Windows contrast themes) and dark mode.
5. Reduced motion on: nothing large still moves; carousels paused.
6. Content: link text meaningful out of context, errors explain the fix, alt text describes purpose, captions and transcripts for media.
7. Cognitive: time limits adjustable (2.2.1), no puzzle at sign-in (3.3.8), help in a consistent place (3.2.6).
Log each finding with: SC number, severity (blocker / serious / moderate), location, steps, expected vs actual, suggested fix.

## EU: European Accessibility Act (Directive (EU) 2019/882)
- Applies from 2025-06-28 (Art. 31). Services in scope include e-commerce, consumer banking, e-books, electronic communications, passenger transport services (websites, apps, e-tickets), access to audiovisual media services; products include computers, phones, e-readers, payment terminals, ATMs and ticketing/check-in kiosks.
- Microenterprise = fewer than 10 persons and annual turnover or balance sheet total <= EUR 2 million (Art. 3(23)). Microenterprises providing services are exempt from the service requirements (Art. 4(5)); product makers are not exempt.
- Transition (Art. 32): products lawfully used to provide a service before 2025-06-28 may keep being used until 2030-06-28; service contracts agreed before that date run until expiry, max five years; member states may allow self-service terminals up to 20 years of use.
- Disproportionate burden exception must be documented and reassessed at least every five years (Art. 14).
- Presumption of conformity comes from harmonised standards: EN 301 549 v4.1.1 (published 2026-09-02) adopts WCAG 2.2 AA and adds non-web clauses (for example real-time text with voice and video); citation in the Official Journal was expected 2027-01-22. Build to WCAG 2.2 AA now.
- Penalties and enforcement are national: the product owner, not the developer, decides legal positions. Engineers supply evidence: test reports, the statement, a feedback channel.

## US: what applies and by when
- ADA Title II (state and local government, including public universities and their vendors' web content and apps): DOJ rule adopts WCAG 2.1 AA. An interim final rule of 2026-04-20 moved compliance to 2027-04-26 for entities serving 50,000+ people and 2028-04-26 for smaller entities and special district governments. Building to 2.2 AA satisfies 2.1 AA.
- ADA Title III (private businesses open to the public) has no web regulation yet; WCAG 2.x AA is the yardstick plaintiffs and courts use.
- Section 508 (federal agencies and what they buy): the ACR uses the VPAT 508 edition.
- "Accessibility overlay" scripts do not make a site conform: in April 2025 the FTC finalised an order making accessiBe pay $1M for claiming its AI widget made sites WCAG-compliant. Fix the source.

## Accessibility statement and ACR (what to produce)
- Statement page: standard and level targeted, conformance status (full/partial/none), known limitations with planned fix dates, feedback contact with response time, date of last review, enforcement procedure where required.
- ACR/VPAT (ITI VPAT 2.5 editions: WCAG, 508, EU EN 301 549, INT): criterion-by-criterion "Supports / Partially supports / Does not support / Not applicable" with remarks. Base it on a dated audit, never on axe output alone.
- Keep both in the repo (`docs/accessibility/`), regenerate on each major release, and link known issues to tickets.

## Sources
- https://playwright.dev/docs/accessibility-testing
- https://playwright.dev/docs/aria-snapshots
- https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html
- https://www.legislation.gov.uk/eudr/2019/882/body/adopted/data.pdf
- https://www.consilium.europa.eu/en/policies/accessibility-goods-services/
- https://www.deque.com/blog/en-301-549-v4-1-1-is-final-what-changed-what-it-means-and-what-you-should-do/
- https://webaim.org/projects/million/
- https://www.federalregister.gov/documents/2026/04/20/2026-07663/extension-of-compliance-dates-for-nondiscrimination-on-the-basis-of-disability-accessibility-of-web
- https://ftc.gov/news-events/news/press-releases/2025/04/ftc-approves-final-order-requiring-accessibe-pay-1-million
