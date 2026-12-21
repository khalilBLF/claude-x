# Sequence and genomics file formats, coordinates and indexes

> Read when: reading, writing, converting or validating FASTA, FASTQ, SAM/BAM/CRAM, VCF/BCF, BED, GTF/GFF3 files; off-by-one bugs; index errors; choosing Python libraries (Biopython, pysam, cyvcf2) or CLI tools for a format.

## Coordinate systems
| Format / API | Base | Interval | Example for the first base of chr1 |
|---|---|---|---|
| BED, bigBed, narrowPeak | 0 | half-open [start, end) | `chr1 0 1` |
| VCF POS | 1 | point (REF spans len(REF)) | `chr1 1 . A G` |
| SAM/BAM POS (text) | 1 | closed | POS 1 |
| GTF / GFF3 | 1 | closed [start, end] | `chr1 . exon 1 1` |
| samtools/tabix region strings `chr1:1-100` | 1 | closed | |
| pysam `AlignedSegment.reference_start` | 0 | half-open with `reference_end` | 0 |
| pysam `VariantRecord.pos` / `.start` / `.stop` | pos 1-based; start 0-based; stop = start + len(REF) | | pos 1, start 0, stop 1 (checked on pysam 0.24.1) |
| Biopython `SeqFeature.location` | 0 | half-open (Python slicing) | `FeatureLocation(0, 1)` |
| UCSC browser display | 1 | closed | |
Conversion rules: VCF to BED `start = POS - 1, end = POS - 1 + len(REF)`; GTF to BED `start = gtf_start - 1, end = gtf_end`. Indels in VCF include the anchor base before the event; deletions affect bases after POS.

## FASTA
- `.fai` index (`samtools faidx ref.fa`) gives random access; `.dict` (`samtools dict ref.fa -o ref.dict`) is required by GATK/Picard.
- Large references: bgzip-compressed FASTA can be indexed by `samtools faidx` (keeps `.gzi`); plain gzip cannot.
- Soft-masked (lowercase repeats) vs hard-masked (N): aligners treat lowercase as normal bases; do not uppercase or strip blindly.
- Biopython: `SeqIO.index("ref.fa", "fasta")` for dict-like random access without loading the whole file; `SeqIO.parse` for streaming.

## FASTQ
- 4 lines per record; quality encoding Phred+33 (Illumina 1.8+ and all modern platforms). `ord(c) - 64` (Phred+64) is obsolete and gives negative or wrong qualities.
- Paired-end: R1/R2 files with the same read order and names (suffixes `/1` `/2` or space-separated comments). Interleaved files alternate mates.
- Always `.fastq.gz`; read with `gzip.open(path, "rt")` in Python, or `pysam.FastxFile` (handles gz), or stream with `zcat`/`seqtk`.
- Biopython `SeqIO.parse(handle, "fastq")` assumes Sanger/Phred+33; `"fastq-illumina"` exists only for old Phred+64 data.
- Validate: equal record counts in R1 and R2 (`seqkit stats`), read length distribution, no truncated gzip (`gzip -t`).

## SAM / BAM / CRAM
- Header: `@HD` (sort order), `@SQ` (contigs, lengths, optional `M5` md5), `@RG` (read groups: ID, SM sample, LB library, PL platform; GATK needs them), `@PG` (program history).
- FLAG bits most used: 0x1 paired, 0x2 proper pair, 0x4 unmapped, 0x10 reverse strand, 0x100 secondary, 0x400 duplicate, 0x800 supplementary. Count primary reads with `-F 0x900`.
- MAPQ: aligner-specific; 0 means multi-mapping for BWA. Filter (e.g. `-q 20`) only when the analysis demands unique placement.
- CIGAR: M/=/X consume both; I and S consume query; D and N consume reference (N = spliced intron in RNA).
- Sort and index: `samtools sort -@ 8 -o x.bam in.bam && samtools index x.bam`; coordinate sort for most tools, name sort (`-n`) for some counters and fixmate.
- Duplicates: `samtools fixmate -m` (name-sorted) then `samtools markdup` (coordinate-sorted), or Picard/GATK MarkDuplicates; never mark duplicates on amplicon data where identical starts are expected.
- CRAM: reference-based compression; reading requires the exact same reference (by md5). Set `REF_PATH`/`REF_CACHE` or pass `--reference`; archive the FASTA with the CRAMs.
- Quick checks: `samtools quickcheck -v`, `samtools flagstat`, `samtools stats | grep ^SN`, `samtools idxstats` (reads per contig: reveals chr naming or sex chromosome issues).

