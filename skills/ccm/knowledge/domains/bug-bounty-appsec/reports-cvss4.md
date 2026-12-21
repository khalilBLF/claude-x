# Reports that get triaged, and CVSS 4.0 without inflation

> Read when: writing or reviewing a vulnerability report, choosing a severity, answering a triager, disputing a downgrade or duplicate, or scoring an incoming report as an owner. Verified: 2026-12-21.

## 1. Report anatomy (what the triager needs on screen one)
1. **Title**: `<class> in <endpoint/feature> lets <attacker position> <impact>`. Example: "BOLA in GET /api/v2/exports/{id} lets any logged-in user download other organizations' CSV exports".
2. **Summary** (2-3 sentences): asset, class with CWE id, who can exploit, what they get, your proof in one clause.
3. **Severity**: program scale or CVSS 4.0 vector + score + one line per non-obvious metric.
4. **Steps**: from fresh accounts; numbered; raw HTTP or curl with `<TOKEN_A>`/`<TOKEN_B>` placeholders; expected vs actual after each important step.
5. **Proof**: the minimal response excerpt (ids and field names of your own test data), screenshot description, timestamps.
6. **Impact**: realistic scope (all tenants? only users who click a link? needs a victim to be admin?), data classes exposed, preconditions. No "could lead to full compromise" without a shown path.
7. **Remediation**: concrete (scope query by `org_id`, validate `redirect_uri` by exact match, build reset links from a configured base URL) plus a regression test idea.
8. **References**: CWE, WSTG test id or category, OWASP Top 10:2025 / API Top 10 2023 id.

Anti-patterns that get reports closed: scanner dumps, "best practice" findings without impact, multiple unrelated bugs in one report, videos without text steps, demands or deadlines, speculative chains, impact claims about data you did not (and must not) access.

