# E-commerce platforms

> Load when: building on a shop platform rather than a payment API: Shopify apps (`shopify.app.toml`, `@shopify/shopify-app-react-router`, Admin GraphQL, webhooks, app proxies, Functions, UI extensions), themes (`*.liquid`, theme app extensions), Hydrogen; WooCommerce plugins/stores (HPOS, Store API, blocks); Medusa v2, Saleor; variant/inventory models, order sync, COD stores (Algeria). Skip: card processing, PSP webhooks, refunds math (`../payments-commerce/MODULE.md`); generic WP plugin code (`../wordpress-php/MODULE.md`); headless content (`../headless-cms/MODULE.md`). Pairs with: `../arabic-rtl-i18n/MODULE.md`, `../../dz.md`. Verified: 2026-12-21.

## Inspect first
1. Platform and versions: `shopify.app.toml` (`[webhooks] api_version`, scopes, `[app_proxy]`), `npm ls @shopify/shopify-api @shopify/shopify-app-react-router @shopify/hydrogen @shopify/cli`; WooCommerce/WP versions (`wp plugin list`, `wp core version`); `@medusajs/medusa`, Saleor version.
2. Every hard-coded API version (`ApiVersion.January25`, `/admin/api/2024-10/`): kept 12 months, then silently served as the oldest supported one; how offline tokens are stored (expiring + refresh?).
3. Webhook receivers (raw body, HMAC, dedupe id, fast 2xx, queue) and app proxy routes (signature + 90 s timestamp before trusting `logged_in_customer_id`).
4. Where orders are created outside checkout (COD order forms, draft orders, POS sync) and where their prices come from.
5. Stock writes: who owns inventory truth (platform, ERP, courier), how sync conflicts resolve, atomic decrements.
6. WooCommerce: HPOS enabled? Code using `get_post_meta`/`WP_Query` on orders; compatibility declared.
7. Scan: `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain ecommerce-platforms`.

## Defaults
| Choice | Default (verified 2026-12) | When to deviate |
|---|---|---|
| Shopify Admin API | GraphQL Admin, latest stable `2026-10` (quarterly: 2027-01 lands Jan 1); pin one version for app + webhooks | REST only for legacy endpoints you cannot move yet (new public apps are GraphQL-only) |
| Shopify app stack | Shopify CLI 5.2 + React Router template (`@shopify/shopify-app-react-router` 4.0, `@shopify/shopify-api` 15.1), Polaris web components (`s-page`, `polaris-1.js`); config in `shopify.app.toml`, deploy with `shopify app deploy` | Existing Remix app (`@shopify/shopify-app-remix` 6.0): migrate when touching auth |
| Shopify tokens | Token exchange with expiring offline tokens (`expiring=1`: 1 h access, 90-day rotating refresh); online token (24 h) for staff-permissioned actions | none: required for every public app from 2027-01-01, new custom apps since 2026-12-01 |
| Checkout logic | Shopify Functions (Rust for large carts; JS ok for small) + checkout UI extensions | Scripts stopped running 2026-06-30: never propose them |
| Storefront UI from an app | Theme app extensions (app blocks, app embeds) | Headless: Hydrogen 2026.10.x (React Router based) on Oxygen |
| Webhook subscriptions | App-specific, declared in `shopify.app.toml` | Shop-specific via Admin API only when per-shop filters differ |
| WooCommerce orders | HPOS + CRUD (`wc_get_orders`, `$order->get_meta()`) | none: posts-table access is legacy |
| WooCommerce front end | Cart/Checkout blocks + Store API extensions | Shortcode checkout only for incompatible legacy gateways |
| Open-source commerce engine | Medusa 2.25.1 (TypeScript modules + workflows) | GraphQL-first, multi-channel: Saleor |
| Algeria / COD store | COD first, phone confirmation state, courier API rates per wilaya; card later via Chargily (`../../dz.md`) | Platform gateways where Algerian cards are supported |

