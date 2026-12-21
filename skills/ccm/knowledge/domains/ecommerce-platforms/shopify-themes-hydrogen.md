# Shopify themes and Hydrogen

> Read when: editing Liquid themes (sections, blocks, snippets, JSON templates, settings schema), building theme app extensions, tuning storefront speed, or building a headless storefront with Hydrogen on Oxygen.

## Online Store 2.0 structure
- `templates/*.json` list sections and their settings; merchants rearrange them in the editor. Code lives in `sections/*.liquid` (with `{% schema %}`), `blocks/*.liquid` (theme blocks, reusable and nestable), `snippets/*.liquid`, `layout/theme.liquid`, `config/settings_schema.json`, `locales/*.json`.
- Section groups (`sections/header-group.json`, `footer-group.json`) make header/footer editable per template.
- Never hard-code text: use `locales/*.json` with `{{ 'cart.title' | t }}`; Arabic storefront needs `ar.json` and a direction switch in `theme.liquid` (`dir="{% if request.locale.iso_code == 'ar' %}rtl{% else %}ltr{% endif %}"`) plus logical CSS properties (`../arabic-rtl-i18n/MODULE.md`).
- Snippets: `{% render 'card', product: product %}` (isolated scope, cacheable). `{% include %}` is deprecated: it leaks parent scope and blocks optimisations.

## Liquid escaping (no auto-escape)
| Context | Use |
|---|---|
| HTML text | `{{ value | escape }}` |
| Attribute | `"{{ value | escape }}"` (always quoted) |
| URL param | `{{ value | url_encode }}` |
| `<script>` data | `{{ value | json }}` with no quotes around it (`escape` is the wrong filter here) |
| `<style>` / custom CSS | no filter makes it safe: validate on save (reject `<`, `@import`, unexpected `url()` hosts) |
| Rich text metafield | `| metafield_tag`; app-supplied HTML sanitised server-side with an allowlist on save |
| Merchant HTML (`product.description`, `page.content`) | printed raw by Dawn/Horizon: acceptable only because staff wrote it; never mix in customer input |
Reflected values (an attacker builds the link): `search.terms`, `request.path`, `current_tags`, URL params read in JS: always escape. Visitor-own values re-rendered to the same visitor (`form.*` after errors, `cart.note`, line item properties): escape anyway, it costs nothing. Metafields and settings are not safe because they come from Shopify's database: whoever can write them (an app settings page, a compromised staff account) controls script for every buyer, and CSP does not stop inline-rendered script.

## Theme app extensions (apps touching the storefront)
- App blocks (placed by merchants inside sections that accept `@app` blocks) and app embed blocks (global, e.g. chat widgets, script loaders, disabled by default).
- Assets served from Shopify's CDN; settings via block schema; data from metafields/metaobjects owned by the app.
- Uninstall removes the blocks cleanly: the reason App Store apps must not write theme files directly.
- Keep embed JS small, `defer`/module, and load nothing until the feature is visible.

## Performance
- Images: `{{ image | image_url: width: 800 | image_tag: widths: '400,800,1200', sizes: '(min-width: 750px) 50vw, 100vw', loading: 'lazy' }}`; first hero image with `loading: 'eager'` and `fetchpriority: 'high'`.
- Avoid `all_products` lookups and deep loops over `collection.products` beyond the paginate size; use `{% paginate collection.products by 24 %}`.
- Section Rendering API (`?sections=id1,id2`) to refresh cart drawer and counts without full page loads.
- Predictive search endpoint (`/search/suggest.json`) with debounce; no custom search via client-side product dumps.
- Measure with the theme's Web Performance report in admin and Lighthouse on a product page and collection page; third-party app embeds are the usual LCP/INP regressions.

## Tooling
- `shopify theme dev` (hot reload against a dev theme), `shopify theme check` (lint: deprecated tags, missing translations, parser-blocking scripts, unescaped output rules), `shopify theme push --unpublished`, `shopify theme pull`.
- Git: connect themes to GitHub through the Shopify GitHub integration; merchants' editor changes commit back as JSON template changes: review them, do not overwrite them blindly.
- Rollouts API (Nov 2026) can stage theme edits; use it for large changes on busy stores.

## Metafields and metaobjects in themes
- Definitions with types (`single_line_text_field`, `product_reference`, `list.*`, `file_reference` which can hold YouTube/Vimeo from 2027-01, `blog_reference` new in Dec 2026).
- Access: `{{ product.metafields.custom.size_chart.value }}`; for rich text fields, use `| metafield_tag`.
- Metaobjects model reusable content (size charts, FAQs, store locations) without an external CMS; enable storefront access on the definition.

## Hydrogen and Oxygen
- `@shopify/hydrogen` versions follow Storefront API quarters (2026.10.x on npm, Dec 2026); built on React Router; deploy on Oxygen (Shopify's edge hosting) or another Workers-compatible host.
- Storefront API: public access token for client calls, private token server-side only; Customer Account API for logged-in customer data (OAuth-based, replaces legacy customer access tokens).
- Caching: Hydrogen `CacheShort`/`CacheLong`/`CacheNone` strategies on `storefront.query`; never cache cart, customer or checkout queries.
- Cart: `cart` handlers with `CartForm` actions; checkout stays on Shopify (`cart.checkoutUrl`); do not rebuild checkout.
- Analytics and consent: Hydrogen's analytics components with Customer Privacy API consent; no tracking before consent in regions that require it (`../privacy-compliance/MODULE.md`).
- SEO: `getSeoMeta`, sitemaps routes, canonical URLs per market/locale.
- Markets: localised paths (`/ar-dz/...`), `@inContext(country:, language:)` directive in Storefront queries for prices and translations.

## When not to go headless
Hydrogen costs a separate codebase, hosting, and reimplementing theme-editor flexibility. Choose it for custom UX, very high traffic content experiences, or composing several backends; stay on Liquid OS 2.0 for merchant-edited stores, especially small COD stores where landing pages and speed of change matter more.
