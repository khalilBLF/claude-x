# Parsing techniques, error recovery, tree-sitter, regex and fuzzing

> Read when: designing a grammar or lexer, choosing between hand-written parsing, a generator or combinators, adding error recovery and readable diagnostics, writing a tree-sitter grammar or using incremental parsing, fixing a ReDoS, or fuzzing a parser. Versions verified on registries on 2026-12-18.

## Lexer
- Hand-write it: a loop over bytes (or chars) with a `switch` on the first character, maximal munch (`>=` before `>`), identifiers then a keyword table lookup. Regex-per-token lexers are slow and hide precedence bugs.
- Token = `{kind, start, end}` byte offsets into the source; slice text on demand. Keep trivia (whitespace, comments, newlines) as tokens or attached leading/trailing trivia if any tool rewrites code.
- Line/column: build a `lineStarts` array once; `line = upperBound(lineStarts, offset) - 1`. Count `\r\n`, `\n` and lone `\r` as line breaks (LSP counts all three).
- Identifiers beyond ASCII: follow Unicode UAX #31 (`XID_Start` + `XID_Continue`) and decide on NFC normalization, or Arabic and accented identifiers compare unequal. Reject bidi control characters (U+202A-U+202E, U+2066-U+2069) in identifiers and warn in strings/comments ("Trojan Source").
- Modes: string interpolation (`"a ${b} c"`), template literals, heredocs and regex literals need a mode stack in the lexer or parser-driven lexing (the parser tells the lexer what it expects).
- Indentation languages: emit `INDENT`/`DEDENT` from an indentation stack at line starts; forbid mixed tabs/spaces or define tab width.
- Contextual keywords (`async`, `type`, `of`) stay identifiers in the lexer and are recognised by the parser, so old code using them as names keeps parsing.

## Grammar design that parses well
- Aim for LL(1)-ish: each construct identifiable by its first token or two. It gives simple code and good error messages.
- Known traps: dangling `else` (bind to nearest `if`, document it); generics vs comparison (`a < b > (c)`), solve with `::<>`, brackets, or a rule-based disambiguation; statement vs expression ambiguity of `{`; newline-sensitive statements (decide terminators explicitly; avoid JS-style automatic insertion rules).
- Allow trailing commas everywhere a list appears; reserve future keywords early.
- Precedence table in the docs, numeric binding powers in code, one source of truth.

## Algorithms and when they fit
| Technique | Strengths | Weaknesses | Typical tools |
|---|---|---|---|
| Recursive descent + Pratt | best errors and recovery, fast, debuggable | you write and maintain it | rustc, Go, TypeScript, rust-analyzer, Roslyn |
| PEG (ordered choice) | no ambiguity reports, easy to write, lexerless possible | ordering hides ambiguity; left recursion loops; backtracking cost (packrat = memory) | Peggy 5.1, pest 2.9, Ohm 17.5 |
| LL(*) / ALL(*) | handles most grammars, many targets, listeners/visitors | generated code size, runtime dependency, JS cold start | ANTLR 4.13.2 |
| LR / LALR(1) | linear time, conflicts found at build time | shift/reduce conflicts need grammar surgery; weaker errors | Bison, Lark `parser='lalr'` |
| Earley / GLR | any CFG incl. ambiguous | slower; ambiguity must be resolved later | Lark `parser='earley'`, tree-sitter (GLR on conflicts) |
| Combinators | parsers as values in the host language | error messages and performance need care; backtracking surprises | nom, chumsky, winnow (Rust), parsec-family |
| Parsing library without codegen | grammar in code, fast, good recovery hooks | JS/TS only | Chevrotain 13.6 |
| Language workbench | grammar -> AST types + LSP + validation | opinionated architecture | Langium 4.5 (TypeScript) |

Tool facts (2026-12-18): tree-sitter CLI and runtime 0.27.3 (MIT), web-tree-sitter 0.27.3, ANTLR 4.13.2 (BSD-3), Lark 1.3.1 (MIT; Earley, LALR(1), CYK), pest 2.9.7 (MIT OR Apache-2.0), Peggy 5.1.1 (MIT), Chevrotain 13.2.0 (Apache-2.0), Ohm 17.5.0 (MIT), Langium 4.5.0 (MIT).

