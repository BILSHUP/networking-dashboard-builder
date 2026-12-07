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

// ---- camera motion field ----------------------------------------------------------------------
// One global shift cannot describe a pan with roll, a zoom, or a camera moving sideways (near grass slides
// faster than far trees: parallax). A field is a coarse grid of shifts, one per tile, read between tile
// centres by bilinear interpolation. Convention: a(x, y) ≈ gain * b(x + u(x, y), y + v(x, y)).

/** Solve the small dense system M x = r (Gaussian elimination with partial pivoting). */
function solve(M, r) {
  const n = r.length;
  for (let c = 0; c < n; c++) {
    let p = c; for (let i = c + 1; i < n; i++) if (Math.abs(M[i][c]) > Math.abs(M[p][c])) p = i;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]]; [r[c], r[p]] = [r[p], r[c]];
    for (let i = c + 1; i < n; i++) { const k = M[i][c] / M[c][c]; for (let j = c; j < n; j++) M[i][j] -= k * M[c][j]; r[i] -= k * r[c]; }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) { let s = r[i]; for (let j = i + 1; j < n; j++) s -= M[i][j] * x[j]; x[i] = s / M[i][i]; }
  return x;
}
const BASIS = [(x, y) => 1, (x, y) => x, (x, y) => y, (x, y) => x * y, (x, y) => x * x, (x, y) => y * y];

/**
 * Robust smooth surface through tile measurements: start from the median, then affine, then quadratic,
 * each time dropping tiles that disagree (a swinging golfer, a flag, the club). Returns the model values at
 * every tile and which tiles agreed with it.
 */
function robustSurface(px, py, val, ok) {
  const n = val.length, idx = [];
  for (let i = 0; i < n; i++) if (ok[i]) idx.push(i);
  const model = new Float64Array(n), inl = new Uint8Array(n);
  if (!idx.length) return { model, inl, n: 0 };
  const med = (a) => { const s = [...a].sort((p, q) => p - q); return s.length ? s[s.length >> 1] : 0; };
  let m0 = med(idx.map((i) => val[i]));
  model.fill(m0);
  let use = idx;
  for (const nb of [1, 3, 6, 6]) {
    const res = idx.map((i) => Math.abs(val[i] - model[i]));
    const sig = 1.4826 * med(use.map((i) => Math.abs(val[i] - model[i])));
    const thr = Math.max(nb === 1 ? 1.5 : 0.5, 3 * sig);
    const next = idx.filter((_, j) => res[j] <= thr);
    if (next.length < Math.max(3, nb + 2)) break;
    use = next;
    if (use.length < nb * 2) continue;
    const M = Array.from({ length: nb }, () => new Array(nb).fill(0)), r = new Array(nb).fill(0);
    for (const i of use) { const b = BASIS.slice(0, nb).map((f) => f(px[i], py[i])); for (let a = 0; a < nb; a++) { r[a] += b[a] * val[i]; for (let c = 0; c < nb; c++) M[a][c] += b[a] * b[c]; } }
    const co = nb === 1 ? [med(use.map((i) => val[i]))] : solve(M, r);
    if (!co) continue;
    for (let i = 0; i < n; i++) { let s = 0; for (let a = 0; a < nb; a++) s += co[a] * BASIS[a](px[i], py[i]); model[i] = s; }
  }
  const sig = 1.4826 * med(use.map((i) => Math.abs(val[i] - model[i])));
  const thr = Math.max(0.5, 3 * sig);
  for (const i of idx) if (Math.abs(val[i] - model[i]) <= thr) inl[i] = 1;
  return { model, inl, n: use.length };
}

/**
 * Standard error of an LK shift along x and y. Sensor noise inflates the gradient sums by about n*σ²/2
 * (σ² ≈ s2/2, the mismatch being the difference of two noisy frames), which would make flat sky look
 * textured; take that share out before judging.
 */
function lkPrecision(sxx, sxy, syy, s2, n) {
  const nz = (n * s2) / 4, xx = sxx - nz, yy = syy - nz, det = xx * yy - sxy * sxy;
  if (xx <= 0 || yy <= 0 || det <= 1e-9) return { sdx: xx > 0 && xx * 4 > yy ? Math.sqrt(s2 / xx) : 9, sdy: yy > 0 && yy * 4 > xx ? Math.sqrt(s2 / yy) : 9 };
  return { sdx: Math.sqrt((s2 * yy) / det), sdy: Math.sqrt((s2 * xx) / det) };
}

