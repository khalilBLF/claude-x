# GPS, distance math, geofencing and delivery pricing

> Read when: tracking drivers or field staff, computing distance/bearing, filtering noisy GPS, snapping tracks to roads, building geofences, computing ETAs or delivery fees by distance or zone, using `navigator.geolocation`, Android Fused Location or iOS Core Location. Verified: 2026-12-19.

## Distance and bearing
| Method | Error | Use |
|---|---|---|
| Equirectangular approx `x = dLng*cos(meanLat)`, `d = R*sqrt(x^2+dLat^2)` | fine under ~20 km away from poles | clustering, quick filters |
| Haversine (sphere, R = 6371.0088 km) | up to about 0.5% vs the ellipsoid | display, sorting, radius filters |
| Ellipsoidal geodesic (Karney/GeographicLib, PostGIS geography with spheroid) | sub-millimetre | billing by distance, surveying, legal boundaries |
| Router distance (OSRM/Valhalla) | follows roads | delivery fees, ETAs, driver pay |

Degree lengths to sanity-check numbers: 1 degree of latitude is about 111.1 km everywhere; 1 degree of longitude is 111.3 km x cos(lat): about 89 km at Algiers (36.75 N), 102 km at Tamanrasset (22.8 N).

Initial bearing (degrees clockwise from north):
```ts
export function bearingDeg(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = Math.PI / 180, φ1 = a.lat * r, φ2 = b.lat * r, Δλ = (b.lng - a.lng) * r;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (Math.atan2(y, x) / r + 360) % 360;
}
```
Bearing changes along a great circle; for navigation UIs recompute per segment.

Bounding-box prefilter before exact distance (cheap index-friendly query on plain lat/lng columns):
```text
dLat = r / 111_320 ; dLng = r / (111_320 * cos(lat))
WHERE lat BETWEEN lat0-dLat AND lat0+dLat AND lng BETWEEN lng0-dLng AND lng0+dLng
then exact haversine <= r on the survivors
```

## What a GPS fix really is
- Browser Geolocation API: `coords.accuracy` is metres at 68% confidence (1 sigma) per the current W3C spec (some docs still say 95%): the true position is outside that circle about a third of the time. Show it as a circle, not a pin claiming precision.
- Defaults that bite: `timeout` default is effectively infinite (0xFFFFFFFF ms), `maximumAge` 0, `enableHighAccuracy` false (a hint; may be ignored; high accuracy costs time and battery). Requires a secure context (HTTPS) or it fails with PERMISSION_DENIED.
- Typical behaviour: outdoors with sky view a few metres; urban canyons and indoors tens to hundreds of metres (Wi-Fi/cell fallback); first fix after cold start can be far off and improve over seconds.
- Stationary jitter: a parked phone produces a cloud of points; naive summing of segment lengths inflates distance travelled (driver pay disputes).
- Mock locations: Android allows mock providers (developer options) and rooted/jailbroken devices can fake anything; treat client GPS as a claim.

## Filtering pipeline for tracks
```text
raw fix -> drop if accuracy > A_max (e.g. 50 m for driving, 100 m for walking)
        -> drop if timestamp not increasing or older than last accepted
        -> drop if implied speed > V_max (e.g. 50 m/s ~ 180 km/h) vs last accepted point
        -> stationary detector: if moved < max(accuracy, 10 m) in 60 s, keep one point
        -> optional Kalman/1D smoothing on lat/lng with accuracy as measurement noise
        -> map matching for road distance (OSRM `match`, Valhalla `trace_route`)
```
- Distance travelled for payment = map-matched route length, not the sum of raw segments.
- Keep raw points for a short audit window (days) and only derived trips long term (privacy and cost).
- Upload in batches (every 10-30 s or N points) with original timestamps; idempotent by (device_id, timestamp).

## Mobile location APIs
| Platform | API | Battery-sane settings |
|---|---|---|
| Web | `getCurrentPosition` / `watchPosition` + `clearWatch` | high accuracy only during active navigation; set `timeout` 10-20 s and a `maximumAge` |
| Android | Fused Location Provider (`LocationRequest` priority balanced/high, interval, min distance) | foreground service with notification for continuous tracking; background location needs its own permission and store review justification |
| iOS | Core Location (`desiredAccuracy`, `distanceFilter`, significant-change, region monitoring) | "Always" authorization is reviewed strictly; use the least accuracy that works |
| React Native / Expo / Flutter | `expo-location`, `react-native-geolocation`, `geolocator` | background tasks need platform config; test on real low-end devices |

- Ask for location at the moment of need with an explanation (onboarding prompts get denied).
- Respect OS-level approximate location (Android approximate, iOS reduced accuracy): handle a ~km-level fix gracefully.
- Stop tracking when the job ends; tracking off-shift is both a battery and a privacy/legal problem.

## Geofencing
- Circle geofence: `haversine(p, center) <= radius + accuracy_margin`; add hysteresis (enter at r, exit at r + 30-50 m) and dwell time (e.g. 30-60 s) to avoid flapping at the edge.
- Polygon geofence: `ST_Covers` server-side or Turf `booleanPointInPolygon` client-side; boundary points count as inside with `ST_Covers`.
- OS geofencing (Android Geofencing API, iOS region monitoring) wakes the app with low battery cost but has limits on count and latency; good for "arrived at store", not for second-level precision.
- Arrival proof for deliveries: geofence + time + driver action + optional photo/OTP; GPS alone is spoofable.

## Delivery zones, fees and ETAs
- Zone model choices: administrative (wilaya/commune from the official list), courier zones (from courier API), or your own polygons/H3 cells. Fees by zone pair beat fees by raw kilometres for predictability.
- Distance-based fees: router distance from the dispatch point, rounded up to a step (e.g. per 1 km), with a minimum fee and a cap; cache per (origin cell, destination cell).
- Show the fee before checkout and store the computed fee, distance, zone and rule version on the order (recomputing later changes history).
- ETA: router duration x per-zone/hour factor learned from completed trips + preparation time; show a range; update from live driver position with smoothing so the estimate does not jump back and forth.
- Mountain and Saharan wilayas: straight-line distance badly misrepresents travel; long rural trips need day-based delivery windows, not minute ETAs.

## Aggregation and privacy-safe analytics
- Heatmaps and demand maps: aggregate to H3 cells (resolution 7-9 for city analysis) or geohash; drop cells with fewer than k events (e.g. k = 5-10) before showing outside the operations team.
- Round stored analytics coordinates (3 decimals is ~110 m in latitude) when exact points are not needed.
- Home/work inference from tracks is sensitive profiling: do not build it unless the product needs it and the legal basis is documented.

## Tests that catch real bugs
- Fixtures with known distances: Algiers-Oran about 350 km straight line; two points 1 km apart along a meridian (delta lat 0.008993 deg).
- Swapped-order test: feeding `[lat, lng]` where `[lng, lat]` is expected must fail validation (country bounding box).
- Track replay: recorded noisy GPX of a real trip -> filtered distance within a few percent of the map-matched route.
- Geofence flapping: synthetic walk along the boundary produces one enter and one exit, not ten.

## Sources
- https://www.w3.org/TR/geolocation/
- https://project-osrm.org/docs/v5.24.0/api/
- https://postgis.net/docs/ST_DWithin.html
- https://datatracker.ietf.org/doc/html/rfc7946
