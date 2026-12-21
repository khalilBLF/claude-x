# Performance, operations and PHP upgrades

> Read when: a WordPress site is slow, cron jobs misbehave, you deploy or migrate a site, use WP-CLI, add Composer dependencies to a plugin, or move to PHP 8.4/8.5.

## Slow site: first three checks
1. Query Monitor on the slow page (logged in as admin, or with its auth cookie): total queries, slowest query and its caller, HTTP API calls during the request, hooks taking time.
2. Autoloaded options: total with `wp option list --autoload=on --format=total_bytes` (Site Health turns critical above 800 KB); biggest with `wp option list --autoload=on --fields=option_name,size_bytes | sort -n -k 2 | tail` (`--orderby` cannot sort by size). Any single option over ~100 KB is suspect (logs, caches, transients without expiry); since 6.6 core already stops autoloading options over 150,000 bytes (`wp_max_autoloaded_option_size`) unless code forced `true`. Fix with `wp option set-autoload <name> off` (WP-CLI 2.8.0+; values `on|off|yes|no`) and make the writing code pass `false`. DB values are now `on`, `off`, `auto`, `auto-on`, `auto-off` (legacy `yes`/`no` still read): SQL that filters `autoload = 'yes'` misses most rows.
3. Object cache: `wp cache type` -> `Default` means no persistent cache: every request recomputes. Install Redis + a drop-in (`object-cache.php`).
Then: page cache hit rate (headers from the cache layer), external calls in `init`/`wp_loaded`, `WP_Query` with `meta_query` on `wp_postmeta` (no index on `meta_value`).

## Query tuning
- `WP_Query` args for listings: `'no_found_rows' => true` (skips `SQL_CALC_FOUND_ROWS`) unless you paginate, `'update_post_term_cache' => false` / `'update_post_meta_cache' => false` when unused, `'fields' => 'ids'` for id lists, `'ignore_sticky_posts' => true` for widgets.
- Meta queries on large sites: store filterable values in a custom table or taxonomy; `meta_value` is LONGTEXT and unindexed; `meta_key` index exists.
- `posts_per_page => -1` on a growing type eventually exhausts memory; page through with `paged` or a cursor on `ID`.
- Counting: `wp_count_posts()` is cached; avoid `count( get_posts( [ ... -1 ] ) )`.
- `get_option` inside loops is fine (alloptions cache) unless the option is not autoloaded and there is no object cache: then each call is a query.

## Caching layers
| Layer | Use for | Invalidate on |
|---|---|---|
| Page cache / CDN | anonymous HTML | publish/update hooks, purge API |
| Object cache (Redis) | query results, computed fragments, remote API data | the hook that changes the data (`save_post_{type}`, `updated_option`) |
| Transients | remote API responses with TTL | expiry; deleted explicitly on change |
| Browser | static assets with versioned URLs | asset version change |
Key design: `wp_cache_set( "acme:top:{$lang}", $data, 'acme', HOUR_IN_SECONDS )`; use cache groups; with Redis, `wp_cache_flush_group` where supported. Never cache per-user data in a shared page cache: send `Cache-Control: private` (or rely on login cookies bypass) for personalised pages. Nonces in cached HTML expire after 12-24 h: anonymous forms on cached pages need REST endpoints without nonce + rate limiting, or nonce fetched via AJAX.

## WP-Cron
- Runs on page load (spawned via loopback request); low-traffic sites miss schedules, high-traffic sites run it constantly.
- Production: `define( 'DISABLE_WP_CRON', true );` + system cron every minute: `wp cron event run --due-now --quiet` (or `curl` to `wp-cron.php`).
- Schedule idempotently: `if ( ! wp_next_scheduled( 'acme_sync' ) ) wp_schedule_event( time(), 'hourly', 'acme_sync' );` on activation; `wp_clear_scheduled_hook` on deactivation.
- Long jobs: chunk and reschedule (process 100 items, schedule the next batch); for WooCommerce sites use Action Scheduler (`as_enqueue_async_action`).
- Debug: `wp cron event list`, `wp cron test`.

## WP-CLI recipes
- Migrations: `wp search-replace 'https://old.tld' 'https://new.tld' --all-tables-with-prefix --precise --report-changed-only --dry-run` (serialised-safe); then without `--dry-run`; `wp cache flush`.
- Exports/imports: `wp db export --add-drop-table`, `wp db import`; `wp media regenerate --only-missing` after image size changes.
- Bulk edits: `wp post list --post_type=product --field=ID | xargs -n100 wp post meta update ...` is slow; prefer `wp eval-file script.php` that loops with `WP_Query` pages and `wp_suspend_cache_addition( true )` to avoid memory growth.
- Health: `wp doctor` (package) checks; `wp plugin verify-checksums --all`, `wp core verify-checksums` after a suspected compromise.
- Scaffolding: `wp scaffold plugin-tests acme` for PHPUnit setup.

