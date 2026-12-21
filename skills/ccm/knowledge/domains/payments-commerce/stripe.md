# Stripe in depth

> Read when: the project uses Stripe (stripe-node, Stripe.js, Checkout, Billing, Terminal) and you are integrating, upgrading the API version, or debugging charges, subscriptions or refunds.

Facts verified 2026-12-21 against docs.stripe.com, the API changelog and the published stripe-node 23.4.0 package (facts only, own words).

## Versions and upgrades
- API versions are named by date plus a release-train name. Recent trains: `2025-09-30.clover`, `2026-03-25.dahlia`, `2026-09-30.endive`; the latest GA when checked was `2026-12-16.endive`. Within a train, monthly versions add features without breaking changes; a new train can break.
- The account has a default version; each request can override it with the `Stripe-Version` header (the SDK sets it from its pinned version or from `apiVersion`). Webhook payloads use the endpoint's configured version: when you upgrade, create a new endpoint on the new version, run both, then remove the old one.
- stripe-node 23.4.0 (published 2026-12-17) pins `2026-12-16.endive` and needs Node >= 20; 23.0.0 (2026-09-30) moved to the endive train. Typed SDKs pin an API version, so a major SDK upgrade is also an API upgrade: read both changelogs.
- stripe-node retries a failed safe request once by default (`maxNetworkRetries`, settable per request) and adds idempotency keys to those retries itself. That covers only its own retries; your queue reruns and user double-clicks still need your key.
- Upgrade path: read the changelog entries between your version and the target, run the integration tests with the new version header, upgrade webhook endpoints, then switch the default. A Workbench upgrade of the account default can be rolled back for 72 hours. Keep the pin in code so production never floats.

## Checkout Sessions or PaymentIntents
- Stripe now recommends the Checkout Sessions API for most integrations. It handles line items, tax (`automatic_tax: { enabled: true }`), discounts, shipping, currency presentment and many payment methods.
- `ui_mode` values since `2026-03-25.dahlia`: `hosted_page` (default, redirect), `embedded_page`, `elements` (you render Checkout elements) and `form` (Checkout form with Adaptive Pricing by default). The old `hosted`, `embedded` and `custom` are rejected on dahlia and later. `elements` forbids `success_url`, `cancel_url`, `custom_fields`, `custom_text`, `branding_settings` and `submit_type`; `return_url` is required there when redirect-based methods are on.
- Elements on a Checkout Session (React): `@stripe/react-stripe-js/checkout` exports `CheckoutElementsProvider`; vanilla Stripe.js uses `stripe.initCheckoutElementsSdk(...)`; confirm with `actions.confirm()` from the checkout object.
- The dahlia train renamed `initCheckout` to `initCheckoutElementsSdk` (the old name throws `IntegrationError`) and `initEmbeddedCheckout` to `createEmbeddedCheckoutPage`; `initCheckoutFormSdk` serves `ui_mode: "form"`. In React, `@stripe/react-stripe-js` 8 exports `CheckoutElementsProvider`, `CheckoutFormProvider` and `EmbeddedCheckoutProvider`. Code with `ui_mode: "custom"` predates dahlia: move enum, init call and SDK majors together.
- `expires_at` can be 30 minutes to 24 hours after creation (default 24 h). Match it to your stock reservation and listen for `checkout.session.expired` to release stock.
- Limits: `payment` mode takes up to 100 line items (optional items included); `subscription` mode 20 recurring + 20 one-time. `client_reference_id` up to 200 characters.
- Stripe asks you to protect the Session-creation endpoint with access controls and limits on repeated creation: it is a card-testing target.
- Use PaymentIntents directly only when you need full control (own tax engine, unusual flows, saved-card off-session charges built by hand). You then own amount calculation, currency handling and status polling.

## Server rules for Checkout
1. Build `line_items` from your database (`price` ids you created, or `price_data` with server amounts).
2. Set `client_reference_id` and `metadata.order_id` so webhooks map back to your order.
3. Pass an idempotency key tied to the order version so a retried create returns the same session.
4. On `checkout.session.completed` check `payment_status`. `paid` means fulfil now; `unpaid` with a delayed method means wait for `checkout.session.async_payment_succeeded` or `..._failed`.
5. The success page reads `session_id` only to show status; it never fulfils.

## Idempotency (v1 API)
- Header `Idempotency-Key`, up to 255 characters, POST requests only.
- The first result is saved, including 500 errors, and replayed for 24 hours. Reusing a key with different parameters is an error.
- Requests that fail validation or that conflict with a concurrent request using the same key are not saved: you may retry them.
- v2 API endpoints keep retrying failed work to completion with the same key; read the v2 docs before assuming v1 semantics.
- Key design: `<operation>:<your entity id>:<version>`, for example `refund:rf_123`. Stripe suggests random V4 UUIDs; that is fine only if you generate it once per operation and store it before the call. A fresh UUID per attempt defeats the purpose. Keep personal data (emails) out of keys.
- Keys are removed after at least 24 hours; a key reused after that is a new request, so a retry job that can run days later must first look up whether the object exists (metadata with your id).

