# Hard bugs: heisenbugs, races, leaks, production-only (deep file)

Open when the bug is intermittent, vanishes under observation, grows over time, appears only in production, or spans several services. The general loop still applies (reproduce, hypothesize, one change, prove); these are the extra moves.

## Heisenbugs (change when observed)
Typical causes: timing (adding a log or breakpoint changes interleaving), uninitialized memory (native), lazy evaluation forced by logging, optimizer differences between debug and release builds, GC timing, caches warmed by the observer.
Moves:
1. Make it frequent before making it visible: stress loop, more workers, CPU limit (`taskset -c 0`, `docker --cpus=0.5`), slower network (`page.route` with delay), smaller pool sizes.
2. Observe with low perturbation: in-memory ring buffer of events dumped on failure (Go 1.25+ ships one for the execution trace: `trace.FlightRecorder`, `WriteTo` on the bad event), sampling profilers, record-replay (`rr`, Playwright trace) instead of breakpoints. Python 3.14+: attach to the live, already-misbehaving process with `python -m pdb -p PID` instead of restarting it and losing the state.
3. Native: sanitizers first (ASan/UBSan/TSan) because they turn "sometimes wrong" into "always reported".
4. Compare debug vs release builds of the same commit; a difference points at UB or timing.

## Race conditions and concurrency
Signs: wrong totals under load, duplicate rows, "already exists" errors, lost updates, flaky tests that pass alone, order-dependent output.
| Kind | Detect | Fix shape |
|---|---|---|
| Data race (threads, goroutines) | `go test -race`, `-fsanitize=thread`, Java: thread dump + review of shared mutable state | lock, channel ownership, immutable data, atomic ops |
| Check-then-act on a DB | two concurrent requests in a test (`Promise.all([req(), req()])`) | unique constraint + handle conflict, `SELECT ... FOR UPDATE`, conditional update (`UPDATE ... WHERE version = $v`), idempotency key |
| Lost update (read-modify-write) | concurrent test asserting final value | atomic increment in SQL, optimistic locking |
| JS async interleaving | stale closure, double submit, response arriving out of order | disable during submit, abort previous request (`AbortController`), compare request ids before applying a response |
| Deadlock | thread dump / goroutine dump shows waits on each other; asyncio (3.14+): `python -m asyncio pstree PID` reports the await cycle by task name | consistent lock order, timeouts on lock acquisition, smaller critical sections; break the await cycle |
| Queue/job duplicates | at-least-once delivery | idempotent consumers keyed by message id |
Proof: a test that runs the concurrent scenario many times (Go: inside `synctest` for determinism; DB: real Postgres, not SQLite) fails before and passes after.

## Memory leaks and growth
1. Confirm it is a leak, not a cache or normal warm-up: memory keeps growing under constant load and does not drop after GC; plot RSS/heap over 10+ minutes (`load.mjs --duration 600` while sampling `ps -o rss`).
2. Three-snapshot method (Node/Chrome DevTools, also works in concept for JVM/.NET): snapshot after warm-up, run the action N times, snapshot, run N more, snapshot; objects allocated between 1 and 2 that survive in 3 are suspects; follow retainers to the root.
3. Usual roots: module-level arrays/maps used as caches without bounds or TTL, event listeners added per request and never removed, timers/intervals not cleared, closures capturing request objects, unbounded queues, global `Map` keyed by user id, React effects without cleanup, Python reference cycles holding `__del__` objects, Go goroutines blocked forever (use the `goroutineleak` profile, Go 1.27), unclosed DB connections/cursors.
4. Fix: bound it (LRU with max size and TTL), unregister (cleanup functions, `removeListener`, `clearInterval`, `AbortSignal`), close resources in `finally`/`with`/`defer`.
5. Prove: same load run shows a flat heap after the fix; keep a test that asserts listeners/handles return to baseline where practical.
Heap snapshots pause the process and can double memory: never take them on a production instance that cannot crash safely.

## Production-only bugs
- Start from data, not code: the failing request id, its logs across services, its trace, and the exact deployed version (commit SHA, image tag).
- Diff prod vs local: config and feature flags, data shape (nulls, legacy rows, Unicode/Arabic names, huge accounts), scale (pagination limits, timeouts), dependencies' versions, time zone, CDN/proxy behavior (headers stripped, body size limits), cold starts.
- Reproduce locally with a sanitized copy of the problematic record shape (never real personal data) or a production-like build (`smoke.mjs --prod`).
- Add targeted, removable logging behind a flag if evidence is missing; ship it with the user's yes; capture; remove.
- Mitigate before root-causing when users are hurt: roll back, disable the flag, scale up; then debug calmly. Mitigation is not the fix; record both.
- Never run write queries, restarts, or data repairs in production without the user's explicit yes (iron law 9).

## Distributed and time bugs
- Clock skew: never compare timestamps from different machines for ordering; use the DB or a sequence.
- Partial failures: a timeout does not mean the remote side did not act; check for duplicate side effects and require idempotency keys.
- Retries amplify: exponential backoff with jitter and a cap; a retry storm looks like a performance bug.
- Time zones: store UTC, convert at display; test DST transitions for users abroad (Algeria itself has no DST, Europe does).
- Encoding: mojibake in Arabic text (`Ø§Ù„`) means UTF-8 bytes decoded as Latin-1 somewhere: find the boundary (DB connection charset, HTTP header, CSV export without BOM for Excel).

## When to stop and escalate
After three failed hypotheses (`modes/fix.md` step 7), or when the bug requires access you do not have (prod data, device, paid service), write HANDOFF.md with: symptom, reproduction status, hypotheses tried with evidence, current best theory, what evidence would decide it. Asking the user for one specific artifact (a log excerpt, a HAR without cookies, a device screenshot) beats another guess.

## Sources
- https://go.dev/doc/go1.27 (goroutine leak profile), https://go.dev/doc/go1.25 (FlightRecorder)
- https://docs.python.org/3/whatsnew/3.14.html (remote attach, asyncio pstree)
- https://nodejs.org/en/learn/diagnostics/memory/using-heap-snapshot
- https://testing.googleblog.com/2020/12/test-flakiness-one-of-main-challenges.html
- https://rr-project.org/
- https://stripe.com/se/blog/online-migrations (idempotent, verifiable changes under concurrency)
