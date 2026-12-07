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
 *          spinPrior(launch) -> rpm, sigma: expected track noise in metres (default 0.3, radar-like),
 *          fitSpin, spinSd (log-spin prior sd), axisSd (spin-axis prior sd, deg) }
 * Returns { carry, lateral (+ right), x, y, hang, launch, rms }.
 */
// Aero coefficients fitted to real radar-tracked range shots (Inrange data, train split only, air density
// assumed 1.17 kg/m3). Two steps: golf-tests/landing-tools/calibrate-aero.mjs fits drag/lift to the full
// radar flights, then calibrate-e2e.mjs tunes them so this predictor, fed only the first 2-4 checkpoints,
// lands where the radar says. Held physical: drag never falls as the ball slows (cdv = 0) and spin decays
// with a 30 s time constant. Relative to the tour-tuned AERO: more drag, more lift at low spin ratio.
// The density assumption is folded into these numbers, so callers should still pass the real air density
// (rho) and expect a few % error at very different altitudes or with a different ball.
export const RADAR_AERO = { cd0: 0.2285, cd1: 0.1638, cdv: 0, cl1: 1.655, cl2: -1.0067, clMax: 0.2529, spinDecay: 30 };

/** Spin prior (rpm) from launch speed and angle: log-linear fit to the same radar shots (log-RMSE 0.32). */
export function radarSpinPrior(L) {
  return Math.max(800, Math.min(12000, Math.exp(9.0398 - 0.7381 * (L.ballSpeed / 50) + 0.5764 * (L.vla / 20))));
}

export function predictLanding(track, o = {}) {
  const aero = o.aero ?? RADAR_AERO, sigma = o.sigma ?? 0.3, ground = o.ground ?? 0, dt = 0.005, rho = o.rho ?? 1.225;
  const fitSpin = o.fitSpin ?? true, spinSd = o.spinSd ?? 0.2;
  // Spin-axis (curve) prior tightens as the track gets noisier: noise in a short track looks like curve and
  // throws the side estimate far more than it helps (tuned on the train split at 0, 0.5 and 1 m noise).
  const axisSd = o.axisSd ?? Math.max(3, 60 * Math.min(1, (0.3 / sigma) ** 3));
  const z0 = track[0].z - ground;
  const tmax = track[track.length - 1].t + 0.02;
  const g = guess(track);
  // Spin is fitted as a log-offset from a prior tied to launch speed and angle (it is only weakly visible early on).
  const spinPrior = o.spinPrior ?? radarSpinPrior;
  // x[4] = log-spin offset from the prior (fitted only when fitSpin; the early curvature carries some lift information)
  const unpack = (x) => {
    const L = { ballSpeed: x[0] * 10, vla: x[1], hla: x[2], spinAxis: x[3] };
    L.spin = Math.max(500, Math.min(14000, spinPrior(L) * Math.exp(fitSpin ? x[4] : 0)));
    return L;
  };
  const cost = (x) => {
    const L = unpack(x);
    if (L.ballSpeed < 5 || L.ballSpeed > 100) return 1e9;
    const sim = simulate(L, { z0, rho }, { dt, maxT: tmax, noGround: true, aero });
    let e = 0;
    for (const p of track) {
      const q = at(sim.pts, dt, p.t);
      e += ((q[0] - p.x) ** 2 + (q[1] - p.y) ** 2 + (q[2] - (p.z - ground)) ** 2) / (sigma * sigma);
    }
    return e + (L.spinAxis / axisSd) ** 2 + (fitSpin ? (x[4] / spinSd) ** 2 : 0);
  };
  let r = nelderMead(cost, [g.ballSpeed / 10, g.vla, g.hla, 0, 0], [0.5, 3, 2, 5, 0.3], { maxIter: 500 });
  r = nelderMead(cost, r.x, [0.1, 0.5, 0.5, 2, 0.1], { maxIter: 400 });
  const launch = unpack(r.x);
  const sim = simulate(launch, { z0, rho }, { dt: 0.005, maxT: 15, aero });
  return {
    carry: Math.hypot(sim.carryX, sim.carryLateral), x: sim.carryX, y: -sim.carryLateral, lateral: sim.carryLateral,
    hang: sim.hang, launch, rms: Math.sqrt((r.f * sigma * sigma) / track.length),
  };
}
