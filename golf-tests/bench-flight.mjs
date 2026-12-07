// Flight-model and flight-fitter benchmark on real radar-tracked shots (see radar.mjs for the data).
//   node golf-tests/bench-flight.mjs [--split test|train|all] [--only physics|camera] [--truth frozen|model|cubic]
//     [--limit N] [--json out.json] [--fit '<json fitLaunch options>'] [--cam-err 0.06] [--outliers 0.05] [--px-noise 1.5]
//     [--club-spread 0.08] [--mishits 0.15] [--scenarios 0,1,..]
// physics: launch speed/angle/spin straight from the radar -> simulated carry, apex, hang time vs the radar.
// camera:  the real radar flight is filmed by a simulated phone (pixel noise, a few detector outliers, a camera
//          set up slightly differently from what the golfer typed in) and the ball is lost after a while; the
//          app's fitter then predicts the landing from those early points. Compared with "prior only" (what the
//          app shows with no track) and "oracle" (simulating the true radar launch: the model's floor).
import fs from 'node:fs';
import { simulate, typicalLaunch } from '../public/golf/js/physics.js';
import { makeCamera, fitLaunch, focalPx } from '../public/golf/js/fit.js';
import { loadRadar, radarPath, radarAvailable, RADAR_CSV, TRUTH } from './radar.mjs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
if (!radarAvailable()) { console.error(`Radar data missing: ${RADAR_CSV}\nSee golf-tests/radar.mjs for the one-line download.`); process.exit(2); }
const split = arg('split', 'test'), only = arg('only', ''), limit = +arg('limit', 0);
const FIT_OPT = JSON.parse(arg('fit', '{}')); // extra fitLaunch options, e.g. --fit '{"huber":3}'
const SPREAD = +arg('club-spread', 0.08), MISHITS = +arg('mishits', 0.15); // golfer's shot-to-shot carry spread with one club
TRUTH.mode = arg('truth', 'frozen'); // how the unseen first 0.35 s is filled in, see radar.mjs
const CAM_ERR = +arg('cam-err', 0.06), OUTLIERS = +arg('outliers', 0.05), PX = +arg('px-noise', 1.5), SCN = arg('scenarios', '');
let shots = loadRadar(split);
if (limit) shots = shots.slice(0, limit);

const DEG = Math.PI / 180;
/** Simulate and return where the ball comes down through height zLand (the radar's landing height). */
export function landAt(L, zLand, z0 = 0) {
  const sim = simulate(L, { z0 }, { dt: 0.005, maxT: 12, noGround: true }), p = sim.pts;
  let ap = 0;
  for (let i = 1; i < p.length; i++) {
    if (p[i].z > p[ap].z) ap = i;
    if (i > ap && p[i].z <= zLand && p[i - 1].z > zLand) {
      const f = (p[i - 1].z - zLand) / (p[i - 1].z - p[i].z);
      return { x: p[i - 1].x + f * (p[i].x - p[i - 1].x), y: p[i - 1].y + f * (p[i].y - p[i - 1].y), t: p[i - 1].t + f * (p[i].t - p[i - 1].t), apex: p[ap].z };
    }
  }
  const e = p[p.length - 1]; return { x: e.x, y: e.y, t: e.t, apex: p[ap].z };
}
const stats = (a) => {
  const s = a.slice().sort((x, y) => x - y), n = s.length;
  return { mean: +(s.reduce((q, v) => q + v, 0) / n).toFixed(2), p50: +s[n >> 1].toFixed(2), p90: +s[Math.floor(n * 0.9)].toFixed(2) };
};
const out = { split, n: shots.length };

// ---- physics -----------------------------------------------------------------
if (only !== 'camera') {
  const carry = [], apex = [], hang = [];
  for (const s of shots) {
    const r = landAt({ ballSpeed: s.v0, vla: s.vla, hla: 0, spin: s.spin, spinAxis: 0 }, s.land.z);
    carry.push(Math.abs(Math.hypot(r.x, r.y) - Math.hypot(s.land.x, s.land.y)));
    apex.push(Math.abs(r.apex - s.apex.z)); hang.push(Math.abs(r.t - s.land.t));
  }
  out.physics = { carryErr_m: stats(carry), apexErr_m: stats(apex), hangErr_s: stats(hang) };
  console.log(`physics (${shots.length} ${split} shots, true launch -> landing)`);
  console.log(`  carry error m   mean ${out.physics.carryErr_m.mean}  p50 ${out.physics.carryErr_m.p50}  p90 ${out.physics.carryErr_m.p90}`);
  console.log(`  apex error m    mean ${out.physics.apexErr_m.mean}  p50 ${out.physics.apexErr_m.p50}  p90 ${out.physics.apexErr_m.p90}`);
  console.log(`  hang error s    mean ${out.physics.hangErr_s.mean}  p50 ${out.physics.hangErr_s.p50}  p90 ${out.physics.hangErr_s.p90}`);
}

