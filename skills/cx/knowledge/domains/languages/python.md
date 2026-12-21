# Python card (verified 2026-12-18)
> Read when: writing or reviewing Python: `pyproject.toml`, uv, typing (mypy/pyright/ty), asyncio, packaging, free-threading.

FastAPI/Pydantic/SQLAlchemy service specifics live in `../../stacks/python.md` (keep using it); this card is the language and toolchain.

## Versions and toolchain
| Item | State (verified 2026-12) | Note |
|---|---|---|
| CPython | 3.15 (3.15.0 Oct 2026, 3.15.3 latest); 3.14 supported | target the oldest version in `requires-python` |
| uv | 0.14.0 | env, lock, Python installs, tools, build, publish |
| ruff | 0.17.8 | lint + format (replaces black, isort, flake8, pyupgrade) |
| Type checkers | mypy 2.5.0 · pyright 1.1.414 · ty 1.5.0 · basedpyright 1.40 | use the one the repo configures |
| pytest | 9.2.0 | |

What changed recently:
- 3.15: UTF-8 is the default encoding everywhere (PEP 686), explicit lazy imports (PEP 810), `frozendict` (PEP 814), `sentinel` (PEP 661), unpacking in comprehensions (PEP 798), TypedDict extra items (PEP 728), better JIT, frame pointers on by default.
- 3.14: annotations evaluated lazily (PEP 649/749), template strings `t"..."` (PEP 750), free-threaded build officially supported.
- `datetime.utcnow()` is deprecated (3.12); use `datetime.now(UTC)`.

## uv workflow (default for new work)
| Task | Command |
|---|---|
| New project | `uv init --package app` (or `uv init` for an app) |
| Pin interpreter | `uv python pin 3.14` (writes `.python-version`) |
| Add deps | `uv add httpx` · dev: `uv add --dev pytest ruff mypy` |
| Reproducible install | `uv sync --locked` (CI) |
| Run anything in the env | `uv run pytest -q` · `uv run python -m app` |
| One-off tool | `uvx ruff check .` |
| Upgrade one package | `uv lock --upgrade-package httpx` |
| Build / publish | `uv build` · `uv publish` |

Repo already on pip/Poetry/PDM: keep it; do not convert as a side effect. With plain pip, use a venv and a pinned `requirements.txt` (or `pip-tools`).

## Idioms that matter
- Boundary models: Pydantic v2 (`model_validate`, `model_dump`) or `msgspec`; dataclasses (`slots=True, frozen=True`) inside.
- `Protocol` for structural interfaces; `typing.assert_never` for exhaustive `match`.
- Structured concurrency: `asyncio.TaskGroup` and `asyncio.timeout()`; never bare `create_task` without keeping a reference (the task can be garbage-collected mid-flight) and handling its exception.
- Resources: `with` for files, locks, DB sessions, HTTP clients; one shared `httpx.AsyncClient` per app, closed in lifespan.
- `pathlib.Path`; `open(..., encoding="utf-8")` explicitly even though 3.15 defaults to it, so 3.13 and older behave the same.
- Money: `decimal.Decimal` with explicit quantize/rounding, or integer minor units.
- Logging: `logging` with structured extras or `structlog`; never `print` in services.

## Top traps
| Symptom | Cause | Fix |
|---|---|---|
| State leaks between calls | mutable default argument `def f(x=[])` | `None` default, create inside |
| Lambdas in a loop all use the last value | late-binding closures | bind as default arg or `functools.partial` |
| Whole event loop stalls | blocking call (`requests`, `time.sleep`, CPU work) inside `async def` | async client; `await asyncio.to_thread(fn)`; process pool for CPU |
| Request hangs forever | `requests`/`httpx` without timeout (`requests` default is none) | always pass `timeout=` |
| `TypeError: can't compare offset-naive and offset-aware` | mixed naive and aware datetimes | aware UTC everywhere (`datetime.now(UTC)`) |
| Works in dev, `ImportError` in prod | relative import style / running a file inside a package | run as module `python -m pkg.mod`; src layout |
| Different results on Windows | text encoding default (pre-3.15) or path separators | explicit `encoding=`; `pathlib` |
| Threads don't speed up CPU work | GIL on the default build | `ProcessPoolExecutor`, or a free-threaded build if all C extensions support it (check) |
| Pydantic `.dict()` deprecation warnings | v1 API on v2 | `model_dump()`, `field_validator`, `ConfigDict` |
| `RuntimeError: Event loop is closed` in tests | mixing `asyncio.run` and pytest-asyncio loops | one loop strategy; pytest-asyncio mode `auto` (check plugin config) |
| Arabic text compares unequal though it looks the same | different Unicode forms or tashkeel | normalize: `../arabic-rtl-i18n/text-search-input.md` |

## Typing policy
- New code fully annotated; `mypy --strict` (or pyright strict) on new modules, gradual on legacy via per-module overrides.
- `Any` only at a parsed boundary; `cast` needs a comment; ignore comments must carry the error code.
- With 3.14+ lazy annotations, `from __future__ import annotations` is unnecessary in new code; leave existing ones alone.

## Commands
| Purpose | Command |
|---|---|
| Lint | `uv run ruff check .` (fix: `--fix`, review the diff) |
| Format | `uv run ruff format --check .` |
| Types | `uv run mypy .` · `uv run pyright` · `uvx ty check` |
| Tests | `uv run pytest -q` (`-x --lf` while iterating) |
| Security | `uvx pip-audit` · `uvx bandit -r src` (check config) |
| Profile | `py-spy record -o prof.svg -- python -m app`; `python -m cProfile -s cumtime` |

## Packaging
- `pyproject.toml` with `[project]` (name, version, `requires-python`, dependencies) and a `[build-system]`; check which backend the repo uses before changing it.
- src layout (`src/pkg/`) so tests import the installed package, not the checkout.
- Containers: `uv sync --locked --no-dev` in a builder stage, copy `.venv`; run as non-root; set `PYTHONDONTWRITEBYTECODE=1`, `PYTHONUNBUFFERED=1`.
- Arabic/RTL PDF from Python: WeasyPrint (HarfBuzz shaping) or ReportLab 4.4+ (added RTL and shaping); details in `../arabic-rtl-i18n/print-pdf-mobile.md`.

## Sources
- https://www.python.org/downloads/release/python-3151/ (3.15 features; 3.15.3 current)
- https://docs.python.org/3.15/whatsnew/3.15.html
- https://docs.astral.sh/uv/ (uv workflow; MIT/Apache-2.0 project)
- PyPI JSON API for uv, ruff, mypy, pyright, ty, pytest versions (read 2026-12-18)
