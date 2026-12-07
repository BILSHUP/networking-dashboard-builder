# Smart Caddie: Phase 1 plan

Area: club recommendation, dispersion-aware strategy, tee-shot strategy.
Status: plan only, no code changed. Date 2026-12-07. Line refs are `public/golf/js/file:line` at the audited HEAD (see `docs/AUDIT.md`).

## 1. Goals and scope

| Tier | Feature | Done when |
|---|---|---|
| P0 | Club recommendation from the golfer's own **carry and total** per club | One tap on course gives a club and a target number. It uses carry for approach shots that must fly a hazard or land on the green, and total for tee and layup shots. Every number has a confidence label. |
| P1 | Dispersion-aware strategy | Each candidate club's 68% and 95% landing ellipses appear on the map. Overlap with water or OB is flagged with a probability. The app recommends the club and aim point with the lowest expected score. |
| P1 | Tee strategy | Driver, wood, hybrid and iron are compared on expected strokes, P(fairway), P(penalty) and distance left, using fairway width, hazards and the golfer's own miss pattern. |

Out of scope here: putting strategy, green reading, slope and elevation data (owned by Course & Play), and the LLM coach text (owned by Coach). Lie capture UI belongs to Course & Play. This area only consumes it.

## 2. Current state

- **Recommendation exists and works with zero data.** `learn.js:96-114` `expected()` shrinks the club's own mean total toward a physics prior (`modelTotal` × pooled `strength()` ratio, k=3). `learn.js:182-194` `recommend()` ranks by `sqrt(miss² + sd²)`, which is the RMS distance error only. It ignores lateral spread, hazards and the target. UI: caddie chip `ui-play.js:183-189`, caddie sheet `ui-play.js:293-298`, Coach "Which club?" `ui-bag.js:77-80`.
- **Stats are total, not carry.** `clubStats()` (`learn.js:67-93`) uses `result().total`. `expected().carry` is `total × model carry/total ratio` (`learn.js:111`), so it is never learned. Measured carry exists only on tracer shots (`predict()` `learn.js:169`, with learned `carryRatio` in `corrections()` `learn.js:137-150`) and on calibration labels (`actual.carry`).
- **Dispersion is two independent 1-D SDs.** `sd` (along) and `latSd` come from sample SDs, with no along/lateral covariance. The SD is shrunk *linearly* toward 9%/8% of distance (`learn.js:101-103`). Mishits (top/fat/shank) are **dropped** (`learn.js:13,71`), so risk is understated. An ellipse is drawn only for the pending shot at 1.5σ (`ui-play.js:93-96`), and a scatter ellipse is drawn in the Bag (`ui-bag.js:34`).
- **Lateral is measured from the pin line, not the intended target.** `addShot()` sets `aim = bearing(start, pin)` (`core.js:157`), and `setActual()` decomposes the finish against it (`core.js:139-142`). A deliberate aim at the fat side of the green, or down a dogleg fairway, is recorded as a "miss". This is the largest single bias in current dispersion data.
- **GPS endpoints are noisy.** The previous shot's finish is back-filled from GPS once the golfer has walked more than 8 m (`core.js:154`). Fix accuracy is not stored on the shot.
- **Physics rollout model exists.** `physics.js:289-293` gives roll from landing speed, descent and spin, with `env.firmness` (0.6 to 1.4) that nothing sets. Wind and air density are applied through `playsFactor` (`learn.js:105-109`, `core.js:89-93`).
- **Hole geometry is thin.** `course.js:43-70` keeps green, tee, fairway, bunker and water (`water_hazard`, `lateral_water_hazard`). It has **no OB, no `natural=water`, no trees and no rough**. `feats` live only on the active round (`core.js:103-105`). `lie` is never captured (`core.js:163`).
- **No expected-strokes baseline** exists anywhere.
- **Tests:** `golf-tests/learn.test.mjs` covers convergence of `expected()` and the corrections. It uses no RNG, so there are no seeded tests for stochastic code yet.

## 3. Research summary (what others do)

