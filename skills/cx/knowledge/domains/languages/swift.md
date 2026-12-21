# Swift card (verified 2026-12-18)
> Read when: writing or reviewing Swift: `Package.swift`, Swift 6 strict concurrency, actors/Sendable, SwiftPM, Swift Testing.

## Versions and toolchain
| Item | State (verified 2026-12) | Note |
|---|---|---|
| Swift | 6.4 (released 2026-09-15); 6.4.4 is the install-page version | Xcode bundles its own Swift: check `xcrun swift --version` |
| Build | SwiftPM; Swift Build is the default build engine on all platforms in 6.4 | Xcode projects still build with `xcodebuild` |
| Format | `swift format` (swift-format ships in the toolchain) | config `.swift-format` |
| Test | Swift Testing (`import Testing`, `@Test`, `#expect`) and XCTest | both run under `swift test` |

Swift 6.4: more non-copyable support (`UniqueArray`, `UniqueBox`, `Ref`/`MutableRef`), `borrow`/`mutate` accessors, `await` allowed in `defer`, `withTaskCancellationShield` for cleanup that must finish, `@diagnose` attribute to control warnings, module selectors `ModuleName::symbol`, Subprocess 1.0, better C++/Java interop.
Swift 6 language mode makes data-race checks errors. 6.2 added "approachable concurrency" options (default `MainActor` isolation for app targets, `@concurrent` for work that should leave the actor); check the target's build settings before reasoning about isolation.

## Idioms that matter
- Value types (`struct`, `enum` with associated values) by default; `final class` when identity is needed.
- Errors: `throws` with domain error enums; typed throws (`throws(OrderError)`) for closed error sets in modules you own.
- Concurrency: `async`/`await`, `async let` and task groups for structured fan-out; actors for shared mutable state; `@MainActor` for UI; `Sendable` for anything crossing isolation; avoid `Task.detached` unless you need to drop priority/actor context.
- Cancellation is cooperative: check `Task.isCancelled` / `try Task.checkCancellation()` in loops.
- `Codable` with explicit `JSONDecoder.dateDecodingStrategy` and `keyDecodingStrategy`; never trust server JSON shape.
- `Decimal` for money; `Locale(identifier: "ar_DZ")` formatting via `FormatStyle` (`.number.locale(...)`, `.currency(code: "DZD")`).
- SwiftUI RTL: layouts use leading/trailing automatically; preview with `.environment(\.layoutDirection, .rightToLeft)` and `.environment(\.locale, Locale(identifier: "ar"))`; images that point a direction use `.flipsForRightToLeftLayoutDirection(true)`.

## Top traps
| Symptom | Cause | Fix |
|---|---|---|
| Wall of `Sendable` errors after enabling Swift 6 mode | shared mutable state crossing isolation | migrate module by module; actors or immutable values; `@unchecked Sendable` only with a lock and a comment |
| UI updated off main thread warnings | work resumed on another executor | annotate UI types `@MainActor`; hop with `await MainActor.run` |
| Memory leak in view models | strong `self` in stored closures / tasks | `[weak self]` in escaping closures; cancel tasks in `deinit`/`onDisappear` |
| Dates decode to wrong day | default decoding strategy / time zone | ISO 8601 strategy with offset; UTC storage |
| Arabic numbers shown in Arabic-Indic digits when Western expected | locale default numbering | `Locale(identifier: "ar_DZ@numbers=latn")` or format style `.locale` with latn (check output) |
| Icons point the wrong way in Arabic | custom arrow images | template images with "Direction: Left to Right, Mirrors" in the asset catalog or SF Symbols |

## Commands
| Purpose | Command |
|---|---|
| Build/test package | `swift build` · `swift test` (works on Linux for packages without Apple frameworks) |
| Format/lint | `swift format lint -r Sources Tests` · `swift format -i -r Sources` |
| App tests | `xcodebuild test -scheme App -destination 'platform=iOS Simulator,name=<device>'` (macOS only) |
| Profile | Instruments (Time Profiler, Allocations, Leaks) on macOS |

Cloud sandbox: Linux has no Xcode, no simulators, no UIKit/SwiftUI. App targets: NOT_RUN(unavailable); move logic into a SwiftPM package and run `swift test` on Linux as the substitute; report the UI tests as not run.

## Packaging
- Libraries: SwiftPM `Package.swift` with explicit platforms and `swift-tools-version`; semantic version tags.
- Apps: archive and upload via Xcode/`xcodebuild -exportArchive` or fastlane on macOS CI; signing secrets live in CI, never in the repo.
- Server-side Swift (Vapor/Hummingbird): static Linux SDK builds for small containers (check the toolchain's support).

## Sources
- https://www.swift.org/blog/ (Swift 6.4 released 2026-09-15; install page 6.4.4)
- https://swift.org/blog/swift-6.3-released/
- https://www.infoq.com/news/2026/09/swift-6-4-released/ (6.4 feature summary)
- https://developer.apple.com/design/human-interface-guidelines/right-to-left (RTL rules)
