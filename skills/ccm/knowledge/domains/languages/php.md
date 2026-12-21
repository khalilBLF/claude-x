# PHP card (verified 2026-12-18)
> Read when: writing or reviewing PHP: `composer.json`, Laravel/Symfony, PHP 8.4-8.6 changes, queues, PHPStan, Arabic strings with mbstring/intl.

## Versions and toolchain
| Item | State (verified 2026-12) | Note |
|---|---|---|
| PHP | 8.6 (released 2026-11-19); 8.5 and 8.4 supported | shared hosts in Algeria often lag: check `php -v` on the real server before using 8.5/8.6 syntax |
| Laravel | 13 (framework 13.48.0, 2026-12-16), requires PHP ^8.3 | skeleton `laravel/laravel` 13.11 |
| Composer tools | PHPStan 2.4.0 · Larastan 3.16.0 · Pint 1.33.0 · PHP-CS-Fixer 3.95 · Pest 5.4.0 · PHPUnit 13.5 (needs PHP >= 8.4.1) | install as `require-dev`, run from `vendor/bin` |

Recent language changes:
- 8.6: partial function application (`$f = str_replace('a', 'b', ?);`), `clamp()`, `Io\Poll` polling API, sessions default to `use_strict_mode=1`, `cookie_httponly=1`, `cookie_samesite=Lax`. Deprecated: `return` in `finally`, values returned from constructors/destructors, `is_long`/`is_double`/`is_integer`/`doubleval`, `spl_object_hash`, mbstring regex (`mb_ereg*`, `mb_split`), 3rd arg of `define()`. `trim()` also strips form feed now.
- 8.5: pipe operator `|>`, `clone($obj, [...])` with property overrides, `#[\NoDiscard]`, `array_first()`/`array_last()`, URI extension (check exact API in the manual before use).
- 8.4: property hooks, asymmetric visibility (`public private(set)`), `new Foo()->bar()` without parentheses, lazy objects, `array_find()`.

## Idioms that matter
- `declare(strict_types=1);` in every file; typed properties, return types, `readonly` classes for value objects; enums (backed) for statuses (`new`, `confirmed`, `shipped`, `delivered`, `returned`).
- Exceptions with previous: `throw new OrderException('...', 0, $e);`.
- Money: integers (whole DZD) or `brick/money`; never float arithmetic.
- Strings with Arabic: always `mb_*` (`mb_strlen`, `mb_substr`, `mb_strtolower`); `strlen('سلام')` is 8 (bytes). Use `Normalizer::normalize($s, Normalizer::FORM_C)` (intl extension) before comparing.
- `intl` extension: `NumberFormatter('ar_DZ', NumberFormatter::CURRENCY)`, `IntlDateFormatter` with calendar `@calendar=islamic-umalqura`, `Collator('ar')` for sorting.
- PDO with prepared statements and `PDO::ERRMODE_EXCEPTION`; charset `utf8mb4` in the DSN for MySQL.

## Laravel 13 essentials
- Validation in FormRequests; mass assignment guarded with `$fillable`; authorize with Policies/Gates on every route that touches another user's data.
- `Model::preventLazyLoading(! app()->isProduction());` in `AppServiceProvider` to catch N+1 in dev/tests.
- `env()` only inside `config/*.php`; after `php artisan config:cache`, `env()` elsewhere returns null.
- Queues: jobs implement `ShouldQueue`, set `$tries`, `backoff()`, and are idempotent (COD order confirmation, Yalidine shipment creation). Run a worker (`php artisan queue:work`) under a supervisor; scheduler needs `php artisan schedule:run` every minute.
- Localization: `lang/ar/*.php` or JSON; `trans_choice` follows Arabic plural rules only if the line defines all needed forms (Laravel uses its own pluralizer ranges; test 0, 1, 2, 3, 11, 100).
- Deploy: `composer install --no-dev --optimize-autoloader`, `php artisan migrate --force`, `config:cache`, `route:cache`, `view:cache`; OPcache on.

## Top traps
| Symptom | Cause | Fix |
|---|---|---|
| `"abc" == 0` style surprises, wrong auth checks | loose comparison | `===` everywhere; `hash_equals` for secrets |
| Arabic text cut mid-letter, `?` boxes | byte functions on UTF-8 | `mb_*`; DB and connection `utf8mb4` |
| Session lost after payment gateway return | 8.6 default `SameSite=Lax` + cross-site POST | return via GET, keep state in the order record, not the session |
| Custom session handler deprecation notice | 8.6 requires `create_sid()` and `validateId()` | implement both |
| Config values null in production | `env()` called outside config after caching | move to config, read with `config()` |
| Arabic PDF shows disconnected reversed letters | dompdf lacks full shaping/bidi | headless Chromium (Browsershot/Gotenberg) or mPDF (GPL-2.0: check license fit); see `../arabic-rtl-i18n/print-pdf-mobile.md` |
| Jobs run twice, double shipments | at-least-once queues + non-idempotent handler | unique key per order; `ShouldBeUnique`; check-then-act in a transaction |
| Slow pages, many queries | N+1 | `with()` eager loading; preventLazyLoading |
| PHPUnit 13 refuses to install | needs PHP >= 8.4.1 | match test tool versions to the server PHP |

## Commands
| Purpose | Command |
|---|---|
| Validate/install | `composer validate --strict` · `composer install` |
| Security | `composer audit` |
| Format | `vendor/bin/pint --test` · `vendor/bin/php-cs-fixer fix --dry-run --diff` |
| Static analysis | `vendor/bin/phpstan analyse` (Larastan for Laravel; raise level gradually with a baseline) |
| Tests | `php artisan test` · `vendor/bin/pest` · `vendor/bin/phpunit` |
| Profile | Xdebug profiler or SPX; Laravel Telescope/Debugbar in dev only |

## Packaging
- `composer.json` `"require": {"php": "^8.3"}` must match the oldest production PHP; set `"config": {"platform": {"php": "8.3.x"}}` so the lockfile resolves for that version.
- Docker: official `php:*-fpm` + nginx, or FrankenPHP; enable `intl`, `mbstring`, `pdo_mysql`/`pdo_pgsql`, `opcache`.
- Never deploy `vendor/` built on a different PHP minor than production.

## Sources
- https://php.net/releases/8.6/ (8.6 features, deprecations, session defaults)
- https://wiki.php.net/todo/php86 (release plan)
- https://repo.packagist.org/p2/laravel/framework.json (Laravel 13.48.0, PHP ^8.3) and Packagist entries for PHPStan, Larastan, Pint, Pest, PHPUnit (read 2026-12-18)
- https://laravel.com/docs (framework docs; check the 13.x pages)
