# Browser-side hardening: CSP, Trusted Types, Fetch Metadata, isolation, cookies

> Read when: adding or reviewing security response headers; rolling out a Content Security Policy; defence in depth against XSS, clickjacking, CSRF and cross-site leaks; enabling cross-origin isolation; setting cookie prefixes; HSTS preload; adding third-party scripts or widgets; a header scanner (Observatory, pentest report) flagged findings. Verified: 2026-12-19 (web.dev strict CSP and Fetch Metadata articles, MDN Trusted Types, hstspreload.org).

## 1. Baseline response headers for an HTML app
| Header | Value to start from | Why / trap |
|---|---|---|
| `Content-Security-Policy` | `script-src 'nonce-{random}' 'strict-dynamic'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'` | Strict CSP (section 2). `frame-ancestors` replaces `X-Frame-Options` and does not work in a `<meta>` CSP |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` (add `preload` only when every subdomain is HTTPS forever) | Preload list requires max-age >= 31536000, `includeSubDomains`, `preload`, and an HTTP->HTTPS redirect on the same host; removal takes months |
| `X-Content-Type-Options` | `nosniff` | Stops script/style MIME sniffing of user uploads |
| `Referrer-Policy` | `strict-origin-when-cross-origin`; `no-referrer` on pages whose URL carries tokens | Leaks of reset links via Referer |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=()` minus what you use | Limits what injected or third-party code can request |
| `Cross-Origin-Opener-Policy` | `same-origin` (`same-origin-allow-popups` if an OAuth/payment popup needs `window.opener`) | Cuts window references used by cross-site leak attacks |
| `Cross-Origin-Resource-Policy` | `same-origin` on APIs and private files | Blocks other sites embedding your responses |
| `Cross-Origin-Embedder-Policy` | only when you need cross-origin isolation (`SharedArrayBuffer`, high-resolution timers): `require-corp` or `credentialless` | Breaks third-party embeds without CORP/CORS; see `../audio-dsp/MODULE.md` for the audio case |
| `Cache-Control` | `no-store` on authenticated pages and API responses with personal data | Shared caches and back/forward cache leaks |
| `X-XSS-Protection` | omit or `0` | The legacy filter is gone or harmful; do not enable it |
| `Server`, `X-Powered-By` | remove version details | Free fingerprinting |

Set headers in one place (framework middleware or the edge), and assert them in an integration test so a refactor cannot drop them.

## 2. CSP that actually stops XSS
- **Allowlist CSPs fail**: `script-src 'self' https://cdn.example.com` is bypassed through JSONP endpoints, open redirects and script gadgets on any allowed host. Use the strict form: per-response nonce + `'strict-dynamic'` (scripts loaded by a nonced script are trusted transitively), `object-src 'none'`, `base-uri 'none'`. Static pages that cannot get a fresh nonce use hashes: `script-src 'sha256-...' 'strict-dynamic'`.
- **Nonce rules**: fresh CSPRNG value per response (>= 128 bits, base64), on every `<script>` including the framework's own. A nonce baked into CDN-cached HTML is a constant and protects nothing: cached pages need hashes, or CSP must vary with the cache key. In Next.js the nonce comes from `proxy.ts` via a request header and makes the routes dynamic.
- **Rollout**: (1) inventory inline scripts, `on*=` handlers and `javascript:` URLs (all blocked by strict CSP; move them to nonced scripts or listeners); (2) ship `Content-Security-Policy-Report-Only` with a reporting endpoint (`Reporting-Endpoints` + `report-to`, keep `report-uri` for older browsers); (3) fix what reports show for a week of real traffic; (4) enforce; (5) keep a stricter policy in report-only for the next step.
- Reports are noisy (extensions inject scripts): filter by `blocked-uri`/source file of your own origin before acting.
- `style-src 'unsafe-inline'` is a smaller risk than scripts and often a pragmatic interim; never `script-src 'unsafe-inline'` without a nonce or `strict-dynamic` (with them present, browsers ignore it, which only serves very old browsers).

## 3. Trusted Types: close DOM XSS sinks
Trusted Types are Baseline "newly available" since February 2026. With `require-trusted-types-for 'script'`, assigning a plain string to `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`-like and script-URL sinks throws a `TypeError`; code must pass objects created by a named policy.
- Create one narrow policy that sanitizes (DOMPurify can return trusted types) and restrict names with `trusted-types myPolicy dompurify`.
- Roll out with the report-only header first; libraries that write raw strings to `innerHTML` show up in reports.
- React 19.3 passes Trusted Types objects through (see `../frontend/MODULE.md`), so the directive is usable in React apps.
- Older browsers ignore it: it is defence in depth on top of escaping, not a replacement.