// ---- camera ------------------------------------------------------------------
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 16807) % 2147483647) / 2147483647); }
const gauss = (r) => { let u = 0; for (let i = 0; i < 6; i++) u += r(); return (u - 3) * 1.41; };

export const SCENARIOS = [
  { name: 'dtl 60fps, lost after 0.25 s', view: 'dtl', fps: 60, lost: 0.25 },
  { name: 'dtl 60fps, lost after 0.5 s', view: 'dtl', fps: 60, lost: 0.5 },
  { name: 'dtl 60fps, until it leaves frame', view: 'dtl', fps: 60, lost: 1.5 },
  { name: 'dtl 30fps, lost after 0.5 s', view: 'dtl', fps: 30, lost: 0.5 },
  { name: 'face-on 240fps (leaves frame)', view: 'faceon', fps: 240, lost: 0.5 },
];

/** Film one radar shot. Returns { obs, camFit (what the app believes), truth } or null if too few points. */
export function film(s, sc, seed) {
  const r = rng(seed), W = 1280, H = 720, f = focalPx(26, W);
  const hla = gauss(r) * 3; // start direction relative to the aim line
  const path = radarPath(s), c = Math.cos(-hla * DEG), sn = Math.sin(-hla * DEG);
  const rot = (p) => ({ x: c * p.x - sn * p.y, y: sn * p.x + c * p.y, z: p.z });
  const setup = sc.view === 'dtl'
    ? { view: 'dtl', hand: 'R', f, W, H, dist: 3, height: 1.2, ball: [640 + gauss(r) * 40, 560 + gauss(r) * 20], target: [650 + gauss(r) * 20, 300] }
    : { view: 'faceon', hand: 'R', f, W, H, dist: 4.5, height: 1.0, ball: [280, 600] };
  const camTrue = makeCamera(setup);
  // the golfer's typed-in distance/height are off by up to ~10 %
  const typed = { ...setup, dist: setup.dist * (1 + gauss(r) * CAM_ERR), height: setup.height * (1 + gauss(r) * CAM_ERR) };
  const camFit = makeCamera(typed);
  const gap = 1 / sc.fps, t0 = r() * gap, obs = [];
  for (let k = 1; k * gap - t0 <= sc.lost; k++) {
    const tau = k * gap - t0, p = rot(path(tau));
    const q = camTrue.project([p.x, p.y, p.z + 0.0213]);
    if (!q || q[0] < 0 || q[0] >= W || q[1] < 0 || q[1] >= H) { if (obs.length) break; continue; }
    let u = q[0] + gauss(r) * PX, v = q[1] + gauss(r) * PX;
    if (r() < OUTLIERS) { u += (r() - 0.5) * 80; v += (r() - 0.5) * 80; } // detector grabbed the wrong blob
    obs.push({ t: k * gap, u, v });
  }
  if (obs.length < 2) return null;
  const land = rot(s.land);
  return { obs, camFit, typed, gap, hla, truth: { carry: Math.hypot(land.x, land.y), x: land.x, y: land.y, z: s.land.z } };
}

