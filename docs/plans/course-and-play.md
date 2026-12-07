# Plan: Course & Play

Phase 1 research and plan. Area: satellite hole map, OSM hole geometry and corrections, GPS shot tracking,
offline, plays-like, Watch, battery saver. Research current as of 2026-12-07. Sources are numbered [Sn] at the end.
Labels used below: **verified** = checked against a source in this pass; **unverified** = believed true, check before relying on it.

## 1. Goals and scope

| Tier | Feature | Definition of done |
|---|---|---|
| P0 | Satellite hole map + distances | Hole-up map per hole, front/centre/back (F/C/B) of green, distance to any tapped point and on to the pin, hazard carry/reach numbers, GPS accuracy shown as ±. |
| P0 | Hole geometry from OSM + user corrections | Greens, fairways, tees, bunkers, water (both kinds), OB, rough, pins, hole lines. Users can move, reshape, add or delete a feature, and the fix is saved to a reusable course record (not just the round). |
| P0 | GPS shot tracking | Club, lie, result and penalty per shot. Default entry takes **1 tap**, typical entry 2 taps, all under 5 s. |
| P0 | Offline | "Download course" before the round (geometry, elevation, forecast, imagery where the licence allows). The whole round works in airplane mode. Edits and shots queue and sync later. |
| P1 | Plays-like | Distance adjusted for height difference, wind, and air density, with a confidence label. |
| P1 | Apple Watch | Distances + shot tagging on the wrist. **Recommend deferring** (section 4). |
| P1 | Battery saver | A tracking mode that cuts GPS and screen cost. On the web it is limited (section 4). |

Out of scope here: accounts, the sync server and feed (Social/Platform plans), stats maths (Stats plan), and the
camera tracer (Track plan). This plan exposes the interfaces those areas need (section 6).

## 2. Current state (from docs/AUDIT.md and code)

- **Map:** Leaflet 1.9.4 vendored, classic script via `window.L` (`ui-play.js:10`). Esri World Imagery tiles fetched
  key-less from `server.arcgisonline.com` (`ui-play.js:57`). Layers: course, hole, me, measure (`ui-play.js:58`).
  Tap-to-measure gives you to point and point to pin (`ui-play.js:114-133`). The pin is draggable (`ui-play.js:82-83`).
  The map is not rotated (north-up only). Fits to tee + pin + you (`ui-play.js:135-148`).
- **Course data:** Overpass from the client, two public mirrors (`course.js:5-17`). `coursesNear` uses `leisure=golf_course`
  (`course.js:20-27`). Search goes through Nominatim (`course.js:30-38`). `parseCourse` handles `golf=hole|green|tee|fairway|bunker|
  water_hazard|lateral_water_hazard` only (`course.js:43-70`). **No OB, rough, `golf=pin`, `natural=water` or trees.** Pin = centroid
  of the green within 45 m of the hole-line end. Par is guessed from length if untagged. `hcp`/`parKnown` are parsed and then
  dropped by `startRound` (`core.js:101`).
- **F/C/B:** `greenDistances` samples the green outline and keeps points within 6 m of the line from you to the pin
  (`course.js:79-95`). Front/back are null when there is no green polygon.
- **Persistence:** whole state in one localStorage key `golf.caddie.v1` on the host origin, ~5 MB shared (`store.js:2`, AUDIT §2).
  Course geometry is copied into the active round as `feats` and **deleted at round end** (`core.js:103-110`). Pin and par
  edits live only in that round copy. No course cache, despite the comment at `course.js:2`.
- **Shots:** `addShot` (`core.js:149-173`) snapshots `curPos()`, aims at the pin, predicts the landing from club history, and
  back-fills the previous shot's finish from GPS when you have moved more than 8 m. `lie` exists but is never set by the UI.
  Log sheet = club (pre-picked by the caddie), swing, shape, contact, then Save (`ui-play.js:231-244`). Putts and penalties are
  per-hole counters, not shots (`ui-play.js:300-321`).
- **GPS:** continuous `watchPosition`, `enableHighAccuracy: true`, `maximumAge: 2000` (`core.js:67-74`). No smoothing, no
  accuracy gating except the drawn circle (`ui-play.js:109`). Never paused while the Play tab is hidden.
- **Plays-like:** wind, temperature, pressure and humidity from Open-Meteo feed `physics.simulate` via `envFor` (`core.js:89-93`)
  and `expected().playsFactor` (`learn.js:105-109`). **No height difference.** `simulate` already accepts `env.z0`
  (start height above the landing plane, `physics.js:38`), so elevation can plug in without changing physics.
- **Offline:** none. There is no golf service worker in HEAD, and root `public/sw.js:35` bypasses `/golf`. PR 7 adds an app-shell SW
  (`public/golf/sw.js`) but no course, tile or sync caching.
