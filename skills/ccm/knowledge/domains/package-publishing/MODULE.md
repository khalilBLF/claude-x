# Package publishing

> Load when: releasing a library or CLI to a registry: `npm publish`/`npm stage publish`, `pnpm publish`, `changeset publish`, `uv publish`/`twine`, `pypa/gh-action-pypi-publish`, `cargo publish`, `dotnet nuget push`, Maven Central, Go module tags; `package.json` `exports`/`types`/`files`, dual ESM/CJS, `.d.ts`, `pyproject.toml` metadata, semver bumps, deprecate/yank/unpublish/retract, provenance, trusted publishing. Skip when: deploying an app (`devops-cloud`), consuming or auditing dependencies (`supply-chain-security`). Pairs with: `supply-chain-security`, `devops-cloud`, `git`, `languages`. Verified: 2026-12-21.

## Inspect first
1. What ships: `npm pack --dry-run`, `unzip -l dist/*.whl`, `cargo package --list`, the `.nupkg` contents. Look for `.env`, tests, fixtures, stray source maps.
2. Entry points: `package.json` `type`, `main`, `module`, `types`, `exports`, `bin`, `engines`, `peerDependencies`, `sideEffects`; `pyproject.toml` `[project]` (`requires-python`, `license`, `dependencies`, `scripts`); `Cargo.toml` `rust-version`, `include`/`exclude`, features.
3. Who can publish today: registry maintainers list, token type (classic, granular, bypass-2FA, stage-only), trusted publishers configured, package setting "require 2FA and disallow tokens".
4. Release workflow: trigger (tag, release, `workflow_dispatch`), `permissions:` (`id-token: write`?), protected environment with reviewers, build and publish in separate jobs, secrets named `NPM_TOKEN`/`PYPI_API_TOKEN`/`NUGET_API_KEY`.
5. Version source (Changesets, release-please, semantic-release, `cargo-release`, hatch-vcs) and the oldest runtime CI really tests.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Credentials | Trusted publishing (OIDC) on every registry that has it: npm, PyPI, crates.io, NuGet, RubyGems | Maven Central (Portal user token + GPG), private registries, self-hosted runners (npm trusted publishing needs GitHub-hosted, GitLab.com shared or CircleCI cloud runners) |
| npm release gate | Trusted publisher allowed to `npm stage publish` only; a maintainer approves with 2FA (`npm stage approve` or the web UI; batch approval for monorepos since 2026-11-30) | direct `npm publish` from OIDC only for solo, low-risk packages |
| npm toolchain in the publish job | npm 12 (12.2.3; needs Node ^22.22.2, ^24.15.0 or >= 26); floors: 11.5.1 for trusted publishing, 11.15.0 for staged, Node >= 22.14.0 | none: older npm silently falls back to token auth or fails |
| Package setting after OIDC works | "Require two-factor authentication and disallow tokens" (npm); "Trusted Publishing Only" (crates.io) | a documented break-glass owner account with hardware 2FA |
| Provenance | Automatic with npm trusted publishing (public repo + public package); PyPI attestations automatic with `pypa/gh-action-pypi-publish` | private source repo: npm generates none; say so in release notes |
| New JS library format | ESM-only, `"type": "module"`, `exports` with `types` + `default`, `engines: { "node": "^20.19.0 \|\| >=22.12.0" }` | dual ESM/CJS only for consumers stuck on CJS tooling that cannot `require(esm)` (open `exports-and-types.md`) |
| JS build and check | `tsc` for pure TS libs (bundler only to emit two formats); `publint` + `attw --pack` in CI | |
| Python build | PEP 517 backend (hatchling, setuptools >= 77, uv_build), sdist + wheels, PEP 639 `license = "MIT"` expression + `license-files` | compiled extensions: cibuildwheel matrix |
| Breaking-change check | `cargo-semver-checks`, `attw`/API Extractor, `japicmp`/revapi (JVM), .NET package validation (`EnablePackageValidation`) | |
| Versioning | SemVer 2.0 with an explicit public API definition; Changesets for JS monorepos, release-please for single packages | CalVer for apps/tools with no API contract |

