# Bioinformatics engineering

> Load when: sequence and genomics data or pipelines: FASTA/FASTQ/SAM/BAM/CRAM/VCF/BCF/BED/GTF/GFF files, `*.fa.fai`, `*.bai`, `*.tbi`; Biopython, pysam, cyvcf2, samtools/bcftools/htslib, BWA/minimap2/STAR/salmon, FastQC/fastp/MultiQC; workflows in Nextflow (`main.nf`, `nextflow.config`, nf-core) or Snakemake (`Snakefile`, `*.smk`, `envs/*.yaml`); reference genomes (GRCh38, T2T), variant calling (GATK, DeepVariant), RNA-seq quantification, ONT/PacBio long reads (Dorado, modBAM `MM`/`ML`, modkit), containers for pipelines (BioContainers, Apptainer); single-cell entry points (`*.h5ad`, scanpy). Skip when: lab instrument file conversion, scientific plotting only, generic Python data work (`../data-ml/MODULE.md`). Pairs with: `../data-engineering/MODULE.md`, `../devops-cloud/MODULE.md`, `../privacy-compliance/MODULE.md`, `../scripting-automation/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Organism, reference build and annotation release: `samtools view -H x.bam | grep '^@SQ' | head` (contig names `chr1` vs `1`, lengths: chr1 = 248,956,422 in GRCh38 vs 249,250,621 in GRCh37), `grep '^##contig\|^##reference' x.vcf`, the FASTA and GTF file names. Mixed builds are the costliest silent bug.
2. Data type: short paired-end Illumina, long reads (ONT/PacBio), RNA (stranded? which kit), single-cell, targeted panel or exome (needs the capture BED).
3. Workflow manager and versions: `nextflow -version`, `nf-core --version`, `snakemake --version`; `manifest.nextflowVersion`; container/conda strategy and whether tags are pinned.
4. Compute: laptop/sandbox, HPC with Slurm (Apptainer, no Docker), or cloud batch (AWS Batch, Google Batch, Seqera). Sandbox here: no large references, no GPU, no scheduler.
5. Sample sheet: columns, IDs that join files, paired files R1/R2 matched, replicates and conditions.
6. Data sensitivity: human genomic data is health/genetic data (special category under GDPR); consent scope and where it may be processed.
7. Size: number of samples x reads; decides whether to stream, index, scatter by region, or use CRAM.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Workflow engine | Nextflow 26.10.x (26.10.8 latest patch; strict syntax default since 26.04; Java 17-26) with an nf-core pipeline when one fits (rnaseq 3.28.0, sarek 3.12.0...) | Snakemake 9.27.2 for Python-centric labs and small rule-based workflows |
| nf-core tooling | nf-core/tools 4.2.x (4.0: min Nextflow 25.10.4, version topics; nf-schema 2.7.3+ needed on Nextflow 26.04+) | - |
| Containers | BioContainers/Seqera-built images pinned by tag and preferably digest; Apptainer on HPC | conda envs with exact pins when containers are impossible |
| Core CLI | samtools, bcftools, htslib 1.25 (verified 2026-12) | - |
| Python | Biopython 1.89 (Dec 2026; Python 3.10 deprecated), pysam 0.24.1, cyvcf2 0.35.1 for fast VCF | - |
| Alignment | BWA-MEM2 or BWA-MEM for short DNA; minimap2 2.31 for long reads (`-x map-ont`, `lr:hq` for ONT Q20+, `map-hifi`, `splice:hq` Iso-Seq); STAR or salmon 2.x for RNA | pipeline's validated choice wins |
| Small variants | GATK 4.7.0.0 (HaplotypeCaller, GVCF + joint genotyping) or DeepVariant 1.10.0 (WGS/WES/PacBio/ONT/RNA-seq models) | Clair3 / Dorado `smallvar` for ONT |
| Long reads | Dorado 2.x to BAM (`hac,5mCG_5hmCG` writes `MM`/`ML`; `--reference` aligns), else `dorado aligner` or minimap2 `-y`; modkit pileup -> bedMethyl | PacBio: pbmm2 |
| QC | FastQC + fastp (trim/QC) + samtools stats + MultiQC report per run | - |
| Variants storage | bgzipped VCF + tabix/CSI index, or BCF; normalised with `bcftools norm` | database/Parquet only for analytics at scale |
| Alignment storage | sorted BAM + index; CRAM (needs the exact reference) for archive | - |
| Single cell | scverse: scanpy 1.13.1 / anndata 0.14.0 (both require Python 3.13+, verified 2026-12) | Seurat (R) teams |

## Rules
1. Use one reference bundle per project (FASTA + `.fai` + `.dict` + aligner indexes + annotation of the same release) and record its checksums; every step reads the same files.
2. Know each format's coordinate system: BED is 0-based half-open; VCF, SAM POS, GFF/GTF are 1-based closed; pysam `VariantRecord.start` is 0-based, `.pos` 1-based (checked on pysam 0.24.1). Convert at the boundary and test with a 1-bp feature.
3. Never edit raw input data; write new files, keep raw FASTQ read-only and checksummed (md5/sha256 manifest).
4. Pin every tool: container tag + digest, or exact conda versions; record `nextflow -version`, pipeline revision (`-r <tag or commit>`), and parameters (`-params-file`).
5. Compress VCF/BED/GFF for indexing with `bgzip` (block gzip), not `gzip`, then index (`tabix -p vcf` / CSI); plain gzip cannot be region-queried.
6. Normalise variants before comparing or merging: `bcftools norm -f ref.fa -m -any` (left-align, split multiallelics); otherwise identical variants look different.
7. Keep reads paired: trimming or filtering must process R1 and R2 together and drop orphans consistently.
8. Validate the sample sheet before running (unique IDs, files exist, pairs match, required columns) with a schema (nf-schema in nf-core).
9. Run QC at every stage and gate on it: read QC, mapping rate, duplication, insert size, coverage, variant stats; aggregate with MultiQC.
10. Test pipelines on tiny data in CI (`-profile test`, `nextflow run ... -stub`, nf-test for modules, `snakemake -n` dry runs), never only on the full dataset.
11. Human genomic data: process only where consent and law allow, encrypt at rest, restrict buckets, no samples in git or public containers, de-identify sample IDs in shared reports.
12. Long-read base modifications live in `MM`/`ML` (+ `MN`, SEQ length when written) tags of the as-sequenced read: realign with `dorado aligner` or `samtools fastq -T '*' | minimap2 -y`, never plain FASTQ; tools that hard-clip without updating them make the calls stale (`MN` mismatch).
13. Parse VCF through htslib-backed readers (VCF v4.5 is current: local alleles `LAA`/`LAD`, base-modification FORMAT keys, `<CNV:TR>`); INFO Flag keys carry no `=` and `: ; = % ,` are percent-encoded.

**Expert moves**
- Check build and contig naming before any join or intersect: one `chr` mismatch yields empty results that look like "no variants".
- Prefer the analysis-set reference for alignment (GRCh38 no-alt analysis set unless the pipeline is ALT-aware); never align to a FASTA with ALT contigs using a non-ALT-aware aligner setup.
- Downsample for development: `seqtk sample -s 42 R1.fq.gz 0.01` with the same seed on R1 and R2.
- Use `-resume` deliberately: Nextflow cache keys include inputs and script; a changed map input or `eval` output invalidates caches after upgrades (26.04, 26.10 notes).
- Scatter by genomic interval (chromosomes or balanced intervals) for variant calling; never scatter by arbitrary line counts.
- Strandedness and read length decide RNA-seq parameters; infer strandedness (salmon auto or RSeQC) rather than guess.
- Long-term reproducibility: archive the resolved container digests and the pipeline commit next to results.

## Patterns
**Reading compressed FASTQ and VCF correctly (Python).**
```python
import gzip
from Bio import SeqIO
with gzip.open("sample_R1.fastq.gz", "rt") as fh:          # text mode, not raw bytes
    n = sum(1 for _ in SeqIO.parse(fh, "fastq"))            # Phred+33 by default