- **Tests:** `golf-tests/*.test.mjs` with `node --test`. Nothing covers `course.js`, `ui-play`, scoring or GPS paths (AUDIT §7).

## 3. Recommended approach per feature

### 3.1 Satellite map + distances (P0)

**Map library: keep Leaflet for P0, and run a 1-day MapLibre spike.** Leaflet works, is vendored, needs no build, and is easy to
drive offline with a custom tile layer. Its gap is **hole-up rotation** (tee at the bottom, green at the top), which every golf GPS
app has. Options: (a) a Leaflet rotation plugin such as `leaflet-rotate` (**unverified**, evaluate its maintenance); (b) MapLibre GL JS
(BSD-3, WebGL, native `bearing`, GeoJSON sources well suited to the geometry editor; v6.x is current [S12]). Choose (b) only if
the spike shows smooth rotation, raster satellite and offline tile injection on an older iPhone. Don't rewrite before then.

**Satellite imagery: the current key-less Esri endpoint must go before launch.** Provider comparison:

| Provider | Commercial use | Offline / prefetch | Notes |
|---|---|---|---|
| Esri (ArcGIS Location Platform) | Yes, but revenue apps must authenticate through Location Platform [S2] | Not addressed in pricing or ToU pages checked. Image-service exports over 10 MB are restricted [S2]. **Unverified for tiles.** | 2 M basemap tiles/month free, then $0.15 per 1,000; imagery included [S3]. Attribution required [S4]. Cheapest switch: same imagery, add an API key. |
| MapTiler Satellite | Paid plans only (free = non-commercial/R&D) [S5] | Temporary per-user device cache allowed (5.7). **Bulk/batch tile download banned without written agreement** (6.3) [S5] | Also sells self-hosted satellite with Server/Data licences, the clean route to legal offline [S6]. |
| Mapbox Satellite | Yes (paid beyond free tier) | Offline packs officially in mobile SDKs [S7]. Web prefetch terms **unverified**. | Terrain-DEM tiles useful for elevation (3.6). |
| Google Map Tiles API | Yes | **Explicitly prohibited:** no pre-fetch, store or cache; offline uses prohibited [S8] | Rule out for offline. |
| Apple MapKit JS | Yes, 250k map views + 25k service calls/day free [S9] | No tile access for caching (own renderer) | Satellite map type exists (**unverified** on this page). Replaces Leaflet entirely and needs an Apple token server. Native MapKit in a wrapped app has no third-party offline either. |

**Recommendation:** Esri Location Platform key for P0 (zero visual change, generous free tier). In parallel, ask Esri **and** MapTiler
in writing for "per-user prefetch of one course's bbox (about 300-900 tiles, z16-19), stored on device, deleted after N days".
If neither agrees, ship offline as **geometry-only** (vectors drawn on a plain dark background) plus whatever imagery the browser
cached while the user previewed the course (allowed as a temporary personal cache under MapTiler 5.7 [S5]). That honest fallback
still gives every distance offline, because distances come from geometry, not imagery.

Tile-count estimate for an 18-hole course (about 2 x 1.5 km at 40° N): z16 about 14, z17 about 55, z18 about 220, z19 about 880 tiles.
Clipping to hole corridors (line buffered by 60 m) cuts this by about 50%, so roughly 500 tiles x 20-30 KB = **10-15 MB per course**.

**Distances:**
- F/C/B: keep `greenDistances` but prefer `golf=pin` / today's pin for C, and compute front/back as the intersections of the
  line you-to-pin with the green polygon (exact segment-polygon intersection instead of 6-point sampling). If the line misses the
  polygon, fall back to the nearest and farthest green points within ±10° of that line.
- Hazards: for each hazard polygon within 30 m of the aim line, give "reach" (first intersection) and "carry" (last intersection)
  distances, as in `hazardDistances` (section 6).
- Readouts show ±accuracy when `coords.accuracy > 8 m` and grey out when over 25 m. Distances render in the user's unit (`fd/fdn`).

### 3.2 Hole geometry from OSM + corrections (P0)

**Tags parsed** (OSM wiki [S10][S11]): `golf=hole` (way; tee to green line; `ref`, `par`, `handicap` in common use, **verify on
taginfo**), `golf=pin` (node), `golf=green|tee|fairway|bunker|rough` (areas), `golf=water_hazard` (yellow) and
`golf=lateral_water_hazard` (red), and `golf=out_of_bounds` (way, usually white stakes). Fallbacks, all labelled `source: "derived"`:
`natural=water` / `water=*` inside the course with no golf hazard on top becomes water (the wiki warns against duplicating water
as hazards [S10]); `natural=wood` / `landuse=forest` / `natural=tree_row` become trees (shown only, not penalties); the
`leisure=golf_course` boundary becomes **assumed** OB when no `golf=out_of_bounds` exists. Relations (multipolygons) must be
handled, because the current `ring()` only reads way geometry. Keep `hcp`, `parKnown`, `osmId` and `osm timestamp`.