## Deployments
- Code in git (themes, plugins, mu-plugins, `composer.json`); uploads and database are content, not code.
- Composer-managed core and plugins (wpackagist or private repos) for agency sites; `DISALLOW_FILE_MODS` true in production when deploys own updates.
- Atomic deploys (release directories + symlink switch), `wp cache flush` and page cache purge after deploy; run `wp core update-db` on core upgrades.
- 7.2 treats git worktrees and submodules as version-controlled checkouts and stops automatic core/plugin/theme/translation updates there (override with `automatic_updates_is_vcs_checkout`): own the update pipeline on such sites.
- Environments: `WP_ENVIRONMENT_TYPE` (`local`, `development`, `staging`, `production`) and `wp_get_environment_type()` to disable emails/payments outside production.

## Composer in distributed plugins
- Dependencies loaded by `vendor/autoload.php` collide with other plugins bundling the same libraries at different versions (first loaded wins). Prefix namespaces with Strauss or PHP-Scoper in the build, commit or ship the prefixed `vendor-prefixed/`.
- Respect the plugin's declared PHP minimum in `composer.json` `config.platform.php` so Composer does not install packages requiring newer PHP.
- WordPress.org plugin directory forbids unnecessary bundled libraries and requires GPL-compatible licences: check before adding.

## PHP 8.4 / 8.5 / 8.6 upgrade traps
- 8.4: implicit nullable parameter types deprecated (`Foo $x = null` -> `?Foo $x = null`); `E_STRICT` constant deprecated; new property hooks and asymmetric visibility (`public private(set)`) are fine in site code but not in plugins declaring a lower PHP minimum; `new Foo()->bar()` without parentheses now parses; `array_find`, `array_any`, `array_all` added.
- 8.5 (GA 2025-11-20): pipe operator `|>`, `clone($obj, [...])` with property overrides, `#[\NoDiscard]`, `array_first`/`array_last`, URI extension (`Uri\Rfc3986\Uri` and a WHATWG URL class), persistent cURL share handles, backtraces on fatal errors. Deprecated: backtick operator, `(boolean)`/`(integer)`/`(double)`/`(binary)` casts, `__sleep`/`__wakeup` (soft), `case` ending in `;`, `null` as array offset; warnings for float-to-int casts that overflow and destructuring non-arrays; `disable_classes` INI removed.
- 8.6 (GA 2026-11-19): partial function application (`version_compare(?, '8.6', '>=')`), `clamp()`, `\Time\Duration`, `Io\Poll` API, `StreamErrorMode::Exception`, readonly property defaults. Deprecated/changed: `return` inside `finally`; returning a value from `__construct`/`__destruct`; `is_integer`/`is_long`/`is_double`/`doubleval`; `spl_object_hash` (use `spl_object_id`); `strcoll`/`SORT_LOCALE_STRING` (use intl `Collator`, matters for Arabic sorting); a third `define()` argument; `mb_ereg*`/`mb_split`; custom session handlers lacking `create_sid()` + `validateId()`; `trim()` now strips `\f`; `fclose`/`file_put_contents`/`copy` return false when flushing fails (stream wrappers such as S3 offload need `stream_flush()`; WordPress 7.2 surfaces this as an image-save error). Sessions default to `use_strict_mode`, `cookie_httponly`, `cookie_samesite=Lax`: plugins relying on cross-site POST with a PHP session cookie (payment returns, SSO) break.
- Process: `vendor/bin/phpcs --standard=PHPCompatibilityWP --runtime-set testVersion 7.4-` for syntax vs minimum, with PHPCompatibilityWP 3.0.0-alpha3 / PHPCompatibility 10.0.0-alpha3 (the stable 9.3.5 is from 2019 and has no sniffs for 8.x changes); run the test suite on the newest PHP with `error_reporting(E_ALL)` and `WP_DEBUG` on to surface deprecations; fix plugins you own, report or replace abandoned ones.
- Polyfills: WordPress core polyfills some functions (`str_contains`, `array_is_list`), so check core's minimum before using newer PHP functions in plugins; do not polyfill `array_first`/`array_last` in global namespace (collision on 8.5).

## Laravel pointers (only when it helps)
For complex app logic beside a WordPress site, a separate Laravel/Symfony service with its own DB and a REST/webhook bridge is cleaner than growing a mega-plugin; share auth via application passwords or JWT, not by loading WordPress inside Laravel. Laravel itself: `../backend/MODULE.md`, `../languages/MODULE.md`.
