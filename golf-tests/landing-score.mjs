#!/usr/bin/env node
// Scores Caddie Cam's landing extrapolation against real radar-tracked range shots.
//
// Data: the Inrange "Where did the ball land?" competition (491 shots). Each shot has the launch point,
// four checkpoints over the first ~60 m (t, x, y, z) and the measured landing (x, y, z, t). We hand the
// predictor only the early track (launch point + checkpoints; no radar velocity, no spin, no apex),
// let it fly the ball to the ground, and compare against the measured landing.
//
// The CSV has no licence, so it is not committed: it is downloaded to golf-tests/data/ (git-ignored).
//
// Usage:
//   node golf-tests/landing-score.mjs                 # held-out test split (the number to quote)
//   node golf-tests/landing-score.mjs --split train   # tuning split
//   node golf-tests/landing-score.mjs --split all --json out.json --module ./path/to/alt-landing.js
//   --oracle-spin  give the predictor the radar spin (diagnostic: separates spin from aero error)
//   --points N     use only the launch point + first N checkpoints (1..4, default 4)
//   --noise M      add seeded Gaussian noise (M metres, each axis) to the checkpoints, like a noisy camera track
//   --tell-noise   pass the noise level to the predictor (default: it has to estimate it from the fit)
//   --by-shot      use the older per-shot hash split (rounds 1-2) instead of the per-day split
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = 'https://raw.githubusercontent.com/swantaan/inrange/main/data/train.csv';
const DEFAULT_CSV = resolve(here, 'data/inrange-train.csv');

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const flag = (k) => args.includes(k);

export async function loadShots(path = DEFAULT_CSV) {
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true });
    const res = await fetch(SRC);
    if (!res.ok) throw new Error(`download failed: ${res.status} ${SRC}`);
    writeFileSync(path, await res.text());
  }
  const [head, ...rows] = readFileSync(path, 'utf8').trim().split(/\r?\n/);
  const cols = head.split(',');
  const shots = rows.map((line) => {
    const v = line.split(','), r = {};
    cols.forEach((c, i) => { r[c] = c === 'track_id' ? v[i] : Number(v[i]); });
    return r;
  });
  const days = [...new Set(shots.map(day))].sort();
  testDays = new Set(days.filter((_, i) => i % 3 === 2));
  return shots;
}

/**
 * Held-out test split, grouped by range day so that a day's wind and air density never sits on both sides:
 * the shots are from 11 days; every third day in date order (3 days, 178 shots, ~36%) is test.
 * isTest takes a shot row. The older per-shot hash split (used for rounds 1-2) is isTestByShot.
 */
const day = (s) => new Date(s.launch_time * 1000).toISOString().slice(0, 10);
let testDays = null;
export function isTest(s) {
  if (typeof s === 'string') throw new Error('isTest now takes the shot row, not its id');
  if (!testDays) throw new Error('call loadShots() first');
  return testDays.has(day(s));
}
export const isTestByShot = (s) => createHash('sha1').update(s.track_id).digest()[0] < 77;

/**
 * Put a shot in the predictor's frame: origin under the ball, x along the early-track heading
 * (launch point -> first checkpoint, positions only), y left, z up. Returns the early track,
 * the measured landing in the same frame, and the ground height there.
 */
export function toFrame(s, nPts = 4) {
  const ox = s.launch_x, oy = s.launch_y;
  const h = Math.atan2(s.cp1_y - oy, s.cp1_x - ox), c = Math.cos(h), sn = Math.sin(h);
  const tf = (x, y) => [(x - ox) * c + (y - oy) * sn, -(x - ox) * sn + (y - oy) * c];
  const track = [{ t: 0, x: 0, y: 0, z: s.launch_z }];
  for (let k = 1; k <= nPts; k++) {
    const [x, y] = tf(s[`cp${k}_x`], s[`cp${k}_y`]);
    track.push({ t: s[`cp${k}_t`], x, y, z: s[`cp${k}_z`] });
  }
  const [lx, ly] = tf(s.landing_x, s.landing_y);
  return { track, landing: { x: lx, y: ly, z: s.landing_z, t: s.landing_t }, spin: s.launch_spin_rate };
}

