# Compilers, parsers and language tooling

> Load when: code that reads or transforms code: grammars (`*.g4`, tree-sitter `grammar.js` + `tree-sitter.json`, `*.lark`, `*.pest`, `*.peggy`/`*.pegjs`, `*.ohm`, `*.langium`, `*.y`/`*.l`), lexer/parser/AST/visitor code, interpreters, bytecode VMs, type checkers/inference, codegen (JS/WASM/LLVM/Cranelift), DSLs, template engines, language servers (`vscode-languageserver`, `tower-lsp-server`, `pygls`), formatters, ESLint/Biome rules, source maps, parser fuzzing, ReDoS. Skip when: one-off codemod (`refactoring-migration`), running a linter (`languages`), CLI flags (`cli-tools`). Verified: 2026-12-21.

## Inspect first
1. Grammar sources vs generated output (`src/parser.c`, `*Parser.java`/`*Lexer.py`, peggy `parser.js`): find the generate command (package.json, Makefile, build.rs); generated files are never hand-edited.
2. Tool and runtime versions: `tree-sitter --version` vs the `tree-sitter`/`web-tree-sitter` runtime; ANTLR tool jar vs `antlr4` runtime package; `npx peggy --version`; `pip show lark`; `cargo tree -i pest`.
3. The language reference: spec, EBNF, precedence table, examples. No spec? Write the precedence/associativity table before coding.
4. Existing corpus: `test/corpus/*.txt` (tree-sitter), golden `*.expected`, snapshots, fuzz corpora. Parser work without a corpus is guesswork.
5. Position model: byte offsets vs UTF-16 units vs code points; 0- or 1-based line/column; where spans live on nodes. Mismatches show up as wrong squiggles on Arabic, emoji and CRLF.
6. Error model: first-error abort or recovery? Diagnostics as values or exceptions? Who renders them (CLI, LSP, browser)?
7. Consumers of the AST (formatter, LSP, interpreter, linter): a node-shape change ripples to all.
8. Input sizes and latency budget (multi-MB files, per-keystroke editor work).

## Defaults (versions verified 2026-12)
| Choice | Default | When to deviate |
|---|---|---|
| Parser for a real language | hand-written lexer + recursive descent + Pratt for expressions | generator for prototypes or many dialects |
| Editor parsing (highlight, folds, structural queries) | tree-sitter 0.27.3 (MIT): incremental, error-tolerant | compiler front ends needing exact semantics |
| Multi-target generator | ANTLR 4.13.2 (BSD-3, ALL(*)) | slow cold start in JS; Chevrotain instead |
| JS/TS parsing library | Chevrotain 13.6 (Apache-2.0, no codegen); Peggy 5.1 (MIT, PEG); Ohm 17.5 (MIT) | Langium 4.5 when the DSL needs an LSP out of the box |
| Python | Lark 1.3.1 (LALR fast, Earley for ambiguity; LALR `Reduce/Reduce collision` = ambiguous rules) | hand-written for best errors |
| Rust | hand-written or pest 2.9.7 (PEG) | combinators (nom 8, winnow 1.0, chumsky 0.14) for binary formats |
| Interpreter | tree-walking over a resolved AST | bytecode VM once profiling shows dispatch/allocation dominate |
| Native codegen | Cranelift 0.139 (fast compiles, JIT) | LLVM 23.1 (23.1.8) for peak optimization |
| WASM target | Wasm 3.0 features (GC, tail calls, exceptions, memory64) are standard since 2025-09 | check engine support for each feature |
| LSP | spec 3.18; vscode-languageserver 11.0.2 (TS), tower-lsp-server 0.23 (Rust), pygls 3.0 (Python >= 3.11) | stdio transport unless the editor needs sockets |
| JS lint rules | ESLint 10.17 (flat config only, Node ^20.19/^22.13/>=24); Biome 2.6 GritQL/JS plugins; oxlint 1.98 | ESLint 9 is end-of-life since 2026-08-06 |
| Python lint rules | Ruff 0.17 has no third-party plugins: flake8 plugin, ast-grep or libcst | contribute a rule upstream |
| Formatter | Prettier 3.10 plugin or Biome 2.6; Wadler-style document IR | |
| Source maps | ECMA-426 (1st edition Dec 2024): generate with a library | |
| Untrusted regex | linear engine (RE2, Go `regexp`, Rust `regex`, .NET `NonBacktracking`) | backtracking only on trusted patterns and bounded input |

