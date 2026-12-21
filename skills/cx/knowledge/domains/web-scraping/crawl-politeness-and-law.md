# Crawl politeness, permission and legal risk

> Read when: deciding whether and how a site may be scraped, implementing or testing robots.txt handling, setting load budgets, handling blocks (403, 429, CAPTCHA), scraping personal data or copyrighted content, collecting data for AI training, or contacting a site owner. Engineering guidance, not legal advice: name the legal question and send it to counsel. Verified: 2026-12-19 (RFC 9309; Scrapy settings and AutoThrottle docs; Protego 0.7.0 source; CPython 3.13.18 `urllib.robotparser` source).

## 1. Decision path before the first request
1. Official API, export, feed or data licence available? Use it, even if it costs money or needs an application.
2. robots.txt allows your user-agent for the paths you need? If not, stop or ask.
3. Terms of service forbid automated access, scraping or reuse? Treat as a stop unless you have written permission; your counsel decides edge cases.
4. Login, paywall, or any access control in the way? Stop without written permission.
5. Personal data involved? Lawful basis, minimization, retention and data-subject rights first (`../privacy-compliance/MODULE.md`).
6. Content reuse beyond facts (full articles, images, reviews, a substantial part of a database)? Copyright and database rights apply; check licence or permission.
7. Volume within a polite budget (section 4)? If not, ask the owner.

