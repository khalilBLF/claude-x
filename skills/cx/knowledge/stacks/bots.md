# Bots (versions re-verified 2026-12-21: grammy 1.48.0, telegraf 4.16.3, aiogram 3.34.0 (Python 3.11-3.15), python-telegram-bot 22.8)

## Choose
- TypeScript: grammY (`npm i -E grammy`), active and typed. Python: aiogram 3 (async, Router + Dispatcher) or python-telegram-bot 22.
- Long polling for development and small bots; webhooks behind HTTPS for production and serverless.

## Rules
- Token only in env vars; never logged, never in the repo (preflight scans code and git history).
- Webhooks: set a `secret_token` when registering and reject requests whose `X-Telegram-Bot-Api-Secret-Token` header does not match (constant-time compare). Ports 443, 80, 88 or 8443 only. Answer fast (200) and process slow work in a queue.
- State in a database, not in memory (restarts lose it). Idempotency by `update_id`: Telegram retries deliveries.
- Rate limits (Bots FAQ, 2026): about 1 message per second per chat, 20 per minute per group, about 30 per second overall for broadcasts (paid broadcasts go higher). Queue outgoing messages per chat and back off on 429 by its `retry_after`; a broadcast to many users is a throttled job, never a loop.
- Every handler validates input (lengths, commands, callback data) and has an error handler that logs with an id and replies with a friendly message.
- Paid AI calls inside a bot get per-user quotas and a daily cap (checks.md C1, C6, C11).
- aiogram 3: `Router`, `Dispatcher`, filters like `F.text`; v2 `executor` and `dp.message_handler` patterns are gone. python-telegram-bot 22: `Application.builder().token(...).build()`, async handlers.

## Verification
- Unit-test handlers as functions (pure logic: parsing, formatting, permissions).
- Webhook mode: features.json HTTP steps against the webhook route with a sample update JSON (`POST /webhook {...} -> 200`), including a wrong secret header (`-> 401` or `403`).
- Real Telegram behavior (delivery, buttons on devices) is "manual" unless the user provides a test bot token.
