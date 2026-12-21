# US state privacy laws and Global Privacy Control in code

> Read when: the product has US users and runs ads pixels, conversion APIs, data sharing with partners or "sale/share" of data; implementing "Do Not Sell or Share" / "Your Privacy Choices", Global Privacy Control (`Sec-GPC`, `navigator.globalPrivacyControl`, `/.well-known/gpc.json`), California CCPA/CPRA regulations, universal opt-out signals. EU consent rules stay in `gdpr-engineering.md`. Engineering guidance, not legal advice. Verified: 2026-12-21.

## 1. The model differs from the EU
- EU: no non-essential tracking before opt-in. US state laws: tracking may start, but the user can opt out of "sale" and "sharing" (cross-context behavioural advertising) and of targeted advertising and profiling, and many states require opt-in for sensitive data (precise geolocation, health, biometrics, children's data). One codebase serving both needs region-aware defaults: opt-in where EU law applies, honour-opt-out-signals in the US, and the strictest choice when the region is unknown.
- "Sale" is broad: sending identifiers plus browsing events to an ad network or data partner for their own use counts even without money.
- An opt-out must be easy: no account required, no extra steps for people who send a signal, no dark patterns in the choice UI.

## 2. Global Privacy Control: the signal
| Piece | Spec (W3C Working Draft, 2026-09-24) |
|---|---|
| HTTP header | `Sec-GPC: 1` on requests when the user enabled it; absent otherwise. Treat any other value as no signal |
| JavaScript | `navigator.globalPrivacyControl === true` (also in workers), reflects the top-level navigation |
| Site statement | `/.well-known/gpc.json` served as `application/json`: `{"gpc": true, "lastUpdate": "2026-12-19"}` |
| Meaning | Do not sell or share my personal information, including for cross-context targeted ads. Not a deletion request; not about first-party, same-context use |

States whose laws require honouring universal opt-out signals such as GPC (list confirmed by a law-firm survey of July 2025 and the Future of Privacy Forum chart of July 2026; dates from a vendor survey, verify per launch): California 2023-01-01; Colorado 2024-07-01; Connecticut, Texas, Montana, New Hampshire, Nebraska 2025-01-01; New Jersey 2025-07-15; Minnesota 2025-07-31; Maryland 2025-10-01 (FPF notes drafting ambiguity); Delaware and Oregon 2026-01-01. Treat the signal as binding everywhere in the US: one code path is cheaper than eleven.

Enforcement is now coordinated: on 2026-12-09/10 the attorneys general of California, Connecticut, Delaware, Maryland, Minnesota, New Hampshire, New Jersey and Oregon, with the California Privacy Protection Agency, announced a joint sweep contacting businesses whose websites do not appear to process GPC opt-outs. Expect regulators to test with a GPC-enabled browser and watch network traffic: run the section 6 tests before they do. California's AB 566 (signed 2025-10-08) requires browsers to offer an opt-out preference signal by 2027-01-01, so expect GPC traffic to rise sharply in 2027.

Enforcement that shaped practice (California): Sephora USD 1.2M (2022, GPC not processed), Healthline USD 1.55M (2025, data kept flowing to ad partners after opt-outs including GPC), Tractor Supply USD 1.35M (2025, CPPA, no effective opt-out including GPC).

## 3. Honour it everywhere data leaves
The common failure is honouring GPC in the cookie banner while server-side pipes keep sharing.

| Channel | What GPC must change |
|---|---|
| Browser pixels/tags | Do not load ad/sharing pixels; Google consent mode: `ad_storage`, `ad_user_data`, `ad_personalization` = `denied` |
| Server-side conversion APIs (Meta CAPI, Google enhanced conversions, TikTok Events API) | Skip or strip the event for opted-out users: these bypass browser blocking entirely |
| Data partner exports, audience uploads, enrichment vendors | Filter opted-out users from every export job |
| Logged-in account | Store the opt-out on the account and apply it on all devices (California's regulations expect a signal from a known consumer to apply to that consumer; confirm scope with counsel) |
| Analytics used only first-party | Usually unaffected by GPC; check the contract makes the vendor a service provider, not a third party |
| Email/SMS marketing | Separate consent rules; GPC is not an unsubscribe |

## 4. Implementation
**Server middleware (Express).**
```ts
app.use((req, res, next) => {
  const gpc = req.get('Sec-GPC') === '1';
  res.locals.privacy = { optOutSaleShare: gpc || req.user?.optOutSaleShare === true };
  if (gpc && req.user && !req.user.optOutSaleShare) queueOptOut(req.user.id, 'gpc'); // persist once, audit source
  next();
});
```
**Client gate before any sharing tag.**
```ts
const optedOut = navigator.globalPrivacyControl === true || serverPrivacy.optOutSaleShare;
if (optedOut) gtag('consent', 'update', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
else loadAdPixels();
```
**Statement file**: serve `public/.well-known/gpc.json` with `Content-Type: application/json` and keep `lastUpdate` current when the policy changes.

**Record the opt-out as an event** (user id or device id, source `gpc|link|support`, timestamp, policy version), like consent records in `gdpr-engineering.md`; you must show regulators that later exports excluded the person.

## 5. California regulations timeline (CPPA, approved 2025)
| Duty | From |
|---|---|
| Updated regulations in force | 2026-01-01 |
| Risk assessments for the processing types the regulations list (e.g. selling/sharing, sensitive data, ADMT for significant decisions) | Compliance from 2026-01-01; attestation and summary submitted by 2028-04-01 |
| Automated decision-making technology (pre-use notice, opt-out/appeal, access) | 2027-01-01 |
| Cybersecurity audit certification | 2028-04-01 (revenue over USD 100M), 2029-04-01 (USD 50-100M), 2030-04-01 (under USD 50M) |
Engineering share of a risk assessment: data-flow inventory, purposes, retention, safeguards, and evidence the opt-out pipeline works (section 6). AI decision details: `ai-features-privacy.md`.

## 6. Tests that prove it
| Check | How |
|---|---|
| Header honoured | Playwright context with `extraHTTPHeaders: { 'Sec-GPC': '1' }`; assert no requests to ad/pixel hosts on first load and after navigation |
| JS signal honoured | `page.addInitScript(() => Object.defineProperty(navigator, 'globalPrivacyControl', { get: () => true }))`; same assertion |
| Server-side sharing | Fire a purchase as an opted-out user; assert the conversion-API client was not called (mock counter) |
| Exports | Run the audience export job on fixtures; opted-out ids absent |
| Statement | `curl -sI https://site/.well-known/gpc.json` -> 200, `application/json`; body has `"gpc": true` |
| Persistence | Logged-in user with GPC once, then without: still opted out |

## 7. Expert notes
- Region detection is a convenience, not a gate: a Californian on a VPN still sends GPC; honour the signal regardless of IP.
- Do not show a modal asking GPC users to confirm; the signal is the choice. Showing their status ("Opt-out preference signal honoured") is good practice.
- Tag managers fire tags you did not write: configure GPC and consent checks in the container, and audit it after every marketing change.
- "Hashed email" sent to an ad platform is still personal information for these laws and for GDPR; hashing is not anonymisation.

## Sources
- Global Privacy Control, W3C Working Draft: https://www.w3.org/TR/2026/WD-gpc-20260924/
- California CPPA finalized regulations: https://www.cppa.ca.gov/announcements/2025/20250923.html
- State GPC requirements and enforcement summary (facts only): https://cookiechimp.com/blog/global-privacy-control-gpc
- Law-firm list of states requiring opt-out preference signals (2025-07-28): https://www.fisherphillips.com/en/insights/insights/what-website-owners-need-to-know-about-opt-out-preference-signals
- Multistate GPC sweep (2026-12-09/10) and FPF chart summary: https://ppc.land/websites-that-ignore-a-browser-privacy-setting-face-an-eight-state-sweep/
