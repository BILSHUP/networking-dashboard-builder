# Caddie Cam — Phase 0 Audit

Audited checkout: `claude/caddie-cam-roadmap` at `2f4a2ea` ("Merge pull request #5", PRs 1-5 merged).

> **Update:** PR 6 (moving-camera tracking) merged into `claude/magical-gauss-hr0lh0` at `8a75b8e` during the audit, and this branch now sits on it. PR 6 notes below that say "not in the audited tree" are superseded: it is in. PRs 7 and 8 were still open and conflicting when this was written.
Date: 2026-12-07. Scope: `public/golf/**`, `golf-tests/**`, plus host couplings (`next.config.mjs`,
`public/sw.js`, `app/register-sw.tsx`). Read-only audit: no code changed.

Open PRs checked as remote branches. All three are based on `0454bba` (PR 2), so they do not contain PRs 3-5:

| PR | Branch | Merge into audited HEAD |
|----|--------|-------------------------|
| 6 | `origin/claude/golf-camera-motion` | **Merged upstream after this checkout** (`origin/claude/magical-gauss-hr0lh0` moved `2f4a2ea -> 8a75b8e`, "Merge pull request #6"). Not in the audited tree. Branch alone conflicts with HEAD in `detect.js`, `ui-track.js`, `synth.mjs`, `bench-detect.mjs`, `clips/README.md`. |
| 7 | `origin/claude/caddie-cam-upgrades` | Conflicts (`git merge-tree`) in `app.js`, `capture.js`, `detect.js`, `store.js`, `ui-bag.js`, `ui-play.js`, `ui-track.js`, `styles.css`. |
| 8 | `origin/claude/golf-flight-fitting` | Conflicts in `.gitignore`, `ui-track.js` (`fit.js`, `physics.js` auto-merge). |

Line references are `file:line` in `public/golf/js/` unless a path is given.

---

## 1. Summary

- **What exists:** a single-user, offline-first-in-spirit (but not actually offline) static PWA with five tabs: Play (satellite GPS map + OSM hole data + shot log + scoring), Track (camera shot tracer), Bag (per-club distances), Coach (club recommendation + rule-based swing tips), Setup. ~3,200 lines of hand-written ES modules, one vendored library (Leaflet 1.9.4), no build step, no backend.
- **The real asset is the shot tracer:** live trigger-on-impact capture, a ball detector hardened against shake, blur, noise, exposure and dropped frames (695 lines, 26 synthetic-footage tests), a pinhole-camera + ball-flight-physics launch fit, and a self-calibration loop where the golfer's marked landings correct the camera model per club.
- **Smart-caddie basics work:** club recommendation from the golfer's own shot history with Bayesian shrinkage toward a physics model, wind and air density from Open-Meteo applied to every estimate (`learn.js:96-114`, `learn.js:182-194`).
- **Stats are thin:** scorecard = strokes, putts, penalties only. No fairways, GIR, up-and-downs, strokes gained, handicap or trends.
- **Social is entirely absent:** no accounts, server, sync, IDs beyond a local `uid()`, or sharing beyond exporting one shot's replay video. All data is one `localStorage` key on the host site's origin.
- **Not offline today:** no service worker for `/golf` in HEAD (the root `sw.js` explicitly bypasses it). Map tiles, Overpass, Nominatim and Open-Meteo all need network. PR 7 adds an app-shell service worker, but not course or tile caching.
- **Health:** 48/48 tests pass in ~67 s, dominated by 26 synthetic-video detector cases at ~5-7.5 s each. No lint, typecheck, CI config or real-footage test in CI. Three open PRs all conflict with HEAD.
- **iOS gap:** the iOS-centric feature list (Watch, background GPS, Vision pose, Dynamic Type) is mostly unreachable or degraded from a web app. A Capacitor wrapper covers background GPS, file-system offline storage and haptics. A Watch companion needs a native app.

## 2. Stack and runtime

| Area | Finding |
|------|---------|
| Language | Plain ES2022 modules (`js/package.json` = `{"type":"module"}`), HTML, one CSS file (75 lines). No TypeScript, JSX or bundler. |
| Vendored libs | `vendor/leaflet/` **Leaflet 1.9.4** (`leaflet.js` header), **BSD-2-Clause** (`vendor/leaflet/LICENSE`), plus its CSS and marker images. Loaded as a classic script (`index.html:35`) and used through `window.L` (`ui-play.js:10`). Nothing else is vendored. No npm runtime deps. |
| Remote services (key-less) | Esri World Imagery tiles (`ui-play.js:57`); Overpass API, two mirrors (`course.js:5-17`); Nominatim search (`course.js:31`); Open-Meteo weather (`course.js:99`). All are free public endpoints with usage policies (see section 7). |
| Serving | Static files in `public/golf/` of an unrelated Next.js app ("networking-dashboard-builder"). `next.config.mjs:6-8` redirects `/golf` to `/golf/index.html` (non-permanent). No server code or API route is used by golf. |
| PWA | `manifest.webmanifest`: `start_url ./index.html`, `scope ./`, standalone, portrait, **SVG icon only** (iOS needs PNG apple-touch-icon; PR 7 adds 192/512/apple-touch PNGs). `apple-mobile-web-app-capable` meta set (`index.html:7`). |
| Service worker | **None for /golf in HEAD.** The host registers root `/sw.js` (`app/register-sw.tsx:11`, scope `/`), which controls `/golf/*` pages but returns early for them (`public/sw.js:35`). PR 7 adds `public/golf/sw.js` (scope `/golf/`, cache `caddie-v2`, 2.5 s network race then cache, update banner). |
| Device APIs | `navigator.geolocation.watchPosition` high-accuracy (`core.js:67-74`); `getUserMedia` rear camera up to 120 fps (`capture.js:54-59`); `requestVideoFrameCallback` (`capture.js:78`); Screen Wake Lock (`ui-track.js:68`); `MediaRecorder` + `canvas.captureStream` for replay export (`ui-track.js:493-504`); Web Share with files (`calib.js:133`, `ui-track.js:490`). |
| Storage | `localStorage` only (no IndexedDB, Cache API, OPFS). One key, debounced 150 ms writes (`store.js:37-42`). |

