# PostGIS in practice

> Read when: designing spatial tables, choosing geometry vs geography or an SRID, writing radius/nearest/point-in-polygon queries, importing boundaries (wilayas, communes, delivery zones), producing GeoJSON or vector tiles from Postgres. Verified: 2026-12-21 (PostGIS 3.6 docs; 3.7.0 released 2026-10-30).

## Versions in the field
- 3.7.0 (2026-10-30) supports PostgreSQL 14-19 and GEOS 3.10+; GEOS 3.15+ unlocks coverage-edge and split features, 3.16+ `ST_IsSimpleDetail`. `postgis_tiger_geocoder` and the address standardizer are no longer shipped with PostGIS (separate projects since mid-2026): an upgrade that drops them breaks US-address geocoding code paths.
- Managed hosts lag: read `postgis_full_version()` (PostGIS, GEOS, PROJ versions) before using a function newer than 3.4.

## geometry or geography
| Question | geometry (projected SRID) | geography (4326) |
|---|---|---|
| Units | the SRID's units (metres in UTM; degrees in 4326) | metres |
| Extent | one region (a UTM zone is ~6 degrees wide) | whole planet, antimeridian and poles OK |
| Function coverage | everything | core set (distance, DWithin, area, length, buffer via cast, intersects, covers) |
| Speed | faster (planar math) | slower (spheroid by default; `use_spheroid => false` = sphere, faster) |
| Typical use | analysis, overlays, area stats inside Algeria | app points: shops, drivers, customers |

Mixed pattern: store `geography(Point,4326)` for app queries, plus a generated or materialized `geometry` in UTM for analytics; or store `geometry(...,4326)` and transform on the fly with an expression index:
```sql
CREATE INDEX parcels_utm31_gix ON parcels USING gist (ST_Transform(geom, 32631));
SELECT ... WHERE ST_DWithin(ST_Transform(geom, 32631), ST_Transform($pt, 32631), 500);
```
The query expression must match the index expression exactly.

## SRIDs you will meet
| EPSG | What | Use |
|---|---|---|
| 4326 | WGS 84 lon/lat (degrees) | storage, GeoJSON, GPS |
| 3857 | Web Mercator (metres, but distorted) | tile rendering only; never measurement |
| 32629-32632 | WGS 84 / UTM zones 29N-32N | metric work across Algeria (zone by longitude: 29 < -6 deg, 30 -6..0, 31 0..6, 32 6..12) |
| 4307 | Nord Sahara 1959 (geographic) | legacy Algerian maps/cadastre |
| 30729-30732 | Nord Sahara 1959 / UTM 29N-32N | legacy projected data |
| 30791 / 30792 | Nord Sahara 1959 / Nord Algerie, Sud Algerie | older national grids |

- Legacy data on Nord Sahara 1959 is a different datum: `ST_Transform` to 4326 uses PROJ's transformation, whose accuracy depends on the grids/parameters available (epsg.io lists 1 m accuracy for this datum's area of use). Check a few control points against a known map after import.
- Data from shapefiles with a `.prj` but no EPSG code: identify it with `gdalsrsinfo` and set it explicitly (`ogr2ogr -a_srs` / `-s_srs ... -t_srs EPSG:4326`), never guess.
- `ST_SetSRID` labels; `ST_Transform` converts. Labelling UTM metres as 4326 is a classic silent corruption.

## Constructing points
- `ST_MakePoint(x, y)` and `ST_Point(x, y [, srid])` (srid argument since 3.2): x = longitude, y = latitude.
- From text: `ST_GeomFromText('POINT(3.0588 36.7538)', 4326)` (WKT is also lon lat).
- From GeoJSON: `ST_GeomFromGeoJSON($1)` (assumes 4326); always `ST_IsValid` before storing polygons.
- Precision: keep doubles. Rounding to 5 decimals is about 1.1 m in latitude, 6 decimals about 0.11 m; store raw, round only for display, analytics or privacy.

