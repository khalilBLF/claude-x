# Terminology, consent, audit and FHIR testing

> Read when: choosing or validating clinical codes (LOINC, SNOMED CT, ICD-10/11, UCUM, RxNorm/ATC), calling terminology operations, enforcing consent and sensitivity labels, designing AuditEvent/Provenance, or setting up validation and conformance testing with synthetic data.

## Which code system for what
| Need | System | FHIR `system` URI | Licence/notes |
|---|---|---|---|
| Lab tests, vital signs, survey questions | LOINC | `http://loinc.org` | free under the LOINC licence (Regenstrief); keep the LOINC version |
| Clinical findings, problems, procedures, body sites | SNOMED CT | `http://snomed.info/sct` | affiliate licence from SNOMED International; free in member countries, check yours; edition/version in `version` (`http://snomed.info/sct/<module>/version/<yyyymmdd>`) |
| Diagnosis classification for statistics/billing | ICD-10 (WHO) / ICD-10-CM (US) | `http://hl7.org/fhir/sid/icd-10` / `http://hl7.org/fhir/sid/icd-10-cm` | classifications, not clinical terminologies; ICD-11 is WHO's current revision (in effect since 2022) but national adoption varies |
| Units of measure | UCUM | `http://unitsofmeasure.org` | case-sensitive codes: `mg/dL`, `mmol/L`, `Cel`, `/min`, `kg`; annotations in braces (`{beats}/min`) are ignored for conversion |
| Medications (US) | RxNorm | `http://www.nlm.nih.gov/research/umls/rxnorm` | elsewhere: national drug databases; ATC for classification |
| Administrative codes | HL7 terminology | `http://terminology.hl7.org/CodeSystem/...` | e.g. observation-category, v3-ActReason |
Rules of thumb:
- Record clinically with the richest system (SNOMED CT, LOINC); derive classifications (ICD) by maps for reporting. Never store only the ICD code if the source had a finer code.
- `Coding.display` is for humans; logic uses system + code (+ version when meaning changed between versions).
- Several codings in one CodeableConcept are synonyms from different systems (e.g. local code + LOINC); mark the user-selected one with `userSelected: true`.
- Free text goes in `CodeableConcept.text`; do not invent codes for free text.

