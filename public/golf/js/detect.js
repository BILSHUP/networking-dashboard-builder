// Ball detection + tracking on greyscale frames. Pure functions (no DOM) so they can be unit-tested.
// frames: [{ t: seconds, g: Uint8Array(W*H) }]
//
// Built for real phone footage, not just clean renders:
//  - duplicated frames (variable-frame-rate clips, seeking past the real frame rate) are dropped first
//  - hand shake is removed by estimating a sub-pixel global shift between neighbouring frames
//  - auto-exposure / flicker is removed by matching the neighbours' brightness to the frame
//  - thresholds come from each frame's own noise level instead of a fixed number
//  - a motion-blurred ball (a faint streak) is found with hysteresis + merging of nearby fragments,
//    and located by its contrast-weighted centre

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
  // o.noiseMap: per 8x8 block, how strongly that spot "flickers" on its own before the swing (leaves in the
  // wind, compression blocks that keep changing, parallax edges). A blob there must beat that level.
  // o.collect: instead of finding blobs, record each block's strongest response into this array.
  // o.nmOff: this frame's camera shift; the map is kept in shake-free (frame 0) pixels.
  // o.nmCap: the map can raise the threshold to at most this.
  const nm = o.noiseMap, coll = o.collect, bw = (W + 7) >> 3, bh = (H + 7) >> 3, ox = o.nmOff?.dx ?? 0, oy = o.nmOff?.dy ?? 0;
  const nmCap = o.nmCap ?? 2.5 * T;
  const blk = (x, y) => { const bx = (x - ox) >> 3, by = (y - oy) >> 3; return bx < 0 || by < 0 || bx >= bw || by >= bh ? -1 : by * bw + bx; };
  const mask = new Float32Array(W * H), seed = new Uint8Array(W * H);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const k = y * W + x;
    const pv = shP ? bil(p, W, H, x + sp.dx, y + sp.dy) : p[k];
    const nv = shN ? bil(nx, W, H, x + sn.dx, y + sn.dy) : nx[k];
    const a = g[k] - sp.gain * pv, b = g[k] - sn.gain * nv;
    let m = 0;
    if (a > TL && b > TL) m = Math.min(a, b); else if (a < -TL && b < -TL) m = Math.min(-a, -b); else continue;
    const ge = Math.max(Math.abs(p[k + 1] - p[k - 1]) + Math.abs(p[k + W] - p[k - W]), Math.abs(nx[k + 1] - nx[k - 1]) + Math.abs(nx[k + W] - nx[k - W])) * 0.5;
    m -= edgeK * ge;
    if (coll) { const bi = blk(x, y); if (bi >= 0 && m > coll[bi]) coll[bi] = m; continue; }
    let t = T, tl = TL;
    if (nm) { const bi = blk(x, y), lv = bi < 0 ? 0 : Math.min(nmCap, nm[bi] * 1.15); if (lv > t) { t = lv; tl = Math.max(TL, lv * 0.5); } }
    if (m <= tl) continue;
    mask[k] = m;
    if (m > t) seed[k] = 1;
  }
  if (coll) return [];
  // hysteresis connected components: a blob needs at least one strong pixel, grows through weak ones
  let blobs = [];
  const stack = [];
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s]) continue;
    let area = 0, sx = 0, sy = 0, sw = 0, x0 = W, x1 = 0, y0 = H, y1 = 0, strong = 0, peak = 0;
    stack.push(s);
    const sgn = Math.sign(g[s] - p[s]) || 1;
    mask[s] = -mask[s];
    while (stack.length) {
      const k = stack.pop(), x = k % W, y = (k - x) / W, wgt = -mask[k];
      mask[k] = 0;
      area++; sx += x * wgt; sy += y * wgt; sw += wgt; strong += seed[k]; if (wgt > peak) peak = wgt;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const kk = yy * W + xx;
        if (mask[kk] > 0) { mask[kk] = -mask[kk]; stack.push(kk); }
      }
    }
    if (strong) blobs.push({ x: sx / sw, y: sy / sw, area, w: x1 - x0 + 1, h: y1 - y0 + 1, x0, x1, y0, y1, sw, peak, sgn });
  }
  if (blobs.length > 1 && blobs.length < 600) blobs = mergeNear(blobs, o.mergeGap ?? 3);
  blobs = blobs.filter((b) => b.area >= minArea && b.area <= maxArea);
  // clutter (compression blocks flickering, grain): when a frame throws up many weak specks, keep only the
  // ones that clearly stand out from the typical speck. A ball, even a faint far one, is several times stronger.
  if (blobs.length > (o.clutterN ?? 60)) {
    const med = (f) => { const v = blobs.map(f).sort((a, b) => a - b); return v[v.length >> 1]; };
    const sw0 = med((b) => b.sw), pk0 = med((b) => b.peak);
    // strong overall (a streak) or sharply peaked (a small far ball)
    blobs = blobs.filter((b) => b.sw >= 3 * sw0 || b.peak >= 2.2 * pk0);
  }
  if (blobs.length > maxBlobs) blobs = blobs.sort((a, b) => b.sw - a.sw).slice(0, maxBlobs);
  return blobs.map((b) => ({ x: b.x, y: b.y, area: b.area, w: b.w, h: b.h, c: b.sw / b.area }));
}

