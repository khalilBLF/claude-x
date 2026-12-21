# SHIP: deploy and launch

Only when the user asked to deploy (the hook asks before each deploy or publish command). Nothing goes live without the checks below; a NOT_RUN check is reported as not run, never passed.

## 1. Pick the target (log in DECISIONS.md)
- Next.js, small budget, no own server: Vercel (or similar PaaS). Long-running jobs, SQLite, websockets or a fixed monthly cost: a VPS with Docker (Next: `output: 'standalone'`).
- FastAPI or bots: VPS/Docker or a PaaS with persistent processes; bots on webhooks need HTTPS.
- Expo: EAS Build and Submit (see `knowledge/stacks/mobile.md`).
- Monthly cost from the providers' current pricing pages, else "unknown".

## 2. Pre-flight (all must pass or be justified)
1. `gate.mjs` PASS, `preflight.mjs` (0 fail), `dbcheck.mjs` PASS (or each destructive change backed up and documented), `bundle.mjs` within budget, `smoke.mjs --prod --browser --audit --flows` PASS, `visual.mjs` PASS when a baseline exists, `load.mjs` within budgets for APIs that expect traffic, `feat.mjs list` with nothing STALE, REGRESSED or UNVERIFIED. With GitHub: the `init.mjs --ci` workflow green on the release PR.
2. Env vars: every name in PROJECT_MAP.md "Env vars read by code" exists in `.env.example` and in the host's settings; required vars validated at startup.
3. Database: production DB (Postgres for multi-user), migrations applied with the deploy command (`prisma migrate deploy`, `alembic upgrade head`), indexes on filtered columns, connection pooling on serverless. Old and new code overlap during a deploy: additive migrations ship before the code that needs them, drops one release later.
4. Backups: scheduled, and one restore tested into a fresh DB (a never-restored backup does not count).
5. Protections from `knowledge/checks.md` LAUNCH: rate limits on auth, sign-up, AI and upload routes; spending caps on paid APIs; security headers; error pages without stack traces.
6. Observability: health endpoint, uptime monitor, error tracking, logs without secrets.
7. Domain and HTTPS; email sending domain with SPF, DKIM, DMARC.
8. Rollback plan: the previous deploy or image tag, how to restore the DB, and the trigger agreed before deploying (e.g. 5xx or error rate above the pre-deploy baseline in the first 15 minutes: roll back, then debug).

## 3. Deploy, then prove it live
- Deploy (user confirms), then `smoke.mjs --base https://<live-url> --routes /,/api/health,...` and `flow.mjs --passed --base https://<live-url>` for the main path (use a test account; never real payments).
- Write the deploy steps, env var list and rollback into the README. PROGRESS.md entry with the live URL and evidence.

## Preview deploys and phone users
Deploy with the host's connector or CLI (Vercel, Render, Netlify, Fly...), preview environment first, secrets in the host's settings, never in files. On the URL it returns run `preview.mjs <url> --flows --api --visual` (waits for the deploy, then smoke, verified flows, read-only API checks and visual diff). Send the user the URL, the verdicts and the contact sheet. A protected preview needs a bypass token the user provides (config `preview.headers`, value from an env var). Production deploys only after the preview is green and the user says so.
