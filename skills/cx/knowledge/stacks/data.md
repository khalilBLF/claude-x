# Data layer (re-verified 2026-12-21 on npm: Prisma 7.10.1 is the latest stable client and CLI (`prev` tag); npm `latest` for `prisma` is 8.0.0-rc.45; drizzle-orm 0.45.4, drizzle-kit 0.31.11)

## Rules for any database
- Money as integers (minor units, or whole DZD). Time stored in UTC. Multi-row writes in one transaction. Unique constraints for idempotency keys.
- Index foreign keys and every column you filter or sort by. Paginate lists (20-50; keyset pagination on large tables). Watch for N+1: one query per row in a list is a bug.
- Read-modify-write on stock, balances or counters: an atomic `UPDATE ... SET qty = qty - 1 WHERE id = ? AND qty > 0` (check the affected row count) or a row lock, never read then write in application code.
- Migrations are code: committed, reviewed, applied by the deploy command. Destructive migrations need a backup and the user's confirmation.
- SQLite for local and small single-server apps; Postgres for multi-user production.

## Prisma 7 (default ORM)
Pin both packages to the same exact version; npm's `latest` tag for the `prisma` CLI points at an 8.0 release candidate (still true 2026-12-21), so never install it unpinned:
`q.mjs npm i -E @prisma/client@7.10.1 @prisma/adapter-better-sqlite3@7.10.1 dotenv && q.mjs npm i -D -E prisma@7.10.1`
(Postgres: `@prisma/adapter-pg` instead of the SQLite adapter.)
Breaking changes from Prisma 6 (from the official upgrade guide):
- Generator `provider = "prisma-client"` (not `prisma-client-js`) with a required `output` path; import the client from that path, not from `@prisma/client`.
- `prisma.config.ts` at the root holds the datasource url, schema path, migrations path and seed command; schema-level `url` is deprecated.
- `.env` is not loaded automatically: `import 'dotenv/config'` in prisma.config.ts and at app start.
- A driver adapter is required: `new PrismaClient({ adapter: new PrismaBetterSqlite3({ url }) })` or `new PrismaPg({ connectionString })`.
- ESM: `"type": "module"`; tsconfig module ESNext, moduleResolution bundler.
Prisma downloads engine binaries from binaries.prisma.sh on init/migrate; a blocked network fails there (environment problem, not code).
Commands: `q.mjs npx prisma migrate dev --name <x>` (local), `npx prisma migrate deploy` (production), `npx prisma generate` after schema changes.
Use a single PrismaClient instance (module-level, reused across hot reloads in dev).

## Drizzle (alternative: no engine binaries, SQL-like API)
`q.mjs npm i -E drizzle-orm@0.45.4 better-sqlite3 && q.mjs npm i -D -E drizzle-kit@0.31.11`. Schema in TypeScript (`sqliteTable` / `pgTable`), migrations with `drizzle-kit generate` then `drizzle-kit migrate`. Check the installed version's README before using relational query APIs.

## Python
SQLAlchemy 2.x (`select()`, `Mapped[...]`, `mapped_column`) with Alembic migrations; or SQLModel for small FastAPI apps. See `python.md`.
