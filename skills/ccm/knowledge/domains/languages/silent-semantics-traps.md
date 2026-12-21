# Silent semantics traps across languages (code that compiles, passes small tests, and is wrong)

> Read when: reviewing or porting code between languages, a bug that "only happens with big numbers / at year end / with emoji / under load", equality or rounding surprises, JSON round-trip losses, closures in loops, null handling, date formatting, or async code that drops errors. Per-language toolchains: the other files in this folder. Verified 2026-12-19.

## Equality and identity
| Language | Trap | Correct |
|---|---|---|
| Java | `a == b` on `String` or boxed `Integer` compares references. Boxed values -128..127 are cached, so `Integer` tests with small numbers pass and production IDs fail | `a.equals(b)`, `Objects.equals(a, b)`, `intValue()` |
| Kotlin | `==` is `equals`, `===` is identity: the Java habit inverts | `==` for values |
| C# | `==` on two `object`-typed strings compares references (operator chosen by static type) | `string.Equals(a, b, StringComparison.Ordinal)` |
| JS/TS | `==` coerces (`"" == 0`, `null == undefined`); `NaN !== NaN`; objects compare by reference | `===`, `Number.isNaN`, `Object.is` for `-0`/`NaN` |
| PHP 8 | numeric strings compare numerically: `"1e3" == "1000"` is true; `in_array`/`array_search` are loose by default (`in_array("abc", [0])` changed meaning between 7 and 8) | `===`, `in_array($x, $a, true)`, `hash_equals` for secrets |
| Python | `is` compares identity; small-int and interned-string caching make `x is 256` pass by luck | `==` for values, `is` only for `None`/sentinels |
| Ruby | hash keys use `eql?`: `{1 => :a}[1.0]` is `nil` | normalise numeric types before using them as keys |