const inv = (s) => ({ dx: -s.dx, dy: -s.dy, gain: 1 / s.gain });

/**
 * Per-frame sensor noise (sigma, grey levels): the smallest robust difference among a few early neighbour
 * pairs, each aligned for camera shake first (rel[i] = shift of frame i relative to frame i-1).
 */
function frameNoise(frames, W, H, rel) {
  let best = Infinity;
  for (let i = 1; i < Math.min(frames.length, 5); i++) {
    const sh = rel?.[i] ? inv(rel[i]) : { dx: 0, dy: 0, gain: 1 };
    best = Math.min(best, diffSigma(frames[i].g, frames[i - 1].g, W, H, sh));
  }
  return best / Math.SQRT2;
}

/** [1 2 1] x [1 2 1] / 16 blur (separable, edges clamped) into a new Uint8Array; tmp is a reusable W*H scratch. */
function blur121(g, W, H, tmp) {
  const t = tmp || new Uint16Array(W * H), out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) { const r = y * W; for (let x = 0; x < W; x++) t[r + x] = g[r + Math.max(0, x - 1)] + 2 * g[r + x] + g[r + Math.min(W - 1, x + 1)]; }
  for (let y = 0; y < H; y++) { const a = Math.max(0, y - 1) * W, b = y * W, c = Math.min(H - 1, y + 1) * W; for (let x = 0; x < W; x++) out[b + x] = (t[a + x] + 2 * t[b + x] + t[c + x] + 8) >> 4; }
  return out;
}

/**
 * Block map (8x8, shake-free pixels) of the strongest "fast small thing" response each spot produces on its own
 * before the swing: the third-highest over up to 6 frames, so the club or body passing a spot once or twice
 * does not count. Frames in the last 0.12 s before impact (the downswing) are not used, and the area around
 * the resting ball, where the first sightings must be found, is left at zero. null if too few frames.
 */
function noiseMap(frames, W, H, from, iA, rel, abs, ball, r) {
  const tCut = frames[iA].t - 0.12, idx = [];
  for (let i = Math.max(1, from); i <= iA - 2; i++) if (frames[i + 1].t <= tCut) idx.push(i);
  if (idx.length < 3) return null;
  const pick = idx.length <= 6 ? idx : Array.from({ length: 6 }, (_, j) => idx[Math.round((j * (idx.length - 1)) / 5)]);
  const nb = ((W + 7) >> 3) * ((H + 7) >> 3), maps = pick.map(() => new Float32Array(nb));
  pick.forEach((i, j) => {
    const next = rel[i + 1];
    candidates(frames, i, W, H, { prev: inv(rel[i]), next: { dx: next.dx, dy: next.dy, gain: next.gain }, collect: maps[j], nmOff: abs[i] });
  });
  const out = new Float32Array(nb), v = new Float32Array(pick.length);
  for (let b = 0; b < nb; b++) { for (let j = 0; j < pick.length; j++) v[j] = maps[j][b]; v.sort(); out[b] = v[Math.max(0, v.length - 3)]; }
  const bw = (W + 7) >> 3, R = Math.max(32, 10 * r);
  for (let y = Math.max(0, (ball[1] - R) >> 3); y <= Math.min(((H + 7) >> 3) - 1, (ball[1] + R) >> 3); y++)
    for (let x = Math.max(0, (ball[0] - R) >> 3); x <= Math.min(bw - 1, (ball[0] + R) >> 3); x++) if (Math.hypot(x * 8 + 4 - ball[0], y * 8 + 4 - ball[1]) <= R) out[y * bw + x] = 0;
  return out;
}

