# Payments and commerce

> Load when: code takes money or sells things: checkout, carts, orders, refunds, subscriptions, invoices, POS, payouts; `stripe`, `@stripe/stripe-js`, PayPal, Paddle, `@chargily/chargily-pay`, payment webhooks, `orders`/`payments`/`inventory` tables; cash on delivery (COD), VAT/TVA at checkout. Skip when: double-entry books, invoices, reconciliation (`accounting-ledgers`); Shopify/WooCommerce platform code (`ecommerce-platforms`); on-chain tokens (`web3-smart-contracts`). Pairs with: `accounting-ledgers`, `ecommerce-platforms`, `security`. Verified: 2026-12-21.

## Inspect first
1. Provider, SDK, pinned API version: `grep -rn "apiVersion\|Stripe-Version\|new Stripe(" src`, lockfile, account default. Snapshot webhook payloads follow the endpoint/account version, not the request's.
2. Where each amount comes from: trace `amount`/`unit_amount`/`price` to its source. From the request body = first bug.
3. Money types: `float`/`double`/`real` columns, JS `number` math, `toFixed` rounding, currency assumed instead of stored.
4. Webhook routes: raw body before any JSON parser, signature check, event-id dedupe, async processing, subscribed events.
5. Order states and who moves them; guarded `UPDATE ... WHERE status`; unique constraints on provider ids and idempotency keys.
6. Stock decrement (read-then-write race?), reservation expiry, release paths.
7. Test vs live separation: keys, webhook secrets, databases; no live key in `.env.example`, fixtures or CI logs.
8. Algeria/COD/Chargily/Yalidine: read `../../dz.md` first (facts not repeated here).

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Card checkout | Stripe Checkout Sessions, `ui_mode` `hosted_page`, `embedded_page`, `elements` or `form` (since `2026-03-25.dahlia`; old `hosted`/`embedded`/`custom` are rejected) | PaymentIntents only when you must own tax, discounts and currency logic |
| Stripe API version | Pin explicitly; latest GA `2026-12-16.endive` = stripe-node 23.4.0 (2026-12-17, Node >= 20) | One train at a time; a Workbench upgrade can be rolled back for 72 h |
| Global SaaS, no tax team | Merchant of record (Paddle Billing, Stripe Managed Payments) | Own account + Stripe Tax when you file yourself. Lemon Squeezy takes no sign-ups and closes 2027-03-31 |
| Algeria online card | Chargily Pay V2 (EDAHABIA/CIB, `dzd`) behind a flag, COD first | see `../../dz.md` |
| PayPal | Orders v2 server-side, `intent: CAPTURE`, `PayPal-Request-Id` on POSTs | `AUTHORIZE` when you capture at shipping: valid 29 days, capture inside the 3-day honor period or reauthorize; capture at most min(115%, +USD 75) |
| Money type | `bigint` minor units + ISO 4217 code per row | `numeric(19,4)` for rates and ledgers; never float |
| Rounding | Round once at a defined step, half-even for computed tax/FX, allocate remainders | the jurisdiction's or provider's stated rule |
| Idempotency | Key per logical operation (`../api-design/MODULE.md`, `../backend/MODULE.md`) | natural unique keys |
| Subscriptions | Provider billing (Stripe Billing, `billing_mode: flexible`, default from `2025-09-30.clover`) | own billing only with a ledger and dunning |
| PCI scope | Hosted page/iframe/redirect: SAQ A under PCI DSS v4.0.1; since 2025-04-01 the page must also resist script attacks (6.4.3/11.6.1 techniques, or the PCI-compliant provider's confirmation for its embed) | raw card APIs move you toward SAQ D |

## Rules
1. Compute every amount on the server from stored prices, quantities, discounts and tax; the client sends ids and quantities, because a client price is attacker-controlled.
2. Store integer minor units with the currency and convert only at the provider adapter, because floats drop cents and exponents differ (JPY 0, USD 2, KWD 3; Stripe treats ISK and UGX as two-decimal).
3. Grant value only from a verified server signal (signed webhook or server fetch), never from the success redirect, because tabs close and URLs are forgeable.
4. Verify signatures over the exact raw bytes with a timestamp tolerance before parsing JSON, because re-serialised JSON changes bytes and unsigned events are forgeable.
5. Insert the provider event id under a unique constraint in the same transaction as the effect, because delivery is at least once (Stripe live mode retries up to 3 days).
6. Never rely on event order or `created` (one-second resolution): re-fetch the object and apply forward-only transitions, because Stripe guarantees no ordering.
7. Send an idempotency key on every value-creating provider call, derived from your own operation id, because a timeout leaves you unsure whether the first call landed; stripe-node's automatic retry keys only itself, not your job reruns.
8. Never hold a DB transaction or lock across a provider call: write `pending`, call, record the result, because long locks stall checkout.
9. Change order state only with a guarded `UPDATE ... WHERE status IN (...)` and check rows affected, because webhooks and admins race.
10. Reserve stock atomically with an expiry and release it on failure, cancel or expiry, because read-then-write oversells.
11. Never receive, log, store or proxy card numbers or CVC, because touching PAN puts the whole stack in PCI scope.
12. Record a refund row before calling the provider, cap it by `captured - refunded`, and key it, because double refunds are lost money.
13. Keep test and live keys, secrets and databases apart and never test with a real charge, refund or payout, because a test event hitting live fulfilment ships free goods.
14. State tax as sourced facts and send liability questions to an accountant, because it depends on entity, thresholds and product type.

**Expert moves:**
- Classify every decline (needs customer / temporary / do-not-retry) before retrying; cap attempts per card+amount far under network limits (Visa 20 per 30 days and none after Category 1 codes; Mastercard 10 per 24 h and 35 per 30 days; never after MAC 03/21).
- Save cards via `setup_future_usage: 'off_session'` on an authenticated first payment so renewals are MITs; recover `authentication_required` on-session.
- Watch fraud+dispute ratio daily: Visa VAMP 1.5% since 2026-04-01 (CEMEA 2.2%), counted once fraud+disputes reach 1,500 a month; alert at 60%. Card testing has its own VAMP enumeration ratio (20%).
- Store dispute evidence at purchase time (3DS result, IP/device, delivery scan, usage logs, ToS version); refund early-fraud-warned payments at or below the dispute fee.
- Create payment objects on submit, not on page load; rate-limit confirms per IP/device (card testing).
- Provider = truth for payment status, your ledger for balances (`accounting-ledgers`); reconcile daily.

## Patterns
**Money helpers (TypeScript).**
```ts
const EXP: Record<string, number> = { USD: 2, EUR: 2, DZD: 2, JPY: 0, KWD: 3, TND: 3 }; // extend from ISO 4217
export const toMinor = (major: string, cur: string) => {         // parse strings, never floats
  const [i, f = ''] = major.split('.'); const e = EXP[cur];
  if (e === undefined || f.length > e) throw new Error('bad amount/currency');
  return BigInt(i + f.padEnd(e, '0'));
};
export function allocate(total: bigint, weights: bigint[]): bigint[] { // no lost cent
  const sum = weights.reduce((a, b) => a + b, 0n);
  const parts = weights.map(w => (total * w) / sum);
  let rest = total - parts.reduce((a, b) => a + b, 0n);
  for (let i = 0; rest > 0n; i = (i + 1) % parts.length, rest--) parts[i] += 1n;
  return parts;
}
```
DZD has ISO exponent 2 but centimes are unused and Chargily takes whole dinars: pick one convention, document it, convert in the adapter.

**Webhook receiver (Express + Stripe).**
```ts
app.post('/webhooks/stripe', express.raw({ type: 'application/json' }), async (req, res) => {
  let event: Stripe.Event;
  try { event = stripe.webhooks.constructEvent(req.body, req.header('stripe-signature')!, process.env.STRIPE_WEBHOOK_SECRET!); }
  catch { return res.sendStatus(400); }
  const r = await db.query(
    `INSERT INTO provider_events (provider, event_id, type, payload) VALUES ('stripe',$1,$2,$3)
     ON CONFLICT DO NOTHING RETURNING id`, [event.id, event.type, event]);
  if (r.rowCount) await queue.add('stripe-event', { eventId: event.id }); // worker re-fetches the object
  res.sendStatus(200);
});
```
Mount before `express.json()`; Next.js: `await req.text()`. Never pass tolerance `0` (disables the timestamp check). Hand-written parsers: use only `t` and `v1`, accept unknown entries (Stripe adds unsigned `secret`, `destination`, `payload` debug entries).

**Guarded transition and stock (Postgres).**
```sql
UPDATE orders SET status = 'paid', paid_at = now(), payment_id = $2
WHERE id = $1 AND status IN ('pending_payment','payment_failed') RETURNING id; -- 0 rows: log, stop
UPDATE inventory SET available = available - $2 WHERE sku = $1 AND available >= $2 RETURNING available;
INSERT INTO reservations (order_id, sku, qty, expires_at) VALUES ($3, $1, $2, now() + interval '15 minutes');
```

**Server-built Checkout Session.**
```ts
const session = await stripe.checkout.sessions.create({
  mode: 'payment', client_reference_id: order.id, metadata: { order_id: order.id },
  line_items: order.lines.map(l => ({ quantity: l.qty, price_data: {
    currency: order.currency.toLowerCase(), unit_amount: Number(l.unitMinor), product_data: { name: l.name } } })),
  success_url: `${BASE}/orders/${order.id}?session_id={CHECKOUT_SESSION_ID}`,
}, { idempotencyKey: `checkout:${order.id}:v${order.version}` });
```
Fulfil on `checkout.session.completed` when `payment_status === 'paid'`, and on `checkout.session.async_payment_succeeded` for delayed methods.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| `No signatures found matching the expected signature` | Body parsed before verification, or wrong `whsec_` (test/live/CLI) | Raw-body route first; one secret per endpoint and mode |
| Charged, order still `pending` | Fulfilment only on the redirect | Fulfil from webhook or server fetch; redirect page polls |
| Order fulfilled twice | Duplicate delivery or retry after timeout | Unique event id + guarded transition; ack fast, work async |
| Paid order flips to `failed` | Older event processed after newer | Forward-only transitions; re-fetch current state |
| Off by a cent, or charged 100x | Float math, per-line rounding, exponent mix-up (JPY, KWD) | Integer minor units, remainder allocation, per-currency tests |
| Two charges for one click | Double submit, no key | Disable while pending + key per order version |
| Last item oversold | `SELECT` then `UPDATE` in app code | Conditional decrement in one statement |
| Stock stuck reserved | No expiry/release | `expires_at` sweeper + release on `checkout.session.expired` |
| Refund over capture or twice | No refund ledger, unkeyed retry | Refund row first, cap, key per row |
| Upgrade credit larger than paid | Classic billing mode prorations | `billing_mode: flexible`; `invoices.create_preview` with the same `proration_date` |
| Webhooks 400 after secret roll | Old secret on server | Roll with overlap (Stripe keeps old up to 7 days) |
| COD fake orders, parcels returned | No confirmation or limits | Confirmation state + per-phone/IP limits (`../../dz.md`) |
| Session create fails after upgrade | dahlia removed `ui_mode` hosted/embedded/custom and `initCheckout` | `*_page`/`elements`; `initCheckoutElementsSdk` |

## Security
Baseline web security is in `../security/MODULE.md`. Payment-specific:
- Price and coupon tampering: no client amounts; coupons validated server-side with usage limits under a unique constraint.
- Webhook replay: timestamp tolerance (Stripe libraries 5 min; Paddle SDK 5 s) plus event-id dedupe.
- SAQ A: keep checkout pages to minimal scripts with a strict CSP so the script-attack eligibility criterion holds; get the provider's written confirmation for its embed.
- Card testing: limits per IP/account/device on session and intent creation, CAPTCHA, decline-spike alerts.
- Refunds and payouts: role-gated, audited, second approver above a threshold, original method only.
- Restricted keys; never log whole provider objects.

## Performance
- Webhooks ack 2xx fast; queue work (renewal storms at month start).
- Indexes: unique `provider_events(provider, event_id)`, `orders(status, created_at)`, partial `reservations(expires_at) WHERE released_at IS NULL`.
- Hot SKUs serialise on one row: Redis counter + reconciliation, or split stock buckets.
- Store `unit_minor` and price id per order line; catalogue edits never change old orders.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Money math | property tests: `sum(allocate(t,w)) == t`, per-currency `toMinor` cases | PASS/FAIL |
| Signature | fixture body + header signed with a test secret; flip one byte -> 400 | PASS/FAIL |
| Idempotency | same event twice and concurrently -> one effect | PASS/FAIL |
| Ordering | `payment_failed` after `succeeded` -> stays `paid` | PASS/FAIL |
| Oversell | N parallel checkouts for stock 1 -> one reservation | PASS/FAIL |
| Sandbox e2e | `stripe listen --forward-to localhost:4242/webhooks/stripe` then `stripe trigger checkout.session.completed` | needs Stripe CLI login, else `NOT_RUN(unavailable)` |
| API surface | `node "${CLAUDE_SKILL_DIR}/kit/api.mjs" . --read-only` | anonymous 2xx on order/refund ops = FAIL |
| Fix proven, gate | `node "${CLAUDE_SKILL_DIR}/kit/redgreen.mjs"`, then `kit/gate.mjs` | red before, green after; PASS |
Say which parts ran against a sandbox and which were mocked; a mocked provider alone is not PASS for a payment flow.

## Review checklist
- [ ] Amounts computed server-side; no client price or currency reaches the provider.
- [ ] Integer minor units with currency; no float math.
- [ ] Webhook: raw body, signature, tolerance not 0, unique event id, quick 2xx, queued work.
- [ ] Fulfilment only after verified payment state.
- [ ] Guarded, forward-only state transitions with rows-affected checks.
- [ ] Idempotency keys on provider POSTs; no transaction spans a provider call; atomic stock reservation with expiry.
- [ ] Refunds recorded first, capped, keyed, permission-checked, audited.
- [ ] No PAN/CVC in code, logs or analytics; test/live secrets separated, none committed.

## Go deeper
- `stripe.md`: API versions and upgrades, Checkout vs PaymentIntents, dahlia renames, Billing (flexible mode, prorations), refunds, test tooling.
- `webhooks-idempotency.md`: Stripe, Paddle, PayPal, Standard Webhooks signatures; dedupe; ordering; replay and resend windows; reconciliation.
- `pos-offline.md`: offline POS ledger and sync, offline card limits, cash, COD state machine, receipt numbering, multi-channel stock.
- `usage-credits-agentic.md`: entitlements per subscription state, Billing Meters limits, Metronome, prepaid credit ledgers, selling to AI agents (ACP, shared payment tokens).
- `risk-sca-disputes.md`: decline codes and network retry fees, SCA exemptions and MITs, EU PSR changes, 3DS traps, card testing, VAMP and Mastercard programs, dispute evidence.

## Sources
- https://docs.stripe.com/changelog?channel=public
- https://raw.githubusercontent.com/stripe/stripe-node/HEAD/CHANGELOG.md
- https://docs.stripe.com/webhooks
- https://docs.stripe.com/api/idempotent_requests
- https://docs.stripe.com/payments/checkout-sessions-and-payment-intents-comparison
- https://docs.stripe.com/currencies.md
- https://docs.stripe.com/billing/subscriptions/billing-mode
- https://docs.stripe.com/changelog/dahlia/2026-03-25/updates-available-checkout-session-ui-modes.md
- https://developer.paypal.com/docs/checkout/standard/customize/authorization-honor/
- https://blog.pcisecuritystandards.org/faq-clarifies-new-saq-a-eligibility-criteria-for-e-commerce-merchants
- https://www.lemonsqueezy.com/blog/2026-update
- https://paypal.com/us/brc/article/avoid-excessive-retries-penalties (network retry limits)
- https://www.checkout.com/docs/business-operations/manage-disputes/scheme-monitoring-programs (VAMP)