## Rules
1. Grammar and corpus first: EBNF + precedence/associativity table + 20-50 input/expected-tree cases, including invalid input, before the parser: the corpus is the spec.
2. Tokens and nodes carry spans as byte offsets `[start, end)`; derive line/column with a line-start index; convert to UTF-16 at the LSP boundary unless `utf-8` was negotiated.
3. Parse expressions with Pratt binding powers, not one function per level; left-assoc `(l, l+1)`, right-assoc `(l+1, l)`.
4. Remove left recursion for PEG/recursive descent (loops instead): left recursion recurses forever.
5. Every parser loop consumes a token or exits; add a fuel/step counter in debug builds. Hangs on bad input are the commonest parser bug.
6. Cap nesting depth (for example 256-1000) and report a diagnostic: deep input overflows the native stack and crashes.
7. Recover, do not abort: on error emit an Error node, skip to a sync token (`;`, `}`, keyword in FOLLOW/FIRST), continue; suppress cascades (one diagnostic per span).
8. Diagnostics: stable code, primary span, message `expected X, found Y`, secondary labels, optional help/fix; never "syntax error" alone.
9. Keep phases separate (lex -> parse -> resolve -> check -> lower -> emit); AST immutable, analysis results in side tables keyed by node id.
10. Formatters and tooling that rewrite code keep trivia (comments, blank lines): use a CST or attach trivia to tokens.
11. Formatters are idempotent and semantics-preserving: test `fmt(fmt(x)) == fmt(x)` and `parse(fmt(x)) ~ parse(x)`.
12. Generated parsers: regenerate in CI and fail on diff; pin tool = runtime version.
13. Untrusted programs, templates and regexes run with step, memory and time limits and no host access.
14. Fuzz any parser that sees user input (no crash, no hang, round-trip) before shipping.

Expert moves:
- Every bug becomes a corpus case before the fix; target 100% clean parses of a real-world corpus.
- One lossless CST shared by compiler, formatter and LSP; semantics live in a lowered AST/HIR.
- Hand-written recursive descent + Pratt for real languages: better errors and incremental reuse than generators.
- Byte spans inside, one conversion point at the edge (LSP, CLI).
- Per-keystroke work in tens of ms; heavier work debounced, cancellable, cached by content hash.
- Annotated definitions + levels-based generalisation keep checking local and near-linear (`type-checkers.md`).
- Fuzz 5 minutes per PR and nightly longer; a hang counts as a crash.

## Patterns
Pratt expression parser (TypeScript):
```ts
type Tok = {kind: string; text: string; start: number; end: number};
const infix: Record<string, [number, number]> = {
  '||': [1, 2], '&&': [3, 4], '==': [5, 6], '<': [7, 8],
  '+': [9, 10], '-': [9, 10], '*': [11, 12], '/': [11, 12], '**': [16, 15], // right-assoc
};
const PREFIX_BP = 13;
function expr(p: Parser, minBp = 0): Expr {
  let t = p.next(), lhs: Expr;
  if (t.kind === 'num') lhs = {k: 'num', v: Number(t.text), span: [t.start, t.end]};
  else if (t.kind === '(') { lhs = expr(p, 0); p.expect(')'); }
  else if (t.text === '-' || t.text === '!') { const r = expr(p, PREFIX_BP); lhs = {k: 'unary', op: t.text, r, span: [t.start, r.span[1]]}; }
  else return p.errorNode(t, 'expected an expression');       // consumes t: progress guaranteed
  for (;;) {
    const op = p.peek(); const bp = infix[op.text];
    if (!bp || bp[0] < minBp) break;
    p.next(); const rhs = expr(p, bp[1]);
    lhs = {k: 'bin', op: op.text, l: lhs, r: rhs, span: [lhs.span[0], rhs.span[1]]};
  }
  return lhs;
}
```
With prefix `-` at 13 below `**` (16), `-2 ** 2` parses as `-(2 ** 2)`; `2 ** 3 ** 2` is right-assoc; `1 - 2 - 3` is left-assoc.