## Rules
1. Pin one API version everywhere (client, `shopify.app.toml` webhooks, Functions/extension targets) and upgrade it each quarter against the changelog, because an expired version falls forward silently and changes payloads under you.
2. Verify every platform webhook on the raw bytes: Shopify `X-Shopify-Hmac-Sha256` = base64 HMAC-SHA256 with the app's client secret; WooCommerce `X-WC-Webhook-Signature` = base64 HMAC-SHA256 with the webhook secret. Compare in constant time; check the current then the previous secret during rotation.
3. Answer Shopify webhooks within 5 s (1 s connect) with 2xx, dedupe on `X-Shopify-Webhook-Id`, and process in a queue, because 8 failed deliveries in a row delete Admin-API-created subscriptions and retries span 4 hours.
4. Never assume webhook order or completeness: re-fetch by id before acting; reconcile on a cursor (updated since).
5. Trust app proxy parameters only after recomputing the hex HMAC of all sorted `key=value` pairs (except `signature`), joined with no separator, and checking `timestamp` within 90 s; the proxy strips cookies.
6. Declare the mandatory compliance webhooks (`customers/data_request`, `customers/redact`, `shop/redact`) and actually delete or export data on them: App Store review rejects apps without them, and they are a legal duty.
7. Request the minimum scopes; protected customer data (names, emails, addresses) needs declared access levels; without them fields come back redacted.
8. Compute order prices on the server from platform prices (product/variant price, discounts, shipping rate); a COD form or draft order never takes a price, total or shipping fee from the request.
9. Decrement stock atomically through the platform API, never read-modify-write, because two orders for the last unit both succeed. Shopify from 2026-04: inventory and `refundCreate` mutations need `@idempotent(key:)` (else runtime error) and `changeFromQuantity` (expected current value, or explicit `null`; `CHANGE_FROM_QUANTITY_STALE` means re-read and retry); `compareQuantity` is gone. WooCommerce: `wc_update_product_stock($p, $n, 'decrease')`.
10. Model products: Shopify holds up to 2048 variants per product; inventory lives on inventory items at locations; prices on variants (and per market via price lists). Keep your own SKU as the join key, never the title.
11. Liquid does not auto-escape: escape every user-influenced value (`| escape`, unquoted `| json` in `<script>`):  `search.terms`, `request.path` and tags come from the link an attacker sends; metafields and settings are only as safe as whoever can write them.
12. Themes stay upgradeable: app code goes into theme app extensions, theme code uses `{% render %}` (not `include`), settings in `schema`; never edit a merchant's theme files from an app.
13. WooCommerce code declares HPOS compatibility and reads orders only through CRUD; never `get_post_meta($order_id, ...)` or `WP_Query` with `shop_order`, because sync-on-read is off by default since 10.7 and posts data goes stale.
14. Bulk work uses bulk operations (Shopify `bulkOperationRunQuery`/`RunMutation`, Woo batch endpoints (100 items), Action Scheduler), never thousands of calls in one request.
15. Store Shopify offline tokens as {access, refresh, expires_at}; refresh before expiry under a per-shop lock, and never refresh and re-acquire for the same shop at once (each retires the other's token).

**Expert moves.** Pace Shopify GraphQL on `extensions.cost.throttleStatus`, not fixed sleeps: buckets are 2,000 pts at 100/s (Standard), 4,000 at 200/s (Advanced), 20,000 at 1,000/s (Plus); one query may cost at most 1,000, a mutation costs 10, input arrays cap at 250 and pagination at 25,000 objects. From API 2026-01 run up to 5 bulk operations per type per shop in parallel (results URL lives 1 week). Ship apps inside Built for Shopify budgets: admin p75 CLS <= 0.1, INP <= 200 ms (LCP <= 2.5 s, enforcement paused), storefront Lighthouse drop <= 10 points, carrier-rate callbacks p95 <= 500 ms. Store the platform GID (`gid://shopify/Order/…`) beside your id. COD: `pending_confirmation` until call/OTP, return-to-sender rate tracked per wilaya and phone, fees per wilaya and mode (home vs stop-desk) from the courier API, refreshed daily. Test on a dev store plus one on another plan (custom apps with Functions need Plus).

## Patterns
**Shopify webhook (React Router template).** `authenticate.webhook(request)` verifies HMAC and returns `{ topic, shop, payload }`. Custom stack:
```ts
const raw = Buffer.from(await req.arrayBuffer());
const sent = Buffer.from(req.headers.get('x-shopify-hmac-sha256') ?? '', 'base64');
const calc = createHmac('sha256', process.env.SHOPIFY_API_SECRET!).update(raw).digest();
if (sent.length !== calc.length || !timingSafeEqual(sent, calc)) return new Response(null, { status: 401 });
const id = req.headers.get('x-shopify-webhook-id')!;
if (await seen(id)) return new Response(null, { status: 200 });
await queue.add('shopify', { id, topic: req.headers.get('x-shopify-topic'), shop: req.headers.get('x-shopify-shop-domain') });
```

**`shopify.app.toml` essentials.**
```toml
[webhooks]
api_version = "2026-10"
  [[webhooks.subscriptions]]
  topics = ["orders/create", "app/uninstalled"]
  uri = "/webhooks"
  [[webhooks.subscriptions]]
  compliance_topics = ["customers/data_request", "customers/redact", "shop/redact"]
  uri = "/webhooks/compliance"
```

**COD order from a landing-page form (server).** Validate phone (`../../dz.md`), honeypot, rate-limit per phone and IP, load variant price and wilaya fee server-side, create the order tagged `cod` in `pending_confirmation`, confirm by call/OTP before fulfilment.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Webhooks 401 after deploy | Body parsed before HMAC, or secret of another app/env | Raw body, the app's client secret |
| Webhooks stop arriving | 8 consecutive failures deleted the subscription | Fast 2xx + queue; config-managed subscriptions; alert on gaps |
| Fields suddenly null/missing | API version fell forward, or protected data access missing | Pin + upgrade quarterly; request data access |
| `Throttled` errors in sync | Fixed concurrency ignoring cost | Pace by `throttleStatus`; bulk operations |
| Discounts/shipping logic stopped 2026-06-30 | Shopify Scripts | Rebuild as Functions |
| App proxy shows another customer's data | `logged_in_customer_id` trusted without signature | Verify signature + timestamp |
| XSS on search page | `{{ search.terms }}` unescaped | `| escape` |
| Woo orders missing meta | `update_post_meta` on HPOS | CRUD `update_meta_data` + `save` |
| Oversold last unit | Read-modify-write stock | Atomic platform adjustment |
| COD fake orders, high returns | No confirmation, no limits | Confirmation state, per-phone limits, blacklist |
| App rejected in review | Missing compliance webhooks or excessive scopes | Declare topics; trim scopes |
| Inventory/refund mutations error after bump to 2026-04 | No `@idempotent`, missing `changeFromQuantity`, removed `compareQuantity` | Key per business op; pass expected qty or `null` |
| Every shop 401s on 2027-01-01 | Non-expiring offline tokens in a public app | `expiring=1` + refresh flow; migrate stored tokens |
| Order webhook handler breaks on `checkout_id` | Removed from `orders/*` payloads in 2026-04 | Use `checkout_token` |
| Woo webhook silently stops | No retries; 7th consecutive failure (counter > 5) disables it | Fast 2xx, monitor status, re-enable + backfill via REST |
| Woo checkout flooded by bots/card testing | Store API rate limiting is off by default | Enable `woocommerce_store_api_rate_limit_options` (checkout-only: 3 per 60 s) |

## Security
Card and money specifics: `../payments-commerce/MODULE.md`. Platform-specific:
- Session tokens (App Bridge) for embedded app requests; never trust a `shop` query param without verified session or OAuth HMAC.
- Access tokens per shop encrypted at rest; delete on `app/uninstalled` and `shop/redact`.
- Online vs offline tokens: background jobs use offline tokens; user-facing actions use online tokens to respect staff permissions.
- Never put Admin API tokens in a Storefront/Hydrogen bundle (public Storefront token only); metafields and settings rendered raw are script for every buyer, whoever can write them.
- WooCommerce REST keys: read-only where possible, HTTPS only; Store API is public by design: never add endpoints that change prices; turn its rate limiting on (`proxy_support` true behind a CDN, else every buyer shares one IP).

## Performance
- Shopify GraphQL: requested cost is checked before execution, so nested connections (`products(first:250){variants(first:100)}`) blow the 1,000-point cap; page with cursors and smaller `first`, or a bulk query (max 5 connections, 2 levels deep).
- Themes: section rendering API for partial updates, `image_url` with `width`, lazy below the fold, no render-blocking app scripts (app embeds load deferred).
- WooCommerce: HPOS tables, object cache, avoid `posts_per_page => -1`, Action Scheduler for webhooks/emails.
- Medusa: workflows with compensation for multi-step order ops; Redis-backed modules in production.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain ecommerce-platforms` | 0 high = PASS |
| App config | `shopify app info` (linked app, toml, scopes); deploy to a dev app first | matches intent |
| Webhooks | `shopify app webhook trigger --topic orders/create --api-version 2026-10 --delivery-method http --address <url>` | 200 + one effect |
| HMAC | fixture body signed with test secret; flip one byte -> 401 | PASS/FAIL |
| Theme | `shopify theme check` | 0 errors |
| Functions | `shopify app function run` with sample input; `cargo test`/`vitest` | PASS/FAIL |
| WooCommerce | `wp option get woocommerce_custom_orders_table_enabled` + plugin tests | `yes` + PASS |
| Oversell | N parallel orders for stock 1 | one succeeds |
| Gate | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` | PASS/FAIL |
No dev store or CLI login: `NOT_RUN(unavailable)`; say what was mocked.

## Review checklist
- [ ] One pinned API version, not older than the oldest supported quarter.
- [ ] Webhooks: raw-body HMAC, constant-time, dedupe id, fast 2xx, queue, reconciliation.
- [ ] Compliance webhooks declared and implemented; minimal scopes.
- [ ] App proxy signature + timestamp checked.
- [ ] Prices, fees, totals from the platform, never the request.
- [ ] Atomic stock adjustments with reasons; `@idempotent` + `changeFromQuantity` on 2026-04+.
- [ ] Expiring offline tokens with a locked refresh path.
- [ ] Liquid output escaped; `render` not `include`; app UI via theme app extensions.
- [ ] WooCommerce: HPOS compatibility declared, CRUD only.
- [ ] COD: confirmation state, limits, courier fees per wilaya (69).

## Go deeper
- `shopify-apps.md`: open for app auth and sessions, GraphQL cost limits, bulk operations, webhooks/events, app proxies, Functions, checkout UI extensions, protected customer data, API upgrades.
- `shopify-themes-hydrogen.md`: open for Liquid, Online Store 2.0 sections and blocks, theme app extensions, performance, theme check, Hydrogen/Oxygen.
- `woocommerce.md`: open for HPOS, CRUD, hooks, Store API and blocks checkout, webhooks, Action Scheduler, gateways incl. COD.
- `engines-and-cod.md`: open for Medusa v2 and Saleor, product/variant/inventory modelling, multi-channel sync, and COD-heavy markets (Algeria order lifecycle, couriers, returns).

## Sources
- https://shopify.dev/docs/api/usage/versioning
- https://shopify.dev/docs/apps/build/webhooks/subscribe/https
- https://shopify.dev/docs/apps/build/online-store/app-proxies/authenticate-app-proxies
- https://shopify.dev/changelog/shopify-scripts-will-be-deprecated-on-june-30-2026
- https://shopify.dev/docs/apps/build/functions
- https://developer.woocommerce.com/2026/02/16/hpos-sync-on-read-to-be-disabled-by-default-in-woocommerce-10-7/
- https://developer.woocommerce.com/2026/12/01/woocommerce-11-4-pre-release/
- https://shopify.dev/docs/apps/build/apis/graphql-admin/rate-limits
- https://shopify.dev/changelog/release-notes/2026-04
- https://shopify.dev/docs/apps/build/authentication-authorization/access-token-types/offline-access-tokens
- https://developer.woocommerce.com/docs/apis/store-api/rate-limiting/
