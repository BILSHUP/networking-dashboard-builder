// Synthetic "phone footage" for detector tests. Unlike the clean renderer in core.test.mjs this one adds the
// things real clips have: sensor noise, auto-exposure drift and light flicker, hand shake, motion blur
// (the ball is drawn as a streak over the shutter time), a small, low-contrast ball against a bright sky,
// a fast club head and a swaying golfer, textured trees/grass, and duplicated frames (variable frame rate).
// Harder conditions (all optional, off by default): sun glare that saturates the sky around the ball's
// path, drifting clouds, wind-blown trees, birds crossing the sky, dropped frames (timestamp gaps),
// per-frame JPEG-style block compression, and a real H.264 round trip through ffmpeg.
import { spawnSync } from 'node:child_process';
import { simulate } from '../public/golf/js/physics.js';

function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 16807) % 2147483647) / 2147483647); }
function gauss(r) { let u = 0; for (let i = 0; i < 6; i++) u += r(); return (u - 3) * 1.41; } // ~N(0,1)

/** Smooth value-noise texture, tiled, so a shaken camera sees real image differences. */
function texture(w, h, seed, cell = 6) {
  const r = rng(seed), gw = Math.ceil(w / cell) + 3, gh = Math.ceil(h / cell) + 3, grid = new Float32Array(gw * gh);
  for (let i = 0; i < grid.length; i++) grid[i] = r();
  return (x, y) => {
    x = Math.max(0, x) / cell; y = Math.max(0, y) / cell;
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const g = (a, b) => grid[Math.min(gh - 1, b) * gw + Math.min(gw - 1, a)];
    return (g(x0, y0) * (1 - fx) + g(x0 + 1, y0) * fx) * (1 - fy) + (g(x0, y0 + 1) * (1 - fx) + g(x0 + 1, y0 + 1) * fx) * fy;
  };
}

/**
 * o: { W,H, fps, pre, post, t0frac, ball:[u,v], ballR, seed,
 *      noise (sigma, grey levels), gainDrift (fraction over clip), flicker (amplitude fraction),
 *      shake (px sigma, random walk), shutter (fraction of frame time the shutter is open; 1 = full blur),
 *      skyLevel, ballLevel, dupEvery (repeat every Nth frame), club (bool),
 *      camera moves (all per frame, starting from frame 0): pan [px, px] (the phone turns), dolly (px of
 *      sideways parallax at the bottom row: the phone moves sideways, near ground slides more than the far
 *      background), roll (radians), zoom (scale factor, e.g. 1.003), bob (px amplitude of a walking bounce),
 *      whip [frame, px/frame²] (a pan that speeds up), rs (rolling-shutter skew, fraction of the frame's motion),
 *      texAmp / treeAmp (texture strength of grass / trees; small = flat, hard to align),
 *      glare: { x, y, r, level } (sun bloom added before clipping; x,y in pixels, or fractions of W,H if <= 1),
 *      clouds (contrast, grey levels), cloudDrift (px/frame), wind (px of tree sway),
 *      birds (count of dark specks crossing the sky), dropRate (probability a frame is missing),
 *      jpegQ (1-100, per-frame 8x8 DCT quantisation), h264Crf (ffmpeg libx264 round trip, if ffmpeg exists) }
 */
