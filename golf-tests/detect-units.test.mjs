// Unit tests for the detector's building blocks (streak shapes, blob merging, the launch-ray filter,
// whole-track scoring, frame seeking, the worker client). Run: node --test golf-tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { blobShape, mergeNear, candidates, launchRay, shapeCost, trackFit, projFit, midExposure, refineStreaks, detectShot } from '../public/golf/js/detect.js';
import { detectShotAsync } from '../public/golf/js/detect-worker.js';
import { seekFrame } from '../public/golf/js/capture.js';

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function gauss(r) { return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()); }

/** Pixel moments of the pixels for which inside(x, y) holds, as the flood fill accumulates them. */
function moments(inside, n = 200) {
  const b = { area: 0, mx: 0, my: 0, mxx: 0, myy: 0, mxy: 0 };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (inside(x, y)) { b.area++; b.mx += x; b.my += y; b.mxx += x * x; b.myy += y * y; b.mxy += x * y; }
  return b;
}
const angDiff = (a, b) => Math.abs(Math.sin(a - b)); // orientation (mod pi) difference

test('streak moments: a disc is round, a swept disc is a streak along its motion', () => {
  const disc = blobShape(moments((x, y) => Math.hypot(x - 50, y - 50) <= 4));
  assert.ok(Math.abs(disc.thick - 8) < 1.2 && Math.abs(disc.len - 8) < 1.2, JSON.stringify(disc));
  // a ball of radius 3 swept 60 px at -60 degrees (up and to the right in image coordinates)
  const th = (-60 * Math.PI) / 180, ux = Math.cos(th), uy = Math.sin(th);
  const streak = blobShape(moments((x, y) => {
    const ax = x - 60, ay = y - 150, s = Math.max(0, Math.min(60, ax * ux + ay * uy));
    return Math.hypot(ax - s * ux, ay - s * uy) <= 3;
  }));
  assert.ok(angDiff(streak.ang, th) < 0.03, 'angle ' + (streak.ang * 180) / Math.PI);
  assert.ok(Math.abs(streak.len - 66) < 4, 'length ' + streak.len);
  assert.ok(Math.abs(streak.thick - 6) < 1.5, 'thickness ' + streak.thick);
});

test('mergeNear joins every blob of a connected chain and keeps weighted centres and moments', () => {
  const blob = (x0, x1, y0, y1, sw) => {
    const m = moments((x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1, 60);
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, x0, x1, y0, y1, w: x1 - x0 + 1, h: y1 - y0 + 1, sw, peak: 1, sgn: 1, ...m };
  };
  // b touches both a and c, which do not touch each other; b sorts last by x0 and c sits nearer to it.
  // A single greedy pass merges b into one of them and leaves the other separate.
  const a = blob(0, 5, 0, 5, 10), c = blob(2, 6, 20, 25, 20), b = blob(4, 8, 6, 19, 30);
  const out = mergeNear([a, c, b], 3);
  assert.equal(out.length, 1);
  const m = out[0];
  assert.ok(Math.abs(m.x - (a.x * 10 + c.x * 20 + b.x * 30) / 60) < 1e-9 && Math.abs(m.y - (a.y * 10 + c.y * 20 + b.y * 30) / 60) < 1e-9);
  assert.equal(m.area, a.area + b.area + c.area);
  assert.equal(m.mxy, a.mxy + b.mxy + c.mxy);
  assert.deepEqual([m.x0, m.x1, m.y0, m.y1], [0, 8, 0, 25]);
  // far apart blobs and opposite signs stay apart
  const far = mergeNear([blob(0, 3, 0, 3, 1), blob(40, 43, 0, 3, 1), { ...blob(5, 8, 0, 3, 1), sgn: -1 }], 3);
  assert.equal(far.length, 3);
  // the input is not modified
  assert.equal(a.x1, 5);
});

