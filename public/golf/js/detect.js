// Ball detection + tracking on greyscale frames. Pure functions (no DOM) so they can be unit-tested.
// frames: [{ t: seconds, g: Uint8Array(W*H) }]
//
// Built for real phone footage, not just clean renders:
//  - duplicated frames (variable-frame-rate clips, seeking past the real frame rate) are dropped first
//  - hand shake is removed by estimating a sub-pixel global shift between neighbouring frames
//  - auto-exposure / flicker is removed by matching the neighbours' brightness to the frame
//  - thresholds come from each frame's own noise level instead of a fixed number
//  - a motion-blurred ball (a faint streak) is found with hysteresis + merging of nearby fragments;
//    blob shape (orientation, length, thickness) tells a streak along the flight from the golfer's residue
//  - a streak too faint for any pixel to stand out is found right after impact by summing along rays from
//    the ball (launchRay), and streak points are re-centred on the whole streak (refineStreaks)
//  - finished paths are judged as whole trajectories (trackFit), dropping outliers and filling gaps

// ---- small image helpers ------------------------------------------------------

function sampleMean(g, step = 13) { let s = 0, n = 0; for (let k = 0; k < g.length; k += step) { s += g[k]; n++; } return n ? s / n : 0; }

/** Box-downsample by `f` into a Float32Array (cached on the frame object). */
function small(fr, W, H, f = 4) {
  if (fr._s && fr._s.f === f) return fr._s;
  const w = Math.floor(W / f), h = Math.floor(H / f), d = new Float32Array(w * h), g = fr.g;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0;
    for (let j = 0; j < f; j++) { const row = (y * f + j) * W + x * f; for (let i = 0; i < f; i++) s += g[row + i]; }
    d[y * w + x] = s / (f * f);
  }
  return (fr._s = { f, w, h, d, m: sampleMean(g) });
}

/** Mean truncated |a(x,y) - k*b(x+dx,y+dy)| over a sparse grid inside a box, for shift search. */
function sad(a, b, w, h, dx, dy, k, step, box) {
  let s = 0, n = 0;
  const [x0, y0, x1, y1] = box;
  for (let y = y0; y < y1; y += step) {
    const yb = y + dy; if (yb < 0 || yb >= h) continue;
    for (let x = x0; x < x1; x += step) {
      const xb = x + dx; if (xb < 0 || xb >= w) continue;
      const d = Math.abs(a[y * w + x] - k * b[yb * w + xb]);
      s += d < 24 ? d : 24; n++;
    }
  }
  return n ? s / n : 1e9;
}
const parab = (l, c, r) => { const den = l - 2 * c + r; return den > 1e-9 ? Math.max(-0.5, Math.min(0.5, (0.5 * (l - r)) / den)) : 0; };

/**
 * Global translation of frame b relative to frame a: a(x,y) ≈ gain * b(x+dx, y+dy).
 * The picture is cut into tiles. A coarse search on a 4x-downsampled image proposes shifts (plus "no
 * shift"); every tile then checks the proposals at full resolution and votes for the one that fits it
 * best. A big moving golfer only wins the tiles it covers, so the still background decides. The winning
 * shift is refined to sub-pixel accuracy on the tiles that voted for it.
 */
export function estimateShift(fa, fb, W, H, maxShift = 16, hint = null) {
  const A = small(fa, W, H), B = small(fb, W, H), gain = A.m / Math.max(1, B.m);
  const R = Math.ceil(maxShift / A.f), TX = 4, TY = 3, m = maxShift + 2;
  const tiles = [];
  for (let ty = 0; ty < TY; ty++) for (let tx = 0; tx < TX; tx++) {
    const cb = [R + Math.floor((tx * (A.w - 2 * R)) / TX), R + Math.floor((ty * (A.h - 2 * R)) / TY), R + Math.floor(((tx + 1) * (A.w - 2 * R)) / TX), R + Math.floor(((ty + 1) * (A.h - 2 * R)) / TY)];
    const fbx = [m + Math.floor((tx * (W - 2 * m)) / TX), m + Math.floor((ty * (H - 2 * m)) / TY), m + Math.floor(((tx + 1) * (W - 2 * m)) / TX), m + Math.floor(((ty + 1) * (H - 2 * m)) / TY)];
    tiles.push({ cb, fb: fbx });
  }
  // 1. proposals from the coarse search
  const props = [[0, 0]];
  for (const t of tiles) {
    let best = [0, 0], bs = Infinity;
    // with a hint (the previous frame's shift) only look nearby: hand shake changes slowly
    const hx = hint ? Math.round(hint.dx / A.f) : 0, hy = hint ? Math.round(hint.dy / A.f) : 0, Rs = hint ? 1 : R;
    for (let dy = hy - Rs; dy <= hy + Rs; dy++) for (let dx = hx - Rs; dx <= hx + Rs; dx++) {
      if (Math.abs(dx) > R || Math.abs(dy) > R) continue;
      const v = sad(A.d, B.d, A.w, A.h, dx, dy, gain, 1, t.cb); if (v < bs) { bs = v; best = [dx, dy]; }
    }
    const p = [best[0] * A.f, best[1] * A.f];
    if (!props.some((q) => q[0] === p[0] && q[1] === p[1])) props.push(p);
  }
  // 2. every tile refines each proposal at full resolution and votes
  const a = fa.g, b = fb.g;
  const descend = (box, x, y) => {
    const memo = new Map(), at = (dx, dy) => { const k = dx * 1000 + dy; if (!memo.has(k)) memo.set(k, sad(a, b, W, H, dx, dy, gain, 3, box)); return memo.get(k); };
    for (let it = 0; it < 6; it++) {
      let bx = x, by = y, bv = at(x, y);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const v = at(x + dx, y + dy); if (v < bv) { bv = v; bx = x + dx; by = y + dy; } }
      if (bx === x && by === y) break; x = bx; y = by;
    }
    return { x, y, v: at(x, y) };
  };
  const votes = new Map();
  for (const t of tiles) {
    const r = props.map((p) => descend(t.fb, p[0], p[1])).sort((p, q) => p.v - q.v);
    const zero = r.find((q) => q.x === 0 && q.y === 0)?.v ?? sad(a, b, W, H, 0, 0, gain, 3, t.fb);
    // a flat tile (sky) shows no evidence either way: it votes "no shift" but takes no part in refining
    if (zero - r[0].v < 0.4 && !(r[0].x === 0 && r[0].y === 0)) { add(votes, 0, 0, { ...t, flat: true }); continue; }
    add(votes, r[0].x, r[0].y, t);
  }
  let win = null;
  for (const v of votes.values()) if (!win || v.tiles.length > win.tiles.length) win = v;
  const use = win.tiles.filter((t) => !t.flat);
  if (!use.length) return { dx: 0, dy: 0, gain, residual: 0 };
  // 3. integer descent + sub-pixel refinement on the winning tiles
  const memo = new Map(), at = (dx, dy) => { const k = dx * 1000 + dy; if (!memo.has(k)) { let s = 0; for (const t of use) s += sad(a, b, W, H, dx, dy, gain, 2, t.fb); memo.set(k, s / use.length); } return memo.get(k); };
  const mid = (k) => { const v = use.map((t) => t[k]).sort((p, q) => p - q); return v[v.length >> 1]; };
  let x = mid('vx'), y = mid('vy');
  for (let it = 0; it < 6; it++) {
    let bx = x, by = y, bv = at(x, y);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const v = at(x + dx, y + dy); if (v < bv) { bv = v; bx = x + dx; by = y + dy; } }
    if (bx === x && by === y) break; x = bx; y = by;
  }
  const c = at(x, y);
  return { dx: x + parab(at(x - 1, y), c, at(x + 1, y)), dy: y + parab(at(x, y - 1), c, at(x, y + 1)), gain, residual: c };
}
function add(votes, x, y, t) {
  t = { ...t, vx: x, vy: y };
  for (const v of votes.values()) if (Math.abs(v.x - x) <= 1 && Math.abs(v.y - y) <= 1) { v.tiles.push(t); return; }
  votes.set(x * 1000 + y, { x, y, tiles: [t] });
}

/** Bilinear sample of g at (x,y), clamped. */
function bil(g, W, H, x, y) {
  if (x < 0) x = 0; else if (x > W - 1.001) x = W - 1.001;
  if (y < 0) y = 0; else if (y > H - 1.001) y = H - 1.001;
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, k = y0 * W + x0;
  return (g[k] * (1 - fx) + g[k + 1] * fx) * (1 - fy) + (g[k + W] * (1 - fx) + g[k + W + 1] * fx) * fy;
}

/** Robust noise level (sigma) of a difference image a - k*b(shifted), from a sparse sample (histogram median). */
function diffSigma(a, b, W, H, sh) {
  const hist = new Uint32Array(256);
  const shifted = Math.abs(sh.dx) > 0.2 || Math.abs(sh.dy) > 0.2;
  let n = 0;
  for (let k = 7; k < a.length; k += 53) {
    let bv;
    if (shifted) { const x = k % W, y = (k - x) / W; bv = bil(b, W, H, x + sh.dx, y + sh.dy); } else bv = b[k];
    hist[Math.min(255, Math.round(Math.abs(a[k] - sh.gain * bv)))]++; n++;
  }
  let c = 0, i = 0;
  for (; i < 256; i++) { c += hist[i]; if (c * 2 >= n) break; }
  // interpolate inside the median bin so small noise levels are not rounded to 0 or 1
  const below = c - hist[i], frac = hist[i] ? (n / 2 - below) / hist[i] : 0.5;
  return 1.4826 * Math.max(0, i - 0.5 + frac);
}