export function renderReal(cam, truth, o = {}) {
  const W = o.W ?? 960, H = o.H ?? 540, fps = o.fps ?? 60, pre = o.pre ?? 10, post = o.post ?? 30, t0frac = o.t0frac ?? 0.5;
  const ball = o.ball, R0 = o.ballR ?? 3, r = rng(o.seed ?? 5);
  const sky = o.skyLevel ?? 200, ballV = o.ballLevel ?? 245, shutter = o.shutter ?? 0.5;
  const sim = simulate(truth, { z0: 0.0213 }, { dt: 0.0005, maxT: 3 });
  const at = (tau) => sim.pts[Math.max(0, Math.min(sim.pts.length - 1, Math.round(tau / 0.0005)))];
  const horizon = Math.round(H * 0.42), tex = texture(Math.ceil(W * 1.6) + 80, Math.ceil(H * 1.6) + 80, 99), tex2 = texture(W + 80, H + 80, 7, 2);
  const clouds = o.clouds ?? 0, drift = o.cloudDrift ?? 0, wind = o.wind ?? 0;
  const ctex = clouds ? texture(Math.ceil(W * 1.6) + 400, H + 80, 31, 40) : null;
  let fi = 0; // frame being drawn: clouds drift and trees sway over time
  const bgAt = (x, y) => {
    if (y < horizon - 40) {
      let v = sky - (horizon - y) * 0.06 + tex(x, y) * 4; // bright, nearly flat sky
      if (ctex) { const c = ctex(x + 200 + drift * fi, y); v += clouds * Math.max(0, c - 0.45) * 2.2 - clouds * 0.2; }
      return v;
    }
    if (y < horizon) { const wx = wind ? x + Math.sin(fi * 0.9 + y * 0.11 + x * 0.013) * wind : x; return 60 + (tex(wx * 1.5, y * 1.5) * 70 + tex2(Math.max(0, wx), y) * 30) * (o.treeAmp ?? 1); } // trees: busy texture
    return 85 + (tex(x, y) * 35 + tex2(x, y) * 18) * (o.texAmp ?? 1); // grass
  };
  // glare: a sun bloom added on top of everything (before the sensor clips at 255)
  let gl = null;
  if (o.glare) {
    const gx = o.glare.x <= 1 ? o.glare.x * W : o.glare.x, gy = o.glare.y <= 1 ? o.glare.y * H : o.glare.y;
    gl = { x: gx, y: gy, r: o.glare.r ?? 120, level: o.glare.level ?? 90 };
  }
  // birds: dark specks crossing the sky at ball-like image speeds, flapping (size changes)
  const birds = [];
  for (let b = 0; b < (o.birds ?? 0); b++) {
    birds.push({ x: r() * W, y: 20 + r() * (horizon - 80), vx: (r() < 0.5 ? -1 : 1) * (3 + r() * 9), vy: (r() - 0.5) * 3, s: 1.2 + r() * 1.3, lvl: 50 + r() * 50, ph: r() * 6 });
  }
  const frames = [], truthPts = [], shake = [], moves = [], hidden = [];
  let sx = 0, sy = 0;
  for (let i = 0; i < pre + post; i++) {
    fi = i;
    const gain = 1 + (o.gainDrift ?? 0) * (i / (pre + post)) + (o.flicker ?? 0) * Math.sin(i * 2.1);
    const f = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) f[y * W + x] = bgAt(x + 40, y + 40);
    for (const b of birds) {
      const s = b.s * (1 + 0.45 * Math.sin(i * 1.7 + b.ph));
      splat(f, W, H, b.x + b.vx * i, b.y + b.vy * i, s * 1.8, Math.max(0.8, s * 0.7), b.lvl);
    }
    // golfer: large dark body that sways
    const sway = Math.sin(i * 0.3) * 10;
    for (let y = Math.round(ball[1] - 280); y < ball[1] + 30; y++) for (let x = Math.round(ball[0] - 150 + sway); x < ball[0] - 70 + sway; x++) if (y >= 0 && x >= 0 && x < W && y < H) f[y * W + x] = 40;
    // club head: swings down through the ball at impact and up the other side (fast, small, dark-ish metal + bright glint)
    const tImp = (i - pre + 1) / fps - t0frac / fps;
    const ph = tImp * 22; // radians/sec of the swing arc
    if (o.club !== false && Math.abs(ph) < 2.2) {
      const cxh = ball[0] - 110 + Math.sin(ph) * 120, cyh = ball[1] + 4 - (1 - Math.cos(ph)) * 160;
      splat(f, W, H, cxh, cyh, 7, 3, 90, 1);
    }
    // the ball: streak over the shutter interval, anti-aliased, size from distance
    const t1 = (i - pre + 1) / fps - t0frac / fps, t0 = t1 - shutter / fps;
    // enough sub-steps that the stamped discs overlap into a continuous streak, like a real exposure
    const end = (tau) => { if (tau <= 0) return ball; const p = at(tau); return cam.project([p.x, p.y, p.z]) || ball; };
    const e0 = end(t0), e1 = end(t1);
    const S = Math.min(400, Math.max(9, Math.ceil(Math.hypot(e1[0] - e0[0], e1[1] - e0[1]) / 0.5)));
    let cov = null;
    for (let s = 0; s < S; s++) {
      const tau = t0 + ((s + 0.5) / S) * (t1 - t0);
      let q, rad;
      if (tau <= 0) { q = ball; rad = R0; } else {
        const p = at(tau); const pr = cam.project([p.x, p.y, p.z]); if (!pr) continue;
        q = pr; rad = Math.max(0.6, (0.0213 * cam.f) / pr[2]);
      }
      cov = cov || new Float32Array(W * H);
      stamp(cov, W, H, q[0], q[1], rad, 1 / S);
    }
    if (t1 > 0) { const p = at(t1 - (shutter / fps) / 2), q = cam.project([p.x, p.y, p.z]); if (q) truthPts[frames.length] = q; }
    // a ball inside a saturated glare patch cannot be seen by any tracker: mark it hidden for scoring
    const tq = truthPts[frames.length];
    if (gl && tq) { const d2 = ((tq[0] - gl.x) ** 2 + (tq[1] - gl.y) ** 2) / (gl.r * gl.r), bgv = bgAt(tq[0] + 40, tq[1] + 40) * gain + gl.level * (Math.exp(-d2) + 0.25 * Math.exp(-d2 / 6)) * gain; if (bgv > 245) hidden[frames.length] = true; }
    if (cov) for (let k = 0; k < f.length; k++) if (cov[k]) f[k] = f[k] * (1 - Math.min(1, cov[k])) + ballV * Math.min(1, cov[k]);
    if (gl) {
      const R = gl.r * 2.5, y0 = Math.max(0, Math.floor(gl.y - R)), y1 = Math.min(H - 1, Math.ceil(gl.y + R)), x0 = Math.max(0, Math.floor(gl.x - R)), x1 = Math.min(W - 1, Math.ceil(gl.x + R));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const d2 = ((x - gl.x) ** 2 + (y - gl.y) ** 2) / (gl.r * gl.r); f[y * W + x] += gl.level * Math.exp(-d2) + gl.level * 0.25 * Math.exp(-d2 / 6); }
    }
    const g = new Uint8Array(W * H);
    const mv = { tx: sx + (o.pan?.[0] ?? 0) * i, ty: sy + (o.pan?.[1] ?? 0) * i + (o.bob ?? 0) * Math.sin(i * 0.7), d: (o.dolly ?? 0) * i, rot: (o.roll ?? 0) * i, z: (o.zoom ?? 1) ** i };
    // rolling shutter: rows are read top to bottom, so a moving camera skews the picture
    if (o.rs) { const pm = moves[moves.length - 1]; mv.rs = pm ? [(mv.tx - pm.tx) * o.rs, (mv.ty - pm.ty) * o.rs] : [0, 0]; }
    if (o.whip) { const k = Math.max(0, i - o.whip[0]); mv.tx += o.whip[1] * k * k * 0.5; } // pan that accelerates from frame whip[0]
    if (mv.d || mv.rot || mv.z !== 1 || mv.rs) warpInPlace(f, W, H, mv, horizon, bgAt);
    else if (mv.tx || mv.ty) shiftInPlace(f, W, H, mv.tx, mv.ty, bgAt);
    shake.push([-sx, -sy]); moves.push(mv);
    sx += gauss(r) * (o.shake ?? 0); sy += gauss(r) * (o.shake ?? 0);
    sx *= 0.9; sy *= 0.9; // a hand-held phone wobbles around a mean position (frame 0 is the reference)
    for (let k = 0; k < g.length; k++) g[k] = Math.max(0, Math.min(255, Math.round(f[k] * gain + gauss(r) * (o.noise ?? 0))));
    if (o.jpegQ) jpegish(g, W, H, o.jpegQ);
    // a dropped frame: the phone never delivered it (the ball jumps twice as far, timestamps show a gap).
    // Never drop around the swing's start so every clip still has a rest frame and the impact.
    if (o.dropRate && i > 2 && i !== pre - 1 && i !== pre && r() < o.dropRate) { delete truthPts[frames.length]; delete hidden[frames.length]; continue; }
    frames.push({ t: i / fps, g });
    if (o.dupEvery && i % o.dupEvery === o.dupEvery - 1) { frames.push({ t: (i + 0.5) / fps, g: new Uint8Array(g) }); if (truthPts[frames.length - 2]) truthPts[frames.length - 1] = truthPts[frames.length - 2]; }
  }
  if (o.h264Crf) h264RoundTrip(frames, W, H, fps, o.h264Crf);
  return { frames, truthPts, hidden, impact: pre, W, H, shake, moves, horizon };
}

