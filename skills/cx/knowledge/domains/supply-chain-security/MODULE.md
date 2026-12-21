# Software supply-chain security

> Load when: adding or updating dependencies, reviewing a lockfile diff, choosing pinning/cooldown policy, Dependabot/Renovate config, SBOMs (CycloneDX, SPDX), SLSA provenance, Sigstore/cosign signing and verification, VEX, typosquatting/slopsquatting/dependency confusion, a compromised package or action in the news; lockfiles, `pnpm-workspace.yaml`, `.npmrc`, `.yarnrc.yml`, `bunfig.toml`, `pip.conf`, `renovate.json`, `dependabot.yml`, `*.cdx.json`, `*.spdx.json`. Skip when: publishing your own package (`package-publishing`), CI syntax and token permissions (`devops-cloud`), bugs in your code (`security`). Pairs with those and `git`. Verified: 2026-12-21.

## Inspect first
1. Lockfiles committed and used frozen (`npm ci`, `pnpm install --frozen-lockfile`, `uv sync --locked`, `cargo build --locked`, `-mod=readonly`) in CI and Dockerfiles; package-manager versions (npm 12 and pnpm 11+ changed defaults).
2. Install-time code: `npm install-scripts ls`, `package.json` `allowScripts`, pnpm `allowBuilds`, Bun `trustedDependencies`, Python sdists without wheels.
3. Sources: `.npmrc` registries/scopes/`allow-git`, `pip.conf`/`--extra-index-url`, uv `[[tool.uv.index]]`, `GOPROXY`/`GOSUMDB`, Cargo `[source]`, Git/URL deps.
4. Update policy (`dependabot.yml`, `renovate.json`), who reviews lockfile diffs, and which CI jobs run third-party or fork code next to secrets, caches or `id-token: write`.
5. Release artefacts: SBOM, provenance, signatures, verification at deploy; scanners wired (`osv-scanner`, ecosystem audit, `govulncheck`, Socket, Scorecard).

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Install in CI/containers | frozen lockfile always (`npm ci`, pnpm frozen, `uv sync --locked`, `--locked`) | never resolve fresh in CI |
| Cooldown on new versions | 7 days for prod apps in every tool: pnpm 11+ `minimumReleaseAge: 10080` (minutes; default 1440), npm >= 11.10 `min-release-age=7` (days; npm 12 adds `min-release-age-exclude`), Yarn 4 `npmMinimalAgeGate: '7d'`, Bun `[install] minimumReleaseAge = 604800` (seconds), uv `exclude-newer = "7 days"`, Renovate `minimumReleaseAge`, Dependabot `cooldown` (3 days by default for version updates) | security fixes bypass cooldown after review (Dependabot security updates ignore it) |
| Lifecycle scripts | blocked unless allowlisted. npm 12 (2026-07-08) skips dependency scripts unless `allowScripts` in `package.json` approves them (`npm install-scripts approve <pkg>` writes version-pinned entries); pnpm `allowBuilds` + `strictDepBuilds` (default on); Bun `trustedDependencies` | packages with native builds you reviewed |
| Exotic sources | npm 12 `allow-git`/`allow-remote` default `none`; pnpm `blockExoticSubdeps` (default on); Git deps only direct, pinned to a full commit | |
| Trust downgrade | pnpm `trustPolicy: no-downgrade` (blocks a version whose publish trust dropped, e.g. provenance vanished) | exclude per package with `trustPolicyExclude` after review |
| Python | `uv lock` + `uv sync --locked`; hashes in exported requirements (`--require-hashes`); one index per package (uv default `first-index` strategy) | pip with `--extra-index-url` only for public mirrors, never alongside private names |
| Update bots | Renovate (`config:best-practices`) or Dependabot with grouped minor/patch, separate majors, cooldown, no blind automerge | automerge only devDependencies/patches with passing tests and an age gate |
| SBOM | CycloneDX 1.6/1.7 JSON per release artefact (syft, cdxgen, `npm sbom`, `cargo cyclonedx`, `cyclonedx-py`) | SPDX 2.3/3.0 when a buyer or regulator asks |
| Provenance | SLSA Build L2+ via GitHub artifact attestations (`actions/attest@v4`) or registry-native provenance; L3 with isolated reusable build workflows | |
| Signing | Sigstore keyless (cosign 3.x bundles, GitHub attestations); verify identity + issuer, never just "a valid signature" | long-lived keys in KMS for air-gapped consumers |
| Vulnerability triage | `osv-scanner` / ecosystem audit + reachability (`govulncheck`), VEX for not-affected | |

