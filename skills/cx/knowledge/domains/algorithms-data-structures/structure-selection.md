# Choosing data structures: real operation costs per language

> Read when: picking or replacing a collection, explaining why code is slow despite "the right big-O", or reaching for a specialised structure (Fenwick, segment tree, sparse table, trie, Bloom filter, HyperLogLog, Count-Min, skip list, B-tree, monotonic queue). Verified: 2026-12-19.

## 1. Start from the operation mix
Write down, per hot path: insert, delete, lookup by key, lookup by position, min/max, range query, iterate in order, iterate in insertion order, prefix query, merge. Count each per request or per second. Then pick the structure whose expensive operations are the rare ones.

| Operation mix | Structure |
|---|---|
| Lookup by key dominates, no order | Hash map |
| Lookup + ordered iteration / floor / ceiling | Sorted array (read-mostly) or B-tree/balanced tree (mixed) |
| Push/pop both ends | Deque / ring buffer |
| Repeated min/max with inserts | Heap |
| Min/max over a sliding window | Monotonic deque, O(1) amortized per step |
| "Next greater element", histogram areas | Monotonic stack |
| Prefix sums, static | Prefix-sum array, O(1) range sum |
| Range updates, point queries, static reads after | Difference array |
| Point updates + range sums | Fenwick tree |
| Range updates + range queries, min/max/sum | Segment tree (lazy propagation) |
| Static range min/max/gcd | Sparse table, O(1) query |
| Sets of small ints with union/intersection | Bitset |
| Membership with tiny false-positive tolerance, huge n | Bloom filter |
| Frequency estimates of a stream | Count-Min sketch |
| Distinct count of a stream | HyperLogLog |

## 2. Hidden costs by language
### Python (CPython)
| Operation | Cost | Note |
|---|---|---|
| `list.append`, `list.pop()` | O(1) amortized | |
| `list.pop(0)`, `list.insert(0, x)`, `del lst[0]` | O(n) | Use `collections.deque` |
| `x in list`, `list.index`, `list.remove` | O(n) | Use `set`/`dict` |
| `bisect.bisect_*` | O(log n) | `bisect.insort` is O(n) because of the shift |
| `heapq.heappush/heappop` | O(log n) | `heapify` O(n); min-heap only (negate for max) |
| `dict`/`set` ops | O(1) average | Insertion-ordered dicts since 3.7 |
| `sorted`, `list.sort` | O(n log n), O(n) on presorted runs | Powersort merge policy since 3.11; stable |
| `s += t` in a loop | Can be O(n^2) | `''.join(parts)` |
| `sum(lists, [])` | O(n^2) | `itertools.chain.from_iterable` |
| `sortedcontainers.SortedList` add/remove | ~log n in practice | Pure Python, fast; no stdlib equivalent |
| Function call | ~tens of ns+ | A Python loop with 10^7 iterations costs seconds; vectorize or use built-ins |

### JavaScript (V8)
| Operation | Cost | Note |
|---|---|---|
| `push`/`pop` | O(1) amortized | |
| `shift`/`unshift`/`splice` | O(n) | Queue: keep a head index, compact occasionally |
| `includes`/`indexOf`/`find` | O(n) | Use `Set`/`Map` |
| `Map`/`Set` | O(1) average, insertion ordered | Objects as dictionaries: prototype keys, slower deletes |
| `Array.prototype.sort` | Stable (ES2019+), default compares as strings | Always pass `(a, b) => a - b` for numbers; `toSorted` copies |
| Spread `[...a, x]` / `concat` in loops | O(n) per call | Build once, then copy |
| No built-in heap, deque, sorted map | | Write a small binary heap or use a vetted package |
| Typed arrays | Contiguous numbers, no boxing | Great for graphs (CSR) and DP tables |

### Java
| Operation | Cost | Note |
|---|---|---|
| `ArrayList.get`/`add` | O(1) / amortized O(1) | `remove(0)` O(n) |
| `LinkedList.get(i)` | O(n) | Almost never the right choice; `ArrayDeque` for queues |
| `HashMap` | O(1) average | Long collision chains turn into red-black trees (from 8 entries, table >= 64), so worst case O(log n) |
| `TreeMap`/`TreeSet` | O(log n) | `floorKey`, `ceilingKey`, `subMap` |
| `PriorityQueue` | O(log n) offer/poll | `remove(Object)` and `contains` are O(n) |
| Sorting | Objects: stable TimSort; primitives: dual-pivot quicksort | Boxed `Integer` collections cost memory and cache misses |

### C++
| Operation | Cost | Note |
|---|---|---|
| `std::vector` | Contiguous, O(1) amortized push_back | `reserve` when size is known |
| `std::map`/`std::set` | O(log n), node-based | `std::flat_map`/sorted vector for read-mostly (C++23) |
| `std::unordered_map` | O(1) average, node-based, slower than open addressing | `reserve`; custom randomized hash against anti-hash input |
| `std::sort` | O(n log n), not stable, comparator must be strict weak ordering | `std::stable_sort` when ties matter |
| `std::nth_element`, `std::partial_sort` | O(n) average / O(n log k) | Top-k |
| `std::priority_queue` | Max-heap | `std::greater<>` for min |

### Rust
| Operation | Cost | Note |
|---|---|---|
| `Vec`, `VecDeque` | Contiguous / ring buffer | `VecDeque` for queues |
| `HashMap`/`HashSet` | O(1) average, SipHash-1-3 by default | Faster hashers (`ahash`, `FxHash`) only for trusted keys |
| `BTreeMap`/`BTreeSet` | O(log n), cache-friendly B-tree | `range()` for ordered scans |
| `BinaryHeap` | Max-heap | `std::cmp::Reverse` for min-heap |
| `sort` / `sort_unstable` | driftsort / ipnsort since 1.81 | May panic on inconsistent `Ord`; floats: `sort_by(f64::total_cmp)` |
| `select_nth_unstable` | O(n) average | Top-k, median |

