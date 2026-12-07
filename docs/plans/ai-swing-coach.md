# Plan: AI Swing Coach

Phase 1 research and plan. Author: research agent, 2026-12-07. Status: draft for owner review. No app code changed.
Base: `docs/AUDIT.md` (Phase 0). Line refs are `public/golf/js/file:line`.

## 1. Goals and scope

The goal is a coach that is honest about what it knows. It turns logged and tracked ball flights into a likely cause and one or two drills. It then spots repeated patterns, and later adds on-device swing video analysis and launch-monitor data.

| Tier | Feature | Outcome |
|---|---|---|
| P0 | Ball-flight tips | Each logged miss (slice, hook, push, pull, fat, thin, top, plus shank, sky, toe, heel) gets a likely cause (face/path, low point, posture) and 1-2 drills, correct for left- and right-handed golfers. Tracer start line and curve split push-slice from pull-slice. |
| P1 | Pattern detection | "You've sliced 7 of your last 10 drives. Most likely cause: face open to path." Uses fixed windows, minimum samples and graded confidence wording. |
| P2 | Pose analysis | On-device body pose from a recorded clip gives posture, tempo, head/hip movement and an estimated hand path, every value labelled as an estimate. |
| P2 | Stacked overlays | Compare swings over time with impact-aligned ghosts and a consistency score for the estimated hand path. |
| P2 | Launch-monitor import | CSV import (TrackMan, Garmin R10, Rapsodo MLM2PRO, FlightScope Mevo+, Bushnell) brings in real club path and face angle. |

Out of scope: club-head tracking from video, 3-D reconstruction, a cloud video store, and a native app. Apple Vision is covered only as a future native option.

## 2. Current state

- **`tips.js:36-123` `TIPS`**: 11 faults, each with `title`, `what` (cause) and `fixes[]`. The copy follows the new ball-flight laws (`tips.js:1-2`). Gaps:
  - Copy is written for a right-hander ("away from you", "across your body") apart from push/pull's lead/trail wording. Nothing reads `settings.hand`.
  - There are no compound shapes (push-slice, pull-hook and so on). A pull-slice and a push-slice get the same "slice" text, although their fixes are opposite (path versus face).
  - Drills are mixed into `fixes[]` as prose. There are no ids, so nothing can be scheduled, tracked or marked as done (AUDIT section 5: push has no explicit drill).
  - There are no per-shot tips. Tips only show as group insights on the Coach tab (`ui-bag.js:72-83`).
- **`tips.js:8-19` `classifyShape(hla, curveM, carryM, hand)`**: mirrors for left-handers and has thresholds of start ±3° and curve 3.5% / 9% of carry. **Bug or gap:** the tracer calls it with `curveM = 0` (`ui-track.js:160`), so measured curve is never used, even when `fit.measured.axis` is true. `sim.curve` exists (`physics.js:90`).
- **`tips.js:22-34` `classifyContact`**: uses ball speed and launch angle compared with `typicalLaunch` to classify top, sky, fat and thin. It is a guess, because fat and thin are close in ball data.
- **`tips.js:128-175` `insights()`**: last 40 shots, grouped by club type. A fault fires at 2 or more hits and 25% or more of the group. It also reports lateral bias (5 or more shots), distance spread and gapping. There is no recency window, no handedness, and no context split (range versus course). Wording is "N of your last M". Gapping evidence is always shown in yards (`tips.js:171`).
- **Tracer measurability (`fit.js:97-102`)**: `hla` (start direction) is measured only in DTL with 2 or more obs. Spin axis (curve) is measured only in DTL with 8 or more obs over more than 0.7 s. Face-on measures neither left nor right. Where not measured, the shape tag drives `spinAxis` and `hla` (`ui-track.js:165-169`).
- **Shot model (AUDIT section 4)**: one `shape` and one `contact` string, `source: 'camera'|'manual'`, `lie` always null. There is no club data, video or pose. Ids are `uid()`. There is no `updatedAt` or tombstone.
- **No pose, video storage, launch-monitor import or LLM exists.** Frames are discarded after analysis (`capture.js:8-20`).

