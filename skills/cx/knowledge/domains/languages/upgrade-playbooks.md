# Language and runtime upgrades: order, codemods, silent behaviour changes

> Read when: bumping a language, runtime, compiler, SDK or framework major (Node, TypeScript, Python, Go, JDK/Kotlin, .NET, PHP/Laravel, Ruby/Rails, Swift, Dart, Elixir); "upgrade the project"; CI image or Docker base changes; deprecation warnings piling up.

An upgrade is its own change with its own proof (MODULE Rule 1). The expensive failures are not compile errors but
behaviour that changes silently: encoding defaults, loop semantics, cookie defaults, removed serializers.

## Universal order (each step its own commit)
1. Baseline on the current version: record the exact gate results (types, lint, tests, build) and fix or note pre-existing failures. Without a green baseline every later failure is ambiguous.
2. Read the official release notes of every major you cross, not only the target: "Removed", "Breaking", "Behaviour changes", "Deprecated". An LTS-to-LTS jump inherits every intermediate break.
3. On the OLD version, turn deprecation warnings into errors and fix them (TS 6 without `ignoreDeprecations`, Python `-W error::DeprecationWarning` in tests, Rails `config.active_support.deprecation = :raise` in test, .NET `TreatWarningsAsErrors`). Most next-major removals are today's deprecations.
4. Move every pin together: version file (`.nvmrc`, `.python-version`, `global.json`, `.tool-versions`/`mise.toml`), manifest (`engines`, `requires-python`, `go` + `toolchain`, Gradle toolchain, composer `php`, `Gemfile ruby`, pubspec `sdk:`), CI setup steps, Dockerfile `FROM`, deployment runtime setting (Render/Vercel/Heroku runtime), devcontainer. One stale pin = "works locally, fails in prod".
5. Run the codemod in preview mode, review, apply in a commit with no hand edits mixed in (reviewers can trust a pure tool diff).
6. Fix the remainder by hand; then dependencies whose ranges exclude the new version (peer deps, native extensions, framework constraints).
7. Verify: the repo gate, a production-mode build, and the smoke flows of the app. Keep the rollback path (previous image tag, previous lockfile) until it has run in production.
Never jump two majors of a framework at once unless its guide says so; never combine a runtime bump with a framework bump in one commit.

## Codemods and checkers (preview first)
| Ecosystem | Preview | Apply / notes |
|---|---|---|
| TypeScript | migrate on TS 6 first (no `ignoreDeprecations`), then 7 | full order in `typescript-javascript.md` |
| Python | `ruff check --select UP --target-version py315 --diff` | same with `--fix`; ruff's `UP` rules replace pyupgrade; set `requires-python` first so `target-version` is inferred |
| Go | `go fix -diff ./...` | `go fix ./...` (Go 1.26+ runs the vet-style modernizers; fixes apply only where the `go` line or a build tag allows the newer feature); list analyzers with `go tool fix help` |
| Java | OpenRewrite `org.openrewrite.java.migrate.UpgradeToJava25` via `mvn rewrite:dryRun` / Gradle `rewriteDryRun` | then `rewrite:run` / `rewriteRun`; `jdeps --jdk-internals` lists use of removed internal APIs. Recipe module is source-available (Moderne license): check before adding to a build |
| Kotlin | bump Gradle plugin, then compiler warnings | Kotlin 2.5 compiler needs JDK 17+ for Gradle |
| .NET | .NET Upgrade Assistant is officially deprecated; Microsoft points to the GitHub Copilot modernization agent (Visual Studio) | manual path: `TargetFramework`, `global.json` (`rollForward`), `dotnet list package --outdated`, analyzers as errors |
| PHP | `vendor/bin/rector --dry-run` with `->withPhpSets()` | Rector reads the target from `composer.json` `require.php`; `composer why-not php 8.6` shows blockers |
| Rails | `bin/rails app:update` (review each overwrite) | it generates `config/initializers/new_framework_defaults_X_Y.rb`: flip defaults one by one with tests, then set `config.load_defaults X.Y` and delete the file |
| Swift | enable strict concurrency checking per target in Swift 5 mode first | then Swift 6 language mode target by target |
| Dart/Flutter | `dart fix --dry-run` | `dart fix --apply`; raising the `sdk:` lower bound changes the language version and enables new lints |
| Elixir | `mix compile --warnings-as-errors` on the new version | new type-inference warnings in 1.20 are real bugs, fix them rather than silence |

