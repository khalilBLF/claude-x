# Yocto and Buildroot in practice, cross-compiling

> Read when: building or changing a custom device image (Yocto layers/recipes, Buildroot defconfigs/packages), picking between them, upgrading releases, speeding up builds, producing SBOMs, or cross-compiling apps for the target. Verified: 2026-12-19.

## 1. Choosing
| Question | Yocto | Buildroot |
|---|---|---|
| Image size / scope | Any, including package feeds and multiple images/machines | Small single-purpose firmware, one image |
| Learning curve | Steep (BitBake, layers, overrides) | Gentle (Kconfig + Makefiles) |
| Incremental rebuilds | Excellent (sstate, hash equivalence) | Full rebuild after toolchain/config changes |
| Vendor BSPs | Most SoC vendors ship Yocto layers | Some boards have defconfigs |
| Package management on device | Optional (rpm/deb/ipk) | None (image is the unit) |
| Support lifetime | LTS every 2 years, 4 years of support (Scarthgap 5.0 to Apr 2028, Wrynose 6.0 to Apr 2030) | 2025.02 is LTS with 3 years of support; next LTS 2027.02 (`buildroot.org/lts.html`) |
| SBOM/CVE | Built in (SPDX 3.0, `sbom-cve-check` in 6.0) | `make legal-info`, `pkg-stats` CVE report |
Rule of thumb: Buildroot if one engineer owns a small appliance image; Yocto if several products, vendor BSP layers, long support, or compliance reporting.

## 2. Yocto releases (2026)
- 6.0 Wrynose (LTS, 2026-05-13, supported to 2030-04-30): Linux 6.18 LTS, GCC 15.2, glibc 2.43, LLVM 22.1, Go 1.26, Rust 1.94; new `bitbake-setup` tool for fetching layers/creating build dirs; BitBake configuration fragments managed by `bitbake-config-build`; easier Clang builds (`PREFERRED_TOOLCHAIN_TARGET`); `sbom-cve-check` replaces the `cve-check` class; SPDX 3.0 with initial PURLs; systemd is the default init for nodistro and non-Poky distros (Poky keeps sysvinit); OpenSSL disables TLS 1.0/1.1 by default. Host build guidance grew to 32 GB RAM / 140 GB disk (LLVM).
- 6.1 Blacksail (2026-10-20, non-LTS, to 2027-04-30). 5.3 Whinlatter and 5.2 Walnascar are end of life. Kirkstone 4.0 LTS ended 2026-04-27 (last 4.0.35): many vendor BSPs still ship on it, so a "supported" BSP can be community-EOL; ask the vendor for its patch policy or plan the port. Point releases at 2026-12: 6.0.5, 5.0.22.
- Products: Wrynose for new work; Scarthgap if your vendor BSP is not ported yet, with a migration plan before April 2028.

Upgrade traps:
- Every layer declares `LAYERSERIES_COMPAT_<layer> = "wrynose"`; a vendor layer that does not is not tested on that release.
- Init changes: a custom distro not derived from Poky now gets systemd by default; images that relied on sysvinit scripts need units or an explicit `INIT_MANAGER`.
- `cve-check` users switch to `sbom-cve-check`; CI jobs parsing old JSON reports break.
- Override syntax (`:append`, `:remove`, `:${PN}`) has been mandatory since 3.4 Honister: old `_append` recipes from blogs fail.
- TLS 1.0/1.1 off: old devices/servers your device talks to may stop handshaking.

## 3. Recipe and layer practice
- One product layer (`meta-<company>`) with `conf/layer.conf`, a distro conf, machine confs/bbappends, image recipes; never edit Poky/vendor layers in place: `.bbappend` in your layer.
- Pin: `SRCREV` per git source (never `${AUTOREV}` in release builds), layer commits in a manifest (kas YAML, repo manifest, or `bitbake-setup` config), `PREFERRED_VERSION` where several exist.
- Licenses: every recipe has `LICENSE` + `LIC_FILES_CHKSUM`; set `INCOMPATIBLE_LICENSE` (e.g. GPL-3.0 family) if the product forbids it, before shipping, not after.
- Kernel: config changes as fragments (`SRC_URI += "file://myfeature.cfg"`), device tree as `.dts`/overlay files in `SRC_URI` with `KERNEL_DEVICETREE`; patch series via `devtool modify virtual/kernel` then `devtool finish`.
- App development loop: `devtool add <name> <src-url>` / `devtool modify <recipe>` / `devtool build` / `devtool deploy-target <recipe> root@device`, then `devtool finish` into your layer.
- Debugging recipes: `bitbake -e <recipe> | grep ^VAR=` (final value and where set: drop the grep to see history), `bitbake-layers show-appends`, `bitbake-layers show-recipes`, `oe-pkgdata-util find-path /usr/bin/x`.
- Image features: production images without `debug-tweaks` (older releases) or `allow-empty-password`/`empty-root-password`/`allow-root-login` (newer); add `read-only-rootfs`; set root password hash with `EXTRA_USERS_PARAMS` or no root login at all.
- `buildhistory` (`INHERIT += "buildhistory"`) commits image contents per build: diff package lists and sizes in PR review.

