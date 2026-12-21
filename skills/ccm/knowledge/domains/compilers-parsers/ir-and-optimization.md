# Compiler middle end: IR, SSA, analyses, incremental builds and compiler testing

> Read when: designing an intermediate representation, building a CFG or SSA form, writing dataflow analyses or optimization passes (constant propagation, DCE, GVN/CSE, LICM, inlining), deciding between classic passes and e-graphs, making a compiler or language server incremental (query-based, salsa), or hunting a miscompile (differential testing, program generators, test-case reduction, translation validation). Verified: 2026-12-19.

## 1. IR shape: one concern removed per lowering
| Level | Holds | Used for |
|---|---|---|
| AST/CST | syntax, trivia, spans | diagnostics, formatting, IDE features |
| HIR | desugared, names resolved, types attached | type checking, lints, borrow/effect checks |
| MIR / SSA CFG | basic blocks, explicit control flow, SSA values | optimization, analysis, codegen input |
| LIR / machine | target instructions, virtual then physical registers | instruction selection, register allocation |

- Do not optimize on the AST: every pass then re-implements control flow, scoping and evaluation order.
- Prefer block parameters (Cranelift, MLIR, Swift SIL) to phi nodes: the same expressive power, but edits never have to keep phis ordered at a block's head, and edge arguments make out-of-SSA copies obvious.
- Keep effects explicit: an ordered "skeleton" of side-effecting instructions (loads, stores, calls, traps) per block; pure operations can float and be deduplicated.
- Instructions live in arenas with integer ids; keep a use list only if you need replace-all-uses-with; keep a source span on every instruction for diagnostics and debug info.
- Fix the source language's evaluation order (argument order, short-circuit, compound assignment) during lowering, once; later passes must never re-derive it.

## 2. CFG, dominators, loops
- Split critical edges (an edge from a block with several successors to a block with several predecessors) before any pass inserts code on edges: out-of-SSA copies, LICM preheaders, instrumentation.
- Dominators: the Cooper-Harvey-Kennedy iterative algorithm over reverse postorder is short, robust and fast for real CFGs; Lengauer-Tarjan only when profiles show it matters. Dominance frontiers give phi/block-parameter placement.
- Visit order: reverse postorder for forward dataflow, postorder for backward; a wrong order still converges but takes many more iterations.
- Natural loops come from back edges whose target dominates the source. Irreducible control flow (goto-heavy code, lowered state machines) has no single header: either node-split it or make loop passes skip it explicitly.

## 3. Building SSA
| Approach | When |
|---|---|
| Braun et al. 2013 ("Simple and Efficient Construction of SSA Form"): on-the-fly variable lookup per block, sealed blocks, removal of trivial phis | front ends that emit SSA directly from the AST; no dominance frontiers needed |
| Cytron et al.: phis at iterated dominance frontiers, then renaming over the dominator tree | an existing non-SSA IR; pruned SSA with liveness to avoid dead phis |
| Every local as a stack slot, then promotion (LLVM `alloca` + `mem2reg`) | targeting LLVM; see `interpreters-vms.md` |

Leaving SSA: turn block arguments into parallel copies on (split) edges, then sequentialize them; naive copy insertion breaks on the swap problem (`a, b = b, a`) and the lost-copy problem.

## 4. Dataflow analysis that terminates and is right
- Define a lattice, a monotone transfer function per instruction and a meet at joins; iterate a worklist to a fixed point. Finite lattice height guarantees termination; infinite ones (integer intervals) need widening.
- Sparse beats dense: on SSA, track one fact per value instead of per program point.
- Sparse conditional constant propagation (Wegman-Zadeck) combines constant propagation with reachability: it proves branches dead that separate passes cannot.
- Liveness (backward) feeds dead-code elimination and register allocation; reaching definitions and available expressions are rarely needed once you have SSA.
- Unit-test analyses on tiny hand-written CFGs with expected facts per block, including loops and unreachable blocks.

## 5. A pass pipeline that pays for itself
1. CFG simplification (merge straight-line blocks, delete unreachable ones).
2. SSA construction.
3. SCCP.
4. Inlining with a size budget, a recursion guard and a growth cap per caller.
5. Peephole/algebraic simplification plus GVN/CSE.
6. Aggressive DCE (mark live from side effects and returns, sweep the rest).
7. Loop-invariant code motion into preheaders.
8. Cheap cleanups again after inlining.

