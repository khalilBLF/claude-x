# Production defaults that cause outages, and a shutdown that drops nothing

> Read when: random 502/ECONNRESET behind a load balancer, requests hang with no error, deploys drop requests or jobs, a pod ignores SIGTERM, a body upload exhausts memory, a pool that "should be big enough" queues, or before shipping a new service. Every number below was read from the official docs or source on 2026-12-20/21 (Node 26, undici 8, Go 1.27, Fastify 5.12, uvicorn 0.58, gunicorn, Django 6.1, Kestrel/.NET 11, HikariCP, Spring Boot 4.2, Kubernetes 1.35 docs, AWS ALB, Google Cloud ALB).

Most production incidents in a new service come from a default nobody chose. Read this table before trusting any of them.

## 1. Outbound clients: what you get when you set nothing
| Client | Total deadline by default | Other defaults that bite | Set at minimum |
|---|---|---|---|
| Node `fetch` (undici 8) | none | connect 10 s; `headersTimeout` 300 s; `bodyTimeout` 300 s *between chunks* (a trickling body never times out); client keep-alive 4 s | `signal: AbortSignal.timeout(ms)` per call, or an undici `Agent` with lower header/body timeouts as the global dispatcher |
| axios | `timeout: 0` = none | `maxContentLength`/`maxBodyLength` = -1: a small gzip body can expand to gigabytes | `timeout`, both max lengths, on one shared instance |
| Python `requests` | none ("do not time out unless you set a timeout") | blocks the worker thread forever | `timeout=(connect, read)` on every call (a wrapper or adapter if you need a default) |
| `httpx` | 5 s per phase (connect, read, write, pool) | the 5 s read timeout is too short for slow report/LLM endpoints and too long for a 50 ms cache | explicit `httpx.Timeout(read, connect=...)` per client |
| `aiohttp` | 300 s total, 30 s `sock_connect` | 5 min is effectively "never" for an interactive request | `ClientTimeout(total=...)` on the session |
| Go `http.Client{}` / `http.DefaultClient` | `Timeout: 0` = none | `DefaultTransport`: dial 30 s, TLS 10 s, idle 90 s, `MaxIdleConns` 100 but **`MaxIdleConnsPerHost` 2**: at 200 concurrent calls to one API you reopen ~198 TCP+TLS connections per burst (TIME_WAIT, port exhaustion) | own `Transport` with `MaxIdleConnsPerHost` ≈ peak concurrency per host, `ResponseHeaderTimeout`, plus `Client.Timeout` and ctx deadlines |
| Go `database/sql` | n/a | `MaxOpenConns` 0 = unlimited (overruns `max_connections`), idle pool 2 (connection churn) | `SetMaxOpenConns`, `SetMaxIdleConns` ≈ open, `SetConnMaxLifetime` < server/LB idle cut |
| Java `java.net.http.HttpClient` | none: connect timeout is empty unless the builder sets it; no request timeout | `HttpClient.newHttpClient()` inherits both gaps | `.connectTimeout(...)` on the builder and `HttpRequest.newBuilder().timeout(...)` |
| .NET `HttpClient` | 100 s | `new HttpClient()` per call exhausts sockets; one static instance ignores DNS changes unless the handler recycles | `IHttpClientFactory` (typed clients) with per-client `Timeout` and a resilience handler |
| HikariCP (Spring Boot default pool) | `connectionTimeout` 30 s to *get* a connection | `maximumPoolSize` 10, `idleTimeout` 10 min, `keepaliveTime` 2 min, `maxLifetime` 30 min | lower `connectionTimeout` (2-5 s) so pool starvation fails fast; `maxLifetime` a few seconds below any DB/proxy idle cut |

Rule of thumb: an interactive request's total budget is set once at the edge; each client timeout above is a ceiling, the remaining budget is the real deadline (`resilience-and-overload.md` §1).

