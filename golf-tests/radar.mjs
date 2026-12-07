// Real radar-tracked golf shots (Inrange Kaggle data set, 491 shots) as ground truth for the flight model and
// the flight fitter. Each shot has launch position/velocity, total spin, four checkpoints on the first ~60 m of
// flight, the apex and the landing point. The CSV is not ours to redistribute, so it is not committed: run
//   curl -sSo golf-tests/.cache/inrange-train.csv https://raw.githubusercontent.com/swantaan/inrange/master/data/train.csv
// (or set INRANGE_CSV to its path).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEG, simulate } from '../public/golf/js/physics.js';
import { nelderMead } from '../public/golf/js/fit.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const RADAR_CSV = process.env.INRANGE_CSV || path.join(HERE, '.cache', 'inrange-train.csv');
export const radarAvailable = () => fs.existsSync(RADAR_CSV);

/**
 * Load shots in a local frame: origin at the launch point, x along the initial horizontal heading, y left, z up.
 * split: 'train' (70 %, used to calibrate AERO), 'test' (30 %, held out) or 'all'. The split hashes the track id
 * so it never changes.
 */
export function loadRadar(split = 'all') {
  const rows = fs.readFileSync(RADAR_CSV, 'utf8').trim().split('\n');
  const head = rows[0].split(',');
  const shots = rows.slice(1).map((l) => {
    const v = l.split(','), d = {};
    head.forEach((h, i) => (d[h] = i ? +v[i] : v[i]));
    return toLocal(d);
  });
  const bucket = (id) => parseInt(id.replace(/-/g, '').slice(0, 8), 16) % 10;
  return split === 'all' ? shots : shots.filter((s) => (split === 'train' ? bucket(s.id) < 7 : bucket(s.id) >= 7));
}

function toLocal(d) {
  const h = Math.atan2(d.launch_vy, d.launch_vx), c = Math.cos(h), s = Math.sin(h);
  const tr = (x, y, z) => { const dx = x - d.launch_x, dy = y - d.launch_y; return { x: c * dx + s * dy, y: -s * dx + c * dy, z: z - d.launch_z }; };
  const vh = Math.hypot(d.launch_vx, d.launch_vy);
  return {
    id: d.track_id,
    v0: Math.hypot(vh, d.launch_vz), vla: Math.atan2(d.launch_vz, vh) / DEG, spin: d.launch_spin_rate,
    vel: { x: vh, y: 0, z: d.launch_vz },
    cps: [1, 2, 3, 4].map((i) => ({ t: d[`cp${i}_t`], ...tr(d[`cp${i}_x`], d[`cp${i}_y`], d[`cp${i}_z`]) })),
    apex: { t: d.apex_t, ...tr(d.apex_x, d.apex_y, d.apex_z) },
    land: { t: d.landing_t, ...tr(d.landing_x, d.landing_y, d.landing_z) },
  };
}

/**
 * Time -> position of the real flight, for filming it with a simulated camera.
 * The radar has no points in the first ~0.35 s (before checkpoint 1), which is exactly what a phone sees. Its time
 * zero also runs ~18 ms early on average (positions lag a ball launched at its own launch speed by a near-constant
 * ~0.7 m), so its launch velocity cannot simply be glued to its checkpoints. Up to checkpoint 1 the path is the
 * drag/lift model's best fit to the radar launch and first two checkpoints, with a free time shift; from there a
 * cubic Hermite spline runs through the real checkpoints, apex and landing. Time 0 = the moment of impact.
 */
