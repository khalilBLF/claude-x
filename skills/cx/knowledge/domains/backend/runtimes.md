# Backend runtimes: setup defaults and upgrade traps

> Read when: wiring or upgrading a specific server runtime. Versions re-read 2026-12-21 from npm, PyPI, nodejs.org, spring.io and release notes; confirm the installed version first (`kit/stack.mjs`). Default timeouts, body limits and shutdown values per runtime: `production-defaults-and-shutdown.md`.

## Node.js (26 LTS "Lithium" 26.15; 24 and 22 in maintenance; 20 is EOL)
- Release model change: Node 26 is the last two-majors-a-year line. From 27 (April 2027) there is one major per year, every major becomes LTS (~30 months), and an Alpha channel (Oct-Mar) replaces odd releases. Do not plan on a "27 is short-lived" assumption.
- Node 26 breaking: `res.writeHeader()` removed (use `writeHead`), legacy `_stream_*` modules removed, `--experimental-transform-types` removed, native addons need a rebuild (ABI 147). New: `Temporal` on by default, bundled undici 8.
- One process per core behind the platform's load balancer, or a small cluster; keep handlers async and CPU work in `worker_threads`.
- Global `fetch` has no total timeout (undici: connect 10 s, headers 300 s, body 300 s between chunks): always `AbortSignal.timeout(ms)`; combine with a caller signal via `AbortSignal.any([a, b])`.
- Unhandled rejections crash the process (default since Node 15): that is correct; log and let the supervisor restart, do not swallow.
- Env: `node --env-file=.env` exists for local dev; production gets env from the platform. Validate with a schema at boot.

### Express 5.3
- Path syntax (path-to-regexp v8): `/*splat`, `/{*splat}` (includes `/`), optional `{.:ext}`, no regex characters in strings; `()[]?+!` reserved.
- Async errors propagate to error middleware automatically; remove `express-async-errors`-style wrappers.
- `req.body` is `undefined` without `express.json()`; `req.query` is read-only and uses the simple parser; `express.urlencoded()` defaults `extended: false`.
- Removed: `app.del`, `req.param()`, `res.sendfile`, `res.send(status)`, `res.json(obj, status)`, `res.redirect('back')`. `dotfiles` default `ignore` now hides `.well-known` (serve it explicitly).
- Codemods: `npx codemod@latest @expressjs/v5-migration-recipe`, then run tests.
- Security middleware to add explicitly: body size limit, helmet-class headers, rate limiter, CORS allowlist.

### Fastify 5.12
- Defaults differ from bare Node: `keepAliveTimeout` 72 s, `bodyLimit` 1 MiB, `requestTimeout` 0 (set it when no proxy is in front), `return503OnClosing` true.
- Define JSON schemas for `body`, `querystring`, `params`, and `response` per route: validation and fast serialization in one place; a response schema also stops accidental field leaks (only listed properties serialize).
- Use plugins with encapsulation; register DB/clients as decorators; `onClose` hooks for shutdown.
- Type providers (TypeBox/Zod-based) keep schema and types aligned; check the provider's support for the installed Fastify major.

### Hono 5.0
- ESM only, Node 22.12+; Node needs the `@hono/node-server` adapter; other runtime adapters moved to `@hono/*` packages; `hono/cloudflare-pages` removed.
- `c.req.json()` is `unknown`: validate (validator middleware with a schema) before use.
- `c.json()` throws on non-serializable values; non-`Error` throws now reach `onError`.
- Signed cookies now sign the cookie name: v4 cookies fail after upgrade.
- Wildcards: mid-segment `*` is literal; no optional param right after a wildcard.

## Python
### FastAPI 0.168 / Pydantic 2.14 / uvicorn 0.58 (Python 3.11+ per PyPI metadata)
- `async def` endpoints must only await async I/O. A sync DB driver, `requests`, or `time.sleep` inside `async def` blocks the loop for every request; use `def` (runs in threadpool) or async libraries (`httpx.AsyncClient`, asyncpg/psycopg 3 async, SQLAlchemy async).
- Dependencies (`Depends`) for auth, DB session per request (`yield` + close), and tenant scoping. Lifespan context (`lifespan=`) to create/close pools, not module import side effects.
- Pydantic models with `model_config = ConfigDict(extra="forbid")` on write DTOs to block mass assignment; separate read/write models.
- Production: multiple uvicorn workers (or granian 2.8) behind a proxy. uvicorn defaults to `--timeout-keep-alive 5` (below every cloud LB idle timeout: raise it), no graceful-shutdown limit and no concurrency limit; `--forwarded-allow-ips` lists only your proxies (never `*` on a host reachable directly).
- Details for setup and tests: `../../stacks/python.md`.

### Django 6.1 (Python 3.12+)
- Connections: `CONN_MAX_AGE` defaults to 0 (a new DB connection per request). Prefer the native pool (`OPTIONS: {"pool": True}`, needs `psycopg[pool]`); under ASGI the docs say to disable persistent connections and use the pool.
- 6.0 changes: `DEFAULT_AUTO_FIELD` = `BigAutoField` (set it explicitly in old projects to avoid surprise migrations); built-in CSP (`SECURE_CSP`, `ContentSecurityPolicyMiddleware`, nonce via `csp()` context processor); template partials; Tasks framework (`@task`, `.enqueue()`) whose built-in backends are for dev/test and which ships no worker: pair with a real backend/worker or keep Celery 5.7.
- ORM: `select_related` (FK/one-to-one, JOIN) and `prefetch_related` (many) to kill N+1; `only()`/`values()` for narrow reads; `F()` and `update()` for race-free counters; `select_for_update()` inside `transaction.atomic()`.
- Async views exist, but the ORM is mostly sync-backed; do not mix blocking calls in async views without `sync_to_async`.
- Security settings: `SECURE_PROXY_SSL_HEADER` only behind a trusted proxy, `CSRF_TRUSTED_ORIGINS` explicit, `DEBUG=False`, `ALLOWED_HOSTS` set.

