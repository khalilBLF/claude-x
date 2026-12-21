# Content modelling, localisation, media and migrations

> Read when: designing content types, choosing references vs embedded objects, localising (Arabic + French + English), building image/media pipelines, or changing a live content model.

## Modelling decisions
| Question | Choose | Because |
|---|---|---|
| Reused across pages (author, category, product, CTA) | Reference | One edit, many places; but each level costs a join/expansion |
| Owned by one parent, never reused (FAQ item, slide) | Embedded object / component / block | Atomic edit, no orphan cleanup |
| Page builder | Typed blocks with a short allowlist per page type | Free-form blocks turn into unmaintainable layout data |
| Taxonomy | Separate collection with slug + localised label | Filtering, SEO pages, translation |
| Settings (header, footer) | Singleton/global | One document; cache tag `settings` |
| Repeated scalar (tags) | Array of references, not strings | Renames propagate |

Rules of thumb: no field named `content2`; every type has `slug` (unique per locale), `seo` object, and a stable id. Keep presentation flags (`theme: dark`) to a short enum, never colours or pixel values. Put validation in the CMS (required, regex, max length for titles ~60-70 chars and descriptions ~155-160 for SERP display) so editors get errors at write time.

Rich text: keep the AST (Payload Lexical JSON, Sanity Portable Text, Contentful Rich Text, Strapi blocks). Render with the official renderer and a component map; embedded references in rich text must be expanded by the query (Sanity `markDefs[]{..., reference->}`) or links break.

## Localisation
- **Field-level** (one document, localised fields): Payload `localized: true` per field; Contentful per-field `localized`; Strapi i18n per field; Sanity `sanity-plugin-internationalized-array`. Use when structure is shared and only text differs.
- **Document-level** (one document per language, linked): Sanity `@sanity/document-internationalization`; Directus translations relation; Strapi/Payload locales with separate publish. Use when markets publish on different schedules or differ in structure.
- Arabic: declare RTL in the CMS locale config (Payload locale `{ code: 'ar', label: 'العربية', rtl: true }`), render `<html lang="ar" dir="rtl">` from that flag, never from a hard-coded list in components. Editor fields for Arabic should be RTL too (CMS admin locale settings). Typography, numerals, plural rules: `../arabic-rtl-i18n/MODULE.md`.
- Fallbacks: a fallback chain (`ar -> fr -> en`) is fine for UI strings, dangerous for legal or pricing text. Mark fallback content in preview and count untranslated fields per locale in CI.
- Slugs per locale: Arabic slugs are valid in URLs (percent-encoded on the wire); many teams use Latin transliterated slugs for shareability. Decide once per site; store `slug` localised either way and enforce uniqueness per locale.
- Search: normalise Arabic (alef forms, taa marbuta, diacritics) before indexing: `../search-retrieval/MODULE.md`.

## Media pipeline
- Upload: validate MIME by content sniffing, cap size, reject or sanitise SVG, strip EXIF (GPS), generate a blurhash/LQIP and dominant colour at upload.
- Delivery: CMS image CDN (Sanity image URLs, Contentful Images API, Directus `/assets/:id?width=&format=`, Payload upload sizes + storage adapter + `next/image`). Always request a width that matches `sizes`, prefer AVIF/WebP via format negotiation, and honour hotspot/focal point for crops.
- Directus 12.3 added `ASSETS_TRANSFORM_IMAGE_MAX_OUTPUT_DIMENSION` defaults: oversized transform requests now fail; set it deliberately.
- Alt text is content: a required localised field on image references, not on the asset (the same image needs different alt text in different contexts).
- Video: store a provider id (Mux, Cloudflare Stream, YouTube) and poster, not files in the CMS.

## Migrations by CMS
| CMS | Tool | Notes |
|---|---|---|
| Payload (SQL adapters) | `payload migrate:create`, `migrate`, `migrate:status` | Schema migrations generated from config; data migrations are code in the same file. Payload 4 adds tables/columns (versions, authorship, job leases): generate and review before deploy |
| Payload (Mongo) | data scripts with the Local API | No schema migration; still version the script |
| Strapi 5 | `database/migrations/*.js` run at boot; content-type schema JSON in git | Field renames keep data since 5.57 (writes a migration); component/type renames still lose data |
| Sanity | `npx sanity migration create`, `run` (dry run by default; `--no-dry-run` to write) | Operates on documents via mutations; migrate drafts and versions too (`drafts.`, `versions.` ids) |
| Directus | schema snapshot/apply (`directus schema snapshot`/`apply`), `d6s` CLI (12.3+) for syncing schema between instances | Data changes via SDK scripts or Flows |
| Contentful | `contentful-migration` scripts against an environment | Clone `master` to a new environment, migrate, test, then switch the `master` alias: atomic, reversible |

Expand/copy/contract for renames: add the new field, backfill (script, idempotent, batched, resumable by cursor), switch readers, then remove the old field in a later release. Never rename in the admin UI in production.

Backfill script contract: dry-run flag, batch size 100-500, sleep or concurrency cap under rate limits, log `id -> change`, resume token, and a count before/after. Run on a copy (dataset clone, Contentful environment, DB snapshot) first.

## Importing from WordPress or HTML
Convert HTML to the target AST with the CMS's converter (Portable Text `@portabletext/block-tools`, Payload `convertHTMLToLexical`, Contentful rich text from markdown/HTML libraries); upload images first and map old URLs to asset ids; keep the old URL in a field for redirects; never import `<script>`/inline styles.
