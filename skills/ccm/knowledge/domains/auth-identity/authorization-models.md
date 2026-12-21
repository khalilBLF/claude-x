# Authorization models

> Read when: designing roles and permissions, multi-tenant access, sharing ("share this doc with Ana"), admin hierarchies, or choosing between RBAC, ABAC, ReBAC, OpenFGA, Cedar or database RLS.

## Choose the model
| Model | Decision based on | Good for | Breaks down when |
|---|---|---|---|
| RBAC | User's role (per tenant) | Few fixed roles: owner, admin, member, viewer | Per-object sharing, nested groups, folder inheritance |
| ABAC | Attributes of user, resource, context (time, IP, plan) | Rules like "managers approve expenses under 1,000 in their department" | Rules multiply and nobody can answer "who can see X?" |
| ReBAC | Relationships in a graph (user member of team, team viewer of folder, folder parent of doc) | Google-Docs-style sharing, hierarchies, multi-tenant orgs | You need many attribute conditions (combine with ABAC conditions) |
| RLS (database) | Policies on rows evaluated by Postgres | Supabase/PostgREST apps where clients query the DB directly | Complex graphs; policies get slow without care |

Start with RBAC scoped by tenant. Add ReBAC when sharing or inheritance appears; add a policy engine when non-engineers must review rules or several services need the same decisions.

## Engines (verified 2026-12-18)
- OpenFGA: Zanzibar-style ReBAC, CNCF incubating since 2025-11. Has `Check`, `ListObjects` ("which docs can Ana view?") and `ListUsers` ("who can view doc 7?"). Conditions (CEL) cover attribute checks.
- Cedar: policy language from AWS, in the CNCF sandbox since early 2026; supports RBAC, ABAC and relationship-style checks through entity hierarchies; analysable (formally verified core); used by Amazon Verified Permissions.
- Oso: the open-source library is archived and unmaintained; Oso Cloud (hosted, Polar language) continues. Do not start new projects on the OSS library.
- Others (Casbin, OPA/Rego, SpiceDB, Permify) exist; check their current release activity before adopting.

## RBAC done properly
```sql
create table memberships (
  user_id uuid not null references users(id),
  org_id uuid not null references orgs(id),
  role text not null check (role in ('owner','admin','member','viewer')),
  primary key (user_id, org_id)
);
```
```ts
const PERMS = {
  owner:  ['org:delete', 'billing:manage', 'member:manage', 'doc:write', 'doc:read'],
  admin:  ['member:manage', 'doc:write', 'doc:read'],
  member: ['doc:write', 'doc:read'],
  viewer: ['doc:read'],
} as const;
export function can(m: { role: keyof typeof PERMS } | undefined, perm: string) {
  return !!m && (PERMS[m.role] as readonly string[]).includes(perm);
}
```
- Check permissions, not role names, in handlers (`can(m, 'doc:write')`), so roles can change without touching every route.
- The tenant comes from the URL or a server-side session choice, and the membership row proves access; never trust an `org_id` in the body.
- Protect the last owner: block removing or demoting the only owner.
- Role changes take effect immediately: re-read membership per request (cache with short TTL and invalidate on change).

## ReBAC with OpenFGA
```
model
  schema 1.1
type user
type org
  relations
    define admin: [user]
    define member: [user] or admin
type folder
  relations
    define org: [org]
    define owner: [user]
    define viewer: [user, org#member] or owner or viewer from parent
    define parent: [folder]
type doc
  relations
    define parent: [folder]
    define owner: [user]
    define editor: [user] or owner
    define viewer: [user] or editor or viewer from parent
```
- Write tuples when facts change (`user:ana editor doc:7`, `folder:3 parent doc:7`) in the same unit of work as the DB change, via an outbox so the two cannot drift (`../backend/MODULE.md`).
- List endpoints call `ListObjects` or filter candidates with batch checks; never one `Check` per row in a loop.
- Use consistency options for read-after-write where the user just shared something.
- Keep the authorization model in version control and test it with the CLI's model tests (`fga model test`).