const QL = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const COS = (() => { const c = new Float64Array(64); for (let x = 0; x < 8; x++) for (let u = 0; u < 8; u++) c[x * 8 + u] = Math.cos(((2 * x + 1) * u * Math.PI) / 16) * (u ? 0.5 : Math.sqrt(1 / 8)); return c; })();
/** JPEG-style intra compression of a greyscale frame in place: 8x8 DCT, quantise with the standard table. */
export function jpegish(g, W, H, q) {
  const s = q < 50 ? 5000 / q : 200 - 2 * q, Q = QL.map((v) => Math.max(1, Math.floor((v * s + 50) / 100)));
  const blk = new Float64Array(64), tmp = new Float64Array(64), co = new Float64Array(64);
  for (let by = 0; by + 8 <= H; by += 8) for (let bx = 0; bx + 8 <= W; bx += 8) {
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) blk[y * 8 + x] = g[(by + y) * W + bx + x] - 128;
    // separable forward DCT (orthonormal)
    for (let y = 0; y < 8; y++) for (let u = 0; u < 8; u++) { let a = 0; for (let x = 0; x < 8; x++) a += blk[y * 8 + x] * COS[x * 8 + u]; tmp[y * 8 + u] = a; }
    for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) { let a = 0; for (let y = 0; y < 8; y++) a += tmp[y * 8 + u] * COS[y * 8 + v]; co[v * 8 + u] = Math.round(a / Q[v * 8 + u]) * Q[v * 8 + u]; }
    for (let y = 0; y < 8; y++) for (let u = 0; u < 8; u++) { let a = 0; for (let v = 0; v < 8; v++) a += co[v * 8 + u] * COS[y * 8 + v]; tmp[y * 8 + u] = a; }
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { let a = 0; for (let u = 0; u < 8; u++) a += tmp[y * 8 + u] * COS[x * 8 + u]; g[(by + y) * W + bx + x] = Math.max(0, Math.min(255, Math.round(a + 128))); }
  }
}