## Terminology operations
| Operation | Use |
|---|---|
| `ValueSet/$expand?url=...&filter=dia&count=20` | type-ahead pickers; cache by ValueSet URL + version + filter |
| `ValueSet/$validate-code` | input validation at the API boundary |
| `CodeSystem/$lookup` | display, designations (translations), properties |
| `CodeSystem/$subsumes` | is A a kind of B (SNOMED hierarchy) |
| `ConceptMap/$translate` | local/v2 codes → LOINC/SNOMED, SNOMED → ICD-10 |
- SNOMED implicit ValueSets with ECL let you express "all descendants of X" without maintaining lists (`http://snomed.info/sct?fhir_vs=ecl/<<` + concept id, URL-encoded).
- Run your own terminology server for production (e.g. Snowstorm for SNOMED, HAPI's terminology services, or a commercial one). Public test servers such as `tx.fhir.org` are for development and validation only: never send PHI-derived queries there.
- Translations: request designations in the user's language (Arabic, French) where the edition provides them; fall back to the original display, never machine-translate codes silently into stored data.
- Unit conversion: use a UCUM library (NLM's `ucum-lhc` in JS) for unit algebra; conversions between mass and molar units need the analyte (molar mass), so keep them in a vetted table per LOINC code.

## Consent and sensitivity
- Model consent as data (FHIR `Consent`): who (patient), what categories/resources/periods, to whom (actors), purpose, permit/deny provisions. R5 restructured Consent (decision + provisions); map carefully if both versions are in play.
- Enforce at one choke point: every read path (REST handlers, exports, analytics jobs, search indexes) calls `decide(subject, requester, purpose, resource)`; no "fast path" that skips it. Cache decisions briefly; invalidate on Consent change.
- Label sensitive data at ingest: `meta.security` with confidentiality (`http://terminology.hl7.org/CodeSystem/v3-Confidentiality`: `N` normal, `R` restricted, `V` very restricted) and sensitivity categories (mental health, sexual health, substance use, genetics). Filtering by label is cheaper and safer than re-deriving sensitivity at read time.
- Purpose of use travels with the request (`http://terminology.hl7.org/CodeSystem/v3-ActReason`: `TREAT` treatment, `ETREAT` emergency treatment/break-glass, `HPAYMT` payment, `HRESCH` research). Break-glass requires a reason, raises an alert, and is reviewed.
- Minors and proxies: `RelatedPerson` + policy per jurisdiction (adolescent confidentiality differs by country); never infer guardian rights from a shared address or phone.
- Research/analytics: de-identify or pseudonymize before export; dates shifted per patient consistently; small cells suppressed in aggregates. Legal bases and retention are in `privacy-compliance`.
- Retention vs erasure: medical-record retention laws usually override erasure requests; restrict processing and document, do not delete silently.

## AuditEvent and Provenance
**AuditEvent** for every access to PHI (read, search, export, print) and every change:
- `recorded`, `action` (C/R/U/D/E), `outcome`, agent(s) with `requestor = true` for the human or client, the client app id, network address, `purposeOfUse`, and `entity` references to the resources touched.
- For searches, store the query with identifying parameter values hashed or removed; store the list of returned resource ids (or a hash of it) so you can answer "who saw this record".
- Keep audit storage append-only and separate from clinical data, with its own retention; IHE Basic Audit Log Patterns (BALP) profiles give a ready shape.
- Patients may have a right to see who accessed their record: design the query (by patient compartment) from day one.

**Provenance** for data you did not author:
- `target` (resources created/updated), `recorded`, `agent` (who/onBehalfOf: the sending system and organization), `entity` (source document, v2 message id, CDA id), `activity`.
- Write it in the same transaction as the imported resources (`_revinclude=Provenance:target` then explains any record).

## Testing toolchain
| Tool | Use | Command / note |
|---|---|---|
| HL7 FHIR Validator CLI | profile + terminology validation | `java -jar validator_cli.jar bundle.json -version 4.0.1 -ig hl7.fhir.us.core#9.0.0` (or the partner's pinned version); `-tx n/a` for offline runs (skips terminology checks: say so) |
| Inferno (`inferno_core` 1.7.0) + test kits | conformance for US Core, SMART App Launch, Bulk Data, ONC g(10) (kit 8.1.1) | run the kit locally (Docker) against your server or sandbox |
| Synthea | synthetic patients as FHIR bundles | `./run_synthea -p 100` then load bundles as transactions; realistic but not real |
| SMART launcher / vendor sandboxes | launch flows end to end | client ids differ per environment |
| Touchstone | scripted interoperability tests (TestScript) | for multi-party testing events |
| Your server's `$validate` | inbound checks in staging | compare with the CLI validator results |
Testing rules:
- Round-trip tests: parse → serialize preserves decimals (`1.50`), primitive extensions (`_birthDate`), unknown extensions, contained resources.
- Profile tests per IG version in CI; upgrading an IG is a migration with its own diff review.
- Golden files per partner (one anonymized/synthetic message per feed type), validated nightly against their latest spec.
- Load tests on the search paths your UI uses, with realistic `_count` and `_include`.
- No production PHI in dev, CI, screenshots, logs or LLM prompts; synthetic data or properly de-identified extracts with approval.

## Checklist before go-live with a partner
- [ ] CapabilityStatement reviewed; required search params indexed.
- [ ] Profiles validated with the partner's IG version; must-support elements handled.
- [ ] SMART registration per environment; discovery-driven endpoints.
- [ ] ConceptMaps for every local code system; unmapped codes queued, not dropped.
- [ ] Consent and sensitivity filters on every read path including exports.
- [ ] AuditEvent and Provenance written; audit queries per patient work.
- [ ] Inferno/validator runs attached to the release.
