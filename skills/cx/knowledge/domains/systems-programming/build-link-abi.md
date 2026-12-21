# Builds, linking and ABI (CMake 4, linkers, shared libraries, portable binaries)

> Read when: `undefined reference`/`unresolved external symbol`/duplicate symbols, link order, shared vs static, symbol visibility, SONAME/rpath, `GLIBC_2.xx not found`, CMake target design or a CMake 4 upgrade, LTO, mold/lld, library ABI compatibility, `_GLIBCXX_USE_CXX11_ABI`, MSVC `LNK2038`, DLL exports, macOS `@rpath`. Verified 2026-12-19.

## Versions and breaking changes (verified 2026-12)
- CMake docs are at 4.5.2. CMake 4.0 removed compatibility with CMake < 3.5: `cmake_minimum_required(VERSION 2.8)` or `3.0`-`3.4` is now a configure error. Fix the project with a range, `cmake_minimum_required(VERSION 3.20...4.5)` (min = oldest CMake you support, max = newest policies you tested). `CMAKE_POLICY_VERSION_MINIMUM=3.5` (variable or environment) exists so packagers can configure unmaintained third-party projects; it is a stopgap, not a fix for your own code.
- `CMAKE_LINKER_TYPE` (3.29+) / target property `LINKER_TYPE`: `LLD`, `MOLD` (Linux, Apple), `BFD`, `GOLD`, `WILD` (4.4+), `MSVC`, `SYSTEM`. Use it instead of hand-written `-fuse-ld=` flags.
- Rust 1.90+ links `x86_64-unknown-linux-gnu` with `rust-lld` by default. lld is not bug-for-bug compatible with GNU ld; opt out per target with `-C linker-features=-lld` in `.cargo/config.toml` when a crate depends on GNU ld behaviour.

## Modern CMake: targets and usage requirements
1. Everything is a target property: `target_include_directories`, `target_compile_definitions`, `target_compile_options`, `target_link_libraries` with `PRIVATE` (only me), `PUBLIC` (me and my users), `INTERFACE` (only my users). Directory-wide `include_directories`, `add_definitions`, `link_libraries` and editing `CMAKE_CXX_FLAGS` leak into every target, including vendored dependencies.
2. Language level: `target_compile_features(lib PUBLIC cxx_std_20)` states the minimum users need; set `CMAKE_CXX_EXTENSIONS OFF` so you get `-std=c++20`, not `gnu++20`.
3. Dependencies: `find_package(Foo CONFIG REQUIRED)` and link the imported target `Foo::Foo`; never paste include paths or `.a` paths. `FetchContent_Declare(foo GIT_REPOSITORY ... GIT_TAG <full commit sha> FIND_PACKAGE_ARGS)` (3.24+) prefers an installed package and falls back to fetching; a branch name as `GIT_TAG` is not reproducible.
4. Installable libraries: `install(TARGETS lib EXPORT libTargets ...)`, `install(EXPORT libTargets NAMESPACE lib:: ...)`, a `libConfig.cmake` via `configure_package_config_file`, and `$<BUILD_INTERFACE:...>`/`$<INSTALL_INTERFACE:...>` for include paths. Test with a separate consumer project that only does `find_package`.
5. `CMAKE_EXPORT_COMPILE_COMMANDS ON` for clangd and clang-tidy; `CMAKE_<LANG>_COMPILER_LAUNCHER=ccache` (or sccache) for rebuild speed.
6. C++20 named modules build with CMake 3.28+ on Ninja or Visual Studio generators (`FILE_SET CXX_MODULES`); Makefile generators do not support them. `import std` support differs per compiler and CMake version: check both before relying on it.

