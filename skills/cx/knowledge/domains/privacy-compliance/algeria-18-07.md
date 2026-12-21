# Algeria: Law 18-07 and Law 25-11 for engineers

> Read when: the product processes personal data of people in Algeria or is operated from Algeria: e-commerce, delivery, fintech, HR/attendance, health, education, apps with Algerian users; ANPDP declarations or authorizations; hosting or vendors abroad. Engineering mapping, not legal advice. Verified: 2026-12-21.from a copy of the JO text of Law 18-07 and secondary summaries of Law 25-11 (see "What I could not verify").

## The texts
- **Law n° 18-07 of 10 June 2018** on the protection of natural persons in the processing of personal data, JO n° 34 of 10 June 2018.
- **Law n° 25-11 of 24 July 2025** amending and supplementing it, JO n° 48 of 24 July 2025 (per a JO summary site; law firm guides give the same date).
- **Authority:** ANPDP (Autorité nationale de protection des données à caractère personnel), independent, installed in August 2022; law firms describe it as fully operational since August 2023. Law 25-11 adds regional audit/inspection poles (art. 27 bis).
- **Scope:** public and private operators established in Algeria, and processing that uses automated means located in Algeria even without an establishment (per Gide's summary).

## Obligations mapped to engineering work
| Text | Obligation | What to build or change |
|---|---|---|
| 18-07 art. 7 | Express consent, withdrawable at any time; exceptions: legal obligation, vital interests, contract performance or pre-contract steps, public-interest mission, legitimate interest not overriding the person's rights | per-purpose basis in the data inventory; consent events with withdrawal; no pre-ticked boxes |
| art. 8 | Child's data: consent of the legal representative or authorization of a competent judge | guardian consent flow; age question at sign-up; minors' accounts limited |
| art. 9 | Specified, explicit, legitimate purposes; adequate, relevant, not excessive; kept no longer than necessary (longer for history/statistics/science only with ANPDP approval) | inventory purpose + retention per field; retention jobs |
| art. 12-13 | Every processing needs a prior declaration to the ANPDP (or an authorization); declaration can be filed electronically, receipt within 48 h max, processing may start once received | ship a feature that creates a new processing only after the declaration receipt; keep receipt numbers in the register |
| art. 18 | Sensitive data (racial/ethnic origin, political, religious or philosophical opinions, union membership, health, genetic) prohibited except listed cases (explicit consent, law, ANPDP authorization, vital interests, made public, legal claims) | separate tables/encryption for health and genetic data; feature flags off until basis confirmed |
| art. 32 | Inform before collection: controller identity, purposes, recipients, mandatory vs optional answers and consequences, rights, transfers abroad | privacy notice in Arabic and French at the point of collection; mark optional fields |
| art. 34 | Access: confirmation, purposes, categories, recipients, the data and its origin, in intelligible form; manifestly abusive requests may be refused (burden on controller) | DSAR export job; request log with justification for refusals |
| art. 35 | Rectification/erasure/locking free of charge **within 10 days**; inform third parties who received the data; heirs may exercise the right | admin tooling to correct/erase fast; propagation to processors; SLA timer 10 days |
| art. 36 | Objection on legitimate grounds; objection to prospecting at any time | per-channel marketing opt-out; suppression list |
| art. 37 | Prospecting by automated calls, fax or email needs prior consent; email to existing customers for similar products allowed with easy opt-out; sender identity and valid contact required | consent per channel at collection; unsubscribe link and handling; treat SMS as needing consent unless counsel says otherwise |
| art. 38 | Technical and organisational security proportionate to risk | security baseline (`../security/MODULE.md`), encryption, access control |
| art. 39 | Processor with sufficient guarantees, contract: acts only on the controller's instructions, bound by security duties | contract/DPA with every vendor; vendor register |
| art. 40 | Professional secrecy, continuing after duties end | staff access policy, NDAs, least privilege |
| art. 44-45 | Transfer abroad only with ANPDP authorization and adequate protection in the destination; forbidden if it threatens public security or vital State interests; listed derogations (express consent, contract, legal claims, vital interests, public interest, international agreements) | hosting/vendor region review; no silent use of foreign SaaS (analytics, email, LLM APIs, crash reporting) for Algerian personal data; pseudonymise before export |
| 25-11 art. 41 bis, 41 bis 1 | Designate a data protection officer; communicate contact details to ANPDP; DPO advises, monitors, helps with DPIAs, liaises with ANPDP (ANPDP Decision n° 01 of 24 Dec 2025 specifies the role, per Gide) | DPO contact in privacy notice and register; route DSARs and incidents to them |
| 25-11 art. 41 bis 2 | Register of processing (controller and processor): contacts, purposes and legal basis, recipients including abroad, data categories, erasure deadlines where possible, security measures; paper or electronic; on request to ANPDP | generate it from the data inventory; version it |
| 25-11 art. 41 bis 3 | Automated operations log: reasons, date, time of operations, and where possible identity of the person and recipients; use limited to lawfulness checks, internal control, integrity/security, criminal proceedings; implementing conditions by regulation | access/audit log for reads and changes of personal data with actor, reason, time; protect and retain it (see `pii-logs-retention.md`) |
| 25-11 art. 45 bis 6 | Impact assessment before high-risk processing | DPIA template in the repo for features like biometrics, location tracking, profiling, large-scale sensitive data |
| 25-11 art. 45 bis 8, 45 bis 10 | Breach: notify ANPDP **within 5 days** of awareness (explain delays; information may come in stages); processor informs controller without delay; inform affected persons in clear terms when risk is high | incident runbook with a 5-day clock; breach record; templated notices in Arabic/French |

## ANPDP decisions worth knowing (per Gide's 2026 summary)
- Decision n° 01 of 25 Feb 2026: negative drug-test results in recruitment are health data; declaration regime; 3-month retention.
- Decision n° 02 of 4 Mar 2026: workplace video surveillance needs a prior declaration; purpose limited to safety of people and property; transparency and security duties.
- Decision n° 03 of 6 May 2026: biometric attendance control needs prior ANPDP authorization (not employee consent); retention limited to the employment period.
Engineering consequence for HR/attendance apps: biometric templates as a separate encrypted store, deletion at contract end, authorization reference stored with the feature config.

## Declarations in practice
- The filing is done through an online ANPDP account, then a physical filing at the ANPDP headquarters in Algiers (Gide). Keep each processing's receipt or authorization number, date and scope in the register.
- One processing = one purpose set. Adding a new purpose (e.g. marketing on delivery data, a new analytics vendor abroad) can mean a new or amended declaration: put a "privacy impact" checkbox in the PR template that triggers this question.
- Processing started before the authority existed had a one-year compliance window from its installation (art. 75).

## Penalties (Law 18-07, as listed in the JO text)
| Offence | Article | Penalty |
|---|---|---|
| Processing without consent where required (art. 7) | 55 | 1-3 years and 100,000-300,000 DA |
| Processing without declaration/authorization or with a false declaration | 56 | 2-5 years and 200,000-500,000 DA |
| Sensitive data without express consent outside legal cases | 57 | 2-5 years and 200,000-500,000 DA |
| Security/processor obligations (arts. 38-39) not met | 65 | 200,000-500,000 DA |
| Transfer abroad in breach of art. 44 | 67 | 1-5 years and 500,000-1,000,000 DA |
| Refusing rights without valid reason or failing notifications | 47 (administrative) | 500,000 DA fine by the ANPDP |
Administrative measures also include warning, formal notice, provisional or definitive withdrawal of the declaration receipt or authorization (CMS). Law 25-11 did not add specific penalties for missing DPO/register/log according to the JO summary; general measures apply.

## Related rules outside the data-protection law
- Cloud and hosting providers licensed in Algeria must host customer data on national territory (ARPT decision 48/SP/PC/ARPT/17, per CMS). This governs the provider, but it shapes where Algerian businesses can host compliantly.
- Cybercrime: Criminal Code arts. 394 bis-394 nonies (attacks on automated data systems) and Law 09-04 (ICT offences): relevant to breach response and security testing scope.

## Engineering playbook for an Algerian product
1. Inventory personal data (rule 1 in `MODULE.md`), mark sensitive categories (art. 18) and minors (art. 8).
2. Decide hosting: Algerian hosting for the main database, or file for transfer authorization with a documented assessment of the destination country's protection, human-rights respect, supervisory authority and security measures (the factors law firms list for 25-11).
3. Map every vendor (email/SMS gateways, analytics, crash reporting, maps/geocoding, LLM APIs, payment) to: data sent, region, contract, transfer authorization status. Remove or pseudonymise what is not needed.
4. File declarations/authorizations; name the DPO; generate the register from the inventory.
5. Build: privacy notice (Arabic/French) at collection, consent per purpose and channel, rights tooling with a 10-day SLA for rectification/erasure, operations log, retention jobs, breach runbook with a 5-day clock.
6. Re-check at every new feature that adds a purpose, a vendor, a data category or a transfer.

## What I could not verify (say so to the user)
- The full official text of Law 25-11 (JO n° 48) was not opened; article numbers and contents of 25-11 here come from a JO summary site (upgrowth.dz), CMS and Gide. Confirm against the JORADP text before quoting articles in legal documents.
- Scope of the 5-day breach notice: art. 45 bis 8 sits in Title V bis (processing for criminal-justice purposes) according to the JO summary, which notes the text does not settle whether it applies generally; CMS presents it as a general controller duty. Engineering default: meet 5 days for all breaches.
- Cross-border changes: the JO summary says arts. 44-45 are unchanged; CMS says 25-11 adds arts. 45 bis 13-14 (adequacy-type assessment, onward-transfer limits), which also sit in Title V bis.
- Date the law became enforceable: CMS cites both 14 February 2023 and August 2023; Gide says operational since August 2023.
- No deadline for the right of access was found in art. 34; ANPDP may have set one by decision.
- No digital age of consent is set in art. 8; how "child" is defined for this law was not verified.
- Implementing regulations for the operations log (25-11 art. 41 bis 3) and any log retention period were not found.
- Whether SMS marketing is covered by art. 37 (it names automated calls, fax and email) was not verified.
- ANPDP decisions listed above come from Gide's summary, not the decisions themselves.

## Sources
- https://jst.sonatrach.dz/wp-content/uploads/2025/01/loi-18-07.pdf (copy of JO n° 34, 10 June 2018)
- https://www.upgrowth.dz/journal-officiel/loi-25-11-delegue-protection-donnees-personnelles (summary of JO n° 48, 24 July 2025)
- https://cms.law/en/int/expert-guides/cms-expert-guide-to-data-protection-and-cyber-security-laws/algeria2
- https://www.gide.com/en/news-insights/protection-of-personal-data-focus-on-algerian-regulations/
- https://intervalle-technologies.com/en/insights/law-25-11-personal-data-protection-algeria-guide.html
