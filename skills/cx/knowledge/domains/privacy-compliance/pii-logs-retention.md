# PII in logs and analytics, pseudonymisation, retention, audit logs

> Read when: setting up logging, tracing, error tracking, product analytics or session replay; writing retention or anonymization jobs; designing erasure for backups; building an audit/operations log (e.g. Algeria Law 25-11 art. 41 bis 3); creating test or staging data. Verified: 2026-12-21.

## Where personal data leaks in practice
| Channel | Typical leak | Control |
|---|---|---|
| App logs | `log(req.body)`, `log(user)`, exceptions with input values | allowlisted structured fields, logger-level redaction |
| HTTP access logs, proxies, CDN | PII in query strings (`?email=`, `?phone=`) | PII only in POST bodies or path-less tokens; strip query from logs where possible |
| ORM/DB query logs | bound parameters printed | disable param logging in prod; log query fingerprint only |
| Error tracking | request bodies, cookies, local variables, breadcrumbs | `sendDefaultPii: false` (Sentry default), `beforeSend` scrubbing, server-side scrubbing rules |
| Tracing | span attributes with emails, full URLs, SQL with literals | attribute allowlist in the collector; sanitize `db.statement` |
| Product analytics | event names/properties with names, phones, search text | pseudonymous ids, property allowlist, IP truncation |
| Session replay | text and inputs on screen | mask all text and inputs by default; block sensitive screens entirely |
| Search indexes, caches | emails/phones indexed for admin search | separate admin index with ACL; TTL on caches |
| LLM prompts/telemetry | customer messages sent to a third-party model and its logs | minimisation, pseudonymisation, vendor terms, transfer review |
| Support tools | exports and screenshots in tickets | retention on ticket attachments |

## Logging that cannot leak
- Log events, not objects: `{event: 'order.placed', orderId, userId, amountMinor}`. Never serialise ORM entities or request objects.
- Redact by path at the logger (pino `redact.paths`, Python structlog processor, Serilog destructuring policies); add a test that logs a fixture with every sensitive field and asserts none appears in output.
- Error messages: `Invalid phone format`, not `Invalid phone 0550123456`.
- Correlation: request id and pseudonymous user id are enough to debug; join to the person only inside the admin tool with an audited lookup.
- Log retention: 30-90 days for application logs, longer only for security/audit streams with restricted access. Set it in the log platform, not just in a policy document.
- Purging after a leak: delete or re-ingest affected indices, rotate exposed secrets, record what was purged and when.

```python
# structlog processor: drop or mask sensitive keys everywhere in the event dict
SENSITIVE = {"password", "email", "phone", "nin", "national_id", "address", "token", "authorization"}
def scrub(_, __, event):
    def clean(v):
        if isinstance(v, dict):
            return {k: ("[redacted]" if k.lower() in SENSITIVE else clean(x)) for k, x in v.items()}
        if isinstance(v, list):
            return [clean(x) for x in v]
        return v
    return clean(event)
```

## Pseudonymisation and anonymisation
- Pseudonymised data is still personal data for you, who hold the key (keyed hash, tokens, ids): it reduces risk, not obligations. CJEU *EDPS v SRB* (C-413/23 P, 2025-09-04): for a *recipient* with no means reasonably likely to re-identify, the same data may not be personal data; the assessment is per recipient and must be revisited as technology changes, and your notice at collection must still name the recipients. Engineering consequence: document per vendor what identifiers and joins it can reach; do not treat the ruling as permission to skip DPAs or notices.
- Keyed hashing for joinable analytics ids: `HMAC-SHA256(secret, user_id)` with the key in a KMS and rotated per period if linkage over time is not needed. Plain SHA-256 of an email or an Algerian phone number is reversible by enumeration (the space of mobile numbers is small).
- Anonymisation must stop re-identification by any reasonably likely means: aggregate (counts per region/week), suppress small cells (k >= 5-10), coarsen (age bands, 3-decimal coordinates or H3 cells, month instead of date), drop free text. Test by trying to re-identify a few known people.
- Tokenisation vault for national ids/IBAN-like values: the app stores tokens; a small service with strict access maps tokens to values.

## Erasure that includes backups
| Approach | How | Trade-off |
|---|---|---|
| Expiry | backups kept N days; deleted data disappears when the last backup containing it expires | simplest; document N in the privacy notice/register |
| Re-apply on restore | keep a deletion ledger (subject ids, hashed) and re-run deletions after any restore | must be part of the restore runbook |
| Crypto-shredding | encrypt each subject's sensitive fields with a per-subject data key; erasure = destroy the key | key management complexity; search/analytics on encrypted fields is limited |
Combine expiry with the deletion ledger in most products; use crypto-shredding for sensitive categories or long-lived archives.

