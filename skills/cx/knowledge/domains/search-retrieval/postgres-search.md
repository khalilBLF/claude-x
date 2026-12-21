# Search inside Postgres: FTS, trigrams, BM25 extensions, vectors

> Read when: building or fixing search that stays in PostgreSQL (`tsvector`, `tsquery`, `pg_trgm`, `pgvector`, `pg_textsearch`, `pg_search`), including Arabic/French text, ranking, autocomplete and index maintenance. Verified: 2026-12-19 against the PostgreSQL 19 docs ("current").

## Pick the tool per field
| Field kind | Tool | Why |
|---|---|---|
| Prose (descriptions, articles) | `tsvector` + GIN, language config | stemming, phrase, boolean |
| Names, titles, brands, addresses | normalized key column + `pg_trgm` | typos, partial words, no stemming damage |
| Codes, SKUs, phone, order ids | btree on a canonical form (`upper`, digits only) | exact match must win and be instant |
| "Means the same" queries | `pgvector` embeddings | synonyms and paraphrase across languages |
| Large corpus needing BM25 | `pg_textsearch` (PostgreSQL licence) or ParadeDB `pg_search` (AGPL-3.0) | real IDF/length normalization |

Route the query: if it looks like a code (`^[A-Z0-9-]{4,}$` after normalization), try the exact path first and return it at rank 1.

## Text-search configurations
- Always name the config: `to_tsvector('french', x)`, `websearch_to_tsquery('french', q)`. The 1-argument forms read `default_text_search_config`, differ between environments, and are not IMMUTABLE, so `CREATE INDEX ... (to_tsvector(body))` fails or silently mismatches.
- List what the server has: `\dF` (psql) or `SELECT cfgname FROM pg_ts_config`. An `arabic` Snowball config exists in current releases; confirm on your managed host before depending on it.
- Arabic: Snowball stemming helps long prose, hurts short names (it strips prefixes such as `ال` and suffixes aggressively). Common setup: `simple` config over the app-normalized key (diacritics, tatweel, alef variants, `ى`->`ي`, optionally `ة`->`ه`) for names, `arabic` config for long text. Test both on your judgment set; do not assume.
- French: `french` config stems; accents are not removed by stemming. Add `unaccent` via a custom config (copy `french`, map `hword, hword_part, word` to `unaccent, french_stem`) so `ecole` finds `école`. `unaccent` does not strip Arabic tashkeel by default: normalize Arabic in the app.
- Mixed Arabic/French/arabizi catalogue: store `lang` per row or per field and index each language field with its own config; for arabizi (`3`=ع, `7`=ح, `9`=ق) add a curated transliteration/alias column instead of guessing.

## Building the document vector
```sql
ALTER TABLE products ADD COLUMN tsv tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('simple', coalesce(name_key,'')), 'A') ||
  setweight(to_tsvector('simple', coalesce(brand_key,'')), 'B') ||
  setweight(to_tsvector('french', coalesce(desc_fr,'')), 'C') ||
  setweight(to_tsvector('arabic', coalesce(desc_ar_key,'')), 'C')) STORED;
CREATE INDEX products_tsv ON products USING gin (tsv);
```
- Generated columns cannot call your app's normalization; compute `*_key` columns in the app (or a SQL function marked IMMUTABLE that you test) at write time.
- Changing a config or weights = column rewrite. On big tables: add a new column filled in batches, build the index `CONCURRENTLY`, switch reads, drop the old one (expand/contract, `../databases/MODULE.md`).

## Parsing queries
| Function | Use | Trap |
|---|---|---|
| `websearch_to_tsquery` | search box: `"phrase"`, `OR`, `-word` | never raises; no prefix matching |
| `plainto_tsquery` | all words AND | ignores operators |
| `phraseto_tsquery` | exact phrase | stop words become gaps |
| `to_tsquery` | only from tokens you built | raises on stray `&`, `(`, `:` |

Prefix autocomplete with FTS: split the normalized input on whitespace, drop empty/punctuation tokens, escape nothing (you only keep `[\p{L}\p{N}]+`), and build `tok1 & tok2 & last:*`. Pass it as a bound parameter to `to_tsquery('simple', $1)`.

## Ranking
- `ts_rank` (term frequency) or `ts_rank_cd` (cover density, needs positions). Weights array `{D, C, B, A}`, default `{0.1, 0.2, 0.4, 1.0}`.
- Normalization flags are a bitmask: 1 = 1 + log(length), 2 = length, 32 = `rank/(rank+1)` (cosmetic, ordering unchanged). Short titles vs long bodies: use 1 or 2, otherwise long documents win by volume.
- There is no IDF: a rare word and a common word count alike. This is why built-in FTS feels worse than search engines on broad queries; BM25 extensions fix it.
- Cost: ranking reads the `tsvector` of every matching row. Broad terms over millions of rows are slow; restrict the candidate set first (filters, recency, LIMIT inside a subquery ordered by a cheap key) or move ranking to BM25.
- Business signals (stock, popularity, margin) go in a second step: `final = rank_score * (1 + 0.2 * in_stock) + 0.05 * ln(1 + sales_30d)`, tuned on the eval set, never hard-coded `CASE` piles.

