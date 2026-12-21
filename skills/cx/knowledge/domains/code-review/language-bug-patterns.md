# Language bug patterns a reviewer must catch

> Read when: reviewing a diff in JS/TS, Python, Go, SQL, Java/Kotlin, Rust or shell and you want the short list of constructs that compile, pass a happy-path test and still ship bugs; also when a `probe.mjs` lead from code-review fires. Verified: 2026-12-21.

These are the patterns that survive CI because the happy-path test passes. For each line in a diff, ask: which of these does this construct belong to? A pattern is a lead; confirm with the input that breaks it, then write that input as a test.

## 1. Cross-language classics (check every diff)
| Pattern | Breaking input | Ask for |
|---|---|---|
| Falsy default: `x || fallback`, `if not x` | `0`, `""`, `False`, empty list are valid values | `??` / `is None` checks |
| Off-by-one in ranges, slices, pagination | last page, exactly `limit` rows, empty list | tests at 0, 1, limit, limit + 1 |
| Time: local vs UTC, naive datetimes, DST, end-of-month | 23:30 in UTC+1, March 31 + 1 month, DST switch night | timezone-aware types, stored UTC, tests on those dates |
| Floats for money or IDs | 0.1 + 0.2, IDs above 2^53 in JS | integer minor units, IDs as strings in JSON |
| Error swallowed or replaced | the failure path itself | error kept as cause, logged once, surfaced to the caller |
| Check-then-act | two concurrent requests | atomic update, unique constraint, lock |
| Unicode | Arabic text, emoji, combining marks, RTL in logs | length in code points vs bytes, normalization (NFC) before compare |

## 2. JavaScript / TypeScript
- `arr.forEach(async (x) => …)` never awaits: errors become unhandled rejections and the function returns before the work ends. Use `for…of` with `await`, or `Promise.all(arr.map(…))` with a concurrency cap.
- Floating promise: a call to an async function without `await`, `return` or `.catch` (typescript-eslint `no-floating-promises` catches it when type-aware linting is on).
- `Array.prototype.sort()` with no comparator sorts as strings: `[10, 9, 1].sort()` gives `[1, 10, 9]`. Also it sorts in place: `toSorted()` returns a copy.
- `new Date(2026, 1, 1)` is February (months are 0-based); `new Date('2026-12-19')` is UTC midnight but `new Date('2026-12-19T00:00')` is local.
- `==` coercion, `typeof null === 'object'`, `parseInt('08abc')` returning 8, `Number('')` returning 0.
- Object spread is shallow: nested state mutated after `{...state}` mutates the original.
- `JSON.stringify` drops `undefined` and functions, turns `Date` into a string and throws on `BigInt` and cycles.
- TypeScript escape hatches hide the real bug: `as any`, `!` non-null assertions, `@ts-ignore`, `as unknown as T`. Each needs a reason or a type guard.
- `catch (e)` where `e` is `unknown`: code that reads `e.message` without a check crashes on thrown strings.
- React: missing dependency in `useEffect`, state read right after `setState`, keys from array index in reorderable lists, effects without cleanup (subscriptions, timers).

