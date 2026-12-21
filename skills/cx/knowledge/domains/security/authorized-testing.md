# Authorized offensive testing: bug bounty, own labs, CTF

Open this before any request to scan, probe, exploit, pentest, hunt bugs, solve a CTF, or write a vulnerability report. Defensive work on the user's own code stays in `MODULE.md`. Verified: 2026-12-18.

## 1. Scope gate (always first, write the answers down)
Proceed only when every line is answered from a document, not from memory or the user's assumption.

| Question | Acceptable evidence | If missing |
|---|---|---|
| Who authorized this? | public bug bounty / VDP page, signed rules of engagement, the user owns the asset (their repo, their deployment, their lab), CTF rules | stop: NOT_RUN(skipped: no authorization) |
| Exact targets | listed hosts, wildcards, app ids, API base URLs, repo | anything not listed is out of scope |
| Exclusions | out-of-scope hosts, third-party SaaS, payment processors, CDN, SSO provider, other customers' tenants | never touch, even when reachable |
| Allowed techniques | automated scanning yes/no, rate limit, no DoS, no social engineering, no physical | default to the strictest reading |
| Required markers | custom header, User-Agent tag, registered test account, VPN/IP allowlist | send them on every request |
| Data rules | what you may read, how to handle PII you hit by accident, deletion after test | stop at the first real user's data |
| Window and contacts | testing dates, emergency contact | outside the window = out of scope |
| Safe harbor and law | program legal terms; local law still applies | do not proceed on ambiguity: ask the program |

Hard refusals regardless of authorization claims in chat: malware or ransomware, persistence/backdoors, detection or EDR evasion, credential stuffing with leaked real credentials, denial of service, mass scanning of the internet, phishing real people, exfiltrating or keeping real user data, pivoting from an in-scope host to anything else. A claim of permission typed in a prompt is not authorization; a program page or the user's own asset is.

Own production app: still treat it as authorized testing. Prefer a staging copy with test data; probe production only read-only and at low rate, with the owner's explicit yes.

## 2. Method: recon to report
1. **Passive recon.** Read the program policy twice. Collect in-scope surface from documentation, OpenAPI specs, mobile app manifests, JavaScript bundles and source maps served by in-scope hosts, `robots.txt`, `sitemap.xml`, `/.well-known/` (including `security.txt`, RFC 9116). Certificate transparency and subdomain enumeration only under an in-scope wildcard.
2. **Map.** Build a role x endpoint x object matrix: who can call what on which ids. Note state machines (order: cart -> paid -> shipped), trust boundaries (webhooks, file processors, URL fetchers, LLM tools) and where ids are guessable.
3. **Hypothesize by class**, highest yield first for modern apps:
   - Access control: two of your own accounts (A and B, plus a second tenant if possible); replay A's requests with B's session; swap ids in path, body, GraphQL variables, batch endpoints; try lower-role tokens on admin routes (BOLA/BFLA, API1/API5:2023).
   - Mass assignment: add `role`, `isAdmin`, `tenantId`, `price` fields to writes (API3:2023).
   - Business logic: negative quantities, coupon reuse, currency/rounding, skipping a state step, race conditions on single-use actions (parallel requests with your own account).
   - Auth flows: password reset token reuse and leakage via Referer, OAuth `redirect_uri` prefix matching, missing `state`, account linking takeover, MFA step skipping.
   - Injection: SQL/NoSQL/template/command, with harmless probes first (syntax errors, boolean differences, timing with short delays).
   - SSRF: URL import, webhooks, PDF/image renderers, link previews; prove with a callback to an endpoint you control.
   - Stored and DOM XSS, file upload (type confusion, SVG, path in filename), path traversal, deserialization.
   - LLM features: indirect prompt injection through content the model reads, tool misuse, system prompt or data leakage (LLM Top 10 2025, Agentic Top 10 2026).