/**
 * Lucas-Kanade refinement of one tile's shift from an integer start: solve for the small step that makes
 * gain*b(p + d) match a(p) best (gradients from a). Pixels with a large mismatch are dropped (robust).
 * Returns the shift and its standard error along each axis (large = no texture along that axis).
 */
function lkRefine(a, b, W, H, box, dx, dy, gain, step = 3) {
  let ux = dx, uy = dy, sdx = 9, sdy = 9;
  const xa = Math.max(1, box[0], 3 - Math.floor(dx)), xb = Math.min(W - 1, box[2], W - 4 - Math.ceil(dx));
  const ya = Math.max(1, box[1], 3 - Math.floor(dy)), yb = Math.min(H - 1, box[3], H - 4 - Math.ceil(dy));
  if (xb - xa < 8 || yb - ya < 8) return { dx, dy, sdx, sdy };
  // robust cut from the median mismatch at the start (integer shift: no interpolation needed)
  const hist = new Uint32Array(64); let hn = 0;
  for (let y = ya; y < yb; y += 4) for (let x = xa; x < xb; x += 4) { const e = Math.abs(a[y * W + x] - gain * b[(y + dy) * W + x + dx]); hist[e > 63 ? 63 : e | 0]++; hn++; }
  let c = 0, mi = 0; for (; mi < 64; mi++) { c += hist[mi]; if (c * 2 >= hn) break; }
  const cut = Math.max(6, 3 * 1.4826 * (mi + 0.5));
  for (let it = 0; it < 2; it++) {
    let sxx = 0, sxy = 0, syy = 0, bx = 0, by = 0, n = 0, ee = 0;
    const ix = Math.floor(ux), iy = Math.floor(uy), fx = ux - ix, fy = uy - iy;
    const w00 = (1 - fx) * (1 - fy) * gain, w10 = fx * (1 - fy) * gain, w01 = (1 - fx) * fy * gain, w11 = fx * fy * gain;
    for (let y = ya; y < yb; y += step) {
      for (let x = xa; x < xb; x += step) {
        const k = y * W + x, q = (y + iy) * W + x + ix;
        const e = a[k] - (b[q] * w00 + b[q + 1] * w10 + b[q + W] * w01 + b[q + W + 1] * w11);
        if (e > cut || e < -cut) continue;
        const gx = (a[k + 1] - a[k - 1]) * 0.5, gy = (a[k + W] - a[k - W]) * 0.5;
        sxx += gx * gx; sxy += gx * gy; syy += gy * gy; bx += gx * e; by += gy * e; ee += e * e; n++;
      }
    }
    const det = sxx * syy - sxy * sxy;
    if (n < 20 || det <= 1e-6) return { dx, dy, sdx: 9, sdy: 9 };
    // a(p) ≈ gain*b(p+d+δ) ≈ gain*b(p+d) + ∇a·δ  →  (Σ g gᵀ) δ = Σ g e
    const ddx = (syy * bx - sxy * by) / det, ddy = (sxx * by - sxy * bx) / det;
    const s2 = ee / Math.max(1, n - 2);
    ({ sdx, sdy } = lkPrecision(sxx, sxy, syy, s2, n));
    if (Math.abs(ddx) > 1.5 || Math.abs(ddy) > 1.5) return { dx, dy, sdx: 9, sdy: 9 };
    ux += ddx; uy += ddy;
    // stay inside the safe range for the unclamped bilinear reads above
    if (Math.floor(ux) < Math.floor(dx) - 1 || Math.ceil(ux) > Math.ceil(dx) + 1 || Math.floor(uy) < Math.floor(dy) - 1 || Math.ceil(uy) > Math.ceil(dy) + 1) return { dx, dy, sdx: 9, sdy: 9 };
  }
  return { dx: ux, dy: uy, sdx, sdy };
}

