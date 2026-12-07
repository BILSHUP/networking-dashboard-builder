# Testing Caddie Cam's ball tracker on real clips

The detector in `public/golf/js/detect.js` is plain JavaScript with no browser dependencies, so it can be
run on a video file from the command line. You need Node 20+ and `ffmpeg`/`ffprobe` on your PATH
(Windows: `winget install ffmpeg`; Mac: `brew install ffmpeg`).

## 1. Get a clip onto the computer

Film a swing the way the app expects (see "How to set up" in the Track tab): phone still, ball in the
lower third, plenty of sky. Slow-motion (120/240 fps) gives the best results. AirDrop / copy the file into
this folder (`golf-tests/clips/`). Videos here are git-ignored, so they will not bloat the repo.

## 2. Find the ball's pixel position

```
node golf-tests/clip.mjs golf-tests/clips/my-swing.mov --grid --start 1.0
```

This writes `golf-tests/out/my-swing-grid.png`: the frame at 1.0 s with a yellow line every 100 px
(orange every 500 px). Read off the ball's x,y — and for down-the-line, a point on your target line.

## 3. Run the tracker

```
node golf-tests/clip.mjs golf-tests/clips/my-swing.mov --ball 812,1530 --target 840,600 \
     --view dtl --start 1.0 --dur 2.5 --slowmo 1 --camDist 3 --camHeight 1
```

- `--start/--dur`: the window to analyse (seconds in the file). Start a little before impact.
- `--slowmo`: 1 if the file plays at real speed (a 240 fps file that plays in real time), 8 if it is a
  240 fps recording saved as 30 fps slow-motion, etc. Getting this wrong scales ball speed.
- `--camDist/--camHeight/--eqFocal`: same meaning as the app's Setup tab (metres, 35 mm-equivalent focal length).

Outputs in `golf-tests/out/`:
- `my-swing-track.mp4` — every analysed frame; blue boxes are everything the detector considered,
  red dots the chosen ball track, a yellow bar marks the impact frame. **Watch this first.**
- `my-swing-track.png` — the rest frame with the whole track drawn on it.
- `my-swing.json` — impact frame, track points and the fitted launch numbers.

The app can show the same blue boxes: after a shot, tap **Show detections** under the frame slider.

## 4. Keep it as a regression case

When the track in the .mp4 looks right, add `--save` to the command. That writes
`golf-tests/clips/my-swing.json` with the settings and today's track as the expected result. If you know
the real numbers (from a launch monitor), add them under `expect`, e.g. `"vla": 17.5, "ballSpeedMph": 118`.

Then, any time the detector changes:

```
npm run golf:clips            # runs every clips/*.json whose video is present; exits 1 on a regression
npm run golf:clips -- --video # also writes the overlay .mp4s
```

No clips of your own yet? `npm run golf:sample-clips` writes two synthetic but messy H.264 sample videos
(hand-held 60 fps down-the-line, 240 fps face-on) that the committed `sample-*.json` specs check.

## Other tools

- `npm run golf:bench` — table of how the detector copes with noise, exposure drift, hand shake, motion
  blur, a small faint ball, repeated frames, 30/240 fps, in both camera views.
- `npm run golf:bench -- --hard` — harder conditions, scored 0-100 over several seeds in parallel: sun glare,
  a backlit (dark) ball, drifting clouds, wind in the trees, birds, dropped frames, 24/30 fps with long and short
  shutters, JPEG and H.264 compression (needs ffmpeg), low light, and everything at once. `--seeds N`,
  `--seed-base 301` (fresh seeds: a check against tuning to the default ones), `--json out.json`.
- `npm run test:golf` — unit tests, including the realistic-footage cases and the hard cases it already handles.
- `node golf-tests/bench-motion.mjs [--seeds 3] [--hard]` — the same for a moving camera: heavy shake, pans,
  a sideways dolly (parallax), roll + zoom, walking; `--hard` adds rolling shutter, whip pans, strong
  zoom/roll, flat grass, 30 fps and a faint ball. The ms column is detector time only.

Expected ball positions in a clip's `expect.track` are where the ball is in that frame's own picture (what
you see when checking by eye). With a moving camera that differs from the detector's internal coordinates
(the first frame's pixels); the check accounts for it.