### Go
| Operation | Cost | Note |
|---|---|---|
| Slices | Contiguous, amortized append | Removing from the front by reslicing leaks the backing array until copied |
| `map` | O(1) average, iteration order deliberately random | Never rely on order; sort keys |
| `container/heap` | O(log n) via interface methods | Interface overhead; generic hand-written heaps are faster |
| `slices.Sort`, `sort.Slice` | pdqsort family, not stable | `slices.SortStableFunc` for stability |

## 3. Constants and caches
- Rough latencies: L1 ~1 ns, L2 ~4 ns, L3 ~10-20 ns, DRAM ~80-100 ns. A linked structure costs a DRAM miss per hop once it outgrows cache.
- Linear scan of a small array (tens of elements) beats hashing and binary search: no hashing, branch-predictable, one cache line or two.
- Sorted `Vec`/array + binary search beats a balanced tree for read-mostly data by a large factor; rebuild in batches.
- B-trees beat binary trees in memory because each node fills cache lines.
- Hash maps with open addressing (Rust's hashbrown, Abseil/Folly-style tables) beat node-based ones (`std::unordered_map`, Java `HashMap` with boxed keys).
- Structure-of-arrays (`xs[]`, `ys[]`) beats arrays of objects for scans over one field.
- Allocation is often the real cost: reuse buffers, preallocate capacity, intern repeated strings.

## 4. Specialised structures: when and the numbers
**Fenwick tree (BIT).** Prefix sums with point updates, O(log n) each, n+1 ints of memory, ~10 lines of code. Range update + point query by storing differences; range update + range query with two BITs. Only for invertible operations (sum, xor), not min/max.

**Segment tree.** Any associative operation (min, max, sum, gcd, matrix product), O(log n) query/update; lazy propagation for range assignments/additions. Iterative bottom-up version (size 2n) is faster and shorter when no lazy propagation is needed.

**Sparse table.** Static idempotent queries (min, max, gcd): O(n log n) build, O(1) query by overlapping two power-of-two blocks.

**Trie.** Prefix queries and character-by-character walks (autocomplete, IP prefixes, word games). Memory heavy with per-node maps; use array children for small alphabets or a radix/compressed trie. For read-only dictionaries, a sorted array with binary search on the prefix range is often smaller and as fast.

**Bloom filter.** For n items and false-positive rate p: bits m = -n ln p / (ln 2)^2, hashes k = (m/n) ln 2. 1% -> ~9.6 bits/item, k = 7; 0.1% -> ~14.4 bits/item, k = 10. No false negatives; no deletes (counting or cuckoo filters support them). Use two base hashes and combine (`h1 + i*h2`) instead of k independent hashes.

**Count-Min sketch.** Frequency upper bounds: width w = ceil(e / epsilon), depth d = ceil(ln(1/delta)); error <= epsilon x total count with probability 1 - delta. Good for heavy hitters with a heap of candidates.

**HyperLogLog.** Distinct counts with standard error ~1.04/sqrt(m) for m registers: m = 2^14 (16 KB at 1 byte/register) gives ~0.8%. Mergeable across shards (union = register-wise max). Redis `PFADD`/`PFCOUNT`, Postgres extensions, many analytics engines ship it.

**Skip list.** Probabilistic ordered map, simple concurrent variants (Java `ConcurrentSkipListMap`, Redis sorted sets). Single-threaded: B-tree or sorted array usually faster.

**Interval tree / sorted starts.** Overlap queries on dynamic intervals: augmented BST with max end per subtree, O(log n + k). For booking/calendar conflicts, a sorted map of starts checking only the predecessor and successor is enough when intervals never overlap each other.

**Monotonic deque.** Sliding window max/min in O(n) total: pop from the back while the new value dominates; pop from the front when the index leaves the window.

**Disjoint sparse/sqrt decomposition.** Blocks of size ~sqrt(n) with per-block summaries: O(sqrt n) operations, easy to get right, good fallback when a segment tree variant is hard.

**Spatial indexes.** k-d trees for low-dimensional nearest neighbour (degrades beyond ~10-20 dimensions), R-trees for rectangles (PostGIS GiST: `../geospatial-maps/MODULE.md`), grids/geohashes for uniform density; ANN libraries for embeddings (`../search-retrieval/MODULE.md`).

## 5. LRU and caches
- Correct LRU needs O(1) get/put/evict: hash map from key to node of a doubly linked list (or an ordered dict with move-to-end).
- Python: `functools.lru_cache(maxsize=N)` for pure functions (arguments must be hashable; unbounded `maxsize=None` leaks memory in long-lived processes); `OrderedDict` for manual caches.
- JS: a `Map` keeps insertion order: on get, `delete` then `set` to move to the end; evict `map.keys().next().value`.
- Java: `LinkedHashMap(capacity, 0.75f, true)` with `removeEldestEntry`; production: Caffeine (W-TinyLFU) for better hit rates under scans.
- Scans pollute LRU; when one-off keys are common, use admission filters (TinyLFU) or segmented LRU.

## Sources
- https://releases.rs/docs/1.81.0/ (Rust driftsort/ipnsort, Ord panics)
- https://chromium.googlesource.com/external/github.com/python/cpython/+/07eff899d8a8ee4c4b1be7cb223fe25687f6216c/Objects/listsort.txt (CPython sort: powersort, galloping)
Formulas (Bloom, Count-Min, HyperLogLog) are standard results; prose is original.
