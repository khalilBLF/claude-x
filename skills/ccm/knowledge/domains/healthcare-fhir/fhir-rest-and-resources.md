# FHIR REST and resources: semantics that break integrations

> Read when: writing a FHIR client or server, building searches, transactions, PATCH, history sync or subscriptions, handling extensions and references, rendering narratives, migrating R4 → R5, or mapping HL7 v2 feeds to FHIR.

## Interactions and status codes
| Interaction | HTTP | Notes |
|---|---|---|
| read | `GET [base]/[type]/[id]` | `410 Gone` = deleted; `404` = unknown |
| vread | `GET [base]/[type]/[id]/_history/[vid]` | immutable; cacheable |
| create | `POST [base]/[type]` | `201` + `Location` (with version) + `ETag: W/"1"` |
| conditional create | `POST` + `If-None-Exist: identifier=sys|val` | `200` if one exists, `412` if several match |
| update | `PUT [base]/[type]/[id]` + `If-Match: W/"vid"` | client-assigned ids only if the server allows update-as-create |
| conditional update | `PUT [base]/[type]?identifier=sys|val` | upsert by search; `412` on multiple matches |
| patch | `PATCH` with JSON Patch (`application/json-patch+json`) or FHIRPath Patch (`Parameters`) | check server support in CapabilityStatement |
| delete | `DELETE [base]/[type]/[id]` | logical delete on most servers; history keeps versions |
| search | `GET [type]?...` or `POST [type]/_search` (form-encoded) | returns `Bundle.type = searchset` |
| history | `GET [type]/[id]/_history`, `[type]/_history?_since=` | sync and audit |
| operation | `[base]/$op`, `[type]/$op`, `[type]/[id]/$op` | `$validate`, `$everything`, `$expand`, `$export`, `$match` |
- Ask for the response you need: `Prefer: return=minimal | representation | OperationOutcome`.
- Errors come as `OperationOutcome` with `issue[].severity/code/diagnostics/expression`; surface `expression` (the FHIRPath of the bad element) to developers.
- `422 Unprocessable Entity` usually means profile/business-rule failure; `400` malformed; `409` version conflict on some servers; `412` failed `If-Match` or ambiguous conditional.
- Content type `application/fhir+json`; add `_format` only when headers cannot be set.

## Transactions vs batches
- `transaction`: all or nothing. The server processes entries in a fixed order (DELETE, then POST, then PUT/PATCH, then GET/HEAD), not in your array order, so a GET in the same transaction sees the writes.
- Internal references use `fullUrl: urn:uuid:<uuid>`; the server rewrites them to assigned ids. Conditional references (`Patient?identifier=sys|val`) inside a transaction resolve to exactly one match or fail.
- `batch`: independent entries, partial success, one response entry per request; check each `response.status`.
- Size: keep transactions bounded (hundreds of entries, not tens of thousands); use Bulk import or chunked batches for loads; a giant transaction locks a lot on most servers.

## JSON rules people miss
- No empty values: no `""`, `[]`, `{}`, or `null` (except the aligned nulls described below). Omit absent elements. Many servers reject empty strings.
- Primitive extensions and ids live in an underscore sibling: `"birthDate": "1970-03"`, `"_birthDate": {"extension": [...]}`. For arrays, `_given: [null, {extension}]` aligns with `given`.
- Decimals keep their precision: `1.50` and `1.5` are different in FHIR. Parse decimals as strings (or decimal types), not binary floats, when you store or re-emit.
- `id` is `[A-Za-z0-9\-\.]{1,64}`; business identifiers go in `identifier`, never in `id`.
- Dates: `date` (YYYY, YYYY-MM, YYYY-MM-DD), `dateTime` (partial allowed; if time given, offset required), `instant` (full, with offset). Store partial dates as text + precision, not as a padded timestamp.
- Choice types `value[x]` serialize as `valueQuantity`, `valueCodeableConcept`, …; exactly one per element.
- Narrative `text.div` is XHTML written by another system: sanitize (DOMPurify or server-side allowlist) before rendering, or render your own view from structured data. Unsanitized narrative is stored XSS.

## References
| Form | Example | Resolve by |
|---|---|---|
| relative | `Patient/123` | same server base |
| absolute | `https://other.example/fhir/Patient/9` | other server (auth may differ) |
| contained | `#med1` | `contained[]` of the same resource |
| bundle-local | `urn:uuid:...` | `entry.fullUrl` in the same Bundle |
| versioned | `Patient/123/_history/4` | vread |
| logical | `{ "identifier": {system, value} }` | search by identifier; may not resolve |
Write a single resolver that handles all forms and returns "unresolved" explicitly; code that assumes `Patient/<id>` breaks on the first contained medication.