/**
 * Least-squares v = c0 + c1*t + c2*t^2 (deg 2 needs 4+ points, else linear). t is rescaled by `unit` (a frame
 * interval) so the system is well conditioned at any frame rate; coefficients come back per second.
 */
function polyFit(tv, unit, maxDeg = 2) {
  const deg = Math.min(maxDeg, tv.length >= 4 ? 2 : 1), n = deg + 1, A = Array.from({ length: n }, () => new Float64Array(n + 1));
  for (const [t0, v] of tv) { const t = t0 / unit, p = [1, t, t * t]; for (let a = 0; a < n; a++) { for (let b = 0; b < n; b++) A[a][b] += p[a] * p[b]; A[a][n] += p[a] * v; } }
  const scale = A[0][0];
  for (let c = 0; c < n; c++) { // Gauss-Jordan
    let piv = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]];
    if (Math.abs(A[c][c]) < 1e-9 * scale) return null;
    for (let r = 0; r < n; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k]; }
  }
  return [A[0][n] / A[0][0], A[1][n] / A[1][1] / unit, deg === 2 ? A[2][n] / A[2][2] / (unit * unit) : 0];
}

/**
 * Second look at the frames the track skipped (and a few after its end): predict where the ball should be
 * from the track itself, then search only a small window there with a matched filter - the three-frame
 * difference averaged along the direction of travel over about the streak's length. A faint, long blur
 * streak or a ball smeared by compression adds up along its length while noise does not, so it can be found
 * at a far lower contrast than the frame-wide blob search needs. pts are linkTrack points (shake-free).
 */