## Policies with Cedar
```cedar
permit (principal, action == Action::"viewDoc", resource)
when { principal in resource.readers || resource.owner == principal };

forbid (principal, action, resource)
when { resource.classification == "restricted" && !(principal in Group::"cleared") };
```
- `forbid` always wins over `permit`; default is deny.
- Keep a schema so policies are validated; review policy changes like code.
- Entities (users, groups, resources and their attributes) are passed with each request or loaded by the service; stale entity data gives stale decisions.

## Multi-tenant patterns
| Pattern | Isolation | Notes |
|---|---|---|
| Shared tables with `tenant_id` | Logical | Cheapest; needs tenant filter everywhere plus RLS or a query layer that injects it |
| Schema per tenant | Stronger | Migrations multiply; connection routing |
| Database per tenant | Strongest | For regulated or large customers; cost and ops overhead |

Rules for shared tables: `tenant_id` on every tenant-owned table, part of unique constraints and indexes; composite foreign keys `(tenant_id, id)` so a row cannot point across tenants; background jobs carry the tenant id explicitly; caches keyed by tenant.

## Supabase / Postgres RLS (facts verified 2026-12-18)
- Enable RLS on every table in an exposed schema; a table without policies denies all to `anon`/`authenticated`, a policy with `using (true)` exposes all.
- Name the role with `to authenticated` (or `anon`) so policies are skipped for other roles.
- Wrap functions: `(select auth.uid())`, `(select auth.jwt())`, so Postgres evaluates them once per statement instead of per row.
- Index every column a policy filters on.
- Use `app_metadata` claims (server-set) for roles; `user_metadata` is writable by the user.
- Helper functions that must read tables the caller cannot see: `security definer`, in a schema not exposed through the API, with `set search_path = ''`, and fully qualified names inside.
- Views run with the owner's rights unless created `with (security_invoker = true)` (Postgres 15+); use that for views over RLS tables.
- `sb_secret_` (and the legacy `service_role`) key bypasses RLS: server only. The publishable key is safe in clients only because RLS applies.

```sql
create policy "editors update docs" on docs for update to authenticated
using ( exists (select 1 from private.doc_access a
                where a.doc_id = docs.id and a.user_id = (select auth.uid()) and a.can_edit) )
with check ( org_id = (select (auth.jwt() -> 'app_metadata' ->> 'org_id')::uuid) );
```
`using` controls which rows can be targeted; `with check` controls what the new row may look like. Update policies usually need both, plus a select policy.

## Testing the permission matrix
- Build a table: roles (and anonymous) x resources x actions x expected result, including cross-tenant rows. Generate tests from it.
- Each test signs in as a real fixture user and calls the real HTTP route or runs SQL as the `authenticated` role with claims set; mocks of the auth layer prove nothing.
- Include "deny" rows for every "allow" row; a missing deny test is how IDOR ships.
- For OpenFGA, keep model tests next to the model; for Cedar, validate policies against the schema in CI.
- Re-run the matrix on every change to roles, policies or tenant code; `node "${CLAUDE_SKILL_DIR}/kit/redgreen.mjs"` proves a fix with a test that failed first.

## Common mistakes
| Mistake | Consequence | Fix |
|---|---|---|
| Role checked, object ownership not | Any member edits any tenant's object | Tenant and object checks in the query |
| `isAdmin` boolean on users | Global admin across tenants by accident | Roles per membership; separate staff/superuser path with audit |
| Permissions cached in a long-lived JWT | Revoked access persists until expiry | Short TTL, or look up per request |
| Sharing link without expiry or scope | Public data forever | Signed, scoped, expiring links; revocable |
| Policy logic duplicated in UI and server | Drift; UI shows buttons that fail | Server returns allowed actions per object |

Sources: https://www.cncf.io/blog/ (OpenFGA incubation announcement, 2025-11) , https://www.infoq.com/news/2026/01/cedar-joins-cncf-sandbox/ , https://github.com/osohq/oso , https://supabase.com/docs/guides/database/postgres/row-level-security , https://supabase.com/docs/guides/api/api-keys.md
