# Java and Kotlin card (verified 2026-12-18)
> Read when: writing or reviewing Java or Kotlin: `build.gradle(.kts)`, `pom.xml`, JDK 25/27, virtual threads, Spring Boot, coroutines.

## Versions and toolchain
| Item | State (verified 2026-12) | Note |
|---|---|---|
| Java LTS | 25 (Sep 2025) | default target for new services |
| Java current | 27 (GA 2026-09-15, non-LTS); 28 due Mar 2027; next LTS 29 (Sep 2027) | use non-LTS only if you upgrade every 6 months |
| Kotlin | 2.5.0 (2026-12-02); 2.4.20 previous | K2 compiler; compiler needs JDK 17+ since 2.5 |
| Gradle | 9.9.4 | always run via `./gradlew` |
| Spotless Gradle plugin | 8.12.0 | formatting gate |

Java 27: G1 is the default GC in every configuration, compact object headers on by default, post-quantum hybrid key exchange in TLS 1.3, structured concurrency still preview (7th), Vector API still incubating.
Java 21-25 features to use (final): virtual threads, record patterns, pattern matching for `switch`, sequenced collections, unnamed variables `_`, stream gatherers, scoped values, flexible constructor bodies, module import declarations, compact source files/instance `main`. JDK 24 fixed virtual-thread pinning inside `synchronized`.
Kotlin 2.5: Kotlin/Wasm stable, name-based destructuring (`(val x, val y) = p`), unused-return-value checker on by default, Swift export beta for KMP. Intel macOS is no longer a Kotlin/Native host.

## Idioms that matter (Java)
- Records for value types and DTOs; sealed interfaces + `switch` patterns for closed hierarchies (compiler checks exhaustiveness).
- `Optional` only as a return type; never fields/parameters.
- Virtual threads for blocking I/O concurrency (`Executors.newVirtualThreadPerTaskExecutor()`; Spring Boot `spring.threads.virtual.enabled=true`); never pool virtual threads; limit concurrency with a `Semaphore`, not pool size.
- `try-with-resources` for every closeable; `java.time` (`Instant`, `ZonedDateTime` with `ZoneId.of("Africa/Algiers")`), never `Date`/`Calendar`.
- `BigDecimal` for money with explicit `RoundingMode`; compare with `compareTo`, not `equals` (scale matters).
- Immutable collections (`List.of`), unmodifiable views at API edges.

## Idioms that matter (Kotlin)
- Null safety is the point: no `!!` outside tests; `requireNotNull(x) { "why" }` at boundaries.
- Coroutines: structured scopes (`coroutineScope`, `supervisorScope`, framework scopes like `viewModelScope`); never `GlobalScope`; never `runBlocking` inside request handlers or on the main thread.
- `withContext(Dispatchers.IO)` for blocking calls; Flow for streams, `stateIn`/`shareIn` with a scope.
- Catching `CancellationException` must rethrow it; `runCatching` swallows it, so avoid `runCatching` around suspend calls.
- `kotlinx.serialization` or Jackson Kotlin module; data classes for DTOs, not for JPA entities.
- JPA with Kotlin needs the `kotlin-jpa` (no-arg) and `all-open` (Spring) compiler plugins.

## Spring Boot / server notes
- Check the Boot version in the build file before using APIs; Boot 4 moved to Spring Framework 7 and Jakarta EE 11 era APIs (check the exact Boot version the repo uses and its migration guide).
- Transactions: `@Transactional` works only on public methods called through the proxy (self-invocation bypasses it); never call remote services inside a DB transaction.
- N+1: fetch joins/entity graphs; log SQL in tests (`spring.jpa.show-sql` or datasource-proxy) and assert query counts.
- Config via `@ConfigurationProperties` records with validation; fail fast at startup.

## Android notes
- AGP 9 brings built-in Kotlin support (Flutter 3.47 templates moved to it); verify AGP/Gradle/Kotlin compatibility tables before bumping any one of them.
- RTL: `android:supportsRtl="true"`, `start`/`end` attributes, auto-mirrored icons (`Icons.AutoMirrored` in Compose). Full list: `../arabic-rtl-i18n/print-pdf-mobile.md`.

## Top traps
| Symptom | Cause | Fix |
|---|---|---|
| `LazyInitializationException` | lazy relation accessed after the transaction | fetch what the view needs inside the transaction (DTO projection) |
| Virtual threads give no speedup | CPU-bound work or a small DB pool | they help blocking I/O only; size the DB pool for the DB |
| Throughput collapses with virtual threads on JDK 21 | pinning in `synchronized` around I/O | JDK 24+, or `ReentrantLock` |
| `BigDecimal("1.0").equals(new BigDecimal("1.00"))` is false | scale is part of equals | `compareTo == 0`; normalize scale |
| Kotlin coroutine silently stops | exception swallowed by `runCatching` or a `launch` without handler | `CoroutineExceptionHandler`; rethrow `CancellationException` |
| Build works locally, fails in CI | different JDK; no toolchain block | Gradle `java { toolchain { languageVersion = JavaLanguageVersion.of(25) } }` |
| Arabic sorted wrong | `String.compareTo` | `java.text.Collator.getInstance(Locale.forLanguageTag("ar"))` or ICU4J |
| `Locale`-dependent bugs (`"TITLE".toLowerCase()` in Turkish) | default locale | `toLowerCase(Locale.ROOT)` in logic |

## Commands
| Purpose | Command |
|---|---|
| Build + tests | `./gradlew build` · `./mvnw verify` |
| Tests only | `./gradlew test` · `./mvnw test` |
| Format check | `./gradlew spotlessCheck` · `ktlint` / `ktfmt` per repo |
| Static analysis | `./gradlew detekt` (Kotlin); Error Prone / SpotBugs if configured |
| Dependency updates/vulns | `./gradlew dependencies`; OWASP dependency-check if configured |
| Profile | `java -XX:StartFlightRecording=duration=60s,filename=app.jfr -jar app.jar`; open in JDK Mission Control |

## Packaging
- Fat jar or layered jar for containers; Spring Boot `bootBuildImage` or a JRE 25 base image; set `-XX:MaxRAMPercentage` instead of `-Xmx` in containers.
- Native image (GraalVM) only when startup/memory matter and every library is tested under it.
- Version catalog `gradle/libs.versions.toml` for every dependency version.

## Sources
- https://oracle.com/java/technologies/java-se-support-roadmap.html (LTS cadence, 25 and 29 LTS)
- https://phoronix.com/news/OpenJDK-27-Java-27 and https://blogs.oracle.com/java/post/the-arrival-of-java-27 (Java 27 GA 2026-09-15, features)
- https://kotlinlang.org/docs/whatsnew25.html (Kotlin 2.5.0)
- https://services.gradle.org/versions/current (Gradle 9.9.4); Gradle plugin portal (Spotless 8.12.0)