import pysam
for rec in pysam.VariantFile("calls.vcf.gz"):                # needs .tbi/.csi for fetch()
    bed = (rec.chrom, rec.start, rec.stop)                   # 0-based half-open: BED-ready
```
`SeqIO.parse("x.fastq.gz", "fastq")` on a path fails with a UnicodeDecodeError (checked on 1.89).

**VCF hygiene (shell).**
```bash
set -euo pipefail
bcftools norm -f ref.fa -m -any -Oz -o norm.vcf.gz calls.vcf.gz
bcftools index -t norm.vcf.gz
bcftools stats norm.vcf.gz > norm.stats.txt     # Ti/Tv, counts per type, for MultiQC
```

**Nextflow process (strict syntax era).**
```groovy
process SAMTOOLS_SORT {
    tag "${meta.id}"
    container 'quay.io/biocontainers/samtools:<pinned-tag>'
    input:
    tuple val(meta), path(bam)

    output:
    tuple val(meta), path("${meta.id}.sorted.bam"), emit: bam

    script:
    """
    samtools sort -@ ${task.cpus} -o ${meta.id}.sorted.bam ${bam}
    """
}
```
Publish results through workflow outputs or `publishDir` with `mode: 'copy'`; the default publish mode is a symlink into `work/`.

**Long-read realignment keeping modifications (shell).**
```bash
set -euo pipefail
samtools fastq -T '*' calls.unaligned.bam \
  | minimap2 -y -t 16 -ax lr:hq ref.mmi - \
  | samtools sort -@ 4 -o aln.bam && samtools index aln.bam
