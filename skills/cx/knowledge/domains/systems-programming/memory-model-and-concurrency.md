# Memory model and shared-state concurrency (C, C++, Rust, Go)

> Read when: threads or goroutines share data; choosing atomics, memory orderings, locks or channels; lock-free code; one-time init; reference counting; deadlocks, lost wakeups, goroutine leaks, rare corruption under load; reviewing `unsafe impl Send/Sync`, `std::atomic`, `sync/atomic`.

A data race is UB in C and C++ (anything can happen, including "works on x86, fails on ARM"). Safe Rust rejects it at
compile time; `unsafe` Rust re-opens it. In Go a race on a multi-word value (interface, slice, string, map) can corrupt
memory, not just give a stale value. "It passed 10,000 runs" proves nothing: x86 is strongly ordered, ARM/RISC-V are not.

## Choose the mechanism
| Situation | Use | Avoid |
|---|---|---|
| Shared struct with invariants across fields | mutex around the whole invariant | one atomic per field (no transaction) |
| Counter / statistic read approximately | atomic add, relaxed ordering | mutex per increment on a hot path |
| Publish data once built ("ready" flag + payload) | release store of flag/pointer, acquire load | relaxed flag, or `volatile` |
| Lazy global init | C++ function-local `static` (thread-safe since C++11), `std::call_once`; Rust `OnceLock`/`LazyLock`; Go `sync.Once`, `sync.OnceValue` | hand-written double-checked locking |
| Hand work between threads | bounded channel/queue (Rust `std::sync::mpsc::sync_channel`, crossbeam; Go buffered chan; C++ mutex+condvar queue) | shared vector + polling |
| Wait for N tasks | C++20 `std::latch`, Go `sync.WaitGroup`/`errgroup`, Rust `std::thread::scope` | sleep loops |
| Read-mostly config swapped rarely | atomic pointer to immutable snapshot (`std::atomic<std::shared_ptr<T>>` C++20, Rust `arc-swap`, Go `atomic.Pointer[T]`) | RW lock taken on every read of a hot path |

Default to locks. Lock-free code needs a written reason (measured contention), a model-checking test (loom, TSan
stress, Relacy) and a reviewer who has written lock-free code before.

## Orderings that matter (C++ `std::memory_order`, Rust `Ordering`, C11 `memory_order`)
| Ordering | Guarantees | Use for |
|---|---|---|
| Relaxed | atomicity only; no ordering of other memory | counters, stats, stop flags whose readers do nothing else with shared data |
| Release (store) / Acquire (load) | writes before the release are visible after an acquire that reads it | publishing a buffer, a "done" flag, lock implementations |
| AcqRel | both, on read-modify-write | CAS loops that both consume and publish |
| SeqCst | one total order of all SeqCst ops | when two threads each write one flag and read the other's (Dekker/Peterson shapes); the safe default when unsure |
- Go's `sync/atomic` operations are sequentially consistent; there is no weaker ordering to choose.
- `memory_order_consume` is effectively promoted to acquire by compilers: do not design around it.
- A fence is not a substitute for an atomic: a plain variable written by one thread and read by another is still a race.
- Reference counting (the `Arc`/`shared_ptr` shape): increment Relaxed; decrement Release, and the thread that hits zero does an Acquire fence before destroying. Getting this wrong frees memory another thread still writes.

## Traps that pass tests
- `volatile` is not a threading tool in C/C++ (no atomicity, no ordering). Use `std::atomic`/`_Atomic`. (Rust `read_volatile` is for MMIO only.)
- Double-checked locking with a plain pointer: another thread can see the pointer before the object's fields. Use `std::call_once`/`OnceLock`/`sync.Once`.
- Check-then-act on atomics (`if (n.load() > 0) n.fetch_sub(1)`) is two operations: use a CAS loop or a lock.
- `std::atomic<BigStruct>` may silently use a hidden lock: assert `std::atomic<T>::is_always_lock_free` where it matters (signal handlers, real-time paths).
- ABA in CAS-based stacks/queues: pointer reused after free looks unchanged. Needs tagged pointers, hazard pointers (C++26 `<hazard_pointer>`), epochs (crossbeam-epoch) or RCU.
- Condition variables: always wait in a loop on a predicate (spurious wakeups), and change the predicate while holding the same mutex the waiter uses, or the notify can be lost. C++20 `std::condition_variable_any::wait(lock, stop_token, pred)` adds cancellation.
- Lock ordering: two locks taken in different orders deadlock eventually. Fix one global order, or take both with `std::scoped_lock(a, b)` (deadlock-avoiding). Never call user callbacks, logging that can block, or I/O while holding a lock.
- False sharing: per-thread counters packed in one cache line serialize cores. Pad to `std::hardware_destructive_interference_size` (C++17) or Rust `crossbeam_utils::CachePadded`; measure with `perf c2c`.
- Spin loops without backoff burn a core and starve the lock holder on oversubscribed machines (containers): spin briefly, then park (`std::atomic::wait` C++20, futex, OS mutex).
- Signal handlers may only touch lock-free atomics and async-signal-safe functions; no `malloc`, `printf`, locks.
- Thread exit: a detached C++ thread still running when `main` returns touches destroyed statics. Prefer `std::jthread` (joins in its destructor, carries a `stop_token`).

