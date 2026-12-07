// Unit tests for the detector's building blocks (streak shapes, blob merging, the launch-ray filter,
// whole-track scoring, frame seeking, the worker client). Run: node --test golf-tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { blobShape, mergeNear, candidates, launchRay, shapeCost, trackFit, projFit, midExposure, refineStreaks, detectShot, extendTrack, perspectiveCentres } from '../public/golf/js/detect.js';
import { detectShotAsync, makeDetectClient, packFrames, framesUsable, jobTimeout, slimJob, runJob } from '../public/golf/js/detect-worker.js';
import { renderReal } from './synth.mjs';
import { makeCamera as makeCam, focalPx as focal } from '../public/golf/js/fit.js';
import { seekFrame, readFrames } from '../public/golf/js/capture.js';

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

test('launch-ray filter reports one streak once (not also a piece of it) and flags a streak that runs off its reach', () => {
  const W = 400, H = 200, r = rng(3), ox = 20, oy = 150, th = (-15 * Math.PI) / 180, ux = Math.cos(th), uy = Math.sin(th);
  const D = new Float32Array(W * H); for (let k = 0; k < D.length; k++) D[k] = gauss(r) * 3;
  for (let s = 60; s <= 600; s += 0.5) for (let w = -2; w <= 2; w++) { // the streak leaves the picture on the right
    const x = Math.round(ox + s * ux - w * uy), y = Math.round(oy + s * uy + w * ux);
    if (x >= 0 && x < W && y >= 0 && y < H) D[y * W + x] = gauss(r) * 3 + (s < 120 ? 6 : 3);
  }
  const out = launchRay(D, W, H, ox, oy, 2.2, { dirOk: (dx) => dx > 0 });
  assert.equal(out.length, 1, JSON.stringify(out.map((c) => [c.a, c.b, c.z])));
  assert.ok(out[0].clipped, 'runs to the edge');
});

test('streak refinement places a streak cut off by the picture edge from its start and the previous streak length', () => {
  const times = [0, 1 / 60, 2 / 60, 3 / 60], centre = (k) => 100 + 6000 * times[k], half = 40; // 100 px per frame, 80 px streaks
  const flash = (k, x, y) => (x > 380 ? NaN : Math.abs(y - 50) <= 2 && Math.abs(x - centre(k)) <= half ? 4 : 0);
  const pts = times.map((_, k) => ({ k, x: Math.min(centre(k), 370), y: 50 })); // last one: on the visible part
  const out = refineStreaks(pts, times, flash, 2);
  assert.ok(Math.abs(out[3].x - centre(3)) < 4, `clipped streak at ${out[3].x}, truth ${centre(3)}`);
  assert.ok(Math.abs(out[1].x - centre(1)) < 2 && !out[1].clipped);
  // nothing to go by: left in place but marked
  const lone = refineStreaks([pts[0], pts[1], pts[3]].map((p, i) => ({ ...p, k: i + 1 })), times, (k, x, y) => (k === 3 ? flash(3, x, y) : 0), 2);
  assert.ok(lone[2].clipped);
});

test('perspective centres: a streak of a ball slowing in the picture is re-centred on its mid-exposure position', () => {
  // straight flight away from the camera: x(t) = 400 t / (1 + 12 t) (px, s), shutter open the whole 1/30 s frame
  const X = (t) => (4000 * t) / (1 + 12 * t), e = 1 / 30, times = [0, 1, 2, 3, 4].map((k) => k / 30);
  const pts = times.map((t, k) => { const a = X(t - e / 2), b = X(t + e / 2); return { k, x: (a + b) / 2, y: 0, seg: b - a + 4 }; });
  const out = perspectiveCentres(pts, times, 2);
  out.forEach((p, k) => {
    const before = Math.abs(pts[k].x - X(times[k])), after = Math.abs(p.x - X(times[k]));
    assert.ok(after < 0.45 * before + 0.3, `point ${k}: ${before.toFixed(2)} -> ${after.toFixed(2)}`);
  });
  // constant image speed: nothing moves
  const flat = perspectiveCentres(times.map((t, k) => ({ k, x: 3000 * t, y: 0, seg: 104 })), times, 2);
  flat.forEach((p, k) => assert.ok(Math.abs(p.x - 100 * k) < 1e-9));
});

