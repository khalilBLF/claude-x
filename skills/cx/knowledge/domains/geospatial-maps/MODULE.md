# Geospatial and maps

> Load when: code stores or queries locations, shows a map, geocodes addresses, computes distances/ETAs/delivery zones, routes vehicles, tracks GPS, serves tiles, or turns imagery/aerial lidar into maps (rasterio, GDAL, PDAL, `*.tif`, `*.laz`/COPC, DEM/DTM): PostGIS (`geometry`, `geography`, `ST_*`), SRIDs/EPSG, GeoJSON, MapLibre GL, Leaflet, vector tiles/PMTiles, OpenStreetMap data, Nominatim/Photon, OSRM/Valhalla, Turf.js, H3, `navigator.geolocation`, wilaya/commune boundaries. Skip when: an address is only a text field with no map or distance (`../../dz.md` for Algerian address forms). Drone missions and geofences: `../drones-uav/MODULE.md`; robot maps in ROS: `../robotics-ros/MODULE.md`. Pairs with: `../databases/MODULE.md`, `../mobile/MODULE.md`, `../frontend/MODULE.md`, `../privacy-compliance/MODULE.md`. Verified: 2026-12-21.

## Inspect first
1. Coordinate order at every boundary: DB function calls, API JSON, GeoJSON, map library calls, router URLs. Write it down per layer: `[lng, lat]` (GeoJSON, PostGIS x/y, OSRM, MapLibre) vs `[lat, lng]` (Leaflet `LatLng`, Google Maps, most humans and spreadsheets).
2. Column types and SRIDs: `SELECT f_table_name, f_geometry_column, type, srid FROM geometry_columns;` plus `geography_columns`; `SELECT postgis_full_version();`.
3. How distance is computed and what it is used for: display ("3 km"), filtering (radius), pricing (delivery fee) or ETA. Pricing and ETA need road distance, not straight lines.
4. Third-party terms: tile source, geocoder, router: rate limits, caching rights, attribution, offline use, storage of results.
5. Location data flows: where raw GPS is stored, retention, who can query someone's history (personal data).
6. Boundary datasets and their date: Algeria has 69 wilayas since 2026 (older files have 48 or 58, see `../../dz.md`).
7. Indexes: GiST on geometry/geography columns; `EXPLAIN` on the radius and nearest queries.

## Defaults
| Choice | Default | When to deviate |
|---|---|---|
| Store points | `geography(Point, 4326)` for "within X m / nearest" over a city-to-world extent | heavy overlay/area analysis: `geometry` in a projected SRID |
| Local projected CRS (Algeria) | WGS 84 / UTM 29N-32N (EPSG:32629-32632) by longitude | legacy national data: Nord Sahara 1959 (EPSG:4307; UTM 30729-30732; Nord/Sud Algerie 30791/30792), transform on import |
| PostGIS | 3.7.0 (2026-10-30; PostgreSQL 14-19, GEOS 3.10+; tiger geocoder and address standardizer now separate projects) | host pins 3.6.x or older: check function availability |
| Interchange | GeoJSON (RFC 7946): WGS84, `[lng, lat]`, CCW outer rings, ~6 decimals (~10 cm) | big/binary: FlatGeobuf, GeoParquet, PMTiles |
| Web map | MapLibre GL JS (BSD-3; 6.23.0 on 2026-12-18, 5.x maintained as `latest-5`) for vector tiles | simple raster/markers: Leaflet 1.9.4 (2.0 still beta.6: ESM, constructors only) |
| Basemap tiles | Self-hosted PMTiles (Protomaps) or a paid provider | prototypes: `tile.openstreetmap.org` within its policy |
| Geocoding | Provider with good Algeria coverage + your own cache; self-hosted Nominatim/Photon for volume | public Nominatim only <= 1 req/s, no autocomplete |
| Routing | OSRM (BSD-2) for fast car/bike/foot; Valhalla (MIT) for isochrones, truck/multimodal, time-dependent costing | hosted API under its terms |
| Straight-line distance | Haversine (sphere R = 6371.0088 km) in app; `ST_Distance(geography)` (spheroid) in DB | survey-grade: ellipsoidal geodesic (GeographicLib) |
| Spatial bucketing | H3 (Apache-2.0) or geohash for aggregation/heatmaps | exact zones: polygons + `ST_Covers` |
| JS geometry helpers | Turf.js (MIT) | heavy work: do it in PostGIS |

