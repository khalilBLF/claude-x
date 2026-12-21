# Error decoder: cryptic messages, what they really mean, first three checks

> Read when: an error message or exit code is the main clue and it is not self-explanatory: `ECONNRESET`, `ECONNREFUSED ::1`, `socket hang up`, `ERR_REQUIRE_ESM`, exit code 137/139/143, `heap out of memory`, `ENOSPC`, a browser "CORS error", `Event loop is closed`, `Task exception was never retrieved`, `all goroutines are asleep`, `context deadline exceeded`, `too many clients`, `could not serialize access`, TLS/certificate errors. Verified: 2026-12-19.

How to use: find the row, run the three checks in order (each one rules out the commonest cause), and only then form a hypothesis (MODULE.md rules 1-3). A row is a lead, not a diagnosis.

## Process exits and signals
Exit code above 128 = killed by signal (code − 128).
| Signal / code | Usual meaning | Check 1 | Check 2 | Check 3 |
|---|---|---|---|---|
| 137 (SIGKILL) | Killed from outside, most often the OOM killer or a container memory limit | `docker inspect <id> --format '{{.State.OOMKilled}}'` / `kubectl describe pod` (OOMKilled) / `dmesg` for "Out of memory" | Memory limit vs runtime heap setting (Node `--max-old-space-size`, JVM `-Xmx`) | A health check or supervisor that kills on timeout |
| 143 (SIGTERM) | Normal stop request (deploy, scale-down) | Did a deploy/autoscaler act at that time? | Graceful shutdown handler finishes in the grace period? | Long requests cut mid-flight (drain) |
| 139 (SIGSEGV) / 134 (SIGABRT) | Native crash: C/C++ code, native addon, bad binary for the CPU/libc | Native deps built for another platform (musl vs glibc, arm64 vs x64) | Rebuild with sanitizers (`runtime-tools.md`) | `ulimit -c unlimited` + core dump backtrace |
| Exit 1 with no output | Crash before logging was set up, or output buffered and lost | Run the entry command directly with stderr visible | Env validation at boot failing silently | `node --trace-uncaught` / `python -X faulthandler` |

## Node.js
| Message | Real meaning | First three checks |
|---|---|---|
| `JavaScript heap out of memory` | V8 old-space heap hit its limit (set explicitly in containers rather than trusting the default) | 1) Real leak or just big input? (heap over time, `hard-bugs.md`) 2) Loading a whole file/result set into memory: stream it 3) Set `--max-old-space-size` below the container limit, never above |
| `ECONNREFUSED ::1:<port>` | Client resolved `localhost` to IPv6 while the server listens on 127.0.0.1 only | 1) Server bind address (`0.0.0.0`, `::`, or 127.0.0.1) 2) Use `127.0.0.1` explicitly in the client URL 3) Node 20+ tries both families (autoSelectFamily); older Node and other tools may not |
| `ECONNRESET` / `socket hang up` | Peer closed the TCP connection mid-request | 1) Keep-alive mismatch: client reuses a socket the server/LB already closed (`../backend/resilience-and-overload.md`) 2) Server crashed or timed out (its logs at that second) 3) Proxy body/header size limit |
| `ETIMEDOUT` vs `ECONNREFUSED` | Timed out = packets dropped (firewall, wrong IP, no route); refused = host reachable, nothing listening | 1) Right host/port from inside the same network (container vs host) 2) Security group/firewall 3) Service actually started (port open) |
| `EAI_AGAIN` / `ENOTFOUND` | DNS failure: temporary / name does not exist | 1) Name typo or service name only valid inside a compose/k8s network 2) Sandbox without DNS or behind a proxy: NOT_RUN(unavailable) 3) `/etc/resolv.conf` in the container |
| `ERR_REQUIRE_ESM` | CommonJS `require()` of an ES module on a Node without require(esm) | 1) Node version: since 22.12 (and 23+) `require()` of ESM works without a flag 2) If you get `ERR_REQUIRE_ASYNC_MODULE` instead, the ESM graph has top-level `await`: use `import()` 3) Package `"type"` and `exports` conditions |
| `Cannot use import statement outside a module` | File parsed as CommonJS | 1) Nearest `package.json` `"type": "module"` 2) Extension `.mjs`/`.cjs` 3) Test runner transform config (Jest needs ESM setup) |
| `ENOSPC: System limit for number of file watchers reached` | inotify watch limit, not disk space | 1) `cat /proc/sys/fs/inotify/max_user_watches` 2) Watcher ignores `node_modules`/`.git`? 3) Raise the limit only on dev machines |
| `ENOSPC: no space left on device` | Disk or inode exhaustion | 1) `df -h` and `df -i` 2) Docker images/build cache, logs 3) Temp files not cleaned |
| `EADDRINUSE` | Port already bound | 1) `lsof -i :PORT` / `ss -ltnp` 2) Old dev server still running (restart through smoke/flow) 3) Two app instances in one container |
| `EMFILE: too many open files` | File descriptor limit | 1) Leaking sockets/files (not closed) 2) `ulimit -n` 3) Unbounded concurrency (`Promise.all` on 10k items) |
| `ERR_OSSL_EVP_UNSUPPORTED` | Old tooling (e.g. webpack 4 hashing with md4) on Node 17+ OpenSSL 3 | 1) Upgrade the tool 2) Do not use `--openssl-legacy-provider` as the fix in production 3) Check which package calls `createHash('md4')` |
| `UNABLE_TO_GET_ISSUER_CERT_LOCALLY` / `SELF_SIGNED_CERT_IN_CHAIN` | Corporate/sandbox proxy or private CA not trusted | 1) Proxy CA bundle (`NODE_EXTRA_CA_CERTS`) 2) Never `NODE_TLS_REJECT_UNAUTHORIZED=0` 3) Clock skew making certs "not yet valid" |
| `Maximum call stack size exceeded` | Unbounded recursion, often accidental | 1) Getter/setter calling itself, `toJSON` cycles 2) Effect/state update loop 3) Deep recursive algorithm on big input: iterate |

