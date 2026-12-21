# Reference genomes, annotations and quality control

> Read when: choosing or debugging a reference genome or annotation, contig naming mismatches, building aligner indexes, setting QC thresholds for sequencing runs, alignment, RNA-seq or variant calls, deciding whether a sample fails, entering single-cell QC.

## Human reference choices
| Need | Choose | Why |
|---|---|---|
| Short-read DNA alignment with standard tools | GRCh38 no-alt analysis set (primary contigs + chrM + unplaced/unlocalised + EBV, optional hs38d1 decoys) | ALT contigs without ALT-aware handling make reads multi-map and drop MAPQ to 0 |
| ALT-aware pipeline (BWA with `.alt` file, DRAGEN-style) | GRCh38 full analysis set with ALTs | the pipeline docs say so |
| Compatibility with old cohorts | GRCh37/hg19 only when you must join old data | liftover (CrossMap, Picard LiftoverVcf) loses and mis-maps some sites; document |
| Most complete human assembly | T2T-CHM13v2.0 | annotation, databases and clinical resources still mostly GRCh38: check your downstream tools first |
| RNA-seq | GRCh38 primary assembly + matching GENCODE/Ensembl GTF; salmon with decoy-aware index | annotation version fixes gene IDs in results |
Non-human: use the assembly the community annotation targets (Ensembl/NCBI RefSeq), and record accession (GCA_/GCF_) and version.

Naming conventions:
- UCSC/GENCODE: `chr1`, `chrM`; Ensembl/NCBI: `1`, `MT`; RefSeq: `NC_000001.11`. A pipeline mixes them only through an explicit mapping file.
- Mitochondria: `chrM` vs `MT` vs `chrMT` breaks mito-QC metrics silently.
- Patch releases (GRCh38.p14) change unplaced contigs, not primary sequence: say which patch level and whether patches are included.

Reference bundle layout (one directory per build and annotation release):
```
refs/GRCh38_noalt_gencodeNN/
  genome.fa  genome.fa.fai  genome.dict  genome.fa.md5
  bwa-mem2/  star_2.7/  salmon_decoy/      # tool-version-specific indexes
  annotation.gtf.gz  annotation.gtf.gz.md5
  README.md   # source URLs, accession, download date, commands used
```
Aligner indexes are tool-version specific (STAR indexes in particular): rebuild when the tool's major index format changes, and name the directory with the version.

## QC by stage (typical starting thresholds; tune per assay and lab)
| Stage | Metric | Look for |
|---|---|---|
| Reads | per-base quality (FastQC), adapter content, N content | Phred >= 30 for most cycles on Illumina; adapter trimming when present |
| Reads | read count per sample vs plan | outliers < 50 % of the median need a decision |
| Reads | duplication (FastQC is a rough estimate) | high in low-input libraries; confirm after alignment |
| Trimming | fastp report: reads passing, insert size peak | big losses mean adapter/quality settings or a bad run |
| Alignment | mapping rate (`samtools flagstat`) | WGS human usually > 95 %; RNA-seq to genome often 80-95 %; low values: contamination, wrong species or reference |
| Alignment | properly paired %, insert size distribution | wrong library type or reference |
| Alignment | duplicate rate (markdup) | high with low complexity; affects variant callers |
| Alignment | coverage depth and uniformity (`mosdepth`, `samtools depth`) | target coverage reached; uniformity for exomes (% of target >= 20x) |
| RNA-seq | assigned reads %, rRNA %, gene body coverage, strandedness inference | wrong strandedness halves assigned reads |
| Variants | Ti/Tv (`bcftools stats`) | around 2.0-2.1 for human WGS SNPs, higher (about 3) in exomes; far lower suggests false positives |
| Variants | het/hom ratio, number of SNVs and indels per sample vs cohort | outliers suggest contamination or sample swaps |
| Sample identity | sex check (chrX heterozygosity, chrY coverage) vs metadata; relatedness between samples | sample swaps and duplicates |
| Contamination | VerifyBamID-style estimates; FastQ Screen / Kraken for species | contamination above a few percent changes calls |
Aggregate everything with MultiQC per run; store thresholds in config and fail or flag samples automatically, with a human sign-off for exclusions.

