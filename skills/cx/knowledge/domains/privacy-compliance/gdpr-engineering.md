# GDPR mechanics in code (plus cookies, children, COPPA)

> Read when: the product has users in the EU/EEA (or targets them), builds consent banners, DSAR/export/erasure, vendor integrations, analytics, profiling or automated decisions, children's features, or must compare GDPR with Algeria's Law 18-07. Engineering guidance, not legal advice. Verified: 2026-12-21.

## GDPR vs Algeria 18-07 at a glance
| Topic | GDPR (Reg. 2016/679) | Algeria (18-07 as amended by 25-11) |
|---|---|---|
| Model | accountability (records, DPIA), no general prior filing | prior declaration to ANPDP for each processing, authorization for higher-risk ones |
| Legal bases | six, equal standing (art. 6) | express consent by default, with listed exceptions (art. 7) |
| Rights deadline | 1 month, extendable by 2 months with notice (art. 12(3)) | rectification/erasure 10 days (art. 35) |
| Breach to authority | 72 h (art. 33) | 5 days (25-11 art. 45 bis 8) |
| Transfers | adequacy, SCCs, other art. 46 tools, art. 49 derogations | ANPDP authorization + adequate protection (art. 44), derogations (art. 45) |
| DPO | only for listed cases (art. 37) | required for controllers (25-11 art. 41 bis) |
| Records | art. 30 records (with an SME exemption) | register (25-11 art. 41 bis 2) + automated operations log (41 bis 3) |
| Children | consent age 16, member states may lower to 13 (art. 8) | legal representative consent or judge authorization (art. 8) |
| Fines | up to EUR 10M/2% or EUR 20M/4% of worldwide turnover (art. 83) | criminal and administrative penalties in DA (see `algeria-18-07.md`) |
Build to the stricter column per feature; keep jurisdiction-specific values (deadlines, ages, texts) in config.

## Lawful basis per feature
| Feature | Usual basis | Engineering consequence |
|---|---|---|
| Account, orders, delivery | contract (6(1)(b)) | no consent checkbox needed; do not bundle marketing into it |
| Invoices, tax records | legal obligation (6(1)(c)) | erasure requests cannot delete them: restrict and keep minimal fields |
| Fraud prevention, security logs | legitimate interests (6(1)(f)) with a written balancing test | short retention, no reuse for marketing |
| Newsletter, marketing SMS | consent (6(1)(a)) (plus ePrivacy rules for electronic marketing) | per-channel opt-in, unsubscribe in every message |
| Analytics/ads cookies | consent (ePrivacy art. 5(3) for device access) | blocked until opt-in |
| Health, biometrics, religion (special categories) | explicit consent or another art. 9 condition | separate store, encryption, DPIA |
Store the basis per purpose in the data inventory; the export, deletion and register features read it.

