// Run: node --test golf-tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { simulate, MPH, YD, typicalLaunch } from '../public/golf/js/physics.js';
import { makeCamera, fitLaunch, focalPx } from '../public/golf/js/fit.js';
import { detectShot } from '../public/golf/js/detect.js';
import { offset, decompose, dist } from '../public/golf/js/geo.js';

// TrackMan PGA Tour averages: [club, ball mph, launch deg, spin rpm, carry yd, apex yd]
const TM = [['D', 167, 10.9, 2686, 275, 32], ['3W', 158, 9.2, 3655, 243, 30], ['5W', 152, 9.4, 4350, 230, 31], ['3i', 142, 10.4, 4630, 212, 27],
  ['5i', 132, 12.1, 5361, 194, 31], ['6i', 127, 14.1, 6231, 183, 30], ['7i', 120, 16.3, 7097, 172, 32], ['8i', 115, 18.1, 7998, 160, 31],
  ['9i', 109, 20.4, 8647, 148, 30], ['PW', 102, 24.2, 9304, 136, 29]];

test('flight model reproduces tour carry distances within 6%', () => {
  for (const [name, v, vla, spin, carry, apex] of TM) {
    const r = simulate({ ballSpeed: v * MPH, vla, spin });
    assert.ok(Math.abs(r.carry / YD - carry) / carry < 0.06, `${name}: ${(r.carry / YD).toFixed(0)} vs ${carry}`);
    assert.ok(Math.abs(r.apex / YD - apex) / apex < 0.2, `${name} apex ${(r.apex / YD).toFixed(0)} vs ${apex}`);
  }
});

test('spin axis, wind and altitude move the ball the right way', () => {
  const base = { ballSpeed: 60, vla: 14, spin: 5000 };
  const straight = simulate(base);
  assert.ok(Math.abs(straight.carryLateral) < 0.01);
  assert.ok(simulate({ ...base, spinAxis: 15 }).carryLateral > 8, 'slice axis curves right');
  assert.ok(simulate({ ...base, spinAxis: -15 }).carryLateral < -8, 'hook axis curves left');
  assert.ok(simulate({ ...base, hla: 5 }).carryLateral > 5, 'push starts right');
  assert.ok(simulate(base, { windSpeed: 6, windFrom: 0 }).carry < straight.carry - 8, 'headwind shortens');
  assert.ok(simulate(base, { windSpeed: 6, windFrom: 180 }).carry > straight.carry + 3, 'tailwind lengthens');
  assert.ok(simulate(base, { windSpeed: 6, windFrom: 90 }).carryLateral < -4, 'wind from the right pushes left');
  assert.ok(simulate(base, { rho: 1.0 }).carry > straight.carry, 'thin air carries further');
});

test('geo offset/decompose round-trip', () => {
  const a = { lat: 36.57, lng: -121.95 }, p = offset(a, 40, 150, -12), d = decompose(a, 40, p);
  assert.ok(Math.abs(d.along - 150) < 0.05 && Math.abs(d.right + 12) < 0.05 && Math.abs(dist(a, p) - Math.hypot(150, 12)) < 0.05);
});

// ---- synthetic camera shots -------------------------------------------------
const W = 960, H = 540, f = focalPx(26, W);
function synthObs(cam, truth, fps, t0frac, n, noise = 0.6, z0 = 0.0213) {
  const sim = simulate(truth, { z0 }, { dt: 0.001, maxT: 3 });
  const gap = 1 / fps, obs = [];
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
  for (let k = 1; k <= n; k++) {
    const tau = k * gap - t0frac * gap; // time since impact at frame k (frame 0 = last still frame)
    const p = sim.pts[Math.min(sim.pts.length - 1, Math.round(tau / 0.001))];
    const q = cam.project([p.x, p.y, p.z]);
    if (!q || q[0] < 0 || q[0] >= W || q[1] < 0 || q[1] >= H) continue;
    obs.push({ t: k * gap, u: q[0] + rnd() * noise, v: q[1] + rnd() * noise });
  }
  return obs;
}
const club7 = { type: 'iron', loft: 32 };