test('track extension follows a ball too faint to threshold and adds nothing in noise', () => {
  const r = rng(9), times = Array.from({ length: 14 }, (_, k) => k / 60);
  const path = (t) => ({ x: 100 + 900 * t, y: 300 - 1500 * t + 2000 * t * t }); // a curving flight
  const noise = new Map(), nz = (k, x, y) => { const key = k + ':' + Math.round(x) + ':' + Math.round(y); if (!noise.has(key)) noise.set(key, gauss(r) * 2); return noise.get(key); };
  const ball = (k, x, y) => { // a 2 px ball blurred over half the frame interval, 1.2 sigma per pixel
    for (let s = -0.5; s <= 0.5; s += 0.1) { const q = path(times[k] + (s * 0.5) / 60); if (Math.hypot(x - q.x, y - q.y) <= 2) return 2.4; }
    return 0;
  };
  const flash = (k, x, y) => nz(k, x, y) + (k < 11 ? ball(k, x, y) : 0); // the ball is gone after frame 10
  const pts = [0, 1, 2].map((k) => ({ k, ...path(times[k]) }));
  const out = extendTrack(pts, times, flash, 2, { zMin: 5 });
  assert.ok(out.length >= 9, 'extended to ' + out.length);
  out.forEach((p) => { const q = path(times[p.k]); assert.ok(Math.hypot(p.x - q.x, p.y - q.y) < 2, `frame ${p.k}`); assert.ok(p.k <= 10, 'nothing after the ball left'); });
  assert.equal(extendTrack(pts, times, (k, x, y) => nz(k + 20, x, y), 2, { zMin: 5 }).length, 3, 'nothing in pure noise');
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

/** A fake Worker: mode = 'ok' (runs the job), 'hang' (never answers), 'crash' (errors mid-job), 'nostart'. */
function fakeWorkerFactory(modes) {
  const made = [];
  const spawn = () => {
    const mode = modes[Math.min(made.length, modes.length - 1)];
    const w = { mode, terminated: false, jobs: 0, onmessage: null, onerror: null,
      terminate() { this.terminated = true; },
      postMessage(msg, transfer) {
        assert.ok(transfer?.[0] instanceof ArrayBuffer && transfer[0] === msg.buf, 'pixels go as one transferred copy');
        this.jobs++;
        if (this.mode === 'hang') return;
        if (this.mode === 'crash') { setTimeout(() => this.onerror?.({ message: 'boom', preventDefault() {} }), 1); return; }
        const n = msg.W * msg.H, frames = msg.ts.map((t, i) => ({ t, g: new Uint8Array(msg.buf, i * n, n) }));
        setTimeout(() => this.onmessage?.({ data: { id: msg.id, res: { worker: true, n: frames.length, sum: frames.reduce((a, f) => a + f.g[0], 0) } } }), 5);
      } };
    made.push(w);
    if (mode !== 'nostart') setTimeout(() => w.onmessage?.({ data: { ready: true } }), 1);
    return w;
  };
  return { spawn, made };
}
const tinyFrames = (n = 6, W = 4, H = 3) => Array.from({ length: n }, (_, i) => ({ t: i / 60, g: new Uint8Array(W * H).fill(i + 1) }));

test('worker client: frames are copied, never detached, and a second run on the same frames works', async () => {
  const { spawn, made } = fakeWorkerFactory(['ok']);
  const c = makeDetectClient({ spawn, fallback: () => ({ main: true }) });
  const fr = tinyFrames();
  const a = await c.run(fr, 4, 3, [1, 1]);
  assert.deepEqual(a, { worker: true, n: 6, sum: 21 });
  assert.ok(framesUsable(fr, 4, 3), 'the caller keeps its pixels');
  assert.deepEqual(await c.run(fr, 4, 3, [1, 1]), a);
  assert.equal(made.length, 1); assert.equal(made[0].jobs, 2); assert.equal(c.stats.fallback, 0);
  const { buf, ts } = packFrames(fr, 4, 3);
  assert.equal(buf.byteLength, 72); assert.deepEqual(ts, fr.map((f) => f.t));
});

test('worker client: concurrent runs are serialised', async () => {
  const { spawn, made } = fakeWorkerFactory(['ok']);
  const c = makeDetectClient({ spawn, fallback: () => ({ main: true }) });
  const fr = tinyFrames();
  const p = [c.run(fr, 4, 3, [1, 1]), c.run(fr, 4, 3, [1, 1]), c.run(tinyFrames(3), 4, 3, [1, 1])];
  await new Promise((r) => setTimeout(r, 3)); // the worker has started and has the first job
  assert.equal(made[0].jobs, 1, 'the second job waits for the first');
  assert.deepEqual((await Promise.all(p)).map((r) => r.n), [6, 6, 3]);
  assert.equal(made[0].jobs, 3);
});

test('worker client: a hung worker is terminated after a timeout, the job runs on the main thread, and the next job gets a new worker', async () => {
  const { spawn, made } = fakeWorkerFactory(['hang', 'ok']);
  const c = makeDetectClient({ spawn, fallback: (f) => ({ main: true, n: f.length }), timeoutFor: (n) => 10 * n });
  const fr = tinyFrames();
  assert.deepEqual(await c.run(fr, 4, 3, [1, 1]), { main: true, n: 6 });
  assert.ok(made[0].terminated); assert.equal(c.stats.timeouts, 1);
  assert.equal((await c.run(fr, 4, 3, [1, 1])).worker, true);
  assert.equal(made.length, 2);
  assert.ok(jobTimeout(400) > jobTimeout(50) && jobTimeout(50) >= 20000, 'timeout scales with the frame count');
});

test('worker client: a crash mid-job falls back with intact frames; workers that never start are given up on', async () => {
  const { spawn, made } = fakeWorkerFactory(['crash']);
  const c = makeDetectClient({ spawn, fallback: (f) => ({ main: true, sum: f.reduce((a, x) => a + x.g[0], 0) }) });
  const fr = tinyFrames();
  assert.deepEqual(await c.run(fr, 4, 3, [1, 1]), { main: true, sum: 21 });
  assert.ok(made[0].terminated); assert.equal(c.stats.crashes, 1);
  const ns = fakeWorkerFactory(['nostart']);
  const c2 = makeDetectClient({ spawn: ns.spawn, fallback: () => ({ main: true }), startTimeout: 15, maxFailures: 2 });
  for (let i = 0; i < 4; i++) assert.deepEqual(await c2.run(fr, 4, 3, [1, 1]), { main: true });
  assert.equal(ns.made.length, 2, 'stops trying after two failed starts');
  assert.ok(ns.made.every((w) => w.terminated));
});

test('worker client and detectShot refuse emptied frame buffers instead of returning garbage', async () => {
  const fr = tinyFrames();
  fr[2] = { t: fr[2].t, g: new Uint8Array(0) };
  let called = false;
  const c = makeDetectClient({ spawn: null, fallback: () => { called = true; return {}; } });
  assert.equal((await c.run(fr, 4, 3, [1, 1])).error, 'no-frames');
  assert.equal(called, false);
  assert.equal(detectShot(fr, 4, 3, [1, 1]).error, 'bad-frames');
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

/** A paused video whose frames start at phase + k/fps; seek number i in noCb presents without a frame callback. */
function gridVideo({ fps = 30, phase = 0.01, noCb = new Set(), hangFrom = Infinity, rvfc = true } = {}) {
  const ls = new Set(); let seeks = 0;
  const v = {
    _t: 0, pause() {},
    addEventListener(_, f) { ls.add(f); }, removeEventListener(_, f) { ls.delete(f); },
    set currentTime(t) {
      this._t = t; const i = seeks++;
      if (i >= hangFrom) return;
      setTimeout(() => {
        ls.forEach((f) => f());
        if (!noCb.has(i) && this._cb) { const cb = this._cb; this._cb = null; cb(0, { mediaTime: phase + Math.floor((t - phase) * fps + 1e-9) / fps }); }
      }, 1);
    },
    get currentTime() { return this._t; },
  };
  if (rvfc) { v.requestVideoFrameCallback = function (cb) { this._cb = cb; return 1; }; v.cancelVideoFrameCallback = function () { this._cb = null; }; }
  return v;
}

test('readFrames: one time base — frames whose callback is late keep their frame and get a grid time, not a half-frame jump', async () => {
  const grab = () => new Uint8Array(4);
  const out = await readFrames(gridVideo({ noCb: new Set([3, 4, 7]) }), { tStart: 0.5, tEnd: 0.5 + 10 / 30, fps: 30, seekOpts: { timeout: 200, grace: 5 } }, grab, 2, 2);
  assert.equal(out.frames.length, 10, 'late callbacks do not cost frames'); assert.equal(out.dropped, 0); assert.equal(out.estimated, 3);
  const dts = out.frames.slice(1).map((f, i) => f.t - out.frames[i].t);
  dts.forEach((d) => assert.ok(Math.abs(d - 1 / 30) < 1e-6, 'even spacing ' + d));
  // without the callback at all the requested interval's start is used: the same grid up to its phase
  const nc = await readFrames(gridVideo({ rvfc: false }), { tStart: 0.5, tEnd: 0.5 + 6 / 30, fps: 30, seekOpts: { timeout: 200 } }, grab, 2, 2);
  nc.frames.forEach((f, i) => assert.ok(Math.abs(f.t - i / 30) < 1e-9));
});

test('readFrames: abort signal, consecutive timeouts and the overall budget stop early with what was read', async () => {
  const grab = () => new Uint8Array(4), o = { tStart: 0, tEnd: 2, fps: 30, seekOpts: { timeout: 15, grace: 5 } };
  const ac = new AbortController(); let seen = 0;
  const a = await readFrames(gridVideo(), { ...o, signal: ac.signal, onProgress: (p, info) => { seen = info.frames; if (info.frames === 4) ac.abort(); } }, grab, 2, 2);
  assert.equal(a.stopped, 'abort'); assert.equal(a.frames.length, 4); assert.equal(seen, 4);
  const h = await readFrames(gridVideo({ hangFrom: 5 }), { ...o, maxTimeouts: 3 }, grab, 2, 2);
  assert.equal(h.stopped, 'timeouts'); assert.equal(h.frames.length, 5); assert.equal(h.dropped, 3);
  const b = await readFrames(gridVideo({ hangFrom: 2 }), { ...o, budgetMs: 40, maxTimeouts: 99 }, grab, 2, 2);
  assert.equal(b.stopped, 'budget'); assert.equal(b.frames.length, 2); assert.ok(b.dropped >= 1 && b.dropped <= 4);
});

/** A fake Worker that runs the real worker-side job (runJob) and, like the real one, transfers the buffer back. */
function realishWorkerFactory({ hang = false, badReply = false } = {}) {
  const made = [];
  const spawn = () => {
    const w = { terminated: false, jobs: [], onmessage: null, onerror: null, onmessageerror: null,
      terminate() { this.terminated = true; },
      postMessage(msg, transfer) {
        assert.equal(transfer?.[0], msg.buf, 'pixels go as one transferred buffer');
        this.jobs.push({ frames: msg.ts.length, bytes: msg.buf.byteLength, opts: msg.opts });
        if (hang) return;
        if (badReply) { setTimeout(() => !this.terminated && this.onmessageerror?.({}), 1); return; }
        const out = runJob(structuredClone(msg, { transfer: [msg.buf] }));
        setTimeout(() => !this.terminated && this.onmessage?.({ data: out }), 1);
      } };
    made.push(w);
    setTimeout(() => w.onmessage?.({ data: { ready: true } }), 1);
    return w;
  };
  return { spawn, made };
}
const benchClip = (o = {}) => {
  const W = 960, H = 540, ball = [470, 430];
  const cam = makeCam({ view: 'dtl', hand: 'R', f: focal(26, W), W, H, dist: 3, height: 1, ball, target: [485, 210] });
  return { W, H, ball, clip: renderReal(cam, { ballSpeed: 50, vla: 19, hla: 3, spin: 5500, spinAxis: 0 }, { ball, fps: 60, seed: 5, ballR: 3, noise: 2, ...o }) };
};

test('worker client: repeated frames are not copied, and the answer is identical to detectShot on all the frames', async () => {
  const { W, H, ball, clip } = benchClip({ dupEvery: 3 }); // the bench's "dup frames" clip
  const opts = { view: 'dtl', hand: 'R', ballR: 3 };
  const direct = detectShot(clip.frames, W, H, ball, opts);
  const { spawn, made } = realishWorkerFactory();
  const c = makeDetectClient({ spawn, fallback: () => assert.fail('no fallback expected') });
  const viaWorker = await c.run(clip.frames, W, H, ball, opts);
  assert.ok(direct.obs.length >= 10, 'the clip is tracked');
  // functions (toRef/fromRef/camData) cannot cross to a worker: the camera motion comes back as data (cam)
  const data = (r) => { const { toRef, fromRef, camData, cam, ...rest } = r; return rest; };
  assert.deepEqual(data(viaWorker), data(direct), 'same impact, points, frame indices, candidates and quality');
  assert.deepEqual(viaWorker.toRef(20, 100, 50), direct.toRef(20, 100, 50), 'camera mapping rebuilt from the posted data');
  const job = made[0].jobs[0];
  assert.ok(job.frames < clip.frames.length, `sent ${job.frames} of ${clip.frames.length} frames`);
  assert.equal(job.bytes, job.frames * W * H);
  assert.ok(framesUsable(clip.frames, W, H), 'the caller keeps its pixels');
  // a clip with no repeats goes unchanged
  const plain = benchClip();
  assert.equal(slimJob(plain.clip.frames, W, H, opts), null);
  assert.deepEqual(data(await c.run(plain.clip.frames, W, H, ball, opts)), data(detectShot(plain.clip.frames, W, H, ball, opts)));
  assert.equal(made[0].jobs[1].frames, plain.clip.frames.length);
});

test('worker client: the camera mapping of a moving camera survives the trip to the worker (functions cannot be posted)', async () => {
  const { W, H, ball, clip } = benchClip({ pan: [2.5, -0.4], shake: 0.5, dupEvery: 4 });
  const opts = { view: 'dtl', hand: 'R', ballR: 3 };
  const direct = detectShot(clip.frames, W, H, ball, opts);
  assert.ok(direct.quality.shaky, 'the camera is seen to move');
  const { spawn } = realishWorkerFactory();
  const c = makeDetectClient({ spawn, fallback: () => assert.fail('no fallback expected') });
  const viaWorker = await c.run(clip.frames, W, H, ball, opts);
  assert.equal(viaWorker.obs.length, direct.obs.length);
  for (const f of [0, 7, 15, 22, clip.frames.length - 1]) {
    const a = direct.toRef(f, 300, 200), b = viaWorker.toRef(f, 300, 200), p = direct.fromRef(f, 300, 200), q = viaWorker.fromRef(f, 300, 200);
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6 && Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-6, `frame ${f}: ${a} vs ${b}, ${p} vs ${q}`);
  }
});

test('worker client: cancel terminates the busy worker, the job resolves as cancelled, the next job starts at once', async () => {
  const hung = realishWorkerFactory({ hang: true });
  let n = 0;
  const spawn = () => (n++ === 0 ? hung.spawn() : realishWorkerFactory().spawn());
  const c = makeDetectClient({ spawn, fallback: () => assert.fail('a cancelled job must not fall back'), timeoutFor: () => 60000 });
  const fr = tinyFrames(8, 16, 12);
  const first = c.run(fr, 16, 12, [8, 6]);
  const queued = c.run(fr, 16, 12, [8, 6]);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(hung.made[0].jobs.length, 1, 'the first job is running');
  c.cancel();
  assert.deepEqual(await first, { error: 'cancelled' });
  assert.deepEqual(await queued, { error: 'cancelled' }, 'jobs queued before the cancel are dropped too');
  assert.ok(hung.made[0].terminated, 'the worker is terminated, not left to finish');
  assert.equal(c.stats.cancelled, 1); assert.equal(c.stats.timeouts, 0);
  const t0 = Date.now(), next = await c.run(fr, 16, 12, [8, 6]);
  assert.ok(!next.error || next.error !== 'cancelled', 'a job after the cancel runs');
  assert.ok(Date.now() - t0 < 1000, 'and does not wait behind the abandoned one');
  assert.equal(n, 2, 'on a fresh worker');
});

test('worker client: a reply that cannot be deserialised (messageerror) falls back to the main thread', async () => {
  const { spawn, made } = realishWorkerFactory({ badReply: true });
  const c = makeDetectClient({ spawn, fallback: (f) => ({ main: true, n: f.length }) });
  assert.deepEqual(await c.run(tinyFrames(), 4, 3, [1, 1]), { main: true, n: 6 });
  assert.ok(made[0].terminated); assert.equal(c.stats.crashes, 1);
});

test('worker client: the hang timeout is bounded for long clips', () => {
  assert.ok(jobTimeout(420) <= 90000, `420 frames: ${jobTimeout(420)} ms`);
  assert.ok(jobTimeout(30) >= 15000, 'short clips still get time for the worker to warm up');
});
