# Running a VDP or bug bounty program (the owner side)

> Read when: the user owns a product and wants a vulnerability disclosure policy, `security.txt`, `SECURITY.md`, a bug bounty, a triage process for incoming reports, CVE/advisory publication, or has just received a report (possibly hostile or AI-generated). Verified: 2026-12-21.

## 1. VDP first, bounty later
| Stage | What | Ready when |
|---|---|---|
| VDP (no money) | policy page, `security.txt`, a monitored intake, safe-harbor language, acknowledgement and fix SLAs | anyone can tell you about a bug and knows they will not be sued for good-faith research |
| Private bounty | invited researchers on a platform, narrow scope, small reward table | you can fix highs within weeks and triage within days |
| Public bounty | open program, broader scope | the private phase stopped producing basic findings and your team keeps up |
Starting with a public bounty on an untested app produces a flood of duplicates and basic findings you could have found with a scanner and `security` module checks.

## 2. Policy page: sections that prevent disputes
1. **Scope**: exact hosts/apps/repos with environments; explicit out-of-scope (third-party services, staff, physical, other customers' data).
2. **Rules of engagement**: allowed testing, rate limit, required header/User-Agent, test-account process, no DoS, no social engineering, no data exfiltration, stop-and-report on PII.
3. **Not accepted** list with short reasons (missing headers without impact, self-XSS, logout CSRF, clickjacking on non-sensitive pages, SPF/DMARC opinions, rate limits on non-sensitive endpoints, version disclosure).
4. **Safe harbor**: you will not pursue legal action or support it for good-faith research within the policy; you consider such research authorized under anti-hacking and anti-circumvention laws to the extent you can; if a third party sues, you make it known the work was authorized. Base it on a maintained template (disclose.io) and have counsel review: point the user to their lawyer, do not draft final legal terms as authoritative.
5. **Disclosure**: coordinated, default window (for example 90 days or on fix), how researchers request publication, credit options.
6. **Rewards** (bounty only): table by severity, the severity method (CVSS 4.0, VRT, own table), duplicates rule (first valid report wins), one root cause = one reward (or say otherwise).
7. **Response targets**: first response, triage, fix by severity, and that you will keep the reporter updated.

## 3. `security.txt` (RFC 9116) and `SECURITY.md`
- Location `/.well-known/security.txt` over HTTPS (optionally `/security.txt` redirecting). Required: `Contact` (mailto, https, or tel; repeat for several), `Expires` (ISO 8601; keep it less than a year ahead and renew automatically). Recommended: `Policy`, `Preferred-Languages`, `Canonical`, `Encryption` (public key URL), `Acknowledgments`. You may OpenPGP-sign the file; if you do, keep the key current.
- `SECURITY.md` in each repo: supported versions table, how to report (GitHub private vulnerability reporting button or the intake address), what to expect and when.
- Turn on GitHub private vulnerability reporting for public repos; reports arrive as draft security advisories with a private fork for the fix.

## 4. Triage workflow
```
intake -> acknowledge (<= 2 business days) -> validate scope and duplicates -> reproduce in staging
      -> severity (CVSS-B from evidence; CVSS-BE for internal priority) -> owner team + due date
      -> fix (root cause + class sweep + regression test) -> verify (reporter retest if they wish)
      -> reward/credit -> advisory/CVE -> close with summary
```
- Reproduce with the reporter's steps on a staging copy; if you cannot, ask one specific question rather than closing.
- Class sweep: an IDOR or SSRF found in one handler usually exists in siblings; grep for the pattern and fix all (`security` module patterns, `vuln-classes-review.md`).
- Keep the conversation professional and written; one owner per report.
- Track metrics: time to first response, time to triage, time to fix per severity, duplicate rate, invalid rate.

## 5. Handling noise and AI-generated reports
Since 2025 maintainers report growing volumes of reports written by language models: plausible text, invented functions, line numbers that do not exist, PoCs that do not run. The cost is real: curl, one of the most-used libraries, suspended its paid bug bounty from 2026-02-01 because AI-generated reports buried the valid ones; removing the cash incentive was the lever. Policy tools that work:
- Require a reproducible PoC against the current released version; reports citing code that does not exist are closed as invalid without long discussion.
- Ask reporters to disclose AI assistance and to have verified every claim themselves.
- Canned, polite closures for the not-accepted list; rate-limit or ban repeat offenders per platform rules.
- Never let volume pressure you into paying for unverified claims.
- Triage order when flooded: reports with a runnable PoC against the current release first; then reports from researchers with accepted history; text-only "potential" reports last, answered with one templated request for a PoC.
- Decide early what your program pays for in AI features (prompt injection with data impact, tool authorization bypass) and what it does not (jailbreaks without impact, system-prompt disclosure, hallucinations), and publish it in the not-accepted list.
When Claude assists a hunter, the same standard applies to Claude: nothing gets submitted that was not reproduced against the live in-scope target.

## 6. Advisories, CVEs and duties
- GitHub Security Advisories: draft privately, collaborate in the temporary private fork, request a CVE from GitHub (a CNA), publish when fixed releases exist; affected ranges per ecosystem feed Dependabot and `npm audit`/`pip-audit`.
- Other CNAs: vendors that are their own CNA, or MITRE for others. One CVE per independent root cause.
- Credit the reporter in the advisory if they want it; respect anonymity requests.
- EU Cyber Resilience Act: since 2026-09-11 manufacturers report actively exploited vulnerabilities and severe incidents in their products with digital elements through ENISA's Single Reporting Platform: early warning within 24 h, notification within 72 h, final report within 14 days after a corrective measure is available (one month for severe incidents). A bug-bounty report is not automatically "actively exploited", but evidence of exploitation in the wild starts the clock. Flag to the user's legal/compliance owner; do not decide applicability yourself.
- Personal data exposed by the vulnerability may trigger data-protection notification duties (see `privacy-compliance`).

## 7. Hostile or extortion-style contacts
- Do not pay outside the program; do not negotiate under threat in real time.
- Validate the claim technically in staging; treat it as a real incident if valid (fix, rotate, notify).
- Keep all communication written; involve legal; point the person to the published policy once.
- If data was accessed beyond proof (dumps, downloads), it is an incident, not a bounty report: incident response and possibly law enforcement, per the user's counsel.

## 8. Program launch checklist
- [ ] Policy page live with scope, rules, not-accepted list, safe harbor, disclosure, response targets.
- [ ] `security.txt` valid, unexpired, auto-renewed; `SECURITY.md` in repos; GitHub private reporting on.
- [ ] Monitored intake with on-call rotation; templates for acknowledge, need-info, duplicate, not-accepted, resolved.
- [ ] Staging environment and test-account process for researchers.
- [ ] Severity method chosen and documented; reward table (if bounty) and budget.
- [ ] Advisory/CVE process rehearsed once; CRA/data-protection escalation contacts known.

## Sources
- RFC 9116 security.txt: https://www.rfc-editor.org/rfc/rfc9116
- EU CRA reporting obligations: https://digital-strategy.ec.europa.eu/en/policies/cra-reporting
- curl bug bounty suspension (2026-02-01): https://hackaday.com/2026/01/26/the-curl-project-drops-bug-bounties-due-to-ai-slop