/** lkRefine for a stretched tile: b is sampled at p + h + J (p - c) + δ; solves for δ. */
function lkWarp(a, b, W, H, box, cx, cy, h, J, gain, step = 3) {
  const xa = Math.max(1, box[0]), xb = Math.min(W - 1, box[2]), ya = Math.max(1, box[1]), yb = Math.min(H - 1, box[3]);
  let ox = 0, oy = 0, cut = Infinity, sdx = 9, sdy = 9;
  for (let it = 0; it < 4; it++) {
    let sxx = 0, sxy = 0, syy = 0, bx = 0, by = 0, n = 0, ee = 0;
    const es = it === 0 ? new Uint32Array(64) : null; let en = 0;
    for (let y = ya; y < yb; y += it === 0 ? 4 : step) for (let x = xa; x < xb; x += it === 0 ? 4 : step) {
      const X = x + h[0] + J[0] * (x - cx) + J[1] * (y - cy) + ox, Y = y + h[1] + J[2] * (x - cx) + J[3] * (y - cy) + oy;
      if (X < 0 || Y < 0 || X > W - 1.001 || Y > H - 1.001) continue;
      const k = y * W + x, e = a[k] - gain * bil(b, W, H, X, Y);
      if (es) { const q = Math.abs(e); es[q > 63 ? 63 : q | 0]++; en++; continue; }
      if (e > cut || e < -cut) continue;
      const gx = (a[k + 1] - a[k - 1]) * 0.5, gy = (a[k + W] - a[k - W]) * 0.5;
      sxx += gx * gx; sxy += gx * gy; syy += gy * gy; bx += gx * e; by += gy * e; ee += e * e; n++;
    }
    if (es) { let c = 0, mi = 0; for (; mi < 64; mi++) { c += es[mi]; if (c * 2 >= en) break; } cut = Math.max(6, 3 * 1.4826 * (mi + 0.5)); continue; }
    const det = sxx * syy - sxy * sxy;
    if (n < 20 || det <= 1e-6) return null;
    const ddx = (syy * bx - sxy * by) / det, ddy = (sxx * by - sxy * bx) / det, s2 = ee / Math.max(1, n - 2);
    ({ sdx, sdy } = lkPrecision(sxx, sxy, syy, s2, n));
    ox += ddx; oy += ddy;
    if (Math.hypot(ox, oy) > 2.5) return null;
  }
  return { dx: h[0] + ox, dy: h[1] + oy, sdx, sdy };
}

/**
 * Motion field of frame b relative to frame a. Each tile finds its own shift (coarse search on a
 * 4x-downsampled image near the hint, then full-resolution descent and a sub-pixel fit), judging x and y
 * separately so a tile of horizontal stripes still fixes y. A smooth surface is fitted robustly through the
 * textured tiles; tiles with no texture (sky) or that disagree with it (the golfer) take the surface value.
 * o.hint: a field to search around (the previous pair's: camera motion changes slowly).
 */