## Rules
1. Name the order in every variable and function (`lng`, `lat`, `toLngLat`, `fromLatLng`), never `coords[0]` without a type, because swapped coordinates are still valid numbers (Algiers 36.75 N 3.06 E swapped lands in northern Kenya, no error raised).
2. Validate on input: `-90 <= lat <= 90`, `-180 <= lng <= 180`, reject `0,0` (Null Island) and NaN, and for a national product check a country bounding box, because bad points poison every distance query.
3. Never measure distance or area in degrees or in Web Mercator (EPSG:3857), because degrees are not metres and Mercator scale grows as 1/cos(lat) (+25% at Algiers, +8.5% at Tamanrasset).
4. Use `geography` (metres, spheroid) or transform to a local metric CRS before buffers, distances and areas, because `ST_Buffer(geom4326, 500)` is a 500-degree buffer.
5. Filter with index-aware predicates (`ST_DWithin`, `&&`, `ST_Intersects`) and order nearest with `<->` + `LIMIT`, because `ST_Distance(...) < x` and `ORDER BY ST_Distance` scan every row.
6. Price and promise delivery on road distance/time from a router, cached per origin-destination cell, because straight lines often underestimate city trips by a fifth or more and ignore one-way streets, rivers and mountains.
7. Treat GPS as noisy: keep `accuracy` (metres, 68% confidence per the W3C spec), `timestamp`, `speed`, source; drop or down-weight fixes with poor accuracy, because a raw fix can jump hundreds of metres indoors.
8. Always set a `timeout` and `maximumAge` on geolocation calls and `clearWatch` when the screen goes away, because the spec default timeout is effectively infinite and a forgotten watch drains batteries.
9. Show the data licence attribution on every map (OSM: "© OpenStreetMap contributors" linked to openstreetmap.org/copyright, visible in a corner), because ODbL requires it and providers cut off non-compliant apps.
10. Honour third-party usage policies in code: identifying User-Agent, caching, rate limits, no bulk/prefetch/offline on community servers, because they block whole apps by UA/IP without notice.
11. Store geocoder results with provider, query, timestamp and licence, because some providers forbid storage or demand share-alike, and addresses change.
12. Cut antimeridian-crossing geometries and use `ST_Covers` (not `ST_Contains`) for "inside zone" checks, because points on the boundary otherwise fall out of every zone.
13. Treat location histories as sensitive personal data: minimize precision for analytics (round or H3 cell), retention limits, access logs (`../privacy-compliance/MODULE.md`).
14. Make zone and boundary data versioned with an effective date, because administrative boundaries change (Algeria 2026) and old orders must keep their old zone.
15. Pass `always_xy=True` to every pyproj `Transformer`, and feed DuckDB's `*_Sphere`/`*_Spheroid` functions `[lat, lng]` (their documented order), because both silently swap otherwise.

**Expert moves.** (a) One known point (Algiers lng 3.0588, lat 36.7538) asserted after every transform, join, export and map layer. (b) Project to a metric CRS (`estimate_utm_crs()`, UTM by longitude) before area, length, buffer. (c) Prefilter by bbox/H3, then the exact predicate; `ST_Subdivide` big polygons. (d) Router distance cached per zone pair for fees and ETAs, never straight lines. (e) GeoParquet for analysis intermediates, PMTiles/FlatGeobuf for serverless serving, COG + STAC for imagery. (f) Keep coordinates float64; 6 decimals (~0.11 m) is plenty, 5 (~1.1 m) for display and privacy. (g) Versioned zones with validity ranges; `ST_Covers` on boundaries. (h) Rasters: masked arrays, explicit resampling (nearest for classes), Sentinel-2 offset read per product (-1000 from baseline 04.00) and never applied twice on harmonized collections. (i) Lidar DTM: drop noise classes 7/18, SMRF ground (class 2), grid no finer than the ground-point density.

