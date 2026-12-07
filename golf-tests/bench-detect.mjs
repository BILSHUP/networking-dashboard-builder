// Detector stress bench on realistic synthetic footage. Run: node golf-tests/bench-detect.mjs
// Prints one row per scenario: impact found, points tracked, how many are on the ball, launch-angle errors.
//
//   node golf-tests/bench-detect.mjs [filter]            the original table (one seed)
//   node golf-tests/bench-detect.mjs --hard [filter]      harder conditions, several seeds, scored 0-100,
//        [--seeds 3] [--jobs 4] [--json out.json]        run in parallel worker threads
//        [--seed-base 11]                                 other seeds = a held-out check against over-tuning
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

// Harder conditions: sun glare over the flight path, a backlit (dark) ball, drifting clouds, wind in the
// trees, birds, dropped frames, 24/30 fps with long and short shutters, JPEG and H.264 compression, low
// light, and everything at once. Glare positions are fractions of the frame, chosen on the ball's path.
export const HARD = {
  // dtl: the ball flies through a small sun and out the other side; face-on: it blooms over the path from above.
  // Frames where the glare saturates the ball's spot are not counted as visible.
  'sky glare': { glare: { x: 500, y: 150, r: 35, level: 85 }, noise: 2, faceon: { glare: { x: 800, y: 110, r: 110, level: 90 } } },
  'glare+faint': { glare: { x: 500, y: 150, r: 110, level: 60 }, ballR: 2, skyLevel: 215, ballLevel: 240, noise: 2, faceon: { glare: { x: 600, y: 200, r: 160, level: 60 } } },
  'dark ball': { skyLevel: 235, ballLevel: 165, noise: 2 },
  clouds: { clouds: 40, cloudDrift: 1.5, noise: 2 },
  'windy trees': { wind: 2.5, noise: 2 },
  birds: { birds: 6, noise: 2 },
  'dropped frames': { dropRate: 0.2, noise: 2 },
  '24 fps': { fps: 24, shutter: 0.5, noise: 2, post: 15 },
  '30 fps blur': { fps: 30, shutter: 1, noise: 2, post: 18 },
  '30 fps sharp': { fps: 30, shutter: 0.15, noise: 2, post: 18 },
  'long blur': { shutter: 1, ballR: 2, noise: 3 },
  // compression is applied at the 960-px processing size, so it is harsher than a 1080p/4K phone file
  // that was compressed first and downscaled after: these levels are on the tough side of real
  'jpeg q40': { jpegQ: 40, noise: 2 },
  'h264 crf28': { h264Crf: 28, noise: 2 },
  'low light': { skyLevel: 110, ballLevel: 160, noise: 6, gainDrift: 0.1 },
  'phone mess': { noise: 3, shake: 0.6, clouds: 25, cloudDrift: 1, wind: 1.5, birds: 3, dropRate: 0.1, h264Crf: 24, shutter: 0.7 },
  brutal: { fps: 30, shutter: 1, noise: 4, shake: 0.7, glare: { x: 510, y: 90, r: 70, level: 60 }, ballR: 2, skyLevel: 210, ballLevel: 240, clouds: 25, cloudDrift: 1, birds: 3, dropRate: 0.1, h264Crf: 26, post: 18 },
};

export function runScenario(name, o, view = 'dtl', seed = 5) {
  if (o[view]) o = { ...o, ...o[view] }; // per-view overrides
  const ball = view === 'dtl' ? [470, 430] : [200, 470];
  const cam = view === 'dtl'
    ? makeCamera({ view, hand: 'R', f, W, H, dist: 3, height: 1, ball, target: [485, 210] })
    : makeCamera({ view, hand: 'R', f, W, H, dist: 5, height: 0.9, ball });
  const truth = { ballSpeed: 50, vla: 19, hla: view === 'dtl' ? 3 : 0, spin: 5500, spinAxis: 0 };
  const fps = o.fps ?? (view === 'dtl' ? 60 : 120);
  const clip = renderReal(cam, truth, { ball, fps, seed, ballR: view === 'dtl' ? 3 : 2.2, ...o, fps });
  const t0 = Date.now();
  const d = detectShot(clip.frames, W, H, ball, { view, hand: 'R', ballR: o.ballR ?? 3 });
  // frames after the impact where the ball is somewhere in the picture (what a perfect tracker could report)
  const iImp = clip.frames.findIndex((fr) => fr.t >= clip.impact / fps - 1e-9);
  let truthN = 0;
  for (let k = iImp; k < Math.min(clip.frames.length, iImp + 90); k++) { const q = clip.truthPts[k]; if (q && !clip.hidden[k] && q[0] >= 0 && q[1] >= 0 && q[0] < W && q[1] < H) truthN++; }
  const row = { name, view, seed, impactOk: false, n: 0, onBall: 0, truthN, dVla: NaN, dHla: NaN, ms: Date.now() - t0 };
  if (d.error) return row;
  // impact frame index in the deduped/raw stream: compare times rather than indices
  const tImp = clip.frames[d.impact].t, tTrue = clip.frames[iImp]?.t ?? clip.impact / fps;
  row.impactOk = Math.abs(tImp - tTrue) < 1.01 / fps;
  row.n = d.obs.length;
  row.onBall = d.obs.filter((p) => { const q = clip.truthPts[p.frame]; return q && Math.hypot(q[0] - p.u, q[1] - p.v) < 4; }).length;
  if (d.obs.length >= 3) {
    const r = fitLaunch(d.obs, cam, typicalLaunch(club7, 0.74), { view, frameGap: d.frameGap });
    row.dVla = r.launch.vla - truth.vla; row.dHla = view === 'dtl' ? r.launch.hla - truth.hla : 0;
  }
  return row;
}

