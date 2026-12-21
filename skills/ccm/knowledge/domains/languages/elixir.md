# Elixir card (verified 2026-12-18)
> Read when: writing or reviewing Elixir/Erlang code: `mix.exs`, OTP supervision, GenServer, Phoenix/LiveView, Ecto, 1.20 type warnings.

## Versions and toolchain
| Item | State (verified 2026-12) | Note |
|---|---|---|
| Elixir | 1.20 (released 2026-06-03; patch releases 1.20.x follow) | check `elixir --version` for the OTP it was compiled against |
| Erlang/OTP | 29 (29.2 is the current download) | pin both in `.tool-versions` (asdf/mise) |
| Hex packages | Phoenix 1.8.19 · Ecto 3.15.0 · Credo 1.7.19 · Styler 1.12.2 · Dialyxir 1.4.9 · Gettext 1.1.0 · ex_doc 0.40.5 | |

Elixir 1.20: the compiler type-checks every program without annotations, infers types from patterns, guards (`is_map_key`, `tuple_size`) and earlier clauses, and warns on verified bugs (code guaranteed to fail if run), dead code and redundant clauses. The `dynamic()` type keeps false positives low. Faster multi-core compilation; `elixirc_options: [module_definition: :interpreted]` can speed big projects. Treat every new type warning as a real bug until proven otherwise.

## Idioms that matter
- Tagged tuples `{:ok, value}` / `{:error, reason}` for expected failures, `with` to chain them; raise only for programmer errors; let processes crash and supervisors restart them.
- Pattern match in function heads; guards for cheap checks; small pure functions in contexts (`Shop.Orders`), side effects at the edges.
- OTP: one `GenServer` serializes all its calls, so it is a bottleneck by design; use it for state ownership, not as a service layer. Use `Task.Supervisor.async_nolink` for fire-and-forget work, `Registry`/`DynamicSupervisor` for per-entity processes.
- Ecto: changesets validate at the boundary; `Repo.transaction`/`Ecto.Multi` for multi-step writes; `preload` to avoid N+1; unique constraints + `on_conflict` for idempotency.
- Phoenix LiveView: keep assigns small, use streams for long lists, do slow work in `start_async`/`assign_async`.
- Gettext with domains for UI text; Arabic plural forms come from the gettext `Plural-Forms` header for `ar` (6 forms); `dir`/`lang` set in the root layout from the locale.
- Money: integers or `Decimal`; never floats.

## Top traps
| Symptom | Cause | Fix |
|---|---|---|
| Node runs out of atoms and crashes | `String.to_atom/1` on user input | `String.to_existing_atom/1` or keep strings |
| Timeouts under load on one module | single GenServer handling all requests | partition state, ETS for reads, or no process at all |
| Mailbox grows, memory climbs | producer faster than consumer | backpressure (GenStage/Broadway), `call` instead of `cast` |
| Caller crashes when a task fails | `Task.async` links to caller | `Task.Supervisor.async_nolink` + handle `{:DOWN, ...}` |
| Slow pages | N+1 from lazy association access in templates | `Repo.preload` / join preload |
| Duplicate jobs or charges | Oban/at-least-once processing | unique jobs, idempotency keys, DB constraints |
| Dialyzer noise blocks CI | stale PLT or spec drift | cache PLTs in CI; fix specs; Elixir 1.20 types catch many of the same bugs |
| Arabic text sorting/comparison wrong | binary comparison of strings | normalize with `:unicode.characters_to_nfc_binary/1`; collation needs an ICU-backed lib (check options) |

## Commands
| Purpose | Command |
|---|---|
| Deps | `mix deps.get` · `mix hex.audit` (retired packages) |
| Format | `mix format --check-formatted` |
| Compile strictly | `mix compile --warnings-as-errors` |
| Lint | `mix credo --strict` |
| Types | compiler (1.20) + `mix dialyzer` if configured |
| Tests | `mix test` (`--failed`, `--cover`) |
| Profile | `:observer.start()` (needs a display: NOT_RUN in sandbox), `mix profile.eprof`, Benchee |

## Packaging
- `mix release` builds a self-contained release; configure runtime values in `config/runtime.exs` (read env at boot, not at compile time).
- Phoenix deploy: `MIX_ENV=prod mix assets.deploy`, run migrations via a release command (`bin/app eval "App.Release.migrate()"`).
- Libraries: `mix hex.publish` with docs from ex_doc.

## Sources
- https://elixir-lang.org/blog/2026/06/03/elixir-v1-20-0-released
- https://elixir.hexdocs.pm/changelog.md (1.20.x changelog)
- https://www.erlang.org/downloads (OTP 29.2)
- https://hex.pm/api/packages/phoenix and Hex API for ecto, credo, styler, dialyxir, gettext, ex_doc (read 2026-12-18)
