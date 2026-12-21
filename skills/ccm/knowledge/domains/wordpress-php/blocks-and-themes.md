# Blocks and block themes

> Read when: creating or fixing Gutenberg blocks, block validation errors, Interactivity API front ends, block bindings, patterns, `theme.json`, block theme templates, or editor changes in WordPress 7.0-7.2.

## Block anatomy (apiVersion 3)
```json
{
  "$schema": "https://schemas.wp.org/trunk/block.json",
  "apiVersion": 3,
  "name": "acme/notice",
  "title": "Notice",
  "category": "widgets",
  "textdomain": "acme",
  "attributes": { "label": { "type": "string", "role": "content" } },
  "supports": { "html": false, "color": { "background": true }, "spacing": { "padding": true }, "interactivity": true },
  "editorScript": "file:./index.js",
  "style": "file:./style-index.css",
  "render": "file:./render.php",
  "viewScriptModule": "file:./view.js"
}
```
- `role: "content"` marks editable content attributes; 7.0 hides attributes without it in some List View/contentOnly contexts.
- `viewScriptModule` for Interactivity API code (ES modules); `viewScript` for classic scripts.
- Scaffold: `npx @wordpress/create-block@latest acme-notice --variant dynamic` (create-block 5.4 on npm, Dec 2026). Build: `wp-scripts build --blocks-manifest` writes `build/blocks-manifest.php`; register all blocks with one call:
```php
add_action( 'init', function () {
    wp_register_block_types_from_metadata_collection( __DIR__ . '/build', __DIR__ . '/build/blocks-manifest.php' );
} );
```

## Static vs dynamic
| Static (`save()` returns markup) | Dynamic (`render.php`) |
|---|---|
| Markup frozen in post content | Rendered on every request |
| Any change to `save()` needs a `deprecated` entry or blocks break with "unexpected or invalid content" | Change rendering freely |
| Fast, no PHP | Needs caching if expensive |
| Good for pure layout | Needed for data (latest posts, prices, user state) |
Rule: if the output depends on anything but its own attributes, make it dynamic. In `render.php`, `$attributes`, `$content`, `$block` are in scope; always wrap with `get_block_wrapper_attributes()` and escape every attribute.

Deprecations: keep an array of `{ attributes, supports, save, migrate }` for every previous `save()`; test by loading old serialized content fixtures in unit tests (`@wordpress/blocks` `parse` + `validateBlock`).

## Interactivity API
- Server: directives in markup (`data-wp-interactive="acme/notice"`, `data-wp-context`, `data-wp-on--click="actions.toggle"`, `data-wp-bind--hidden`, `data-wp-text`, `data-wp-class--is-open`, `data-wp-each`), initial state with `wp_interactivity_state( 'acme/notice', [...] )`; server processes directives so HTML is correct before JS loads.
- Client (`view.js`): `import { store, getContext } from '@wordpress/interactivity'; store( 'acme/notice', { actions: { toggle() { const c = getContext(); c.open = ! c.open; } } } );`
- 7.0 added `watch()` and `data-wp-watch`; `state.url` is set server-side until the first client navigation.
- Router (`@wordpress/interactivity-router`) for client-side navigation between pages of query loops.
- Keep secrets and per-user data out of context: it is printed into the page.

## Block bindings and pattern overrides
- Bind core block attributes to sources: `core/post-meta` (meta registered with `show_in_rest`), `core/pattern-overrides`, or custom sources via `register_block_bindings_source( 'acme/price', [ 'label' => ..., 'get_value_callback' => ..., 'uses_context' => [ 'postId' ] ] )`.
- 7.0: pattern overrides work for custom blocks that opt in via the `block_bindings_supported_attributes` filter; static blocks with complex attributes may need `render_callback` so bound values appear.
- Sanitise in `get_value_callback`: bound values render into attributes like `href` and `src`.

## Patterns and contentOnly
- Register patterns from `patterns/*.php` files with headers (`Title`, `Slug`, `Categories`, `Block Types`). Synced patterns (`wp_block`) vs unsynced.
- 7.0 defaults unsynced patterns to `contentOnly` editing; opt out with `disableContentOnlyForUnsyncedPatterns` / `block_editor_settings_all` when editors must restructure.

## theme.json essentials
- `version: 3` schema; `settings` (color palette, typography font families with `fontFace` for self-hosted fonts, spacing scale, `layout.contentSize`/`wideSize`, `appearanceTools`) and `styles` (global and per block, `elements`).
- Presets generate CSS custom properties (`--wp--preset--color--primary`); use them in block CSS instead of hard-coded values.
- Style variations in `styles/*.json`; 7.1 added responsive style variations, pseudo/custom states, text-shadow, configurable viewports.
- Arabic fonts: self-host via `fontFace` (no third-party font CDN for privacy), set `font-family` per `:lang(ar)` where needed; RTL CSS: core generates `-rtl.css` for registered styles when `wp_style_add_data( $handle, 'rtl', 'replace' )`; prefer logical properties so no RTL file is needed (`../arabic-rtl-i18n/MODULE.md`).

## Block theme structure
`templates/` (`index.html`, `single.html`, `archive.html`, `404.html`), `parts/` (`header.html`, `footer.html`), `patterns/`, `styles/`, `theme.json`, `functions.php` (small: enqueue, pattern categories, block styles). Template hierarchy applies as in classic themes. User edits in the Site Editor are stored in the database (`wp_template`, `wp_global_styles`) and override theme files: when a theme update "does nothing", check for customised templates and offer "Clear customizations".

## Editor changes 7.0 -> 7.2 that affect code
- Iframed editor: 7.0 enforces the iframe only when every block uses apiVersion 3; 7.1 makes the editor fully iframed. Code that reaches `document` of the parent window, or styles enqueued only on `admin_enqueue_scripts`, breaks. Use `enqueue_block_assets` and `editorStyle`.
- 7.1: DataViews/DataForm APIs for admin screens, SVG Icon API, Query Loop "exclude current post", jQuery UI 1.14.2 (retest admin JS), Classic block still present, React 19 deferred.
- 7.0: WP AI Client, Abilities API client side (`@wordpress/core-abilities`; the server API `wp_register_ability()` exists since 6.9), Connectors (Settings > Connectors), HTML5 script theme support removed, Administrator/Editor removed from default-role dropdown.
- 7.2 "Vince" (released 2026-12-08): Ipsum default theme; application password creation emails; Secrets API only as a feature plugin; abilities gain `required_capabilities`; client-side image processing in Chrome/Edge now covers the Media Library and uploads arrive as REST requests (code keyed on `DOING_AJAX`/`upload-attachment` misses them); SVG icons replace Dashicons in the admin menu/bar (custom menu icons that styled Dashicon glyphs need checking); admin scripts/styles load as separate files; Global Styles gains form styling, gradient text, text shadow, duotone presets. Real-time collaboration still not shipped.

## Editor-side data
- Fetch with `@wordpress/api-fetch` (adds nonce and root URL) or `@wordpress/core-data` selectors (`useEntityRecords`, `useEntityProp` for meta) instead of raw `fetch`.
- Server-side rendering preview in the editor: `ServerSideRender` is heavy; prefer client rendering of attributes for responsive editing.

## Testing blocks
- JS unit: `wp-scripts test-unit-js`; snapshot `save()` output and validate old fixtures.
- E2E: `@wordpress/e2e-test-utils-playwright` (`editor.insertBlock`, `page.getByRole`), run against `wp-env`.
- PHP: render tests calling `render_block( [ 'blockName' => 'acme/notice', 'attrs' => [...] ] )` and asserting escaped output.
