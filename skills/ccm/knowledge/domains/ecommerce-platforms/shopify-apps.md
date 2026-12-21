# Shopify apps

> Read when: building or fixing a Shopify app: auth, expiring tokens and sessions, Admin GraphQL cost limits, bulk operations, inventory and refund mutations (idempotency), webhooks/events, app proxies, Shopify Functions, UI extensions, Polaris web components, Built for Shopify, quarterly API upgrades.

## Stack (verified npm 2026-12-21)
- `@shopify/cli` 5.2.8, `@shopify/shopify-app-react-router` 4.0.7 (current template), `@shopify/shopify-app-remix` 6.0.9 (older template), `@shopify/shopify-api` 15.1.5, `@shopify/shopify-app-session-storage-prisma` 11.0.7, `@shopify/shopify_function` 2.0.1 (JS Functions).
- Config as code: `shopify.app.toml` (+ `shopify.app.<env>.toml` per staging/production app); `shopify app config link`/`use` switch; `shopify app deploy` releases config + extensions as one version.
- Admin UI: Polaris web components (`s-page`, `s-section`, `s-button`, `s-stack`; script `https://cdn.shopify.com/shopifycloud/polaris-1.js`, types from `@shopify/polaris-types`; add `cdn.shopify.com` to `script-src` if you set a CSP). Polaris React can coexist route by route while migrating; toasts/loading/save bar move to the `shopify` global (`shopify.toast.show()`, `shopify.saveBar`).

## Auth and tokens (2026 rules)
| Token | Lifetime | Use |
|---|---|---|
| Expiring offline (`expiring=1` on token exchange or code grant) | access 1 h (`expires_in: 3600`), refresh 90 days, rotates on every refresh | webhooks, jobs, anything without a staff user |
| Online | 24 h or until the staff user logs out | actions that must respect staff permissions |
| Client credentials / app-only | already compliant | merchant-owned custom apps |
- Deadlines: expiring offline tokens required for new public apps since 2026-04-01, new custom apps since 2026-12-01, every public app from 2027-01-01 (non-expiring tokens then get auth errors). Existing tokens migrate by code (`migrate-to-expiring-token` in `@shopify/shopify-api`); merchants do not reinstall.
- Refresh mechanics: the presented refresh token stays valid until you use the new one, acquire a new token, 30 days after its first use, or its 90-day expiry. Refresh and token acquisition for the same shop must never run concurrently: each retires the other's result. Use a per-shop lock (DB row lock or Redis `SET NX`), refresh at ~5 min before expiry, persist access + refresh + both expiries in one write.
- Embedded apps: App Bridge session tokens (ID tokens, short-lived JWT) -> backend token exchange; validate signature, `aud`, `dest`. Never trust a `shop` query param alone. Managed install (scopes in toml) replaces the OAuth redirect dance.
- Encrypt tokens at rest; delete on `app/uninstalled` and `shop/redact`; re-install must work from a clean state.
- Scopes: minimum; protected customer data (name, email, phone, address) needs declared levels in the Dev Dashboard, otherwise fields are redacted or calls fail. 2026-10 added scope gates such as `read_inventory_purchase_orders`, `read_rollouts`.

## Admin GraphQL limits (shopify.dev, Dec 2026)
| Plan | Bucket | Restore |
|---|---|---|
| Standard | 2,000 pts | 100/s |
| Advanced | 4,000 | 200/s |
| Plus | 20,000 | 1,000/s |
| Enterprise / Commerce Components | 40,000 | 2,000/s |
- Single query: max 1,000 points, checked on requested (not actual) cost before execution, on every plan. Mutations cost 10 by default. Input arrays max 250 items; pagination caps at 25,000 objects (count queries too).
- Pace on `extensions.cost.throttleStatus.currentlyAvailable`; on `THROTTLED` wait `(needed - available) / restoreRate` s plus jitter (Shopify recommends 1 s backoff otherwise). Heavy queries can still fail with `INTERNAL_SERVER_ERROR`/5xx under the cap: shrink `first`.
- Catalog throttle: a store over 500,000 variants may create at most 10,000 new variants per day on any API (not Plus).
- Products: up to 2,048 variants; `productSet` for idempotent upserts (max 50,000 inventory quantities per call since 2025-10, split larger ones); `productVariantsBulkCreate/Update` for batches. `ProductVariant.barcode` deprecated in 2026-10: read `barcodes`.
- Mutations return `userErrors`: HTTP 200 with non-empty `userErrors` is a failure. Check every call.
- Ids are GIDs (`gid://shopify/ProductVariant/123`), stored as strings; webhooks carry numeric ids plus `admin_graphql_api_id`.

## Inventory and refunds (2026-04 breaking)
- `@idempotent(key: "<uuid>")` after the arguments is mandatory on 17 mutations incl. `inventoryAdjustQuantities`, `inventorySetQuantities`, `inventoryMoveQuantities`, `inventorySetOnHandQuantities`, `inventoryActivate`, inventory transfers/shipments, `locationActivate/Deactivate` and `refundCreate`. Generate the key once per business operation (order line, sync batch) and persist it, so a retry after a timeout reuses it. Errors: `IDEMPOTENCY_CONCURRENT_REQUEST` (same key in flight: back off), `IDEMPOTENCY_KEY_PARAMETER_MISMATCH` (key reused with other input: bug).
- `changeFromQuantity` (the quantity you read) is required on adjust, move, setOnHand, `inventorySetQuantities` and `productVariantsBulkUpdate` quantity adjustments; pass explicit `null` to skip the check. Omitting it is a runtime error even though the schema shows it optional. Mismatch -> `CHANGE_FROM_QUANTITY_STALE`: re-read, recompute, retry. `compareQuantity`/`ignoreCompareQuantity` are removed.
- `inventoryActivate` no longer zeroes omitted `available`/`onHand`; 2026-10 removed `ITEM_NOT_STOCKED_AT_LOCATION` from inventory user error codes: update error mapping.

