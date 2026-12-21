# Healthcare interoperability with HL7 FHIR

> Load when: code reads or writes clinical/administrative health data through HL7 FHIR (R4 4.0.1, R4B, R5): resources (Patient, Observation, Encounter, Condition, MedicationRequest, Bundle), REST search/transactions, profiles and IGs (US Core, IPS), SMART on FHIR app launch and backend services, Bulk Data `$export`, terminology (LOINC, SNOMED CT, ICD-10/ICD-11, UCUM, RxNorm, ValueSet/ConceptMap), Consent, AuditEvent, Provenance, HL7 v2/CDA to FHIR mapping; HAPI FHIR, Medplum, Firely SDK, `fhir.resources`, `fhirclient`, `fhirpath`, Inferno, Synthea. Engineering, not medical advice. Skip when: generic OAuth (`auth-identity`), general privacy law (`privacy-compliance`), DICOM imaging pixels (`computer-vision`). Pairs with: `auth-identity`, `privacy-compliance`. Verified: 2026-12-21.

## Inspect first
1. Version and profiles: `curl -s "$BASE/metadata" | jq '.fhirVersion, .rest[0].resource[].supportedProfile'`; which IG (US Core 9.0.0 or the version your partner certified: 6.1.0, 7.0.0, 8.0.1; IPS; a national IG) and which package version is pinned in code.
2. Models: are R4 and R5 types mixed? (Python `fhir.resources` default modules are R5; R4 servers need `fhir.resources.R4B`.) `grep -rn "fhir.resources\|@medplum/fhirtypes\|Hl7.Fhir.R" .`
3. Auth: `curl -s "$BASE/.well-known/smart-configuration" | jq '.code_challenge_methods_supported, .capabilities, .scopes_supported'`; app type (EHR launch, standalone, backend service).
4. PHI path: where resources are cached, logged, indexed, exported; which logs contain URLs with search parameters.
5. Identifiers: which `identifier.system` URIs identify patients (MRN per facility, national id), how duplicates and merges are handled.
6. Terminology: code systems used, versions, licences (SNOMED CT needs a licence), terminology server (`$expand`, `$validate-code`, `$translate`).
7. Writes: who writes what, versioning (`If-Match`), status workflows (`entered-in-error`), Provenance.
8. Test assets: validator in CI, Inferno test kits, synthetic data (Synthea); no real PHI in non-production.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| FHIR version | R4 4.0.1 for exchange with EHRs and national programs (US Core 9.0.0, SMART 2.2.0, Bulk Data 3.0.0 are R4-based) | R5 5.0.0 for greenfield internal stores when every partner speaks it; R6 is still in ballot (6.0.0-ballot5, "first full normative version" planned) |
| Server | HAPI FHIR JPA (Java, 9.0.1 on Maven Central, Dec 2026) or Medplum (TypeScript, 5.3.1) self-hosted; managed: Azure Health Data Services, Google Cloud Healthcare API, AWS HealthLake | EHR vendor's own FHIR API when you only integrate |
| Client libs | JS: `fhirclient` 3.0.2 (SMART), `@medplum/core` + `@medplum/fhirtypes` 5.3.1, `fhirpath` 6.0.0; Python: `fhir.resources` 8.4.0 (pydantic v2; use `R4B` subpackage for R4), `fhirclient` 4.4.0; .NET: Firely `Hl7.Fhir.R4` 6.10.0 | HAPI client in Java |
| Auth | SMART App Launch 2.2.0: authorization code + PKCE S256, v2 scopes (`patient/Observation.rs`), `openid fhirUser`; backend services with asymmetric `private_key_jwt` | |
| Bulk | Bulk Data Access 3.0.0 (`$export`, NDJSON) | small cohorts: paged search |
| Validation | HL7 validator CLI + IG package in CI; server-side `$validate` for inbound | |
| Ids | server logical id; business ids in `identifier[{system,value}]`; conditional create on identifier | |
| Concurrency | `If-Match: W/"<versionId>"` on update | |
| Multi-resource writes | `Bundle.type=transaction` with `urn:uuid:` fullUrls | `batch` when entries are independent |
| PHI search | `POST [base]/Patient/_search` (form body) | GET only with non-identifying params |
| Units | UCUM (`http://unitsofmeasure.org`) | |
| Test data | Synthea synthetic patients; Inferno for conformance (inferno_core 1.7.0, ONC g(10) kit 8.1.1, verified 2026-12) | |