## 4. Fetch Metadata: a resource isolation policy (CSRF and cross-site leaks)
Browsers send `Sec-Fetch-Site` (`same-origin`, `same-site`, `none`, `cross-site`), `Sec-Fetch-Mode` and `Sec-Fetch-Dest`. A small middleware rejects most cross-site attacks before your handlers run:
```ts
function isolation(req, res, next) {
  const site = req.get('sec-fetch-site');
  if (!site) return next();                                   // old client: other defences apply
  if (['same-origin', 'same-site', 'none'].includes(site)) return next();
  const nav = req.get('sec-fetch-mode') === 'navigate' && req.method === 'GET'
    && !['object', 'embed'].includes(req.get('sec-fetch-dest') ?? '');
  if (nav || PUBLIC_CROSS_SITE_PATHS.has(req.path)) return next(); // links, CORS APIs, public assets
  return res.status(403).end();
}
```
Drop `same-site` from the allowed list when subdomains are not equally trusted (user content on `*.example.com`). Add `Vary: Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site` so caches do not mix decisions. Keep SameSite cookies and CSRF tokens or Origin checks: this is a layer, not the only control.

## 5. Cookies
- Session cookies: `__Host-` prefix (forces `Secure`, `Path=/`, no `Domain`), `HttpOnly`, `SameSite=Lax` (or `Strict` for admin apps). Set `SameSite` explicitly: browser defaults differ.
- A `Domain=.example.com` cookie is sent to every subdomain, including a forgotten one that an attacker takes over; prefer host-only cookies.
- Cookies needed inside a third-party iframe: `SameSite=None; Secure; Partitioned` (CHIPS) so they are keyed to the top-level site.
- On logout and account deletion, `Clear-Site-Data: "cache", "cookies", "storage"` where supported, plus server-side session revocation.

## 6. Third-party scripts and widgets
- Every third-party `<script>` runs with your origin's full power: it can read the DOM, tokens in JS-readable storage and form fields. The 2024 polyfill.io takeover (a popular CDN domain changed owner and served malicious code) is the standard example.
- Prefer self-hosting pinned files with Subresource Integrity (`integrity="sha384-..." crossorigin="anonymous"`); SRI cannot protect a script that changes by design (tag managers, analytics loaders), so limit those to pages without sensitive input.
- Put widgets you do not trust in a sandboxed iframe (`sandbox="allow-scripts"` without `allow-same-origin`) and talk via `postMessage` with origin checks.
- Keep a written inventory of third-party scripts per page; CSP reports reveal the ones nobody listed.

## 7. Verify
- `curl -sI https://<host>/ | grep -iE '^(content-security-policy|strict-transport|x-content-type|referrer-policy|permissions-policy|cross-origin)'` on HTML, API and static responses (they often differ).
- Evaluate the CSP string with Google's CSP Evaluator; scan with Mozilla HTTP Observatory (hosted on MDN). Treat scores as leads, not proof.
- Integration test per route type asserting the headers, and an XSS regression test that injects `<img src=x onerror=...>` through a real input and checks nothing executes (Playwright: listen for `dialog`).
- No browser in the sandbox: header assertions over HTTP still run; report browser-only checks as NOT_RUN(unavailable).

## 8. Symptom -> first three checks
| Symptom | Check first |
|---|---|
| Page blank after enabling CSP | Inline scripts or framework bootstrap without nonce; nonce differs between header and tags; HTML cached with an old nonce |
| CSP present but scanner says "bypassable" | Host allowlist without `strict-dynamic`; `'unsafe-inline'` without nonce; missing `object-src`/`base-uri` |
| OAuth or payment popup stopped returning | COOP `same-origin` severed `window.opener`: use `same-origin-allow-popups` on the opener page |
| Embedded maps/videos vanish | COEP `require-corp` enabled without need, or third party lacks CORP/CORS |
| Users logged out on one subdomain only | Host-only vs `Domain` cookie mismatch; `__Host-` cookie set from a subdomain |
| Report endpoint flooded | Extension-injected scripts; filter by source before acting |

## Sources
- web.dev, Mitigate XSS with a strict CSP: https://web.dev/articles/strict-csp
- web.dev, Protect your resources with Fetch Metadata: https://web.dev/articles/fetch-metadata
- MDN, Trusted Types API (Baseline 2026): https://developer.mozilla.org/en-US/docs/Web/API/Trusted_Types_API
- HSTS preload submission requirements: https://hstspreload.org/