/**
 * One number per run, 0-100: found the impact (15), share of the visible flight tracked (30), share of
 * reported points that really are the ball (25), launch angle within 4 deg (20) and direction within 2 deg (10;
 * face-on cannot see direction, so it gets the angle's share).
 */
export function scoreRow(r) {
  const recall = r.truthN ? Math.min(1, r.onBall / r.truthN) : 0, prec = r.n ? r.onBall / r.n : 0;
  const a = Number.isFinite(r.dVla) ? Math.max(0, 1 - Math.abs(r.dVla) / 4) : 0;
  const h = r.view === 'dtl' ? (Number.isFinite(r.dHla) ? Math.max(0, 1 - Math.abs(r.dHla) / 2) : 0) : a;
  return 100 * (0.15 * (r.impactOk ? 1 : 0) + 0.3 * recall + 0.25 * prec + 0.2 * a + 0.1 * h);
}

async function runHard(filter, seeds, jobs, jsonOut, seedBase = 11) {
  const { Worker } = await import('node:worker_threads');
  const tasks = [];
  for (const view of ['dtl', 'faceon']) for (const name of Object.keys(HARD)) if (!filter || name.includes(filter)) for (let s = 0; s < seeds; s++) tasks.push({ name, view, seed: seedBase + s * 7 });
  const rows = [];
  await new Promise((done, fail) => {
    let next = 0, live = 0;
    const spawnOne = () => {
      if (next >= tasks.length) { if (!live) done(); return; }
      const t = tasks[next++]; live++;
      const w = new Worker(new URL(import.meta.url), { workerData: t });
      w.once('message', (r) => rows.push(r));
      w.once('error', fail);
      w.once('exit', () => { live--; spawnOne(); });
    };
    for (let j = 0; j < Math.min(jobs, tasks.length); j++) spawnOne();
  });
  const by = new Map();
  for (const r of rows) { r.score = scoreRow(r); const k = r.name + '|' + r.view; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  console.log('scenario         view    score  impact  pts  onBall/vis  |dVLA|  |dHLA|');
  const out = [];
  let tot = 0;
  for (const view of ['dtl', 'faceon']) for (const name of Object.keys(HARD)) {
    const rs = by.get(name + '|' + view); if (!rs) continue;
    const m = (f) => rs.reduce((s, r) => s + f(r), 0) / rs.length;
    const fin = (v) => (Number.isFinite(v) ? Math.abs(v) : 99);
    const e = { name, view, score: m((r) => r.score), impact: m((r) => (r.impactOk ? 1 : 0)), n: m((r) => r.n), onBall: m((r) => r.onBall), truthN: m((r) => r.truthN), dVla: m((r) => fin(r.dVla)), dHla: m((r) => fin(r.dHla)), runs: rs };
    out.push(e); tot += e.score;
    console.log(`${name.padEnd(16)} ${view.padEnd(7)} ${e.score.toFixed(1).padStart(5)}  ${(e.impact * 100).toFixed(0).padStart(4)}%  ${e.n.toFixed(1).padStart(4)}  ${e.onBall.toFixed(1).padStart(5)}/${e.truthN.toFixed(0).padEnd(4)}  ${e.dVla.toFixed(1).padStart(5)}  ${e.dHla.toFixed(1).padStart(5)}`);
  }
  const mean = tot / out.length;
  console.log(`MEAN SCORE ${mean.toFixed(2)} over ${out.length} scenario/view pairs x ${seeds} seeds`);
  if (jsonOut) (await import('node:fs')).writeFileSync(jsonOut, JSON.stringify({ mean, seeds, scenarios: out }, null, 1));
  return mean;
}

const { isMainThread, workerData, parentPort } = await import('node:worker_threads');
if (!isMainThread && workerData?.name) {
  const { name, view, seed } = workerData;
  parentPort.postMessage(runScenario(name, HARD[name], view, seed));
} else if (import.meta.url === `file://${process.argv[1]}` && process.argv.includes('--hard')) {
  const a = process.argv.slice(2), opt = (k, d) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; };
  const filter = a.find((x, i) => !x.startsWith('--') && !(i > 0 && a[i - 1].startsWith('--') && a[i - 1] !== '--hard'));
  const t0 = Date.now();
  await runHard(filter, Number(opt('--seeds', 3)), Number(opt('--jobs', 4)), opt('--json'), Number(opt('--seed-base', 11)));
  console.log(`(${((Date.now() - t0) / 1000).toFixed(1)} s)`);
} else if (import.meta.url === `file://${process.argv[1]}`) {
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
