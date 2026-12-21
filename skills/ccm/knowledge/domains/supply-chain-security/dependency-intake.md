# Dependency intake: choosing, admitting and updating packages

> Read when: deciding whether to add a dependency, an AI assistant suggested a package, reviewing a lockfile diff, designing Renovate/Dependabot policy, or hardening package-manager config per ecosystem. Verified: 2026-12-21.

## 1. Before `add`: a 3-minute admission check
| Question | Where to look | Red flag |
|---|---|---|
| Is this the package I mean? | registry page, its repository link, the repo's README linking back | name differs by one character, `-js`/`py-` prefix games, scope missing (`react-dom-utils` vs `@react/…`) |
| Does it exist for real? | `npm view <pkg> time`, PyPI release history, crates.io versions | created in the last weeks, one version, no repo; name came from an LLM answer (slopsquatting: models repeat plausible non-existent names that attackers then register) |
| Who publishes it? | maintainers list, provenance/attestations, trusted publisher | maintainer changed recently, provenance present before and missing now |
| What runs at install? | `npm view <pkg> scripts`, tarball contents, sdist-only on PyPI | `preinstall`/`postinstall`, obfuscated JS, binaries, network calls in `setup.py` |
| How big is the tree? | `npm ls`, `pnpm why`, `uv tree`, `cargo tree` | 50 transitive packages for a helper you could write in 20 lines |
| Is it maintained? | last release, open security issues, OpenSSF Scorecard | archived repo, unanswered security reports |
| Licence fits? | SPDX id in metadata, LICENSE in the tarball | none, or copyleft in a proprietary product (flag to the user) |
Use `node "${CLAUDE_SKILL_DIR}/kit/pkg.mjs" <name>` for the existence/age check; in a proxied sandbox a NOT verified result means NOT_RUN, not "safe".

When the answer is "write it yourself": a function under ~30 lines with no security-sensitive parsing is cheaper to own than a dependency.

## 2. Typosquatting, combosquatting, dependency confusion
- **Typosquats** sit next to popular names; installs come from humans and LLMs typing names. Defence: copy names from the registry page or docs, never from memory or chat; review `package.json` diffs for new names.
- **Combosquats**: `lodash-utils`, `requests-oauth2-helper`. Same defence, plus scope-only policy for your org.
- **Dependency confusion**: an internal name (`acme-auth`) also published publicly with a higher version wins under "highest version across indexes" resolution. Defences per ecosystem:
  - npm/pnpm/Yarn: every private package under a scope mapped to the private registry (`@acme:registry=`); register the scope publicly; pnpm `namedRegistries` pins packages to one registry and records it in the lockfile.
  - pip: never `--extra-index-url` with private names; use a proxy registry that serves both (Artifactory/Nexus/CodeArtifact with upstream blocking for private names) or uv with `explicit = true` indexes and `tool.uv.sources`. uv's default index strategy stops at the first index that has the package.
  - Maven/Gradle: declare repository content filters (Gradle `content { includeGroup("com.acme") }` / `exclusiveContent`), so `com.acme` never resolves from Central.
  - NuGet: package source mapping in `nuget.config` (`<packageSourceMapping>`).
  - Go: `GOPRIVATE=github.com/acme/*` (skips proxy and checksum DB for those paths only), never `GONOSUMDB=*` or `GOSUMDB=off`.
  - Cargo: private registry in `.cargo/config.toml`, `registry = "acme"` on the dependency.

## 3. Install scripts and build-time code
| Manager | Default (Dec 2026) | Policy |
|---|---|---|
| pnpm 11 | dependency build scripts do not run unless listed in `allowBuilds`; `strictDepBuilds` fails the install on unreviewed ones | review, then `pnpm approve-builds`; never `dangerouslyAllowAllBuilds` |
| npm 12 (2026-07-08) | dependency scripts are skipped unless `package.json` `allowScripts` approves them; Git and tarball-URL deps blocked (`allow-git`/`allow-remote` = `none`); `npm-shrinkwrap.json` ignored | `npm install-scripts ls`, then `approve <pkg>` (writes `pkg@version` pins, so a new version needs a new review) or `deny <pkg>`; `npm rebuild` after approving; `prune` removes stale entries; `--no-allow-scripts-pin` widens to all versions: avoid |
| npm 11 | scripts run | `ignore-scripts=true` in project `.npmrc`; `npm rebuild <pkg>` for reviewed natives; note it also skips your own `prepare` hooks |
| Bun | only `trustedDependencies` run scripts | keep the list short |
| Yarn Berry | `enableScripts` per package via `dependenciesMeta` | |
| pip | building an sdist runs arbitrary code | `--only-binary :all:` where possible; uv `no-build` / `no-build-package` |
| Cargo | `build.rs` and proc macros run at build | `cargo vet`/`cargo crev` audits for critical crates; build in a sandbox without secrets |
Install in a job (and a dev container) that has no cloud/npm/GitHub credentials; worms read `~/.npmrc`, env vars, `gh` config and cloud CLIs.