samtools view aln.bam | head -n 1000 | grep -c 'MM:Z:'      # > 0, else tags were lost
modkit pileup aln.bam cpg.bed --cpg --modified-bases 5mC 5hmC --ref ref.fa   # bedMethyl
```

**Snakemake 9 run.** `snakemake --cores 8 --software-deployment-method conda apptainer` (`--use-conda` is deprecated); cluster: `--executor slurm` with the executor plugin; dry run `snakemake -n`.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Intersect/annotation returns nothing | `chr1` vs `1`, or GRCh37 vs GRCh38 | check `@SQ`/`##contig`; rename contigs with a mapping file; same build everywhere |
| Variants off by one base | BED/VCF coordinate mix-up | convert at boundary; test with a known SNP |
| `[E::idx_find_and_load] Could not retrieve index` | gzip instead of bgzip, or missing `.tbi/.csi` | `bgzip` + `tabix`/`bcftools index` |
| Same variant counted twice across callers | not normalised, multiallelic records | `bcftools norm -f ref -m -any` before comparing |
| GATK refuses BAM | missing read groups, unsorted, no `.dict` | add `@RG` at alignment, sort, `samtools dict`/Picard |
| CRAM unreadable later | reference not available or changed | archive the exact FASTA (M5 checksums in @SQ) |
| Pipeline results vanish after cleanup | `publishDir` default symlink mode | `mode: 'copy'` or workflow outputs |
| Different results on rerun | unpinned containers (`latest`), unpinned conda | tag + digest pins; lock env files |
| `UnicodeDecodeError` reading `.gz` | gz path opened as text | `gzip.open(path, "rt")` |
| Paired-end reads out of sync | R1 and R2 trimmed separately | paired-mode trimming (fastp `-i -I -o -O`) |
| RNA-seq counts near zero for half the genes | wrong strandedness setting | infer strandedness; set per sample |
| Nextflow 26.04 parse errors in old pipeline | strict syntax now default | fix with `nextflow lint`; temporary `NXF_SYNTAX_PARSER=v1` |
| Nextflow 26.10 fails on `echo true` | directive removed | `debug true` |
| salmon 2.x refuses the index | index format changed (2.7, 2.9) | rebuild with the same version; version-named index dir |
| Old tool cannot read new CRAMs | GATK 4.7 writes CRAM 3.1 by default | `--output-cram-version 3.0` or upgrade readers |
| Methylation missing after alignment | `MM`/`ML` dropped converting BAM to FASTQ | `-T '*'` + `minimap2 -y`, or `dorado aligner` |
| `ValueError` / dict error parsing INFO | Flag keys without `=` | pysam `rec.info`; `partition('=')` |
| Snakemake 8/9 flags rejected | `--cluster`, `--use-singularity` removed/deprecated | executor plugins; `--software-deployment-method` |

## Security
- Genetic data is identifying forever; treat VCFs, BAMs and FASTQs of humans as sensitive: least-privilege buckets, encryption, access logs, no public links (`../privacy-compliance/MODULE.md`).
- Containers from public registries run your data: pin by digest, prefer BioContainers/official images, scan images (`../devops-cloud/MODULE.md`).
- Biopython 1.88 removed `eval` from the NEXUS parser (arbitrary code execution) and 1.87 fixed CVE-2025-68463 in `Bio.Entrez.Parser`: upgrade before parsing untrusted files.
- NCBI E-utilities: set `Entrez.email` (and an API key from the environment) and respect rate limits; never commit the key.
- Pipeline parameters from users go into shell scripts: quote paths, validate sample IDs against `^[A-Za-z0-9._-]+$`.

