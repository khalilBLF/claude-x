# Payment webhooks and idempotency

> Read when: writing or debugging a payment webhook receiver, a retry-safe provider call, or a reconciliation job (Stripe, Paddle, PayPal, Chargily, Standard Webhooks).

The generic Idempotency-Key HTTP contract is in `../api-design/MODULE.md`; the server-side key table and outbox are in `../backend/MODULE.md`. This file is the payment-specific layer.

## Receiver shape (any provider)
1. Read the raw body as bytes or a string. Do not let a JSON parser run first.
2. Verify the signature with a constant-time compare and check the timestamp tolerance. Fail closed with 400 or 401.
3. Insert `(provider, event_id)` into a table with a unique constraint. On conflict, return 2xx and stop.
4. Enqueue a job with the event id; return 2xx within a few seconds.
5. The worker loads the event, re-fetches the object from the provider when state matters, and applies a guarded forward-only transition in one transaction that also marks the event processed.
6. Failures in the worker retry with backoff; after N tries move to a dead-letter table and alert. Never block the HTTP ack on business work.

```sql
CREATE TABLE provider_events (
  id bigserial PRIMARY KEY,
  provider text NOT NULL,
  event_id text NOT NULL,
  type text NOT NULL,
  payload jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  attempts int NOT NULL DEFAULT 0,
  last_error text,
  UNIQUE (provider, event_id)
);
CREATE INDEX ON provider_events (received_at) WHERE processed_at IS NULL;
```

## Provider signature schemes (facts only, verified 2026-12-21)
| Provider | Header / mechanism | Signed content | Tolerance / notes |
|---|---|---|---|
| Stripe | `Stripe-Signature: t=...,v1=...`; ignore `v0` (sandbox) and the unsigned debug entries `secret`, `destination`, `payload` | `t + "." + rawBody`, HMAC-SHA256 with the endpoint `whsec_` | Libraries default to 5 min, `0` disables the check; during a secret roll several `v1` appear (old secret up to 7 days); each retry is re-signed with a new `t` |
| Paddle Billing | `Paddle-Signature: ts=...;h1=...` | `ts + ":" + rawBody`, HMAC-SHA256 with the destination secret | SDK default 5 s; `paddle.webhooks.unmarshal(rawBody, secret, signature)`; multiple `h1` during rotation |
| PayPal | `PAYPAL-TRANSMISSION-ID`, `-TIME`, `-SIG`, `-CERT-URL`, `-AUTH-ALGO` | API: `POST /v1/notifications/verify-webhook-signature` with your webhook id; offline: `transmissionId|time|webhookId|crc32(rawBody)` verified RSA-SHA256 with the cert | Fetch the cert only from a PayPal host; webhook id comes from your config, never the request |
| Chargily Pay V2 | see `../../dz.md` (verified there) | | do not duplicate; follow dz.md |
| Standard Webhooks | `webhook-id`, `webhook-timestamp`, `webhook-signature` (space-separated list) | `msg_id.timestamp.payload`; `v1,<base64 HMAC-SHA256>` or `v2a,<base64 ed25519>` | Secrets `whsec_` (symmetric), `whsk_`/`whpk_` (asymmetric); the spec leaves the tolerance to you |

Verification snippet for a generic HMAC scheme (Node):
```ts
import { createHmac, timingSafeEqual } from 'node:crypto';
export function verifyHmac(raw: Buffer, ts: string, sigs: string[], secret: string, toleranceSec = 300) {
  const age = Math.abs(Date.now() / 1000 - Number(ts));
  if (!Number.isFinite(age) || age > toleranceSec) return false;
  const expected = createHmac('sha256', secret).update(`${ts}.`).update(raw).digest();
  return sigs.some(s => { const b = Buffer.from(s, 'hex'); return b.length === expected.length && timingSafeEqual(b, expected); });
}
```
Prefer the provider SDK helper when one exists; write your own only when there is none, and test it against a fixture signed with a known secret.

## Ordering and duplicates
- Providers retry on any non-2xx, timeout or redirect (Stripe treats 3xx as failure). Stripe live mode retries for up to 3 days with backoff; sandbox 3 times over a few hours. Manual resend: Dashboard up to 15 days after the event, `stripe events resend <evt> --webhook-endpoint=<we>` up to 30 days. A manual resend that gets 2xx does not cancel the automatic retries.
- Order is not guaranteed. A `payment_intent.payment_failed` can arrive after `payment_intent.succeeded` for an earlier attempt.
- Do not sort by the event's created timestamp: it has one-second resolution and different objects interleave.
- Treat each event as "something about object X changed": fetch X, map its current status to your state, apply only if it moves forward.
- One business fact can produce several events (`checkout.session.completed` and `payment_intent.succeeded`), and Stripe sometimes emits two distinct Event objects for one change: event-id dedupe misses those, so make the effect itself idempotent (unique `payments.provider_payment_id`, or `data.object.id` + `type`).
- A handler that returns 4xx/5xx for "unhandled event type" turns every new subscription event into 3 days of retries: return 2xx for types you ignore, and subscribe only to the types you handle.

## Outbound idempotency (your calls to the provider)
| Provider | Mechanism | Behaviour |
|---|---|---|
| Stripe v1 | `Idempotency-Key` header, up to 255 chars | Result saved for 24 h, replayed including 500s; different params with the same key error; validation failures and concurrent conflicts not saved |
| PayPal REST | `PayPal-Request-Id` header | Repeat returns the latest status of the earlier request; retention period not documented; simultaneous duplicates not guaranteed |
| Paddle / Chargily | check current docs | If no key is supported, make the call safe by checking for an existing object (your order id in metadata) before creating |

Rules: derive the key from your own row id (refund id, order version), store it on the row before calling, and reuse it on every retry of that row. A crash between "call succeeded" and "row updated" is then healed by retrying with the same key.

## Reconciliation
Webhooks can be lost (endpoint down longer than the retry window, a bug that returned 200 without saving). Run a scheduled job:
1. List provider objects changed since the last checkpoint (Stripe: list events or list PaymentIntents/Checkout Sessions by `created`; PayPal: transaction search; Chargily: list checkouts).
2. For each, compare with your row; apply the same worker code path used for webhooks.
3. Report mismatches (paid at provider, unpaid here; refunded at provider, not here) to an alert channel.
4. Settlement reconciliation: match payouts to balance transactions so fees, refunds and disputes add up to what reached the bank.

## Testing
- Unit: signature valid, one byte flipped, stale timestamp, multiple signatures during rotation.
- Integration: same event delivered twice sequentially and in parallel (two workers) gives one effect.
- Ordering: deliver failed-after-succeeded; state stays succeeded.
- Chaos: kill the worker after the provider call but before the DB update; retry produces no second charge.
- Run a fixed failing test first with `node "${CLAUDE_SKILL_DIR}/kit/redgreen.mjs"` when fixing a webhook bug.

Sources: https://docs.stripe.com/webhooks , https://docs.stripe.com/api/idempotent_requests , https://developer.paddle.com/webhooks/about/signature-verification.md , https://developer.paypal.com/reference/guidelines/idempotency.md , https://hookdeck.com/webhooks/paypal/verify.md (facts only) , https://raw.githubusercontent.com/standard-webhooks/standard-webhooks/main/spec/standard-webhooks.md
