# Usage billing, credits, entitlements and agent-initiated purchases

> Read when: charging per use (API calls, AI tokens, minutes, seats), selling prepaid credits, deciding who has access after a failed payment, reporting usage to Stripe (Billing Meters or Metronome), or letting AI agents buy from your store (ACP, shared payment tokens). Plain subscriptions and prorations: `stripe.md`. Facts verified 2026-12-19 on docs.stripe.com (Billing Meters limits and ACP spec version rechecked 2026-12-21); own words.

## Entitlements: access is your table, not the provider
- Keep an `entitlements` (or `subscriptions`) table updated by verified webhooks; every request reads it, never the provider API.
- Map provider states to access explicitly and test each row:
| Stripe subscription status | Typical access | Note |
|---|---|---|
| `trialing`, `active` | full | |
| `past_due` | full or limited, with an in-app "update card" banner | grace while smart retries run |
| `unpaid` | read-only or locked | retries exhausted |
| `canceled`, `incomplete_expired` | none (keep data per policy) | |
| `incomplete` | none until the first payment succeeds | 3DS or failed first charge |
| `paused` | none or read-only | |
- `cancel_at_period_end` means "active until the period ends": show the end date, do not cut access at click time.
- Downgrades and seat reductions take effect at renewal unless the user chose otherwise; upgrades now. Write the rule down; mixed behaviour creates support tickets and refunds.

## Usage metering you can defend in a dispute
1. Record usage in your own append-only table first: `(id, customer_id, meter, quantity, occurred_at, source_ref)` with `id` deterministic from the source (request id, job id). Unique constraint = no double count.
2. A job aggregates and reports to the provider (per minute or hour), sending a deterministic identifier per report so retries are no-ops. Never call the billing API in the request hot path.
3. Reconcile before invoices finalise: your totals vs the provider's meter summaries per customer and period; alert on any difference.
4. Bill AI usage after the response ends, from the provider's reported token counts per model (input, cached input, output as separate dimensions or meters); a cancelled stream bills what was generated.
5. Keep price per unit out of the meter: meters count, prices rate. Price changes then need no backfill.

## Stripe Billing Meters (basic usage-based billing) facts
- Send `POST /v1/billing/meter_events` with `event_name`, `payload[stripe_customer_id]`, `payload[value]` (decimals allowed) and optional `timestamp`; processing is asynchronous, so summaries and upcoming invoices lag.
- Dedupe: each event has an `identifier`; if you omit it Stripe generates one, so a retried request becomes a second event. Always send your own.
- Timestamps must be within the past 35 days and at most 5 minutes in the future; acceptance is not inclusion: usage arriving after the invoice for that period is finalised may land in summaries without being billed. Threshold invoices count only usage received before they are created.
- A negative cycle total is invoiced as quantity 0.
- Dimension limits: up to 10,000 unique dimension combinations per meter per hour, and 100 per customer per meter; events with a new combination past the limit are rejected (`meter_event_dimension_count_too_high`).
- Rate limits (live): 1,000 calls/s per account on this endpoint (separate from the global limit) and one concurrent call per customer per meter; in a sandbox the calls count toward the global limit. Connect calls with `Stripe-Account` use the regular limits.
- High volume: API v2 meter event streams take up to 10,000 requests/s with up to 100 events each (live only), authenticated by a meter event session token valid 15 minutes.
- Errors arrive as thin events: `v1.billing.meter.error_report_triggered` (codes such as `meter_event_customer_not_found`, `timestamp_too_far_in_past`, `meter_event_invalid_value`) and `v1.billing.meter.no_meter_found`. Subscribe to them; otherwise rejected usage is silently unbilled.

## Stripe's 2026 direction: Metronome
- Stripe now calls Metronome its primary usage-based billing platform and recommends it for new usage integrations (metering and rating in Metronome; payments, tax and revenue recognition in Stripe). Existing Billing Meters integrations stay fully supported; no forced migration.
- Choose Metronome when you need prepaid credits with real-time drawdown, commits/minimums, ramps, dimensional pricing (rate by model or region), real-time usage visibility or very high event volume.
- Check the gaps first: Metronome does not support Connect, Adaptive Pricing, Workflows or the Stripe Dashboard, and Checkout needs custom API work. A marketplace on Connect stays on Billing Meters or its own rating.
- With basic meters, credit-based pricing is reconciled only at invoice time: customers can exceed their balance during the cycle.