## pg_trgm for names and typos
- Defaults: `similarity_threshold` 0.3 (`%`), `word_similarity_threshold` 0.6 (`<%`, `%>`), `strict_word_similarity_threshold` 0.5 (`<<%`, `%>>`). Change per transaction with `SET LOCAL pg_trgm.similarity_threshold = 0.4`.
- `similarity(a,b) > 0.3` in `WHERE` cannot use the index; the `%` operator can. Order with `<->` (distance) only on a GiST index (`gist_trgm_ops`, default `siglen` 12; raise to 32-64 for long strings at the cost of size). GIN does not support distance ordering.
- Whole-string `similarity` penalises a short query against a long name; use `word_similarity` (`q <% name`) for "query is part of the name".
- Both GIN and GiST trigram indexes accelerate `LIKE`/`ILIKE '%x%'` and `~`/`~*`. A pattern with no extractable trigram (1-2 characters) becomes a full index scan: enforce a minimum query length of 3 for contains-search.
- Trigrams use the database's character classification. Run `SELECT show_trgm('كتاب');` on the real database: an empty array means Arabic letters are not treated as word characters there (check the database `ctype`) and trigram search silently ignores Arabic.
- Trigram on long bodies = huge index and noisy matches. Use it on names/keys only.

## BM25 inside Postgres
- `pg_textsearch` (Tiger Data, PostgreSQL licence, v1.0 announced 2026-04-03) and ParadeDB `pg_search` (AGPL-3.0, Tantivy-based; 0.28.2 on 2026-12-17 per PGXN) add BM25 indexes. Check your host offers the extension before designing around it; most managed Postgres services do not ship ParadeDB.
- AGPL: running a modified `pg_search` as a network service obliges source publication; legal review before using it in a commercial SaaS.
- Keep the same normalization keys as input to either; they do not fold Arabic variants for you unless their tokenizer docs say so.

## Vectors in the same query
pgvector specifics (opclass per operator, HNSW parameters, iterative scans, the ~4-of-10-rows post-filter trap, halfvec/binary quantization) are in domain `rag-systems` (`vector-stores-and-hybrid.md`). For hybrid search:
- Filter (`tenant_id`, `lang`, `is_published`) inside the vector subquery; with selective filters enable `SET LOCAL hnsw.iterative_scan = relaxed_order` or keep a partial index per large tenant.
- Pass the query vector as a bound parameter in the `ORDER BY`; joining it from a CTE or another table can stop the planner from using the HNSW index. Check with `EXPLAIN`.
- Fuse with RRF on `id` (pattern in `MODULE.md`). Weighted RRF: multiply each list's `1/(60+r)` by a weight (e.g. keyword 1.0, vector 0.7) and tune on the eval set.
- Vectors drift with model changes: `embed_model text NOT NULL` per row, and a query that only compares rows with the current model.

## Indexes and maintenance
- GIN `fastupdate` (default on) buffers inserts in a pending list; bulk loads then flush during a later query or `VACUUM`, causing latency spikes. For write-heavy search tables, lower `gin_pending_list_limit` on that index or run autovacuum more often; for bulk loads build the index after loading.
- `CREATE INDEX CONCURRENTLY` in production; it cannot run inside a transaction block (many migration tools wrap one; see `../databases/migrations.md`).
- Check index use and size: `SELECT pg_size_pretty(pg_relation_size('products_tsv'))`, `pg_stat_user_indexes.idx_scan`. An unused trigram index on a body column is pure write cost.
- `ts_headline` reads the original text: run it only on the final page of results, and escape its output (it does not guarantee HTML-safe output).

## Debugging a "not found" result
1. `SELECT to_tsvector('simple', name_key) FROM products WHERE id = $x;` – are the lexemes what you expect?
2. `SELECT websearch_to_tsquery('simple', $q);` – did the query become what you expect (stop words, stemming)?
3. `SELECT tsv @@ websearch_to_tsquery('simple', $q) FROM products WHERE id = $x;` – match at all?
4. For trigram: `SELECT similarity(name_key, $q), word_similarity($q, name_key), show_trgm($q);`
5. Same normalization function on both sides? Compare `normalize(query)` with the stored key byte by byte (`encode(convert_to(x,'UTF8'),'hex')`) when invisible marks are suspected.

## Sources
- https://www.postgresql.org/docs/current/textsearch-controls.html
- https://www.postgresql.org/docs/current/pgtrgm.html
- https://www.postgresql.org/about/news/pg_textsearch-v10-3264
- https://pgxn.org/dist/pg_search/0.24.3/
