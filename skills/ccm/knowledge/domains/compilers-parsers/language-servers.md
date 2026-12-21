# Language servers, editor extensions, formatters, linters and source maps

> Read when: building or fixing an LSP server or editor extension, a formatter or Prettier/Biome plugin, a custom lint rule (ESLint, Biome, flake8/ruff-style), or source-map generation and composition. Spec and package versions verified on 2026-12-18.

## LSP essentials
- Current spec: 3.18 (the spec site calls it the latest). New in 3.18 among others: `inlineCompletionProvider` (inline completions) and `workspace/textDocumentContent` (virtual documents). Libraries: `vscode-languageserver` 11.0.2 (protocol package 3.18.7, MIT), Rust `tower-lsp-server` 0.23.0 (MIT OR Apache-2.0), Python `pygls` 3.0.0 (2026-12-01, Python >= 3.11, pins `lsprotocol` 2025.0.0; no API break from 2.x), Langium 4.5 generates a server from a grammar.
- Transport: JSON-RPC 2.0 with `Content-Length` headers, usually over stdio. Nothing but protocol messages may go to stdout: a stray `console.log`/`print` corrupts the stream and the client disconnects. Log to stderr or `window/logMessage`.
- Lifecycle: `initialize` (capabilities both ways) -> `initialized` -> work -> `shutdown` (reply, stop work) -> `exit`. Do no heavy work before `initialized`; never answer requests after `shutdown`.
- Capabilities: advertise only what you implement; read the client's capabilities before using a feature (snippets, markdown, `workDoneProgress`, pull diagnostics, `positionEncodings`).

## Positions (the bug that every new server has)
- `Position {line, character}`, both zero-based; `character` counts UTF-16 code units by default. Since 3.17 the client lists `general.positionEncodings` (for example `utf-8`, `utf-16`, `utf-32`) and the server answers `capabilities.positionEncoding`; if the server omits it, it is `utf-16`, the only mandatory encoding.
- Keep byte offsets internally; convert at the boundary with a per-document line index. Arabic letters are 2 bytes in UTF-8 and 1 UTF-16 unit; most emoji are 4 bytes and 2 units; CRLF counts as one line break.
- Test conversions with a document containing `مرحبا`, an emoji and CRLF line endings.

## Document sync and concurrency
- Prefer incremental sync (`TextDocumentSyncKind.Incremental`): apply `contentChanges` in order to the stored text, track `version`, and drop results computed for an older version.
- Requests can be cancelled (`$/cancelRequest`): check a cancellation token in long loops and reply with error `-32800` (RequestCancelled); `-32801` (ContentModified) when the document changed under a request.
- Never block the message loop: parse/check on a worker or async task, debounce diagnostics (100-300 ms after the last change), cache per file by version or content hash.
- Notifications are processed in order; requests may be answered out of order. Each request gets exactly one response.

## Features and how to implement them well
| Feature | Method | Notes |
|---|---|---|
| Diagnostics, push | `textDocument/publishDiagnostics` | send the full set per file; an empty array clears |
| Diagnostics, pull | `textDocument/diagnostic`, `workspace/diagnostic` (3.17) | client asks; return `unchanged` with a `resultId` when nothing changed |
| Completion | `textDocument/completion` + `completionItem/resolve` | cheap list first, details in resolve; `textEdit` with a range instead of `insertText` to avoid prefix bugs |
| Hover / definition / references | `textDocument/hover`, `definition`, `references` | need a resolved symbol table, not just syntax |
| Rename | `prepareRename` + `rename` -> `WorkspaceEdit` | refuse on keywords and literals in `prepareRename` |
| Document symbols, folding | `documentSymbol`, `foldingRange` | syntax-only, fast; good first features |
| Semantic tokens | `semanticTokens/full`, `/delta`, `/range` | relative encoding (deltaLine, deltaStart, length, type, modifiers) against the declared legend |
| Formatting | `formatting`, `rangeFormatting` | return minimal edits, not one whole-file replacement, so cursors survive |
| Code actions | `codeAction` (+ `resolve`) | quick fixes reference the diagnostic; attach data to diagnostics to rebuild the fix |
| Inlay hints | `inlayHint` | types and parameter names; keep short |
| Inline completion | `inlineCompletion` (3.18) | ghost-text suggestions |

