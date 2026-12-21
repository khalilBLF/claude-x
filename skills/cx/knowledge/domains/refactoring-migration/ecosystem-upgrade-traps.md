# Ecosystem upgrade traps (2025-2026 majors)

> Read when: upgrading Next.js 15 -> 16, React 18 -> 19, Express 4 -> 5, Tailwind 3 -> 4, ESLint 8/9 -> 10, Python to 3.13+, Django 5.2 -> 6, SQLAlchemy 2.0 -> 2.1, CommonJS -> ESM in Node, or reviewing such a bump; when a codemod "finished" but the app misbehaves. Verified: 2026-12-21 against each project's official upgrade guide.

The general hop-by-hop playbook is in `upgrades-and-data.md`. This file lists, per ecosystem, the changes that compile and still break behavior, and what the official codemod does NOT cover. Rule of thumb: the codemod handles renames; you handle semantics, defaults and runtime.

## 1. Before any of these upgrades
| Check | Why |
|---|---|
| Runtime floor of the target (Node, Python, browsers) | Most of these majors raised it; CI images and serverless runtimes lag behind laptops |
| Browser support floor vs your analytics | Tailwind 4 and Next 16 target Safari 16.4+ / Chrome 111+; old Android WebViews and old iPhones in your traffic may break visually |
| Plugins and configs pinned to the old major | Peer conflicts are the usual first failure; never silence them with `--force` |
| A visual baseline (`visual.mjs`) and characterization flows | Several changes below are silent visual or default changes, not errors |

## 2. Next.js 15 -> 16
- Codemod: `npx @next/codemod@canary upgrade latest`. It does NOT run the async Request API codemod: run `npx @next/codemod@canary next-async-request-api .` too if anything still reads `params`, `searchParams`, `cookies()`, `headers()` or `draftMode()` synchronously; Next 16 removed the sync compatibility.
- Node 20.9+ and TypeScript 5.1+ required.
- Turbopack is the default for `next dev` and `next build`. A custom `webpack` config (often injected by a plugin) makes `next build` fail: migrate it, or build with `--webpack` on purpose. Sass `~` imports are not supported by Turbopack.
- `middleware` file and export are deprecated in favor of `proxy`, which runs on Node only. Edge middleware must not be renamed blindly.
- `revalidateTag(tag)` now takes a cacheLife profile as second argument (`revalidateTag('posts', 'max')`); use `updateTag` in Server Actions for read-your-writes.
- `next/image` defaults changed: `minimumCacheTTL` 60 s -> 4 h, `qualities` only `[75]` (others coerced; direct `/_next/image` with other `q` returns 400), local IPs blocked, max 3 redirects, local images with query strings need `localPatterns.search`.
- Removed: `next lint` (and `next build` no longer lints: add a lint step to CI), `serverRuntimeConfig`/`publicRuntimeConfig`, AMP, `experimental.dynamicIO`/`useCache` (now `cacheComponents`, which is not a rename-only change).
- Parallel route slots need an explicit `default.js` or the build fails.
- `eslint-config-next@16` brings `eslint-plugin-react-hooks` v7 with new error rules (e.g. `set-state-in-effect`): code that linted on 15 fails without edits.

## 3. React 18 -> 19
- Codemods: `npx codemod@latest react/19/migration-recipe`, and for types `npx types-react-codemod@latest preset-19 <path>`.
- Silent change: `propTypes` on function components are ignored and `defaultProps` on function components are gone. Components that relied on `defaultProps` render with `undefined`: convert to default parameters and grep for `.defaultProps =`.
- Removed: `ReactDOM.render`/`hydrate`/`unmountComponentAtNode` (use `createRoot`/`hydrateRoot`), `findDOMNode`, string refs, legacy context, `react-dom/test-utils` (import `act` from `react`), shallow renderer from `react-test-renderer`.
- Requires the modern JSX transform; old Babel setups warn.
- Libraries that call `findDOMNode` (older drag-and-drop, transition, tooltip packages) break at runtime, not at compile time: check each UI dependency's React 19 support before the bump.