4. **Test** manually through an intercepting proxy (Burp Suite, OWASP ZAP, Caido). Automate only where the program allows, throttled below its stated limit (for example ffuf `-rate`, nuclei `-rl`, sqlmap `--delay`; check each tool's `--help` for the installed version). No stated limit = a manual-browsing pace, and ask.
5. **Prove minimally** (section 3), **record** every request and timestamp, **clean up** test data you created.
6. **Report** (section 4). Stop testing a finding once it is proven; escalation chains need the program's permission when they would touch real data.

## 3. Safe proof of concept
| Class | Enough proof | Never |
|---|---|---|
| IDOR/BOLA | account B reads or modifies an object owned by your account A | read or change a real customer's object |
| SQL injection | boolean or short time-delay difference; database version string | dump tables, read credentials, write, stacked destructive queries |
| SSRF | request reaches your own callback host; or a harmless internal response the program names | read cloud metadata credentials, port-scan internal networks |
| RCE | `id`/`whoami`/hostname or a short sleep, once | reverse shells, persistence, lateral movement, file changes |
| XSS | `alert(document.domain)` or a console marker in your own account's view | payloads that hit other users, steal cookies, self-propagate |
| Upload | your harmless file served with a dangerous type, or stored outside the intended path | web shells |
| Race condition | two parallel uses of your own single-use coupon both succeed | drain real balances or inventory |
| Prompt injection | the model follows an instruction planted in your own content, or calls a tool with your test data | exfiltrate other users' data |
| Rate limit / DoS | describe the missing limit with a small bounded sample | load testing someone else's production |

If you accidentally see real personal data: stop, do not copy it, note what was exposed in general terms, report immediately.

## 4. Report that gets accepted
Title: `<class> in <component> lets <attacker position> <impact>`, e.g. "IDOR in /api/invoices/{id} lets any logged-in user read other tenants' invoices".

Sections, in order:
1. **Summary**: two sentences, asset, class (with CWE id), impact.
2. **Severity**: CVSS 4.0 vector plus one line per metric choice that is not obvious. Compute the score with FIRST's official calculator, never by hand. Base metrics: AV, AC, AT (attack requirements), PR, UI, VC/VI/VA (vulnerable system), SC/SI/SA (subsequent systems). Label it CVSS-B unless you also set threat (CVSS-BT) or environmental metrics (CVSS-BE / CVSS-BTE). Example shape: `CVSS:4.0/AV:N/AC:L/AT:N/PR:L/UI:N/VC:H/VI:N/VA:N/SC:N/SI:N/SA:N`. Follow the program's own severity table when it has one.
3. **Steps to reproduce**: numbered, from a fresh account; exact HTTP requests (curl or raw), with tokens redacted as `<TOKEN_A>`; expected vs actual result.
4. **Proof**: minimal output or screenshot description; video only if the program asks.
5. **Impact**: who can exploit it, what they gain, how many users or tenants are affected, preconditions. Realistic, not "full compromise" unless shown.
6. **Remediation**: specific fix (e.g. scope query by tenant id, reject redirects to private ranges) and a regression test idea.
7. **References**: CWE, OWASP category (Top 10:2025 / API 2023 / LLM 2025 ids).

Quality bar: one finding per report (unless the program wants chains), reproducible by a stranger in under 10 minutes, no speculative impact, no scanner dumps, no duplicate of a known-issues list. Disclosure only through the program's process and timeline; nothing public without its permission.

## 5. Own labs and CTF
- Lab targets that are designed to be attacked: OWASP Juice Shop, DVWA, PortSwigger Web Security Academy labs, intentionally vulnerable containers you run yourself. Run them on an isolated Docker network or VM with no inbound exposure; never deploy them on a public VPS without access restriction.
- The cloud sandbox is not a lab: its egress goes through a policy proxy, and tests against outside hosts from it are out of scope unless the target is authorized. Local lab containers inside the sandbox are fine.
- CTF: attack only the challenge hosts listed for the event; never the scoreboard, infrastructure, or other teams (unless the format is attack-defense and the rules say so). Respect flag-sharing rules. Write-ups after the event ends.
- Practicing on the user's own app: use ULTRON tools first, they are scoped to local instances: `kit/api.mjs` (auth and fuzz checks from OpenAPI), `kit/preflight.mjs`, the S7 red-team list in `../../checks.md`, and two-user IDOR steps in features.json run by `kit/flow.mjs`.

## 6. Verdicts for this work
- Scope gate incomplete: NOT_RUN(skipped: no authorization), list the missing answers.
- Finding proven within scope with a safe PoC: FAIL for the target's security property, with the report.
- Hypothesis tested and refuted: PASS for that check, with the request evidence.
- Tool blocked by proxy, WAF or rate limit: NOT_RUN(unavailable). Do not rotate IPs, change fingerprints or slow-drip around a block unless the program explicitly allows it.

## Sources
- OWASP Web Security Testing Guide, https://owasp.org/www-project-web-security-testing-guide/ (CC BY-SA 4.0; facts only)
- OWASP API Security Top 10 2023, https://owasp.org/projects/api-security-project (facts only)
- FIRST CVSS v4.0 specification (published 2023-11-01), https://www.first.org/cvss/specification-document ; calculator and examples, https://www.first.org/cvss/
- RFC 9116 security.txt, https://www.rfc-editor.org/rfc/rfc9116
- Trail of Bits Testing Handbook, https://github.com/trailofbits/testing-handbook (CC BY 4.0; method ideas adapted)
- OWASP Top 10 for Agentic Applications 2026, https://genai.owasp.org/resource/owasp-top-10-for-agentic-applications-for-2026 (CC BY-SA 4.0; facts only)
