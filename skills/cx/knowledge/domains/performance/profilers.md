# Profilers per runtime (deep file)

Open when you need the exact command to profile CPU, memory, allocation or latency in a given runtime, or to read a flame graph. Check what is installed first (`command -v py-spy perf asprof dotnet-trace`); installing a profiler needs the user's OK. Always profile a production build under a realistic workload (`load.mjs` or a k6 run in another shell), never an idle process.

## Reading a flame graph
- x-axis is the share of samples (not time order); y-axis is stack depth; width = cost.
- Look for wide plateaus near the top: that function itself burns CPU. A wide frame with narrow children spread out is "death by a thousand calls": batch or cache at that frame.
- Self time vs total time: optimize self-time hot spots; a wide total with tiny self is just a caller.
- CPU profiles miss waiting. Slow but CPU-idle = I/O, locks, or the event loop blocked elsewhere: use wall-clock/off-CPU profiles or traces.
- Compare two profiles (before/after) at the same load; differential flame graphs make regressions obvious.

## Browser (frontend)
- DevTools Performance panel: record with CPU 4x throttling and a slow network preset to mimic mid/low-end Android; read the Insights sidebar (LCP breakdown, INP by phase, layout shift culprits, render-blocking requests), then the Main track long tasks (>50 ms).
- Field: `web-vitals/attribution` (`onINP`, `onLCP`, `onCLS`) beacons the slowest interaction with script attribution (Long Animation Frames). See `web-vitals.md`.
- React: React DevTools Profiler for re-render counts; wasted renders show as commits with unchanged props.

## Node.js
| Goal | Command |
|---|---|
| CPU profile to open in DevTools | `node --cpu-prof --cpu-prof-dir=./prof dist/server.js` (stop the process cleanly to flush) |
| One-shot flame graph | `npx 0x -- node dist/server.js` (0x 6.0, verified 2026-12) |
| Linux perf with JS names | `perf record -F 99 -g -- node --perf-basic-prof-only-functions --interpreted-frames-native-stack app.js` then `perf script` -> FlameGraph scripts |
| Heap profile (allocations) | `node --heap-prof app.js` -> `.heapprofile` in DevTools |
| Heap snapshot | `--heapsnapshot-signal=SIGUSR2`, or `v8.writeHeapSnapshot()` (pauses the process; can double memory) |
| Event loop blocking | `perf_hooks.monitorEventLoopDelay()` histogram; log p99 lag; anything > 100 ms blocks every request |
| Inspector live | `node --inspect` (127.0.0.1 only), DevTools Performance or Memory tab |
clinic.js (doctor/flame/bubbleprof) had its last npm release in 2023 and is rated inactive: try it only if it already works in the repo; do not build a workflow on it.

## Python
| Goal | Command |
|---|---|
| Sample a running process (no code change) | `py-spy record -o prof.svg --pid <pid>` (`--format speedscope` for speedscope.app); `py-spy top --pid <pid>` live |
| Include native extensions / subprocess workers | add `--native`, `--subprocesses` (gunicorn/uvicorn workers, multiprocessing) |
| GIL contention | `py-spy record --gil` vs without: a big difference means threads fight for the GIL |
| Line-level CPU + memory + copy volume | `scalene run app.py` then `scalene view --cli` (scalene 2.x verb syntax; check `scalene --help`) |
| Readable call tree for one request/function | pyinstrument 5.1: `pyinstrument -r html script.py`, or its middleware for Django/FastAPI if present |
| Allocations and leaks | `memray run -o out.bin app.py`, `memray flamegraph out.bin`; `tracemalloc` snapshot diff in tests |
| Async apps | profile with py-spy (sees all threads); check for sync DB drivers or `requests` inside `async def` blocking the loop |
| Built-in sampling profiler (Python 3.15+, PEP 799 "Tachyon") | `python -m profiling.sampling run --flamegraph -o prof.html app.py`; live process: `python -m profiling.sampling attach --live <pid>`; one snapshot of a hung process: `python -m profiling.sampling dump <pid>`. `--mode wall` (default) / `cpu` / `gil` / `exception`, `--async-aware` for asyncio task stacks, outputs `--pstats`, `--collapsed`, `--gecko` (Firefox Profiler), `--heatmap`. Profiler and target must be the same minor version (3.14 cannot attach to 3.15); `cProfile` remains as an alias of `profiling.tracing` |
| Free-threaded build (3.14+, officially supported) | single-threaded code runs roughly 5-10% slower than the default build; it pays off only for CPU-bound threads. Measure both builds on the real workload before switching |
Permissions: attaching to a PID needs ptrace (root, `CAP_SYS_PTRACE`, or Yama `ptrace_scope` 0 on Linux; the debugger entitlement or root on macOS; `SeDebugPrivilege` on Windows); launching under the profiler avoids it.

