# Bug fingerprints: recognize the bug class from its shape

> Read when: the error message does not explain the bug, but WHEN it fails, for WHOM, WHERE or a strange NUMBER in the output does; before forming hypotheses on a wrong value, a 1-in-N failure, a "only in CI / only for this user / only after midnight" report; also when you (an agent) have failed twice on the same bug.

Experts do not start from the code. They start from the shape of the failure: the number, the time, the population, the place. Each shape below points to a small set of causes; check those first, in the order given. Cheap disproofs first.

## 1. Numbers that are clues

| You see | Usually means | First three checks |
|---|---|---|
| Timer fires immediately instead of in ~25 days; job "scheduled for next month" runs now | delay above 2147483647 ms (2^31-1, about 24.8 days); Node sets such a `setTimeout` delay to 1 | max delay passed to `setTimeout`/`setInterval`; store due dates and poll, or chain shorter timers; same limit in browsers |
| Device or service fails after about 49.7 days of uptime | 32-bit millisecond tick counter wraps (2^32 ms) | compare with subtraction on unsigned ticks, not `>`; search uptime counters; see `../embedded-iot/MODULE.md` |
| IDs end in `...000` or two records collide in JS | integer above 2^53-1 (9007199254740991) parsed as Number | JSON `id` fields above that; send as string (`id_str`), `BigInt`, or `JSON.parse` reviver |
| `0.30000000000000004`, totals off by 0.01 | binary floating point for money | integer minor units or decimal type; where the float entered (CSV parse, JS `Number`) |
| Values 1000x or 60x or 3600x off | unit mismatch: ms vs s, s vs min, cents vs units | the boundary where a number crosses an API or DB column; name units in variables (`timeoutMs`) |
| Exactly 255, 1000, 1024, 65535 characters or rows | column or protocol limit, API page cap, default `LIMIT` | schema column length, API `per_page` max, truncation without error (MySQL non-strict mode) |
| Date shows 1970-01-01, 1899-12-30 or 1900-01-00 | epoch 0 (null/0 timestamp) or Excel serial date read raw | null handling before formatting; seconds vs ms; spreadsheet export path |
| Request fails at exactly 30 s or 60 s | an intermediate timeout (load balancer idle timeout, reverse proxy read timeout, platform router limit), not your code | which hop answered (response headers, LB logs); every timeout in the chain; stream or go async for long work |
| Exactly 100 or 1000 results "missing the rest" | pagination never followed | `next`/cursor handling; total vs returned count |
| `NaN` spreading through a report | one `undefined`/empty string in arithmetic, `parseFloat("1,5")` with a comma decimal (French/Arabic locales) | first NaN in the pipeline (log `Number.isNaN` per step); locale-aware parsing |
| `-0` printed, or a sort/dedupe treating 0 and -0 differently | negative zero from rounding or multiplication | `Object.is` vs `===`; format with `+ 0` or explicit normalization |

## 2. When it fails (time patterns)

| Fails | Suspect first |
|---|---|
| Around midnight UTC, or a day off for users west of UTC | date-only strings: JS parses `"2026-12-19"` as UTC midnight but `"2026-12-19T00:00:00"` (no offset) as local time; DB `date` vs `timestamptz`; server TZ vs user TZ |
| Last days of December show next year | week-based year pattern: `YYYY` in Unicode/ICU-style patterns (Java `DateTimeFormatter`/`SimpleDateFormat`, Swift `DateFormatter`, date-fns) is the week-year; use `yyyy`. Moment and Day.js are the exception (`YYYY` = calendar year) |
| On the 29th-31st or in February | "add one month" arithmetic, end-of-month clamping, leap days; month index 0-based in JS `Date` |
| Twice a year, off by one hour | DST in the user's or server's zone (Europe and North America change; Algeria has no DST); cron jobs at 02:00-03:00 local run twice or never |
| At :00 every hour / every day at the same minute | cron stampede: every host or tenant fires together; cache TTLs that expire together |
| N hours after start or login | token or credential expiry (often 1 h), connection idle reaping, certificate rotation, log file rotation, memory leak reaching the limit |
| Only the first request after deploy/start | lazy initialization race, cold cache, migrations not yet applied, connection pool warming |
| Only on Monday / after a weekend | batch job backlog, data volume spike, expired sessions, scheduled maintenance |

## 3. Who it fails for (population patterns)

| Only some users | Suspect first |
|---|---|
| Names with `'`, `&`, `<`, quotes | escaping (SQL/HTML/CSV/shell) at one boundary; double encoding (`&amp;amp;`) |
| Arabic, accents, emoji | encoding boundary (UTF-8 read as Latin-1/Windows-1256), Unicode normalization (NFC vs NFD) in comparisons, length counted in UTF-16 units vs bytes vs graphemes, 3-byte `utf8` columns in MySQL, regex `\w` that is ASCII-only |
| Turkish (or Azeri) locale only | locale-sensitive case mapping (`toUpperCase()` of `i`); use locale-independent case folding for identifiers |
| Old accounts, or accounts created before date X | legacy rows: NULLs in columns made NOT NULL later in code, old enum values, old serialization format |
| Heavy users only | N+1 or O(n^2) path, pagination limits, payload size limits, timeouts |
| One browser only | feature support, autofill, date input formats, third-party cookie rules, cached service worker on that device |
| Users behind a company network | proxy strips headers or WebSocket upgrade, TLS interception, blocked domains |