**localStorage keys**

| Key | Writer | Contents |
|-----|--------|----------|
| `golf.caddie.v1` | `store.js:2`, `save()` `store.js:37`, `saveNow()` `store.js:51` | The whole app state `S`: `{ v, settings, clubs[], shots[], rounds[], activeRoundId, lastClubId }` (shapes in section 4). Includes base64 JPEG thumbnails for up to 40 calibrated shots (`calib.js:11`, `calib.js:124-127`). On quota error it drops the 20 oldest thumbnails and retries, then fires `caddie:savefail` (`store.js:44-51`, toast `app.js:40`). |
| (other keys on the same origin) | `public/networking-builder.html:173`, `networking-dashboard-demo.html:139` | The host's unrelated apps share the same origin and the same ~5 MB quota. |

Not persisted: live GPS fix, weather (`core.js:66`), Track tab state `T` (`ui-track.js:12`), course search results. Course geometry is **not cached separately**. It is copied into the round object (`core.js:101-103`).

## 3. Architecture

### Module map

| File (lines) | Responsibility | Key exports | Imports |
|---|---|---|---|
| `app.js` (42) | Shell: tab switching, conditions chip and sheet, boot | none (side effects) | core, physics, ui-play, ui-track, ui-bag |
| `store.js` (52) | Default state, load/merge, debounced save, quota fallback, ids | `DEFAULT_CLUBS`, `SKILL`, `defaults`, `load`, `save`, `saveNow`, `uid` | none |
| `core.js` (177) | Global state singleton `S`, event bus, DOM helpers, unit formatting, GPS + weather, round and shot operations | `S`, `on/emit/changed`, `$`, `esc`, `toast`, `sheet`, `fd/fdn/fspeed…`, `live`, `startGps`, `curPos`, `envFor`, `startRound`, `endRound`, `holeScore`, `roundTotals`, `addShot`, `setActual`, `pendingShot`, `priorFor` | store, physics, learn, geo, course, calib |
| `geo.js` (33) | Spherical geodesy | `dist`, `bearing`, `dest`, `offset`, `decompose`, `centroid` | none |
| `course.js` (103) | Overpass course search and parse, Nominatim search, green F/C/B, Open-Meteo weather | `coursesNear`, `searchCourses`, `parseCourse`, `loadCourse`, `greenDistances`, `weather` | geo |
| `physics.js` (112) | Point-mass ball flight: drag, Magnus lift, wind, air density, empirical rollout; club launch priors | `simulate`, `typicalLaunch`, `airDensity`, `smashFactor`, `AERO`, unit constants | none |
| `learn.js` (211) | Learning loop: shot results, player strength, per-club stats, expected distance, camera corrections, prediction, club recommendation, accuracy | `result`, `strength`, `clubStats`, `expected`, `corrections`, `predict`, `recommend`, `accuracy`, `SHAPES`, `CONTACTS` | physics, store |
| `tips.js` (180) | Shape and contact classification; rule-based fault tips (ball-flight laws); insight cards | `classifyShape`, `classifyContact`, `insights`, `TIPS`, `SHAPE_NAMES`, `CONTACT_NAMES` | physics, learn, store |
| `capture.js` (142) | Live ring-buffer capture with impact trigger; frame extraction from a file by seeking; luma/chroma packing | `LiveCapture`, `framesFromVideo`, `toYC`, `paintFrame`, `procSize` | detect |
| `detect.js` (695) | Ball detection and tracking on grey frames: dedupe, shake estimation, impact, candidates, noise maps, track linking, gap filling | `detectShot`, `estimateShift`, `findImpact`, `candidates`, `linkTrack`, `measureBall`, `ballPatchScore`, `dedupe` | none (pure) |
| `fit.js` (160) | Pinhole camera from setup; Nelder-Mead fit of launch conditions to tracked pixels; projected flight | `makeCamera`, `fitLaunch`, `nelderMead`, `projectFlight`, `focalPx` | physics |
| `landing.js` (99) | Landing prediction from an early 3-D track using radar-calibrated aero. **Not imported by the app.** Used only by `golf-tests/landing*.mjs`. | `predictLanding`, `RADAR_AERO`, `radarSpinPrior` | physics, fit |
| `calib.js` (157) | Golfer-marked landings: tap-to-direction, label records, labelled-shot export (JSON/CSV), thumbnail pruning, share/download | `landingFromTap`, `makeLabel`, `isConfirmed`, `labelledShots`, `exportJSON`, `exportCSV`, `downloadLabelled`, `describeCor` | physics |
| `ui-play.js` (349) | Play tab: course lobby/search, Leaflet map, hole drawing, tap-to-measure, shot log sheet, shot edit, caddie sheet, scoring, scorecard | `renderPlay`, `logSheet`, `shotSheet`, `scorecard`, `chipset`, `wireChips` | core, learn, tips, course, calib |
| `ui-track.js` (541) | Track tab state machine (idle, mark, armed, rec, busy, review, scrub), analysis, results card, landing marking, tracer replay, clip export. Exposes `window.__caddie` test hook (`:541`). | `renderTrack` | core, capture, detect, fit, physics, tips, ui-play, learn, calib |
| `ui-bag.js` (150) | Bag tab (club bars, scatter, club editor), Coach tab (which club, tips, learning status), Setup tab (settings, calibration, backup/import/erase) | `renderBag`, `renderInsights`, `renderSettings` | core, learn, tips, ui-play, calib |

