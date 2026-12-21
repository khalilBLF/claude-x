# Load tests and benchmarks (deep file)

Open to design a load test, compare two implementations, set a latency budget, or check behavior under saturation.

## Safety first
- Only systems you own or have written consent to test. ULTRON `load.mjs` refuses non-loopback hosts without `--allow-remote`; keep that default.
- Never against production without the user's explicit yes, a rate cap, a time window and a stop condition. Use test accounts; never trigger real payments, emails or SMS (stub them).
- A load test from a cloud sandbox measures the sandbox too: results compare runs, they are not capacity planning.

## Pick the tool
| Need | Tool | Shape |
|---|---|---|
| Quick budget check in ULTRON | `load.mjs --routes /api/x --duration 30 --concurrency 20 --p95 300 --p99 800 --errors 1` | closed model, local, PASS/FAIL, report `.ultron/reports/load.json` |
| Fixed request rate, one endpoint | oha 1.17 (verified 2026-12): `oha -z 60s -q 200 --latency-correction --no-tui --output-format json http://localhost:3000/api/x` | open model when `-q` is set |
| Node-native quick run | autocannon 9.0: `npx autocannon -c 50 -d 30 http://localhost:3000/api/x` | closed model |
| Scenarios, thresholds, CI | k6 2.4 (verified 2026-12) | open or closed model, JS scripts, thresholds fail the run |
| Python user journeys | Locust 2.48 | closed model, Python tasks |

Closed model (fixed number of virtual users that wait for responses) under-reports latency when the server slows down, because users stop sending: coordinated omission. To see what real arrival traffic does, use an open model (k6 `constant-arrival-rate`/`ramping-arrival-rate`, oha `-q` with `--latency-correction`).

## k6 shape (v2)
```js
import http from 'k6/http';
import { check } from 'k6';
export const options = {
  scenarios: { api: { executor: 'constant-arrival-rate', rate: 50, timeUnit: '1s',
    duration: '2m', preAllocatedVUs: 50, maxVUs: 200 } },
  thresholds: { http_req_failed: ['rate<0.01'], http_req_duration: ['p(95)<300', 'p(99)<800'] },
};
export default function () {
  const r = http.get(`${__ENV.BASE_URL}/api/products?limit=20`);
  check(r, { 'status 200': (x) => x.status === 200 });
}
```
Run: `k6 run -e BASE_URL=http://localhost:3000 load.k6.js` (threshold failure = non-zero exit = FAIL). k6 2.0 removed `--no-summary` (use `--summary-mode=disabled`), the `externally-controlled` executor, `k6/experimental/redis` (now `k6/x/redis`), and the `browser_web_vital_fid` metric (use `browser_web_vital_inp`). k6 2.4 deprecates InfluxDB and Prometheus remote-write outputs (removal planned in v3) and changes `browser_data_received` to encoded transfer size.

## Test design
- Workload model: request mix that matches reality (e.g. 70% product reads, 20% search, 10% checkout), realistic payload sizes and data volume (10k products, not 10), think time for user flows.
- Phases: warm-up (excluded), ramp, steady state long enough to see GC and pool behavior (5-10 min for leaks), then a stress step beyond the target to find the knee, then recovery.
- Watch while it runs: error rate, p95/p99, throughput, CPU, memory (growth = leak), DB connections in use vs pool size, queue depth, event loop lag.
- Saturation answers: where does latency bend (the knee)? What fails first (DB pool, CPU, memory, external API rate limit)? Does it recover after load drops?
- Report: tool and version, machine, workload, duration, results table (RPS, p50/p95/p99, error %), the bottleneck observed, and what was not tested.

## Micro-benchmarks done right
| Language | Tool | Notes |
|---|---|---|
| Go | `func BenchmarkX(b *testing.B) { for b.Loop() { ... } }`, `go test -bench=X -benchmem -count=10` then compare with `benchstat` if installed | `B.Loop` keeps values alive and, since Go 1.26, does not block inlining |
| JS/TS | Vitest 5: `bench` is a test-context fixture in `*.bench.ts` files: `test('parse', async ({ bench }) => { await bench('parse', fn).run() })`, `bench.compare(a, b)` for a table; `vitest bench` runs only those files (Vitest 4's top-level `import { bench }` no longer exists). Else mitata/tinybench 6 if present | return or accumulate results so the JIT cannot drop work |
| Python | pytest-benchmark 5.3: `benchmark(fn, arg)`; `--benchmark-compare` against a saved run | disable frequency scaling noise where possible |
| JVM | JMH with `Blackhole` | never hand-rolled `System.nanoTime` loops |
| .NET | BenchmarkDotNet | runs in Release only |
Rules: warm up; several input sizes to expose complexity (O(n) vs O(n^2) shows only at scale); at least 10 samples; report mean with variance or median with spread; a difference inside the noise is "no change". Benchmark the realistic path (with serialization and I/O) when the change is I/O-bound; a 10x faster loop inside a 200 ms DB call is irrelevant.

## Regression guards
- Bundle: `bundle.mjs --update` once, commit `ultron-bundle.json`; CI fails on growth over budget.
- Latency: `load.mjs` budgets in `.claude/ultron/config.json` `load.budgets` for critical routes.
- Queries: a test that counts queries per request and asserts a ceiling.
- Benchmarks in CI are noisy on shared runners: alert on large regressions (> 20-30%) only, or run on dedicated hardware.

## Sources
- https://grafana.com/docs/k6/latest/release-notes/v2.0.0.md
- https://grafana.com/docs/k6/latest/release-notes/v2.4.0.md
- https://raw.githubusercontent.com/hatoo/oha/master/README.md
- https://go.dev/doc/go1.26
- https://www.npmjs.com/package/autocannon (version 9.0.0 via registry, 2026-11-06)
- https://pypi.org/project/locust/ and https://pypi.org/project/pytest-benchmark/ (versions via PyPI JSON, 2026-12-18)
