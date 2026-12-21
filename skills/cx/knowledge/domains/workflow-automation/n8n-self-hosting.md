# n8n self-hosting, upgrades and workflow patterns

> Read when: deploying, hardening, scaling or upgrading n8n; reviewing n8n workflow JSON; writing Code nodes, webhooks or AI Agent workflows in n8n. Verified: 2026-12-21 (n8n docs: 2.0 and 3.0 breaking changes, release notes, Webhook node; Rapid7 and Tenable CVE entries).

## 1. Versions and channels (December 2026)
- Docker `stable` channel is 3.6.8 (3.6 released 2026-12-08); `beta` is 3.7.4 (release notes, 2026-12-21). Tags `latest`/`next` were renamed `stable`/`beta` in 2.0. Pin an exact version such as `3.6.8`.
- 3.6.0 refuses to start on an instance that has not completed the v3 migration: a 2.x instance goes to an earlier 3.x first, runs the migration, then 3.6.
- From 3.0, self-hosting is Docker-only: no runnable `n8n` npm package, no `npx n8n`. The npm `n8n` package still shows 2.50.x as "latest" (2.50.17 on 2026-12-21): do not read that as the current server version.
- Webhook node auth modes: Basic, Header, JWT, and n8n User Auth (OAuth2 bearer of a logged-in n8n user); the IP(s) Allowlist option (1.36+) narrows callers but is not authentication.
- 1.x is end of the road. Instances still on 1.x carry the 2025-2026 RCE series (section 4).

## 2. Upgrade path 1.x -> 2.x -> 3.x
Do it one major at a time, on a copy of the database first.

| Area | 2.0 change | 3.0 change |
|---|---|---|
| Code node | Task runners default on (`N8N_RUNNERS_ENABLED=true`); env access blocked; `$evaluateExpression()` fails in secure mode; Pyodide Python removed (native Python needs external runners, `n8nio/runners` image) | Task timeout 300 -> 60 s (`N8N_RUNNERS_TASK_TIMEOUT`); `$evaluateExpression()` removed even in insecure mode; Ask AI tab removed |
| Nodes | ExecuteCommand, LocalFileTrigger excluded by `NODES_EXCLUDE`; Start node removed (Manual Trigger / Execute Workflow Trigger) | Function, Item Lists, Cron, Interval, several OpenAI/vector-store nodes, AI Agent v1 removed; `$getPairedItem` removed |
| Files | ReadWriteFile/ReadBinaryFiles limited to `N8N_RESTRICT_FILE_ACCESS_TO` (`~/.n8n-files`) | `~/.n8n/binaryData` renamed `~/.n8n/storage` (start fails if both exist; `N8N_STORAGE_PATH` keeps old) |
| Auth | OAuth callbacks require auth (`N8N_SKIP_AUTH_ON_OAUTH_CALLBACK=false`) | CSP enforced by default; Slack credentials need a signing secret |
| Data | MySQL/MariaDB dropped; SQLite legacy driver removed; in-memory binary mode removed | `N8N_DB_PING_TIMEOUT` -> `DB_PING_TIMEOUT_MS` |
| Ops | `--tunnel` removed; Publish/Unpublish replaces Activate; `update:workflow` -> `publish:workflow` | Encryption key rotation on by default; manual executions always run on workers in queue mode; unverified community nodes off |
| Sub-workflows | Parent receives the sub-workflow's final output after a Wait resumes | Execute Sub-workflow loses Local File and URL sources |

Upgrade checklist:
1. Back up Postgres and `N8N_ENCRYPTION_KEY` together (one without the other is useless).
2. On 2.x run Settings > Migration Report; fix every flagged workflow.
3. Search exported JSON for removed types: `grep -l '"n8n-nodes-base.function"\|itemLists\|"n8n-nodes-base.cron"\|"n8n-nodes-base.interval"' wf/*.json`.
4. Search Code nodes for `$env`, `$evaluateExpression`, `require('child_process')`, long loops (60 s cap).
5. Upgrade staging, replay a sample of real payloads, compare outputs, then production.

## 3. Production topology
```
internet -> reverse proxy (TLS, rate limit, only /webhook/*, /form/* public)
         -> n8n main (editor + API, VPN/SSO only)
         -> Redis (queue) -> workers (concurrency N) -> task runners (n8nio/runners)
         -> Postgres (backups, PITR) ; S3 for binary data when multi-host
```
- `WEBHOOK_URL` must be the public base URL, or generated webhook URLs point at `localhost:5678`.
- `N8N_PROXY_HOPS=1` behind one proxy so client IPs and secure cookies are right.
- Queue mode: every main/worker/webhook process shares the same DB, Redis and `N8N_ENCRYPTION_KEY`. Dedicated webhook processes (`n8n webhook`) absorb bursts without loading the editor.
- Worker concurrency: start at 5-10 per worker; raise only after watching memory (3.0 moves manual runs to workers too).
- Binary data: `filesystem` on one host; `s3` once workers run on several hosts (`database` is the queue-mode default in 2.0 docs, but large files bloat Postgres).
- Prune executions: keep failed ones long enough to replay (for example 14 days), successful ones short; execution data contains payloads and tokens.
- Backups: nightly Postgres dump + `n8n export:workflow --all --separate` and `n8n export:credentials --all` (encrypted form only) to versioned storage; test a restore quarterly.

