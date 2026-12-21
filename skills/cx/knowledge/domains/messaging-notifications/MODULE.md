# Messaging and notifications

> Load when: code sends email, push, SMS/OTP or chat-bot messages to users: transactional mail (`nodemailer`, SES, Postmark, Resend, SendGrid, Mailgun), SPF/DKIM/DMARC records, bounces and complaints, `List-Unsubscribe`, web push (`web-push`, service workers, VAPID), FCM (`firebase-admin` messaging), APNs, Twilio/Vonage SMS and Verify, WhatsApp Cloud API, Telegram/Discord bots, notification templates, preferences and digests. Skip when: in-app realtime sockets only (`../realtime-networking/MODULE.md`), the mobile client's permission and token code only (`../mobile/MODULE.md`), queue internals (`../distributed-messaging/MODULE.md`). Pairs with: `../security/MODULE.md`, `../auth-identity/MODULE.md` (OTP as MFA), `../backend/MODULE.md`, `../arabic-rtl-i18n/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Every send path: `grep -rnE "sendMail|emails\.send|messages\.create|sendEach|webpush\.sendNotification|sendMessage|/messages" src`. Is the send inside a request handler, a transaction, or a queue worker?
2. Sending domains: `dig +short TXT example.com`, `dig +short TXT _dmarc.example.com`, `dig +short TXT <selector>._domainkey.example.com`. One SPF record? DMARC present? Does the From domain align with the DKIM `d=`?
3. Feedback loops: are bounce/complaint/unsubscribe webhooks wired, signature-checked, and do they write a suppression list that every send consults?
4. Token stores: push subscriptions and FCM/APNs tokens per user and device, with `last_seen_at`; deletion on `404/410`, `UNREGISTERED`, logout.
5. OTP/SMS endpoints: who can trigger a send, per-number/IP/account limits, allowed country codes, code generator (CSPRNG?), expiry, attempt cap.
6. Webhooks from WhatsApp, Telegram, Discord, Twilio, mail providers: raw body kept, signature/secret verified before parsing.
7. Templates: escaping, locale fallback, RTL, plain-text part, preheader, links with tracking, no secrets or full tokens in URLs logged by providers.
8. Consent: marketing vs transactional split (separate stream/subdomain), opt-in records with time and source, quiet hours, per-channel preferences.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Transactional email | API provider (SES, Postmark, Resend) from a dedicated subdomain (`mail.example.com`) | own MTA only with a deliverability engineer |
| Authentication | SPF + DKIM (2048-bit) + DMARC `p=none` with `rua`, then `quarantine`/`reject` after reports are clean | Gmail bulk senders need at least `p=none` and alignment (verified 2026-12) |
| Marketing mail | Separate subdomain and provider stream; `List-Unsubscribe` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, honoured within 48 h | none: Gmail requires it above 5,000/day and rejects non-compliant mail since Nov 2025 |
| Spam rate | Below 0.1% in Postmaster Tools; never 0.3% | |
| Delivery path | Outbox row -> queue worker -> provider, idempotency key per (notification, channel, recipient) | synchronous only for login codes, still with retry budget |
| Web push | Standard Push API + VAPID (`web-push` 4.0 is ESM-only) | Safari/iOS: Home Screen web apps, iOS 16.4+; Declarative Web Push payloads from iOS 18.4 |
| Mobile push | FCM HTTP v1 for Android (and iOS via FCM), or APNs direct with a `.p8` token key | |
| OTP | Provider verify service (Twilio Verify etc.) with geo permissions + fraud guard, or own codes with CSPRNG | passkeys/TOTP first; SMS is a restricted factor (`../auth-identity/MODULE.md`) |
| WhatsApp | Cloud API with approved templates outside the 24 h window | |
| Telegram/Discord | Webhooks with secret/Ed25519 verification | long polling for local dev only |

