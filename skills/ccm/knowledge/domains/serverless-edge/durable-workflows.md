# Durable execution on serverless: Workflows, durable functions, steps

> Read when: work must survive crashes, deploys and retries, sleep for hours or months, wait for a human or a webhook, or chain several API calls from functions: Cloudflare Workflows (`WorkflowEntrypoint`, `step.do`), AWS Lambda durable functions (`@aws/durable-execution-sdk-js`, `withDurableExecution`), Vercel Workflow (`"use workflow"`, `"use step"`), Step Functions; choosing between them, queues and cron. Temporal and n8n: `../workflow-automation/MODULE.md`; queue semantics: `../distributed-messaging/MODULE.md`. Verified: 2026-12-19.

## 1. Durable workflow, queue or cron?
| Need | Use |
|---|---|
| One independent job per event, seconds to minutes, retries | Queue + idempotent consumer |
| Fixed schedule, short idempotent run | Cron trigger / EventBridge Scheduler |
| Several dependent steps with external side effects (charge, reserve, email) that must not repeat | Durable workflow |
| Wait for a human, a webhook or a date (hours to months) without paying for idle compute | Durable workflow (`waitForEvent`, callback, hook, `sleep`) |
| Fan-out over thousands of items with a join | Durable `map`/`parallel` or a queue + completion counter |
| Orchestrating many AWS services visually, no code | Step Functions |

## 2. The replay model (all three platforms)
The workflow function runs again from the top after every suspension, crash or deploy; completed steps return their stored result instead of running. Everything follows from that:

1. Put every side effect and every non-deterministic value inside a step: API calls, DB writes, `Date.now()`, `Math.random()`, `crypto.randomUUID()`, reading env that may change. Outside a step they run again on replay and take a different branch.
2. Make each step idempotent: a step can run more than once (crash after the effect, before the checkpoint). Pass an idempotency key derived from the instance id and step name to payment, email and booking APIs.
3. Name steps deterministically: names are cache keys. A name built from time or randomness re-runs the step on every replay.
4. One external effect per step: two calls in one step means a failure in the second repeats the first.
5. Return small, serializable values: ids and status, not DB clients, streams or whole documents. Large data goes to object storage and the step returns a key.
6. `await` every step, sleep and wait. An un-awaited step swallows errors and races the next one.
7. Do not nest `sleep`/`waitForEvent` inside a step body (Cloudflare documents this as undefined behaviour; the same idea holds elsewhere).
8. Keep in-flight runs on the code that started them, and never rename, reorder or remove steps that running instances still have to replay.
9. Tokens that resume a waiting run (hook token, callback id, event type) route the event; they do not authenticate the sender. Authorize the human or webhook before resuming.

## 3. Platform facts (verified 2026-12; Workers API page re-read 2026-12-21)
**Cloudflare Workflows** (limits page): steps per workflow 1,024 free / 10,000 paid (configurable to 25,000); step return value 1 MiB (return a `ReadableStream` for larger binary output); persisted state 100 MB free / 1 GB paid per instance; `step.sleep` up to 365 days (does not count as a step); CPU per step 10 ms free / 30 s default paid (configurable to 5 min), wall time unlimited; concurrent instances 100 free / 50,000 paid per account, `waiting` instances do not count; creation rate 100/s free, 300/s per account and 100/s per workflow paid; completed state kept 3 days free / 7 days paid (to 30). Rules: keep step timeouts at 30 minutes or less and use `waitForEvent` for longer waits; create Hyperdrive/DB connections inside each step; use `createBatch` to start many instances (duplicate ids are reported, not thrown); keep instance ids unique (use the business transaction id).

**AWS Lambda durable functions**: an execution can last up to 1 year; each invocation still has the function timeout (up to 30 min for event invocations; 90 min for asynchronous and event-source-mapping invocations on Lambda Managed Instances). SDKs: TypeScript/JavaScript (`@aws/durable-execution-sdk-js`), Python, Java, Go, Rust, .NET. Operations: `step`, `wait`, `waitForCondition`, callback/`waitForCallback`, `invoke` (same account only), `parallel`, `map`, child contexts. Waits suspend without compute charges; checkpoints and stored payloads are metered. Must be invoked with a qualified identifier (version, alias or `$LATEST`); executions pin to the version that started them, but `$LATEST` runs resume on whatever code is current, so use versions/aliases in production. Synchronous invocation is capped at 15 minutes; use asynchronous invocation for anything long. Failed executions are not retried automatically: configure a DLQ (destinations are not supported) and EventBridge alerts on FAILED/STOPPED/TIMED_OUT. Child-context results under 256 KB are checkpointed; larger ones are recomputed on replay. Hard quotas (Lambda quotas page, none raisable): 30,000 operations and 100 MB cumulative storage per execution, 1 MB payload per operation, 1,000 pause/resume requests per execution; 5M running executions per Region (10M in us-east-1, us-west-2, eu-west-1). A loop that checkpoints every item of a big batch hits 30,000 first: put many items in one step instead of one step per item.

**Vercel Workflow**: `"use workflow"` functions orchestrate and run in a deterministic sandbox without full Node.js; `"use step"` functions do the work with full Node.js. A failing step retries 3 times by default (4 attempts); `maxRetries` changes it, `FatalError` stops retrying, `RetryableError` with `retryAfter` sets the delay. Runs stay on the deployment that started them: a rollback does not stop runs on the old deployment, so cancel them, and runs pinned to a deleted deployment never finish on their own. A run is limited to 25,000 events (`MAX_EVENTS_EXCEEDED`) unless the QuickJS runtime is enabled (`WORKFLOW_VM=quickjs`, `workflow` 5.2.3+), which snapshots every 1,000 events but forbids `Intl`, `crypto.subtle`, `WebAssembly` and `Atomics` in workflow functions (move them into steps). Hooks pause for external events; their token is not authentication. Each step must still finish within the Functions duration limit.