## Rules
1. Pin FHIR version and IG package versions in config and code models; never parse R4 payloads with R5 models, because fields changed shape (e.g. `Encounter.class` is a Coding in R4, a CodeableConcept list in R5).
2. Every `Coding` carries `system` + `code` (+ `version` where it matters); compare on system+code only, never on `display` or `text`, because displays vary by language and server.
3. Follow `Bundle.link[relation=next]` URLs as opaque strings until absent; never build page URLs and never assume one page, because servers cap `_count` and `total` is optional.
4. Update with `If-Match` on the version you read and handle `412 Precondition Failed`, because clinicians and integrations edit the same records.
5. Never hard-delete clinical facts in production flows: set `status = entered-in-error` (or the resource's equivalent) and exclude those from displays and calculations, because downstream systems already copied them.
6. Preserve unknown `extension`s round-trip; treat an unknown `modifierExtension` as "cannot process safely" (reject or quarantine), because modifiers change meaning (e.g. negation).
7. Resolve references of every form: relative (`Patient/123`), absolute URL, contained (`#med1`), `urn:uuid` inside bundles, and logical (`identifier` only).
8. Keep PHI out of URLs, logs, metrics labels and error messages: POST `_search`, log resource type + logical id only.
9. Use SMART scopes as narrow as the feature (`patient/Observation.rs?category=...|laboratory`), check the granted `scope` in the token response, and degrade features when not granted.
10. Write an `AuditEvent` (or your own append-only audit) for every PHI read/write with who, what, when, why (purpose of use), and a `Provenance` for data imported from other systems.
11. Patient matching never merges on name + birth date alone: use identifier systems first, probabilistic `$match` second, human review for merges, and keep links reversible.
12. `instant` values carry a time-zone offset; `dateTime`/`date` may be partial (`2025`, `2025-03`): keep precision, never pad to midnight UTC.
13. Validate inbound resources against the declared profiles before storing; store the raw payload hash for disputes.
14. Health data is a special category everywhere (GDPR art. 9; national laws, see `privacy-compliance`): consent and purpose checks are enforced in code paths, not only in policy text.
15. Target the IG versions the counterparty's regulation or certification pins (CMS payer APIs: US Core 3.1.1/6.1.0, SMART 1.0/2.0, Bulk STU1; 2026 SVAP: US Core 9.0.0/USCDI v6), not "latest", and route parsing/validation by `CapabilityStatement.instantiates`/`supportedProfile` (`regulated-apis-2026.md`).

**Expert moves.**
- Read the CapabilityStatement and SMART configuration at startup and feature-flag by them (supported search params, `_include`, operations); do not hardcode a vendor's behaviour.
- "Must Support" in US Core means: if you have the data you must send it, and receivers must handle it being present; it is not "required". Handle `dataAbsentReason`.
- For lab results, the LOINC code is the meaning; units are UCUM-canonicalized before comparison (mg/dL vs mmol/L needs a conversion with the analyte's molar mass, so compare within units, convert only with a vetted table).
- Use `_elements`/`_summary` and `_include`/`_revinclude` to cut round trips; one `Patient/$everything` can be huge: page it.
- For sync, prefer `_lastUpdated=gt<watermark>` search or Subscriptions (topic-based, Backport IG for R4) over polling whole resources; keep the watermark per resource type.
- Terminology lives in a terminology server: `$expand` ValueSets for pickers, `$validate-code` at input, `$translate` with ConceptMaps for v2/local codes; cache with the ValueSet version.
- Run the official validator and Inferno in CI with synthetic data; a green self-written test against your own server proves nothing about interop.
- Know the clock: US payers owe Provider Access, Payer-to-Payer and Prior Authorization APIs from 2027-01-01 (CMS-0057-F; decisions in 72 h/7 days since 2026-01-01), Da Vinci CRD/DTR/PAS 2.1.0+ is the build target; EU EHDS patient-summary and ePrescription exchange is due March 2029.

## Patterns
**SMART EHR launch (browser, `fhirclient`).**
```ts
// launch.html: the EHR opens this with ?iss=...&launch=...
import FHIR from 'fhirclient';
FHIR.oauth2.authorize({ clientId: 'my-app', scope: 'launch openid fhirUser patient/Patient.r patient/Observation.rs',
  redirectUri: '/app.html' });          // PKCE handled by the library; server must advertise S256
// app.html
const client = await FHIR.oauth2.ready();
const obs = await client.request(`Observation?patient=${client.patient.id}&code=http://loinc.org|8867-4&_sort=-date`,
  { pageLimit: 0, flat: true });      // pageLimit 0 = follow every next link
```

**Conditional create + transaction (Python, R4 server).**
```python
import uuid, httpx
pid = f"urn:uuid:{uuid.uuid4()}"
bundle = {"resourceType": "Bundle", "type": "transaction", "entry": [
  {"fullUrl": pid, "resource": {"resourceType": "Patient",
     "identifier": [{"system": "https://hospital.example/mrn", "value": "A123"}]},
   "request": {"method": "POST", "url": "Patient", "ifNoneExist": "identifier=https://hospital.example/mrn|A123"}},
  {"resource": {"resourceType": "Observation", "status": "final",
     "code": {"coding": [{"system": "http://loinc.org", "code": "8867-4", "display": "Heart rate"}]},
     "subject": {"reference": pid}, "effectiveDateTime": "2026-12-19T09:30:00+01:00",
     "valueQuantity": {"value": 72, "unit": "beats/minute", "system": "http://unitsofmeasure.org", "code": "/min"}},
   "request": {"method": "POST", "url": "Observation"}}]}
r = httpx.post(BASE, json=bundle, headers={"Content-Type": "application/fhir+json", "Authorization": f"Bearer {tok}"}, timeout=30)
r.raise_for_status()
```
The server rewrites `urn:uuid` references to the created or matched Patient id.

**Optimistic update.**
```ts
const res = await fetch(`${base}/Condition/${c.id}`, { method: 'PUT', body: JSON.stringify(c),
  headers: { 'Content-Type': 'application/fhir+json', 'If-Match': `W/"${c.meta.versionId}"`, Authorization: `Bearer ${tok}` } });
if (res.status === 412) return reloadAndMerge();   // someone else changed it
```

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| `Unknown field 'class'` / wrong type on parse | R5 models on R4 data | version-pinned models (`fhir.resources.R4B`, `Hl7.Fhir.R4`) |
| Only 20-50 results shown | first page only | follow `next` links (`pageLimit: 0`) |
| Lab trend mixes tests | matched on display text | system+code matching; ValueSet membership |
| Edits silently lost | PUT without `If-Match` | optimistic locking, 412 handling |
| Deleted Observation reappears in partner system | hard delete | `entered-in-error` status flow |
| Patient names in proxy/access logs | GET search with `name=`/`identifier=` | POST `_search`; log ids only |
| 401 after launch on some EHRs | missing `aud` or PKCE plain | `aud` = FHIR base, PKCE S256 |
| `invalid_scope` | v1/v2 scope syntax mismatch | read `scopes_supported`; request v2 `.rs` or v1 `.read` accordingly |
| Times shifted by hours | `instant` without offset or partial date padded | keep offsets; keep partial precision |
| Validator errors on IG profile | wrong IG version/package | pin IG package; validate in CI |
| Duplicate patients | create without identifier check | conditional create, `$match` + review |
| Bulk export never finishes | polling too fast, ignoring `Retry-After` | honor 202/429 + `Retry-After`; resume by file |
| Payer/partner rejects valid-looking data | validated against US Core 9 while partner pins 6.1.0 (or reverse) | validate against the pinned package per partner |

## Security
Baseline in `security` and `auth-identity`; health-specific:
- Tokens: short-lived access tokens, refresh only with `offline_access` when needed; backend services sign client assertions with keys in a KMS; rotate via JWKS URL.
- Least privilege: v2 scopes per feature; server enforces compartments (patient can only reach own compartment).
- Logs and traces: redact resources; never log bearer tokens, `id_token`, or full Bundles.
- Break-glass access: separate flow, reason required, alert and review.
- Per-tenant encryption keys; backups follow the same retention and erasure rules.
- Narrative `text.div` is foreign XHTML: sanitize (DOMPurify) before rendering or it is stored XSS in clinician sessions.
- SMART `iss` from the launch URL is untrusted: allowlist FHIR bases before discovery or redirect.
- Inbound validation stops oversized/malicious payloads (resource count limits on transactions, max Bundle size, XML parser hardening if XML is accepted).

## Performance
- Search parameters must be indexed on the server (HAPI: search params + reindex job after adding custom ones).
- `_count` 50-200 per page, `_elements` for list views, `_include` instead of N+1 reads.
- Bulk: `$export` with `_type` and `_since`; stream NDJSON line by line; never load a whole file in memory.
- Cache terminology expansions by ValueSet URL + version; cache CapabilityStatement per server.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Profiles | `java -jar validator_cli.jar out/*.json -version 4.0.1 -ig hl7.fhir.us.core#<pinned, e.g. 9.0.0>` | 0 errors |
| Conformance | Inferno test kit for your IG/SMART flow against a sandbox | all required tests pass |
| SMART | discovery has `S256`; launch with wrong `state` → rejected | PASS/FAIL |
| Paging | seed 500 Observations; client returns 500 | PASS/FAIL |
| Concurrency | two PUTs with same version → one 412 | PASS/FAIL |
| PHI in logs | run e2e, `grep -rE "family=|given=|identifier=|birthdate=" logs/` | 0 hits |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain healthcare-fhir` | no high findings |
Say which tests ran against a vendor sandbox and which against a local server.

## Review checklist
- [ ] FHIR and IG versions pinned; models match the server version.
- [ ] Codings have system+code; no logic on display text.
- [ ] Paging followed; `entered-in-error` excluded.
- [ ] `If-Match` on updates; conditional create on identifiers.
- [ ] SMART: PKCE S256, `state` checked, narrow v2 scopes, granted scopes honored.
- [ ] No PHI in URLs/logs; POST `_search` for identifying params.
- [ ] AuditEvent/Provenance written; consent checked.
- [ ] Validator + Inferno in CI with synthetic data.

## Go deeper
- `fhir-rest-and-resources.md`: open for REST semantics (read/vread/history, conditional ops, transactions vs batch, PATCH), search pitfalls (chaining, modifiers, `_include`), R4 vs R5 changes that break code, R6 status, extensions, references, Subscriptions, HL7 v2 mapping notes.
- `smart-auth-bulk.md`: open for SMART App Launch 2.2 flows (EHR, standalone, backend services), scopes v1/v2, token response context, refresh, discovery, and Bulk Data 3.0.0 export polling.
- `terminology-consent-testing.md`: open for LOINC, SNOMED CT, ICD-10/ICD-11, UCUM, RxNorm, terminology operations, Consent and security labels, AuditEvent/Provenance design, and the testing toolchain (validator, Inferno, Synthea, Touchstone).
- `regulated-apis-2026.md`: open for US payer APIs under CMS-0057-F (dates, required standards, recommended IGs), Da Vinci CRD/DTR/PAS prior authorization, 2026 SVAP (USCDI v6, US Core 9.0.0), US Core ↔ USCDI map, and EU EHDS timelines.

## Sources
- https://hl7.org/fhir/6.0.0-ballot5/versions.html
- https://hl7.org/fhir/smart-app-launch
- https://www.hl7.org/fhir/smart-app-launch/app-launch.html
- https://hl7.org/fhir/smart-app-launch/scopes-and-launch-context.html
- https://hl7.org/fhir/us/core/
- https://hl7.org/fhir/uv/bulkdata/
- https://pypi.org/project/fhir.resources/
- https://www.cms.gov/newsroom/fact-sheets/cms-interoperability-and-prior-authorization-final-rule-cms-0057-f
- https://healthit.gov/blog/standards/advancements-in-health-it-oncs-2026-approved-svap-standards/
- https://health.ec.europa.eu/ehealth-digital-health-and-care/european-health-data-space-regulation-ehds_en