## Performance
- Stream with pipes instead of writing intermediates, but keep `set -o pipefail` (Nextflow's default shell is `bash -ue`; nf-core's template adds pipefail).
- Threads: match `-@`/`-t` to `task.cpus`; samtools sort memory per thread `-m`.
- Index once, reuse: aligner indexes are large; store them in the reference bundle, not per run.
- Region-parallel calling; CRAM for storage; `samtools view -L regions.bed` to subset.
- For Python over large VCFs use cyvcf2 or bcftools queries, not hand parsing.
- Nextflow `work/` grows fast: `nextflow clean -f -k` after successful runs, cloud work dirs with lifecycle rules.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Files intact | `samtools quickcheck -v *.bam`, `bgzip -t x.vcf.gz`, `md5sum -c manifest.md5` | PASS/FAIL |
| Build consistency | compare `@SQ`/`##contig` names and lengths with the reference `.fai` | PASS/FAIL |
| Pipeline syntax | `nextflow lint .` (26.x), `snakemake -n --lint` | PASS/FAIL |
| Tiny end-to-end | `nextflow run . -profile test,docker` or `-stub`; `snakemake --cores 2` on test data | PASS/FAIL or NOT_RUN(unavailable) without containers |
| Module tests | `nf-test test` | PASS/FAIL |
| QC report | MultiQC HTML with flagged samples reviewed | reported |
| Coordinates | unit test converting a known variant VCF->BED->VCF | PASS/FAIL |
| Modification tags | `samtools view aln.bam \| head \| grep -c MM:Z` after realignment | PASS/FAIL |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain bioinformatics` | no high findings |
| Full runs on real data | cluster/cloud | `NOT_RUN(unavailable)` with the exact command and params file |

## Review checklist
- [ ] One reference bundle, build and contig naming checked everywhere
- [ ] Coordinate conversions tested
- [ ] Containers/conda pinned; pipeline revision and params recorded
- [ ] bgzip + index for VCF/BED; variants normalised
- [ ] Paired reads handled together; sample sheet validated
- [ ] Long reads: preset matches chemistry; `MM`/`ML` kept through alignment
- [ ] QC per stage + MultiQC; thresholds stated
- [ ] Results published by copy or workflow outputs
- [ ] Test profile/stub runs in CI
- [ ] Human data protected; no data or keys in git

## Go deeper
- `formats-and-coordinates.md`: open for FASTA/FASTQ/SAM/BAM/CRAM/VCF/BED/GTF details, VCF v4.5, long-read modBAM tags, conversions, indexing, Python readers.
- `workflows-and-reproducibility.md`: open for Nextflow 26.x (strict syntax, records, typed processes, workflow outputs, module registry), nf-core 4.x, Snakemake 9 migration, containers on HPC and cloud, testing and CI.
- `references-and-qc.md`: open for reference genome choices (GRCh38 analysis sets, T2T, Ensembl vs UCSC naming, annotation matching), QC metrics and thresholds per assay, variant QC, 2026 tool-version breaks (salmon 2, GATK 4.7, DeepVariant, Dorado), single-cell QC entry points.

## Sources
- https://docs.seqera.io/nextflow/migrations/26-04
- https://docs.seqera.io/nextflow/migrations/26-10
- https://docs.seqera.io/nextflow/install
- https://nf-co.re/blog/2026/tools-4_0_0
- https://snakemake.readthedocs.io/en/stable/getting_started/migration.html
- https://www.htslib.org/download/
- https://www.github.com/biopython/biopython/blob/master/NEWS.rst
- https://nf-co.re/blog/2026/tools-4_2_0
- https://samtools.github.io/hts-specs/SAMtags.pdf ; https://samtools.github.io/hts-specs/VCFv4.5.pdf
- https://lh3.github.io/minimap2/minimap2.html ; https://github.com/lh3/minimap2
- https://github.com/nanoporetech/modkit ; https://github.com/nanoporetech/dorado/releases
- https://github.com/COMBINE-lab/salmon/releases ; https://github.com/broadinstitute/gatk/releases ; https://github.com/google/deepvariant/releases
- Versions from the PyPI JSON API (2026-12-21) and git release tags (htslib, Nextflow, minimap2, GATK, DeepVariant, Dorado, salmon, nf-core pipelines; 2026-12-21); Biopython 1.89 and pysam 0.24.1 behaviour checked by running them.