## 2. Inbound servers: limits you inherited
| Server | Keep-alive idle | Header / request timeouts | Body limit | Shutdown default |
|---|---|---|---|---|
| Node `http` (26 LTS) | `keepAliveTimeout` **5 s** (+ `keepAliveTimeoutBuffer` 1 s, Node ≥ 24.6 / 22.19) | `headersTimeout` min(60 s, `requestTimeout`); `requestTimeout` 300 s; header size 16 KiB; 1000 headers | none in core | `server.close()` closes idle keep-alive sockets since v19; active ones finish |
| Express 5.3 | Node's | Node's | `express.json()` 100 kb | none: wire SIGTERM yourself |
| Fastify 5.12 | **72 s** | `requestTimeout` 0 and `connectionTimeout` 0 (set one when no proxy sits in front) | `bodyLimit` 1 MiB | `return503OnClosing` true; `forceCloseConnections` `"idle"` |
| uvicorn 0.58 | `--timeout-keep-alive` **5 s** | h11 incomplete event 16 KB | none: enforce at the proxy | `--timeout-graceful-shutdown` unset = waits indefinitely; `--limit-concurrency` unset (when set, excess gets an immediate 503) |
| gunicorn | `keepalive` **2 s** | worker `timeout` 30 s (silent worker killed and restarted) | n/a | `graceful_timeout` 30 s |
| Django 6.1 | server's | server's | `DATA_UPLOAD_MAX_MEMORY_SIZE` 2.5 MB (checked on `request.body`/`POST`) | `CONN_MAX_AGE` 0 = a new DB connection per request; native pool via `OPTIONS["pool"]` with `psycopg[pool]`; under ASGI disable persistent connections and use the pool |
| Go `net/http` 1.27 | `IdleTimeout` 0 (falls back to `ReadTimeout`, else unlimited) | all timeouts 0 = none; `MaxHeaderBytes` 1 MB; `MaxHeaderValueCount` 500 (new in 1.27) | none: `http.MaxBytesReader`/`MaxBytesHandler` | `Shutdown(ctx)` does not close or wait for hijacked connections (WebSockets): use `RegisterOnShutdown` |
| Kestrel (.NET 10/11) | **130 s** | `RequestHeadersTimeout` 30 s; min body rate 240 B/s after a 5 s grace; headers 32 KB | `MaxRequestBodySize` 30,000,000 B (~28.6 MB) | `HostOptions.ShutdownTimeout` 30 s |
| Spring Boot 4.2 (Tomcat/Jetty/Netty) | container default | container default | container default | graceful shutdown **on by default**; `server.shutdown=immediate` turns it off |

## 3. The keep-alive chain (the #1 cause of "random 502s")
The proxy in front reuses idle connections. If the app closes an idle socket *before* the proxy does, the proxy sends the next request into a closing socket and returns 502 (AWS documents exactly this).

