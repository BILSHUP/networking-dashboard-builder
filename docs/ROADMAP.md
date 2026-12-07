# Caddie Cam: Phase 1 Roadmap (reconciled)

Date: 2026-12-07. Inputs: `docs/AUDIT.md` and the five plans in `docs/plans/` (course-and-play, smart-caddie,
stats-and-improvement, ai-swing-coach, social). This file decides overlaps between the plans. When a plan and this
file disagree, this file wins. Effort is in engineer-days for one engineer. Plan sizes S/M/L are read as about 2-3 / 4-8 /
10-15 days, and Stats milestones had no sizes, so their numbers here are the reconciler's estimates.

## 1. Summary

Caddie Cam becomes "Strava for golf with an AI coach built in" by building on what already works (the shot tracer, the
club recommendation, the satellite map) and adding the missing base layers first: a real local database with sync, course
data we are allowed to use, and honest per-shot inputs (lie, target, carry). Phase 2 starts with a short **foundation**
(land the open PRs, move the repo, fix planning bugs, IndexedDB + v2 schema + outbox). Then the **P0** features ship in
dependency order: tips, course data, map, 1-tap shot entry, scorecard stats, carry-aware club stats and caddie,
geometry editing, offline, accounts/sync, friends/feed. **P1** adds the shared expected-strokes model (strokes gained and caddie
strategy both use it), handicap estimate, patterns, trends, practice plans, plays-like, recap card, games and a Capacitor
shell. **P2** (launch-monitor import, pose, overlays, friends' videos) and the Apple Watch come after.

- Platform: PWA now, Capacitor shell in P1, native watchOS deferred.
- One schema (Social section 6 extended here), one local store + sync layer, one expected-strokes module, one worker helper.
- Every number shown carries a basis label (measured / estimated / from your tag / typical for your level).
- Rough effort: foundation 9-14 d, P0 55-77 d, P1 52-72 d (+5 d optional LLM), P2 30-38 d, Watch 15-25 d (deferred).

## 2. Platform decisions

| Decision | Recommended | Deferred / not doing |
|---|---|---|
| App shell | Static no-build PWA (ES modules, vendored libs) in its own repo `BILSHUP/caddie-cam` on its own Vercel project/domain | Bundler, TypeScript, framework rewrite |
| Wrapper | **Capacitor in P1** (milestone P1-12) for background GPS, haptics, file-system storage, push, App Store presence | Native Swift app |
| Watch | **Deferred**: native SwiftUI watchOS app after Capacitor ships (15-25 d) | Experimental Capacitor Watch plugin |
| Map | Keep Leaflet for P0; a 1-day MapLibre spike in P0-2 decides hole-up rotation | MapKit JS |
| Backend | Supabase (Postgres + Auth + RLS + Realtime + Storage); Vercel `/api/*` functions for secrets | Firebase, PocketBase |
| Compute | Pure DOM-free modules, heavy work in a module Worker (shared helper, section 3) | Server-side compute |
| AI coach | Rule engine decides everything; optional LLM only rephrases (opt-in, proxy) | LLM-decided coaching |

**What iOS-native items become on the web (honest):**

| iOS item | On web / PWA | Status after roadmap |
|---|---|---|
| MapKit satellite | Leaflet + licensed Esri imagery (or MapLibre) | Equivalent, but offline imagery depends on licence |
| Core Location background | Not possible; GPS stops when screen locks | Foreground-only until Capacitor (P1-12) |
| Apple Watch | Not possible from a web app | Deferred native project |
| Vision body pose | MediaPipe Pose (WASM) in a Worker on recorded clips | P2, 2-D estimates only, club not tracked |
| Haptics | `navigator.vibrate` unsupported on iOS | Visual/audio cue on web; real haptics via Capacitor |
| Dynamic Type | `rem` units + `-apple-system-body` font, zoom allowed | CSS work folded into P0 UI milestones |
| HIG look | Safe areas, tab bar, sheets, system font already present | Close; no SF Symbols or large titles on web |
| 240 fps live capture | iOS Safari gives 30-60 fps | Import slow-mo files; native capture only via a Capacitor plugin later |

## 3. Shared foundations

### 3.1 Canonical schema

Base: `social.md` section 6 (Postgres snake_case, client camelCase via `schema.js`, UUIDv7 ids from the client, sync columns
`createdAt, updatedAt, clientUpdatedAt (HLC), deleted, rev, ownerId`). Merged additions below. Units: metres, degrees, WGS84.
Owners: **Plat** = Platform, **C&P** = Course & Play, **Cad** = Smart Caddie, **Sta** = Stats, **Coa** = Coach, **Soc** = Social.

| Entity | Field(s) | Owner | Used by | Notes |
|---|---|---|---|---|
| all syncable | `id` (UUIDv7), `ownerId`, `createdAt`, `updatedAt`, `clientUpdatedAt`, `deleted`, `rev`, `legacyId` | Plat | all | Soft delete only; tombstones purged after 90 d |
| Course | `id` (`osm:w123`), `name`, `center`, `bbox`, `country`, `source`, `osmVersion`, **`bundleVersion`**, `osmTimestamp`, `licence:'ODbL'`, `holesCount`, `mappedHoles`, `download{state,bytes,at,imagery}` (local only) | C&P | Soc, Sta, Cad | Written by the course pipeline only |
| Hole | `courseId`, `number`, `par`, `parSource`, **`strokeIndex`** (from OSM `hcp`), tee/pin points, green, line, `lengthM`, **`completeness{hasOB,hasPenalty,hasGreen}`** | C&P | Sta, Cad, Soc games | `hcp` is no longer dropped |
| Tee | `name`, `colour`, `gender`, **`rating`**, **`slope`**, `par`, `holeLengthsM[]`, `strokeIndex[]?` (per-tee override), `ratingSource: user|licensed|null` | Sta (data entry), C&P (record) | Sta handicap, Soc games | v1: user-entered from the scorecard |
| HoleGeometry | `courseId`, `holeNo|null`, `type: green|fairway|tee|bunker|water|lateral_water|ob|rough|trees|pin|hole_line|elevation|par|si`, `geometry` (GeoJSON), `value`, `source: osm|user|derived`, `osmId`, `baseOsmVersion`, `editedBy`, `supersedes`, `confidence`, `properties`, `shareWithCommunity` | C&P | Cad raster, Sta auto-lie | **User corrections are published under ODbL** (contributor consent at first edit). Daily pins are not geometry |
| Round | Soc fields + `courseBundleVersion`, `teeId`, `pinPositions{holeNo:{lat,lng,at}}`, `holesPlanned`, `startHole`, `scoringMode: quick|shots`, `firmness: soft|normal|firm`, `competition` (hides caddie), `offline` | Soc (row), C&P/Cad/Sta (fields) | all | `feats` copy removed; geometry read by `courseId` |
| HoleScore | `holeNo`, `par`, `strokes`, `putts`, **`penalties[{strokes,type,shotId}]`**, **`fairway: hit|left|right|short|long|na|null`**, **`gir`**, **`upAndDown`**, **`sandSave`**, **`firstPuttBucket`** (`<3|3-6|6-10|10-20|20-40|40+`), `firstPuttFt?`, **`status: completed|pickedUp|notPlayed`**, `src{field: auto|user}` | Sta | Soc feed/recap, Cad calib | Unknown is `null`, never `false`. Postgres stores `penalties` jsonb + `penalty_strokes` int |
| Shot (core) | `roundId|null`, `holeNo`, `seq`, `clubId`, `swing`, **`source: gps|tracer|manual|launch_monitor`** (legacy `camera` -> `tracer`) | Plat | all | `isPutt` for tracked putts |
| Shot (position) | `start`, `end`, **`startAcc`, `endAcc`** (GPS accuracy, m), `startSrc/endSrc: gps|tap|drag|inferred|watch` | C&P | Cad de-noise, Sta | |
| Shot (lie/result) | **`lie: tee|fairway|rough|bunker|fringe|green|recovery`**, `lieSource: auto|user`, `endLie`, **`resultTags[]`** (`fairway|rough_l|rough_r|green|fringe|bunker|water|ob|short|long|holed`), `penalty{strokes,type}` | C&P | Sta SG, Cad | `expected.js` uses the same lie words (`sand` accepted as alias of `bunker`) |
| Shot (distance) | **`distToHoleBefore`, `distToHoleAfter`**, **`carry`**, **`total`**, `carrySource: monitor|tracer|calib|derived` | Sta (dist), Cad (carry) | Sta, Cad | |
| Shot (aim) | **`target{lat,lng}`**, `targetSource: caddie|pin|user|centreline`, `legacyAim`, `rec{clubId,target,expStrokes,alt[],model,baselineVersion,seed}` | Cad | Sta, Coa | Fixes the pin-line miss bias (`core.js:157`). `aim` bearing becomes derived from `target` |
| Shot (flight) | **`startDir`**, **`curve`** (null, never 0, when not measured), `flight` (2-axis tag, e.g. `pull_slice`), `contact[]` (`fat|thin|top|shank|sky|toe|heel`), `shapeEvidence`, **`clubPath`, `faceAngle`**, `faceToPath`, `attackAngle`, `clubData{quality,device,importId}` | Coa | Cad mishit mixture, Sta | Legacy `shape` kept as derived |
| Shot (tracer) | `launch`, `measured`, `fit`, `env`, `predicted`, `raw`, `actual`, `calib` (blob in IDB / Storage path) | Tracer (Plat) | all | Unchanged |
| Club | `bagId`, `name`, `type`, `loft`, `enabled`, `sort`, `teeClub`, `carryOverride?` | Plat | Cad | Putter added to defaults |
| Profile / settings | Soc fields + `hand`, `units`, `handicapBand`, `caddieRisk`, `coachLLM`, `videoRetention`, `poseModel`, `geometryLicenceAcceptedAt`, `trustedEditor` | Soc | all | Per-field HLC merge |
| SwingVideo | Coa fields (`poseFrames`, `events`, `metrics`) + Soc `storagePath`, `visibility` | Coa (local), Soc (upload, P2) | | On device only until P2 |
| Derived, never synced | `ClubStats`, `RoundStats` (cache keyed by `updatedAt` + **`baselineVersion`**), `CoachInsight` (local, dismissals) | Sta / Coa | | |
| Social | `friendships`, `activities`, `likes`, `comments`, `games`, `game_participants`, `game_scores` | Soc | | As in social.md |

### 3.2 Shared modules (one owner each)

| Module | Owner | Contents | Consumers |
|---|---|---|---|
| `ids.js`, `schema.js`, `db.js`, `repo.js`, `sync.js`, `migrate-v1.js` | Platform | UUIDv7 + HLC; camel/snake mapping and v2 validation; IndexedDB wrapper; `repo` facade keeping `S` as a read model; outbox + push/pull + merge rules; `golf.caddie.v1` -> v2 mapper | everyone |
| `sw.js` | Platform (from PR 7) | App shell; C&P adds course/tile/weather routes in P0-9 | |
| `worker-client.js` + `compute-worker.js` | Platform (generalised from PR 7 `detect-worker.js`) | `run(task, payload, {timeoutMs, fallback, signal})`; worker lazy-imports pure modules by task: `detect`, `caddie.bestTarget`, `pose` (pose runs in its own instance for memory) | Tracer, Caddie, Coach |
| `course-svc.js`, `geo.js`, `position.js`, `playslike.js`, `tools/course-pipeline/` | Course & Play | bundles + index search, download, feature overlay (user > community > OSM), `getHazards`; `pointInPolygon`, `segmentPolygonHits`, `greenDistances`, **`lieAt`** and **`LIE_PRIORITY`** (`ob > water > bunker > green > tee > fairway > trees > rough`); averaged fixes; elevation | Caddie raster uses `LIE_PRIORITY`; Stats auto-lie |
| `expected.js` | **Stats** | `expectedStrokes(lie, distM, {level})`, `expectedPutts(distFt, {level})`, `baselineInfo()` with `version`. Name `sg-baseline.js` is retired | Stats SG, Caddie (imports only, never copies). Version is stamped on `RoundStats` and `Shot.rec` |
| `stats.js`, `sg.js`, `handicap.js`, `practice.js`, `charts.js` | Stats | round stats, **ClubStats with carry/total** (wraps `learn.clubStats`), SG, estimated handicap, plans, SVG charts | Bag, Caddie (ClubStats), Social recap |
| `caddie.js` | Smart Caddie | `recommendClub`, `dispersion` (covariance, mixture, ellipses), `bestTarget`, `teeStrategy`, `buildLieRaster`; seeded PRNG. `learn.recommend()` becomes an adapter | Play, Bag dispersion view |
| `coach/tips.js`, `coach/patterns.js`, `coach/drills.js`, `coach/lm-import.js`, `coach/pose.js`, `coach/phrase.js` | Coach | handed 2-axis tips, patterns, **one drill library** (Stats practice plans import it; schema includes `category`/`sub` for SG leaks), LM CSV, pose, optional LLM | Stats practice |
| `games.js`, `recap.js`, `/api/*`, `supabase/migrations` | Social | games scoring, recap draw list, config/delete/export/weather proxy | |
| `learn.js` (tracer corrections, predict) | Platform until a Track plan exists | Rename `expected()` to `expectedDistance()` to avoid confusion with `expected.js` | |

### 3.3 Dependency graph

```
                   M0a housekeeping  -->  M0b data foundation   (Platform)
                                              |
        +-------------+-------------+---------+---------+-------------+
        v             v             v                   v             v
   Course&Play     Tracer         Stats               Coach         Social
        |             |             |                   |             |
        |             |             v                   |             |
        +-----------> +---------> Smart Caddie <--------+             |
        |             |                                               |
        +-------------+---------> Stats <---------- Coach (drills)    |
        +-------------------------------------------------------------+-> Social (courses, SI, recap)
```

Edges (A -> B means B needs A):
- Platform data layer -> every area. `worker-client` -> Tracer, Caddie (`bestTarget`), Coach (pose).
- Course & Play -> Caddie: typed geometry, `LIE_PRIORITY`, hazards, elevation, `completeness`.
- Course & Play -> Stats: `lieAt`, persisted geometry and pin for auto lie/FIR/GIR and `distToHole*`.
- Course & Play -> Social: course/hole records, stroke index, vector hole sketch for the recap card.
- Stats -> Caddie: `expected.js` and ClubStats (carry/total). Stats -> Social: handicap estimate for net games, round stats for feed/recap.
- Tracer -> Caddie and Stats: measured carry. Tracer -> Coach: `startDir`, `curve`.
- Coach -> Stats: `coach/drills.js` for practice plans.

## 4. Phase 2 sequence

**Gate before Phase 2:** PRs 7 and 8 must be rebased onto the merged PR 6 HEAD and landed (or explicitly closed) before
any milestone edits `app.js, capture.js, detect.js, store.js, ui-bag.js, ui-play.js, ui-track.js, styles.css, fit.js,
physics.js` or `.gitignore`. The repo moves to **`BILSHUP/caddie-cam`** (owner-decided) before or at the start of Phase 2.
The host repo ships the data-migration bridge release (social.md 5.4) as part of M0b.

**Done-criteria for every milestone:** `npm run test:golf` passes (all old tests plus the new ones listed), no secret in git
(gitleaks in CI), the named honesty labels are visible in the UI, and stats/caddie/recommendation logic has deterministic unit tests.

| # | Milestone | Area | Scope | Depends on | Effort | Extra done-criteria / honesty labels |
|---|---|---|---|---|---|---|
| M0a | Housekeeping | Platform | Land PR 7 + 8 rebased on PR 6; repo move with own `package.json`; CI (node --test, gitleaks); `worker-client.js` from PR 7 worker; early bug fixes (section 4.1) | owner OK | 3-5 | Moved repo green in CI; regression tests for each bug fix |
| M0b | Data foundation | Platform | `ids/schema/db/repo/sync(local outbox)/migrate-v1`; v2 schema incl. section 3.1 fields; `storage.persist()`; hardened import; host bridge release (export + postMessage move) | M0a | 6-9 | `migrate-v1.test`, `sync-merge.test` (local), `offline-store.test`; v1 fixture migrates with no loss and `roundTotals` unchanged |
| P0-1 | Coach tips | Coach | `coach/drills.js`, handed 2-axis taxonomy, per-shot `tipsFor`, "did it start left or right?" chip (coach M1) | M0b | 5 | `coach-tips.test`; labels "likely", measured / from your tag; no degree values without LM data |
| P0-2 | Course pipeline + parser | C&P | osmium bundles + index, OB/rough/pin/relations/fallbacks, Overpass/Nominatim dev-only (C1) | M0b | 4-6 | `course-parse.test`; "derived" and "assumed OB" labels; `mappedHoles` badge |
| P0-3 | Map + distances | C&P | Esri key + attribution, exact F/C/B, hazard reach/carry, `position.js`, MapLibre spike (C2) | P0-2 | 3-4 | `geo-golf.test`, `position.test`; ± accuracy shown, greyed over 25 m |
| P0-4 | 1-tap shot entry | C&P + Caddie | Hit/Putt panel, club strip, `lieAt`, `inferResult`, penalty suggestion, Undo; records `target`, `startAcc/endAcc`, `distToHole*` (C3 + caddie M2) | P0-3 | 6-8 | `quick-entry.test`; p50 entry < 2 s, p90 < 5 s; lie edge zone (< 3-5 m) asks instead of guessing |
| P0-5 | Scorecard + round stats | Stats | HoleScore fields, quick chips, `stats.js computeRoundStats`, summary + scorecard columns (stats M1) | M0b (auto values after P0-4) | 4-5 | `stats.test` golden rounds; auto values marked as suggestions |
| P0-6 | Carry-aware club stats + caddie | Stats + Caddie | ClubStats carry/total, short/long, range vs course (stats M2); `caddie.js` core + `recommendClub` with confidence glyphs, competition mode (caddie M1 + M3) | P0-4 | 9-13 | `caddie.test` (ellipse, shrinkage, mixture, carry ρ), `learn.test` still green; "carry ≈ (estimated from roll)", "Your n shots / Early read / Typical for your level" |
| P0-7 | Geometry editor | C&P | Edit mode, overlay resolution, ODbL consent, outbox ops (C4) | P0-3, M0b | 4-6 | Overlay tests; consent screen shown before first save |
| P0-8 | Offline | C&P + Platform | SW routes, IDB course stores, download flow + size estimate, forecast fallback, imagery per licence (C5) | P0-2, P0-7 | 5-7 | Airplane-mode round on fixture course; "forecast, not live" label |
| P0-9 | Accounts + cloud sync | Social | Supabase dev/prod, migrations, RLS + pgTAP, `/api/config`, OTP + Apple + Google, push/pull, delete account, export (soc M1) | M0b | 10-15 | `sync-merge.test` with fake server; pgTAP RLS suite in CI |
| P0-10 | Friends, feed, privacy | Social | Handles, requests/QR/block, activity trigger, feed, likes/comments, visibility UI (soc M2) | P0-9 | 5-8 | Private round never appears in `feed()` (pgTAP) |
| P1-1 | `expected.js` + strokes gained | Stats | Fitted curves + 4 bands, `sg.js`, SG card with coverage (stats M3) | P0-5, P0-4 | 5-7 | `expected.test`, `sg.test`; "approximate, baseline v1", coverage %, n rounds |
| P1-2 | Caddie strategy engine | Caddie | Lie raster + `bestTarget` Monte Carlo in worker, golden cases (caddie M4) | P1-1, P0-7 | 4-6 | Determinism + < 150 ms CI benchmark; "OB not mapped" notice |
| P1-3 | Ellipses + tee strategy | Caddie | Map ellipses, hazard pill, draggable aim, tee card (caddie M5 + M6) | P1-2 | 6-9 | Hazard % only at n ≥ 8 and `hasPenalty`; ties shown as "about equal" |
| P1-4 | Estimated handicap | Stats | Tee rating entry, `handicap.js`, card + disclaimer, net scores (stats M4) | P0-5, owner decision | 4-5 | `handicap.test`; "Estimated handicap", never "Handicap Index" |
| P1-5 | Coach patterns | Coach | `detectPatterns`, windows, dismiss, improvement trend (coach M2) | P0-1 | 5 | `coach-patterns.test`; count + window + evidence shown |
| P1-6 | Trends | Stats | `charts.js` SVG, Trends screen (stats M5) | P1-1, P1-4 | 3-4 | Text summary + data table per chart |
| P1-7 | Practice plans | Stats | `practice.js` using `coach/drills.js`, weekly plan, retest (stats M6) | P1-1, P0-1 | 3-4 | `practice.test`; "no clear leak yet" state |
| P1-8 | Plays-like | C&P | Elevation sampling, `playsLike`, wind override (C6) | P0-8 | 3-4 | `playslike.test`; confidence label, never finer than ±2 yd |
| P1-9 | Recap card | Social | `recap.js` vector sketch + share (soc M3) | P0-5 (P0-10 for feed thumb) | 2-3 | `recap.test`; no coordinates printed |
| P1-10 | Games + live scoring | Social | `games.js`, scorekeeper mode, then Realtime (soc M4) | P0-9, P0-10, P1-4 | 10-15 | `games.test`; "points only"; handicap strokes labelled estimate |
| P1-11 | Battery saver (web) | C&P | Saver GPS mode, 1 Hz redraw, no wake lock (C7) | P0-3 | 1-2 | Label "screen off between shots is the main saving on web" |
| P1-12 | Capacitor shell | Platform + C&P | Background geolocation, haptics, filesystem tiles, TestFlight, 4.2 review (C8) | P0-8, P0-9 | 4-5 | Device test log; Sign in with Apple present |
| P1-13 | Caddie calibration loop | Caddie + Stats | `rec` vs outcome, "caddie followed: avg SG" (caddie M7) | P1-2, P1-1 | 2-3 | Shown only with n rounds badge |
| P1-opt | LLM phrasing | Coach + Platform | Vercel proxy, opt-in, validation fallback (coach M6) | owner decision, P0-9 | 5 | "AI-written summary of the rules above" |
| P2-1 | Launch-monitor CSV | Coach | `coach/lm-import.js`, TrackMan + R10 first (coach M3) | M0b, sample CSVs | 5-8 | "from your R10 (calculated by device)" |
| P2-2 | Pose | Coach | IDB video store, MediaPipe lite in worker, tempo/head/hip (coach M4) | M0a worker, P1-12 helps | 10 | "body landmarks only, club not tracked"; tempo ±1 frame |
| P2-3 | Overlays | Coach | Ghost hand path, side-by-side, consistency (coach M5) | P2-2 | 5 | "estimated from body landmarks" |
| P2-4 | Friends' videos, live following, push | Social | Upload/playback, follow, push (soc M5) | P0-10, P1-10, cost decision | 10-15 | Live location opt-in, auto-off |
| Deferred | Apple Watch | C&P | Native SwiftUI watchOS (C9) | P1-12 | 15-25 | |

**Totals:** foundation 9-14 d; P0 55-77 d (64-91 d with foundation); P1 52-72 d (+5 d optional LLM); P2 30-38 d; Watch 15-25 d.
Add about 15-20% for integration and device testing.

### 4.1 Bugs found in planning (fix early)

| Bug | Fix | When |
|---|---|---|
| `ui-track.js:160` passes `curve = 0` to `classifyShape` | Pass `sim.curve`/`sim.carry` when `m.axis`; store `startDir`/`curve`, else `null` | M0a |
| `shot.lie` never set (`core.js:163`) | M0a: first shot of a hole = `tee`, else `null`; full `lieAt` + chip in P0-4 | M0a / P0-4 |
| OSM `hcp`/`parKnown` parsed then dropped (`course.js:66`, `core.js:101`) | Keep them on the hole copy, then on `Hole.strokeIndex` | M0a |
| Geometry deleted at round end (`core.js:105,110`) | Stop deleting `feats`; move to course store in M0b | M0a |
| Per-club stats use total, not carry (`learn.js:67-93`) | M0a: Bag labels say "total"; real carry in P0-6 | M0a / P0-6 |
| Miss measured vs pin line (`core.js:157`) | M0a: store `target` = pin with `targetSource:'pin'` (caddie "Use" sets `caddie`); legacy shots `legacyAim` | M0a / P0-4 |
| Smaller: gapping always in yards (`tips.js:171`); unguarded `saveNow()` (`store.js:51`); import trusts any JSON (`ui-bag.js:147`); `window.__caddie` ships to prod | Fix in M0a/M0b | M0a / M0b |

## 5. Feature status target

Current status from AUDIT section 5 (done 3, partial 8, missing 18).

| Tier | Feature | Now | Planned |
|---|---|---|---|
| P0 | Satellite map + F/C/B + tap distances | done | P0-3 (licensed tiles, exact F/C/B, hazards) |
| P0 | Hole geometry from OSM + corrections | partial | P0-2 parser, P0-7 editor |
| P0 | GPS shot tracking (club, lie, result, < 5 s) | partial | P0-4 |
| P0 | Offline mode | missing (PR 7 shell only) | M0a shell, P0-8 full |
| P1 | Plays-like (elevation, wind) | partial | P1-8 |
| P1 | Apple Watch | missing | **deferred**: needs a native app; after P1-12 |
| P1 | Battery-saver tracking | missing | P1-11 (web), P1-12 (background GPS) |
| P0 | Club recommendation from own carry/total | done (total only) | P0-6 |
| P1 | Dispersion strategy vs water/OB | missing | P1-2, P1-3 |
| P1 | Tee strategy | missing | P1-3 |
| P0 | Scorecard + FIR, GIR, putts, up-and-downs, penalties | partial | P0-5 (auto after P0-4) |
| P0 | Per-club stats (avg carry, consistency, miss) | partial | P0-6 |
| P1 | Strokes gained by category | missing | P1-1 |
| P1 | Estimated handicap | missing | P1-4 |
| P1 | Auto practice plans | missing | P1-7 |
| P1 | Trend charts | missing | P1-6 |
| P0 | Ball-flight tips + cause + drills | done | P0-1 (handed, 2-axis, drill ids) |
| P1 | Pattern detection | partial | P1-5 |
| P2 | Video pose analysis | missing | P2-2 |
| P2 | Stacked swing overlays | missing | P2-3 |
| P2 | Launch-monitor CSV import | missing | P2-1 |
| P0 | Accounts | missing | P0-9 |
| P0 | Save rounds (cloud) | partial (device only) | M0b local, P0-9 cloud |
| P0 | Friends | missing | P0-10 |
| P0 | Activity feed | missing | P0-10 |
| P1 | Share recap card | partial (single shot) | P1-9 |
| P1 | Games (skins, Nassau, match, live) | missing | P1-10 |
| P1 | Privacy controls | missing | P0-9 (export/delete), P0-10 (visibility) |
| P2 | Friends' swing videos; live following | missing | P2-4 |

## 6. Unreliable / must-label items

1. **GPS position**: about ±5 m at best, 7-13 m typical, worse under trees. Show ±, average fixes, gate lateral stats at acc ≤ 15 m.
2. **Putt distances from GPS** do not work. SG putting uses the manual first-putt bucket only.
3. **Auto lie / FIR / GIR** within about 3-5 m of a polygon edge: ask, don't guess. Auto values are suggestions.
4. **Default pin** is the green centre (±10-15 m): prompt to drag the flag; record `pinSource`.
5. **Carry for GPS-only shots** is derived from total: "carry ≈ (estimated from roll)".
6. **Tracer carry beyond the frame** is extrapolated physics; spin is mostly prior. Keep measured/estimated chips.
7. **Dispersion and hazard %** from few shots: level glyphs, percentages only at n ≥ 8 and mapped hazards, rounded to 5%.
8. **OSM gaps**: OB often unmapped ("OB not mapped on this hole"); par/SI may be guessed (`parSource`).
9. **Expected-strokes baseline** is our fit to sparse public anchors: "approximate, baseline vN, vs ~h-handicap golfers".
10. **Handicap**: "Estimated handicap", unofficial, PCC = 0, unrated rounds excluded by default.
11. **Plays-like**: elevation confidence by dataset (lidar / DEM / 90 m); model wind is not wind at the ball; never finer than ±2 yd.
12. **Coaching causes** from ball flight are "likely"; never claim club path/face in degrees without launch-monitor data; gear effect warning on toe/heel.
13. **Pose metrics**: 2-D estimates, club not tracked, tempo ±1 frame, hidden below 60 fps.
14. **Weather offline**: "forecast, not live".
15. **Caddie in competition**: Rule 4.3; competition mode hides advice.
16. **LLM text**: "AI-written summary", rule output only.

## 7. External services, licensing, monthly cost

| Service | Use | Licence / terms | Est. monthly (beta ≤ 100 users / ~10k MAU) |
|---|---|---|---|
| Esri ArcGIS Location Platform (keyed tiles) | Satellite imagery | Commercial OK with key + attribution; offline prefetch **unverified**, ask in writing | $0 / roughly $300-1,500 (2 M tiles free, then $0.15 per 1,000; depends on caching; verify) |
| Course pipeline (Geofabrik + osmium cron, static CDN/R2) | Replaces client Overpass + Nominatim | ODbL: attribution; bundles and correction layer published as ODbL dump | $0-10 / $5-20 |
| Open-Meteo commercial key, via `/api/weather` proxy (coords rounded ~1 km) | Wind, air density, forecast | Free tier is non-commercial | ~$30 / ~$30-100 (unverified tier pricing) |
| Elevation: USGS 3DEP (US) + Mapbox Terrain-DEM or MapTiler terrain (elsewhere) | Plays-like | 3DEP public domain; others per provider ToS | $0 / $0-50 |
| Supabase | Auth, DB, RLS, Realtime, Storage | Pro needed for real users (Free pauses, no backups) | $25 / $30-75; P2 video +$100-250 |
| Vercel | Hosting + `/api` functions | Hobby is non-commercial | $20 / $20+ per seat |
| Optional LLM proxy | Coach phrasing | API key server-side only | $0 / ~$30 (Haiku) to ~$1,100 (Opus) at 10 blurbs per user |
| Apple Developer Program (P1-12) | TestFlight / App Store | | $99/yr |
| Vendored code | Leaflet (BSD-2), supabase-js (MIT), idb (ISC), MediaPipe (Apache 2.0, check model bundle), Leaflet-Geoman (MIT, verify) | Keep LICENSE files in `vendor/` | $0 |

**Totals (estimates):** beta about **$75-90/mo**. At 10k MAU about **$400-1,800/mo**, mostly map tiles; add $100-250 for P2 video
and up to ~$1,100 if the LLM uses Opus. Not used: Google Map Tiles (offline banned), public Overpass/Nominatim in production,
USGA NCRDB scraping, verbatim Broadie / *Every Shot Counts* tables.

**Secrets:** only in Vercel env vars (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `ARCGIS_API_KEY`,
`OPEN_METEO_KEY`, `ELEVATION_KEY`, `ANTHROPIC_API_KEY`, `APPLE_*`), separate Preview/Production values, served to the client
only through `/api/config` (public values) or used inside `/api/*`. `.env*`, `*.p8` gitignored; gitleaks in CI. A tile key in a
static client is visible by design: restrict it by referrer in the provider console.

## 8. Risks (top 10)

| # | Risk | Mitigation |
|---|---|---|
| 1 | Users lose data in the origin move (iOS installed-PWA storage isolation) | Bridge release + file export path, old `/golf` alive 90 days, real-iPhone test, keep v1 key 30 days |
| 2 | Licence blockers: keyless Esri, public Overpass/Nominatim, free Open-Meteo, ODbL share-alike | M0a/P0-2/P0-3 switch to keyed/owned sources; written prefetch request; geometry-only offline fallback; ODbL dump |
| 3 | Sync bugs or RLS mistakes corrupt or leak data (private rounds, locations) | HLC, idempotent upserts, seeded merge property tests, pgTAP in CI, shot locations off by default |
| 4 | GPS noise pollutes dispersion, auto FIR/GIR and SG | Store accuracy, de-noise, edge-zone prompts, prefer tracer/monitor data |
| 5 | Incomplete OSM geometry (no OB, missing water) makes strategy over-confident | `completeness` flags, labels, editor, coverage report |
| 6 | iOS PWA limits (no background GPS, eviction, no haptics) and App Store 4.2 on the wrapper | Foreground design, `persist()`, Capacitor in P1 with real native features |
| 7 | Baseline and handicap legal/trademark exposure; approximate baselines mislead | Own fitted curves, cited; "estimated" wording; legal review before P1-4 |
| 8 | Wrong or over-precise advice erodes trust (coach causes, caddie ties) | Confidence tiers, tie suppression, rounding rules, pro review of drills |
| 9 | Scope: ~115-165 dev-days for one engineer before P2; games/realtime and pose are large | Strict P0 order, scorekeeper-only games first, P2 gated on usage |
| 10 | Branch and refactor churn: PR 7/8 conflicts, monolithic `S` + innerHTML UI | Gate in section 4, `repo.js` facade, migrate UI modules one at a time |

## 9. Decisions needed from the owner before Phase 2

Each has a recommended default; if accepted as-is, work can start.

1. **Platform**: PWA now, Capacitor shell in P1, native Watch deferred; iOS-first but Android works via PWA; US yards default with metric. *Default: yes.*
2. **Branches and repo**: rebase and land PRs 7 + 8 on PR 6 first, then move to `BILSHUP/caddie-cam`; ship the bridge release in the host repo and sunset `/golf` after 90 days. *Default: yes.*
3. **Backend and sign-in**: Supabase (Free for dev, Pro $25/mo before outside users); email OTP + Sign in with Apple + Google. *Default: yes.*
4. **Map and course data**: Esri Location Platform key now; ask Esri and MapTiler in writing for per-course prefetch, else geometry-only offline; run our own weekly OSM pipeline instead of public Overpass/Nominatim. *Default: yes.*
5. **ODbL**: publish course bundles and community corrections as an ODbL dump; contributor consent at first edit; community edits apply after 2 agreeing edits or a trusted editor; "send to OSM" later. *Default: yes.*
6. **Paid data services**: Open-Meteo commercial key behind a Vercel proxy with ~1 km rounding; USGS 3DEP in the US, Mapbox Terrain-DEM elsewhere (or MapTiler if it also grants imagery prefetch). *Default: yes.*
7. **Stats baseline and handicap**: our own fitted curves (`expected.js` v1) from cited public anchors; SG shown vs scratch with a "golfers like you" toggle, practice plans vs peer band; "Estimated handicap" using the WHS-style formula after legal review (fallback: a deliberately different "Caddie Cam rating"); course rating/slope user-entered; unrated rounds excluded. *Default: yes, pending legal review.*
8. **Tap budget**: 1-tap Hit with inferred lie; quick score sheet adds 2-3 taps per hole; first-putt bucket needed for SG putting; lie chip optional. *Default: accept.*
9. **Caddie behaviour**: risk-neutral by default with an optional "safer" mode; competition mode offered at round start (off by default, first-use disclosure); pre-`target` shots down-weighted (0.5), not reset; skill angle priors (7/5.5/4.5/3.5°) accepted as tunable. *Default: yes.*
10. **Privacy and social defaults**: rounds private, shot locations hidden, no "playing now"; minimum age 13 (no EU under-16 accounts in v1), under-18 capped at friends; games are points only; recap card uses a vector hole sketch. *Default: yes.*
11. **AI coach**: rules-only at launch; LLM phrasing optional and opt-in later (Haiku 5.5 for cost, Opus 5.5 if quality matters more); video and pose stay on device; a teaching pro reviews the drill library; launch monitors TrackMan + Garmin R10 first, no paid Garmin API. *Default: yes.*
12. **Real-world test data and P2 media**: owner supplies labelled swing clips, launch-monitor CSVs and a test course with known yardages for private CI fixtures; video host (Supabase Storage vs Cloudflare Stream) and retention decided at P2. *Default: supply data in Phase 2; defer host choice.*

## 10. Plan-file edits made

Naming-only edits so the plans agree with this roadmap:

- `plans/smart-caddie.md`: `sg-baseline.js` -> `expected.js` (sections 5 and 12); baseline signature changed to
  `expectedStrokes(lie, distM, { level })`; lie raster paint order now points to the shared `LIE_PRIORITY` in `geo.js`.
- `plans/course-and-play.md`: `distToPinStart`/`distToPinEnd` -> `distToHoleBefore`/`distToHoleAfter`; Shot `result` -> `resultTags`;
  Track calls `recordShot` with `source: 'tracer'` (was `camera`).
- `plans/stats-and-improvement.md`: `firstPuttDist` -> `firstPuttBucket` (+ optional `firstPuttFt`); drill library path
  `js/drills.js` -> `js/coach/drills.js` (owned by Coach, shared).
- `plans/ai-swing-coach.md`: `drills.js` -> `coach/drills.js`; Drill schema gains `category`/`sub` (for Stats practice plans);
  Shot `result.tags` split into `flight` + `contact[]` (section 4.1 wording and section 10 schema).
- `plans/social.md`: `shots.source` check -> `('gps','tracer','manual','launch_monitor')`; `hole_scores.fairway` adds `'long'`;
  a note under section 6 that ROADMAP.md section 3.1 extends the schema.