**Hole assembly:** a hole line with `ref` is authoritative. When it's missing, link the nearest tee and green by sequence, or ask
the user to tap "tee" and "green" once. The result is a user HoleGeometry that is saved and shared like any correction.

**Data source: stop calling public Overpass from clients in production.** The Overpass commons policy says apps for a general
audience that rely on the public instance are "problematic" and should run their own instance. Its guide figures are about 10,000
requests and 1 GB per day [S13]. In Nov 2026 the OSM forum reports public Overpass as "barely usable for over a year" because of
scrapers and AI-built apps [S14]. Plan:
1. **Course pipeline** (small cron job, not a live server): weekly Geofabrik extracts, then `osmium tags-filter` for `leisure=golf_course`
   and `golf=*` plus the fallback tags, then per-course GeoJSON **course bundles** (`courses/{courseId}.json`, about 50-250 KB) and a
   `course-index.json` (name, centre, bbox, country). Host them on static storage or a CDN.
2. Client search uses that index (name + nearest). This also **removes Nominatim**, whose policy limits use to 1 req/s with an
   identifying User-Agent/Referer and no autocomplete (**verify** at [S15]).
3. Dev-only fallback: a direct Overpass query (current code), clearly behind a flag.

**Corrections UX:** an "Edit hole" mode on the map: pick a feature, drag its vertices, add or delete one, draw a new polygon or OB
line, then Save. Use Leaflet-Geoman Free (MIT, **verify licence/version**) or MapLibre + terra-draw if 3.1 moves to MapLibre.
Corrections are stored as HoleGeometry with `source: "user"`, `editedBy`, `baseOsmId`, `baseOsmVersion`, and they **overlay** OSM
features (they never mutate the bundle). Resolution order: the user's own edit, then a community edit (after sync, see the
quorum rule below), then OSM. Daily **pin positions are not geometry**: they belong on Round (`pinPositions`) and must not be shared as corrections.

**ODbL implications (decision needed):** a course bundle built from OSM is a Derivative Database under ODbL. Corrections to OSM
features of the same feature type (greens, bunkers and so on) **must be shared under ODbL**. The OSMF Horizontal Layers guideline
says factual corrections and improvements to OSM data must be shared, even in a separate layer [S16]. Consequences:
- Publish the bundles **and** the community correction layer as downloadable ODbL data (a public dump is enough). Show "© OpenStreetMap
  contributors, ODbL" on the map and in course pages (the attribution already exists at `ui-play.js:57`).
- Users must accept, at their first edit, that their geometry edits are published under ODbL (contributor terms).
- Better long term: an optional "send to OSM" flow (OAuth2 OSM account, changeset per course). Imagery used for tracing must
  permit OSM tracing (Esri World Imagery is commonly whitelisted in OSM editors, **unverified for current terms**). MapTiler/Google
  imagery may not allow it.
- Rendered maps/screenshots are Produced Works (attribution only), so a shared round map image is fine.
- Community edits are applied to other users only after 2 independent agreeing edits or one trusted editor, to limit vandalism.

### 3.3 GPS shot tracking, under 5 s (P0)

**Position service** (new `position.js`, pure core + thin browser adapter):
- `watchPosition` with high accuracy only while the Play view is visible (`visibilitychange`), `maximumAge: 1000`.
- Reject fixes with accuracy over 30 m. Accuracy-weighted smoothing while the speed is under 0.7 m/s (standing). Clear the
  filter when walking resumes.
- `snapshot({avgMs: 2000})` averages the last 2 s of fixes for a shot start, so `startAcc` is the reported value.
- Expect ±5 m at best: GPS-enabled phones are typically within 4.9 m (16 ft) under open sky [S17], and worse under trees or near buildings.
  The phone's `coords.altitude` is not used for plays-like (vertical error is usually 1.5-3x horizontal, **unverified**).

**Quick-entry flow** (details in section 7): one big **Hit** button on the Play panel. One tap records a shot with the caddie's
club, `lie` inferred from geometry, start = averaged fix. The club strip under it allows a one-tap change. Result tags are
**inferred when the next shot starts** (or at hole-out) from where the ball finished:
`lieAt(end)`, which gives fairway / left rough / right rough / green / bunker / water / OB, plus fairway hit/miss on par 4/5 tee
shots and GIR. On the green the button becomes **Putt** (first-putt distance = you to pin). Penalties: if the finish is inside water
or OB, suggest "+1 penalty (water)" with a one-tap confirm. Shape/contact move to an optional collapsed row (the coach and stats
still use them when present).

