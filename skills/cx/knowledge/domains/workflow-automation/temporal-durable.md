# Temporal and durable execution

> Read when: a workflow must survive crashes and deploys for minutes to months (orders, payouts, onboarding, provisioning, human approvals), you write Temporal workflows/activities (TS, Python, Go, Java), change running workflow code, or choose between Temporal, a durable-function runtime and a hand-rolled queue + state table. Verified: 2026-12-21 (Temporal docs: limits, retry policies; blog: Worker Versioning GA 2026-03-30; SDKs: `@temporalio/client` 1.28.0, `temporalio` 1.38.0, Go `go.temporal.io/sdk` v1.53.0).

## 1. When durable execution is worth it
| Situation | Pick |
|---|---|
| One HTTP call + DB write, seconds | plain service code + idempotency key |
| Multi-step, minutes, a queue already exists | queue + state table (`status`, `attempts`, `next_run_at`) |
| Multi-step with compensation, timers of days, human approval, money | Temporal (or another durable-execution runtime your platform offers) |
| Visual business glue with low stakes | n8n/Make (see MODULE) |
Cost of Temporal: a cluster (or Temporal Cloud), worker fleet, determinism discipline, versioning on every deploy. Do not adopt it for three-step glue.

## 2. Mental model in five lines
- Workflow code is replayed from its event history on any worker at any time, so it must produce the same commands given the same history.
- Activities are where side effects happen; they run at least once, so they must be idempotent.
- Timers, signals, updates, queries and child workflows are history events, durable across crashes.
- A workflow "sleeping 30 days" costs nothing while sleeping.
- History is bounded: hard limit 51,200 events or 50 MB, warnings from 10,240 events or 10 MB; long-lived loops use Continue-As-New well before the warning.

Other per-execution limits (Temporal Cloud limits page, 2026-12-21): 2 MB payload per request, 4 MB per history transaction and per gRPC message; at 2,000 pending activities, signals, child workflows or cancellation requests further commands of that type fail (stay under ~500); 10,000 signals per execution (sustain at most ~5/s); updates 10 in flight and 2,000 total. Workflows have no default retry policy; activities do.

## 3. Determinism rules per SDK
| Forbidden in workflow code | TypeScript | Python | Go |
|---|---|---|---|
| Wall clock | sandbox makes `Date` deterministic; still prefer workflow time | `workflow.now()` | `workflow.Now(ctx)` (never `time.Now()`) |
| Sleep | `sleep()` from `@temporalio/workflow` | `asyncio.sleep` / `workflow.sleep` (never `time.sleep`) | `workflow.Sleep(ctx, d)` |
| Random / UUID | sandbox seeds `Math.random`; `uuid4()` from the workflow package | `workflow.random()`, `workflow.uuid4()` | `workflow.SideEffect` or pass in as input |
| Concurrency | promises are fine; no worker threads | asyncio tasks fine; no threads | `workflow.Go`, `workflow.Channel`, `workflow.Selector`; never `go`, `chan`, `select` |
| Network, files, DB | activities only | activities only | activities only |
| Map iteration order | n/a | dict order is stable | Go `map` range is random: sort keys first |
Go has no sandbox: every rule there is on you. Python's sandbox catches many violations at runtime, not at review time. Run the replay test (section 8) in CI for all three.

## 4. Changing code that running workflows replay
Worker Versioning reached GA on 2026-03-30. Pick per workflow type:

| Workflow lifetime | Strategy |
|---|---|
| Finishes before the next deploy | PINNED; no patching |
| Spans deploys, no Continue-As-New | AUTO_UPGRADE + patching |
| Long-lived with Continue-As-New | PINNED + Upgrade on Continue-As-New (public preview); no patching |
| Long-lived without Continue-As-New | AUTO_UPGRADE + patching |
Patching recipe (any SDK): wrap the new branch in `patched('id')` / `workflow.patched("id")` / `workflow.GetVersion(ctx, "id", workflow.DefaultVersion, 1)`; deploy; wait until no execution started before the patch is open; switch to `deprecatePatch`; later remove. Never rename or reorder activities, timers or child workflows without a patch. Changing only activity code needs no patch (activities are not replayed).