Measure compile time and output size per pass on a real corpus; add a per-pass and per-function kill switch (in the spirit of LLVM's `-opt-bisect-limit`) so a miscompile can be bisected to one transformation.

## 6. Semantics traps that turn optimizations into miscompiles
- Integer overflow: decide wrap, trap or undefined in the language spec. With wrapping, `x + 1 > x` is not always true; with trapping, a trap is an effect and cannot be removed or reordered.
- Floating point: `x * 0.0 -> 0.0`, `x - x -> 0.0`, `x == x -> true` and reassociation are all wrong under NaN, infinities or signed zero. Fast-math is opt-in per operation or function, never a global default.
- Division can trap (zero; `INT_MIN / -1`): never hoist or speculate it out of the condition that guarded it.
- Memory: a load may not move across a store that may alias it; without alias analysis, assume everything aliases. Volatile, atomic and memory-mapped I/O accesses keep their order and count.
- Calls may throw, loop forever or write memory: no reordering across them without effect summaries.
- Avoid LLVM-style `undef` in your own IR unless you are prepared for its semantics; use explicit traps and `unreachable`.

## 7. E-graphs, honestly
- Equality saturation (for example the `egg` library) applies all rewrites until nothing changes, removing phase-ordering problems, but can grow without bound: run it with node and time limits and a cost model for extraction.
- Cranelift's production design (aegraph, described by its author in 2026): pure operations in an acyclic, hash-consed graph with union nodes; side effects stay in a CFG skeleton; each node is rewritten eagerly once at creation (no saturation, no rebuild); a bottom-up cost pass extracts the cheapest form; dominator-tree "elaboration" places values back into blocks. This one mechanism subsumes GVN, LICM, rematerialization, DCE, constant folding and algebraic simplification.
- Its measured lesson: the sea-of-nodes-with-skeleton structure gave the benefit; keeping several equivalent forms mattered little (average e-class size about 1.13, about 0.1% runtime gain) and cost about 7-8% compile time. For a new compiler, hash-consing plus dominator-based placement is the high-value part; full saturation rarely pays outside superoptimization and rule discovery.

## 8. Incremental, query-based compilers (IDE-grade)
- Model the compiler as memoized pure queries over inputs (file texts, config). salsa (Rust, used by rust-analyzer) offers inputs, tracked functions (memoized with dependency tracking and red-green revalidation), interned values (cheap equality by id) and tracked structs.
- Early cutoff is where the speed comes from: if a recomputed query returns a value equal to the old one, dependents are not recomputed. So make query results position-independent (relative spans, positions in a separate query): typing a space must not invalidate type checking of the whole file.
- Granularity: parse per file, but resolve names and type-check per item (function, class), so an edit in one body re-checks that body only.
- Cancellation: a new input revision cancels in-flight queries; LSP handlers must catch the cancellation and drop the result.
- Determinism: iteration order of hash maps must not leak into output (diagnostic order, symbol numbering); sort or use ordered maps, or caches and snapshots flap.

## 9. Testing a compiler
- IR snapshot tests per pass (input IR -> expected IR, FileCheck-style line patterns) keep each pass honest in isolation.
- Run an IR verifier after every pass in debug builds: every use dominated by its definition, one terminator per block, type agreement, no dangling block references.
- Differential testing: interpreter vs compiled code, unoptimized vs optimized, your backend vs a reference implementation. Any difference on a program without undefined behaviour is a bug.
- Program generators: Csmith and YARPGen for C compilers; for your language, write a generator of well-typed, UB-free programs (type-directed, with bounded loops) and check `interpret(p) == run(compile(p))`.
- Reduce before debugging: C-Reduce or C-Vise for C-like text, or an AST-level reducer for your language (delete statements, inline calls, shrink constants) driven by an "is the bug still there" script.
- Prove peepholes: Alive2 checks LLVM transformations; for your own rewrite rules, encode both sides over bit-vectors in an SMT solver (Z3) and check equivalence, including overflow and NaN cases.

## 10. Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Wrong result only at -O2 | an unsound rewrite (overflow, NaN, aliasing, trap hoisting) | bisect by pass and function; differential test; verify the rule with an SMT solver |
| Verifier: use not dominated by def | pass moved a value without updating placement, or a critical edge was not split | split critical edges first; re-run dominator-based placement |
| Swapped variables after leaving SSA | parallel copies emitted sequentially | sequentialize parallel copies with a temporary |
| Analysis never terminates | non-monotone transfer or infinite lattice | fix monotonicity; add widening |
| Compile time explodes on generated code | inliner without budget, saturation without limits | size budgets, recursion guards, node/time caps |
| IDE re-checks everything on every keystroke | absolute positions in query results, coarse queries | relative spans, per-item queries, early cutoff |
| Output differs between identical builds | hash-map iteration order in emission | ordered maps or sorting at emission |
| Bug report program is 5,000 lines | no reducer | C-Vise or an AST reducer with an interestingness script |

## Sources
- Cranelift aegraph design and measurements (facts only): https://www.cfallin.org/blog/2026/04/09/aegraph
- salsa overview (inputs, tracked functions, interned and tracked structs): https://salsa-rs.github.io/salsa/overview.html
