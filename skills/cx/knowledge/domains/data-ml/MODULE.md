# Data engineering and machine learning

> Load when: dataframes (`pandas`, `polars`), `duckdb`, `*.ipynb`, marimo notebooks, `*.parquet`/`*.csv` pipelines, pandera / Great Expectations, Dagster / Prefect / Airflow DAGs, scikit-learn, PyTorch, XGBoost/LightGBM, MLflow, DVC, Optuna, MAPIE, model evaluation, serving, drift, `dvc.yaml`, `MLproject`. Skip when: LLM APIs/RAG -> `ai-llm-apps`, `rag-systems`; warehouse/dbt/streaming -> `data-engineering`; OLTP schema -> `databases`. Verified: 2026-12-21.

## Inspect first
- Installed versions: `python -c "import sys,pandas,polars,duckdb,sklearn;print(sys.version,pandas.__version__,polars.__version__,duckdb.__version__,sklearn.__version__)"` (drop missing ones) or `node "${CLAUDE_SKILL_DIR}/kit/stack.mjs"`. pandas 3, Polars 2, DuckDB 2 and PyTorch 2.16 all broke APIs in 2026: installed version beats memory.
- Python floor: scikit-learn 1.10 and XGBoost 3.4 need 3.12+; pandas 3, Polars 2, DuckDB 2, PyTorch 2.16 need 3.11+.
- Pins: `uv.lock`, `poetry.lock`, `requirements*.txt`, `environment.yml`; unpinned ML stacks do not reproduce.
- Data shape before code: `duckdb -c "DESCRIBE SELECT * FROM 'data.parquet'"` and `SUMMARIZE`; row counts, null rates, key uniqueness, label prevalence.
- Where the split happens and what touches the full dataset before it (scalers, encoders, imputers, dedup, target stats, feature selection).
- Seeds, configs, tracker (`mlruns/`, `MLFLOW_TRACKING_URI`), `dvc.yaml`.
- Hardware: `nvidia-smi` / `torch.cuda.is_available()`; cloud sandbox: no GPU.
- Notebooks: `git diff --stat -- '*.ipynb'`; outputs committed? cell order?

## Defaults
| Choice | Default (PyPI, verified 2026-12-21) | When to deviate |
|---|---|---|
| Dataframe (new code) | Polars 2.2.0, lazy `scan_*` + `collect()` | pandas when a library needs it (sklearn `set_output(transform="polars"/"pandas")`) or team code is pandas |
| pandas | 3.1.2: copy-on-write, `str` dtype | pin `<3` only as a stopgap while migrating |
| SQL over files | DuckDB 2.0.1 (LTS to at least 2027-10) | warehouse when the data already lives there |
| Columnar format | Parquet (zstd) via pyarrow 27.0.0 | CSV only at the edges; Delta/Iceberg for ACID tables |
| Validation | pandera 0.37.1 in code | Great Expectations 1.25.0 for data-team suites and data docs |
| Orchestration | Dagster 1.13.35 (assets) | Prefect 3.9.8 for plain flows; Airflow 3.4.1 where it runs |
| Tabular ML | scikit-learn 1.10.0 `Pipeline` + LightGBM 4.7.0 / XGBoost 3.4.1 | deep nets only with lots of data or unstructured inputs |
| Deep learning | PyTorch 2.16.0 (TorchScript removed; export with `torch.export`/ONNX) | - |
| Tuning | Optuna 5.1.0 (multivariate TPE + constant liar by default) | grid only for <= 2 small params |
| Uncertainty | MAPIE 1.6.0 conformal intervals/sets | quantile models alone when coverage need not be guaranteed |
| Tracking / versioning | MLflow 3.19.0; DVC 3.67.1 or content hashes | W&B if already paid; git-lfs for a few small files |
| Drift | Evidently 0.7.23 reports | custom PSI/KS for one or two features |
| Notebooks | marimo 0.26.1 (reactive `.py`) or JupyterLab 4.7.0 + nbstripout 0.9.2 | - |