export function estimateField(fa, fb, W, H, o = {}) {
  const GX = o.gx ?? 8, GY = o.gy ?? 6, maxShift = o.maxShift ?? 24, hint = o.hint || null;
  const A = small(fa, W, H), B = small(fb, W, H), gain = A.m / Math.max(1, B.m), f = A.f, R = Math.ceil(maxShift / f);
  const tw = W / GX, th = H / GY, nT = GX * GY, a = fa.g, b = fb.g;
  const mu = new Float64Array(nT), mv = new Float64Array(nT), okU = new Uint8Array(nT), okV = new Uint8Array(nT), px = [], py = [];
  for (let ty = 0; ty < GY; ty++) for (let tx = 0; tx < GX; tx++) {
    const t = ty * GX + tx, cx = (tx + 0.5) * tw, cy = (ty + 0.5) * th;
    px.push((cx - W / 2) / W); py.push((cy - H / 2) / H);
    const fbx = [Math.round(tx * tw), Math.round(ty * th), Math.round((tx + 1) * tw), Math.round((ty + 1) * th)];
    const cbx = fbx.map((v) => Math.floor(v / f));
    const h = hint ? fieldAt(hint, cx, cy) : [0, 0];
    // a zoom or roll stretches the tile itself: then match through the hint's own local warp
    if (hint) {
      const hxp = fieldAt(hint, cx + 10, cy), hyp = fieldAt(hint, cx, cy + 10);
      const J = [(hxp[0] - h[0]) / 10, (hyp[0] - h[0]) / 10, (hxp[1] - h[1]) / 10, (hyp[1] - h[1]) / 10];
      if (Math.max(Math.abs(J[0]), Math.abs(J[1]), Math.abs(J[2]), Math.abs(J[3])) * Math.max(tw, th) > 1) {
        const lw = lkWarp(a, b, W, H, fbx, cx, cy, h, J, gain);
        if (lw) { mu[t] = lw.dx; mv[t] = lw.dy; okU[t] = lw.sdx < 0.12 ? 1 : 0; okV[t] = lw.sdy < 0.12 ? 1 : 0; continue; }
      }
    }
    // coarse search
    const hx = Math.round(h[0] / f), hy = Math.round(h[1] / f), Rs = hint ? 2 : R;
    let best = [hx, hy], bs = Infinity;
    for (let dy = hy - Rs; dy <= hy + Rs; dy++) for (let dx = hx - Rs; dx <= hx + Rs; dx++) {
      const v = sad(A.d, B.d, A.w, A.h, dx, dy, gain, 1, cbx); if (v < bs) { bs = v; best = [dx, dy]; }
    }
    // full-resolution descent from the coarse winner and from the hint (or no motion). A repeating
    // texture (a fence, mown stripes, a tiled test pattern) matches equally well at several shifts: the
    // far one must then win clearly, or the expected shift is kept.
    const memo = new Map(), at = (dx, dy, st = 3) => { const k = (dx * 1000 + dy) * 4 + st; if (!memo.has(k)) memo.set(k, sad(a, b, W, H, dx, dy, gain, st, fbx)); return memo.get(k); };
    const descend = (x, y) => {
      for (let it = 0; it < 8; it++) {
        let bx = x, by = y, bv = at(x, y);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const v = at(x + dx, y + dy); if (v < bv) { bv = v; bx = x + dx; by = y + dy; } }
        if (bx === x && by === y) break; x = bx; y = by;
      }
      return [x, y, at(x, y)];
    };
    const near = descend(Math.round(h[0]), Math.round(h[1])), far = descend(best[0] * f, best[1] * f);
    const pick = far[2] < near[2] * 0.85 - 0.3 ? far : near;
    const x = pick[0], y = pick[1];
    // sub-pixel: a few Lucas-Kanade steps on the tile, ignoring pixels that do not fit (the ball, the
    // golfer's edge); the same sums say how precisely each axis is pinned down
    const lk = lkRefine(a, b, W, H, fbx, x, y, gain);
    mu[t] = lk.dx; mv[t] = lk.dy;
    okU[t] = lk.sdx < 0.12 ? 1 : 0; okV[t] = lk.sdy < 0.12 ? 1 : 0;
  }
  const su = robustSurface(px, py, mu, okU), sv = robustSurface(px, py, mv, okV);
  const U = new Float32Array(nT), V = new Float32Array(nT);
  const fb0 = (s, i, h) => (s.n ? s.model[i] : h);
  for (let t = 0; t < nT; t++) {
    const tx = t % GX, ty = (t - tx) / GX, h = hint ? fieldAt(hint, (tx + 0.5) * tw, (ty + 0.5) * th) : [0, 0];
    U[t] = okU[t] && su.inl[t] ? mu[t] : fb0(su, t, h[0]);
    V[t] = okV[t] && sv.inl[t] ? mv[t] : fb0(sv, t, h[1]);
  }
  // Sky: no texture, and a quadratic surface extrapolated upward runs wild. The sky is as far away as the
  // skyline, so it moves like the skyline row plus that row's own roll/zoom (similarity) continued upward.
  const gu = (t) => okU[t] && su.inl[t], gv = (t) => okV[t] && sv.inl[t], good = (t) => gu(t) && gv(t);
  let rs = -1;
  for (let ty = 0; ty < GY && rs < 0; ty++) { let c = 0; for (let tx = 0; tx < GX; tx++) c += good(ty * GX + tx); if (c >= 2) rs = ty; }
  if (rs > 0) {
    const xs = [], us = [], vs = [];
    for (let tx = 0; tx < GX; tx++) { const t = rs * GX + tx; if (good(t)) { xs.push((tx + 0.5) * tw); us.push(U[t]); vs.push(V[t]); } }
    const line = (ys) => { const n = xs.length, mx = xs.reduce((p, q) => p + q, 0) / n, my = ys.reduce((p, q) => p + q, 0) / n; let sxy = 0, sxx = 0; for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; } const k = sxx ? sxy / sxx : 0; return [my - k * mx, k]; };
    const [a0, ku] = line(us), [b0, kv] = line(vs), ys = (rs + 0.5) * th;
    for (let ty = 0; ty < rs; ty++) for (let tx = 0; tx < GX; tx++) {
      const t = ty * GX + tx, x = (tx + 0.5) * tw, dy = (ty + 0.5) * th - ys;
      if (!gu(t)) U[t] = a0 + ku * x - kv * dy;
      if (!gv(t)) V[t] = b0 + kv * x + ku * dy;
    }
  }
  return { GX, GY, tw, th, u: U, v: V, gain, n: Math.min(su.n, sv.n), dbg: o.debug ? { okU, okV, iu: su.inl, iv: sv.inl, mu, mv } : null };
}

