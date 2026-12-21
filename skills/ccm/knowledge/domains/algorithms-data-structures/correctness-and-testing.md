# Correctness: invariants, proof sketches, stress tests and property-based testing

> Read when: an algorithm must be right on inputs nobody listed: writing loop invariants, binary search or two-pointer code, arguing a greedy or DP is correct, stress-testing against a brute force, or adding property-based tests with Hypothesis, fast-check, proptest or jqwik. Verified: 2026-12-19.

## 1. Invariants that prevent bugs
A loop invariant is a statement true before the loop, kept true by each iteration, and which, with the exit condition, implies the result. Write it as a comment above the loop; assert it in debug builds on small inputs.

| Code | Invariant to write down |
|---|---|
| Binary search for first true | `pred(lo) == False and pred(hi) == True`, answer in `(lo, hi]` |
| Two pointers on sorted array (pair sum) | All pairs with `i' < i` or `j' > j` are already excluded |
| Sliding window | Window `[l, r)` satisfies the constraint after the shrink step |
| Heap of top-k | Heap holds the k largest of the prefix processed so far |
| Union-find Kruskal | Chosen edges form a forest contained in some MST |
| Dijkstra | Popped (non-stale) nodes have final distances |
| Partition (quicksort/quickselect) | `a[lo:i] < pivot`, `a[i:j] == pivot`, `a[k:hi] > pivot` |

Termination: name a quantity that strictly decreases (`hi - lo`, remaining elements). A binary search with `lo = mid` and `mid = (lo + hi) // 2` can stop decreasing when `hi - lo == 1`: the invariant template with `while hi - lo > 1` avoids it.

### Binary search templates
- Integers, smallest x with `pred(x)` true: start `lo` at a known false (or one below the range), `hi` at a known true (or one above), loop while `hi - lo > 1`.
- `lower_bound` (first `>= target`) and `upper_bound` (first `> target`) are the two predicates; Python `bisect_left`/`bisect_right`, C++ `lower_bound`/`upper_bound`, Rust `partition_point(|x| x < &t)`, Java `Collections.binarySearch` returns `-(insertion point) - 1` when absent.
- Real-valued answers: iterate a fixed number of times (e.g. 100 halvings for doubles) instead of comparing `hi - lo` to an epsilon that may never be reached at large magnitudes.

