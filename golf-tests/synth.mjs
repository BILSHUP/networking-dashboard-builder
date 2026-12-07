// Synthetic "phone footage" for detector tests. Unlike the clean renderer in core.test.mjs this one adds the
// things real clips have: sensor noise, auto-exposure drift and light flicker, hand shake, motion blur
// (the ball is drawn as a streak over the shutter time), a small, low-contrast ball against a bright sky,
// a fast club head and a swaying golfer, textured trees/grass, and duplicated frames (variable frame rate).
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
 *      texAmp / treeAmp (texture strength of grass / trees; small = flat, hard to align) }
 */
export function renderReal(cam, truth, o = {}) {
  const W = o.W ?? 960, H = o.H ?? 540, fps = o.fps ?? 60, pre = o.pre ?? 10, post = o.post ?? 30, t0frac = o.t0frac ?? 0.5;
  const ball = o.ball, R0 = o.ballR ?? 3, r = rng(o.seed ?? 5);
  const sky = o.skyLevel ?? 200, ballV = o.ballLevel ?? 245, shutter = o.shutter ?? 0.5;
  const sim = simulate(truth, { z0: 0.0213 }, { dt: 0.0005, maxT: 3 });
  const at = (tau) => sim.pts[Math.max(0, Math.min(sim.pts.length - 1, Math.round(tau / 0.0005)))];
  const horizon = Math.round(H * 0.42), tex = texture(Math.ceil(W * 1.6) + 80, Math.ceil(H * 1.6) + 80, 99), tex2 = texture(W + 80, H + 80, 7, 2);
  const bgAt = (x, y) => {
    if (y < horizon - 40) return sky - (horizon - y) * 0.06 + tex(x, y) * 4; // bright, nearly flat sky
    if (y < horizon) return 60 + (tex(x * 1.5, y * 1.5) * 70 + tex2(x, y) * 30) * (o.treeAmp ?? 1); // trees: busy texture
    return 85 + (tex(x, y) * 35 + tex2(x, y) * 18) * (o.texAmp ?? 1); // grass
  };
  const frames = [], truthPts = [], shake = [], moves = [];
  let sx = 0, sy = 0;
  for (let i = 0; i < pre + post; i++) {
    const gain = 1 + (o.gainDrift ?? 0) * (i / (pre + post)) + (o.flicker ?? 0) * Math.sin(i * 2.1);
    const f = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) f[y * W + x] = bgAt(x + 40, y + 40);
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
    if (cov) for (let k = 0; k < f.length; k++) if (cov[k]) f[k] = f[k] * (1 - Math.min(1, cov[k])) + ballV * Math.min(1, cov[k]);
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
    frames.push({ t: i / fps, g });
    if (o.dupEvery && i % o.dupEvery === o.dupEvery - 1) { frames.push({ t: (i + 0.5) / fps, g: new Uint8Array(g) }); if (truthPts[frames.length - 2]) truthPts[frames.length - 1] = truthPts[frames.length - 2]; }
  }
  return { frames, truthPts, impact: pre, W, H, shake, moves, horizon };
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