Order of value for a new language: diagnostics -> document symbols/folding -> semantic tokens -> hover/definition -> completion -> rename -> code actions.

## Editor wiring
- VS Code: an extension with `vscode-languageclient` starts the server (`serverOptions` with `module` or `command`, transport stdio or IPC) and declares `documentSelector`. `package.json` `contributes.languages` (ids, extensions, `configuration` for brackets/comments) and `contributes.grammars` (TextMate grammar for instant colouring; semantic tokens refine it). Bundle the server with the extension; ship per-platform builds for native binaries.
- Neovim 0.11+: `vim.lsp.config('name', {cmd = {...}, filetypes = {...}, root_markers = {...}})` then `vim.lsp.enable('name')`. Helix: `languages.toml`. Zed and JetBrains: their own extension formats around the same server.
- Workspace trust: never execute project code (build scripts, config files that are programs) from the server in an untrusted workspace.

## Testing a server
- Unit-test pure functions (offset <-> position conversion, symbol resolution) with non-ASCII fixtures.
- Integration: start the server in-process or as a child, script `initialize` -> `initialized` -> `didOpen` -> request -> assert response -> `shutdown` -> `exit`. Snapshot the JSON responses.
- Verify the stdout discipline: run the server with a garbage-free stdout check (every byte belongs to a framed message).

## How formatters work
- Prettier style: parse -> attach comments to nodes -> print each node into a document IR (`group`, `indent`, `line`, `softline`, `hardline`, `fill`, `ifBreak`) -> a layout pass picks flat or broken form for each group so lines fit `printWidth` (Wadler-style pretty printing) -> string.
- Comment attachment is the hard part: leading, trailing and dangling comments per node; losing one is a correctness bug.
- Biome formats from a lossless CST (comments are already in the tree). Prettier 3.10.3 and Biome 2.6.11 (verified 2026-12) are the common JS-world choices.
- Prettier plugin anatomy: `languages` (names, extensions), `parsers` (`parse`, `astFormat`, `locStart`, `locEnd`), `printers` (`print(path, options, print)` using `path.call`/`path.map`), optional `embed` for nested languages.
- Required tests: idempotence (`fmt(fmt(x)) === fmt(x)`), AST equivalence before/after (ignoring positions), comments count preserved, stable output on the whole corpus.

## Writing lint rules
ESLint 10 (10.17.0 verified 2026-12; flat config only; Node ^20.19 / ^22.13 / >=24; ESLint 9 end-of-life 2026-08-06):
- Rule = `{meta, create(context)}`; `meta`: `type`, `docs`, `fixable: 'code'|'whitespace'`, `hasSuggestions`, `messages`, `schema`.
- `create` returns visitors keyed by node type or esquery selectors (`'CallExpression[callee.name="eval"]'`, `'FunctionDeclaration:exit'`).
- v10 removed `context.getSourceCode()`, `getFilename()`, `getCwd()`, `getPhysicalFilename()`, `context.parserOptions`, `context.parserPath`: use `context.sourceCode`, `context.filename`, `context.cwd`, `context.physicalFilename`, `context.languageOptions`. Removed SourceCode methods: `getTokenOrCommentBefore/After` (use `getTokenBefore/After(node, {includeComments: true})`), `isSpaceBetweenTokens` (use `isSpaceBetween`), `getJSDocComment`. Codemods: `@eslint/v9-to-v10-custom-rules`, `@eslint/v9-to-v10-ruletester`.
- Scope questions (is this identifier global, shadowed, reassigned) through `context.sourceCode.getScope(node)`, never by name matching.
- Fixes: `fixer.replaceText`, `insertTextBefore/After`, `remove`, `replaceTextRange`; one rule's fixes must not overlap; unsafe changes go in `suggest` with `hasSuggestions: true`.
- Type-aware rules: typescript-eslint `parserServices` + the TypeScript checker; slower, opt-in.
- `RuleTester` v10: valid cases may not contain `errors`/`output`; error objects may not use `type`.