## VCF / BCF
- Header lines `##fileformat`, `##contig`, `##INFO`, `##FORMAT`, `##FILTER`; data columns `#CHROM POS ID REF ALT QUAL FILTER INFO FORMAT samples...`.
- Multi-allelic records have comma-separated ALT; per-allele INFO fields (Number=A) and genotype indexes (0/1/2) follow ALT order. Splitting with `bcftools norm -m -any` fixes field arrays correctly; a hand-written splitter usually does not.
- Genotypes: `/` unphased, `|` phased; `./.` missing; GT indexes refer to REF=0, ALT1=1...
- Normalisation: left-align and trim indels against the reference (`bcftools norm -f ref.fa`), then split multiallelics; required before comparing call sets or annotating.
- Compression and index: `bgzip` + `tabix -p vcf` (TBI, contigs < 512 Mbp) or `bcftools index` (CSI, any length).
- Python: `pysam.VariantFile` (htslib-backed, region fetch), `cyvcf2.VCF` (fast numpy access to GT/DP/GQ), never `line.split("\t")` for anything beyond a quick look: escapes, multiallelics and header-defined types break it.
- Large cohorts: BCF for speed; convert to Parquet/Zarr-style stores only for analytics, keeping VCF as the exchange format.
- INFO details that break hand parsers: a Flag (Number=0) is the bare key (`DP=154;MQ=52;H2`), so `dict(kv.split('='))` raises; reserved characters inside values are percent-encoded (`%3A` `:`, `%3B` `;`, `%3D` `=`, `%25` `%`, `%2C` `,`, plus `%0D` `%0A` `%09`); decode only after splitting.
- Number codes: `A` one per ALT, `R` one per allele incl. REF, `G` one per genotype, `.` variable. VCF v4.5 (current spec) adds FORMAT-only `LA`/`LR`/`LG` (local alleles listed in `LAA`, e.g. `LAD`, `LPL` for large joint-called cohorts), `P` (one per allele in GT), `M` (one per base modification, keys such as `DPM`/`ADM`), phase-set keys `PSL`/`PSO`/`PSQ`, tandem repeats as `<CNV:TR>` and `<*>` reference blocks with FORMAT `LEN`. Check that every reader in the pipeline supports the `##fileformat` version you emit.