function fillGaps(frames, W, H, pts, i0, times, abs, rel, nK, strong) {
  if (pts.length < 3) return pts;
  const out = pts.slice(), have = new Set(pts.map((p) => p.k));
  const dts = []; for (let k = 1; k < times.length; k++) dts.push(times[k] - times[k - 1]);
  dts.sort((a, b) => a - b);
  const unit = Math.max(1e-4, dts[dts.length >> 1] || 1 / 60);
  // predictions use detected points only, so a fill never steers the next one
  const look = (k, ahead) => {
    const i = i0 + k; if (i < 1 || i >= frames.length - 1 || k >= nK) return null;
    const near = pts.slice().sort((a, b) => Math.abs(a.k - k) - Math.abs(b.k - k)).slice(0, ahead ? 4 : 6);
    // past the end a one-sided quadratic swings wildly: extrapolate the last few points linearly
    const t0 = times[k], fx = polyFit(near.map((p) => [times[p.k] - t0, p.x]), unit, ahead ? 1 : 2), fy = polyFit(near.map((p) => [times[p.k] - t0, p.y]), unit, ahead ? 1 : 2);
    if (!fx || !fy) return null;
    const vx = fx[1], vy = fy[1], sp = Math.hypot(vx, vy), step = sp * unit;
    // very fast early flight (50+ px per frame, a long streak): the filter cannot cover the streak to find
    // its centre, and a fast ball is big enough for the frame-wide search anyway
    if (!(step > 0.5) || step > 50) return null;
    const ux = vx / sp, uy = vy / sp, Lh = Math.max(1, Math.min(15, Math.round(step * 0.3)));
    const R = Math.round(Math.min(30, ahead ? Math.max(8, 0.3 * step + 2 * ahead) : Math.max(6, 0.25 * step)));
    const cx = fx[0] + abs[i].dx, cy = fy[0] + abs[i].dy; // frame-i pixels
    if (cx < 2 || cy < 2 || cx > W - 3 || cy > H - 3) return null;
    // the two differences (vs. the aligned previous and next frames) on the window plus the filter's reach
    const M = R + Lh + 2, x0 = Math.max(1, Math.floor(cx - M)), x1 = Math.min(W - 2, Math.ceil(cx + M)), y0 = Math.max(1, Math.floor(cy - M)), y1 = Math.min(H - 2, Math.ceil(cy + M));
    const ww = x1 - x0 + 1, hh = y1 - y0 + 1, A = new Float32Array(ww * hh), B = new Float32Array(ww * hh);
    const g = frames[i].g, P = frames[i - 1].g, N = frames[i + 1].g, sp_ = inv(rel[i]), sn = rel[i + 1];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const k2 = y * W + x, q = (y - y0) * ww + x - x0, v = g[k2];
      // strong edges leave residue after sub-pixel alignment: take it off, as candidates() does
      const ge = (Math.abs(P[k2 + 1] - P[k2 - 1]) + Math.abs(P[k2 + W] - P[k2 - W]) + Math.abs(N[k2 + 1] - N[k2 - 1]) + Math.abs(N[k2 + W] - N[k2 - W])) * 0.25 * 0.3;
      const a = v - sp_.gain * bil(P, W, H, x + sp_.dx, y + sp_.dy), b = v - sn.gain * bil(N, W, H, x + sn.dx, y + sn.dy);
      A[q] = Math.sign(a) * Math.max(0, Math.abs(a) - ge); B[q] = Math.sign(b) * Math.max(0, Math.abs(b) - ge);
    }
    // matched filter along the direction of travel (3 px wide), sampled on the window
    const offs = []; for (let a = -Lh; a <= Lh; a++) for (let w = -1; w <= 1; w++) offs.push(Math.round(ux * a - uy * w), Math.round(uy * a + ux * w));
    const no = offs.length / 2;
    const filt = (F, X, Y) => { let s2 = 0; for (let j = 0; j < offs.length; j += 2) { const xx = X + offs[j], yy = Y + offs[j + 1]; if (xx >= 0 && yy >= 0 && xx < ww && yy < hh) s2 += F[yy * ww + xx]; } return s2 / no; };
    const xs = [], ys = [], fa = [], fb = [];
    for (let y = Math.round(cy - R); y <= Math.round(cy + R); y++) for (let x = Math.round(cx - R); x <= Math.round(cx + R); x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 > R * R || x < 1 || y < 1 || x > W - 2 || y > H - 2) continue;
      xs.push(x); ys.push(y); fa.push(filt(A, x - x0, y - y0)); fb.push(filt(B, x - x0, y - y0));
    }
    if (xs.length < 20) return null;
    // noise of each filtered difference on its own (a plain difference is not zero-inflated like min(a,b))
    const mad = (v) => { const m = v.slice().sort((p, q) => p - q)[v.length >> 1], d = v.map((x) => Math.abs(x - m)).sort((p, q) => p - q); return 1.4826 * d[d.length >> 1]; };
    const sig = Math.max(0.6, mad(fa), mad(fb));
    // the strongest spot where both differences agree, favouring the prediction
    let bi = -1, bs = 0;
    for (let q = 0; q < xs.length; q++) {
      if (Math.sign(fa[q]) !== Math.sign(fb[q])) continue;
      const v = Math.min(Math.abs(fa[q]), Math.abs(fb[q])), d2 = ((xs[q] - cx) ** 2 + (ys[q] - cy) ** 2) / (R * R);
      if (v >= 5 * sig && v >= 3 && v * (1 - 0.4 * d2) > bs) { bs = v * (1 - 0.4 * d2); bi = q; }
    }
    if (bi < 0) return null;
    const sg = Math.sign(fa[bi]), pk = Math.min(Math.abs(fa[bi]), Math.abs(fb[bi]));
    let sx = 0, sy = 0, sw = 0;
    for (let q = 0; q < xs.length; q++) {
      if (Math.sign(fa[q]) !== sg || Math.sign(fb[q]) !== sg || Math.hypot(xs[q] - xs[bi], ys[q] - ys[bi]) > Lh + 2) continue;
      const v = Math.min(Math.abs(fa[q]), Math.abs(fb[q])); if (v < 0.6 * pk) continue;
      sx += xs[q] * v; sy += ys[q] * v; sw += v;
    }
    return { k, x: sx / sw - abs[i].dx, y: sy / sw - abs[i].dy, area: 0, filled: true };
  };
  const first = pts[0].k, last = pts[pts.length - 1].k;
  for (let k = first + 1; k < last; k++) if (!have.has(k)) { const p = look(k, 0); if (p) out.push(p); }
  // a little way past the end, only for a convincing track, and stop at the first miss: once the ball has
  // landed, gone behind something or faded, the search would only wander through clutter
  if (strong) for (let k = last + 1, n = 1; n <= 4; k++, n++) { const p = look(k, n); if (!p) break; out.push(p); }
  return out.sort((a, b) => a.k - b.k);
}

