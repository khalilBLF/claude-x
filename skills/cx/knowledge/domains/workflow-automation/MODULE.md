# Workflow automation (n8n, Node-RED, Temporal, Zapier/Make, Apps Script)

> Load when: building or fixing business workflows on a workflow engine: n8n workflows and self-hosting (`n8nio/n8n`, workflow JSON with `n8n-nodes-base.*`, Code node, queue mode), Node-RED flows (`settings.js`, `flows.json`), Temporal (`@temporalio/*`, `temporalio`, `go.temporal.io/sdk`), Zapier Zaps, Make scenarios, Google Apps Script (`*.gs`, `appsscript.json`, triggers, `doPost`), SaaS-to-SaaS webhook integrations. Skip when: a plain script or cron job (`../scripting-automation/MODULE.md`), queues and brokers as infrastructure (`../distributed-messaging/MODULE.md`), LLM agent design (`../ai-llm-apps/MODULE.md`). Verified: 2026-12-21.

## Inspect first
1. Engine and exact version: `docker compose config | grep image`, `n8n --version` inside the container, Node-RED `package.json`, `@temporalio/*`/`temporalio` in lockfiles. n8n shipped 2.0 (Dec 2025) and 3.0 (2026): 1.x advice is often wrong.
2. Who can edit workflows: n8n users/roles, Node-RED `adminAuth`, Zapier/Make team members. Editing a workflow is code execution on the host in practice (see Security).
3. Every trigger and its auth: public webhook URLs, form triggers, polling triggers, schedules, chat triggers. List which ones accept anonymous traffic.
4. Where secrets live: n8n credentials + `N8N_ENCRYPTION_KEY`, Node-RED `credentialSecret`, Apps Script `PropertiesService`, Temporal worker env. Secrets pasted into node parameters or Code nodes are a finding.
5. Side effects per step: which nodes send mail, charge money, write rows, call paid APIs. These need idempotency keys and must not re-run blindly on retry.
6. Error path: n8n Error Workflow setting, "Retry On Fail", "Continue On Fail"; Make error handlers; Temporal retry policies; Apps Script failure notifications. No error path = silent data loss.
7. Execution retention and size: n8n execution pruning, binary data mode, Temporal history length, Apps Script quotas (Defaults).

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Visual business glue, self-hosted | n8n 3.x stable in Docker, pinned tag (3.6 released 2026-12-08; npm installs unsupported from 3.0) (verified 2026-12) | Zapier/Make when nobody can operate a server |
| n8n database | PostgreSQL (MySQL/MariaDB dropped in 2.0) | SQLite pooled driver for one-user hobby instances |
| n8n scale-out | Queue mode (Redis + workers), same `N8N_ENCRYPTION_KEY` everywhere | single main process under ~a few executions/s |
| Code in n8n | Task runners in secure mode (default since 2.0), env access blocked | never `N8N_RUNNERS_INSECURE_MODE=true` in production |
| IoT, OT, local device flows | Node-RED 4.x/5.x (npm latest 5.0.12, verified 2026-12) with `adminAuth` | n8n for SaaS-heavy business flows |
| Long-running, money-moving, must-not-lose | Temporal (TS 1.28, Python 1.38, Go 1.53) or Render/Restate-style durable runtimes | a queue + DB state machine if the team cannot run Temporal |
| Google Workspace glue | Apps Script with installable triggers + `LockService` | Cloud Run/Functions when quotas bite (Rules 14) |
| Retry policy | Exponential backoff with jitter, bounded attempts, only for retryable errors | Temporal activities: default policy unlimited attempts, so set `maximumAttempts` or non-retryable types |

