# Release pipelines per registry

> Read when: writing or fixing the CI workflow that versions, builds and publishes a package; moving from tokens to trusted publishing; monorepo releases; private registries. Verified: 2026-12-19.

## 1. The shape every pipeline shares
```
trigger (tag push / release PR merge / workflow_dispatch with an input version)
  -> verify job      : lint, test matrix (oldest + newest runtime), API-break check
  -> build job       : clean checkout, lockfile install, build once, pack, upload artifact (+ SBOM)
  -> publish job     : environment with required reviewers, id-token: write, download artifact, publish, no checkout of untrusted code
  -> post-publish    : smoke install from the registry, attest/verify, GitHub release notes
```
Hard edges:
- `permissions: {}` at the top; `id-token: write` only on the publish job. For reusable workflows the permission must be granted in both the caller and the called workflow (npm documents this; it holds for GitHub OIDC generally).
- The trusted-publisher config on the registry names the repository, the workflow **file name** and (optionally) the **environment**. Renaming `release.yml` silently breaks publishing; set the environment so a different workflow in the same repo cannot publish.
- Tag protection / rulesets on `v*` so only maintainers create release tags; immutable releases (GitHub, GA 2025-10-28) lock release assets and the tag.
- One publish job per registry; if npm and PyPI both publish, fail the whole release if either fails before announcing.

## 2. npm
**Single package, Changesets or release-please.** Release PR merges -> tag -> publish job:
- npm >= 11.5.1 for OIDC, >= 11.15.0 for `npm stage`; Node >= 22.14.0. Current npm is 12.x (12.2.3, Node ^22.22.2/^24.15.0/>=26); its install-time defaults (scripts, git and remote deps off) do not change publishing. `actions/setup-node` with `registry-url` writes an `.npmrc`; with OIDC there is no token to pass.
- Stage instead of publish (`npm stage publish`); the approver runs `npm stage list`, `npm stage view <id>`, `npm stage download <id>`, checks the file list and scripts, then `npm stage approve <id>` (2FA) or approves on npmjs.com. Monorepos: Staged Publishing Plans batch up to 100 versions (one per package) behind one 2FA approval, so siblings go live together (2026-11-30).
- `npm stage publish` packs the current directory and refuses `"private": true`; it shares the version index with published versions (a staged version number is taken).
- Provenance is automatic for public repo + public package with trusted publishing; private repos get none; CircleCI gets none.
- Granular tokens: if you must keep one, make it "Read and write (stage only)"; npm targets January 2027 for removing direct publish with bypass-2FA tokens.

**pnpm/Yarn workspaces.** `pnpm publish -r` and `changeset publish` call the registry per package; confirm the tool's OIDC/stage support in its current docs before relying on it (pnpm 12 documents `pnpm stage approve` for batch approval with one OTP; npm's docs document only the npm CLI as an OIDC/stage client), otherwise pack per package and stage with npm.

**Dist-tags.** `latest` only for stable; `next`, `beta`, `canary` for the rest. Managing dist-tags over OIDC needs npm >= 11.21.0 (or 12.2.0) and the "Allow npm dist-tag" option, which is off by default.

## 3. PyPI
- Build job: `python -m build` or `uv build`; `twine check dist/*`; upload `dist/` artifact.
- Publish job: `environment: pypi` with required reviewers (the PyPA guide asks for manual approval on every run), `permissions: { id-token: write }`, `pypa/gh-action-pypi-publish` pinned by SHA; attestations generated automatically. TestPyPI in a separate job/environment (`repository-url: https://test.pypi.org/legacy/`), no approval needed.
- `uv publish` also supports trusted publishing from GitHub Actions; use it when the whole toolchain is uv.
- Trusted publishers exist for GitHub Actions, GitLab CI/CD, Google Cloud and ActiveState; attestations are produced for GitHub, GitLab and Google Cloud identities.
- "Pending publisher" lets the first release of a new project use OIDC (no manual first upload).
- Delete `PYPI_API_TOKEN`/`TEST_PYPI_API_TOKEN` secrets after migrating and revoke them on PyPI.
- Wheels with C/Rust code: `cibuildwheel` (or `maturin-action`) matrix in the build stage, then one publish job collecting all artifacts; never publish from each matrix leg (partial releases).

