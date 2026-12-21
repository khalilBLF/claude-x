# Python APIs (verified 2026-12-21 on PyPI and the wheels' source: FastAPI 0.168.3, Starlette 1.11.2, Pydantic 2.14.4, pydantic-settings 2.16.4, uvicorn 0.58.0, pytest 9.2.0, ruff 0.17.8, SQLAlchemy 2.1.10, Alembic 1.20.1, httpx2 2.18.1; FastAPI, Starlette, uvicorn and SQLAlchemy need Python >= 3.11)

## Setup
```
python -m venv .venv
.venv/bin/pip install fastapi==0.168.3 "uvicorn[standard]==0.58.0" pydantic-settings==2.16.4
.venv/bin/pip install pytest==9.2.0 httpx2==2.18.1 ruff==0.17.8     # dev
```
(Windows: `.venv\Scripts\pip`.) Pin exact versions in requirements.txt or use uv/poetry with a lockfile. The kit finds `.venv` automatically: gate runs `ruff`, `mypy` (if configured) and `pytest`; smoke starts `python -m uvicorn <module>:app --port $PORT` when it finds `FastAPI(` in main.py/app.py/app/main.py; Flask and Django are detected too.

## FastAPI patterns
- Shared resources (DB pool, HTTP client): a `yield` dependency with `Depends(get_pool, scope="lifespan")` runs once at startup, is shared by all requests and is cleaned up at shutdown (FastAPI's recommended form for new code); `lifespan=` context managers still work; `@app.on_event` is deprecated. `Depends(..., max_concurrency=n)` caps concurrent calls to a scarce dependency (per worker process and event loop).
- Dependencies: `Annotated[Session, Depends(get_session)]`. Validation and output shaping with Pydantic v2 models and `response_model`.
- Pydantic v2: `model_dump()`, `model_validate()`, `field_validator`, `ConfigDict`; v1 `.dict()` and `@validator` are deprecated.
- Settings: `pydantic-settings` `BaseSettings` reading env vars; fail at startup when a required one is missing.
- CORS: explicit origins; never `allow_origins=["*"]` with `allow_credentials=True` (preflight flags it).
- Errors: raise `HTTPException(status, detail)`; a global handler returns a safe message plus an error id; no tracebacks to clients.
- Layout: `app/main.py` (app + routers), `app/routers/*.py`, `app/models.py`, `app/db.py`, `tests/test_*.py`.

## Testing
- `from fastapi.testclient import TestClient`; use `with TestClient(app) as c:` so lifespan runs. Starlette's TestClient imports `httpx2` (plain `httpx` still works with a deprecation warning; neither installed = RuntimeError): install `httpx2`.
- Acceptance steps in features.json are HTTP steps (`POST /api/x {...} -> 201 contains "id"`) run by `flow.mjs` against the real server.

## Data
SQLAlchemy 2.x style (`select()`, `session.scalars()`, `Mapped`, `mapped_column`), Alembic for migrations (`alembic upgrade head` on deploy), or SQLModel for small apps. Never build SQL with f-strings (preflight fails it).