| Front | Proxy-to-app idle | App must be | Breaks with default |
|---|---|---|---|
| AWS ALB | `idle_timeout` 60 s (1-4000) | > 60 s, e.g. 65 s | Node 5 s, uvicorn 5 s, gunicorn 2 s |
| Google Cloud global external ALB | backend keep-alive **fixed 600 s** | > 600 s (Google's table uses 620 s for nginx/Apache) | all of the above, plus Fastify 72 s and Kestrel 130 s |
| nginx `upstream { keepalive N; }` | `keepalive_timeout` of the upstream block | > nginx's value | same pattern |

Fixes: Node `server.keepAliveTimeout = 65_000` (and `headersTimeout` above it); uvicorn `--timeout-keep-alive 65`; gunicorn `--keep-alive 65` (sync workers do not keep connections alive at all: use gthread/uvicorn workers behind an LB); Kestrel `Limits.KeepAliveTimeout`. Re-derive the number when the LB or CDN changes.

## 4. Graceful shutdown that drops nothing
On Kubernetes the grace period defaults to **30 s** and starts *before* the `preStop` hook. Endpoint removal runs **at the same time** as termination, so requests keep arriving for a few seconds after SIGTERM. Sequence:

| Step | What | Typical budget |
|---|---|---|
| 1 | `preStop` `sleep` action (stable since 1.34, on by default since 1.30) so LBs and kube-proxy stop routing; older clusters: `exec` sleep if the image has a shell | 5-10 s |
| 2 | SIGTERM reaches PID 1: fail readiness, stop accepting, stop claiming jobs | immediate |
| 3 | Finish in-flight requests; close idle keep-alives; tell long-lived clients to reconnect (WebSocket close 1001, SSE `retry:`) | ≥ p99 request time |
| 4 | Workers: finish the current job or release its lease; never ack unfinished work | ≤ remaining budget |
| 5 | Flush logs/traces, close pools, exit 0 | 1-2 s |

Budget check: `preStop + drain + flush < terminationGracePeriodSeconds`; raise the grace period for slow uploads or long jobs instead of hoping.

Traps that silently skip all of this:
- **Signals never arrive.** A shell-form `CMD`/`ENTRYPOINT` runs under `/bin/sh -c`, which does not pass signals: the app is not PID 1 and gets no SIGTERM, then SIGKILL at the deadline. Use exec form (`CMD ["node","server.js"]`), `exec` in wrapper scripts, or an init (`docker run --init`, tini). Process managers in front (`npm start`, `yarn`) add the same risk: start the runtime directly.
- **Liveness tied to dependencies.** A DB blip then restarts every pod at once. Liveness checks only "this process can serve"; readiness may check dependencies and saturation.
- **Shutdown handler throws or hangs.** Always arm a hard exit timer below the grace period (`setTimeout(...).unref()` in Node, `context.WithTimeout` around `Shutdown` in Go).
- **WebSockets/SSE.** Go `Shutdown` ignores hijacked conns; Node `server.close()` closes only idle HTTP sockets, so upgraded sockets stay open. Track them and close them yourself with jittered client reconnect (see `../realtime-networking/MODULE.md`).
- **Platform differences.** Render, Fly, Cloud Run, ECS each have their own stop signal and grace setting: read the platform's value and size step 3 to fit.

## 5. Symptom → first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Random 502, app logs clean | App keep-alive vs LB idle (§3) | Pods killed without preStop delay (§4) | Proxy header/body size limits |
| Request hangs for minutes, then fails | Client with no total deadline (§1) | `bodyTimeout`-style per-chunk timer only | DB `statement_timeout` missing |
| 502/503 burst on every deploy | No readiness flip / preStop sleep | Shell-form CMD: no SIGTERM | Grace period < drain time |
| High latency to one API under load, CPU low | Go `MaxIdleConnsPerHost` 2 / pool max reached | DNS or TLS per request (no reuse) | Pool acquire wait (`resilience-and-overload.md` §4) |
| OOM on upload or big JSON | No body limit (Go, uvicorn, Node core) | axios unlimited response size | Buffering whole body instead of streaming |
| "too many connections" after scaling out | Go `MaxOpenConns` 0 / Django `CONN_MAX_AGE` with ASGI | Pool per process × replicas > DB max | No pooler in front (`../databases/MODULE.md`) |

## Sources
- Node.js HTTP docs (v26, v24, v22 `doc/api/http.md`): https://nodejs.org/api/http.html
- undici Client options: https://github.com/nodejs/undici/blob/main/docs/docs/api/Client.md
- axios README (timeouts, decompression limits): https://github.com/axios/axios
- Fastify Server reference: https://github.com/fastify/fastify/blob/main/docs/Reference/Server.md
- HTTPX timeouts: https://www.python-httpx.org/advanced/timeouts/ ; aiohttp client quickstart: https://docs.aiohttp.org/en/stable/client_quickstart.html
- uvicorn settings: https://www.uvicorn.org/settings/ ; gunicorn settings: https://gunicorn.org/reference/settings/
- Django databases (CONN_MAX_AGE, pool) and settings: https://docs.djangoproject.com/en/6.1/ref/databases/
- Go source `net/http/transport.go`, `server.go`, `database/sql/sql.go`: https://github.com/golang/go/tree/master/src/net/http ; Go 1.27 notes: https://go.dev/doc/go1.27
- Kestrel limits source: https://github.com/dotnet/aspnetcore/blob/main/src/Servers/Kestrel/Core/src/KestrelServerLimits.cs
- HikariCP configuration: https://github.com/brettwooldridge/HikariCP
- Spring Boot graceful shutdown: https://docs.spring.io/spring-boot/reference/web/graceful-shutdown.html
- Kubernetes pod termination and lifecycle hooks: https://kubernetes.io/docs/concepts/workloads/pods/pod-termination/
- AWS ALB attributes (idle timeout, 502 note): https://docs.aws.amazon.com/elasticloadbalancing/latest/application/edit-load-balancer-attributes.html
- Google Cloud ALB request distribution (600 s backend keep-alive): https://docs.cloud.google.com/load-balancing/docs/https/request-distribution
- Dockerfile reference (shell form and signals): https://docs.docker.com/reference/dockerfile/