Algorithms: point-in-polygon (ray casting on projected local metres), priority water > ob > bunker > green > tee > fairway > rough
> "rough (default)". A point within 3 m of a polygon edge gets the label `fringe/edge` with lower confidence.

### 3.4 Offline (P0)

- **Service worker** at `/golf/sw.js` (build on PR 7): precache the shell, plus **runtime routes** for course bundles
  (stale-while-revalidate), imagery tiles (cache-first, `tiles-v1`, only for downloaded courses), and weather (network-first, with the last
  forecast as fallback).
- **IndexedDB** (via a tiny wrapper, no dependency) stores: `courses`, `holeGeometry`, `elevation`, `rounds`, `shots`,
  `outbox`, `meta`. The migration from localStorage `golf.caddie.v1` is owned by the Platform/Data plan. This plan only needs the stores above.
- **Quota:** WebKit (Safari 17+) gives an origin up to 60% of the disk in the browser app, with the same quotas for Home Screen web
  apps. Origins are best-effort and evicted LRU unless `persist()` is granted, which WebKit grants "based on heuristics" such as
  Home Screen install [S18]. So: call `navigator.storage.persist()` after install or at the first download, show storage used, keep
  courses re-downloadable, and **never keep unsynced shots only in the cache**: they live in IDB and the outbox and sync at the first chance.
- **Download flow:** course page, then "Download for offline", then a size estimate. It fetches the bundle, elevation samples, the hourly forecast
  for the next 12 h, and imagery tiles if licensed (3.1). The UI shows progress and a "Ready offline" badge, and it re-validates at most weekly.
- **Sync later:** every write appends an op to `outbox` (`{entity, id, op: upsert|delete, updatedAt, payload}`). It is flushed on
  `online`, app foreground and round end. iOS has no Background Sync, so flushing on foreground is required. Conflict policy (owned
  by Platform): per-entity last-writer-wins on `updatedAt` with tombstones. Shots and geometry edits are append-mostly, so conflicts are rare.
- Offline weather: use the forecast hour nearest to now and label it "forecast, not live".

### 3.5 Plays-like (P1)

**Physics first, rules of thumb as test bounds.** For a target at distance `d` with heights `h_from` and `h_to`:
`playsLike = d x carry_flat(L) / carry(L, env{rho, wind along/cross, z0 = h_from - h_to})`, where `L` is the typical launch of the
club that `expected()` says carries about `d` (`physics.typicalLaunch`). `simulate` already takes `z0` and wind relative to the
target line (`physics.js:27`). Bounds for tests: about 1 yd per 3 ft of height difference (that is, about 1 m per m), +1% per mph
headwind and +0.5% per mph tailwind benefit (**verified** as published rules [S19]). The physics should fall within about ±40% of
those deltas for mid irons.

**Elevation data:**

| Source | Resolution / accuracy | Terms | Use |
|---|---|---|---|
| USGS 3DEP (US) | 1 m lidar where available. Seamless 1/3" DEM about 0.82 m RMSE; dynamic service 0.53 m RMSE [S20] | Public domain | **US primary.** Query in batch at download time (EPQS [S21] is one point per call, so batch via the 3DEP image service; **verify** the endpoint and CORS). |
| Mapbox Terrain-DEM v1 / MapTiler terrain-RGB | Data up to z14, 0.1 m steps, mixed sources and datums [S22] | Paid key; caching per provider ToS | **Rest of world.** About 10-20 tiles per course, decoded in OffscreenCanvas. |
| Open-Meteo Elevation API | Copernicus GLO-90, **90 m** cells, 100 points per call; **commercial use needs a paid key** [S23] | Paid for commercial | Too coarse for tee-to-green deltas on most holes. Fallback only, labelled "low confidence". |
| Open-Elevation | SRTM-class 30-90 m (**unverified**), public instance unreliable | Self-host | Not recommended. |

At download time, sample each hole corridor on a 10 m grid (about 250 points per hole) and store it as HoleGeometry
`type: "elevation"` (MultiPoint, `z` per point, `properties.dataset`, `properties.rmse`). `elevationAt(p)` does bilinear
interpolation. Confidence: `high` for lidar (RMSE under 1 m), `medium` for 10-30 m DEMs, `low` for 90 m. The UI states the height difference
("+4 m uphill, est.") and lets the user nudge it ±1 m.

**Wind:** Open-Meteo 10 m wind and gust (already fetched, `course.js:99`). Show the wind arrow relative to hole-up. Allow a manual
override (a dial plus 0/5/10/15/20 mph chips), because trees and terrain make model wind unreliable at ground level. **Open-Meteo's
free tier is non-commercial** [S23]: budget for a key or proxy. Round coordinates to 2 decimals (about 1 km) before sending (privacy, AUDIT §7).