/**
 * Mean absolute difference of the patch around the ball versus a reference frame, after removing any
 * overall brightness change measured on a ring just outside the patch (auto-exposure, cloud, flicker).
 */
function patchDiff(a, b, W, H, bx, by, r) {
  const R = 2 * r + 2;
  let rs = 0, rn = 0;
  for (let y = Math.max(0, by - R); y <= Math.min(H - 1, by + R); y++) for (let x = Math.max(0, bx - R); x <= Math.min(W - 1, bx + R); x++) {
    if (Math.abs(x - bx) <= r + 1 && Math.abs(y - by) <= r + 1) continue;
    rs += a[y * W + x] - b[y * W + x]; rn++;
  }
  const dc = rn ? rs / rn : 0;
  let s = 0, n = 0;
  const x0 = Math.max(0, bx - r), x1 = Math.min(W - 1, bx + r), y0 = Math.max(0, by - r), y1 = Math.min(H - 1, by + r);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { s += Math.abs(a[y * W + x] - b[y * W + x] - dc); n++; }
  return n ? s / n : 0;
}
export const ballPatchScore = patchDiff;

/** Drop frames that repeat the previous one (VFR clips, over-sampled seeking). Returns kept indices. */
export function dedupe(frames, W, H) {
  const keep = [0];
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i].g, b = frames[keep[keep.length - 1]].g;
    let s = 0, n = 0, mx = 0;
    for (let k = 3; k < a.length; k += 7) { const d = Math.abs(a[k] - b[k]); s += d; n++; if (d > mx) mx = d; }
    if (s / n > 0.35 || mx > 10) keep.push(i); // a repeat is the same picture: tiny mean AND no real change anywhere
  }
  return keep;
}

/**
 * Impact = the first frame where the ball has left its resting spot for good.
 * Returns the index of the first frame that shows the ball gone (so index-1 is the last "at rest" frame).
 * The threshold adapts to how much the patch jitters before the swing (noise, shake, compression).
 */
export function findImpact(frames, W, H, ball, r = 4, from = 1, shifts = null) {
  const ref = frames[Math.max(0, from - 1)], bx0 = Math.round(ball[0]), by0 = Math.round(ball[1]);
  // Follow the resting ball from frame to frame: predict where camera motion moved it (global shift),
  // then refine by a small sub-pixel local search. A moving camera with parallax (a gimbal shot, a
  // hand-held phone) moves the ground near the ball differently from the background.
  const pos = [], sc = [];
  let px = ball[0], py = ball[1], lastS = { dx: 0, dy: 0 }, accept = Infinity;
  const moving = !!shifts && shifts.some((s) => s && (s.dx || s.dy));
  for (let i = 0; i < frames.length; i++) {
    const s = shifts?.[i] || { dx: 0, dy: 0 };
    px += s.dx - lastS.dx; py += s.dy - lastS.dy; lastS = s;
    const g = frames[i].g;
    let best, bxp = px, byp = py;
    if (!moving) best = patchDiffAt(g, ref.g, W, H, Math.round(px), Math.round(py), bx0, by0, r);
    else {
      best = patchDiffF(g, ref.g, W, H, px, py, bx0, by0, r);
      if (i >= from) for (let dy = -2; dy <= 2; dy += 0.5) for (let dx = -2; dx <= 2; dx += 0.5) {
        if (!dx && !dy) continue;
        const v = patchDiffF(g, ref.g, W, H, px + dx, py + dy, bx0, by0, r);
        if (v < best) { best = v; bxp = px + dx; byp = py + dy; }
      }
    }
    if (best < accept) { px = bxp; py = byp; } // still the ball: follow it; otherwise keep predicting
    pos.push([px, py]); sc.push(best);
    if (i === from + 4) { const pre = sc.slice(from).sort((a, b) => a - b); accept = Math.max(8, pre[pre.length - 1] * 1.6 + 3); }
  }
  const pre = sc.slice(from, from + 5).sort((a, b) => a - b);
  const base = pre[0] || 0, spread = (pre[pre.length - 1] || 0) - base;
  const thr = Math.max(8, base * 2.5 + 5, base + spread * 2 + 4);
  for (let i = from; i < frames.length - 2; i++) {
    if (sc[i] > thr && sc[i + 1] > thr * 0.7 && sc[i + 2] > thr * 0.7) return { index: i, score: sc[i], thr, pos, sc };
  }
  return null;
}
/** patchDiffAt with the moving frame sampled at a sub-pixel position (bilinear). */
function patchDiffF(a, b, W, H, ax, ay, bx, by, r) {
  const R = 2 * r + 2; let rs = 0, rn = 0, s = 0, n = 0;
  const ok = (X, Y) => X >= 0 && Y >= 0 && X < W && Y < H;
  for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
    if (Math.abs(i) <= r + 1 && Math.abs(j) <= r + 1) continue;
    if (!ok(bx + i, by + j) || !ok(ax + i, ay + j)) continue;
    rs += bil(a, W, H, ax + i, ay + j) - b[(by + j) * W + bx + i]; rn++;
  }
  const dc = rn ? rs / rn : 0;
  for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
    if (!ok(bx + i, by + j) || !ok(ax + i, ay + j)) continue;
    s += Math.abs(bil(a, W, H, ax + i, ay + j) - b[(by + j) * W + bx + i] - dc); n++;
  }
  return n ? s / n : 0;
}

/**
 * Measure the resting ball's radius around the tapped point: the bright (or dark) compact blob there.
 * Returns null when nothing ball-like stands out.
 */
export function measureBall(g, W, H, ball, maxR = 12) {
  const cx = Math.round(ball[0]), cy = Math.round(ball[1]), R = maxR + 4, v = [];
  for (let y = cy - R; y <= cy + R; y++) for (let x = cx - R; x <= cx + R; x++) if (x >= 0 && y >= 0 && x < W && y < H) v.push(g[y * W + x]);
  if (!v.length) return null;
  v.sort((p, q) => p - q);
  const med = v[v.length >> 1];
  // brightest pixel within a few px of the tap
  let bx = cx, by = cy, bv = -1;
  for (let y = cy - 4; y <= cy + 4; y++) for (let x = cx - 4; x <= cx + 4; x++) if (x >= 0 && y >= 0 && x < W && y < H && g[y * W + x] > bv) { bv = g[y * W + x]; bx = x; by = y; }
  if (bv - med < 25) return null;
  const thr = med + (bv - med) * 0.5, seen = new Set([by * W + bx]), st = [[bx, by]];
  let area = 0, sx = 0, sy = 0;
  while (st.length && area < 4 * maxR * maxR) {
    const [x, y] = st.pop(); area++; sx += x; sy += y;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const X = x + dx, Y = y + dy, k = Y * W + X;
      if (X < 0 || Y < 0 || X >= W || Y >= H || seen.has(k) || Math.abs(X - cx) > R || Math.abs(Y - cy) > R) continue;
      seen.add(k); if (g[k] >= thr) st.push([X, Y]);
    }
  }
  const rad = Math.sqrt(area / Math.PI);
  if (rad > maxR) return null;
  return { r: rad, x: sx / area, y: sy / area };
}

function patchDiffAt(a, b, W, H, ax, ay, bx, by, r) {
  if (ax === bx && ay === by) return patchDiff(a, b, W, H, bx, by, r);
  const R = 2 * r + 2; let rs = 0, rn = 0, s = 0, n = 0;
  const pix = (x, y, X, Y) => (x >= 0 && y >= 0 && x < W && y < H && X >= 0 && Y >= 0 && X < W && Y < H ? a[y * W + x] - b[Y * W + X] : null);
  for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
    if (Math.abs(i) <= r + 1 && Math.abs(j) <= r + 1) continue;
    const d = pix(ax + i, ay + j, bx + i, by + j); if (d != null) { rs += d; rn++; }
  }
  const dc = rn ? rs / rn : 0;
  for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) { const d = pix(ax + i, ay + j, bx + i, by + j); if (d != null) { s += Math.abs(d - dc); n++; } }
  return n ? s / n : 0;
}

/**
 * Candidate "fast small things" in frame i: pixels that differ from BOTH the previous and next frame
 * in the same direction. A ball in flight occupies a spot for one frame only; the golfer and club move
 * slowly enough to mostly cancel, and whatever is left forms blobs too big to pass the area filter.
 *
 * o.prev / o.next: { dx, dy, gain } alignment of the neighbours to this frame (from estimateShift).
 * o.threshold: fixed contrast threshold; by default it is k * the frame's own difference noise.
 */