## Rules
1. Treat "can edit workflows" as "can run code on the host": n8n expression and Code-node escapes reached RCE repeatedly (CVE-2025-68613, CVSS 8.8, fixed 1.120.4/1.121.1/1.122.0, CISA KEV; CVE-2026-25049, CVSS 9.9, fixed 1.123.17/2.5.2). Give edit rights only to people you would give a shell.
2. Patch n8n within days, not quarters: CVE-2026-21858 "Ni8mare" (CVSS 10, unauthenticated, form webhooks with file upload) was fixed in 1.121.0. Subscribe to the GitHub advisories; pin the image tag and bump it deliberately.
3. Keep 2.0+ hardening on: `N8N_BLOCK_ENV_ACCESS_IN_NODE=true`, runners enabled, ExecuteCommand and LocalFileTrigger excluded via `NODES_EXCLUDE`, file nodes restricted to `N8N_RESTRICT_FILE_ACCESS_TO`, OAuth callbacks authenticated. Each re-enable needs a written reason.
4. Set `N8N_ENCRYPTION_KEY` explicitly, back it up with the database, and give the same value to main and workers: without it the key lives only in `~/.n8n/config`, and a lost volume means every credential is unrecoverable.
5. Every inbound webhook is authenticated: provider signature verification (HMAC over the raw body) or n8n Header/Basic/JWT auth, plus a non-guessable path. A bare webhook URL is a public write endpoint.
6. Every step with an external side effect carries an idempotency key derived from the trigger's stable id (order id, message id, event id), and a dedupe store (DB unique key or n8n data table) is checked before the effect. Retries and replays are normal, not exceptional.
7. Separate "retry" from "redo": retry only timeouts, 429 and 5xx with backoff; route 4xx and validation failures to an error branch that records the payload for manual replay. Never "Retry On Fail" a non-idempotent POST.
8. Every workflow has an error path: n8n Error Workflow (Error Trigger) that alerts with execution id and workflow name; Make error handler on every module that writes; Apps Script failure notifications on. Silent failure is the default otherwise.
9. Pin and review versions before upgrading majors: run n8n's Settings > Migration Report on 2.x before 3.0 (removed nodes: Function, Item Lists, Cron, Interval; Code task timeout down to 60 s; Slack Trigger requires a signing secret); 3.6 will not start until the v3 migration has run on an earlier 3.x.
10. Version workflows in git: export JSON (`n8n export:workflow --all --separate --output=...`, Node-RED projects, `clasp` for Apps Script) and review diffs; credentials are never exported in decrypted form to the repo.
11. Temporal workflow code is deterministic: no wall clock, randomness, network, threads or global mutable state in workflow functions; use `workflow.now()`/`workflow.Now(ctx)`, `workflow.sleep`, side effects in activities. Changing workflow code that running executions replay needs patching or Worker Versioning.
12. Temporal activities are idempotent and time-bounded: set `startToCloseTimeout`, a heartbeat timeout for long ones, and pass a business idempotency key to the downstream API, because an activity can run more than once.
13. Keep payloads small: pass ids and storage keys between steps, not files or 10k-row arrays. n8n holds items in memory per execution; Temporal caps a payload at 2 MB and a history at 51,200 events / 50 MB (warns at 10,240 / 10 MB: Continue-As-New before that).
14. Know the hard quotas before choosing a platform: Apps Script 6 min per execution, 90 min/day trigger runtime on consumer accounts (6 h on Workspace), 20 triggers per user per script, 20,000 UrlFetch calls/day consumer (verified 2026-12).
15. Secrets never sit in node parameters, Code nodes, flow JSON or script source: use the engine's credential store or `PropertiesService`, scoped tokens, one credential per environment.

**Expert moves.** (a) Model each workflow as a state machine with a natural key, then pick the engine; (b) design the replay path first: the error branch stores the input so a human can re-run one item; (c) split read-only and write credentials; (d) cap fan-out (n8n batch size, Make concurrency, Temporal `maxConcurrentActivityTaskExecutions`) to stay under the slowest API's rate limit; (e) heartbeat on success, alert on missing heartbeat, because disabled schedules fail silently; (f) graduate a workflow to code (Temporal or a service) once it has more than ~3 branches of compensation logic or handles money.

