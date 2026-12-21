# Shipping a CLI: binaries, installers, updates, trust
> Read when: users must install the tool without your toolchain (one binary, Homebrew, winget/Scoop, curl installer, npm wrapper around native binaries), you add a self-updater, macOS blocks the binary, Windows Defender flags it, or `--version` must show the exact build. Verified 2026-12-21 on nodejs.org (SEA, v26.15.1), docs.deno.com, developer.apple.com (notarization), goreleaser.com, axodotdev dist docs.

`MODULE.md` defines the contract (stdout, exit codes, flags). Publishing a library to npm/PyPI/crates.io is domain `package-publishing`; signatures, SBOM and provenance policy are domain `supply-chain-security`; release CI design is `ci-cd-release`. This file is what is specific to command-line binaries.

## 1. Pick the distribution by audience
| Users | Ship | Why |
|---|---|---|
| Developers with the runtime | `npx tool` / `npm i -g`, `uvx tool` / `uv tool install`, `cargo install`, `go install` | zero packaging work; they update with the tool they already use |
| Anyone, one platform | prebuilt archives on GitHub Releases + checksums | no runtime needed |
| macOS/Linux users | Homebrew tap (your repo `homebrew-tap`) | `brew upgrade` handles updates; homebrew-core needs notability and source builds |
| Windows users | winget manifest (and/or Scoop bucket) | Windows has no other trusted default; `.exe` downloads trigger SmartScreen |
| CI and containers | static binary or a tiny image; versioned URL | `curl | sh` installers are a supply-chain risk in CI; pin version and checksum |
| Corporate machines | MSI/pkg or package-manager entries | admins deploy those; random installers get blocked |

Go: GoReleaser builds the matrix, archives, checksums, Homebrew cask, winget/Scoop manifests, SBOMs and signatures from one `.goreleaser.yaml` (v2.18 released 2026-08-23; v2.20 is current and carries a security fix, so pin at least that; the docs mark the formula-based Homebrew integration deprecated in favour of casks). Rust: `dist` (formerly cargo-dist; `dist init`) generates the release workflow plus shell, PowerShell, npm, Homebrew and MSI installers. Both emit the CI workflow: review it like any other privileged workflow.

## 2. Single executables from JS and Python
| Source | Command | Facts that bite |
|---|---|---|
| Node | `node --build-sea sea-config.json` (since 25.5; stability 1.1 in v26 LTS) | config `{ "main": "dist/cli.js", "output": "tool" }`; bundle first (one file); `"mainFormat": "module"` for ESM; `"executable"` points at the target platform's `node` binary for cross builds, and then `useCodeCache`/`useSnapshot` must stay false (code cache only loads on the platform that built it); `execArgv` bakes runtime flags; macOS/Windows: re-sign after build (`codesign --sign -` is ad hoc only); assets via `sea.getAsset()` or `useVfs` (26.9+, early development) |
| Bun | `bun build --compile --minify --bytecode --outfile tool ./cli.ts` | cross-compile with `--target=bun-linux-x64`, `bun-linux-arm64`, `-musl` variants, `bun-windows-x64`, `bun-darwin-arm64`; embedded files are read-only; Windows icon and metadata need a Windows build |
| Deno | `deno compile --allow-read=... --allow-net=...` | runtime and permission flags are fixed at compile time (or in `deno.json` `compile`); `--target` cross-compiles to Linux/macOS/Windows x64+arm64; `--include` embeds local files; macOS output is ad-hoc signed |
| Python | `uv tool install` for developers; for no-Python users: PyInstaller or Nuitka | onefile binaries unpack to a temp dir on every start (slow, AV-flagged); prefer onedir archives; test on the oldest glibc you support |

Size: runtime-embedding binaries are tens of MB. If users already have Node or Python, a package-manager install is smaller and updates better.

## 3. npm wrapper around native binaries (esbuild/biome pattern)
- Publish one package per platform (`tool-linux-x64`, `tool-darwin-arm64`, `tool-win32-x64`, plus `-musl` for Alpine) with `os`/`cpu` (and `libc`) fields, list them in the main package's `optionalDependencies`, and resolve the right one at runtime with `require.resolve`.
- Do not download binaries in `postinstall`: blocked by `--ignore-scripts`, pnpm's build allowlist, corporate proxies, and it is the pattern attackers abuse. Fallback: a clear error naming the missing platform package.
- `npm install --omit=optional` (or a lockfile created on another OS) removes the platform package: detect and print the fix (`npm install --include=optional`, or regenerate the lockfile).
- Keep all platform packages on the exact same version as the wrapper; publish them before the wrapper in CI.

## 4. Version, build info and reproducibility
- `--version` prints the semver; `tool version --json` (or `--version --verbose`) adds commit, build date, target triple, and runtime version so bug reports identify the binary.
- Inject at build time: Go `-ldflags "-X main.version=… -X main.commit=…"` (GoReleaser does it), Rust `env!("CARGO_PKG_VERSION")` plus a build script for the commit, JS a generated `version.ts`. Never read `package.json` at runtime from a bundled binary.
- Reproducible builds: Go `-trimpath` and `SOURCE_DATE_EPOCH`; Rust `--remap-path-prefix`; strip absolute build paths from panics and stack traces.