export function candidates(frames, i, W, H, o = {}) {
  const maxArea = o.maxArea ?? 600, minArea = o.minArea ?? 1, maxBlobs = o.maxBlobs ?? 250;
  const g = frames[i].g, P = frames[i - 1] || frames[i + 1], N = frames[i + 1] || frames[i - 1];
  const sp = o.prev || { dx: 0, dy: 0, gain: sampleMean(g) / Math.max(1, sampleMean(P.g)) };
  const sn = o.next || { dx: 0, dy: 0, gain: sampleMean(g) / Math.max(1, sampleMean(N.g)) };
  const p = P.g, nx = N.g;
  const shP = Math.abs(sp.dx) > 0.2 || Math.abs(sp.dy) > 0.2, shN = Math.abs(sn.dx) > 0.2 || Math.abs(sn.dy) > 0.2;
  const sig = Math.max(diffSigma(g, p, W, H, sp), diffSigma(g, nx, W, H, sn));
  const T = o.threshold ?? Math.max(7, 3.8 * sig), TL = Math.max(4, T * 0.5);
  // edges leave residue after sub-pixel alignment / compression: demand more contrast on strong edges
  const edgeK = (shP || shN) ? 0.45 : 0.15;
  // signed differences to the aligned neighbours; frame i's "next" difference is frame i+1's "prev" one
  // (negated and rescaled) when nothing shifted, so with o.cache (one object per pass over a clip) it is
  // reused rather than computed twice
  const A = pairDiff(g, p, W, H, sp, shP, o.cache), B = pairDiff(g, nx, W, H, sn, shN, o.cache);
  // the flood fill below leaves mask all zero again, so one pair of buffers serves a whole pass (o.cache)
  let mask = o.cache?.mask, seed = o.cache?.seed;
  if (!mask || mask.length !== W * H) { mask = new Float32Array(W * H); seed = new Uint8Array(W * H); if (o.cache) { o.cache.mask = mask; o.cache.seed = seed; } } else seed.fill(0);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const k = y * W + x;
    const a = A[k], b = B[k];
    let m = 0;
    if (a > TL && b > TL) m = Math.min(a, b); else if (a < -TL && b < -TL) m = Math.min(-a, -b); else continue;
    const ge = Math.max(Math.abs(p[k + 1] - p[k - 1]) + Math.abs(p[k + W] - p[k - W]), Math.abs(nx[k + 1] - nx[k - 1]) + Math.abs(nx[k + W] - nx[k - W])) * 0.5;
    m -= edgeK * ge;
    if (m <= TL) continue;
    mask[k] = m;
    if (m > T) seed[k] = 1;
  }
  if (o.diff) { // the frame's own "flash" image (ball-like = positive), for the ray filter
    const D = new Float32Array(W * H);
    for (let k = 0; k < D.length; k++) D[k] = 0.5 * (A[k] + B[k]);
    o.diff.D = D; o.diff.sig = sig;
  }
  // hysteresis connected components: a blob needs at least one strong pixel, grows through weak ones
  let blobs = [];
  const stack = [];
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s]) continue;
    let area = 0, sx = 0, sy = 0, sw = 0, x0 = W, x1 = 0, y0 = H, y1 = 0, strong = 0, peak = 0;
    let mx = 0, my = 0, mxx = 0, myy = 0, mxy = 0; // unweighted second moments: the blob's shape
    stack.push(s);
    const sgn = Math.sign(g[s] - p[s]) || 1;
    mask[s] = -mask[s];
    while (stack.length) {
      const k = stack.pop(), x = k % W, y = (k - x) / W, wgt = -mask[k];
      mask[k] = 0;
      area++; sx += x * wgt; sy += y * wgt; sw += wgt; strong += seed[k]; if (wgt > peak) peak = wgt;
      mx += x; my += y; mxx += x * x; myy += y * y; mxy += x * y;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const kk = yy * W + xx;
        if (mask[kk] > 0) { mask[kk] = -mask[kk]; stack.push(kk); }
      }
    }
    if (strong) blobs.push({ x: sx / sw, y: sy / sw, area, w: x1 - x0 + 1, h: y1 - y0 + 1, x0, x1, y0, y1, sw, peak, sgn, mx, my, mxx, myy, mxy });
  }
  if (blobs.length > 1 && blobs.length < 600) blobs = mergeNear(blobs, o.mergeGap ?? 3);
  for (const b of blobs) Object.assign(b, blobShape(b));
  // A ball is never thicker than a few radii, however long its blur streak is; the golfer's and club's
  // residue is. Small blobs always pass; big ones only when they are thin (a streak).
  const maxThick = o.maxThick ?? Infinity;
  blobs = blobs.filter((b) => b.area >= minArea && (b.area <= maxArea || b.thick <= maxThick) && b.area <= 12 * maxArea);
  if (blobs.length > maxBlobs) blobs = blobs.sort((a, b) => b.sw - a.sw).slice(0, maxBlobs);
  return blobs.map((b) => ({ x: b.x, y: b.y, area: b.area, w: b.w, h: b.h, c: b.sw / b.area, ang: b.ang, len: b.len, thick: b.thick }));
}

/**
 * Signed difference g(x) - s.gain * ref(x + s.d) over the interior pixels (0 on the border).
 * cache.last = { g, ref, k, D } remembers the last unshifted difference for the next frame's use.
 */
function pairDiff(g, ref, W, H, s, shifted, cache) {
  const c = cache?.last;
  if (!shifted && c && c.g === ref && c.ref === g && Math.abs(c.k * s.gain - 1) < 1e-9) {
    // ref - k*g was computed as the other frame's difference: g - (1/k)*ref = -(ref - k*g)/k
    const D = new Float32Array(W * H), f = -s.gain, cd = c.D;
    for (let k = 0; k < D.length; k++) D[k] = cd[k] * f;
    return D;
  }
  const D = new Float32Array(W * H), gn = s.gain;
  if (shifted) {
    // one shift for the whole picture: the bilinear weights are the same everywhere, only the clamped
    // border needs the general sampler
    const ix = Math.floor(s.dx), iy = Math.floor(s.dy), fx = s.dx - ix, fy = s.dy - iy;
    const w00 = gn * (1 - fx) * (1 - fy), w10 = gn * fx * (1 - fy), w01 = gn * (1 - fx) * fy, w11 = gn * fx * fy;
    const xa = Math.max(1, -ix), xb = Math.min(W - 1, W - 2 - ix), ya = Math.max(1, -iy), yb = Math.min(H - 1, H - 2 - iy);
    for (let y = 1; y < H - 1; y++) {
      let k = y * W + 1;
      if (y < ya || y >= yb) { for (let x = 1; x < W - 1; x++, k++) D[k] = g[k] - gn * bil(ref, W, H, x + s.dx, y + s.dy); continue; }
      const off = iy * W + ix;
      for (let x = 1; x < W - 1; x++, k++) {
        if (x < xa || x >= xb) { D[k] = g[k] - gn * bil(ref, W, H, x + s.dx, y + s.dy); continue; }
        const q = k + off;
        D[k] = g[k] - (w00 * ref[q] + w10 * ref[q + 1] + w01 * ref[q + W] + w11 * ref[q + W + 1]);
      }
    }
  } else for (let y = 1; y < H - 1; y++) { let k = y * W + 1; for (let x = 1; x < W - 1; x++, k++) D[k] = g[k] - gn * ref[k]; }
  if (cache) cache.last = shifted ? null : { g, ref, k: gn, D };
  return D;
}

/**
 * Shape of a blob from its (unweighted) pixel moments {area, mx, my, mxx, myy, mxy}:
 * ang = orientation of the long axis (radians, -pi/2..pi/2), thick = extent across it (2r for a disc or a
 * swept disc), len = extent along it (2r + travel for a streak).
 */
export function blobShape(b) {
  const n = b.area, cx = b.mx / n, cy = b.my / n;
  const cxx = b.mxx / n - cx * cx + 1 / 12, cyy = b.myy / n - cy * cy + 1 / 12, cxy = b.mxy / n - cx * cy;
  const tr = (cxx + cyy) / 2, det = Math.sqrt(Math.max(0, ((cxx - cyy) / 2) ** 2 + cxy * cxy));
  const l1 = tr + det, l2 = Math.max(0, tr - det);
  const thick = 4 * Math.sqrt(l2);
  // a swept disc's round caps sit far out along the axis and already add ~1.7r to sqrt(12 var): add only a bit
  return { ang: 0.5 * Math.atan2(2 * cxy, cxx - cyy), thick, len: Math.max(thick, Math.sqrt(12 * Math.max(0, l1 - l2)) + 0.3 * thick) };
}

const touches = (o, b, gap) => o.sgn === b.sgn && b.x0 <= o.x1 + gap && o.x0 <= b.x1 + gap && b.y0 <= o.y1 + gap && o.y0 <= b.y1 + gap;

/**
 * A blurred ball breaks into fragments along its streak; join same-sign blobs whose boxes nearly touch.
 * Merging grows a box, which can make it touch blobs it did not before, so repeat until nothing changes.
 */
export function mergeNear(blobs, gap) {
  const out = blobs.map((b) => ({ ...b }));
  for (let changed = true; changed;) {
    changed = false;
    out.sort((a, b) => a.x0 - b.x0);
    for (let i = 0; i < out.length; i++) {
      const m = out[i];
      for (let j = i + 1; j < out.length; j++) {
        const b = out[j];
        if (b.x0 > m.x1 + gap) break; // sorted by x0: every later box starts even further right
        if (!touches(m, b, gap)) continue;
        const sw = m.sw + b.sw;
        m.x = (m.x * m.sw + b.x * b.sw) / sw; m.y = (m.y * m.sw + b.y * b.sw) / sw; m.sw = sw; m.area += b.area;
        m.x0 = Math.min(m.x0, b.x0); m.x1 = Math.max(m.x1, b.x1); m.y0 = Math.min(m.y0, b.y0); m.y1 = Math.max(m.y1, b.y1);
        m.w = m.x1 - m.x0 + 1; m.h = m.y1 - m.y0 + 1; m.peak = Math.max(m.peak, b.peak);
        if (m.mx != null && b.mx != null) { m.mx += b.mx; m.my += b.my; m.mxx += b.mxx; m.myy += b.myy; m.mxy += b.mxy; }
        out.splice(j, 1); j = i; changed = true; // m grew: rescan from just after it
      }
    }
  }
  return out;
}

