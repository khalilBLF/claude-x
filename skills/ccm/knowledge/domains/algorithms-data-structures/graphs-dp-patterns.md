# Graphs, dynamic programming and competitive-programming patterns

> Read when: solving a graph problem (paths, ordering, components, trees, flows, matching), designing a DP, or working a contest/interview problem where picking the right pattern under constraints decides everything. Verified: 2026-12-19.

## 1. Graph algorithm selection
| Problem | Algorithm | Complexity | Traps |
|---|---|---|---|
| Shortest path, unweighted | BFS | O(V+E) | Mark visited on enqueue |
| Weights 0/1 (or small ints) | 0-1 BFS with deque (dial's buckets for small ints) | O(V+E) | Push weight-0 edges to the front |
| Non-negative weights | Dijkstra, binary heap | O((V+E) log V) | Stale-entry skip; dense graphs (E ~ V^2): O(V^2) array version |
| Negative weights, detect negative cycles | Bellman-Ford | O(VE) | SPFA has the same worst case; adversarial tests target it |
| All pairs, V <= ~400 | Floyd-Warshall | O(V^3) | `dist[i][i] < 0` = negative cycle |
| All pairs, sparse, negative edges | Johnson (reweight + Dijkstra) | O(VE log V) | |
| Heuristic search on grids/maps | A* | depends on heuristic | Heuristic must be admissible (never overestimates); consistent to avoid reopening |
| Order with dependencies | Topological sort (Kahn's queue or DFS post-order) | O(V+E) | Leftover nodes in Kahn = cycle; report it |
| Longest/shortest path in a DAG | DP in topological order | O(V+E) | Longest path in a general graph is NP-hard |
| Strongly connected components | Tarjan or Kosaraju | O(V+E) | Write iteratively for deep graphs |
| Bridges, articulation points | Tarjan low-link | O(V+E) | Handle parallel edges by edge id, not parent vertex |
| Minimum spanning tree | Kruskal + union-find (sparse), Prim + heap (dense) | O(E log E) | Disconnected graph = forest |
| Max flow / min cut | Dinic | O(V^2 E) worst, fast in practice | Unit capacities: O(E sqrt V) |
| Bipartite matching | Hopcroft-Karp | O(E sqrt V) | Weighted: Hungarian O(n^3) or min-cost flow |
| Min-cost flow | Successive shortest paths with potentials | depends | Potentials keep Dijkstra valid |
| Lowest common ancestor | Binary lifting (O(log n) query) or Euler tour + sparse table (O(1)) | O(n log n) build | Root the tree first, iteratively |
| Eulerian path | Hierholzer | O(E) | Check degree conditions first |
| Connectivity under edge additions | Union-find | ~O(1) | Deletions: process offline in reverse |
| Cycle detection, directed | DFS colours (white/grey/black) or Kahn leftover | O(V+E) | Undirected: union-find or parent check |

Representation: adjacency lists of ints; for millions of edges use CSR (offsets array + targets array, optional weights array). Avoid dicts of dicts in Python for big graphs; `networkx` is for prototypes and correctness oracles, not 10^6-edge hot paths (use `scipy.sparse.csgraph`, `igraph`, `rustworkx`, or compiled code).

Iterative DFS template (no recursion limit):
```python
def dfs_order(adj, root):
    seen, order, stack = {root}, [], [(root, iter(adj[root]))]
    while stack:
        u, it = stack[-1]
        v = next(it, None)
        if v is None:
            stack.pop(); order.append(u)        # post-order
        elif v not in seen:
            seen.add(v); stack.append((v, iter(adj[v])))
    return order
```

## 2. Designing a DP
1. State: the smallest set of parameters that makes the future independent of the past (index, remaining capacity, last choice, mask of used items).
2. Transition: how a state is built from smaller ones; write it as a recurrence with the base cases.
3. Order: an evaluation order where dependencies come first (increasing index, decreasing capacity for 0/1 knapsack, increasing interval length, topological order on a DAG).
4. Answer: which state(s) hold it.
5. Complexity: states x transitions per state; check it against the limits before coding.
6. Reconstruction: store the argmin/argmax choice or walk back through the table.

Classic families:
| Family | Shape | Notes |
|---|---|---|
| 0/1 knapsack | `dp[c] = max(dp[c], dp[c-w] + v)` iterating c downwards | Upwards iteration silently turns it into unbounded knapsack |
| Unbounded knapsack / coin change | c upwards | Counting ways: coins in the outer loop counts combinations; amounts in the outer loop counts ordered sequences |
| Longest increasing subsequence | Patience sorting with binary search | O(n log n); `bisect_left` strict, `bisect_right` non-decreasing |
| Edit distance / LCS | 2D table, rolling rows | O(nm) time, O(min(n,m)) memory |
| Interval DP | `dp[l][r]` over increasing length | O(n^3) typical; Knuth optimization when quadrangle inequality holds |
| Bitmask DP | `dp[mask][last]` (TSP-like) | n <= ~20: 2^20 x 20 = 2x10^7 states |
| Digit DP | position, tight flag, accumulated property | Counts numbers <= N with a property |
| Tree DP | post-order children -> parent; rerooting for all roots | Iterative post-order |
| DP on DAG | topological order | Any shortest/longest/count paths |
| Probability/expectation DP | linearity of expectation, states by remaining work | Modular inverses for exact fractions mod p |
| Convex hull trick / Li Chao tree | min of linear functions | Turns O(n^2) DP into O(n log n) |

Memoization in Python: `functools.cache` on a recursive function is fast to write but hits the recursion limit and has per-call overhead; for > ~10^5 states write bottom-up loops or arrays (NumPy for vectorizable transitions).

## 3. Competitive-programming patterns
| Signal in the statement | Pattern |
|---|---|
| Sum/count over subarrays | Prefix sums; counts with a hash map of prefix values |
| Many range increments, read at the end | Difference array |
| Subarray with a constraint that is monotone in window size | Two pointers / sliding window |
| Window max/min | Monotonic deque |
| "Minimum possible maximum", "earliest time such that" | Binary search on the answer |
| Pairs that sum/compare | Sort + two pointers, or hash map |
| n <= 40, subsets | Meet in the middle |
| Values up to 10^9 but only n distinct matter | Coordinate compression |
| Offline range queries, no updates | Mo's algorithm, O((n + q) sqrt n) |
| Events in time/space | Sweep line with a sorted event list and a structure for active items |
| String equality of substrings | Polynomial hashing (two moduli or mod 2^61 - 1 with random base), Z-function, prefix function |
| Many patterns in one text | Aho-Corasick |
| Number theory | Sieve (O(n log log n), fine to 10^7), fast power, modular inverse via Fermat when the modulus is prime, precomputed factorials for binomials |
| Greedy suspected | Prove with an exchange argument or find a counterexample with a brute force on small cases |

Memory: 256 MB holds ~6.7x10^7 32-bit ints; a 10^4 x 10^4 int table (400 MB) does not fit.

I/O: C++ `ios::sync_with_stdio(false); cin.tie(nullptr);`; Python `data = sys.stdin.buffer.read().split()` and one `sys.stdout.write("\n".join(...))`; Java `DataInputStream`/custom tokenizer, `PrintWriter` with buffering.

Modular arithmetic: keep values in [0, MOD); in Python `pow(a, -1, MOD)` gives the modular inverse (3.8+); in C++/Java multiply in 64-bit before `%` (MOD < 2^31 keeps products in range).

## 4. Interview-style answers that hold up in production
- State the brute force and its complexity first, then the optimization and what makes it valid.
- Name the invariant ("window always has at most k distinct", "heap holds the k largest seen").
- Discuss input size and memory; mention what happens with duplicates, negatives and empty input.
- Mention the production version: library structure, streaming input, concurrency, and how you would test it (oracle + property tests).

## Sources
Standard algorithms and complexity results (textbook knowledge); no third-party prose or code adapted. Language/library facts as cited in `structure-selection.md`.