test('candidates: a long thin streak survives the size filter, a big thick blob does not', () => {
  const W = 320, H = 200, r = rng(3);
  const mk = (draw) => { const g = new Uint8Array(W * H); for (let k = 0; k < g.length; k++) g[k] = 100 + Math.round(gauss(r) * 1.5); draw?.(g); return { t: 0, g }; };
  const f1 = mk((g) => {
    for (let s = 0; s < 150; s++) for (let w = -1; w <= 1; w++) { const x = Math.round(40 + s * 0.94 + w * 0.34), y = Math.round(160 - s * 0.34 + w * 0.94); g[y * W + x] = 170; }
    for (let y = 20; y < 50; y++) for (let x = 230; x < 270; x++) g[y * W + x] = 30; // something big and thick
  });
  const cs = candidates([mk(), f1, mk()], 1, W, H, { maxArea: 200, maxThick: 8 });
  const s = cs.find((c) => c.len > 100);
  assert.ok(s, 'streak kept: ' + JSON.stringify(cs.map((c) => [c.area, c.len, c.thick])));
  assert.ok(angDiff(s.ang, Math.atan2(-0.34, 0.94)) < 0.03, 'streak angle');
  assert.ok(s.thick < 5, 'thickness ' + s.thick);
  assert.ok(!cs.some((c) => c.area > 600 && c.thick > 8), 'thick blob filtered');
});

test('launch-ray filter finds a streak too faint for any single pixel, and nothing in pure noise', () => {
  const W = 480, H = 300, r = rng(11), ox = 60, oy = 260;
  const noise = () => { const D = new Float32Array(W * H); for (let k = 0; k < D.length; k++) D[k] = gauss(r) * 3; return D; };
  const D = noise(), th = (-25 * Math.PI) / 180, ux = Math.cos(th), uy = Math.sin(th);
  for (let s = 120; s <= 300; s += 0.5) for (let w = -2; w <= 2; w++) {
    const x = Math.round(ox + s * ux - w * uy), y = Math.round(oy + s * uy + w * ux);
    D[y * W + x] = gauss(r) * 3 + 1.8; // 0.6 sigma per pixel
  }
  for (let y = 100; y < 108; y++) for (let x = 200; x < 208; x++) D[y * W + x] = 60; // short, bright clutter
  const dirOk = (dx, dy) => dx > 0 && dy < 0.35 * Math.abs(dx) + 2;
  const out = launchRay(D, W, H, ox, oy, 2.2, { dirOk });
  assert.ok(out.length, 'found');
  const best = out[0], cx = ox + 210 * ux, cy = oy + 210 * uy;
  assert.ok(angDiff(best.ang, th) < 0.02, 'angle ' + (best.ang * 180) / Math.PI);
  assert.ok(Math.hypot(best.x - cx, best.y - cy) < 8, `centre ${best.x},${best.y} vs ${cx},${cy}`);
  assert.ok(Math.abs(best.len - 185) < 25, 'length ' + best.len);
  assert.equal(launchRay(noise(), W, H, ox, oy, 2.2, { dirOk }).length, 0, 'no false alarm in noise');
});

test('shape cost: a streak across the motion, or longer than the motion allows, costs more', () => {
  const along = { len: 40, thick: 6, ang: -Math.PI / 2 }, across = { len: 40, thick: 6, ang: 0 };
  assert.ok(shapeCost(along, 0, -100, 40, 3) < 0.05);
  assert.ok(shapeCost(across, 0, -100, 40, 3) > 2);
  assert.ok(shapeCost({ len: 120, thick: 6, ang: -Math.PI / 2 }, 0, -100, 30, 3) > 1);
  assert.equal(shapeCost({ len: 7, thick: 6, ang: 0 }, 0, -100, 30, 3), 0, 'a round blob has no direction');
});

test('track fit: perspective path is smooth, an outlier is flagged, a gap is predicted', () => {
  // constant velocity flying away from the camera: image speed decays like 1/(1+ct)
  const times = [], pts = [];
  for (let k = 0; k < 16; k++) {
    const t = k / 60; times.push(t);
    pts.push({ k, x: (470 + 2400 * t) / (1 + 9 * t), y: (430 - 1500 * t + 900 * t * t) / (1 + 9 * t) });
  }
  const truth7 = pts[7];
  pts[5] = { ...pts[5], x: pts[5].x + 15 };
  const withGap = pts.filter((p) => p.k !== 7);
  const f = trackFit(withGap, times, 3);
  assert.ok(f.ok);
  withGap.forEach((p, i) => assert.equal(f.inlier[i], p.k !== 5, 'point ' + p.k));
  const q = f.at(times[7]);
  assert.ok(Math.hypot(q[0] - truth7.x, q[1] - truth7.y) < 0.5, 'gap prediction ' + q);
  const pf = projFit([-1, -0.5, 0.5, 1], [0, 1, 3, 4], [5, 5, 5, 5]);
  assert.ok(Math.abs(pf.x - 2) < 1e-6 && Math.abs(pf.y - 5) < 1e-6);
});