## Long reads and base modifications (ONT, PacBio)
- Dorado 2.x: `dorado basecaller hac,5mCG_5hmCG pod5s/ > calls.bam` (modifications appended to the model name) writes BAM whose reads carry `MM`/`ML`; add `--reference ref.mmi` to align in the same step (minimap2 inside). 2.0 added v6.0 basecalling and modification models and renamed `variant` to `smallvar`; 2.1 stopped writing a `.fai` next to the reference and bundles minimap2 2.31.
- `MM`: per unmodified base type, strand and code (`m` 5mC, `h` 5hmC, or a ChEBI number), a list of skip counts from the 5' end of the as-sequenced read; `?` means skipped bases are unknown, `.` or nothing means assume unmodified. `ML`: one byte per call, probability bucket N covering N/256 to (N+1)/256. `MN`: SEQ length when the tags were written.
- Orientation: tags stay in sequencing orientation when FLAG 0x10 reverse-complements SEQ, so no tool should rewrite them; hard clipping shortens SEQ and invalidates offsets unless the clipper updates them: compare `MN` with the SEQ length and treat a mismatch as stale.
- Keeping tags through alignment: `dorado aligner`, or `samtools fastq -T '*'` (copies aux tags into the FASTQ header comment) piped into `minimap2 -y` (copies the comment back as SAM tags). A plain `samtools fastq` drops every tag.
- minimap2 presets: `map-ont` (default), `lr:hq` (ONT Q20+ reads, since 2.27), `map-hifi` (PacBio HiFi), `map-pb` (CLR), `splice` / `splice:hq` (long RNA, Kinnex/Iso-Seq), `sr` and `splice:sr` (short reads, since 2.29); `-Y` soft-clips supplementary alignments, `-R '@RG\tID:x\tSM:y'` adds a read group, `-L` for CIGARs over 65535 operations.
- Summaries: `modkit pileup reads.bam out.bed --modified-bases 5mC 5hmC --ref ref.fa [--cpg] [--combine-mods] [--phased]` writes bedMethyl with per-position modified/unmodified counts and filters low-confidence calls automatically (threshold set or estimated, about the lowest 10th percentile).

## BED / GTF / GFF3
- BED columns: chrom, start, end, name, score, strand (+ more); tab-separated; `bedtools sort` or `sort -k1,1 -k2,2n` before merge/intersect; headers (`track`, `browser`, `#`) break some tools.
- GTF (GENCODE/Ensembl) attribute column `gene_id "..."; transcript_id "...";`; GFF3 uses `ID=...;Parent=...`. Do not mix their parsers.
- Annotation must match the reference release (GENCODE release N with GRCh38 primary assembly, Ensembl release N with the same contig names). A GTF with `1` contigs against a `chr1` FASTA silently yields zero counts.
- bedtools/bedops for interval arithmetic; `pybedtools` or pandas + `pyranges` style libraries in Python.

## Conversions cheat-sheet
| From -> to | Tool |
|---|---|
| SAM <-> BAM <-> CRAM | `samtools view -b` / `-C --reference ref.fa` |
| BAM -> FASTQ (paired) | `samtools collate -u -O in.bam | samtools fastq -1 R1.fq.gz -2 R2.fq.gz -0 /dev/null -s /dev/null -n` |
| VCF <-> BCF | `bcftools view -Ob` / `-Oz` |
| VCF -> table | `bcftools query -f '%CHROM\t%POS\t%REF\t%ALT[\t%GT]\n'` |
| VCF -> BED | `bcftools query -f '%CHROM\t%POS0\t%END\n'` (`%POS0` is 0-based) |
| GTF -> BED | `awk` with start-1, or `gtf2bed` from bedops |
| Rename contigs | `bcftools annotate --rename-chrs map.txt`; `samtools reheader` for BAM headers |

## Validation before trusting a file
- `gzip -t` / `bgzip -t`, `samtools quickcheck`, `bcftools view x.vcf.gz > /dev/null` parses every record, and a spec validator (EBI `vcf_validator`) when files come from outside.
- Compare contig names and lengths with the reference `.fai`.
- Spot-check three known loci in IGV (or `samtools tview`) when coordinates were transformed.

## Sources
- https://www.htslib.org/download/
- https://www.github.com/biopython/biopython/blob/master/NEWS.rst
- pysam 0.24.1 `VariantRecord.pos/start/stop` and Biopython 1.89 gzip behaviour checked by running them (2026-12-19)
- https://samtools.github.io/hts-specs/SAMtags.pdf (MM/ML/MN, 2026-12-21)
- https://samtools.github.io/hts-specs/VCFv4.5.pdf (Flag, percent-encoding, Number codes, v4.5 keys)
- https://www.htslib.org/doc/samtools-fasta.html (`-T`)
- https://lh3.github.io/minimap2/minimap2.html and https://github.com/lh3/minimap2 (presets, `-y`, `-Y`, `-R`)
- https://github.com/nanoporetech/dorado/releases ; https://github.com/nanoporetech/modkit