/**
 * Launch-ray matched filter (track-before-detect). Right after impact a fast ball can be a streak so faint
 * that no single pixel stands out, but summed along its path it is obvious. From the ball's rest spot
 * (ox, oy), for every allowed direction, average the frame's signed "flash" image D (ball-like = positive)
 * across a band ~2r wide and find the stretch [a, b] along the ray with the best signal-to-noise ratio.
 * Samples are clipped so a short, high-contrast blob (club, golfer) cannot outscore a long faint streak.
 * Returns up to o.top (default 2) streak candidates { x, y, ang, len, thick, area, c, z, ray: true },
 * best first, with z >= o.zMin (default 7).
 */
export function launchRay(D, W, H, ox, oy, r, o = {}) {
  const hw = Math.max(1, Math.round(r)), dirOk = o.dirOk || (() => true), zMin = o.zMin ?? 7, top = o.top ?? 2;
  const smin = Math.max(3, Math.round(2 * r)), cap = Math.round(o.maxLen ?? 0.8 * Math.max(W, H));
  const minSeg = Math.max(6, Math.round(3 * r));
  const reach = (c, s) => { // distance along (c, s) to 2 px inside the border
    let t = cap;
    if (c > 1e-9) t = Math.min(t, (W - 3 - ox) / c); else if (c < -1e-9) t = Math.min(t, (2 - ox) / c);
    if (s > 1e-9) t = Math.min(t, (H - 3 - oy) / s); else if (s < -1e-9) t = Math.min(t, (2 - oy) / s);
    return Math.max(0, Math.floor(t));
  };
  const dth = Math.max(0.0015, (1.6 * hw) / cap); // the band drifts at most ~0.8 hw off a streak at full reach
  const makeRay = (th) => {
    const c = Math.cos(th), sn = Math.sin(th);
    if (!dirOk(c * 100, sn * 100)) return null;
    const L = reach(c, sn); if (L < smin + minSeg) return null;
    const prof = new Float32Array(L + 1);
    for (let st = smin; st <= L; st++) {
      const cx = ox + st * c + 0.5, cy = oy + st * sn + 0.5;
      let sum = 0;
      for (let w = -hw; w <= hw; w++) sum += D[((cy + w * c) | 0) * W + ((cx - w * sn) | 0)];
      prof[st] = sum / (2 * hw + 1);
    }
    return { th, c, sn, L, prof };
  };
  // coarse-to-fine: a coarse fan (3x the angle step) finds the promising directions, which are then
  // searched at full angular resolution. A streak between two coarse rays still half fills their bands.
  const N = Math.ceil((2 * Math.PI) / dth), coarse = [];
  for (let i = 0; i < N; i += 3) { const q = makeRay(-Math.PI + i * dth); if (q) { q.i = i; coarse.push(q); } }
  if (!coarse.length) return [];
  // robust noise level of the band average, from every sample of every ray
  const hist = new Uint32Array(400); let n = 0;
  for (const q of coarse) for (let st = smin; st <= q.L; st += 3) { hist[Math.min(399, Math.round(Math.abs(q.prof[st]) * 10))]++; n++; }
  let acc = 0, mi = 0; for (; mi < 400; mi++) { acc += hist[mi]; if (acc * 2 >= n) break; }
  const sigP = Math.max(0.3, (1.4826 * (mi + 0.5)) / 10), clip = 3 * sigP;
  const lens = []; for (let l = minSeg; l <= cap; l = Math.ceil(l * 1.12)) lens.push(l);
  const lensC = lens.filter((_, i) => i % 2 === 0); // the coarse fan only ranks directions: half the lengths do
  const evalRay = (q, polish) => {
    const S = new Float64Array(q.L + 2);
    for (let st = 0; st <= q.L; st++) { const v = st < smin ? 0 : q.prof[st]; S[st + 1] = S[st] + (v > clip ? clip : v < -clip ? -clip : v); }
    let bz = -Infinity, ba = 0, bb = 0;
    const seg = (a, l) => { const z = (S[a + l] - S[a]) / (sigP * Math.sqrt(l)); if (z > bz) { bz = z; ba = a; bb = a + l - 1; } };
    for (const l of polish ? lens : lensC) { // a long window barely changes when slid by a few px: slide it in steps of l/12
      if (l > q.L - smin) break;
      for (let a = smin, da = Math.max(1, Math.floor(l / (polish ? 12 : 8))); a + l <= q.L + 1; a += da) seg(a, l);
    }
    if (polish && bz >= zMin) { // polish both ends of the winner to 1 px
      for (let it = 0; it < 2; it++) {
        const a0 = ba, b0 = bb;
        for (let a = Math.max(smin, a0 - 12); a <= Math.min(b0 - minSeg + 1, a0 + 12); a++) seg(a, b0 - a + 1);
        const a1 = ba;
        for (let b = Math.max(a1 + minSeg - 1, bb - 12); b <= Math.min(q.L, bb + 12); b++) seg(a1, b - a1 + 1);
      }
    }
    return { z: bz, a: ba, b: bb, q };
  };
  const promising = coarse.map((q) => evalRay(q, false)).filter((h) => h.z >= 0.5 * zMin).sort((p, q) => q.z - p.z).slice(0, o.refine ?? 8);
  const done = new Map(coarse.map((q) => [q.i, q])), best = [];
  for (const h of promising) for (let j = -2; j <= 2; j++) {
    const i = h.q.i + j; if (done.has(i) && j) continue;
    const q = j ? makeRay(-Math.PI + i * dth) : h.q; if (!q) continue;
    q.i = i; done.set(i, q);
    const e = evalRay(q, true); if (e.z >= zMin) best.push(e);
  }
  best.sort((p, q) => q.z - p.z);
  const out = [];
  for (const h of best) {
    if (out.length >= top) break;
    // one answer per streak: skip near-duplicates of a better ray (neighbouring angles see the same streak)
    const sm = (h.a + h.b) / 2, x = ox + sm * h.q.c, y = oy + sm * h.q.sn;
    if (out.some((u) => Math.hypot(u.x - x, u.y - y) < Math.max(8, 0.3 * u.len))) continue;
    // nor a piece of a better streak: (nearly) the same ray, overlapping stretch
    if (out.some((u) => Math.abs(Math.sin(u.th - h.q.th)) * h.b < 2 * hw + 2 && h.a <= u.b && u.a <= h.b)) continue;
    const len = h.b - h.a + 1 + 2 * hw;
    let sum = 0; for (let st = h.a; st <= h.b; st++) sum += h.q.prof[st];
    // a streak that runs to the end of the ray (the picture's edge or the search reach) may go on beyond it:
    // its centre is then not the ball's
    out.push({ x, y, th: h.q.th, ang: Math.atan2(Math.sin(h.q.th), Math.cos(h.q.th)), len, thick: 2 * hw + 1, area: (h.b - h.a + 1) * (2 * hw + 1), w: Math.round(Math.abs(h.q.c) * len + 2 * hw), h: Math.round(Math.abs(h.q.sn) * len + 2 * hw), c: sum / (h.b - h.a + 1), z: h.z, a: h.a, b: h.b, ray: true, clipped: h.b >= h.q.L - 2 });
  }
  return out;
}

/** A track point from candidate c (position g when the pieces of a streak were pooled). */
const ptOf = (k, c, g = c) => ({ k, x: g.x, y: g.y, area: g.area, len: c.len, thick: c.thick, ray: c.ray, a: c.a, b: c.b, th: c.th, clipped: c.clipped });

/**
 * Link candidates into the single most ball-like path starting at the resting ball.
 * cands[k] = blobs for frame (impact + k); times[k] = that frame's timestamp.
 * o.dirOk(dx,dy) restricts the first move (e.g. "toward the target and not downward").
 */