## Rules
1. Review the lockfile diff, not just `package.json`: new transitive packages, maintainers, install scripts and Git/URL sources need a human look.
2. Prove a new package is the one you meant (registry page, repo link back, age, maintainers; `kit/pkg.mjs`). An LLM-suggested name that does not exist or is days old is a slopsquatting trap.
3. Private names resolve only from the private registry (`@acme:registry=`, uv `explicit = true` + `tool.uv.sources`) and are reserved publicly; `--extra-index-url` lets pip take the highest version from any index (PyTorch `torchtriton`, Dec 2022).
4. CI that installs third-party code holds no secrets in that job: split install/test (no secrets) from deploy/publish (secrets, no fresh installs). Worms in 2025 (Shai-Hulud, waves in September and 2025-11-21..23) ran in `preinstall`, harvested env/cloud/npm/GitHub tokens and registered self-hosted runners. In 2026 ("Mini Shai-Hulud", TanStack 2026-05-11) a `pull_request_target` job ran fork code, poisoned the Actions cache the release job restored, and lifted the release job's OIDC token: no fork code next to caches, `id-token: write` on the publish job only, trusted publishing pinned to workflow + branch.
5. Pin to immutable references end to end: lockfile hashes, action lockfile or SHAs, container images by digest in deploy manifests, Git deps by commit; tags and branches are mutable (tj-actions/changed-files, March 2025, CVE-2025-30066: tags repointed to a secret-dumping commit).
6. Cooldown before adoption (malicious versions are usually pulled within hours to days); never cool down a security fix you need: review and take it.
7. Verify signatures/provenance with an expected identity: `cosign verify --certificate-identity <exact workflow ref> --certificate-oidc-issuer https://token.actions.githubusercontent.com`, `gh attestation verify -R owner/repo` (optionally `--signer-workflow`). A regexp identity of `.*` accepts anyone's signature. Provenance proves the pipeline, not intent: TanStack's malicious versions carried valid SLSA Build L3 provenance from the hijacked release workflow.
8. An SBOM is an inventory: generate it from the built artefact, store it with the release, re-scan it when new CVEs land.
9. Upgrade the direct dependency first; overrides/resolutions only with a reason, an issue link and an expiry.
10. Gate on known-exploited or reachable high/critical with a fix; accepted risks get VEX `not_affected` with reason and expiry.
11. When a dependency is reported compromised: stop builds that may install it, find every lockfile and image containing it, contain persistence on hosts that ran it (2026 payloads wipe home directories when their stolen token is revoked), then rotate every secret those installs could read, then clean (`incident-compromised-dependency.md`).

**Expert moves.** (a) Read `npm view <pkg> time` and the tarball file list before adding anything young. (b) Diff the *published tarball*, not the repo: attackers ship code that never hit Git (xz-utils 2024). (c) Put the age gate in the package manager as well as the bot, so manual `npm install x` is covered too. (d) Separate "update PR" and "secret-bearing pipeline": Dependabot PRs run without secrets by design; do not add `pull_request_target` to give them secrets. (e) Track maintainers, not just versions: a new publisher or a lost provenance attestation on a mature package is a stronger signal than a CVE score. (f) For containers, rebuild on base-image updates and sign the digest you deploy; admission verifies the signature, not the tag. (g) Size the cooldown to detection time: TanStack's bad versions were caught in about 20 minutes and live about 3 hours; a 7-day gate would have blocked them while provenance checks passed.

