# Bazel 9, Buck2 and hermetic builds

> Read when: adopting, migrating or fixing Bazel (`MODULE.bazel`, `BUILD.bazel`, `.bazelrc`, `.bazelversion`), moving off WORKSPACE, rules_js/rules_python/rules_go/rules_oci, toolchains, remote cache or remote execution, cache misses, Buck2 or Pants evaluation. Verified: 2026-12-19 (Bazel 9.0 LTS blog, 2026-01-20).

## 1. When Bazel (or Buck2) pays off
Pays: polyglot repos (Go + TS + Python + C++), hundreds to thousands of targets, slow toolchains (C++, protobuf codegen), need for remote execution, strict reproducibility/compliance. Does not pay: a single-language repo where Turborepo/Nx/Cargo/Go already cache well, a team without someone to own the build. Budget: rules maintenance, IDE integration, onboarding.

## 2. Bazel 9 realities
- WORKSPACE support code is removed in 9.0 (disabled by default since 8.0): every external dependency comes through Bzlmod (`MODULE.bazel`, `bazel_dep`, module extensions, `use_repo`).
- Built-in language rules have moved to Starlark modules; C++ rules now live in `rules_cc` (load them explicitly). Expect `load("@rules_cc//cc:defs.bzl", "cc_library")` everywhere.
- 9.x is the LTS line (9.4.0 latest tag, Dec 2026; 10 still only in rolling `10.0.0-pre` builds); pin with `.bazelversion` and Bazelisk (1.28) so every machine runs the same version.
- Migration from WORKSPACE: list repos (`bazel query //external:*` on the old version), map each to a Bazel Central Registry module (`bazel_dep`), wrap the rest in module extensions or `http_archive` via `use_repo_rule`, run `bazel mod tidy`, delete WORKSPACE files; the official migration guide covers the tooling.

## 3. MODULE.bazel hygiene
```starlark
module(name = "acme", version = "0.0.0")

bazel_dep(name = "rules_go", version = "<x.y.z>")
bazel_dep(name = "gazelle", version = "<x.y.z>")
bazel_dep(name = "aspect_rules_js", version = "<x.y.z>")
bazel_dep(name = "rules_python", version = "<x.y.z>")
bazel_dep(name = "rules_oci", version = "<x.y.z>")

go_deps = use_extension("@gazelle//:extensions.bzl", "go_deps")
go_deps.from_file(go_mod = "//:go.mod")
use_repo(go_deps, "com_github_google_uuid")

http_archive = use_repo_rule("@bazel_tools//tools/build_defs/repo:http.bzl", "http_archive")
http_archive(
    name = "some_sdk",
    urls = ["https://example.com/sdk-1.2.3.tar.gz"],
    integrity = "sha256-<base64>",
    strip_prefix = "sdk-1.2.3",
)
```
- Every download has `integrity`/`sha256`; git overrides use a `commit`, never a branch.
- Commit `MODULE.bazel.lock`; CI runs with `--lockfile_mode=error` so resolution drift fails instead of silently changing.
- Language package managers stay the source of truth: `go.mod` (gazelle `go_deps`), `pnpm-lock.yaml` (rules_js `npm_translate_lock`), `requirements_lock.txt`/`uv.lock` export (rules_python `pip.parse`).

## 4. BUILD hygiene
- Small targets (one package/directory per library), explicit `deps`, `visibility` as narrow as possible (`//services/billing:__subpackages__`); default `package(default_visibility = ["//visibility:private"])`.
- Generate BUILD files where possible: Gazelle for Go and Python (rules_python gazelle plugin), aspect's configure for JS/TS; run it in CI and fail on diff.
- Tests tagged by size (`size = "small|medium|large"`) and flakiness handled with `flaky = True` only temporarily; `--flaky_test_attempts` in CI with a report.
- No `glob(["**/*"])` across packages; no `genrule` calling network or reading `$HOME`.

## 5. Hermeticity: the rules that make caching trustworthy
| Leak | Symptom | Fix |
|---|---|---|
| Host toolchain (system gcc/python/node) | cache misses between machines; "works on my machine" | registered hermetic toolchains (rules_cc toolchains, rules_python interpreters, rules_nodejs/rules_js node toolchain) |
| Env vars | different action keys on CI vs laptop | `--incompatible_strict_action_env`; pass needed vars explicitly with `--action_env` in a named config |
| Timestamps/absolute paths in outputs | non-reproducible artifacts | stamping only in release config (`--stamp` + `--workspace_status_command`), path remapping flags |
| Network in actions | flaky builds, poisoned cache | sandboxing (`linux-sandbox`), `--sandbox_default_allow_network=false` with `requires-network` tags only where justified, fetch only in repository rules |
Debug a miss: run the same target twice (or on two machines) with `--execution_log_compact_file=exec.log`, then compare with the execution log parser; `bazel aquery 'mnemonic("GoCompile", //svc/...)'` shows action inputs and env.

## 6. `.bazelrc` structure
```
common --enable_platform_specific_config
build --incompatible_strict_action_env
build --disk_cache=~/.cache/bazel-disk
build --remote_cache=grpcs://cache.example.com
build --remote_upload_local_results=false        # laptops read only
build:ci --remote_upload_local_results=true      # CI is the trusted writer
build:ci --remote_download_toplevel              # Build without the Bytes
build:ci --lockfile_mode=error
test --test_output=errors
try-import %workspace%/user.bazelrc
```
Credentials via `--credential_helper` or `--remote_header` from env, never committed. Separate cache instances (or instance names) per trust level: main-branch CI, PR CI, developers.

## 7. Remote execution
- Remote Execution API (REAPI) implementations: BuildBuddy, EngFlow, NativeLink, Buildbarn, bazel-remote (cache only). Buck2 speaks the same API.
- Needs fully hermetic toolchains and platform definitions (`--extra_execution_platforms`, `exec_properties` for container image).
- Gains: parallelism far beyond one machine, shared action cache, consistent environment. Costs: infra, debugging remote failures (`--remote_grpc_log`), egress for large outputs (use Build without the Bytes).

## 8. Containers with rules_oci
- Build images from layers (`pkg_tar` of binaries) on a pinned base (`oci.pull` with digest in `MODULE.bazel`), push with `oci_push`; no Docker daemon needed, reproducible digests.
- Multi-arch via platforms and transitions; sign/attest in the release pipeline (`ci-cd-release`).

## 9. Buck2 and Pants
| | Bazel 9 | Buck2 | Pants 2 |
|---|---|---|---|
| Language of rules | Starlark | Starlark (rules fully in prelude) | Python plugins |
| Strength | ecosystem, BCR, IDE plugins, LTS | fast core (Rust), single incremental graph (DICE), REAPI | Python/JVM/Go with dependency inference, little BUILD boilerplate |
| Weakness | complexity, rules churn across majors | smaller open-source ecosystem, fewer ready rules | fewer languages than Bazel |
| Pick when | polyglot at scale, need ecosystem | you can invest in rules and want speed | Python-heavy monorepo wanting fine-grained caching without hand-written BUILD files |

## 10. Adoption plan that survives
1. Start with one language and one slow path (protobuf codegen, Go services); keep existing tools for the rest.
2. Generate BUILD files; enforce "BUILD up to date" in CI.
3. Turn on disk cache, then remote cache (CI writes), then measure hit rate and p50 CI time before expanding.
4. Hermetic toolchains before remote execution.
5. Own it: a named build owner (a team once the repo is large), a weekly cache-health dashboard (hit rate, slowest actions, flaky tests).
