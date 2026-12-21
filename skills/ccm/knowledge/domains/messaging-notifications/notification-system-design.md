# Notification system design

> Read when: notifications become a subsystem rather than a `sendMail` call: several channels (in-app, push, email, SMS, WhatsApp), user preferences and categories, digests and batching, quiet hours and time zones, fan-out to many users, provider failover, delivery tracking, template versioning and localization, an in-app inbox. Queue semantics: `../distributed-messaging/MODULE.md`; realtime transport for the inbox: `../realtime-networking/MODULE.md`; Arabic plurals and RTL: `../arabic-rtl-i18n/MODULE.md`. Verified: 2026-12-19.

## 1. Data model: intent, recipient, delivery
Separate three things that naive code merges into one `send()`:

| Table | One row per | Key columns |
|---|---|---|
| `notification` | recipient x event | `id`, `user_id`, `kind`, `category`, `payload` (ids, not rendered text), `dedupe_key` UNIQUE, `created_at`, `read_at`, `expires_at` |
| `delivery` | notification x channel attempt | `notification_id`, `channel`, `status`, `provider`, `provider_msg_id`, `attempts`, `next_attempt_at`, `last_error` |
| `preference` | user x category x channel | `enabled`, `mode` (`instant`/`digest`/`off`), `updated_at`, `source` |
| `user_contact` | user x address/token | verified flag, `last_seen_at`, suppression reason |

- `dedupe_key` (e.g. `comment:123:user:9`) makes the producer idempotent: the same domain event retried creates one notification.
- Render at send time from the payload and the current template version, so a typo fix or a deleted comment does not ship stale text; store the rendered subject/body on the delivery only for audit.

## 2. Categories are the contract with the user
Keep 5-12 categories, each with defaults decided once:

| Category | Opt-out? | Default channels | Quiet hours | TTL |
|---|---|---|---|---|
| Security (login alert, password change, OTP) | No (channel choice only) | push + email, SMS for OTP | Bypass | Minutes (OTP) to days |
| Transactional (order shipped, payment failed) | No, but channel choice | push, email | Respect except time-critical | Hours-days |
| Activity (comments, mentions, likes) | Yes | in-app, push, digest email | Respect | Days |
| Product updates / marketing | Opt-in where required, always unsubscribable | email, in-app | Respect | Days |

Marketing never shares a category, stream or sending subdomain with security mail (main module rule 5).

## 3. Routing algorithm per notification
1. Load preferences for (user, category); category defaults fill gaps; a `none` result stops here (record `suppressed:preference`).
2. Filter channels by reachability: verified email not suppressed, push token seen recently, phone verified and country allowed, WhatsApp opt-in.
3. Apply quiet hours in the user's IANA time zone; defer non-urgent channels to the window end.
4. Apply frequency caps (per user per channel per day, stricter for marketing); over cap: digest or drop by category rule.
5. Choose instant channels and schedule fallbacks: push now, email at +15 min only if `read_at` is still null.
6. Enqueue one delivery job per chosen channel with idempotency key `notification_id:channel`.

Expert moves:
- Reading on any channel cancels pending fallbacks and clears the badge everywhere: one `read_at`, many devices.
- High-priority classes (OTP, security) run on their own queue and worker pool: a 1M-user campaign must never delay a login code.
- Store the routing decision (channels chosen, reasons skipped) on the notification; "why didn't I get it?" becomes a lookup.

## 4. Time zones and quiet hours
- Store the IANA zone (`Africa/Algiers`, `Europe/Paris`), never a fixed offset: DST changes offsets twice a year in many zones.
- "Send at 09:00 local" for a global audience is a schedule per time zone bucket, computed per user; a single UTC cron hits some users at night.
- Defaults: quiet 22:00-08:00 local for non-urgent categories; let users change it; security and OTP bypass.
- When the zone is unknown, use the device's reported zone from the last app session, then the country's main zone, and avoid scheduling marketing at all until known.

## 5. Digests and batching
- Window per (user, category, digest key): the first event creates a delayed job at `window_end`; later events only append; the job renders "Amina and 4 others commented on Plan B".
- Collapse instant pushes for the same thread with collapse keys (`apns-collapse-id`, FCM `collapse_key`, web push `topic`) so the lock screen shows one updated alert.
- Edits and deletes before the window closes must update or cancel the pending item; render from current state at send time.
- Digest emails need their own unsubscribe and must skip items already read in-app.

## 6. Fan-out at scale
- Never loop recipients inside a request. A broadcast becomes: segment query -> chunk jobs (around 1,000 recipients each) -> per-recipient routing -> per-channel delivery queues.
- Rate-limit by provider account and destination (token bucket), and respect provider batch sizes (FCM `sendEach` up to 500, SES/Resend batch APIs) rather than raising concurrency.
- Make the broadcast resumable: a `broadcast_progress` cursor and per-recipient dedupe keys, so a crash at 60% does not resend to the first 60%.
- Cost check before sending: recipients x channel unit cost x SMS segments (section 8) shown to the operator who presses Send.