test('down-the-line fit recovers direction, launch angle and (roughly) speed', () => {
  const cam = makeCamera({ view: 'dtl', hand: 'R', f, W, H, dist: 3, height: 1, ball: [470, 430], target: [485, 210] });
  const prior = typicalLaunch(club7, 0.74);
  const truth = { ballSpeed: 49, vla: 20, hla: 4, spin: 5600, spinAxis: 0 };
  const obs = synthObs(cam, truth, 60, 0.4, 30);
  assert.ok(obs.length >= 10, 'ball stays in frame: ' + obs.length);
  const r = fitLaunch(obs, cam, prior, { view: 'dtl', frameGap: 1 / 60 });
  assert.ok(Math.abs(r.launch.hla - truth.hla) < 1, 'hla ' + r.launch.hla);
  assert.ok(Math.abs(r.launch.vla - truth.vla) < 2, 'vla ' + r.launch.vla);
  assert.ok(Math.abs(r.launch.ballSpeed - truth.ballSpeed) / truth.ballSpeed < 0.15, 'speed ' + r.launch.ballSpeed);
  assert.ok(r.measured.hla && r.measured.vla && r.measured.speed);
});

test('down-the-line fit sees a pull', () => {
  const cam = makeCamera({ view: 'dtl', hand: 'R', f, W, H, dist: 3.5, height: 1.2, ball: [500, 440], target: [480, 215] });
  const prior = typicalLaunch({ type: 'driver', loft: 10.5 }, 0.74);
  const truth = { ballSpeed: 58, vla: 13, hla: -6, spin: 3200, spinAxis: 0 };
  const r = fitLaunch(synthObs(cam, truth, 60, 0.7, 30), cam, prior, { view: 'dtl', frameGap: 1 / 60 });
  assert.ok(Math.abs(r.launch.hla - truth.hla) < 1.2, 'hla ' + r.launch.hla);
  assert.ok(Math.abs(r.launch.vla - truth.vla) < 2, 'vla ' + r.launch.vla);
});

test('face-on fit recovers speed and launch angle', () => {
  const cam = makeCamera({ view: 'faceon', hand: 'R', f, W, H, dist: 5, height: 0.9, ball: [200, 470] });
  const prior = typicalLaunch(club7, 0.74);
  const truth = { ballSpeed: 44, vla: 22, hla: 0, spin: 6000, spinAxis: 0 };
  const obs = synthObs(cam, truth, 120, 0.3, 12);
  assert.ok(obs.length >= 4, 'points in frame: ' + obs.length);
  const r = fitLaunch(obs, cam, prior, { view: 'faceon', frameGap: 1 / 120 });
  assert.ok(Math.abs(r.launch.vla - truth.vla) < 1.5, 'vla ' + r.launch.vla);
  assert.ok(Math.abs(r.launch.ballSpeed - truth.ballSpeed) / truth.ballSpeed < 0.08, 'speed ' + r.launch.ballSpeed);
  assert.ok(!r.measured.hla, 'face-on cannot see direction');
});

// ---- synthetic video frames -------------------------------------------------
function renderFrames(cam, truth, fps, ball, { pre = 8, post = 28, t0frac = 0.5, w = W, h = H } = {}) {
  const sim = simulate(truth, { z0: 0.0213 }, { dt: 0.001, maxT: 3 });
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const bg = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) bg[y * w + x] = y < h * 0.45 ? 120 + ((x * 7 + y * 3) % 9) : 70 + ((x * 5 + y * 11) % 13);
  const frames = [], truthPts = [];
  const disc = (g, cx, cy, r, val) => { for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) if (x >= 0 && y >= 0 && x < w && y < h && (x - cx) ** 2 + (y - cy) ** 2 <= r * r) g[y * w + x] = val; };
  for (let i = 0; i < pre + post; i++) {
    const g = new Uint8Array(bg);
    for (let k = 0; k < g.length; k++) g[k] = Math.max(0, Math.min(255, g[k] + (rnd() - 0.5) * 6));
    // "golfer": a big dark blob that sways and whose arm sweeps (must not be picked up as the ball)
    const sway = Math.sin(i * 0.35) * 14;
    for (let y = 150; y < 470; y++) for (let x = 250 + sway; x < 330 + sway; x++) g[y * w + Math.round(x)] = 30;
    const tau = (i - pre + 1) / fps - t0frac / fps;
    if (tau <= 0) disc(g, ball[0], ball[1], 4, 240);
    else {
      const p = sim.pts[Math.min(sim.pts.length - 1, Math.round(tau / 0.001))], q = cam.project([p.x, p.y, p.z]);
      if (q) { const r = Math.max(1.2, (0.0213 * cam.f) / q[2]); disc(g, q[0], q[1], r, 240); truthPts[i] = q; }
    }
    frames.push({ t: i / fps, g });
  }
  return { frames, truthPts, impact: pre };
}

