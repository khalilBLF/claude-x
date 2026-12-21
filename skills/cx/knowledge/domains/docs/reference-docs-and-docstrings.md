# Reference docs, docstrings and doc sites

> Read when: writing or reviewing docstrings/doc comments (Python, TS/JS, Go, Rust, Java/Kotlin), generating API reference, documenting deprecations or errors, versioning docs, or choosing/migrating a doc site generator (MkDocs/Material, Zensical, Docusaurus, Starlight, Sphinx). Verified: 2026-12-19.

`MODULE.md` covers what docs a project needs. This file covers the reference layer: what each doc comment must say, the per-language syntax that tools actually render, and the 2025-2026 changes in doc tooling.

## 1. What every public doc comment must answer
| Question | Example wording | Often missing |
|---|---|---|
| What it does, in one sentence starting with the name or a verb | "ParseAmount parses a decimal string into minor units." | the unit (ms vs s, cents vs dinars) |
| Inputs: allowed range, null/empty, encoding | "name must be NFC-normalised; empty returns ErrEmpty" | behavior on empty, null, negative |
| Output and side effects | "writes one audit row; does not commit" | transaction and I/O side effects |
| Errors / exceptions and when | "raises ValueError if currency is unknown" | which errors are retryable |
| Concurrency and lifetime | "safe for concurrent use"; "caller must close" | who owns the returned resource |
| Complexity or cost when non-obvious | "O(n) network calls; batch for large n" | hidden network/DB calls |
| An example that compiles and runs | doctest / example function | example drift after API change |
| Since / deprecated | "since 2.4"; "Deprecated: use X; removal in 3.0" | the replacement and the date |

Rule: if the comment would be true of any function with that name, it adds nothing. Document the contract the type system cannot express.

## 2. Per-language syntax that tools render
**Python.** PEP 257 conventions (one-line summary, blank line, details). Pick one section style per repo and configure the renderer for it: Google style (`Args:`, `Returns:`, `Raises:`, `Example:`) or NumPy style (underlined `Parameters` / `Returns` headings). Type information lives in annotations, not repeated in the docstring. Run examples with `pytest --doctest-modules`. Renderers: Sphinx autodoc with napoleon (Google/NumPy), mkdocstrings, pdoc.

**TypeScript / JavaScript.** `/** ... */` blocks with TSDoc/JSDoc tags: `@param name - text`, `@returns`, `@throws {ErrorType} when`, `@example`, `@deprecated Use X instead.`, `@see`. `@deprecated` makes editors strike through call sites, so it is worth more than prose. Generate reference with TypeDoc; for libraries, API Extractor's report (`*.api.md`) diff in PRs catches accidental public API changes.

**Go.** Doc comment directly above the declaration, first sentence starts with the name ("Package x ...", "Func ..."). Since Go 1.19: `# Heading` lines, `[Name]`/`[pkg.Name]` doc links, link definitions `[Text]: URL`, lists and indented code blocks; gofmt reformats comments. Deprecation is a paragraph starting `Deprecated: ` (tools warn, pkg.go.dev hides the docs). Executable examples are `func ExampleName()` with an `// Output:` comment, verified by `go test`. Pitfall: an indented wrapped line becomes a code block.

**Rust.** `///` item docs and `//!` module docs in Markdown. Conventional sections: `# Examples`, `# Errors` (for `Result`), `# Panics`, `# Safety` (required for `unsafe fn`). Code blocks in docs are compiled and run by `cargo test --doc`; mark non-runnable ones `no_run` or `ignore` deliberately. `#[deprecated(since = "1.4.0", note = "use bar")]` on the item. `#![warn(missing_docs)]` in libraries.

**Java / Kotlin.** Javadoc/KDoc: summary sentence, `@param`, `@return`, `@throws`, `{@link}`; `@Deprecated(forRemoval = true, since = "...")` annotation plus `@deprecated` tag with the replacement. Dokka renders KDoc.

**HTTP APIs.** The OpenAPI document is the reference: every operation has `summary`, `description`, request and response `examples`, every error status with a schema (problem details), auth scheme per operation, and `deprecated: true` on old operations with the replacement named in the description. Lint it (Spectral or Redocly CLI) and diff it in PRs for breaking changes (oasdiff).

## 3. Deprecation and change communication
1. Mark it in code (language annotation/tag above) and in the generated reference.
2. Say the replacement and give a before/after snippet.
3. Give the removal version or date; keep the old path working until then (expand/contract, `../refactoring-migration/MODULE.md`).
4. Emit a runtime warning once per process where the ecosystem supports it (`DeprecationWarning`, `process.emitWarning`, `Deprecation`/`Sunset` HTTP headers for APIs).
5. Changelog entry under Deprecated, then under Removed in the release that removes it.

## 4. Versioned docs
- Version docs only when users run several major versions at once (libraries, self-hosted products, public APIs). Apps with one deployed version: one doc set from `main`.
- Keep "latest" as the default and show a banner on old versions linking to the same page in latest.
- Generate reference per version from the tagged source; never hand-edit old versions except for security notices.
- Search must be scoped to the reader's version, or results mislead.

## 5. Doc site generators in 2026
| Generator | Status (verified 2026-12) | Pick when |
|---|---|---|
| MkDocs 1.x | Unmaintained since August 2024 per the Material team; repository closed to outside contributions since October 2026 | do not start new projects on it |
| MkDocs 2.0 | Pre-release rewrite: no plugins, TOML config, no migration path for `mkdocs.yml`; breaks Material | wait; do not upgrade existing sites to it |
| Material for MkDocs | Maintenance mode: critical bugs and security fixes until 2027-05-05; 9.7.5 pins MkDocs below 2 | existing sites keep building; plan a move |
| Zensical (MIT, by the Material team) | Reads `mkdocs.yml` natively; builds supported Material projects; not all plugins yet | Python-ecosystem docs, migrating from Material |
| Docusaurus | React-based, versioning and i18n built in | product docs with versions and translations |
| Starlight (Astro) | Markdown/MDX docs theme with i18n and RTL support | fast static docs sites, multilingual including Arabic |
| Sphinx | Mature, autodoc, cross-references, PDF output | Python libraries with heavy API reference |

Migration from Material: pin `mkdocs<2` now (or rely on Material 9.7.5's pin), list your plugins, try a Zensical build on a branch, compare page count and broken links with `lychee` before switching.

## 6. Reference doc review checklist
- [ ] Every exported/public symbol has a doc comment; lint enforces it (`missing_docs`, revive/golint-style rules, eslint-plugin-jsdoc, pydocstyle/ruff D rules).
- [ ] Units, ranges, empty/null behavior and errors stated.
- [ ] Examples compile and run in CI (doctest, `cargo test --doc`, `go test`, compiled TS examples).
- [ ] Deprecated items name the replacement and removal version.
- [ ] Generated reference builds with warnings as errors; no hand-written copy of signatures elsewhere.
- [ ] Public API diff (API Extractor report, oasdiff, `cargo semver-checks` for Rust) reviewed for unintended breaks.

## Sources
- Go doc comments: https://go.dev/doc/comment
- Material for MkDocs, Zensical announcement and maintenance mode: https://squidfunk.github.io/mkdocs-material/blog/2025/11/05/zensical/
- Material for MkDocs, MkDocs 2.0 analysis: https://squidfunk.github.io/mkdocs-material/blog/2026/02/18/mkdocs-2.0
- PEP 257 docstring conventions: https://peps.python.org/pep-0257/
- Rust API guidelines, documentation: https://rust-lang.github.io/api-guidelines/documentation.html
- Starlight internationalization (RTL support): https://starlight.astro.build/guides/i18n
