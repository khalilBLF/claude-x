# Privacy and data-protection engineering

> Load when: code collects, stores, logs, shares or deletes personal data: sign-up forms, analytics and ad SDKs, cookie/consent banners, session replay, logs and traces, data exports, account deletion, retention jobs, vendor/processor integrations, children's accounts, audit trails, breach handling, personal data in LLM prompts/RAG, Global Privacy Control; GDPR/RGPD, Algeria Law 18-07 (amended by Law 25-11) and the ANPDP, CCPA/US state laws, EU AI Act, COPPA. Engineering guidance, not legal advice: name the legal question and send it to counsel. Skip when: auth mechanics (`../auth-identity/MODULE.md`), generic app security (`../security/MODULE.md`). Verified: 2026-12-21.

## Inspect first
1. Data map from code, not memory: grep models, migrations, forms and API schemas for `email|phone|tel|address|birth|dob|nin|national_id|passport|ip|lat|lng|device_id|photo|voice|health|salary`; list every table, log stream, analytics event, index, cache, vector store, backup and SDK that receives each field.
2. Whose data and where: countries (Algeria, EU, US states), age groups, hosting region of every store and processor (outside Algeria = transfer).
3. Consent today: what is collected before any choice, consent records (who, what, when, version), withdrawal path, GPC handling.
4. Vendors: analytics, error tracking, email/SMS, payment, support chat, LLM APIs, hosting; DPA status, sub-processors.
5. Deletion and export: a working path end to end, including logs, search, analytics, object storage, backups, processors?
6. Retention: TTL jobs, log platform retention, backup expiry.
7. Algeria: ANPDP declaration/authorization receipts per processing, DPO named, register of processing, operations log (Law 25-11). Read `algeria-18-07.md`.
8. Breach readiness: who decides, contact list, deadline clock (5 days ANPDP per Law 25-11 art. 45 bis 8; 72 h GDPR art. 33).

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Legal frame | Map each user group to its law: Algeria -> Law 18-07 as amended by Law 25-11 (JO n° 48, 24 July 2025); EU/EEA -> GDPR (+ AI Act for AI features); US -> state laws (opt-out, GPC), COPPA for children | multi-country: strictest common control in code, per-law differences in config |
| US opt-out signals | Honour `Sec-GPC: 1` / `navigator.globalPrivacyControl` in browser tags and server-side conversion APIs | none |
| Collection | Only fields with a named purpose; optional fields marked optional | legal obligation (invoicing, KYC) |
| Identifiers | Opaque internal ids; analytics on pseudonymous ids; never email/phone as keys or in URLs | |
| Non-essential cookies/SDKs | Off until opt-in; reject as easy as accept on the first layer | strictly necessary cookies need no consent |
| Logs/traces | Structured, allowlisted fields, redaction at the logger, 30-90 day retention | security/audit logs: longer, access-restricted |
| Retention | Per data category TTL in config, enforced by scheduled jobs | legal holds, accounting periods |
| Erasure | Hard delete or irreversible anonymization; propagate to every copy; backups expire or crypto-shred | records the law requires you to keep: restrict, do not erase |
| Rights deadlines | GDPR: 1 month (+2 for complex, with notice); Algeria: rectification/erasure 10 days (18-07 art. 35) | none shorter |
| Breach clock | Plan for 5 days to ANPDP (Algeria) and 72 h to the EU authority | |
| Hosting of Algerian users' data | In Algeria, or a documented transfer with ANPDP authorization (18-07 art. 44) | counsel confirms an exception of art. 45 |
| Children | Parental/legal representative consent flow before collecting minors' data (18-07 art. 8; GDPR art. 8: 16, or down to 13 by member state; COPPA under 13) | services not directed to children: age gate + no profiling |
| Audit | Append-only log of access to and changes of personal data (who, what, when, why) | |

## Rules
1. Keep a machine-readable data inventory (field, category, purpose, legal basis, retention, stores, processors) next to the schema, because every other duty (register, DSAR, deletion, breach scoping) is a query over it.
2. Collect a field only with a written purpose and use it only for that purpose, because purpose limitation and minimisation are in both 18-07 (art. 9) and GDPR (art. 5).
3. Load no analytics, ads, replay or chat SDK before the user's consent decision, and default consent signals to denied, because a script that runs first has already sent the data.
4. Record consent as an event (subject id, purposes, text version, timestamp, source, withdrawal), because you must prove it later and re-ask when text changes.
5. Never log request/response bodies, headers with tokens, or personal fields; log ids and redacted shapes, because logs are copied to many systems and kept longer than databases.
6. Keep personal data out of URLs, page titles, analytics event names and error messages, because those end up in access logs, referrers and third-party dashboards.
7. Encrypt sensitive categories (health, national id, biometric, precise location history) at field level with keys you can destroy, because that is the only workable erasure for backups and replicas.
8. Make deletion a workflow, not a `deleted_at` flag: per-system handlers (DB, files, search, cache, analytics, processors), retries, and a completion record without the erased data.
9. Run retention as code: scheduled jobs per category with metrics and alerts when they stop, because retention policies that only exist in documents never run.
10. Treat every vendor as a processor until shown otherwise: contract with processing terms (GDPR art. 28; 18-07 art. 39), sub-processor list, region, and send them the minimum, because their breach is your breach.
11. Do not send Algerian users' personal data to services abroad (analytics, LLM APIs, email) without transfer analysis and ANPDP authorization: 18-07 art. 44 requires it, art. 67 punishes it (1-5 years, 500,000-1,000,000 DA).
12. Gate personal data by role and log every read of sensitive records with a reason: Law 25-11 requires an automated operations log, and insiders are the common leak.
13. Build export and rectification paths into the product with identity verification proportional to the data: attacker DSARs are an exfiltration route.
14. Default children-facing features to off for profiling, ads and public profiles, and require verified guardian consent, because children's data carries the strictest rules everywhere.
15. When a rule's applicability is uncertain (e.g. Law 25-11 breach article scope), implement the stricter behaviour and flag the question to counsel in the PR, because over-compliance in code is cheap and reversible.