## 3. Python
- Mutable default argument (`def f(x=[])`): shared across calls. Use `None` and create inside.
- Late-binding closures: `[lambda: i for i in range(3)]` all return 2. Bind with a default `lambda i=i: i`.
- `is` with literals (`x is "a"`, `x is 1`) compares identity; CPython warns with SyntaxWarning. Use `==`.
- Bare `except:` or `except Exception: pass` swallows `KeyboardInterrupt` (bare form) and every real error.
- `datetime.utcnow()` returns a naive datetime and is deprecated since 3.12; use `datetime.now(timezone.utc)`.
- Generators and iterators are consumed once: a second loop over the same `map(...)` sees nothing.
- Mutating a dict or list while iterating over it.
- `async def` that calls blocking code (`time.sleep`, `requests`) freezes the event loop.
- Integer division and rounding: `round(2.5) == 2` (banker's rounding); money needs `Decimal` with an explicit rounding mode.
- Pandas: chained assignment `df[df.a > 0]['b'] = 1` may write to a copy; use `.loc`.
- `assert` as a permission or input check: `python -O` / `PYTHONOPTIMIZE` removes it (probe `python-assert-for-auth`). Asserts are for invariants only.
- 3.14 syntax in a library that supports older Pythons: `except A, B:` without parentheses (PEP 758) is a SyntaxError before 3.14; annotations are no longer evaluated eagerly (PEP 649/749), so code that inspects `__annotations__` at import may see different results. Check `requires-python` before accepting either.
- `return`/`break`/`continue` inside `finally` silently discards the in-flight exception; 3.14 emits a SyntaxWarning (PEP 765). Treat that warning as a bug.

## 4. Go
- Loop variables: since Go 1.22 each iteration has its own variable (for files built at language version 1.22+). In modules whose `go.mod` says an older version, goroutines and closures in a loop still share the variable.
- Nil interface vs typed nil: returning a `*MyErr(nil)` as `error` gives a non-nil error.
- `err` shadowing with `:=` in an inner scope leaves the outer `err` nil.
- `defer` inside a loop runs at function end, not per iteration: file handles pile up.
- Goroutine leak: a send on a channel nobody reads after a timeout; use buffered channels or `select` with `ctx.Done()`.
- Concurrent map writes crash the process; maps need a mutex or `sync.Map`.
- Slices share backing arrays: `append` to a sub-slice can overwrite the parent.
- `http.Client{}` has no timeout by default; `resp.Body` must be closed even on non-200.

## 5. SQL
- `NOT IN (subquery)` returns no rows when the subquery yields a NULL; use `NOT EXISTS`.
- `WHERE col = NULL` is never true; use `IS NULL`.
- A `LEFT JOIN` followed by a `WHERE` on the right table becomes an inner join; move the condition into `ON`.
- `COUNT(col)` skips NULLs, `COUNT(*)` does not.
- `UPDATE`/`DELETE` without a `WHERE` that a test would notice; ask for the row count the change expects.
- `ORDER BY` missing on paginated queries: page contents are undefined between calls.
- `BETWEEN` on timestamps includes both ends: `<= '2026-12-31'` drops everything after midnight of the last day.

## 6. Java / Kotlin
- `==` on `String` or boxed `Integer` (cache only covers -128..127): use `equals`.
- `Optional.get()` without a check; returning `null` from a method typed `Optional`.
- `equals` overridden without `hashCode`: entries lost in `HashMap`/`HashSet`.
- `SimpleDateFormat` shared across threads; prefer `java.time`.
- Kotlin `!!` and platform types from Java code: the NPE moves, it does not disappear.

## 7. Rust
- `unwrap()`/`expect()` on input-derived values in library or server code: a panic is an outage.
- Blocking calls (`std::fs`, `std::thread::sleep`, heavy CPU) inside async tasks; use `spawn_blocking`.
- Holding a `std::sync::Mutex` guard across `.await`.
- `as` casts that silently truncate (`u64 as u32`); prefer `try_from`.

## 8. Shell and CI scripts
- Unquoted variables (`rm -rf $DIR/`) split on spaces and expand globs; an empty variable can turn into `rm -rf /`.
- `set -e` does not stop on failures inside `if`, `&&` chains or command substitution in some positions; pipelines hide failures without `set -o pipefail`.
- `cd dir` without `|| exit`: the rest runs in the wrong directory.
- Untrusted text (branch names, PR titles) interpolated into a CI `run:` step is command injection; pass it through an environment variable.

## 9. How to turn a pattern into a finding
1. Name the input that breaks it (the "breaking input" column).
2. Show the line and the observable impact (crash, wrong total, data of another user, hang).
3. Propose the smallest fix and the test that fails on the current code.
4. If you cannot construct the breaking input from reachable code, post it as a question, not a bug.

## Sources
- Go 1.22 release notes (per-iteration loop variables): https://go.dev/doc/go1.22
- Go blog, loopvar preview (transition by go.mod version): https://go.dev/blog/loopvar-preview
- Python 3.12 deprecations (datetime.utcnow): https://docs.python.org/3/deprecations/index.html
- Node.js, Don't block the event loop: https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop
- Python 3.14 what's new (PEP 758, 649/749, 765): https://docs.python.org/3/whatsnew/3.14.html
