// Ball detection + tracking on greyscale frames. Pure functions (no DOM) so they can be unit-tested.
// frames: [{ t: seconds, g: Uint8Array(W*H) }]
//
// Built for real phone footage, not just clean renders:
//  - duplicated frames (variable-frame-rate clips, seeking past the real frame rate) are dropped first
//  - camera motion (hand shake, a pan, roll, zoom, a camera moving sideways with parallax) is followed
//    with a motion field: a grid of sub-pixel tile shifts, measured against a keyframe so it does not drift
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
 * Precision-weighted least-squares surface through the tiles in `use`: quadratic when they span at least
 * 3 rows and 3 columns, affine with 2, else a constant. Returns the model at every tile (or null).
 */
function fitSurface(px, py, val, sd, use, maxNb = 6) {
  if (!use.length) return null;
  const sp = Math.min(new Set(use.map((i) => py[i])).size, new Set(use.map((i) => px[i])).size);
  const nb = maxNb === 6 && sp >= 3 && use.length >= 12 ? 6 : maxNb >= 3 && sp >= 2 && use.length >= 4 ? 3 : 1;
  const M = Array.from({ length: nb }, () => new Array(nb).fill(0)), r = new Array(nb).fill(0);
  for (const i of use) { const w = 1 / (sd[i] * sd[i] + 0.0025), b = BASIS.slice(0, nb).map((f) => f(px[i], py[i])); for (let a = 0; a < nb; a++) { r[a] += w * b[a] * val[i]; for (let c = 0; c < nb; c++) M[a][c] += w * b[a] * b[c]; } }
  for (let a = 1; a < nb; a++) M[a][a] += 1e-3 * M[0][0]; // a touch of ridge: no wild curvature from few tiles
  const co = solve(M, r);
  if (!co) return null;
  const out = new Float64Array(val.length);
  for (let i = 0; i < val.length; i++) { let v = 0; for (let a = 0; a < nb; a++) v += co[a] * BASIS[a](px[i], py[i]); out[i] = v; }
  return out;
}

/**
 * Robust smooth surface through tile measurements: start from the biggest cluster of agreeing tiles (not
 * the median: a repeating texture can scatter wrong matches widely), then affine, then quadratic, each time
 * dropping tiles that disagree (a swinging golfer, a flag, the club). Tiles are weighted by their precision
 * (sd), so faint texture still counts a little. The quadratic is only used when the trusted tiles span
 * enough rows and columns to pin it down. Returns the model at every tile and which tiles agreed with it.
 */
function robustSurface(px, py, val, sd) {
  const n = val.length, idx = [];
  for (let i = 0; i < n; i++) if (sd[i] < 0.5) idx.push(i);
  const model = new Float64Array(n), inl = new Uint8Array(n);
  if (!idx.length) return { model, inl, n: 0 };
  const med = (a) => { const s = [...a].sort((p, q) => p - q); return s.length ? s[s.length >> 1] : 0; };
  const wt = (i) => 1 / (sd[i] * sd[i] + 0.0025);
  // largest cluster: the value with the most (precision-weighted) tiles within 1 px of it
  let seed = val[idx[0]], sw = -1;
  for (const i of idx) { let w = 0; for (const j of idx) if (Math.abs(val[j] - val[i]) <= 1) w += Math.min(wt(j), 100); if (w > sw) { sw = w; seed = val[i]; } }
  model.fill(med(idx.filter((j) => Math.abs(val[j] - seed) <= 1).map((j) => val[j])));
  let use = idx;
  for (const nb0 of [3, 6, 6]) {
    const res = idx.map((i) => Math.abs(val[i] - model[i]));
    const sig = 1.4826 * med(use.map((i) => Math.abs(val[i] - model[i])));
    const thr = Math.min(2, Math.max(0.5, 3 * sig));
    const next = idx.filter((i, j) => res[j] <= Math.max(thr, 3 * sd[i]));
    if (next.length < 3) break;
    use = next;
    const m = fitSurface(px, py, val, sd, use, nb0);
    if (m) model.set(m);
  }
  const sig = 1.4826 * med(use.map((i) => Math.abs(val[i] - model[i])));
  const thr = Math.min(2, Math.max(0.5, 3 * sig));
  let k = 0;
  for (const i of idx) if (Math.abs(val[i] - model[i]) <= Math.max(thr, 3 * sd[i])) { inl[i] = 1; k++; }
  return { model, inl, n: use.length };
}

/**
 * One Lucas-Kanade step from the gradient sums, solving for the shift AND a brightness offset: on a smooth
 * ramp (sky) a small brightness change looks exactly like a vertical shift, so without the offset a faint
 * gradient would give a confident wrong answer; with it, such tiles come out imprecise. Returns the step
 * and its standard error along x and y. Sensor noise inflates the gradient sums by about n*σ²/2
 * (σ² ≈ s2/2, the mismatch being the difference of two noisy frames); that share is taken out before
 * judging the precision, or flat sky would look textured.
 */