## Patterns
**pnpm 11+ guard rails (`pnpm-workspace.yaml`; 12.x current).**
```yaml
minimumReleaseAge: 10080         # minutes (7 days); default 1440
minimumReleaseAgeExclude: ['@acme/*']
trustPolicy: no-downgrade
blockExoticSubdeps: true         # default since 11
strictDepBuilds: true            # default since 11
allowBuilds:
  esbuild: true
  sharp: true
```
**npm 12.** `.npmrc`: `min-release-age=7`, `@acme:registry=https://npm.pkg.example/`, keep `allow-git`/`allow-remote` at `none` (or `root`); `package.json` `"allowScripts": { "esbuild@0.25.10": true }` via `npm install-scripts approve esbuild`, reviewed per version; `npm-shrinkwrap.json` is ignored now (rename to `package-lock.json`). npm 11: `ignore-scripts=true` + `npm rebuild <pkg>`. `npm audit signatures` checks registry signatures and provenance.

**Update bots.** Dependabot: per ecosystem `cooldown: { default-days: 7, semver-major-days: 14 }`, `groups: { minor-and-patch: { update-types: [minor, patch] } }`, plus a `github-actions` entry. Renovate: `{"extends": ["config:best-practices"], "minimumReleaseAge": "7 days"}` (pins Docker and action digests); automerge only devDependency patches.

**Python (uv) with a private index that cannot be confused.**
```toml
[[tool.uv.index]]
name = "acme"
url = "https://pypi.acme.internal/simple"
explicit = true                    # only packages pinned below may use it
[tool.uv.sources]
acme-core = { index = "acme" }
[tool.uv]
exclude-newer = "7 days"             # cooldown; per-package exceptions via exclude-newer-package
```
**Verify an image before deploy.** `cosign verify ghcr.io/acme/api@sha256:<digest> --certificate-identity https://github.com/acme/api/.github/workflows/release.yml@refs/tags/v1.4.0 --certificate-oidc-issuer https://token.actions.githubusercontent.com`; enforce the same policy in the cluster (Sigstore policy-controller or Kyverno `verifyImages`).

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| CI installed a version nobody reviewed | `npm install` / unlocked `pip install` in CI or Dockerfile | frozen installs; lockfile diff review |
| Malicious `preinstall` ran on dev laptops and CI | install scripts allowed by default | pnpm build allowlist, `ignore-scripts`, cooldown |
| Internal package name pulled from PyPI/npm | `--extra-index-url` / unscoped private names | explicit index per package; scoped registries; reserve names |
| Dependabot PR merged a fresh malicious release | automerge without age gate | cooldown + no automerge for prod deps |
| `cosign verify` passes for an attacker's image | identity regexp `.*` or key not pinned | exact identity + issuer; digest pinning |
| SBOM lists source deps, image has more | SBOM made from manifest, not artefact | `syft <image>`; attach to release |
| Scanner floods with unreachable CVEs, team ignores it | no triage policy | reachability + VEX + expiry on exceptions |
| `go: verifying module: checksum mismatch` | upstream retagged, or tampering | never set `GOSUMDB=off`; investigate; pin pseudo-version |
| Install fails after pnpm 11 upgrade (`ERR_PNPM_...BUILD`) | `strictDepBuilds` blocks unreviewed build scripts | review and add to `allowBuilds`, do not use `dangerouslyAllowAllBuilds` |
| pnpm 11+ ignores `onlyBuiltDependencies` | removed in v11, replaced by `allowBuilds` | `pnpx codemod run pnpm-v10-to-v11`; review |
| Native module missing after npm 12 | dependency scripts skipped without `allowScripts`; `npm-shrinkwrap.json` ignored | `npm install-scripts approve <pkg>` + `npm rebuild`; rename shrinkwrap to `package-lock.json` |
| Malicious release with valid provenance installed | trusted pipeline hijacked (fork code + cache poisoning + OIDC theft) | cooldown; behaviour scanning; provenance is not a verdict |
| Lockfile has `resolved` URLs to an unknown host | manual edit or poisoned lockfile in a PR | lockfile-lint (allowed hosts, https); regenerate from clean registry |