## Pratt parsing in one paragraph
Each infix operator gets a pair `(left_bp, right_bp)`. `expr(min_bp)` parses a prefix/atom, then loops: peek an operator; if its `left_bp < min_bp`, stop; else consume it and parse the right side with `expr(right_bp)`. Left-assoc: `right_bp = left_bp + 1`; right-assoc: `left_bp > right_bp`. Prefix operators have only a right power, postfix (call, index, `!`) only a left power and are checked in the same loop before infix. Ternary `a ? b : c` is an infix `?` whose middle is parsed with `expr(0)` and then `expect(':')`.

## CST vs AST
- AST: semantic shape only, fine for interpreters and compilers.
- Lossless CST (every token and trivia, error nodes anywhere): required for formatters, refactorings and IDEs. Common design: a green tree (immutable, position-independent, shareable) plus a red/cursor layer that computes absolute offsets and parents on demand (Roslyn, rust-analyzer's rowan, Biome).
- Typed AST views over a CST give both: `FnDecl::name(&self) -> Option<Name>` returns `None` on broken code instead of panicking.

## Error recovery
1. Never abort on the first error in a tool users type into. Batch compilers can stop after N errors.
2. Missing token: report "expected `)`", pretend it was there (do not consume), continue. Unexpected token: wrap it in an Error node and skip it.
3. Synchronise at recovery points: statement boundaries, closing delimiters, tokens that can start the next item (FIRST sets) or follow the current one (FOLLOW of enclosing rules). In loops, decide per token: skip it (it belongs nowhere) or break (an enclosing rule can use it).
4. Progress invariant: every iteration consumes at least one token; a fuel counter that panics in debug builds catches violations in tests.
5. Event-based tree building (emit `Open`/`Close`/`Advance` events, build the tree afterwards) makes it cheap to wrap already-parsed nodes, for example `f(1)(2)` or `a.b.c`.
6. Cascades: after an error, suppress further errors until a token is consumed successfully; never report two errors at the same span; an `Error` type in the checker unifies with everything.
7. tree-sitter recovers automatically and marks `ERROR` and `MISSING` nodes; query for them to produce diagnostics.

## Diagnostics people can act on
```
error[E0308]: expected `)`, found `{`
  --> main.lang:12:18
   |
12 |   if (x > 3 {
   |      -        ^ expected `)`
   |      |
   |      unclosed `(` opened here
   = help: add `)` before `{`
```
- Structure: severity, stable code, message, primary span, secondary labelled spans, notes/help, optional machine-applicable fix (text edits). Keep it data; render separately for CLI, LSP and JSON.
- Renderers: Rust `codespan-reporting`, `ariadne`, `miette`; JS `@babel/code-frame`. Width of tabs, CJK/emoji (2 columns) and combining marks breaks caret alignment: compute display width per grapheme.
- Arabic or other RTL text in a line: terminals reorder it, so carets under it can point to the wrong glyphs; also print the column and the offending token text.
- Test diagnostics with snapshot files (input -> rendered output) so wording changes are reviewed.

## tree-sitter grammars
- Workflow: `tree-sitter init` (creates `grammar.js` and project files), `tree-sitter generate` (writes `src/parser.c`, `src/grammar.json`, `src/node-types.json`), `tree-sitter test` (corpus in `test/corpus/*.txt`: name, input, `---`, expected S-expression), `tree-sitter parse file --cst`, `tree-sitter build --wasm` for web use (WASI SDK).
- DSL: `seq`, `choice`, `repeat`, `repeat1`, `optional`, `prec(n, ...)`, `prec.left`, `prec.right`, `prec.dynamic`, `token`, `token.immediate`, `alias`, `field('name', ...)`; grammar-level `extras` (whitespace, comments), `word` (keyword extraction: keywords do not match inside identifiers), `conflicts` (allow GLR on purpose), `externals` (external scanner in C for heredocs, indentation, nested comments), `supertypes`, `inline`.
- Name fields for everything a consumer queries (`field('name', $.identifier)`), and hide helper rules with a leading underscore.
- Queries (`queries/highlights.scm`, `locals.scm`, `injections.scm`): S-expression patterns with `@captures` and predicates `#eq?`, `#match?`.
- Real-world check: `tree-sitter parse 'examples/**/*.ext' --quiet --stat` reports the share of files with errors; aim at 100% on valid code.
- External scanners are C: keep them small, bounds-check, fuzz.

## Incremental parsing
- Edit the old tree with the change (`start_byte`, `old_end_byte`, `new_end_byte`, and the three matching row/column points), then parse the new text passing the old tree; unchanged subtrees are reused. Nodes held from before the edit need `ts_node_edit` too, or re-fetch them.
- Columns in tree-sitter points are bytes; LSP positions default to UTF-16 units. Convert in one function, test with Arabic, emoji and CRLF.
- Use changed ranges between old and new tree to re-highlight or re-diagnose only what changed.
- Hand-written parsers can be made incremental at item level: reparse only the top-level item whose span contains the edit (works well for brace-delimited languages).

## Regex engines and ReDoS
- Backtracking engines (JS, Python `re`, Java, PCRE, .NET default) can take exponential time on patterns with nested or overlapping quantifiers: `(a+)+`, `(a|a)*`, `(\w|\d)+$`, `(.*,)*`, `\s*\w*\s*$` variants.
- Linear-time engines: RE2 (and `re2` bindings for Node/Python), Go `regexp`, Rust `regex`, .NET `RegexOptions.NonBacktracking` (.NET 7+). They drop backreferences and lookaround.
- V8 has an experimental linear engine behind flags (`--enable-experimental-regexp-engine` for the non-standard `l` flag; fallback after excessive backtracking via `--enable-experimental-regexp_engine-on-excessive-backtracks`): not a production defence.
- Mitigations in order: rewrite the pattern (make alternatives disjoint, anchor, use possessive quantifiers or atomic groups where supported: Python 3.11+, Java, PCRE); cap input length before matching; run untrusted patterns in a linear engine; timeouts where the engine has them (.NET `matchTimeout`, Python third-party `regex` module `timeout=`); in Node run risky matching in a worker you can terminate.
- Detect: `eslint-plugin-regexp` (`regexp/no-super-linear-backtracking`), `recheck`, and fuzz with long near-matching strings.
- Never build a regex from user input without escaping it (`RegExp.escape` where available, else escape `[.*+?^${}()|[\]\\]`).

## Fuzzing parsers
- Properties: (1) no crash/panic/exception other than diagnostics; (2) terminates within a time budget (hangs are bugs); (3) round-trip: `parse(print(parse(x)))` equals `parse(x)`; (4) formatter idempotence; (5) differential: same answer as a reference implementation or the previous version.
- Seeds: the test corpus plus real files; add a dictionary of keywords and punctuation (libFuzzer `-dict=`).
- Byte-level fuzzers find lexer bugs fast but rarely reach deep syntax: add grammar-aware generation (generate ASTs with fast-check `fc.letrec` or Hypothesis strategies, print them, parse back).
- Tools: Rust `cargo fuzz run <target> -- -max_total_time=300 -timeout=5`; Go `func FuzzParse(f *testing.F)` + `go test -fuzz=FuzzParse -fuzztime=5m`; Python Atheris; JS Jazzer.js or fast-check property tests; C/C++ libFuzzer/AFL++ with ASan/UBSan.
- Every crash becomes a corpus test before the fix (red-green).

## Sources
- https://matklad.github.io/2020/04/13/simple-but-powerful-pratt-parsing.html (facts only)
- https://matklad.github.io/2023/05/21/resilient-ll-parsing-tutorial.html (facts only)
- https://tree-sitter.github.io/tree-sitter/creating-parsers/1-getting-started.html , https://tree-sitter.github.io/tree-sitter/cli/parse.html , https://tree-sitter.github.io/tree-sitter/cli/build.html , https://tree-sitter.github.io/tree-sitter/using-parsers/3-advanced-parsing.html
- https://v8.dev/blog/non-backtracking-regexp
- https://pypi.org/project/lark/ , https://crates.io/api/v1/crates/pest , https://registry.npmjs.org/chevrotain/latest , https://registry.npmjs.org/peggy/latest , https://registry.npmjs.org/antlr4/latest