## 3. Research basis

- **New ball-flight laws.** Face angle sets about 85% of start direction with a driver and about 75% with irons, and less as loft rises. Curvature comes from the face-to-path difference, and the ball curves away from the path ([GolfWRX, new ball-flight laws](https://www.golfwrx.com/251459/use-the-new-ball-flight-laws-to-understand-your-tendencies/)). Face angle is "the most important number when determining the starting direction" ([TrackMan, face angle](https://www.trackman.com/blog/golf/what-is-face-angle)). Definitions follow [TrackMan parameters](https://support.trackmangolf.com/hc/en-us/articles/5089892383515-TrackMan-Data-Parameter-Definitions) and [Titleist club path](https://www.titleist.com/learning-lab/performance/golf-club-path). Off-centre strikes (gear effect) break this rule, so toe or heel contact must lower our confidence.
- **Fat, thin and top come from low-point control.** The cause is where the low point sits, not effort: the hips slide away, the head drifts, or the ball is too far back. Drills: lead-side setup, and a rod by the trail ear for head and hip control ([GOLFTEC](https://golftec.com/blog-posts/how-to-stop-hitting-fat-shots-thin-shots), [GOLFTEC low-point drill](https://www.golftec.com/blog/2017/06/drill-avoid-fat-golf-shots/), [MyGolfSpy setup](https://mygolfspy.com/the-setup-adjustment-that-fixes-thin-and-fat-iron-shots/)).
- **Tempo.** TPI times from video with Kinovea at 120 fps or more (240 is better) and a shutter of 1/1000 s. Tour backswing averages 847 ms and downswing 233-296 ms, a ratio of about 3:1 (TPI database 3.2) ([TPI](https://www.mytpi.com/articles/biomechanics/measuring-the-timing-of-the-golf-swing-from-video)). At 30 fps a 270 ms downswing is about 8 frames, so a ±1-frame event error alone moves the ratio by about ±0.4. At 60 fps it is about ±0.2.
- **Pose on the web.**
  - MediaPipe Pose Landmarker (`@mediapipe/tasks-vision`, WASM/WebGL) has lite, full and heavy float16 models, 33 landmarks plus world landmarks in metres, and IMAGE/VIDEO modes ([Google AI Edge](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker?hl=en)). The code is Apache 2.0. Check the model-bundle licence and sizes (roughly 3-30 MB for lite to heavy) at vendoring time.
  - TF.js MoveNet has 17 keypoints. Lightning runs at 51 fps and Thunder at 43 fps on an iPhone 12 (WebGL), but Thunder drops to 12 fps on a Pixel 5 ([TF blog](https://blog.tensorflow.org/2021/05/next-generation-pose-detection-with-movenet-and-tensorflowjs.html?hl=de)). BlazePose in TF.js is the same model family as MediaPipe ([TF blog](https://blog.tensorflow.org/2021/05/high-fidelity-pose-tracking-with-mediapipe-blazepose-and-tfjs.html)).
  - A 2026 study used MediaPipe Pose (DTL) for over-the-top (AUC 0.975) and early extension (AUC 0.911), but needed a **separate fine-tuned YOLO club-head detector**. It notes that 2-D DTL foreshortens hip rotation, that pose models do not see the club, and that 56 clips were dropped for poor hip tracking ([arXiv 2611.11515](https://arxiv.org/pdf/2611.11515)).
  - Apple Vision 3-D body pose is native only ([WWDC23](https://developer.apple.com/videos/play/wwdc2023/111241/)).
- **Launch-monitor exports.**
  - TrackMan: CSV from TPS Shot Analysis ([TrackMan support](https://support.trackmangolf.com/hc/en-us/articles/12985883274139-Shot-Analysis-How-To-Export-A-CSV-File-From-TPS)).
  - Garmin R10: CSV from the Garmin Golf app. Ball speed, launch and direction are measured; club path and face are *calculated* ([guide](https://shotmetrics-landing.pages.dev/resources/garmin-r10-csv-export), [forum](https://forums.garmin.com/outdoor-recreation/golf/f/approach-r10/271553/golf-sim-sessions-data-export)).
  - Rapsodo: CSV from Rapsodo Cloud. Face is calculated. The MLM2PRO club path and attack angle are Premium features ([guide](https://shotmetrics-landing.pages.dev/resources/rapsodo-csv-export), [PlayBetter](https://www.playbetter.com/blogs/golf-tech-news/rapsodo-mlm2pro-adds-club-path-and-angle-of-attack)).
  - FlightScope: "Export To CSV" on myflightscope.com. Exports club name but not club type ([guide](https://shotmetrics-landing.pages.dev/resources/flightscope-csv-export), [parameters](https://flightscope.com/pages/flightscope-data-parameters)).
  - Bushnell Launch Pro: club data is a paid unlock ([Bushnell](https://bushnellgolf.com/lp-club-versus-ball-enabled)). Export path unconfirmed.
  - **No public consumer APIs.** The Garmin Golf Premium API is partner-only with a licence fee ([Garmin](https://developer.garmin.com/golf-api/overview/)). TrackMan offers no public golf API (its Data API is baseball). Exact column headers are not documented publicly, so **real sample files are needed**.
- **LLM cost (Anthropic list prices, cached 2026-11).** A ~1.5k-token prompt with a ~250-token reply costs about **$0.011 on `claude-opus-5-5`** ($4/$20 per MTok), about **$0.0055 on `claude-sonnet-5-5`** ($2/$10) and about **$0.0003 on `claude-haiku-5-5`** ($0.10/$0.50). The skill default is Opus 5.5. A cheaper tier is the owner's call.

## 4. P0 tip engine

### 4.1 Miss taxonomy (two axes plus contact)

Replace the single `shape` string with **start × curve** (each `L|S|R` relative to the target, mirrored to lead and trail by `hand`). Keep the legacy `shape` as a derived value.

| start \ curve | curve to lead side | none | curve to trail side |
|---|---|---|---|
| **trail side** | push-draw/hook (`push_hook`) | `push` | `push_slice` |
| **on line** | `draw` / `hook` | `straight` | `fade` / `slice` |
| **lead side** | `pull_hook` | `pull` | `pull_fade` / `pull_slice` |

For a right-hander, lead side = left and trail side = right. For a left-hander, the screen labels are swapped. Results are stored as `flight` (`slice|hook|push|pull|push_slice|pull_hook|...`) plus `contact[]` tags `fat|thin|top|shank|sky|toe|heel` (fat = chunk). Curve magnitude: fade/draw below 9% of carry, slice/hook at or above it (`tips.js:15`).

### 4.2 Cause model

Inputs are `startDir` (deg, +right) and `curve` (m, +right). They are mirrored first, so + always means trail side. Let `k = 0.85` for driver/wood and `0.75` for irons, falling to `0.65` for wedges (an assumption labelled in code). The engine infers only **signs and rough relationships**:

- `face_rel_target ≈ startDir` (dominant term).
- `face_to_path` sign = curve sign (curve to trail side means face open to path).
- `path_rel_target ≈ face − face_to_path`. It is reported only as "likely out-to-in / in-to-out / neutral", **never as a degree value**.

| Pattern (handed) | Likely face | Likely path | Primary fix category |
|---|---|---|---|
| pull_slice | about square or closed to target, open to path | out-to-in (over the top) | **path** |
| push_slice | open to target, open to path | about neutral | **face** (grip, release) |
| slice, on line | slightly open | out-to-in | path then face |
| pull_hook | closed to target and to path | about neutral | **face** |
| push_hook | open or square to target, closed to path | in-to-out, excessive | **path** |
| push / pull (straight) | matches path | in-to-out / out-to-in | alignment, ball position, path |
| fat / thin / top | n/a | n/a | **low point** (pressure forward, ball position, head and hip stability). Top adds posture (early extension, standing up). |
| shank / heel / toe | n/a | n/a | strike location. Lower confidence in any face/path inference on that shot (gear effect). |

**Confidence per shot:** `measured` if the tracer measured both hla and axis, or a launch monitor supplied face and path. `partial` if only the start line was measured. `tag` if the user tagged it.

- A tagged "slice" with no start line gives the generic slice tip plus the question "Did it start left or right?" (one tap), which upgrades it to pull_slice or push_slice.
- With launch-monitor `clubPath` and `faceAngle`, the engine uses the real numbers and says so.

### 4.3 Drill library schema

Move drills out of `TIPS` into `coach/drills.js` (one library, also used by Stats practice plans). Each one is `Drill`:

```js
{ id: 'headcover-outside', title, category: 'app', sub: 'path', fixes: ['path_out_to_in'], misses: ['pull_slice','slice','pull'],
  clubs: ['driver','wood','iron'], level: 'beginner|any', minutes: 5, equipment: ['headcover'],
  steps: ['…'], cue: 'Miss the headcover', success: 'Ball starts right of target and draws back',
  source: { name: 'GOLFTEC', url: '…' }, reviewedBy: null }
```

Cause keys: `face_open`, `face_closed`, `path_out_to_in`, `path_in_to_out`, `low_point_behind`, `low_point_high`, `posture_early_ext`, `strike_heel`, `strike_toe`, `alignment`, `ball_position`.

`tipsFor()` picks at most 2 drills, ranked by cause match, then club, then the user's not-yet-tried drills. All copy uses lead and trail wording plus the handed L/R words. The seed library is about 20 drills from the existing `TIPS` text, with a cited source for each. **A teaching pro should review it** (owner decision).

### 4.4 Fix the tracer gap

In `ui-track.js:160`, pass `sim.curve` and `sim.carry` to `classifyShape` when `m.axis` is true. Store `startDir = L.hla` (when `m.hla`) and `curve = sim.curve` (when `m.axis`) on the shot. Otherwise leave them `null`, never 0.

## 5. P1 pattern detection

- **Windows.** The last 10 and last 20 non-deleted full swings **per club group** (Driver, Woods/Hybrids, Long irons 2-5, Short irons 6-9, Wedges), plus the last 30 days. Range and course are separate (`source` / roundId), with a combined view when both are thin.
- **Minimum samples.** Nothing below n=5 in a group. "Pattern" from n≥5 when count≥3 and rate≥40%. A "most likely cause" line only from n≥8 and Wilson 80% lower bound ≥30%.
- **Confidence wording.**

  | Level | Rule | Wording |
  |---|---|---|
  | strong | n≥10, rate≥60%, ≥50% of those shots have `measured|partial` start/curve or launch data | "Most likely cause: …" |
  | moderate | n≥8, Wilson-LB≥30% | "A common cause is …" |
  | weak | n≥5, count≥3 | "Early sign: … Log a few more to confirm." |

  Always show the count ("7 of your last 10 drives"), the window, and what the evidence is ("from your tags" / "3 tracked with start line").
- **Cause aggregation.** Sum the per-shot cause votes (section 4.2), weighted measured 1.0 / partial 0.7 / tag 0.4. The top cause must beat the second by ≥1.5× to be named. Otherwise give two candidates. If pull_slice and push_slice are both common, say "path and face both vary" and lead with strike and setup.
- **Other patterns.** Directional bias and distance spread (existing), contact trend (fat% rising), improvement ("slices down from 7/10 to 3/10 since you started drill X"), and a front-9 versus back-9 / late-round split once n≥20.
- **De-duplication.** One insight per group and cause. Suppress a cause the user dismissed for 14 days. Fix the gapping units bug (`tips.js:171`).

## 6. P2 pose pipeline (on-device only)

- **Library.** MediaPipe `@mediapipe/tasks-vision` Pose Landmarker **lite** by default, with **full** as an option on capable devices. Vendor the WASM and `.task` files under `public/golf/vendor/mediapipe/` (no CDN), so it works offline and sends no video. Run in a module Worker (PR 7 adds the worker pattern) in VIDEO mode over the **recorded clip**, not live. MoveNet Thunder is the fallback if the WASM bundle is too heavy on iOS.
- **Capture guidance.** Tripod at hip height, DTL (camera on the hand line) or face-on, whole body in frame, 60 fps minimum and 120/240 slow-mo preferred (imported via `framesFromVideo`, `capture.js:120`), good light for a fast shutter.
- **Frames.** Process every frame between address and finish (about 2 s). Cap at 240 frames and downscale to about 256-px model input. Keep `poseFrames` as compact JSON (33 × [x,y,z,vis] float16 → about 50 KB per swing).
- **Event detection** from the wrist track: address (still), takeaway start, top (wrist height maximum and direction reversal), impact (the tracer's `findImpact` frame when available, `detect.js:469`, otherwise the wrist low point), finish.
- **Metrics and labels.**

  | Metric | View | Label | Notes |
  |---|---|---|---|
  | Tempo ratio (backswing:downswing), total time | any | estimate ±(1 frame / fps) | Show the error bar. Hide the ratio below 60 fps. |
  | Head sway / lift (px → % of torso length) | face-on / DTL | estimate | The most reliable metric (slow-moving landmarks). |
  | Spine-angle change, hip depth (early-extension proxy) | DTL | estimate | Hip landmarks are noisy, so require visibility ≥0.6. |
  | Lateral hip slide | face-on | estimate | |
  | Shoulder / hip turn proxy | face-on | rough estimate | 2-D width ratio, not degrees. Foreshortening. |
  | Lead-arm bend at top | DTL / face-on | estimate | |
  | Estimated **hand** plane / hand path | DTL | estimate, "hands, not club" | Angle of the wrist path to the ground and its shape (over the top = hands outside the backswing line early in the downswing). **Club path is not measured.** |
- **Limits.** 2-D only. The club is not tracked. Wrists blur and drop out in the downswing at 30/60 fps, so frames with visibility <0.5 are masked and interpolated across no more than 2 frames, otherwise the metric is suppressed. The camera must be square to the target line.
- **Linking to tips.** Pose metrics can only *support* a ball-flight cause ("your hands moved outside the backswing line, consistent with an out-to-in path"). They never set `clubPath`.

## 7. P2 stacked overlays

- **Storage.** The `SwingVideo` blob goes in IndexedDB or OPFS (not localStorage, AUDIT section 7), kept on device. The user sets a retention cap (default 30 clips or 500 MB) and a "keep" pin. Request `navigator.storage.persist()`.
- **Alignment.** Time-align on impact (and optionally top). Spatially normalise by address hip centre and torso length.
- **Views.** A ghost polyline of the wrist path for N selected swings. Side-by-side or onion-skin of two clips at an adjustable speed.
- **Consistency.** DTW distance between normalised hand paths, plus the SD of the tempo ratio and head movement over the last N swings. Label it "swing-to-swing consistency (estimated from body landmarks)".

## 8. P2 launch-monitor import

- **Parser.** `lm-import.js`, pure and testable:
  1. Sniff the delimiter, encoding and BOM, and skip metadata or preamble rows (TrackMan and FlightScope add these).
  2. Match headers to a **vendor profile** through an alias table (case- and space-insensitive).
  3. Detect units from the header or suffix (mph or m/s, yd or m).
  4. Parse direction strings like `"3.2 R"` / `"L 1.5"` into signed degrees (+right).
  5. Map rows to `Shot`.
- **Profiles.** `trackman` (TPS CSV), `garmin_r10`, `rapsodo_mlm2pro`, `flightscope_mevo` (portal CSV), `bushnell_lp`, plus a `generic` mapping UI for anything unknown. The profile carries `measuredFields` (for example the R10 has face and path as *calculated*), which become `clubData.quality = 'measured'|'vendor_calculated'`.
- **Mapping.**

  | Vendor field | Shot field |
  |---|---|
  | Club / Club Type | `club` (fuzzy match to the bag; else prompt) |
  | Ball Speed, Launch Angle, Launch Direction, Spin, Spin Axis | `launch{ballSpeed,vla,hla,spin,spinAxis}`, `startDir = launch direction` |
  | Club Path, Face Angle, Face to Path, Attack Angle | `clubPath`, `faceAngle` (+right/open for a right-hander, mirrored for a left-hander), `faceToPath`, `attackAngle` |
  | Carry, Total, Side/Offline (carry side minus start offset) | `actual{carry,total,lateral}`, `curve` |
  | Date/Time | `createdAt`; `source:'launch_monitor'`, `sourceDevice` |

  Rows land in a range session (`roundId: null`). They also feed `corrections()` as monitor-grade labels (`how:'monitor'`, weight 1.0, `learn.js:128`).
- **APIs.** None public. Garmin is partner-only with a fee, so deferring it is an owner decision. TrackMan is CSV only.
- **Privacy.** Parse locally. Files never leave the device.

## 9. LLM option (optional phrasing layer)

- **Recommendation: rules first.** The rule engine decides the miss, cause, confidence and drill ids. An LLM may only **rephrase** that structured result into friendlier text or answer a follow-up, under a system prompt that forbids new causes or numbers. Output is checked against the allowed drill ids and causes, and falls back to rule text on any mismatch, timeout or offline state.
- **Server needed.** No backend exists today, and a static PWA cannot hold an API key. It needs a small proxy (for example a Vercel function in the host Next app or a Cloudflare Worker) with:
  - the key in env vars;
  - per-user/device rate limits (for example 20 calls a day);
  - auth once accounts exist (until then a signed device token plus abuse limits);
  - request size caps and no logging of bodies;
  - a kill switch.
- **Payload.** Only an anonymised insight JSON: miss counts, cause, drill ids, handedness, skill band. **No video, images, GPS, course or name.** Disclose this and make it opt-in.
- **Model and cost.** Default `claude-opus-5-5` (about $0.011 per coaching blurb). `claude-haiku-5-5` is about $0.0003 if the owner chooses cost over quality. Cache the static system prompt (prompt caching). Cache outputs per insight hash on device.

## 10. Data model (shared vocabulary)

Changes add fields and need a schema migration (`v: 2`) with `createdAt/updatedAt/deleted` added to existing shots.

```
Shot { id, roundId|null, holeNo|null, seq, club (clubId), lie|null,
  flight?: 'slice'|'hook'|'push'|'pull'|'push_slice'|'pull_hook'|'pull_slice'|'push_hook'|'fade'|'draw'|'straight',
  contact?: ['fat'|'thin'|'top'|'shank'|'sky'|'toe'|'heel'],
  startDir?: deg +right | null, curve?: m +right | null,
  shapeEvidence?: 'measured'|'partial'|'tag'|'launch_monitor',
  source: 'gps'|'tracer'|'manual'|'launch_monitor',      // legacy 'camera' → 'tracer'
  clubPath?: deg, faceAngle?: deg, faceToPath?: deg, attackAngle?: deg,
  clubData?: { quality: 'measured'|'vendor_calculated', device, importId },
  launch?, actual?, …existing fields…, createdAt, updatedAt, deleted }
SwingVideo { id, shotId|null, blobRef (idb/opfs key), view: 'dtl'|'faceon', fps, durationMs,
  poseFrames?: { model, fps, frames: [[x,y,z,vis]×33][] }, events?: {address,top,impact,finish},
  metrics: { tempoRatio?: {value, err}, headSway?, hipDepthChange?, handPlaneDeg?, … each {value, err?, label:'estimated'} },
  keep: bool, createdAt, updatedAt, deleted }
CoachInsight { id, kind: 'shot_tip'|'pattern'|'bias'|'spread'|'gap'|'pose', clubGroup?, miss, cause,
  confidence: 'strong'|'moderate'|'weak', evidence: { n, count, window, shotIds[], basis },
  drillIds[], text (rule), llmText?, dismissedUntil?, createdAt }
Drill { id, title, category?, sub?, fixes[], misses[], clubs[], level, minutes, equipment[], steps[], cue, success, source{name,url}, reviewedBy }
User.settings += { hand, coachLLM: false, videoRetention, poseModel: 'lite'|'full' }
```

`Friend` and `Activity` are out of scope here. Rule: a CoachInsight or SwingVideo is **never** shared to Activity unless the user explicitly shares it.

## 11. Service interfaces (pure ES modules, Node-testable)

```js
// coach/tips.js
tipsFor(shot, { hand, clubType, drills }) -> { miss, causes:[{key, weight, basis}], confidence, text, drillIds[≤2], askStartLine?: bool }
classifyFlight({ startDir, curve, carry, hand }) -> { start:'lead'|'on'|'trail', curve:'lead'|'none'|'trail', tag }
// coach/patterns.js
detectPatterns(shots, { hand, now, clubsById, dismissed }) -> CoachInsight[]
// coach/pose.js (worker)
analyzeSwing(video|frames, { view, fps, impactFrame? }) -> Promise<{ poseFrames, events, metrics, warnings[] }>
computeSwingMetrics(poseFrames, { view, fps }) -> metrics            // pure, fixture-testable
// coach/lm-import.js
detectVendor(headers) -> profileId|null ; parseLaunchCsv(text, { profile?, units?, hand, clubs }) -> { shots[], warnings[], unmatchedClubs[] }
// coach/phrase.js (optional)
phrase(insight, { endpoint }) -> Promise<string>   // falls back to insight.text
```

## 12. Honest labelling rules

1. **Never claim club path or face angle from ball flight or pose.** Ball flight gives "likely out-to-in path". Only launch-monitor data shows degrees, and it is tagged "from your R10 (calculated by device)" when the vendor calculates it.
2. Every number gets one of three labels: *measured* (tracer measured or a launch monitor), *estimated* (model, prior, pose), or *from your tag*. Reuse the existing `measured`/`estimated` chips (`ui-track.js:182`).
3. Use "likely" or "most likely" for causes. Show the count and window behind every pattern. Show nothing below the minimum samples.
4. Pose metrics show their error bar (tempo ±1 frame), the view they came from, and "body landmarks only, club not tracked".
5. On toe or heel contact, add "off-centre strikes can curve the ball by themselves (gear effect)" and lower the confidence.
6. Never give medical advice. Point pain or injury to a professional.
7. LLM text is marked "AI-written summary of the rules above" and never shows numbers that are not in the rule output.

## 13. Risks

- **Wrong-cause coaching.** Ball flight is ambiguous (gear effect, wind, aim). A confident wrong fix harms trust. Mitigations: the confidence tiers, the start-line question, and pro review of the drill copy.
- **Thin measurement coverage.** The start line is only measured in DTL. The curve needs more than 0.7 s of track, which is rare because the ball leaves the frame (AUDIT section 6). Most shots will be *tag* evidence.
- **Pose on mobile Safari.** WASM/WebGL performance, memory and battery. Wrist dropout in the downswing makes plane and tempo noisy at 30/60 fps. Hip tracking fails often (the arXiv study dropped 56 clips).
- **Storage.** Video in IndexedDB is subject to Safari eviction for non-installed PWAs. The current localStorage cap is 5 MB, so video must never go there.
- **CSV drift.** Vendors change headers without notice. There are no public specs. Club names don't map to club types (FlightScope).
- **LLM.** It needs a backend, keys, abuse control, cost and privacy disclosure. It could invent causes, so output must be validated.
- **Licensing.** Confirm the MediaPipe model-bundle licence and attribution. Drill text must be original wording, citing its sources rather than copying them.

## 14. Test plan (node --test, in `golf-tests/`)

- **`coach-tips.test.mjs`:**
  - Table tests for the 9-cell flight grid × hand R/L. Example: startDir −4°, curve +12 m, RH → pull_slice → path_out_to_in. Mirrored for LH: startDir +4°, curve −12 m → pull_slice.
  - Thresholds at the edges (±3°, 3.5%/9%).
  - `tipsFor` returns ≤2 drills, each id exists in the library, and no copy contains a degree value unless `clubPath` exists.
  - A regression test for `ui-track.js:160` (curve passed through).
- **`coach-patterns.test.mjs`:**
  - Synthetic shot logs: 7/10 slices → strong; 3/5 → weak; 2/10 → none; 4/7 → no "most likely cause".
  - Mixed pull_slice/push_slice → no single cause.
  - Deleted shots excluded. Windows by club group and by date. Dismissal suppression. Gapping units in metres.
- **`lm-import.test.mjs`:**
  - Fixtures in `golf-tests/fixtures/lm/*.csv`, one per vendor. These need real exports from the owner; until then, synthetic files built from documented field names, clearly marked.
  - Covers BOM, preamble rows, `"3.2 R"` parsing, mph versus m/s, unknown clubs, CSV injection-safe display, and left-handed sign mirroring.
- **`pose-metrics.test.mjs`:**
  - Offline fixture `golf-tests/fixtures/pose/*.json` (landmark arrays from 3-4 recorded swings, produced once by a script, plus synthetic ones).
  - Checks event detection (top and impact frames within ±1), tempo ratio, and suppression at <60 fps and low visibility. No model runs in CI.
- **`phrase.test.mjs`:** with a mocked endpoint, invalid or extra drill ids or a timeout fall back to the rule text, and the payload holds no lat/lng or blob.
- **Manual:** run the pose pipeline in the browser on iPhone (Safari) and mid-range Android, recording ms per frame and peak memory.

## 15. Milestones

| M | Scope | Size |
|---|---|---|
| M1 (P0) | `coach/drills.js` library + handed copy; 2-axis flight taxonomy; fix the curve pass-through; per-shot `tipsFor` card after Log and Track; "did it start left or right?" chip; tests | ~1 wk |
| M2 (P1) | `detectPatterns` with windows, thresholds and wording; replace `insights()` fault block; dismiss; improvement trend; tests | ~1 wk |
| M3 (P2a) | LM CSV import (TrackMan, R10 first, then others once samples arrive); `clubPath`/`faceAngle` drive tips as "measured"; fixtures | ~1-1.5 wk |
| M4 (P2b) | IndexedDB video store + retention; MediaPipe lite in a Worker; events, tempo, head/hip metrics; fixtures | ~2 wk |
| M5 (P2c) | Overlays (ghost hand path, side-by-side), consistency score | ~1 wk |
| M6 (opt) | LLM phrasing proxy + opt-in UI (only if the owner approves a backend) | ~1 wk |

Dependencies: the schema v2 migration (`createdAt/updatedAt/deleted`, `source` rename) is shared with the data/sync plan. PR 7's Worker pattern is reused for pose.

## 16. Owner decisions

1. LLM: none / opt-in phrasing only. If yes, which host for the proxy and which model (default Opus 5.5, or Haiku for cost)?
2. Confirm that swing video and pose stay **on device only** by default, with no cloud upload until the social/media plan decides otherwise.
3. Which launch monitors to support first, and can you supply real CSV exports for fixtures? Is the Garmin partner API (fee) worth pursuing?
4. Should a PGA/teaching professional review the drill library before release?
5. Video retention defaults (count/MB), and whether a native wrapper (Capacitor + Apple Vision) is planned, which would change the pose library choice.
