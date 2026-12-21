# Secure code review: the vulnerability classes strong generalists miss

> Read when: reviewing code or a PR for security, auditing a codebase, triaging a scanner finding, or touching parsing of archives/XML/YAML/templates, object merging, JWT/OAuth handling, caching layers, counters with limits (coupons, balances, invites), or user-chosen identifiers (emails, usernames). Verified: 2026-12-21. Framework-specific boundaries (Next.js, Supabase, ORM hatches): `framework-boundaries.md`.

MODULE.md covers access control, injection, SSRF, secrets, crypto basics and uploads. This file is the reviewer's second pass: classes that pass ordinary review, how to find them fast (sinks to grep), the condition that makes them exploitable, and the fix.

## 1. Review method that finds real bugs in limited time
1. Map entry points (routes, actions, consumers, webhooks, CLI args, file imports) and trust boundaries (browser, partner, other tenant, queue message, LLM output).
2. For each class below, grep the sinks, then trace backwards to a source an attacker controls. A sink without an attacker-controlled path is a note, not a finding.
3. Prove with the smallest local test (unit test with the hostile input) before reporting; record the exact input that crosses the boundary.
4. Rank by reach × impact: unauthenticated + cross-tenant + money/PII first.

## 2. Sink map by language (grep these first)
| Class | JS/TS | Python | Go | Java/Kotlin | PHP / Ruby / .NET |
|---|---|---|---|---|---|
| Code/command exec | `eval`, `new Function`, `vm.runIn*`, `child_process.exec(` with a string | `eval`, `exec`, `subprocess(..., shell=True)`, `os.system` | `exec.Command("sh","-c", s)` | `Runtime.exec(String)`, script engines | `system`, backticks, `eval`; Ruby `send(params[..])`, `constantize` |
| Unsafe deserialization | `node-serialize`, `funcster`, YAML with custom types | `pickle`, `yaml.load(..., Loader=yaml.Loader/UnsafeLoader)` or `unsafe_load` (PyYAML 6 rejects a bare `load`), `shelve`, `jsonpickle`, `torch.load(weights_only=False)` | `gob` from untrusted peers (type confusion, size) | `ObjectInputStream`, XStream, Jackson default typing | PHP `unserialize`; Ruby `Marshal.load`, `YAML.unsafe_load`; .NET `BinaryFormatter` (removed in .NET 9), `TypeNameHandling.All` |
| Template injection (SSTI) | user string compiled by Handlebars/EJS/Pug | `render_template_string(user)`, `Template(user)` in Jinja2/Mako | `text/template` with user templates; `text/template` producing HTML (no escaping) | Velocity/FreeMarker/Thymeleaf with user templates | Twig `createTemplate`, ERB with user input |
| Path traversal / archive slip | `path.join(base, user)`, zip libs writing `entry.path` | `open(os.path.join(base, user))`, `zipfile`/`tarfile.extractall` | `filepath.Join(base, user)`; use `os.Root` (Go 1.24+) for contained access | `new File(base, user)`, `ZipEntry.getName()` | `File.join`, `send_file params[..]` |
| XXE | `libxmljs` with `noent: true` | `lxml` with `resolve_entities=True`, or `iterparse`/`ETCompatXMLParser` before lxml 6.1 (CVE-2026-41066); prefer `defusedxml` | `encoding/xml` does not fetch entities (safe) | `DocumentBuilderFactory`, `SAXParserFactory`, `XMLInputFactory` defaults | PHP `LIBXML_NOENT`; .NET `XmlReaderSettings.DtdProcessing = Parse` |
Archive rule: Python 3.14 defaults `tarfile` extraction to the `data` filter; on 3.12/3.13 pass `filter="data"` explicitly. `zipfile` member names still need a resolve-and-contain check; reject symlink entries and cap total uncompressed size and entry count (zip bombs).

## 3. Classes that look like normal code
**Prototype pollution (JS).** Deep merge, `set(obj, path, value)`, query parsers that build nested objects from `a[__proto__][isAdmin]=1`. Exploitable when a polluted property later flows into an auth check, a template option, or `child_process` options (`shell`, `env`). Fix: reject `__proto__`, `constructor`, `prototype` keys in merge/set utilities; build maps with `Object.create(null)` or `Map`; validate request bodies with a strict schema before merging; Node `--disable-proto=delete` as defence in depth only (`constructor.prototype` paths still work).

**Race conditions and limit overrun.** "Check balance, then debit", "is coupon used? then mark used", "count invites < 5, then insert". Parallel requests (dozens sent so they arrive together) pass the check before any write lands. Find: any read-then-write on a limit, balance, quota, single-use token or state. Fix: one atomic conditional statement (`UPDATE ... SET used = true WHERE code = $1 AND used = false` and check row count), a unique constraint, or `SELECT ... FOR UPDATE`; never an in-process mutex in a multi-instance service. Test with concurrent requests, not sequential ones.