## 4. Express 4 -> 5
- Codemod: `npx codemod@latest @expressjs/v5-migration-recipe` covers method renames and argument order only. It does not touch routing syntax, `req.query`, `req.body` or error handling.
- Route strings: wildcards need names (`/*` -> `/*splat`, `/{*splat}` to include the root), optional `?` becomes braces (`/:file{.:ext}`), regex characters in strings are unsupported. A route that no longer matches returns 404, not an error at startup in every case: test every route.
- `req.body` is `undefined` (not `{}`) when no parser ran; `req.query` is a read-only getter and the default query parser is now "simple": nested `a[b]=1` stops producing objects.
- `express.urlencoded()` defaults to `extended: false`.
- `express.static` and `sendFile` ignore dotfiles by default: `/.well-known/` returns 404 (breaks ACME challenges, Apple/Android app links) unless served explicitly with `dotfiles: 'allow'`.
- Rejected promises in async handlers now reach the error handler: remove wrappers like `express-async-handler` only after checking your error middleware returns safe messages.
- Node 18+ required.

## 5. Tailwind CSS 3 -> 4
- Tool: `npx @tailwindcss/upgrade` (needs Node 20+); run on a branch and review the visual diff, not just the build.
- Config moves to CSS: `@import "tailwindcss";` and `@theme`; `tailwind.config.js` is no longer auto-detected (load with `@config`). `corePlugins`, `safelist` and `separator` are unsupported (use `@source inline()` for safelisting).
- Silent visual changes: scale shifted (`shadow-sm` -> `shadow-xs`, `shadow` -> `shadow-sm`, same for `rounded`, `blur`, `drop-shadow`, `backdrop-blur`), `ring` default 3 px blue -> 1 px `currentColor`, `border`/`divide` default color `gray-200` -> `currentColor`, `outline-none` -> `outline-hidden`. Rename the `-sm` forms before the bare forms or you rename twice.
- Packages split: `@tailwindcss/postcss`, `@tailwindcss/vite`, `@tailwindcss/cli`; `autoprefixer` and `postcss-import` become unnecessary.
- Browser floor Safari 16.4+, Chrome 111+, Firefox 128+; stay on 3.4 if your users are below it.

## 6. ESLint 8/9 -> 10
- `.eslintrc.*` and `.eslintignore` are no longer read, `/* eslint-env */` comments become errors, `ESLINT_USE_FLAT_CONFIG` is ignored, and `--no-eslintrc`, `--env`, `--ignore-path` are gone.
- Config lookup starts from each linted file's directory (monorepos can have several `eslint.config.*`); a root config no longer silently applies to a package that has its own.
- Node 20.19+ (not 21.x or 23.x). ESLint 9 reached end of life in August 2026 per eslint.org.
- Trap: a CI step that lints nothing passes. After migrating, lint a file with a known violation and check that the run fails.

## 7. Python 3.13+
- Removed modules (PEP 594): `cgi`, `cgitb`, `crypt`, `imghdr`, `mailcap`, `nntplib`, `pipes`, `telnetlib`, `uu`, `xdrlib`, `audioop`, `aifc`, `chunk`, `msilib`, `nis`, `ossaudiodev`, `sndhdr`, `spwd`, `sunau`; also `lib2to3`/`2to3`. Old dependencies importing them fail at import time: run the full import graph (`python -X importtime -c "import yourapp"`) in CI on the new version.
- `datetime.utcnow()`/`utcfromtimestamp()` are deprecated (pending removal): migrate to timezone-aware calls, and fix comparisons between naive and aware datetimes that the change exposes.
- Python 3.14: `asyncio.get_event_loop()` raises `RuntimeError` when no loop is set (old `loop = asyncio.get_event_loop(); loop.run_until_complete(...)` entry points crash); use `asyncio.run()`, or `get_running_loop()` inside coroutines. The asyncio policy system is deprecated, removal planned for 3.16.
- Libraries crossing majors with the interpreter: Pydantic 1 -> 2 (`@validator` -> `@field_validator`, `.dict()` -> `.model_dump()`; v1 API deprecated, removal in V3; `bump-pydantic` automates part) and SQLAlchemy 1.4 -> 2.0 (`Engine.execute()` and plain-string `execute()` removed: `text()` plus `engine.begin()`; library autocommit removed; `Session.query` stays as legacy).
- Pin the interpreter in every place: `pyproject` `requires-python`, Docker base image, CI matrix, serverless runtime.
- **Django 5.2 -> 6.0** (Python 3.12-3.14 only): `DEFAULT_AUTO_FIELD` now defaults to `BigAutoField`. A project that never set it (warning `models.W042` since 3.2) gets `makemigrations` output that alters every primary key and FK to bigint: a table rewrite per model. Pin `DEFAULT_AUTO_FIELD = "django.db.models.AutoField"` (or per-app `default_auto_field`) first, and convert to bigint later as its own planned migration (probe `django-default-auto-field-unset`). Also: `Model.save()` positional args removed, `CheckConstraint(check=...)` removed (use `condition=`), `forms.URLField` assumes `https`, email internals now use the modern `email` API (`message()` returns `email.message.EmailMessage`), `Field.pre_save()` can run more than once (make custom ones idempotent), custom `as_sql()` must return params as a tuple.
- **SQLAlchemy 2.0 -> 2.1**: `postgresql://` URLs now default to psycopg 3 (install `psycopg`, or spell `postgresql+psycopg2://` to stay); `greenlet` comes only with the `[asyncio]` extra, so async apps fail at import without it; the session autoflushes before every execution, Core and `text()` included (surprise flushes, new `IntegrityError` locations); mapped-dataclass defaults are no longer written to `__dict__`; `mapped_column(default=..., insert_default=...)` are mutually exclusive; PostgreSQL named types attach to `MetaData`; HSTORE subscripting switched to PostgreSQL 14+ syntax (indexes built on the old expression need a rebuild).

