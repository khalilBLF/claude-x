# WordPress and modern PHP

> Load when: WordPress code or sites: plugins (`wp-content/plugins/*`, plugin header), themes (`style.css`, `theme.json`, `functions.php`, block themes with `templates/*.html`, `parts/`), Gutenberg blocks (`block.json`, `@wordpress/scripts`, `render.php`, Interactivity API), hooks, REST routes, AJAX, `$wpdb`, WP-CLI, caching, cron, multisite; PHP 8.4/8.5 language upgrades and Composer in WordPress. Skip: WooCommerce orders/checkout (`../ecommerce-platforms/MODULE.md`), Laravel/Symfony (`../backend/MODULE.md`), server/nginx tuning (`../linux-servers-networking/MODULE.md`). Pairs with: `../security/MODULE.md`, `../arabic-rtl-i18n/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Versions: `wp core version`, `wp plugin list`, `wp theme list`, `php -v`, `composer show` (if any). Plugin header `Requires at least`/`Requires PHP`; WordPress 7.x requires PHP 7.4+, so plugin syntax must match the declared minimum.
2. Classic or block theme: `theme.json` version, `templates/*.html` present, `add_theme_support` calls.
3. Entry points that take input: `add_action( 'wp_ajax_*' )`, `admin_post_*`, `register_rest_route`, shortcodes, form handlers in templates, `init` handlers reading `$_GET`/`$_POST`.
4. Database access: every `$wpdb->` call, `WP_Query` args (`posts_per_page => -1`, `meta_query` on unindexed meta), autoloaded options size (`wp option list --autoload=on --format=total_bytes` where supported).
5. Caching: persistent object cache (`wp cache type`), page cache plugin or CDN, transients usage, `DISABLE_WP_CRON`.
6. Build: `package.json` with `@wordpress/scripts`, `build/` committed or built in CI, `blocks-manifest.php`.
7. Scan: `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain wordpress-php`; plus `composer exec phpcs -- --standard=WordPress` and `vendor/bin/phpstan` if configured.

## Defaults
| Choice | Default (verified 2026-12) | When to deviate |
|---|---|---|
| Core | WordPress 7.2 "Vince" (released 2026-12-08); PHP 7.4 minimum | none: run supported versions |
| PHP runtime | PHP 8.5 on the server; 8.6 (GA 2026-11-19) once your plugins pass on it | Host limits: 8.3/8.4 still fine; never < 8.1 in production |
| Theme | Block theme with `theme.json` (styles, presets, layout) | Classic theme only for legacy sites |
| Blocks | `block.json` with `apiVersion: 3`, built by `@wordpress/scripts` 38, registered via `wp_register_block_types_from_metadata_collection()` + generated `blocks-manifest.php` | Single block: `register_block_type( __DIR__ . '/build/x' )` |
| Dynamic block | `render` file (`render.php`) using `get_block_wrapper_attributes()` | Static save only for content that never depends on data |
| Front-end interactivity | Interactivity API (`data-wp-*` directives, `@wordpress/interactivity` store) | React only inside the editor or isolated apps |
| Endpoints | REST API routes with `permission_callback` and `args` schema | `admin-post.php` for classic form posts |
| Background work | Action Scheduler (if Woo present) or WP-Cron driven by system cron | Real queues for heavy jobs |
| Lint/static | WPCS 3.4 + PHPStan (`szepeviktor/phpstan-wordpress` 2.0, stubs 7.2) + PHPCompatibilityWP 3.0 alpha (stable 2.1/9.3.5 dates from 2019 and misses every PHP 8.x change) | |
| Dependencies | Composer, prefixed (Strauss or PHP-Scoper) in distributed plugins | Site-only code: unprefixed is fine |
| Local env | `@wordpress/env` (`wp-env`) or Docker | |

## Rules
1. Validate early, escape late: sanitise input on arrival (`sanitize_text_field`, `absint`, `sanitize_email`, `wp_unslash` first), escape on output for the exact context (`esc_html`, `esc_attr`, `esc_url`, `wp_kses_post`, `wp_json_encode` in scripts), because sanitising once never covers every output context.
2. Every state-changing request checks a nonce (`check_admin_referer`, `check_ajax_referer`, REST cookie auth `X-WP-Nonce`) AND a capability (`current_user_can( 'edit_post', $id )`), because nonces prove intent, not permission.
3. Every `register_rest_route` has a real `permission_callback`; `__return_true` only for read-only public data, never on POST/PUT/DELETE.
4. All SQL with variables goes through `$wpdb->prepare()` (`%d`, `%s`, `%f`, `%i` for identifiers since 6.2); `LIKE` values through `$wpdb->esc_like()`; never interpolate into the query string.
5. Prefix everything global (functions, options, hooks, CPT slugs ≤ 20 chars, script handles) or namespace it, because the plugin shares one PHP process with dozens of others.
6. Never `extract()` request data, `unserialize()` user input, `eval`, or `query_posts()`; use `WP_Query` or `pre_get_posts` to change the main query.
7. Bound every query: explicit `posts_per_page`, `no_found_rows => true` when not paginating, `fields => 'ids'` when only ids are needed, `update_post_meta_cache => false` when meta is unused.
8. Pass autoload explicitly (`add_option( $k, $v, '', false )`, `update_option( $k, $v, false )`): every request loads all autoloaded options. Since 6.6 a `null` default stores `auto`, options over 150,000 bytes stop autoloading (`wp_max_autoloaded_option_size`), and Site Health goes critical above 800 KB total (`site_status_autoloaded_options_size_limit`).
9. Cache expensive work with `wp_cache_get/set` (persistent object cache) or transients with an expiry; invalidate on the hook that changes the data.
10. Enqueue assets properly (`wp_enqueue_script` with `.asset.php` deps/version, `defer`/`async` strategy, only on pages that need them); never echo `<script>` tags or load from a CDN without SRI.
11. Redirect with `wp_safe_redirect()` + `exit`; `wp_redirect()` only to fixed internal URLs.
12. Internationalise all strings (`__()`, `_e()`, `esc_html__()`, `_n()` for plurals, which Arabic needs: 6 forms) with your text domain; JS strings with `wp_set_script_translations`.
13. Uninstall cleanly: `uninstall.php` removes options, tables, cron events, capabilities; deactivation clears scheduled events.
14. Write PHP for the declared minimum but test on the newest: 8.4 deprecates implicit nullable params (`Foo $x = null` -> `?Foo $x = null`); 8.5 backticks, `(boolean)`/`(integer)`/`(double)` casts, `null` array offsets; 8.6 `return` in `finally`, `is_integer`/`is_long`/`is_double`/`doubleval`, `spl_object_hash`, a 3rd `define()` argument, and turns on session strict mode, HttpOnly and SameSite=Lax by default.
15. Never let input choose *which* option, role, capability, hook or callback is used (`update_option( $_POST['name'] )`, `'role' => $_POST['role']`): these are the site-takeover CVEs. Map input to an allowlist.
16. Abilities (`wp_register_ability()` since 6.9, on `wp_abilities_api_init`) are agent-callable operations: give each a real `permission_callback` or `required_capabilities` (7.2) and keep `show_in_rest` off unless meant to be public.

**Expert moves.** Treat disclosure as a race: in 2025 Patchstack logged 11,334 new WordPress vulnerabilities (91% plugins, 9% themes, 6 low ones in core), broken access control was the most exploited, the weighted median to mass exploitation was 5 hours, and 46% had no fix at disclosure; so an access-control bug in your plugin needs a same-day release, and a site needs a WAF/virtual patch or the feature disabled, not "wait for the update". Profile before caching: Query Monitor shows the slow query, hook and component; fix the query first. On busy sites run `DISABLE_WP_CRON` and a system cron `wp cron event run --due-now` every minute. Put a persistent object cache (Redis) in front of any site with logged-in traffic or WooCommerce; page cache alone does not help logged-in users. Use `wp search-replace --precise --dry-run` (serialised-safe) for domain moves, never SQL `REPLACE`. Ship blocks with `apiVersion: 3` so the iframed editor applies (7.0 enforces the iframe only when all blocks are v3; 7.1 iframes fully). Scope Composer dependencies in distributed plugins or two plugins with different Guzzle versions crash each other. Register meta with `register_post_meta( ..., [ 'show_in_rest' => true, 'single' => true, 'type' => ..., 'auth_callback' => ... ] )` so blocks can bind it safely.

## Patterns
**REST route.**
```php
add_action( 'rest_api_init', function () {
    register_rest_route( 'acme/v1', '/notes/(?P<id>\d+)', [
        'methods'             => WP_REST_Server::EDITABLE,
        'callback'            => 'acme_update_note',
        'permission_callback' => fn( WP_REST_Request $r ) => current_user_can( 'edit_post', (int) $r['id'] ),
        'args'                => [ 'text' => [ 'type' => 'string', 'required' => true, 'sanitize_callback' => 'sanitize_textarea_field' ] ],
    ] );
} );
```

**AJAX handler.**
```php
add_action( 'wp_ajax_acme_save', function () {
    check_ajax_referer( 'acme_save' );
    if ( ! current_user_can( 'manage_options' ) ) { wp_send_json_error( null, 403 ); }
    update_option( 'acme_label', sanitize_text_field( wp_unslash( $_POST['label'] ?? '' ) ), false );
    wp_send_json_success();
} );
```

**Prepared query with identifier and LIKE.**
```php
$rows = $wpdb->get_results( $wpdb->prepare(
    'SELECT ID, post_title FROM %i WHERE post_status = %s AND post_title LIKE %s LIMIT %d',
    $wpdb->posts, 'publish', '%' . $wpdb->esc_like( $term ) . '%', 20
) );
```

**Dynamic block render (`render.php`).**
```php
<div <?php echo get_block_wrapper_attributes(); ?>>
  <?php echo esc_html( $attributes['label'] ?? '' ); ?>
</div>
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Stored XSS in admin | Output not escaped (`echo $value`) | Context escaping at output |
| CSRF: settings changed via link | AJAX/admin-post without nonce | `check_ajax_referer` + capability |
| Subscriber can edit others' posts | REST/AJAX checks only `is_user_logged_in` | `current_user_can( 'edit_post', $id )` |
| SQL injection | Interpolated `$wpdb->query` | `prepare()` with placeholders |
| `rest_no_route` / 401 from editor | Missing nonce in `apiFetch` or wrong namespace | Use `@wordpress/api-fetch`, check route |
| Every page slow, TTFB > 1 s | Huge autoloaded options, uncached remote calls in `init` | Autoload off, transients, Query Monitor |
| Scheduled job never runs | WP-Cron needs traffic; or loopback blocked | System cron + `DISABLE_WP_CRON` |
| Block "unexpected or invalid content" | `save()` output changed without `deprecated` entry | Add deprecation or switch to dynamic render |
| Editor styles missing in iframe | Styles enqueued with `admin_enqueue_scripts` only | `editorStyle`/`style` in `block.json`, `enqueue_block_assets` |
| Fatal after plugin update: class already declared | Two plugins bundle same Composer package | Prefix with Strauss/PHP-Scoper |
| Deprecation notices flood logs on PHP 8.4 | Implicit nullable types | `?Type $x = null` |
| Site URL change broke widgets | SQL replace on serialised data | `wp search-replace` |
| Upload hook stopped firing on 7.2 (Chrome/Edge) | Client-side image processing posts via REST, not `async-upload.php` | Hook `add_attachment`/`wp_generate_attachment_metadata`, not `DOING_AJAX`/`upload-attachment` |
| Site stopped auto-updating after 7.2 | Git worktree/submodule detected as a VCS checkout | Deploy updates yourself, or filter `automatic_updates_is_vcs_checkout` |
| Offload-media plugin fails saving images on PHP 8.6 | Stream wrapper lacks `stream_flush()`; write now returns false | Implement `stream_flush()`, check write results |
| Site takeover via plugin AJAX | Option name or role taken from input | Allowlist + nonce + capability (Rule 15) |

## Security
General: `../security/MODULE.md`. WordPress-specific:
- Capabilities, not roles: check `current_user_can( 'manage_options' )`, never `in_array( 'administrator', $user->roles )`; map meta caps for CPTs.
- File uploads via `wp_handle_upload` with `mimes` allowlist and `wp_check_filetype_and_ext`; no SVG without sanitising; no PHP execution in `uploads/` (server rule).
- `ABSPATH` guard at the top of PHP files not meant to be loaded directly.
- Application passwords for integrations (7.2 emails on creation); never store admin passwords in other systems.
- Secrets in `wp-config.php` constants or env, not options; 7.2 Secrets API is feature-plugin stage: do not depend on it yet in distributed plugins.
- Keep `DISALLOW_FILE_EDIT` true in production; updates via deploy, not the dashboard, for managed sites.
- Commercial plugins: publish a vulnerability disclosure contact (security.txt or VDP) and a fix-and-release path measured in hours; Patchstack ties this to EU CRA duties for plugins sold to EU users.

## Performance
Details in `performance-ops.md`. Key numbers: aim TTFB < 200 ms cached, < 800 ms uncached admin; autoloaded options in the low hundreds of KB; no query > 50 ms on the front page in Query Monitor; images via `wp_get_attachment_image` (srcset, lazy) with the LCP image `fetchpriority="high"`.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain wordpress-php` | 0 high = PASS |
| Coding standards | `vendor/bin/phpcs --standard=WordPress --extensions=php .` | 0 errors |
| Static analysis | `vendor/bin/phpstan analyse` (szepeviktor/phpstan-wordpress) | PASS/FAIL |
| PHP compat | `vendor/bin/phpcs --standard=PHPCompatibilityWP --runtime-set testVersion 7.4-` with `phpcompatibility/phpcompatibility-wp:^3.0@alpha` | PASS/FAIL |
| Lint all PHP | `find . -name '*.php' -not -path './vendor/*' -print0 \| xargs -0 -n1 php -l` | no errors |
| Unit/integration | `vendor/bin/phpunit` (wp-env: `npx wp-env run tests-cli --env-cwd=wp-content/plugins/x vendor/bin/phpunit`) | PASS/FAIL |
| Blocks | `npx wp-scripts build && npx wp-scripts lint-js && npx wp-scripts test-unit-js` | PASS/FAIL |
| E2E | `npx playwright test` with `@wordpress/e2e-test-utils-playwright` | PASS/FAIL |
| Plugin check | `wp plugin check <slug>` (Plugin Check 2.2; add `--require=./wp-content/plugins/plugin-check/cli.php` for runtime checks) | 0 errors in "Plugin repo" |
No PHP/WordPress here: `NOT_RUN(unavailable)`; run probes + `php -l` where possible.

## Review checklist
- [ ] Inputs sanitised and unslashed; outputs escaped per context.
- [ ] Nonce + capability on every state change; REST `permission_callback` real.
- [ ] `$wpdb->prepare` everywhere; `esc_like` for LIKE.
- [ ] Globals prefixed; Composer deps scoped in distributed plugins.
- [ ] Queries bounded; no `query_posts`; autoload off for large options.
- [ ] Assets enqueued with deps/versions only where needed.
- [ ] Strings translatable with text domain; plurals with `_n`.
- [ ] Blocks `apiVersion: 3`; dynamic blocks escape attributes.
- [ ] Cron via system cron on production; uninstall cleans up.
- [ ] PHP 8.4-8.6 deprecations fixed; minimum PHP respected; no option/role/callback chosen by input.

## Go deeper
- `blocks-and-themes.md`: open for `block.json`, dynamic vs static blocks, deprecations, Interactivity API, block bindings and pattern overrides, `theme.json`, block themes, 7.0-7.2 editor changes.
- `plugin-security.md`: open for the full escaping/sanitising map, nonces and capabilities per entry point, REST auth, uploads, SQL, common CVE patterns in plugins.
- `performance-ops.md`: open for object cache and transients, query tuning, autoload, WP-Cron, WP-CLI recipes, deployments, Composer scoping, PHP 8.4/8.5 upgrade traps.

## Sources
- https://make.wordpress.org/core/2026/05/14/wordpress-7-0-field-guide/
- https://make.wordpress.org/core/2026/08/05/wordpress-7-1-field-guide
- https://make.wordpress.org/core/2026/10/06/wordpress-7-2-release-party-schedule/
- https://www.dreamhost.com/blog/wordpress-7-2/
- https://www.php.net/releases/8.5/index.php
- https://php.net/releases/8.6/
- https://wordpress.org/documentation/wordpress-version/version-7.2/
- https://make.wordpress.org/core/2024/06/18/options-api-disabling-autoload-for-large-options/
- https://developer.wordpress.org/reference/functions/wp_register_ability/
- https://patchstack.com/whitepaper/state-of-wordpress-security-in-2026/
