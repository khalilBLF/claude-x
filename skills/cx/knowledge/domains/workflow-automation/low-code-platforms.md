# Zapier, Make, Google Apps Script and Node-RED

> Read when: building or debugging Zaps, Make scenarios, Apps Script automations (`*.gs`, `appsscript.json`, `doGet`/`doPost`, time-driven or form/sheet triggers, `clasp`), or Node-RED flows (`settings.js`, `flows.json`, function nodes, dashboards), or deciding when to move such a workflow into code. Verified: 2026-12-19 (Apps Script quotas page; Node-RED security docs; npm `node-red` 5.0.12).

## 1. Choosing between them
| Need | Pick | Watch out |
|---|---|---|
| Non-developer owns it, SaaS-to-SaaS, low volume | Zapier | per-task pricing, polling delay on non-instant triggers, limited branching |
| Visual branching, iterators, error handlers, cheaper per operation | Make | every module run counts as an operation; scenario timeouts |
| Lives inside Google Sheets/Forms/Gmail/Drive | Apps Script | hard quotas, 6 min per run, no request headers in web apps |
| Devices, MQTT, Modbus, local network, dashboards | Node-RED | open editor by default, single process, memory context lost on restart |
| Self-hosted, many SaaS nodes, code when needed | n8n | see `n8n-self-hosting.md` |
| Money, months-long state, compensation | Temporal or a service | see `temporal-durable.md` |
Graduate to code when: more than ~3 compensating branches, need for automated tests, money or legal records involved, monthly task cost above a small VM, or the person who built it is leaving.

## 2. Zapier
- Polling triggers dedupe by the record's `id` (or primary key): if a source returns items without stable ids, or reuses ids, the Zap misses or repeats runs. When writing a custom Zapier app trigger, always return a stable unique `id`, newest first.
- "Instant" triggers are webhooks; polling ones run on the plan's interval. Do not promise "real time" on polling.
- Webhooks by Zapier "Catch Hook" URLs are bearer secrets: anyone with the URL can post. Add a shared secret field and a Filter step that stops when it does not match; rotate by changing the URL.
- Paths/Filters do not roll back earlier steps: put irreversible actions (send, charge) last, after all validation.
- Storage by Zapier / Tables for dedupe keys across runs; never rely on "it only runs once".
- Error handling: per-step error handlers where available, plus Zap owner notifications; a Zap that keeps erroring can be turned off automatically, so monitor for silence (heartbeat row or message at the end of each run).
- Custom code steps (Code by Zapier) run with tight time and memory limits: keep heavy logic in your own HTTP endpoint and call it.