/** Error of a predicted landing (px, py) against the true one, both in the shot frame (y left). */
export function landingError(px, py, land) {
  const carry = Math.hypot(land.x, land.y), u = [land.x / carry, land.y / carry];
  // along = predicted distance minus true distance; side = offset across the true line (+ right)
  return { carry, carryErr: Math.hypot(px, py) - carry, sideErr: -(-u[1] * px + u[0] * py) };
}

const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
export function summarize(rows) {
  const n = rows.length, ce = rows.map((r) => r.carryErr), se = rows.map((r) => r.sideErr);
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const rmse = (a) => Math.sqrt(mean(a.map((x) => x * x)));
  const pct = rows.map((r) => Math.abs(r.carryErr) / r.carry);
  return {
    n,
    carry: { bias: mean(ce), mae: mean(ce.map(Math.abs)), rmse: rmse(ce), p90: q(ce.map(Math.abs), 0.9), within5pct: mean(pct.map((p) => (p <= 0.05 ? 1 : 0))) },
    side: { bias: mean(se), mae: mean(se.map(Math.abs)), rmse: rmse(se), p90: q(se.map(Math.abs), 0.9) },
    // radial miss distance, the single headline number
    miss: { mae: mean(rows.map((r) => Math.hypot(r.carryErr, r.sideErr))), p90: q(rows.map((r) => Math.hypot(r.carryErr, r.sideErr)), 0.9) },
  };
}

// Stellenbosch range, Feb 2026 (summer, ~110 m altitude): air density assumed, not measured.
export const RHO = 1.17;

/** Seeded Gaussian noise (mulberry32 + Box-Muller) so noisy runs are repeatable. */
function gauss(seed) {
  let a = seed >>> 0;
  const u = () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u());
}

export async function score({ split = 'test', module, oracleSpin = false, points = 4, csv, extra = {}, noise = 0, byShot = false, tellNoise = false } = {}) {
  const rnd = gauss(12345);
  const mod = await import(module ? pathToFileURL(resolve(module)).href : '../public/golf/js/landing.js');
  const all = await loadShots(csv), held = byShot ? isTestByShot : isTest;
  const shots = all.filter((s) => split === 'all' || (split === 'test') === held(s));
  const rows = [];
  for (const s of shots) {
    const f = toFrame(s, points);
    if (noise) for (const p of f.track.slice(1)) { p.x += noise * rnd(); p.y += noise * rnd(); p.z += noise * rnd(); }
    // by default the predictor is NOT told the noise level (it must estimate it); --tell-noise passes it
    const o = { ground: f.landing.z, rho: RHO, ...(tellNoise ? { sigma: Math.max(0.3, noise) } : {}), ...extra };
    if (oracleSpin) o.spinPrior = () => f.spin;
    const p = mod.predictLanding(f.track, o);
    rows.push({ id: s.track_id, ...landingError(p.x, p.y, f.landing), pred: { x: p.x, y: p.y, hang: p.hang }, rms: p.rms, spin: f.spin, hang: f.landing.t });
  }
  return { split, summary: summarize(rows), rows };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const t0 = Date.now();
  const r = await score({ split: opt('--split', 'test'), module: opt('--module'), oracleSpin: flag('--oracle-spin'), points: Number(opt('--points', 4)), csv: opt('--csv'), noise: Number(opt('--noise', 0)), byShot: flag('--by-shot'), tellNoise: flag('--tell-noise') });
  const s = r.summary, f = (x) => x.toFixed(1).padStart(6);
  console.log(`Landing prediction vs radar — split=${r.split}, ${s.n} shots, ${opt('--points', 4)} checkpoints${opt('--noise') ? `, noise ${opt('--noise')} m` : ''}${flag('--oracle-spin') ? ', ORACLE spin' : ''} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  console.log(`  carry error (m): bias ${f(s.carry.bias)}  MAE ${f(s.carry.mae)}  RMSE ${f(s.carry.rmse)}  P90 ${f(s.carry.p90)}  within 5%: ${(s.carry.within5pct * 100).toFixed(0)}%`);
  console.log(`  side error  (m): bias ${f(s.side.bias)}  MAE ${f(s.side.mae)}  RMSE ${f(s.side.rmse)}  P90 ${f(s.side.p90)}`);
  console.log(`  miss distance (m): MAE ${f(s.miss.mae)}  P90 ${f(s.miss.p90)}`);
  const out = opt('--json');
  if (out) writeFileSync(out, JSON.stringify(r, null, 1));
}