## Security
- Dev machines matter as much as CI: worm payloads read `~/.npmrc`, `~/.aws`, `gh` tokens and plant persistence in editor/agent configs (`.vscode/tasks.json`, `.claude/settings.json`). Prefer short-lived credentials and hardware-backed SSH keys.
- EU CRA: manufacturers of products with digital elements must report actively exploited vulnerabilities via ENISA's platform since 2026-09-11 (24 h / 72 h / 14 days); keep SBOMs and a vulnerability-handling process so that clock is meetable. Flag legal questions to the user, do not decide them.

## Performance
- Frozen installs skip resolution; cache the store keyed on the lockfile hash (never shared with fork-triggered jobs).
- Group update PRs weekly (minor+patch) so reviews stay real; rescan stored SBOMs nightly instead of rebuilding.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Lockfile in sync | `npm ci --dry-run`, `pnpm install --frozen-lockfile --lockfile-only`, `uv lock --check`, `cargo metadata --locked` | drift = FAIL |
| Known vulns | `osv-scanner scan source -r .`, `npm audit --omit=dev`, `pip-audit`, `cargo audit`, `govulncheck ./...` | reachable high/critical with fix = FAIL |
| Registry signatures | `npm audit signatures` | invalid = FAIL |
| New package sanity | `node "${CLAUDE_SKILL_DIR}/kit/pkg.mjs" <name>` | not found / too new = stop and ask |
| Lockfile hosts | `npx lockfile-lint --path package-lock.json --type npm --allowed-hosts npm --validate-https` | FAIL on unknown host |
| SBOM | `syft <image-or-dir> -o cyclonedx-json`, then `osv-scanner scan --sbom` or `grype sbom:./sbom.json` | produced and scanned |
| Provenance | `gh attestation verify <artefact> -R owner/repo`; `cosign verify` with identity | PASS/FAIL |
| Repo posture | `scorecard --repo=github.com/owner/repo` | track Pinned-Dependencies, Token-Permissions |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain supply-chain-security` | high hit = FAIL |
Registry or scanner blocked by the sandbox proxy = NOT_RUN(unavailable), never PASS.

## Review checklist
- [ ] Frozen installs everywhere; new deps justified, name/age/maintainers checked, install scripts approved per version.
- [ ] Cooldown in the package manager and the bot; private names cannot resolve from public registries.
- [ ] Jobs that install third-party code hold no secrets; no fork code next to release caches or OIDC.
- [ ] Actions, images, Git deps pinned to immutable refs; SBOM from the artefact, stored with the release.
- [ ] Signatures/attestations verified against an exact identity; vulnerability exceptions carry reason and expiry.

## Go deeper
- `dependency-intake.md`: open for evaluating a package before adding it, typosquat/slopsquat/dependency-confusion defences per ecosystem, install-script policy, lockfile review, Renovate/Dependabot policy design, overrides.
- `sbom-provenance.md`: open for CycloneDX vs SPDX choice and generation per ecosystem, VEX, SLSA v1.2 levels and tracks, GitHub attestations, cosign signing/verification, admission policies.
- `incident-compromised-dependency.md`: open for a package, action or image you use that is reported malicious: scoping, containment, secret rotation, cleanup, communication.

## Sources
- https://pnpm.io/supply-chain-security ; https://docs.npmjs.com/cli/v12/using-npm/changelog ; https://docs.npmjs.com/cli/v12/commands/npm-install-scripts/
- https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference ; https://docs.astral.sh/uv/reference/settings/
- https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations ; https://github.blog/changelog/2025-10-28-immutable-releases-are-now-generally-available/
- https://slsa.dev/blog/2025/11/announce-slsa-v1.2 ; https://cyclonedx.org/news/cyclonedx-v1.7-released ; https://blog.sigstore.dev/cosign-3-0-available/
- https://blog.checkpoint.com/research/shai-hulud-2-0-inside-the-second-coming-the-most-aggressive-npm-supply-chain-attack-of-2025/ ; https://snyk.io/blog/tanstack-npm-packages-compromised
- https://docs.pypi.org/attestations/security-model/ ; https://digital-strategy.ec.europa.eu/en/policies/cra-reporting