## 5. Timeouts and retries that do not bite
- Activities need `startToCloseTimeout` (or `scheduleToCloseTimeout`): the longest a single attempt may run. Set it near p99 x 2, not "1 hour just in case": a hung attempt is detected only when it expires.
- Long activities (> ~1 min) heartbeat with progress and set `heartbeatTimeout` (for example 30 s), so a dead worker is detected quickly and the retry resumes from the heartbeat details.
- Default activity retry policy: initial interval 1 s, backoff 2.0, max interval 100 x initial, unlimited attempts. "Unlimited" is right for transient infra errors and wrong for business errors: throw non-retryable errors (`ApplicationFailure.nonRetryable` / `non_retryable=True`) for declines, validation failures and 4xx.
- `scheduleToCloseTimeout` bounds the total including retries: use it for "give up after 24 h and compensate".
- Workflows themselves usually need no retry policy; failing the workflow is a business decision you model explicitly.

## 6. Patterns
**Saga with compensation (TypeScript).**
```ts
export async function bookTrip(input: Trip): Promise<void> {
  const undo: Array<() => Promise<void>> = [];
  try {
    await reserveHotel(input);  undo.unshift(() => cancelHotel(input));
    await reserveFlight(input); undo.unshift(() => cancelFlight(input));
    await chargeCard({ ...input, idempotencyKey: `charge:${input.tripId}` });
  } catch (err) {
    for (const u of undo) await u();   // compensations are activities too, idempotent
    throw err;
  }
}
```
**Human approval with deadline.** Define a signal or update `approve`; in the workflow `await condition(() => approved, '72 hours')`; on timeout escalate or cancel. Prefer Updates when the caller needs a validated synchronous answer.

**Long-running entity (subscription, device, account).** Loop processing signals; Continue-As-New every N iterations or when `workflowInfo().continueAsNewSuggested` is true, carrying the state as input.

**Idempotent start.** Use the business key as the workflow id (`order-123`) with an id-reuse/conflict policy that rejects duplicates, so a double-click or redelivered webhook cannot start two orders.

**Fan-out.** Up to a few hundred children/activities per workflow; beyond that, batch into child workflows of ~100-1,000 each to keep each history small.

## 7. Activities: the side-effect boundary
- Pass the downstream idempotency key from the workflow (`charge:${orderId}`), never generate it inside the activity per attempt.
- Keep activity inputs and results small (ids, not documents); large payloads bloat history and hit limits. Store blobs in object storage, pass keys.
- Payloads are stored in Temporal: encrypt sensitive fields with a payload codec (data converter) and run a codec server for the UI.
- Separate task queues by resource: CPU-heavy (PDF, image) vs IO (HTTP) vs rate-limited API (one queue with low `maxConcurrentActivityTaskExecutions` or task-queue rate limits).

## 8. Testing
- Unit: time-skipping test environment (`TestWorkflowEnvironment.createTimeSkipping()` in TS, `WorkflowEnvironment.start_time_skipping()` in Python) to test a 30-day timer in milliseconds; mock activities.
- Replay: download histories of real executions (`temporal workflow show --output json`) and replay them against the new code in CI (`Worker.runReplayHistories` / `Replayer`). A nondeterminism here is a deploy blocker.
- Chaos: kill workers mid-activity in staging; the workflow must resume and the downstream effect must happen once.
- Go static check: the SDK's `workflowcheck` analyzer (`go.temporal.io/sdk/contrib/tools/workflowcheck`) flags non-deterministic calls reachable from workflow functions; run it in CI and mark the rare intended case with `//workflowcheck:ignore` (inside a `SideEffect`, as Temporal's own samples do).

## 9. Symptom -> first three checks
| Symptom | Check |
|---|---|
| nondeterminism error after deploy | unpatched change in command order; time/random/`go` in workflow; map iteration order (Go) |
| Activity retried forever | unlimited default retries; error not marked non-retryable; `startToCloseTimeout` shorter than real runtime |
| Workflow task timeouts | blocking IO or CPU in workflow code; huge payloads; worker overloaded |
| History size warnings | loops without Continue-As-New; big activity results; signal floods |
| Duplicate downstream effect | idempotency key generated per attempt; workflow id not the business key |

## Sources
- Temporal, Worker Versioning GA and Upgrade on Continue-as-New (2026-03-30): https://temporal.io/blog/ga-worker-versioning-public-preview-upgrade-on-continue-as-new.md (facts)
- Temporal Cloud limits (history, payload, pending operations): https://docs.temporal.io/cloud/limits (facts)
- Temporal retry policies (defaults): https://docs.temporal.io/encyclopedia/retry-policies (facts)