## 4. Where it fails (environment patterns)

| Only... | Suspect first |
|---|---|
| In CI | `TZ=UTC` and `LANG=C` defaults, case-sensitive file system (import `./Utils` vs `utils.ts` works on macOS/Windows), shallow clone, no TTY, more parallel workers (shared state between tests), CPU count, missing secrets on fork PRs |
| On one of N instances | in-memory state (sessions, rate limits, caches) not shared; version skew during rolling deploy; clock skew; a bad host (disk full) |
| In containers | `localhost` resolves to `::1` but the server binds IPv4 (see `error-decoder.md`), DNS search domains, read-only file system, non-root user permissions |
| After a dependency update with no code change | transitive version drift (diff the lockfile), changed defaults, a second copy of a package |
| In production build only | see the MODULE failure catalog (inlined env, minification, dead-code elimination) |

## 5. Identity bugs: "the same thing is not the same"

- `instanceof` returns false, a React app says "Invalid hook call", a singleton is initialized twice, a context provider "has no value": two copies of one package or module. Check `npm ls <pkg>` / `pnpm why <pkg>`, then log `require.resolve('<pkg>')` or `import.meta.resolve` from both call sites; fix with deduplication, peer dependencies, or bundler `resolve.dedupe`.
- Python registers a handler or model twice, or `isinstance` fails on its own class: the module was imported under two names (`app.models` and `src.app.models` via different `sys.path` entries). Print `module.__file__` and `id(cls)` at both sites.
- Objects crossing realms (iframes, `vm` contexts, workers, `structuredClone`) lose their prototype: use `Array.isArray`, brand checks or duck typing, not `instanceof`.
- Go: an interface holding a typed nil pointer is not `== nil`; return a literal `nil` for "no error".
- Two config sources: the value you edited is not the value loaded (env var overrides file, `.env.local` beats `.env`, CLI flag beats both). Print the effective config and its origin once at startup (names and sources, never secret values).

## 6. Value-shape traps that survive code review

- YAML 1.1 parsers (PyYAML, many CI tools) read `no`, `off`, `yes`, `on` as booleans (country code `NO` becomes false) and `3.10` as the float `3.1` (a Python version silently becomes 3.1). Quote such scalars.
- Env vars are strings: `if (process.env.FEATURE)` is true for `"false"`; Python `bool("False")` is `True`. Parse explicitly.
- String comparison of numbers or versions: `"10" < "9"`, `"1.10" < "1.9"`. Compare parsed values or use a semver library.
- Late binding in loops: Python lambdas or closures created in a loop all see the last value; JS `var` in loops (use `let`).
- Defaults evaluated once: Python default arguments (`def f(now=datetime.now())`) are computed at import time.
- Ordering without `ORDER BY`: SQL result order is unspecified and changes with plans, vacuum or parallelism; same for dict/set iteration assumptions in older code and for `Promise.all` side-effect order.

## 7. Staleness fingerprints

| Goes away after... | It was |
|---|---|
| A hard refresh or incognito window | browser cache, service worker, stale CDN object (check response `Age`, `Cache-Control`, SW registration) |
| A process restart | in-process state: cache, leaked connection, poisoned pool, stuck lock, memory pressure |
| A redeploy (no code change) | build-time inlined config, stale build artifact, warm cache rebuilt |
| Waiting a few minutes | TTL expiry, DNS TTL, replica lag (read-after-write on a read replica), eventual consistency in a queue or search index |
| Clearing the database | data-dependent bug: capture the offending row before anyone wipes it |

## 8. Agent traps (when Claude is the debugger)

1. Anchoring on the last file you edited. Re-derive suspects from the fingerprint tables above, not from your recent diff.
2. Reading truncated output. A hook or tool may shorten logs: grep the full log file for the first error; never conclude "no error" from a summary.
3. Calling it fixed after one green run. Intermittent bugs need the repeat count from the MODULE Verify table.
4. Editing the test, the assertion or the timeout until it passes. That hides the bug; the MODULE rules forbid it.
5. Explaining instead of observing. If a hypothesis predicts a value, print the value. Two unverified "probably" statements in a row means you are guessing.
6. Fixing the wrong copy: confirm the running process loads the file you edited (stack trace path, `require.resolve`, `module.__file__`, a temporary log line that must appear).
7. After two rejected hypotheses, rebuild the timeline: input -> each boundary -> symptom, then pick the next check from sections 1-7 by the shape, not by intuition.

## Sources
- Node.js timers API (delay above 2147483647 is set to 1): https://nodejs.org/api/timers.html
- MDN `Date.parse` (date-only forms are UTC, date-time without offset is local): https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Date/parse
- MDN Cache-Control (stale cache diagnosis): https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cache-Control
- Julia Evans, The Pocket Guide to Debugging (cited, not adapted): https://wizardzines.com/zines/debugging-guide/