## Undefined symbol: the ten checks, in order
`nm -C`/`readelf -Ws --dyn-syms` (ELF), `nm -gU` and `otool -L` (macOS), `dumpbin /exports` and `/symbols` (MSVC) answer most of these in a minute.
1. The library is not on the link line, or (GNU ld, static archives) it comes before the objects that use it: archives are scanned once, left to right. Order users before providers; break cycles with `$<LINK_GROUP:RESCAN,a,b>` (3.24+). lld and mold remember archive symbols, so a link that works with them can fail with GNU ld.
2. C/C++ mangling: a C function declared without `extern "C"` in the C++ translation unit (`undefined reference to foo(int)` with parameter types = it was looked up mangled).
3. Template defined in a `.cpp` and never instantiated for that type: move it to the header or add an explicit instantiation.
4. `static` or `inline` function expected from another TU, or `-fvisibility=hidden` without the export macro.
5. libstdc++ dual ABI: `std::__cxx11::basic_string` in one symbol and `std::basic_string` in the other = `_GLIBCXX_USE_CXX11_ABI` differs between your code and a prebuilt library. Rebuild one side with the other's setting.
6. Different standard libraries (libstdc++ vs libc++) across objects: they are not link-compatible for `std::` types.
7. Architecture or ABI mismatch: 32 vs 64 bit, hard vs soft float (ARM), x86_64 objects in an arm64 macOS link.
8. Windows: symbol not exported (`__declspec(dllexport)` / `.def` / `WINDOWS_EXPORT_ALL_SYMBOLS`), or importing side lacks `dllimport` for data symbols.
9. Shared library built without its own dependencies: link the `.so` with `-Wl,-z,defs` (`--no-undefined`) so missing deps fail when the library is built, not in the user's executable.
10. Stale artifacts: a library from another build directory or a system copy found first. `-Wl,--trace` / `-Wl,-t` shows which file each symbol came from; `LD_DEBUG=libs,bindings ./app` shows runtime resolution.

## Shared libraries and ABI stability
- Hide by default: `CXX_VISIBILITY_PRESET hidden`, `VISIBILITY_INLINES_HIDDEN ON`, export macros from `GenerateExportHeader`. Smaller dynamic symbol tables load faster and you control the ABI surface.
- Version: target properties `VERSION` (full) and `SOVERSION` (bump only on ABI break) produce `libfoo.so.3 -> libfoo.so.3.2.1`. Distros key on the SONAME.
- ABI breaks that compile fine: changing a public struct/class layout or size, adding/reordering virtual functions, changing an `inline` function or a template that users instantiated, changing enum values, changing exception specifications that users rely on, changing a function's parameter types. Default arguments are compiled into callers: changing them changes nothing for old binaries.
- Keep the ABI stable with pimpl or opaque handles plus a C API, and check every release with libabigail (`abidiff old.so new.so`) in CI.
- Lookup paths: embed `RUNPATH` with `$ORIGIN` (`INSTALL_RPATH "$ORIGIN/../lib"`), macOS `@rpath` + `install_name`; `LD_LIBRARY_PATH` is for experiments only. `-Wl,--as-needed` drops unused `NEEDED` entries.
- One copy of each dependency per process: two versions of the same library (static in one `.so`, dynamic elsewhere) is an ODR violation that crashes far from the cause. ASan `detect_odr_violation` and LTO `-Wodr` catch some cases.
- Static initialisation order across TUs is unspecified: replace namespace-scope objects that depend on each other with function-local statics (thread-safe initialisation since C++11).

## Portable Linux binaries
- A binary needs a glibc at least as new as the newest symbol version it references: `objdump -T app | grep -o 'GLIBC_[0-9.]*' | sort -uV | tail -1`. Build on the oldest baseline you support: manylinux containers for Python wheels, `zig cc -target x86_64-linux-gnu.2.28`, `cargo zigbuild --target x86_64-unknown-linux-gnu.2.28`.
- Fully static: use musl (`x86_64-unknown-linux-musl`, Alpine). Expect slower malloc under threads (swap in mimalloc/jemalloc) and different DNS resolver behaviour. Fully static glibc breaks NSS (users, DNS via nsswitch) and `dlopen`: avoid.
- C++ command-line tools: `-static-libstdc++ -static-libgcc` makes them portable. Never for plugins or libraries that pass `std::` objects across a shared-library boundary.
- Keep symbols, ship stripped: build with `-g`, `objcopy --only-keep-debug`, strip, add `.gnu_debuglink`, keep the build-id. Crash reports are useless without the matching debug file.