/** Field value (u, v) at pixel (x, y): bilinear between tile centres, flat beyond the outer ones. */
export function fieldAt(F, x, y) {
  // linear beyond the outer tile centres (out to the frame edge), so a zoom or roll keeps growing there
  let gx = x / F.tw - 0.5, gy = y / F.th - 0.5;
  gx = gx < -0.5 ? -0.5 : gx > F.GX - 0.5 ? F.GX - 0.5 : gx; gy = gy < -0.5 ? -0.5 : gy > F.GY - 0.5 ? F.GY - 0.5 : gy;
  const x0 = Math.max(0, Math.min(F.GX - 2, Math.floor(gx))), y0 = Math.max(0, Math.min(F.GY - 2, Math.floor(gy))), fx = gx - x0, fy = gy - y0, k = y0 * F.GX + x0;
  if (F.GX < 2 || F.GY < 2) return [F.u[0], F.v[0]];
  const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
  return [F.u[k] * w00 + F.u[k + 1] * w10 + F.u[k + F.GX] * w01 + F.u[k + F.GX + 1] * w11,
    F.v[k] * w00 + F.v[k + 1] * w10 + F.v[k + F.GX] * w01 + F.v[k + F.GX + 1] * w11];
}

/** Per-pixel maps of a field (sign -1 for the reverse direction), for warping a whole frame. */
function fieldMaps(F, W, H, sign = 1) {
  const u = new Float32Array(W * H), v = new Float32Array(W * H);
  // the field is bilinear between tile centres: interpolate once per row at the tile columns, then along x
  const cu = new Float32Array(F.GX), cv = new Float32Array(F.GX);
  for (let y = 0; y < H; y++) {
    for (let i = 0; i < F.GX; i++) { const q = fieldAt(F, (i + 0.5) * F.tw, y); cu[i] = q[0] * sign; cv[i] = q[1] * sign; }
    for (let x = 0; x < W; x++) {
      const gx = x / F.tw - 0.5, x0 = Math.max(0, Math.min(F.GX - 2, Math.floor(gx))), fx = gx - x0, k = y * W + x;
      u[k] = cu[x0] * (1 - fx) + cu[x0 + 1] * fx; v[k] = cv[x0] * (1 - fx) + cv[x0 + 1] * fx;
    }
  }
  return { u, v };
}

/** Field of "first a, then b": p -> p + a(p) -> ... + b(p + a(p)). Either may be null (no motion). */
function composeField(A, B) {
  if (!B) return A;
  const u = new Float32Array(A.u.length), v = new Float32Array(A.v.length);
  for (let t = 0; t < u.length; t++) {
    const tx = t % A.GX, ty = (t - tx) / A.GX, x = (tx + 0.5) * A.tw + A.u[t], y = (ty + 0.5) * A.th + A.v[t];
    const q = fieldAt(B, x, y);
    u[t] = A.u[t] + q[0]; v[t] = A.v[t] + q[1];
  }
  return { ...A, u, v };
}
/** Approximate inverse of a field (fixed-point iteration at each tile centre). */
function inverseOf(A) {
  if (!A) return null;
  const u = new Float32Array(A.u.length), v = new Float32Array(A.v.length);
  for (let t = 0; t < u.length; t++) {
    const tx = t % A.GX, ty = (t - tx) / A.GX, X = (tx + 0.5) * A.tw, Y = (ty + 0.5) * A.th;
    let x = X, y = Y;
    for (let it = 0; it < 4; it++) { const q = fieldAt(A, x, y); x = X - q[0]; y = Y - q[1]; }
    u[t] = x - X; v[t] = y - Y;
  }
  return { ...A, u, v };
}
const medAbs = (A) => { const m = Array.from(A.u, (u, t) => Math.hypot(u, A.v[t])).sort((p, q) => p - q); return m[m.length >> 1]; };

