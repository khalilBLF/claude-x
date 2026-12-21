# Regulated health APIs: US payer and certification rules, EU EHDS

> Read when: building or integrating US payer APIs (Patient Access, Provider Access, Payer-to-Payer, Prior Authorization), ONC/ASTP-certified EHR APIs, Da Vinci electronic prior authorization (CRD, DTR, PAS), choosing which US Core / USCDI version to target, or planning EU EHDS exchange (patient summaries, ePrescriptions). Facts checked 2026-12-21 on cms.gov, healthit.gov, hl7.org and health.ec.europa.eu. Engineering, not legal advice.

## US payers: CMS Interoperability and Prior Authorization rule (CMS-0057-F)
Applies to Medicare Advantage organisations, Medicaid and CHIP programs, and QHP issuers on the federal exchanges.
| Obligation | Compliance date |
|---|---|
| Prior-authorization decisions within 72 h (expedited) and 7 calendar days (standard); QHP issuers on FFEs excluded | 2026-01-01 |
| Public prior-authorization metrics, first report | by 2026-03-31 |
| Patient Access API adds prior-authorization information (drugs excluded) | 2027-01-01 |
| Provider Access API | 2027-01-01 |
| Payer-to-Payer API | 2027-01-01 |
| Prior Authorization API | beginning 2027-01-01 |

Required standards per API (CMS "APIs and supporting IGs" page):
| API | Required |
|---|---|
| Patient Access | FHIR 4.0.1, USCDI v1/v3, US Core 3.1.1 or 6.1.0, SMART App Launch 1.0.0/2.0.0, OpenID Connect Core 1.0 |
| Provider Access | same base + Bulk Data Access STU1 |
| Payer-to-Payer | same base + Bulk Data STU1 + SMART backend services (2.0.0) |
| Prior Authorization | FHIR 4.0.1, US Core 3.1.1 or 6.1.0, SMART 1.0.0/2.0.0 |
Recommended IGs: CARIN Blue Button 2.0.0/2.1.0, Da Vinci PDex 2.0.0/2.1.0, PDex US Drug Formulary 2.0.1/2.1.0, Da Vinci CRD/DTR/PAS 2.0.1/2.1.0. The 2.0.x versions derive from standards that expired on 2026-01-01: build on 2.1.0. The proposed CMS-0062-P additionally recommends FAST Security 3.0.0, Da Vinci ATR List 2.1.0 (Provider Access attribution) and CDex 2.1.0 (Prior Authorization attachments). HIPAA enforcement discretion: a FHIR-based prior-authorization API that does not use X12 278 will not be pursued for that FHIR process.

Engineering consequences:
- Provider Access and Payer-to-Payer are bulk-shaped: Group-level `$export` over an attributed member list (ATR), backend-services auth, `_since` incremental pulls. Size for millions of NDJSON lines, not paged search (`smart-auth-bulk.md`).
- Payer-to-Payer is opt-in and covers claims and encounters (no provider remittances or cost sharing), USCDI data and non-drug prior authorizations with a date of service within five years; Provider Access is opt-out and needs a member-to-provider attribution process. Model opt-in/opt-out and attribution as data with history, not UI flags.
- Prior-authorization status, decision dates and denial reasons must be queryable per member: store them as first-class resources (ClaimResponse / Da Vinci PAS profiles), not as PDF letters.
- Two US Core baselines coexist in the regulation (3.1.1 and 6.1.0) while certified EHRs move on (below): negotiate the profile version per partner and validate against that package, never "latest".

## Da Vinci electronic prior authorization flow
1. **CRD** (Coverage Requirements Discovery): the EHR calls the payer's CDS Hooks service on `order-select`/`order-sign` (and appointment/encounter hooks); cards say whether prior auth or documentation is needed and can launch DTR.
2. **DTR** (Documentation Templates and Rules): fetch the payer Questionnaire, prefill with CQL against the EHR's FHIR data, clinician completes the rest; the QuestionnaireResponse travels with the request.
3. **PAS** (Prior Authorization Support): submit a FHIR `Claim` (preauthorization use) via `Claim/$submit`, receive `ClaimResponse`; intermediaries may translate to X12 278 behind the scenes; pended requests are followed up with `$inquire` or Subscriptions.
Test each leg separately: CRD with a CDS Hooks sandbox, DTR with sample Questionnaires + CQL, PAS against the reference server, then end to end.

## ONC/ASTP certification (EHR developers)
- 2026 SVAP (posted 2026-06-30; developers may use from 2026-08-29): USCDI v6, US Core 9.0.0 (June 2026), C-CDA 5.0.0, Da Vinci CRD 2.2.1, DTR 2.2.0, PAS 2.2.1 for the HTI-4 electronic prior authorization criteria §170.315(g)(31)-(33).
- US Core ↔ USCDI: v1 → 3.1.1 / 4.0.0, v2 → 5.0.1, v3 → 6.1.0, v4 → 7.0.0, v5 → 8.0.1, v6 → 9.0.0.
- US Core 9.0.0 vs 8.0.x touches immunization status reasons, screening assessments, lab/report DiagnosticReport profiles and several ValueSets (breaking for strict validators); the current build already adds Appointment, DeviceRequest, ImagingStudy, MedicationAdministration, NutritionOrder profiles: do not code against the CI build.
- Practical rule: a certified EHR may expose 6.1.0, 7.0.0, 8.0.1 or 9.0.0 profiles depending on its certification cycle; read `CapabilityStatement.instantiates` / `supportedProfile` and route parsing and validation by profile version.

## EU: European Health Data Space (EHDS)
- Regulation published 2025-03-05, in force 2025-03-26; the Commission adopts key implementing acts by March 2027.
- Primary use (care): cross-border exchange of patient summaries and ePrescriptions/eDispensations in all Member States by March 2029; medical images, lab results and hospital discharge reports by March 2031.
- Secondary use (research, policy): most categories (e.g. EHR data) from March 2029; the rest (e.g. genomic data) from March 2031; third countries may join HealthData@EU from March 2035.
- Engineering consequence: model the patient summary on the International Patient Summary (IPS) FHIR IG and keep provenance, consent/opt-out and access logs per data category now; formats will be fixed by the implementing acts, so isolate the export layer.

## Checklist
- [ ] Each partner's regulation pins which IG versions apply; the client validates against that package.
- [ ] Payer APIs: bulk-capable, opt-in/attribution modelled, prior-auth status queryable, X12 278 bridge documented.
- [ ] Da Vinci legs tested separately and end to end; CDS Hooks latency budget met at order-sign.
- [ ] EU: IPS-shaped summary, per-category consent and logs, export layer isolated from storage.