## Rules
1. Never send from inside a DB transaction or a request that must stay fast: write a notification row (outbox) and let a worker send, because provider latency and retries break both.
2. Give every send an idempotency key `notification_id:channel:recipient` and store provider message ids, because retries after timeouts double-send (two OTPs, two invoices).
3. Consult the suppression list (hard bounce, complaint, unsubscribe, invalid token) before every send, because mailing suppressed addresses is what gets accounts paused.
4. Treat a hard bounce or a complaint as final for that address; retry soft bounces with backoff and give up after days, because providers judge you on hard-bounce and complaint rates (SES reviews at 5% bounces, 0.1% complaints).
5. Keep transactional and marketing on separate subdomains/streams, because a campaign's complaints must not block password resets.
6. Publish one SPF record under 10 DNS lookups, sign with DKIM on your domain, and align the From domain with SPF or DKIM, because DMARC passes only on alignment; Outlook.com (5,000+ from one domain) wants SPF **and** DKIM passing.
7. Add one-click unsubscribe headers and a visible link to every marketing or subscribed message, and process it without login, because mailbox providers require it and users otherwise click "spam".
8. Escape every user value in templates (HTML and plain text) and never put user text in the subject unescaped, because notification mail is a phishing vector in your name.
9. Delete push tokens on `404`/`410` (web push) and `UNREGISTERED` (FCM), refresh tokens from the app, and expire ones unseen for weeks, because dead tokens waste quota and skew delivery metrics.
10. Generate OTPs with a CSPRNG, store only a hash, expire in minutes, cap attempts, bind to purpose and recipient, because OTPs are short secrets under online guessing.
11. Rate-limit OTP/SMS sends per number, IP, account and country prefix, and allow-list destination countries, because SMS pumping bills you for fake traffic.
12. Verify inbound webhooks (WhatsApp `X-Hub-Signature-256`, Telegram secret header, Discord Ed25519, Twilio signature, provider HMAC) on raw bytes before parsing, because these URLs are guessable.
13. Respect channel windows and categories: WhatsApp free-form only within 24 h of the user's last message, templates outside it; Discord answers within 3 s or defers, because the platform drops late or out-of-policy sends.
14. Never log full OTPs, magic-link tokens or message bodies with personal data; log ids and status.
15. Respect quiet hours and per-user channel preferences server-side; collapse bursts into digests, because notification spam drives uninstalls and complaints.

**Expert moves.**
- Separate queues and worker pools per priority class: an OTP never waits behind a 1M-user broadcast.
- One `notification` record, many channel deliveries; a read on any channel cancels pending fallbacks and badges.
- Fail over providers on definite errors only, never on timeouts (the first provider may still deliver).
- Report "delivered" from webhooks, not "sent" from the API reply; webhook statuses only move forward.
- Budget SMS by segments: Arabic switches to UCS-2, 70 characters (67 per part) instead of 160.
- Move DMARC from `none` to `quarantine`/`reject` only when aggregate reports show every legitimate source aligned.
- Keep HTML email under ~100 KB: Gmail clips at about 102 KB and hides the unsubscribe link.
- Schedule by the user's IANA time zone; quiet hours apply to fallbacks and digests too.

## Patterns
**Outbox to worker, keyed send (TypeScript).**
```ts
// in the business transaction
await tx.notification.create({ data: { id, userId, kind: 'order_shipped', channel: 'email', payload } });
// worker
const n = await db.notification.claim(id);               // UPDATE ... SET status='sending' WHERE status='queued'
if (!n || await suppressed(n.channel, n.address)) return;
const r = await resend.emails.send({ from: 'Shop <orders@mail.example.com>', to: n.address,
  subject: t(n.locale, 'shipped.subject'), html: render(n), text: renderText(n) },
  { idempotencyKey: `${n.id}:email` });
await db.notification.done(n.id, r.data?.id);
```
Check whether your provider's SDK takes an idempotency key; if not, guard with the claimed status row.