## 4. Shapes
**Cloudflare Workflow (TypeScript).**
```ts
export class OrderFlow extends WorkflowEntrypoint<Env, { orderId: string }> {
  async run(event: WorkflowEvent<{ orderId: string }>, step: WorkflowStep) {
    const { orderId } = event.payload;
    const charge = await step.do('charge card', { retries: { limit: 5, delay: '10 seconds', backoff: 'exponential' }, timeout: '2 minutes' },
      async () => chargeCard(this.env, orderId, { idempotencyKey: `${event.instanceId}:charge` }));
    await step.sleep('cooling-off period', '1 day');
    await step.do('ship', async () => createShipment(this.env, orderId, charge.id));
  }
}
```
Compensation (saga) is built in: `step.do(name, config?, callback, { rollback, rollbackConfig? })`; the `rollback` handler gets `{ ctx, error, output }` (output = what that step returned, e.g. the charge id to refund). If the workflow later fails, registered rollbacks run in reverse step-start order; `instance.terminate({ rollback: true })` runs them too. Make each rollback idempotent with its own retries. `WorkflowEvent` carries `payload`, `timestamp`, `instanceId`, `workflowName` and, for cron-started instances, `schedule` (`cron`, `scheduledTime`): a workflow can own its schedule via `schedules: ["0 * * * *"]` on its export instead of a Cron Trigger that creates instances. `step.sleepUntil(name, date)` waits for a wall-clock date; `waitForEvent` times out after 24 h unless you pass `timeout`.
**Lambda durable function (TypeScript).**
```ts
import { withDurableExecution, type DurableContext } from '@aws/durable-execution-sdk-js';
export const handler = withDurableExecution(async (event: { orderId: string }, context: DurableContext) => {
  const charge = await context.step('charge-card', async () => chargeCard(event.orderId));   // checkpointed
  const shipment = await context.step('create-shipment', async () => ship(event.orderId, charge.id));
  return { orderId: event.orderId, shipmentId: shipment.id };
});
```
Deploy with a published version and invoke `my-fn:prod` asynchronously for long runs.

**Vercel Workflow.** A workflow function calls step functions in order, `await sleep('7 days')`, and awaits a hook for approval; put API calls, DB writes and `Date.now()` in steps.

## 5. Versioning in-flight runs
- Additive changes only for running instances: new steps at the end, new optional fields in step results.
- For breaking changes, branch on a version captured in the first step (`const v = await step.do('version', () => 2)`) or let old runs drain on the old deployment/version before deleting it.
- Track open runs per version (Workflows dashboard, Lambda execution list, Vercel observability) and do not delete a version or deployment that still has running instances.

## 6. Cost and limit traps
- Every step and checkpoint is metered or stored: thousands of tiny steps per run cost more than a few coarse idempotent ones, and Vercel replays slow down with event count.
- Polling loops inside a workflow (`while (!done) { sleep 10s; check }`) burn steps and events: use `waitForEvent`/callbacks/hooks, or `waitForCondition` with backoff on Lambda.
- Payloads count toward storage limits: return references.
- Fan-out with `map`/`parallel` or batch instance creation; respect creation rate limits (Cloudflare 100/s per workflow paid).

## 7. Testing
- Unit test each step function with mocks; they are ordinary async functions.
- Replay test: run the workflow, record step results, run it again with the recorded results and assert the same sequence of step names and no extra side effects.
- Crash test: kill the run after a step's effect but before its checkpoint; the effect must not double (idempotency key).
- Use each platform's local tooling (`wrangler dev` for Workflows, the SDK's local test runner, `vercel dev`), and say which checks ran only locally.

## 8. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Customer charged twice | Two effects in one step | No idempotency key on the API call | Step name built from time/random |
| Run takes a different branch after resume | `Date.now()`/random outside a step | Env or config read outside a step | Code changed under a running instance (`$LATEST`) |
| Old runs still executing after rollback | Runs pinned to old deployment/version | Not cancelled | Retries on a failing step |
| `MAX_EVENTS_EXCEEDED` / slow resumes (Vercel) | Polling loop | Too many tiny steps | QuickJS runtime not enabled |
| Step fails with size error | Returning documents instead of ids | Large API response | Stream or store and return a key |
| Approval resumed by anyone | Hook/callback token treated as auth | Missing reviewer check | Token guessable (ids only) |

## Sources
- Cloudflare Workflows rules: https://developers.cloudflare.com/workflows/build/rules-of-workflows/ ; limits: https://developers.cloudflare.com/workflows/reference/limits/
- Lambda durable functions: https://docs.aws.amazon.com/lambda/latest/dg/durable-functions.html ; SDK operations: https://docs.aws.amazon.com/lambda/latest/dg/durable-execution-sdk.html ; invoking: https://docs.aws.amazon.com/lambda/latest/dg/durable-invoking.html ; best practices: https://docs.aws.amazon.com/lambda/latest/dg/durable-best-practices.html ; key concepts: https://docs.aws.amazon.com/durable-execution/getting-started/key-concepts/
- Vercel Workflow concepts: https://vercel.com/docs/workflow/concepts
- Cloudflare Workflows Workers API (rollback, schedules, WorkflowEvent): https://developers.cloudflare.com/workflows/build/workers-api/