- **DECADE (Scott Fawcett).** Treat every shot as a *pattern*, not a line. Aim so the pattern, not the ideal ball, avoids trouble. Driver is the default off the tee unless there is a strong reason not to hit it. A tour driver pattern is about 70 yd wide, and a shorter hitter's pattern is similar in yards because the ball goes less far. Sources: [Golf Digest, Fawcett tips](https://www.golfdigest.com/story/course-management-expert-scott-fawcett-tips-smarter-golf), [Practical Golf, shot patterns](https://practical-golf.com/understanding-shot-patterns-and-targets).
- **Broadie and Ko, WSC 2009.** A simulation with normal directional error (σα) and distance error that mixes "good" and "bad" shot distributions, so mishits skew short. For a 100-shooter, +2° accuracy saved about 2.6 shots against about 1.2 for +20 yd. **Implication: model mishits as a mixture. Do not drop them.** [Columbia PDF](https://drupalgsb-test.paas.cc.columbia.edu/sites/default/files-efs/pubfiles/4703/wsc_golf_broadie_ko.pdf).
- **Stauffer and Guillot, "Golf Strategy Optimization and the 'Drive for show, putt for dough' adage" (arXiv 2309.00485, rev. 2025).** A hole is rasterised to about 1 m cells, with actions = 180 directions × 2.5 m distance steps. Outcomes are sampled from empirical player profiles. Water is a drop at the entry point plus 1 stroke, and OB is stroke and distance. The model is solved with value iteration. It uses 15 samples per action and takes about 27 min per hole offline. **Implication: rasterise lies once per hole. On a phone, do a one-step greedy search against an expected-strokes table instead of full value iteration.** [arXiv](https://arxiv.org/pdf/2309.00485).
- **Every Shot Counts / strokes-gained baselines.** Expected strokes E(distance, lie) from smoothed tour data. DataGolf's fairway anchors are 3.109 from 200 yd and 3.156 from 210 yd, and they note data thins out past about 325 yd. [DataGolf](https://datagolf.com/how-much-is-10-yards-worth). A 1-D worked example puts the optimal aim about 4.6 yd away from a short-sided pin, worth about 0.06 strokes per approach. [N. Summers, Optimal Target Strategy](https://neilsummers.github.io/golf/target-selection).
- **Shot Scope MyStrategy** uses the *last 30 shots per club* to draw a dispersion cone, shifted by the average miss, with wind and elevation adjustments. [GolfMagic](https://www.golfmagic.com/node/120022). **Arccos AI Strategy** gives targets with green/red safe and avoid areas and a "score probability" per strategy. Its method is not published. [Arccos](https://eu.arccosgolf.com/pages/ai-strategy).
- **Covariance estimation.** Shrinkage Σ = (1−α)S + α·target (Ledoit-Wolf, OAS) for small n. Robust Minimum Covariance Determinant (MCD) handles outliers. [scikit-learn covariance guide](https://scikit-learn.org/stable/modules/covariance.html).
- **GPS noise.** A smartphone study found about 7-13 m mean horizontal error (RMSE about 7-10 m) in an urban setting. [PLOS One / PMC6638960](https://pmc.ncbi.nlm.nih.gov/articles/PMC6638960/). `coords.accuracy` is a 68%-confidence radius in metres. [MDN](https://developer.mozilla.org/en-US/docs/Web/API/GeolocationCoordinates/accuracy).
- **Rollout** grows with lower spin, shallower descent and firmer turf. [FlightScope](https://flightscope.com/pages/roll-distance). No authoritative per-club numbers were found, so use our own physics model (`physics.js:292`) and learn per-club ratios.
- **Rules of Golf.** Apps that recommend clubs or strategy in real time count as prohibited assistance in competition rounds (Rule 4.3). [MyGolfSpy rules explainer](https://mygolfspy.com/news-opinion/golf-tech-rules-explained-what-you-can-and-cant-use-mid-round/), [USGA Rule 4](https://www.usga.org/content/usga/home-page/custom-search-pages/rules/2019-golf-rules-and-interpretations/pe-rule-4.html). **We need a "Competition mode" that hides the caddie.**

## 4. Algorithms

All distances are in metres internally, and all code is pure functions in a new `caddie.js` (no DOM) so it is testable in Node. Notation: shot i of club c has along/lateral finish (a_i, l_i) **relative to its intended target line**, total T_i, and carry C_i when known.

### 4.1 Carry and total separation (P0)

1. **Per-shot carry source, in order of trust:** launch-monitor label (`actual.carry`, `how:'monitor'`) > tracer with confirmed landing (`raw.carry × corrections.carryRatio`) > tracer estimate > **derived**. Store it as `carry` plus `carrySource`.
2. **Derived carry for GPS-only shots:** C_i = T_i × ρ_c, where ρ_c is the club's carry/total ratio.
   - Physics prior: ρ_c⁰ = `simulate(typicalLaunch(c, f·strength), {firmness: φ}).carry / .total`, where φ = round firmness (soft 0.7, normal 1.0, firm 1.3; set per Round, default normal).
   - Learned: ρ_c = (Σ_j w_j·r_j + k_ρ·ρ_c⁰) / (Σ_j w_j + k_ρ), over shots j with real carry and total, r_j = C_j/T_j clamped to [0.6, 1.0], k_ρ = 5, eyeballed marks weighted 0.5 (the same rule as `corrections()`).
   - If the finish lie is rough, scale the roll part: T_rough = C + 0.5·(T−C). A bunker or green as finish lie leaves T unchanged. Label these "estimate".
3. **Per-club distance estimate** (carry and total separately, D ∈ {C, T}), as conjugate-normal shrinkage:
   μ̂ = (n·x̄_robust + k·μ⁰) / (n + k), with k = 3 (as today) and μ⁰ = physics prior × `strength()`.
   x̄_robust is the mean of "good" shots after the mixture split (4.2.4). Time-weighting uses a half-life of 90 days, and the window is the last 40 full-swing shots per club.
4. **Conditions:** multiply by `playsFactor` (wind and air, existing) and by an elevation factor (1 m up ≈ 1 m longer, a common rule of thumb labelled "estimate"; needs elevation from Course & Play). Lie factors: rough ×0.95 with SD ×1.3, fairway bunker ×0.9, both tunable constants labelled estimates. Firmness changes roll only.

### 4.2 Dispersion ellipse (P1, but P0 needs σ)

1. **Normalised coordinates**, so one pattern transfers across distances: u_i = a_i / T̂_c − 1 (distance error as a fraction of the club's expected total) and v_i = atan2(l_i, a_i) (angle, rad). At distance D the metric covariance is J·Σ·Jᵀ with J = diag(D, D).
2. **Sample estimate**, n ≥ 3: m = mean(u, v), S = Σ(x_i − m)(x_i − m)ᵀ / (n−1).
3. **GPS de-noising.** Each endpoint has σ_g = acc/1.515 per axis (68% radius → 1-D σ). The start and the finish both contribute, so subtract E = diag(2σ_g²/D², 2σ_g²/D²) from S, with a floor of 25% of the prior variance per axis. Skip this for tracer and monitor shots. Without it, a 7 m GPS error adds about ±10 m of fake spread to a 150 m 7-iron.
4. **Mixture for mishits** (Broadie-Ko style). Flag a shot as a mishit if it is tagged top, fat or shank, *or* if its robust Mahalanobis distance d² > χ²₂(0.99) = 9.21 against the median/MAD-scaled fit. Then p̂_mis = (n_mis + 1)/(n + 1/0.08), a Beta prior centred on 8%. Fit Σ_good and μ_good on the rest, and keep the mishit empirical points (or a short-and-wide default: u ~ U(−0.5, −0.15), σ_v ×1.5) for simulation. **Mishits stay in the risk model.** They are only excluded from "how far does it go".
5. **Shrinkage toward a prior pattern:** Σ̂ = (n·S_good + k_Σ·Σ⁰) / (n + k_Σ), with k_Σ = 5 and Σ⁰ = diag(σ_u⁰², σ_v⁰²). σ_u⁰ = 0.09 (as today). σ_v⁰ by skill: beginner 7°, average 5.5°, good 4.5°, elite 3.5°. These are tunable assumptions: DECADE's "about 70 yd wide pattern" is roughly ±3σ at 4-5° for driver. Bias: m̂ = n·m/(n + k_Σ), which shrinks toward no bias.
6. **Ellipse geometry** for a 2×2 Σ = [[a, b],[b, c]] in metres: λ₁,₂ = (a+c)/2 ± √(((a−c)/2)² + b²), and rotation θ = ½·atan2(2b, a−c). Semi-axes r_k = s·√λ_k. In 2-D the "1σ" contour (s = 1) holds only 39%, so **draw s = 1.515 (68%) and s = 2.448 (95%)** and label them "about 2 in 3 shots" and "about 19 in 20 shots". Centre = target + bias.
7. **Sample-size gating** (SE of an SD ≈ σ/√(2(n−1)): 38% at n=5, 27% at n=8, 16% at n=20):
   - n < 3: prior only. Label "Typical for your level", grey and dashed.
   - 3 ≤ n < 8: blended. Label "Early read: n shots", hatched.
   - n ≥ 8: "Your pattern: n shots", solid. Hazard percentages are shown only at this level. Below it, show the risk band ("low / some / high").
   - n ≥ 20: robust mixture split enabled (before that, only tagged mishits count as mishits).
   - Sparse clubs borrow strength: Σ⁰ for a club with n < 8 is the loft-interpolated pattern of its neighbours that have n ≥ 8 (angle σ is roughly smooth in loft), not just the skill prior.

### 4.3 Expected-score Monte Carlo (P1)

Inputs: start position p₀ and lie, pin, a **lie raster** for the hole, the **shared SG baseline** E(d, lie), and per-club (μ̂, Σ̂, p̂_mis, ρ_c, roll σ).

1. **Lie raster, once per hole.** Use 2 m cells over the hole's bounding box plus 40 m (a 550×120 m hole is about 16.5k cells, Uint8Array). Paint by the shared `LIE_PRIORITY` exported from `geo.js` (see `docs/ROADMAP.md` 3.2), so the raster and `lieAt` agree. Polygon fill uses scanline even-odd. Cache it with the HoleGeometry version. Lookup is O(1).
2. **Samples** use a seeded PRNG (mulberry32, seed = hash(holeId, round(p₀, 1 m), geometryVersion)) and Box-Muller. Draw z₁..z_N ~ N(0, I₂) and u_mix ~ U once, and **reuse them for every candidate** (common random numbers). Ranking is then stable and repeatable, and differences between candidates have far lower variance than the individual estimates.
3. **For candidate (club c, aim point t):** D = |t − p₀|. The carry point is the target frame offset by D·(m̂ + L·z), where L = chol(Σ̂_good), or a mishit draw if u_mix < p̂_mis. Then:
   - If the carry cell is a **penalty area**: cost = 1 + 1 + E(d(drop), lie_drop). The drop is the last non-penalty cell on the segment p₀→carry point, backed off 2 m. lie_drop = rough (Rule 17 back-on-line or lateral relief, simplified).
   - Otherwise roll along the same heading by R = (1/ρ_c − 1)·C·g(lie), with g: green 0.6, fairway 1.0, rough 0.4, bunker 0. Walk the raster along the roll path and stop early at a bunker or penalty cell.
   - Final cell **OB**: cost = 1 + 1 + E(d(p₀), lie₀) (stroke and distance). **Penalty**: as above. Otherwise cost = 1 + E(d(final, pin), lie(final)). Trees/recovery cost uses E(d, 'recovery').
   - Score(c, t) = mean(cost). SE = sd(cost)/√N. Also P(penalty), P(OB), P(green or fairway), and mean distance left.
4. **Search grid.**
   - *Approach:* clubs whose 95% carry interval overlaps [d−30, d+20] (usually 2-4 clubs). Aim points on a 9×5 grid: lateral −24..+24 m in 6 m steps, along −12..+12 m in 6 m steps about the pin, with points off the green allowed. Then refine ±3 m around the best.
   - *Tee/layup:* clubs flagged as tee clubs (driver, woods, hybrids, up to 2 long irons). Aim bearings −12°..+12° in 1.5° steps about the hole line's first segment (17 per club). Along distance = the club's own μ̂ (you do not "aim shorter" with a driver).
   - **Two stages:** N = 256 for all candidates, then N = 2048 for the top 4. Report the winner only if score_2 − score_1 > 2·SE_diff (paired, so the CRN pays off) **and** > 0.03 strokes. Otherwise say "about equal" and prefer the golfer's most-used option.
5. **Compute budget.** Worst case is about 6 clubs × 45 aims × 256 + 4 × 2048 ≈ 77k samples. Each sample costs about 2 Box-Muller (amortised, shared), 1 Cholesky multiply, a roll walk of ≤ 15 cells and 1 baseline lookup (a 2-D table with linear interpolation). That is about 0.3-0.5 µs per step in modern mobile JS, so **under 50 ms target on a mid-range phone**, plus raster build under 30 ms once per hole. Run it in a module Worker (PR 7 already adds a worker pattern), with a 200 ms timeout that falls back to the P0 recommendation. Precompute when the hole changes and when the golfer moves more than 10 m.
6. **Objective.** The default is risk-neutral (minimum expected strokes), as in Broadie and in Stauffer and Guillot. An optional "safer" setting minimises E + λ·P(score ≥ par+2), with λ = 0.5. This is an owner decision.

### 4.4 P0 recommendClub without geometry

When no green polygon or hazards exist, score each club with the **same baseline** by 1-D Monte Carlo against the pin: sample total (or carry when `carryNeeded`, for example over water or to an elevated green) from (μ̂, σ̂) plus the mishit mixture, then cost = 1 + E(|finish − pin|, green if within 10 m else 'fringe/rough'). This replaces `sqrt(miss² + sd²)`, which ignores that long-and-short costs are asymmetric. Ties within 0.03 strokes are flagged "between clubs" (for example "8-iron smooth or 9-iron full"). If the baseline is not yet available, fall back to today's RMS score (keep it as `rankByRms`).

### 4.5 Tee strategy

This is a thin wrapper on 4.3 with the tee club set. Output per club: expected strokes (Δ against the best), P(fairway), P(penalty+OB), mean distance left, and the "landing corridor width" (fairway polygon width perpendicular to the line at μ̂_total, from the raster). The miss pattern enters through m̂ (bias) and Σ̂ (shape), so a slicer's ellipse shifts right and the aim search moves left on its own. Text is generated from the numbers, for example: "3-wood: 0.11 fewer strokes; driver puts water in play on 14% of swings."

## 5. Inputs from other areas

| From | Needed | Notes |
|---|---|---|
| **Stats (strokes gained)** | `expected.js`: `expectedStrokes(lie, distM, { level })` for lies tee, fairway, rough, sand, recovery, green, plus handicap bands | **The SG baseline must be ONE shared module.** Caddie strategy and SG stats must read the same table. Two tables would make "the caddie saved you 0.2" disagree with SG reports. Stats owns its contents and licensing, and Caddie only imports it. Caddie needs it monotone in distance and defined 0-600 m. |
| **Course & Play** | HoleGeometry with typed polygons: green, fairway, tee, bunker, `penalty` (red/yellow, incl. `natural=water`), **`ob`** (from `golf=out_of_bounds` / course boundary), trees, optional rough. Plus pin, tee positions, `geometryVersion` and elevation samples | No OB data today means strategy will **under-warn**. Each hole's geometry needs a completeness flag (`hasOB`, `hasPenalty`). |
| **Course & Play (shot entry)** | `lie` at the start of every shot, intended `target`, GPS `acc` at start and end | Target defaults: the accepted caddie target, else the pin when d < 250 m, else the fairway centreline point at μ̂. |
| **Tracer** | `carry`, `carrySource`, landing confidence | Feeds ρ_c and normalised dispersion directly, with no GPS de-noise needed. |
| **Data/Sync** | Shot fields below; ClubStats is derived and never synced | |

## 6. Data model changes (shared vocabulary)

- **Shot** (extend): `id, roundId, holeNo, seq, club, lie, start, end, carry?, total, result tags, penalty, source: gps|tracer|manual, createdAt, updatedAt, deleted`. Caddie adds:
  - `target {lat,lng}` and `targetSource: caddie|pin|user|centreline`. This is the fix for pin-line lateral bias.
  - `startAcc`, `endAcc` (m, from `coords.accuracy`).
  - `carrySource: monitor|tracer|calib|derived`.
  - `endLie` (derived from the raster, cached).
  - `rec?: { clubId, target, expStrokes, alt:[{clubId, expStrokes}], model:'caddie@1', seed }`. This snapshots what the caddie advised and lets us measure "followed vs ignored" and calibrate.
  - Legacy migration: `target` = pin when the shot has a hole with a pin, else null. Legacy shots get a `legacyAim:true` flag and are down-weighted (w = 0.5) in lateral stats.
- **ClubStats** (derived, cached in memory per `shots` hash, never persisted): `{ clubId, n, nCarry, carry:{mean,sd}, total:{mean,sd}, rho, bias:{u,v}, cov:[[a,b],[b,c]] (normalised), pMis, level: model|early|yours, window, computedAt }`.
- **Club**: add `teeClub: bool` (defaults: driver, wood, hybrid) and optional `carryOverride` (the golfer's own known carry, treated as a prior worth k = 5 shots).
- **Round**: `firmness: soft|normal|firm`, `competition: bool` (hides the caddie).
- **HoleGeometry**: as in section 5, plus `completeness`.
- **User.settings**: `handicapBand` (for the baseline), `caddieRisk: neutral|safer`.

## 7. Service interfaces (`caddie.js`, pure)

```js
// all take a snapshot ctx = { clubStats, baseline, settings } so they are pure and testable
recommendClub(ctx, distanceM, conditions)   // conditions: { env, lie, elevDeltaM, firmness, carryNeeded }
  -> [{ clubId, carry, total, sdAlong, sdLat, expStrokes|null, gapM, level, label }]  // sorted
dispersion(ctx, clubId, distanceM?)
  -> { n, level, label, bias:{along,lat}, cov:[[..]], ellipses:{ p68:{rx,ry,rotDeg}, p95:{...} }, pMis }
bestTarget(ctx, hole /*HoleGeometry*/, lie, pos, { mode:'approach'|'tee', seed?, budgetMs? })
  -> { best:{ clubId, target, expStrokes, se, pPenalty, pOB, pGood, leftM },
       alternatives:[...], tie:boolean, completeness, seed, ms }
teeStrategy(ctx, hole, teePos) -> bestTarget(..., { mode:'tee' }) restricted to teeClubs
buildLieRaster(hole, cellM=2) -> { w, h, origin, cell, data:Uint8Array, lieAt(latlng) }
```

`learn.js` keeps `clubStats`, `expected` and `corrections`. `recommend()` becomes a thin adapter over `recommendClub` so existing callers keep working.

## 8. UX

- **One tap.** The caddie chip already exists (`ui-play.js:186`). It becomes `8i · 142 carry` with a confidence glyph (`○` model, `◐` early, `●` yours). Tapping it opens the sheet *and* draws the ellipses on the map. "Use" pre-fills the log sheet club **and records `target`**.
- **Map overlay.** The top club's 68% ellipse is filled and the 95% ellipse outlined. The runner-up is outlined only. Ellipse segments that cross penalty or OB turn red, with a pill such as "Water 9%". A draggable aim marker recomputes on drop (worker, under 100 ms) and shows "+0.08 strokes vs best".
- **Tee card.** A 3-row table (Driver / 3W / Hybrid): Δ strokes, fairway %, trouble %, left to pin. The winner is highlighted. On a tie it says "about equal: hit what you trust".
- **Confidence wording.** Never show more than whole metres or yards or 2 decimals of strokes. Show percentages only at level "yours" and round them to 5%.
- **Competition mode** toggle on round start (Rules 4.3): this hides club and strategy advice but keeps distances.

## 9. Honesty and labelling rules

1. Every recommendation names its basis: "Your 23 shots", "Early read: 5 shots", or "Typical for an average golfer, not your data".
2. Hazard probabilities need ≥ 8 shots with that club **and** a hole with `completeness.hasPenalty`. Otherwise use words ("water in play").
3. If the hole has no OB mapped: "OB not mapped on this hole: check the course."
4. Carry derived from total says "carry ≈ (estimated from roll)". Measured carry says "carry (tracked)".
5. Strategy differences under the tie threshold are never presented as a recommendation.
6. Strokes-gained figures cite the baseline band ("vs 10-handicap baseline").
7. Partial swings, putts and penalty drops never enter club stats. Mishits enter risk, not distance.
8. The caddie can say "I don't know": no pin, no GPS fix better than 15 m, or a Worker timeout fall back to the plain distance list.

## 10. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| GPS noise inflates dispersion (about 7-10 m per fix) | Short clubs look wildly inconsistent, so the caddie gets over-conservative | Store `acc`. Subtract 2σ_g² (4.2.3). Prefer tracer/monitor points. Require `acc ≤ 15 m` for lateral stats. |
| Lateral measured from the pin line, not the target (current code) | Bias and spread are polluted by deliberate aim | New `target` field. Down-weight legacy shots. |
| Small samples | Noisy ellipses, false hazard %s | Shrinkage with k_Σ = 5, gating at 3/8/20, neighbour-loft borrowing, ties suppressed. |
| Mis-tagged clubs | One 6i logged as 9i wrecks the 9i stats | Flag shots with d² > 9.21 for this club but < 2 for an adjacent club: "Was this a 6-iron?" One-tap fix. Exclude until answered. |
| Dropping mishits (current code) | Expected scores too optimistic near hazards | Mixture model (4.2.4). |
| OSM geometry incomplete (no OB, missing water) | Overconfident strategy | `completeness` flags. Rule 9.3. Course & Play user editing. |
| Tour-derived baseline used for amateurs | Wrong trade-offs (amateurs lose more from rough and sand) | Handicap-banded baseline from Stats. Owner decision on the data source. |
| Phone compute or battery | Laggy UI | Worker, CRN two-stage search, raster cache, recompute only on hole change or a 10 m move. |
| Rules of Golf 4.3 | Users penalised in competitions | Competition mode, plus a disclosure on first use. |
| Over-precision | Erodes trust | Rounding rules (section 8), confidence glyphs. |

## 11. Test plan (`golf-tests/caddie.test.mjs`, all deterministic)

- **PRNG:** mulberry32(seed) gives a fixed first 5 values. Box-Muller mean and SD are within 0.02 over 1e5 samples.
- **Ellipse math:** golden Σ = [[4,0],[0,1]] gives rx = 2·1.515, ry = 1.515, θ = 0. Σ = [[2,1],[1,2]] gives θ = 45°. Coverage check: 20k Gaussian samples have 68 ± 1% inside p68 and 95 ± 0.6% inside p95.
- **Shrinkage:** n = 0 returns the prior exactly. n = 200 lands within 5% of the sample. GPS de-noise: synthetic shots with true σ_lat = 6 m plus 7 m endpoint noise recover 6 ± 1.5 m at n = 200.
- **Mixture:** 30 good shots plus 3 tops: distance mean unchanged by more than 1 m, and p̂_mis ≈ 0.1.
- **Carry:** for a club with 10 monitor shots at ratio 0.9, ρ_c → about 0.9. With none, ρ_c equals the physics ratio, and firm > normal > soft roll.
- **Golden strategy cases** (synthetic HoleGeometry in local metres, fixed seed):
  1. Water left of the green, symmetric pattern: best aim is shifted right, E(best) < E(pin), P(water at pin aim) > P(water at best aim).
  2. A slicer (bias +5°) on a fairway with OB right: the aim moves left of centre.
  3. A 380 m par 4 with water crossing at 230-250 m carry: driver (μ 240) loses to 3W (μ 215). Remove the water and driver wins (DECADE default).
  4. No hazards, wide fairway: the longest club wins, and the result is a tie flag when gaps are < 0.03.
  5. OB cost check: a 100% OB pattern costs exactly 2 + E(p₀).
- **Determinism:** the same inputs give an identical `best` across 3 runs, and a different seed changes E by less than 2·SE.
- **Performance:** a benchmark asserts bestTarget on the case-3 geometry runs in under 150 ms in Node CI (phone budget about 3× CI).
- **Regression:** existing `learn.test.mjs` keeps passing. `recommend()` adapter ordering matches the old ordering when no baseline is injected.

## 12. Milestones

| # | Deliverable | Depends on | Size |
|---|---|---|---|
| M1 | `caddie.js` core: PRNG, ellipse math, shrinkage, mixture, carry ρ_c, plus tests | none | S |
| M2 | Shot fields `target`, `startAcc/endAcc`, `carrySource`, `rec`; migration; log sheet records the target | Data model agreement, Course & Play shot entry | S |
| M3 | P0: `recommendClub` with carry/total, conditions, confidence labels; caddie chip and sheet; competition mode | M1, M2 (baseline optional, RMS fallback) | M |
| M4 | Lie raster + `bestTarget` Monte Carlo in a Worker; golden cases | M1, Course & Play typed geometry, **shared `expected.js`** | M |
| M5 | Map ellipses, hazard overlap pill, draggable aim | M4 | M |
| M6 | Tee strategy card | M4, M5 | S |
| M7 | Calibration loop: log `rec` against outcome, report "caddie followed: avg SG" in Stats | M4, Stats SG | S |

## 13. Owner decisions needed

1. **Baseline source:** licensed amateur expected-strokes data, our own fit to published tour curves plus handicap offsets, or a crowd-sourced table later? (Shared with Stats.)
2. **Risk objective:** pure expected strokes (default), or offer a "safer" mode?
3. **Competition mode** default and wording (Rule 4.3).
4. **Legacy data:** down-weight pre-`target` shots (proposed) or reset dispersion history?
5. **Default angle priors by skill** (7° / 5.5° / 4.5° / 3.5°): accept as tunable assumptions, or wait for real data?