### 3.6 Battery saver (P1)

- **Web (now):** GPS runs only while Play is visible, and it is never started from other tabs. In saver mode, use `enableHighAccuracy: false`
  between shots, switching to high accuracy for 5 s when Hit is pressed or the map is opened. Redraws are throttled to 1 Hz with
  no work when the position hasn't changed. No wake lock on Play. The camera stops when leaving Track (PR 7 `leaveTrack`). A dark map
  style option helps OLED screens. **Honest limit:** browsers give no duty-cycled or background location, so the main web saving is "screen off between shots".
- **Capacitor (later):** a background-geolocation plugin ([S24] community, [S25] commercial Transistorsoft) with
  `activityType: fitness`, distance filter 5-10 m, and `pausesLocationUpdatesAutomatically`. Background updates on recent iOS can
  still stop after minutes in some configurations [S26], so test on device.

## 4. Platform path

| Capability | PWA (Safari / Home Screen) | Capacitor wrapper | Native (Swift) |
|---|---|---|---|
| Map, distances, geometry edit, shot entry | Yes | Yes | Yes |
| Offline course + imagery | Yes (IDB/Cache, eviction risk, persist heuristics [S18]) | Yes (filesystem, no eviction) | Yes |
| GPS with screen locked / in pocket | **No**. Location stops when the page is hidden. Reports of iOS 26 standalone PWAs getting "location denied" [S27] | Yes (plugin) [S24][S25] | Yes |
| Haptics | No (`navigator.vibrate` unsupported on iOS, AUDIT §9) | Yes | Yes |
| Apple Watch | **Impossible** | Experimental `CapacitorWatch`: needs a native watchOS target; UI limited to Text/Button; "experimental, support not provided" [S28] | Yes (SwiftUI + WatchConnectivity) |
| App Store | n/a | Guideline 4.2 risk for wrappers that are "a repackaged website" [S29] | None |

**Recommendation:**
1. **P0 ships as a PWA.** The <5 s flow is foreground-by-design (the golfer takes the phone out for each shot), so the lack of
   background GPS costs only auto-detection, which is out of scope.
2. **Capacitor shell in P1**, triggered by battery saver and background GPS, haptics, reliable storage, push, and App Store presence. 4.2 risk
   is manageable because the app has substantive native-grade features: camera tracer, offline course GPS, location, haptics. Avoid any
   web-site chrome in the wrapper and add native tab bar/haptics/Sign in with Apple where the Social plan uses third-party login.
3. **Defer the Watch to after Capacitor** and build it as a **native SwiftUI watchOS app** (the Watch app must ship inside an iOS app
   anyway). Scope: course bundle sent with `transferFile`, the Watch's own GPS for F/C/B, a Digital Crown club picker and Hit/Putt buttons,
   shots sent back with `transferUserInfo` (queued, survives disconnects). Don't build on the experimental Capacitor Watch plugin.

## 5. Data model changes (shared vocabulary)

New = field this plan adds. Need = field this plan depends on that another plan owns.

- **Course** (new persisted entity): `id` (UUIDv7, Need: Platform id scheme), `osmRef` (`w123`/`r456`), `name`, `center`,
  `bbox`, `country`, `bundleVersion`, `osmTimestamp`, `licence: "ODbL"`, `holeCount`, `mappedHoles`, `download {state, bytes, at, imagery: bool}`.
- **Hole**: `courseId`, `no`, `par`, `parSource: osm|guess|user`, `hcp`, `lineId` (HoleGeometry ref), `lengthM`.
- **HoleGeometry** (features with type + GeoJSON + source + editedBy): `id`, `courseId`, `holeNo|null` (course-wide for OB/water),
  `type: green|fairway|tee|bunker|water|lateral_water|ob|rough|trees|pin|hole_line|elevation`, `geometry` (GeoJSON, WGS84),
  `source: osm|user|derived`, `osmId`, `baseOsmVersion`, `editedBy` (User id|null), `supersedes` (HoleGeometry id|null),
  `confidence`, `properties` (e.g. `z`, `dataset`, `rmse` for elevation), + sync metadata.
- **Tee**: `id`, `courseId`, `name/colour`, `yardsByHole {no: m}`, `rating`, `slope`, `source: user|import`. OSM rarely has these.
  The Stats plan owns handicap use.
- **Round** (adds): `courseId`, `courseBundleVersion`, `teeId`, `pinPositions {holeNo: {lat,lng,at}}`, `offline: bool`. Remove the
  `feats` copy (`core.js:103`) and read geometry by `courseId`.
- **HoleScore** (adds): `fairway: hit|left|right|short|na`, `gir: bool`, `putts`, `penalties [{type: ob|water|unplayable|other, shotId}]`,
  `derived: {fairway, gir}` with `source: auto|user`.
