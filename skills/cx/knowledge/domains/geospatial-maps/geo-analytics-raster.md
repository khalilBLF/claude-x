# Geo analytics in Python and SQL engines, cloud-native formats and rasters

> Read when: analysing geodata with GeoPandas/Shapely/pyproj, DuckDB spatial or BigQuery-style SQL; choosing GeoParquet, FlatGeobuf, PMTiles, COG, STAC or Zarr; reading satellite or elevation rasters with rasterio/GDAL; reprojecting; joining millions of points to polygons; any "the numbers are off by a factor or the points are swapped" bug outside PostGIS. PostGIS itself lives in `postgis.md`; web maps and tiles in `maps-tiles-osm.md`.

## Axis order by library (the table to keep open)
| Library / function | Order it expects | Trap |
|---|---|---|
| GeoJSON, PostGIS `ST_MakePoint`, Shapely `Point(x, y)`, GeoPandas, Turf, MapLibre | lng, lat | the "normal" GIS order |
| Leaflet `L.latLng`, Google Maps, h3-js `latLngToCell(lat, lng, res)`, most CSVs from people | lat, lng | convert once at the edge |
| pyproj `Transformer.from_crs(4326, x)` without `always_xy=True` | the CRS authority order: lat, lng for EPSG:4326 | swapped output with no error; always pass `always_xy=True` |
| DuckDB spatial `ST_Distance_Sphere`, `ST_Distance_Spheroid`, `ST_DWithin_Spheroid`, `ST_Area_Spheroid` | EPSG:4326 with [latitude, longitude] axis order (per the DuckDB docs) | `ST_Point(lng, lat)` fed to these gives wrong distances; build `ST_Point(lat, lng)` for them, or flip with `ST_FlipCoordinates` |
| GDAL/OGR 3+ | CRS authority order unless the axis mapping strategy is "traditional GIS order" | rasterio/GeoPandas set it for you; raw `osr` code does not |
Test every pipeline with one known point (Algiers lng 3.0588, lat 36.7538) and assert where it lands after each step.

## GeoPandas and Shapely 2 (GeoPandas 1.2.1 of 2026-12-02 and Shapely 2.2, Python 3.11+; pyproj 3.8 needs Python 3.12+)
- Shapely 2 is vectorised: operate on whole GeoSeries/arrays (`gdf.geometry.buffer(...)`, `shapely.contains_xy`) instead of Python loops; 10-100x faster.
- Measure in a projected CRS: `gdf.to_crs(gdf.estimate_utm_crs())` before `.area`, `.length`, `.buffer(m)`, `.distance`. In EPSG:4326 these are in degrees and GeoPandas warns; never silence the warning.
- Spatial joins: `gpd.sjoin(points, polygons, predicate="within")` uses an STRtree index; for boundary points use `predicate="intersects"` or `covered_by`, mirroring `ST_Covers` (MODULE rule 12). `sjoin_nearest(..., max_distance=...)` in a projected CRS.
- IO: pyogrio is the default engine since GeoPandas 1.0; read only what you need (`bbox=`, `columns=`, `where=` SQL filter) and prefer GeoParquet for intermediate files (`to_parquet`/`read_parquet`), which keeps CRS and is far faster than shapefile/GeoJSON.
- Fix invalid polygons before overlay: `shapely.make_valid`; check `is_valid` counts in tests.
- Precision: float32 coordinates lose about 1-2 m at longitude 180 (24-bit mantissa); keep float64. Decimal places: 5 ~ 1.1 m, 6 ~ 0.11 m at the equator.

