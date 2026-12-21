# Framework trust boundaries: where auth really happens in 2026 stacks

> Read when: securing or reviewing a Next.js/React Server Components app (proxy.ts, middleware.ts, `"use server"`, route handlers), Supabase/Postgres RLS (views, `security definer`, policies), ORM raw-query and mass-assignment escape hatches (Prisma, Sequelize, SQLAlchemy, Django, Rails, Laravel), GraphQL resolvers, or parsing XML/YAML/model files in Python; triaging a framework CVE. Verified: 2026-12-21.

The recurring 2025-2026 failure is not a missing check but a check placed at a layer the framework does not treat as a boundary. For each stack: the real boundary, the trap, the fix.

## 1. Next.js and React Server Components
| Surface | What is true | Do this |
|---|---|---|
| `proxy.ts` (renamed from `middleware.ts` in Next 16; Node runtime only) | Next.js says not to use it as the sole protection of routes. CVE-2025-29927 let a crafted `x-middleware-subrequest` header skip middleware entirely (fixed 14.2.25, 15.2.3; backports 13.5.9, 12.3.5) | Optimistic redirects only. Real checks in the Data Access Layer. Strip `x-middleware-subrequest` at the edge if you run older versions |
| Server Actions / Server Functions | Every exported action is reachable by a direct POST, even if no UI imports it. A page-level `auth()` + `redirect()` does not cover actions defined in that page | `auth()` + ownership check + schema validation inside every action (or in a `server-only` DAL it calls) |
| Action return values | Serialized to the client | Return `{ ok: true }` or a DTO, never the ORM row |
| Closed-over variables in inline actions | Encrypted and round-tripped through the client; key regenerated per build | Do not close over secrets; self-hosted multi-instance needs one `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` (16/24/32-byte base64) |
| CSRF | Actions are POST only and Next compares `Origin` with `Host`/`X-Forwarded-Host` | Behind a proxy that rewrites Host, set `experimental.serverActions.allowedOrigins` exactly; do not widen with `*` |
| Server -> Client props | Whatever a Server Component passes to a `"use client"` component ships in the payload | DTOs from a DAL marked `import 'server-only'`; React taint APIs (`experimental.taint`) as a second layer only |
| `/[param]/` folders, `searchParams` | Attacker input | Validate; never derive role from them |

**Framework RCE patch SLA.** CVE-2025-55182 ("React2Shell", disclosed 2025-12-03, critical): RSC payload deserialization in `react-server-dom-{webpack,turbopack,parcel}` 19.0.0-19.2.0 allowed unauthenticated RCE. Fixed React 19.0.1/19.1.2/19.2.1; Next.js 15.0.5, 15.1.9, 15.2.6, 15.3.6, 15.4.8, 15.5.7, 16.0.7. Lesson: any framework endpoint that decodes a rich wire format (RSC/Flight, ViewState, Java serialization, pickle) is pre-auth attack surface. Rule of thumb: critical pre-auth RCE in your framework with a public exploit = patch or block at the WAF within 24 h, then check logs back to the disclosure date for exploitation.

Audit order Next.js recommends, and it is right: DAL isolation (no DB package or `process.env` outside it) -> every `"use server"` file (validated args, re-authorized, ownership, filtered return) -> `"use client"` props typed too broadly -> bracket params -> `proxy.ts` and `route.ts` with ordinary pentest techniques.

## 2. Supabase and Postgres RLS
| Trap | Why it leaks | Fix |
|---|---|---|
| View over RLS tables | Views run with the owner's rights (usually `postgres`) and bypass RLS | Postgres 15+: `create view ... with (security_invoker = true)`; older: revoke from `anon`/`authenticated` or move to an unexposed schema |
| `security definer` function | Runs as its creator; a caller can shadow objects through `search_path` | `set search_path = ''`, schema-qualify every name, never place it in an exposed schema, `revoke execute ... from public, anon` |
| Policy reads `user_metadata` / `raw_user_meta_data` | Users can edit it themselves | Authorization data in `raw_app_meta_data` (JWT `app_metadata`) or your own table |
| Policy without `to authenticated` | Applies to `public`, which includes `anon` | Add `to authenticated` to every non-public policy |
| Table owner and `service_role` | Owner bypasses RLS unless `force row level security`; secret key bypasses RLS only when no user JWT is attached | `alter table ... force row level security` where owner-run code reads it; secret key only in server code |
| Slow RLS | `auth.uid()` re-evaluated per row; unindexed policy column = seq scan | `(select auth.uid())` (initPlan, once per statement) and an index on the policy column |

Test policies as each role, not as `postgres`: in SQL, `set local role authenticated; set local request.jwt.claims = '{"sub":"<uuid>"}';` inside a transaction, or pgTAP; in the app, two test users and the anon key. Supabase Advisors (Studio, `supabase db advisors`, or MCP `get_advisors` type `security`) flag RLS disabled in public (0013), RLS on with no policy (0008), security definer views (0010), mutable function search path (0011), policies reading user metadata (0015), permissive policies (0024) and definer functions executable by `anon` (0028): run them after every migration and fail CI on new findings. Session and token details: domain `auth-identity`; tenancy design: domain `architecture`.

