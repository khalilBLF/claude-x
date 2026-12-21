# Release automation and versioning

> Read when: choosing or configuring semantic-release, Changesets, release-please or GoReleaser; Conventional Commits; SemVer vs CalVer; prereleases and maintenance branches; monorepo releases; changelogs; publishing to npm/PyPI/containers with OIDC trusted publishing; provenance, signing and immutable releases. Verified: 2026-12-19.

## 1. Pick the tool by who decides the version
| Tool | Version decided by | Flow | Best for |
|---|---|---|---|
| semantic-release (MIT) | commit messages, fully automatic on merge | analyse commits -> version -> changelog -> tag -> publish, in one CI job | single packages with disciplined Conventional Commits and continuous releases |
| release-please (Apache-2.0) | commit messages, gated by a human merging the Release PR | bot keeps a Release PR updated; merging it tags + creates a GitHub Release; publishing is your job | apps and libraries that want a review point; polyglot repos (node, python, go, rust, java, helm, terraform-module, simple...) via manifest config |
| Changesets (MIT) | the PR author, by adding a `.changeset/*.md` intent file (package + bump + summary) | `changeset version` (often via a "Version Packages" PR from `changesets/action`) -> `changeset publish` | JS/TS monorepos with many packages and internal dependencies |
| GoReleaser | the tag you push | builds cross-platform binaries, archives, checksums, SBOMs, signs, publishes | Go (and Rust/Zig) CLIs |

Rules of thumb: libraries consumed by others -> semantic-release or Changesets; apps deployed by you -> release-please or CalVer tags from the deploy pipeline; never two tools writing versions in one repo.

## 2. Conventional Commits that actually work
- With squash merging, the PR title becomes the commit: lint PR titles (`amannn/action-semantic-pull-request` or commitlint on the title), not every WIP commit.
- `feat:` minor, `fix:`/`perf:` patch, `!` or a `BREAKING CHANGE:` footer major; `chore:`/`docs:`/`ci:`/`refactor:`/`test:` no release by default.
- Before 1.0.0, breaking changes bump the minor in most tool presets; decide when you go 1.0 and say it in the README.
- Reverts: `revert:` commits should cancel the reverted change in the notes; check your tool's behavior with a dry run.

## 3. SemVer vs CalVer
| | SemVer `MAJOR.MINOR.PATCH` | CalVer `YYYY.MM.MICRO` (or `YY.MM`) |
|---|---|---|
| Promise | compatibility signal to consumers | when it shipped |
| Use for | libraries, SDKs, APIs, CLIs others script against | apps, SaaS, OS-like products, internal services |
| Trap | "major fatigue" from careless breaking changes; 0.x forever | consumers cannot read compatibility; still document breaking changes |

Prereleases: SemVer `1.4.0-rc.1` sort before `1.4.0`; npm dist-tags (`next`, `beta`) keep `latest` stable; semantic-release `branches` config maps `next`, `beta` branches to channels; maintenance branches (`1.x`) for backports.

## 4. Monorepo releases
- Changesets: `fixed` groups (always same version) vs `linked` groups (bump together when both change); `updateInternalDependencies: "patch"`; internal deps with `workspace:` protocol are rewritten to real ranges at publish (pnpm and Yarn do this; npm workspaces need explicit versions).
- release-please manifest mode: `release-please-config.json` (packages, release types, plugins like `node-workspace`) + `.release-please-manifest.json` (current versions); one Release PR for all or one per package (`separate-pull-requests`).
- Tags per package: `@scope/pkg@1.2.3` (Changesets) or `pkg-v1.2.3` (release-please component tags); CI triggers and deploys filter on the tag prefix.
- Only release what changed: rely on the tool's graph, not on path filters you maintain by hand.

## 5. Publishing with OIDC (no long-lived tokens)
Registry-side details (package metadata, `exports`, dual ESM/CJS, yank/deprecate, per-registry trusted-publisher setup) belong to domain `package-publishing`. What the pipeline must get right:
- npm token timeline: classic tokens revoked 2025-12-09; granular write tokens max 90 days; 2FA-bypass tokens lost package/team management on 2026-07-31 and are planned to lose direct publish (target January 2027). Treat any `NPM_TOKEN` secret as a migration ticket.
- The trusted publisher is bound to a repo + workflow filename (+ optional environment): renaming the workflow file or moving publish into a reusable workflow breaks publishing until the binding is updated.
- The publish job alone gets `id-token: write`, runs in a protected `release` environment, and runs after the tag/version step from the same commit.
- PyPI, crates.io and RubyGems offer the same OIDC flow; containers push with `GITHUB_TOKEN` to GHCR or OIDC to cloud registries.

## 6. Integrity of what you ship
- Build provenance: `actions/attest-build-provenance` (SLSA provenance stored as GitHub attestations, verify with `gh attestation verify <file> --repo org/repo`); npm and PyPI attach their own provenance/attestations.
- Signing: Sigstore cosign (keyless OIDC) for images and blobs; GoReleaser integrates cosign and SBOM generation (Syft).
- Immutable releases on GitHub (GA 2025-10-28): once published, assets and the tag cannot change; publish assets in the same step that creates the release (draft -> upload -> publish).
- Tags: protect `v*` tags with rulesets so only the release workflow can create them.

## 7. Changelogs people read
- Generated from commits/changesets, grouped (Features, Fixes, Breaking), linking PRs and authors.
- Breaking changes get a migration section with before/after code, not just a line.
- Keep `CHANGELOG.md` in the repo and the same notes on the GitHub Release; the docs domain owns style (`Unreleased` section conventions).

## 8. Release job skeleton (semantic-release on GitHub)
```yaml
on: { push: { branches: [main] } }
permissions: {}
concurrency: { group: release, cancel-in-progress: false }
jobs:
  release:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    environment: release
    permissions: { contents: write, issues: write, pull-requests: write, id-token: write }
    steps:
      - uses: actions/checkout@<sha> # vX
        with: { fetch-depth: 0, persist-credentials: false }
      - uses: actions/setup-node@<sha> # vX
        with: { node-version: 26 }   # semantic-release 26 needs Node >= 26.13; on Node 24 pin semantic-release@25
      - run: npm ci && npm test
      - run: npx semantic-release   # better: a devDependency pinned in the lockfile
        env: { GITHUB_TOKEN: "${{ secrets.GITHUB_TOKEN }}" }
```
Dry run locally or in a PR: `npx semantic-release --dry-run --no-ci` shows the next version and notes without tagging.

## 9. Failure modes
| Symptom | Cause | Fix |
|---|---|---|
| Version jumps a major unexpectedly | `!` or `BREAKING CHANGE` in a squash body from a sub-commit | lint final PR title/body; edit before merge |
| release-please PR never appears | commits not conventional, or bootstrap SHA missing | `release-please bootstrap`, fix titles |
| Changesets publishes nothing | no changeset files, or `privatePackages` settings | require a changeset per PR (`changeset status --since=origin/main` in CI) |
| Tag exists but publish failed | publish step after tag with no retry | make publish idempotent (`npm view pkg@ver` check), rerun |
| Two releases race | no concurrency group on release workflow | single `release` group, queue |
| Downstream breaks on a "patch" | behavior change labelled `fix:` | review semver impact in PR template; API extractor / `cargo semver-checks` / `buf breaking` where available |
