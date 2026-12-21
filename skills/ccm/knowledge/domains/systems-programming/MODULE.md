# Systems programming (C, C++, Rust, Zig)

> Load when: native code where memory, UB, concurrency or speed matter: `*.c`, `*.cpp`, `*.h(pp)`, `CMakeLists.txt`, `CMakePresets.json`, `meson.build`, `Cargo.toml`, `build.zig`, FFI, `unsafe`, sanitizer/fuzzing work, cross-compilation. Skip when: microcontroller specifics (use `../embedded-iot/MODULE.md`), scripting glue. Pairs with: siblings listed below. Verified: 2026-12-21.

## Inspect first
1. Toolchains: `cc`/`clang`/`cmake --version`, `rustc -vV`, `rustup show`, `zig version`, or `kit/stack.mjs`. Installed beats memory.
2. Declared language level: `CMAKE_CXX_STANDARD`/`-std=`, Cargo `edition` + `rust-version`, `rust-toolchain.toml`, `build.zig.zon` `minimum_zig_version`.
3. Build entry points: `CMakePresets.json`, `compile_commands.json`, Meson options, Cargo workspace/features, `build.rs`.
4. Existing warning, hardening and sanitizer flags, and the CI matrix (compilers, OSes, targets).
5. Unsafe surface: `grep -rn "unsafe" --include=*.rs`, `extern "C"`, `reinterpret_cast`, `memcpy`, bindgen/cbindgen configs.
6. Dependency pins: `Cargo.lock`, `vcpkg.json`/`conanfile.*`, FetchContent hashes, `build.zig.zon` hashes.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| C++ level | C++20; C++23 where every target compiler supports the features used | C++26 is not yet an ISO standard: the first DIS ballot failed on contracts, Nov 2026 kept contracts and added an always-enforced label (P4451R2); second ballot pending. Gate reflection, contracts, `std::execution`, hardening on feature-test macros |
| C level | C17; C23 where compilers support it | C99 for old embedded toolchains |
| Rust | stable 1.100.x (verified 2026-12: 1.100.0 on 2026-11-12, 1.100.1 on 2026-11-27), edition 2024 | Pin a toolchain in `rust-toolchain.toml` for reproducibility; nightly only for Miri/cargo-fuzz |
| Zig | 0.17.x (verified 2026-12); pre-1.0, every minor breaks APIs | Pin the exact version; read release notes before upgrading |
| C/C++ build | CMake 4.x (4.5.2) + `CMakePresets.json` + Ninja (4.0+ errors on `cmake_minimum_required` < 3.5) | Meson 1.13 for new C-heavy projects; keep what exists |
| C++ deps | vcpkg manifest mode or Conan 2; FetchContent pinned to a commit | System packages only for distro-packaged software |
| Warnings | GCC/Clang `-Wall -Wextra -Wpedantic -Wconversion -Wshadow`; MSVC `/W4 /permissive-`; `-Werror` in CI | Never force `-Werror` on downstream users of a library |
| Hardening | OpenSSF baseline (see Security) | Embedded targets: subset that the toolchain supports |
| Sanitizers | ASan+UBSan test build; separate TSan build for threads | MSan only with a fully instrumented build (Clang) |
| Fuzzing | libFuzzer (`-fsanitize=fuzzer,address`), cargo-fuzz, AFL++ | Property tests (proptest/RapidCheck) for logic |
| Rust errors | `thiserror` in libraries, `anyhow` in binaries | Hand-written enums in `no_std` |
| Cross builds | `rustup target add` + `cargo zigbuild`/`cross`; CMake toolchain files; `zig cc -target` | Vendor SDK toolchains for MCUs |

## Rules
1. Treat UB as a defect even when tests pass: signed overflow, out-of-bounds, use-after-free, uninitialised reads, data races, strict-aliasing breaks, misaligned access, shifts >= width, null deref.
2. Every C/C++ test suite runs at least once per CI cycle under ASan+UBSan, and threaded code under TSan. Sanitizer builds never ship.
3. Ownership is explicit: C++ RAII/`unique_ptr`, no owning raw `new`/`delete`; C has one documented owner and one cleanup path per resource.
4. Non-owning views (`span`, `string_view`, `&str`, slices) never outlive their owner; never return a view into a temporary or a local.
5. No `strcpy`/`strcat`/`sprintf`/`gets`; use bounded APIs and check their return/truncation.
6. Size math that feeds an allocation or index is overflow-checked (`__builtin_mul_overflow`, `ckd_mul` in C23, `checked_mul` in Rust).
7. Every Rust `unsafe { }` carries a `// SAFETY:` comment naming the invariant; every `unsafe fn` documents `# Safety`; keep blocks minimal; run Miri on tests that touch them.
8. FFI uses the C ABI only (`extern "C"`, `#[repr(C)]`), never lets a panic or C++ exception cross the boundary, and frees memory with the allocator that allocated it (export paired `*_free`).
9. Shared mutable state across threads is atomic with a stated ordering or behind a lock. No lock-free code without a written reason plus TSan or loom tests.
10. Pin toolchains and lockfiles; do not raise the language standard, edition or Zig version as a drive-by.
11. Performance claims need a before/after benchmark on a release build with symbols.
12. "Cross-compiles" is not "works": run tests under `qemu-<arch>` user mode or on the target before claiming support.

