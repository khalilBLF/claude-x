# Email deliverability and feedback loops

> Read when: setting up a sending domain, debugging mail that lands in spam or bounces, wiring bounce/complaint/unsubscribe webhooks, choosing or switching providers, or preparing for mailbox-provider sender rules (Gmail, Yahoo, Microsoft). Verified: 2026-12-19.

## 1. What mailbox providers require (verified 2026-12)
| Provider | Who | Requirement |
|---|---|---|
| Gmail, all senders | anyone mailing personal Gmail | SPF **or** DKIM; valid forward and reverse DNS (PTR) for sending IPs; TLS; RFC 5322 format; spam rate below 0.3% in Postmaster Tools |
| Gmail, bulk | more than 5,000 messages/day to Gmail | SPF **and** DKIM **and** DMARC (`p=none` allowed); From aligned with SPF or DKIM domain; DKIM key at least 1024 bits (2048 recommended); one-click unsubscribe (`List-Unsubscribe` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, RFC 8058) plus a visible link for marketing/subscribed mail |
| Gmail, target | everyone | spam rate below 0.10%; never reach 0.30% (above it: no mitigation until 7 days back under); honour unsubscribes within 48 h |
| Gmail, enforcement | since November 2025 | non-compliant traffic gets `4.7.x` temporary rejections (rate-limited: your queue must retry) and `5.7.x` permanent blocks (do not retry, fix auth) |
| Microsoft consumer (Outlook.com, Hotmail, Live) | 5,000+ messages with the same From domain | SPF and DKIM published and passing, DMARC record (`p=none` allowed) with alignment; failures bounce with `550 5.7.515 Access denied, sending domain ... does not meet the required authentication level` |
| Amazon SES (your provider judging you) | every SES account | hard-bounce rate: review at 5%, possible pause at 10%; complaint rate: review at 0.1%, possible pause at 0.5% |

Using an ESP does not exempt you: the requirements apply to your From domain. "We use SendGrid" with `From: you@yourdomain` and no DKIM for `yourdomain` fails alignment.

## 2. DNS records, done right
```text
; SPF: exactly one v=spf1 record per name, at most 10 DNS-querying mechanisms (include, a, mx, ptr, exists, redirect)
mail.example.com.  TXT  "v=spf1 include:amazonses.com -all"
; DKIM: provider gives a selector; prefer 2048-bit; CNAME delegation lets the provider rotate keys
s1._domainkey.mail.example.com.  CNAME  s1.dkim.provider.example.
; DMARC: start with p=none + reports, move to quarantine/reject when reports show only legit sources
_dmarc.example.com.  TXT  "v=DMARC1; p=none; rua=mailto:dmarc@example.com; adkim=r; aspf=r"
; Return-Path / MAIL FROM on your subdomain so SPF aligns (bounce.mail.example.com)
```
- **Alignment** is what DMARC checks: the RFC 5322 From domain must match (relaxed = same organizational domain) the DKIM `d=` or the SPF-authenticated MAIL FROM domain. A pass on the provider's own domain does not count.
- **Subdomains**: `mail.example.com` for transactional, `news.example.com` for marketing. Each has its own reputation; a DMARC policy on the apex applies to subdomains unless `sp=` says otherwise.
- **SPF traps**: two `v=spf1` records = PermError (fails everything). Nested includes count toward the 10 lookups; flattening into IPs breaks silently when the provider changes IPs. `+all` or `?all` lets anyone pass.
- **DMARC rollout**: `p=none` with `rua` for 2-4 weeks, read the aggregate reports (a parser service or `parsedmarc`), fix every legitimate source (CRM, helpdesk, invoicing tool), then `p=quarantine`, then `p=reject`. Going straight to `reject` silently kills mail from forgotten tools.
- **Forwarding** breaks SPF (new sending IP) but not DKIM; this is why DKIM alignment matters most.
- **BIMI** needs DMARC at enforcement (`quarantine`/`reject`); treat it as cosmetic, never as a deliverability fix.

## 3. Bounces, complaints, suppression
| Event | Meaning | Action |
|---|---|---|
| Hard bounce (5xx: unknown user, domain does not exist) | address is dead | suppress permanently |
| Soft bounce (4xx: mailbox full, greylisting, rate limit) | try later | provider retries; suppress after repeated soft bounces over days |
| Block bounce (5xx policy: spam, auth, reputation) | your problem, not the address's | do not suppress the user; fix auth/reputation; alert |
| Complaint (feedback loop, "report spam") | user wants no mail | suppress for that stream at least; never mail marketing again |
| Unsubscribe | consent withdrawn | suppress for that list/category immediately |