/** A blurred ball breaks into fragments along its streak; join same-sign blobs whose boxes nearly touch. */
function mergeNear(blobs, gap) {
  blobs.sort((a, b) => a.x0 - b.x0);
  const out = [];
  for (const b of blobs) {
    let m = null;
    for (let j = out.length - 1; j >= 0; j--) {
      const o = out[j];
      if (o.x1 + gap < b.x0 - 200) break; // sorted by x0; far-left boxes cannot touch
      if (o.sgn === b.sgn && b.x0 <= o.x1 + gap && o.x0 <= b.x1 + gap && b.y0 <= o.y1 + gap && o.y0 <= b.y1 + gap) { m = o; break; }
    }
    if (!m) { out.push({ ...b }); continue; }
    const sw = m.sw + b.sw;
    m.x = (m.x * m.sw + b.x * b.sw) / sw; m.y = (m.y * m.sw + b.y * b.sw) / sw; m.sw = sw; m.area += b.area;
    m.x0 = Math.min(m.x0, b.x0); m.x1 = Math.max(m.x1, b.x1); m.y0 = Math.min(m.y0, b.y0); m.y1 = Math.max(m.y1, b.y1);
    m.w = m.x1 - m.x0 + 1; m.h = m.y1 - m.y0 + 1; m.peak = Math.max(m.peak, b.peak);
  }
  return out;
}

/**
 * Link candidates into the single most ball-like path starting at the resting ball.
 * cands[k] = blobs for frame (impact + k); times[k] = that frame's timestamp.
 * o.dirOk(dx,dy) restricts the first move (e.g. "toward the target and not downward").
 */
