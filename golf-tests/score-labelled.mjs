// Re-score the tracker against shots golfers marked in the app (Setup → Calibration → Export).
//
//   node golf-tests/score-labelled.mjs path/to/caddie-cam-labelled-all-2026-12-07.json [more.json ...]
//
// For every exported camera shot it rebuilds the camera from the saved setup and taps, re-fits the launch
// with the CURRENT fit/physics code from the saved tracked points, and compares the result with the real
// landing. It also reports what the app said at the time, so a code change can be judged on real shots:
// if "refit" errors go down after a change, the change helped.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { makeCamera, fitLaunch } from '../public/golf/js/fit.js';
import { simulate, DEG } from '../public/golf/js/physics.js';

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const median = (a) => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y), n = b.length; return n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2; };
const angle = (lat, along) => Math.atan2(lat, Math.max(1, along)) / DEG;

/** Re-fit one exported shot; null when it has no tracked points to replay. */
export function replay(shot) {
  const c = shot.calib;
  if (!c || !c.ball || !c.obs?.length || !c.prior || !c.f) return null;
  const cam = makeCamera({ view: c.view, hand: c.hand, f: c.f, W: c.W, H: c.H, dist: c.cam.dist, height: c.cam.height, ball: c.ball, target: c.target });
  const obs = c.obs.map(([frame, t, u, v, m]) => ({ frame, t, u, v, manual: !!m }));
  const fit = fitLaunch(obs, cam, c.prior, { view: c.view, frameGap: c.frameGap ?? 1 / 60, z0: c.z0 || 0 });
  // what the camera could not see came from the golfer's shape tag at the time: keep it
  const L = { ...fit.launch };
  if (!fit.measured.axis && shot.launch?.spinAxis != null) L.spinAxis = shot.launch.spinAxis;
  if (!fit.measured.hla && shot.launch?.hla != null) L.hla = shot.launch.hla;
  const env = shot.env ? { rho: shot.env.rho, windSpeed: shot.env.windSpeed, windFrom: shot.env.windFrom } : {};
  const sim = simulate(L, env);
  return { launch: L, fit, carry: sim.carry, total: sim.total, lateral: sim.totalLateral };
}

/** Errors (metres / degrees) of a set of exported shots, for the app's saved numbers and for a re-fit. */
export function scoreLabelled(exports) {
  const shots = exports.flatMap((e) => (Array.isArray(e.shots) ? e.shots : []));
  const err = { saved: { dist: [], carry: [], dir: [] }, app: { dist: [], carry: [], dir: [] }, refit: { dist: [], carry: [], dir: [] }, distPct: { saved: [], app: [], refit: [] } };
  const rows = [];
  for (const s of shots) {
    const a = s.actual;
    if (!a || s.source !== 'camera') continue;
    const r = replay(s), saved = s.raw;
    const row = { id: s.id, club: s.club?.name, actualTotal: a.total, actualCarry: a.carry, savedTotal: saved?.total, refitTotal: r?.total };
    const add = (k, est) => {
      if (!est) return;
      if (a.distKnown !== false && a.totalFrom !== 'carry') { err[k].dist.push(Math.abs(est.total - a.total)); err.distPct[k].push(Math.abs(est.total - a.total) / a.total); }
      if (a.carry > 0 && est.carry > 0) err[k].carry.push(Math.abs(est.carry - a.carry));
      if (a.dirKnown !== false) err[k].dir.push(Math.abs(angle(est.lateral, est.total) - angle(a.lateral, a.total)));
    };
    add('saved', saved); add('app', s.predicted); add('refit', r);
    rows.push(row);
  }
  const sum = (o) => ({ n: o.dist.length, distMAE: mean(o.dist), distMedian: median(o.dist), carryMAE: mean(o.carry), nCarry: o.carry.length, dirMAE: mean(o.dir), nDir: o.dir.length });
  return { shots: rows.length, saved: { ...sum(err.saved), distPct: mean(err.distPct.saved) }, app: { ...sum(err.app), distPct: mean(err.distPct.app) }, refit: { ...sum(err.refit), distPct: mean(err.distPct.refit) }, rows };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = process.argv.slice(2);
  if (!files.length) { console.error('usage: node golf-tests/score-labelled.mjs export.json [...]'); process.exit(1); }
  const res = scoreLabelled(files.map((f) => JSON.parse(readFileSync(f, 'utf8'))));
  const f = (x, d = 1) => (x == null ? '–' : x.toFixed(d));
  console.log(`${res.shots} marked camera shots`);
  console.log('                total err (m)   total err %   carry err (m)   direction err (deg)');
  const name = { saved: 'tracker then  ', app: 'app then (adj)', refit: 'refit now     ' };
  for (const k of ['saved', 'app', 'refit']) {
    const r = res[k];
    console.log(`${name[k]}  ${f(r.distMAE).padStart(8)} (n=${r.n})  ${f(r.distPct * 100).padStart(8)}%   ${f(r.carryMAE).padStart(8)} (n=${r.nCarry})   ${f(r.dirMAE, 2).padStart(8)} (n=${r.nDir})`);
  }
}