## 4. Security history you must design against
| CVE | Score | Precondition | Fixed in |
|---|---|---|---|
| CVE-2025-68613 expression RCE | 8.8, CISA KEV, public exploit module | authenticated user who can edit workflows | 1.120.4 / 1.121.1 / 1.122.0 |
| CVE-2026-21858 "Ni8mare" | 10.0 | none: form webhooks with file uploads | 1.121.0 |
| CVE-2025-68668 "N8scape" | 9.9 | workflow editor, Pyodide Python Code node | 2.0.0 |
| CVE-2026-21877 file write -> code exec | 9.9 | authenticated | 1.121.3 |
| CVE-2026-25049 expression -> commands | 9.9 | workflow editor | 1.123.17 / 2.5.2 |
Lessons that outlive the patches:
- The sandbox between workflow editors and the host has been broken several times: treat editors as admins, isolate the n8n host (no other secrets, no Docker socket, no cloud instance role with broad rights).
- Public form and webhook endpoints are the unauthenticated surface: put them behind the proxy with size limits and rate limits, and turn off form triggers you do not use.
- Patch cadence is a control: subscribe to n8n security advisories; a pinned version with no update plan is worse than auto-update.

## 5. Hardening env (production baseline)
```
N8N_ENCRYPTION_KEY=<from secret store>
N8N_BLOCK_ENV_ACCESS_IN_NODE=true
N8N_RUNNERS_ENABLED=true            # never N8N_RUNNERS_INSECURE_MODE=true
N8N_SSRF_PROTECTION_ENABLED=true    # 3.0; add N8N_SSRF_ALLOWED_HOSTNAMES for internal APIs
N8N_UNVERIFIED_PACKAGES_ENABLED=false
N8N_SECURE_COOKIE=true
N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS=true
EXECUTIONS_DATA_PRUNE=true
```
Keep `NODES_EXCLUDE` at its default (ExecuteCommand, LocalFileTrigger off). Re-enabling ExecuteCommand turns every editor into a shell user: prefer a small internal HTTP service with its own auth for the one command you need.

## 6. Workflow design patterns
- **Webhook intake**: Webhook (Raw Body on, auth or signature check) -> Respond to Webhook immediately (202) -> process. Long work after the response avoids provider timeouts and duplicate redeliveries.
- **Dedupe**: first node after intake looks up the natural key (Postgres node `INSERT ... ON CONFLICT DO NOTHING RETURNING`, or a data table); an IF node stops duplicates.
- **Batches**: Loop Over Items with batch size matched to the API limit + Wait node; pass only ids into the loop.
- **Error Workflow**: one shared workflow starting with Error Trigger; it posts workflow name, execution id, failing node and a link to the execution to the team channel, and writes the payload reference to a `failed_items` table for replay.
- **Sub-workflows as functions**: Execute Workflow Trigger with a declared input schema; callers pass ids; keep each sub-workflow under ~15 nodes so diffs stay readable.
- **Environments**: separate dev and prod instances (or projects) with separate credentials; promote by importing reviewed JSON, never by editing prod.
- **Expressions**: keep logic in Code nodes with tests outside n8n (pure functions you can unit test), not in long inline `{{ }}` chains.

## 7. AI Agent and LLM nodes
- Tools on an agent that reads untrusted text (email, tickets, web) are an injection surface: give it read-only tools; put send/delete/pay behind a human-approval step (Wait node with a signed approval link, or a chat confirmation).
- Cap tokens and iterations; log prompts and tool calls with the execution id; redact PII before sending to a model provider.
- Pin model ids explicitly and keep them in one credential/variable so a retirement does not break 40 workflows.

## 8. Symptom -> first three checks
| Symptom | Check |
|---|---|
| Webhook URL shows localhost | `WEBHOOK_URL`; `N8N_PROXY_HOPS`; proxy `Host`/`X-Forwarded-Proto` headers |
| Executions stuck "running" | worker down or Redis unreachable; task runner crashed (memory); 60 s runner timeout on 3.x |
| Credentials fail only on workers | different `N8N_ENCRYPTION_KEY`; env not passed to `worker` command; stale image |
| Duplicate downstream records | provider redelivery + no dedupe; Retry On Fail on POST; two triggers active (old + new version) |
| Disk full | binary data on filesystem without pruning; execution data not pruned; logs |
| Workflow silently not running | unpublished after import; schedule timezone (`GENERIC_TIMEZONE`); trigger credentials expired |

## Sources
- n8n 2.0 breaking changes: https://docs.n8n.io/2-0-breaking-changes (facts)
- n8n 3.0 breaking changes: https://docs.n8n.io/changelog/v30-breaking-changes.md (facts)
- n8n release notes: https://docs.n8n.io/release-notes/ (facts)
- n8n Webhook node: https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/ (facts)
- Rapid7, Ni8mare and N8scape: https://www.rapid7.com/blog/post/etr-ni8mare-n8scape-flaws-multiple-critical-vulnerabilities-affecting-n8n/ (facts)
- Rapid7 CVE-2025-68613: https://www.rapid7.com/db/vulnerabilities/cve-2025-68613/ (facts)
- Tenable CVE-2026-25049: https://www.tenable.com/cve/CVE-2026-25049 (facts)
