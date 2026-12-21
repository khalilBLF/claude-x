# Interpreters, VMs, type checkers, code generation and DSL design

> Read when: building an interpreter or bytecode VM, adding name resolution or a type checker, emitting JS/WASM/LLVM/Cranelift code, designing a config language or DSL, or writing/securing a template engine. Versions verified on 2026-12-18 where marked.

## Pipeline and where to stop
source -> lexer -> parser -> AST -> resolver (scopes, slots) -> checker (types) -> lowering (IR) -> backend (tree-walk | bytecode VM | transpile | native).
- Stop at the earliest stage that meets the need. A DSL that evaluates rules a few thousand times needs a tree-walker over a resolved AST, not a VM.
- Keep each stage a pure function of the previous stage's output; that makes snapshot tests per stage possible.

## Tree-walking interpreter
- `eval(node, env)` with one case per node kind. Fast enough for configs, rule engines, teaching languages, REPLs.
- Do name resolution once before evaluation: a resolver pass records, for each variable use, how many scopes up and which slot. Then environments become arrays indexed by slot, not hash maps keyed by name, and closures capture the right binding (the classic bug: a closure sees a later shadowing declaration because lookup is dynamic).
- Control flow: `return`/`break`/`continue` as result values (`Completion{kind, value}`) or exceptions in the host language; exceptions are simpler but slow in some hosts.
- Deep recursion in user programs overflows the host stack: count depth and raise a clean "stack overflow" language error at a fixed limit, or use an explicit stack.
- Errors carry spans; a runtime error prints the source line with a caret.

## Bytecode VM
- Compile the resolved AST to a flat code array per function plus a constant pool. Two designs:
  - stack VM (CPython, JVM, WASM, clox): simple compiler, compact code, more instructions executed;
  - register VM (Lua 5, Dalvik): fewer, wider instructions and fewer copies, harder register allocation in the compiler.
- Dispatch: a `switch` in a loop is the portable baseline; computed goto (`&&label` in GCC/Clang) or tail-call dispatch (Rust `become` is unstable; Clang `musttail`) are faster when available. Measure before switching.
- Closures: compile-time upvalue analysis; at runtime an upvalue points to the stack slot while the variable is live and is "closed" (copied to the heap) when the enclosing frame returns.
- Keep a line table (instruction offset -> source line, run-length encoded) so errors and debuggers map back to source.
- Calls: a frame stack (function, instruction pointer, base slot); check arity on call; cap frame depth.
- Superinstructions and inline caches (cache the shape/class seen at a property-access site) are the next steps; do them only after profiling shows dispatch or lookup dominates.

## Values and memory
- Representation options: tagged union (simple, larger), NaN-boxing (all values in 64 bits: doubles plus pointers/ints in NaN payloads; fast, platform-assumption-heavy), pointer tagging (small ints in the low bits).
- Strings: intern identifiers and short strings so equality is pointer comparison; keep a hash cached in each string.
- GC choices: reference counting (prompt, cannot collect cycles alone; add a cycle collector or forbid cycles), mark-sweep (simple; pause proportional to heap), generational/incremental (lower pauses, much more code). In a host with GC (JS, Python, Go, JVM, .NET) reuse the host's objects and GC instead of writing one.
- GC bugs come from unrooted temporaries: an object allocated mid-expression, held only in a native local, is collected by a GC triggered by the next allocation. Stress test with "collect on every allocation".

## Type checking
- Bidirectional checking is the practical default: `infer(expr) -> type` for expressions whose type flows out (variables, calls, literals, annotated terms) and `check(expr, expected)` for those that need a type flowing in (lambdas, empty collections, numeric literals with overloading). Annotations at function boundaries keep inference local and errors readable.
- Hindley-Milner when the language wants full inference without annotations: generate type variables, unify with an occurs check (`a = List[a]` must fail, or unification loops), generalise at `let`, instantiate at use. Use a union-find structure for type variables. Do not generalise mutable references (value restriction).
- Subtyping plus inference gets hard quickly: structural records, unions and generics each need their own design; copy a documented system (TypeScript's, Flow's, a local type inference paper) instead of inventing one.
- Error recovery: give ill-typed expressions an `Error` type that unifies with anything and suppresses follow-up errors, so one mistake yields one message.
- Exhaustiveness of `match` over sum types is a checker feature users value highly; implement it with a usefulness/matrix algorithm, not ad hoc.

## Code generation backends
| Target | Tooling | Notes |
|---|---|---|
| JavaScript | print from AST, emit source maps (see language-servers.md) | cheapest real backend; watch tail calls (none in practice) and integer semantics (doubles, `BigInt`); use trampolines or loops for deep recursion |
| WebAssembly | Binaryen (`wasm-opt`), Rust `wasm-encoder`/`walrus`, wabt for text | Wasm 3.0 was announced 2025-09-17 (verified 2026-12) with GC types, tail calls, exception handling, memory64 and multiple memories; check target runtimes before relying on each feature |
| LLVM | C++ API, Rust `inkwell`, Python `llvmlite` | LLVM 23.1.8 (verified 2026-12-21). Emit every local as an `alloca` in the entry block and let `mem2reg` build SSA; verify each module (`verifyModule`) before optimising |
| Cranelift | `cranelift-codegen` + `cranelift-frontend` (`FunctionBuilder`), `cranelift-jit`/`-object` | 0.139.0 (verified 2026-12-21), Apache-2.0 WITH LLVM-exception. Fast compile, fewer optimisations than LLVM; `FunctionBuilder` declares variables and builds SSA for you |
| C | print C source | portable, uses the system compiler; careful with undefined behaviour (signed overflow, aliasing) |

