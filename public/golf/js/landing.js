// Landing extrapolation from an early 3-D ball track.
// Given the first part of a flight (what a camera or radar sees, typically the first 1-2 s / ~60 m),
// fit launch conditions with the physics model and fly the ball on to the ground.
// World frame matches physics.js: origin at the ball, x toward the target, y left, z up (metres, seconds).
import { simulate } from './physics.js';
import { nelderMead } from './fit.js';

/** Interpolate a simulated trajectory at time t (seconds). */
function at(pts, dt, t) {
  const fi = Math.min(pts.length - 1.001, Math.max(0, t / dt)), i = Math.floor(fi), fr = fi - i;
  const a = pts[i], b = pts[Math.min(pts.length - 1, i + 1)];
  return [a.x + (b.x - a.x) * fr, a.y + (b.y - a.y) * fr, a.z + (b.z - a.z) * fr];
}

/** Rough initial launch guess from the first two track points. */
function guess(track) {
  const a = track[0], b = track[1], dt = Math.max(1e-3, b.t - a.t);
  const vx = (b.x - a.x) / dt, vy = (b.y - a.y) / dt, vz = (b.z - a.z) / dt + 4.9 * dt;
  const vh = Math.hypot(vx, vy);
  return { ballSpeed: Math.hypot(vh, vz), vla: (Math.atan2(vz, vh) * 180) / Math.PI, hla: (-Math.atan2(vy, vx) * 180) / Math.PI };
}

/**
 * Predict the landing of a ball from an early track.
 * track  [{t,x,y,z}] in the world frame, t = 0 at impact, first point at (or near) the ball.
 * o      { ground: z of the landing surface (default 0), rho (air density, pass the real one), aero,
 *          spinPrior(launch) -> rpm, sigma: track noise per axis in metres (default: estimated from the fit, min 0.3),
 *          fitSpin, spinSd (log-spin prior sd), axisSd (spin-axis prior sd, deg) }
 * Returns { carry, lateral (+ right), x, y, hang, launch, rms }.
 */
// Aero coefficients fitted to real radar-tracked range shots (Inrange data, train split only, air density
// assumed 1.17 kg/m3). Two steps: golf-tests/landing-tools/calibrate-aero.mjs fits drag/lift to the full
// radar flights, then calibrate-e2e.mjs tunes them so this predictor, fed only the first 2-4 checkpoints,
// lands where the radar says. Held physical: drag never falls as the ball slows (cdv = 0) and spin decays
// with a 30 s time constant. Relative to the tour-tuned AERO: more drag, more lift at low spin ratio, and
// lift capped lower (0.26) than lab data for new balls (~0.3), plausibly because these are range balls.
// The density assumption is folded into these numbers, so callers should still pass the real air density
// (rho) and expect a few % error at very different altitudes or with a different ball.
export const RADAR_AERO = { cd0: 0.2413, cd1: 0.135, cdv: 0, cl1: 1.7225, cl2: -1.026, clMax: 0.2628, spinDecay: 30 };

/** Spin prior (rpm) from launch speed and angle: log-linear fit to the radar train days (log-RMSE 0.32). */
export function radarSpinPrior(L) {
  return Math.max(800, Math.min(12000, Math.exp(8.4012 - 0.3282 * (L.ballSpeed / 50) + 0.8871 * (L.vla / 20))));
}

const NOISE_GAIN = 1.6; // tuned on the train days at 0.5 and 1 m noise
export function predictLanding(track, o = {}) {
  const aero = o.aero ?? RADAR_AERO, ground = o.ground ?? 0, dt = 0.005, rho = o.rho ?? 1.225;
  const fitSpin = o.fitSpin ?? true, spinSd = o.spinSd ?? 0.2;
  const z0 = track[0].z - ground;
  const tmax = track[track.length - 1].t + 0.02;
  const g = guess(track);
  // Spin is fitted as a log-offset x[4] from a prior tied to launch speed and angle: the early curvature
  // carries only a little lift information.
  const spinPrior = o.spinPrior ?? radarSpinPrior;
  const unpack = (x) => {
    const L = { ballSpeed: x[0] * 10, vla: x[1], hla: x[2], spinAxis: x[3] };
    L.spin = Math.max(500, Math.min(14000, spinPrior(L) * Math.exp(fitSpin ? x[4] : 0)));
    return L;
  };
  const residual = (L) => {
    const sim = simulate(L, { z0, rho }, { dt, maxT: tmax, noGround: true, aero });
    let e = 0;
    for (const p of track) {
      const q = at(sim.pts, dt, p.t);
      e += (q[0] - p.x) ** 2 + (q[1] - p.y) ** 2 + (q[2] - (p.z - ground)) ** 2;
    }
    return e;
  };
  const fitWith = (sigma, x0) => {
    // Spin-axis (curve) prior tightens as the track gets noisier: noise in a short track looks like curve and
    // throws the side estimate far more than it helps (tuned on the train split at 0, 0.5 and 1 m noise).
    const axisSd = o.axisSd ?? Math.max(3, 60 * Math.min(1, (0.3 / sigma) ** 3));
    const cost = (x) => {
      const L = unpack(x);
      if (L.ballSpeed < 5 || L.ballSpeed > 100) return 1e9;
      return residual(L) / (sigma * sigma) + (L.spinAxis / axisSd) ** 2 + (fitSpin ? (x[4] / spinSd) ** 2 : 0);
    };
    let r = nelderMead(cost, x0, [0.5, 3, 2, 5, 0.3], { maxIter: 500 });
    r = nelderMead(cost, r.x, [0.1, 0.5, 0.5, 2, 0.1], { maxIter: 400 });
    return { x: r.x, launch: unpack(r.x), rms: Math.sqrt(residual(unpack(r.x)) / track.length) };
  };
  let sigma = o.sigma ?? 0.3;
  let fit = fitWith(sigma, [g.ballSpeed / 10, g.vla, g.hla, 0, 0]);
  if (o.sigma == null) {
    // Track noise is not known: estimate it (per axis) from the fit residual. The physics model itself misses a
    // clean radar track by ~0.12 m per checkpoint, and 5 fitted parameters soak up part of the noise.
    // floor: median clean-track fit residual on the train days (0.36 / 0.23 / 0.12 m at 4 / 3 / 2 checkpoints).
    const n = track.length - 1, floor = 0.12 * Math.max(1, n - 1);
    const est = Math.sqrt((Math.max(0, fit.rms ** 2 - floor ** 2) * track.length) / Math.max(1, 3 * n - 5));
    // Over-stating the noise costs little; under-stating it lets noise pose as curve, so lean high.
    if (est * NOISE_GAIN > 0.35) { sigma = est * NOISE_GAIN; fit = fitWith(sigma, fit.x); }
  }
  const sim = simulate(fit.launch, { z0, rho }, { dt: 0.005, maxT: 15, aero });
  return {
    carry: Math.hypot(sim.carryX, sim.carryLateral), x: sim.carryX, y: -sim.carryLateral, lateral: sim.carryLateral,
    hang: sim.hang, launch: fit.launch, rms: fit.rms, sigma,
  };
}
