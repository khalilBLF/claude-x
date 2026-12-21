# Type checkers that scale: bidirectional rules, unification with levels, narrowing, generics, exhaustiveness, error quality

> Read when: building or extending a type checker or inference engine (HM, bidirectional, constraints), adding generics, subtyping, unions, flow-sensitive narrowing, traits/type classes, pattern exhaustiveness, or fixing slow checking, infinite loops in unification, or unreadable type errors. Lighter overview: `interpreters-vms.md#type-checking`. Verified 2026-12-19.

## Pick the discipline before writing code
| Language wants | Discipline | Cost |
|---|---|---|
| Annotated function signatures, local inference (most new languages, DSLs) | Bidirectional checking | easiest to get good errors; lambdas without context need annotations |
| No annotations at all, ML-style | Hindley-Milner (Algorithm W/J) with let-generalisation | principal types; subtyping and overloading do not fit cleanly |
| Objects, unions, structural records with inference | Bidirectional + subtyping (TypeScript/Flow-style) or a published algebraic-subtyping system | high design cost: copy a documented system |
| Overloading by type | type classes/traits with coherence (one impl per type), resolved after inference | needs dictionary passing or monomorphisation |
| Many interacting features (GADTs, effects, refinements) | constraint generation, then a solver | best errors through constraint provenance, more machinery |
Never invent a soundness argument on the fly: if the language mixes subtyping, generics and mutation, test against the known counterexamples (covariant mutable arrays, variance of function parameters) before shipping.

## Bidirectional core (the shape that keeps errors local)
- Two judgments: `infer(env, e) -> T` (synthesis) and `check(env, e, T)` (checking). Variables, calls, annotated expressions and literals synthesise; lambdas, empty collections, record/tuple literals against a known type, and `match`/`if` branches are checked. Checking lets the language handle features where full inference is undecidable while keeping the annotation burden low.
- Mode switch: `check(e, T)` with no special rule = `infer(e)` then `subsume(inferred, T)` (equality, or subtyping). Put the error there: "expected T, found U" at `e`'s span.
- Function application: infer the callee, then `check` each argument against the parameter type. This is what lets `map(xs, x => x + 1)` infer `x` without annotating the lambda.
- Annotations at definitions (`fn f(x: Int) -> Int`) make checking modular: a body error cannot leak into callers, and per-function caching becomes possible (`ir-and-optimization.md` incremental section).