## 3. ORM escape hatches (where injection and mass assignment come back)
| Stack | Injection hatch (never with interpolated input) | Mass-assignment hatch |
|---|---|---|
| Prisma | `$queryRawUnsafe`, `$executeRawUnsafe`, `Prisma.raw` (the tagged `$queryRaw\`...\`` is parameterized) | `data: req.body` / spread into `create`/`update` |
| Sequelize / TypeORM / Knex | `sequelize.literal`, `query(\`...${x}\`)`, `.whereRaw(str)`, `.orderBy(userCol)` | `Model.create(req.body)`, `merge(entity, body)` |
| SQLAlchemy | `text(f"...")`, `.order_by(text(user))` | `Model(**request.json)` |
| Django / DRF | `.extra()`, `RawSQL`, `cursor.execute(f"...")` | `ModelForm` or `ModelSerializer` with `fields = "__all__"` |
| Rails | `where("name = '#{x}'")`, `order(params[:sort])` | `params.permit!`, `params.require(:user).permit(:role)` |
| Laravel | `DB::raw`, `whereRaw` with concatenation | `protected $guarded = []`, `Model::unguard()` |
Sort and column names cannot be bound parameters: map them through an allowlist dictionary.

## 4. GraphQL
Authorize in resolvers (or a policy layer they all call), per field and per object, not only at the gateway. Aliases and batched operations turn one HTTP request into hundreds of login or OTP attempts: count operations and aliases in the rate limiter, cap depth and cost (probe `graphql-no-depth-or-cost-limit` in domain `api-design`), and disable suggestions and introspection on public production endpoints when the schema is not public.

## 5. Parsers and loaders whose defaults changed
| Library | Current fact | Consequence for review |
|---|---|---|
| PyYAML 6.x | `yaml.load(s)` without `Loader` raises `TypeError` | The real bug is `Loader=yaml.Loader/UnsafeLoader/FullLoader` or `unsafe_load`; ruamel `YAML(typ="safe")` is safe |
| lxml | `XMLParser` defaults to `resolve_entities='internal'` since 5.0; `etree.iterparse()` and `ETCompatXMLParser()` still resolved external entities before 6.1.0 (CVE-2026-41066, fixed 2026-04-18); `no_network=True` does not stop `file://` | Require lxml >= 6.1 or pass `resolve_entities=False`; `defusedxml` for stdlib parsers |
| Python `tarfile` | 3.14 defaults extraction to the `data` filter | On 3.12/3.13 pass `filter="data"` explicitly |
| PyTorch | `torch.load` defaults to `weights_only=True` since 2.6 | `weights_only=False` on a downloaded checkpoint is pickle RCE; prefer safetensors (domain `numerical-gpu`) |
| .NET | `BinaryFormatter` implementation removed in .NET 9 | Legacy code paths throw; do not re-enable via compatibility packages for untrusted data |
| Java | `ObjectInputStream.readObject` on network/file input = gadget-chain RCE | JSON; or a JEP 290 `ObjectInputFilter` allowlist |

## 6. Symptom -> first three checks
| Symptom | Check first |
|---|---|
| Protected Next.js page data reachable with no session | Auth only in `proxy.ts`/layout; Server Action or `route.ts` without its own `auth()`; Next version below the CVE-2025-29927 fix |
| Anonymous Supabase client reads a table it should not | View without `security_invoker`; policy missing `to authenticated`; RLS disabled on a new table |
| Users can make themselves admin | Policy or check reads `user_metadata`; mass assignment of `role`; Server Action trusts a form field |
| Raw SQL injection despite "we use an ORM" | `*Unsafe`/`raw`/`literal`/`extra` call with template strings; user-chosen sort column |
| XML import reads `/etc/passwd` in a test | `lxml` < 6.1 `iterparse`; Java factory without `disallow-doctype-decl`; .NET `DtdProcessing.Parse` |
| Login brute force passes the rate limiter on GraphQL | Aliased or batched mutations counted as one request |

## Sources
- Next.js data security guide (updated 2026-11-11): https://nextjs.org/docs/app/guides/data-security
- Next.js, renaming Middleware to Proxy: https://nextjs.org/docs/messages/middleware-to-proxy
- Vercel postmortem, CVE-2025-29927: https://vercel.com/blog/postmortem-on-next-js-middleware-bypass
- Vercel summary of CVE-2025-55182: https://vercel.com/changelog/cve-2025-55182
- Supabase Row Level Security guide: https://supabase.com/docs/guides/database/postgres/row-level-security
- lxml 5.0 changelog: https://lxml.de/changes-5.0.0.html ; CVE-2026-41066 write-up: https://zeropath.com/blog/cve-2026-41066-lxml-xxe-local-file-disclosure
- PyTorch 2.6 release blog (`weights_only` default): https://pytorch.org/blog/pytorch2-6/
