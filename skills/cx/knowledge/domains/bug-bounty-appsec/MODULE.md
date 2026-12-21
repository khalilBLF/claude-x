# Bug bounty and application security testing (authorized only)

> Load when: hunting on a bug bounty or VDP program, reading a program policy or scope, planning recon or a test session, mapping tests to OWASP WSTG, scoring with CVSS 4.0, writing or improving a vulnerability report, handling a triage dispute or duplicate; or running the other side: a VDP/bug bounty program, `security.txt`, safe harbor, triaging incoming reports, CVE/GHSA publication. Skip when: fixing or reviewing your own code without an external program (`security`, its `vuln-classes-review.md`), CTF puzzles (`security/authorized-testing.md`). Pairs with: `security` (scope gate and safe-PoC table in `authorized-testing.md`), `auth-identity`, `api-design`, `privacy-compliance`. Verified: 2026-12-21.

## Inspect first
1. The scope gate in `../security/authorized-testing.md` section 1: authorization source, exact targets, exclusions, allowed techniques, markers, data rules, window, safe harbor. No document, no testing: NOT_RUN(skipped: no authorization).
2. The program page itself, read twice: in-scope assets with their asset type and max severity, out-of-scope list, "known issues"/"not accepted" list (missing headers, self-XSS, clickjacking on static pages, rate limits on non-auth endpoints are commonly excluded), reward table, severity method (CVSS 3.1, CVSS 4.0, Bugcrowd VRT, program table), rate limit and required header/User-Agent, test-account rules, disclosure policy.
3. Recent program activity: response/triage times, resolved report count, disclosed reports (patterns of what they accept and what they mark informative).
4. Your own tooling config: scope file loaded into the proxy (Burp/Caido/ZAP target scope with "drop out-of-scope requests"), scanner rate limits, OOB callback server you control.
5. Owner side: `/.well-known/security.txt`, `SECURITY.md`, GitHub private vulnerability reporting, intake mailbox/platform, SLA, who decides severity and payouts.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Method | OWASP WSTG v4.2 (stable; v5 in development) categories as the checklist, API Top 10 2023 for APIs | program specifies its own methodology |
| AI/LLM features | OWASP AI Testing Guide v1 (2025-11-26) as the checklist; program's AI section for what pays | jailbreaks and system-prompt leaks are usually "not accepted" unless they reach data or tools |
| Severity | the program's scale first; otherwise CVSS 4.0 Base (label CVSS-B), add Threat (E) only with evidence; Bugcrowd VRT 1.18+ also maps to CVSS v4 | |
| Traffic | manual through an intercepting proxy with scope enforcement; automation only if allowed, below the stated rate, with the required header | |
| Accounts | your own registered test accounts (two per role, two tenants), tagged as researcher accounts if the program says so | |
| OOB callbacks | a callback host you control (self-hosted interactsh server, Burp Collaborator) | public shared OOB servers only if the program allows third-party data flow |
| Proof | the minimum in the safe-PoC table (`../security/authorized-testing.md` section 3) | never escalate on real data without written permission |
| Report | one issue per report, reproducible by a stranger in under 10 minutes, impact stated from your evidence | program asks for chains |
| Owner side intake | `security.txt` (RFC 9116: `Contact` + `Expires` required) + `SECURITY.md` + GitHub private vulnerability reporting; safe-harbor wording (disclose.io templates) | regulated product: add a CVD policy that matches your EU CRA/sector duties |

## Rules
1. Out of scope is out of scope even when it is reachable, vulnerable and owned by the same company; report it only if the program says to, never test it.
2. Read the "not accepted" list before testing a class; a correct finding on an excluded class costs reputation (signal) on most platforms.
3. Stay inside rate limits and send the required identification header on every request, including scanners and scripts; no limit stated = human pace, and ask.
4. Use only your own accounts and data; the moment you see another person's data, stop, do not download or keep it, report with a general description.
5. Prove impact minimally, then stop: one boolean/time difference for injection, a version string, your callback for SSRF, your second account for IDOR. Never dump data, pivot, persist, or use the bug for gain.
6. Never submit a finding you have not reproduced yourself against the live in-scope target, including anything an LLM suggested; fabricated or speculative reports are closed and penalised.
7. Score what you showed, not the worst case you imagine: base metrics follow the evidence; scanner output is not a finding.
8. Keep a timestamped log of every request in scope testing (proxy history export) and clean up what you created.
9. Disclosure only through the program's process and timeline; no public write-up, tweet or talk before written permission.
10. Owner side: acknowledge fast (days, not weeks), triage against your own threat model, pay or close with reasons, credit researchers who want it, and fix the class, not just the instance.