**One-click unsubscribe headers (nodemailer).**
```ts
await transport.sendMail({ from, to, subject, html, text, headers: {
  'List-Unsubscribe': `<https://example.com/u/${signedToken}>, <mailto:unsub@example.com?subject=${signedToken}>`,
  'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } });
// POST /u/:token -> verify HMAC token, mark unsubscribed, 200; no login, no confirmation page for the POST
```

**Web push with cleanup.**
```ts
try { await webpush.sendNotification(sub, JSON.stringify(msg), { TTL: 3600, urgency: 'normal', topic: msg.collapseKey }); }
catch (e) { const code = (e as { statusCode?: number }).statusCode;
  if (code === 404 || code === 410) await db.pushSub.delete({ where: { endpoint: sub.endpoint } }); else throw e; }
```

**OTP (Python).**
```python
code = f"{secrets.randbelow(10**6):06d}"
store(user_id, purpose="login", code_hash=hmac.new(KEY, code.encode(), "sha256").hexdigest(),
      expires=now() + timedelta(minutes=5), attempts_left=5)
# verify: constant-time compare, decrement attempts first, delete on success
```

**WhatsApp webhook verify (Express).** GET: echo `hub.challenge` only when `hub.verify_token` matches. POST: `express.raw()`, HMAC-SHA256 of the raw body with the app secret, compare to `X-Hub-Signature-256` (`sha256=...`) with `timingSafeEqual`, then parse.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Outlook `550 5.7.515`, Gmail DMARC rejects | No DMARC, or From not aligned with SPF/DKIM | Publish DMARC, sign DKIM with your domain, align From |
| Mail lands in spam after a campaign | Shared domain/IP for marketing and transactional; spam rate up | Split subdomains/streams; one-click unsubscribe; prune inactive |
| `SPF PermError` | Two SPF records or more than 10 lookups | Merge into one record; remove unused `include:` |
| Provider pauses account | Hard bounces and complaints never suppressed | Wire webhooks to a suppression list checked before send |
| Users get two codes/emails | Retry after timeout without key; worker re-claims | Idempotency key + claimed status row |
| Push "sent" but nobody gets it | Stale tokens; wrong APNs host/topic; missing `apns-push-type` | Clean on 404/410/`UNREGISTERED`; check environment and headers |
| iOS web push never asks | Site not added to Home Screen; permission not from a tap | Install prompt guidance; request in a click handler |
| FCM code breaks on `firebase-admin` upgrade | `sendMulticast`/`sendAll`/`sendToDevice` (absent from v14 typings), legacy `key=` server key | HTTP v1 with a service account; `sendEach`/`sendEachForMulticast` |
| SMS bill spikes overnight | SMS pumping on signup/OTP | Geo allow-list, per-prefix limits, fraud guard, conversion alerts |
| WhatsApp send rejected | Free-form outside 24 h window or unapproved template | Use an approved template; check category |
| Telegram 429 | Over ~30 msg/s overall, 1/s per chat, 20/min per group | Queue with per-chat token buckets; honour `retry_after` |
| Discord "interaction failed" | Answer after 3 s or signature check missing | Defer (type 5) then follow up; verify Ed25519 |
| Arabic mail shows reversed | No `dir="rtl"` / `lang` on the HTML | Set direction per locale; test in Gmail and Outlook |

## Security
Baseline in `../security/MODULE.md`. Messaging-specific:
- Account takeover through "change email/phone": confirm on the old channel, notify both, delay sensitive actions.
- Magic links and reset tokens: single use, short expiry, hashed at rest; link scanners prefetch GETs, so confirm with a POST.
- Header injection: strip CR/LF from names and subjects; never pass user input as `from`.
- OTP brute force and enumeration: same response whether the number exists or not; attempt caps; lockout with alerting.
- Provider keys scoped to send only; separate keys per environment; test mode in CI (`../payments-commerce/MODULE.md` pattern for test/live split).
- Do not put personal data in push payloads that show on lock screens; send an id and fetch on open.

## Performance
- Batch: SES/Resend batch APIs, FCM `sendEach` (up to 500 messages per call in firebase-admin 14), APNs over long-lived HTTP/2 connections (many streams, reuse for hours).
- Fan-out large broadcasts through a queue with per-provider rate limits (token bucket per account and per destination).
- Collapse keys (`apns-collapse-id`, web push `topic`, FCM `collapse_key`) so the device shows the latest, not 20 stale alerts.
- Render templates once per locale and variant; cache compiled templates.

## Verify
| Check | Command | Verdict |
|---|---|---|
| DNS auth | `dig +short TXT _dmarc.<domain>`; `dig +short TXT <sel>._domainkey.<domain>`; one `v=spf1` record | PASS/FAIL |
| Real headers | send to a test inbox, read `Authentication-Results`: `spf=pass dkim=pass dmarc=pass` | needs a mailbox, else `NOT_RUN(unavailable)` |
| Unsubscribe | `curl -X POST -d 'List-Unsubscribe=One-Click' <url>` -> 200 and user suppressed | PASS/FAIL |
| Idempotency | run the worker twice on one row -> one provider call (mock counts) | PASS/FAIL |
| Suppression | hard-bounce webhook fixture -> next send skipped | PASS/FAIL |
| Webhook auth | signed fixture accepted; one flipped byte -> 401/403 | PASS/FAIL |
| OTP limits | N+1 sends to one number and one prefix -> 429; wrong code N times -> locked | PASS/FAIL |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain messaging-notifications` | leads to review |
| Gate | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` | PASS/FAIL |
Never send real SMS, WhatsApp or mail to real people as a test: sandbox numbers, provider test modes, inbox simulators (SES), mocks; say which.

## Review checklist
- [ ] Sends go through an outbox/queue with idempotency keys; none inside DB transactions.
- [ ] SPF single record, DKIM 2048 on own domain, DMARC with reports; From aligned.
- [ ] Marketing separated; one-click unsubscribe headers + visible link; consent recorded.
- [ ] Bounce/complaint/unsubscribe webhooks verified and feeding a suppression list.
- [ ] Push tokens cleaned on 404/410/`UNREGISTERED`; FCM HTTP v1 only; APNs headers correct.
- [ ] OTP: CSPRNG, hashed, short expiry, attempt cap, send limits, geo allow-list.
- [ ] Inbound bot/provider webhooks verified on raw body.
- [ ] Templates escaped, localized with fallback, RTL-aware, plain-text part.
- [ ] No OTPs, tokens or personal data in logs or lock-screen payloads.

## Go deeper
- `email-deliverability.md`: open for DNS records, alignment, Gmail/Yahoo/Microsoft rules, bounces and complaints, suppression, provider webhooks, warm-up, symptom-to-checks.
- `push-notifications.md`: open for web push/VAPID, iOS Home Screen push, FCM HTTP v1 and token hygiene, APNs headers/hosts/JWT, payload limits, collapse and TTL.
- `chat-sms-channels.md`: open for SMS/OTP fraud and design, WhatsApp Cloud API windows/templates/pricing/webhooks, Telegram and Discord bots.
- `notification-system-design.md`: open for multi-channel routing, categories and preferences, digests, quiet hours/time zones, fan-out at scale, delivery state machine, SMS segments and email clipping, provider failover, in-app inbox, metrics.

## Sources
- https://support.google.com/a/answer/81126
- https://support.microsoft.com/en-us/outlook/fix-ndr-error-550-5-7-515-in-outlook-com
- https://docs.aws.amazon.com/ses/latest/dg/reputationdashboardmessages.html
- https://firebase.google.com/docs/cloud-messaging/manage-tokens
- https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns
- https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/
- https://www.twilio.com/docs/verify/preventing-toll-fraud
- https://developers.facebook.com/docs/whatsapp/pricing
- https://core.telegram.org/bots/faq
- https://docs.discord.com/developers/interactions/receiving-and-responding.md
- https://www.twilio.com/docs/glossary/what-sms-character-limit
