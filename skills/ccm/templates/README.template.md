# <Project name>

<One-line pitch: what it is and for whom.>

## Run locally
```bash
npm ci               # exact versions from package-lock.json
cp .env.example .env   # fill in the values
npm run dev            # the one command; opens http://localhost:3000
```
Requirements: <runtime and version, e.g. Node.js LTS>. <Database note: SQLite file locally, or Postgres started by the dev script.>

## Change the name, brand and prices
Everything editable lives in `<config file path>`:
- Name, logo text, colors: `<keys>`
- Products, prices, currency: `<keys>`
- Languages (Arabic / English) and default language: `<keys>`

## Environment variables
| Name | Required | Purpose |
|---|---|---|
| `<NAME>` | yes/no | <purpose> |

## Deploy
<Step-by-step for the chosen host, including the production database and env vars.>

Production email: configure SPF, DKIM and DMARC on the sending domain so reset emails do not land in spam.

## Limits and protections
<Rate limits, upload size, AI quotas, spending caps and kill switches, and where to change each.>

## Backups and rollback
<How to back up and restore. Last restore test: <date and result>.>
<How to roll back a bad deploy (previous deploy or image tag) and when to do it.>

## Verify it yourself
```bash
node .claude/ultron/gate.mjs          # typecheck, lint, tests, build
node .claude/ultron/feat.mjs list      # every feature and its proof
node .claude/ultron/smoke.mjs --prod --flows   # the real app, every passing feature re-tested
```

## Project files
- `SPEC.md` - what the product is and is not
- `features.json` - every feature with its executable acceptance steps
- `DECISIONS.md` - choices made and why
- `PROGRESS.md` - build log, newest last (git log has the commits)
- `PROJECT_MAP.md` - what each file does, who imports it, routes, models, env vars
- `CLAUDE.md` - instructions for AI coding sessions on this project

## Known limitations
<Anything not done or marked "not run" in the final checks.>