## Unification done right
1. Type variables live in a union-find (path compression + rank); `resolve(t)` follows links before every match.
2. Occurs check before binding `a := T`: if `a` occurs in `T`, report an infinite type (`a = List[a]`). Skipping it makes unification loop or build cyclic types that hang the printer.
3. Generalise with levels, not by scanning the environment: each type variable records the `let` nesting level where it was created; entering a `let` body raises the current level; unifying a variable with a type lowers the levels inside that type to the minimum; after the `let`, variables whose level is above the current one are quantified. Scanning the environment at every `let` makes checking quadratic on long programs; levels keep it near-linear (OCaml's checker works this way).
4. Value restriction: generalise only non-expansive right-hand sides (values, lambdas). Generalising `let r = ref []` to `forall a. Ref[List[a]]` is unsound (write an `Int`, read a `String`). OCaml's relaxed rule also generalises covariant positions of expansive expressions.
5. Instantiate quantified variables with fresh variables at every use site; forgetting this makes the first use fix the type for all uses.
6. Unify kinds/arities too (`List` vs `Map[K, V]`), and normalise type aliases before structural comparison.

## Subtyping, unions and narrowing
- Subsumption only at checking boundaries (arguments, returns, assignments); inferring a join everywhere makes types grow (`A | B | A | ...`) and slows checking. Normalise unions: flatten, dedupe, absorb subtypes, cap printed size.
- Variance per generic parameter: covariant for read-only containers and returns, contravariant for function parameters, invariant for anything mutable. Declare or infer it once per type constructor; check uses against it.
- Flow-sensitive narrowing (TypeScript/Kotlin smart casts): narrow a variable's type in branches after `typeof`/`instanceof`/`is`/null checks and pattern tests, compute types per control-flow node, merge at joins with a union. Invalidate narrowing when the variable is reassigned or when a call might mutate a narrowed property (or refuse to narrow mutable fields, like Kotlin does for open `var` properties).
- Literal types and widening: `let x = "a"` in a mutable binding widens to `String`; in an immutable one it may stay `"a"`. Decide and document; inconsistent widening is the commonest "why is this an error" report.
- `any`/dynamic: a gradual type that is compatible both ways must not flow silently into sound parts; track it so a strict mode can flag uses (`noImplicitAny`-style).

## Generics and traits
- Bounded generics (`T: Ord`) check the body against the bound only; callers prove the bound. Resolve trait obligations after inference of the enclosing function, with a worklist; ambiguous obligations ("cannot infer T") get a span pointing at the expression that needs an annotation.
- Coherence: at most one impl per (trait, type); orphan rules (impl allowed only in the trait's or the type's package) keep that true across packages.
- Implementation strategy: monomorphisation (fast code, code bloat, compile time) vs dictionary passing/erasure (one copy, indirect calls). Pick per target; a VM language usually erases.
- Recursive bounds and associated types need cycle detection and a depth limit in the solver, with a diagnostic instead of a stack overflow.

## Exhaustiveness and redundancy of pattern matching
- Use the usefulness algorithm on a pattern matrix (Maranget's): a match is exhaustive if the wildcard row is not useful after all arms; an arm is redundant if it is not useful given the arms above. Report missing cases as concrete example patterns (`None`, `Some(Err(_))`), capped at a few.
- Integer/char ranges, guards (treat a guarded arm as not covering anything), `@` bindings and nested or-patterns all go through the same matrix; ad hoc checks per feature miss cases.
- Non-exhaustive match is an error in languages with sum types; a warning is how bugs ship.

## Error quality (what users judge the checker by)
1. One root cause, one message: the `Error` type unifies with everything and suppresses follow-ups.
2. Blame the right span: in bidirectional systems the checked expression; in constraint systems keep provenance (which expression produced each constraint) and report the constraint that conflicts with the most trusted source (annotations beat inferred uses).
3. Show both types with the same naming of type variables (`a`, `b`, not `t123`) and only the differing part of large types (`Map[String, List[Int]]` vs `Map[String, List[Str]]`: highlight `Int`/`Str`).
4. Suggest the fix when it is mechanical: missing `await`, missing field with a near-match name (edit distance <= 2), wrong argument order when swapping makes it type-check.
5. Snapshot-test diagnostics (input -> rendered message) in the corpus; a changed message is a reviewable diff.

## Performance and incrementality
- Intern types (hash-cons) so equality is pointer comparison and caching is cheap; keep type variables in an arena indexed by integers.
- Check per definition with cached results keyed by the definition's content hash and the signatures it depends on; with explicit signatures, editing a body re-checks only that body (salsa-style queries: `ir-and-optimization.md`).
- Guard every recursive walk (normalisation, unification, trait solving, alias expansion) with a depth or fuel limit that produces a diagnostic.
- Profile on the largest real files: checking should be linear-ish; quadratic union normalisation and environment scans are the usual culprits.

## Testing a type checker
- Corpus of well-typed programs (must pass) and ill-typed programs with expected diagnostics (must fail with the given code and span).
- Soundness smoke tests: run well-typed programs through the interpreter with runtime type assertions enabled; any assertion failure is a checker bug.
- Property tests: a randomly generated well-typed term (generate from types) must check; erasing an annotation in a program that has a principal type must still check (for HM fragments).
- Regression for every reported confusing message: the corpus pins the improved message.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Checker hangs or stack-overflows on `f x = f` style input | missing occurs check, cyclic type printed | occurs check; cycle-safe printer |
| Polymorphic function fixed to the type of its first use | no instantiation at use sites, or generalising too late | fresh variables per use; levels-based generalisation at `let` |
| `let r = ref []` accepts writes of different types | generalised an expansive expression | value restriction |
| Checking time grows quadratically with file length | environment scan per `let`, union normalisation per node | levels, interned types, normalise at boundaries |
| 50 errors from one typo | no Error type absorption | `Error` unifies with all, suppress cascades |
| Smart cast holds after reassignment | narrowing not invalidated | invalidate on assignment/possible mutation |
| Missing case not reported for nested enums | ad hoc exhaustiveness | usefulness algorithm over the pattern matrix |

## Sources
- Oleg Kiselyov, "Efficient and insightful generalization" (levels, OCaml's implementation, value restriction; facts only): https://okmij.org/ftp/ML/generalization.html
- Dunfield and Krishnaswami, "Bidirectional Typing" (arXiv 1908.05839; facts only): https://arxiv.org/abs/1908.05839
