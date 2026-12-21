# Commerce engines, catalogue modelling and COD markets

> Read when: choosing or extending Medusa or Saleor, designing product/variant/inventory models, syncing catalogue and orders across channels, or running a cash-on-delivery store (Algeria and similar markets). Payment provider integration: `../payments-commerce/MODULE.md`; Algeria facts (phone regex, 69 wilayas, Chargily, Yalidine): `../../dz.md`.

## Medusa v2 (2.25.1 on npm, 2026-12-21)
- Architecture: commerce modules (product, pricing, inventory, stock location, cart, order, payment, fulfillment, tax, promotion) composed in `medusa-config.ts`; your code adds custom modules, API routes (`src/api/**/route.ts`), subscribers (`src/subscribers`), scheduled jobs (`src/jobs`) and workflows.
- Workflows (`createWorkflow`, `createStep` with a compensation function) are the unit of business logic: every multi-step mutation (order + reservation + payment) should be a workflow so failures roll back via compensation.
- Module links connect data across modules instead of foreign keys between them; query across links with Query (`query.graph`).
- Production: Postgres + Redis-backed event bus, cache and workflow engine modules; `projectConfig.workerMode` is `shared` (default, one process), `server` or `worker`: run one `server` deployment with `admin.disable` false and a separate `worker` deployment (admin disabled) so subscribers, scheduled jobs and long workflows never block API latency.
- Payment and fulfillment providers implement provider interfaces; COD is a manual payment provider + a fulfillment provider wrapping the courier API.

## Saleor
- GraphQL-first, Python/Django core; extend through Saleor Apps (separate services) that receive signed webhooks (sync webhooks for checkout calculations like shipping methods and taxes, async for events). Verify `Saleor-Signature`: a JWS (RS256) with detached payload, checked against `https://<api-domain>/.well-known/jwks.json` over the raw body string (never a re-serialised object); cache the JWKS and refetch once on an unknown `kid` (key rotation). The HMAC mode used when a webhook has a `secretKey` is deprecated. `@saleor/app-sdk` (1.19.0) does this for you.
- Channels model multi-currency/multi-market (DZD channel with its own price lists and warehouses).
- Sync webhooks have tight time budgets: compute shipping options quickly from cached courier rates, not live calls on every request.

## Catalogue model that survives growth
- Product = shared content (title, description, media, SEO, category). Variant = sellable unit (SKU, option values, price, barcode, weight). Inventory item = stock-tracked unit per location. Keep these three separate even when the platform merges them in the UI.
- SKU is your business key across platforms, couriers and accounting; unique, immutable, ASCII. Titles and handles change.
- Options: cap combinations (Shopify up to 2048 variants per product); size charts and materials as metafields/attributes, not variants.
- Prices: integer minor units per currency per variant; compare-at price separate; never derive a price from text.
- Bundles: platform bundle features (Shopify cart transform Function, Woo product bundles) that decrement component stock, not a fake product with its own stock.
- Digital vs physical flag drives shipping and tax.

## Multi-channel sync
- One source of truth per field: catalogue content from PIM/CMS/platform, stock from WMS or the platform, orders from each sales channel into one OMS.
- Event-driven with reconciliation: webhooks for fast updates, cursor-based sweeps (`updated_at > last_seen - 5 min overlap`) to catch losses.
- Stock pushes are absolute with a version or compare value, not deltas replayed blindly; deltas double-count on retries. On Shopify that means `inventorySetQuantities` with `changeFromQuantity` (the value you last read) plus a persisted `@idempotent` key (`shopify-apps.md`).
- Idempotency keys per external order id; store the channel's order number and yours.
- Rate limits differ per platform: a sync worker per platform with its own pacing.

## COD-first stores (Algeria pattern)
Order lifecycle:
`new -> pending_confirmation -> confirmed -> handed_to_courier -> in_transit -> delivered -> cash_collected -> remitted` with side exits `cancelled` (before courier), `failed_delivery -> returned_to_sender -> restocked`.
- Confirmation: call center or OTP/WhatsApp confirmation within hours; unconfirmed after a timeout -> cancelled and stock released. Record agent, attempts, outcome.
- Fraud and waste controls: phone normalised (`+213…`), per-phone and per-IP order limits per day, blocklist of numbers with repeated refusals, minimum confirmation for high-value carts, honeypot field on landing-page forms.
- Shipping: home vs stop-desk fees per wilaya from the courier API (69 wilayas; never hard-code the old 48/58 lists), synced daily; display fee before submit; free-shipping thresholds per zone.
- Courier integration: create parcel on `confirmed`, store tracking number, poll or receive status webhooks, map courier statuses to yours in one table; courier remittance (cash collected minus fees) reconciled per parcel against bank deposits.
- Returns (RTS): track rate per product, wilaya, traffic source and phone. Rule of thumb from practice (no published benchmark): RTS above roughly a quarter of shipped COD orders points to confirmation or ad targeting, not the courier.
- Platforms: Shopify stores in Algeria typically use an order-form app on the product page that creates orders or draft orders server-side; WooCommerce uses the `cod` gateway with a custom confirmation status; custom stacks use Medusa/own backend. In all cases the server computes totals from catalogue prices and courier fees (Rule 8 in `MODULE.md`).
- Arabic/French storefront: RTL, Arabic and French product content, Western digits on prices are common in Algeria; currency DZD without decimals in display (`../../dz.md`).

## Choosing a platform quickly
| Situation | Choose |
|---|---|
| Merchant wants to run it alone, apps ecosystem, card payments available | Shopify |
| Already on WordPress, content-heavy, full code control, low budget | WooCommerce |
| Custom flows, own backend team, TypeScript, self-hosted | Medusa |
| Multi-market, GraphQL front ends, Python team | Saleor |
| Algeria COD only, landing pages, ads-driven | Shopify or WooCommerce with a COD order form, or a lean custom stack; card payments later via Chargily |