Rules for any backend:
- Lower to a small IR first (three-address code or SSA) and run your own simple passes there (constant folding, dead code); backends then stay thin.
- Pin the toolchain version (LLVM APIs change between major versions; inkwell/llvmlite each support specific LLVM versions).
- Differential testing: run the same program on the interpreter and the compiled backend and compare outputs; this catches most codegen bugs.

## Designing a config language or DSL
- First ask whether an existing language fits:
  - plain data: JSON, TOML;
  - data with validation and merging: CUE;
  - templated JSON: Jsonnet;
  - safe expressions or policies: CEL (non-Turing-complete, guaranteed termination, used for policy in Kubernetes and gRPC);
  - safe scripting with functions: Starlark (Python-like, deterministic, no unbounded loops by default);
  - embeddable general scripting: Lua, or Rhai in Rust.
- If you design one, decide early: Turing-complete or not (non-complete is easier to secure and analyse); typed or not; how imports work; what the error messages look like.
- YAML pitfalls when YAML is the carrier:
  - YAML 1.1 reads `no`, `yes`, `on`, `off` as booleans (the "Norway problem": country code `NO` becomes false);
  - leading-zero numbers and times like `22:22` become sexagesimal or octal in 1.1 parsers;
  - anchors and aliases enable billion-laughs blow-ups;
  - parse with YAML 1.2 semantics or a strict schema, and use safe loaders (`yaml.safe_load`, never `yaml.load` on untrusted input).
- Embedded DSL vs external DSL: an embedded (fluent API / builder in the host language) DSL gets tooling, types and debugging for free; build an external one only when non-programmers write it or it must be sandboxed.

## Template engines
- Autoescape must be on by default and contextual: HTML text, attribute, URL, JS and CSS contexts need different escaping. Go `html/template` and Jinja2 `autoescape=True` (or `select_autoescape`) do this; string concatenation does not.
- Server-side template injection (SSTI): never build a template from user input (`Template(user_string)`); pass user data only as variables. Jinja2, Twig, Freemarker and Velocity templates can reach code execution when attackers control the template text.
- Untrusted templates (users write their own email/page templates): use a logic-less or sandboxed engine designed for it, such as Liquid (Shopify) or Mustache/Handlebars without custom helpers, with render time and output size limits. Jinja2's `SandboxedEnvironment` reduces but does not remove the risk; keep it updated.
- Whitespace control and template inheritance are usability features; test them with snapshot tests.

## Security for anything that runs user code
- Limits: instruction or fuel counter, wall-clock timeout, memory/allocation cap, recursion depth, output size. Check them inside the dispatch loop, not only at call boundaries.
- Capability-based host API: the guest gets only the functions you pass in; no ambient filesystem, network, environment or clock unless granted.
- Language-level sandboxes inside the same process (Python `exec` with stripped builtins, Node `vm` module) are not security boundaries; isolate with WASM runtimes (Wasmtime with fuel/epoch interruption), separate processes with OS sandboxing, or a purpose-built language (CEL, Starlark).
- Deserialising bytecode or compiled images from untrusted sources must be validated (bounds, jump targets, stack heights), as WASM validation does.

## Testing
- Golden tests per stage: tokens, AST (printed), resolved AST, bytecode disassembly, program output. Keep a disassembler from day one.
- Spec-style test files: each test program carries its expected output and errors in comments, and a runner compares them (Crafting Interpreters' test suite uses this style).
- Fuzz the whole pipeline with grammar-generated programs; any crash, hang or sanitizer report is a bug. Differential-test the VM against the tree-walker.
- Benchmarks: a few fixed programs (fib, loops, string building, object allocation, method calls) tracked in CI to catch regressions.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Closure sees the wrong variable | dynamic name lookup in environments | resolver pass with static slots |
| Host process crashes on deep recursion | host stack overflow | depth limit with a language error, or explicit stack |
| Random corruption after GC added | unrooted temporary collected | root temporaries; stress-GC mode |
| Captured loop variable shares one value | one upvalue for the whole loop | fresh binding per iteration where the language promises it |
| Type checker loops forever | missing occurs check | occurs check in unify |
| One typo, 40 type errors | errors cascade | `Error` type that unifies silently |
| Numbers differ between interpreter and JS backend | integer vs double semantics | define numeric semantics, test differentially |
| LLVM verifier error after a change | malformed IR (missing terminator, phi mismatch) | `verifyModule` after each function; alloca + mem2reg |
| Template outputs `<script>` from user data | autoescape off or wrong context | contextual autoescape; never mark user data safe |
| Config `country: NO` reads as false | YAML 1.1 booleans | quote, YAML 1.2 parser or schema |
| Sandbox escape through builtins | in-process "sandbox" | WASM/process isolation or a safe language |

## Sources
- https://craftinginterpreters.com/ (facts only: resolver, closures and upvalues, clox VM, GC)
- https://webassembly.org/news/2025-09-17-wasm-3.0/ , https://github.com/WebAssembly/binaryen
- https://crates.io/api/v1/crates/cranelift-codegen , https://github.com/llvm/llvm-project/releases
- https://cel.dev/ , https://github.com/bazelbuild/starlark
- https://v8.dev/blog (inline caches and pointer compression background)
