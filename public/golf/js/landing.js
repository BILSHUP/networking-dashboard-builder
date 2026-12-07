// Landing extrapolation from an early 3-D ball track.
// Given the first part of a flight (what a camera or radar sees, typically the first 1-2 s / ~60 m),
// fit launch conditions with the physics model and fly the ball on to the ground.
// World frame matches physics.js: origin at the ball, x toward the target, y left, z up (metres, seconds).
import { simulate, AERO } from './physics.js';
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
 * o      { ground: z of the landing surface (default 0), aero, spinPrior(launch) -> rpm, sigma (m) }
 * Returns { carry, lateral (+ right), x, y, hang, launch, rms }.
 */
export function predictLanding(track, o = {}) {
  const aero = o.aero ?? AERO, sigma = o.sigma ?? 0.3, ground = o.ground ?? 0, dt = 0.005;
  const z0 = track[0].z - ground;
  const tmax = track[track.length - 1].t + 0.02;
  const g = guess(track);
  // v0 baseline (what fitLaunch does today): spin is not fitted, it follows a prior tied to ball speed.
  const spinPrior = o.spinPrior ?? ((L) => Math.max(800, Math.min(12000, 6500 * Math.pow(L.ballSpeed / 50, -0.9))));
  const unpack = (x) => {
    const L = { ballSpeed: x[0] * 10, vla: x[1], hla: x[2], spinAxis: x[3] };
    L.spin = spinPrior(L);
    return L;
  };
  const cost = (x) => {
    const L = unpack(x);
    if (L.ballSpeed < 5 || L.ballSpeed > 100) return 1e9;
    const sim = simulate(L, { z0 }, { dt, maxT: tmax, noGround: true, aero });
    let e = 0;
    for (const p of track) {
      const q = at(sim.pts, dt, p.t);
      e += ((q[0] - p.x) ** 2 + (q[1] - p.y) ** 2 + (q[2] - (p.z - ground)) ** 2) / (sigma * sigma);
    }
    return e + (L.spinAxis / 30) ** 2;
  };
  let r = nelderMead(cost, [g.ballSpeed / 10, g.vla, g.hla, 0], [0.5, 3, 2, 5], { maxIter: 400 });
  r = nelderMead(cost, r.x, [0.1, 0.5, 0.5, 2], { maxIter: 300 });
  const launch = unpack(r.x);
  const sim = simulate(launch, { z0 }, { dt: 0.005, maxT: 15, aero });
  return {
    carry: Math.hypot(sim.carryX, sim.carryLateral), x: sim.carryX, y: -sim.carryLateral, lateral: sim.carryLateral,
    hang: sim.hang, launch, rms: Math.sqrt((r.f * sigma * sigma) / track.length),
  };
}