## 4. Lockfile review (what to actually read in the diff)
1. New top-level and transitive names (sort and diff the package list, not the JSON).
2. `resolved`/`source` hosts: only your registries over https (lockfile-lint for npm/Yarn).
3. Integrity changes on an unchanged version: the same version with a new hash = repacked or tampered; stop.
4. Git/URL/tarball sources, `file:` links, patch files.
5. Install-script flags (`hasInstallScript: true` in `package-lock.json`).
6. Version jumps the PR title does not explain (a "patch bump" that pulls a new major of a transitive dep).
Lockfile merge conflicts: regenerate from the merged manifest with the package manager, never hand-merge (see `git` for merge drivers).

## 5. Update bot policy that people will not rubber-stamp
- Schedule weekly; group minor+patch per ecosystem; majors one by one with the changelog link.
- Cooldown: Dependabot `cooldown` (`default-days`, `semver-major-days`, `semver-minor-days`, `semver-patch-days`, `include`/`exclude` up to 150 entries, wildcards); version updates already default to 3 days; security updates ignore cooldown. Renovate `minimumReleaseAge` (with `internalChecksFilter: "strict"` so PRs wait instead of appearing early).
- Same gate in the package manager, units differ (a classic misconfiguration): pnpm `minimumReleaseAge` minutes, npm `min-release-age` days (+ `min-release-age-exclude` in npm 12), Yarn 4 `npmMinimalAgeGate: '7d'` (+ `npmPreapprovedPackages`), Bun `[install] minimumReleaseAge` seconds (+ `minimumReleaseAgeExcludes`), uv `exclude-newer = "7 days"` or `P7D` (+ `exclude-newer-package`). Exempt only your own scope.
- Automerge only where tests are meaningful: devDependencies, patch, age >= 3 days, CI green, not in a lockfile-maintenance PR that touches production deps.
- GitHub Actions ecosystem enabled (SHA-pinned actions get no Dependabot alerts otherwise; see `devops-cloud`).
- Docker digests: Renovate `pinDigests` / `config:best-practices`; Dependabot `docker` ecosystem.
- Never give update PRs secrets (`pull_request_target`, `workflow_run` with secrets); Dependabot PRs use the Dependabot secret store for private registries only.
- Close stale major PRs with a tracking issue rather than letting 40 PRs rot.

## 6. Overrides, patches and forks
| Tool | Syntax | Rule |
|---|---|---|
| npm | `"overrides": { "minimist": "1.2.8" }` | comment why (JSON has none: keep a `docs/overrides.md` or `//` key convention), remove when upstream fixes |
| pnpm | `pnpm.overrides` / `overrides` in `pnpm-workspace.yaml`, `pnpm patch` | patches live in repo, reviewed |
| Yarn | `resolutions` | |
| uv | `[tool.uv] override-dependencies = ["urllib3>=2.2.2"]` | |
| Cargo | `[patch.crates-io] foo = { git = "…", rev = "<sha>" }` | rev, never branch |
| Go | `replace` in `go.mod` | not honoured for consumers of your module: fix upstream or fork properly |
Forking a dead dependency: publish under your scope, keep the licence, record the upstream commit you forked from.

## 7. Scanners: what each sees
| Tool | Strength | Blind spot |
|---|---|---|
| `npm audit` / `pnpm audit` / `pip-audit` / `cargo audit` | ecosystem advisory DBs, zero setup | no reachability, no malware detection before advisories exist |
| `osv-scanner` (v2) | many lockfiles and SBOMs, containers, guided remediation | same advisory lag |
| `govulncheck` | call-graph reachability for Go | Go only |
| Socket / Phylum-style behaviour analysis | install scripts, network, obfuscation, new maintainers in near real time | commercial, needs network |
| OpenSSF Scorecard | repo hygiene of a dependency or your own repo | says nothing about code safety |
| `cargo vet` / `cargo deny` | audits and policy (licences, bans, sources, duplicate versions) | you must maintain the audits |
Run advisory scans on every PR and nightly against the lockfile on the default branch (new advisories arrive without code changes).

## Sources
- npm 12 changelog: https://docs.npmjs.com/cli/v12/using-npm/changelog ; npm install-scripts: https://docs.npmjs.com/cli/v12/commands/npm-install-scripts/
- pnpm supply-chain settings: https://pnpm.io/supply-chain-security ; Dependabot options: https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference
- uv settings (`exclude-newer`): https://docs.astral.sh/uv/reference/settings/ ; Yarn/Bun age-gate keys as documented in https://supabase.com/docs/guides/security/npm-security