export function linkTrack(cands, times, ball, tStill, o = {}) {
  const minStart = o.minStart ?? 5, dirOk = o.dirOk || (() => true), beamW = 32, maxMiss = o.maxMiss ?? 3;
  const seedFrames = o.seedFrames ?? 5, maxStart = o.maxStart ?? Infinity;
  let beams = [];
  const frames = cands.length;
  // seeds: first sighting within the first few frames after impact
  for (let k = 0; k < Math.min(seedFrames, frames); k++) {
    for (const c of cands[k]) {
      const dx = c.x - ball[0], dy = c.y - ball[1], d = Math.hypot(dx, dy);
      if (d < minStart || d > maxStart || !dirOk(dx, dy)) continue;
      if (o.W && (c.x < 3 || c.y < 3 || c.x > o.W - 4 || c.y > o.H - 4)) continue; // edge junk, not a ball leaving the tee
      beams.push({ pts: [ptOf(k, c)], miss: 0, cost: k * 2 + shapeCost(c, dx, dy, 0, 0), last: k });
    }
  }
  if (!beams.length) return o.withScore ? { pts: [], score: -Infinity } : [];
  if (beams.length > 400) beams = beams.slice(0, 400);
  let done = [];
  const score = (b) => b.pts.length * 3 - b.cost;
  for (let k = 1; k < frames; k++) {
    const next = [];
    for (const b of beams) {
      if (b.last >= k) { next.push(b); continue; }
      const P = b.pts, a = P[P.length - 1];
      const prev = P.length > 1 ? P[P.length - 2] : { x: ball[0], y: ball[1], k: null };
      const tPrev = prev.k == null ? (tStill + times[0]) / 2 : times[prev.k];
      const dtPrev = Math.max(1e-4, times[a.k] - tPrev), dtN = times[k] - times[a.k];
      let vx = (a.x - prev.x) / dtPrev, vy = (a.y - prev.y) / dtPrev;
      // perspective / drag make image speed decay; estimate the decay ratio from the last two steps
      let ratio = 0.92;
      if (P.length > 2) {
        const pp = P[P.length - 3];
        const s1 = Math.hypot(prev.x - pp.x, prev.y - pp.y) / Math.max(1e-4, times[prev.k] - times[pp.k]);
        const s2 = Math.hypot(vx, vy);
        ratio = Math.max(0.5, Math.min(1.05, s2 / Math.max(1e-6, s1)));
      }
      const px = a.x + vx * dtN * ratio, py = a.y + vy * dtN * ratio;
      const step = Math.hypot(vx, vy) * dtN;
      const loose = P.length === 1; // velocity from the rest position is only a rough guess
      const gate = loose ? Math.max(8, step * 1.2) : Math.max(5, step * 0.45);
      const dtF = k > 0 ? Math.max(1e-4, times[k] - times[k - 1]) : dtN; // this frame's own exposure window
      const near = cands[k].map((c) => ({ c, d: Math.hypot(c.x - px, c.y - py) })).filter((q) => q.d <= gate)
        .map((q) => ({ ...q, sc: shapeCost(q.c, vx, vy, Math.hypot(vx, vy) * ratio * dtF, o.ballR ?? 3) }))
        .sort((q, r) => q.d / Math.max(4, gate) + q.sc - r.d / Math.max(4, gate) - r.sc).slice(0, 3);
      for (const { c, d, sc } of near) {
        if (loose) { // must continue roughly along the ray from the ball through the first sighting
          const ux = a.x - ball[0], uy = a.y - ball[1], un = Math.hypot(ux, uy) || 1;
          const along = ((c.x - a.x) * ux + (c.y - a.y) * uy) / un, perp = Math.abs((c.x - a.x) * uy - (c.y - a.y) * ux) / un;
          if (along <= 0 || perp > 0.35 * along + 4) continue;
          // and keep going at a ball's pace: image speed decays, but not from a launch to a standstill
          if (along < 0.25 * step) continue;
        }
        const g = loose ? c : streakGroup(cands[k], c, vx, vy, step, o.ballR ?? 3);
        next.push({ pts: [...P, ptOf(k, c, g)], miss: 0, cost: b.cost + d / Math.max(4, gate) + sc, last: k });
      }
      if (b.miss < maxMiss) next.push({ ...b, miss: b.miss + 1, cost: b.cost + 1.5, last: k, coast: true });
      else done.push(b);
    }
    next.sort((p, q) => score(q) - score(p));
    beams = next.slice(0, beamW);
    if (!beams.length) break;
  }
  done = done.concat(beams);
  done.sort((p, q) => score(q) - score(p));
  let best = done[0], bestScore = best ? score(best) : -Infinity;
  if (best && o.robust !== false) {
    // The beam search is greedy frame to frame. Judge the finished paths as whole trajectories instead:
    // how many points sit on one smooth (polynomial-in-time) curve, and how tightly.
    const tol = Math.max(3, 1.2 * (o.ballR ?? 3));
    const seen = new Set();
    let top = null;
    for (const b of done.slice(0, 48)) {
      const key = b.pts.map((p) => p.k + ':' + p.x.toFixed(1)).join('|'); if (seen.has(key)) continue; seen.add(key);
      const f = trackFit(b.pts, times, tol);
      const sc = f.score - b.pts[0].k * 2;
      if (!top || sc > top.sc) top = { b, f, sc };
    }
    // recover points the greedy search skipped: a candidate lying on the fitted curve in a frame with no point
    let pts = top.b.pts.filter((p, i) => top.f.inlier[i] || !top.f.ok);
    if (top.f.ok && o.recover !== false) {
      const have = new Set(pts.map((p) => p.k)), k0 = pts[0].k, k1 = pts[pts.length - 1].k;
      for (let k = k0 + 1; k < Math.min(frames, k1 + 3); k++) {
        if (have.has(k)) continue;
        const q = top.f.at(times[k]); if (!q) continue;
        const [px, py] = q;
        let bc = null, bd = tol;
        for (const c of cands[k]) { const d = Math.hypot(c.x - px, c.y - py); if (d < bd) { bd = d; bc = c; } }
        if (bc) pts.push({ ...ptOf(k, bc), recovered: true });
      }
      pts.sort((p, q) => p.k - q.k);
    }
    best = { ...top.b, pts }; bestScore = top.sc;
  }
  if (o.withScore) return best ? { pts: best.pts, score: bestScore } : { pts: [], score: -Infinity };
  return best ? best.pts : [];
}

/** Least squares: minimise |A x - y|^2 via the normal equations (tiny systems). Returns x or null. */
function lsq(rows, ys, m) {
  const A = Array.from({ length: m }, () => new Float64Array(m + 1));
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    for (let a = 0; a < m; a++) { if (!r[a]) continue; for (let b = 0; b < m; b++) A[a][b] += r[a] * r[b]; A[a][m] += r[a] * ys[i]; }
  }
  for (let c = 0; c < m; c++) A[c][c] += 1e-9; // keeps a degenerate system solvable
  for (let c = 0; c < m; c++) { // Gauss-Jordan with partial pivoting
    let p = c; for (let r = c + 1; r < m; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    const piv = A[c][c]; if (Math.abs(piv) < 1e-10) return null;
    for (let r = 0; r < m; r++) if (r !== c) { const f = A[r][c] / piv; for (let k = c; k <= m; k++) A[r][k] -= f * A[c][k]; }
  }
  return A.map((row, r) => row[m] / row[r]);
}

/**
 * Where a ball is at time t=0 given nearby sightings (t relative to the query): a constant-acceleration
 * path seen in perspective, x = (a0 + a1 t + a2 t^2) / (1 + c t) (same for y, shared c), which is linear
 * in the unknowns once multiplied out. A ball flying away from the camera slows down in the picture;
 * this follows that where a plain polynomial cannot. With few points the acceleration terms are dropped.
 */
export function projFit(ts, xs, ys) {
  const n = ts.length, acc = n >= 5, m = acc ? 7 : 5;
  if (n < 3) return null;
  const rows = [], rhs = [];
  for (let i = 0; i < n; i++) {
    const t = ts[i];
    rows.push(acc ? [1, t, t * t, 0, 0, 0, -t * xs[i]] : [1, t, 0, 0, -t * xs[i]]); rhs.push(xs[i]);
    rows.push(acc ? [0, 0, 0, 1, t, t * t, -t * ys[i]] : [0, 0, 1, t, -t * ys[i]]); rhs.push(ys[i]);
  }
  const x = lsq(rows, rhs, m);
  return x && (acc ? { x: x[0], y: x[3] } : { x: x[0], y: x[2] });
}

/**
 * Robust whole-track check. Over a few frames a ball moves with nearly constant acceleration in the image
 * (over a whole flight perspective bends that), so every point is predicted by a constant-acceleration fit
 * of x(t), y(t) to its neighbours on both sides, itself left out. A point that the fit predicts to within
 * tol (plus a little for fast, blurred motion) is an inlier. Score = 3 per inlier minus the inliers'
 * normalised squared residuals. at(t) predicts the position at any time from the nearest inliers.
 */
export function trackFit(pts, times, tol, half = 3) {
  const n = pts.length;
  if (n < 4) return { score: n * 3, inlier: pts.map(() => true), at: null, ok: false };
  const ts = pts.map((p) => times[p.k]);
  const local = (t, use) => { // perspective constant-acceleration fit through the `use` points nearest in time to t
    const idx = use.slice().sort((p, q) => Math.abs(ts[p] - t) - Math.abs(ts[q] - t)).slice(0, 2 * half);
    if (idx.length < 3) return null;
    const sc = Math.max(1e-6, ...idx.map((i) => Math.abs(ts[i] - t)));
    const q = projFit(idx.map((i) => (ts[i] - t) / sc), idx.map((i) => pts[i].x), idx.map((i) => pts[i].y));
    if (!q) return null;
    let sp = 0; for (let j = 1; j < idx.length; j++) sp = Math.max(sp, Math.hypot(pts[idx[j]].x - pts[idx[0]].x, pts[idx[j]].y - pts[idx[0]].y) / Math.max(1e-6, Math.abs(ts[idx[j]] - ts[idx[0]])));
    return { x: q.x, y: q.y, sp };
  };
  const all = pts.map((_, i) => i), res = [], tl = [];
  for (let i = 0; i < n; i++) {
    const others = all.filter((j) => j !== i);
    const q = local(ts[i], others);
    if (!q) { res.push(0); tl.push(tol); continue; }
    const dtf = Math.abs((ts[Math.min(n - 1, i + 1)] - ts[Math.max(0, i - 1)]) / 2) || 0;
    tl.push(tol + 0.08 * q.sp * dtf);
    res.push(Math.hypot(pts[i].x - q.x, pts[i].y - q.y));
  }
  // an outlier also spoils its neighbours' predictions: one extra pass without the worst offenders
  const inl0 = res.map((r, i) => r < 2 * tl[i]);
  const keep = all.filter((i) => inl0[i]);
  for (let i = 0; i < n; i++) {
    if (inl0[i] && res[i] < tl[i]) continue;
    const q = local(ts[i], keep.filter((j) => j !== i));
    if (q) res[i] = Math.min(res[i], Math.hypot(pts[i].x - q.x, pts[i].y - q.y));
  }
  const inlier = res.map((r, i) => r < tl[i]);
  let score = 0; for (let i = 0; i < n; i++) if (inlier[i]) score += 3 - (res[i] / tl[i]) ** 2;
  const good = all.filter((i) => inlier[i]);
  return { score, inlier, at: (t) => { const q = local(t, good); return q && [q.x, q.y]; }, ok: good.length >= 4 };
}