## Browser
| Message | Real meaning | First three checks |
|---|---|---|
| "CORS error" / `No 'Access-Control-Allow-Origin'` | Often the server failed (500, 401, 404, crash) and the error response lacks CORS headers | 1) Network tab: actual status of the request and of the preflight `OPTIONS` 2) Server log for that request 3) Only then the CORS config (origin allowlist, credentials) |
| `Failed to fetch` / `NetworkError` with no status | Request never completed: DNS, TLS, mixed content, blocked by extension/CSP, server reset | 1) Console for mixed-content/CSP messages 2) Same URL with curl 3) Ad blocker or privacy extension |
| Hydration mismatch | See `../frontend/react-next.md` | |

## Python
| Message | Real meaning | First three checks |
|---|---|---|
| `RuntimeError: Event loop is closed` | Async resource (client, connection) closed or used after its loop ended | 1) Client created at import time or shared across `asyncio.run` calls 2) Missing `await client.aclose()` / lifespan cleanup 3) Test framework creating a new loop per test while a fixture keeps the old client |
| `Task exception was never retrieved` | A background task raised and nobody awaited it | 1) `create_task` without keeping a reference (the loop only holds weak references; tasks can be garbage-collected mid-run) 2) Use `asyncio.TaskGroup` 3) Add a done-callback that logs exceptions |
| `RuntimeError: This event loop is already running` | Sync wrapper calling `asyncio.run` inside an async context (notebooks, frameworks) | 1) Make the caller async and `await` 2) Do not nest `asyncio.run` 3) Check the framework's own loop |
| `RecursionError` in ORM/serializer | Cyclic relationships serialized eagerly | 1) Response schema with explicit fields 2) Lazy relationships 3) Depth limits |

## Go
| Message | Real meaning | First three checks |
|---|---|---|
| `fatal error: all goroutines are asleep - deadlock!` | Every goroutine is blocked (unbuffered channel with no receiver, `WaitGroup` never done) | 1) Channel send without a receiver 2) `wg.Add` count vs `Done` calls 3) Mutex locked twice in the same goroutine |
| `context deadline exceeded` vs `context canceled` | Deadline hit vs caller cancelled (client disconnect, parent shutdown) | 1) Which context: request, DB, or a shorter child timeout 2) Upstream latency at that time 3) Canceled: was the client gone (normal) or did code cancel too early (`defer cancel()` in the wrong scope)? |
| `concurrent map writes` | Data race on a map (fatal, not recoverable) | 1) `go test -race` 2) Shared map across goroutines without a lock 3) Use `sync.Mutex` or `sync.Map` for the right access pattern |

## Databases (Postgres wording)
| Message | Real meaning | First three checks |
|---|---|---|
| `sorry, too many clients already` / reserved connection slots | Connection limit reached | 1) Pool size × instances vs `max_connections` 2) Leaked connections (not released on error paths) 3) Serverless without a pooler (`../databases/MODULE.md`) |
| `could not serialize access due to concurrent update` (40001) / `deadlock detected` (40P01) | Expected under concurrency at REPEATABLE READ/SERIALIZABLE or with inconsistent lock order | 1) Does the code retry the whole transaction? 2) Lock order consistent (sort ids)? 3) Transaction longer than needed |
| `canceling statement due to statement timeout` | `statement_timeout` hit | 1) `EXPLAIN (ANALYZE, BUFFERS)` the query 2) Lock wait rather than work (`pg_stat_activity.wait_event`) 3) Timeout set lower for this role/session than expected |
| `prepared statement "s1" already exists` | Transaction pooler with prepared statements | See `../databases/MODULE.md` failure catalog |
| Text shows `Ø§Ù„...` | UTF-8 bytes decoded as Latin-1 | See `hard-bugs.md` (encoding) |

## Sources
- Node.js 22.12.0 release (require(esm) unflagged, ERR_REQUIRE_ASYNC_MODULE): https://nodejs.org/en/blog/release/v22.12.0
- Node.js net docs (autoSelectFamily default true since 20.0.0): https://nodejs.org/api/net.html
- Python asyncio tasks (keep references, TaskGroup): https://docs.python.org/3/library/asyncio-task.html