Expert moves:
- Sanitizers are a CI matrix, not a bug-hunt tool: ASan+UBSan per PR, TSan nightly for threaded code, fuzz 60 s per PR and hours nightly.
- Read hardware counters before micro-optimising: `perf stat` IPC and cache misses decide between layout work and algorithm work.
- Treat the ABI as API: hidden visibility, SONAME, `abidiff` in CI; build release binaries on the oldest glibc you support (`build-link-abi.md`).
- One invariant per `unsafe` block, safe wrappers `!Send` by default, Miri on the Rust side and sanitizers across FFI (`unsafe-ffi-interop.md`).
- When lifetimes fight you, switch to arenas + integer indices instead of pointer graphs or `Rc<RefCell>` webs.
- `-Werror` only for your own targets in CI; never leak flags or global `CMAKE_CXX_FLAGS` into consumers.

## Patterns
C single-exit cleanup:
```c
int load(const char *path) {
  int rc = -1; FILE *f = NULL; char *buf = NULL;
  if (!(f = fopen(path, "rb"))) goto out;
  if (!(buf = malloc(N))) goto out;
  /* ... */ rc = 0;
out:
  free(buf); if (f) fclose(f);
  return rc;
}
```
C++ handle with custom deleter: `std::unique_ptr<FILE, decltype(&fclose)> f{std::fopen(p, "rb"), &fclose};`. Errors: `std::expected<T, E>` (C++23) over out-params; exceptions stay inside a module boundary.

Rust edition 2024 (`cargo fix --edition`):
- `extern "C" { ... }` -> `unsafe extern "C" { ... }`; `#[no_mangle]` -> `#[unsafe(no_mangle)]` (also `export_name`, `link_section`).
- Unsafe ops inside `unsafe fn` need their own `unsafe {}`.
- References to `static mut` denied: atomics, `Mutex`, `OnceLock`/`LazyLock`, or `&raw mut`.
- `std::env::set_var`/`remove_var` are `unsafe` (not thread-safe in libc).
- RPIT `impl Trait` captures all in-scope lifetimes; `if let`/tail-expression temporaries drop earlier (lock guards).
- Resolver v3 is MSRV-aware: set `rust-version`.
- Rust 1.100: `!` stable and `Infallible` is now `!` (fallback is now `!` in every edition: new unreachable/inference errors possible); `Allocator` + `Box::new_in`/`Vec::with_capacity_in` stable; `core::mem::DropGuard`; Cargo lint `cargo::unused_dependencies` (warn, `[lints.cargo]`) and `[registry] global-min-publish-age = "3 days"` cooldown (not applied by `cargo install`); new build-dir layout breaks scripts reading `target/` paths.

Async Rust: never hold a `std::sync::MutexGuard` across `.await` (clippy `await_holding_lock`); bound channels; `spawn_blocking` for blocking calls. Rust 1.90+ links x86_64 Linux with rust-lld by default (opt out: `-Clinker-features=-lld`).

Zig: 0.16 made I/O an interface (`std.Io` passed explicitly; `main` may take `std.process.Init`); 0.17 (Oct 2026) removed `@cImport` (use the external translate-c package from the build), removed array `**` (use `@splat`), changed `@bitCast`, split the build runner into configure/make processes (breaks some ZLS features) and bundles LLVM/Clang 22.1. Old tutorials will not compile.

Sanitizer preset (CMake):
```json
{ "name": "asan", "inherits": "debug",
  "cacheVariables": {
    "CMAKE_C_FLAGS": "-fsanitize=address,undefined -fno-omit-frame-pointer -g",
    "CMAKE_CXX_FLAGS": "-fsanitize=address,undefined -fno-omit-frame-pointer -g",
    "CMAKE_EXE_LINKER_FLAGS": "-fsanitize=address,undefined" } }
```
Run with `UBSAN_OPTIONS=halt_on_error=1:print_stacktrace=1` so UB fails the test instead of printing and continuing.

