# Plan: Stats & Improvement

Phase 1 research and plan. Area: scorecard stats, per-club stats, strokes gained, estimated handicap, practice plans, trends.
Date: 2026-12-07. Inputs: `docs/AUDIT.md` (Phase 0) and `public/golf/js/{core,store,learn,ui-play,ui-bag,tips,course}.js`. No app code was changed.

## 1. Goals and scope

| Tier | Feature | Done when |
|---|---|---|
| P0 | Full scorecard + round stats | Each hole records strokes, putts, penalties, fairway (hit/left/right/short/long/na), GIR, up-and-down and sand save. A round summary shows FIR %, GIR %, putts (per round and per GIR), scrambling, up-and-down %, sand save %, penalties and 3-putts. |
| P0 | Per-club stats | The Bag shows average carry (where known) and total, a consistency score, left/right and short/long tendencies, and an on-course vs range split. |
| P1 | Strokes gained (SG) | Per round and rolling: SG off-the-tee, approach, around-the-green, putting, against a scratch baseline and a "golfers like you" handicap baseline. Shows coverage (share of strokes with enough data). |
| P1 | Estimated handicap | Uses the WHS-style calculation and is always labelled "estimated", never "Handicap Index" or GHIN. Shows the rounds used and a confidence note. |
| P1 | Practice plans | A weekly plan aimed at the biggest SG leak vs the peer baseline, with drills and a retest metric. |
| P1 | Trends | Charts over time per stat and per club, with rolling averages. |

Out of scope here: course database and tee data sourcing (course plan), sync and IDs (data/sync plan), the feed (social plan), and caddie strategy (smart-caddie plan, which **reuses the expected-strokes module defined here**).

## 2. Current state

- **Score data:** `round.scores[holeNo] = { putts?, pen?, strokes? }` (`core.js:112-116` `holeScore`). Strokes default to tracked shots + putts + penalties. `roundTotals` (`core.js:117-121`) gives strokes, par, putts and played only.
- **Score UI:** `ui-play.js:300-321` `scoreSheet` has steppers for putts, penalties and strokes. `ui-play.js:323-335` `scorecard` is a table of Hole/Par/Score/Putts/Shots tracked. Nothing records fairway, GIR, up-and-down or sand. There is no front/back split.
- **Shots:** `core.js:149-173` `addShot` stores `start` (GPS), `aim` (bearing to pin), `hole`, `clubId`, `swing`, `shape`, `contact`, and `lie: null`, which is never set. The previous shot's finish is back-filled from GPS (`core.js:154`). Putts are **not** shots. There is no `seq`, `distToHole`, `penalty` or `createdAt/updatedAt/deleted`.
- **Hole data:** `{ n, par, tee, pin, green, line, length }` (`core.js:101`). `course.js:66` parses OSM `hcp` (stroke index) and `parKnown`, but both are **dropped** when the hole is copied. `round.feats` (fairway/green/bunker/water polygons) lives only on the active round and is deleted at `endRound` (`core.js:105,110`). Post-round auto-classification therefore needs the course plan to keep geometry.
- **Per-club stats:** `learn.js:67-93` `clubStats` gives mean/median/sd/p20/p80, latMean/latSd, angular spread, missLeft/missRight (beyond max(4 m, 4%)), mishit rate, consistency 0-100 (CV and angle spread), and points. It works on **total**. Carry is known only for camera shots or calibrated marks (`calib.js`). Partial swings and top/fat/shank are excluded. The Bag UI is at `ui-bag.js:9-62`, with a canvas scatter at `:27-37`.
- **Coaching:** `tips.js:36-123` has fault tips with drills, and `tips.js:128-175` detects patterns. These are reused by practice plans.
- **Tests:** `golf-tests/learn.test.mjs` and `core.test.mjs` exist. Nothing covers scoring or `roundTotals` (AUDIT section 7).
- **Storage:** a single `localStorage` key, `golf.caddie.v1`, with no migrations (`store.js:27-34`). All stats are recomputed on demand (`learn.js:1-2`). Keep that pattern: derived stats are not persisted.

## 3. Stat definitions

