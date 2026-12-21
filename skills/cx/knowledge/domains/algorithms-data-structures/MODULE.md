# Algorithms and data structures

> Load when: choosing a data structure by its operations, complexity, "too slow / O(n^2) / TLE", LeetCode, Codeforces, AtCoder, ICPC, interviews; graphs (BFS, Dijkstra, A*, topo sort, MST, flows), DP, intervals, top-k, LRU, union-find, tries, heaps, Fenwick/segment trees, Bloom, HyperLogLog, string matching, comparators, binary search; invariants and proofs; property-based tests (Hypothesis, fast-check, proptest, jqwik), stress tests against a brute force. Skip when: profiling app code, N+1, caching (`performance`); linear algebra, floating point (`numerical-gpu`); SQL indexes (`databases`); search ranking (`search-retrieval`). Pairs with: `performance`, `testing`, `languages`. Verified: 2026-12-21.

## Inspect first
1. Sizes and shapes: n, m, value ranges, number of queries, updates vs queries, online vs all known upfront (offline), sorted or not, static or changing.
2. The operations actually performed in the hot path, with their counts. A structure is chosen for its operation mix, not its name.
3. Hidden linear costs inside loops: `x in list`, `list.pop(0)`, `Array.shift()`, `arr.includes`, `indexOf`, spreading/copying arrays, `sort` inside a loop, string `+=` in Java/C#, `ArrayList.remove(0)`, `LinkedList.get(i)`.
4. Correctness spec: inputs/outputs, edge cases (empty, one element, duplicates, negative, max values, ties), and whether a slow but obviously-correct version exists to test against.
5. Limits: time budget, memory budget, recursion/stack limits, integer width.
6. Who controls the input: user-supplied keys and sizes turn worst cases (hash collisions, quadratic paths, deep recursion) into denial of service.

## Defaults
| Need | Default | Deviate when |
|---|---|---|
| Membership, dedupe, counting | Hash set/map (`set`, `dict`, `Counter`, `Map`, `HashMap`) | Dense small int keys: plain array; need order: sorted structure |
| Ordered keys, floor/ceiling, range scan | Sorted array + binary search (static) or balanced tree/B-tree (`sortedcontainers.SortedList`, `TreeMap`, `BTreeMap`, `std::map`) | Mostly appends in order: array |
| FIFO queue | Deque/ring buffer (`collections.deque`, `ArrayDeque`, `VecDeque`; JS: head index into an array) | — |
| Priority | Binary heap (`heapq`, `PriorityQueue`, `BinaryHeap`, `std::priority_queue`) | Decrease-key heavy: indexed heap; small int priorities: bucket queue |
| Top-k of n | Size-k heap, O(n log k); all data in memory: selection (`np.partition`, `std::nth_element`, `select_nth_unstable`), O(n) average | k close to n: sort |
| LRU cache | Hash map + doubly linked list (`OrderedDict.move_to_end`, `functools.lru_cache`, JS `Map` delete+set, `LinkedHashMap` access order) | Scan-heavy workloads: LFU/2Q/W-TinyLFU (Caffeine) |
| Connectivity, grouping | Union-find, path compression + union by size: near O(1) amortized | Deletions: offline reverse or dynamic connectivity |
| Range sum with point updates | Fenwick tree (BIT), O(log n) | Range updates + range queries: segment tree with lazy propagation |
| Static range min/max | Sparse table, O(1) query after O(n log n) build | Updates: segment tree |
| Intervals (overlap, merge, booking) | Sort by start + sweep; dynamic: sorted map of starts or interval tree | Many stabbing queries offline: sort queries too |
| Prefix lookup | Sorted array + binary search for prefix range; trie when inserting/walking char by char | Huge static dictionaries: FST/DAWG |
| Approximate membership | Bloom filter: ~9.6 bits/element for 1% false positives, k = 7 hashes | Deletes: cuckoo/counting filter |
| Distinct count at scale | HyperLogLog (std error ~1.04/sqrt(registers)) | Exact needed and fits: hash set |
| Shortest path | Unweighted: BFS; 0/1 weights: 0-1 BFS; non-negative: Dijkstra with binary heap; negative: Bellman-Ford; DAG: topological DP; all-pairs, V <= ~400: Floyd-Warshall | Grid/geo with heuristic: A* |
| Sorting | The language's built-in sort (CPython Powersort since 3.11, Rust driftsort/ipnsort since 1.81, V8 TimSort, Go/C++ introsort/pdqsort family) | Small int keys: counting/radix sort |