## 4. Build speed and CI
- Share `DL_DIR` (sources) and `SSTATE_DIR` across builds; serve sstate over HTTP (`SSTATE_MIRRORS`) to CI and developers; run a hash equivalence server (`BB_HASHSERVE`) so unchanged outputs are reused even when inputs hash differently.
- `INHERIT += "rm_work"` saves tens of GB of disk on full image builds.
- Parallelism: `BB_NUMBER_THREADS` and `PARALLEL_MAKE` default to CPU count; RAM is the usual limit (LLVM, Chromium, Qt WebEngine need several GB per job): lower parallelism instead of swapping.
- First build of a full image: hours; with warm sstate: minutes. Cache misses after a release upgrade are expected.
- Reproducibility: Yocto aims for reproducible builds; verify by building twice in different paths and comparing package hashes for your own recipes.

## 5. Buildroot practice
- Versions: pick the LTS (`2025.02.x`, 2025.02.21 at 2026-12; the first release of every odd year is LTS and since 2025.02 gets three years); upgrade at the next LTS (2027.02). Quarterly releases (e.g. 2025.11, 2026.02) are for new packages, with roughly a few months of fixes.
- Keep your config out of tree: `BR2_EXTERNAL=/path/to/br2-external make <board>_defconfig`; external tree holds `configs/`, `package/`, `board/`, overlays, post-build scripts.
- Save config with `make savedefconfig` (minimal, diffable); `make linux-menuconfig` + `make linux-update-defconfig` for kernel config.
- Rootfs customisation: `BR2_ROOTFS_OVERLAY` directories, `BR2_ROOTFS_POST_BUILD_SCRIPT` (runs before image creation), `BR2_ROOTFS_POST_IMAGE_SCRIPT` (genimage for partition layouts).
- Root password: default is empty. Set `BR2_TARGET_GENERIC_ROOT_PASSWD` (hashed with `BR2_TARGET_GENERIC_PASSWD_METHOD`) or disable root login, and do not leave `BR2_TARGET_GENERIC_ROOT_PASSWD=""` in a shipped defconfig.
- Rebuild rules: package change -> `make <pkg>-rebuild all`; toolchain/arch/libc change -> `make clean all` (Buildroot does not track these dependencies).
- `make legal-info` collects licenses and sources for compliance; `make pkg-stats` reports versions and known CVEs.

## 6. Cross-compiling apps
| Language | Recommended path | Traps |
|---|---|---|
| C/C++ | Yocto SDK: `bitbake <image> -c populate_sdk`, install, `source environment-setup-<arch>-...`, then `$CC`/CMake toolchain file; Buildroot: `make sdk` or `output/host/bin/<tuple>-gcc` | Linking against host libraries; mixing sysroots |
| Go | `CGO_ENABLED=0 GOOS=linux GOARCH=arm64` (or `GOARCH=arm GOARM=6/7`) | cgo needs the target C toolchain; GOARM=7 binaries crash on ARMv6 |
| Rust | `rustup target add aarch64-unknown-linux-gnu` + linker from the SDK in `.cargo/config.toml`; or `cross`; or musl targets for static binaries | glibc version newer than target -> `GLIBC_x not found`; use the target sysroot |
| Python | Pure Python: copy; native wheels: build in the image (Yocto recipe/`python3-*` packages) or in an emulated arm64 container | Wheels built on desktop x86 are useless; pip on device fills flash and needs a compiler |
| Node | Prebuilt arm64 Node in the image; native modules built for the target ABI | `node-gyp` on device is slow and needs build tools |
| Containers | `docker buildx build --platform linux/arm64` (QEMU emulation is slow; native arm64 CI runners are much faster) | Image arch mismatch: `exec format error` |
Target triplets to know: Pi 3/4/5/Zero 2 64-bit OS -> `aarch64-linux-gnu`; 32-bit Raspberry Pi OS -> armhf built for ARMv6 + VFP (runs on Pi Zero/1), whereas Debian's armhf is ARMv7.

## 7. Symptom -> first checks
| Symptom | First checks |
|---|---|
| `do_fetch` fails in CI only | `DL_DIR` mirror, `BB_NO_NETWORK`, `SRCREV` exists on the branch, proxy |
| `do_compile` failure after upgrade | Recipe `PV` vs patch fuzz, GCC 15 new errors (implicit declarations, C23 defaults), `devtool modify` to iterate |
| Image too big | `buildhistory` image `installed-package-sizes.txt`, `IMAGE_INSTALL` pulling `packagegroup-*`, debug packages (`-dbg`) in image |
| Package missing on device | `IMAGE_INSTALL:append = " pkg"` (leading space), RDEPENDS of the right package (`${PN}` vs `${PN}-lib`), `oe-pkgdata-util list-pkgs` |
| QA error `installed-vs-shipped` | Files installed but not in any `FILES:${PN}*` |
| Buildroot change not taking effect | Needs `<pkg>-dirclean`/full rebuild (Kconfig option changes are not tracked) |

## Sources
- https://endoflife.date/yocto (release dates and support ends)
- https://www.cnx-software.com/2026/05/14/yocto-project-6-0-wrynose-released-with-linux-6-18-lts/ (Wrynose contents)
- https://buildroot.org/lts.html (Buildroot LTS policy)
- Buildroot tags (2025.02.21, 2026.11): https://github.com/buildroot/buildroot
Facts only; prose is original.