## 3. Make (formerly Integromat)
- Error handlers attach per module: **Resume** (substitute output, continue), **Ignore** (drop bundle, continue), **Break** (store as incomplete execution for retry), **Commit**/**Rollback** (for transactional modules). Writes to external systems usually want Break with automatic retry, so failed bundles are kept and replayable.
- Enable "Store incomplete executions" so Break has somewhere to put bundles; otherwise errors drop data.
- Iterators multiply operations: aggregate before writing (Array aggregator -> one bulk API call) to cut cost and rate-limit pressure.
- Set scenario "sequential processing" when order matters (webhook queue processed one at a time); otherwise parallel runs race on the same record.
- Data stores give a simple dedupe/key-value table: check-then-add with the natural key before side effects.
- Custom webhooks: verify a shared secret or provider signature in the first module; Make's webhook queue keeps requests while the scenario is off, so an outage turns into a burst later.

## 4. Google Apps Script
| Quota (verified 2026-12) | Consumer | Workspace |
|---|---|---|
| Script runtime per execution | 6 min | 6 min |
| Custom function runtime | 30 s | 30 s |
| Trigger total runtime per day | 90 min | 6 h |
| Triggers per user per script | 20 | 20 |
| Simultaneous executions per user | 30 | 30 |
| UrlFetch calls per day | 20,000 | 100,000 |
| UrlFetch response size | 50 MB | 50 MB |
| Email recipients per day | 100 | 1,500 |

Rules that save hours:
- Batch Sheets I/O: one `getValues()`, compute in memory, one `setValues()`. Cell-by-cell calls are the usual cause of the 6-minute timeout.
- Long jobs: process a chunk, save a cursor in `PropertiesService.getScriptProperties()`, schedule a one-off time-driven trigger to continue, delete finished triggers (20-trigger cap).
- Concurrency: form submits, `doPost` calls and triggers can run at the same time. Wrap read-modify-write (`getLastRow()+1`, counters, invoice numbers) in `LockService.getScriptLock()` with `tryLock(ms)`; `appendRow` alone is safer than computing the row.
- Web apps (`doPost(e)`) receive no request headers, so header-based HMAC verification is impossible: use a secret in the query string or body compared in constant time, short URL lifetime, and treat the deployment URL as a secret. For providers that only sign via headers, terminate the webhook elsewhere (Cloud Run, n8n) and forward.
- "Execute as: me" + "Who has access: Anyone" makes your account's Drive/Gmail reachable through your code from the internet: validate every input, never `eval`, minimal scopes in `appsscript.json` (`oauthScopes`).
- Secrets: `PropertiesService`, never in source (shared editors and version history see them).
- Version control and deploy with `clasp` (`clasp clone/pull/push`, `clasp deploy`), TypeScript locally, separate test and production deployments; installable triggers run as the user who created them.
- Simple triggers (`onEdit`, `onOpen`) cannot use services that need authorization; use installable triggers for those.

## 5. Node-RED
- Default editor is open to anyone who reaches the port. Production: `adminAuth` (type `credentials` with bcrypt hashes from `node-red admin hash-pw`, or an OAuth/OpenID `strategy`), `https` settings or a TLS proxy, `uiHost: "127.0.0.1"` behind the proxy, `httpNodeAuth` or per-route auth on HTTP In endpoints. Tokens last 7 days by default (`sessionExpiryTime`).
- `credentialSecret`: set it explicitly and back it up; `false` stores credentials in plain text in `flows_cred.json`. Losing the generated key (kept in `.config.runtime.json`) makes credentials unreadable after a move.
- Context: default memory store is lost on restart. Configure `contextStorage` with `localfilesystem` for state that must survive (counters, last-seen ids), and treat it as a cache, not a database.
- Message passing: a node wired to several outputs clones messages for extra wires; mutating `msg` in place after `node.send()` races with downstream nodes. In async function nodes use `node.send(msg)` + `node.done()` so errors reach Catch nodes.
- Error handling: a Catch node per flow tab that logs and alerts; Status nodes to watch connection state of MQTT/Modbus nodes.
- Projects feature (git) for flows; `flows.json` diffs are noisy, so keep function code short and push logic into subflows or modules (`functionExternalModules`).
- Industrial use: keep Node-RED on the OT side behind a firewall, read-only to PLCs unless writes are explicitly reviewed (see `../industrial-automation/MODULE.md`).

## 6. Patterns common to all four
- **Natural key + dedupe store** before every side effect (Zapier Storage/Tables, Make data store, Apps Script properties or a sheet column with a lock, Node-RED persistent context or a DB).
- **Validation first, side effects last**: filter and validate every field before the first write.
- **Replay path**: failed items land somewhere a human can re-run (Make incomplete executions, a "failed" sheet, an error table).
- **Heartbeat**: last successful run time written somewhere monitored; alert on silence.
- **Ownership**: each automation has a named owner, an account not tied to one employee's personal login, and a short README of triggers, secrets and side effects.

## 7. Symptom -> first three checks
| Symptom | Check |
|---|---|
| Zap runs twice / never | trigger `id` unstable or missing; two Zaps on the same trigger; polling vs instant expectations |
| Make bundles vanish on error | no error handler; incomplete executions off; Ignore used where Break was needed |
| Apps Script times out | cell-by-cell I/O; no chunking; UrlFetch in a loop instead of `fetchAll` |
| Apps Script duplicate rows | concurrent `doPost` without `LockService`; form resubmits; trigger created twice |
| Node-RED loses state after restart | memory context; `credentialSecret` changed; flows file name tied to hostname |

## Sources
- Apps Script quotas: https://developers.google.com/apps-script/guides/services/quotas (facts)
- Securing Node-RED: https://nodered.org/docs/user-guide/runtime/securing-node-red (facts)