### SQLAlchemy 2.1 / Alembic 1.20
- `pip install "sqlalchemy[asyncio]"` for async (greenlet is no longer a default dependency); default PostgreSQL driver is psycopg 3.
- Autoflush is unconditional, including before `text()` statements: pending objects hit the DB earlier than in 2.0.
- 2.0 style only: `select()`, `session.execute()`, `Mapped[...]`/`mapped_column`; one `AsyncSession` per request, never shared across tasks.

## Go 1.27
- `net/http` ServeMux supports method and wildcard patterns (`mux.HandleFunc("GET /orders/{id}", h)`, `r.PathValue("id")`); a router library is optional.
- Server timeouts must be set: `ReadHeaderTimeout`, `ReadTimeout`, `WriteTimeout`, `IdleTimeout` on `http.Server` (zero means none). New in 1.27: `Server.MaxHeaderValueCount`.
- `encoding/json` now runs on json v2: stricter (invalid UTF-8, duplicate object names rejected), faster unmarshal, different error text; `GOEXPERIMENT=nojsonv2` as a temporary escape. Tests asserting error strings will break.
- Generic methods are allowed (not in interfaces).
- 1.26: `errors.AsType[T]`, Green Tea GC default, `ReverseProxy.Director` deprecated in favor of `Rewrite`; `net/url.Parse` rejects extra colons in host.
- Leak hunting: `/debug/pprof/goroutineleak` profile (GA in 1.27). Never expose pprof publicly.
- 1.27 net/http: HTTP/1 `Response.Body.Close` now drains unread content (up to a limit) for connection reuse; the HTTP/2 server honours RFC 9218 priorities (`Server.DisableClientPriority` restores round-robin); `httptest.NewTestServer` runs on an in-memory network for `testing/synctest`.
- Bodies: net/http caps headers (`MaxHeaderBytes` 1 MB) but never bodies: wrap with `http.MaxBytesReader` or `http.MaxBytesHandler`.
- Context: pass `ctx` first, respect cancellation in DB/HTTP calls; `signal.NotifyContext` for shutdown then `srv.Shutdown(ctx)` (it does not wait for hijacked/WebSocket conns).

## Java / Spring Boot 4.2
- Boot 4.2.0 is GA (needs Java 17+, tested up to Java 27; Spring Framework 7.1; Tomcat 11.0 / Jetty 12.1, Servlet 6.1). 4.1 (June 2026) added Spring gRPC support, SSRF mitigation for HTTP clients via `InetAddressFilter`, updated OpenTelemetry.
- Graceful shutdown is on by default for Tomcat, Jetty and Reactor Netty (`server.shutdown=immediate` disables it); size `spring.lifecycle.timeout-per-shutdown-phase` below the platform grace period.
- `java.net.http.HttpClient` has no connect or request timeout unless you set them (`connectTimeout`, `HttpRequest...timeout`). HikariCP default `connectionTimeout` 30 s: lower it so starvation fails fast.
- Virtual threads (`spring.threads.virtual.enabled=true`) suit blocking I/O services; still bound DB pool size (HikariCP) because virtual threads do not create DB connections.
- `@Transactional` only works through the proxy (not on self-invocation or private methods); keep remote calls out of transactional methods.
- Validation with `@Valid` + Jakarta Validation on DTOs; problem details via `ProblemDetail` responses.

## .NET 10 LTS / .NET 11 STS
- Minimal APIs with typed results; `IHttpClientFactory` (never `new HttpClient()` per request); `IHostedService`/`BackgroundService` for workers; `CancellationToken` through every async call.
- .NET 11 (2026-11-10, STS, 2 years): async validation in Minimal APIs, OpenAPI 3.2 as the default generated document, EF Core 11. Stay on .NET 10 LTS unless you need these.
- Problem details: `AddProblemDetails()` + exception handler middleware.
- Kestrel defaults: keep-alive 130 s, request headers 30 s, `MaxRequestBodySize` 30,000,000 B; host `ShutdownTimeout` 30 s; `HttpClient.Timeout` 100 s. C# 15 is the default language version on .NET 11.

## Sources
- Express 5 migration: https://expressjs.com/en/guide/migrating-5
- Hono v5.0.0 release: https://newreleases.io/project/github/honojs/hono/release/v5.0.0
- Django 6.0 notes: https://docs.djangoproject.com/en/dev/releases/6.0/
- SQLAlchemy 2.1 migration: https://docs.sqlalchemy.org/en/21/changelog/migration_21.html
- Go 1.27 notes: https://go.dev/doc/go1.27 ; Go 1.26 notes: https://go.dev/doc/go1.26
- Spring Boot 4.1.0: https://spring.io/blog/2026/06/10/spring-boot-4/ ; 4.2 system requirements: https://docs.spring.io/spring-boot/4.2/system-requirements.html
- Node.js 26.0.0 release and the new release schedule: https://nodejs.org/en/blog/release/v26.0.0 , https://nodejs.org/en/blog/announcements/evolving-the-nodejs-release-schedule
- Announcing .NET 11: https://devblogs.microsoft.com/dotnet/?p=61205
- PyPI JSON API (versions, requires_python): https://pypi.org/
