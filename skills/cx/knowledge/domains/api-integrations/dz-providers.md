# Algerian providers: Chargily Pay, Yalidine, ZR Express

> Read when: integrating Chargily Pay V2 as an API client, or shipping APIs from Yalidine or ZR Express (new platform or legacy Procolis), syncing wilayas/communes/stop-desks, creating parcels, tracking. Market defaults, COD order states, phone format and the Chargily webhook signature are in `../../dz.md`; payment state machines in `../payments-commerce/MODULE.md`. Facts read 2026-12-18/19; re-check anything marked (verify).

## Chargily Pay V2 (client side)
| Fact | Value |
|---|---|
| Base URLs | live `https://pay.chargily.net/api/v2`, test `https://pay.chargily.net/test/api/v2`; mode = URL + key together |
| Auth | `Authorization: Bearer <secret key>`; test keys look like `test_sk_...`; plain HTTP or no key fails |
| Create checkout | `success_url` always; either `items` (`price` id + `quantity`) or `amount` + `currency` (`dzd`, lowercase); optional `webhook_endpoint`, `metadata`, `failure_url`, `locale` (`ar`/`en`/`fr`), `payment_method` (default edahabia), `chargily_pay_fees_allocation` (replaces deprecated `pass_fees_to_customer`) |
| Lifetime | Checkouts expire on their own after 30 minutes; only `pending` checkouts can be expired by API (already expired: 400; other status: 403) |
| Lists | `per_page` 1-50; Laravel-style paging fields (`current_page`, `last_page`, `next_page_url`, `total`, `data`) |
| Idempotency | No idempotency-key mechanism documented (verify) |

Client rules:
- Boot-time check: a key starting `test_` must pair with the `/test/` base URL and vice versa; refuse to start otherwise.
- Because no idempotency key is documented, create one checkout per order attempt, store its id on the attempt row before redirecting, and on a timeout list/retrieve by your `metadata` order id before creating another.
- Treat the 30-minute expiry as your reservation window: expire stock reservations on the same clock, and call expire when the customer switches to COD so an old tab cannot pay a dead order.
- Follow `next_page_url` until `null` when reconciling; do not compute pages from `total`.
- Reconcile daily: list recent checkouts and compare `paid` ones with your orders; webhooks can be missed (signature verification: `../../dz.md`).
- DZD amounts are whole dinars at Chargily; convert from your stored unit in the adapter only (`../payments-commerce/MODULE.md`).

## Yalidine
| Fact | Value |
|---|---|
| Base URL | `https://api.yalidine.app/v1` |
| Credentials | API ID + API token from the merchant dashboard (business verification usually needed) |
| Quotas | Separate per-second, per-minute, per-hour and per-day quotas, reported in response headers (community clients expose all four) |
| Paging | `page` and `page_size` filters; follow the next link the response gives |
| Resources | parcels (create, batch create, get, list, update, delete), histories (tracking), centers (stop-desks), wilayas, communes, fees |
| SDKs | Community only: npm `yalidine` 0.2.x, PyPI `yalidine` 0.0.3, Packagist `terminaldz/laravel-yalidine` (MIT) |

Client rules:
- Read the quota headers on every response and pace the daily budget: a resync of all histories can burn the day quota and block label creation for live customers. Reserve a share for parcel creation.
- Batch-create parcels instead of one request per order when you have a queue of confirmed orders.
- Sync wilayas, communes, centers and fees daily into your tables and use Yalidine's ids in requests; commune names must match their spelling (integrators report French names), so never send free text the user typed.
- Integrators report several sister networks (Yalitec, Guepex and others) using the same credential shape (verify per network before reusing the adapter).

## ZR Express
Two APIs exist (per DZBuild's integration notes, read 2026-12-18):
| | New platform | Legacy Procolis |
|---|---|---|
| Host | `api.zrexpress.app` | `procolis.com` |
| Credentials | Secret Key + Tenant ID (UUID) | Token + Key |
| Stop-desk delivery | `deliveryType: "pickup-point"` + `hubId` from hub search; no hub = refuse, do not silently switch to home delivery | `TypeLivraison = 1`, no weight; no published desk list |
| Product description | Max 100 characters | Max 250 characters |
| Typical auth errors | Territory lookups fail with Arabic "not found" messages for unknown communes | "Clé non détectée" (wrong Key), "Token désactivé" (disabled account) |

Client rules:
- Detect which platform a merchant's credentials belong to (try the new platform, fall back to Procolis) once at connection time and store it; do not probe on every call.
- Replace `|` in descriptions and truncate to the platform limit before sending; a rejected parcel at 2 a.m. is a lost delivery day.
- COD amount sent to the courier = products + shipping; compute it from your order, not from the courier's fee quote alone.
- ZR's endpoint paths and webhook support are not in public docs we could read: get the merchant API document from ZR, write the provider sheet, and keep fixtures hand-written (verify).

## One shipping port for all couriers
```ts
interface ShippingProvider {
  quote(dest: { wilayaId: number; communeId: number }, kind: 'home' | 'desk', weightG: number): Promise<Quote>;
  createParcel(order: OrderForShipping): Promise<{ tracking: string; labelUrl?: string; raw: unknown }>;
  track(tracking: string): Promise<{ status: ShipStatus; rawStatus: string; at: string }[]>;
  cancel(tracking: string): Promise<void>;
  syncTerritories(): Promise<TerritorySnapshot>;   // wilayas, communes, desks with courier ids
}
```
- Normalise courier statuses to your own enum (`created`, `picked_up`, `in_transit`, `out_for_delivery`, `delivered`, `failed_attempt`, `returning`, `returned`, `cancelled`) and always keep `rawStatus`; couriers rename statuses without notice.
- Map territories by courier id per provider in a join table (`our_commune_id`, `provider`, `provider_commune_id`, `provider_name`); the 69-wilaya reform (law 26-06, April 2026) means couriers' lists lag the official one, so offer only what the courier returns and flag unmapped communes for manual review.
- Parcel creation: no idempotency keys documented by these couriers, so put your order id in the courier's reference field when one exists, store `pending_creation` before the call, and on timeout search by reference before re-creating (verify per courier).
- Tracking: poll with backoff by status (every 2-4 h in transit, stop at a final status), spread across the day to respect quotas; push changes to the customer via `../messaging-notifications/MODULE.md`.
- Keep credentials per merchant encrypted (`auth-and-tokens.md`); many Algerian stores connect their own courier account.

## Testing without sandboxes
- Hand-write fixtures from the docs and from one real response captured with consent (scrub names, phones, addresses).
- Feature-flag a new courier; first live run with one internal order to a known address; compare fee quote with the label.
- Contract canary: nightly read-only call (territories or fees) to detect auth or schema changes.

## Sources
- https://dev.chargily.com/pay-v2/api-reference/introduction.md
- https://dev.chargily.com/pay-v2/api-reference/authentication.md
- https://dev.chargily.com/pay-v2/api-reference/checkouts/create.md
- https://dev.chargily.com/pay-v2/api-reference/checkouts/list.md
- https://dev.chargily.com/pay-v2/api-reference/checkouts/expire.md
- https://packagist.org/packages/terminaldz/laravel-yalidine
- https://pypi.org/project/yalidine/
- https://dzbuild.com/docs/couriers/zr-express (facts only)
- https://context7.com/websites/freeship_dzbuild/llms.txt (integrator notes, facts only)