/**
 * How badly a candidate's shape disagrees with the motion expected of the ball: a blur streak lies along
 * the direction of travel, and cannot be much longer than the distance travelled in one frame (+ the ball).
 * travel = expected image distance covered during this frame (0 = unknown, angle check only).
 */
export function shapeCost(c, vx, vy, travel, r) {
  if (c.len == null || !c.thick) return 0;
  let cost = 0;
  const elong = c.len / Math.max(1, c.thick), vn = Math.hypot(vx, vy);
  if (elong > 1.5 && vn > 1e-6) {
    const d = Math.abs(Math.sin(c.ang - Math.atan2(vy, vx))); // 0 along the motion, 1 across it
    cost += 2.5 * Math.min(1, (elong - 1.5) / 1.5) * d * d;
  }
  if (travel > 0) {
    const maxLen = travel * 1.2 + 3 * r + 3;
    if (c.len > maxLen) cost += Math.min(2, (2 * (c.len - maxLen)) / maxLen);
  }
  return cost;
}

/**
 * A motion-blurred ball is a faint streak that noise breaks into pieces. Pool the pieces lying along the
 * direction of travel near the chosen one, weighted by contrast, so the point sits at the streak's centre.
 */
function streakGroup(list, c, vx, vy, step, r) {
  const n = Math.hypot(vx, vy); if (n < 1e-6 || list.length < 2) return c;
  let ux = vx / n, uy = vy / n, L = Math.max(4, step * 0.6);
  const band = Math.max(3, r * 1.5);
  if (c.len != null && c.len > 1.8 * Math.max(1, c.thick)) { // the candidate is itself a streak: pool along its own axis
    const ax = Math.cos(c.ang), ay = Math.sin(c.ang), sg = ax * ux + ay * uy < 0 ? -1 : 1;
    ux = ax * sg; uy = ay * sg; L = Math.max(L, c.len * 0.6);
  }
  let sx = 0, sy = 0, sw = 0, area = 0;
  for (const q of list) {
    const ax = q.x - c.x, ay = q.y - c.y, along = ax * ux + ay * uy, perp = Math.abs(ax * uy - ay * ux);
    if (Math.abs(along) > L || perp > band) continue;
    const w = (q.c || 1) * q.area; sx += q.x * w; sy += q.y * w; sw += w; area += q.area;
  }
  return sw ? { x: sx / sw, y: sy / sw, area } : c;
}

/**
 * A blur streak's centre is where the ball was in the middle of the exposure, not at the frame's timestamp.
 * A streak's length (minus the ball's own size) over the ball's speed is the exposure time. The exposure is
 * the same for the whole clip, so take the median over the streak-shaped points and move every
 * observation's time back (stamp = end of exposure, dir 1) or forward (stamp = start, dir -1) by half.
 * Returns the exposure time used (0 = not enough evidence; nothing changed).
 */
export function midExposure(obs, pts, times, dir = 1) {
  if (obs.length < 3) return 0;
  const es = [];
  for (let j = 0; j < obs.length; j++) {
    const p = pts[j];
    if (p.len == null || !(p.len > 2 * Math.max(1, p.thick))) continue;
    const a = obs[Math.max(0, j - 1)], b = obs[Math.min(obs.length - 1, j + 1)];
    const speed = Math.hypot(b.u - a.u, b.v - a.v) / Math.max(1e-6, b.t - a.t);
    const k = p.k, fi = k > 0 ? times[k] - times[k - 1] : times[k + 1] - times[k];
    if (speed > 0 && fi > 0) es.push(Math.min(fi, (p.len - p.thick) / speed));
  }
  if (!es.length) return 0;
  es.sort((p, q) => p - q);
  const e = es[es.length >> 1];
  // only streak-shaped points are known to be centres of the exposure; a short fragment may be either end
  for (let j = 0; j < obs.length; j++) if (pts[j].len > 1.5 * Math.max(1, pts[j].thick)) obs[j] = { ...obs[j], t: obs[j].t - (dir * e) / 2 };
  return e;
}

/**
 * Re-centre points on blurred streaks. Thresholding finds only the brightest pieces of a faint streak, so
 * a point can sit anywhere along it. Along the local direction of travel, a matched filter over the
 * frame's flash image (flash(k, x, y), ball-like = positive) finds the streak's actual extent; the point
 * moves to its middle. Only for points moving several ball sizes per frame; small corrections only.
 */
export function refineStreaks(pts, times, flash, r) {
  const hw = Math.max(1, Math.round(r)), out = pts.map((p) => ({ ...p }));
  // a streak that runs off the picture: its visible part's middle is not the ball's position. Its start is
  // reliable, and over one frame a streak's length changes little, so the previous streak's length places
  // the centre. With no previous streak to go by the point stays marked as clipped.
  const prevSeg = (j) => { const q = out[j - 1]; return !q || q.clipped ? null : q.seg ?? (q.ray && q.b != null ? q.b - q.a : null); };
  for (let j = 0; j < pts.length; j++) {
    const a = pts[Math.max(0, j - 1)], b = pts[Math.min(pts.length - 1, j + 1)], p = pts[j];
    if (p.ray) { // the launch-ray filter already measured this streak end to end
      const ps = p.clipped ? prevSeg(j) : null;
      if (ps != null && p.th != null) {
        const ux = Math.cos(p.th), uy = Math.sin(p.th), sh = ps / 2 - (p.b - p.a) / 2;
        if (sh > 0) { out[j].x = p.x + sh * ux; out[j].y = p.y + sh * uy; out[j].refined = sh; out[j].clipped = false; out[j].seg = ps; }
      }
      continue;
    }
    const dt = times[b.k] - times[a.k]; if (!(dt > 0)) continue;
    const vx = (b.x - a.x) / dt, vy = (b.y - a.y) / dt, sp = Math.hypot(vx, vy);
    const fi = p.k > 0 ? times[p.k] - times[p.k - 1] : times[p.k + 1] - times[p.k];
    const T = sp * fi; if (!(T > 5 * r)) continue; // not blurred enough to matter
    const ux = vx / sp, uy = vy / sp, R = Math.ceil(1.5 * T + 3 * r);
    const prof = new Float64Array(2 * R + 1);
    let edge = Infinity; // first profile sample (ahead of the point) that is off the picture
    for (let s = -R; s <= R; s++) {
      let sum = 0;
      for (let w = -hw; w <= hw; w++) sum += flash(p.k, p.x + s * ux - w * uy, p.y + s * uy + w * ux);
      if (Number.isNaN(sum)) { sum = 0; if (s > 0 && s + R < edge) edge = s + R; }
      prof[s + R] = sum / (2 * hw + 1);
    }
    // noise from the outer parts of the profile is unreliable (neighbouring streaks): use a robust spread
    const sorted = Array.from(prof, Math.abs).sort((q, z) => q - z), sig = Math.max(0.5, 1.4826 * sorted[sorted.length >> 1]);
    const S = new Float64Array(prof.length + 1);
    for (let i = 0; i < prof.length; i++) S[i + 1] = S[i] + Math.max(-3 * sig, Math.min(3 * sig, prof[i]));
    let bz = -Infinity, ba = 0, bb = 0;
    const minL = Math.max(3, 2 * hw + 1);
    for (let s0 = 0; s0 < prof.length; s0++) for (let s1 = s0 + minL - 1; s1 < prof.length; s1++) {
      if (s0 - R > r || s1 - R < -r) continue; // the streak must include the point that was found
      const z = (S[s1 + 1] - S[s0]) / (sig * Math.sqrt(s1 - s0 + 1));
      if (z > bz) { bz = z; ba = s0; bb = s1; }
    }
    if (bz < 5) continue;
    if (bb >= edge - 2 - hw) { // runs off the picture
      const ps = prevSeg(j);
      if (ps == null) { out[j].clipped = true; continue; }
      const mid = ba + Math.max(bb - ba, ps) / 2 - R;
      out[j].x = p.x + mid * ux; out[j].y = p.y + mid * uy; out[j].refined = mid; out[j].seg = Math.max(bb - ba, ps);
      continue;
    }
    const mid = (ba + bb) / 2 - R;
    if (Math.abs(mid) > 0.6 * T + r) continue;
    out[j].x = p.x + mid * ux; out[j].y = p.y + mid * uy; out[j].refined = mid; out[j].seg = bb - ba;
  }
  return out;
}

/**
 * Follow a found track further than thresholding can: a small, faint, blurred ball far out can be a streak
 * with no single pixel standing out. From the track so far, predict where the ball is in the next frame and
 * which way it moves, then slide a streak-shaped matched filter (the expected blur length along the motion,
 * ~2r across) over a small window around the prediction in the frame's flash image. A clear peak
 * (z >= o.zMin) becomes the next point; o.maxMiss frames in a row without one end the search.
 * flash(k, x, y) as for refineStreaks (NaN off the picture). Returns the longer track (new points: ext).
 */