Pending modules: PR 7 adds `detect-worker.js` (detection in a module Worker with fallback), `replay.js` (tracer replay/export helpers), `session.js` + `ui-session.js` (range-session summaries, new state field `S.range.start`), `cues.js` (haptic/audio cues), `public/golf/sw.js`. PR 8 changes `fit.js` (pseudo-Huber loss, spin fit, camera refinement, prior blending) and `physics.js` (AERO recalibrated on 330 radar shots). PR 6 rewrites much of `detect.js` (moving-camera motion field).

### Data flow

1. **Boot:** `store.load()` runs as `S` at `core.js:9`. `app.js:42` shows Play. GPS starts if a round is active (`app.js:41`).
2. **Mutation:** UI handlers mutate `S` directly, then call `changed()` (`core.js:17`), which debounces a full JSON save and emits `change`. `app.js:18` re-renders the visible tab (except Track) **by replacing its innerHTML**.
3. **Round:** lobby, then `courseApi.coursesNear/searchCourses`, then `loadCourse` (Overpass `way["golf"]` in bbox), then `parseCourse`, then `startRound` (`core.js:100`). The hole list and polygon features are copied into the round.
4. **Shot (manual):** `logSheet`, then `addShot` (`core.js:149`). Start = `curPos()`, aim = bearing to pin, `predict()` from club history + tags. The previous shot's finish is back-filled from GPS when the golfer has walked more than 8 m (`core.js:154`).
5. **Shot (camera):** `LiveCapture` arms on the tapped ball and fires on patch change (`capture.js:100-107`), or `framesFromVideo`. Then `detectShot` gives pixel obs, `fitLaunch` gives launch, `simulate` + `predict` apply corrections, and `addShot({source:'camera'})` saves with `calib` replay record and optional label (`ui-track.js:233-244`).
6. **Learning:** every stat is recomputed from `S.shots` on demand (`learn.js:1-2`). Nothing is cached or materialised.

### Screens (index.html:21-32)

| Tab | Section | Content |
|-----|---------|---------|
| Play | `#view-play` | Lobby (find near me, search, play without map, past rounds) or round view: hole bar with F/C/B, satellite map, caddie chip, shot chips, Track / Log shot / Score / More |
| Track | `#view-track` | Club chips, DTL/face-on toggle, video stage + overlay canvas, controls, results card with landing calibration |
| Bag | `#view-bag` | Per-club range bar, expected distance, consistency score; club sheet with scatter + editor |
| Coach | `#view-insights` | "Which club?" for a typed or pin distance, fault tips, ball-flight mix, learning status |
| Setup | `#view-settings` | Units, hand, skill prior, GPS, camera geometry, calibration/export, backup/import/erase |

## 4. Data models

All persisted under `golf.caddie.v1`. Distances in metres, angles in degrees, `ts` = `Date.now()` ms.

**Root** (`store.js:13-25`): `{ v: 1, settings, clubs, shots, rounds, activeRoundId, lastClubId }`. `v` is never read and there is no migration code. `load()` shallow-merges defaults (`store.js:27-34`).

**settings** (`store.js:16-21`, + `lastHow` written at `ui-track.js:223`): `units 'yd'|'m'`, `hand 'R'|'L'`, `skill beginner|average|good|elite`, `view 'dtl'|'faceon'`, `camDist`, `camHeight`, `eqFocal`, `focalPx` (unused), `teeHeight` (unused), `procLong`, `fileFps`, `slowmo`, `useGps`, `tracer` (colour), `tracerStats`, `useCorrections`, `corrSince` (ms), `lastHow`.

**club** (`store.js:4-7`, add `ui-bag.js:23`): `{ id, name, type: driver|wood|hybrid|iron|wedge, loft, enabled }`. No putter in the defaults. No shaft, brand, or carry/total targets. Deleting a club also deletes its shots (`ui-bag.js:61`).

**round** (`core.js:103`):
```
{ id, ts, course: { id, name, center:{lat,lng} } | null, mapped: bool,
  holes: [hole], hole: <index>, scores: { [holeNo]: { putts?, pen?, strokes? } },
  feats: { green:[[pt]], tee, fairway, bunker, water } | null   // only on the active round, deleted on end (core.js:105,110)
  manualPos: { lat, lng, sticky } | null, done: bool }
```
**hole** (`core.js:101-102`, from `course.js:62-67`): `{ n, par, tee:{lat,lng}|null, pin:{lat,lng}|null, green:[{lat,lng}]|null, line:[{lat,lng}], length }`. `parKnown` and `hcp` are parsed but dropped when copied into the round. Pin drags edit the round's copy only (`ui-play.js:83`, `:127`).

**course** (transient, `course.js:20-27`, `:30-38`): `{ id: 'w123'|'r456'|'n…', name, center, bbox:[s,w,n,e], dist?|sub? }`. Never persisted apart from `{id,name,center}` inside the round.