## 2. robots.txt by RFC 9309
| Case | Required behaviour |
|---|---|
| Group selection | Product token matched case-insensitively; matching groups merge; else `*`; else no rules |
| Rule precedence | Longest matching path (octets) wins; on equal Allow/Disallow, Allow wins |
| Wildcards | `*` any sequence, `$` end anchor; percent-encode literal special characters |
| `/robots.txt` itself | Always allowed |
| HTTP 4xx (including 404) | Unavailable: crawler may access everything |
| HTTP 5xx or network failure | Unreachable: assume complete disallow; after a long outage (the RFC's example is 30 days) a cached copy or "unavailable" may be used |
| Redirects | Follow at least 5; rules apply to the original host |
| Size | Parse at least the first 500 KiB |
| Caching | At most 24 h unless unreachable |
| Crawl-delay, Request-rate, Sitemap | Not part of the RFC's rules (Sitemap lines are allowed as other records); honour Crawl-delay anyway |
Parser choice: Protego 0.7 (Scrapy's default `ROBOTSTXT_PARSER`) exposes `Protego.parse(text)`, `can_fetch(url, ua)`, `crawl_delay(ua)`, `request_rate(ua)`, `sitemaps`. CPython's `urllib.robotparser` gained longest-match and wildcard handling only in recent patch releases (present in 3.13.18 source): pin behaviour with tests instead of trusting the interpreter version. Test fixtures: longest-match overrides, Allow tie, `$` anchors, `*` in the middle, uppercase UA, 404, 503, redirect to another host.

## 3. AI and text-and-data-mining preferences
- Sites publish AI opt-outs as robots.txt groups for AI crawler tokens and in terms. The IETF AIPREF drafts (vocabulary draft-ietf-aipref-vocab-09, Dec 2026; attachment draft-ietf-aipref-attach-05) define categories `train-ai` (training a generative model), `ai-use` (feeding an asset to a generative model, e.g. RAG) and `search`, each `y`/`n` (anything else = unknown), carried two ways:
  - robots.txt: `Content-Usage: train-ai=n` inside a group, optionally path-scoped (`Content-Usage: /ai-ok/ train-ai=y`); it applies only to paths the group allows;
  - HTTP response header: `Content-Usage: train-ai=n, search=y` (Structured Fields dictionary).
  Still drafts, but the intent is unambiguous: parse both, store the value with each document, and exclude `train-ai=n` pages from training sets and `ai-use=n` pages from RAG indexes. If your purpose is training or RAG, honour any machine-readable opt-out you find, not only `Disallow`.
- In the EU, the text-and-data-mining exception for commercial purposes (DSM Directive, Article 4) does not apply where the rightsholder reserved rights in a machine-readable way, and general-purpose AI providers must have a policy to respect those reservations under the AI Act. Record the robots/terms snapshot you relied on with each crawl.
- `llms.txt` is a convenience index for LLM-friendly content, not a permission grant.

## 4. Load budget
- Translate the need into a rate: pages per day / 86,400 = requests per second. 50,000 pages/day is about 0.6 req/s: one request per second per host already covers it.
- Defaults: 1 concurrent request per host, >= 1 s gap, jitter, off-peak hours in the site's time zone. Scrapy's project template ships exactly 1 request per domain and 1 s delay; AutoThrottle (start 5 s, max 60 s, target concurrency 1.0) only lets non-200 latencies raise the delay.
- Small sites (shared hosting, a local shop): slower still, a few thousand pages per day at most unless the owner agrees.
- Keep one stable egress IP and UA: site owners can then see, rate-limit or allowlist you. Rotating IPs to spread load across a site's limits is evasion.
- Prove identity cryptographically instead of hoping the UA is believed: Web Bot Auth (IETF draft-ietf-webbotauth-httpsig-protocol) signs each request with HTTP Message Signatures (Ed25519): headers `Signature-Agent` (an `https://` URI in quotes pointing to your key directory), `Signature-Input` (with `tag="web-bot-auth"`, `keyid` = JWK thumbprint, `created`/`expires`, covering `@authority` and `signature-agent`) and `Signature`. Publish the public JWKS at `/.well-known/http-message-signatures-directory` (HTTPS, `application/http-message-signatures-directory+json`, itself signed). Cloudflare's verified-bot program accepts it; keep `expires` short (about a minute) as replay protection. This is the legitimate answer to "we keep getting blocked": identify, then ask to be allowed.

## 5. Stop conditions (implement them in code)
| Signal | Action |
|---|---|
| 429 or 503 with `Retry-After` | wait the stated time (seconds or HTTP date), then resume at half the rate |
| 429/503 repeating, or error rate > ~5% over 100 requests | stop the host, alert, retry next window |
| 403 on pages that were 200 | likely blocked: stop, review the budget, contact the owner |
| CAPTCHA, JS challenge, "verify you are human", interstitial | stop the host; never solve or bypass; do not store the challenge page as data |
| robots.txt now disallows | stop affected paths immediately, drop queued URLs |
| Cease-and-desist or owner request | stop, keep a record, escalate to counsel |
Make challenge detection explicit: status codes, known challenge markers in HTML, sudden drop in page size, missing expected selectors.

## 6. What never to build
- CAPTCHA solving integrations, stealth or "undetected" browser plugins, TLS/HTTP2 fingerprint impersonation, residential or rotating proxy pools to bypass blocks, account farms, cookie or session reuse from real users.
- Scrapers of private profiles, messages or data behind login, or of people to track them over time.
- Bulk collection of contact details for unsolicited marketing.
If a request needs one of these, say so plainly and offer the lawful alternative: API, licensed dataset, owner partnership, or a smaller manual sample.

## 7. Personal data checklist
- Purpose written down; fields limited to it (no "collect everything just in case").
- Lawful basis assessed (legitimate interests needs a balancing test); special categories (health, religion, politics) avoided.
- Retention period and deletion job; ability to find and erase one person's data.
- Notice where required; respect objections and opt-outs.
- Several data-protection authorities have fined scraping of public profiles and photos: "publicly visible" is not a lawful basis by itself.

## 8. Contacting the site owner
Short message: who you are, what data, why, expected volume and schedule, your UA string and IPs, an offer to use an API/feed or to pay, and a contact for problems. Keep the reply on file with the crawl configuration. A written yes turns a risky crawl into a partnership; a no is a stop.

## 9. Record keeping per crawl
Store with each run: target hosts, UA, robots.txt snapshot and hash, terms snapshot date, permission letters, rate settings, counts (fetched, 2xx, 3xx/304, 4xx, 5xx, challenge pages), and the code version. This is what you show when someone asks how the data was collected.

## Sources
- RFC 9309 Robots Exclusion Protocol: https://www.rfc-editor.org/rfc/rfc9309.html (facts)
- Scrapy settings: https://docs.scrapy.org/en/latest/topics/settings.html (facts)
- Scrapy AutoThrottle: https://docs.scrapy.org/en/latest/topics/autothrottle.html (facts)
- IETF AIPREF vocabulary and attachment drafts: https://datatracker.ietf.org/doc/html/draft-ietf-aipref-vocab-09 , https://www.ietf.org/archive/id/draft-ietf-aipref-attach-05.html (facts)
- Web Bot Auth: https://developers.cloudflare.com/bots/reference/bot-verification/web-bot-auth , https://datatracker.ietf.org/doc/draft-ietf-webbotauth-httpsig-protocol/ (facts)
