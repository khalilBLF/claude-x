# Plugin security

> Read when: reviewing or writing any WordPress code that takes input, outputs data, touches the database or files, or exposes endpoints. These are the patterns behind most plugin CVEs (XSS, CSRF, broken access control, SQL injection, arbitrary file upload, PHP object injection).

## Input: sanitise by type, after unslashing
WordPress adds slashes to `$_GET`, `$_POST`, `$_COOKIE`, `$_REQUEST`. Always `wp_unslash()` first, then sanitise:
| Data | Function |
|---|---|
| Single-line text | `sanitize_text_field` |
| Multi-line text | `sanitize_textarea_field` |
| Integer id | `absint` (non-negative) / `intval` |
| Email | `sanitize_email` + `is_email` |
| Key/slug | `sanitize_key` (lowercase a-z0-9_-) / `sanitize_title` |
| URL to store | `esc_url_raw` (or `sanitize_url`) |
| HTML from trusted roles | `wp_kses_post` |
| HTML with a tight allowlist | `wp_kses( $html, [ 'a' => [ 'href' => [] ], 'strong' => [] ] )` |
| File name | `sanitize_file_name` |
| Enum | `in_array( $v, $allowed, true )` else default |
| Arrays | map each element; never pass whole `$_POST` anywhere |
REST routes: declare `args` with `type`, `enum`, `minimum`, `sanitize_callback`, `validate_callback`: the schema validates before your callback runs.

## Output: escape late, by context
| Context | Function |
|---|---|
| HTML text | `esc_html` / `esc_html__` / `esc_html_e` |
| Attribute | `esc_attr` (quoted attribute) |
| URL in `href`/`src` | `esc_url` |
| Textarea content | `esc_textarea` |
| Inline JS value | `wp_json_encode` (or `wp_add_inline_script` / `wp_localize_script`) |
| Trusted HTML fragment | `wp_kses_post` |
| Translated string with markup | `wp_kses( __( '...', 'td' ), $allowed )` or `printf( esc_html__( ... ), ... )` |
Escape even values you sanitised and values from the database: stored XSS comes from data written by another plugin or an older version.

## Request authenticity and authorisation
| Entry point | Intent check | Permission check |
|---|---|---|
| Admin form (`admin-post.php`) | `wp_nonce_field( 'acme_save' )` + `check_admin_referer( 'acme_save' )` | `current_user_can( ... )` |
| AJAX (`wp_ajax_*`) | `check_ajax_referer( 'acme_action' )` | `current_user_can( ... )` |
| AJAX for visitors (`wp_ajax_nopriv_*`) | nonce (cached pages break nonces: prefer REST + rate limit) | object-level check (e.g. own order key) |
| REST (cookie auth) | `X-WP-Nonce` (`wp_rest` action), handled by core | `permission_callback` |
| REST (app passwords/OAuth) | n/a | `permission_callback` |
| Settings API (`options.php`) | handled by `settings_fields()` | `register_setting` + page capability |
| Shortcode/block render | n/a (read-only) | check before showing private data |
Rules: nonce lifetime is 12-24 h and tied to the user session, so it is not a secret and not authorisation. Use meta capabilities with object ids (`edit_post`, `delete_user`, `edit_term`) so roles and custom mapping apply. `is_admin()` only says "admin screen", not "administrator".

## Database
- `$wpdb->prepare()` placeholders: `%d`, `%f`, `%s`, `%i` (identifier); pass values as arguments; never quote placeholders yourself (`'%s'` double-quotes).
- `IN (...)` lists: build `implode( ',', array_fill( 0, count( $ids ), '%d' ) )` and spread `...$ids` into `prepare`.
- `ORDER BY` / column names from input: map through an allowlist, then `%i`.
- Prefer core APIs (`WP_Query`, `get_posts`, metadata API) which escape for you; custom tables via `dbDelta` with exact formatting (two spaces after `PRIMARY KEY`).

## Files
- Uploads: `wp_handle_upload( $_FILES['f'], [ 'test_form' => false, 'mimes' => [ 'jpg|jpeg' => 'image/jpeg', 'pdf' => 'application/pdf' ] ] )`, then `wp_check_filetype_and_ext`. Never trust the client MIME type or extension, never write into the plugin directory, never allow `.php`, `.phtml`, `.phar`, `.svg` (unless sanitised).
- Paths from input: `validate_file()`, `realpath` and prefix check against the allowed base (`wp_upload_dir()['basedir']`).
- Remote fetches: `wp_safe_remote_get` (blocks internal hosts) with `timeout`; check `is_wp_error` and response code.

## Dangerous functions in plugins
- `unserialize()` on anything from requests, cookies, or remote APIs: PHP object injection; use JSON. `maybe_unserialize` on user-controlled options is the same risk.
- `extract( $_POST )`: overwrites local variables.
- `eval`, `create_function` (removed in PHP 8), `assert` with strings, `preg_replace` `/e` (removed).
- `call_user_func( $_GET['cb'] )` / dynamic hooks from input.
- `include $_GET[...]` / `require` with input: LFI/RFI.
- `wp_redirect( $_GET['to'] )`: open redirect; use `wp_safe_redirect` + `allowed_redirect_hosts`.
- `update_option( $_POST['name'], ... )`: arbitrary option update (site takeover via `users_can_register` + `default_role`).

## Privilege escalation hotspots
Broken access control was the most exploited class in Patchstack's 2025 data (11,334 new vulns, 91% in plugins, weighted median 5 h from disclosure to mass exploitation, 46% unpatched at disclosure). Review these first:
- User registration or profile endpoints that accept `role` or capabilities from input (probe `user-role-from-request`).
- Option writes whose name comes from input (probe `update-option-from-request`): `users_can_register=1` + `default_role=administrator` is a full takeover in two requests.
- Abilities (`wp_register_ability`, 6.9+): an ability with `show_in_rest` or `public` is reachable by agents and over HTTP; its `permission_callback` (or 7.2 `required_capabilities`) is the only gate, exactly like a REST route.
- REST routes reusing a callback for both read and write with one permissive `permission_callback`.
- `wp_ajax_nopriv_` handlers that call privileged functions (option updates, user meta writes).
- Import/export features that accept serialized data.

## Secrets and keys
- API keys of third-party services: constants in `wp-config.php` or environment variables; if they must be in options (UI-managed), mask them in forms, never echo them back, autoload off. WordPress 7.2's Secrets API (feature plugin) will standardise encrypted storage: design an adapter so you can switch.
- Never log full requests; `WP_DEBUG_LOG` in production writes to `wp-content/debug.log`, often web-readable: set `WP_DEBUG_DISPLAY` false and a log path outside the web root.

## Review method
1. List every entry point (grep `add_action( 'wp_ajax`, `admin_post_`, `register_rest_route`, `add_shortcode`, `init` handlers reading superglobals).
2. For each: input sanitised? nonce? capability with object? output escaped?
3. Grep every `$wpdb->` and `echo`/`print`/`printf`/`?>...<?=` for unescaped or unprepared values.
4. Run PHPCS WordPress-Extra (rules `WordPress.Security.EscapeOutput`, `NonceVerification`, `ValidatedSanitizedInput`, `WordPress.DB.PreparedSQL`) and treat every ignore comment as a finding to justify.
