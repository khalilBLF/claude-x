# Web maps, tiles, OpenStreetMap, geocoding and routing

> Read when: adding a map to a web or mobile app, choosing MapLibre or Leaflet, serving or buying tiles, using OSM data, geocoding addresses, computing routes/ETAs/isochrones, or when a provider blocked the app. Verified: 2026-12-19.

## Pick a map library
| Need | Pick | Notes |
|---|---|---|
| Vector basemap, smooth zoom/rotate, custom styling, 3D/terrain | MapLibre GL JS (BSD-3) | WebGL; style JSON; frequent 6.x minors (6.23.0 on 2026-12-18; npm `latest-5` keeps 5.x): pin and read the changelog |
| Simple raster map with markers/popups, tiny bundle | Leaflet 1.9.4 (still the npm `latest`, 2023) | 2.0 is pre-release (2.0.0-beta.6): ESM only, `new Marker()` instead of `L.marker()`, global `L` only via a compat build, pointer events; do not start new production code on 2.0 betas without a plan |
| React | `react-map-gl` (MapLibre mode) or `react-leaflet` | keep map state outside re-render loops |
| Mobile native | MapLibre Native (Android/iOS) or platform maps | Flutter: MapLibre plugin |
| Heavy data overlays | deck.gl on top of MapLibre | GPU memory on cheap phones |

Rendering: markers as DOM elements are fine for < ~200; beyond that use a GeoJSON source with a symbol/circle layer and clustering (`cluster: true` on the source), or vector tiles.

## Tiles
- Raster tiles: PNG images per `z/x/y`; simple, heavy on bandwidth, styling fixed by the provider.
- Vector tiles (MVT): geometry + attributes, styled on the client; one tileset serves many styles and languages (Arabic/French labels via `name:ar`, `name:fr` fields when the schema has them).
- PMTiles: one file holding a whole tile pyramid, read with HTTP range requests from any static host or object storage; no tile server to run. Protomaps publishes OSM-based basemaps in this format; check the current build terms and attribution.
- Self-hosting vector tiles for one country is cheap: an extract of Algeria plus a basemap build fits on ordinary object storage; regenerate monthly or quarterly.
- `tile.openstreetmap.org` is a donated community service. Its policy: HTTPS URL `https://tile.openstreetmap.org/{z}/{x}/{y}.png`; visible attribution; an identifying, stable User-Agent (library defaults like `okhttp`, `python-requests` get blocked); send `Referer` on web; honour cache headers (keep tiles at least 7 days if you cannot read them); no prefetching, bulk download or "save area for offline"; no SLA; heavy use is blocked without notice. Fine for prototypes and low-traffic sites, not for a delivery app's driver fleet.
- Commercial providers: compare per-1000-tile or per-map-load pricing, offline rights, Arabic labelling quality, Algeria coverage, and whether you may cache.

## OSM data licence (ODbL) in engineering terms
- Attribution: credit OpenStreetMap and indicate ODbL; linking "OpenStreetMap" (or "© OpenStreetMap contributors") to `https://www.openstreetmap.org/copyright` satisfies it. Interactive maps: in a corner (bottom-right traditional); it may collapse after interaction or ~5 s, but must stay reachable (an "i" button or About menu).
- Geocoders and routers built on OSM must credit OSM, and so must apps using them; individual results need no credit unless they form a derivative database.
- Derivative databases you make public (OSM + your additions merged as one dataset) fall under share-alike; "produced works" such as rendered maps carry attribution only. Keep proprietary data in separate tables and combine at query time unless legal review says otherwise.
- Substantial OSM extracts used to build training datasets count as derivative databases (OSMF guideline); models trained on OSM need attribution in their documentation.
- Static images: one credit per document is enough; very small extracts (under 100 features, under 10,000 m2, thumbnails) do not need it.
- Not legal advice: record the source and licence of every dataset in the repo (`data/LICENSES.md`).