**shot** (`core.js:160-167`, camera additions `ui-track.js:237-240`):
```
{ id, ts, clubId, roundId|null, hole|null, source: 'camera'|'manual',
  launch: { ballSpeed, vla, hla, spin, spinAxis } | null, measured: { speed, vla, hla, axis } bools | null,
  fit: { rms, n, view } | null, shape, contact, swing: 'full'|'partial', lie: null (never set by UI),
  start:{lat,lng}|null, aim: bearing|null, env: { rho, windSpeed, windFrom } | null,
  predicted: { total, lateral, carry, sdAlong, sdLat, lat?, lng? }, raw: { total, lateral, carry } | null,
  actual: null | { total, lateral, carry?, lat?, lng?, src: gps|drag|tap|confirm|typed|calib, at,
                   how?: eye|rangefinder|monitor, distKnown?, dirKnown?, totalFrom?, tapAngle?, excluded? },
  calib?: { v, view, hand, W, H, f, cam:{dist,height,eqFocal}, ball, target, land, obs:[[frame,t,u,v,manual]],
            impact, frameGap, z0, prior, src, fps, slowmo, thumb: dataURL|null } }   // calib.js / ui-track.js:309-320
```
Putts are **not** shots. They are a per-hole counter (`ui-play.js:306`).

**Labelled export** (`calib.js:79-102`): `{ format:'caddie-cam-labelled', version:1, exported, units, player:{hand,skill}, rounds:[{id,date,course}], shots:[…] }`. CSV columns at `calib.js:104-106`.

**Pending (PR 7):** `settings.theme`, `settings.cues`, `settings.autoRearm`, `S.range = { start }`.

**Missing for the vision ("Strava for golf + AI coach")**
- **Identity:** no user/profile object, no account id, device id, display name, avatar, handicap index, home course, or privacy settings.
- **Social graph:** no friends/follows, groups, activity/feed items, likes, comments, games, or bets.
- **Sync primitives:** ids are `Date.now().toString(36)+random(5)` (`store.js:52`), not UUIDs. No `createdAt/updatedAt/deletedAt`, no tombstones (deletes are `splice`/`filter`, `core.js:174`, `ui-play.js:334`), no version vectors, no owner field, and a single monolithic document. Timestamps are client clock only.
- **Course as a first-class entity:** no persisted course record, tee sets (yardage/rating/slope), hole handicap index (parsed then dropped), corrected geometry, or OB/rough/tree polygons. No elevation per point.
- **Scoring detail:** no fairway hit/miss direction, GIR, up-and-down/sand save, putt distances, penalty type, or tee box. `lie` exists but is always null.
- **Media:** no video storage. Only a 320 px first-frame JPEG thumb. No pose keypoints.

## 5. Feature status

Legend: **done** = works end to end in HEAD; **partial** = some of it works; **missing** = no code. "pending PR n" notes say what an unmerged PR would add. The bundled P0 social item is split into its four parts.

