# Ruby card (verified 2026-12-18)
> Read when: writing or reviewing Ruby or Rails: `Gemfile`, Ruby 4.0, Rails 8.1, Bundler, RuboCop, i18n.

## Versions and toolchain
| Item | State (verified 2026-12) | Note |
|---|---|---|
| Ruby | 4.0 (4.0.0 on 2025-12-25; 4.0.10 on 2026-11-18) | 3.4.x and 3.3.x still get security releases |
| Next | 4.1.0-preview2 (2026-12-08); final expected on the usual Dec 25 cadence | do not ship previews |
| Rails | 8.1.4.1 (2026-11-04) | |
| Tools | RuboCop 1.93.0 · Standard 1.57.0 · rspec-core 3.13.7 · rails-i18n 8.1.2 | via Bundler only |

Ruby 4.0: ZJIT (new method-based JIT) alongside YJIT, experimental `Ruby::Box` isolation, large Ractor improvements; mostly internal restructuring, few syntax changes. Check gem compatibility (native extensions) before bumping.
Rails 8.x defaults: Solid Queue, Solid Cache, Solid Cable (database-backed, no Redis needed), Propshaft, Kamal 2 deploys, built-in authentication generator, Brakeman and rubocop-rails-omakase in new apps.

## Idioms that matter
- Service objects / plain Ruby classes for workflows; keep models for persistence and validations; avoid callback chains that call external services (`after_commit` + job instead).
- `frozen_string_literal: true` magic comment where the repo uses it; do not mutate literals.
- Keyword arguments for options; `Data.define` for small immutable values.
- Exceptions: custom error classes under one base (`App::Error`); `rescue` specific classes, never bare `rescue => e` that hides `NoMethodError` in business code.
- Time: `Time.zone.now`, `config.time_zone = "Africa/Algiers"`, DB stores UTC.
- Money: `BigDecimal` or integer columns; `money-rails` if multi-currency.
- Arabic text: `String#unicode_normalize(:nfc)`; `rails-i18n` supplies Arabic pluralization (zero/one/two/few/many/other) and date names; define every plural key you use.

## Rails essentials
- Strong parameters (`params.expect(...)` in Rails 8, or `require/permit`) on every write.
- N+1: `includes`/`preload`; `strict_loading` on models or associations in dev/test.
- Jobs (Solid Queue/Sidekiq) are at-least-once: make `perform` idempotent (unique key per order/shipment).
- `rails credentials:edit` for secrets; never commit `master.key`.
- RTL views: set `dir` and `lang` on `html` from `I18n.locale`; logical CSS properties (`../arabic-rtl-i18n/MODULE.md`).

## Top traps
| Symptom | Cause | Fix |
|---|---|---|
| `NoMethodError` on nil far from the cause | nil flowing through | validate at the boundary; `&.` only where nil is expected |
| Slow index pages | N+1 queries | `includes`; bullet gem or `strict_loading` |
| Duplicated side effects | callbacks + retries | move side effects to idempotent jobs after commit |
| `FrozenError` | mutating a frozen literal | `+""` or `dup` |
| Native gem fails to build after Ruby bump | extension not yet compatible with 4.0 | check gem changelog; pin Ruby until supported |
| Wrong times in reports | `Time.now` (server zone) vs `Time.zone.now` | use zone-aware APIs; set `TZ` in tests |
| Arabic plural shows `translation missing` | only `one`/`other` keys defined | add `zero`, `two`, `few`, `many` keys |
| Unsafe YAML load | `YAML.unsafe_load` on input | `YAML.safe_load` (default `load` is safe in Psych 4) |

## Commands
| Purpose | Command |
|---|---|
| Install | `bundle install` (CI: `bundle config set frozen true`) |
| Lint/format | `bundle exec rubocop` (`-a` for safe autocorrect) · `bundle exec standardrb` |
| Tests | `bin/rails test` · `bundle exec rspec` |
| Security | `bin/brakeman` · `bundle exec bundler-audit check --update` (check installed) |
| Types (optional) | `bundle exec srb tc` (Sorbet) or `steep check` (RBS) |
| Profile | `stackprof`; `rack-mini-profiler` in dev |

## Packaging
- Gems: `gemspec` with `required_ruby_version`; `gem build` + `gem push` from CI.
- Apps: Kamal 2 or Docker with the Rails-generated Dockerfile; `RAILS_ENV=production`, `bin/rails assets:precompile`, run migrations as a release step.

## Sources
- https://www.ruby-lang.org/en/news/2025/12/25/ruby-4-0-0-released/
- https://ruby-lang.org/en/news (4.0.10, 4.1.0-preview2)
- https://rubygems.org/api/v1/gems/rails.json and RubyGems API for rubocop, standard, rspec-core, rails-i18n (read 2026-12-18)
- https://guides.rubyonrails.org/ (check the 8.1 guides)