```sql
CREATE TABLE subject_keys (subject_id bigint PRIMARY KEY, wrapped_dek bytea NOT NULL, destroyed_at timestamptz);
-- erasure: UPDATE subject_keys SET wrapped_dek = '\x'::bytea, destroyed_at = now() WHERE subject_id = $1;
-- every encrypted column of that subject (in DB, replicas, backups) becomes unreadable
```

## Retention schedule
| Data | Typical retention driver | Example setting (confirm with counsel) |
|---|---|---|
| Account profile | life of the account + short grace | delete/anonymise 30 days after closure |
| Orders and invoices | accounting/tax law | keep invoice fields for the legal period; anonymise delivery details earlier |
| Delivery addresses, phone on orders | delivery and disputes | anonymise after the dispute window |
| Login/security events | security investigations | 90 days-1 year, restricted |
| App logs | debugging | 30-90 days |
| Raw GPS tracks | operations, pay disputes | days to weeks; keep trip summaries |
| Marketing consent records | proof of consent | as long as the consent is used + limitation period |
| CVs/recruitment | hiring decision | end of process + a short period unless consent to keep |
| Drug-test results (Algeria, ANPDP decision of 25 Feb 2026 per Gide) | recruitment | 3 months |
Encode it: `retention.yml` (category -> duration -> action delete|anonymise) read by jobs; jobs emit `rows_affected` and `last_success_at`; an alert fires if a job has not succeeded in 2 periods.

## Audit and operations logs
What to record for each access to or change of personal data (fits GDPR accountability and the Law 25-11 operations log: reason, date, time, person, recipients):
```sql
CREATE TABLE pd_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor_id bigint NOT NULL, actor_role text NOT NULL,
  action text NOT NULL CHECK (action IN ('read','create','update','delete','export','share')),
  subject_id bigint, record_type text NOT NULL, record_id text NOT NULL,
  reason text NOT NULL, recipient text, request_id text,
  prev_hash bytea, row_hash bytea NOT NULL
);
REVOKE UPDATE, DELETE ON pd_audit FROM app_user;   -- append-only for the application role
```
- Tamper evidence: `row_hash = sha256(prev_hash || canonical_row)`; periodically anchor the latest hash outside the database (object storage with retention lock, or a separate account).
- Do not copy the personal data itself into the audit row; reference ids.
- Reads: log at the service layer for sensitive views (national id, health, exports), not every list query; require a reason code in admin UIs.
- Access to the audit log is itself audited; retention set by policy (security events often 1+ year).

## Test, staging and analytics copies
- No raw production personal data in dev/staging. Use synthetic data (Faker with Arabic and French locales) or a masked copy: deterministic masking keeps joins working (`email -> user123@example.test`, phone -> fake valid format).
- Masking happens inside production before export, never "copy then mask".
- Data warehouses get pseudonymous ids and coarse attributes; joining back to identity is an audited, rare operation.
- LLM evaluation datasets from support chats: scrub names, phones, addresses, order numbers first; keep the scrubber in CI with fixtures in Arabic, French and darja (Latin and Arabic script).

## Detecting PII before it ships
- CI grep on fixtures and snapshots for emails, Algerian mobiles (`0[5-7]\d{8}` / `\+213[5-7]\d{8}`), card-like numbers, national id patterns.
- Microsoft Presidio (MIT) or similar NER-based detectors for free-text fields in logs/analytics pipelines; tune for Arabic and French and measure false negatives on your own samples.
- The domain probes (`probes.json`) flag common code smells: logged bodies, `sendDefaultPii: true`, unmasked replay, PII in URLs, analytics without consent.

## Sources
- https://www.upgrowth.dz/journal-officiel/loi-25-11-delegue-protection-donnees-personnelles (operations log contents, art. 41 bis 3)
- https://www.gide.com/en/news-insights/protection-of-personal-data-focus-on-algerian-regulations/ (ANPDP decisions 2026)
- https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32016R0679
- CJEU C-413/23 P EDPS v SRB (2025-09-04), summary: https://www.cliffordchance.com/insights/resources/blogs/talking-tech/en/articles/2025/09/pseudonymized-data-after-edps-v-srb.html