## Rust specifics
- `Send`/`Sync` are the contract. An `unsafe impl Send/Sync for T` needs a `// SAFETY:` argument naming every interior pointer and who can mutate through it; review it like FFI.
- `Rc`, `RefCell`, `Cell`, raw pointers are `!Sync`: the compiler error is the design hint (use `Arc`, `Mutex`, atomics).
- `std::sync::Mutex` poisons when a holder panics; decide per lock whether to propagate (`lock().unwrap()`) or recover (`into_inner` on `PoisonError`) instead of unwrapping by habit.
- Borrow across threads without `Arc`: `std::thread::scope(|s| { s.spawn(|| ...); })`.
- Async: `std::sync::Mutex` is fine in async code if never held across `.await`; use `tokio::sync::Mutex` only when it must be. Blocking calls go to `spawn_blocking`. In `tokio::select!`, a losing branch's future is dropped: use only cancel-safe operations there (tokio documents per method) or keep the future outside the loop and poll it by `&mut`.
- Test lock-free and custom sync code with `loom` (exhaustive interleavings) and unsafe code with Miri, which also detects data races.

## Go specifics
- Every goroutine has an exit path: senders and receivers `select` on `ctx.Done()`; an unbuffered send nobody receives after cancellation leaks the goroutine forever (watch `runtime.NumGoroutine()` / pprof goroutine profile in tests).
- `errgroup.WithContext` + `g.SetLimit(n)` for bounded fan-out with first-error cancel. Go 1.25: `wg.Go(func(){...})` replaces the `Add(1)`/`go`/`defer Done()` dance, and the vet `waitgroup` analyzer flags `Add` called inside the new goroutine.
- Only the sender closes a channel, once; closing twice or sending on a closed channel panics. A nil channel blocks forever (useful to disable a `select` case).
- Locks and WaitGroups must not be copied (`go vet` copylocks): pass pointers; embed by value only in structs passed by pointer.
- Concurrent map writes are a fatal error, not a panic you can recover: mutex, `sync.Map` (read-mostly, disjoint keys), or a single owner goroutine.
- Typed atomics (`atomic.Int64`, `atomic.Pointer[T]`, Go 1.19+) avoid misaligned 64-bit access on 32-bit platforms that the function API allows.
- Go 1.22+: loop variables are per-iteration, so the `v := v` copy before `go func()` is no longer needed in modules declaring `go 1.22`+; older `go` lines keep the old semantics.
- Go 1.25: `GOMAXPROCS` defaults to the cgroup CPU limit on Linux, so container CPU limits now shape parallelism.
- Deterministic concurrency tests: `testing/synctest` (GA in Go 1.25): `synctest.Test` runs the test in a bubble with virtual time; `synctest.Wait` blocks until every goroutine in it is blocked.

## Verify
| Check | Command |
|---|---|
| C/C++ races | TSan build (`-fsanitize=thread -g -O1`), run the stress tests; `TSAN_OPTIONS=halt_on_error=1` |
| Go races | `go test -race ./...` (also run the service under load with `-race` in staging; costs several x CPU and memory) |
| Rust unsafe/atomics | `cargo +nightly miri test`; loom tests behind `#[cfg(loom)]`: `RUSTFLAGS="--cfg loom" cargo test --release` |
| Deadlock | `gdb -p <pid> -ex "thread apply all bt"`; Go `SIGQUIT` dump or `/debug/pprof/goroutine?debug=2`; `rr record` to replay a rare interleaving |
| False sharing / contention | `perf c2c record/report`, `perf lock`, Go mutex/block profiles (`runtime.SetMutexProfileFraction`) |
TSan cannot see races in uninstrumented code or across processes; a clean run covers only the interleavings exercised.

## Symptom -> first three checks
| Symptom | Check first |
|---|---|
| Wrong value only on ARM / only in release | plain shared variable or Relaxed where Release/Acquire is needed; `volatile` used as sync |
| Rare crash in destructor / use-after-free | refcount ordering; thread outliving its owner (detached thread, missing join); callback after unsubscribe |
| Hang under load, CPU idle | lock-order inversion; lost wakeup (predicate changed outside mutex); unbuffered channel with no receiver |
| Hang, one core at 100% | spin loop without park; livelock in CAS retry; busy `select` with `default` |
| Throughput drops as threads increase | false sharing; one global lock; atomic counter contended on every op (shard it) |
| Goroutine count grows over hours | send/receive without `ctx.Done()` case; a per-request worker with no exit path; forgotten `resp.Body.Close()` |
| Rust `async` service stalls | blocking call on runtime threads; `std::sync::MutexGuard` held across `.await`; non-cancel-safe future in `select!` loop |

## Sources
- Go 1.25 release notes (WaitGroup.Go, waitgroup vet analyzer, synctest GA, container-aware GOMAXPROCS): https://tip.golang.org/doc/go1.25
- The Rustonomicon, atomics chapter: https://doc.rust-lang.org/nomicon/
- Clang sanitizer docs (AddressSanitizer; ThreadSanitizer is a sibling page): https://clang.llvm.org/docs/AddressSanitizer.html
- cppreference compiler support (C++20/26 library features): https://en.cppreference.com/w/cpp/compiler_support