## Geocoding
| Option | When | Watch |
|---|---|---|
| Public Nominatim | low volume, server-side, single thread | max 1 request/second (scripts: 4/minute), identifying UA/Referer, must cache bulk results, autocomplete forbidden (client-side included) |
| Self-hosted Nominatim | volume, privacy, Algeria-only import | import needs RAM/disk sized to the extract; update schedule |
| Photon (OSM-based, search-as-you-type) | autocomplete | self-host it, or use a provider that allows autocomplete |
| Commercial geocoders | best address coverage, SLAs | storage rights (some forbid caching results), display-only clauses |

Algeria specifics: house numbers and street names are sparse in most data sources; addresses are often landmark-based ("near the mosque of X"). Pattern that works: wilaya/commune from the official list (dropdowns, `../../dz.md`) + a pin the user drags on the map + free-text directions. Geocode the commune centroid as fallback, never pretend precision you do not have. Store `geocode_source`, `geocode_confidence` and whether the pin was user-confirmed.

Reverse geocoding (pin -> address) is a suggestion shown for confirmation, not ground truth.

## Routing
| Engine | Licence | Strength | Note |
|---|---|---|---|
| OSRM | BSD-2 | very fast car/bike/foot routes, distance matrices (`table`), map matching (`match`), trip | profiles fixed at preprocessing (Lua); change = rebuild; URL coordinates `lng,lat;lng,lat` |
| Valhalla | MIT | dynamic costing per request, isochrones, truck/motorcycle/multimodal, `trace_route` map matching | tiles built from OSM, more flexible, slower than OSRM CH |
| GraphHopper | Apache-2.0 core | flexible profiles, isochrones | some features commercial |
| Hosted APIs | per provider | traffic-aware ETAs | pricing per element in matrices adds up fast |

OSRM request details worth knowing: `radiuses` (metres per coordinate, default unlimited) limit snapping distance; `bearings` (`value,range` in degrees clockwise from north) stop snapping to the wrong carriageway; `approaches=curb` keeps stops on the right side; array options need one entry per coordinate.

Practices:
- Matrix calls are N x M elements: batch, cap N and M, cache by rounded origin/destination (or H3 cell pairs) with a TTL.
- Road network data ages: rebuild extracts on a schedule; new roads and one-way changes otherwise route drivers wrong.
- ETA = router duration x calibration factor learned from your own completed trips per zone and hour; publish ranges ("35-50 min"), not a single minute.
- Snap pickups to the road the customer can actually reach (gated communities, divided highways) by using bearings/approaches or a curated pickup point.

## Offline and low connectivity
- Offline maps need tiles you are allowed to store: self-hosted PMTiles/MBTiles or a provider licence with offline rights. Never cache `tile.openstreetmap.org` for offline.
- Ship a region package (e.g. one wilaya) with a version; download on Wi-Fi; delete old versions.
- Queue location updates and geocoding requests offline; send with original timestamps; server dedupes by (device, timestamp).

## Map UX for Arabic/French users
- Label language: vector styles can use `["coalesce", ["get", "name:ar"], ["get", "name"]]`; switch with the UI language.
- RTL text in labels needs the RTL text plugin in some MapLibre versions/platforms: check Arabic labels render shaped and in order on Android WebView and iOS Safari.
- Controls placement mirrors in RTL layouts except the map itself; keep attribution readable.
- Distances in km with locale formatting; times in the user's 12/24-hour habit.

## When a provider blocks you
1. Read the response body and headers (403/429, policy URL).
2. Check User-Agent, Referer, request rate, cache headers, prefetch/offline features in your code.
3. Move the traffic to an own instance or a paid plan; do not rotate IPs or User-Agents (explicitly forbidden and gets the whole app banned).

## Sources
- https://operations.osmfoundation.org/policies/tiles/
- https://operations.osmfoundation.org/policies/nominatim/
- https://osmfoundation.org/wiki/Licence/Attribution_Guidelines
- https://project-osrm.org/docs/v5.24.0/api/
- https://maplibre.org/news/2026-09-02-maplibre-newsletter-august-2026/
- https://www.github.com/Leaflet/Leaflet/releases