## 2. Proof sketches that are enough in code review
- **Greedy (exchange argument)**: take any optimal solution that differs from the greedy one at the first choice; swap in the greedy choice; show the result is no worse. If you cannot write the swap, find a counterexample with a brute force on all inputs of size <= 8.
- **DP (optimal substructure)**: an optimal solution for a state contains optimal solutions for the sub-states it uses, and the state captures everything the future depends on. Most wrong DPs fail the second half (missing a parameter).
- **Graph search**: state which nodes are final and why (BFS layers; Dijkstra's non-negative weights).
- **Amortized bounds**: potential argument (each element pushed and popped once in a monotonic stack -> O(n) total).

## 3. Stress testing against a brute force
The highest-yield test for any non-trivial algorithm.
1. `brute`: obviously correct, exponential or quadratic, tiny inputs only.
2. `gen seed`: random small inputs (n in 0..8, values in a small range so duplicates and ties appear often), including edge shapes.
3. Loop: run both, compare outputs; on the first difference, save the input as a regression test.
```bash
for i in $(seq 1 2000); do
  python gen.py "$i" > in.txt
  python fast.py < in.txt > a.txt
  python brute.py < in.txt > b.txt
  cmp -s a.txt b.txt || { echo "diff on seed $i"; cat in.txt; break; }
done
```
- Keep values small (0..5): collisions, ties and equal elements expose more bugs than large random values.
- When several answers are valid, compare with a checker (validate the property) instead of exact output.
- Shrink manually by lowering n in the generator until the failure is minimal, or let a property-based framework shrink for you.

## 4. Property-based testing
Kinds of properties, from most to least powerful:
| Kind | Example |
|---|---|
| Oracle / differential | `fast(xs) == brute(xs)`; new implementation vs old one during a refactor |
| Model-based (stateful) | Random sequences of operations on your structure and on a simple model (dict/list) agree after each step |
| Invariants of the output | Output sorted and a permutation of the input; MST has V-1 edges and is acyclic |
| Round trip | `decode(encode(x)) == x`; `parse(print(ast)) == ast` |
| Metamorphic | Adding an element never decreases the count; scaling all weights keeps the same shortest path |
| Idempotence / commutativity | `normalize(normalize(x)) == normalize(x)`; merging CRDT states in any order |

### Hypothesis (Python)
- `@given(strategies...)` generates inputs and shrinks failures to a minimal example; failing examples are stored in the local example database (`.hypothesis/`) and replayed first next run.
- Pin known edge cases with `@example(...)`; tune `@settings(max_examples=..., deadline=None)` for slow algorithms (the default deadline flags slow examples).
- Prefer constructive strategies (`st.lists(..., unique=True)`, `.map`, `st.builds`) over `assume()`/heavy `.filter()`, which waste examples.
- Stateful testing: subclass `RuleBasedStateMachine`; `@rule` methods are operations (arguments from strategies or `Bundle`s, `target=` to add results to a bundle, `consumes()` to remove), `@initialize` rules run once first, `@precondition` filters rules by current state, `@invariant` methods run after every step; expose it to pytest with `TestMyMachine = MyMachine.TestCase` and adjust `settings(max_examples=..., stateful_step_count=...)`.
```python
from hypothesis.stateful import RuleBasedStateMachine, rule, invariant
from hypothesis import strategies as st
class LRUvsModel(RuleBasedStateMachine):
    def __init__(self):
        super().__init__(); self.cache = LRU(3); self.model = []   # model: list of (k, v), most recent last
    @rule(k=st.integers(0, 5), v=st.integers())
    def put(self, k, v):
        self.cache.put(k, v)
        self.model = [p for p in self.model if p[0] != k] + [(k, v)]
        self.model = self.model[-3:]
    @rule(k=st.integers(0, 5))
    def get(self, k):
        hit = next((p for p in self.model if p[0] == k), None)
        assert self.cache.get(k) == (hit[1] if hit else None)
        if hit: self.model = [p for p in self.model if p[0] != k] + [hit]
    @invariant()
    def size_bound(self): assert len(self.cache) <= 3
TestLRU = LRUvsModel.TestCase
```

### fast-check (TypeScript/JavaScript)
- `fc.assert(fc.property(arb1, arb2, (a, b) => predicate))` inside a Vitest/Jest test; arbitraries such as `fc.integer`, `fc.array`, `fc.string`, `fc.record`, `fc.uniqueArray`.
- On failure it prints the counterexample with a seed and path; pass them back (`{ seed, path }` in the parameters) to replay deterministically, then turn the case into a unit test.
- Model-based testing with `fc.commands` + `fc.modelRun` for stateful structures (queues, caches, editors).

### proptest (Rust) and others
- `proptest! { #[test] fn sorts(v in prop::collection::vec(any::<i32>(), 0..50)) { ... } }`; failures are shrunk and persisted to `proptest-regressions/` files: commit them so the case stays covered.
- `quickcheck` (Rust/Haskell) is the older, simpler alternative; jqwik (`@Property`, `@ForAll`) for Java/Kotlin on JUnit 5; `gopter` or `testing/quick` for Go.

### Making properties bite
- Generate small sizes and small value ranges by default; large inputs belong in a separate performance test.
- Make generators produce the edge shapes: empty, single, all equal, sorted, reverse sorted, duplicates, negative, boundary values.
- Check the property can fail: break the implementation deliberately (or run mutation testing, `node "${CLAUDE_SKILL_DIR}/kit/mutate.mjs"`) and confirm the property catches it.
- Fix the seed in CI only for reproducibility of a known failure; otherwise let it vary and record failing seeds.

## 5. Debugging a wrong answer, in order
1. Run the stress test until the smallest failing input appears.
2. Print intermediate state for that input against a hand trace.
3. Check, in order: off-by-one in ranges, overflow, comparator, stale state between test cases (globals not reset), recursion depth, mutable default arguments or aliasing (`[[0]*m]*n` in Python shares rows).
4. Add the failing input to the permanent tests before fixing.

## Sources
- https://hypothesis.readthedocs.io/en/latest/stateful.html (stateful testing API, version 6.177.1)
Other content is standard technique; prose and code are original.