## Patterns
**PostGIS table, index, radius and nearest.**
```sql
CREATE TABLE shops (id bigint PRIMARY KEY, name text,
  loc geography(Point, 4326) NOT NULL);
CREATE INDEX shops_loc_gix ON shops USING gist (loc);
-- within 3 km, nearest first (lng first!)
SELECT id, name, ST_Distance(loc, p) AS m
FROM shops, (SELECT ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography AS p) q   -- $1 lng, $2 lat
WHERE ST_DWithin(loc, p, 3000)
ORDER BY loc <-> p LIMIT 20;
```

**Haversine (TypeScript).**
```ts
const R = 6371008.8; // mean Earth radius, metres
export function haversineM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
```

**One conversion point between libraries.**
```ts
export type LngLat = [lng: number, lat: number];               // GeoJSON / MapLibre / PostGIS order
export const toLeaflet = ([lng, lat]: LngLat) => ({ lat, lng });  // Leaflet LatLng
export const fromLeaflet = (p: { lat: number; lng: number }): LngLat => [p.lng, p.lat];
```

**Map with attribution (MapLibre).**
```ts
const map = new maplibregl.Map({ container: 'map', style: '/styles/basemap.json', center: [3.06, 36.75], zoom: 11 });
// keep the default attribution control (never attributionControl: false); each style source's
// "attribution" field must carry the data credit, e.g. '© OpenStreetMap contributors' linked to /copyright
```

**Delivery zone lookup.** Zones as polygons with `valid_from/valid_to`; `SELECT zone_id FROM zones WHERE ST_Covers(area, $point::geometry) AND now() <@ tstzrange(valid_from, valid_to)`; subdivide big polygons (`ST_Subdivide`) into a lookup table for speed.

## Failure catalog
| Symptom | Cause | Fix |
|---|---|---|
| Points in the sea / another continent | lat/lng swapped at one boundary | typed `LngLat`, one converter, fixture with a known city |
| `ST_Distance` returns 0.03 | `geometry` 4326 measured in degrees | cast to `geography` or transform to UTM |
| Radius query slow | `ST_Distance < r` or function on the column | `ST_DWithin` on indexed column; `<->` for nearest |
| Distances 25% too long on the map | measured in EPSG:3857 | geodesic or local projection |
| Polygons rendered inside-out / wrong fill | ring orientation or self-intersection | `ST_MakeValid`, `ST_ForcePolygonCCW` before GeoJSON export |
| Store on a zone boundary has no zone | `ST_Contains` excludes boundary | `ST_Covers`, overlapping tolerance |
| Map blank, 403 from tiles | OSM tile policy (no UA/Referer, bulk) | own tiles or provider; identify app |
| Geocoder blocks app | public Nominatim autocomplete or >1 req/s | provider/self-host, debounce, cache |
| Delivery fee wrong for mountain towns | straight-line pricing | router distance per zone pair, cached |
| Driver dot jumps around | raw GPS, poor accuracy fixes | accuracy filter, speed gate, map matching |
| Battery complaints | `watchPosition` high accuracy, never cleared | clear on unmount, lower accuracy when idle |
| Old orders change zone | boundaries edited in place | versioned zones with validity ranges |
| Reprojected points mirrored | pyproj without `always_xy=True` | `always_xy=True`; known-point test |
| DuckDB distances absurd | spheroid function fed `ST_Point(lng, lat)` | lat first for those functions (`geo-analytics-raster.md`) |
| NDVI shifted low or negative after 2022 | Sentinel-2 -1000 offset ignored, or applied to a harmonized collection | Read `BOA_ADD_OFFSET` per product; know if the source harmonized |

## Security
- Location is personal data: precise home/work locations re-identify people even without names. Collect only the precision needed; round or bucket for analytics; retention limits; consent where required (`../privacy-compliance/MODULE.md`).
- Authorization on location queries: "nearby drivers" endpoints leak positions; return coarse distances, not coordinates, to customers; rate-limit to stop triangulation.
- Client-reported GPS can be spoofed (mock location apps): never trust it for payment, attendance or fraud decisions alone; cross-check with network signals and plausibility (speed).
- Provider keys: restrict by HTTP referrer/app id and API; separate browser keys from server keys.
- Uploaded geodata (GeoJSON/KML/shapefile): size and vertex limits, `ST_IsValid`, no external entity expansion when parsing KML (XML).