libFuzzer: `extern "C" int LLVMFuzzerTestOneInput(const uint8_t *d, size_t n)`, `clang -g -O1 -fsanitize=fuzzer,address`, seed corpus in git, `-max_total_time=60` in CI. Rust: `cargo +nightly fuzz run <t> -- -max_total_time=60`.

Cross: `cargo zigbuild --target aarch64-unknown-linux-gnu` (glibc selectable), `cross build` (Docker), `zig cc -target aarch64-linux-gnu`; test with `qemu-aarch64 -L <sysroot> ./bin`.

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| Debug works, Release crashes or gives different results | UB: uninit read, aliasing, overflow, dangling view | ASan+UBSan build, `-O2` with sanitizers, valgrind |
| Rare corruption under load | Data race | TSan build; fix ownership; loom for Rust atomics |
| LeakSanitizer fatal error in container/CI | LSan needs ptrace, blocked in sandbox | `ASAN_OPTIONS=detect_leaks=0`; leak check `NOT_RUN(unavailable)`; valgrind if available |
| MSan reports in libc++/deps | Uninstrumented code | Instrument everything or use valgrind memcheck |
| `undefined reference` linking C++ from C | Name mangling | `extern "C"` on the C-facing header |
| Crash only when two libs are linked | ODR violation, mixed `_GLIBCXX_DEBUG`/flags/std libs | Same flags for all TUs; one copy of each dep |
| Infinite loop `for (size_t i = n-1; i >= 0; --i)` | Unsigned never < 0 | Count down with `i-- > 0` |
| `uint8_t` math gives wrong sign/size | Integer promotion to `int` | Explicit casts; `-Wconversion` |
| Use of invalidated iterator/reference | `push_back`/`insert` during iteration | Index-based loop or reserve; collect then apply |
| Rust `already borrowed: BorrowMutError` panic | Overlapping `RefCell` borrows | Shorten borrow scope; restructure ownership |
| Async deadlock/stall | Lock guard across `.await`, blocking call in executor | Drop guard first; async mutex; `spawn_blocking` |
| Edition-2024 errors on `extern`/`no_mangle`/`static mut` | New unsafe requirements | `cargo fix --edition`, then fix remaining by hand |
| `cargo`/`cmake` fetch fails in sandbox | No network | `NOT_RUN(unavailable)`; `--offline` with vendored deps |

## Security
General: `../security/MODULE.md`.
- Memory-safety bugs are vulnerabilities: fuzz every parser of untrusted input; sanitizers in CI.
- Compiler hardening (OpenSSF baseline, Linux GCC/Clang): `-O2 -Wall -Wformat=2 -Wconversion -Wimplicit-fallthrough -Werror=format-security -U_FORTIFY_SOURCE -D_FORTIFY_SOURCE=3 -D_GLIBCXX_ASSERTIONS -D_LIBCPP_HARDENING_MODE=_LIBCPP_HARDENING_MODE_FAST -fstrict-flex-arrays=3 -fstack-clash-protection -fstack-protector-strong -Wl,-z,relro -Wl,-z,now -Wl,-z,noexecstack`; plus `-fcf-protection=full` (x86_64) or `-mbranch-protection=standard` (aarch64); `-fPIE -pie` for executables. GCC 14+: `-fhardened` bundles a set (list it with `gcc --help=hardened`).
- Format strings: never pass external data as the format argument.
- Secrets in memory: zero with `explicit_bzero`/`SecureZeroMemory`/Rust `zeroize`; plain `memset` before free can be optimized away.
- TOCTOU on files: open once, then `fstat` the descriptor; `O_NOFOLLOW`/`openat` for paths under attacker control.
- Supply chain: `build.rs` and proc macros run arbitrary code at build time; vet new crates (`cargo-deny`, `cargo-audit`, `cargo vet`); pin C/C++ deps by hash.
- FFI is an unsafe boundary: validate lengths, null and alignment from foreign callers.