Newer APIs that retire old workarounds: Python 3.14 `heapq.heappush_max`/`heappop_max`/`heapify_max` (negate keys only before 3.14); JS `Set` `union`/`intersection`/`difference`/`isSubsetOf` (Baseline since June 2024) instead of filter+includes; Go 1.24+ maps are Swiss tables (growth copies at most ~1024 entries; never rely on iteration order); C++23 `std::flat_map`/`flat_set` for read-mostly sorted maps.

## Rules
1. Derive the target complexity from the constraints before writing code: n <= 10-11 -> O(n!); <= 20 -> O(2^n n); <= 40 -> meet in the middle O(2^(n/2)); <= 500 -> O(n^3); <= 5000 -> O(n^2); <= 10^6 -> O(n log n); <= 10^8 -> O(n) with a small constant; beyond -> O(log n) or math. Rough budget: ~10^8 simple operations per second in C++/Rust/Java, ~10^7 in CPython.
2. Count constants: a cache miss costs ~100x an L1 hit, so contiguous arrays beat pointer-chasing structures (linked lists, trees of nodes) far beyond where big-O says they should; measure before choosing a "faster" structure.
3. Write the loop invariant first and use half-open ranges `[lo, hi)`; for binary search on a monotone predicate keep `pred(lo) == False`, `pred(hi) == True`, loop while `hi - lo > 1`.
4. Comparators must be a strict weak ordering (irreflexive, transitive, consistent with equality): C++ `std::sort` with `<=` is undefined behaviour (can crash), Rust sorts since 1.81 may panic on inconsistent `Ord`, JS comparators returning booleans sort wrongly, NaN breaks every float ordering (use `total_cmp`/explicit NaN placement).
5. Guard integer overflow: `mid = lo + (hi - lo) / 2` in fixed-width languages, 64-bit accumulators for sums and products, modular products before they exceed 2^63; JS integers are exact only to 2^53 - 1 (`BigInt` beyond).
6. Adversarial keys: rely on randomized/keyed hashing (Python str/bytes hashing is randomized per process; Rust `HashMap` uses SipHash) for user-controlled keys; in competitive programming, `unordered_map` with the default hash is a known hack target: use a randomized custom hash.
7. Recursion depth: CPython's default limit is 1000 frames; trees and graphs from real data are deeper; use an explicit stack (iterative DFS/post-order) instead of raising the limit.
8. BFS marks a node visited when it is enqueued, not when dequeued, or the queue grows to O(E) duplicates.
9. Dijkstra: push `(dist, node)` and skip stale entries on pop (`if d > dist[u]: continue`); never with negative edges; ties in tuple heaps must be comparable (add a counter when payloads are not).
10. Dynamic programming: write state, transition, order, base case and answer location as comments before code; reduce memory with rolling rows only after the full version passes tests.
11. Floating point in geometry and comparisons: integer arithmetic (cross products on integer coordinates) when exactness matters, epsilon comparisons otherwise; never use floats as map keys.
12. Every non-trivial algorithm ships with a brute-force oracle and a randomized differential test (small sizes, many cases), plus edge-case unit tests, because optimized code fails on cases nobody wrote down.
13. Prefer the standard library and proven packages (`heapq`, `bisect`, `sortedcontainers`, Guava/Caffeine, `std::collections`, `petgraph`) over hand-rolled structures unless profiling says otherwise.
14. Claims about complexity are verified by a doubling experiment: time at n, 2n, 4n; ratio ~2 linear, ~2.1-2.2 n log n, ~4 quadratic.