// The app's prior (core.js priorFor): typicalLaunch(club, skill factor), nothing else known about the shot.
// Each benchmark golfer gets a skill level that can reach the shot, and "hit" the club whose typical carry is
// nearest to the real carry give or take a normal 8 % shot-to-shot spread, so the prior is a club average that
// can be a club off, like in the app.
const BAG = [['driver', 10.5], ['wood', 15], ['wood', 18], ['hybrid', 22], ['iron', 25], ['iron', 28], ['iron', 32], ['iron', 36], ['iron', 41], ['wedge', 45], ['wedge', 50], ['wedge', 56]].map(([type, loft]) => ({ type, loft }));
const SKILLS = [0.68, 0.82, 0.9, 1.0];
const typCarry = new Map();
const carryOf = (club, f) => {
  const key = club.loft + ':' + f;
  if (!typCarry.has(key)) typCarry.set(key, simulate(typicalLaunch(club, f)).carry);
  return typCarry.get(key);
};
export function priorFor(s, seed) {
  const r = rng(seed * 7 + 3), carry = Math.hypot(s.land.x, s.land.y);
  const able = SKILLS.filter((f) => carryOf(BAG[0], f) >= carry * 0.9);
  const f = (able.length ? able : [1.0])[Math.floor(r() * (able.length || 1))];
  // mishits: the golfer took a club meant to go ~35 % further and caught it thin, so the prior is far too fast
  const want = carry * (1 + gauss(r) * SPREAD) * (r() < MISHITS ? 1.35 : 1);
  let best = BAG[0];
  for (const c of BAG) if (Math.abs(carryOf(c, f) - want) < Math.abs(carryOf(best, f) - want)) best = c;
  return typicalLaunch(best, f);
}

if (only !== 'physics') {
  out.camera = [];
  console.log(`\ncamera (${shots.length} ${split} radar flights filmed by a simulated phone; errors in metres)`);
  console.log('  scenario                         pts   carry mean/p50/p90     offline mean/p90   landing mean/p90 | prior-only carry | oracle carry | launch errors');
  for (const sc of SCENARIOS.filter((x, i) => !SCN || SCN.split(',').includes(String(i)))) {
    const ce = [], oe = [], le = [], pe = [], orc = [], npts = [], ve = [], ae = [];
    let seed = 1;
    for (const s of shots) {
      seed++;
      const fm = film(s, sc, seed);
      const prior = priorFor(s, seed);
      const zl = (fm?.truth.z ?? s.land.z);
      const trueLand = fm?.truth ?? { carry: Math.hypot(s.land.x, s.land.y) };
      const pr = landAt(prior, zl);
      pe.push(Math.abs(Math.hypot(pr.x, pr.y) - trueLand.carry));
      const oc = landAt({ ballSpeed: s.v0, vla: s.vla, hla: 0, spin: s.spin, spinAxis: 0 }, s.land.z, 0.0213);
      orc.push(Math.abs(Math.hypot(oc.x, oc.y) - Math.hypot(s.land.x, s.land.y)));
      if (!fm) { ce.push(pe[pe.length - 1]); npts.push(0); continue; }
      const fit = fitLaunch(fm.obs, fm.camFit, prior, { view: sc.view, frameGap: fm.gap, ...(FIT_OPT.noCamFit ? {} : { camSetup: fm.typed }), ...FIT_OPT });
      const L = { ...fit.launch };
      if (!fit.measured.hla) L.hla = 0;
      ve.push(Math.abs(L.ballSpeed - s.v0)); ae.push(Math.abs(L.vla - s.vla));
      const p = landAt(L, zl, 0.0213);
      ce.push(Math.abs(Math.hypot(p.x, p.y) - fm.truth.carry));
      if (sc.view === 'dtl') oe.push(Math.abs(-p.y - -fm.truth.y));
      le.push(Math.hypot(p.x - fm.truth.x, p.y - fm.truth.y));
      npts.push(fm.obs.length);
    }
    const row = { scenario: sc.name, pts: stats(npts).p50, carryErr_m: stats(ce), offlineErr_m: oe.length ? stats(oe) : null, landingErr_m: stats(le), speedErr_ms: stats(ve), vlaErr_deg: stats(ae), priorOnlyCarryErr_m: stats(pe), oracleCarryErr_m: stats(orc) };
    out.camera.push(row);
    const f3 = (x) => `${x.mean}/${x.p50}/${x.p90}`.padEnd(20);
    console.log(`  ${sc.name.padEnd(32)} ${String(row.pts).padStart(3)}   ${f3(row.carryErr_m)}  ${row.offlineErr_m ? `${row.offlineErr_m.mean}/${row.offlineErr_m.p90}`.padEnd(17) : 'n/a'.padEnd(17)}  ${`${row.landingErr_m.mean}/${row.landingErr_m.p90}`.padEnd(16)} | ${row.priorOnlyCarryErr_m.mean.toString().padEnd(16)} | ${row.oracleCarryErr_m.mean} | speed ${row.speedErr_ms.mean} m/s, vla ${row.vlaErr_deg.mean}°`);
  }
}
const j = arg('json');
if (j) fs.writeFileSync(j, JSON.stringify(out, null, 2));