export function linkTrack(cands, times, ball, tStill, o = {}) {
  const minStart = o.minStart ?? 5, dirOk = o.dirOk || (() => true), beamW = o.beamW ?? 32, maxMiss = o.maxMiss ?? 3;
  const seedFrames = o.seedFrames ?? 5, maxStart = o.maxStart ?? Infinity, maxCoast = o.maxCoast ?? 6;
  let beams = [];
  const frames = cands.length;
  // seeds: first sighting within the first few frames after impact
  for (let k = 0; k < Math.min(seedFrames, frames); k++) {
    for (const c of cands[k]) {
      const dx = c.x - ball[0], dy = c.y - ball[1], d = Math.hypot(dx, dy);
      if (d < minStart || d > maxStart || !dirOk(dx, dy)) continue;
      if (o.W && (c.x < 3 || c.y < 3 || c.x > o.W - 4 || c.y > o.H - 4)) continue; // edge junk, not a ball leaving the tee
      beams.push({ pts: [{ k, x: c.x, y: c.y, area: c.area }], miss: 0, cost: k * 2, hitCost: k * 2, last: k });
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
      let gate = loose ? Math.max(8, step * 1.2) : Math.max(5, step * 0.45);
      // after a long gap the straight-line prediction drifts off the curving, slowing path; do not let the
      // gate grow with the gap or anything on a similar line gets attached
      const gap = k - a.k;
      if (!loose && gap > 2) gate = Math.min(gate, 6 + (0.45 * step * 3) / gap);
      const near = cands[k].map((c) => ({ c, d: Math.hypot(c.x - px, c.y - py) })).filter((q) => q.d <= gate).sort((q, r) => q.d - r.d).slice(0, 3);
      for (const { c, d } of near) {
        if (loose) { // must continue roughly along the ray from the ball through the first sighting
          const ux = a.x - ball[0], uy = a.y - ball[1], un = Math.hypot(ux, uy) || 1;
          const along = ((c.x - a.x) * ux + (c.y - a.y) * uy) / un, perp = Math.abs((c.x - a.x) * uy - (c.y - a.y) * ux) / un;
          if (along <= 0 || perp > 0.35 * along + 4) continue;
          // and keep going at a ball's pace: image speed decays, but not from a launch to a standstill
          if (along < 0.25 * step) continue;
        }
        const g = loose ? c : streakGroup(cands[k], c, vx, vy, step, o.ballR ?? 3);
        const cost = b.cost + d / Math.max(4, gate);
        next.push({ pts: [...P, { k, x: g.x, y: g.y, area: g.area }], miss: 0, cost, hitCost: cost, last: k });
      }
      // an established track (4+ points) may coast longer: the ball can vanish for a few frames in glare,
      // against a cloud of the same brightness, or under heavy compression, and reappear on the same curve
      if (b.miss < (P.length >= 4 ? maxCoast : maxMiss)) next.push({ ...b, miss: b.miss + 1, cost: b.cost + 1.5, last: k, coast: true });
      else done.push(b);
    }
    next.sort((p, q) => score(q) - score(p));
    beams = next.slice(0, beamW);
    if (!beams.length) break;
  }
  done = done.concat(beams);
  // rank finished tracks without the misses after their last point: a track that ran out of coasting
  // frames is not worse than one that was cut off by the end of the clip
  const final = (b) => b.pts.length * 3 - (b.hitCost ?? b.cost);
  done.sort((p, q) => final(q) - final(p));
  const best = done[0];
  if (o.withScore) return best ? { pts: best.pts, score: final(best) } : { pts: [], score: -Infinity };
  return best ? best.pts : [];
}

/**
 * A motion-blurred ball is a faint streak that noise breaks into pieces. Pool the pieces lying along the
 * direction of travel near the chosen one, weighted by contrast, so the point sits at the streak's centre.
 */
function streakGroup(list, c, vx, vy, step, r) {
  const n = Math.hypot(vx, vy); if (n < 1e-6 || list.length < 2) return c;
  const ux = vx / n, uy = vy / n, L = Math.max(4, step * 0.6), band = Math.max(3, r * 1.5);
  let sx = 0, sy = 0, sw = 0, area = 0;
  for (const q of list) {
    const ax = q.x - c.x, ay = q.y - c.y, along = ax * ux + ay * uy, perp = Math.abs(ax * uy - ay * ux);
    if (Math.abs(along) > L || perp > band) continue;
    const w = (q.c || 1) * q.area; sx += q.x * w; sy += q.y * w; sw += w; area += q.area;
  }
  return sw ? { x: sx / sw, y: sy / sw, area } : c;
}

/**
 * Full pipeline: drop duplicate frames, align for shake, find impact, extract candidates, link the track.
 * Returns { impact, obs:[{t,u,v,frame}], frameGap, tStill, quality } or { error }.
 * Frame indices in the result (impact, obs[].frame) refer to the frames array that was passed in.
 */