- **Shot** (shared fields `id, roundId, holeNo, seq, club, lie, start/end latlng, result tags, penalty, createdAt, updatedAt, deleted`;
  maps from today's `hole`, `ts`, `start`, `actual.lat/lng`). New: `startAcc`, `endAcc` (m), `startSrc/endSrc: gps|tap|drag|inferred|watch`,
  `lie: tee|fairway|rough|bunker|green|fringe|recovery|water|ob`, `lieSource: auto|user`, `resultTags: [fairway, rough_l, rough_r, green,
  bunker, water, ob, short, long, holed]`, `penalty {strokes, type}`, `isPutt`, `distToHoleBefore`, `distToHoleAfter`,
  `playsLike {d, dz, windAlong, windCross, factor, confidence}`, `entryMs` (dev metric). Keep the existing `predicted/actual/launch/env/calib`.
- **Club/Bag:** Need `club.id` stable. No changes here (Bag plan).
- **Sync metadata** (Need, Platform): `createdAt`, `updatedAt`, `deleted`, `rev`, `deviceId`, `ownerId`. Plus the `outbox` store above.
- **User:** Need `id` (for `editedBy`), `units`, `geometryLicenceAcceptedAt` (new), `trustedEditor` (new, server-set).

## 6. Service interfaces exposed to other areas

ES modules, pure where possible (no DOM), so they run in `node --test`.

```js
// course-svc.js
searchCourses(text) / coursesNear(pos, radiusM) -> Course[]        // from course-index.json
getCourse(id) -> Course; getHole(courseId, no) -> Hole
downloadCourse(id, { imagery }) -> AsyncIterable<{ step, done, total }>; isOffline(id); removeDownload(id)
getFeatures(courseId, holeNo, types?) -> HoleGeometry[]           // merged: user > community > osm
getHazards(hole, { from, aim }) -> [{ id, type, reachM, carryM, side: 'L'|'R'|'C' }]
editFeature(fid, geojson) / addFeature(f) / deleteFeature(fid) -> HoleGeometry   // enqueues outbox op
// geo.js (extend)
distanceTo(from, point); greenDistances(pos, hole, pin?) -> { front, center, back, accM }
lieAt(point, courseId, holeNo?) -> { lie, featureId, confidence }
pointInPolygon(pt, ring); segmentPolygonHits(a, b, ring) -> distances[]
// position.js
subscribe(cb); snapshot({ avgMs }) -> { lat, lng, acc, n }; setMode('precise'|'saver'|'off')
// playslike.js
elevationAt(point) -> { z, rmse, dataset }; playsLike(from, to, { clubId, env }) -> { d, dz, factor, confidence }
// shots (core.js)
recordShot({ clubId?, lie?, isPutt? }) -> Shot; inferResult(shot, nextStart|holeOut) -> { lie, result[], penaltySuggestion? }
```

Consumers: **Stats** (lie + `distToHoleBefore` for strokes gained, fairway/GIR), **Coach** (`getHazards` + dispersion for aim
strategy), **Social** (round map snapshot = Produced Work, course name/id), **Track** (calls `recordShot` with `source: 'tracer'`).

## 7. UX notes: under-5-second shot entry

- **Default path (1 tap, about 1.5 s):** open the app (it resumes on the hole), tap **Hit**. Club = caddie pick, lie = `lieAt(start)`,
  start = averaged fix. Haptic/sound cue (Capacitor) or a visual flash (web). A 5 s **Undo** toast replaces confirm dialogs.
- **Different club (2 taps, about 3 s):** a horizontal club strip with the recommended club highlighted and the last 3 used first. Tap the club, then Hit.
  Or Hit first and then tap a club within 5 s (it edits the last shot).
- **Lie override:** a lie chip next to Hit shows the inferred lie ("Fairway ▾"). One tap opens 5 big options. Only needed when the geometry is wrong.
- **On the green:** Hit becomes **Putt** with a big counter. Holing out = "In the hole" (also writes the HoleScore).
- **Penalty:** when a finish is inferred inside water/OB, show a banner "Water? +1" with one tap. A manual "Penalty" chip sits in the overflow.
- **No forced data:** shape, contact and finish marking remain optional, and the ball-finish prompt (`ui-play.js:195`) collapses to a
  small chip so it never blocks the next Hit.
- **Big targets:** at least 56 px, bottom-third thumb zone, works with gloves (no long-press for primary actions), high-contrast in sun.
- **Measure:** `entryMs` from panel-visible to save. Target p50 under 2 s, p90 under 5 s, checked in a local dev panel.

## 8. Risks and technically unreliable items

| Risk | Reality (honest label) | Mitigation |
|---|---|---|
| **Imagery licence for commercial + offline** | Current key-less Esri use is not licensed for a revenue app [S2]. Google forbids offline [S8]. MapTiler bans bulk prefetch without written OK [S5]. | Esri key now; written prefetch permission; geometry-only offline fallback. |
| **OSM coverage gaps** | Many courses have a boundary only, or greens without hole lines. Par/hcp are often missing. **Expect patchy coverage outside the US/UK/AU (unverified; measure it).** | `mappedHoles` badge; 2-tap tee/green setup; community corrections; pipeline coverage report. |
| **Public Overpass/Nominatim** | Policy disallows app backends; Overpass overloaded in 2026 [S13][S14] | Own extraction pipeline + course index (3.2). |
| GPS accuracy | About ±5 m open sky at best [S17], 10-20 m under trees. F/C/B can be off by 5+ yd. | Averaging, accuracy gating, ± display, "I'm here" tap override (exists). |
| Elevation accuracy | Lidar under 1 m (US) [S20]; elsewhere 10-90 m DEMs, where small rises vanish [S22][S23] | Confidence label, user nudge, never show plays-like more precisely than ±2 yd. |
| Wind | Model wind at 10 m ≠ wind at the ball. Tree shelter. | Manual override; show the source. |
| iOS PWA | No background GPS. Standalone geolocation regressions reported [S27]. Eviction without persist [S18]. | Foreground design; Capacitor in P1; sync promptly. |
| ODbL share-alike | Corrections must be shared under ODbL [S16] | Contributor terms; public correction dump; optional OSM upload. |
| Open-Meteo commercial | Free API is non-commercial [S23] | Paid key or a self-hosted instance. |
| App Store 4.2 | Wrappers can be rejected [S29] | Native features; ship real offline + location value. |

## 9. Test plan (`node --test`, no network)

- **Fixtures:** record Overpass/osmium output for 3 real courses (fully mapped; greens only; boundary only) plus synthetic edge
  cases (multipolygon green, hole without ref, OB line, `natural=water` overlap) in `golf-tests/fixtures/courses/`.
- **course-parse.test.mjs:** feature counts per type, hole assembly, `golf=pin` beats centroid, fallbacks labelled `derived`, hcp/par kept.
- **geo-golf.test.mjs:** `pointInPolygon`, `segmentPolygonHits`, `greenDistances` exact F/B on known geometry (±0.5 m),
  `getHazards` reach/carry, `lieAt` priority order and edge confidence.
- **position.test.mjs:** synthetic noisy tracks (seeded): averaging lowers the error, >30 m fixes rejected, the walking reset. Mock
  `navigator.geolocation` with a fake emitter and inject the clock.
- **playslike.test.mjs:** flat with no wind gives factor 1. +10 m (about 33 ft) uphill at 150 yd lands within the rule-of-thumb band
  (+11 yd ±5). 10 mph headwind and tailwind are asymmetric (head > tail). DEM bilinear interpolation.
- **tiles.test.mjs:** bbox/corridor to tile list (counts, no duplicates, z bounds) for the size estimate.
- **offline-store.test.mjs:** run the storage adapter against an in-memory implementation of the same interface (no
  `fake-indexeddb` dependency unless Platform adopts it). Outbox ordering, idempotent replay, tombstones, geometry overlay resolution.
- **quick-entry.test.mjs:** pure reducer for Hit/Putt/Undo/club-change: 1-tap default produces a complete Shot; `inferResult`
  sets fairway/GIR/penalty suggestion from fixtures.
- **Mocks:** `globalThis.fetch` stub serving fixtures; `Date.now`; geolocation; storage adapter. Browser-only bits (SW, Leaflet)
  are covered by PR 7's optional Playwright smoke: airplane-mode round on a downloaded fixture course.
- **Manual field test (each milestone):** 9 holes on 2 courses with known yardage markers. Log F/C/B against a laser rangefinder
  at 10 spots and report the error distribution.

## 10. Milestones and rough effort (one engineer, dev-days)

**Prerequisite (Platform plan):** IndexedDB storage layer, UUIDs, sync metadata, localStorage migration. C-milestones can start
with an adapter stub.

P0
- **C1 Course pipeline + parser (4-6 d):** osmium extraction script, bundles + index, expanded `parseCourse` (OB, rough, pin,
  relations, fallbacks), client reads bundles, Overpass behind a dev flag, coverage report.
- **C2 Map + distances (3-4 d):** licensed imagery key and attribution, exact F/C/B, hazard reach/carry, ± accuracy UI,
  position service; 1-day MapLibre/rotation spike and decision.
- **C3 Quick shot entry (4-5 d):** Hit/Putt panel, club strip, `lieAt`, `inferResult`, penalty suggestion, Undo, HoleScore
  fairway/GIR, `entryMs` metric.
- **C4 Geometry editor + overlay (4-6 d):** edit mode, HoleGeometry overlay resolution, contributor licence consent, outbox ops.
- **C5 Offline (5-7 d):** SW routes, IDB stores, download flow with size estimate, `persist()`, forecast fallback,
  imagery cache per licence outcome, airplane-mode test.
  **P0 total: about 20-28 d.**

P1
- **C6 Plays-like (3-4 d):** elevation sampling at download (3DEP / terrain-RGB), `elevationAt`, `playsLike` with physics, wind override.
- **C7 Battery saver, web (1-2 d).**
- **C8 Capacitor shell spike (4-5 d):** background geolocation, haptics, filesystem tiles, TestFlight build. Review 4.2 readiness.
- **C9 Watch (native SwiftUI, 15-25 d, deferred):** after C8 ships. Needs a Mac/Xcode and a real Watch for testing [S28].

## 11. Owner decisions

1. Imagery: which provider to pay (Esri key recommended for P0), and whether to pursue written offline-prefetch permission or accept geometry-only offline.
2. Who hosts and runs the weekly course pipeline (static storage + cron), and whether to publish the ODbL dump publicly.
3. ODbL contributor terms for user edits, and whether to offer "send to OSM".
4. A Capacitor shell in P1 (yes recommended), and the Watch deferred to a native follow-up (recommended).
5. Paid Open-Meteo key (or self-hosting), and an elevation provider for non-US courses (Mapbox vs MapTiler).

## Sources

- [S1] Esri ToU summary: https://www.esri.com/content/dam/arcgisonline/docs/tou_summary.pdf
- [S2] Esri Product-Specific Terms E300 (2024-12): https://www.esri.com/content/dam/esrisites/en-us/media/legal/product-specific-terms-of-use-2024-12/e300-english-2024-12.pdf
- [S3] ArcGIS Location Platform pricing: https://location.arcgis.com/pricing/
- [S4] Esri Leaflet legal guidelines: https://developers.arcgis.com/esri-leaflet/terms-of-use/
- [S5] MapTiler Cloud terms: https://www.maptiler.com/cloud/terms/
- [S6] MapTiler self-hosted satellite: https://maptiler.com/server/self-host-satellite-maps
- [S7] Mapbox iOS offline concepts: https://docs.mapbox.com/ios/maps/guides/offline/concepts/
- [S8] Google Map Tiles API policies: https://developers.google.com/maps/documentation/tile/policies
- [S9] MapKit JS quota (Apple forums): https://developer.apple.com/forums/thread/818109
- [S10] OSM wiki Golf: https://wiki.openstreetmap.org/wiki/Golf
- [S11] OSM wiki Key:golf: https://wiki.openstreetmap.org/wiki/Key:golf
- [S12] MapLibre newsletter Aug 2026: https://maplibre.org/news/2026-09-02-maplibre-newsletter-august-2026/
- [S13] Overpass commons / usage policy: https://dev.overpass-api.de/overpass-doc/en/preface/commons.html
- [S14] OSM forum, Overpass performance (2026): https://community.openstreetmap.org/t/overpass-api-performance-issues/140598?page=10
- [S15] Nominatim usage policy: https://operations.osmfoundation.org/policies/nominatim/
- [S16] OSMF Horizontal Map Layers guideline: https://osmfoundation.org/wiki/Community_Guidelines/Horizontal_Map_Layers_-_Guideline
- [S17] GPS.gov accuracy: https://archive.gps.gov/systems/gps/performance/accuracy/
- [S18] WebKit storage policy: https://webkit.org/?p=14403
- [S19] Golf Monthly wind formula: https://www.golfmonthly.com/tips/golf-swing/how-to-calculate-distance-in-the-wind-108215
- [S20] USGS 3DEP vertical accuracy: https://www.usgs.gov/faqs/what-vertical-accuracy-seamless-3dep-dems
- [S21] USGS EPQS: https://epqs.nationalmap.gov/v1/docs
- [S22] Mapbox Terrain-DEM v1: https://docs.mapbox.com/data/tilesets/reference/mapbox-terrain-dem-v1/
- [S23] Open-Meteo Elevation API: https://open-meteo.com/en/docs/elevation-api
- [S24] capacitor-community/background-geolocation: https://www.github.com/capacitor-community/background-geolocation
- [S25] Transistorsoft capacitor-background-geolocation: https://www.Github.com/transistorsoft/capacitor-background-geolocation
- [S26] Apple forums, background location stops on iOS 27: https://developer.apple.com/forums/thread/844579
- [S27] Apple forums, iOS 26 PWA geolocation: https://developer.apple.com/forums/thread/804381
- [S28] Capacitor Watch plugin: https://capacitorjs.com/docs/apis/watch
- [S29] WebView wrappers and App Store 4.2: https://www.mobiloud.com/blog/app-store-review-guidelines-webview-wrapper
