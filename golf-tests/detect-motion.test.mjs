// Detector with a moving camera (pan, sideways dolly with parallax, roll + zoom, walking), plus the motion
// field itself against the synthetic camera's known motion. Full table: node golf-tests/bench-motion.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { MOTION } from './bench-motion.mjs';
import { runScenario } from './bench-detect.mjs';
import { renderReal, cameraMap } from './synth.mjs';
import { makeCamera, focalPx } from '../public/golf/js/fit.js';
import { trackCamera, estimateField, fieldAt } from '../public/golf/js/detect.js';

for (const [name, view] of [['pan', 'dtl'], ['dolly', 'faceon'], ['roll+zoom', 'dtl'], ['walking', 'faceon']]) {
  test(`moving camera: ${name} (${view})`, () => {
    const r = runScenario(name, MOTION[name], view);
    assert.ok(r.impactOk, 'impact frame');
    assert.ok(r.n >= 8, 'tracked points: ' + r.n);
    assert.ok(r.onBall >= 0.8 * r.n, `points on the ball: ${r.onBall}/${r.n}`);
    assert.ok(Math.abs(r.dVla) < 2.5, 'launch angle error ' + r.dVla);
    if (view === 'dtl') assert.ok(Math.abs(r.dHla) < 1, 'direction error ' + r.dHla);
  });
}

test('motion field follows a known camera move without drifting', () => {
  const W = 960, H = 540, ball = [470, 430];
  const cam = makeCamera({ view: 'dtl', hand: 'R', f: focalPx(26, W), W, H, dist: 3, height: 1, ball, target: [485, 210] });
  const clip = renderReal(cam, { ballSpeed: 50, vla: 19, hla: 3, spin: 5500, spinAxis: 0 }, { ball, fps: 60, seed: 5, ballR: 3, post: 20, ...MOTION['fast pan'] });
  const M = trackCamera(clip.frames, W, H);
  const last = clip.frames.length - 1, err = [];
  for (let y = 270; y < H - 30; y += 60) for (let x = 30; x < W; x += 60) { // ground rows, away from the golfer
    if (x > 300 && x < 420) continue;
    const t = cameraMap(clip.moves[last], W, H, clip.horizon, x, y), q = M.toRef(last, x, y);
    err.push(Math.hypot(q[0] - t[0], q[1] - t[1]));
  }
  err.sort((a, b) => a - b);
  assert.ok(err[err.length >> 1] < 0.3, 'median error ' + err[err.length >> 1]);
  assert.ok(err[err.length - 1] < 2, 'max error ' + err[err.length - 1]);
});

test('motion field is not fooled by a repeating texture', () => {
  const W = 480, H = 270, sh = 5, g0 = new Uint8Array(W * H), g1 = new Uint8Array(W * H);
  // trees on top (irregular), a range net below (repeats every 12 px, plus a little grain)
  let sd = 7; const rnd = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
  const trees = Array.from({ length: (W + sh + 8) * 90 }, () => rnd());
  const tr = (x, y) => trees[y * (W + sh + 8) + x] * 0.5 + trees[y * (W + sh + 8) + x + 1] * 0.5;
  const pat = (x, y) => (y < 90 ? 60 + 70 * tr(x, y) : 100 + 40 * Math.sin((2 * Math.PI * x) / 12) + ((x * 7 + y * 13) % 5));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { g0[y * W + x] = pat(x, y); g1[y * W + x] = pat(x + sh, y); }
  const F = estimateField({ g: g1 }, { g: g0 }, W, H);
  for (let y = 30; y < H; y += 60) for (let x = 30; x < W; x += 60) assert.ok(Math.abs(fieldAt(F, x, y)[0] - sh) < 0.5, `shift at ${x},${y}: ${fieldAt(F, x, y)[0]}`);
});