Design:
- One `suppressions` table: `(address_normalized, channel, scope, reason, source_event_id, created_at)`, unique on `(address_normalized, channel, scope)`. Scope `all` for hard bounces, `marketing` for complaints/unsubscribes from marketing.
- Check it in the worker right before the provider call, not only when building the list (people unsubscribe mid-campaign).
- Provider suppression lists (SES account-level list, Postmark/Resend suppressions) are a backstop, not your source of truth: switching providers loses them. Export them before migrating.
- Never let a block bounce (your IP blocklisted) suppress thousands of good users: classify by bounce subtype, not just "bounce".
- Transactional mail to a complainer: password resets and receipts usually still go (scope), but marketing never.

## 4. Provider webhooks
| Provider | Delivery of events | Verification |
|---|---|---|
| Amazon SES | SNS topic (or EventBridge) per configuration set | SNS message signature (an SNS message-validator library, cert URL host checked); confirm the subscription URL once |
| Resend | webhooks via Svix | Svix signature headers (`svix-id`, `svix-timestamp`, `svix-signature`) on the raw body |
| Postmark, SendGrid, Mailgun | HTTP webhooks | each documents its own scheme (basic auth, HMAC, or signed payload): implement it, never accept unsigned |

Rules: raw body, verify, dedupe on the provider event id (unique constraint), queue the work, 2xx fast. Same discipline as payment webhooks (`../payments-commerce/webhooks-idempotency.md`).

## 5. Sending code details
- **Idempotency**: Resend takes `{ idempotencyKey }` as the second argument of `emails.send` (HTTP `Idempotency-Key`, SMTP `Resend-Idempotency-Key`), keeps keys 24 h, max 256 chars; same key with a different payload returns `409 invalid_idempotent_request`. Other providers: guard with your own claimed-status row.
- **Multipart**: always send `text` and `html`; text-only parts help spam scores and accessibility.
- **Links**: one link domain that matches the From domain (custom tracking domain on HTTPS). Mismatched or URL-shortener links look like phishing.
- **Images**: no image-only mail; alt text; hosted on your HTTPS domain.
- **Headers**: `Message-ID` on your domain; `Reply-To` only to a monitored mailbox; never `From` a gmail.com/yahoo.com address through your provider (their DMARC `reject` drops it).
- **Size**: keep HTML under about 100 KB; Gmail clips long messages and hides the unsubscribe link with them.
- **Arabic/RTL**: `<html lang="ar" dir="rtl">`, `dir` on table cells, test in Gmail web and Outlook desktop (Outlook ignores much CSS; use table layout and inline styles).
- **Templates**: React Email or MJML compiled at build time; snapshot-test rendered HTML per locale.

## 6. Warm-up and volume
- New domain or dedicated IP: start with your most engaged recipients and grow volume gradually over weeks; send the transactional stream first, it earns reputation.
- Shared IPs (default at most providers) need no IP warm-up, but the domain still builds reputation.
- Prune: stop mailing marketing to people who have not opened or clicked in months; inactive addresses turn into spam traps.
- Monitor: Google Postmaster Tools (spam rate, domain reputation), Microsoft SNDS for dedicated IPs, provider dashboards; alert on complaint rate per campaign.

## 7. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| Everything to Gmail lands in spam | `Authentication-Results` of a test mail (dmarc=pass?) | Postmaster Tools spam rate/reputation | Shared domain between marketing and transactional |
| Sudden bounces with `5.7.x` | Bounce text names auth/policy? | DNS changed (SPF duplicate, DKIM CNAME deleted)? | Blocklist lookup for the sending IP/domain |
| Outlook rejects, Gmail fine | `550 5.7.515` -> DMARC/alignment | SPF includes the provider used for Microsoft traffic | DKIM signing domain = From domain |
| Password reset "never arrives" | Provider log: delivered/bounced/suppressed? | Your suppression table for that address | Corporate gateway quarantine (ask user for headers) |
| Provider account under review | Bounce subtype mix | List source (purchased, old, typo domains) | Double opt-in and validation at signup |

## Sources
- https://support.google.com/a/answer/81126
- https://support.google.com/a/answer/14229414 (enforcement since Nov 2025, 48 h unsubscribe)
- https://support.microsoft.com/en-us/outlook/fix-ndr-error-550-5-7-515-in-outlook-com
- https://docs.aws.amazon.com/ses/latest/dg/reputationdashboardmessages.html
- https://resend.com/docs/dashboard/emails/idempotency-keys
