# Platform notes and upgrade traps

> Read when: working on a specific CMS version, upgrading (Payload 3 -> 4, Strapi 4 -> 5, Sanity 5 -> 7, Directus 11 -> 12), or choosing between them. Versions checked on npm and release pages 2026-12-19.

## Payload
- Stable `payload` 3.97.0; `4.0.0-beta.15` on the `beta` tag. v4 betas started 2026-10-09.
- v3 facts that bite: Local API `overrideAccess` defaults to `true`; `depth` defaults expand relations (set `depth: 0/1` and `select`); hooks run on Local API calls too (guard side effects with `context`).
- 3.92 raised minimum Node to 22.23.4 (or 24.22.1+).
- v4 breaking changes worth knowing before writing new code: Node 24.15+, Next 16.4+, TypeScript 6.0.3+; `overrideAccess` defaults to `false` on Local API (and on jobs operations); `versions` and authorship (`createdBy`/`updatedBy`) on by default, so SQL projects need migrations; `readVersions` falls back to `read` access; Publish publishes the active locale only (`defaultLocalePublishOption` removed); Slate editor removed (Lexical only), HTML converters replaced by `lexicalHTMLField`/`convertLexicalToHTML`; `afterOperation` `'read'` replaced by `'find'`/`'findByID'`; `beforeValidate`/`beforeChange` see `operation: 'validate'`; `payload-jobs` uses `processingUntil` leases and denies CRUD by default; croner `sloppyRanges` gone (rewrite `/10` style cron). Upgrade codemods exist; read the official migration guide.
- Writing code that runs on both: always pass `overrideAccess` explicitly. That single habit removes the biggest v3/v4 behavioural difference.
- Runs inside Next.js (app folder `(payload)`); TanStack Start adapter in v4. Storage adapters (S3, Vercel Blob, Azure) for uploads; never local disk on serverless.

## Strapi 5
- `@strapi/strapi` 5.67.0. Node 22.19+ (5.59), Node 20 removed (5.61).
- `documentId` (24-char string) identifies a document across locales and draft/published; numeric `id` is per locale/version row. REST URLs use `documentId`.
- Document Service API (`strapi.documents('api::article.article')`) replaces Entity Service (deprecated). Defaults: `status: 'draft'` in the Document Service (server code sees drafts unless you ask for `published`), default locale, `populate` none. REST returns published unless `status=draft`.
- `strapi.query` is deprecated (5.62 era); custom `delete()`/`truncate()` with `limit`/`having`/`where` now throw on PostgreSQL/SQLite.
- Webhooks: per-content-type event selection; no built-in signature: configure a secret header and check it.
- 5.57+ new Media Library (`useLegacyMediaLibrary: true` to keep the old), field renames keep data, partial release publishing option.
- Strapi MCP server GA; Strapi AI for self-hosted Enterprise from 5.59.

## Sanity
- `sanity` 7.1.0 (Studio v7: React and React DOM 19.3.1+, styled-components 6.7+, ~30% faster load; codemod `npx sanity@latest codemod studio-v7`). v5 required React 19.2.2+; TypeGen naming changed in v5 (regenerate types). Auto-updating Studios do not jump majors.
- `@sanity/client` 8.18, `next-sanity` 13.5. Always set `apiVersion` to a fixed recent date and `perspective` explicitly. In current client versions the default perspective is `published`; old `apiVersion` values (before 2025-02-19) default to `raw`, which returns drafts when a token is present.
- GROQ: parameters (`$slug`), projections, `coalesce`, `select`; avoid deep slices (`[10000...10020]`) on large sets: filter by `_id > $lastId` with `order(_id)`.
- Content Releases: versions live under `versions.<id>`; perspectives can stack releases for preview of future state.
- Tokens: viewer token server-only; write tokens only in migration/CI. CORS origins per dataset: list exact origins, no wildcard with credentials.

## Directus
- 11.0 (2024-08) introduced policy-based access; 11.x added visual editor, MCP (11.12, out of beta 11.13), AI assistant (11.14), global drafts (11.16).
- 12.x: 12.2 WYSIWYG TinyMCE -> Tiptap (custom TinyMCE config lost); 12.3 Flow Update/Delete operation changes, image transform output cap, `d6s` CLI; 12.4 inactive collections reject API calls; 12.5 stricter IP policy validation, Preview Base URL; 12.6 requires Node 26.
- SDK `@directus/sdk` 27.x composable client: `createDirectus(url).with(rest()).with(staticToken(t))`; static tokens are full-user credentials: server-only.
- Wrapping an existing database: Directus introspects tables; changing schema outside Directus needs a schema cache refresh.

## Contentful
- CDA `cdn.contentful.com` (published), CPA `preview.contentful.com` (drafts), CMA `api.contentful.com` (writes, `CFPAT-` personal tokens). Three different tokens; only CDA tokens may be considered semi-public, and even those expose every published entry in the environment.
- Environments + aliases: migrate on a cloned environment, then point `master` alias; front ends read the alias, never a dated environment id.
- `include` resolves 1 level of links by default, max 10; resolve links with the SDK and watch payload size. Unpublished targets are left out of `includes` and reported as `unresolvableLink` in `errors`: render a fallback instead of crashing on a missing reference.
- Webhook verification: `x-contentful-signature`, `x-contentful-signed-headers`, `x-contentful-timestamp`; `verifyRequest(secret, {method, path, headers, body}, ttlSeconds)`.

## Choosing quickly
- Next.js app, team writes TypeScript, wants data in own Postgres: Payload.
- Editors need a polished studio, real-time collaboration, visual editing, team accepts SaaS: Sanity.
- Existing SQL database to expose with an admin: Directus.
- Classic REST CMS with plugins and self-hosting, non-developer admins: Strapi.
- Enterprise governance, many brands/locales, budget: Contentful.