## Query patterns that use the index
```sql
-- radius (metres): bounding-box index check + exact test
WHERE ST_DWithin(loc, $p::geography, 3000)
-- nearest N: KNN operator in ORDER BY, plus a cap
ORDER BY loc <-> $p::geography LIMIT 10
-- bounding box of the visible map (geometry 4326)
WHERE geom && ST_MakeEnvelope($west, $south, $east, $north, 4326)
-- point in polygon, boundary counts as inside
WHERE ST_Covers(zone.area, $pt::geometry)
```
Anti-patterns: `WHERE ST_Distance(a,b) < 3000` (no index), `ORDER BY ST_Distance(...)` alone (sorts everything), wrapping the indexed column in a function that does not match an expression index, `LEAST(...)` as the distance argument (the ST_DWithin docs show that this defeats the index).

## Big polygons and point-in-polygon at scale
- A wilaya polygon has thousands of vertices; its bounding box covers a lot of empty land, so the index returns many candidates and each `ST_Covers` is expensive.
- Precompute: `CREATE TABLE zone_parts AS SELECT zone_id, ST_Subdivide(area, 256) AS geom FROM zones; CREATE INDEX ON zone_parts USING gist (geom);` then query `zone_parts`. Rebuild when zones change.
- For "which commune is this order in" at high volume, cache by H3 cell (resolution ~8-9) with fallback to the exact query for cells crossing a boundary.

## Validity and clean data
- `ST_IsValid(geom)` / `ST_IsValidReason(geom)` on import; repair with `ST_MakeValid`; reject what it cannot fix.
- Coverages (communes inside a wilaya) often have gaps/overlaps from digitizing: PostGIS 3.6 adds `ST_CoverageClean` (needs GEOS 3.14) to edge-match a polygon coverage.
- GeoJSON output for web maps: `ST_AsGeoJSON(ST_ForcePolygonCCW(ST_SimplifyPreserveTopology(geom, tolerance)), 6)` and the right-hand rule holds; simplify in a projected CRS when tolerance is in metres.
- Antimeridian/poles: rare for Algeria, but global apps must split features crossing 180 degrees before export (RFC 7946 section 3.1.9).

## Boundaries for Algeria
- Use the official administrative division in force: 69 wilayas / 1,541 communes (law 26-06, 2026; details in `../../dz.md`). Many open datasets still have 48 or 58 wilayas: check the count and the date before import.
- Model: `admin_area(id, level, code, name_ar, name_fr, parent_id, valid_from, valid_to, geom)`; orders store the `admin_area.id` they were assigned at order time, not just coordinates.
- Courier zones are their own polygons/lists from the courier API, not the administrative boundaries.
- Licence: OSM-derived boundaries are ODbL (attribution, share-alike for derived databases you publish); other sources have their own terms; record source and licence per row set.

## Vector tiles from PostGIS
```sql
-- z/x/y tile of points; ST_TileEnvelope gives the tile bounds in 3857 (clipped to the tile plane since 3.6)
WITH b AS (SELECT ST_TileEnvelope($z, $x, $y) AS env),
mvt AS (
  SELECT ST_AsMVTGeom(ST_Transform(s.geom, 3857), b.env, 4096, 64, true) AS geom, s.id, s.name
  FROM shops_geom s, b
  WHERE s.geom && ST_Transform(b.env, 4326))
SELECT ST_AsMVT(mvt, 'shops', 4096, 'geom') FROM mvt;
```
- Filter in the source SRID with a transformed envelope so the GiST index on `geom` is used.
- Serve with a tile server (Martin, pg_tileserv) or your own route with `Cache-Control` and a CDN; generate static PMTiles for data that changes rarely.
- Drop attributes the client does not need; at low zooms aggregate (cluster or H3) instead of sending every point.

## Maintenance and ops
- `ANALYZE` after bulk loads: spatial selectivity estimates come from statistics.
- `postgis_full_version()` in health checks; after major Postgres upgrades run `SELECT postgis_extensions_upgrade();` as the PostGIS docs describe for your version.
- Managed hosts pin PostGIS minor versions: check `ST_CoverageClean`, `ST_TileEnvelope` behaviour and GEOS version before relying on them.
- Backups include `spatial_ref_sys` custom entries if you added any.

## Sources
- https://postgis.net/docs/ST_DWithin.html
- https://postgis.net/docs/ST_Point.html
- https://www.postgis.net/2025/09/PostGIS-3.6.0/
- https://postgis.net/news/
- https://epsg.io/?q=Nord+Sahara+1959
- https://datatracker.ietf.org/doc/html/rfc7946