| Tier | Feature | Status | Evidence | Notes |
|---|---|---|---|---|
| P0 | Satellite map of each hole; distances to front/middle/back and to tapped points | done | `ui-play.js:53-60` Esri imagery; `course.js:79-95` F/C/B; `ui-play.js:171-176` hole bar; `ui-play.js:114-133` tap-to-measure (you to point, point to pin) | Front/back only when OSM has a green polygon within 45 m of the hole end (`course.js:62-64`), otherwise centre only. Online only. Pin can be dragged. |
| P0 | Hole geometry (greens, fairways, water, bunkers, OB) from OSM golf tags, with user correction + save | partial | `course.js:43-70` parses `golf=hole/green/tee/fairway/bunker/water_hazard/lateral_water_hazard`; `ui-play.js:66-75` draws them | **No OB, rough, trees, out_of_bounds or `natural=water`.** Holes without a `golf=hole` way get no tee/pin. Correction = pin position and par only, saved in the round copy, not to a reusable course. Polygons cannot be edited. |
| P0 | GPS shot tracking: club, lie, result, under 5 s entry | partial | `ui-play.js:231-244` log sheet (club pre-picked by caddie, shape, contact, swing); `core.js:149-173` addShot with GPS start; `core.js:154` auto back-fill of finish | **Lie never captured** (field exists, `core.js:163`, no UI). The default flow (tap Log, tap Save) is about 2 taps. Result = shape + contact, not fairway/green/rough outcome. No putt-level tracking. |
| P0 | Offline mode (download course data, sync later) | missing | `public/sw.js:35` bypasses `/golf`; no golf SW in HEAD | App does not load offline. PR 7 adds an app-shell SW (`golf/sw.js`) only: tiles, Overpass and weather still need network, and there is no pre-download or sync. |
| P1 | Plays-like distance (elevation, wind) | partial | `course.js:98-103` Open-Meteo; `core.js:89-93` envFor; `learn.js:105-109` playsFactor; `ui-play.js:296` | Wind (relative to aim), temperature, pressure and humidity (air density) are applied. **No elevation difference** between player and target (only site elevation from Open-Meteo, display only `app.js:36`). No slope data. |
| P1 | Apple Watch companion | missing | none | Not possible from a web app. Needs a native iOS + watchOS app (section 9). |
| P1 | Battery-saver tracking | missing | `core.js:69-73` continuous `watchPosition`, `enableHighAccuracy:true`, `maximumAge 2000` | No duty cycling. Camera stops only on page hide (`ui-track.js:34`), not on tab change (PR 7 adds `leaveTrack`). |
| P0 | Club recommendation from own historical carry/total per club | done | `learn.js:96-114` expected (own mean shrunk toward model, k=3); `learn.js:182-194` recommend (scores sqrt(miss²+sd²)); `ui-play.js:183-189`, `:293-298`; `ui-bag.js:77-80` | Uses **total**, not carry (carry is derived). Partial swings are excluded from stats. Works with zero data (model prior from skill). |
| P1 | Dispersion-ellipse strategy vs water/OB, lowest expected score | missing | Ellipse drawn only for the pending shot (`ui-play.js:93-96`); `ui-bag.js:34` scatter | Per-club lateral and distance SD exist (`learn.js:67-93`), but there is no hazard intersection, aim-point optimisation or expected-score model. |
| P1 | Tee shot strategy (driver vs 3W vs hybrid) | missing | none | Would build on the same dispersion data plus fairway/hazard polygons. |
| P0 | Scorecard + fairways, GIR, putts, up-and-downs, penalties | partial | `ui-play.js:300-321` score sheet (putts, penalties, strokes); `core.js:112-121`; `ui-play.js:323-335` scorecard | **No fairways, GIR, or up-and-downs/sand saves.** Strokes default to tracked shots + putts + penalties. Front/back-nine split, handicap strokes and course rating are absent. |
| P0 | Per-club stats: avg carry, consistency, miss direction | partial | `learn.js:67-93` clubStats; `ui-bag.js:9-24`, `:38-62` (spread, consistency /100, min-max, avg miss, miss L/R %, scatter) | Averages are **total**, not carry. Carry is only known for camera shots or calibrated labels. Mishits (top/fat/shank) are excluded. |
| P1 | Strokes gained by category vs handicap baseline | missing | none | Needs per-shot lie + distance-to-hole and baseline tables. Lie is not captured, and putts have no distances. |
| P1 | Estimated handicap | missing | none | No course rating/slope data and no differential calculation. |
| P1 | Auto practice plans | missing | none | Tips contain drills (`tips.js:36-123`), but nothing schedules or builds a plan. |
| P1 | Trend charts | missing | `ui-bag.js:90` shows only first-half vs second-half estimate error as text | No time-series charts of score, putts or club distance. |
| P0 | Ball-flight tips for slice/hook/push/pull/chunk/top/thin with cause + 1-2 drills | done | `tips.js:36-123` TIPS (slice, hook, push, pull, top, fat, thin, shank, sky, toe, heel) with `what` (cause) and `fixes` (incl. drills); `tips.js:128-175` insights; `ui-bag.js:81-82` | Rule-based on the "new ball-flight laws", not an LLM. Fires at 2 or more occurrences and 25% or more of a club group's last 40 shots. Shape/contact are user-tagged or classified from the camera fit (`tips.js:8-34`). Copy is mostly 3-4 fixes, and push has no explicit "Drill:". |
| P1 | Pattern detection | partial | `tips.js:128-175`: per-group fault frequency, per-club directional bias, distance spread, gapping overlaps; `ui-bag.js:74-83` ball-flight mix | No time/context patterns (e.g. "misses right under pressure on back nine"), no on-course vs range split (PR 7 adds range-session summaries). Gapping evidence is always in yards (`tips.js:171`) even in metric mode: a small bug. |
| P2 | Video pose analysis | missing | none | No pose model. Web path: MediaPipe Pose / TF.js MoveNet in a Worker (section 9). |
| P2 | Stacked swing overlays | missing | none | Frames are kept in memory only (luma + quarter-res chroma, `capture.js:8-20`) and discarded. No video persisted. |
| P2 | Launch monitor CSV import | missing | Only per-shot manual entry of monitor numbers (`ui-track.js:209-213`, `calib.js:10`) and labelled-shot CSV **export** (`calib.js:113-121`) | No importer. The export schema is a usable starting point. |
| P0 | Accounts | missing | none | No auth, backend or user model. |
| P0 | Save rounds | partial | `core.js:100-110`; `ui-play.js:24`, `:323-335`; backup export/import `ui-bag.js:144-148` | Saved on device only. Lost if the origin's storage is cleared. No cloud copy. |
| P0 | Friends | missing | none | |
| P0 | Activity feed | missing | none | |
| P1 | Share recap card | partial | `ui-track.js:486-505` saveClip shares a single shot's tracer replay (MP4/WebM via MediaRecorder, PNG fallback) through Web Share | No round recap card (score, stats, map). PR 7 makes the share gesture-safe on iOS (prepare first, then a synchronous `navigator.share`). |
| P1 | Games: skins, Nassau, match play, live group scoring | missing | none | Single player only. |
| P1 | Privacy controls | missing | none | Nothing to control yet (all local), but there are no location-precision or third-party-call settings. |
| P2 | Friends' swing videos with tracer; live round following | missing | none | Needs a backend, media storage and realtime. |

**Counts (29 rows): done 3 · partial 8 · missing 18 · pending-PR-only 0.** Open PRs improve existing items (offline shell, a11y, tracker accuracy, flight fit, range sessions) but do not change any row's status on their own. With PR 7, "Offline mode" would become partial (shell only).

## 6. Shot tracer / ball detection subsystem

**Pipeline (HEAD)**
1. **Capture.** Live: rear camera at the highest fps the track allows (`capture.js:54-59`), frames grabbed by `requestVideoFrameCallback`, downscaled to `procLong` (640/960/1280) and stored as luma + quarter-res chroma (`capture.js:8-20`). A pre-impact ring buffer of 0.5 s and 1.6 s post-trigger. The trigger compares the ball patch to a reference frame against an adaptive noise floor and needs 2 consecutive hits (`capture.js:100-107`). File: seek-based extraction with configurable fps and slow-mo factor, max 420 frames (`capture.js:120-141`).
2. **Detect** (`detect.js:613-695`). Measure the ball radius at the tap. Drop duplicate frames (VFR clips). Probe for shake, then per-frame global sub-pixel shift via tiled coarse-to-fine voting (`detect.js:51-106`). Brightness gain matching. Frame-noise estimate with optional [1 2 1] denoise. Impact search on the ball patch (`:175`). Per-frame candidate blobs with hysteresis and fragment merging against a per-pixel noise map (`:276`, `:380`). Beam-search track linking with view-specific direction constraints (`:517`), trying up to 4 impact offsets. Second-look gap filling (`:422`). Output: shake-free pixel obs + quality flags.
3. **Fit** (`fit.js`). Pinhole camera from distance, height, 35 mm-equivalent focal length and the tapped ball/target (`fit.js:19-58`). Nelder-Mead over launch conditions so the projected simulated flight matches obs, with club-history priors on what the view cannot see (`fit.js:93-153`). Measured-vs-estimated flags per quantity.
4. **Physics** (`physics.js:30-92`). Drag + Magnus with spin decay, wind and air density, empirical rollout. Tuned to TrackMan tour averages (test: within 6%).
5. **Calibrate/learn.** Golfer marks carry/total/offline and optionally taps the landing direction on the video (`calib.js:19-59`). `corrections()` learns distance/carry ratios and direction bias globally and per club with weighted medians and shrinkage, weighting eyeballed marks at half (`learn.js:121-152`). Labelled shots export with full replay records for offline re-scoring (`golf-tests/score-labelled.mjs`).
6. **UI.** Replay tracer with colour choice and stats overlay, manual tap correction of obs in review, "show detections" debug, share as video.