**Expert moves.** (a) Pick programs by asset depth, not payout headline: a large authenticated app with roles and tenants beats ten marketing domains. (b) Build the role x object x verb matrix first (`../security/authorized-testing.md` section 2); most paid bugs are authorization gaps found by replaying requests across accounts, not exotic payloads. (c) Read JavaScript bundles and source maps served by in-scope hosts for routes, feature flags and API shapes; diff them between visits to see new features first. (d) Test state machines and limits (coupons, invites, trials, quotas) with parallel requests from your own account; race windows are common and low-noise. (e) Write the title as attacker position + action + impact; triagers decide severity from the first screen. (f) Under CVSS 4.0, XSS impact lands on the subsequent system (the victim browser: SC/SI), not VC/VI of the app, and reflected XSS needs active user interaction (UI:A) while stored is often passive (UI:P). FIRST's own v4.0 example with that exact vector (an XSS, CVE-2022-21830) scores 5.1 versus 6.1 in v3.1: expect lower numbers for client-side bugs and do not inflate them back. (g) On AI features, the paid bugs are data and tool impact (indirect prompt injection into your own content that exfiltrates to your callback, an agent calling tools on another account's objects), not clever jailbreak text. (h) Duplicates are a timing game: new features and new assets get the fresh bugs; old surface needs depth. (i) As an owner, publish a short "not accepted" list and examples of good reports; it cuts noise more than any filter.

## Patterns
**Scope file driving every tool.** Keep `scope.txt` (in-scope hosts/wildcards) and `out.txt` (exclusions) from the program page; filter every recon output through both before any active step:
```bash
subfinder -dL roots.txt -silent | grep -Ff scope-patterns.txt | grep -vFf out.txt > hosts.txt
httpx -l hosts.txt -silent -rl 5 -H "X-Bug-Bounty: <handle>" -o live.txt
nuclei -l live.txt -rl 5 -c 5 -etags dos,intrusive,fuzz -severity medium,high,critical -H "X-Bug-Bounty: <handle>"
```
Only when the program allows automated scanning; check each tool's `--help` for the installed version's flags. Wildcard roots only for `*.example.com` scopes.

**IDOR check with two accounts.** Capture account A's request for A's object; replay with B's session token; compare status and body; repeat for every verb and for ids in path, query, JSON body, GraphQL variables, and batch endpoints. Evidence: two requests, two responses, both accounts yours.

