# Semver discipline, deprecation, yanking and incident releases

> Read when: deciding the next version number, reviewing whether a change is breaking, deprecating an API or a whole package, yanking/unpublishing/retracting a release, handling a name dispute, or shipping a security or compromised-release fix. Verified: 2026-12-19.

## 1. What is breaking (the cases people get wrong)
Define the public API in the README or `docs/api.md` first; semver is meaningless without it.

| Change | JS/TS | Python | Rust | .NET / JVM |
|---|---|---|---|---|
| Remove/rename export, subpath, function, class | major | major | major | major |
| Add a required parameter | major | major | major | major (binary and source) |
| Add an optional parameter | minor | minor (keyword-only safest) | n/a (new fn) | source-compatible, binary-breaking in .NET (overload instead) |
| Narrow accepted input types / widen return types (TS) | major (types are API) | major if documented | major | major |
| New enum variant / union member | consumers' exhaustive `switch` breaks: major unless documented as non-exhaustive | minor | major unless `#[non_exhaustive]` | minor (Java switch default) |
| Raise runtime floor (Node, Python, MSRV, TFM) | major for libraries, or a documented policy | major in effect (resolver silently keeps old users on old releases) | common in minors under an explicit MSRV policy | major |
| Add a peer dependency or raise its floor | major | n/a | n/a | n/a |
| Change default behaviour, error type or message format people parse | major if relied on; say so in the changelog | same | same | same |
| Move from CJS to ESM-only | major | | | |
| Add a Cargo default feature that pulls new deps | minor; removing a feature: major | | | |
| Bug fix that changes observable output | patch, but flag it; consider major if widely relied on | | | |

Tooling: `cargo semver-checks` (Rust), `attw`/API Extractor reports (TS), `griffe check` (Python API diff), `japicmp`/revapi (JVM), .NET package validation baseline. Run against the last published version in the verify job and fail on undeclared breaks.

0.x: anything may change, but the ecosystem convention is "0.MINOR is the major" (Cargo and npm caret ranges treat `^0.3.1` as `>=0.3.1 <0.4.0`). Leave 0.x once you have real users; staying there forever pushes every change to "maybe breaking".

## 2. Deprecation, the polite way
1. Mark it in code: JSDoc `@deprecated` (editors strike through), Python `warnings.warn(..., DeprecationWarning, stacklevel=2)` or `typing_extensions.deprecated` / `warnings.deprecated` (3.13+), Rust `#[deprecated(since = "1.4.0", note = "use foo_v2")]`, .NET `[Obsolete("use X", DiagnosticId = "LIB001")]`.
2. Ship at least one minor with the warning before removal in the next major; give the replacement in the message.
3. Whole package: `npm deprecate pkg@"<2.0.0" "unmaintained, use @scope/new"` (range syntax lets you deprecate only old lines; empty message un-deprecates). PyPI: mark the project archived or publish a final release whose README points to the successor. crates.io: a `maintenance = { status = "deprecated" }` badge is gone, so say it in README and description; Go: `// Deprecated:` comment on the `module` line.

## 3. Removing a bad release
| Registry | Tool | What it does | Limits |
|---|---|---|---|
| npm | `npm deprecate pkg@1.2.3 "broken, use 1.2.4"` | install still works, warns | preferred for bad releases |
| npm | `npm unpublish pkg@1.2.3` | removes the version | within 72 h if no dependents; afterwards only if no dependents, < 300 downloads last week and single owner; the version number can never be reused; full-package unpublish blocks republishing for 24 h |
| PyPI | yank (web UI, PEP 592) | resolvers skip it unless pinned exactly with `==` | file still downloadable; deleting files is possible but the filename can never be reused |
| crates.io | `cargo yank --version 1.2.3` (undo with `--undo`) | new lockfiles skip it; existing `Cargo.lock` keeps working | no deletion except policy/legal cases |
| NuGet | unlist | hidden from search, restores still work | packages are permanent |
| Maven Central | none | | permanent: publish a fixed version |
| Go | `retract` in `go.mod` of a newer version | `go get` avoids it, `go list -m -retracted` shows it | proxy keeps the code forever |
Yank or deprecate, then always publish a fixed version; a yank without a fix strands users pinned to a range.

## 4. Security releases
- `SECURITY.md` names supported versions and the private channel (GitHub private vulnerability reporting). Triage in a private fork / GHSA temporary private fork; CI runs there.
- Request the CVE from the GHSA (GitHub is a CNA) or from the project's own CNA; publish the advisory with affected ranges per ecosystem (`>= 2.0.0, < 2.3.4`) and the patched versions, so Dependabot/`npm audit`/`pip-audit`/RustSec pick it up. Rust: also file to RustSec advisory-db.
- Release all supported lines at the same hour; the advisory goes public after packages are live.
- EU CRA: manufacturers placing products on the EU market report actively exploited vulnerabilities and severe incidents through the ENISA Single Reporting Platform since 2026-09-11 (24 h early warning, 72 h notification, final report within 14 days of a fix). Open-source stewards have lighter, later duties. If the user's company ships a commercial product, flag this to them; do not give legal conclusions.

## 5. Compromised release runbook (your package shipped malware)
1. Contain: deprecate (npm) / yank (PyPI, crates) the malicious versions with a clear message; ask the registry's security team to remove them (npm and PyPI act fast on malware reports).
2. Cut off the attacker: revoke every token on every maintainer account and in CI, remove unknown maintainers, check trusted-publisher configs for added entries, rotate GitHub PATs/SSH keys, inspect org settings for new self-hosted runners, new workflows or deploy keys (the 2025 worms registered runners and pushed workflows).
3. Publish a clean version from a known-good commit built in a clean environment; note the hash.
4. Tell users: GitHub advisory (type malware), exact bad versions and time window, what the payload stole so they know which secrets to rotate.
5. Afterwards: trusted publishing only, staged publishing with 2FA approval, hardware keys, fewer maintainers.

## 6. Names, ownership and squatting
- Reserve your scope/org (`@acme` on npm, PyPI organization, crates.io prefix convention) before launch; publish placeholder names for likely typos only if the registry's policy allows it (npm and PyPI forbid squatting for its own sake; reserve through the registry when they offer it).
- Ownership transfers: add the new owner, keep yourself until they publish once, then leave. Never transfer to someone you have not verified; abandoned-package takeovers are a known attack.
- Dispute policies exist on every registry (npm package name dispute, PEP 541 for PyPI, crates.io policy); trademarks go through them, not through direct pressure.

## 7. Changelog and version mechanics
- Keep a Changelog-style sections (Added, Changed, Deprecated, Removed, Fixed, Security) or Changesets summaries; every breaking entry has a migration snippet.
- Conventional Commits only if the team writes them consistently; otherwise Changesets files reviewed in the PR are more reliable than parsing commit messages.
- One version source: manifest bumped by the release tool, tag derived from it (or the reverse with hatch-vcs/setuptools-scm); CI fails if they disagree.
- Prerelease identifiers sort lexically per segment: `1.0.0-rc.10` > `1.0.0-rc.9` only with the dot (`rc.10`), not `rc10`.
- PEP 440 normalises `1.0.0-rc1` to `1.0.0rc1`; tags and wheel names differ from npm style: use the tool's normaliser, not string concatenation.