## Rules
1. Build once in an unprivileged job, upload the artifact, publish it in a separate job that holds `id-token: write` and runs in a protected environment; never build inside the publish job (the PyPA guide calls it unsupported) and never publish from `pull_request_target`/`workflow_run` (crates.io blocks both for trusted publishing).
2. Delete long-lived registry tokens once OIDC works, then flip the package to "disallow tokens": CI tokens are what the 2025 Shai-Hulud npm worms harvested and replayed (see `supply-chain-security`). npm bypass-2FA granular tokens are expected to lose direct publish around January 2027 (stage only).
3. Publish from a clean, tagged commit: CI checks `git status --porcelain` is empty and the tag equals the manifest version; no `--allow-dirty`, no local laptop publishes for release lines.
4. Ship an allowlist, not a denylist: `files` in `package.json`, `include` in `Cargo.toml`, hatch `[tool.hatch.build.targets.sdist] include`; inspect the dry-run list in review. `.npmignore` replaces `.gitignore` when present and is how secrets leak.
5. `exports` is the public API: anything not exported is private, adding an export is minor, removing or moving one is major, and `"types"` is the first condition in every branch.
6. Peer dependencies are ranges (`^18 || ^19`), never exact pins; widen them deliberately and test the lowest and highest in CI.
7. Raising the minimum runtime (`engines.node`, `requires-python`, `rust-version`, target frameworks) is a major for libraries unless a documented MSRV/runtime policy says otherwise (Rust crates often bump MSRV in minors: state yours).
8. Prereleases never become `latest`: `npm publish --tag next` (npm requires an explicit tag for prerelease versions, staged or not), PEP 440 `1.2.0rc1`, Cargo `1.2.0-rc.1`; promote with `npm dist-tag add pkg@x latest`.
9. Never reuse a version: registries are append-only (npm, PyPI, crates.io, Maven Central, NuGet). Fix forward with a patch; yank/deprecate the bad one with a reason that names the fixed version.
10. A security fix gets a release, a GitHub Security Advisory (CVE request) and backports to every major `SECURITY.md` supports.
11. Lock the release toolchain like production code: action SHAs (`devops-cloud`), `npm ci`/`uv sync --locked`, no `npx pkg@latest` in publish jobs.

**Expert moves.** (a) Stage, then approve: CI can be fully compromised and still cannot ship a version without a human 2FA tap. (b) Verify the artifact you are about to approve: `npm stage download <id>` and diff its file list against the previous release; a sudden new `preinstall` or bundled binary is the red flag. (c) Run `attw --pack` and `publint` against the packed tarball, not the source tree. (d) Check the published result from a clean consumer project (Node CJS, Node ESM, a bundler, TS `moduleResolution: node16` and `bundler`) before announcing. (e) Ship one format when you can: since Node 20.19/22.12 `require()` loads ESM without top-level await, so dual builds mostly buy hazards. (f) Configure the trusted publisher with the environment name too; npm configs created after 2026-09-03 allow `npm stage publish` by default (`npm publish` is opt-in), and any new config must complete a publish within 2 days or it expires.

## Patterns
**npm: OIDC + staged publish (GitHub Actions).**
```yaml
on: { push: { tags: ['v*'] } }
permissions: {}
jobs:
  build:
    runs-on: ubuntu-latest
    permissions: { contents: read }
    steps:
      - uses: actions/checkout@<sha> # vX
        with: { persist-credentials: false }
      - uses: actions/setup-node@<sha> # vX
        with: { node-version: 24, cache: npm }
      - run: npm ci && npm test && npm pack
      - uses: actions/upload-artifact@<sha> # vX
        with: { name: tarball, path: '*.tgz' }
  publish:
    needs: build
    runs-on: ubuntu-latest
    environment: npm            # required reviewers
    permissions: { id-token: write, contents: read }
    steps:
      - uses: actions/setup-node@<sha> # vX
        with: { node-version: 24, registry-url: 'https://registry.npmjs.org' }
      - run: npm install -g npm@^12      # >= 11.15.0 for stage publish
      - uses: actions/download-artifact@<sha> # vX
        with: { name: tarball }
      - run: tar xzf ./*.tgz && cd package && npm stage publish --ignore-scripts  # packs cwd; 2FA approval
```
No `NODE_AUTH_TOKEN`. `repository.url` must match the GitHub repo exactly; npm validates the config only at publish time.