## Search, precisely
- Token: value `system|code` (LOINC heart rate: `http://loinc.org|8867-4`), `|8867-4` for "no system", `sys|val` for `identifier`. Escape `|`, `,`, `$` with `\` inside values.
- String: default is case-insensitive starts-with (`name=mar` finds "Mark"); use `:exact` or `:contains` deliberately.
- Date prefixes: `eq`, `ne`, `gt`, `lt`, `ge`, `le`, `sa`, `eb`, `ap`; `date=2025-03` is the whole month as an implicit range.
- Reference: `subject=Patient/123`, chained `subject:Patient.identifier=sys|val`, reverse chained `_has:Observation:patient:code=...`.
- Modifiers: `:missing=true`, `:not`, `:in=<ValueSet url>`, `:text`, `:of-type` (identifier type).
- Shaping: `_include=Observation:patient`, `_revinclude=Provenance:target`, `_elements=id,code,value`, `_summary=count|true`, `_sort=-date`, `_count=100`.
- `total` is optional; `_total=accurate` can be expensive; do not drive UI pagination math from it.
- Unknown parameters are ignored by default on many servers (lenient handling): send `Prefer: handling=strict` while developing to catch typos that silently widen a search.
- Paging links may contain server state and expire; restart the search if a `next` link returns 410/404.

## Versioning and sync
- `meta.versionId` + `meta.lastUpdated` on every resource; keep both in your copy.
- Incremental sync: `GET [type]?_lastUpdated=gt<watermark>&_sort=_lastUpdated` (page fully, then advance watermark to the max seen) or `_history?_since=`. Deleted resources appear in history, not in search.
- Subscriptions: R4 had criteria-based subscriptions; R5 redesigned them around `SubscriptionTopic`; the Subscriptions Backport IG brings topic-based notifications to R4/R4B. Notifications can be lost: treat them as hints and re-query by watermark.

## R4 → R5 changes that break code (sample, check the diff pages for your resources)
- `CodeableReference` datatype replaces many `xCode` + `xReference` pairs (e.g. reasons on Encounter, medication on MedicationRequest).
- `Encounter.class` becomes `CodeableConcept` 0..*; Encounter status and location handling changed.
- Subscription, Consent and AuditEvent were restructured.
- R4B (4.3.0) only changed some domains (e.g. medication definition, evidence, subscription backport support); for common clinical resources, R4B models read R4 JSON. Python `fhir.resources` ships R5 by default and an `R4B` subpackage (no separate R4).
- R6: in ballot (6.0.0-ballot5 is the 2nd full ballot); it aims to make most Foundation/Base/Clinical resources normative. Do not target it in production until published and adopted by your partners.

## Extensions
- `extension: [{ url, value[x] }]`; complex extensions nest `extension` inside. The `url` is the identity; versions of extension definitions are in IGs.
- Keep unknown extensions when you read-modify-write a resource (round-trip), or you delete other systems' data.
- `modifierExtension` changes the meaning of the element that holds it. If you do not understand it, do not process the resource as normal: reject, quarantine or show a "cannot interpret" state.
- Define your own extensions under a URL you control, publish a StructureDefinition, and prefer existing IG extensions first.

## Status and clinical safety in code
- Filter `entered-in-error` everywhere (lists, charts, decision logic, exports to analytics).
- Observation `status`: `registered`, `preliminary`, `final`, `amended`, `corrected`, `cancelled`, `entered-in-error`, `unknown`; show non-final results as such.
- `AllergyIntolerance.verificationStatus` `refuted` and `Condition.clinicalStatus` `resolved` change meaning: never count them as active.
- Absent data: `dataAbsentReason` explains why; show "not recorded", not 0.

## HL7 v2 feeds (still common for ADT and labs)
- Map with the HL7 V2-to-FHIR IG concept maps rather than ad-hoc code; PID → Patient, PV1 → Encounter, OBR/OBX → DiagnosticReport/Observation, ORC/RXE → MedicationRequest.
- Use MSH-10 (message control id) + sending facility as the idempotency key; ACK only after durable storage.
- v2 timestamps may lack offsets: apply the sending facility's zone explicitly and record that assumption in Provenance.
- Handle escape sequences (`\F\`, `\S\`, `\T\`, `\R\`, `\E\`) and repeated fields; local codes (OBX-3) need ConceptMap translation to LOINC.

## Tests worth writing
| Test | Expectation |
|---|---|
| Transaction with `urn:uuid` Patient + Observation | Observation.subject points to created/matched Patient |
| Conditional create twice | one Patient |
| Resource with `_birthDate` extension round-tripped | extension preserved |
| Unknown `modifierExtension` | resource quarantined, not displayed as normal |
| `text.div` with `<img onerror>` | rendered sanitized |
| `Prefer: handling=strict` with typo param | 400 instead of silent wide search |
| Sync with deletions | deletions applied from `_history` |