## Rules
1. Split first, then fit every transform on train only: preprocessing + model in one `Pipeline` so CV refits it per fold.
2. Split by the real-world unit: group (user, patient, store) with `GroupKFold`; time with `TimeSeriesSplit(gap=)` or a cutoff. Random row splits on grouped or temporal data leak.
3. Keep a test set untouched until the final number; never tune, early-stop, calibrate or threshold on it.
4. Report a baseline (majority class, last value, linear model) next to every model metric.
5. Pick the metric from the decision: PR-AUC / recall at fixed precision / expected cost for imbalance, not accuracy; calibrate if probabilities are consumed.
6. Validate data at every boundary (ingest, before training, before serving) with a schema: dtypes, nullability, ranges, uniqueness, allowed categories.
7. Record exact versions, git SHA, data hash, seeds and params with every trained artifact.
8. Never iterate rows in Python (`iterrows`, `apply(axis=1)`, `map_elements`) on large frames; use expressions.
9. Notebooks explore; shipped logic moves to tested modules; strip outputs; re-run top-to-bottom before trusting a result.
10. Do not load untrusted pickle/joblib/cloudpickle files; they execute code (torch loading rules: domain `numerical-gpu`).
11. No GPU in the sandbox: never claim a GPU run. Run a tiny CPU smoke and mark full training NOT_RUN(unavailable).
12. Serve the same fitted preprocessing artifact that was trained; feature code shared, not reimplemented.
13. Write outputs atomically (temp + rename), partitioned; a crash must not leave a half Parquet file marked done.

**Expert moves**
- Write the decision and its cost matrix before modelling; pick the threshold from cost or capacity (`TunedThresholdClassifierCV` with your scorer; its default is balanced accuracy).
- Size the test set before comparing decimals: at p = 0.9 a 95% CI is +-1.9 pp with 1,000 rows; recall's n is the positives (100 positives = +-7.8 pp). Compare models paired (bootstrap of the difference, McNemar), never by eyeballing two scores.
- Audit every feature for "known at prediction time?"; one feature with outsized importance or AUC > 0.95 on a hard task = leak until proven otherwise.
- GBDTs: no imputation, native categoricals, monotonic constraints where the sign is known; average 3-5 seeds before calling a winner.
- Report fold mean +- std and a bootstrap 95% CI; differences inside fold or seed noise are not wins.
- Re-pick thresholds at the deployment base rate: precision 0.64 at 10% prevalence is 0.25 at 2% with the same model.
- Probabilities someone reads get calibrated (isotonic only above ~1,000 rows); intervals someone relies on get conformal coverage checked per segment (~1,000 calibration rows gives 0.88-0.92 realized coverage at 90%).
- Ship the whole fitted Pipeline with identical pinned versions; parity-test ONNX/float32 conversions on >= 1,000 rows.

## Patterns
**pandas 3 (old -> new)**
- `df[mask]["col"] = v` and `df["c"].fillna(0, inplace=True)` never write under copy-on-write (a `ChainedAssignmentError` warning, data unchanged) -> `df.loc[mask, "col"] = v`; `df["c"] = df["c"].fillna(0)`.
- Strings are `str` dtype, not `object`: `dtype == object` checks break -> `pd.api.types.is_string_dtype`.
- Datetime unit is inferred (`us` for strings and stdlib datetimes; 3.1 also for integers): `astype("int64")` can be 1000x off -> `.dt.as_unit("ns")` first.
- `zoneinfo`, not pytz; `pd.offsets.Day` is a calendar day across DST (`Day(1) != Hour(24)`); `inplace=True` methods return `self`.

**Polars 2 (old -> new)**
- Lazy `collect()` defaults to the streaming engine: row order not guaranteed after group_by/join/unpivot -> sort, `maintain_order`, or `engine="in-memory"`.
- `melt` -> `unpivot`; `join_nulls=` -> `nulls_equal=`; `how="horizontal"` strict -> `"horizontal_extend"`; string -> Date cast raises -> `str.to_date(fmt)`.
- `explode` drops empty lists (`empty_as_null=False` default); `is_in` no longer coerces lossy types; `LazyFrame.profile()` removed.

**DuckDB 2 (old -> new)**
- New files use storage version 69, unreadable by 1.x: upgrade readers first or `ATTACH ... (STORAGE_VERSION 'v1.5.6')` / `storage_compatibility_version`.
- `x -> x + 1` lambdas disabled -> `lambda x : x + 1` (single arrow removed in 2.1).
- `~` / `!~` now partial regex match (was full): `col ~ 'abc'` matches `'xabcx'`; errors abort the transaction; `//` and `%` by zero raise; ICU is an extension; S3 URL parameters off (use secrets).
- 1.4 LTS reached end of life 2026-11-17; 1.5 supported to 2027-03.