**JWT handling beyond "verify the signature".** Algorithm confusion: a verifier that accepts both RS256 and HS256 with the same key object lets an attacker sign HS256 with the public key. `alg: none`. Keys chosen by the token (`jku`, `x5u`, `kid` used as a file path or SQL value). Fix: pin one algorithm per key, load keys from your config or a pinned JWKS URL, treat `kid` as a lookup key in an allowlist; check `aud` so a token for service A is rejected by service B.

**OAuth/OIDC integration flaws.** Redirect URI checked by prefix or regex (`https://app.example.com.evil.net`); missing `state` (login CSRF / account linking to the attacker's account); email from the IdP trusted for account linking when the IdP does not assert it as verified; ID token accepted without `nonce`/`aud`; tokens exchanged for the wrong client. Fix: exact redirect match, `state` + PKCE, link accounts only on verified email or an explicit logged-in confirmation.

**Identifier confusion (Unicode and case).** `Admin` vs `admin`, `ﬀ` vs `ff`, Turkish dotless i, full-width characters: uniqueness and login compare one form, storage or another service uses another. Password reset to `victim@example.com` with a look-alike that normalizes to the same mailbox at the mail provider. Fix: define one canonical form (NFKC + case fold for usernames; for emails, store as given, compare case-insensitively on the domain, reject mixed-script local parts if risk warrants), enforce uniqueness on the canonical column, and use the same function at signup, login and reset.

**Cache confusion.** Web cache deception: `/account/settings/x.css` served by a path-tolerant router and cached by a CDN rule keyed on extension, exposing a private page. Cache poisoning: unkeyed headers (`X-Forwarded-Host`, `X-Original-URL`) reflected into cached responses. App-level: cache keys missing tenant or user (`cache.get('dashboard')`). Fix: `Cache-Control: private, no-store` on authenticated responses, strict routing (no trailing junk), cache only explicit public routes, include tenant/user/version in every app cache key.

**HTTP desync and header trust.** Front proxy and app disagree on `Content-Length` vs `Transfer-Encoding`, or the app trusts `X-Forwarded-For`/`X-Forwarded-Proto`/`Host` from anyone. Fix: HTTP/2 end-to-end or a proxy that normalizes and rejects ambiguous requests; trust forwarded headers only from the known proxy hop; build absolute URLs (reset links!) from configured origin, never from `Host`.

**ReDoS.** Patterns with nested or overlapping quantifiers (`(a+)+`, `(\w+\s?)*$`, `(.*,)*`) on user input up to megabytes. Fix: cap input length first, rewrite the pattern, or use a linear-time engine (RE2, Rust `regex`, Go `regexp`).

**Type juggling and loose parsing.** PHP `==` (`"0e123" == "0e456"` is true: magic hashes); JS `==` and `parseInt('12abc')`; JSON numbers beyond 2^53 losing precision in JS (ids, amounts); duplicate JSON keys parsed differently by two services. Fix: strict comparisons, schema validation with exact types, string ids, one parser policy (reject duplicate keys where the library allows).

## 4. Fast triage of a scanner finding
| Question | If no |
|---|---|
| Can an attacker control the source in production (not only tests/fixtures)? | Low / not a finding |
| Is the sink reached without a sanitizer, type coercion or allowlist that actually holds? | Not exploitable as reported |
| What identity does the attacker need (anonymous, any user, other tenant, admin)? | Sets severity together with impact |
| Can you reproduce with a local unit test? | Do not report as confirmed |
Write each confirmed finding as: entry point → data flow (file:line hops) → sink → impact → fix → regression test name.

## 5. Regression tests worth adding with every fix
- Two-tenant test for every object endpoint touched (user B gets 404 on A's id).
- Hostile-input unit tests: `__proto__` keys, `../` and absolute paths, archive with symlink and `../` entries, `alg: none`/HS256-with-public-key tokens, look-alike usernames, 10 000-char inputs for each regex.
- Concurrency test for each limit: fire 20 parallel requests against a limit of 1 and assert exactly one success.

## Sources
- Python tarfile extraction filters (3.14 default `data`): https://docs.python.org/3/library/tarfile.html
- OWASP Prototype Pollution Prevention Cheat Sheet (CC BY-SA 4.0, facts only): https://cheatsheetseries.owasp.org/cheatsheets/Prototype_Pollution_Prevention_Cheat_Sheet.html
- .NET 9: BinaryFormatter implementation removed: https://devblogs.microsoft.com/dotnet/binaryformatter-removed-from-dotnet-9
- Go 1.24 release notes (`os.Root`): https://go.dev/doc/go1.24
- RFC 9700 OAuth 2.0 Security BCP (already the module's OAuth reference): https://www.rfc-editor.org/rfc/rfc9700