/** Does a field show real camera motion (not just measurement noise)? */
function fieldMoves(F) {
  let mx = 0; for (let t = 0; t < F.u.length; t++) mx = Math.max(mx, Math.hypot(F.u[t], F.v[t]));
  return medAbs(F) >= 0.3 || mx >= 0.8;
}

/**
 * Camera motion through a clip, chained frame to frame (so a long pan never needs one huge search).
 * F[i]: frame i relative to frame i-1 (content at p in frame i is at p + F[i](p) in frame i-1).
 * D[i]: frame i relative to frame 0, as a displacement grid on the same tiles.
 * toRef/fromRef convert a point between frame i's pixels and frame 0's (the shake-free coordinates).
 */
export function trackCamera(frames, W, H, o = {}) {
  const n = frames.length, F = [null], D = [null];
  const moving = o.moving !== false;
  // after a long move the first frame no longer overlaps well: measure against a newer keyframe instead
  let key = 0; const keys = [0];
  if (moving) for (let i = 1; i < n; i++) {
    const Fi = estimateField(frames[i], frames[i - 1], W, H, { hint: F[i - 1], gx: o.gx, gy: o.gy });
    F.push(Fi);
    const chain = composeField(Fi, D[i - 1]); // frame i -> frame 0 through frame i-1
    // chaining adds each step's small error; measuring against the keyframe directly does not drift
    const hint = key ? composeField(chain, inverseOf(D[key])) : chain;
    const G = estimateField(frames[i], frames[key], W, H, { hint, gx: o.gx, gy: o.gy, maxShift: 8 });
    let Di = chain;
    if (G.n >= 12) Di = key ? composeField(G, D[key]) : G;
    D.push(Di); keys.push(key);
    const big = medAbs(key ? G : Di);
    if (G.n < 12 || big > 0.1 * Math.max(W, H)) key = i;
  }
  const toRef = (i, x, y) => { if (!moving || !i) return [x, y]; const q = fieldAt(D[i], x, y); return [x + q[0], y + q[1]]; };
  const fromRef = (i, X, Y) => {
    if (!moving || !i) return [X, Y];
    let x = X, y = Y;
    for (let it = 0; it < 4; it++) { const q = fieldAt(D[i], x, y); x = X - q[0]; y = Y - q[1]; }
    return [x, y];
  };
  return { moving, F, D, keys, toRef, fromRef, move: (i, j, x, y) => (i === j ? [x, y] : fromRef(j, ...toRef(i, x, y))), maps: (i, sign) => fieldMaps(F[i], W, H, sign) };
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
  const shifted = !!sh.map || Math.abs(sh.dx) > 0.2 || Math.abs(sh.dy) > 0.2;
  let n = 0;
  for (let k = 7; k < a.length; k += 53) {
    let bv;
    if (sh.map) { const x = k % W, y = (k - x) / W; bv = bil(b, W, H, x + sh.map.u[k], y + sh.map.v[k]); }
    else if (shifted) { const x = k % W, y = (k - x) / W; bv = bil(b, W, H, x + sh.dx, y + sh.dy); } else bv = b[k];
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
export function findImpact(frames, W, H, ball, r = 4, from = 1, cam = null) {
  const ref = frames[Math.max(0, from - 1)], bx0 = Math.round(ball[0]), by0 = Math.round(ball[1]);
  // Follow the resting ball from frame to frame: predict where camera motion moved it (global shift),
  // then refine by a small sub-pixel local search. A moving camera with parallax (a gimbal shot, a
  // hand-held phone) moves the ground near the ball differently from the background.
  const pos = [], sc = [];
  let px = ball[0], py = ball[1], accept = Infinity;
  const moving = !!cam && cam.moving;
  for (let i = 0; i < frames.length; i++) {
    if (moving && i > 0) [px, py] = cam.move(i - 1, i, px, py);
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
  // o.prev.map / o.next.map: per-pixel alignment (a camera motion field) instead of one shift
  const mP = sp.map, mN = sn.map;
  const shP = !!mP || Math.abs(sp.dx) > 0.2 || Math.abs(sp.dy) > 0.2, shN = !!mN || Math.abs(sn.dx) > 0.2 || Math.abs(sn.dy) > 0.2;
  const sig = Math.max(diffSigma(g, p, W, H, sp), diffSigma(g, nx, W, H, sn));
  const T = o.threshold ?? Math.max(7, 3.8 * sig), TL = Math.max(4, T * 0.5);
  // edges leave residue after sub-pixel alignment / compression: demand more contrast on strong edges
  const edgeK = (shP || shN) ? 0.45 : 0.15;
  const mask = new Float32Array(W * H), seed = new Uint8Array(W * H);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const k = y * W + x;
    const pv = mP ? bil(p, W, H, x + mP.u[k], y + mP.v[k]) : shP ? bil(p, W, H, x + sp.dx, y + sp.dy) : p[k];
    const nv = mN ? bil(nx, W, H, x + mN.u[k], y + mN.v[k]) : shN ? bil(nx, W, H, x + sn.dx, y + sn.dy) : nx[k];
    const a = g[k] - sp.gain * pv, b = g[k] - sn.gain * nv;
    let m = 0;
    if (a > TL && b > TL) m = Math.min(a, b); else if (a < -TL && b < -TL) m = Math.min(-a, -b); else continue;
    const ge = Math.max(Math.abs(p[k + 1] - p[k - 1]) + Math.abs(p[k + W] - p[k - W]), Math.abs(nx[k + 1] - nx[k - 1]) + Math.abs(nx[k + W] - nx[k - W])) * 0.5;
    m -= edgeK * ge;
    if (m <= TL) continue;
    mask[k] = m;
    if (m > T) seed[k] = 1;
  }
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
  if (blobs.length > maxBlobs) blobs = blobs.sort((a, b) => b.sw - a.sw).slice(0, maxBlobs);
  return blobs.map((b) => ({ x: b.x, y: b.y, area: b.area, w: b.w, h: b.h, c: b.sw / b.area }));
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
      beams.push({ pts: [{ k, x: c.x, y: c.y, area: c.area }], miss: 0, cost: k * 2, last: k });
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
        next.push({ pts: [...P, { k, x: g.x, y: g.y, area: g.area }], miss: 0, cost: b.cost + d / Math.max(4, gate), last: k });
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
  const best = done[0];
  if (o.withScore) return best ? { pts: best.pts, score: score(best) } : { pts: [], score: -Infinity };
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
  const frames = keep.map((i) => allFrames[i]);
  if (frames.length < 6) return { error: 'too-few-frames' };
  // Camera motion: a phone on a tripod or a bag does not move, so check a few frames first and skip the
  // per-frame work if so. Otherwise follow the camera with a motion field (pans, shake, roll, zoom, and the
  // parallax of a camera moving sideways), and work in the first frame's pixels, where the ball was marked.
  const mean = frames.map((f) => sampleMean(f.g));
  let stab = o.stabilize !== false;
  if (stab && o.stabilize !== true) {
    const n = frames.length, probe = [...new Set([2, n >> 2, n >> 1, (3 * n) >> 2, n - 1])].filter((i) => i > 0 && i < n);
    stab = probe.some((i) => fieldMoves(estimateField(frames[i], frames[0], W, H)));
  }
  let cam = trackCamera(frames, W, H, { moving: stab });
  // tiny motion is snapped to none, so a still shot is treated exactly as still
  if (cam.moving && !cam.D.some((d) => d && fieldMoves(d))) cam = trackCamera(frames, W, H, { moving: false });
  const shaky = cam.moving;
  const from = o.from ?? 1;
  const imp = o.impactIndex != null ? { index: keep.indexOf(o.impactIndex) >= 0 ? keep.indexOf(o.impactIndex) : o.impactIndex } : findImpact(frames, W, H, ball, r, from, cam);
  if (!imp) return { error: 'no-impact' };
  // The patch test can fire a frame or two early (club head or its shadow arriving over the ball), so try
  // the next few frames as the impact too and keep whichever gives the most convincing ball flight.
  const iA = imp.index, tries = o.impactIndex != null ? 1 : 4;
  const maxFrames = Math.min(frames.length - iA, (o.maxFrames ?? 90) + tries - 1);
  const candsAll = [], timesAll = [];
  for (let k = 0; k < maxFrames; k++) {
    const i = iA + k;
    timesAll.push(frames[i].t);
    // neighbours aligned to frame i: i(p) ≈ gain * prev(p + F[i](p)), and next by the reverse of F[i+1]
    let prev, next;
    if (cam.moving) {
      if (i > 0) prev = { dx: 0, dy: 0, gain: mean[i] / Math.max(1, mean[i - 1]), map: cam.maps(i, 1) };
      if (i + 1 < frames.length) next = { dx: 0, dy: 0, gain: mean[i] / Math.max(1, mean[i + 1]), map: cam.maps(i + 1, -1) };
    }
    candsAll.push(candidates(frames, i, W, H, {
      threshold: o.threshold, prev, next,
      maxArea: o.maxArea ?? Math.max(400, r * r * 60), mergeGap: Math.max(4, Math.round(r * 2.5)),
    }));
  }
  const view = o.view || 'dtl', hand = o.hand || 'R';
  const dirOk = view === 'faceon'
    ? (dx, dy) => (hand === 'L' ? dx < 0 : dx > 0) && dy < 0.35 * Math.abs(dx) + 2
    : (dx, dy) => dy < 2 && Math.abs(dx) < 1.2 * Math.abs(dy) + 6; // from behind, a ball starts out mostly upward
  // track and report in a shake-free coordinate system: the first frame's pixels, where the ball was marked
  const stAll = candsAll.map((cs, k) => cs.map((c) => { const q = cam.toRef(iA + k, c.x, c.y); return { ...c, x: q[0], y: q[1] }; }));
  // a frame can only be the impact if the ball itself (a ball-sized core, not the wider patch the club
  // head and its shadow sweep through) has already gone from its spot
  const rc = Math.max(2, Math.round(r * 0.6)), refF = frames[Math.max(0, from - 1)];
  // the resting ball's spot in frame i's pixels (followed up to the impact, then carried by the camera)
  const restAt = (i) => (imp.pos ? imp.pos[Math.min(i, iA - 1)] : cam.fromRef(i, ball[0], ball[1]));
  const core = (i) => { const m = Math.min(i, iA - 1), q = imp.pos ? cam.move(m, i, ...restAt(i)) : restAt(i); return patchDiffAt(frames[i].g, refF.g, W, H, Math.round(q[0]), Math.round(q[1]), Math.round(ball[0]), Math.round(ball[1]), rc); };
  const later = []; for (let i = iA + 3; i < Math.min(frames.length, iA + 9); i++) later.push(core(i));
  later.sort((a, b) => a - b);
  const level = later.length ? later[later.length >> 1] : 0;
  const gone = (i) => tries === 1 || core(i) >= Math.max(6, 0.5 * level);
  let best = null;
  for (let j = 0; j < tries && j < maxFrames - 2; j++) {
    const ij = iA + j, tS = frames[ij - 1].t;
    if (!gone(ij) && (j < tries - 1 || best)) continue;
    const ballS = cam.toRef(ij - 1, ...restAt(ij - 1)); // rest spot, shake-free coords
    const res = linkTrack(stAll.slice(j), timesAll.slice(j), ballS, tS, { dirOk, minStart: Math.max(4, r * 1.2), maxStart: 0.4 * Math.max(W, H), ballR: r, W, H, withScore: true });
    if (res.pts.length && (!best || res.score > best.score + 0.5)) best = { ...res, j };
  }
  const j = best ? best.j : 0, i0 = iA + j, tStill = frames[i0 - 1].t;
  const pts = best ? best.pts : [], cands = candsAll.slice(j), times = timesAll.slice(j);
  const obs = pts.map((p) => ({ t: times[p.k] - tStill, u: p.x, v: p.y, frame: keep[i0 + p.k] }));
  return { impact: keep[i0], tStill, frameGap: frames[i0].t - tStill, obs, cands, candFrames: cands.map((_, k) => keep[i0 + k]), quality: { dropped: allFrames.length - frames.length, shaky, n: obs.length } };
}