## Prepaid credits in your own database (AI apps, marketplaces)
- Ledger, not a balance column: `credit_grants` (amount, source payment, expires_at) and `credit_entries` (+/- amount, reason, ref, unique key). The balance is a sum, or a cached column updated in the same transaction as the entry.
- Spend with reserve -> settle -> release for anything with unknown final cost (LLM calls, long jobs): reserve an estimate with a conditional update (`... WHERE balance >= $estimate`), run, settle the real cost, release the rest. A crash leaves a reservation with `expires_at` for a sweeper to release.
- Consume grants in expiry order (soonest first); expired credit becomes a ledger entry, not a silent deletion.
- Decide the zero-balance policy up front: hard stop (reject before work), or allow a bounded overdraft and bill it. Most abuse comes from an unbounded overdraft path.
- Credits bought with money are a liability in accounting and may fall under consumer or e-money rules in some countries: record which payment funded which grant, and get accounting advice before making credits transferable or refundable as cash.
- Refund of a credit pack: refund only the unused part, by reversing the grant's remaining entries first.

## Selling to AI agents (agentic commerce)
- ACP (Agentic Commerce Protocol) is an open standard created by Stripe, OpenAI and Meta for agents completing purchases for buyers: agentic checkout (create/update/complete sessions), product feed and cart, delegated payment, delegated authentication (OAuth 2.0), order webhooks. Specs are dated versions (for example `2026-04-17`) at agenticcommerce.dev; pin the version you implement.
- Shared payment tokens (SPT, Stripe): the agent grants your Stripe profile a scoped credential to the buyer's payment method with `usage_limits` (`currency`, `max_amount`, `expires_at`, optional `recurring_interval`). You charge it with a PaymentIntent using `payment_method_data[shared_payment_granted_token]`; Stripe clones the payment method so refunds and reporting work as usual. Available in the US, Canada and a list of European countries; the API uses a preview version header (`2026-09-30.preview` in the docs).
- Rules that differ from a human checkout: the agent sets `max_amount` to the total, so recompute the total server-side and fail cleanly if it changed (tax, shipping, stock); `setup_future_usage` is rejected with an SPT (recurring charges need an SPT with `recurring_interval`); a token can be resolved for a third-party processor only once and then cannot be used in a PaymentIntent; listen for `shared_payment.granted_token.deactivated` (consumed, resolved, expired or revoked).
- Treat agent orders as orders: same idempotency, same webhooks-before-fulfilment rule, plus a `channel = agent` and agent identity on the order for disputes, analytics and fraud rules.
- Product data becomes your storefront: accurate stock, price, delivery promise and return policy in the feed; an agent cannot read a banner that says "out of stock".

## Symptom -> first three checks
| Symptom | Check first |
|---|---|
| Customer billed twice for the same usage | meter events sent without your own `identifier`?; usage table lacks a unique key?; report job retried a whole batch? |
| Usage missing on the invoice | events after invoice finalisation?; `v1.billing.meter.error_report_triggered` unhandled?; wrong `stripe_customer_id` mapping? |
| Meter events 429 | one concurrent call per customer per meter exceeded?; per-request reporting instead of aggregation?; need v2 streams? |
| Negative credit balances | no conditional reserve?; settle without reservation?; concurrent spends on a cached balance? |
| Access cut while the card is being retried | `past_due` mapped to no access?; no grace period?; webhook order handled forward-only? |
| Agent purchase declined | total above SPT `max_amount`?; token expired or deactivated?; `setup_future_usage` sent? |

## Sources
- https://docs.stripe.com/billing/subscriptions/usage-based/recording-usage-api.md
- https://docs.stripe.com/billing/subscriptions/usage-based/compare-metronome.md
- https://docs.stripe.com/agentic-commerce/protocols/acp
- https://docs.stripe.com/agentic-commerce/concepts/shared-payment-tokens.md?agent-seller=seller