## Bulk operations
- Up to 5 bulk queries and 5 bulk mutations per app per shop at once from API 2026-01 (before: 1 of each). No cost or rate limit on the bulk itself.
- Query rules: max 5 connections, nested max 2 levels; JSONL output with `__parentId`; results URL expires after 1 week; operation must finish within 10 days. Subscribe to `bulk_operations/finish` (fires on completed, failed, canceled) instead of tight polling.
- Imports: `bulkOperationRunMutation` with a staged upload of JSONL variables.

## API versions
- Quarterly (`YYYY-01/04/07/10`), each supported at least 12 months; a retired version is served as the oldest supported one. Log `X-Shopify-API-Version` and alert on mismatch.
- Upgrade routine: changelog filtered by "action required", bump client + toml + extension targets in one PR, replay webhook fixtures, deploy to a staging app.
- Items most apps hit: 2026-04 removed `checkout_id` from `orders/*` payloads (use `checkout_token`) and `id` from `checkouts/*` (use `token`); `JSON` metafield writes capped at 128 KB for apps not grandfathered (2 MB if used before 2026-04-01); checkout metafields in UI extensions deprecated (use cart/order metafields); `RISKY` -> `FRAUD_SUSPECTED`. 2026-10: `owner_type` required in extension `[[extensions.metafields]]`; invalid metafield query filters now error; `orderUpdate` recalculates taxes when the shipping address changes on unfulfilled orders; exclusive `>` timestamp bounds exclude the whole second (cursor sweeps must use `>=` plus dedupe).

## Webhooks and events
- Headers: `X-Shopify-Hmac-Sha256` (base64 HMAC-SHA256 of the raw body, client secret), `X-Shopify-Topic`, `X-Shopify-Shop-Domain`, `X-Shopify-Webhook-Id` (same across retries: dedupe deliveries), `X-Shopify-Event-Id` (same across subscriptions for one merchant action: correlate), `X-Shopify-API-Version`. Events delivery uses unprefixed `Shopify-*` names.
- 1 s connect, 5 s total; any non-2xx incl. 3xx fails; 8 retries over 4 hours; Admin-API-created subscriptions are deleted after 8 consecutive failures (email to the emergency developer address). TOML-declared subscriptions are the default.
- Volume: Pub/Sub or EventBridge delivery for busy shops; filters and `include_fields` cut payloads; payloads follow the subscription's API version.
- Webhooks are not guaranteed: reconcile with `orders(query: "updated_at:>=…")` from a stored cursor minus overlap.

## App proxies
- `/apps/<prefix>/...` forwards `shop`, `logged_in_customer_id` (empty when logged out), `path_prefix`, `timestamp`, `signature`.
- Signature: hex HMAC-SHA256 (client secret) over all params except `signature`, each `key=value` (repeated values joined by `,`), sorted, concatenated with no separator; reject `timestamp` older than 90 s. Template: `authenticate.public.appProxy(request)`.
- Cookies stripped both ways; `Content-Type: application/liquid` renders inside the theme; cache only anonymous responses.

## Shopify Functions
- Wasm run by Shopify inside cart/checkout, no network; input from `run.graphql`, output per the Function API schema; input size and instruction count are capped (see each API reference). Rust for large carts, JS for small.
- APIs: unified Discount API, delivery and payment customization, cart transform (bundles), cart and checkout validation, fulfillment constraints, order routing location rules, pickup points. Scripts stopped 2026-06-30.
- Custom apps with Function APIs run only on Plus; public apps on every plan. Config lives in metafields on the function owner; missing config -> return no operations.
- Test: `shopify app function run --input input.json`; fixtures from `shopify app function replay`.

## Extensions
- Checkout UI extensions (Plus for information/shipping/payment steps; thank-you and order-status for all), customer account, admin actions/blocks, POS UI (2026-10: `session.staffMember.value?.id`; cart mutations can reject unconfirmed writes). Sandboxed remote DOM, no `window`; network needs declared capability + CORS.
- Checkout Branding/Profile APIs deprecated (2026-04) for the Checkout and Accounts Configuration API.

## Built for Shopify (numbers to design against)
Admin p75 over 28 days with >= 100 calls: CLS <= 0.1, INP <= 200 ms, LCP <= 2.5 s (enforcement paused); storefront Lighthouse drop <= 10 points; carrier-rate callbacks p95 <= 500 ms with <= 0.1% failures over >= 1,000 requests; >= 50 net installs on paid shops and >= 5 reviews; latest App Bridge `app-bridge.js` in every document `<head>`; theme changes via theme app extensions, not the Asset API.

## Billing
`appSubscriptionCreate` (merchant approves a confirmation URL), usage records for metered plans, `test: true` on dev stores. Gate features on the subscription read from Shopify, not a local flag.

## Common review findings
1. HMAC over `JSON.stringify(req.body)` instead of raw bytes.
2. Non-expiring offline token stored without refresh path; concurrent refreshes per shop.
3. Inventory/refund mutations without `@idempotent` or `changeFromQuantity`.
4. `shop` from query used to load a token without session validation.
5. No `userErrors` check; sequential awaits instead of bulk.
6. Hard-coded `2025-xx` version in a forgotten helper.
