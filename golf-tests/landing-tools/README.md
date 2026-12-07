# Landing prediction vs real radar shots

`public/golf/js/landing.js` predicts where the ball lands from the first part of its flight.
`golf-tests/landing-score.mjs` scores it against 491 real radar-tracked range shots from the Inrange
"Where did the ball land?" competition (launch point, four checkpoints over the first ~60 m, measured landing).
The CSV has no licence, so it is downloaded on first run to `golf-tests/data/` (git-ignored) and never committed.

```
node golf-tests/landing-score.mjs                      # held-out test days, 4 checkpoints
node golf-tests/landing-score.mjs --points 2           # shorter visible track (closer to a phone)
node golf-tests/landing-score.mjs --noise 0.5          # 0.5 m Gaussian noise on the checkpoints
node golf-tests/landing-score.mjs --module other.js    # score another predictor with the same API
```

**Split.** Shots come from 11 range days. Every third day in date order (3 days, 178 shots) is held out, so a
day's wind and air density never sit on both sides. Tune only on `--split train`.

**Tuning tools (train days only).**
- `fit-spin-prior.mjs`: log-linear spin prior from launch speed and angle (`radarSpinPrior`).
- `calibrate-aero.mjs [rho]`: fits drag/lift to the full radar flights (start point).
- `calibrate-e2e.mjs [nShots]`: tunes drag/lift so the predictor, fed only 2 or 4 checkpoints, lands where the
  radar says (~15 min). Result goes in `RADAR_AERO`.
- Hand-tuned on train days: `NOISE_GAIN` and the residual floor (noise estimator), `spinSd`, and the
  `axisSd` formula (chosen in round 2 on the older per-shot split).

**Results on the held-out days** (miss = distance between predicted and real landing, MAE in metres; judged by
independent reviewers each round):

| setting | app physics before | final |
|---|---|---|
| 4 checkpoints | carry 7.6, side 2.9, miss 8.6 | carry 4.3, side 3.3, miss 6.0 |
| 3 checkpoints | miss 9.7 | miss 6.8 |
| 2 checkpoints | miss 11.6 | miss 8.3 |
| 4 checkpoints, 0.5 m noise | miss 13.7 | miss 9.4 |
| 3 checkpoints, 1 m noise | miss 31.7 | miss 11.2 |

**What's left.** Each range day has its own carry bias (-2 to +6 m) and side bias from wind and air density,
which no single track can reveal; a per-session correction (learned from the first confirmed landings, or
entered wind) is the next real lever. More aero tuning on this data gave under 0.3 m in the last round.
The predictor is not yet called by the app: `fit.js` still fits pixel tracks with the tour-tuned `AERO`.