Statement-level recovery:
```ts
function block(p: Parser): Stmt[] {
  const out: Stmt[] = [];
  while (!p.at('}') && !p.atEOF()) {
    const before = p.pos;
    const s = stmt(p);
    if (s.k === 'error') p.skipUntil([';', '}', 'let', 'fn', 'if', 'return']);
    if (p.at(';')) p.next();
    if (p.pos === before) p.next();                          // progress invariant
    out.push(s);
  }
  return out;
}
```
ESLint 10 rule with fix and tests:
```js
export default {
  meta: {type: 'suggestion', fixable: 'code', messages: {noVar: 'Use let or const instead of var.'}, schema: []},
  create(context) {
    const sc = context.sourceCode;   // getSourceCode() removed in v10
    return {VariableDeclaration(node) {
      if (node.kind !== 'var') return;
      context.report({node, messageId: 'noVar', fix: (f) => f.replaceText(sc.getFirstToken(node), 'let')});
    }};
  },
};
// new RuleTester().run('no-var-lite', rule, {valid: ['let a = 1'],
//   invalid: [{code: 'var a = 1', errors: [{messageId: 'noVar'}], output: 'let a = 1'}]});
```
(Sketch: a real fix must check hoisting/redeclaration. v10 RuleTester rejects `type` in errors and `errors`/`output` in valid cases.)

ReDoS: `/^(\w+\s?)*$/` on `"a".repeat(30) + "!"` backtracks exponentially. Fix the shape (no nested quantifiers over overlapping sets: `/^\w+(?:\s\w+)*$/`), bound input length, or use a linear engine (`re2` bindings, Go/Rust regex). Python 3.11+ has atomic groups and possessive quantifiers.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Parser hangs on some broken input | loop without consumption; left recursion in PEG | progress invariant, fuel, rewrite recursion as loop |
| Crash on `((((...` 10k deep | unbounded recursion | depth limit with a diagnostic |
| `1 - 2 - 3` gives 2 | right-assoc binding powers on `-` | `(l, l+1)` for left-assoc |
| `-2 ** 2` gives 4 | unary binds tighter than `**` | prefix bp below `**` |
| One typo, 200 errors | no recovery or cascade suppression | sync tokens, Error nodes, one diagnostic/span |
| Squiggles shifted after Arabic/emoji | byte vs UTF-16 vs code point columns | byte spans inside; convert at the LSP edge; honour `positionEncoding` |
| Formatter drops comments | AST without trivia | CST or token-attached trivia |
| Formatter output changes on second run | non-idempotent layout | idempotence test on corpus |
| ESLint plugin: `context.getSourceCode is not a function` | v9-era API on ESLint 10 | `context.sourceCode`, `context.filename`; `@eslint/v9-to-v10-custom-rules` codemod |
| Runtime warns tool/runtime version mismatch (ANTLR) | regenerated with a different tool version | pin both, regenerate |
| tree-sitter: incompatible language version | grammar generated for another ABI than the runtime | regenerate with the matching CLI |
| Stack traces point to wrong lines | map columns 1-based, missing `sources`/`sourcesContent`, chain not composed | 0-based per ECMA-426; compose maps through each step |
| CPU pegged by one request | catastrophic regex backtracking | rewrite pattern, linear engine, input cap |
| Template renders `<script>` from user data | autoescape off or `| safe` misuse | autoescape by default; escape per context |

## Security
General: `../security/MODULE.md`.
- Untrusted programs/DSLs: step budget, memory and recursion caps, wall-clock timeout; no `eval`, FFI, file or network builtins unless capability-passed. Node `vm` is no sandbox (`this.constructor.constructor` reaches `process`): use an isolate, a process or a Wasm-hosted interpreter.
- Server-side template injection: never compile user input as a template; sandboxed engines still leak via attribute access, so allowlist.
- ReDoS in validators, routers, lexers built from regexes: linear engines or bounded input.
- Parser DoS: deep nesting, huge literals, quadratic backtracking in PEG without memoization; XML/YAML entity or alias expansion bombs: disable entities, cap aliases.
- Native parsers (C tree-sitter external scanners, hand-written C/C++): fuzz with sanitizers; out-of-bounds reads are real CVEs.
- LSP servers/editor extensions see cloned repos: no project code execution (build scripts, config evaluation) without workspace trust.
- Public source maps with `sourcesContent` publish your source: upload privately to the error tracker.