export function extendTrack(pts, times, flash, r, o = {}) {
  const zMin = o.zMin ?? 6, maxMiss = o.maxMiss ?? 2, nk = o.frames ?? times.length, hw = Math.max(1, Math.round(r));
  if (pts.length < 3) return pts;
  const out = pts.slice();
  // fraction of the frame interval the shutter is open, from the streaks measured so far
  const duty = (() => {
    const d = [];
    for (let j = 1; j < out.length; j++) {
      const p = out[j], q = out[j - 1], seg = p.seg ?? (p.ray && p.b != null ? p.b - p.a : null);
      const dt = times[p.k] - times[q.k], fi = p.k > 0 ? times[p.k] - times[p.k - 1] : dt;
      if (seg == null || !(dt > 0)) continue;
      const v = Math.hypot(p.x - q.x, p.y - q.y) / dt;
      if (v * fi > 4 * r) d.push(Math.max(0, Math.min(1, (seg - 2 * r) / (v * fi))));
    }
    d.sort((a, b) => a - b);
    return d.length ? d[d.length >> 1] : 0.5;
  })();
  let miss = 0;
  for (let k = out[out.length - 1].k + 1; k < nk && miss < maxMiss; k++) {
    const use = out.slice(-5), t = times[k], ts = use.map((p) => times[p.k]);
    const sc = Math.max(1e-6, ...ts.map((x) => Math.abs(x - t)));
    const at = (tq) => projFit(ts.map((x) => (x - tq) / sc), use.map((p) => p.x), use.map((p) => p.y));
    const P = at(t), Pd = at(t - 1e-3);
    if (!P || !Pd) break;
    const vx = (P.x - Pd.x) / 1e-3, vy = (P.y - Pd.y) / 1e-3, v = Math.hypot(vx, vy);
    if (!(v > 0)) break;
    const last = out[out.length - 1], fi = times[k] - times[k - 1], step = Math.hypot(P.x - last.x, P.y - last.y);
    const ux = vx / v, uy = vy / v, half = Math.max(hw, (duty * v * fi) / 2);
    const gA = Math.max(4, 0.3 * step), gP = Math.max(3, 0.12 * step);
    // flash samples on a grid aligned with the motion: s along, w across (1 px apart)
    const SA = Math.ceil(gA + half + hw + 1), SW = Math.ceil(gP + hw + 1), nA = 2 * SA + 1, nW = 2 * SW + 1;
    const F = new Float64Array(nA * nW), all = [];
    let off = 0;
    for (let w = -SW; w <= SW; w++) for (let sA = -SA; sA <= SA; sA++) {
      const f = flash(k, P.x + sA * ux - w * uy, P.y + sA * uy + w * ux);
      if (Number.isNaN(f)) off++;
      F[(w + SW) * nA + sA + SA] = Number.isNaN(f) ? 0 : f; all.push(Math.abs(f) || 0);
    }
    if (off > 0.3 * F.length) break; // the ball is leaving the picture
    all.sort((a, b) => a - b);
    const sig = Math.max(0.5, 1.4826 * all[all.length >> 1]), cl = 3 * sig;
    // integral image of the clipped samples for O(1) box sums
    const I = new Float64Array((nA + 1) * (nW + 1));
    for (let y = 0; y < nW; y++) for (let x = 0; x < nA; x++) {
      const f = F[y * nA + x];
      I[(y + 1) * (nA + 1) + x + 1] = (f > cl ? cl : f < -cl ? -cl : f) + I[y * (nA + 1) + x + 1] + I[(y + 1) * (nA + 1) + x] - I[y * (nA + 1) + x];
    }
    const box = (x0, y0, x1, y1) => I[(y1 + 1) * (nA + 1) + x1 + 1] - I[y0 * (nA + 1) + x1 + 1] - I[(y1 + 1) * (nA + 1) + x0] + I[y0 * (nA + 1) + x0];
    const L = Math.round(half), N = (2 * L + 1) * (2 * hw + 1);
    let bz = -Infinity, bs = 0, bw = 0;
    for (let w = -Math.floor(gP); w <= gP; w++) for (let sA = -Math.floor(gA); sA <= gA; sA++) {
      const x0 = sA - L + SA, x1 = sA + L + SA, y0 = w - hw + SW, y1 = w + hw + SW;
      if (x0 < 0 || y0 < 0 || x1 >= nA || y1 >= nW) continue;
      const z = box(x0, y0, x1, y1) / (sig * Math.sqrt(N));
      if (z > bz) { bz = z; bs = sA; bw = w; }
    }
    if (bz < zMin) { miss++; continue; }
    miss = 0;
    out.push({ k, x: P.x + bs * ux - bw * uy, y: P.y + bs * uy + bw * ux, ext: true, z: bz, seg: 2 * L + 2 * hw, len: 2 * L + 2 * hw + 1, thick: 2 * hw + 1 });
  }
  return out;
}

/**
 * A ball flying away from the camera slows down in the picture, so during one exposure it covers more of
 * its streak in the first half than in the second: the middle of the streak is not where the ball was at
 * mid-exposure. With image speed decaying by a factor q over the exposure (a straight path seen in
 * perspective), the mid-exposure position lies a fraction 1 / (1 + sqrt(q)) along the streak. q comes from
 * how the spacing between neighbouring points shrinks. Points are moved along the streak; seg = measured
 * streak extent (ray b - a, or refineStreaks' seg), travel = seg - 2r.
 */
export function perspectiveCentres(pts, times, r) {
  const n = pts.length, out = pts.map((p) => ({ ...p }));
  if (n < 3) return out;
  const sp = [], tm = [];
  for (let j = 0; j + 1 < n; j++) {
    const dt = times[pts[j + 1].k] - times[pts[j].k];
    sp.push(dt > 0 ? Math.hypot(pts[j + 1].x - pts[j].x, pts[j + 1].y - pts[j].y) / dt : NaN);
    tm.push((times[pts[j + 1].k] + times[pts[j].k]) / 2);
  }
  // log speed decay rate (per second) around point j, from the speeds of the steps next to it
  const rate = (j) => {
    const lo = Math.max(0, Math.min(j - 1, sp.length - 2)), hi = Math.min(sp.length - 2, Math.max(lo, j));
    let sw = 0, s = 0;
    for (let i = lo; i <= hi; i++) {
      if (!(sp[i] > 0 && sp[i + 1] > 0) || !(tm[i + 1] > tm[i])) continue;
      s += Math.log(sp[i + 1] / sp[i]); sw += tm[i + 1] - tm[i];
    }
    return sw > 0 ? s / sw : 0;
  };
  for (let j = 0; j < n; j++) {
    const p = pts[j];
    const seg = p.seg ?? (p.ray && p.b != null ? p.b - p.a : null);
    if (seg == null || p.clipped) continue;
    const travel = seg - 2 * r; if (!(travel > 4 * r)) continue;
    const v = sp[Math.min(j, sp.length - 1)], lr = rate(j);
    if (!(v > 0) || !(lr < 0)) continue;
    const q = Math.max(0.25, Math.exp(lr * (travel / v))), shift = (1 / (1 + Math.sqrt(q)) - 0.5) * travel;
    // along the direction of travel (towards the next point, or away from the previous one)
    const a = pts[Math.max(0, j - 1)], b = pts[Math.min(n - 1, j + 1)], dx = b.x - a.x, dy = b.y - a.y, dn = Math.hypot(dx, dy);
    if (!(dn > 0)) continue;
    out[j].x = p.x + (shift * dx) / dn; out[j].y = p.y + (shift * dy) / dn; out[j].persp = shift;
  }
  return out;
}

/**
 * Full pipeline: drop duplicate frames, align for shake, find impact, extract candidates, link the track.
 * Returns { impact, obs:[{t,u,v,frame}], frameGap, tStill, quality } or { error }.
 * Frame indices in the result (impact, obs[].frame) refer to the frames array that was passed in.
 */
