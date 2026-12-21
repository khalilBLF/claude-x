# Performance

> Load when: "slow", "fast", latency, timeouts under load, high CPU/memory, Core Web Vitals (LCP/INP/CLS), bundle size, Lighthouse, load test, benchmark, N+1, caching, capacity; files `ultron-bundle.json`, k6/`*.k6.js`, `*bench*`, `lighthouserc*`. Skip when: the code is wrong rather than slow (`../debugging/MODULE.md`) or nobody has measured or reported a problem and the task does not ask for speed. Pairs with: domains `debugging`, `testing`, `code-review`. Verified: 2026-12-21.

## Inspect first
1. The complaint as a number: which route/job/interaction, which percentile, which device/network, measured where (field RUM, lab, a user's phone in Algeria on 4G). No number: get one before editing.
2. `node "${CLAUDE_SKILL_DIR}/kit/stack.mjs"`: framework and versions (rendering mode, ORM, cache layer).
3. Existing budgets and baselines: `ultron-bundle.json`, `.claude/ultron/config.json` `load.budgets`, `lighthouserc*`, previous `.ultron/reports/load.json`.
4. Build mode: measure only production builds (`smoke.mjs --prod`, `next build && next start`, `NODE_ENV=production`); dev servers are 2-10x slower and lie.
5. The machine: `nproc; free -m` (sandbox CPUs are shared and noisy; compare runs on the same box only).
6. Data shape: table row counts, indexes (`\d table` in psql), payload sizes, number of queries per request (ORM query log).
7. Observability already present: APM traces, slow-query log, `pg_stat_statements`, CDN cache hit ratio.

## Defaults
| Concern | Default | When to deviate |
|---|---|---|
| Frontend field metrics | `web-vitals` 6.2 (verified 2026-12), `web-vitals/attribution` for INP causes | RUM vendor already installed |
| Frontend lab | Chrome DevTools Performance panel; Lighthouse 13.9 CLI (verified 2026-12, needs Node >= 22.19); `smoke.mjs --audit` | - |
| CWV targets (p75, mobile and desktop) | LCP <= 2.5 s, INP <= 200 ms, CLS <= 0.1 (verified 2026-12 on web.dev) | stricter internal budgets for low-end Android |
| JS budget | `bundle.mjs` against `ultron-bundle.json`, max growth 10% | absolute `maxKb` for mobile-first markets |
| Node CPU profile | `node --cpu-prof` -> DevTools; `npx 0x` (0x 6.0) for a flame graph; `perf` + `--perf-basic-prof` on Linux | clinic.js: last release 2023, treat as unmaintained |
| Python | py-spy 0.4 (verified 2026-12, sampling, attach to PID); 3.15+: built-in `python -m profiling.sampling` (attach, `--flamegraph`); scalene 2.4 for CPU+memory per line; memray 1.21 for allocations | pyinstrument 5.1 for readable call trees |
| Go | `pprof` (web UI defaults to flame graph since Go 1.26); `B.Loop` benchmarks | `go tool trace` for latency/scheduling |
| JVM / .NET | async-profiler 4.6 (`asprof`), JFR / `dotnet-trace` + `dotnet-counters` | - |
| System-wide (Linux) | USE method, then `perf record -g` + flame graph | no perf counters in VM: sampling profilers per runtime |
| HTTP load | `load.mjs` for budgets; k6 2.4 (verified 2026-12) for scenarios; oha 1.17 for quick fixed-rate runs; autocannon 9.0 (Node) | Locust 2.48 for Python-scripted user flows |
| Micro-benchmarks | Vitest 5 `bench` fixture (`*.bench.ts`), pytest-benchmark 5.3, Go `testing.B` with `B.Loop`, JMH, BenchmarkDotNet | prefer end-to-end timings when the change is I/O-bound |

## Rules
1. Measure before and after, same build, same machine, same data, same load; report median and p95/p99 with run count. No baseline, no claim.
2. Profile before editing; change the top frame of the profile, not the code you suspect.
3. Percentiles over averages. A mean hides the tail users feel.
4. Lab and field are different evidence: label every number (lab Lighthouse vs RUM p75).
5. One optimization per measurement; revert any change whose gain is inside run-to-run noise.
6. Correctness is never traded silently: tests stay green, cache keys include tenant/user/locale, results are identical.
7. Every cache states key, scope, TTL, invalidation, stampede protection, and what happens when it is cold or down.
8. Every list endpoint is bounded (limit + keyset/cursor pagination); every query on a filtered/sorted column has an index proven by `EXPLAIN`.
9. Never load-test a host you do not own or without the owner's consent; production only with explicit approval and a rate cap (`load.mjs` refuses non-local hosts without `--allow-remote`).
10. Budgets are enforced in CI (`bundle.mjs`, `load.mjs` budgets), not remembered.
11. Benchmarks must defeat dead-code elimination and warm up: consume results (`B.Loop`, `bench` return values, `blackhole`), run enough iterations, report variance.
12. Remove complexity (memoization, workers, caches) that did not move the measured number.

**Expert moves.**
- Do the back-of-envelope first: Amdahl caps the gain (a 40% slice made infinitely fast saves 40%); Little's law (`concurrency = rate x latency`) sizes pools and queues before any profiler runs.
- Profile under production-like data and concurrency; a profile of an idle dev server finds dev-only costs.
- Find the critical path, not the hottest function: in request waterfalls (sequential awaits, chained fetches) parallelizing two 100 ms calls beats micro-tuning either.
- Tail first: fix what makes p99 > 10x p50 (GC pauses, lock convoys, pool exhaustion, cold starts) before shaving p50.
- Treat cache hit ratio as a number with a target; below ~0.6 the cache adds risk without much gain (`caching-playbook.md`).
- Require effect size beyond noise: report the change with run counts and spread; on shared sandboxes, changes under ~5% are not claims.
- Turn every win into a guard: a budget or regression test, or the win decays within months.

## Patterns
**Latency budget.** Decompose the target: `p95 300 ms = 20 TLS/edge + 30 auth + 150 DB + 50 render + 50 slack`. Instrument each part (server timing headers, spans) and attack the largest slice.

**N+1 removal.** Symptom: query count grows with rows. Fix by eager loading (`include`/`select_related`/`prefetch_related`/`JOIN`), batching (`WHERE id = ANY($1)`, DataLoader per request), or a denormalized read model. Prove with the query count in a test (assert <= constant).

**Query plans.** `EXPLAIN (ANALYZE, BUFFERS)` on Postgres with production-like row counts. Watch for Seq Scan on large tables, index not used because of a function or cast on the column (`lower(email)` needs an expression index), sort spilling to disk, row estimates off by 100x (run `ANALYZE`). Add indexes concurrently on live tables (`CREATE INDEX CONCURRENTLY`), checked by `dbcheck.mjs`.

**Caching ladder (cheapest first).** HTTP caching (`Cache-Control`, ETag) and CDN for public data -> framework/data cache with tags -> in-process LRU with max size and TTL -> Redis/Valkey for cross-instance. Stampede: single-flight/locking or stale-while-revalidate. Personalized data: key includes user and tenant, or do not cache.

**I/O shape.** Stream large responses and files instead of buffering; paginate with keyset (`WHERE id > $last ORDER BY id LIMIT 50`), not big OFFSET; bound concurrency (`p-limit`, semaphore, worker pool) and apply backpressure; reuse HTTP/DB connections; set timeouts on every outbound call.

**Frontend levers.**
- LCP: render the hero image in HTML, `fetchpriority="high"`, never `loading="lazy"` on it, responsive sizes, preconnect to the image CDN, avoid client-only rendering of above-the-fold content.
- INP: break long tasks (yield to the main thread between chunks), keep event handlers short and defer non-visual work, avoid layout thrashing (batch reads before writes), virtualize long lists. Diagnose with `onINP` from `web-vitals/attribution` (input delay vs processing vs presentation delay).
- CLS: width/height or `aspect-ratio` on media, reserve space for ads/embeds and late banners, `font-display` with metric-compatible fallbacks.
- JS: route-level code splitting, remove unused dependencies (check `bundle.mjs` per chunk), server components/SSR for static content, ship less polyfill (browser support policy).
- Navigation: keep pages bfcache-eligible (no `unload`, no `no-store` on HTML) and prerender likely next pages with speculation rules; restored or prerendered pages show near-zero LCP (`web-vitals.md`).
- Algeria/low-end Android context: test with CPU 4x throttling and slow 4G in DevTools; large JS hurts INP more than LCP there.

**Benchmark done right.** Warm up; isolate the unit; fixed input sizes at several scales (n=10, 1e3, 1e5) to see complexity; run >= 10 samples; compare with a statistical tool, not two single runs; pin CPU frequency where possible; never benchmark in dev mode or with a debugger attached.

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| Big win locally, none in prod | measured dev build or warm cache; prod bottleneck is network/DB | Measure prod build with cold and warm cache; use field data |
| p50 fine, p99 terrible | GC pauses, lock contention, cold starts, one slow dependency, queueing | Trace the slow requests specifically; check pool sizes and timeouts |
| Load test shows great latency, users still suffer | closed-model generator hides queueing (coordinated omission) | Open model: k6 `constant-arrival-rate`, oha `-q N --latency-correction` |
| Load numbers jump between runs | generator on the same noisy sandbox CPU as the app | Compare relative runs only; note NOT_RUN(inconclusive) if variance exceeds the change |
| Micro-benchmark shows 0 ns | compiler eliminated the work | Use results (`B.Loop` in Go keeps values alive), JMH Blackhole |
| Index exists but query still slow | function/cast on column, wrong column order in composite index, stale stats | Expression index, reorder, `ANALYZE`, check `EXPLAIN` again |
| Memoization made it slower | cache key computation or memory churn exceeds the saved work | Measure; remove |
| Cache serves another user's data | key missing user/tenant/locale or `Cache-Control: public` on personalized page | Fix the key/headers; add a cross-user test |
| Lighthouse CI broke after upgrade | Lighthouse 13 replaced 16 audits with insight audits and removed 8 | Update assertion ids (`render-blocking-insight`, `cls-culprits-insight`, ...) |
| `onFID` import fails | removed in web-vitals 5; FID replaced by INP in 2024 | Use `onINP` |
| k6 script fails after upgrade | k6 2.0 removed `externally-controlled` executor, `--no-summary`, `k6/experimental/redis` | `--summary-mode=disabled`, `k6/x/redis`, another executor |
| Memory grows until OOM | unbounded cache/listeners/queues | `../debugging/hard-bugs.md` leak procedure |

## Security
- Load generation against third-party or production hosts without consent is an attack; `load.mjs` blocks remote hosts by default.
- Algorithmic DoS: bound inputs (page size, upload size, GraphQL depth/complexity, regex on user input: avoid catastrophic backtracking), rate-limit expensive endpoints.
- Caches: tenant-safe keys; never cache responses with `Set-Cookie` or auth headers publicly; beware cache poisoning via unkeyed headers.
- Profiling endpoints (`/debug/pprof`, inspector ports, actuator) never exposed publicly.
- Timing side channels: constant-time comparison for secrets and tokens, even if slower. General controls: `../security/MODULE.md`.

## Performance
This module is the performance playbook. Order of work: define the target number -> baseline -> profile -> fix the dominant cost -> re-measure -> add a budget/regression check. Stop when the target is met; further micro-tuning is churn.

## Verify
| Claim | Command | Verdict |
|---|---|---|
| JS did not grow | `node .claude/ultron/bundle.mjs --build` (baseline `--update`, commit it) | PASS / FAIL vs `maxGrowth`/`maxKb` |
| API meets latency budget | `node .claude/ultron/load.mjs --routes /api/x --duration 30 --concurrency 20 --p95 300` | PASS / FAIL on p95/p99/errors |
| Page vitals (lab) | `smoke.mjs --prod --browser --audit` (LCP/CLS/JS); `npx lighthouse <url> --output=json` | PASS / FAIL; label as lab |
| Optimization is real | before/after table: median, p95, runs, machine; same command | PASS only if outside noise |
| Query fixed | `EXPLAIN (ANALYZE, BUFFERS)` before/after; query count assertion in a test | PASS / FAIL |
| No correctness loss | `gate.mjs`, `feat.mjs verify --passed` | PASS / FAIL |
Sandbox limits: no browser -> vitals NOT_RUN(unavailable); field data needs real users -> NOT_RUN(not_applicable) before launch; shared CPU -> mark small deltas NOT_RUN(inconclusive) rather than claiming gains.

## Review checklist
- [ ] Baseline and after numbers exist, same conditions, with percentiles and run counts
- [ ] The change targets the top of a profile, not a guess
- [ ] No N+1 introduced (loops around queries/fetches); list endpoints bounded
- [ ] New queries have supporting indexes; migrations add them concurrently
- [ ] Caches: key includes tenant/user/locale; TTL and invalidation defined; stampede handled
- [ ] Outbound calls have timeouts; concurrency is bounded
- [ ] Large payloads streamed or paginated
- [ ] Bundle budget respected; no heavy dependency for a small feature
- [ ] LCP element not lazy-loaded; images sized; no layout shift from late content
- [ ] Long main-thread work split; handlers cheap
- [ ] Benchmarks warm up and defeat dead-code elimination
- [ ] Correctness tests still pass; no semantic change hidden in the optimization

## Go deeper
- `profilers.md`: open for exact profiler commands per runtime and how to read flame graphs.
- `web-vitals.md`: open for LCP/INP/CLS diagnosis, bfcache and speculation rules, Lighthouse 13, field data collection.
- `load-and-benchmarks.md`: open to design a load test (k6/oha/autocannon/load.mjs) or a micro-benchmark.
- `capacity-and-tail-latency.md`: open for p99 under load, Little's law and pool sizing, timeouts/retries/hedging, Node threadpool and event loop, GOMAXPROCS/GOMEMLIMIT/JVM heap in containers, CPU throttling.
- `caching-playbook.md`: open before adding or debugging any cache: hit-ratio math, Cache-Control/CDN semantics, cache-aside invalidation races, key design, stampede/penetration/avalanche fixes, Redis eviction policy, symptom -> checks.
- Siblings: `../debugging/hard-bugs.md` (leaks, races), `../databases/postgres.md` (query plans, indexes), `../frontend/MODULE.md` (rendering strategy), `../testing/MODULE.md`.

## Sources
- web.dev Web Vitals (thresholds, p75): https://web.dev/articles/vitals/
- Chrome, identify INP causes: https://developer.chrome.com/docs/modern-web-guidance/guides/performance/identify-inp-causes
- Lighthouse 13 changes: https://developer.chrome.com/blog/lighthouse-13-0
- web-vitals changelog: https://raw.githubusercontent.com/GoogleChrome/web-vitals/main/CHANGELOG.md
- Node.js flame graphs guide: https://nodejs.org/en/learn/diagnostics/flame-graphs
- Brendan Gregg, USE method (cited): https://www.brendangregg.com/usemethod.html
- k6 v2.0.0 and v2.4.0 release notes: https://grafana.com/docs/k6/latest/release-notes/v2.0.0.md , https://grafana.com/docs/k6/latest/release-notes/v2.4.0.md
- oha README (latency correction): https://raw.githubusercontent.com/hatoo/oha/master/README.md
- Go 1.26 release notes (pprof flame graph default, B.Loop): https://go.dev/doc/go1.26
- async-profiler README: https://cdn.jsdelivr.net/gh/async-profiler/async-profiler@master/README.md
- Chrome prerender and speculation rules: https://developer.chrome.com/docs/web-platform/prerender-pages ; bfcache: https://web.dev/articles/bfcache
- Python 3.15 sampling profiler: https://docs.python.org/3.15/library/profiling.sampling.html
- Versions: npm registry, PyPI and crates.io APIs, queried 2026-12-21: https://registry.npmjs.org , https://pypi.org , https://crates.io