## 4. crates.io
- First version by hand (`cargo publish` locally with a scoped token), then add the trusted publisher (GitHub or, since 2026-01, GitLab.com) and enable "Trusted Publishing Only".
- Job: `permissions: { id-token: write }`, optional `environment: release`, `rust-lang/crates-io-auth-action@v1` (`id: auth`) then `cargo publish` with `env: CARGO_REGISTRY_TOKEN: ${{ steps.auth.outputs.token }}`. The action revokes the token in its post step.
- `pull_request_target` and `workflow_run` cannot trigger trusted publishing.
- Workspaces: publish in dependency order (`cargo publish --workspace` in recent Cargo handles ordering; otherwise `cargo-release` / `release-plz`). Run `cargo semver-checks` in the verify job.

## 5. NuGet
- nuget.org trusted publishing: policy with repository owner, repository, workflow file name, optional environment; `NuGet/login@v1` exchanges the OIDC token for an API key that lives 1 hour (single use per token); push with `dotnet nuget push`.
- New policies on private repos stay "pending" up to 7 days until a publish supplies repository ids.
- If you keep classic API keys: since 2026-08-17 new keys max 30 days; keys created before that date expired on 2026-11-01. Scope keys to package globs and push-only.
- Enable `<EnablePackageValidation>true</EnablePackageValidation>` with `PackageValidationBaselineVersion` to catch API breaks at pack time; deterministic builds (`ContinuousIntegrationBuild=true`) and Source Link for debuggable packages.
- Author-signing is optional on nuget.org (the repository countersigns); sign if your consumers enforce signed packages.

## 6. Maven Central (Central Portal)
- OSSRH ended 2025-06-30; publish through the Central Publisher Portal. Namespace (groupId) must be verified (domain TXT record or `io.github.<user>`).
- Maven: `central-publishing-maven-plugin` (`extensions=true`, `publishingServerId=central`), `maven-source-plugin`, `maven-javadoc-plugin`, `maven-gpg-plugin` (signing with a key from a CI secret, loopback pinentry). Gradle: a maintained plugin that targets the Portal API (for example `com.vanniktech.maven.publish`).
- Keep `autoPublish=false` and `waitUntil=validated` in CI; a maintainer clicks Publish in the Portal after checking. With `autoPublish=true`, `waitUntil=published` makes CI wait for the full release.
- Signing key hygiene: a subkey dedicated to signing, expiry set, public key on a keyserver; rotate by adding a new subkey before the old one expires.
- Releases are permanent; there is no delete. Bad release = new version.

## 7. Go modules, RubyGems, others
- Go: no registry upload; push an annotated tag `vX.Y.Z` (signed if your policy requires); `GOPROXY` caches the first fetch forever. v2+ requires `module example.com/m/v2`. Mistakes: `retract [v1.4.0, v1.4.1] // reason` in `go.mod` and tag a new version that carries the retraction.
- RubyGems: trusted publishing via `rubygems/release-gem` action with `id-token: write`; MFA required for owners of popular gems.
- Private registries (GitHub Packages, Artifactory, CodeArtifact, Azure Artifacts): scope the registry per package scope in `.npmrc` (`@acme:registry=...`) so private names can never resolve from the public registry (see `supply-chain-security` on dependency confusion); use CI OIDC to the cloud provider for the token.

## 8. Post-publish checks (automate them)
1. Install the exact version from the registry into a scratch project and import it (CJS, ESM, TS).
2. npm: `npm view <pkg>@<v> dist.attestations` shows provenance; consumers run `npm audit signatures`.
3. PyPI: the release page shows "Verified details" and the attestation; `pip download <pkg>==<v>` and check hashes against the artifact you built.
4. GitHub release assets: `gh attestation verify <file> -R owner/repo` when you attested with `actions/attest`.
5. Announce only after these pass; if one fails, deprecate/yank before anyone pins it.

## 9. Failure → first three checks
| Failure | 1 | 2 | 3 |
|---|---|---|---|
| OIDC exchange 403/404 | workflow filename + environment vs registry config | `id-token: write` on the right job (and caller) | runner type (self-hosted unsupported on npm) |
| Publish job published the wrong code | built in publish job from a different ref | artifact name collision across runs | tag not protected |
| Half a monorepo released | per-package publish failure mid-loop | no batch/stage plan | dependents published before dependencies |
| Release job runs on forks | trigger includes `pull_request*` | missing `if: github.repository == 'owner/repo'` | environment without reviewers |
| Provenance missing | private repo | CircleCI | `NPM_CONFIG_PROVENANCE=false` somewhere |