export function detectShot(allFrames, W, H, ball, o = {}) {
  if (!allFrames?.length || allFrames.some((f) => !f?.g || f.g.length !== W * H)) return { error: 'bad-frames' }; // e.g. emptied (transferred) buffers
  let r = Math.max(2, Math.round(o.ballR ?? 4));
  // trust the picture over the setup numbers: measure the ball where it was tapped
  const mb = o.measure === false ? null : measureBall(allFrames[0].g, W, H, ball, Math.max(6, r * 2));
  if (mb) r = Math.max(2, Math.min(r * 1.5, Math.round(mb.r + 0.5)));
  const keep = o.dedupe === false ? allFrames.map((_, i) => i) : dedupe(allFrames, W, H);
  const frames = keep.map((i) => allFrames[i]);
  if (frames.length < 6) return { error: 'too-few-frames' };
  // global shift of every frame relative to the first one, measured directly (no drift from chaining);
  // tiny shifts are snapped to zero so a still tripod shot is treated exactly as still
  const abs = [{ dx: 0, dy: 0 }], rel = [null], mean = frames.map((f) => sampleMean(f.g));
  let shaky = false;
  // a phone on a tripod or a bag does not move: check a few frames first and skip the per-frame work if so
  let stab = o.stabilize !== false;
  if (stab && o.stabilize !== true) {
    const n = frames.length, probe = [...new Set([2, n >> 2, n >> 1, (3 * n) >> 2, n - 1])].filter((i) => i > 0 && i < n);
    stab = probe.some((i) => { const s = estimateShift(frames[0], frames[i], W, H); return Math.hypot(s.dx, s.dy) >= 0.3; });
  }
  for (let i = 1; i < frames.length; i++) {
    let s = !stab ? { dx: 0, dy: 0 } : estimateShift(frames[0], frames[i], W, H, 16, i > 1 ? abs[i - 1] : null);
    if (Math.hypot(s.dx, s.dy) < 0.3) s = { dx: 0, dy: 0 }; else shaky = true;
    abs.push({ dx: s.dx, dy: s.dy });
    rel.push({ dx: s.dx - abs[i - 1].dx, dy: s.dy - abs[i - 1].dy, gain: mean[i - 1] / Math.max(1, mean[i]) });
  }
  const from = o.from ?? 1;
  const imp = o.impactIndex != null ? { index: keep.indexOf(o.impactIndex) >= 0 ? keep.indexOf(o.impactIndex) : o.impactIndex } : findImpact(frames, W, H, ball, r, from, abs);
  if (!imp) return { error: 'no-impact' };
  // The patch test can fire a frame or two early (club head or its shadow arriving over the ball), so try
  // the next few frames as the impact too and keep whichever gives the most convincing ball flight.
  const iA = imp.index, tries = o.impactIndex != null ? 1 : 4;
  const maxFrames = Math.min(frames.length - iA, (o.maxFrames ?? 90) + tries - 1);
  const inv = (s) => ({ dx: -s.dx, dy: -s.dy, gain: 1 / s.gain });
  const candsAll = [], timesAll = [], anchored = [];
  const view = o.view || 'dtl', hand = o.hand || 'R';
  const dirOk = view === 'faceon'
    ? (dx, dy) => (hand === 'L' ? dx < 0 : dx > 0) && dy < 0.35 * Math.abs(dx) + 2
    : (dx, dy) => dy < 2 && Math.abs(dx) < 1.2 * Math.abs(dy) + 6; // from behind, a ball starts out mostly upward
  // the launch-ray filter looks for a faint streak leaving the ball in the first frames after (each guess at) impact
  const rayFrames = o.launchRay === false ? 0 : tries + 1, diffCache = o.diffCache === false ? null : {};
  for (let k = 0; k < maxFrames; k++) {
    const i = iA + k;
    timesAll.push(frames[i].t);
    // prev aligned to i: i(x) ≈ gain * prev(x + d) where d = -(shift of i rel. prev)
    const prev = rel[i] ? inv(rel[i]) : undefined, next = rel[i + 1] || undefined;
    const diff = k < rayFrames ? {} : null;
    const cs = candidates(frames, i, W, H, {
      threshold: o.threshold, prev, next: next && { dx: next.dx, dy: next.dy, gain: next.gain }, diff, cache: diffCache,
      maxArea: o.maxArea ?? Math.max(400, r * r * 60), maxThick: o.maxThick ?? Math.max(8, r * 4), mergeGap: Math.max(4, Math.round(r * 2.5)),
    });
    if (diff?.D) {
      const ox = ball[0] + abs[i].dx, oy = ball[1] + abs[i].dy;
      const rays = launchRay(diff.D, W, H, ox, oy, r, { dirOk, zMin: o.rayZ ?? 10 });
      for (const c of rays) {
        if (cs.some((q) => Math.hypot(q.x - c.x, q.y - c.y) < Math.max(2 * r, 4))) continue; // already a candidate
        if (o.rayReplace !== false) { // pieces of the same streak found by thresholding: the ray measured the whole of it
          const ux = Math.cos(c.ang), uy = Math.sin(c.ang);
          for (let qi = cs.length - 1; qi >= 0; qi--) {
            const q = cs[qi]; if (q.ray) continue;
            const ax = q.x - ox, ay = q.y - oy, al = ax * ux + ay * uy, pe = Math.abs(ax * uy - ay * ux);
            if (pe < r + 2 && al > c.a && al < c.b && q.thick <= c.thick + 2) cs.splice(qi, 1);
          }
        }
        // a streak that starts at the rest spot is the impact frame: the ball sat still for part of the
        // exposure, so the streak's centre belongs to no well-defined time — leave it out
        if (c.a <= 2 * r + 3) { if (!anchored[k]) anchored[k] = { ...c, ox: ball[0], oy: ball[1] }; continue; }
        cs.push(c);
      }
    }
    candsAll.push(cs);
  }
  // track and report in a shake-free coordinate system: the first frame's pixels, where the ball was marked
  // (content at x in frame 0 shows up at x + abs[i] in frame i)
  const stAll = candsAll.map((cs, k) => cs.map((c) => ({ ...c, x: c.x - abs[iA + k].dx, y: c.y - abs[iA + k].dy })));
  // a frame can only be the impact if the ball itself (a ball-sized core, not the wider patch the club
  // head and its shadow sweep through) has already gone from its spot
  const rc = Math.max(2, Math.round(r * 0.6)), refF = frames[Math.max(0, from - 1)];
  const restAt = (i) => (imp.pos ? imp.pos[Math.min(i, iA - 1)] : [ball[0] + abs[i].dx, ball[1] + abs[i].dy]);
  const core = (i) => { const q = restAt(i); return patchDiffAt(frames[i].g, refF.g, W, H, Math.round(q[0] + abs[i].dx - abs[Math.min(i, iA - 1)].dx), Math.round(q[1] + abs[i].dy - abs[Math.min(i, iA - 1)].dy), Math.round(ball[0]), Math.round(ball[1]), rc); };
  const later = []; for (let i = iA + 3; i < Math.min(frames.length, iA + 9); i++) later.push(core(i));
  later.sort((a, b) => a - b);
  const level = later.length ? later[later.length >> 1] : 0;
  const gone = (i) => tries === 1 || core(i) >= Math.max(6, 0.5 * level);
  let best = null;
  for (let j = 0; j < tries && j < maxFrames - 2; j++) {
    const ij = iA + j, tS = frames[ij - 1].t;
    if (!gone(ij) && (j < tries - 1 || best)) continue;
    const q = restAt(ij - 1), ballS = [q[0] - abs[ij - 1].dx, q[1] - abs[ij - 1].dy]; // rest spot, shake-free coords
    const res = linkTrack(stAll.slice(j), timesAll.slice(j), ballS, tS, { dirOk, minStart: Math.max(4, r * 1.2), maxStart: 0.4 * Math.max(W, H), ballR: r, W, H, withScore: true });
    if (res.pts.length && (!best || res.score > best.score + 0.5)) best = { ...res, j };
  }
  const j = best ? best.j : 0, i0 = iA + j, tStill = frames[i0 - 1].t;
  let pts = best ? best.pts : [];
  const cands = candsAll.slice(j), times = timesAll.slice(j);
  // a point on a streak that starts at the rest spot is from the frame in which the ball was struck: it was
  // still for part of that exposure, so the point's time is not the frame's — it would bend the fit
  if (pts.length > 3) {
    const p = pts[0], an = anchored[j + p.k];
    if (an && an.len > Math.max(30, 10 * r)) {
      const ux = Math.cos(an.ang), uy = Math.sin(an.ang), ax = p.x - an.ox, ay = p.y - an.oy;
      const along = ax * ux + ay * uy, perp = Math.abs(ax * uy - ay * ux);
      if (perp < 2 * r + 2 && along > an.a - 2 * r && along < an.b + 3 * r) pts = pts.slice(1);
    }
  }
  const flashAt = (k, x, y) => {
    // the frame's flash value at shake-free (x, y): this frame minus the mean of its aligned neighbours
    const i = i0 + k, a = abs[i], X = x + a.dx, Y = y + a.dy;
    if (X < 1 || Y < 1 || X > W - 2 || Y > H - 2) return NaN; // off the picture
    const pv = frames[i - 1], nv = frames[i + 1] || frames[i - 1], ap = abs[i - 1], an = frames[i + 1] ? abs[i + 1] : ap;
    const gp = mean[i] / Math.max(1, mean[i - 1]), gn = mean[i] / Math.max(1, mean[frames[i + 1] ? i + 1 : i - 1]);
    return bil(frames[i].g, W, H, X, Y) - 0.5 * (gp * bil(pv.g, W, H, x + ap.dx, y + ap.dy) + gn * bil(nv.g, W, H, x + an.dx, y + an.dy));
  };
  if (o.refine !== false && pts.length >= 3) pts = refineStreaks(pts, times, flashAt, r);
  if (o.extend !== false && pts.length >= 3) {
    pts = extendTrack(pts, times, flashAt, r, { zMin: o.extendZ ?? 5, frames: Math.min(times.length, frames.length - 1 - i0) });
    // what the filter added must sit on the same smooth flight as the rest
    if (pts.some((p) => p.ext)) { const f = trackFit(pts, times, Math.max(3, 1.2 * r)); if (f.ok) pts = pts.filter((p, i) => !p.ext || f.inlier[i]); }
  }
  if (o.perspective !== false && pts.length >= 3) pts = perspectiveCentres(pts, times, r);
  // a streak cut off by the picture's edge that could not be placed says little about where the ball was
  if (pts.length > 3) pts = pts.filter((p) => !p.clipped);
  const obs = pts.map((p) => ({ t: times[p.k] - tStill, u: p.x, v: p.y, frame: keep[i0 + p.k] }));
  if (o.midExposure === true) midExposure(obs, pts, times, o.frameStamp === 'start' ? -1 : 1);
  return { impact: keep[i0], tStill, frameGap: frames[i0].t - tStill, obs, cands, candFrames: cands.map((_, k) => keep[i0 + k]), quality: { dropped: allFrames.length - frames.length, shaky, n: obs.length } };
}