Biome 2.6 (verified 2026-12):
- GritQL plugin files (`.grit`) registered in `biome.json` top-level `"plugins": ["./rules/no-object-assign.grit"]` (or objects with `path` and `includes` globs).
- Report with `register_diagnostic(span = $x, message = "...", severity = "warn")`; severities `hint|info|warn|error` (default `error`); rewrites with `=>` give fixes, `fix_kind = "safe"|"unsafe"` (default unsafe; applied by `--write` / `--write --unsafe`).
- GritQL plugins run on every file and cannot see the semantic model or file path; Biome's JavaScript plugins can. Target CSS/JSON with `language css;` / `language json;`.

Python:
- Ruff 0.17 (verified 2026-12) does not support third-party plugins or custom rules: options are a flake8 plugin (an `ast.NodeVisitor` class registered under the `flake8.extension` entry point, run by flake8 alongside Ruff), an ast-grep rule in CI, a libcst-based checker when you need exact source text, or a rule contributed to Ruff (Rust).

Structural search rules for any language (ast-grep YAML rules): see `../refactoring-migration/codemods.md`.

## Source maps (ECMA-426)
- Standardised as ECMA-426, 1st edition, December 2024. Fields: `version` (3), `file`, `sourceRoot`, `sources`, `sourcesContent`, `names`, `mappings`, `ignoreList`; index maps use `sections` with `offset` + `map`.
- `mappings`: base64 VLQ, `;` per generated line, `,` per segment; all lines and columns are zero-based; segments are deltas from the previous one.
- Linking: generators emit `//# sourceMappingURL=<url>` (consumers also accept the old `//@`); HTTP header `SourceMap: <url>` takes precedence; `X-SourceMap` is deprecated. CSS and WebAssembly have their own linking methods.
- `ignoreList` marks library sources so debuggers and stack traces skip them.
- Generate with a library: `magic-string` for string-edit transforms (it tracks the original positions), `@jridgewell/gen-mapping` / `source-map` for emitting from an AST printer; compose multi-step pipelines (TS -> JS -> minified) with a remapping step, otherwise the final map points at the intermediate code.
- Verify a map: for a few generated positions, look up the original position and assert line/column/name; test with code after a non-ASCII string literal (columns are UTF-16 units in JS tooling).
- `debugId` (matching bundles to maps by id) is not part of the 1st edition: check your tooling before relying on it.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Client says server crashed right after start | log line written to stdout | log to stderr / `window/logMessage` |
| Diagnostics appear on the wrong character after Arabic text or emoji | byte or code-point columns sent as UTF-16 | negotiate `positionEncoding` or convert |
| Stale diagnostics after fast typing | results of old versions published | tag work with the document version; drop stale |
| Editor freezes on big files | parsing on the message loop, no debounce | async worker, debounce, cancellation |
| Completion duplicates the typed prefix | `insertText` without a replace range | `textEdit` with the word range |
| Semantic colours shifted by one token | absolute instead of relative token encoding | encode deltas against the previous token |
| Formatter moves a comment to another statement | naive comment attachment | leading/trailing/dangling rules; corpus tests |
| ESLint rule fixes conflict or loop | overlapping fix ranges, non-idempotent fix | narrow ranges, one fix per problem, test `output` |
| Biome plugin never fires on CSS | pattern defaults to JS/TS | `language css;` at the top |
| Stack traces map to transpiled code | maps not composed across steps | remap through every step; ship the final map |

## Sources
- https://microsoft.github.io/language-server-protocol/ , https://microsoft.github.io/language-server-protocol/specifications/lsp/3.18/specification/
- https://registry.npmjs.org/vscode-languageserver/latest , https://crates.io/api/v1/crates/tower-lsp-server , https://pypi.org/project/pygls/
- https://eslint.org/docs/head/use/migrate-to-10.0.0 , https://registry.npmjs.org/eslint/latest
- https://biomejs.dev/linter/plugins/ , https://biomejs.dev/reference/gritql/
- https://docs.astral.sh/ruff/faq , https://pypi.org/project/ruff/
- https://426.ecma-international.org/1.0/index.html , https://ecma-international.org/publications-and-standards/standards/ecma-426
- https://registry.npmjs.org/prettier/latest , https://registry.npmjs.org/@biomejs/biome/latest