## Windows and macOS traps
- MSVC runtime must match across every library: `CMAKE_MSVC_RUNTIME_LIBRARY` (`MultiThreaded$<$<CONFIG:Debug>:Debug>DLL` default). `LNK2038: mismatch detected for 'RuntimeLibrary'` or `'_ITERATOR_DEBUG_LEVEL'` = mixed `/MT` vs `/MD` or Debug vs Release objects.
- Memory allocated in one DLL is freed by that DLL (export a `foo_free`); different CRTs have different heaps.
- macOS: set `CMAKE_OSX_DEPLOYMENT_TARGET` explicitly; universal binaries with `CMAKE_OSX_ARCHITECTURES="arm64;x86_64"` need every dependency universal too.

## Build speed and optimisation
- Linker first when links dominate: mold or lld through `CMAKE_LINKER_TYPE`; split DWARF (`-gsplit-dwarf`) cuts link I/O for debug builds.
- LTO: `check_ipo_supported()` then `INTERPROCEDURAL_OPTIMIZATION ON`; Clang `-flto=thin` scales to large projects. GCC LTO objects in static archives need `gcc-ar`/`gcc-ranlib` (CMake handles it via IPO). All objects in an LTO link must come from compatible compiler versions.
- Unity builds (`UNITY_BUILD ON`) speed CI but hide missing includes and create symbol clashes between `static` functions of different files: keep one non-unity CI job.
- Precompiled headers (`target_precompile_headers`) for heavy STL/Boost headers; measure with `-ftime-trace` (Clang) before and after.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| `Compatibility with CMake < 3.5 has been removed` | CMake 4 and an old `cmake_minimum_required` (own or vendored) | own code: version range; third-party: update it, or `CMAKE_POLICY_VERSION_MINIMUM=3.5` as a temporary bridge |
| `GLIBC_2.39 not found` on the server | built on a newer distro | build in the oldest supported container or with zig/cargo-zigbuild glibc targets |
| Links with lld/mold, fails with GNU ld | archive order | users before libraries; `LINK_GROUP:RESCAN` for cycles |
| Rust crate stopped linking after 1.90 on x86_64 Linux | rust-lld default and a GNU ld specific argument | fix the argument, or `-Clinker-features=-lld` for that target |
| `undefined reference to std::__cxx11::...` | dual ABI mismatch | match `_GLIBCXX_USE_CXX11_ABI` or rebuild the prebuilt dependency |
| Works in build tree, "cannot open shared object file" after install | no RUNPATH, wrong install layout | `INSTALL_RPATH "$ORIGIN/../lib"`, install exported targets |
| Crash only when plugin A and B load together | two copies of one dependency / ODR | one shared copy, hidden visibility, `-Wl,--exclude-libs,ALL` for static deps inside a `.so` |
| `LNK2038 RuntimeLibrary` mismatch | mixed `/MT` and `/MD` or Debug/Release | one `CMAKE_MSVC_RUNTIME_LIBRARY` for the whole tree, rebuild deps |
| Users' code breaks after a "minor" library release | ABI change in a public class | `abidiff` in CI, pimpl, bump `SOVERSION` when breaking |

## Verify
| Check | Command |
|---|---|
| Configure/build/test from presets | `cmake --preset ci && cmake --build --preset ci && ctest --preset ci --output-on-failure` |
| Installed package consumable | build a tiny consumer with `find_package(lib CONFIG REQUIRED)` against the install prefix |
| Exported symbols | `nm -D --defined-only -C libfoo.so` (no internals listed) |
| ABI unchanged | `abidiff libfoo.so.old libfoo.so.new` (exit 0) |
| Runtime deps | `readelf -d app` (`NEEDED`, `RUNPATH`), `ldd app` on the target image |
| Oldest glibc | run the binary in the oldest supported distro container |

## Sources
- CMake 4.0 release notes (removed < 3.5 compatibility, `CMAKE_POLICY_VERSION_MINIMUM`): https://cmake.org/cmake/help/latest/release/4.0.html
- CMake release index (4.5 current): https://cmake.org/cmake/help/latest/release/index.html
- `CMAKE_LINKER_TYPE` reference: https://cmake.org/cmake/help/latest/variable/CMAKE_LINKER_TYPE.html
- Rust blog, rust-lld default on x86_64 Linux in 1.90: https://blog.rust-lang.org/2025/09/01/rust-lld-on-1.90.0-stable