**PyPI.** Build job: `python -m build` (or `uv build`), upload `dist/`. Publish job: `environment: pypi`, `permissions: { id-token: write }`, `uses: pypa/gh-action-pypi-publish@<sha>`; no `password:`. Attestations (PEP 740) are generated and uploaded by default.

**crates.io.** First release by hand; then configure the trusted publisher; job: `id-token: write`, `uses: rust-lang/crates-io-auth-action@v1` (`id: auth`), `cargo publish` with `CARGO_REGISTRY_TOKEN: ${{ steps.auth.outputs.token }}`; the post step revokes the token.

**NuGet.** `uses: NuGet/login@v1` with `user:` = nuget.org profile name (not email), then `dotnet nuget push … --api-key ${{ steps.login.outputs.NUGET_API_KEY }}`; the key lives 1 hour. Classic API keys: 30-day cap for new keys since 2026-08-17.

**Maven Central.** OSSRH is gone (EOL 2025-06-30). `org.sonatype.central:central-publishing-maven-plugin` (0.12.0 seen 2026-10) with `publishingServerId` = `settings.xml` server holding the Portal user token; every file needs `.asc` signature plus `.md5`/`.sha1`; `-sources.jar` and `-javadoc.jar` per jar; POM needs name, description, url, license, developers, scm. `autoPublish` defaults to false: keep it false and release from the Portal after checking the deployment.
## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| `E404`/`ENEEDAUTH` on `npm publish` with OIDC | npm < 11.5.1, missing `id-token: write`, `repository.url` mismatch, workflow filename or environment differs from the config | upgrade npm in the job, match the config exactly, check both caller and called workflow permissions |
| `npm publish` rejected with a stage-only token | token is "Read and write (stage only)" | `npm stage publish`, then approve |
| Published package missing `dist/` | `files` omits it or build not run before `pack` | `prepack` build script; inspect `npm pack --dry-run` in CI |
| `.env` or secrets inside the tarball | no `files`, or `.npmignore` shadowing `.gitignore` | `files` allowlist; rotate the secret; deprecate and patch |
| TS: "Could not find a declaration file" though `.d.ts` ships | `types` not first in `exports`, or no `types` for the `import` branch | `types` first per branch; `attw --pack` |
| `ERR_REQUIRE_ESM` / `exports is not defined` | CJS build emitted as `.js` inside `"type": "module"` | emit `.cjs` (or nested `package.json` `{"type":"commonjs"}`), or go ESM-only |
| Two copies of a singleton (`instanceof` fails) | dual package hazard | ESM-only, or CJS wrapper re-exporting the ESM build |
| PyPI metadata errors on `License-Expression` | old backend for PEP 639 fields | setuptools >= 77 / current hatchling; `twine check dist/*` |
| PyPI `invalid-publisher` | environment or workflow filename differs from the publisher config | fix the config or workflow, not with a token |
| Maven Central deployment stuck "FAILED" | missing signatures, javadoc/sources jars or POM fields | read the Portal validation errors; add the plugin goals |
| Go users still get the broken version | tag deleted, proxy cached it | `retract` in `go.mod` + new patch tag |

## Security
Supply-chain intake and SBOM/provenance verification live in `supply-chain-security`; CI hardening in `devops-cloud`. Publisher-side:
- Hardware-key 2FA for every maintainer; remove inactive maintainers; keep the maintainer email's domain renewed (expiry = takeover path).
- Install scripts (`preinstall`/`install`/`postinstall`, implicit `node-gyp`) do not run by default for consumers on npm 12 (`allowScripts` off, git and remote-tarball deps refused) or pnpm 10+: a library that needs one breaks on install. Ship prebuilt binaries as optional per-platform packages; if a script is unavoidable, document `npm approve-scripts`.
- A compromised release: deprecate (npm) / yank (PyPI, crates.io) immediately, publish a clean patch, file an advisory, rotate every credential the publish job could reach, then investigate (`lifecycle-semver.md`).