let hasFfmpeg = null;
export const ffmpegAvailable = () => (hasFfmpeg ??= !spawnSync('ffmpeg', ['-version']).error);
/** Encode the clip with libx264 (4:2:0, inter-frame prediction) and decode it again, in place. */
function h264RoundTrip(frames, W, H, fps, crf) {
  if (!ffmpegAvailable()) throw new Error('h264Crf needs ffmpeg on PATH');
  const raw = Buffer.concat(frames.map((f) => Buffer.from(f.g.buffer, f.g.byteOffset, f.g.length)));
  const enc = spawnSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${W}x${H}`, '-r', String(fps), '-i', '-',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-g', '30', '-pix_fmt', 'yuv420p', '-f', 'h264', '-'], { input: raw, maxBuffer: 2 ** 30 });
  if (enc.status) throw new Error('ffmpeg encode failed: ' + enc.stderr);
  const dec = spawnSync('ffmpeg', ['-v', 'error', '-f', 'h264', '-i', '-', '-fps_mode', 'passthrough', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], { input: enc.stdout, maxBuffer: 2 ** 31 });
  if (dec.status) throw new Error('ffmpeg decode failed: ' + dec.stderr);
  const n = W * H;
  if (dec.stdout.length !== n * frames.length) throw new Error(`h264 round trip returned ${dec.stdout.length / n} frames, sent ${frames.length}`);
  frames.forEach((f, i) => { f.g = new Uint8Array(dec.stdout.subarray(i * n, (i + 1) * n)); });
}

/** Whole-scene camera shake: content moves by (-sx,-sy) (sub-pixel, bilinear). Truth stays in frame-0 pixels. */
function shiftInPlace(f, W, H, sx, sy, bgAt) {
  const src = new Float32Array(f);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const X = x + sx, Y = y + sy;
    if (X < 0 || Y < 0 || X >= W - 1 || Y >= H - 1) { f[y * W + x] = bgAt(X + 40, Y + 40); continue; }
    const x0 = X | 0, y0 = Y | 0, fx = X - x0, fy = Y - y0, k = y0 * W + x0;
    f[y * W + x] = (src[k] * (1 - fx) + src[k + 1] * fx) * (1 - fy) + (src[k + W] * (1 - fx) + src[k + W + 1] * fx) * fy;
  }
}

/**
 * General camera move: output pixel (x,y) shows the frame-0 scene at (X,Y) = turn/roll/zoom of (x,y), plus a
 * sideways parallax that grows with closeness (rows further below the horizon are nearer ground). The ball
 * is warped with the ground under it, so truth stays in frame-0 pixels.
 */
export function cameraMap(m, W, H, horizon, x, y) {
  const cx = W / 2, cy = H / 2, c = Math.cos(m.rot) / m.z, s = Math.sin(m.rot) / m.z;
  const Y = cy + (x - cx) * s + (y - cy) * c + m.ty;
  const X = cx + (x - cx) * c - (y - cy) * s + m.tx + (m.d * Math.max(0, Y - horizon)) / (H - horizon);
  return [X, Y];
}
function warpInPlace(f, W, H, m, horizon, bgAt) {
  const src = new Float32Array(f);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let [X, Y] = cameraMap(m, W, H, horizon, x, y);
    if (m.rs) { const fr = y / H - 0.5; X += m.rs[0] * fr; Y += m.rs[1] * fr; }
    if (X < 0 || Y < 0 || X >= W - 1 || Y >= H - 1) { f[y * W + x] = bgAt(X + 40, Y + 40); continue; }
    const x0 = X | 0, y0 = Y | 0, fx = X - x0, fy = Y - y0, k = y0 * W + x0;
    f[y * W + x] = (src[k] * (1 - fx) + src[k + 1] * fx) * (1 - fy) + (src[k + W] * (1 - fx) + src[k + W + 1] * fx) * fy;
  }
}

function stamp(cov, W, H, cx, cy, r, wgt) {
  const ss = 3;
  for (let y = Math.floor(cy - r - 1); y <= cy + r + 1; y++) for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x++) {
    if (x < 0 || y < 0 || x >= W || y >= H) continue;
    let c = 0;
    for (let a = 0; a < ss; a++) for (let b = 0; b < ss; b++) { const px = x + (a + 0.5) / ss, py = y + (b + 0.5) / ss; if ((px - cx - 0.5) ** 2 + (py - cy - 0.5) ** 2 <= r * r) c++; }
    cov[y * W + x] += (c / (ss * ss)) * wgt;
  }
}
function splat(f, W, H, cx, cy, rx, ry, val) {
  for (let y = Math.floor(cy - ry); y <= cy + ry; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
    if (x < 0 || y < 0 || x >= W || y >= H) continue;
    if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) f[y * W + x] = val;
  }
}