## Performance
Measure first: `perf stat`/`perf record -g` + flamegraph (`cargo flamegraph`), `valgrind --tool=callgrind`/`cachegrind`, `heaptrack` (allocations), Criterion / Google Benchmark (micro), `hyperfine` (whole programs). Profile release builds with debug info (`-O2 -g`, `[profile.release] debug = true`).
- Data layout first: contiguous arrays, struct-of-arrays for hot loops, avoid pointer chasing; pad hot per-thread counters to 64 bytes against false sharing.
- Allocation: `reserve`, reuse buffers, arenas/bump allocators for per-request data; avoid `String`/`std::string` churn in loops.
- Compiler: LTO, PGO for long-running services; Rust `codegen-units = 1`, `lto = "fat"`, `panic = "abort"` where unwinding is not needed. `-march=native` only for binaries that never leave the build machine.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Rust format/lint | `cargo fmt --check`, `cargo clippy --all-targets --all-features -- -D warnings` | PASS/FAIL |
| Rust tests | `cargo test --all-features` (or `cargo nextest run`) | PASS/FAIL; no tests -> `NOT_RUN(empty)` |
| Unsafe Rust | `cargo +nightly miri test` | PASS/FAIL; no nightly/network -> `NOT_RUN(unavailable)` |
| C/C++ build+test | `cmake --preset ci && cmake --build --preset ci && ctest --preset ci --output-on-failure` | PASS/FAIL |
| Sanitizers | same with `asan` and `tsan` presets | PASS/FAIL |
| Static analysis | `clang-tidy -p build`, `cppcheck --project=build/compile_commands.json` | PASS/FAIL |
| Fuzz smoke | 60 s libFuzzer/cargo-fuzz run | crash = FAIL with reproducer; clean = PASS for "ran 60 s" only |
| Zig | `zig build test` | PASS/FAIL |
| Other arch | tests under `qemu-<arch>` | PASS/FAIL, else `NOT_RUN(unavailable)` |
- `kit/gate.mjs` runs cargo steps; add CMake/Zig/sanitizer steps in `.ultron/config.json` `gate.commands`; long builds via `node kit/q.mjs -- <cmd>`.

## Review checklist
- [ ] No new owning raw pointers; every resource has one owner and one release path.
- [ ] No view/reference outlives its owner; no iterator use after container mutation.
- [ ] Size/index arithmetic checked; signed/unsigned conversions explicit.
- [ ] Each `unsafe` block has a `SAFETY:` invariant and a test exercised under Miri.
- [ ] FFI: C ABI, `repr(C)`, no unwinding across, paired alloc/free.
- [ ] Threads: shared state atomic or locked; orderings justified; TSan run.
- [ ] No lock guard held across `.await` or across a callback into unknown code.
- [ ] Warnings clean; no suppression without a reason.
- [ ] Parsers of external input have fuzz targets.

## Go deeper
- `memory-model-and-concurrency.md`: open when threads/goroutines share state: atomics and orderings, lock-free traps, condvars, refcounting, Rust Send/Sync and async locks, Go leaks/WaitGroup/synctest, race tooling.
- `build-link-abi.md`: open for link errors, archive order, CMake 4 targets/install/export, visibility, SONAME/rpath, ABI breaks, glibc floor, musl, mold/lld (Rust 1.90 lld default), MSVC runtime mismatch, LTO.
- `unsafe-ffi-interop.md`: open for `unsafe` proofs, bindgen/cbindgen/cxx/PyO3/napi-rs, `CString` and allocator traps, callbacks, panics across `extern "C"`, Pin, Miri and sanitizers across FFI.
- Siblings: `embedded-iot`, `algorithms-data-structures` (structure choice), `performance`, `security`, `debugging`.

## Sources
- C++26 trip reports (Mar 2026 done; Nov 2026 failed DIS ballot and rework): https://herbsutter.com/2026/03/ and https://herbsutter.com/
- Rust release announcements (1.100.0 / 1.100.1 dates): https://blog.rust-lang.org/releases
- Rust 1.100.0 release post: https://blog.rust-lang.org/2026/11/12/Rust-1.100.0/
- Rust Edition Guide, 2024 edition: https://doc.rust-lang.org/edition-guide/rust-2024/index.html
- The Rustonomicon (unsafe rules): https://doc.rust-lang.org/nomicon/
- Zig 0.16 notes: https://ziglang.org/download/0.16.0/release-notes.html ; 0.17: https://linuxiac.com/zig-0-17-programming-language-lands-with-reworked-build-system/
- OpenSSF Compiler Options Hardening Guide for C and C++, docs CC-BY-4.0 (flag list adapted): https://best.openssf.org/Compiler-Hardening-Guides/Compiler-Options-Hardening-Guide-for-C-and-C++.html
- Clang AddressSanitizer docs: https://clang.llvm.org/docs/AddressSanitizer.html
- cppreference compiler support tables: https://en.cppreference.com/w/cpp/compiler_support
- CMake 4.0 release notes: https://cmake.org/cmake/help/latest/release/4.0.html ; Rust lld default: https://blog.rust-lang.org/2025/09/01/rust-lld-on-1.90.0-stable