export function detectShot(allFrames, W, H, ball, o = {}) {
  let r = Math.max(2, Math.round(o.ballR ?? 4));
  // trust the picture over the setup numbers: measure the ball where it was tapped
  const mb = o.measure === false ? null : measureBall(allFrames[0].g, W, H, ball, Math.max(6, r * 2));
  if (mb) r = Math.max(2, Math.min(r * 1.5, Math.round(mb.r + 0.5)));
  const keep = o.dedupe === false ? allFrames.map((_, i) => i) : dedupe(allFrames, W, H);
  let frames = keep.map((i) => allFrames[i]);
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
  // grainy footage (dusk, indoor nets, a cheap sensor): a small [1 2 1] blur cuts the noise ~2x while a ball,
  // a few pixels across, keeps most of its contrast. Noise is measured on aligned frames so hand shake over
  // textured grass does not read as grain. The caller's frames are left untouched.
  const noise = frameNoise(frames, W, H, rel);
  const denoised = o.denoise ?? noise > 3.2;
  if (denoised) { const tmp = new Uint16Array(W * H); frames = frames.map((f) => ({ t: f.t, g: blur121(f.g, W, H, tmp) })); }
  const from = o.from ?? 1;
  const imp = o.impactIndex != null ? { index: keep.indexOf(o.impactIndex) >= 0 ? keep.indexOf(o.impactIndex) : o.impactIndex } : findImpact(frames, W, H, ball, r, from, abs);
  if (!imp) return { error: 'no-impact' };
  // The patch test can fire a frame or two early (club head or its shadow arriving over the ball), so try
  // the next few frames as the impact too and keep whichever gives the most convincing ball flight.
  const iA = imp.index, tries = o.impactIndex != null ? 1 : 4;
  const maxFrames = Math.min(frames.length - iA, (o.maxFrames ?? 90) + tries - 1);

  // what each part of the picture does on its own before the ball moves (see candidates' noiseMap)
  const nmap = o.noiseMap === false ? null : noiseMap(frames, W, H, from, iA, rel, abs, ball, r);
  const candsAll = [], timesAll = [];
  for (let k = 0; k < maxFrames; k++) {
    const i = iA + k;
    timesAll.push(frames[i].t);
    // prev aligned to i: i(x) ≈ gain * prev(x + d) where d = -(shift of i rel. prev)
    const prev = rel[i] ? inv(rel[i]) : undefined, next = rel[i + 1] || undefined;
    candsAll.push(candidates(frames, i, W, H, {
      threshold: o.threshold, prev, next: next && { dx: next.dx, dy: next.dy, gain: next.gain }, noiseMap: nmap, nmOff: abs[i],
      maxArea: o.maxArea ?? Math.max(400, r * r * 60), mergeGap: Math.max(4, Math.round(r * 2.5)), clutterN: o.clutterN,
    }));
  }
  const view = o.view || 'dtl', hand = o.hand || 'R';
  const dirOk = view === 'faceon'
    ? (dx, dy) => (hand === 'L' ? dx < 0 : dx > 0) && dy < 0.35 * Math.abs(dx) + 2
    : (dx, dy) => dy < 2 && Math.abs(dx) < 1.2 * Math.abs(dy) + 6; // from behind, a ball starts out mostly upward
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
    const res = linkTrack(stAll.slice(j), timesAll.slice(j), ballS, tS, { dirOk, minStart: Math.max(4, r * 1.2), maxStart: 0.4 * Math.max(W, H), ballR: r, W, H, withScore: true, maxCoast: o.maxCoast, beamW: o.beamW });
    if (res.pts.length && (!best || res.score > best.score + 0.5)) best = { ...res, j };
  }
  const j = best ? best.j : 0, i0 = iA + j, tStill = frames[i0 - 1].t;
  let pts = best ? best.pts : [];
  const cands = candsAll.slice(j), times = timesAll.slice(j);
  if (o.fill !== false) pts = fillGaps(frames, W, H, pts, i0, times, abs, rel, maxFrames - j, pts.length >= 5);
  // filled: found by the second look (fillGaps), not by the frame-wide search
  const obs = pts.map((p) => ({ t: times[p.k] - tStill, u: p.x, v: p.y, frame: keep[i0 + p.k], ...(p.filled ? { filled: true } : {}) }));
  return { impact: keep[i0], tStill, frameGap: frames[i0].t - tStill, obs, cands, candFrames: cands.map((_, k) => keep[i0 + k]), quality: { dropped: allFrames.length - frames.length, shaky, n: obs.length, noise, denoised } };
}