## 7. Delivery state machine and webhooks
`queued -> sending -> accepted (provider took it) -> delivered -> opened/clicked`, with terminal `bounced`, `failed`, `suppressed`, `expired`.
- "Sent" means the provider accepted it, not that the user got it; report delivery rate from provider webhooks.
- Webhooks arrive out of order and duplicated: rank statuses and only move forward (`delivered` never returns to `accepted`); dedupe by provider event id.
- Expire undelivered time-bound items (OTP after its validity, "your driver is here" after minutes): sending late is worse than not sending.

## 8. Templates and content per channel
- Version templates; keep `kind -> template_id@version` in code review; locale fallback chain such as `ar-DZ -> ar -> fr -> en`, chosen per user, not per server.
- SMS segments decide cost: GSM-7 text fits 160 characters (153 per part when split); any character outside GSM-7 (Arabic letters, emoji, even curly quotes) switches the whole message to UCS-2: 70 characters (67 per part). An Arabic OTP message of 100 characters is 2 billed parts. Keep Arabic SMS short, or send OTP via WhatsApp/authenticator where possible.
- Push: title + one line; no personal data on the lock screen (main module Security); deep link to the in-app item.
- Email: always a plain-text part; Gmail clips HTML larger than about 102 KB (hiding the footer and unsubscribe link); classic Outlook for Windows renders with Word's engine, so test tables and buttons there; set `dir="rtl"` and `lang` per locale.
- Escape user values in every channel (HTML, Markdown for Telegram/Discord, WhatsApp template params).

## 9. Provider failover
- Keep a second provider for SMS and email only if you test it monthly; an untested fallback fails when needed.
- Fail over on definite errors (auth failure, 5xx before acceptance, connection refused), not on timeouts: after a timeout the first provider may still deliver, and failing over doubles the message. For OTP a duplicate is acceptable; for marketing or invoices it is not.
- Pin each delivery to the provider that accepted it, so webhooks and suppression lists stay consistent.

## 10. In-app inbox
- The `notification` table is the source of truth; push, email and SMS are copies.
- Unread count from a counter maintained on insert/read (or a cached `count(*) where read_at is null` with an index on `(user_id, read_at)`), pushed over SSE/WebSocket; never recount per page view at scale.
- Keep 90 days (or your retention class) and delete with the user (`../privacy-compliance/MODULE.md`).
- Pagination by `(created_at, id)` cursor, not offset.

## 11. Metrics that matter
| Metric | Alert when |
|---|---|
| OTP/security p95 event -> provider accepted | Above a few seconds |
| Delivery rate per channel and provider | Drops vs 7-day baseline |
| Opt-out and unsubscribe rate per category | Rises after a new notification kind ships |
| Spam complaint rate (email) | Approaches 0.1% |
| SMS cost per day and per country prefix | Unusual country mix (pumping) |
| Dead push tokens removed per day | Spikes (app release broke token refresh) |

## 12. Build or buy
Hosted notification infrastructure (preferences UI, digests, inbox, multi-provider routing) saves months when you need many channels fast; your own tables win when notifications are core, data must stay in a region (Algeria hosting, see `../privacy-compliance/algeria-18-07.md`), or volume makes per-message pricing expensive. Either way keep the `notification` record and preferences in your database so you can migrate.

## 13. Symptom -> first three checks
| Symptom | Check 1 | Check 2 | Check 3 |
|---|---|---|---|
| User got the same alert twice | Producer `dedupe_key` | Delivery idempotency key on retry | Failover after timeout |
| OTP slow during a campaign | Shared queue with bulk | Provider rate limit hit | Worker pool size |
| Users complain of spam, uninstalls rise | Frequency caps | Missing digests | Category defaults too loud |
| Push at 3 a.m. | Stored offset instead of IANA zone | Quiet hours not applied to fallbacks | Scheduler in UTC |
| Arabic SMS bill doubled | UCS-2 segments | Long template | Retries on timeout |
| Email footer and unsubscribe missing in Gmail | HTML over ~102 KB clipped | Inline images/CSS bloat | Tracking parameters on every link |

## Sources
- SMS character limits, GSM-7 vs UCS-2 (Twilio): https://www.twilio.com/docs/glossary/what-sms-character-limit
- Gmail clipping at about 102 KB hides unsubscribe links and the open pixel (SendGrid support): https://support.sendgrid.com/hc/en-us/articles/9298249378075--Message-clipped-Emails-Sent-to-Gmail-Inboxes
