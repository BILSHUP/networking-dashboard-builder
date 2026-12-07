// Detector stress bench on realistic synthetic footage. Run: node golf-tests/bench-detect.mjs
// Prints one row per scenario: impact found, points tracked, how many are on the ball, launch-angle errors.
import { makeCamera, fitLaunch, focalPx } from '../public/golf/js/fit.js';
import { typicalLaunch } from '../public/golf/js/physics.js';
import { detectShot } from '../public/golf/js/detect.js';
import { renderReal } from './synth.mjs';

const W = 960, H = 540, f = focalPx(26, W);
const club7 = { type: 'iron', loft: 32 };

export const SCENARIOS = {
  clean: {},
  noisy: { noise: 5 },
  exposure: { gainDrift: -0.12, flicker: 0.04, noise: 2 },
  shake: { shake: 0.9, noise: 2 },
  'full blur': { shutter: 1, noise: 2 },
  'small+faint': { ballR: 1.6, skyLevel: 215, ballLevel: 240, noise: 2 },
  '30 fps': { fps: 30, shutter: 1, noise: 2, post: 18 },
  'dup frames': { dupEvery: 3, noise: 2 },
  '240 fps slo-mo': { fps: 240, shutter: 0.3, noise: 3, pre: 16, post: 90 },
  everything: { noise: 4, gainDrift: -0.1, flicker: 0.03, shake: 0.7, shutter: 0.5, ballR: 2, skyLevel: 210, ballLevel: 240, dupEvery: 4 },
  'worst case': { noise: 4, gainDrift: -0.1, flicker: 0.03, shake: 0.7, shutter: 1, ballR: 2, skyLevel: 210, ballLevel: 240, dupEvery: 4 },
};

export function runScenario(name, o, view = 'dtl', seed = 5) {
  const ball = view === 'dtl' ? [470, 430] : [200, 470];
  const cam = view === 'dtl'
    ? makeCamera({ view, hand: 'R', f, W, H, dist: 3, height: 1, ball, target: [485, 210] })
    : makeCamera({ view, hand: 'R', f, W, H, dist: 5, height: 0.9, ball });
  const truth = { ballSpeed: 50, vla: 19, hla: view === 'dtl' ? 3 : 0, spin: 5500, spinAxis: 0 };
  const fps = o.fps ?? (view === 'dtl' ? 60 : 120);
  const clip = renderReal(cam, truth, { ball, fps, seed, ballR: view === 'dtl' ? 3 : 2.2, ...o, fps });
  const t0 = Date.now();
  const d = detectShot(clip.frames, W, H, ball, { view, hand: 'R', ballR: o.ballR ?? 3 });
  const row = { name, view, impactOk: false, n: 0, onBall: 0, dVla: NaN, dHla: NaN, ms: Date.now() - t0 };
  if (d.error) return row;
  // impact frame index in the deduped/raw stream: compare times rather than indices
  const tImp = clip.frames[d.impact].t, tTrue = (clip.impact) / fps;
  row.impactOk = Math.abs(tImp - tTrue) < 1.01 / fps;
  row.n = d.obs.length;
  row.onBall = d.obs.filter((p) => { const q = clip.truthPts[p.frame]; return q && Math.hypot(q[0] - p.u, q[1] - p.v) < 4; }).length;
  if (d.obs.length >= 3) {
    const r = fitLaunch(d.obs, cam, typicalLaunch(club7, 0.74), { view, frameGap: d.frameGap });
    row.dVla = r.launch.vla - truth.vla; row.dHla = view === 'dtl' ? r.launch.hla - truth.hla : 0;
  }
  return row;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const t0 = Date.now();
  console.log('scenario         view    impact  pts  onBall  dVLA   dHLA');
  const only = process.argv[2];
  for (const view of ['dtl', 'faceon']) for (const [name, o] of Object.entries(SCENARIOS)) {
    if (only && !name.includes(only)) continue;
    const r = runScenario(name, o, view);
    console.log(`${name.padEnd(16)} ${view.padEnd(7)} ${r.impactOk ? 'ok  ' : 'MISS'}    ${String(r.n).padStart(3)}  ${String(r.onBall).padStart(5)}  ${r.dVla.toFixed(1).padStart(5)}  ${r.dHla.toFixed(1).padStart(5)}`);
  }
  console.log(`(${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}
