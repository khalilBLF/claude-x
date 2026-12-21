# C# and .NET card (verified 2026-12-18)
> Read when: writing, reviewing or upgrading C#/.NET code: `*.csproj`, `global.json`, ASP.NET Core, EF Core, async/await, DI lifetimes, Native AOT.

## Versions and toolchain
| Item | State (verified 2026-12) | Note |
|---|---|---|
| .NET 10 | LTS, 10.0.16, released 2025-11-11, support ends 2028-11-14 | default for new production apps (C# 14) |
| .NET 11 | STS, 11.0.1, released 2026-11-10, support ends 2028-11-14 | C# 15; STS is now 24 months |
| .NET 8 and 9 | out of support since 2026-11-10 | upgrade plan required |
| CSharpier | 1.4.3 | opinionated formatter; else `dotnet format` |

Policy: even releases LTS (3 years), odd releases STS (2 years). Pin the SDK with `global.json` (`"rollForward": "latestFeature"`).
C# 15 / .NET 11: union types, closed hierarchies, extension indexers, labeled `break`/`continue`, collection expression arguments; runtime-native async (no preview opt-in for `net11.0`); file-based apps can span files with `#:include`; `dotnet run -e KEY=VALUE`; xUnit v3 templates; NativeAOT CLI and MSBuild server on by default.
C# 14 / .NET 10: extension members (`extension(T x) { ... }` blocks), `field` keyword in properties, null-conditional assignment (`a?.B = c`), file-based apps (`dotnet run app.cs`).

## Idioms that matter
- `<Nullable>enable</Nullable>` + `<TreatWarningsAsErrors>true</TreatWarningsAsErrors>` in `Directory.Build.props`; central versions in `Directory.Packages.props`.
- Async all the way: `Task`/`ValueTask`, `CancellationToken` as last parameter and passed to every I/O call; `ConfigureAwait(false)` in libraries only.
- `IHttpClientFactory` or a typed client; resilience via `Microsoft.Extensions.Http.Resilience` (`AddStandardResilienceHandler`) instead of hand-rolled retry loops.
- Options pattern with validation: `services.AddOptions<T>().BindConfiguration("X").ValidateDataAnnotations().ValidateOnStart()`.
- Records for DTOs; `required` members; primary constructors for DI-only classes.
- `TimeProvider` (abstraction for time) instead of `DateTime.Now`; `DateTimeOffset` for instants.
- `decimal` for money; `System.Text.Json` source generators for AOT/trimming.
- Minimal APIs with typed results (`Results<Ok<T>, NotFound>`) and endpoint filters for validation.

## Top traps
| Symptom | Cause | Fix |
|---|---|---|
| Deadlock or thread-pool starvation | `.Result`/`.Wait()`/`GetAwaiter().GetResult()` on async code | async all the way; startup work in `IHostedService` |
| Socket exhaustion / stale DNS | `new HttpClient()` per request | factory or one static client with `PooledConnectionLifetime` |
| `ObjectDisposedException` / cross-request data | scoped service (DbContext) captured by a singleton | inject `IServiceScopeFactory`; enable `ValidateScopes` in dev |
| Process crash with no log | `async void` method threw | `async Task`; only event handlers may be `async void` |
| Slow EF queries, many round trips | N+1 via lazy loading; tracking on reads | `Include`/projection with `Select`; `AsNoTracking()` for reads; log SQL |
| EF throws "could not be translated" | client-side method in LINQ | rewrite or materialize deliberately |
| Wrong Arabic sort or casing | culture-sensitive defaults | `StringComparer.Create(new CultureInfo("ar-DZ"), ...)` for UI; `Ordinal` for keys and logic |
| `BinaryFormatter` missing | removed in .NET 9 | System.Text.Json or another safe serializer |
| AOT publish warnings (IL2026/IL3050) | reflection-based serialization/DI | source generators; fix warnings, do not suppress |
| Behavior differs by server | `CultureInfo.CurrentCulture` from OS | set `InvariantCulture` for logic; explicit culture for display |

## Commands
| Purpose | Command |
|---|---|
| Restore exactly | `dotnet restore --locked-mode` (with `packages.lock.json`) |
| Build | `dotnet build -c Release -warnaserror` |
| Format check | `dotnet format --verify-no-changes` · `dotnet csharpier check .` |
| Tests | `dotnet test` (11: `--timeout`, `--no-dependencies`) |
| Vulnerable packages | `dotnet list package --vulnerable --include-transitive` |
| Diagnostics | `dotnet-counters monitor`, `dotnet-trace collect`, BenchmarkDotNet for micro-benchmarks |

## Packaging
- `dotnet publish -c Release -r linux-x64 --self-contained false` for containers; or `PublishContainer` (SDK container build) without a Dockerfile.
- NativeAOT (`<PublishAot>true</PublishAot>`) for small fast-start services; every dependency must be AOT-safe.
- Windows desktop POS (WPF/WinForms) stays on Windows runners: NOT_RUN(unavailable) on Linux sandboxes; unit-test the core library on Linux.
- RTL in WPF/WinUI: `FlowDirection="RightToLeft"` at the root; MAUI: `FlowDirection` per page. Printing Arabic receipts: `../arabic-rtl-i18n/print-pdf-mobile.md`.

## Sources
- https://dotnet.microsoft.com/platform/support/policy/dotnet-core (versions, LTS/STS, dates)
- https://learn.microsoft.com/en-us/dotnet/core/whats-new/dotnet-11/overview (C# 15, runtime async, SDK)
- https://learn.microsoft.com/en-us/dotnet/csharp/whats-new/csharp-14 (C# 14 features)
- NuGet flat container index for CSharpier (read 2026-12-18)