**Leak-proof tabular pipeline**
```python
pre = ColumnTransformer([("num", StandardScaler(), num_cols),
                         ("cat", OneHotEncoder(handle_unknown="ignore"), cat_cols)])
pipe = Pipeline([("pre", pre), ("model", HistGradientBoostingClassifier())])
scores = cross_val_score(pipe, X, y, groups=groups, cv=GroupKFold(5), scoring="average_precision")
```

**Schema at the boundary (pandera)**
```python
class Orders(pa.DataFrameModel):
    order_id: int = pa.Field(unique=True)
    amount_dzd: float = pa.Field(ge=0)
    status: str = pa.Field(isin=["paid", "refunded", "pending"])
    class Config:
        strict = True  # unknown columns fail
Orders.validate(df, lazy=True)  # collect all failures, not the first
```

**DuckDB over files**: `duckdb.sql("SELECT store, sum(amount) FROM 'sales/*.parquet' GROUP BY 1").pl()` returns Polars; joins/aggregations beyond pandas memory.

**Reproducible run record**: one MLflow run with params, metrics, `git rev-parse HEAD`, data hash, lockfile hash and the artifact; seed `random_state`, `np.random.default_rng(seed)`, `torch.manual_seed(seed)`. GPU repeatability varies across hardware: compare with a tolerance.

**Feature stores**: skip until several models share features; first one shared feature module + point-in-time joins (`join_asof`).

## Failure catalog
| Symptom | Likely cause | Fix |
|---|---|---|
| Great offline score, poor in production | leakage: transforms/target stats fit on all data, future features, duplicates across split | Pipeline + proper splitter; dedup before split; feature timestamps vs label time |
| Precision collapses after launch, features stable | prevalence lower than in validation | re-pick threshold at deployment base rate; prior correction |
| "Model B wins" then loses next week | gap inside test-set or seed noise | CI half-width; paired bootstrap; 3-5 seeds |
| Assignment "works" but data unchanged (pandas 3) | chained assignment / column `inplace` under copy-on-write | `.loc[mask, col] = v`; reassign the column |
| Epoch timestamps 1000x off after upgrade | pandas 3 inferred `us`/`s` unit | `.dt.as_unit("ns")` before `astype("int64")` |
| Polars output order changes between runs | streaming engine default | sort, `maintain_order`, `engine="in-memory"` |
| `AttributeError: melt` / `profile`, kw `join_nulls` | Polars 2 removals | `unpivot`, `explain()`, `nulls_equal` |
| DuckDB file unreadable by a service | written by 2.x, read by 1.x | upgrade readers; `STORAGE_VERSION` on attach; Parquet for mixed fleets |
| DuckDB filter returns more rows after upgrade | `~` became partial match | anchor `^...$` or `regexp_full_match` |
| `torch.jit.script` raises after upgrade | TorchScript removed in 2.16 | `torch.export` / ONNX / AOTInductor |
| Kernel dies / MemoryError | eager load of a large CSV, object dtypes | `scan_*`/DuckDB, select columns early, categoricals, Parquet |
| Notebook result not reproducible | hidden state, cell order, unseeded RNG | restart and run all; marimo; code to modules |
| Torch install pulls GBs of CUDA wheels | default wheel, GPU-less sandbox | CPU wheel (pytorch.org selector) |
| Unseen category crashes serving | encoder without `handle_unknown` | `handle_unknown="ignore"`; schema-check inputs |
| Training/serving skew | features recomputed in the service | same fitted Pipeline artifact; compare logged vs recomputed vectors |
| DAG "succeeds" with empty output | upstream returned zero rows | failing row-count and freshness checks |

## Security
- Pickle, joblib and cloudpickle execute code on load: only artifacts you produced, hash-checked; exchange via ONNX/safetensors/skops (`trusted=` list reviewed).
- Hub models: pin a revision hash; `trust_remote_code` only after review (domain `numerical-gpu` owns torch-load checks).
- PII: minimize columns, hash or drop identifiers before export; notebook outputs leak data into git -> nbstripout. Personal-data models leak membership: limit score precision returned by endpoints.
- User-influenced SQL in DuckDB: parameters (`duckdb.execute(sql, params)`); DuckDB reads local files and URLs, so untrusted SQL needs `SET enable_external_access = false` (and `lock_configuration`). The 2.0 server mode listens on localhost only; keep it behind TLS.
- Bucket/warehouse credentials from env or a secret store (DuckDB `CREATE SECRET`), never in notebooks or DAGs.