## Valid consent in UI terms
- Freely given (no service-blocking unless necessary), specific (one toggle per purpose), informed (who, what, why, how long, rights), unambiguous (affirmative action; no pre-ticked boxes or "continue browsing" consent).
- Withdrawal as easy as giving (art. 7(3)): a persistent "privacy settings" link or icon that reopens the choices.
- The EDPB cookie banner taskforce (Jan 2023): most authorities consider a missing reject option at the same layer as "accept" a breach of ePrivacy art. 5(3); design that is obviously misleading (contrast, deceptive links) is assessed case by case.
- Record: subject/device id, purposes granted/denied, text version, timestamp, UI surface. Re-ask when purposes or vendors change.
- Digital Omnibus (data/GDPR/ePrivacy part; Commission proposal Nov 2025) is **not law** as of 2026-12-21: the Council adopted its negotiating mandate on 2026-10-21 (keeps the current personal-data definition; refusal re-ask after at least 4 months instead of the proposed 6; consent exemptions such as audience measurement and security; the Commission's art. 88b duty to honour browser consent signals was struck); Parliament has no position yet, so trilogues have not started. Build to today's ePrivacy art. 5(3) and GDPR; design the consent store so a "no re-ask for N months" rule is a config value.

## Data subject requests (DSAR) pipeline
```text
intake (form/email) -> verify identity (proportionate; logged-in channel preferred) -> classify (access, rectify, erase, restrict, port, object)
 -> run inventory-driven jobs per store/processor -> review exemptions (legal holds, others' data) -> deliver via secure channel -> close with evidence
```
- Access (art. 15): copy of the data + purposes, categories, recipients, retention, source, existence of automated decision-making. Include derived data (segments, scores), not only raw fields.
- Portability (art. 20): data the person provided, processed by consent or contract, in a structured, commonly used, machine-readable format (JSON/CSV).
- Erasure (art. 17): grounds include no longer necessary, consent withdrawn, objection, unlawful processing. Exceptions include legal obligations and legal claims. If you made the data public, take reasonable steps to inform other controllers.
- Restriction (art. 18): a flag that blocks processing except storage, honoured by every job.
- Objection (art. 21): absolute for direct marketing; profiling for marketing stops.
- Automated decisions (art. 22): decisions with legal or similarly significant effects (credit, hiring) need human review paths and explanations.
- Deadline 1 month from receipt; extension by 2 months for complex/numerous requests with notice within the first month. Track `received_at`, `due_at`, `extended_at` per request.
- Protect others: redact third parties' personal data in exports (support chats, shared documents).

## Processors and contracts (art. 28)
A processor contract must set subject matter and duration, nature and purpose, data types and categories of data subjects, and bind the processor to: documented instructions only; confidentiality of staff; art. 32 security; sub-processors only with authorization and the same terms; assistance with rights requests and with security, breach and DPIA duties; delete or return data at the end; audits and information.
Engineering side:
- Vendor register in the repo: name, role (processor/controller), data sent, region, DPA link/date, sub-processor list URL, transfer tool.
- Send minimum fields; pseudonymise ids; disable vendor "enrichment" features you did not assess.
- Offboarding a vendor: export, delete request, confirmation, key rotation.

## Records, DPIA, DPO
- Records of processing (art. 30): controller and processor versions; generate from the inventory. The under-250-employees exemption does not apply when processing is not occasional, risky, or includes special categories: most apps are not exempt.
- DPIA (art. 35) before high-risk processing: systematic monitoring (location tracking), large-scale special categories, profiling with significant effects, new tech like biometrics. Keep the DPIA next to the feature's design doc; revisit on change.
- DPO (art. 37): public authorities; core activities with large-scale regular and systematic monitoring; large-scale special categories.

## Breach (arts. 33-34)
- Notify the supervisory authority without undue delay and, where feasible, within 72 hours of awareness unless unlikely to result in a risk; document every breach even if not notified.
- Inform individuals without undue delay when the risk is high (encryption with uncompromised keys can remove that need).
- Engineering: detection (alerts on mass exports, unusual queries), scoping from inventory and access logs, a timeline doc started at minute zero, notice templates. Algeria in parallel: 5 days to ANPDP.

## International transfers
- Outside the EEA: adequacy decision, or standard contractual clauses (+ transfer impact assessment), or other art. 46 tools; art. 49 derogations only for occasional cases.
- Check the current status of any adequacy framework you rely on (e.g. EU-US Data Privacy Framework) at design time, and keep the transfer tool per vendor in the register so a change can be scoped in minutes.
- Algeria is not on the EU adequacy list as far as known: EU personal data sent to Algerian hosting needs SCCs or another tool; Algerian data sent to the EU needs ANPDP authorization. Both directions matter for Algerian companies serving the diaspora.

## Children
- GDPR art. 8: for information society services offered directly to a child on the basis of consent, the child must be at least 16 (member states may set 13-16); below that, consent by the holder of parental responsibility, with reasonable verification effort.
- COPPA (US, under-13s, services directed to children or with actual knowledge): the amended FTC rule took effect 23 June 2025 with compliance required by 22 April 2026; "personal information" now covers biometric identifiers (fingerprints, voiceprints, facial templates, gait, genetic data) and expressly government-issued identifiers; new "mixed audience" definitions.
- Product defaults for minors: no behavioural ads, no public profile or location sharing, limited data retention, simple-language notices, parental dashboard where relevant.
- Age assurance: neutral age gate (do not hint the "right" answer), no storing more identity data than needed to verify.

## Testing GDPR features
- Banner: e2e test that no third-party requests occur before consent and after rejection; consent persists; settings link reopens it.
- DSAR: seeded user with data in every store; export contains every inventory field flagged for export; erasure leaves no row with the subject id (except legal-hold tables, which are minimised).
- Restriction flag: background jobs skip restricted subjects (unit test per job).
- Vendor changes: CI fails when a new SDK appears in `package.json`/Gradle/Podfile without a vendor register entry.

## Sources
- https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32016R0679
- https://www.cnil.fr/en/edpb-adopts-final-report-outcome-cookie-banner-task-force
- https://osborneclarke.com/insights/digital-omnibus-reshapes-eu-cookie-rules-leaves-banner-fatigue-largely-intact
- https://www.federalregister.gov/documents/2025/04/22/2025-05904/childrens-online-privacy-protection-rule
- https://jst.sonatrach.dz/wp-content/uploads/2025/01/loi-18-07.pdf
- https://www.upgrowth.dz/journal-officiel/loi-25-11-delegue-protection-donnees-personnelles
- Council Digital Omnibus mandate (2026-10-21): https://iapp.org/news/a/eu-member-states-finalize-digital-omnibus-negotiating-stance ; cookie re-ask and art. 88b removal: https://ppc.land/eu-council-agrees-4-month-cookie-re-ask-wait-for-digital-omnibus-talks/