function lkSolve(q) {
  if (q.n < 20) return null;
  const M = [[q.sxx, q.sxy, q.sx], [q.sxy, q.syy, q.sy], [q.sx, q.sy, q.n]];
  const d = solve(M.map((r) => r.slice()), [q.bx, q.by, q.be]);
  if (!d || !Number.isFinite(d[0]) || !Number.isFinite(d[1])) return null;
  const s2 = Math.max(1e-6, (q.ee - d[0] * q.bx - d[1] * q.by - d[2] * q.be) / Math.max(1, q.n - 3));
  const nz = (q.n * s2) / 4, C = [[q.sxx - nz, q.sxy, q.sx], [q.sxy, q.syy - nz, q.sy], [q.sx, q.sy, q.n]];
  const ix = solve(C.map((r) => r.slice()), [1, 0, 0]), iy = solve(C.map((r) => r.slice()), [0, 1, 0]);
  const sdx = ix && ix[0] > 0 ? Math.sqrt(s2 * ix[0]) : 9, sdy = iy && iy[1] > 0 ? Math.sqrt(s2 * iy[1]) : 9;
  return { ddx: d[0], ddy: d[1], sdx, sdy };
}
const lkSums = () => ({ sxx: 0, sxy: 0, syy: 0, sx: 0, sy: 0, bx: 0, by: 0, be: 0, ee: 0, n: 0 });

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
    const q = lkSums();
    const ix = Math.floor(ux), iy = Math.floor(uy), fx = ux - ix, fy = uy - iy;
    const w00 = (1 - fx) * (1 - fy) * gain, w10 = fx * (1 - fy) * gain, w01 = (1 - fx) * fy * gain, w11 = fx * fy * gain;
    for (let y = ya; y < yb; y += step) {
      for (let x = xa; x < xb; x += step) {
        const k = y * W + x, j = (y + iy) * W + x + ix;
        const e = a[k] - (b[j] * w00 + b[j + 1] * w10 + b[j + W] * w01 + b[j + W + 1] * w11);
        if (e > cut || e < -cut) continue;
        const gx = (a[k + 1] - a[k - 1]) * 0.5, gy = (a[k + W] - a[k - W]) * 0.5;
        q.sxx += gx * gx; q.sxy += gx * gy; q.syy += gy * gy; q.sx += gx; q.sy += gy; q.bx += gx * e; q.by += gy * e; q.be += e; q.ee += e * e; q.n++;
      }
    }
    // a(p) ≈ gain*b(p+d+δ) + c ≈ gain*b(p+d) + ∇a·δ + c
    const st = lkSolve(q);
    if (!st) return { dx, dy, sdx: 9, sdy: 9 };
    const { ddx, ddy } = st; ({ sdx, sdy } = st);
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
    const q = lkSums();
    const es = it === 0 ? new Uint32Array(64) : null; let en = 0;
    for (let y = ya; y < yb; y += it === 0 ? 4 : step) for (let x = xa; x < xb; x += it === 0 ? 4 : step) {
      const X = x + h[0] + J[0] * (x - cx) + J[1] * (y - cy) + ox, Y = y + h[1] + J[2] * (x - cx) + J[3] * (y - cy) + oy;
      if (X < 0 || Y < 0 || X > W - 1.001 || Y > H - 1.001) continue;
      const k = y * W + x, e = a[k] - gain * bil(b, W, H, X, Y);
      if (es) { const q = Math.abs(e); es[q > 63 ? 63 : q | 0]++; en++; continue; }
      if (e > cut || e < -cut) continue;
      const gx = (a[k + 1] - a[k - 1]) * 0.5, gy = (a[k + W] - a[k - W]) * 0.5;
      q.sxx += gx * gx; q.sxy += gx * gy; q.syy += gy * gy; q.sx += gx; q.sy += gy; q.bx += gx * e; q.by += gy * e; q.be += e; q.ee += e * e; q.n++;
    }
    if (es) { let c = 0, mi = 0; for (; mi < 64; mi++) { c += es[mi]; if (c * 2 >= en) break; } cut = Math.max(6, 3 * 1.4826 * (mi + 0.5)); continue; }
    const st = lkSolve(q);
    if (!st) return null;
    const { ddx, ddy } = st; ({ sdx, sdy } = st);
    ox += ddx; oy += ddy;
    if (Math.hypot(ox, oy) > 2.5) return null;
  }
  return { dx: h[0] + ox, dy: h[1] + oy, sdx, sdy };
}

/** Mean absolute gradient of a tile of the downsampled image is tiny: nothing to align on. */
function flatTile(A, box) {
  let s = 0, n = 0;
  for (let y = Math.max(1, box[1]); y < Math.min(A.h - 1, box[3]); y++) for (let x = Math.max(1, box[0]); x < Math.min(A.w - 1, box[2]); x++) {
    const k = y * A.w + x; s += Math.abs(A.d[k + 1] - A.d[k - 1]) + Math.abs(A.d[k + A.w] - A.d[k - A.w]); n++;
  }
  return !n || s / n < 0.5;
}

/**
 * Motion field of frame b relative to frame a. Each tile finds its own shift (coarse search on a
 * 4x-downsampled image near the hint, then full-resolution descent and a sub-pixel fit), judging x and y
 * separately so a tile of horizontal stripes still fixes y. A smooth surface is fitted robustly through the
 * textured tiles; tiles with no texture (sky) or that disagree with it (the golfer) take the surface value.
 * o.hint: a field to search around (the previous pair's: camera motion changes slowly).
 */