## Performance
- Tarball size is every consumer's install time: drop tests, fixtures, docs images; `sideEffects: false` only when true.
- Never bundle dependencies into a library (consumers get duplicates). Ship wheels per platform (abi3 cuts the C-extension matrix) so installs never compile.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Contents | `npm pack --dry-run`, `unzip -l dist/*.whl`, `tar tzf dist/*.tar.gz`, `cargo package --list` | no secrets/tests; expected entry files present |
| Exports/types | `npx publint` and `npx @arethetypeswrong/cli --pack .` | no errors |
| Metadata | `twine check dist/*`; `cargo publish --dry-run`; `dotnet pack` with `EnablePackageValidation` | PASS/FAIL |
| API break | `cargo semver-checks`, `attw`, `japicmp` against last release | break without major bump = FAIL |
| Consumer smoke | install the packed tarball into fresh CJS, ESM, TS (`node16`, `bundler`) projects and import it | PASS/FAIL |
| Workflow | `actionlint`, `zizmor` on the release workflow | high finding = FAIL |
| Provenance after release | `npm audit signatures` in a consumer; PyPI project page shows the attestation; `gh attestation verify` for release assets | missing where expected = FAIL |
| Probes | `kit/probe.mjs . --domain package-publishing` | high hit = FAIL until fixed |
Never publish for real to verify: `--dry-run`, TestPyPI, or a staged version left unapproved.

## Review checklist
- [ ] Separate build and publish jobs; publish job has `id-token: write`, a protected environment, no registry token secrets.
- [ ] Registry set to disallow tokens / trusted-publishing-only after the first OIDC release.
- [ ] `files`/`include` allowlist; dry-run list reviewed.
- [ ] `exports` with `types` first; `attw` and `publint` clean.
- [ ] Peer deps are ranges; runtime floor documented; floor raise = major (or policy says otherwise).
- [ ] Version from tag matches manifest; prereleases on a non-`latest` tag.
- [ ] Changelog entry and migration note for every breaking change.

## Go deeper
- `exports-and-types.md`: open for `package.json` `exports` design, ESM-only vs dual builds, `require(esm)`, conditions order, `.d.ts`/`.d.cts`, TS `moduleResolution`, `sideEffects`, CLIs with `bin`, JSR.
- `release-pipelines.md`: open for full release workflows per registry (npm staged + Changesets, PyPI + uv, crates.io, NuGet, Maven Central, RubyGems, Go), monorepo releases, provenance checks, private registries.
- `lifecycle-semver.md`: open for what counts as breaking per ecosystem, deprecate/yank/unpublish/retract rules, name squatting and transfers, security releases and backports, compromised-release runbook.

## Sources
- https://docs.npmjs.com/trusted-publishers
- https://docs.npmjs.com/staged-publishing
- https://github.blog/changelog/2026-09-18-stage-only-npm-tokens-for-safer-automation
- https://github.blog/changelog/2026-11-30-npm-batch-approval-releases-for-staged-packages
- https://github.blog/changelog/2026-07-08-npm-install-time-security-and-gat-bypass2fa-deprecation
- https://packaging.python.org/en/latest/guides/publishing-package-distribution-releases-using-github-actions-ci-cd-workflows/
- https://docs.pypi.org/attestations/producing-attestations/
- https://blog.rust-lang.org/2025/07/11/crates-io-development-update-2025-07
- https://blog.rust-lang.org/2026/01/21/crates-io-development-update
- https://learn.microsoft.com/nuget/nuget-org/trusted-publishing
- https://devblogs.microsoft.com/dotnet/strengthening-nuget-supply-chain-security-reducing-api-key-lifetime/
- https://central.sonatype.org/publish/requirements/
- https://central.sonatype.org/publish/publish-portal-maven
- https://joyeecheung.github.io/blog/2025/12/30/require-esm-in-node-js-from-experiment-to-stability/