## Go
| Goal | Command |
|---|---|
| CPU in tests/benchmarks | `go test -run=^$ -bench=BenchmarkX -cpuprofile cpu.out ./pkg && go tool pprof -http=localhost:8080 cpu.out` (web UI opens on the flame graph since Go 1.26) |
| Live service | `import _ "net/http/pprof"` on an internal port; `go tool pprof http://localhost:6060/debug/pprof/profile?seconds=30` |
| Heap / allocations | `.../debug/pprof/heap`; `-sample_index=alloc_space` for allocation volume |
| Lock and channel contention | `runtime.SetMutexProfileFraction`, `SetBlockProfileRate`, then `mutex`/`block` profiles |
| Latency and scheduler | `go test -trace trace.out` / `/debug/pprof/trace?seconds=5`, `go tool trace` |
| Goroutine leaks | `goroutineleak` profile (Go 1.27) |
| Production continuous | PGO: commit a representative `default.pgo` CPU profile in the main package to let the compiler optimize hot paths |
Green Tea GC is the default since Go 1.26: GC profiles may differ from older baselines; compare like with like.

## JVM
- async-profiler 4.6: `asprof -d 30 -f cpu.html <pid>`; `-e wall` for wall-clock (finds waiting), `-e alloc` for allocations, `-e lock` for contention. Output HTML flame graph or JFR.
- JFR (built in): `jcmd <pid> JFR.start duration=60s filename=rec.jfr settings=profile`, open in JDK Mission Control.
- GC: `-Xlog:gc*:file=gc.log` and look at pause times vs allocation rate before tuning flags.

## .NET
- `dotnet-counters monitor -p <pid>` first (CPU, GC heap, allocation rate, threadpool queue, exceptions/sec).
- `dotnet-trace collect -p <pid> --format Speedscope` (or `--duration 00:00:00:30`); open in speedscope.app on Linux.
- Memory: `dotnet-gcdump collect -p <pid>` or `dotnet-dump` + `dumpheap -stat`.

## Native and whole-system (Linux)
- USE method first: for each resource (CPU, memory, disk, network) check utilization, saturation (run queue, swap, disk queue), errors. Tools: `uptime`, `vmstat 1`, `mpstat -P ALL 1`, `iostat -xz 1`, `free -m`, `sar -n DEV 1`, `dmesg | tail`.
- `perf record -F 99 -a -g -- sleep 30` then `perf script | stackcollapse-perf.pl | flamegraph.pl > cpu.svg` (Brendan Gregg's FlameGraph scripts).
- Rust: `cargo flamegraph` if installed; build with debug symbols in release (`debug = true` in the profile).
- In VMs and containers perf hardware events are often unavailable: use `-e cpu-clock` (software event) or runtime samplers; report NOT_RUN(unavailable) rather than inventing numbers.

## Database
- Postgres: `EXPLAIN (ANALYZE, BUFFERS)`; `pg_stat_statements` ordered by `total_exec_time` to find the queries that matter in aggregate; `auto_explain` for slow queries in staging.
- ORM query logging in tests to count queries per request (assert a ceiling to stop N+1 regressions).

## Sources
- https://nodejs.org/en/learn/diagnostics/flame-graphs
- https://raw.githubusercontent.com/benfred/py-spy/master/README.md
- https://raw.githubusercontent.com/plasma-umass/scalene/HEAD/README.md
- https://go.dev/doc/go1.26 , https://go.dev/doc/go1.27
- https://docs.python.org/3.15/library/profiling.sampling.html , https://docs.python.org/3/whatsnew/3.14.html (free-threaded overhead)
- https://cdn.jsdelivr.net/gh/async-profiler/async-profiler@master/README.md
- https://learn.microsoft.com/en-us/dotnet/core/diagnostics/dotnet-trace
- https://www.brendangregg.com/usemethod.html
- https://dev.snyk.io/advisor/npm-package/clinic (clinic maintenance status)