export function estimateField(fa, fb, W, H, o = {}) {
  const GX = Math.max(2, o.gx ?? 8), GY = Math.max(2, o.gy ?? 6), maxShift = o.maxShift ?? 24, hint = o.hint || null;
  const A = small(fa, W, H), B = small(fb, W, H), gain = A.m / Math.max(1, B.m), f = A.f, R = Math.ceil(maxShift / f);
  const tw = W / GX, th = H / GY, nT = GX * GY, a = fa.g, b = fb.g;
  const mu = new Float64Array(nT), mv = new Float64Array(nT), sdU = new Float64Array(nT).fill(9), sdV = new Float64Array(nT).fill(9), px = [], py = [];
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
        if (lw) { mu[t] = lw.dx; mv[t] = lw.dy; sdU[t] = lw.sdx; sdV[t] = lw.sdy; continue; }
      }
    }
    // with a hint known to be close (o.goodHint), try a direct sub-pixel fit from it first: when that pins
    // the tile down, no search is needed
    if (hint && o.goodHint) {
      const lk0 = lkRefine(a, b, W, H, fbx, Math.round(h[0]), Math.round(h[1]), gain);
      if (Math.max(lk0.sdx, lk0.sdy) < 0.1 && Math.hypot(lk0.dx - h[0], lk0.dy - h[1]) < 1.5) { mu[t] = lk0.dx; mv[t] = lk0.dy; sdU[t] = lk0.sdx; sdV[t] = lk0.sdy; continue; }
    }
    // a flat tile (clear sky) carries no information: searching it would only waste time
    if (flatTile(A, cbx)) continue;
    // coarse search
    const hx = Math.round(h[0] / f), hy = Math.round(h[1] / f), Rs = hint ? 2 : R;
    let best = [hx, hy], bs = Infinity;
    for (let dy = hy - Rs; dy <= hy + Rs; dy++) for (let dx = hx - Rs; dx <= hx + Rs; dx++) {
      const v = sad(A.d, B.d, A.w, A.h, dx, dy, gain, 1, cbx); if (v < bs) { bs = v; best = [dx, dy]; }
    }
    // full-resolution descent from the coarse winner and from the hint (or no motion). A repeating
    // texture (a fence, mown stripes, a tiled test pattern) matches equally well at several shifts: the
    // far one must then win clearly, or the expected shift is kept.
    const memo = new Map(), at = (dx, dy, st = 4) => { const k = (dx * 1000 + dy) * 4 + st; if (!memo.has(k)) memo.set(k, sad(a, b, W, H, dx, dy, gain, st, fbx)); return memo.get(k); };
    const descend = (x, y) => {
      for (let it = 0; it < 8; it++) {
        let bx = x, by = y, bv = at(x, y);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const v = at(x + dx, y + dy); if (v < bv) { bv = v; bx = x + dx; by = y + dy; } }
        if (bx === x && by === y) break; x = bx; y = by;
      }
      return [x, y, at(x, y)];
    };
    const near = descend(Math.round(h[0]), Math.round(h[1])), far = best[0] === hx && best[1] === hy ? near : descend(best[0] * f, best[1] * f);
    const pick = far[2] < near[2] * 0.85 - 0.3 ? far : near;
    const x = pick[0], y = pick[1];
    // sub-pixel: a few Lucas-Kanade steps on the tile, ignoring pixels that do not fit (the ball, the
    // golfer's edge); the same sums say how precisely each axis is pinned down
    const lk = lkRefine(a, b, W, H, fbx, x, y, gain);
    mu[t] = lk.dx; mv[t] = lk.dy;
    sdU[t] = lk.sdx; sdV[t] = lk.sdy;
  }
  // fit the surface to what the hint did not predict: that part is small and nearly uniform, so tiles that
  // matched the wrong repeat of a pattern stand out clearly even when the field itself varies a lot (parallax)
  const hu = new Float64Array(nT), hv = new Float64Array(nT);
  if (hint) for (let t = 0; t < nT; t++) { const tx = t % GX, ty = (t - tx) / GX, h = fieldAt(hint, (tx + 0.5) * tw, (ty + 0.5) * th); hu[t] = h[0]; hv[t] = h[1]; }
  const su = robustSurface(px, py, mu.map((v, t) => v - hu[t]), sdU), sv = robustSurface(px, py, mv.map((v, t) => v - hv[t]), sdV);
  const okU = (t) => sdU[t] < 0.12, okV = (t) => sdV[t] < 0.12;
  // tiles without a trustworthy measurement take a surface through the agreeing tiles' own values (not the
  // hint: a hint error at a tile that never gets measured, e.g. new scenery entering at the frame edge
  // during a pan, would otherwise feed back into itself frame after frame)
  const tr = (s) => { const a = []; for (let t = 0; t < nT; t++) if (s.inl[t]) a.push(t); return a; };
  const fu = fitSurface(px, py, mu, sdU, tr(su)), fv = fitSurface(px, py, mv, sdV, tr(sv));
  const U = new Float32Array(nT), V = new Float32Array(nT);
  for (let t = 0; t < nT; t++) {
    U[t] = okU(t) && su.inl[t] ? mu[t] : fu ? fu[t] : hu[t];
    V[t] = okV(t) && sv.inl[t] ? mv[t] : fv ? fv[t] : hv[t];
  }
  // Sky: no texture, and a quadratic surface extrapolated upward runs wild. The sky is as far away as the
  // skyline, so it moves like the skyline row plus that row's own roll/zoom (similarity) continued upward.
  const gu = (t) => okU(t) && su.inl[t], gv = (t) => okV(t) && sv.inl[t], good = (t) => gu(t) && gv(t);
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
  let nu = 0, nv = 0; for (let t = 0; t < nT; t++) { nu += gu(t); nv += gv(t); }
  return { GX, GY, tw, th, u: U, v: V, gain, n: Math.min(nu, nv), dbg: o.debug ? { sdU, sdV, iu: su.inl, iv: sv.inl, mu, mv } : null };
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
  // the typical tile moved, or several tiles agree on a roll/zoom (one stray tile is not enough)
  let big = 0; for (let t = 0; t < F.u.length; t++) if (Math.hypot(F.u[t], F.v[t]) >= 0.8) big++;
  return medAbs(F) >= 0.3 || big >= 2;
}

