// End-to-end aero calibration on the TRAIN split only: tune drag/lift so that predictLanding, fed only the
// early track (4 and 2 checkpoints), lands where the radar says (squared miss: carry and side). cdv is held at 0 and spinDecay at 30 s to
// stay physical. Usage: node golf-tests/landing-tools/calibrate-e2e.mjs [nShots=140]
import { loadShots, isTest, toFrame, landingError, RHO } from '../landing-score.mjs';
import { predictLanding, RADAR_AERO } from '../../public/golf/js/landing.js';
import { nelderMead } from '../../public/golf/js/fit.js';
const n = Number(process.argv[2] || 140);
const shots = (await loadShots()).filter((s) => !isTest(s)).filter((_, i, a) => i % Math.max(1, Math.floor(a.length / n)) === 0);
const frames = [4, 2].flatMap((k) => shots.map((s) => toFrame(s, k)));
const keys = ['cd0', 'cd1', 'cl1', 'cl2', 'clMax'];
const toA = (x) => ({ ...RADAR_AERO, ...Object.fromEntries(keys.map((k, i) => [k, x[i]])) });
const loss = (x) => {
  const a = toA(x);
  if (a.cd0 < 0.1 || a.cd1 < 0 || a.clMax < 0.1 || a.clMax > 0.45) return 1e9;
  let e = 0;
  for (const f of frames) {
    const p = predictLanding(f.track, { ground: f.landing.z, rho: RHO, aero: a });
    const r = landingError(p.x, p.y, f.landing);
    e += Math.min(r.carryErr ** 2 + r.sideErr ** 2, 900); // robust: cap single-shot influence at 30 m
  }
  return e / frames.length;
};
const x0 = keys.map((k) => RADAR_AERO[k]);
console.log('start', loss(x0).toFixed(2));
const r = nelderMead(loss, x0, [0.015, 0.03, 0.15, 0.15, 0.02], { maxIter: 120 });
console.log('end', r.f.toFixed(2), JSON.stringify(Object.fromEntries(Object.entries(toA(r.x)).map(([k, v]) => [k, +v.toFixed(4)]))));