## 8. CommonJS -> ESM (Node)
- Since Node 22.12 (and 20.19), `require()` can load ES modules without a flag, except modules with top-level await (`ERR_REQUIRE_ASYNC_MODULE`). Many "dual package" hacks are no longer needed for consumers on these versions.
- Traps when converting: `__dirname`/`__filename` (use `import.meta.dirname`/`import.meta.filename` on current Node), JSON imports need import attributes (`with { type: 'json' }`), extensions are mandatory in relative ESM imports, `require.cache`-based mocking in tests stops working (use the test runner's module mocks).
- Publish order for libraries: add `"exports"` with both conditions first (expand), move consumers, drop CJS in a major (contract).

## 9. Symptom -> first checks after an upgrade
| Symptom | Check first |
|---|---|
| Build green, some pages 404 | Express 5 route syntax; Next parallel routes `default.js`; dotfiles for `/.well-known` |
| UI looks slightly off everywhere | Tailwind 4 scale shift, ring and border defaults |
| Values `undefined` in components | React 19 removed `defaultProps` for functions |
| Images blurry or 400 | Next 16 `images.qualities` and `localPatterns` |
| Lint passes suspiciously fast | ESLint 10 ignoring `.eslintrc`; `next lint` removed from build |
| `ModuleNotFoundError: cgi` (or similar) | Python 3.13 removed modules in a transitive dependency |
| Stale data after mutation | Next 16 `revalidateTag` profile semantics vs `updateTag` |

## Sources
- Next.js 16 upgrade guide: https://nextjs.org/docs/app/guides/upgrading/version-16
- React 19 upgrade guide: https://react.dev/blog/2024/04/25/react-19-upgrade-guide
- Express 5 migration guide: https://expressjs.com/en/guide/migrating-5.html
- Tailwind CSS upgrade guide: https://tailwindcss.com/docs/upgrade-guide
- ESLint v10.0.0 release: https://eslint.org/blog/2026/02/eslint-v10.0.0-released/
- Python 3.13 what's new: https://docs.python.org/3/whatsnew/3.13.html
- Node.js v22.12.0 release (require(esm)): https://github.com/nodejs/node/releases/tag/v22.12.0
- Python asyncio event loop docs (3.14 `get_event_loop` change): https://docs.python.org/library/asyncio-eventloop.html
- SQLAlchemy 2.0 migration guide: https://docs.sqlalchemy.org/en/20/changelog/migration_20.html
- Pydantic version policy (deprecations removed only in V3): https://pydantic.dev/docs/validation/latest/get-started/version-policy/
- Django 6.0 release notes: https://docs.djangoproject.com/en/6.0/releases/6.0/
- SQLAlchemy 2.1 migration notes: https://docs.sqlalchemy.org/en/21/changelog/migration_21.html
