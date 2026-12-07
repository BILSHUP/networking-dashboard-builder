// Landing extrapolation: self-consistency on simulated flights (no radar data needed).
// The real-data score lives in landing-score.mjs (downloads the radar CSV).
import test from 'node:test';
import assert from 'node:assert/strict';
import { simulate } from '../public/golf/js/physics.js';
import { predictLanding, RADAR_AERO } from '../public/golf/js/landing.js';

const shots = [
  { name: 'driver', L: { ballSpeed: 68, vla: 12, hla: 1, spin: 2800, spinAxis: 6 } },
  { name: '7-iron', L: { ballSpeed: 50, vla: 18, hla: -2, spin: 6500, spinAxis: -4 } },
  { name: 'wedge', L: { ballSpeed: 36, vla: 28, hla: 0, spin: 9000, spinAxis: 0 } },
];

const trackOf = (sim, times) => times.map((t) => {
  const i = Math.min(sim.pts.length - 1, Math.round(t / 0.005)), p = sim.pts[i];
  return { t, x: p.x, y: p.y, z: p.z };
});

for (const s of shots) {
  test(`landing from the first ~1.4 s of a simulated ${s.name}`, () => {
    const rho = 1.2, sim = simulate(s.L, { rho }, { dt: 0.005, aero: RADAR_AERO });
    const p = predictLanding(trackOf(sim, [0, 0.35, 0.7, 1.05, 1.4]), { rho });
    // Spin is only weakly visible early on, so allow a few metres, but no gross miss.
    assert.ok(Math.abs(p.carry - sim.carry) < 0.06 * sim.carry, `carry ${p.carry.toFixed(1)} vs ${sim.carry.toFixed(1)}`);
    assert.ok(Math.abs(p.lateral - sim.carryLateral) < 4, `side ${p.lateral.toFixed(1)} vs ${sim.carryLateral.toFixed(1)}`);
  });
}

test('noise level is estimated from the fit when not given', () => {
  const sim = simulate(shots[1].L, { rho: 1.2 }, { dt: 0.005, aero: RADAR_AERO });
  const track = trackOf(sim, [0, 0.3, 0.6, 0.9, 1.2]);
  const jit = [0.9, -1.1, 0.8, -0.7, 1.2, -0.9, 0.6, 1.0, -1.2, 0.7, -0.8, 1.1];
  track.slice(1).forEach((p, i) => { p.x += jit[3 * i]; p.y += jit[3 * i + 1]; p.z += jit[3 * i + 2]; });
  const p = predictLanding(track, { rho: 1.2 });
  assert.ok(p.sigma > 0.5, `estimated sigma ${p.sigma}`);
});
