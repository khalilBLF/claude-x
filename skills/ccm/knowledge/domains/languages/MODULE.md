# Programming languages (cross-language rules + router)

> Load when: writing, reviewing or upgrading code in TypeScript/JavaScript, Python, Go, Java/Kotlin, C#/.NET, PHP, Ruby, Swift, Dart or Elixir; picking a toolchain; files `package.json`, `tsconfig.json`, `pyproject.toml`, `go.mod`, `build.gradle(.kts)`, `pom.xml`, `*.csproj`, `global.json`, `composer.json`, `Gemfile`, `Package.swift`, `pubspec.yaml`, `mix.exs`. Skip when: Rust, C or C++ (`../systems-programming/MODULE.md`); the question is system shape, not code (`../architecture/MODULE.md`). Pairs with: `../testing/MODULE.md`, `../security/MODULE.md`, `../performance/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Pins: `.nvmrc`/`engines`, `requires-python`, `go.mod` `go`/`toolchain`, `global.json`, Gradle `toolchain {}`, composer `"php"`, `.ruby-version`, `swift-tools-version`, pubspec `sdk:`, `.tool-versions`/`mise.toml`. The pin is the contract.
2. `kit/stack.mjs` prints installed versions; installed beats memory.
3. The lockfile present decides the package manager: `pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `bun.lock`, `uv.lock`, `poetry.lock`, `go.sum`, `packages.lock.json`, `composer.lock`, `Gemfile.lock`, `Package.resolved`, `pubspec.lock`, `mix.lock`. Never introduce a second one.
4. CI workflow files: the exact lint, type-check and test commands CI runs are the bar.
5. Lint/format config (`eslint.config.*`, `biome.json`, `[tool.ruff]`, `.golangci.yml`, `phpstan.neon`, `.rubocop.yml`, `analysis_options.yaml`, `.credo.exs`).
6. Strictness actually enforced: `tsconfig` `strict`, mypy/pyright mode, `<Nullable>`, `TreatWarningsAsErrors`, PHPStan level, `--warnings-as-errors`.

## Defaults
Versions verified 2026-12 on official pages/registries; the repo's pin wins.

| Language | Current (verified 2026-12) | Toolchain | Format | Lint / types | Test |
|---|---|---|---|---|---|
| TS/JS | TypeScript 7.1 (7.1.2); Node 26 LTS (24, 22 also LTS; 20 EOL) | pnpm or npm per lockfile; Bun 1.4 / Deno 2.9 only if the repo uses them | Prettier 3.10 or Biome 2.6 | `tsc --noEmit`; ESLint 10 + typescript-eslint 8.76 | Vitest 5 or `node --test` |
| Python | 3.15 (3.15.3); 3.14 fine; 3.10 EOL 2026-10 | uv 0.14 | `ruff format` (0.17) | `ruff check`; mypy 2.5, pyright, or ty 1.5 | pytest 9.2 |
| Go | 1.27 (1.27.5; 1.28 is RC) | modules + `toolchain` line | `gofmt`/`goimports` | `go vet`; golangci-lint (check installed) | `go test -race` |
| Java | 25 LTS; 27 current; next LTS 29 (Sep 2027) | Gradle 9.9 wrapper or Maven wrapper | Spotless (check plugin config) | compiler `-Werror`, Error Prone (check) | JUnit Jupiter (check version) |
| Kotlin | 2.5.0 | Gradle KTS + version catalog | ktlint or ktfmt (check) | detekt (check) | kotlin.test / JUnit |
| C# | .NET 10 LTS (10.0.16); .NET 11 STS with C# 15 | SDK pinned in `global.json` | `dotnet format` or CSharpier 1.4 | analyzers + `<Nullable>enable` | xUnit v3 / NUnit / MSTest |
| PHP | 8.6 (released 2026-11-19); Laravel 13 needs PHP ^8.3 | Composer | Pint 1.33 or PHP-CS-Fixer 3.95 | PHPStan 2.4 / Larastan 3.16 | Pest 5.4 / PHPUnit 13.5 |
| Ruby | 4.0 (4.0.10); Rails 8.1 | Bundler | RuboCop 1.93 or Standard 1.57 | RBS/Sorbet optional | Minitest / RSpec 3.13 |
| Swift | 6.4 (6.4.4) | SwiftPM / Xcode | `swift format` | Swift 6 language mode | Swift Testing / XCTest |
| Dart | 3.14 (Flutter bundles its Dart: `flutter --version`) | pub | `dart format` | `dart analyze` + flutter_lints 6 | `dart test` / `flutter test` |
| Elixir | 1.20 on Erlang/OTP 29 (29.2) | mix + hex | `mix format` (Styler 1.12 optional) | compiler type warnings, Credo 1.7, Dialyxir 1.4 | ExUnit |

Greenfield (POS, e-commerce, education): TypeScript end to end or FastAPI; Flutter or React Native mobile.

## Rules
1. Honor the pinned runtime and toolchain. Never bump a language, compiler, formatter or framework as incidental cleanup; an upgrade is its own change with its own verification.
2. Parse, don't trust: every boundary (HTTP body, env vars, files, queue messages, JSON columns, LLM output) goes through a runtime schema into a typed value. Static types never validate JSON.
3. Escape hatches need a reason comment on the same line: `any`, `as X`, `!`, `@ts-expect-error`, mypy ignore comments (always with an error code), `!!`, `null!`, `@phpstan-ignore`, `T.unsafe`. Bare suppressions fail review.
4. One error style per language, applied consistently (table in Patterns). Never swallow; log once at the boundary with an error id; chain the cause when translating.
5. Money is integer minor units or a decimal type, never binary float. DZD prices are whole dinars stored as integers (`../../dz.md`).
6. Store instants in UTC; convert at the edge with an IANA zone (`Africa/Algiers`); measure elapsed time with the monotonic clock.
7. Text is UTF-8 with explicit encoding on every read/write; NFC-normalize before using text as a key; count and truncate user-visible text by grapheme. Arabic specifics: `../arabic-rtl-i18n/MODULE.md`.
8. Never run locale-sensitive APIs implicitly in logic: upper/lower-casing, number parsing, sorting and date formatting take an explicit locale or the invariant one (fr-DZ uses a decimal comma, ar-DZ inserts bidi marks).
9. Every spawned task, goroutine, coroutine or process has an owner, a cancellation path and an error path. Pass the platform's cancellation object down every I/O call.
10. Every outbound call has a timeout. Library defaults are often infinite (Python `requests`, Go `http.DefaultClient`, many DB drivers).
11. Add a dependency only with its lockfile change in the same diff, after checking license, last release, maintainers and install scripts. Prefer the standard library when it is enough.
12. Run the formatter; in an unformatted repo format only touched files (a whole-repo reformat buries the real diff).
13. "Done" means the repo's own type-check, lint and tests pass on the changed scope with the pinned tool versions.

Expert moves:
- Read the exact pinned version's changelog before version-specific code; old-major habits cause most wrong code.
- Validate once at the boundary into typed values; no `any`/`dynamic`/`Object` in the core.
- Test ports and money/date code with negatives, ids above 2^53, emoji/Arabic, 31 December, the DST day, "" (`silent-semantics-traps.md`).
- Every async call: who awaits, cancels, gets the error.
- Upgrades are their own PR: codemod, full suite on the new version in CI (`upgrade-playbooks.md`).

## Patterns
Error style per language (translate at boundaries, keep the cause):

| Language | Style | Chain the cause |
|---|---|---|
| TS/JS | exceptions; typed result unions for expected failures | `new Error(msg, { cause: e })` |
| Python | exceptions | `raise AppError(msg) from e` |
| Go | `error` values | `fmt.Errorf("load %s: %w", id, err)`; `errors.Is/As` |
| Java/Kotlin | exceptions (Kotlin: no checked) | constructor `(msg, cause)`; Kotlin `runCatching` only at edges |
| C# | exceptions | `throw new AppException(msg, e)`; rethrow with `throw;` |
| PHP | exceptions | `new AppException($msg, 0, $e)` |
| Ruby | exceptions | `raise AppError, msg` inside `rescue` sets `cause` |
| Swift | `throws` (typed throws available) | wrap in a domain error enum |
| Elixir | `{:ok, v}` / `{:error, reason}` + let it crash | `with` chains; supervisors restart |

Timeouts and cancellation:

| Language | Shape |
|---|---|
| JS | `fetch(url, { signal: AbortSignal.timeout(5000) })` |
| Python | `async with asyncio.timeout(5): ...`; `httpx.Client(timeout=5)` |
| Go | `ctx, cancel := context.WithTimeout(ctx, 5*time.Second); defer cancel()` |
| C# | `using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));` pass `cts.Token` |
| Kotlin | `withTimeout(5.seconds) { ... }` inside a scope, never `GlobalScope` |
| Elixir | `Task.await(task, 5_000)` or `Task.yield/2` + `Task.shutdown/1` |

Recent changes that break muscle memory:
- TS 7.0 (Go-native compiler): `baseUrl`, `moduleResolution: node/node10/classic`, `target: es5`, AMD/UMD/System output and `esModuleInterop: false` are hard errors; `strict`, `module: esnext`, `types: []` are defaults. typescript-eslint 8.76 peers `typescript <6.1`: keep TS 6 via `@typescript/typescript6` (6.0.2) for typed linting. 7.1 adds the tool API (`typescript/sync`, `typescript/async`) and stricter distributive type-parameter checks plus regenerated DOM `lib.d.ts`: expect new errors on 7.0 -> 7.1.
- Node: `require()` of sync ESM works; ESM with top-level await throws `ERR_REQUIRE_ASYNC_MODULE`. `.ts` runs via type stripping, erasable syntax only (no `enum`, `namespace`, parameter properties).
- Node from 27: one major per year (April), LTS in October; 27 is Alpha, not for production.
- Python 3.15: UTF-8 is the default text encoding (PEP 686); explicit lazy imports (PEP 810); `frozendict`. 3.14 made annotation evaluation deferred.
- Go 1.27: `encoding/json` is backed by `encoding/json/v2`; new `uuid` package; methods may have type parameters; vet flags `%w` on a pointer-to-error-type value.
- .NET 11: runtime-native async; C# 15 union types. .NET 9 removed `BinaryFormatter`.
- PHP 8.6: partial function application with `?`; sessions default to strict mode, HttpOnly and `SameSite=Lax`.
- Kotlin 2.5: compiler needs JDK 17+. Java 27: G1 default everywhere.
- Elixir 1.20: type inference reports provable bugs without annotations; treat new warnings as bugs.

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| `TS5xxx` errors on `baseUrl`/`moduleResolution` | TS 7 with legacy config | migrate on TS 6 first (no `ignoreDeprecations`), then 7; make `paths` relative |
| typescript-eslint or Vue/Svelte checking breaks on TS 7.0 | no programmatic API in 7.0 | alias TS 6 (`@typescript/typescript6`, `tsc6`) for tools; 7.1 adds the new API |
| `ERR_REQUIRE_ESM` / `ERR_REQUIRE_ASYNC_MODULE` | CJS requiring ESM (with TLA) | convert caller to ESM or use `await import()` |
| `ModuleNotFoundError` though "installed" | wrong venv | `uv run <cmd>`; check `sys.executable` |
| Mojibake reading legacy files after Python 3.15 | UTF-8 default replaced the old locale default | pass `encoding="cp1256"` (or the real one) explicitly |
| Go `fatal error: concurrent map writes` | shared map, no lock | mutex, `sync.Map`, or one owner goroutine |
| .NET request hangs under load | `.Result`/`.Wait()` deadlock or `HttpClient` per request | async all the way; `IHttpClientFactory` |
| Kotlin 2.5 build fails | Gradle on JDK < 17 | toolchain/JDK 17+ |
| Login lost after payment redirect (PHP 8.6) | session cookie now `SameSite=Lax`, gateway returns via cross-site POST | return via GET, or `None; Secure` for that cookie after review |
| Totals off by 1 DZD | float math, rounding per line vs per order | integers; one tested rounding point |
| Passes locally, fails in CI | default locale/TZ differs | explicit locale and `TZ` in tests |
| Formatter fights in CI | local formatter version differs | run it via the lockfile (`pnpm exec`, `uv run`) |
| `npm install`/`uv sync` fails in sandbox | registry blocked | NOT_RUN(unavailable); no mirrors |

## Security
- Injection: parameterized queries only; processes via argument arrays (`execFile`, `subprocess.run([...])`, `exec.Command`, `ProcessBuilder(list)`), never shell strings.
- Unsafe deserialization: no `pickle`, Java `ObjectInputStream`, PHP `unserialize`, Ruby `Marshal`, unsafe YAML (`yaml.safe_load`, `YAML.safe_load`) on untrusted input.
- JS prototype pollution: reject `__proto__`/`constructor` keys when merging user objects; use `Object.create(null)` or `Map`.
- Elixir: never `String.to_atom/1` on user input (atom table is never GC'd); use `to_existing_atom`.
- Supply chain: install from the lockfile (`npm ci`, `pnpm install --frozen-lockfile`, `uv sync --locked`); audit (`npm audit`, `pip-audit`, `govulncheck`, `composer audit`); allow-list build scripts.
- ReDoS: bound input length; no nested quantifiers on user input. General controls: `../security/MODULE.md`, `../supply-chain-security/MODULE.md`.

## Performance
Profile first (`--cpu-prof`, `py-spy`, `pprof`, JFR, `dotnet-trace`, SPX, `stackprof`, Instruments, `:observer`). Levers in order: algorithm/data shape, I/O count (N+1), blocking the event loop or scheduler, allocation churn, runtime flags last. HTTP load: `kit/load.mjs`; more: `../performance/MODULE.md`.

## Verify
| Step | Command (adapt to repo) | Verdict |
|---|---|---|
| Gate | `kit/gate.mjs` (detects stack, runs lint/types/tests) | PASS / FAIL |
| Types | `tsc --noEmit` · `mypy`/`pyright`/`ty check` · `go vet ./...` · `dotnet build -warnaserror` · `vendor/bin/phpstan analyse` · `mix compile --warnings-as-errors` · `dart analyze` | PASS / FAIL |
| Format | `prettier --check .` · `ruff format --check` · `gofmt -l .` (empty) · `dotnet format --verify-no-changes` · `vendor/bin/pint --test` · `mix format --check-formatted` · `dart format --set-exit-if-changed .` | PASS / FAIL |
| Tests | repo test command | PASS / FAIL; NOT_RUN(empty) if no tests exist |
| Toolchain or registry absent | - | NOT_RUN(unavailable); `swift test` for pure SwiftPM; never fake a PASS |

Static checks on changed files: `kit/preflight.mjs`.

## Review checklist
- [ ] Toolchain versions unchanged (or the bump is intentional and verified); lockfile updated with any dependency; one package manager.
- [ ] External input parsed through a runtime schema; no unexplained `any`/`!`/`!!`/ignore directives.
- [ ] Errors chained with cause, never swallowed, logged once.
- [ ] Every outbound call has a timeout and cancellation; spawned work has owner, cancel and error path.
- [ ] Money as integers/decimal; times stored UTC; explicit locale/encoding for casing, parsing, sorting, reading.
- [ ] Formatter/linter clean on touched files, no unrelated reformat; tests cover the new branch and its failure path.

## Go deeper
- `typescript-javascript.md`: tsconfig/TS 7 migration, Node/Bun/Deno, ESM/CJS, bundling, publishing.
- `python.md`: uv, packaging, typing tools, asyncio, free-threading. FastAPI specifics: `../../stacks/python.md`.
- `go.md`: modules, context, goroutines, 1.27 changes, static builds.
- `java-kotlin.md`: JDK 25/27, virtual threads, Spring, Gradle, Kotlin 2.5 coroutines.
- `csharp-dotnet.md`: .NET 10/11, async, DI lifetimes, EF Core, AOT.
- `php.md`: PHP 8.4-8.6, Laravel 13, Composer, queues, Arabic strings in PHP.
- `ruby.md`: Ruby 4.0, Rails 8.1, Bundler, i18n.
- `swift.md`: Swift 6.4 concurrency, SwiftPM, testing, Linux limits.
- `dart.md`: Dart 3.14, Flutter app structure, analyzer, l10n.
- `elixir.md`: Elixir 1.20 types, OTP, Phoenix, Ecto.
- `upgrade-playbooks.md`: open for any language/runtime/framework major bump: order, codemods, silent changes.
- `silent-semantics-traps.md`: open when porting/reviewing equality, rounding/division, ids > 2^53, string length/case, loop closures, nil interfaces, `YYYY`, lost async errors, JSON round trips.
- Rust and C/C++: `../systems-programming/MODULE.md`.

## Sources
- TypeScript 7.0 (2026-07-08): https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/
- TypeScript 7.1 RC (2026-12-04): https://devblogs.microsoft.com/typescript/announcing-typescript-7-1-rc/
- Node.js releases/schedule: https://nodejs.org/about/releases/ and https://nodejs.org/en/blog/announcements/evolving-the-nodejs-release-schedule
- Python downloads (3.15.3, 3.10 EOL): https://www.python.org/downloads/
- Go 1.27 release notes: https://go.dev/doc/go1.27
- Java roadmap: https://oracle.com/java/technologies/java-se-support-roadmap.html
- Kotlin 2.5: https://kotlinlang.org/docs/whatsnew25.html
- .NET support policy: https://dotnet.microsoft.com/platform/support/policy/dotnet-core
- PHP 8.6 release: https://php.net/releases/8.6/
- Ruby news: https://ruby-lang.org/en/news
- Swift: https://www.swift.org/blog/ ; Elixir 1.20: https://elixir-lang.org/blog/2026/06/03/elixir-v1-20-0-released
- Tool versions: official registries (npm, PyPI, Packagist, RubyGems, Hex, pub.dev, NuGet), e.g. https://registry.npmjs.org/