## Amounts and currencies
- Amounts are integers in the currency's smallest unit. Zero-decimal currencies (for example JPY) send the whole amount; three-decimal currencies have their own rounding rules in the docs.
- Special cases: ISK and UGX are sent as two-decimal values for backwards compatibility; payouts in HUF and TWD must be divisible by 100.
- Minimum charge amounts exist per currency (for example USD and EUR 0.50, GBP 0.30). Maximum amount length is 8 digits for most methods and 12 for cards.
- Always send lowercase ISO codes and keep the currency on your order row.

## Billing (subscriptions)
- `billing_mode: { type: "flexible" }` is the default from `2025-09-30.clover` (available from `2025-06-30.basil`). A subscription cannot move back to classic. Flexible mode computes prorations from what was actually billed, which avoids over-crediting after price changes.
- `proration_behavior`: `create_prorations` (default, items land on the next invoice), `always_invoice` (bill now), `none`.
- Preview a change with `stripe.invoices.createPreview({ subscription, subscription_details: { items, proration_date } })`, show the result, then update with the same `proration_date` so the customer pays what they saw. Prorations are computed to the second.
- Negative prorations become credit on the customer balance; they are not refunded to the card automatically.
- Drive access from your own `subscriptions` table updated by webhooks (`customer.subscription.created|updated|deleted`, `invoice.paid`, `invoice.payment_failed`), not by calling Stripe on every request.
- Dunning: configure Smart Retries and emails in Billing settings; on `invoice.payment_failed` show an in-app banner and a Customer Portal link; downgrade only when the subscription status becomes `unpaid` or `canceled` per your policy.

## Refunds and disputes
- Create your refund row first, then `stripe.refunds.create({ payment_intent, amount }, { idempotencyKey: 'refund:' + row.id })`. Partial refunds are allowed up to the captured amount.
- Refunds can be `pending`, `succeeded`, `failed` or `canceled`; update from `refund.updated` / `charge.refunded` webhooks.
- Disputes: timelines, fees, evidence by category and webhook handling are in `risk-sca-disputes.md`.

## Webhooks summary
Raw body, `Stripe-Signature` with `t` and `v1` (ignore `v0` and the unsigned `secret`/`destination`/`payload` debug entries), default tolerance 5 minutes, live retries up to 3 days, no ordering, dedupe on event id. Up to 16 event destinations per account. Thin events (`parse_event_notification`, then `fetchRelatedObject()`) carry ids only and are Stripe's recommended default for new destinations; choose snapshot only when a tool needs the full object or `previous_attributes`. Full provider comparison in `webhooks-idempotency.md`.

## Terminal (in-person)
- Stripe Terminal readers can store payments offline and forward them when connectivity returns; swiping is not allowed offline and EEA cards need PIN. Offline payments carry decline risk that the merchant bears. See `pos-offline.md`.

## Connect (marketplaces)
- Decide charge type early (direct, destination, separate charges and transfers); it fixes who is merchant of record, who pays fees and who bears disputes.
- Never move money between connected accounts from client input; compute splits server-side with the same integer allocation as orders.

## Local testing
```bash
stripe login                                  # once, interactive
stripe listen --forward-to localhost:4242/webhooks/stripe   # prints a whsec_ for this session
stripe trigger checkout.session.completed
stripe events resend evt_123                  # replay one event to your endpoint
```
Test cards and decline codes are in the Stripe testing docs; use them only with `sk_test_` keys.

## Common upgrade traps
| Trap | Effect | Guard |
|---|---|---|
| Upgrading SDK major without reading the API changelog | Field renames, removed params | Diff the trains, run integration tests |
| Webhook endpoint left on old version | Payload shape differs from typed SDK | New endpoint per version, overlap, then remove |
| `initCheckout` after dahlia | `IntegrationError` at runtime | Rename to `initCheckoutElementsSdk` |
| Classic billing assumptions in tests | Proration amounts differ in flexible mode | Recompute fixtures from `createPreview` |
| Tolerance `0` in `constructEvent` | Timestamp check disabled: replay window unlimited | Use the default |
| `ui_mode: "embedded"`/`"custom"` after dahlia | Session create rejected | `embedded_page`/`elements` |
| Custom header parser expects fixed entries | Breaks on new debug entries | Split, keep `t` and every `v1`, ignore the rest |

Sources: https://docs.stripe.com/changelog?channel=public , https://docs.stripe.com/changelog/dahlia/2026-03-25/updates-available-checkout-session-ui-modes.md , https://docs.stripe.com/api/checkout/sessions/create , https://docs.stripe.com/webhooks , https://docs.stripe.com/payments/checkout-sessions-and-payment-intents-comparison , https://docs.stripe.com/changelog/dahlia/2026-03-25/rename-init-checkout-to-init-checkout-elements , https://docs.stripe.com/api/idempotent_requests , https://docs.stripe.com/currencies.md , https://docs.stripe.com/billing/subscriptions/prorations , https://docs.stripe.com/terminal/features/operate-offline/overview