**Expert moves.**
- Sort first, then sweep or two-pointer: turns many O(n^2) pair problems into O(n log n).
- Go offline: when all queries are known, reorder them (sort by endpoint, Mo's algorithm, reverse deletions into union-find unions).
- Coordinate-compress large sparse values into 0..k-1 so arrays, Fenwick trees and bitsets apply.
- Binary search on the answer whenever "is answer <= x feasible?" is monotone and easier than computing the answer.
- Represent big graphs as CSR arrays (offsets + targets), not lists of objects: 10^7 edges fit in memory and traverse at memory bandwidth.
- Bitsets cut set operations by 64x (Python ints as bitsets, `std::bitset`, `fixedbitset`); a 5000x5000 reachability becomes feasible.
- Amortize: rebuild a static structure every sqrt(q) updates (sqrt decomposition) when a dynamic one is too complex to get right.
- In Python, push loops into C: `sort`, `set` ops, `Counter`, `itertools`, `bisect`, NumPy; a Python-level loop of 10^7 iterations costs seconds.

## Patterns
**Binary search on a monotone predicate (Python).**
```python
def first_true(lo: int, hi: int, pred) -> int:
    """pred(lo) is False, pred(hi) is True, pred monotone. Returns smallest x with pred(x)."""
    while hi - lo > 1:
        mid = (lo + hi) // 2          # Python ints do not overflow; in C/Java: lo + (hi - lo) / 2
        if pred(mid): hi = mid
        else: lo = mid
    return hi
```

**Union-find.**
```python
class DSU:
    def __init__(self, n): self.p = list(range(n)); self.sz = [1] * n
    def find(self, x):
        while self.p[x] != x:
            self.p[x] = self.p[self.p[x]]   # path halving, iterative (no recursion limit)
            x = self.p[x]
        return x
    def union(self, a, b):
        a, b = self.find(a), self.find(b)
        if a == b: return False
        if self.sz[a] < self.sz[b]: a, b = b, a
        self.p[b] = a; self.sz[a] += self.sz[b]; return True
```

**Dijkstra with stale-entry skip.**
```python
import heapq
def dijkstra(adj, src):                 # adj[u] = [(v, w>=0), ...]
    dist = [float("inf")] * len(adj); dist[src] = 0; pq = [(0, src)]
    while pq:
        d, u = heapq.heappop(pq)
        if d > dist[u]: continue        # stale entry
        for v, w in adj[u]:
            nd = d + w
            if nd < dist[v]: dist[v] = nd; heapq.heappush(pq, (nd, v))
    return dist
```

**Differential property test (Hypothesis).**
```python
from hypothesis import given, strategies as st
@given(st.lists(st.tuples(st.integers(0, 50), st.integers(0, 50)), max_size=30))
def test_merge_intervals_matches_brute(raw):
    iv = [(min(a, b), max(a, b)) for a, b in raw]
    assert merge_intervals(iv) == brute_merge(iv)     # brute: paint a boolean array
```
fast-check (TS): `fc.assert(fc.property(fc.array(fc.integer()), xs => isSorted(mySort([...xs])) && sameMultiset(xs, mySort([...xs]))))`. Rust: `proptest!` with the same oracle idea.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Numbers sort as `[1, 10, 2]` in JS | `Array.prototype.sort()` without comparator compares strings | `.sort((a, b) => a - b)` (or `toSorted`) |
| Sort "randomly" wrong, crash in C++ sort, Rust panic | Comparator not a strict weak ordering (`<=`, boolean return, NaN) | Strict `<`, return negative/zero/positive, `total_cmp` |
| Fast locally, times out on big input | Hidden O(n) inside a loop (`in list`, `pop(0)`, `shift`, `includes`) | Set/deque/index pointer; re-derive complexity |
| `RecursionError` / stack overflow on deep input | Recursive DFS on a path-like graph | Iterative DFS with explicit stack |
| Binary search loops forever or misses an answer | Inconsistent bounds (`mid` rounding with `lo = mid`) | Invariant-based template, half-open ranges |
| Dijkstra returns wrong distances | Negative edges, or marking final on push | Bellman-Ford/Johnson; finalize on pop |
| BFS uses huge memory | Visited set updated on dequeue | Mark on enqueue |
| Wrong answer only for large values | 32-bit overflow in sum/mid/product | 64-bit, mid formula, modular arithmetic |
| `TypeError: '<' not supported` in heapq | Tie on priority compares payload objects | `(priority, counter, item)` |
| Hash map slows to a crawl under attack / anti-hash test | Predictable hash, many collisions | Keyed/randomized hashing, input size caps |
| DP correct but OOM | Full table kept | Rolling arrays after tests pass, or memoize only reachable states |

## Security
Algorithmic complexity is an attack surface (general app security: `../security/MODULE.md`):
- Bound input sizes, nesting depth (JSON, XML, user trees) and per-request work before running anything super-linear.
- Hash flooding: keyed hashes for user-controlled keys; caps on keys per request (query params, JSON object members).
- Regular expressions with nested quantifiers backtrack exponentially: see `../compilers-parsers/MODULE.md`.
- Sorting/comparison callbacks supplied by plugins or users can be inconsistent or slow: sandbox and time-limit them.

## Performance
- Memory layout first: arrays of primitives/structs-of-arrays over arrays of objects; preallocate; avoid per-element allocation.
- Python: built-ins and C-backed libraries; local variable binding in hot loops; `sys.stdin.buffer.read().split()` for bulk input; PyPy for loop-heavy pure Python.
- C++: `ios::sync_with_stdio(false); cin.tie(nullptr);`, `reserve()`, avoid `std::map` when sorted order is not needed, `std::unordered_map` with `reserve` and a good hash.
- Java: `ArrayDeque` over `LinkedList`, primitive arrays over boxed collections in hot paths, buffered I/O.
- JS: typed arrays for numeric data, avoid `shift`/`splice` in loops, `Map`/`Set` over objects for dynamic keys.

## Verify
| Check | Command / tool | Verdict |
|---|---|---|
| Differential stress test | Generator + brute force + fast solution, loop 1000+ random small cases until a diff (`for i in $(seq 1000); do ./gen $i > in; cmp <(./fast < in) <(./brute < in) \|\| break; done`) | no diff |
| Property tests | `pytest` with Hypothesis; `fast-check` in Vitest/Jest; `cargo test` with `proptest`; jqwik for Java | PASS, shrunk counterexample saved as a regression test |
| Edge cases | empty, single, duplicates, all equal, sorted, reverse sorted, max values, negative | PASS |
| Complexity | Doubling experiment: `hyperfine` or `python -m timeit` at n, 2n, 4n | ratio matches the claim |
| Worst case | Adversarial generator (sorted input for naive quicksort, path graph for recursion, collision keys) | within limits |
| Test strength | `kit/mutate.mjs` on changed lines | no surviving mutants on core logic |
| Probes | `kit/probe.mjs . --domain algorithms-data-structures` | no findings in hot paths |

## Review checklist
- [ ] Target complexity derived from stated limits; hot-path operations have the right structure.
- [ ] No hidden linear operations inside loops.
- [ ] Invariants written for loops/binary search; half-open ranges.
- [ ] Comparators are strict weak orderings; NaN handled.
- [ ] Overflow-safe arithmetic in fixed-width languages.
- [ ] No unbounded recursion on input-shaped data.
- [ ] Brute-force oracle + randomized/property tests + edge cases.
- [ ] Adversarial input sizes and keys bounded.

## Go deeper
- `structure-selection.md`: open for operation-cost tables per language (Python, JS, Java, C++, Rust, Go), hidden costs, cache effects, when a "worse" structure wins, and specialised structures (Fenwick, segment tree, sparse table, tries, Bloom, HLL, skip lists, B-trees).
- `graphs-dp-patterns.md`: open for graph algorithm selection (BFS variants, Dijkstra, A*, Bellman-Ford, topo sort, SCC, MST, flows, bipartite matching), DP design and classic families, competitive-programming patterns and limits.
- `correctness-and-testing.md`: open for invariants and proof sketches, binary search and two-pointer templates, stress testing with brute force, property-based testing with Hypothesis/fast-check/proptest (strategies, shrinking, stateful tests).

## Sources
- https://releases.rs/docs/1.81.0/
- https://chromium.googlesource.com/external/github.com/python/cpython/+/07eff899d8a8ee4c4b1be7cb223fe25687f6216c/Objects/listsort.txt
- https://hypothesis.readthedocs.io/en/latest/stateful.html
- https://mail.python.org/pipermail/python-checkins/2021-September/172195.html
- https://docs.python.org/3/library/heapq.html (3.14 max-heap functions) ; https://go.dev/blog/swisstable (Go 1.24 maps)
