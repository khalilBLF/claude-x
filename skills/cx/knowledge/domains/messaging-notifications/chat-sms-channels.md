# SMS, OTP, WhatsApp, Telegram and Discord

> Read when: sending SMS or one-time codes, defending against SMS pumping, integrating the WhatsApp Cloud API, building a Telegram or Discord bot, or verifying their webhooks. MFA policy itself (which factors to allow) is in `../auth-identity/passkeys-mfa.md`. Verified: 2026-12-19.

## 1. SMS pumping (toll fraud) is the default threat
Attackers script your "send code" endpoint to premium or partner-controlled number ranges and share the termination revenue. You pay per message. Layer these (no single control is enough, as Twilio itself warns):
1. **Geo allow-list**: disable every destination country you do not serve (Twilio Verify Geo Permissions or your own prefix check before calling the provider).
2. **Rate limits** by phone number, number prefix/range, IP, device id and account; exponential delay between resends to one number; offer "call me" only after several SMS attempts, or disable voice entirely if unused.
3. **Fraud guard** features of the provider (Twilio Verify SMS Fraud Guard) on.
4. **Conversion monitoring**: verified / sent per country per hour; alert when it drops, especially in a country you do not market to. A usage trigger (spend alert) as last line.
5. **Friction before the first SMS**: bot detection or CAPTCHA on signup, email confirmation before phone enrollment, carrier lookup to send only to mobile numbers.
6. **Signals**: traffic from Tor, proxies, VPNs and cloud ranges; sequential numbers; many sends, no verifies.

## 2. OTP design
| Property | Value | Why |
|---|---|---|
| Generator | CSPRNG (`crypto.randomInt`, Python `secrets.randbelow`) | `Math.random`/`random` are predictable |
| Length | 6 digits minimum | NIST's OTP floor (see `../auth-identity/passkeys-mfa.md`) |
| Storage | HMAC/hash of the code, never plaintext; purpose + recipient bound | DB read must not reveal live codes |
| Lifetime | a few minutes; one live code per (recipient, purpose); resend replaces | old codes multiply guessing chances |
| Attempts | small cap per code, then invalidate; lockout + alert per account | online guessing |
| Compare | constant-time; decrement attempts before comparing | races and timing |
| Responses | identical whether the number exists or not | enumeration |
| Logs | never the code, never the full number (mask) | logs leak |
| Provider verify APIs | Twilio Verify etc. store codes for you and add fraud tooling | prefer them unless you need custom channels |

Prefer WhatsApp/email/passkeys/TOTP where policy allows: SMS is a restricted authenticator under NIST 800-63B-4 and is SIM-swap prone.

## 3. WhatsApp Cloud API (verified 2026-12)
- **24-hour customer service window** opens when the user messages you. Inside it, free-form (text, media) messages are free; outside it, only **approved templates** can be sent.
- **Template categories**: marketing, utility, authentication. The category Meta assigns sets the price; review it after approval. Utility templates sent inside an open window are free.
- **Pricing**: per message since 2025-07-01 (conversation-based pricing is deprecated); rates by category, volume tier and recipient country; Meta changes prices only on the first day of a quarter. Free-entry windows from certain ads last 72 h.
- **Currency** of a WhatsApp Business Account cannot be changed later (new currencies, e.g. local billing, need a new account): decide before onboarding.
- **Webhooks**: GET verification echoes `hub.challenge` when `hub.mode=subscribe` and `hub.verify_token` equals yours; POST events carry `X-Hub-Signature-256: sha256=<hex HMAC of raw body with the app secret>`. Status events (`sent`, `delivered`, `read`, `failed`) arrive separately and possibly out of order: store the furthest state.
- **Inbound handling**: dedupe on the message id (`wamid...`); ack 200 fast, process in a queue; Meta retries non-2xx.
- **Templates in code**: reference by name + language code; parameters are positional or named per template; a missing or mismatched parameter fails at send time, so validate before queuing.
- **Opt-in**: record consent per number with source and time; marketing templates need it and users can block you, which hurts quality rating and limits.

