# WooCommerce

> Read when: writing or reviewing WooCommerce plugins, payment/shipping integrations, order sync, block checkout extensions, or debugging HPOS, webhooks and stock. Generic WordPress security and performance live in `../wordpress-php/MODULE.md`.

## Versions (checked 2026-12)
WooCommerce 11.4.1 is the first stable 11.4 (release notes 2026-12-17; it includes a DB update, a `GET wc/v3/agent-readiness` endpoint and revised order webhooks for checkout drafts). 10.7 (Apr 2026) disabled HPOS sync-on-read by default. Check `wp plugin list` before relying on 11.4 behaviour on a client site.

## HPOS (High-Performance Order Storage)
- Orders live in `wc_orders`, `wc_order_addresses`, `wc_order_operational_data`, `wc_orders_meta`. With compatibility mode on, Woo copies HPOS -> posts; sync-on-read (posts -> HPOS) is off by default since 10.7 and may be removed.
- Declare compatibility in the main plugin file:
```php
add_action( 'before_woocommerce_init', function () {
    if ( class_exists( \Automattic\WooCommerce\Utilities\FeaturesUtil::class ) ) {
        \Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility( 'custom_order_tables', __FILE__, true );
    }
} );
```
- Read: `wc_get_order( $id )`, `wc_get_orders( [ 'status' => [ 'wc-processing' ], 'limit' => 100, 'meta_query' => [ ... ] ] )`. Write: setters + `update_meta_data()` + `save()`. Never `get_post_meta`/`update_post_meta`/`wp_update_post`/direct SQL on orders.
- Admin screens: order list URL is `admin.php?page=wc-orders`; hooks for list columns differ from the posts-based ones (`manage_woocommerce_page_wc-orders_columns`). Support both if you still serve legacy stores.
- Site Health (11.4) flags very large order-meta tables: move bulky logs out of order meta.

## Hooks that matter
- Order lifecycle: `woocommerce_new_order`, `woocommerce_order_status_changed` (`$id, $from, $to, $order`), `woocommerce_payment_complete`. Status transitions can fire more than once: make handlers idempotent (store a processed flag in order meta).
- Checkout (classic): `woocommerce_checkout_process` (validate), `woocommerce_checkout_create_order` (set meta before save). Block checkout does not run classic checkout field hooks: use the Additional Checkout Fields API or Store API extension (`woocommerce_store_api_register_endpoint_data`, `ExtendSchema`) and validate in `woocommerce_store_api_checkout_update_order_from_request`.
- Since 11.4 no order webhooks fire while an order is in `checkout-draft`: listeners that relied on early "order updated" deliveries must wait for a real status.

## Stock
- `wc_update_product_stock( $product, $qty, 'decrease' )` runs an atomic SQL update; `wc_reduce_stock_levels( $order_id )` reduces per order once (guarded by order meta `_order_stock_reduced`).
- Never `$p->set_stock_quantity( $p->get_stock_quantity() - $n ); $p->save();`: two requests read the same number.
- Hold stock setting reserves for pending orders (minutes); stale `pending` COD orders should be cancelled by Action Scheduler to release stock.

## Store API and blocks
- Store API (`/wp-json/wc/store/v1/...`) is public and nonce/cart-token protected; it powers Cart/Checkout blocks and headless carts. Extend data, never prices: prices come from product data and filters on the server.
- Rate limiting is off by default. Turn it on with `woocommerce_store_api_rate_limit_options` (`enabled`, `limit` 25, `seconds` 10, POST only) and set `proxy_support` true behind a CDN/load balancer, or all buyers share one IP bucket; the checkout-only switch (Settings > Advanced > Features) allows 3 checkouts per 60 s. Watch `RateLimit-Remaining`/`RateLimit-Retry-After` headers in tests. This is the cheapest defence against card testing and fake COD orders.
- Payment methods for blocks register a JS integration (`registerPaymentMethod`) plus a PHP `AbstractPaymentMethodType`; a gateway without block support disappears from block checkout.
- 11.4: add-to-cart with "Any" attribute variations follows product-page order and rejects ambiguous matches (`woocommerce_rest_invalid_variation_data`).

## REST API and webhooks
- REST v3 (`/wp-json/wc/v3/`) with consumer key/secret over HTTPS (or application passwords); keys scoped read/write; batch endpoints (`/products/batch`, default max 100 items per request, filter `woocommerce_rest_batch_items_limit`).
- Webhook headers (`class-wc-webhook.php`, trunk Dec 2026): `X-WC-Webhook-Source`, `-Topic`, `-Resource`, `-Event`, `-Signature`, `-ID`, `-Delivery-ID`. Signature = base64 HMAC of the JSON body as sent, key = webhook secret, algorithm `sha256` unless a plugin changed `woocommerce_webhook_hash_algorithm`.
- Delivery semantics that bite: one attempt only, no retries; 60 s timeout; 2xx and also 301/302 count as success (a redirecting endpoint silently "succeeds"); the failure counter disables the webhook when it exceeds `woocommerce_max_webhook_delivery_failures` (default 5), i.e. on the 7th consecutive failure (hook `woocommerce_webhook_disabled_due_delivery_failures`). Deliveries are queued in Action Scheduler (WP-Cron driven), so they lag on low-traffic sites; `woocommerce_webhook_deliver_async` false makes them synchronous and slows checkout.
- Receiver: verify on the raw body, dedupe on `X-WC-Webhook-Delivery-ID`, answer 2xx fast, re-fetch the order via REST before acting, and run a reconciliation sweep (`modified_after`) because a lost delivery is never resent.

## Action Scheduler
Use `as_enqueue_async_action( 'my_hook', [ $order_id ], 'my-plugin' )` / `as_schedule_recurring_action` for background work; idempotent callbacks; set a group; monitor failed actions in Tools > Scheduled Actions. Do not run long work inside checkout requests.

## Payment gateways
- Extend `WC_Payment_Gateway`; `process_payment( $order_id )` returns `['result' => 'success', 'redirect' => ...]`. Mark paid only from the provider's verified callback (`$order->payment_complete( $txn_id )`), never from the return URL. Provider-side rules: `../payments-commerce/MODULE.md`.
- COD: core `cod` gateway sets orders to `processing` by default; for confirmation flows filter `woocommerce_cod_process_payment_order_status` to a custom `wc-awaiting-confirm` status registered with `register_post_status` (and `wc_order_statuses` filter).
- Restrict COD by shipping zone/wilaya and max order value; fee per zone from the courier.

## Products
- Simple, variable (parent + `product_variation` children), grouped, external. Attributes global (`pa_*` taxonomies) vs custom per product. 11.4: `wc_create_attribute()` registers the taxonomy immediately; duplicate slugs return `WP_Error`.
- Product lookups: `wc_get_products()` with `return => 'ids'` for big jobs; the product lookup table (`wc_product_meta_lookup`) powers price/stock filters: regenerate it after direct imports.
- CSV import: 11.4 date-only sale end dates now end at 23:59:59 (sales run a day longer than before).

## Testing
- `wp-env` or Docker with WooCommerce installed; unit tests with the Woo test framework; e2e with Playwright against block checkout.
- Toggle HPOS on and off in tests (`wp wc hpos enable`/`disable` where available, or the setting) and run the suite in both modes while you still support legacy stores.
