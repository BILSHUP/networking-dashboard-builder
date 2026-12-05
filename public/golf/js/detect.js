// Ball detection + tracking on greyscale frames. Pure functions (no DOM) so they can be unit-tested.
// frames: [{ t: seconds, g: Uint8Array(W*H) }]

/** Mean absolute difference of the patch around the ball versus a reference frame. */
function patchDiff(a, b, W, H, bx, by, r) {
  let s = 0, n = 0;
  const x0 = Math.max(0, bx - r), x1 = Math.min(W - 1, bx + r), y0 = Math.max(0, by - r), y1 = Math.min(H - 1, by + r);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { s += Math.abs(a[y * W + x] - b[y * W + x]); n++; }
  return n ? s / n : 0;
}
export const ballPatchScore = patchDiff;

/**
 * Impact = the first frame where the ball has left its resting spot for good.
 * Returns the index of the first frame that shows the ball gone (so index-1 is the last "at rest" frame).
 */
export function findImpact(frames, W, H, ball, r = 4, from = 1) {
  const bx = Math.round(ball[0]), by = Math.round(ball[1]);
  const ref = frames[Math.max(0, from - 1)].g;
  const sc = frames.map((f) => patchDiff(f.g, ref, W, H, bx, by, r));
  const base = sc.slice(from, from + 4).sort((a, b) => a - b)[0] || 0;
  const thr = Math.max(10, base * 3 + 6);
  for (let i = from; i < frames.length - 2; i++) {
    if (sc[i] > thr && sc[i + 1] > thr * 0.7 && sc[i + 2] > thr * 0.7) return { index: i, score: sc[i], thr };
  }
  return null;
}

/**
 * Candidate "fast small things" in frame i: pixels that differ from BOTH the previous and next frame
 * in the same direction. A ball in flight occupies a spot for one frame only; the golfer and club move
 * slowly enough to mostly cancel, and whatever is left forms blobs too big to pass the area filter.
 */
export function candidates(frames, i, W, H, o = {}) {
  const T = o.threshold ?? 22, maxArea = o.maxArea ?? 600, minArea = o.minArea ?? 1;
  const g = frames[i].g, p = frames[i - 1].g, nx = (frames[i + 1] || frames[i - 1]).g;
  const mask = new Uint8Array(W * H);
  for (let k = 0; k < g.length; k++) {
    const a = g[k] - p[k], b = g[k] - nx[k];
    if (a > T && b > T) mask[k] = Math.min(a, b, 255);
    else if (a < -T && b < -T) mask[k] = Math.min(-a, -b, 255);
  }
  const blobs = [], stack = [];
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s]) continue;
    let area = 0, sx = 0, sy = 0, sw = 0, x0 = W, x1 = 0, y0 = H, y1 = 0;
    stack.push(s);
    const m0 = mask[s]; mask[s] = 0;
    let first = m0;
    while (stack.length) {
      const k = stack.pop(), x = k % W, y = (k - x) / W, wgt = first || 1;
      first = 0;
      area++; sx += x; sy += y; sw += wgt;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const kk = yy * W + xx;
        if (mask[kk]) { mask[kk] = 0; stack.push(kk); }
      }
    }
    if (area >= minArea && area <= maxArea) blobs.push({ x: sx / area, y: sy / area, area, w: x1 - x0 + 1, h: y1 - y0 + 1 });
  }
  return blobs;
}

/**
 * Link candidates into the single most ball-like path starting at the resting ball.
 * cands[k] = blobs for frame (impact + k); times[k] = that frame's timestamp.
 * o.dirOk(dx,dy) restricts the first move (e.g. "toward the target and not downward").
 */
export function linkTrack(cands, times, ball, tStill, o = {}) {
  const minStart = o.minStart ?? 5, dirOk = o.dirOk || (() => true), beamW = 24, maxMiss = 2;
  let beams = [];
  const frames = cands.length;
  // seeds: first sighting within the first few frames after impact
  for (let k = 0; k < Math.min(4, frames); k++) {
    for (const c of cands[k]) {
      const dx = c.x - ball[0], dy = c.y - ball[1], d = Math.hypot(dx, dy);
      if (d < minStart || !dirOk(dx, dy)) continue;
      beams.push({ pts: [{ k, x: c.x, y: c.y, area: c.area }], miss: 0, cost: k * 2 + 0, last: k });
    }
  }
  if (!beams.length) return [];
  let done = [];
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
      let found = 0;
      const near = cands[k].map((c) => ({ c, d: Math.hypot(c.x - px, c.y - py) })).filter((q) => q.d <= gate).sort((q, r) => q.d - r.d).slice(0, 2);
      for (const { c, d } of near) {
        if (loose) { // must continue roughly along the ray from the ball through the first sighting
          const ux = a.x - ball[0], uy = a.y - ball[1], un = Math.hypot(ux, uy) || 1;
          const along = ((c.x - a.x) * ux + (c.y - a.y) * uy) / un, perp = Math.abs((c.x - a.x) * uy - (c.y - a.y) * ux) / un;
          if (along <= 0 || perp > 0.35 * along + 4) continue;
        }
        next.push({ pts: [...P, { k, x: c.x, y: c.y, area: c.area }], miss: 0, cost: b.cost + d / Math.max(4, gate), last: k });
        found++;
      }
      if (b.miss < maxMiss) next.push({ ...b, miss: b.miss + 1, cost: b.cost + 1.5, last: k, coast: true });
      else done.push(b);
    }
    // a coasting beam keeps predicting from its last real point
    next.sort((p, q) => (q.pts.length * 3 - q.cost) - (p.pts.length * 3 - p.cost));
    beams = next.slice(0, beamW);
    if (!beams.length) break;
  }
  done = done.concat(beams);
  done.sort((p, q) => (q.pts.length * 3 - q.cost) - (p.pts.length * 3 - p.cost));
  const best = done[0];
  return best ? best.pts : [];
}

/**
 * Full pipeline: find impact, extract candidates, link the track.
 * Returns { impact, obs:[{t,u,v,frame}], frameGap, tStill } or { error }.
 */
export function detectShot(frames, W, H, ball, o = {}) {
  const r = Math.max(3, Math.round(o.ballR ?? 4));
  const imp = o.impactIndex != null ? { index: o.impactIndex } : findImpact(frames, W, H, ball, r, o.from ?? 1);
  if (!imp) return { error: 'no-impact' };
  const i0 = imp.index, tStill = frames[i0 - 1].t;
  const maxFrames = Math.min(frames.length - i0, o.maxFrames ?? 90);
  const cands = [], times = [];
  for (let k = 0; k < maxFrames; k++) {
    const i = i0 + k;
    times.push(frames[i].t);
    cands.push(i + 1 < frames.length || i > 0 ? candidates(frames, i, W, H, { threshold: o.threshold, maxArea: o.maxArea ?? Math.max(300, r * r * 40) }) : []);
  }
  const view = o.view || 'dtl', hand = o.hand || 'R';
  const dirOk = view === 'faceon'
    ? (dx, dy) => (hand === 'L' ? dx < 0 : dx > 0) && dy < 0.35 * Math.abs(dx) + 2
    : (dx, dy) => dy < 2 && Math.abs(dx) < 2.5 * Math.abs(dy) + 6;
  const pts = linkTrack(cands, times, ball, tStill, { dirOk, minStart: Math.max(4, r * 1.2) });
  const obs = pts.map((p) => ({ t: times[p.k] - tStill, u: p.x, v: p.y, frame: i0 + p.k }));
  return { impact: i0, tStill, frameGap: frames[i0].t - tStill, obs, cands };
}