/**
 * Camera motion through a clip, measured lazily (only as far as the detector asks).
 * D[i]: frame i relative to the keyframe chain back to frame 0 (content at p in frame i is at p + D[i](p)
 * in frame 0), measured directly against a keyframe so it does not drift; the keyframe moves on when the
 * picture has shifted too far for good overlap. F[i]: frame i relative to frame i-1 (used to line up
 * neighbours for the candidate search, where the freshest, most similar picture gives the best match).
 * toRef/fromRef convert a point between frame i's pixels and frame 0's (the shake-free coordinates).
 * F and D are filled lazily: call ensure(i) before reading them directly.
 */
export function trackCamera(frames, W, H, o = {}) {
  const n = frames.length, F = [null], D = [null], keys = [0], inv = [], invKey = [];
  const moving = o.moving !== false, minN = o.minTiles ?? 8;
  let key = 0, done = 0;
  const step = (i) => {
    // neighbour first (search around the previous frame's motion: camera motion changes slowly), then the
    // keyframe, searched only near what the chain through the neighbour predicts
    const vel = F[i - 1];
    const Fi = estimateField(frames[i], frames[i - 1], W, H, { hint: vel, gx: o.gx, gy: o.gy });
    F.push(Fi);
    const chain = composeField(Fi, D[i - 1]);
    let Di = chain, G = null;
    if (key !== i - 1) {
      const hint = key ? composeField(chain, invKey[key] || (invKey[key] = inverseOf(D[key]))) : chain;
      G = estimateField(frames[i], frames[key], W, H, { hint, gx: o.gx, gy: o.gy, goodHint: true });
      if (G.n >= minN) Di = key ? composeField(G, D[key]) : G;
    }
    D.push(Di); keys.push(key);
    let big = 0; const K = G && G.n >= minN ? G : Fi;
    for (let t = 0; t < K.u.length; t++) big = Math.max(big, Math.abs(K.u[t]) / K.tw, Math.abs(K.v[t]) / K.th);
    // a tile that has moved most of its own size since the keyframe has lost much of its overlap; a
    // keyframe that no longer matches at all (golfer filling the view) is replaced by this frame
    if ((G && G.n < minN) || big > (o.keyMove ?? 0.8)) key = i;
  };
  const ensure = (i) => { if (!moving) return; i = Math.min(i, n - 1); while (done < i) step(++done); };
  if (o.eager) ensure(n - 1);
  const toRef = (i, x, y) => { if (!moving || !i) return [x, y]; ensure(i); const q = fieldAt(D[i], x, y); return [x + q[0], y + q[1]]; };
  const fromRef = (i, X, Y) => {
    if (!moving || !i) return [X, Y];
    ensure(i);
    let x = X, y = Y;
    for (let it = 0; it < 4; it++) { const q = fieldAt(D[i], x, y); x = X - q[0]; y = Y - q[1]; }
    return [x, y];
  };
  return {
    moving, F, D, keys, toRef, fromRef, ensure,
    move: (i, j, x, y) => (i === j ? [x, y] : fromRef(j, ...toRef(i, x, y))),
    /** field aligning frame i's neighbour to frame i: i(p) ≈ neighbour(p + f(p)); dir -1 = previous, +1 = next */
    toNeighbour: (i, dir) => {
      ensure(i + Math.max(0, dir));
      if (dir < 0) return F[i];
      return inv[i + 1] || (inv[i + 1] = inverseOf(F[i + 1]));
    },
  };
}

/**
 * toRef/fromRef (as on a detectShot result) from camData(): data.keep[j] = the caller's frame index of motion
 * field data.D[j] (frame j relative to the first frame). null data = a still camera.
 */