These are the conventions we use. The PGA Tour and Broadie definitions are the reference ([PGA Tour SG: Off-the-Tee](https://pgatour.com/stats/detail/02567), [SG: Around-the-Green](https://pgatour.com/stats/stat.02569.html), [Broadie 2012, *Interfaces*](https://business.columbia.edu/sites/default/files-efs/pubfiles/4996/assessing_golfer_performance.full.pdf)). A stat's denominator counts only holes where the stat is **determinable**. Unknown is `null`, never `false`.

| Stat | Definition | Edge cases |
|---|---|---|
| Fairway hit (FIR) | The tee shot on a **par 4 or 5** comes to rest on the fairway. A miss records its direction: `left`/`right`, plus `short`/`long` for completeness. Par 3 = `na`. FIR % = hits / (par-4 and par-5 holes with a known value). | A tee shot in water or OB counts as a miss in that direction; the penalty goes separately to `penalties`. A ball in a fairway bunker is a miss. A layup tee shot (iron) still counts. Any hole whose par is wrong goes wrong too, so par must be confirmed on the hole (`parKnown`). |
| GIR | The ball is on the putting surface (any part touching) after **strokes ≤ par − 2**, penalty strokes included. GIR % = GIR / holes with a known value. | A hole-out at or before par − 2 counts as GIR (eagle from the fairway). A ball on the fringe is **not** GIR. With penalties, the count includes them: a tee shot in water on a par 3 means no GIR. A derived default when shots exist: `strokesToGreen = strokes − putts`, and GIR = `strokesToGreen ≤ par − 2 && putts ≥ 1`, or a hole-out as above. This assumes every putt is on the green, so a putt from the fringe counts as a chip. |
| Putts | Strokes taken with the ball on the green. Strokes from the fringe are **not** putts, even with a putter (Broadie/Tour convention). Putts per GIR = putts on GIR holes / GIR holes. 3-putt count = holes with putts ≥ 3. | A chip-in has putts = 0. |
| First-putt distance | The distance of the first putt in feet, as a number or a bucket: `<3, 3-6, 6-10, 10-20, 20-40, 40+`. This is the key putting input for SG. | Manual entry. GPS is not used (section 4.4). |
| Scrambling | Of holes with GIR = false, the share with score ≤ par. | A hole without GIR but with a penalty can still scramble. |
| Up-and-down | **Opportunity:** the ball was off the green within about 50 yd of the hole, the hole was not finished from there, and the next stroke was played from there. **Success:** holed in ≤ 2 strokes from that spot (chip/pitch + one putt, or a chip-in). This is counted per hole, on the first such situation. | It is independent of par, so a recovery for bogey still counts. When shots are tracked it is auto-derived from the shot sequence. Otherwise it is a single Yes/No chip, shown only when GIR = false. |
| Sand save | An up-and-down opportunity that starts from a **greenside bunker** (Tour convention: regardless of score). | A fairway bunker is not greenside: use the ≤ 50 yd rule. Two shots in the bunker means the first fails. |
| Penalties | The number of penalty strokes, with a type: `water`, `ob` (stroke and distance), `unplayable`, `lost`, `other`. | Penalties count in strokes, GIR and SG. In SG they are charged to the shot that caused them (section 4.3). |
| Score to par / net | Gross minus par of the **completed** holes. Net uses the estimated course handicap (section 5). | |

**Hole completion.** `HoleScore.status` is `completed | pickedUp | notPlayed`.
- `pickedUp`: excluded from GIR, putting and SG, and from score averages. Fairway still counts if the tee shot is known. For the handicap estimate, the hole score is the most likely score, capped at net double bogey.
- `notPlayed`: excluded everywhere. For the handicap estimate, see section 5. A round with fewer than 14 holes played cannot produce an 18-hole differential. Below 7 holes played, a 9-hole round produces none either.
- Today, `roundTotals` counts a hole when `strokes` is truthy. Migration sets `status = completed` for those holes and `notPlayed` for the rest.

## 4. Strokes gained

### 4.1 Method (Broadie)
`SG(shot) = E(startLie, startDist) − E(endLie, endDist) − 1 − penaltyStrokes(shot)`. A holed shot has `E(end) = 0`. Hole SG = E(tee) − strokes. The categories sum to that hole total ([Broadie 2012](https://business.columbia.edu/sites/default/files-efs/pubfiles/4996/assessing_golfer_performance.full.pdf), [Broadie 2008 WSCG](https://business.columbia.edu/sites/default/files-efs/pubfiles/2851/broadie_wscg_v_200802.pdf)).

Categories, using the Tour convention:
- **OTT:** tee shots on par 4 and par 5.
- **APP:** all other shots from more than about 30 yd outside the green edge, including par-3 tee shots.
- **ARG:** shots within about 30 yd of the green edge that are not on the green.
- **PUTT:** shots from the green.

Without a green polygon, ARG falls back to "within 40 yd of the pin". Shot lies: `tee | fairway | rough | sand | recovery | green`, plus `penalty-drop` resolved to the drop's lie.

### 4.2 Baselines: sources and licensing
- **Tour baseline.** Broadie's 2012 paper publishes Table B.1: expected strokes to hole out by lie (tee/fairway/rough/sand/recovery) at 20-yd steps from 10 to 600 yd. Examples: tee 400 yd = 3.99, fairway 120 yd = 2.85, rough 120 yd = 3.08 ([PDF](https://business.columbia.edu/sites/default/files-efs/pubfiles/4996/assessing_golfer_performance.full.pdf)). Putting in that paper is a model, not a table. Public PGA Tour make percentages give the anchors: 3 ft 99.4 %, 6 ft 70.2 %, 10 ft 41.3 %, 20-25 ft 12.5 % ([GOLF.com from PGA Tour data](https://golf.com/instruction/putting/pga-tour-putting-make-percentages-distance/)). *Every Shot Counts* (2014) has fuller tables, including amateur ones, but it is a copyrighted book.
- **Amateur anchors that are public:** Broadie 2008 (Golfmetrics, about 40k shots, 130 golfers) gives a 50 %-one-putt distance of 8.2 ft for pros, 5.8 ft for Am1 (70-83 scorers), 5.1 ft for Am2 (84-97) and 3.8 ft for Am3 (98-120). The two-putt break-even is 30 / 25 / 19 / 12 ft. It also gives per-round SG splits vs scratch, e.g. Am1 −0.8 putting, −2.2 long game, −0.8 short game ([PDF](https://business.columbia.edu/sites/default/files-efs/pubfiles/2851/broadie_wscg_v_200802.pdf)). For tee shots, the 2012 paper cites a 90-golfer baseline of about 2.08 + 0.0066·d (d in yd). Read that as approximate: decimals were lost in the PDF extraction.
- **No open shot-level dataset** with handicap-banded baselines turned up. Commercial ones (Arccos, Shot Scope by handicap band ([news](https://thegolfnewsnet.com/golfnewsnetteam/2021/07/12/shot-scope-users-can-now-benchmark-their-strokes-gained-against-a-variety-of-skill-levels-123431/)), DECADE) are proprietary. DataGolf's amateur work benchmarks against the Tour field, not handicap bands ([DataGolf](https://datagolf.com/true-strokes-gained-in-amateur-golf)).
- **Licensing position (needs owner/legal sign-off).** In the US, the numbers themselves are facts, but copying a published table verbatim copies its selection and arrangement. Plan:
  1. Do **not** ship Table B.1 or the book's tables verbatim.
  2. Fit our own smooth, monotone parametric curves per lie to a sparse set of published anchor points, plus the Tour make-% curve for putting.
  3. Store only our fitted coefficients, cite the sources in-app ("method after Broadie; curves fitted by Caddie Cam; approximate").
  4. Later, re-fit on our own consenting users' data once a backend exists.

### 4.3 Handicap-level baselines, built honestly
`E_h(lie, d) = E_scratch(lie, d) + h · k(lie, d)`, where h is the handicap level and k is a per-handicap-stroke penalty curve.
- `E_scratch` = the Tour curve plus a small offset. Broadie: scratch is about 2-3 strokes per round behind the Tour average; take the exact value from the 2008 paper's group splits.
- `k(lie, d)` is calibrated against three published constraints:
  1. **Putting:** the curve for level h must reproduce the 50 %-one-putt and two-putt distances above for the matching scoring group.
  2. **Category split:** the per-round losses vs scratch by category must roughly match Broadie's group splits (the long game dominates).
  3. **Whole round:** summing E_h from the tee over a reference course (par 72, about 6,400 yd, CR 70.5, slope 125) must give about CR + h·slope/113 + 2.5. The 2.5 is the typical gap between an average score and best-8-of-20; label it an assumption.
- Ship four bands: scratch, 10, 20 and 30. Interpolate linearly between them. Results are always labelled "vs ~h-handicap golfers (approximate)".
- **Default display:** SG vs scratch, the stable reference, with a toggle for "vs golfers like you". Practice plans always rank leaks **vs the peer band**: vs scratch, almost every amateur's leak is "approach", which says little. Owner decision O2.

### 4.4 Inputs needed per shot, and where they come from
| Input | Auto source | Manual fallback |
|---|---|---|
| `distToHoleBefore` | `dist(shot.start, hole.pin)`. GPS error is ±3-10 m, and the default pin is often the green centre (±10-15 m). | none needed |
| `distToHoleAfter` | the next shot's start, or `firstPuttBucket` for the last shot before the green, or 0 if holed | the finish is marked on the map (already exists) |
| `lie` (start) | the previous shot's end point tested against the course polygons (fairway/bunker/green/water, else rough). Tee for shot 1. | a one-tap lie chip in the log sheet, pre-selected from the auto guess (+0-1 taps) |
| putting | **not from GPS.** GPS cannot resolve 1-3 m, and the pin is rarely placed exactly. The first-putt distance is entered as a bucket (1 tap) and the putt count comes from `HoleScore.putts`. SG putting = `E_putt(firstPutt) − putts`. | required for SG putting. Without it, SG putting = null. |
| penalties | `HoleScore.penalties[]`, each linked to a `shotId` when known | the penalty chip on the shot |

**SG coverage** = strokes with complete inputs / total strokes, shown with every SG number. With no tracked shots, only the putting SG (from first-putt distance) and a coarse "tee-to-green" remainder (`E(tee) − strokes − SG_putt`) can be computed. Label that as such.

### 4.5 Shared module (also used by Smart Caddie)
The expected-strokes baseline is **one shared module**, `public/golf/js/expected.js`. It is pure and DOM-free:

```js
expectedStrokes(lie, distM, { level = 0 /* handicap 0..36; 0 = scratch; 'tour' allowed */ }) -> number
expectedPutts(distFt, { level }) -> number
baselineInfo() -> { version, sources[], bands[], note }
```

Smart Caddie uses it for expected-score aim and club choice. Stats uses it for SG. Neither keeps its own copy, and the version is stored on each computed RoundStats so results can be recomputed reproducibly. Units: metres inside, converted from yards and feet at the boundary, following the existing convention (`AUDIT section 4`).

## 5. Estimated handicap

**Formula.** Per the USGA Rules of Handicapping, 2024 edition ([SCGA copy of the RoH](https://www.scga.org/pdfs/2024%20Rules%20of%20Handicapping.pdf?hsLang=en)):
- **Score Differential** = (113 / Slope) × (AGS − Course Rating − PCC), rounded to 0.1 (.5 rounds up). We use PCC = 0 and say so, because PCC needs field data.
- **AGS** (adjusted gross score) caps each hole score:
  - before an estimate exists, at **par + 5**;
  - after that, at **net double bogey** = par + 2 + handicap strokes received on the hole, by stroke index from the estimated course handicap. Strokes received on a hole = `floor(CH/18) + (SI ≤ CH mod 18 ? 1 : 0)`, with plus handicaps reversed.
- **Fewer than 20 differentials** (Rule 5.2a):

  | Differentials | Lowest used | Adjustment |
  |---|---|---|
  | 3 | 1 | −2.0 |
  | 4 | 1 | −1.0 |
  | 5 | 1 | 0 |
  | 6 | 2 | −1.0 |
  | 7-8 | 2 | 0 |
  | 9-11 | 3 | 0 |
  | 12-14 | 4 | 0 |
  | 15-16 | 5 | 0 |
  | 17-18 | 6 | 0 |
  | 19 | 7 | 0 |

  With 20 or more, the result is the average of the lowest 8 of the most recent 20. Fewer than 3 gives no estimate. See also [USGA calculation FAQ](https://www.usga.org/content/usga/home-page/handicapping/world-handicap-system/world-handicap-system-usga-golf-faqs/faqs---how-is-a-handicap-index-calculated.html).
- **Caps:**
  - Soft cap: an increase above 3.0 over the 365-day low is restricted to 50 %.
  - Hard cap: the increase is at most 5.0.
  - Exceptional score: a differential 7.0-9.9 below the current estimate reduces it by 1.0. A differential 10.0 or more below reduces it by 2.0, and the reductions are cumulative ([R&A Rule 5](https://www.randa.org/roh/the-rules-of-handicapping/rule-5)).
- **Course handicap** = round(estimate × Slope/113 + (CR − par)) (Rule 6.1a).
- **9-hole rounds** (2024 rule): the 9-hole differential is combined with an "expected" 9-hole score derived from the current estimate. This is deferred to milestone M4b. Check the exact expected-score formula against the RoH before implementing it.
- **Holes not played:** WHS uses the expected score. Our v1 uses par + handicap strokes, i.e. net par, which the RoH allows only with association approval. Label it, and skip rounds with more than 4 holes not played.

**Course and Slope Rating data.**
- The USGA NCRDB ([ncrdb.usga.org](https://ncrdb.usga.org/)) is a public lookup, but it states no reuse licence on its pages. The WHS rules say only authorised associations may use the Course Rating System. Treat **bulk or automated scraping as not permitted** unless licensed (the USGA's licensing for GHIN data access is the route).
- OSM has no ratings.
- **v1:** the golfer types CR/Slope for their tee once per course, from the printed scorecard. It is stored on `Tee` and reused.
- **Fallback when missing:** CR = par, Slope = 113 (or a yardage-based estimate, behind a flag). The differential is flagged `unrated`, shown greyed out, and **excluded from the estimate by default**, with a settings toggle to include unrated rounds.
- A licensed course DB is owner decision O4 and belongs to the course plan.

**Labelling and trademarks.** USGA/R&A guidance lists "Handicap Index®", "Course Handicap™", "Score Differential™", "Course Rating™", "Slope Rating™", "World Handicap System™" and "WHS™" as marks. It says unauthorised providers may not use the marks *or any part of the system, including the formula* ([trademark guide](https://www.westernprovincegolf.co.za/wp-content/uploads/2024/06/WHS-Handicap-Terminology-and-Trademark-Usage.pdf), [RoH 1.2](https://www.usga.org/handicapping/roh/Content/rules/1%202%20Authorization%20to%20Use%20the%20World%20Handicap.htm)). GHIN is a USGA product.

UI copy: **"Estimated handicap"**, **"Round rating"** (not Score Differential), "course strokes" (not Course Handicap). Add a footnote: "An unofficial estimate in the spirit of the World Handicap System. Not a Handicap Index® and not valid for competitions. For an official index, join a club through your golf association." Never show "GHIN", "Handicap Index" or "WHS" as a product label.

Because the guidance also claims the formula itself, using the published formula carries a residual legal risk, even though it is common in consumer apps. Owner decision O3 is whether to get legal review or to use a "similar but not identical" method (e.g. best 40 % of the last 20, no caps).

## 6. Practice plans

**Diagnosis** (`diagnose(history, level)`):
- Take SG per category over the last 5-10 rounds with coverage ≥ 60 %, vs the **peer band**.
- Shrink toward 0 with k = 3 rounds, the same shrinkage idea as `learn.js expected()`.
- Drill into sub-buckets:
  - OTT: miss direction and penalties.
  - APP: distance bands 50-100 / 100-150 / 150-200 / 200+ yd × fairway/rough.
  - ARG: sand vs non-sand.
  - PUTT: 0-6 / 6-20 / 20+ ft, and 3-putts.
- The leak = the largest negative shrunk SG per round, if it is below −0.5 and its 80 % interval excludes 0. Otherwise the plan says "no clear leak yet" and gives a balanced plan.
- With fewer than 3 SG-capable rounds, fall back to the simple stats: FIR %, GIR %, 3-putt rate and up-and-down %, compared with peer-band anchors (approximate, labelled).

**Drill library.** A static module, `js/coach/drills.js`, shared with and owned by the Coach plan. Each entry: `{ id, category: ott|app|arg|putt, sub, minutes, setup, reps, successMetric, level }`. Seed it with about 24 drills, e.g.:
- PUTT: gate drill (3-6 ft), ladder/lag drill (20-40 ft, finish within 3 ft).
- ARG: up-and-down game (9 balls, count saves), bunker line drill.
- APP: 9-shot ball-flight / distance-control ladder for each band.
- OTT: fairway-width alignment-stick drill.

Reuse the existing fault drills in `tips.js:36-123` for ball-striking causes (slice, fat, ...) when `insights()` flags them.

**Plan.** One week holds 3 sessions (the length is configurable; default 45 min):
- 50 % of the time goes to the top leak sub-bucket, 30 % to the second, 20 % to maintenance or play.
- Each drill has a measurable target. The plan names its retest metric, e.g. "putts from 3-6 ft: 72 % → target 80 %".
- The plan regenerates after each round or weekly.
- Copy is phrased as a suggestion with the evidence, e.g. "You lost ~1.4 strokes/round on approaches from 150-200 yd vs ~15-handicap golfers (8 rounds)."
- An LLM coach layer (AUDIT O6) may later rewrite the copy, but the plan itself stays deterministic and testable.

## 7. Trends and charts

**Charted series:**
- score to par and net, putts, FIR %, GIR %, scrambling, SG by category (rolling 5-round mean plus per-round dots);
- the estimated handicap after each round;
- per club, the average total/carry and consistency by month, and the miss bias.

The x-axis is the round index, with dates on the ticks, so gaps in play do not stretch the chart.

**Library options:**

| Option | Size | Licence | Fit |
|---|---|---|---|
| Plain SVG, own `js/charts.js` (`line`, `bars`, `spark`) | about 4-6 KB, 0 deps | ours | **Recommended.** The app has no build step and already draws with canvas and HTML bars (`ui-bag.js`). We need about 3 chart types and small series (tens to hundreds of points). SVG gives us accessible `<title>`/`<desc>` and theme via CSS variables. |
| [uPlot](https://leeoniya.github.io/uPlot) | ~50 KB min | MIT | A good fallback if we need zoom or thousands of points. Vendor its dist file next to Leaflet. |
| Chart.js v4 (ESM from a vendored file) | roughly 200 KB min / ~70 KB gz (verify at vendoring) | MIT | Too heavy for a localStorage PWA, and it needs a vendored copy for offline use. |

Every chart gets a text summary line, e.g. "GIR up from 28 % to 35 % over the last 10 rounds", and a data table toggle, for VoiceOver (AUDIT section 9).

## 8. Data model changes

These use the shared vocabulary. New fields are optional and absent means unknown. Migration from `v: 1` to `v: 2` lives in `store.js load()`.

```
Tee        { id, courseId, name, colour?, par, yardage, rating?, slope?, ratingSource: 'user'|'licensed'|null,
             holes: [{ n, par, yardage?, strokeIndex? }] }            // strokeIndex from OSM `hcp` (course.js:66), else user
Round      { …existing, teeId?, holesPlanned: 9|18, startHole?, scoringMode: 'quick'|'shots' }
HoleScore  { holeNo, strokes, putts, penalties: [{ strokes:1|2, type, shotId? }], fairway: 'hit'|'left'|'right'|'short'|'long'|'na'|null,
             gir: bool|null, upAndDown: bool|null, sandSave: bool|null, firstPuttBucket: '<3'|'3-6'|'6-10'|'10-20'|'20-40'|'40+'|null, firstPuttFt?: number,
             status: 'completed'|'pickedUp'|'notPlayed', src: { fairway:'auto'|'user', gir:'auto'|'user', … } }
Shot       { id, roundId, holeNo, seq, club, lie, start, end, distToHoleBefore, distToHoleAfter, carry?, total,
             resultTags: ['fairway'|'rough'|'bunker'|'green'|'water'|'ob'|'holed'…], penalty, source, createdAt, updatedAt, deleted
             /* existing launch/predicted/actual/calib kept */ }
ClubStats  (derived; learn.js clubStats + carryMean, carryN, longShortBias, proximityByBand, onCourseVsRange)
RoundStats (derived; never stored except a cache keyed by round.updatedAt + baseline version)
```

Mapping from today's data:
- `round.scores[n]` → `HoleScore`: `pen` becomes `penalties: [{strokes: 1, type: 'other'}] × pen`.
- `shot.hole` → `holeNo`, `ts` → `createdAt`, `clubId` → `club`.
- `seq` = order by `ts` within the hole.
- `end` = `actual` lat/lng if present, else the next shot's start.
- `deleteShot` (`core.js:174`) becomes a soft delete (`deleted: true`).

Owner of `Shot`/`Round` IDs and timestamps: the data/sync plan.

**Auto vs manual:**

| Field | Auto (when shots + course geometry exist) | Manual in "quick" mode |
|---|---|---|
| strokes | shots + putts + penalties (exists) | stepper (exists) |
| putts | no | stepper (exists) |
| firstPuttBucket | no (GPS unreliable) | bucket chips (new, 1 tap) |
| fairway | tee shot end vs fairway polygon; side from the sign of the lateral offset to the hole line | 5 chips: L / Hit / R / short / long |
| GIR | from `strokes − putts ≤ par − 2` (exact if putts are correct) | auto from the same rule. The user can override. |
| upAndDown / sandSave | from the shot sequence + lies | Y/N chips, shown only if GIR = false; sand toggle |
| penalties type | from water/OB polygons (suggest) | chips |
| lie | the previous end vs polygons | the lie chip in the log sheet |
| SG | when coverage is enough | putting-only and a tee-to-green remainder |

Auto values are **suggestions** that the user can override (`src` flag). GPS accuracy (±5-10 m) near polygon edges makes auto-FIR and green detection unreliable within about 5 m of an edge. In that zone, leave the value `null` and ask.

**Tap budget:** the quick score sheet adds about 2-3 taps per hole: fairway (par 4/5), first-putt bucket, and the up-and-down chip only on missed greens. This is AUDIT owner question 8.

## 9. Service interfaces

New pure modules, importable in Node (the same pattern as `learn.js`): `js/stats.js`, `js/sg.js`, `js/handicap.js`, `js/expected.js`, `js/practice.js`, `js/charts.js` (DOM); drills come from `js/coach/drills.js`.

```js
// stats.js
computeHoleStats(holeScore, teeHole, shots) -> { fairway, gir, upAndDown, sandSave, putts, threePutt, scramble, determinable:{…} }
computeRoundStats(round, { shots, tee }) -> RoundStats { holes:n, gross, toPar, putts, puttsPerGir, firPct:{num,den},
    girPct, scramblePct, upDownPct, sandSavePct, penalties, threePutts, front9, back9, warnings[] }
clubStatsExt(state, clubId, { since?, source? }) -> ClubStats            // wraps learn.clubStats
trendSeries(rounds, key, { window = 5 }) -> [{ roundId, date, value, rolling }]
// sg.js
strokesGained(round, { shots, holeScores, tee }, baseline = { level: 0 }) -> { total, ott, app, arg, putt,
    perShot:[{shotId, cat, sg}], coverage, baselineVersion, notes[] }
// handicap.js
scoreDifferential({ ags, rating, slope, pcc = 0 }) -> number
adjustedGrossScore(holeScores, tee, courseHcp | null) -> { ags, capped:[holeNo], method }
estimateHandicap(rounds, { includeUnrated = false, asOf }) -> { value | null, label:'estimated', used:[roundId],
    nDiffs, lowValue365, capsApplied, exceptional, confidence:'low'|'medium'|'high', warnings[] }
courseHandicap(estimate, tee) -> int
// practice.js
diagnose(sgHistory, { level }) -> { leaks:[{ cat, sub, sgPerRound, ci80, n }], fallback? }
practicePlan(diagnosis, drills, { sessions = 3, minutes = 45 }) -> { week, sessions:[{ drills:[…] }], retest }
```

## 10. Risks and honest labelling

1. **SG is noisy with few rounds.** One round's category SG has an SD of roughly ±1-2 strokes. Show the rolling value only after 3 or more rounds, display an "n rounds" badge, and add a "not enough data" state. Shrinkage applies in practice plans.
2. **Putting from GPS does not work.** Never derive putt distances from GPS. SG putting depends on the manual first-putt bucket, and buckets add about ±0.05-0.1 strokes per hole of error.
3. **Pin location error** (the default is the green centre) biases approach SG by ±0.05-0.1 per shot. Prompt "drag flag to today's pin" (exists) and record `pinSource`.
4. **The amateur baseline is approximate.** It is fitted from sparse public anchors with no open dataset, so it is always labelled "approximate". Compare peers only for ranking leaks, and show a "baseline v1" footnote.
5. **Handicap legal and trademark risk** (section 5). Use the "Estimated handicap" wording, include the disclaimer, and use no USGA marks. The formula use needs owner/legal review (O3).
6. **Missing course rating.** An unrated round is excluded by default, so the estimate may stay empty for users who skip rating entry. Prompt once per course.
7. **Par and stroke index errors from OSM** corrupt FIR, GIR and net double bogey. Have the user confirm par; stroke index comes from OSM `hcp` or user entry, else falls back to ranking by yardage (labelled).
8. **Carry is mostly unknown.** Show "avg total" and add carry only where `n_carry ≥ 3`, labelled with its source.
9. **localStorage size.** Derived stats are never persisted. HoleScore adds about 200 B/hole, which is fine.

## 11. Test plan

Add tests to `node --test golf-tests/*.test.mjs`. All modules are pure, so the tests are fast.

- **`stats.test.mjs`:** 4 golden rounds in `golf-tests/fixtures/rounds/*.json`, each with hand-computed expected stats in the file.
  - (a) quick mode, 18 holes, mixed par;
  - (b) shot-tracked with polygons;
  - (c) edge cases: chip-in, eagle hole-out (GIR yes), fringe putter (not a putt), water off the tee on a par 3 (no GIR, a penalty), picked-up hole, not-played holes;
  - (d) 9-hole round.
  - Assert the numerators and denominators exactly.
- **`expected.test.mjs`:**
  - monotone in distance per lie;
  - fairway < rough < sand ≤ recovery at the same distance (with Broadie's noted exceptions at short range);
  - the fitted Tour curve within ±0.03 of the anchor points used;
  - the putt curve reproduces the 50 %-one-putt distances per band within ±0.5 ft;
  - the reference-course total for level h equals CR + h·slope/113 + 2.5 ±0.5.
- **`sg.test.mjs`:**
  - the Broadie example: a tee shot from 400 yd to the fairway at 120 yd gives 3.99 − 2.85 − 1 = +0.14 on the Tour table, within ±0.03 on our fit;
  - per-hole category SGs sum to E(tee) − strokes;
  - a penalty is charged to the causing shot;
  - coverage is computed correctly.
- **`handicap.test.mjs`:**
  - differential (113/130)×(85 − 71.2) = 11.995 → **12.0**;
  - the full Rule 5.2a table (3 … 20 differentials, including −2.0 / −1.0 / −1.0 adjustments);
  - soft cap: low 10.0, raw 14.0 → **13.5**; hard cap: raw 18.0 → **15.0**;
  - exceptional: diff 8.0 below → −1.0, 10.5 below → −2.0, cumulative;
  - course handicap 14.2 × 128/113 + (71.5 − 72) = 15.585 → **16**;
  - net double bogey: par 4, CH 20, SI 3 → **7**; SI 1 → **8**; par + 5 before an estimate exists;
  - unrated rounds excluded by default;
  - cross-check against worked examples in the USGA RoH and FAQ when implementing.
- **`practice.test.mjs`:**
  - a synthetic history with a planted putting leak (3-6 ft) yields a putting-first plan;
  - a flat history yields "no clear leak";
  - fewer than 3 rounds uses the fallback.
- **`migrate.test.mjs`:** a v1 state (from the existing test fixtures) migrates to v2 without data loss, and `roundTotals` is unchanged.

## 12. Milestones

| M | Scope | Depends on |
|---|---|---|
| M1 (P0) | v2 migration, `HoleScore` fields, quick score-sheet chips (fairway, first-putt bucket, up-and-down/sand, penalty type, status), `stats.js computeRoundStats`, round summary card and scorecard columns, `stats.test` + `migrate.test` | data-model plan (shared vocab) |
| M2 (P0) | `Shot.lie/seq/distToHole*`, lie chip in the log sheet, auto-lie and FIR/GIR suggestions from polygons, `clubStatsExt` (carry, short/long, on-course vs range, proximity), Bag UI updates | course plan (persisted geometry, pin) |
| M3 (P1) | `expected.js` (Tour fit + 4 handicap bands, cited), `sg.js`, SG card with coverage; putting-only SG first, then full | O1/O2 decisions; shared with smart-caddie |
| M4 (P1) | `Tee` rating/slope entry, `handicap.js`, "Estimated handicap" card + disclaimer, net scores; M4b 9-hole expected-score method | O3 decision; course plan (Tee) |
| M5 (P1) | `charts.js` SVG, Trends screen (stats, SG, estimate, per club) | M1-M4 data |
| M6 (P1) | drill entries in `coach/drills.js`, `practice.js`, weekly plan UI, retest tracking | M3 |

## 13. Owner decisions

- **O1** Baseline sourcing: our own fit to cited published anchors (recommended), or license fuller data (book tables, or a commercial dataset)?
- **O2** SG default view: vs scratch (recommended) with a "golfers like you" toggle. Practice plans always use the peer band.
- **O3** Handicap: ship the WHS formula, labelled "estimated", after legal review; or ship a deliberately different "Caddie Cam rating"?
- **O4** Course ratings: user-entered only in v1 (recommended), or pursue licensed USGA/GHIN or commercial course data?
- **O5** Tap budget: accept +2-3 taps/hole in quick mode, and an optional lie chip per shot?