## Variant QC practice
- Hard filters vs model-based filtering: follow the caller's documented approach (GATK VQSR/hard filters, DeepVariant's quality); do not invent thresholds per run.
- Always normalise (`bcftools norm -f ref -m -any`) before counting, intersecting or annotating.
- Compare to truth sets (GIAB for human benchmarks) with `hap.py`/`vcfeval` when changing a pipeline; report precision/recall for SNVs and indels separately, inside confident regions.
- Annotation (VEP, snpEff, ANNOVAR) must use the same build and transcript set as the analysis; record cache versions.

## RNA-seq specifics
- Quantify transcripts with salmon (selective alignment with decoys) or align with STAR and count with featureCounts/htseq; aggregate to genes with tximport-style methods.
- Count matrices for differential expression are raw integer counts (or estimated counts with length offsets), not TPM.
- Batch effects: record library prep date, lane, kit; include them in the design or check with PCA before biology.

## Tool-version breaks to check before rerunning (2026)
| Tool (latest tag 2026-12-21) | Change | Consequence |
|---|---|---|
| salmon 2.x (2.14.0) | 2.6 made deterministic quantification the default and dropped decoys from `quant.sf` on RAD-based paths; 2.7 and 2.9 changed the index format (older indexes refused); 2.11 refuses a decoy list naming absent sequences (earlier builds silently had no decoys); 2.12 removed `--online`; 2.13 changes bootstrap and `--useEM` results | rebuild indexes per version; parse `quant.sf` by name, not row index; re-check decoy-aware indexes built with 1.x lists |
| GATK 4.7.0.0 | HTSJDK 5 / Picard 3.5; CRAM output defaults to 3.1 (`--output-cram-version 3.0` for older readers); 4.6.2 moved Funcotator data sources to a new bucket and added `--allow-missing-read-group` to BQSR | check CRAM consumers; update Funcotator paths |
| DeepVariant 1.10.0 | RNA-seq model, improved ONT homopolymer handling, native phasing of PacBio/ONT calls (phased VCF/GVCF); 1.9 trained all models with the HG002 T2T truth set | re-benchmark when upgrading; record model type and version |
| Dorado 2.x (2.2.0) | 2.0: v6.0 models, `smallvar` replaces `variant` (`--models-directory`), `demux` no longer reads stdin, CUDA 12.8 minimum; 2.1: no `.fai` written on disk | update wrappers and GPU images; keep the model name with results |
| minimap2 2.31 | `lr:hq` (2.27) for ONT Q20+, `splice:sr` (2.29) | pick the preset for the chemistry |
Truth sets: benchmark germline calls with GIAB samples (HG002 has a T2T-based truth set) using `hap.py`/`vcfeval`, SNVs and indels separately.

## Single-cell entry points
- Inputs: Cell Ranger/STARsolo/alevin-fry outputs -> AnnData (`.h5ad`); scanpy 1.13.1 and anndata 0.14.0 need Python 3.13+ (PyPI, 2026-12).
- Per-cell QC: genes detected, total counts, mitochondrial fraction (set the mito prefix to the annotation's convention: `MT-` human Ensembl/GENCODE gene names, `mt-` mouse); filter with dataset-specific thresholds (median absolute deviation based), not fixed numbers copied from tutorials.
- Doublets: run a doublet detector per sample before merging; ambient RNA correction when the empty-droplet profile is strong.
- Keep raw counts in a layer before normalisation; record every filter for reproducibility.
- Deeper single-cell modelling (integration, scVI, annotation) is outside this module.

## Common root causes when QC fails
1. Wrong reference or species (mapping rate low, many reads to decoys or unplaced contigs).
2. Sample swap (sex mismatch, relatedness unexpected, genotype concordance with array data fails).
3. Library type mismatch (strandedness, paired vs single).
4. Adapter read-through in short inserts (low quality tails, soft clipping).
5. Truncated or corrupted transfers (gzip errors, read count differs from facility report: compare checksums).

## Sources
- https://www.htslib.org/download/
- https://nf-co.re/blog/2026/tools-4_0_0
- https://github.com/COMBINE-lab/salmon/releases ; https://github.com/broadinstitute/gatk/releases ; https://github.com/google/deepvariant/releases ; https://github.com/nanoporetech/dorado/releases ; https://github.com/lh3/minimap2 (opened 2026-12-21; latest tags from git)
- scanpy/anndata Python requirements from https://pypi.org/pypi/scanpy/json and https://pypi.org/pypi/anndata/json (checked 2026-12-19)