test('detector finds impact and tracks the ball through synthetic frames (down-the-line)', () => {
  const ball = [470, 430];
  const cam = makeCamera({ view: 'dtl', hand: 'R', f, W, H, dist: 3, height: 1, ball, target: [485, 210] });
  const truth = { ballSpeed: 50, vla: 19, hla: 3, spin: 5500, spinAxis: 0 };
  const { frames, truthPts, impact } = renderFrames(cam, truth, 60, ball);
  const d = detectShot(frames, W, H, ball, { view: 'dtl', hand: 'R', ballR: 4 });
  assert.equal(d.impact, impact);
  assert.ok(d.obs.length >= 8, 'tracked points: ' + d.obs.length);
  for (const o of d.obs) { const q = truthPts[o.frame]; assert.ok(q && Math.hypot(q[0] - o.u, q[1] - o.v) < 2.5, 'point on the ball at frame ' + o.frame); }
  const r = fitLaunch(d.obs, cam, typicalLaunch(club7, 0.74), { view: 'dtl', frameGap: d.frameGap });
  assert.ok(Math.abs(r.launch.hla - truth.hla) < 1.5, 'hla ' + r.launch.hla);
  assert.ok(Math.abs(r.launch.vla - truth.vla) < 2.5, 'vla ' + r.launch.vla);
});

test('detector + fit, face-on at 120 fps', () => {
  const ball = [200, 470];
  const cam = makeCamera({ view: 'faceon', hand: 'R', f, W, H, dist: 5, height: 0.9, ball });
  const truth = { ballSpeed: 42, vla: 21, hla: 0, spin: 6000, spinAxis: 0 };
  const { frames, impact } = renderFrames(cam, truth, 120, ball, { pre: 8, post: 20 });
  const d = detectShot(frames, W, H, ball, { view: 'faceon', hand: 'R', ballR: 3 });
  assert.equal(d.impact, impact);
  assert.ok(d.obs.length >= 4, 'tracked points: ' + d.obs.length);
  const r = fitLaunch(d.obs, cam, typicalLaunch(club7, 0.74), { view: 'faceon', frameGap: d.frameGap });
  assert.ok(Math.abs(r.launch.vla - truth.vla) < 2, 'vla ' + r.launch.vla);
  assert.ok(Math.abs(r.launch.ballSpeed - truth.ballSpeed) / truth.ballSpeed < 0.1, 'speed ' + r.launch.ballSpeed);
});

test('a camera set up 12 % further away than typed in: fitting distance/height leans on the club prior', () => {
  const setup = { view: 'faceon', hand: 'R', f, W, H, dist: 5, height: 0.9, ball: [200, 470] };
  const truth = { ballSpeed: 44, vla: 22, hla: 0, spin: 6000, spinAxis: 0 };
  const real = makeCamera({ ...setup, dist: 5.6 });
  const obs = synthObs(real, truth, 120, 0.3, 12);
  const prior = { ...typicalLaunch(club7, 0.74), ballSpeed: 44 * 1.03 };
  const plain = fitLaunch(obs, makeCamera(setup), prior, { view: 'faceon', frameGap: 1 / 120 });
  const refined = fitLaunch(obs, makeCamera(setup), prior, { view: 'faceon', frameGap: 1 / 120, camSetup: setup });
  const err = (r) => Math.abs(r.track.ballSpeed - truth.ballSpeed); // the pure fit, before blending with the prior
  assert.ok(err(plain) > 3, 'plain fit inherits the scale error: ' + plain.track.ballSpeed);
  // a 12 % setup error is 2 sigma for the camera prior and the speed prior is 10 %: the fit should move about a
  // quarter of the way back (Bayes), not all the way
  assert.ok(err(refined) < err(plain) - 1, `refined ${refined.track.ballSpeed} vs plain ${plain.track.ballSpeed}`);
  assert.ok(refined.cam && refined.rms < 6, 'refined camera still reprojects the track: ' + refined.rms);
});

test('blending with the club prior: a typical shot is pulled toward the club, a topped one is not', () => {
  const cam = makeCamera({ view: 'faceon', hand: 'R', f, W, H, dist: 5, height: 0.9, ball: [200, 470] });
  const prior = typicalLaunch(club7, 0.74);
  for (const [k, pulled] of [[1.08, true], [0.6, false]]) {
    const truth = { ballSpeed: prior.ballSpeed * k, vla: 20, hla: 0, spin: 6000, spinAxis: 0 };
    const r = fitLaunch(synthObs(cam, truth, 120, 0.3, 12), cam, prior, { view: 'faceon', frameGap: 1 / 120 });
    const moved = Math.abs(r.launch.ballSpeed - r.track.ballSpeed);
    if (pulled) assert.ok(moved > 0.5, 'typical shot blended: ' + moved);
    else assert.ok(moved < 0.05 && Math.abs(r.launch.ballSpeed - truth.ballSpeed) / truth.ballSpeed < 0.05, 'topped shot keeps the track: ' + r.launch.ballSpeed);
  }
});