**Expert moves.**
- Start from data flows, not policies: every store, cache, trace tool and vendor on one diagram, each with retention, access and an erasure handler.
- Put owner metadata (`subject_id`, `tenant_id`, `retention_class`) on every row, file, chunk and vector at write time: erasure and retention become queries.
- Gate sharing at the exit, not only the banner: server-side conversion APIs and export jobs check consent/GPC too.
- Pseudonymise before prompts and analytics; call it pseudonymisation, never anonymisation (hashed emails are personal data).
- Crypto-shred what you cannot find: per-subject or per-tenant keys for sensitive fields and backups.
- Make consent and opt-out events append-only with text/policy version; proof beats policy.
- Classify each AI feature (AI Act tier, art. 22 decision, DPIA trigger) when the use changes, not when the model changes.
- Test privacy like features: Playwright with consent rejected and `Sec-GPC: 1`, erasure E2E, grep logs for fixture PII.

## Patterns
**Data inventory as code (TypeScript).**
```ts
export const PII = {
  'users.email':  { cat: 'contact',  purpose: 'account', basis: 'contract', retain: 'account+30d', export: true },
  'users.phone':  { cat: 'contact',  purpose: 'delivery', basis: 'contract', retain: 'account+30d', export: true },
  'orders.addr':  { cat: 'address',  purpose: 'delivery', basis: 'contract', retain: '10y-invoice',   export: true },
  'events.ip':    { cat: 'online-id',purpose: 'fraud',    basis: 'legit-interest', retain: '30d', export: false },
} as const; // CI: every column matching the PII regex must have an entry
```

**Redacting logger (pino).**
```ts
const log = pino({ redact: { paths: ['req.headers.authorization', 'req.headers.cookie', '*.password', '*.email', '*.phone', '*.nin'], censor: '[redacted]' } });
log.info({ userId: u.id, orderId: o.id }, 'order placed');   // ids, not people
```

**Consent before tags (Google consent mode v2).**
```html
<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}
gtag('consent','default',{ad_storage:'denied',analytics_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',wait_for_update:500});</script>
<!-- load gtag.js after this; on the user's choice: gtag('consent','update',{analytics_storage:'granted'}) -->
```

**Erasure orchestrator (outline).** `erasure_requests(id, subject_id, received_at, due_at, status)`; one `erasure_tasks` row per system (`db`, `s3`, `search`, `analytics`, `crm`, each processor); workers call each handler idempotently, store `done_at` + evidence id, retry with backoff; the request closes only when all tasks are done; the subject id is then replaced by a hash in the request record.

**Retention job (SQL).**
```sql
DELETE FROM login_events WHERE created_at < now() - interval '90 days';
UPDATE orders SET customer_name = NULL, phone = NULL, address = NULL, anonymized_at = now()
WHERE delivered_at < now() - interval '2 years' AND anonymized_at IS NULL;
```
Run in batches (`LIMIT` + loop) and export metrics (`rows_deleted`, `last_run_at`).

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Emails/phones visible in log platform | `console.log(req.body)`, ORM query logging with params, error messages with input | redaction at logger, allowlist fields, purge old logs |
| Analytics fires before the banner | tag loaded in `<head>` unconditionally | consent default denied + load after choice; test with network capture |
| "Deleted" user still searchable/emailed | soft delete only; search index, CRM, email list not updated | erasure workflow with per-system handlers |
| Backups resurrect deleted users | restores replay old data | backup expiry window or crypto-shredding; re-apply deletion log after restore |
| Session replay shows passwords/IDs | masking disabled or custom inputs | mask all text/inputs by default; block sensitive screens |
| GPC users still in ad audiences | Signal honoured in the banner only; CAPI/exports ignore it | Opt-out on the account, checked by every exit (`us-state-privacy-gpc.md`) |
| Personal data sent to LLM/analytics abroad | no transfer review | minimise/pseudonymise, local processing, ANPDP authorization, DPA |
| Marketing SMS/emails to non-consenting users | imported contact lists | consent per channel; 18-07 art. 37 opt-in (existing-customer email exception with opt-out) |
| Children sign up as adults | no age gate | neutral age gate, guardian consent flow, limited features |

