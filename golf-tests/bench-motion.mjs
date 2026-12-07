// Detector on clips where the camera itself moves: heavy hand shake, a pan, a sideways dolly (parallax),
// roll + zoom, a walking bounce. Run: node golf-tests/bench-motion.mjs [filter] [--seeds 3]
// Prints one row per scenario and view, averaged over seeds, plus the detector time.
import { runScenario } from './bench-detect.mjs';

const base = { noise: 3, gainDrift: -0.05, flicker: 0.02 };
export const MOTION = {
  'heavy shake': { ...base, shake: 2.5 },
  pan: { ...base, pan: [2.5, -0.4], shake: 0.5 },
  'fast pan': { ...base, pan: [6, -1], shake: 0.5 },
  dolly: { ...base, dolly: 1.2, pan: [0, -0.3] },
  'roll+zoom': { ...base, roll: 0.0015, zoom: 1.003, shake: 1 },
  walking: { ...base, dolly: 0.8, bob: 2.5, shake: 1.2, pan: [0.8, 0] },
  'gimbal move': { ...base, dolly: 1.5, pan: [0.6, -0.5], zoom: 1.001 },
  'shake+blur': { ...base, shake: 2, shutter: 1, ballR: 2.2 },
};

export function runMotion(name, view, seeds = [5]) {
  const rows = seeds.map((seed) => { const t = Date.now(); const r = runScenario(name, MOTION[name], view, seed); r.ms = Date.now() - t; return r; });
  const avg = (k) => rows.reduce((s, r) => s + (Number.isFinite(r[k]) ? r[k] : NaN), 0) / rows.length;
  const absAvg = (k) => rows.reduce((s, r) => s + Math.abs(r[k]), 0) / rows.length;
  return { name, view, rows, impact: rows.filter((r) => r.impactOk).length, n: avg('n'), on: rows.reduce((s, r) => s + (r.n ? r.onBall / r.n : 0), 0) / rows.length, dVla: absAvg('dVla'), dHla: absAvg('dHla'), ms: avg('ms') };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const a = process.argv.slice(2), si = a.indexOf('--seeds'), ns = si >= 0 ? Number(a[si + 1]) : 1;
  const only = a.find((x, i) => !x.startsWith('--') && a[i - 1] !== '--seeds');
  const seeds = Array.from({ length: ns }, (_, i) => 5 + i * 11);
  console.log(`scenario       view    impact  pts   onBall  |dVLA|  |dHLA|   ms   (${ns} seed${ns > 1 ? 's' : ''})`);
  let score = 0, cells = 0;
  for (const view of ['dtl', 'faceon']) for (const name of Object.keys(MOTION)) {
    if (only && !name.includes(only)) continue;
    const r = runMotion(name, view, seeds);
    const good = r.rows.filter((q) => q.impactOk && q.n >= 5 && q.onBall >= 0.8 * q.n && Math.abs(q.dVla) < 2.5 && (view !== 'dtl' || Math.abs(q.dHla) < 1)).length;
    score += good; cells += r.rows.length;
    console.log(`${name.padEnd(14)} ${view.padEnd(7)} ${r.impact}/${seeds.length}    ${r.n.toFixed(1).padStart(5)}  ${(r.on * 100).toFixed(0).padStart(5)}%  ${r.dVla.toFixed(2).padStart(6)}  ${r.dHla.toFixed(2).padStart(6)}  ${r.ms.toFixed(0).padStart(5)}  ${good}/${r.rows.length} good`);
  }
  console.log(`PASS ${score}/${cells}`);
}
