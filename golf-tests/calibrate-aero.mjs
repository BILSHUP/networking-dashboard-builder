// Calibrate the drag/lift constants in physics.js (AERO) on the radar shots' training split.
//   node golf-tests/calibrate-aero.mjs [--iter 400]
// The objective mirrors how the app uses the model: for each shot, fit launch speed/angle/direction/spin axis to
// the radar's first ~60 m of track (as the app fits them to a camera track), then predict where the ball lands;
// score carry, apex and hang time. A second term simulates the radar's own launch numbers directly, and the
// TrackMan PGA Tour averages (core.test.mjs) are a soft constraint so the model stays right for full-speed shots.
// Prints the new AERO and the held-out (test split) scores before and after; paste the AERO into physics.js.
import { simulate, AERO, MPH, YD } from '../public/golf/js/physics.js';
import { nelderMead } from '../public/golf/js/fit.js';
import { loadRadar, radarAvailable, RADAR_CSV } from './radar.mjs';

if (!radarAvailable()) { console.error(`Radar data missing: ${RADAR_CSV}`); process.exit(2); }
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const train = loadRadar('train'), test = loadRadar('test');
const TM = [[167, 10.9, 2686, 275, 32], [158, 9.2, 3655, 243, 30], [152, 9.4, 4350, 230, 31], [142, 10.4, 4630, 212, 27], [132, 12.1, 5361, 194, 31],
  [127, 14.1, 6231, 183, 30], [120, 16.3, 7097, 172, 32], [115, 18.1, 7998, 160, 31], [109, 20.4, 8647, 148, 30], [102, 24.2, 9304, 136, 29]];
const DT = 0.01;

function flight(L, aero, maxT = 12) { return simulate(L, { z0: 0 }, { dt: DT, maxT, noGround: true, aero }).pts; }
function landing(pts, zLand) {
  let ap = 0;
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].z > pts[ap].z) ap = i;
    if (i > ap && pts[i].z <= zLand && pts[i - 1].z > zLand) {
      const a = pts[i - 1], b = pts[i], f = (a.z - zLand) / (a.z - b.z);
      return { x: a.x + f * (b.x - a.x), y: a.y + f * (b.y - a.y), t: a.t + f * (b.t - a.t), apex: pts[ap].z };
    }
  }
  const e = pts[pts.length - 1]; return { x: e.x, y: e.y, t: e.t, apex: pts[ap].z };
}
const at = (pts, t) => { const fi = Math.min(pts.length - 1.001, t / DT), i = Math.floor(fi), f = fi - i, a = pts[i], b = pts[i + 1]; return [a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, a.z + (b.z - a.z) * f]; };

/**
 * Fit [speed/10, vla, hla, spinAxis, time shift] to the radar's early track (positions only). The radar's time zero
 * runs ~18 ms early (see radar.mjs), so a per-shot shift is fitted rather than baked into the drag constants; the
 * app's fitter has its own free impact time. warm = previous solution.
 */
function fitTrack(s, aero, warm) {
  const tmax = s.cps[3].t + 0.02;
  const cost = (x) => {
    const pts = flight({ ballSpeed: x[0] * 10, vla: x[1], hla: x[2], spin: s.spin, spinAxis: x[3] }, aero, tmax);
    let e = 0;
    for (const c of s.cps) { const p = at(pts, Math.max(0, c.t - x[4])); e += ((p[0] - c.x) ** 2 + (p[1] - c.y) ** 2 + (p[2] - c.z) ** 2) / 0.09; }
    return e + (x[3] / 30) ** 2 + ((x[4] - 0.018) / 0.02) ** 2;
  };
  const x0 = warm || [s.v0 / 10, s.vla, 0, 0, 0.018];
  return nelderMead(cost, x0, warm ? [0.05, 0.2, 0.2, 1, 0.003] : [0.3, 1, 1, 4, 0.01], { maxIter: warm ? 150 : 400 }).x;
}

const cache = new Map();
function score(set, aero, { warm = false } = {}) {
  let c = 0, a = 0, t = 0, cf = 0;
  const abs = [], absFwd = [];
  for (const s of set) {
    const tc = Math.hypot(s.land.x, s.land.y);
    const fw = landing(flight({ ballSpeed: s.v0, vla: s.vla, hla: 0, spin: s.spin, spinAxis: 0 }, aero), s.land.z);
    const ef = Math.hypot(fw.x, fw.y) - tc; cf += ef * ef; absFwd.push(Math.abs(ef));
    const x = fitTrack(s, aero, warm ? cache.get(s.id) : null);
    if (warm) cache.set(s.id, x);
    const r = landing(flight({ ballSpeed: x[0] * 10, vla: x[1], hla: x[2], spin: s.spin, spinAxis: x[3] }, aero), s.land.z);
    const e = Math.hypot(r.x, r.y) - tc; c += e * e; abs.push(Math.abs(e));
    a += (r.apex - s.apex.z) ** 2; t += (r.t - (s.land.t - x[4])) ** 2;
  }
  const n = set.length, mean = (v) => +(v.reduce((q, w) => q + w, 0) / v.length).toFixed(2);
  return { obj: c / n / 25 + a / n / 9 + t / n / 0.09 + 0.5 * cf / n / 25, fromTrackCarryMean: mean(abs), forwardCarryMean: mean(absFwd), apexRMS: +Math.sqrt(a / n).toFixed(2), hangRMS: +Math.sqrt(t / n).toFixed(2) };
}
function tour(aero) {
  let e = 0, worst = 0;
  for (const [v, vla, spin, carry, apex] of TM) {
    const r = simulate({ ballSpeed: v * MPH, vla, spin }, {}, { aero, dt: DT });
    const rc = (r.carry / YD - carry) / carry; e += (rc / 0.02) ** 2 + ((r.apex / YD - apex) / apex / 0.1) ** 2; worst = Math.max(worst, Math.abs(rc));
  }
  return { e, worst: +worst.toFixed(3) };
}

const KEYS = ['cd0', 'cd1', 'cdv', 'vc', 'cl0', 'cl1', 'cl2', 'clMax', 'spinDecay'];
const base = { vc: 75, cl0: 0, ...AERO };
const mk = (x) => { const a = { ...base }; KEYS.forEach((k, i) => (a[k] = x[i])); return a; };
const bad = (a) => a.cd0 < 0.05 || a.cdv < 0 || a.vc < 30 || a.vc > 120 || a.clMax < 0.1 || a.spinDecay < 15 || a.cl0 < 0;
const obj = (x) => { const a = mk(x); return bad(a) ? 1e9 : score(train, a, { warm: true }).obj + 0.3 * tour(a).e; };

console.log('current AERO  train', score(train, base), 'test', score(test, base), 'tour', tour(base));
const it = +arg('iter', 400);
const st = KEYS.map((k) => (k === 'spinDecay' ? 5 : k === 'vc' ? 8 : Math.max(0.02, Math.abs(base[k]) * 0.2)));
let r = nelderMead(obj, KEYS.map((k) => base[k]), st, { maxIter: it });
r = nelderMead(obj, r.x, st.map((v) => v / 4), { maxIter: it });
const A = mk(r.x);
console.log('export const AERO = ' + JSON.stringify(Object.fromEntries(KEYS.map((k) => [k, +A[k].toFixed(4)]))).replace(/"/g, '').replace(/,/g, ', ').replace(/:/g, ': ') + ';');
console.log('new AERO      train', score(train, A), 'test', score(test, A), 'tour', tour(A));