export function radarPath(s) {
  const fit = earlyFit(s), d = fit.shift;
  const sim = simulate(fit.L, {}, { dt: 0.001, maxT: s.cps[0].t, noGround: true }).pts;
  const sAt = (t) => sim[Math.min(sim.length - 1, Math.max(0, Math.round(t / 0.001)))];
  const t1 = s.cps[0].t - d, e = sAt(t1), e2 = sAt(t1 - 0.001);
  let k = [{ ...s.cps[0], t: t1, d: { x: (e.x - e2.x) / 0.001, y: (e.y - e2.y) / 0.001, z: (e.z - e2.z) / 0.001 } },
    ...s.cps.slice(1).map((p) => ({ ...p, t: p.t - d })), { ...s.apex, t: s.apex.t - d, apex: true }, { ...s.land, t: s.land.t - d }].sort((a, b) => a.t - b.t);
  k = k.filter((p, i) => i === 0 || p.t - k[i - 1].t > 0.04);
  const C = ['x', 'y', 'z'];
  for (let i = 1; i < k.length; i++) {
    const a = k[i - 1], b = k[i], c = k[i + 1], dd = {};
    for (const q of C) {
      if (!c) dd[q] = (b[q] - a[q]) / (b.t - a.t);
      else { const h0 = b.t - a.t, h1 = c.t - b.t; dd[q] = ((b[q] - a[q]) / h0) * (h1 / (h0 + h1)) + ((c[q] - b[q]) / h1) * (h0 / (h0 + h1)); }
    }
    if (b.apex) dd.z = 0;
    b.d = dd;
  }
  // blend the model segment into checkpoint 1 so the joint has no jump (the fit misses cp1 by a few cm)
  const miss = { x: s.cps[0].x - e.x, y: s.cps[0].y - e.y, z: s.cps[0].z - e.z };
  const path = (t) => {
    if (t <= t1) { const p = sAt(t), w = (t / t1) ** 2; return { x: p.x + miss.x * w, y: p.y + miss.y * w, z: p.z + miss.z * w }; }
    let i = 0;
    while (i < k.length - 2 && t > k[i + 1].t) i++;
    const a = k[i], b = k[i + 1], h = b.t - a.t, u = Math.max(0, Math.min(1, (t - a.t) / h));
    const h00 = 2 * u ** 3 - 3 * u ** 2 + 1, h10 = u ** 3 - 2 * u ** 2 + u, h01 = -2 * u ** 3 + 3 * u ** 2, h11 = u ** 3 - u ** 2;
    const o = {};
    for (const q of C) o[q] = h00 * a[q] + h10 * h * a.d[q] + h01 * b[q] + h11 * h * b.d[q];
    return o;
  };
  path.shift = d; path.launch = fit.L;
  return path;
}

const early = new Map();
/** Model launch (speed, angle, direction, spin axis; radar spin) + time shift that best match the first two checkpoints. */
function earlyFit(s) {
  if (early.has(s.id)) return early.get(s.id);
  const cost = (x) => {
    const L = { ballSpeed: x[0], vla: x[1], hla: x[2], spin: s.spin, spinAxis: x[3] }, d = x[4];
    const pts = simulate(L, {}, { dt: 0.002, maxT: s.cps[1].t + 0.05, noGround: true }).pts;
    let e = 0;
    for (const c of s.cps.slice(0, 2)) {
      const p = pts[Math.min(pts.length - 1, Math.max(0, Math.round((c.t - d) / 0.002)))];
      e += ((p.x - c.x) ** 2 + (p.y - c.y) ** 2 + (p.z - c.z) ** 2) / 0.01;
    }
    return e + ((x[0] - s.v0) / 3) ** 2 + ((x[1] - s.vla) / 2) ** 2 + (x[2] / 1) ** 2 + (x[3] / 20) ** 2 + ((d - 0.018) / 0.02) ** 2;
  };
  const r = nelderMead(cost, [s.v0, s.vla, 0, 0, 0.018], [1, 1, 0.5, 5, 0.01], { maxIter: 600 });
  const x = r.x, out = { L: { ballSpeed: x[0], vla: x[1], hla: x[2], spin: s.spin, spinAxis: x[3] }, shift: x[4] };
  early.set(s.id, out);
  return out;
}