export function camMapping(data) {
  if (!data) return { toRef: (f, x, y) => [x, y], fromRef: (f, u, v) => [u, v] };
  const { keep, D } = data;
  const kept = (f) => { let lo = 0, hi = keep.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (keep[m] <= f) lo = m; else hi = m - 1; } return lo; };
  return {
    toRef: (f, x, y) => { const F = D[kept(f)]; if (!F) return [x, y]; const q = fieldAt(F, x, y); return [x + q[0], y + q[1]]; },
    fromRef: (f, X, Y) => {
      const F = D[kept(f)]; if (!F) return [X, Y];
      let x = X, y = Y;
      for (let it = 0; it < 4; it++) { const q = fieldAt(F, x, y); x = X - q[0]; y = Y - q[1]; }
      return [x, y];
    },
  };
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
  const shifted = !!sh.field || Math.abs(sh.dx) > 0.2 || Math.abs(sh.dy) > 0.2;
  let n = 0;
  for (let k = 7; k < a.length; k += 53) {
    let bv;
    if (sh.field) { const x = k % W, y = (k - x) / W, q = fieldAt(sh.field, x, y); bv = bil(b, W, H, x + q[0], y + q[1]); }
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
  let px = ball[0], py = ball[1], accept = Infinity, T = null, nj = from;
  const thr = () => {
    if (T != null) return T;
    const pre = sc.slice(from, from + 5).sort((a, b) => a - b);
    const base = pre[0] || 0, spread = (pre[pre.length - 1] || 0) - base;
    return (T = Math.max(8, base * 2.5 + 5, base + spread * 2 + 4));
  };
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
    // the threshold is fixed once the first five frames are in; stop as soon as the impact is confirmed
    // (a moving camera is only measured as far as it is needed)
    if (i >= from + 4) for (; nj <= i - 2; nj++) if (sc[nj] > thr() && sc[nj + 1] > thr() * 0.7 && sc[nj + 2] > thr() * 0.7) return { index: nj, score: sc[nj], thr: thr(), pos, sc };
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

/** Reusable scratch buffers (one per slot), so the per-frame candidate search does not churn memory. */
const SCR = [];
function scratch(i, n) { if (!SCR[i] || SCR[i].length < n) SCR[i] = new Float32Array(n); return SCR[i]; }

/**
 * A field read along one image row at a time: the tile-column values are interpolated once per row, after
 * which each pixel is one linear blend (no per-pixel arrays: a phone has little memory to spare).
 */
function rowField(F, W) {
  const cu = new Float32Array(F.GX), cv = new Float32Array(F.GX), u = new Float32Array(W), v = new Float32Array(W);
  return {
    u, v,
    row(y) {
      for (let i = 0; i < F.GX; i++) { const q = fieldAt(F, (i + 0.5) * F.tw, y); cu[i] = q[0]; cv[i] = q[1]; }
      for (let x = 0; x < W; x++) {
        const gx = x / F.tw - 0.5, x0 = gx < 0 ? 0 : gx >= F.GX - 2 ? F.GX - 2 : gx | 0, fx = gx - x0;
        u[x] = cu[x0] + (cu[x0 + 1] - cu[x0]) * fx; v[x] = cv[x0] + (cv[x0 + 1] - cv[x0]) * fx;
      }
    },
  };
}

/**
 * Candidate "fast small things" in frame i: pixels that differ from BOTH the previous and next frame
 * in the same direction. A ball in flight occupies a spot for one frame only; the golfer and club move
 * slowly enough to mostly cancel, and whatever is left forms blobs too big to pass the area filter.
 *
 * o.prev / o.next: { dx, dy, gain, field? } alignment of the neighbours to this frame: one shift, or a camera
 * motion field (estimateField) where neighbour(p + field(p)) lines up with this frame at p.
 * o.threshold: fixed contrast threshold; by default it is k * the frame's own difference noise.
 */
export function candidates(frames, i, W, H, o = {}) {
  const maxArea = o.maxArea ?? 600, minArea = o.minArea ?? 1, maxBlobs = o.maxBlobs ?? 250;
  const g = frames[i].g, P = frames[i - 1] || frames[i + 1], N = frames[i + 1] || frames[i - 1];
  const sp = o.prev || { dx: 0, dy: 0, gain: sampleMean(g) / Math.max(1, sampleMean(P.g)) };
  const sn = o.next || { dx: 0, dy: 0, gain: sampleMean(g) / Math.max(1, sampleMean(N.g)) };
  const p = P.g, nx = N.g;
  // o.prev.field / o.next.field: alignment by a camera motion field (see estimateField) instead of one shift
  const fP = sp.field, fN = sn.field;
  const shP = !!fP || Math.abs(sp.dx) > 0.2 || Math.abs(sp.dy) > 0.2, shN = !!fN || Math.abs(sn.dx) > 0.2 || Math.abs(sn.dy) > 0.2;
  const rP = fP && rowField(fP, W), rN = fN && rowField(fN, W);
  const sig = Math.max(diffSigma(g, p, W, H, sp), diffSigma(g, nx, W, H, sn));
  // Contrast threshold from the frame's own noise. Its floor is lower (4.5 instead of 7) only where the
  // neighbourhood is genuinely clean: a ball streak against a flat, compressed sky can be just 5-6 grey
  // levels darker (4K downscaled, 24 fps), while grass with compression noise must keep the higher floor.
  const T = o.threshold ?? Math.max(7, 3.8 * sig), TL = Math.max(4, T * 0.5);
  const Tc = o.threshold ?? Math.max(4.5, 3.8 * sig), TLc = o.threshold != null ? TL : Math.max(2.7, Tc * 0.5);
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
  const da = scratch(0, W * H), db = scratch(1, W * H);
  const BS = 32, BW = Math.ceil(W / BS), BH = Math.ceil(H / BS), bsum = new Float32Array(BW * BH), bn = new Uint16Array(BW * BH);
  // pass 1: differences to the aligned neighbours, and how noisy each 32 px block is
  for (let y = 1; y < H - 1; y++) {
    if (rP) rP.row(y);
    if (rN) rN.row(y);
    const brow = ((y / BS) | 0) * BW;
    for (let x = 1; x < W - 1; x++) {
      const k = y * W + x;
      const pv = rP ? bil(p, W, H, x + rP.u[x], y + rP.v[x]) : shP ? bil(p, W, H, x + sp.dx, y + sp.dy) : p[k];
      const nv = rN ? bil(nx, W, H, x + rN.u[x], y + rN.v[x]) : shN ? bil(nx, W, H, x + sn.dx, y + sn.dy) : nx[k];
      const a = g[k] - sp.gain * pv, b = g[k] - sn.gain * nv;
      da[k] = a; db[k] = b;
      if (((x | y) & 1) === 0) { const q = brow + ((x / BS) | 0), e = Math.abs(a); bsum[q] += e < 20 ? e : 20; bn[q]++; }
    }
  }
  // a block is clean when its typical difference is well under one grey level
  const clean = new Uint8Array(BW * BH);
  for (let q = 0; q < clean.length; q++) clean[q] = bn[q] && bsum[q] / bn[q] < 0.6 ? 1 : 0;
  for (let y = 1; y < H - 1; y++) {
    const brow = ((y / BS) | 0) * BW;
    for (let x = 1; x < W - 1; x++) {
    const k = y * W + x, a = da[k], b = db[k];
    const c = clean[brow + ((x / BS) | 0)];
    let tl = c ? TLc : TL, t = c ? Tc : T;
    let m = 0;
    if (a > tl && b > tl) m = Math.min(a, b); else if (a < -tl && b < -tl) m = Math.min(-a, -b); else continue;
    const ge = Math.max(Math.abs(p[k + 1] - p[k - 1]) + Math.abs(p[k + W] - p[k - W]), Math.abs(nx[k + 1] - nx[k - 1]) + Math.abs(nx[k + W] - nx[k - W])) * 0.5;
    m -= edgeK * ge;
    if (coll) { const bi = blk(x, y); if (bi >= 0 && m > coll[bi]) coll[bi] = m; continue; }
    if (nm) { const bi = blk(x, y), lv = bi < 0 ? 0 : Math.min(nmCap, nm[bi] * 1.15); if (lv > t) { t = lv; tl = Math.max(tl, lv * 0.5); } }
    if (m <= tl) continue;
    mask[k] = m;
    if (m > t) seed[k] = 1;
    }
  }
  if (coll) return [];
  if (o.diff) { // the frame's own "flash" image (ball-like = positive), for the ray filter
    const D = new Float32Array(W * H);
    for (let k = 0; k < D.length; k++) D[k] = 0.5 * (da[k] + db[k]);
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
  // clutter (compression blocks flickering, grain): when a frame throws up many weak specks, keep only the
  // ones that clearly stand out from the typical speck. A ball, even a faint far one, is several times stronger.
  if (blobs.length > (o.clutterN ?? 60)) {
    const med = (f) => { const v = blobs.map(f).sort((a, b) => a - b); return v[v.length >> 1]; };
    const sw0 = med((b) => b.sw), pk0 = med((b) => b.peak);
    // strong overall (a streak) or sharply peaked (a small far ball)
    blobs = blobs.filter((b) => b.sw >= 3 * sw0 || b.peak >= 2.2 * pk0);
  }
  if (blobs.length > maxBlobs) blobs = blobs.sort((a, b) => b.sw - a.sw).slice(0, maxBlobs);
  return blobs.map((b) => ({ x: b.x, y: b.y, area: b.area, w: b.w, h: b.h, c: b.sw / b.area, ang: b.ang, len: b.len, thick: b.thick }));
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
 * Per-frame sensor noise (sigma, grey levels): the smallest robust difference among a few early neighbour
 * pairs, each aligned for camera motion first (nbr(i, -1): how frame i-1 lines up with frame i).
 */
function frameNoise(frames, W, H, nbr) {
  let best = Infinity;
  for (let i = 1; i < Math.min(frames.length, 5); i++) {
    const sh = nbr ? nbr(i, -1) : { dx: 0, dy: 0, gain: 1 };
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
function noiseMap(frames, W, H, from, iA, nbr, offAt, ball, r) {
  const tCut = frames[iA].t - 0.12, idx = [];
  for (let i = Math.max(1, from); i <= iA - 2; i++) if (frames[i + 1].t <= tCut) idx.push(i);
  if (idx.length < 3) return null;
  const pick = idx.length <= 6 ? idx : Array.from({ length: 6 }, (_, j) => idx[Math.round((j * (idx.length - 1)) / 5)]);
  const nb = ((W + 7) >> 3) * ((H + 7) >> 3), maps = pick.map(() => new Float32Array(nb));
  pick.forEach((i, j) => {
    candidates(frames, i, W, H, { prev: nbr(i, -1), next: nbr(i, 1), collect: maps[j], nmOff: offAt(i) });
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
function fillGaps(frames, W, H, pts, i0, times, cam, nbr, nK, strong) {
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
    const [cx, cy] = cam.fromRef(i, fx[0], fy[0]); // frame-i pixels
    if (cx < 2 || cy < 2 || cx > W - 3 || cy > H - 3) return null;
    // the two differences (vs. the aligned previous and next frames) on the window plus the filter's reach
    const M = R + Lh + 2, x0 = Math.max(1, Math.floor(cx - M)), x1 = Math.min(W - 2, Math.ceil(cx + M)), y0 = Math.max(1, Math.floor(cy - M)), y1 = Math.min(H - 2, Math.ceil(cy + M));
    const ww = x1 - x0 + 1, hh = y1 - y0 + 1, A = new Float32Array(ww * hh), B = new Float32Array(ww * hh);
    // neighbours lined up with frame i around this spot (a moving camera's field, taken as a local shift here)
    const local = (s) => { if (!s.field) return s; const q = fieldAt(s.field, cx, cy); return { dx: q[0], dy: q[1], gain: s.gain }; };
    const g = frames[i].g, P = frames[i - 1].g, N = frames[i + 1].g, sp_ = local(nbr(i, -1)), sn = local(nbr(i, 1));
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
    const [rx, ry] = cam.toRef(i, sx / sw, sy / sw);
    return { k, x: rx, y: ry, area: 0, filled: true };
  };
  const first = pts[0].k, last = pts[pts.length - 1].k;
  for (let k = first + 1; k < last; k++) if (!have.has(k)) { const p = look(k, 0); if (p) out.push(p); }
  // a little way past the end, only for a convincing track, and stop at the first miss: once the ball has
  // landed, gone behind something or faded, the search would only wander through clutter
  if (strong) for (let k = last + 1, n = 1; n <= 4; k++, n++) { const p = look(k, n); if (!p) break; out.push(p); }
  return out.sort((a, b) => a.k - b.k);
}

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
      beams.push({ pts: [ptOf(k, c)], miss: 0, cost: k * 2 + shapeCost(c, dx, dy, 0, 0), hitCost: k * 2 + shapeCost(c, dx, dy, 0, 0), last: k });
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
        const cost = b.cost + d / Math.max(4, gate) + sc;
        next.push({ pts: [...P, ptOf(k, c, g)], miss: 0, cost, hitCost: cost, last: k });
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
  let best = done[0], bestScore = best ? final(best) : -Infinity;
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
  let frames = keep.map((i) => allFrames[i]);
  if (frames.length < 6) return { error: 'too-few-frames' };
  // Camera motion: a phone on a tripod or a bag does not move, so check a few frames first and skip the
  // per-frame work if so. Otherwise follow the camera with a motion field (pans, shake, roll, zoom, and the
  // parallax of a camera moving sideways), and work in the first frame's pixels, where the ball was marked.
  const mean = frames.map((f) => sampleMean(f.g));
  let stab = o.stabilize !== false;
  if (stab && o.stabilize !== true) {
    const n = frames.length, probe = [...new Set([2, n >> 2, n >> 1, (3 * n) >> 2, n - 1])].filter((i) => i > 0 && i < n);
    stab = probe.some((i) => fieldMoves(estimateField(frames[i], frames[0], W, H, { gx: 4, gy: 3, maxShift: 12 })));
  }
  // (measured lazily: only as far into the clip as the detector looks)
  const cam = trackCamera(frames, W, H, { moving: stab });
  const shaky = cam.moving;
  // neighbour alignment for frame i (dir -1 = previous, +1 = next): i(p) ≈ gain * neighbour(p + shift), by the
  // camera motion field when the camera moves; offAt(i): frame i's overall shift from frame 0 (centre of picture)
  const nbr = (i, dir) => ({ dx: 0, dy: 0, gain: mean[i] / Math.max(1, mean[i + dir]), ...(cam.moving ? { field: cam.toNeighbour(i, dir) } : {}) });
  const offAt = (i) => { if (!cam.moving || !i) return { dx: 0, dy: 0 }; const q = cam.fromRef(i, W / 2, H / 2); return { dx: q[0] - W / 2, dy: q[1] - H / 2 }; };
  // grainy footage (dusk, indoor nets, a cheap sensor): a small [1 2 1] blur cuts the noise ~2x while a ball,
  // a few pixels across, keeps most of its contrast. Noise is measured on aligned frames so hand shake over
  // textured grass does not read as grain. The caller's frames are left untouched.
  const noise = frameNoise(frames, W, H, nbr);
  const denoised = o.denoise ?? noise > 3.2;
  if (denoised) { const tmp = new Uint16Array(W * H); frames = frames.map((f) => ({ t: f.t, g: blur121(f.g, W, H, tmp) })); }
  const from = o.from ?? 1;
  const imp = o.impactIndex != null ? { index: keep.indexOf(o.impactIndex) >= 0 ? keep.indexOf(o.impactIndex) : o.impactIndex } : findImpact(frames, W, H, ball, r, from, cam);
  if (!imp) return { error: 'no-impact' };
  // The patch test can fire a frame or two early (club head or its shadow arriving over the ball), so try
  // the next few frames as the impact too and keep whichever gives the most convincing ball flight.
  const iA = imp.index, tries = o.impactIndex != null ? 1 : 4;
  const maxFrames = Math.min(frames.length - iA, (o.maxFrames ?? 90) + tries - 1);

  // what each part of the picture does on its own before the ball moves (see candidates' noiseMap)
  const nmap = o.noiseMap === false ? null : noiseMap(frames, W, H, from, iA, nbr, offAt, ball, r);
  const candsAll = [], timesAll = [], anchored = [];
  const view = o.view || 'dtl', hand = o.hand || 'R';
  const dirOk = view === 'faceon'
    ? (dx, dy) => (hand === 'L' ? dx < 0 : dx > 0) && dy < 0.35 * Math.abs(dx) + 2
    : (dx, dy) => dy < 2 && Math.abs(dx) < 1.2 * Math.abs(dy) + 6; // from behind, a ball starts out mostly upward
  // the launch-ray filter looks for a faint streak leaving the ball in the first frames after (each guess at) impact
  const rayFrames = o.launchRay === false ? 0 : tries + 1;
  for (let k = 0; k < maxFrames; k++) {
    const i = iA + k;
    timesAll.push(frames[i].t);
    // neighbours aligned to frame i: i(p) ≈ gain * prev(p + F[i](p)), and next by the reverse of F[i+1]
    let prev, next;
    if (cam.moving) {
      if (i > 0) prev = nbr(i, -1);
      if (i + 1 < frames.length) next = nbr(i, 1);
    }
    const diff = k < rayFrames ? {} : null;
    const cs = candidates(frames, i, W, H, {
      threshold: o.threshold, prev, next, diff, noiseMap: nmap, nmOff: offAt(i),
      maxArea: o.maxArea ?? Math.max(400, r * r * 60), maxThick: o.maxThick ?? Math.max(8, r * 4), mergeGap: Math.max(4, Math.round(r * 2.5)), clutterN: o.clutterN,
    });
    if (diff?.D) {
      const [ox, oy] = cam.fromRef(i, ball[0], ball[1]); // the rest spot in this frame's own pixels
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
    // rest spot in shake-free coords (restAt stops following at iA-1, so convert from that frame's pixels)
    const ballS = cam.toRef(imp.pos ? Math.min(ij - 1, iA - 1) : ij - 1, ...restAt(ij - 1));
    const res = linkTrack(stAll.slice(j), timesAll.slice(j), ballS, tS, { dirOk, minStart: Math.max(4, r * 1.2), maxStart: 0.4 * Math.max(W, H), ballR: r, W, H, withScore: true, maxCoast: o.maxCoast, beamW: o.beamW });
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
  if (o.fill !== false) pts = fillGaps(frames, W, H, pts, i0, times, cam, nbr, maxFrames - j, pts.length >= 5);
  const flashAt = (k, x, y) => {
    // the frame's flash value at shake-free (x, y): this frame minus the mean of its aligned neighbours
    const i = i0 + k, [X, Y] = cam.fromRef(i, x, y);
    if (X < 1 || Y < 1 || X > W - 2 || Y > H - 2) return NaN; // off the picture
    const iN = frames[i + 1] ? i + 1 : i - 1, [xp, yp] = cam.fromRef(i - 1, x, y), [xn, yn] = cam.fromRef(iN, x, y);
    const gp = mean[i] / Math.max(1, mean[i - 1]), gn = mean[i] / Math.max(1, mean[iN]);
    return bil(frames[i].g, W, H, X, Y) - 0.5 * (gp * bil(frames[i - 1].g, W, H, xp, yp) + gn * bil(frames[iN].g, W, H, xn, yn));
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
  // u,v: shake-free (first frame) pixels, for the launch fit; x,y: where the ball is in that frame's own picture;
  // filled: found by the second look (fillGaps), not by the frame-wide search
  const obs = pts.map((p) => { const q = cam.fromRef(i0 + p.k, p.x, p.y); return { t: times[p.k] - tStill, u: p.x, v: p.y, x: q[0], y: q[1], frame: keep[i0 + p.k], ...(p.filled ? { filled: true } : {}) }; });
  if (o.midExposure === true) midExposure(obs, pts, times, o.frameStamp === 'start' ? -1 : 1);
  // convert between a frame's own pixels and the shake-free ones, by index into the frames passed in
  // (a dropped duplicate uses the kept frame it repeats)
  const kept = (f) => { let lo = 0, hi = keep.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (keep[m] <= f) lo = m; else hi = m - 1; } return lo; };
  return {
    // plain-data copy of the camera motion for a Web Worker to send back (functions cannot be posted);
    // camMapping() turns it into toRef/fromRef again
    camData: () => { if (!cam.moving) return null; cam.ensure(frames.length - 1); return { keep: keep.slice(), D: cam.D.map((F) => F && { GX: F.GX, GY: F.GY, tw: F.tw, th: F.th, u: F.u, v: F.v }) }; },
    impact: keep[i0], tStill, frameGap: frames[i0].t - tStill, obs, cands, candFrames: cands.map((_, k) => keep[i0 + k]),
    quality: { dropped: allFrames.length - frames.length, shaky, n: obs.length, noise, denoised },
    toRef: (f, x, y) => cam.toRef(kept(f), x, y), fromRef: (f, u, v) => cam.fromRef(kept(f), u, v),
  };
}