**CVSS 4.0 worked shapes** (compute the number in FIRST's calculator):
- Cross-tenant invoice read by any logged-in user: `CVSS:4.0/AV:N/AC:L/AT:N/PR:L/UI:N/VC:H/VI:N/VA:N/SC:N/SI:N/SA:N`.
- Stored XSS in a comment viewed by other users: `CVSS:4.0/AV:N/AC:L/AT:N/PR:L/UI:P/VC:N/VI:N/VA:N/SC:L/SI:L/SA:N`.
- SSRF reaching internal metadata (proved with your callback and a program-approved internal echo): VC on the vulnerable app low or none, SC/SI on internal systems per evidence.
More in `reports-cvss4.md`.

**Owner: `security.txt`.**
```
Contact: mailto:security@example.com
Contact: https://example.com/security/report
Expires: 2027-12-01T00:00:00.000Z
Policy: https://example.com/security/policy
Preferred-Languages: en, fr, ar
Canonical: https://example.com/.well-known/security.txt
```
Serve at `/.well-known/security.txt` over HTTPS; renew `Expires` before it lapses (less than a year ahead is recommended).

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Report closed "out of scope" | asset or vuln class excluded; tested a third-party SaaS | re-read scope and exclusions; ask the program before testing grey areas |
| Closed "informative" | no security impact shown (missing header, version banner, self-XSS) | show a realistic attacker path or do not submit |
| Duplicate | known issue or another hunter first | check disclosed reports and known-issues; hunt new features |
| Severity downgraded | impact speculative, CVSS inflated (PR:N when login needed, VC:H for one field) | score from evidence; explain each non-obvious metric |
| IP blocked or account banned | scanning above limits, no header, mass signups | throttle, identify, follow account rules; stop and contact the program |
| Triager cannot reproduce | missing steps, expired tokens, state-dependent setup | fresh-account steps, raw requests, exact versions, short video only if asked |
| Researcher threatens or demands payment (owner side) | no clear policy, slow responses | published policy, SLA, safe harbor, single contact, calm written replies |
| Flood of low-quality AI-generated reports (owner side) | no reproduction requirement; cash incentive for volume (curl suspended its bounty from 2026-02-01 over this) | require PoC against the current version, triage PoC-first, auto-close reports citing non-existent code |
| AI-feature report closed "informative" | jailbreak or prompt leak with no data or tool impact | show impact on your own data: callback exfiltration, cross-account tool call, cross-tenant RAG read |

## Security
- Legal: safe harbor covers good-faith testing within the program's terms only; local computer-misuse laws still apply. When the terms are ambiguous, ask the program in writing.
- Data: researcher machines hold session tokens and sometimes PII from accidents: encrypt the disk, delete after the report closes, redact tokens as `<TOKEN_A>` in reports.
- Tools: run scanners from your own infrastructure; this cloud sandbox's egress is proxied and is not an authorized testing origin unless the target is authorized and the program allows it.
- Never test production payment flows with real cards; use the program's test environment or stop at the step before payment.
- Owner side: triage in a private tracker or GHSA; do not paste researcher PoCs with live tokens into public issues.

## Performance
- Time-box recon (it is endless); spend most hours on one deep authenticated area per session.
- Automate the boring, safe parts (scope filtering, live-host checks, JS route extraction) and keep every active test manual.
- Owner side: measure time-to-first-response, time-to-triage, time-to-fix per severity; publish targets.

## Verify
| Check | Command / tool | Verdict |
|---|---|---|
| Authorization | scope gate written down from the program page | missing = NOT_RUN(skipped: no authorization) |
| Scope filtering | every target list filtered by `scope.txt`/`out.txt` before active tests | any out-of-scope host contacted = FAIL, stop |
| Rate compliance | tool flags (`-rl`, `-rate`, `--delay`) set below the program limit; proxy shows the header | PASS/FAIL |
| Finding reproduced | fresh session, steps followed exactly, twice | not reproduced = do not submit |
| Severity | FIRST CVSS 4.0 calculator vector pasted in the report, or program VRT entry | PASS |
| Cleanup | created objects deleted, test accounts noted | PASS/FAIL |
| Owner intake | `curl -s https://<site>/.well-known/security.txt` shows Contact and future Expires | PASS/FAIL |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain bug-bounty-appsec` | high hit = fix before use |
For the user's own app, prefer the local tools in `../security/authorized-testing.md` section 5 (`kit/api.mjs`, `kit/flow.mjs`) over live testing.

## Review checklist
- [ ] Written authorization and scope; exclusions loaded into every tool.
- [ ] Required header/User-Agent and rate limits applied to all traffic.
- [ ] Only own accounts and data touched; accidental data exposure reported, not kept.
- [ ] Minimal proof; no data dumping, pivoting, persistence or DoS.
- [ ] Report: clear title, CVSS 4.0 vector (or program scale), fresh-account steps, raw requests with redacted tokens, realistic impact, fix suggestion.
- [ ] Disclosure only through the program; nothing public without permission.
- [ ] Owner side: `security.txt` valid and unexpired, policy with scope, safe harbor, SLA, and CVE path.

## Go deeper
- `recon-and-methodology.md`: open for scope-respecting recon, WSTG category map with the highest-yield tests for SPAs/APIs/GraphQL/OAuth, LLM and agent features (prompt injection, exfiltration channels, tool authorization), session plans and notes.
- `reports-cvss4.md`: open for writing reports that get triaged fast, CVSS 4.0 metric-by-metric guidance with worked vectors, VRT mapping, duplicates, disputes and retests.
- `running-a-program.md`: open for the owner side: VDP vs bounty, policy and safe harbor, `security.txt`, triage workflow and SLAs, payouts, CVE/GHSA publication, EU CRA reporting duties, handling AI-generated noise.

## Sources
- https://owasp.org/www-project-web-security-testing-guide/
- https://www.first.org/cvss/specification-document
- https://www.rfc-editor.org/rfc/rfc9116
- https://digital-strategy.ec.europa.eu/en/policies/cra-reporting
- https://owasp.org/projects/api-security-project
- https://github.com/trailofbits/testing-handbook
- https://www.first.org/cvss/examples ; https://owasp.org/projects/ai-testing-guide ; https://github.com/bugcrowd/vulnerability-rating-taxonomy/releases