## 5. Trust: checksums, signatures, OS gatekeepers
- Always publish `checksums.txt` (SHA-256) and verify it in your installer script before moving the binary into PATH.
- Provenance: GitHub artifact attestations (`actions/attest-build-provenance`, verified with `gh attestation verify <file> --repo <owner>/<repo>`) or Sigstore `cosign sign-blob`. Document the verify command in the README; details in domain `supply-chain-security`.
- macOS: files downloaded by a browser get the quarantine attribute, and Gatekeeper blocks unsigned or unnotarized binaries. Sign with a Developer ID and the hardened runtime, notarize with `xcrun notarytool submit --wait` (submit a zip, dmg or signed flat pkg). Apple creates tickets for standalone binaries but they cannot be stapled, so Gatekeeper must check online; for offline installs ship the CLI inside a signed, notarized and stapled `.pkg`. Apple asks for at most 75 notarizations per day: notarize release builds only. Homebrew and `curl` installs are not quarantined, which is why "works via brew, blocked from the website" happens.
- Windows: unsigned `.exe` files from the internet get SmartScreen warnings, and Go/PyInstaller binaries are frequent antivirus false positives. Authenticode-sign through a cloud HSM (domain `desktop`, `signing-and-updates.md`); submit false positives to the AV vendor with the signed file.
- Linux: static (musl) builds run on any distro; glibc builds need the oldest glibc you support on the build machine (build in an old container or use `cargo zigbuild`/Zig toolchains).

## 6. Self-update: usually do not
- If installed by a package manager (brew, winget, npm, uv, apt), never self-replace: the manager's database goes out of sync and the next upgrade breaks. Detect the install method (path under the Homebrew prefix, `node_modules`, the uv tools dir) and print the right upgrade command instead.
- Standalone binaries may self-update only with: HTTPS, signature or checksum verification against a key embedded at build, atomic replace (write next to the binary, then rename; on Windows rename the running exe aside first), and a rollback path. Never during another command's output.
- Update checks: opt-out via env var and flag, at most once a day, cached, off in CI (`CI` env set) and when stdout is not a TTY, never blocking the command (timeout around 1 s, or check in the background and notify next run).

## 7. Shell completion, man pages, docs
- Generate from the parser at build time and ship in the archive: `clap_complete` + `clap_mangen`, cobra `GenBashCompletionV2`/`GenManTree`, Typer/Click completion scripts. Homebrew casks/formulas and `.deb` packages install completions to the standard dirs; a `tool completion <shell>` subcommand covers the rest.
- Dynamic completion (completing remote resource names) must be fast (cache, about 100 ms budget) and silent on errors.

## 8. Release checklist
- [ ] Matrix: linux x64/arm64 (glibc + musl), macOS arm64 (x64 if users need it), windows x64 (arm64 if requested)
- [ ] Archives named `tool_<version>_<os>_<arch>.tar.gz`/`.zip`, `checksums.txt`, provenance attestation
- [ ] macOS signed + notarized; Windows signed
- [ ] Homebrew/winget/Scoop manifests updated by CI, not by hand
- [ ] Installer script pins version, verifies checksum, installs to a user dir without sudo by default
- [ ] `--version` shows the tag; smoke test each artifact (`tool --version`, `tool --help`) in CI on its own OS
- [ ] Completions and man page included; CHANGELOG entry with breaking flag changes called out

## 9. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| "cannot be opened because the developer cannot be verified" | quarantine attribute (`xattr -l`) | signed with Developer ID (`codesign -dv`) | notarized (`spctl -a -vv -t install` / notarytool log) |
| Defender deletes the binary | unsigned | packer/onefile build | submit false positive with signed build |
| `GLIBC_2.xx not found` | built on a too-new distro | ship musl build | build in older container |
| npm wrapper: "platform package missing" | `--omit=optional` / foreign lockfile | `os`/`cpu`/`libc` fields | platform packages published at same version |
| `brew upgrade` breaks after self-update | tool replaced its own binary | detect install method | print `brew upgrade tool` instead |
| SEA binary crashes on another OS | code cache/snapshot from build OS | `executable` not the target platform's node | macOS signature invalid after injection |
| Notarized CLI blocked offline | bare binary cannot be stapled | ship in a stapled `.pkg` | quarantine on a browser download |
| Version shows `dev` in release | ldflags not applied | build from dirty tree | tag not fetched in CI (`fetch-depth: 0`) |

## Sources
- Node.js single executable applications (v26.15.1 docs): https://nodejs.org/api/single-executable-applications.html
- Deno compile: https://docs.deno.com/runtime/reference/cli/compile/
- Apple, customizing the notarization workflow (stapling, 75/day): https://developer.apple.com/documentation/security/customizing-the-notarization-workflow
- Bun single-file executables: https://bun.com/docs/compiler/executables
- GoReleaser v2.18 announcement: https://goreleaser.com/blog/goreleaser-v2.18/
- dist (cargo-dist) installers: https://axodotdev.github.io/cargo-dist/book/installers/