## Security
Privacy depends on `../security/MODULE.md` controls; specific to personal data:
- Least privilege on PII tables (roles, row-level security); production data never raw in dev/staging (masked or synthetic).
- Field-level encryption for national ids, health, biometrics; KMS keys, per tenant or subject where erasure is by key destruction.
- DSAR exports only to the verified account channel; rate-limited; never full-data attachments to unverified addresses.
- Third-party scripts on pages with personal data: CSP, SRI, few vendors; they see the whole DOM.
- Breach: preserve evidence, scope via inventory and operations log, notify within deadlines, record decisions.

## Performance
- Redact at serialization by path (pino `redact`, structlog processors), not regex per line.
- Retention jobs: small batches off-peak; index the timestamp they scan.
- Consent/GPC checks are synchronous reads of a stored decision; never block first paint on a consent API.
- Audit logs: append-only, partitioned by month for cheap retention drops.

## Verify
| Check | Command | Verdict |
|---|---|---|
| PII in logs | run the e2e suite, then `grep -rEn "@[a-z0-9.-]+\.[a-z]{2,}|\b0[5-7][0-9]{8}\b" ./logs` (emails, Algerian mobiles) | 0 hits = PASS |
| Consent | Playwright: open site, capture requests before clicking; assert no requests to analytics/ads hosts; click Reject, reload, still none | PASS/FAIL |
| Erasure | create user with data in every store, request deletion, assert absence in DB, search, object storage, processors (sandbox) | PASS/FAIL |
| Export | DSAR export contains every inventory field marked `export` | PASS/FAIL |
| Retention | run jobs on seeded old rows; rows gone/anonymized; metrics emitted | PASS/FAIL |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain privacy-compliance` | no high findings |
| Gate | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` | PASS/FAIL |
State which legal points were checked by counsel and which remain assumptions.

## Review checklist
- [ ] New personal field has an inventory entry (purpose, basis, retention, export).
- [ ] No personal data in logs, URLs, analytics names, error messages.
- [ ] Non-essential scripts wait for consent; reject is one click.
- [ ] Deletion and export paths cover the new store or vendor.
- [ ] Vendor added: contract/DPA, region, transfer assessment (ANPDP authorization for Algerian data abroad).
- [ ] Retention job or TTL exists and is monitored.
- [ ] Sensitive fields encrypted; access logged with reason.
- [ ] Minors handled: age gate, guardian consent, no profiling.
- [ ] Algeria: processing declared to ANPDP or authorization filed; register updated.

## Go deeper
- `algeria-18-07.md`: open for Law 18-07 and Law 25-11 obligations mapped to engineering tasks: declarations, consent, rights deadlines, transfers, DPO, register, operations log, breach notice, ANPDP decisions, penalties, and what remains unverified.
- `gdpr-engineering.md`: open for GDPR mechanics in code: lawful bases, DSAR/erasure, processors and DPAs, records, DPIAs, breach 72 h, cookies/ePrivacy, Digital Omnibus status (not law; Council mandate 2026-10-21), children (GDPR art. 8, COPPA).
- `pii-logs-retention.md`: open for PII in logs, traces, analytics and replay; redaction, pseudonymisation and crypto-shredding; retention schedules; tamper-evident audit logs; test and staging data.
- `ai-features-privacy.md`: open for personal data in LLM prompts, provider terms and transfers, RAG/vector erasure, transcripts and memory, art. 22 and California ADMT, EU AI Act dates after the Digital Omnibus, DPIA triggers.
- `us-state-privacy-gpc.md`: open for US opt-out model, GPC header/JS/`gpc.json`, states and the Dec 2026 multistate GPC sweep, server-side conversion APIs, CCPA regulation dates, tests.

## Sources
- https://jst.sonatrach.dz/wp-content/uploads/2025/01/loi-18-07.pdf (Law 18-07, JO n° 34, 10 June 2018)
- https://www.upgrowth.dz/journal-officiel/loi-25-11-delegue-protection-donnees-personnelles
- https://cms.law/en/int/expert-guides/cms-expert-guide-to-data-protection-and-cyber-security-laws/algeria2
- https://www.gide.com/en/news-insights/protection-of-personal-data-focus-on-algerian-regulations/
- https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32016R0679
- https://www.cnil.fr/en/edpb-adopts-final-report-outcome-cookie-banner-task-force
- https://osborneclarke.com/insights/digital-omnibus-reshapes-eu-cookie-rules-leaves-banner-fatigue-largely-intact
- https://www.federalregister.gov/documents/2025/04/22/2025-05904/childrens-online-privacy-protection-rule
- https://www.w3.org/TR/2026/WD-gpc-20260924/
- https://www.whitecase.com/insight-alert/eu-ai-omnibus-enters-force-amending-ai-act