## Numbers
- JavaScript numbers are IEEE doubles: integers above 2^53 (9,007,199,254,740,991) lose precision silently. Int64 database ids, Snowflake/Discord/Twitter ids and big order numbers must travel as strings or `BigInt`; `JSON.parse` corrupts them before your code runs (use a reviver or a big-number-aware parser).
- Integer division and modulo differ: Python `-7 // 2 == -4` and `-7 % 3 == 2` (floor); C, Java, JS, Go, C#, Rust truncate: `-7 / 2 == -3`, `-7 % 3 == -1`. Porting date/bucket math between them shifts negative values by one.
- Rounding: Python 3 `round(2.5) == 2` and .NET `Math.Round(2.5) == 2` (banker's rounding); Java `Math.round(2.5) == 3`; JS `Math.round(-2.5) == -2`; `(1.005).toFixed(2) == "1.00"` (binary float). Money rounding is a business rule: decimal types with an explicit mode (`ROUND_HALF_UP`, `MidpointRounding.AwayFromZero`, `RoundingMode.HALF_UP`).
- Overflow: Java, Kotlin, C#, Go integers wrap silently (C# unless `checked`); Swift traps (crash); Rust panics in debug and wraps in release. Use `Math.addExact`, `checked {}`, `checked_add` where an overflow would be a wrong charge or a wrong count.
- `Number("")` is `0`, `parseInt("12px")` is `12`, `parseFloat("1,5")` is `1` in JS: validate with a schema, never coerce form input.
- Python `float("nan")` passes `json.dumps` by default (`allow_nan=True`) and produces `NaN`, which is not valid JSON for strict parsers: pass `allow_nan=False` at API boundaries.

## Text
- Length means different things: JS/Java/C# count UTF-16 code units (one emoji = 2, a flag = 4), Python counts code points, Go `len` counts bytes (`range` yields runes), Swift counts grapheme clusters. Truncating user text by `.length`/`substring` splits emoji and Arabic combining marks: truncate by grapheme (`Intl.Segmenter`, ICU BreakIterator, Swift `String`).
- Case mapping is locale-sensitive: `"TITLE".toLowerCase()` under a Turkish locale gives a dotless `ı`. Use `Locale.ROOT`/`InvariantCulture`/`toLowerCase()` without locale in JS for identifiers; `casefold()` in Python for caseless matching.
- `split` differs: Java `"a,b,,".split(",")` drops trailing empty strings (use limit `-1`); JS `split(",", 2)` truncates the result instead of keeping the remainder (Python `maxsplit` keeps it); Python `" a  b ".split()` and `.split(" ")` give different lists.
- String concatenation in loops: Java/C# `+=` in a loop is quadratic; use `StringBuilder`. Python `"".join(parts)`.

## Collections and iteration
- Go slices share backing arrays: `b := a[:2]; b = append(b, x)` overwrites `a[2]`. Use a full slice expression `a[:2:2]` or copy before appending to a sub-slice you hand out.
- Go map iteration order is random by design; writing to a nil map panics; Go 1.22+ gives each loop iteration a fresh variable only in modules whose `go.mod` says `go 1.22` or later: an old `go` line keeps the shared-variable bug in closures and goroutines.
- Python closures bind late: `[lambda: i for i in range(3)]` all return 2. Bind eagerly (`lambda i=i: i`) or use `functools.partial`. Mutating a dict while iterating raises; mutating a list while iterating silently skips elements.
- JS `for...in` over arrays yields string keys and inherited enumerable properties; `for...of` yields values. Sparse arrays (`Array(3)`) skip holes in `map`/`forEach`. Default `sort()` compares as strings (see `../algorithms-data-structures/MODULE.md`).
- Java `Arrays.asList` is fixed-size (`add` throws); `List.of`/`Map.of` are immutable and reject `null`; `HashMap` order is not insertion order (`LinkedHashMap`).
- Kotlin `List` is read-only, not immutable: a `MutableList` passed as `List` can still change under you.

## Null and absence
- Go: an interface holding a typed nil pointer is not `nil`. `func f() error { var e *MyErr; return e }` returns a non-nil error. Return a literal `nil` on success paths.
- JS/TS: `x || fallback` replaces `0`, `""` and `false`; use `x ?? fallback`. Optional chaining returns `undefined`, which `JSON.stringify` drops from objects (but writes as `null` in arrays).
- Python: `if not value:` treats `0`, `""`, `[]` as missing; test `is None` when zero is valid (prices, quantities, page 0).
- Kotlin platform types from Java APIs (`String!`) can be null at runtime and throw NPE in "non-null" code: annotate Java APIs (`@Nullable`) or check at the boundary.
- C# nullable reference types are compile-time warnings only: enable `<Nullable>enable</Nullable>` plus `TreatWarningsAsErrors` for nullable warnings, and still validate external input.
- Go JSON: missing field and zero value are indistinguishable for non-pointer fields; use pointers or `omitzero`/explicit presence where "not sent" differs from 0.

## Dates and time
- Java/ICU patterns: `YYYY` is the week-based year, `yyyy` the calendar year. `YYYY-MM-dd` prints the wrong year for dates in the last days of December (and early January), the classic year-end outage. Also `DD` (day of year) vs `dd`, `hh` (1-12) vs `HH` (0-23), `mm` minutes vs `MM` months.
- JS: `new Date("2026-12-19")` is UTC midnight but `new Date("2026-12-19T10:00")` is local time; months are 0-based in `new Date(y, m, d)`. Prefer Temporal where available, or a library with explicit zones.
- Go formats with a reference date (`2006-01-02 15:04:05`): `YYYY-MM-DD` layouts print literally.
- Java `SimpleDateFormat` is not thread-safe (shared static instances corrupt output under load): `DateTimeFormatter` is.
- Durations across DST: "add 1 day" is 23 or 25 hours twice a year in zones with DST; add calendar days in the zone, not 86,400 seconds.

## Async and errors
- Node: an unawaited rejected promise crashes the process by default (unhandled rejection). `Promise.all` rejects on the first failure while the other operations keep running (use `AbortController` to stop them, or `Promise.allSettled`).
- Python asyncio: keep a reference to tasks from `asyncio.create_task` (a set you discard from on completion) or prefer `TaskGroup`; unreferenced tasks can be garbage-collected mid-flight, and exceptions in them are only logged at GC.
- C#: `async void` methods (outside event handlers) cannot be awaited and an exception in them is raised on the synchronization context, crashing the process; return `Task`.
- Kotlin: `GlobalScope.launch` outlives its caller (no cancellation, leaked work); launch in a lifecycle or request scope.
- Java: catching `InterruptedException` without restoring the flag (`Thread.currentThread().interrupt()`) breaks cancellation of the whole pool.
- Python: `return`/`break`/`continue` inside `finally` silently swallows the in-flight exception (Python 3.14 emits a `SyntaxWarning`, PEP 765). Ruby: `rescue Exception` also catches `Interrupt` and `SystemExit`; rescue `StandardError` (the default of bare `rescue => e`).
- Elixir: `String.to_atom/1` on external input fills the never-collected atom table until the VM dies; `String.to_existing_atom/1` or a whitelist map.

## Serialization round trips
- JS `JSON.stringify` drops `undefined`, functions and symbols, turns `NaN`/`Infinity` into `null`, throws on `BigInt`, and turns `Date` into an ISO string that `JSON.parse` does not turn back.
- Python `json` turns tuple into list and int dict keys into strings; `{1: "a"}` comes back as `{"1": "a"}`.
- Go `encoding/json` (v1 API) matches field names case-insensitively and accepts duplicate keys (last wins): an attacker-supplied `"Role"` or a second `"role"` can override what a validator saw. Go 1.27 runs the v1 API on the v2 engine with v1 behaviour preserved (opt out of the new engine with `GOEXPERIMENT=nojsonv2`, a temporary switch); `encoding/json/v2` itself is stricter by default (rejects duplicate names and invalid UTF-8). Prefer v2 for new parsing of untrusted input.
- Floats in JSON lose exactness for money and for int64 ids in JS consumers: send decimal strings or integer minor units.

## How to use this file in a review
1. For any arithmetic on money, ids, counts or dates, check the language column above for the operation used.
2. For code ported from another language, list each operator whose semantics differ (division, modulo, rounding, equality, length, split) and add a test with a negative number, a value above 2^53, an emoji, and 31 December.
3. Turn every trap you hit into a regression test and, where it is mechanical, a lint rule or probe.

## Sources
- Python downloads (3.15.3 current, 3.10 end of life 2026-10): https://www.python.org/downloads/
- Go 1.27 release notes (encoding/json on the v2 engine, `GOEXPERIMENT=nojsonv2`, v2 strict defaults): https://go.dev/doc/go1.27