## Performance
- GiST index on every geometry/geography column you filter; `CLUSTER`/sort big static tables by geohash for locality.
- `ST_Subdivide` large polygons (countries, wilayas) into a separate indexed table before point-in-polygon at scale.
- Simplify for display (`ST_SimplifyPreserveTopology` or tiles), never ship full-resolution boundaries as GeoJSON to phones.
- Vector tiles for more than a few thousand features; cluster markers client-side (supercluster) or server-side.
- Cache router and geocoder results keyed by rounded coordinates (e.g. 4-5 decimals) within provider terms.

## Verify
| Check | Command | Verdict |
|---|---|---|
| Order | fixture: Algiers `[3.0588, 36.7538]` round-trips DB -> API -> map; marker lands in Algiers | PASS/FAIL |
| Units | `SELECT ST_Distance('SRID=4326;POINT(3.0588 36.7538)'::geography, 'SRID=4326;POINT(-0.6417 35.6971)'::geography)/1000` (Algiers-Oran) about 350 km | PASS/FAIL |
| Index | `EXPLAIN ANALYZE` radius/nearest queries show the GiST index | PASS/FAIL |
| Boundary | point exactly on a zone edge resolves to one zone | PASS/FAIL |
| Policy | requests to tile/geocoder hosts carry a custom User-Agent; no autocomplete against public Nominatim | PASS/FAIL |
| Probes | `node "${CLAUDE_SKILL_DIR}/kit/probe.mjs" . --domain geospatial-maps` | no high findings |
| Gate | `node "${CLAUDE_SKILL_DIR}/kit/gate.mjs"` | PASS/FAIL |

## Review checklist
- [ ] Coordinate order typed and converted in one place; Null Island and range validation.
- [ ] Metres via `geography` or a projected CRS; no degree/Mercator measurements.
- [ ] Index-aware spatial predicates; `<->` + LIMIT for nearest.
- [ ] Router distance for pricing/ETA; results cached within terms.
- [ ] Attribution visible; tile/geocoder usage policies honoured; keys restricted.
- [ ] GPS accuracy handled; watches cleared; timeouts set.
- [ ] Zones versioned; `ST_Covers` for boundary points.
- [ ] Location data minimized, retained briefly, access-controlled.

## Go deeper
- `postgis.md`: open for geometry vs geography, SRIDs and transforms, index tricks, KNN, point-in-polygon at scale, validity, tiles from PostGIS, Algerian CRS and boundary imports.
- `maps-tiles-osm.md`: open for MapLibre vs Leaflet, vector tiles and PMTiles, OSM data licence and usage policies, geocoding and routing engines (Nominatim, Photon, OSRM, Valhalla).
- `geo-analytics-raster.md`: open for axis order per library (pyproj, DuckDB, h3-js, GDAL), GeoPandas/Shapely 2, GeoParquet/FlatGeobuf/PMTiles/COG/STAC/Zarr choices, DuckDB and warehouse spatial SQL, rasterio, resampling, Sentinel-2 offsets, zonal stats, aerial lidar (LAS/COPC, PDAL SMRF, DTM/DSM).
- `gps-distance-math.md`: open for distance and bearing math, GPS noise filtering, map matching, geofencing, ETA and delivery-zone pricing, mobile location APIs.

## Sources
- https://datatracker.ietf.org/doc/html/rfc7946
- https://postgis.net/docs/ST_DWithin.html
- https://postgis.net/docs/ST_Point.html
- https://postgis.net/news/
- https://pdal.io/en/stable/stages/filters.smrf.html
- https://operations.osmfoundation.org/policies/tiles/
- https://operations.osmfoundation.org/policies/nominatim/
- https://osmfoundation.org/wiki/Licence/Attribution_Guidelines
- https://project-osrm.org/docs/v5.24.0/api/
- https://www.w3.org/TR/geolocation/
- https://epsg.io/?q=Nord+Sahara+1959
- https://maplibre.org/news/2026-09-02-maplibre-newsletter-august-2026/
- https://www.github.com/Leaflet/Leaflet/releases
- https://duckdb.org/docs/2.0/core_extensions/spatial/functions.html
- https://pypi.org/project/geopandas/