test('streak refinement moves a point found on one piece of a blur streak to the streak centre', () => {
  const r = rng(5), times = [0, 1 / 60, 2 / 60, 3 / 60, 4 / 60], centre = (k) => 100 + 3000 * times[k]; // 50 px per frame
  const noise = new Map(), nz = (k, x, y) => { const key = k + ':' + Math.round(x) + ':' + Math.round(y); if (!noise.has(key)) noise.set(key, gauss(r)); return noise.get(key); };
  const flash = (k, x, y) => nz(k, x, y) + (Math.abs(y - 100) <= 2 && Math.abs(x - centre(k)) <= 22 ? 1.5 : 0);
  const offs = [10, -12, 14, 0, -11];
  const pts = times.map((_, k) => ({ k, x: centre(k) + offs[k], y: 100 }));
  const out = refineStreaks(pts, times, flash, 2);
  out.forEach((p, k) => assert.ok(Math.abs(p.x - centre(k)) < 3.5 && Math.abs(p.y - 100) < 1e-9, `frame ${k}: ${p.x} vs ${centre(k)}`));
  // slow points (no real blur) and points the launch-ray filter measured are left alone
  const slow = refineStreaks(pts.map((p) => ({ ...p, x: 100 + (p.x - 100) / 20 })), times, flash, 2);
  slow.forEach((p, k) => assert.equal(p.refined, undefined, 'slow ' + k));
  assert.equal(refineStreaks(pts.map((p) => ({ ...p, ray: true })), times, flash, 2)[2].x, pts[2].x);
});

test('mid-exposure: blurred points are re-timed by half the exposure the streaks imply', () => {
  const v = 600, e = 1 / 120, times = [0, 1 / 60, 2 / 60, 3 / 60]; // px/s, exposure, frame times
  const obs = times.map((t, k) => ({ t, u: 100 + v * t, v: 50 }));
  const pts = times.map((_, k) => ({ k, len: v * e + 4, thick: 4 }));
  const got = midExposure(obs, pts, times);
  assert.ok(Math.abs(got - e) < 1e-9);
  obs.forEach((o, k) => assert.ok(Math.abs(o.t - (times[k] - e / 2)) < 1e-9));
});

test('detectShotAsync falls back to the main thread where there are no Workers', async () => {
  const W = 64, H = 48, frames = [];
  for (let i = 0; i < 8; i++) frames.push({ t: i / 60, g: new Uint8Array(W * H).fill(90) });
  const a = detectShot(frames, W, H, [30, 30], { view: 'dtl' }), b = await detectShotAsync(frames, W, H, [30, 30], { view: 'dtl' });
  assert.deepEqual(b, a);
});

test('seekFrame: frame time from the presented frame, stale and timed-out seeks are flagged', async () => {
  const fakeVideo = ({ seeks = true, callback = true }) => {
    const ls = new Set();
    return {
      _t: 0,
      addEventListener(_, f) { ls.add(f); }, removeEventListener(_, f) { ls.delete(f); },
      requestVideoFrameCallback(cb) { this._cb = cb; return 1; }, cancelVideoFrameCallback() { this._cb = null; },
      set currentTime(t) {
        this._t = t;
        if (seeks) setTimeout(() => { ls.forEach((f) => f()); if (callback && this._cb) { const cb = this._cb; this._cb = null; cb(0, { mediaTime: Math.floor(t * 30) / 30 }); } }, 2);
      },
      get currentTime() { return this._t; },
    };
  };
  const st = { rvfc: true, hits: 0, tries: 0 };
  const ok = await seekFrame(fakeVideo({}), 0.51, st, { timeout: 200, grace: 20 });
  assert.equal(ok.ok, true); assert.ok(Math.abs(ok.mediaTime - 0.5) < 1e-9);
  const stale = await seekFrame(fakeVideo({ callback: false }), 0.6, st, { timeout: 200, grace: 20 });
  assert.equal(stale.ok, false, 'seeked but no new frame presented');
  const late = await seekFrame(fakeVideo({ seeks: false }), 0.7, st, { timeout: 40, grace: 20 });
  assert.equal(late.ok, false); assert.ok(late.timeout);
  // a browser that never calls back on paused seeks: frames are kept and the callback is given up on
  const st2 = { rvfc: true, hits: 0, tries: 0 }, v = fakeVideo({ callback: false });
  for (let i = 0; i < 3; i++) assert.equal((await seekFrame(v, i / 10, st2, { timeout: 200, grace: 10 })).ok, true);
  assert.equal(st2.rvfc, false);
});