## Pick the format by how it is read
| Need | Format | Why |
|---|---|---|
| Analytics, millions of features, column selection | GeoParquet (1.1 adds a per-row bbox "covering" column for row-group pruning; the v2.0.0 spec is published and builds on Parquet's native geometry types, while OGC adoption is still in progress: check that every reader in your chain handles 2.0 before writing it) | columnar, compressed, read by DuckDB, GDAL, GeoPandas, BigQuery/Snowflake loaders |
| Streaming features with a spatial index over HTTP | FlatGeobuf | range requests by bbox, no server |
| Basemap or overlay tiles without a tile server | PMTiles | single file on object storage, HTTP range reads |
| Raster imagery, DEMs served from object storage | Cloud Optimized GeoTIFF (COG): internal tiles + overviews | windowed range reads; validate with `rio cogeo validate` or `gdalinfo` |
| Finding imagery by place/time/cloud cover | STAC catalogs and APIs | search, then read COGs directly |
| Multidimensional time series (climate, datacubes) | Zarr (+ xarray) | chunked arrays in object storage |
| Exchange with humans/web apps | GeoJSON (small), never shapefile for new work | shapefile: 10-char field names, 2 GB limit, no UTF-8 guarantee |

## SQL engines outside PostGIS
- DuckDB spatial: `INSTALL spatial; LOAD spatial;` reads GeoParquet, GeoJSON, shapefiles (`ST_Read` via GDAL) and remote Parquet with httpfs. Great for one-off analysis on a laptop; remember the lat/lng order of its spheroid functions (table above) and that `ST_Distance` on 4326 geometry is in degrees there too.
- Push filters down: bbox prefilter on covering columns, then the exact predicate. A point-in-polygon join of 10M points against wilaya polygons: subdivide polygons first, or bucket points by H3 and join on cells.
- Warehouses (BigQuery GEOGRAPHY, Snowflake GEOGRAPHY) are spherical and lng/lat in WKT/GeoJSON; their `ST_DISTANCE` returns metres. Check the docs per engine instead of assuming PostGIS semantics.

## Rasters (satellite, DEM, land cover)
- A raster is an array plus an affine transform plus a CRS plus nodata. Read with rasterio: `with rasterio.open(url) as src: arr = src.read(1, window=..., masked=True)`; use windows or overviews (`out_shape`) instead of loading whole scenes.
- Resampling: nearest for categorical data (land cover, masks); bilinear or cubic for continuous values when upsampling; average (or mode for classes) when downsampling. Wrong resampling invents classes or blurs counts.
- Reproject once, into the analysis CRS, with `rasterio.warp.reproject` or `gdalwarp -t_srs ... -r <method>`; keep pixel size explicit (`-tr`) and align grids (`-tap`) before stacking rasters.
- Nodata is not zero: always read masked arrays and propagate masks; mean NDVI with nodata zeros included is wrong.
- Sentinel-2 L2A: 10 m bands B02/B03/B04/B08; reflectance = (DN + offset) / 10000, where products from processing baseline 04.00 (available from 2022-01-25) carry an offset of -1000 (`BOA_ADD_OFFSET` in the product metadata) and older ones none. Read the offset per product, never hard-code it, and do not apply it twice: "harmonized" collections (Earth Engine `S2_SR_HARMONIZED`, Sentinel Hub `harmonizeValues=true`) already shifted new DNs back to the old scale. Then NDVI = (B08 - B04) / (B08 + B04). Mask clouds with the scene classification layer (SCL). Tiles are in UTM: do not mix tiles from two zones without reprojecting.
- Elevation: check vertical datum and units; slope needs a projected CRS in metres (or a scale factor) or results are nonsense.
- Zonal statistics (mean per wilaya): rasterize polygons on the raster grid or use `rasterstats`/`exactextract`; watch partial pixels on small polygons.

## Aerial lidar to terrain (LAS/LAZ/COPC, PDAL)
- LAS stores scaled integers (`real = int * scale + offset`, both in the header) and a CRS in the header (WKT in LAS 1.4); check both before merging tiles from two surveys. Classification codes (ASPRS): 2 ground, 6 building, 7 low noise, 9 water, 18 high noise.
- COPC (cloud-optimized point cloud) is a LAZ file with an octree for HTTP range reads: the lidar counterpart of COG. Read only the bounds you need (PDAL `readers.copc` with `bounds`).
- DTM pipeline: read -> drop noise (class 7/18, `filters.outlier`) -> ground classification `filters.smrf` (defaults: `cell` 1.0, `slope` 0.15, `threshold` 0.5, `scalar` 1.25, `window` 18.0; uses last and only returns by default; ground = class 2) -> grid ground points with `writers.gdal` (`resolution` required, `output_type` min/max/mean/idw/count/stdev, `radius` default resolution x sqrt(2), `window_size` to fill gaps, nodata -9999 for float) restricted by `where: "Classification == 2"`. A DSM grids first returns of all classes; canopy/building height = DSM - DTM.
- Pick the grid size from point density: cells need several ground points each, or the DTM is mostly interpolation; report the empty-cell fraction.
- Python: `laspy` 2.7 (`pip install "laspy[lazrs]"` for LAZ) for reading/writing, PDAL Python bindings 3.5 for pipelines; point-cloud geometry processing (registration, normals, objects) is in domain `computer-vision` (`point-clouds-3d.md`).

## Symptom -> first three checks
| Symptom | Checks |
|---|---|
| Points mirrored or in the wrong country after reprojection | `always_xy`; source CRS declared correctly; GDAL axis mapping in raw osr code |
| Distances from DuckDB are absurd | spheroid function fed lng, lat; geometry in degrees with planar `ST_Distance` |
| Areas tiny (0.0003) or buffers huge | measuring in EPSG:4326; project first |
| NDVI outside [-1, 1] or negative everywhere | scale/offset not applied; nodata included; wrong band numbers |
| Join drops points on borders | `within` instead of `intersects`/`covered_by`; invalid polygons |
| Analysis slow on a laptop | full-file reads (use bbox/columns/windows); Python loops instead of vectorised Shapely; no spatial prefilter |
| DTM full of spikes or holes | noise classes not dropped; SMRF on mixed CRS/scale tiles; grid finer than ground point density |

## Sources
- https://duckdb.org/docs/2.0/core_extensions/spatial/functions.html
- https://pypi.org/project/geopandas/
- https://geoparquet.org/
- https://pdal.io/en/stable/stages/filters.smrf.html
- https://pdal.io/en/stable/stages/writers.gdal.html
- https://forum.sentinel-hub.com/t/sentinel-2-processing-baseline-changes-and-harmonizevalues/4635