## 2. CVSS 4.0 metric by metric (Base)
| Metric | Values | Decide by | Common inflation |
|---|---|---|---|
| AV Attack Vector | N, A, L, P | where the attacker must be | N for a bug that needs a local app |
| AC Attack Complexity | L, H | must the attacker defeat a security measure (ASLR, unpredictable token) they do not control? | H/L confusion with AT |
| AT Attack Requirements | N, P | deployment/execution conditions outside attacker control: race window, on-path position, specific config | ignoring a needed race (AT:P) |
| PR Privileges Required | N, L, H | privileges on the vulnerable system before attack | PR:N when a free signup is required: free signup is still PR:L |
| UI User Interaction | N, P (passive), A (active) | does a victim have to do something? passive = normal browsing of attacker content; active = click, paste, accept | UI:N for stored XSS |
| VC/VI/VA | H, L, N | impact on the vulnerable system (the component with the flaw) | VC:H for one non-sensitive field |
| SC/SI/SA | H, L, N | impact on subsequent systems (other components, the user's browser, downstream services) | putting browser impact in VC/VI |
Labels: CVSS-B (base only), CVSS-BT (with Threat), CVSS-BE (with Environmental), CVSS-BTE. Exploit Maturity (E): A (attacked), P (PoC), U (unreported), X (not defined, treated as Attacked). Supplemental metrics (Safety, Automatable, Recovery, Value Density, Vulnerability Response Effort, Provider Urgency) add context and never change the score. Always compute with FIRST's calculator; paste the vector string.

## 3. Worked vectors (adjust to your evidence)
| Finding | Vector | Notes |
|---|---|---|
| Cross-tenant read of invoices by any user | `CVSS:4.0/AV:N/AC:L/AT:N/PR:L/UI:N/VC:H/VI:N/VA:N/SC:N/SI:N/SA:N` | VC:H if the exposed data is sensitive in bulk |
| Same, but write/delete | `.../VC:H/VI:H/VA:L/SC:N/SI:N/SA:N` | VA:L if deletion of some records |
| Reflected XSS needing a click | `CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:A/VC:N/VI:N/VA:N/SC:L/SI:L/SA:N` | browser is the subsequent system; FIRST's v4.0 example CVE-2022-21830 (an XSS) has this exact vector: 5.1 (6.1 under v3.1) |
| Stored XSS shown to other users | `CVSS:4.0/AV:N/AC:L/AT:N/PR:L/UI:P/VC:N/VI:N/VA:N/SC:L/SI:L/SA:N` | SC/SI:H only if it reaches admin actions you demonstrated |
| Race on single-use coupon | `CVSS:4.0/AV:N/AC:L/AT:P/PR:L/UI:N/VC:N/VI:L/VA:N/SC:N/SI:N/SA:N` | AT:P for the timing window |
| Unauthenticated SQLi (boolean proof only) | `CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N` | programs often accept the potential impact for SQLi; say you did not extract data |
| SSRF to internal network, callback proof | `CVSS:4.0/AV:N/AC:L/AT:N/PR:L/UI:N/VC:L/VI:N/VA:N/SC:L/SI:N/SA:N` | raise SC only with program-approved internal evidence |
| Password reset link poisoning (victim must click the link in a real email) | `CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:A/VC:H/VI:H/VA:N/SC:N/SI:N/SA:N` | demonstrated on your own account |
Programs on CVSS 3.1 or Bugcrowd VRT: map honestly (VRT has its own baseline priorities P1-P5; quote the VRT entry name). VRT 1.18 (2026-03) added CVSS v4 support and 1.16 (2025-06) the AI Application Security entries (prompt injection, model extraction, vector/embedding weaknesses, improper output handling); latest seen 1.19.1 (2026-07-08).
Expect lower numbers than v3.1 for client-side bugs: the same XSS dropped from 6.1 to 5.1 in FIRST's example because browser impact moved to SC/SI. Do not "fix" that by moving it back into VC/VI; triagers who know v4 will downgrade the whole report's credibility.

## 4. Triage conversations
- Respond with facts and fresh evidence, once, politely; never threaten disclosure.
- Downgrade disputes: point to the specific metric and the evidence for your value; accept the program's scale if it differs from CVSS.
- Duplicate: ask (politely) for the original's report id or date if the platform allows; you cannot see it otherwise. Learn the timing lesson.
- "Informative / won't fix": if you believe impact exists, add the missing attacker path; otherwise move on.
- Retest: verify the fix with the same minimal proof, also try the obvious bypass (other verb, other id location, other API version), report bypasses as new findings if the program prefers.

## 5. Owner side: scoring incoming reports
- Reproduce first in staging; assign CVSS-B from the reporter's evidence, then add Environmental for your deployment (asset criticality, compensating controls) to get CVSS-BE for internal priority; keep the bounty tied to the published scale.
- Look for the class: one IDOR usually means a missing scoping helper across many handlers (`security` rule 1); fix the pattern, then pay once per root cause as your policy says.
- Publish the advisory with the vector you settled on and credit the reporter if they agree.

## 6. Report template (copy and fill)
```markdown
## <Class> in <feature> lets <attacker> <impact>
**Asset:** https://app.example.com (in scope: "app.example.com", policy read 2026-12-19)
**Weakness:** CWE-639 Authorization Bypass Through User-Controlled Key
**Severity:** CVSS-B 4.0 <score> — CVSS:4.0/AV:N/AC:L/AT:N/PR:L/UI:N/VC:H/VI:N/VA:N/SC:N/SI:N/SA:N
- PR:L: any free account can call the endpoint.
### Steps (accounts A and B are mine)
1. As A, create export: `POST /api/v2/exports` -> id `exp_123`.
2. As B: `curl -H "Authorization: Bearer <TOKEN_B>" https://app.example.com/api/v2/exports/exp_123`
   Expected 404. Actual 200 with A's CSV.
### Impact
Any user can read any organization's exports by id; ids are sequential, so enumeration is trivial (not performed).
### Fix
Scope the lookup by the caller's org (`WHERE id = $1 AND org_id = $2`); add a cross-tenant test.
```

## Sources
- FIRST CVSS v4.0 specification and examples: https://www.first.org/cvss/specification-document , https://www.first.org/cvss/examples
- Bugcrowd VRT releases: https://github.com/bugcrowd/vulnerability-rating-taxonomy/releases