## Patterns
**n8n production compose (fragment).**
```yaml
services:
  n8n:
    image: docker.n8n.io/n8nio/n8n:3.6.8        # pinned; never :latest
    environment:
      DB_TYPE: postgresdb
      DB_POSTGRESDB_HOST: postgres
      N8N_ENCRYPTION_KEY: ${N8N_ENCRYPTION_KEY}  # from a secret store; same on workers
      N8N_HOST: flows.example.com
      N8N_PROTOCOL: https
      WEBHOOK_URL: https://flows.example.com/
      N8N_PROXY_HOPS: "1"                        # behind one reverse proxy
      EXECUTIONS_MODE: queue
      QUEUE_BULL_REDIS_HOST: redis
      N8N_BLOCK_ENV_ACCESS_IN_NODE: "true"
      GENERIC_TIMEZONE: Africa/Algiers
    ports: ["127.0.0.1:5678:5678"]               # only the proxy reaches it
```
Workers: same image and env, `command: worker`; external task runners use the `n8nio/runners` image since 2.0.

**Idempotent side effect (any engine).**
```sql
INSERT INTO processed (source, natural_key) VALUES ($1, $2)
ON CONFLICT DO NOTHING RETURNING 1;   -- 0 rows: already done, skip the effect
```
When the effect is an external API, pass the same key as its idempotency key.

**Webhook signature check in an n8n Code node** (task runner, no env): read the secret from a credential or static data, compare HMAC of the raw body (enable "Raw Body" on the Webhook node) with `crypto.timingSafeEqual`, and stop with an error item on mismatch.

**Temporal activity call (TypeScript).**
```ts
const { chargeOrder } = proxyActivities<typeof acts>({
  startToCloseTimeout: '30 seconds',
  retry: { maximumAttempts: 5, nonRetryableErrorTypes: ['CardDeclined'] },
});
await chargeOrder({ orderId, idempotencyKey: `charge:${orderId}` });
```

**Apps Script webhook with a lock.**
```js
function doPost(e) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return ContentService.createTextOutput('busy');
  try { /* verify shared secret, dedupe by id, then write */ } finally { lock.releaseLock(); }
}
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| All credentials "could not be decrypted" after redeploy | `N8N_ENCRYPTION_KEY` not set, volume lost or key differs on workers | Restore key from backup; set it explicitly on every process |
| Code node: `access to env vars denied` after upgrade | 2.0 default `N8N_BLOCK_ENV_ACCESS_IN_NODE=true` | Use credentials or n8n variables, not `$env` |
| Code node tasks time out at 60 s on 3.x | `N8N_RUNNERS_TASK_TIMEOUT` lowered from 300 | Split work into batches; raise only with a reason |
| Workflows stop activating after 3.0 upgrade | Removed nodes (Function, Cron, Interval, Item Lists), Slack Trigger without signing secret | Migration Report before upgrading; replace nodes |
| Webhook works in editor, 404 in production | Test URL vs production URL; workflow not published (Publish replaced Activate in 2.0) | Publish; use the production URL; set `WEBHOOK_URL` behind a proxy |
| Duplicate emails/charges after a retry | Retry On Fail on a non-idempotent node | Idempotency key + dedupe store; retry only retryable errors |
| Instance OOM on big files | Binary data in memory, large item arrays | `filesystem`/`s3` binary mode; batch; pass references |
| Temporal `nondeterminism error` / workflow stuck after deploy | Workflow code changed without patching; wall clock or random in workflow | `patched()`/`GetVersion` or Worker Versioning; replay tests |
| Temporal activity retried for days | Default retry policy has unlimited attempts | `maximumAttempts`, `nonRetryableErrorTypes`, schedule-to-close |
| Apps Script `Exceeded maximum execution time` | 6 min limit | Chunk with a cursor in `PropertiesService` + time-based trigger continuation |
| Node-RED editor reachable by anyone | No `adminAuth` (default is open) | `adminAuth` with bcrypt hashes, HTTPS, bind to localhost behind a proxy |
| Zap/scenario silently stopped | Auto-disabled after repeated errors or expired connection | Alert on missing heartbeat; owner-level error notifications |

## Security
General web and secret handling: `../security/MODULE.md`. Workflow-specific:
- The editor is an admin console with code execution: SSO/MFA, no public sign-up, smallest set of editors, audit log on.
- Expose only webhook paths publicly; keep the editor behind VPN/zero-trust or an allowlist. Node-RED: bind `uiHost` to 127.0.0.1 behind a proxy.
- n8n 3.0 SSRF protection: enable `N8N_SSRF_PROTECTION_ENABLED=true` so HTTP Request nodes cannot hit cloud metadata and private ranges; allow internal hosts explicitly.
- Unverified community nodes are third-party code in your process: 3.0 defaults `N8N_UNVERIFIED_PACKAGES_ENABLED=false`; keep it.
- Prompt injection: an AI Agent node that reads emails or web pages must not hold tools that send, delete or pay without a human approval step (see `../ai-llm-apps/MODULE.md`).
- Execution logs store payloads (PII, tokens): prune (`EXECUTIONS_DATA_PRUNE`, max age) and redact; see `../privacy-compliance/MODULE.md`.
- Shared Apps Script projects run as their owner: a web app deployed "Execute as me, anyone can access" is a public endpoint with your Drive.

## Performance
- n8n: queue mode with N workers; `--concurrency` per worker sized to the slowest downstream API; Postgres not SQLite above one user.
- Batch with "Loop Over Items" and a Wait between batches for rate-limited APIs; honour `Retry-After`.
- Temporal: tune worker slots, not workflow code; one task queue per resource class (CPU-heavy vs IO activities).
- Apps Script: bulk `getValues`/`setValues`, never cell-by-cell loops.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain workflow-automation` | no high findings |
| n8n workflow JSON valid and exported | `n8n export:workflow --all --separate --output=wf/` then `git diff` | reviewed diff |
| n8n upgrade readiness | Settings > Migration Report on the current instance | zero blockers or each handled |
| Webhook auth | `curl -i -X POST https://host/webhook/<path> -d '{}'` without secret | 401/403 = PASS |
| Idempotency | send the same event twice (and concurrently) | one side effect |
| Temporal determinism | replay tests: `Worker.runReplayHistories` (TS) / `Replayer` (Python) against saved histories | PASS/FAIL |
| Node-RED | anonymous `GET /flows` | 401 = PASS |
| Apps Script | `clasp push` to a test project, run with test data | PASS/FAIL; no clasp -> `NOT_RUN(unavailable)` |
Never test a workflow that sends, charges or deletes against production accounts; use sandbox credentials and say which ran.