## Performance
- Measure first: `time.perf_counter`, `py-spy record`, `memray`, DuckDB `EXPLAIN ANALYZE`, Polars `lf.explain()` / `show_graph()` (`profile()` is gone in 2.0).
- Levers in order: read fewer columns and rows (Parquet pushdown); stay lazy; expressions instead of Python; `Enum`/categorical for low-cardinality strings; heavy joins in DuckDB; parallelize only after vectorizing.
- Training: model family on a sample first; LightGBM/XGBoost `hist` on CPU; `DataLoader(num_workers>0, pin_memory=True)` on GPU hosts; mixed precision only on GPU. Sandbox smoke data under a few MB.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Transforms | `pytest -q tests/` with tiny fixture frames | PASS/FAIL |
| Schema | pandera `validate(lazy=True)` / GE checkpoint on a sample | PASS/FAIL |
| Leakage | fit inside Pipeline; group/time split; dedup across split; `kit/probe.mjs --domain data-ml` | PASS/FAIL |
| Train smoke (CPU) | small sample, 1-2 epochs or `n_estimators=10`; beats baseline | PASS/FAIL |
| Full or GPU training | not possible in sandbox | NOT_RUN(unavailable) + exact command |
| Notebook | `jupyter nbconvert --to notebook --execute nb.ipynb` / `python nb.py` (marimo) | PASS/FAIL |
| Reproducibility | smoke twice, same seed, within tolerance | PASS/FAIL |
| Pipeline/DAG | `dagster asset materialize` / Prefect local run / `airflow dags test <dag_id>` on sample | PASS/FAIL or NOT_RUN |
| Lint/types | `ruff check`, `mypy`/`pyright` via `kit/gate.mjs` | PASS/FAIL |
Report numbers with split, baseline, metric, n and interval; "accuracy 0.97" alone is FAIL as evidence.

## Review checklist
- [ ] Fitted transforms inside the Pipeline; split by unit; no duplicates across splits; test used once
- [ ] Baseline + decision metric + CI; model comparisons paired; threshold and calibration from training folds at deployment base rate
- [ ] Schema validation at ingest and before serving
- [ ] pandas 3 / Polars 2 / DuckDB 2 traps checked (chained assignment, order, `~`, storage version)
- [ ] No row-wise Python loops on large data; outputs atomic; jobs assert non-empty, fresh inputs
- [ ] Seeds, versions, git SHA, data hash logged; no untrusted pickle
- [ ] Notebook outputs stripped; shipped logic tested; GPU claims NOT_RUN

## Go deeper
- `pytorch-training.md`: open for PyTorch loops, NaN/not-learning debugging, AMP, OOM, torch.compile, checkpoints, 2.16 export changes.
- `tabular-modeling.md`: open for CV scheme choice, leakage audit, GBDT/Optuna tuning, imbalance, thresholds, calibration, importance, scikit-learn 1.10 migration.
- `evaluation-and-uncertainty.md`: open for test-set size, paired model comparison, slice metrics, base-rate shift, conformal intervals/sets with MAPIE.
- `serving-and-monitoring.md`: open for artifact formats (ONNX/skops/joblib/torch.export), serving contract, registry aliases, shadow/canary, drift with delayed labels, retraining.
- Siblings: `data-engineering`, `time-series-forecasting`, `recommender-systems`, `llm-finetuning`, `numerical-gpu`, `databases`; `../../stacks/data.md` for app ORMs.

## Sources
- pandas 3.0 release notes and migration guide - https://pandas.pydata.org/docs/whatsnew/v3.0.0.html, https://pandas.pydata.org/docs/user_guide/migration.html
- Polars 2 upgrade guide - https://docs.pola.rs/releases/upgrade/2/
- DuckDB 2.0 migration guide - https://duckdb.org/docs/2.0/operations_manual/migration.html; announcement - https://duckdb.org/2026/10/21/announcing-duckdb-200
- scikit-learn 1.10 notes - https://scikit-learn.org/stable/whats_new/v1.10.html; pitfalls - https://scikit-learn.org/stable/common_pitfalls.html
- PyTorch reproducibility notes - https://docs.pytorch.org/docs/stable/notes/randomness.html
- MLflow registry - https://mlflow.org/docs/latest/ml/model-registry; pandera - https://pandera.readthedocs.io/
- Package versions: PyPI JSON API `https://pypi.org/pypi/{package}/json` (checked 2026-12-21)