## Performance
- Lexer: one pass over bytes, `switch` on the first byte, no regex per token; intern identifiers.
- Arena-allocate nodes (index-based ids) in Rust/C++; avoid per-node maps; flat token arrays.
- Editors: incremental reparse (tree-sitter `edit` + reparse with the old tree), debounce diagnostics, cancel stale requests, cache per-file results keyed by content hash.
- PEG: packrat memoization trades memory for linear time; profile before enabling globally.
- Interpreters: resolve variables to slots at compile time (no name lookup at runtime); bytecode with a tight dispatch loop; avoid allocating per arithmetic op.
- Measure on real inputs: largest corpus file, keystroke latency, `tree-sitter parse --time`.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Gate | `kit/gate.mjs` | PASS/FAIL |
| Corpus / golden | `tree-sitter test`; snapshot tests (input -> S-expression AST, input -> diagnostics) | PASS/FAIL |
| Real-world error rate | `tree-sitter parse 'corpus/**/*.ext' --quiet --stat` | 100% clean on valid files |
| Idempotence and round-trip | property test: `fmt(fmt(x)) == fmt(x)`, `print(parse(x))` reparses equal | PASS/FAIL |
| Fuzz (time-boxed) | `cargo fuzz run parse -- -max_total_time=300`; `go test -fuzz=FuzzParse -fuzztime=5m`; Atheris; fast-check | no crash/hang = PASS |
| Lint rules | ESLint `RuleTester`, Biome plugin fixtures | PASS/FAIL |
| LSP | scripted client session (initialize, didOpen, request, shutdown) | PASS/FAIL |
- Parser/rule bug fix: failing input into the corpus first, proved with `kit/redgreen.mjs`.

## Review checklist
- [ ] Grammar/precedence table and corpus (incl. invalid inputs) updated with the change.
- [ ] Byte-offset spans; UTF-16/line-col conversion in one place.
- [ ] Every parser loop makes progress; nesting depth capped; fuzz target for user-facing parsers.
- [ ] Error nodes + recovery; diagnostics have code, span, expected/found.
- [ ] Generated files regenerated with the pinned tool, never hand-edited.
- [ ] Formatter keeps comments, stays idempotent; lint autofixes cannot change behaviour (else suggestions).
- [ ] No unbounded backtracking regex on untrusted input; untrusted code/templates sandboxed with limits.
- [ ] LSP handlers cancellable, never block the message loop, honour position encoding.

## Go deeper
- `parsing-techniques.md`: lexers, grammar design, recursive descent, Pratt, PEG vs LR vs Earley, generators, error recovery, diagnostics, tree-sitter grammars, incremental parsing, ReDoS, fuzzing.
- `language-servers.md`: LSP 3.18 lifecycle, position encodings, sync, diagnostics, semantic tokens, server libraries, VS Code wiring, testing; formatters; lint rules; source maps.
- `interpreters-vms.md`: tree-walking vs bytecode, closures, VM design, GC, codegen to JS/WASM/LLVM/Cranelift, DSL and config-language design, template engines.
- `type-checkers.md`: open for type checkers: bidirectional rules, unification (occurs check, levels), value restriction, variance, narrowing, traits, exhaustiveness, error quality.
- `ir-and-optimization.md`: open for the middle end: IR levels, CFG/dominators, SSA, dataflow, pass order, miscompile traps, e-graphs vs aegraph, salsa-style incremental queries, compiler testing.

## Sources
- LSP 3.18 specification: https://microsoft.github.io/language-server-protocol/specifications/lsp/3.18/specification/
- ESLint v10 migration: https://eslint.org/docs/head/use/migrate-to-10.0.0
- ECMA-426 source maps: https://426.ecma-international.org/1.0/index.html
- WebAssembly 3.0: https://webassembly.org/news/2025-09-17-wasm-3.0/
- tree-sitter incremental parsing: https://tree-sitter.github.io/tree-sitter/using-parsers/3-advanced-parsing.html
- Pratt parsing (facts): https://matklad.github.io/2020/04/13/simple-but-powerful-pratt-parsing.html
- Resilient LL parsing (facts): https://matklad.github.io/2023/05/21/resilient-ll-parsing-tutorial.html
- V8 non-backtracking RegExp: https://v8.dev/blog/non-backtracking-regexp
- Ruff FAQ (plugins): https://docs.astral.sh/ruff/faq ; Biome plugins: https://biomejs.dev/linter/plugins/
- Versions: https://registry.npmjs.org/tree-sitter-cli/latest
