# Workflows and reproducibility: Nextflow 26.x, nf-core 4, Snakemake 9, containers

> Read when: writing or upgrading a Nextflow or Snakemake pipeline, running nf-core pipelines, fixing strict-syntax or flag errors after an upgrade, choosing containers or conda for a pipeline, running on HPC (Slurm, Apptainer) or cloud batch, testing pipelines in CI.

## Nextflow: what changed in 2026
From the official migration notes (26.04 released 2026-04-30, 26.10 line current):
| Change | Version | Action |
|---|---|---|
| Strict syntax parser is the default; `nextflow run` reports what `nextflow lint` reports | 26.04 | run `nextflow lint .` and fix; temporary escape hatch `NXF_SYNTAX_PARSER=v1` |
| `nextflow.enable.strict` deprecated | 26.04 | remove it |
| Records (`record()`, `record Sample {...}`) as named alternatives to tuples | 26.04 | new code: prefer records to positional tuples |
| Typed processes/workflows behind `nextflow.enable.types` (was `nextflow.preview.types`); static typing out of preview, `lint` reports type errors, `run` only warns | 26.04 / 26.10 | opt in per script; keep the flag in every script that uses them |
| Typed tuple inputs written `tuple(id: String, fastq_1: Path, fastq_2: Path)`; `stageAs` argument order is now `(value, filePattern)` | 26.04 | rewrite preview-era typed code |
| `manifest.defaultBranch` deprecated (detected); `listFiles()` deprecated for `listDirectory()`; several operators marked legacy | 26.04 | clean up when linting |
| `nextflow module` subcommands (`search`, `view`, `install`, `run`) and remote modules such as `nf-core/bwa/mem` | 26.04 | use for module installs and one-off module runs |
| Maps hashed by keys and values: processes with map inputs re-run on first resume | 26.04 | expect cache misses once |
| `eval` output hash changed: re-run on first resume | 26.10 | same |
| `echo` directive removed (use `debug`); `-with-weblog` unsupported (plugin) | 26.10 | replace |
| `executor.cpus`/`executor.memory` now limit grid executors; use `executor.$local.*` for local only | 26.10 | check HPC configs |
| `when` section and `storeDir` deprecated | 26.10 | move logic to workflow; use caching/outputs |
| Console output to stderr | 26.10 | redirect both streams in CI logs |
| Kubernetes executor uses Jobs by default (`k8s.computeResourceType = 'Pod'` keeps Pods); new `registry` config scope for plugin registries | 26.10 | review k8s RBAC and mirrors |
| Workflows installable as modules (`nextflow module run`, `install -update-deps`); a pipeline can include another with `workflow` and call it with `record(...)`; `nextflow logfile`; `lint -format` keeps comments | 26.10 | new features, no action |
Java 17 to 26 is supported; `curl -s https://get.nextflow.io | bash` installs (Java bundle option via `NXF_JAVA_BUNDLE=true`). Pin the version per project (`NXF_VER` environment variable or `manifest.nextflowVersion`).

Style that survives strict syntax:
- No Groovy statements at script top level beyond declarations: put logic in workflows, functions or processes.
- Explicit `params` definitions with defaults; validate with nf-schema.
- Avoid legacy channel operators flagged in docs; use `map`, `join`, `groupTuple`, `combine` and records.
- Results: workflow outputs (`output {}` block, `-output-dir`) or `publishDir` with `mode: 'copy'`; the default publish mode is a symlink into `work/`.
- Shell: nf-core's template adds `-o pipefail` to bash; plain Nextflow defaults to `bash -ue` without pipefail, so piped commands can hide failures.