## Review checklist
- [ ] Engine version pinned; known CVEs patched; upgrade notes read.
- [ ] Editors limited; SSO/MFA; editor not public.
- [ ] Every webhook authenticated (signature or header/JWT) and rate-limited.
- [ ] Encryption key set, backed up, identical across processes.
- [ ] Side effects keyed and deduped; retries only on retryable errors.
- [ ] Error workflow/handler alerts with execution id; replay path exists.
- [ ] Secrets only in the credential store; none in JSON, Code nodes or env access.
- [ ] Payloads small; binary data off-memory; execution pruning on.
- [ ] Temporal: deterministic workflow code, timeouts, bounded retries, versioning plan.

## Go deeper
- `n8n-self-hosting.md`: open for n8n deployment, queue mode, upgrades 1.x to 2.x to 3.x, hardening env vars, CVE history, backups, Code-node and AI-agent patterns.
- `temporal-durable.md`: open for Temporal or durable-execution design: determinism, versioning (patching vs Worker Versioning), retries and timeouts, sagas, signals/updates, testing.
- `low-code-platforms.md`: open for Zapier, Make, Google Apps Script and Node-RED specifics: quotas, error handlers, dedupe, triggers, locks, secrets, migration to code.

## Sources
- https://docs.n8n.io/2-0-breaking-changes
- https://docs.n8n.io/changelog/v30-breaking-changes.md
- https://docs.n8n.io/release-notes/
- https://www.rapid7.com/blog/post/etr-ni8mare-n8scape-flaws-multiple-critical-vulnerabilities-affecting-n8n/
- https://docs.temporal.io/cloud/limits
- https://www.tenable.com/cve/CVE-2026-25049
- https://temporal.io/blog/ga-worker-versioning-public-preview-upgrade-on-continue-as-new.md
- https://developers.google.com/apps-script/guides/services/quotas
- https://nodered.org/docs/user-guide/runtime/securing-node-red
