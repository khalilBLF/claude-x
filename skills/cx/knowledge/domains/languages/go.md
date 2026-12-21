# Go card (verified 2026-12-21)
> Read when: writing or reviewing Go code: `go.mod`, goroutines/context, HTTP services, error wrapping, Go 1.27 changes, static builds.

## Versions and toolchain
| Item | State (verified 2026-12) | Note |
|---|---|---|
| Go | 1.27 (released 2026-08-19); 1.27.5 + 1.26.12 security releases on 2026-12-08 (net/http proxy pooling leak, encoding/json and mime/multipart DoS); 1.28 RC out, not for production | two most recent majors are supported; stay on the latest patch |
| `go.mod` | `go 1.27` sets language semantics; `toolchain go1.27.5` makes the go command download that toolchain | needs network; in a sandbox set `GOTOOLCHAIN=local` and report |
| Lint | `go vet` built in; golangci-lint v2 config format (check installed version) | |

Go 1.27 changes that affect code:
- `encoding/json` now runs on `encoding/json/v2` (opt out: `GOEXPERIMENT=nojsonv2`). v1 behavior is kept, error message text may differ: do not assert on error strings. New code may use `encoding/json/v2` directly; it rejects invalid UTF-8 and duplicate keys by default.
- Methods can declare their own type parameters (not interface methods).
- New `uuid` package in the standard library; drop third-party UUID deps in new code.
- vet: `fmt.Errorf("...: %w", p)` with `p` a `*E` where `E` implements `error` is reported (breaks `errors.Is`).
- `go fix` gains modernizers (`atomictypes`, `slicesbackward`...); run `go fix ./...` only as its own change.
- `go mod tidy` consolidates requires into one direct and one indirect block for `go 1.27` modules (big but harmless diff).
- `gofmt` alignment changed: expect whitespace-only diffs once.
- `goroutineleak` pprof profile is GA (`/debug/pprof/goroutineleak`).
- `time` channels are always unbuffered (`asynctimerchan` removed).
- macOS builds need macOS 13+.

Earlier changes still missed often: per-iteration loop variables (1.22), `for i := range n` (1.22), range-over-func iterators (1.23), `go tool` directive in `go.mod` (1.24), `os.Root` for safe file access (1.24), `sync.WaitGroup.Go` and `testing/synctest` (1.25), container-aware GOMAXPROCS (1.25).

## Idioms that matter
- Accept interfaces, return structs; define the interface where it is consumed, with 1-3 methods.
- Errors: wrap once per layer with context (`fmt.Errorf("charge order %d: %w", id, err)`); sentinel errors via `errors.Is`, typed via `errors.As`; `errors.Join` for multi-errors. Do not log and return.
- `context.Context` is the first parameter of every request-scoped function; never stored in structs; always `defer cancel()`.
- Goroutines: `errgroup.Group` with `SetLimit(n)` for bounded fan-out; `wg.Go(func(){...})` for simple cases; every goroutine has an exit condition.
- Channels: the sender closes; `select` with `ctx.Done()` in every blocking loop.
- `log/slog` for structured logs; `slices`, `maps`, `cmp` packages over hand-written loops.
- Zero values useful; constructors only when invariants exist.
- Table-driven tests with `t.Run`, `t.Parallel()` where independent; `t.Context()` (1.24) for test contexts.

## HTTP service shape
```go
srv := &http.Server{
    Addr:              ":8080",
    Handler:           mux, // http.NewServeMux with "GET /orders/{id}" patterns (1.22+)
    ReadHeaderTimeout: 5 * time.Second,
    ReadTimeout:       15 * time.Second,
    WriteTimeout:      30 * time.Second,
    IdleTimeout:       60 * time.Second,
}
client := &http.Client{Timeout: 10 * time.Second} // never http.DefaultClient for outbound calls
// shutdown: signal.NotifyContext + srv.Shutdown(ctx) with a deadline
```
Limit bodies with `http.MaxBytesReader`; read path params with `r.PathValue("id")`.

## Top traps
| Symptom | Cause | Fix |
|---|---|---|
| `err != nil` is true though function returned nil | typed nil pointer stored in an `error` interface | return literal `nil`, not a nil `*MyErr` |
| `fatal error: concurrent map writes` | unsynchronized map | `sync.Mutex`/`RWMutex`, single owner goroutine, or `sync.Map` for append-mostly caches |
| Memory grows, goroutine count climbs | goroutine blocked on channel/ctx forever | `goroutineleak` profile; add `ctx.Done()` cases |
| Slice changes appear in another slice | shared backing array after `append`/reslice | `slices.Clone` or full slice expression `s[:n:n]` |
| Outbound call hangs | `http.DefaultClient` has no timeout | explicit client timeout + request ctx |
| `defer` in loop exhausts file handles | defers run at function end | move loop body into a func |
| Lost cancel warning in vet | `context.WithTimeout` without `cancel()` | `defer cancel()` |
| Tests flaky with time | real sleeps | `testing/synctest` bubbles with a fake clock |
| Build needs network in sandbox | `toolchain` line triggers download | `GOTOOLCHAIN=local`; NOT_RUN(unavailable) if the local Go is too old |
| JSON decode silently ignores fields | default v1 behavior | `dec.DisallowUnknownFields()` or v2 options |

## Commands
| Purpose | Command |
|---|---|
| Format | `gofmt -l .` (must print nothing) · `goimports -w` on changed files |
| Vet / lint | `go vet ./...` · `golangci-lint run` |
| Test | `go test -race -count=1 ./...` (race detector needs cgo; NOT_RUN(unavailable) without a C toolchain, run plain `go test`) |
| Vulns | `govulncheck ./...` |
| Tidy check | `go mod tidy -diff` (non-empty diff = FAIL) |
| Bench / profile | `go test -bench=. -benchmem` · `go tool pprof` on `-cpuprofile` |

## Packaging
- Static binary: `CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o app ./cmd/app`; ship on distroless or scratch with CA certs.
- Embed assets with `//go:embed`; version info via `debug.ReadBuildInfo()`.
- Cross-compile with `GOOS`/`GOARCH`; ESP32/embedded Go (TinyGo) belongs to `../embedded-iot/MODULE.md`.

## Sources
- https://go.dev/doc/go1.27 (release notes)
- https://go.dev/blog/go1.27 (release date 2026-08-19)
- https://openwall.com/lists/oss-security/2026/12/08/7 (Go 1.27.5 and 1.26.12 security release, 2026-12-08)
- https://go.dev/doc/effective_go (idioms; BSD-3-Clause code, CC-BY-4.0 text)