**Strengths:** pure, DOM-free detector and fit (unit-testable in Node). Robust to the common phone-footage failures (26 synthetic scenarios incl. JPEG q40, low light, birds, clouds, dropped frames, dark ball). Honest measured/estimated labelling. A closed learning loop from real outcomes.

**Pending improvements**
- PR 6 (merged upstream, not in this tree): per-tile motion field (pan, roll, zoom, dolly parallax) with Lucas-Kanade refinement and keyframe re-anchoring. Handheld sample ~1.9 s to ~1.05 s. Adds `detect-motion.test.mjs`.
- PR 7: detection moved to a module Worker with timeout/crash fallback (`detect-worker.js`); streak-shaped candidates, launch-ray matched filter, whole-track scoring, `extendTrack`; a capture time-base fix; cancel.
- PR 8: physics AERO recalibrated on 330 Inrange radar shots (held-out carry error 9.0 m to 5.7 m per commit message); pseudo-Huber fit loss; spin fitted on tracks of 0.4 s or more; camera dist/height refinement on short tracks; blending with the club prior unless the track disagrees.

**Known limits**
- The ball usually leaves the frame within ~0.3-1 s. Carry beyond that is **extrapolated physics**, not observed. Spin and spin axis are mostly priors (`ui-track.js:164-165` derives the axis from the user's shape tag when not measured).
- Accuracy depends on the user's typed camera distance, height and lens (`ui-bag.js:129-133`). Errors there bias speed and launch.
- 30 fps live capture is weak (HUD warns under 50 fps, `ui-track.js:77`). iOS Safari typically delivers 30-60 fps to `getUserMedia`, so slow-mo import is the accurate path.
- In HEAD, detection runs **on the main thread** (UI freezes for seconds on long clips) and the camera in HEAD assumes a fixed camera except for global shift (moving-camera support only via PR 6).
- No ML detector. Thresholds are hand-tuned on synthetic data. Real-clip specs (`golf-tests/clips/*.json`) exist but their videos are gitignored, so **CI never sees real footage**.
- `landing.js` (radar-calibrated landing extrapolation) is test/tooling-only and not wired into the app.
- Face-on view cannot see left/right. Down-the-line cannot see speed well (`fit.js` priors). Landing taps resolve direction only (`calib.js:13-18`).

## 7. Tech debt and risks

**Code quality / structure**
- One mutable global `S` imported everywhere and mutated in place by UI handlers (e.g. `ui-play.js:313`, `:334`; `ui-bag.js:59-61`). A hand-rolled event bus (`core.js:14-17`). A second large mutable singleton `T` in `ui-track.js:12`. Hard to add sync, undo or multi-user.
- UI is template strings + `innerHTML` (25 sites) with full re-render on every `change` (`app.js:18`). This wipes focus and half-typed inputs (PR 7 adds a "typing" guard). It relies on remembering `esc()` everywhere. XSS today is limited to OSM/Nominatim names, which are escaped.
- Very dense one-line code style (multi-statement lines of 300+ chars, e.g. `ui-track.js:32`, `ui-bag.js:147`), which makes review and diffs hard. No JSDoc types on most UI code. No lint or formatter.
- Dead/unused: `settings.focalPx`, `settings.teeHeight`, `hole.parKnown/hcp` dropped on copy, `landing.js` unused in app, `physics.js:10` references a non-existent `golf-tests/physics.test.mjs`.
- `window.__caddie` test hook ships to production (`ui-track.js:541`).
- No schema version migration (`v:1` unused). Backup import trusts any JSON with `shots`/`clubs` arrays (`ui-bag.js:147`).

**Performance**
- Stats are recomputed from the full shot log on every render. `expected()` calls `strength()` and `clubStats()` per club, and `recommend()` and the Bag render loop over all clubs, so cost is roughly O(clubs × shots) and grows with history. Fine at hundreds of shots. Revisit at thousands.
- Whole-state `JSON.stringify` on every change (debounced 150 ms) includes base64 thumbnails.
- Main-thread detection in HEAD (PR 7 fixes).

**Battery:** continuous high-accuracy GPS for the whole round (`core.js:69-73`). Camera keeps running when switching tabs (only stopped on `visibilitychange`, `ui-track.js:34`). Wake lock while the camera is on.

**Offline / network:** no SW in HEAD. Every course load hits Overpass (2 mirrors, `course.js:5-17`). No course cache despite the comment at `course.js:2`. Weather failure is silent (`core.js:85`). Map is blank without tiles.

**Error handling:** mostly toasts + `console.warn`. A save failure surfaces a toast (`app.js:40`). `saveNow()` is unguarded and can throw on quota (`store.js:51`, used by import/reset). No telemetry or crash reporting.

**Storage / origin lock-in:** all data is in one `localStorage` key on the **host site's origin**, shared with the networking app's keys and the ~5 MB quota. Moving to its own Vercel domain loses all user data unless they use Export/Import backup (`ui-bag.js:144-148`). Plan a migration path (export link or one-time cross-origin handoff). Safari can evict script-writable storage after 7 days without interaction for non-installed sites.

**Privacy:** precise location is sent to third parties: Open-Meteo (4-decimal lat/lng, `course.js:99`), Overpass (`course.js:21`), Nominatim queries, and Esri tile requests reveal the viewed area. No privacy notice or consent text. Thumbnails of the user's surroundings are stored and exported (`calib.js:79-102`).

**Security / licensing:** no backend, secrets or auth, so the attack surface is small. CSV formula injection is handled (`calib.js:109`). Service terms are a real risk for a product: Nominatim's policy forbids heavy or app-wide use without your own instance and needs an identifying referer; public Overpass is fair-use only; **Esri World Imagery tiles generally need an ArcGIS account/licence for commercial apps**; OSM data is ODbL (attribution shown, share-alike applies to derived course databases).

**Accessibility:** `user-scalable=no` blocks pinch zoom (`index.html:5`; removed in PR 7). Fixed px font sizes (`styles.css:8-9`), no `rem`, no response to OS text size. Emoji tab icons without `aria-hidden` (fixed in PR 7). Clickable `div` rows are not keyboard-focusable (PR 7 adds `pressable()`). Sheets have no focus trap or Escape in HEAD (PR 7 adds them). Map interactions are pointer-only. Colour-only cues (under/over, confirmed/estimated dots). Only 7 `aria-`/`role` attributes in all JS.

**Test gaps:** no UI/DOM tests in HEAD (PR 7 adds `ui.test.mjs`, `imports.test.mjs`, `sw.test.mjs`, optional Playwright smoke). Nothing covers `ui-play`, scoring, `roundTotals`, `store` quota fallback or import, `course.js` network paths, or `capture.js`. No real-footage regression in CI.

**Coupling to the host repo:** `next.config.mjs:6-8` (redirect), root `public/sw.js:35` (bypass), `app/register-sw.tsx` (root SW scope covers `/golf`), `package.json` scripts `test:golf`, `golf:*`, `.gitignore` golf entries, `README.md:84-108`. `golf-tests/` sits at the repo root and imports `../public/golf/js/*`. The golf app has no `package.json` of its own (only `js/package.json` for module type). Extraction is easy: copy `public/golf/` + `golf-tests/` and add a `package.json` with the test scripts.

**Branch hygiene:** three open PRs, all branched from PR 2 and all conflicting with HEAD. PR 7 also predates PRs 3-5 (calibration/correction settings), so its `store.js`/`ui-bag.js`/`ui-track.js` conflicts touch the calibration feature and need careful resolution.

## 8. Build / test status

- **Build:** none. Static files are served as-is. (`npm run build` builds the unrelated Next.js site and runs `scripts/generate-icons.mjs` for the host's icons.)
- **Command:** `npm run test:golf`, which runs `node --test golf-tests/*.test.mjs`. Node v22.23.5.
- **Result (re-run during audit):** 48 tests, 48 pass, 0 fail/skip. Duration **66.9-68.7 s** wall (two runs), about 2m22s CPU.
  - `core.test.mjs` 8, `calib.test.mjs` 7, `learn.test.mjs` 5, `landing.test.mjs` 4: all fast (under 1.4 s each; slowest is "detector + fit, face-on at 120 fps" at 0.85 s and the DTL detector at 1.34 s).
  - `detect-real.test.mjs` 12 + `detect-hard.test.mjs` 12 synthetic-footage cases (generated by `golf-tests/synth.mjs`): **4.6-7.5 s each**, about 95% of the runtime. Slowest: "hard footage: jpeg q40 (dtl)" 7.5 s.
- **Flakiness:** none observed across two runs. The synthetic generators are seeded, so results are deterministic.
- **Not in the test run:** `golf:bench` (`bench-detect.mjs`), `golf:clips` (needs local videos, gitignored), `landing-score.mjs` (needs gitignored `golf-tests/data/` radar data).
- **Lint / typecheck / format:** absent for golf. `tsconfig.json` covers the Next app only. No ESLint/Prettier config. No CI workflow for golf tests found in the repo.
- **Pending:** PR 6 adds `detect-motion.test.mjs` + `bench-motion.mjs`. PR 7 adds `detect-units`, `imports`, `sw`, `ui` tests + optional Playwright smoke. PR 8 adds core tests + `bench-flight.mjs`, `radar.mjs`.

## 9. iOS feature mapping (owner's list vs web/PWA reality)

| iOS item | Web/PWA equivalent | Current state | Gap | Native / Capacitor need |
|---|---|---|---|---|
| MapKit satellite | Leaflet (in use) or MapLibre GL + raster satellite tiles (Esri, Mapbox, MapTiler, Maxar) | Leaflet 1.9.4 + Esri World Imagery | Tile licence for commercial use; no offline tiles; no vector styling or 3-D | Not needed. Offline tiles are much easier with Capacitor filesystem or native MapKit snapshots. |
| Core Location (foreground) | Web Geolocation `watchPosition` | Used, high accuracy | Accuracy varies (often 5-15 m); permission UX is per-site | No |
| Background GPS / auto shot detection while phone in pocket | **Not available on the web.** Geolocation stops when the page is hidden or the screen locks. Wake Lock only keeps the screen on. | Not attempted | Cannot track walking to the ball or auto-detect shots with the screen off | **Yes:** Capacitor + background-geolocation plugin, or native |
| Apple Watch companion | None. Web apps cannot run on watchOS or talk to it. | None | Full gap | **Native iOS app + watchOS target** (WatchConnectivity). Capacitor can host the iPhone side, but the Watch app must be Swift. |
| Apple Vision (body pose, trajectory detection) | MediaPipe Pose Landmarker / TF.js MoveNet (WASM/WebGL/WebGPU) in a Worker; the custom detector covers ball tracking | Custom ball detector; no pose | Pose model missing; WebGPU support on iOS Safari is recent/partial; heavy models drain battery | Optional. Native Vision (`VNDetectHumanBodyPose`, `VNDetectTrajectories`) is faster and better on device. Capacitor plugin possible. |
| High-fps camera (240 fps slow-mo) | `getUserMedia` frameRate constraint (iOS Safari usually caps at 30-60) + import of recorded slow-mo files | Both implemented | Live high-fps not reliably available on iOS web | Native AVFoundation unlocks 120/240 fps live capture. Capacitor custom plugin. |
| HIG look and feel | CSS: safe-area insets (used, `styles.css:4`), bottom tab bar (present), sheets (present), system font stack (present) | Close to HIG patterns | No large titles, no native haptics, emoji icons instead of SF Symbols, custom controls | Not required. Capacitor gives native haptics and status bar. |
| Dynamic Type | `rem`/`em` units + `font: -apple-system-body` on iOS Safari to follow the OS text size; allow zoom | Fixed px sizes; zoom disabled in HEAD | Text does not scale with OS settings | No. CSS change only. |
| VoiceOver | Semantic HTML, ARIA roles/labels, focus management, live regions | Minimal (7 aria attrs; toast is `aria-live`) | Rows, map, chips and charts are not announced well. PR 7 improves sheets and rows. | No. Map accessibility needs text alternatives (distance readouts already exist). |
| Haptics | `navigator.vibrate` (**not supported on iOS Safari**) | None in HEAD (PR 7 `cues.js` uses vibrate + WebAudio) | No haptics on iPhone from web | Capacitor Haptics plugin |
| Offline | Service worker + Cache API for shell; IndexedDB/OPFS for course data and tiles; Background Sync (**not on iOS**) | None in HEAD; PR 7 shell only | Course pre-download, tile packs, sync queue | Not required for basic offline. Capacitor eases large tile storage and background sync. |
| Persistent storage | IndexedDB + `navigator.storage.persist()`; installed PWAs are exempt from Safari's 7-day eviction | localStorage only | Eviction risk; 5 MB cap | Capacitor Preferences/SQLite remove eviction risk |
| Sign in with Apple / accounts | Sign in with Apple JS, passkeys (WebAuthn), OAuth via a backend (Supabase, Clerk, Auth.js) | None | Full gap (backend needed) | No, but App Store rules require Sign in with Apple if other social logins are offered in a native app |
| Push notifications | Web Push (iOS 16.4+ only for **installed** PWAs) | None | Full gap | Capacitor Push for reliable delivery |
| Share sheet | Web Share API Level 2 (files) | Used (replay video, CSV/JSON) | Must be called inside a user gesture on iOS (PR 7 fixes) | No |
| HealthKit / Motion (swing tempo, steps) | DeviceMotion (permission prompt on iOS); no HealthKit | None | No HealthKit | Native/Capacitor plugin |

**Recommendation for discussion:** stay web-first for the tracker, stats, coach and social (the bulk of the value). Plan a Capacitor shell when background GPS, Watch, reliable haptics/push or 240 fps live capture become priorities. A Watch companion is a native project regardless.

## 10. Open questions for the owner

1. **Platform:** is a Capacitor wrapper acceptable for v1 (background GPS, haptics, push), or must v1 be pure PWA? Is Apple Watch a launch requirement or a later native project?
2. **Merge order:** PR 6 is already merged upstream (`8a75b8e`). Should PRs 7 and 8 be rebased onto it and merged before extraction to the new repo, or extracted from `claude/caddie-cam-roadmap` as-is? (All three branches conflict with this checkout.)
3. **Backend choice** for accounts, sync and feed (Supabase/Postgres+PostGIS, Firebase, custom on Vercel)? This decides the data model and ID scheme (UUIDv7, `updatedAt`, soft deletes).
4. **Data migration:** existing users' data lives in `localStorage` on the current host origin. Is a manual export/import acceptable when moving to the new domain, or do you want an automatic handoff?
5. **Map and course data licensing:** OK to pay for satellite tiles (Mapbox/MapTiler/Esri licence)? Do you want to self-host Nominatim/Overpass or build our own course DB from OSM (ODbL share-alike obligations)? Is buying a commercial course database (tees, ratings/slope, hazard polygons) on the table for handicap and strokes gained?
6. **"AI coach":** keep the rule-based tips and add an LLM layer (which provider, server-side keys, cost per user), or stay deterministic? Is on-device-only processing a requirement for video/pose?
7. **Stats definitions:** which strokes-gained baseline (scratch, or by handicap band; licensed data vs published tables)? Is a "WHS-style estimate, not official" disclaimer acceptable for handicap?
8. **Shot entry scope:** must lie and putt distances be captured on every shot (needed for strokes gained), or only optionally? What is the acceptable tap budget per shot?
9. **Privacy defaults:** should rounds and shots be private by default? Can course location be shared on the feed? Should precise GPS be sent to third-party weather/course APIs, or proxied?
10. **Media:** should swing videos be stored in the cloud (cost, retention), and at what resolution/fps? This decides stacked overlays and friends' videos.
11. **Units/market:** primary market (US yards vs metric), and iOS only at launch or Android too?
12. **Quality bar:** do you have real labelled swing clips (or launch-monitor sessions) we can commit or store privately so CI covers real footage, not just synthetic?