## nf-core in 2026
- nf-core/tools 4.0.0 (2026-04-28): minimum Nextflow 25.10.4; template strict-syntax compliant with a `nextflow lint` hook; module installs generate container configs per engine and architecture in `conf/` (do not hand-edit); modules must emit versions through a topic channel or lint fails; prefix-less commands removed (`nf-core pipelines create`, not `nf-core create`); Slack/Teams notifications moved to plugins.
- nf-core/tools 4.1.0 (2026-07-29): `UTILS_NFSCHEMA_PLUGIN` gains `use_typing` (set `true` only when the pipeline supports typing on Nextflow 26.04+); a pre-commit hook blocks large files; `modules bump-version` also updates `environment.yml` and containers.
- nf-core/tools 4.2.0 (2026-10-21, 4.2.2 on PyPI now): nf-schema 2.7.3 is required to run on Nextflow 26.04; `ext.use_gpu` is no longer allowed (use `task.accelerator`); lint warns when `manifest.diagram` (read by Nextflow 26.10+) is unset; `nf-core pipelines containers create-configs` regenerates `conf/containers_*.config`.
- Running: `nextflow run nf-core/rnaseq -r <release> -profile docker|singularity|apptainer|conda -params-file params.yaml --outdir results`; always pin `-r` to a release tag.
- Test first: `-profile test,docker` downloads a tiny dataset; then a real sample; then the cohort.
- Resource caps: set `process.resourceLimits` (cpus, memory, time) in a site config instead of editing modules.
- Institutional configs (nf-core/configs) exist for many HPC centres: `-profile <site>`.

## Snakemake 9
- Only breaking change from 8 to 9: custom loggers become logger plugins (`--logger`).
- 8.x changes still trip people: `--use-conda`/`--use-singularity` deprecated -> `--software-deployment-method conda apptainer`; `--cluster CMD` -> `--executor cluster-generic --cluster-generic-submit-cmd CMD` (plugin package) or `--executor slurm`; remote providers -> storage plugins (`--default-storage-provider`); `dynamic`, `version` and `subworkflow` directives removed (checkpoints, conda/containers, `module`).
- Profiles: `config.v8+.yaml` for 8+ settings.
- Per-rule `conda:` env files with exact versions; `container:` with pinned tags; `resources:` mem_mb/runtime for executors.
- `snakemake -n` (dry run), `--lint`, `--report report.html` for provenance.

## Containers and environments
| Environment | Use | Notes |
|---|---|---|
| Docker | laptops, cloud batch | not available on most HPC |
| Apptainer (formerly Singularity) | HPC | converts Docker images; set a shared cache dir |
| Conda/mamba envs | when no containers | pin exact versions and channels (`conda-forge`, `bioconda`, strict priority); export lock files |
| Seqera Wave / containers built on demand | combining tools in one image | pin resulting image digest for archives |
Pin images by tag and digest (`quay.io/biocontainers/samtools:<ver>--<build>@sha256:...`); `latest` makes results irreproducible and breaks silently when the tag moves.

## Reproducibility checklist (store with results)
- Pipeline name, repository URL and commit or release tag.
- Engine version (`nextflow -version` / `snakemake --version`), Java version.
- Params file and config profiles used; sample sheet with checksums of inputs.
- Container images resolved to digests (the execution report lists the images used; record their digests) or conda lock files.
- Reference bundle identifiers and checksums.
- Execution report, timeline and trace (`-with-report -with-timeline -with-trace`).
- MultiQC report.

## Testing and CI
- nf-test for modules, subworkflows and pipelines (snapshot outputs; md5 of deterministic files, existence/line counts for non-deterministic ones such as BAM headers with timestamps).
- `-stub` runs exercise channel logic with `stub:` blocks that create empty outputs: fast CI for wiring bugs.
- Tiny real data (a chromosome slice, 10k read pairs) for one end-to-end job per PR; full datasets nightly or on demand.
- Lint in CI: `nextflow lint .`, `nf-core pipelines lint`, `snakemake --lint`.
- Do not hide failures: CI must fail on non-zero exit and on missing expected outputs.

## Executors and cost
- Slurm: set queue, time and memory per process label; retry with escalating memory (`errorStrategy 'retry'`, `memory { 8.GB * task.attempt }`); cap with `resourceLimits`.
- Cloud batch: use spot/preemptible with retries for idempotent tasks; keep `work/` in a bucket with lifecycle deletion; region next to the data (egress costs and data-residency rules for human data).

## Sources
- https://docs.seqera.io/nextflow/migrations/26-04
- https://docs.seqera.io/nextflow/migrations/26-10
- https://seqera.io/blog/nextflow-26-04
- https://docs.seqera.io/nextflow/install
- https://nf-co.re/blog/2026/tools-4_0_0
- https://nf-co.re/blog/2026/tools-4_1_0 ; https://nf-co.re/blog/2026/tools-4_2_0
- https://snakemake.readthedocs.io/en/stable/getting_started/migration.html