Signature check (Node):
```ts
app.post('/webhooks/whatsapp', express.raw({ type: 'application/json' }), (req, res) => {
  const sig = req.get('x-hub-signature-256') ?? '';
  const mac = 'sha256=' + crypto.createHmac('sha256', process.env.META_APP_SECRET!).update(req.body).digest('hex');
  const ok = sig.length === mac.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(mac));
  if (!ok) return res.sendStatus(401);
  queue.add('wa-event', JSON.parse(req.body.toString('utf8')));
  res.sendStatus(200);
});
```

## 4. Telegram bots (verified 2026-12)
- **Webhook or `getUpdates`, never both**: while a webhook is set, long polling fails. Local dev: delete the webhook first.
- **`setWebhook`**: ports 443, 80, 88, 8443 only; `secret_token` (1-256 chars `A-Z a-z 0-9 _ -`) comes back in `X-Telegram-Bot-Api-Secret-Token` on every update: compare it in constant time and reject otherwise. `max_connections` 1-100, default 40. `drop_pending_updates` discards the backlog (use on redeploys that changed handlers).
- **Retries**: non-2xx makes Telegram retry for a while; a handler that throws on one bad update blocks the queue behind it. Catch per update, log, return 200, and dedupe on `update_id`.
- **Rate limits**: about 1 message/s per chat (bursts then 429), 20 messages/min per group, about 30 messages/s for broadcasts. Paid broadcasts (enabled in BotFather) reach 1,000 messages/s at 0.1 Telegram Stars per message above the free 30/s, charged only for delivered ones, and need at least 100,000 Stars on balance and 100,000 monthly active users. Queue outbound sends with a per-chat token bucket and a global one; on 429 wait for the `retry_after` the error gives.
- **Bot token** = full control of the bot: keep it in secrets, never in client code; `revoke` via BotFather if leaked.

## 5. Discord interactions (verified 2026-12)
- **Verify every request**: Ed25519 signature in `X-Signature-Ed25519` over `X-Signature-Timestamp` + raw body, with the app's public key; reply 401 on failure. Discord deliberately sends invalid signatures and removes your endpoint URL if you accept them.
- **PING** (`type: 1`) -> respond `{ "type": 1 }` (PONG) with a JSON content type.
- **3-second deadline** for the initial response, else the token is invalidated. For slow work respond with type 5 (`DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE`, user sees "thinking"), then edit/follow up with the interaction token, valid 15 minutes.
- On serverless/edge hosts, defer first and do the work in a queue or `waitUntil`, since the function may be frozen after the response (`../serverless-edge/MODULE.md`).

```ts
import { verifyKey, InteractionType, InteractionResponseType } from 'discord-interactions';
export async function POST(req: Request) {
  const raw = await req.text();
  const ok = await verifyKey(raw, req.headers.get('x-signature-ed25519') ?? '', req.headers.get('x-signature-timestamp') ?? '', PUBLIC_KEY);
  if (!ok) return new Response('bad signature', { status: 401 });
  const i = JSON.parse(raw);
  if (i.type === InteractionType.PING) return Response.json({ type: InteractionResponseType.PONG });
  await queue.send({ token: i.token, data: i.data });
  return Response.json({ type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE });
}
```
Check whether your `discord-interactions` version's `verifyKey` is sync or async before copying.

## 6. Cross-channel orchestration
- One `notifications` table, one row per (event, user), fan out to channel rows; each channel row has its own status, provider id, attempts.
- Fallback chains (push -> WhatsApp -> SMS -> email) need a delay and a "seen/opened" check, otherwise users get all four.
- Per-channel cost caps per user per day (SMS and WhatsApp marketing cost real money).
- Time zones: schedule in the user's zone; quiet hours default (e.g. 22:00-08:00 local) for non-urgent kinds.
- Arabic/French/darja templates: separate approved WhatsApp templates per language; SMS in Arabic uses UCS-2 encoding, so each segment holds fewer characters than GSM-7 Latin text and costs more segments: keep codes messages short.

## Sources
- https://www.twilio.com/docs/verify/preventing-toll-fraud
- https://developers.facebook.com/docs/whatsapp/pricing
- https://core.telegram.org/bots/faq
- https://core.telegram.org/bots/api#setwebhook
- https://docs.discord.com/developers/interactions/overview
- https://docs.discord.com/developers/interactions/receiving-and-responding.md