## Changes that compile fine and still break (check these explicitly)
| Change | Effect | Guard |
|---|---|---|
| Python 3.15 UTF-8 default text encoding (PEP 686) | legacy Windows-1256/locale files read as mojibake or raise | pass `encoding=` on every `open()` of legacy data; test with a real legacy file |
| Go `go` line raised to 1.22+ | loop variables become per-iteration: closures and goroutines that relied on sharing now see different values | the change is keyed to the module's `go` line, not the toolchain: review loops with closures when you bump it |
| Go 1.25 on Linux | `GOMAXPROCS` defaults to the container CPU limit | load-test in the real container limits |
| Go 1.27 `encoding/json` backed by v2 | edge cases of decoding may differ | run JSON golden tests on real payloads |
| JDK 18+ default charset UTF-8 (JEP 400) | `new String(bytes)`, `FileReader` without charset change meaning on Windows | always pass a `Charset` |
| .NET 9 removed `BinaryFormatter` | runtime exception on old caches/files, not a compile error in every case | migrate stored data before the upgrade |
| PHP 8.6 session cookie `SameSite=Lax` default | logins lost after cross-site POST returns (payment gateways) | test the payment return flow (see MODULE failure catalog) |
| Node major | native addons need a rebuild for the new ABI; `@types/node` major should match the runtime | `npm rebuild`; CI on the target major only |
| TS 7 defaults (`strict`, `module: esnext`, `types: []`) | ambient types from `@types/*` stop being included automatically | list needed packages in `types` |

## Dependency gates
- Check every direct dependency's supported range before starting: framework minimums (Laravel 13 needs PHP ^8.3), native-extension packages (Python wheels, Node addons, Ruby gems with C code) often lag a new runtime by weeks. No wheel for the new Python = source build in CI = missing compiler = red build.
- Upgrade the lockfile with the package manager's own command, never by editing it; review the lockfile diff for unexpected majors.
- Peer-dependency conflicts (typescript-eslint vs TS major, React vs a UI kit) mean "wait or alias", not `--force`/`--legacy-peer-deps`.
- Monorepo: one toolchain version for all packages, bumped in one PR; framework majors per app if they deploy independently.

## Verify
| Claim | Proof |
|---|---|
| Builds on the new version | CI matrix on the new version only (old one removed) and the Docker image actually built |
| Behaviour unchanged | full test suite + golden/snapshot tests for serialization, encodings, money and dates |
| Production parity | production build started locally (`kit/smoke.mjs`, `kit/flow.mjs`) on the new runtime |
| Nothing still pins the old version | `grep -rn "<old-version>"` across CI, Docker, manifests, docs, deploy config |
| Deprecations clean | test run with deprecations as errors on the new version |

## Symptom -> first three checks
| Symptom | Check first |
|---|---|
| Works locally, fails in CI/prod after upgrade | stale pin in CI setup, Dockerfile, or host runtime setting; different lockfile resolution; native module not rebuilt |
| Tests pass, users see garbled Arabic/French text | encoding default changed (Python 3.15, JDK 18); file read without explicit encoding |
| Random test failures only after Go bump | loop-var semantics with goroutines; GOMAXPROCS change exposing a race (`go test -race`) |
| Thousands of type errors after TS bump | skipped the TS 6 deprecation step; `types: []` default; `moduleResolution` removed |
| Install fails for one package | no build/wheel for the new runtime yet; peer range; pin back that runtime and wait or replace the package |
| Rails app behaves differently but no errors | a new framework default flipped by `load_defaults`; revert to the initializer and flip one at a time |

## Sources
- Go blog, "go fix" modernizers (Go 1.26): https://go.dev/blog/gofix
- Go 1.25 release notes (GOMAXPROCS, vet): https://tip.golang.org/doc/go1.25
- OpenRewrite, Migrate to Java 25: https://docs.openrewrite.org/running-recipes/popular-recipe-guides/migrate-to-java-25
- .NET Upgrade Assistant overview (deprecation notice): https://learn.microsoft.com/en-us/dotnet/core/porting/upgrade-assistant-overview
- Rector, PHP version features: https://getrector.com/documentation/php-version-features
