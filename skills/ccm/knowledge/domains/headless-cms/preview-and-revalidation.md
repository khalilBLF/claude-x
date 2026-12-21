# Preview, visual editing and revalidation

> Read when: wiring draft preview, visual editing or live content, designing cache tags, writing the publish webhook, or debugging "I published but the site did not change" / "drafts leaked". Verified 2026-12-21 (Next.js `revalidateTag` reference, Sanity perspectives docs).

## The two-mode contract
Every CMS integration has exactly two read modes. Encode them once in a data helper and never at call sites.

| | Public mode | Preview mode |
|---|---|---|
| Entry | normal request | `/api/draft` with `path` and a secret query param, or a CMS-signed URL |
| Content | published only | drafts (+ optionally a release) |
| Token | none or read-only published | viewer/draft token, server-only |
| CDN / data cache | on, tagged, revalidate fallback | off (`no-store`, `useCdn: false`) |
| Response caching | shared | `Cache-Control: private, no-store`; cookie-scoped |
| Exit | n/a | `/api/draft/disable`, clears cookie |

Preview entry checklist: constant-time compare of the secret (or the CMS's own validator), `path` must start with `/` and not `//`, allowlist of path prefixes, look up the document to confirm it exists, then enable draft mode and redirect. Never echo the secret into the redirect URL.

## Per-CMS preview mechanics
- **Payload**: `versions: { drafts: true }` (v4 enables versions by default). Read drafts with `draft: true` in Local/REST API; Live Preview posts the form state to the front end via `postMessage`, so the front end must check `event.origin` against the admin URL (see `../frontend/MODULE.md`). Payload 4 Publish publishes only the active locale by default.
- **Strapi 5**: Draft & Publish per content type; REST/GraphQL return published unless `status=draft` with a token allowed to read drafts. Preview button is configured in `config/admin` preview handler returning the front-end URL; give it a secret. Content History and Releases are separate: a release publishes many documents at once (partial publishing opt-in since 5.57).
- **Sanity**: drafts are documents with `drafts.` id prefix; versions in a release use `versions.<releaseId>.` prefix. Perspectives: `published` (the default since API version 2025-02-19; older `apiVersion` dates default to `raw`), `drafts` (draft over published), `raw` (everything), or an ordered release stack `['rA','rB']` (left wins, `published` appended automatically; needs `useCdn: false`). Presentation tool + `@sanity/visual-editing` give click-to-edit overlays via stega-encoded strings: turn stega off for metadata, `<title>`, JSON-LD and anything compared as a string (stega characters break equality and SEO). `defineLive` from `next-sanity` handles live updates and tag revalidation together.
- **Directus**: content versions (global drafts since 11.16); Visual Editor with field-level permissions; Live Preview URL with a Preview Base URL setting (12.5). Read a version with the `version` query parameter.
- **Contentful**: drafts come only from the Content Preview API (`preview.contentful.com`, CPA token); never send the CPA token to the browser. Live preview SDK (`@contentful/live-preview`) with inspector mode tags.

## Tag design that survives real edits
- Tag every fetch with: the type (`post`), the document (`post:<id>`), and the locale when localised (`post:<id>:ar`). Use ids, not slugs, as the primary tag; add slug tags only for lookups by slug.
- Listing and navigation pages tag the type; a single publish then refreshes them.
- References: when A embeds B, A's fetch also carries `b:<id>`. Generate tags from the query projection, not by hand, or a renamed reference silently stops invalidating.
- Deletes and unpublishes need the same webhook path; many default webhook filters fire only on create/update. Subscribe to delete/unpublish events explicitly.
- Keep a fallback time revalidate (for example 3600 s) on public pages: a lost webhook then costs at most an hour.
- Batch storms: bulk publishes (releases, imports) send hundreds of webhooks. Strapi 5.57+ has `deduplicateReleaseWebhooks`; elsewhere coalesce tags in a short queue (debounce 2-5 s) and revalidate the set once.

## Webhook handler contract
1. Read the raw body, verify (Contentful `verifyRequest` from `@contentful/node-apps-toolkit` with signed headers + timestamp; Sanity `isValidSignature` from `@sanity/webhook` or `parseBody` in `next-sanity/webhook`; Strapi/Directus/Payload: a shared secret header you configure, compared in constant time).
2. Parse; map to tags (`type`, `type:id`, previous slug if sent; include it in the webhook projection).
3. Revalidate; return 200 quickly. Revalidation is idempotent, so retries are harmless; no database writes needed.
4. Log the tag set with a request id. A 401 storm in logs means a rotated secret, not an attack, more often than not.

## "Published but stale": first three checks
1. Does the fetch for that page carry the tag the webhook revalidates? (Log tags in both places.)
2. Did the webhook fire and pass verification? (CMS delivery log, handler log.)
3. Is a CDN in front (Vercel, Cloudflare, Fastly) caching the HTML independently of the framework cache? Purge or set `s-maxage` consistent with revalidation.
Then: the CMS's own CDN (Sanity `useCdn`, Contentful CDA) has short propagation; wait or bypass for the webhook-triggered refetch.
Next 16 specifics (docs read 2026-12-21): `revalidateTag(tag, 'max')` only marks data stale; the next visitor still gets the old page while it regenerates (expected stale-while-revalidate, reported by editors as "stale once"). Use `{ expire: 0 }` from the webhook when the first view after publish must be fresh. A tag longer than 256 characters is never attached to cached data, so revalidating it is a silent no-op (title-based or long composite tags). Several Next instances without the cache handler's distributed tag coordination revalidate only the instance that received the webhook. The one-argument `revalidateTag(tag)` is deprecated.

## "Drafts leaked": first three checks
1. Which token does the production client use, and what perspective/status does it default to?
2. Did a preview cookie get cached by a shared cache (missing `private, no-store`)?
3. Was a page statically built while draft mode was on (build-time env with a draft token)?

## Live content
Sanity Live Content API and Directus WebSockets push updates; use them for previews and for genuinely live pages (scores, stock), not as a substitute for caching. Live subscriptions per visitor cost connections: gate them behind preview or high-value pages.
