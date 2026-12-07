// Pure logic behind the Track-tab UI: range session aggregation, tracer replay timing, offline shell.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sessionStart, sessionSummary, rangeShots, dispersion, niceTicks, SESSION_IDLE_MS } from '../public/golf/js/session.js';
import { timedPath, pathUntil, replayClock, pickMime, prepareShare, shareNow } from '../public/golf/js/replay.js';
import { makeCamera, projectFlight, focalPx } from '../public/golf/js/fit.js';

const GOLF = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'golf');

// ---- range session ----------------------------------------------------------------
const clubs = [{ id: 'c0', name: 'Driver' }, { id: 'c6', name: '7 Iron' }];
const shot = (o) => ({ id: Math.random().toString(36), roundId: null, source: 'camera', contact: 'solid', swing: 'full', ...o });
const H = 3600e3;

test('session start: keeps an active session, starts a new one after a long idle gap', () => {
  const now = 10 * H;
  assert.equal(sessionStart(null, [], now), now, 'no stored session -> starts now');
  assert.equal(sessionStart(now - H, [], now), now - H, 'recent start is kept');
  assert.equal(sessionStart(now - 5 * H, [], now), now, 'idle since the start -> new session');
  assert.equal(sessionStart(now - 5 * H, [shot({ ts: now - H })], now), now - 5 * H, 'a recent range shot keeps the session alive');
  assert.equal(sessionStart(now - 5 * H, [shot({ ts: now - H, roundId: 'r1' })], now), now, 'round shots do not count as range activity');
  assert.ok(SESSION_IDLE_MS >= H);
  const runs = [shot({ ts: now - 9 * H }), shot({ ts: now - 2 * H }), shot({ ts: now - 1.5 * H }), shot({ ts: now - 0.5 * H }), shot({ ts: now - H, roundId: 'r' })];
  assert.equal(sessionStart(null, runs, now), now - 2 * H, 'first visit picks up the latest run of range shots');
  assert.equal(sessionStart(null, [shot({ ts: now - 9 * H })], now), now, 'an old run is not resumed');
});

test('session summary: only range shots since the start, per-club averages in club order', () => {
  const since = 1000;
  const shots = [
    shot({ ts: 500, clubId: 'c6', predicted: { carry: 999, total: 999, lateral: 0 } }), // before the session
    shot({ ts: 1500, clubId: 'c6', roundId: 'r1', predicted: { carry: 999, total: 999, lateral: 0 } }), // in a round
    shot({ ts: 2000, clubId: 'c6', launch: { ballSpeed: 50, vla: 16 }, predicted: { carry: 130, total: 140, lateral: 4 } }),
    shot({ ts: 3000, clubId: 'c6', launch: { ballSpeed: 54, vla: 18 }, predicted: { carry: 140, total: 150, lateral: -2 }, actual: { total: 146, lateral: -6 } }),
    shot({ ts: 2500, clubId: 'c0', launch: { ballSpeed: 70, vla: 11 }, predicted: { carry: 200, total: 220, lateral: 10 } }),
    shot({ ts: 4000, clubId: 'c0', source: 'manual', contact: 'top', predicted: { carry: 50, total: 60, lateral: 0 } }), // manual, no confirmed landing
  ];
  assert.equal(rangeShots(shots, since).length, 4);
  const s = sessionSummary(shots, { since, clubs });
  assert.equal(s.n, 4);
  assert.deepEqual(s.clubs.map((r) => r.clubId), ['c0', 'c6'], 'rows follow bag order');
  const i7 = s.clubs.find((r) => r.clubId === 'c6'), d = s.clubs.find((r) => r.clubId === 'c0');
  assert.equal(i7.name, '7 Iron'); assert.equal(i7.n, 2);
  assert.equal(i7.carry, 135); assert.equal(i7.ballSpeed, 52); assert.equal(i7.launch, 17);
  assert.equal(i7.offline, (4 + -6) / 2, 'offline uses the confirmed landing when there is one');
  assert.equal(i7.total, (140 + 146) / 2);
  assert.equal(d.n, 2); assert.equal(d.ballSpeed, 70, 'shots without launch data are skipped, not counted as 0');
  assert.equal(d.carry, 125);
  assert.equal(d.st.points.length, 1, 'manual shot with no landing has no dispersion point');
  assert.equal(s.st.points.length, 3);
  assert.equal(s.st.n, 3); assert.ok(Math.abs(s.st.mean - (140 + 146 + 220) / 3) < 1e-9);
});

test('session summary: empty session and missing numbers give nulls', () => {
  const s = sessionSummary([], { since: 0, clubs });
  assert.equal(s.n, 0); assert.deepEqual(s.clubs, []); assert.equal(s.st.points.length, 0);
  const t = sessionSummary([shot({ ts: 1, clubId: 'zz', source: 'manual' })], { since: 0, clubs });
  assert.equal(t.clubs[0].name, '?'); assert.equal(t.clubs[0].carry, null); assert.equal(t.clubs[0].ballSpeed, null); assert.equal(t.clubs[0].offline, null);
});

test('dispersion leaves mishits out of the spread but keeps them as points', () => {
  const d = dispersion([{ total: 100, lateral: 0 }, { total: 110, lateral: 4 }, { total: 20, lateral: 0, bad: true }]);
  assert.equal(d.n, 2); assert.equal(d.mean, 105); assert.equal(d.latMean, 2); assert.equal(d.points.length, 3);
  assert.ok(Math.abs(d.sd - Math.sqrt(50)) < 1e-9);
});

// ---- tracer replay ----------------------------------------------------------------
const cam = () => makeCamera({ view: 'dtl', hand: 'R', f: focalPx(26, 960), W: 960, H: 540, dist: 3, height: 1, ball: [480, 430], target: [480, 200] });
const L7 = { ballSpeed: 50, vla: 16, hla: 1, spin: 6500, spinAxis: 3 };

test('timedPath matches fit.projectFlight and carries flight times', () => {
  const c = cam(), { pts, sim } = timedPath(c, L7, 0);
  const ref = projectFlight(c, L7, 0);
  assert.equal(pts.length, ref.length);
  for (let i = 0; i < pts.length; i += 25) { assert.ok(Math.abs(pts[i].u - ref[i][0]) < 1e-9 && Math.abs(pts[i].v - ref[i][1]) < 1e-9); }
  for (let i = 1; i < pts.length; i++) assert.ok(pts[i].t > pts[i - 1].t, 'times ascend');
  assert.ok(Math.abs(pts[pts.length - 1].t - sim.hang) < 0.05, 'path ends at landing');
});

test('pathUntil cuts the path at time t with an interpolated head', () => {
  const pts = [{ t: 0, u: 0, v: 0 }, { t: 1, u: 10, v: 20 }, { t: 2, u: 20, v: 20 }];
  assert.deepEqual(pathUntil(pts, 0), []);
  assert.deepEqual(pathUntil(pts, 0.5), [pts[0], { t: 0.5, u: 5, v: 10 }]);
  assert.deepEqual(pathUntil(pts, 1), [pts[0], pts[1]]);
  assert.equal(pathUntil(pts, 9).length, 3);
  assert.deepEqual(pathUntil([], 1), []);
});

test('replayClock: slowed video phase, eased tail to landing, then done', () => {
  const ft = []; for (let i = -4; i < 40; i++) ft.push(i / 240); // 240 fps clip, 4 frames before launch
  const hang = 5.5, c = replayClock(ft, hang);
  assert.ok(c.videoMs >= 1000 && c.videoMs <= 8000 * (ft[ft.length - 1] - ft[0]) + 1);
  assert.ok(c.tailMs >= 700 && c.tailMs <= 2400);
  const a = c.at(0); assert.equal(a.frame, 0); assert.ok(a.t < 0); assert.equal(a.phase, 'video');
  let prevF = -1, prevT = -Infinity;
  for (let ms = 0; ms <= c.totalMs + 200; ms += 16) {
    const s = c.at(ms);
    assert.ok(s.frame >= prevF && s.t >= prevT - 1e-12, 'monotonic'); prevF = s.frame; prevT = s.t;
    assert.ok(s.frame >= 0 && s.frame < ft.length);
    if (s.phase === 'video') assert.ok(ft[s.frame] <= s.t + 1e-12 && (s.frame === ft.length - 1 || ft[s.frame + 1] > s.t));
  }
  const end = c.at(c.totalMs + 1);
  assert.equal(end.phase, 'done'); assert.equal(end.frame, ft.length - 1); assert.equal(end.t, hang);
  const mid = c.at(c.videoMs + c.tailMs / 2); assert.equal(mid.phase, 'tail'); assert.ok(mid.t > ft[ft.length - 1] && mid.t < hang);
});

test('replayClock handles a single frame and flights shorter than the clip', () => {
  const one = replayClock([0], 3);
  assert.equal(one.videoMs, 0); assert.equal(one.at(0).frame, 0); assert.equal(one.at(one.totalMs + 1).phase, 'done');
  const short = replayClock([0, 0.5, 1, 1.5], 1.2);
  assert.equal(short.tailMs, 0); assert.equal(short.at(short.totalMs + 1).phase, 'done');
});

test('pickMime prefers webm/vp9 and falls back to nothing', () => {
  assert.equal(pickMime(() => true), 'video/webm;codecs=vp9');
  assert.equal(pickMime((m) => m === 'video/mp4'), 'video/mp4');
  assert.equal(pickMime(() => false), '');
});

// ---- offline app shell ------------------------------------------------------------
test('golf/sw.js precaches the app shell: every js/*.js, and only files that exist', () => {
  const src = readFileSync(join(GOLF, 'sw.js'), 'utf8');
  const m = src.match(/const PRECACHE = \[([\s\S]*?)\];/);
  assert.ok(m, 'sw.js must declare const PRECACHE = [...]');
  assert.match(src, /const VERSION = '[^']+'/, 'sw.js must declare a versioned cache name');
  const list = [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]);
  assert.equal(new Set(list).size, list.length, 'duplicate entries in PRECACHE');
  for (const f of list) if (f !== './') assert.ok(existsSync(join(GOLF, f)) && statSync(join(GOLF, f)).isFile(), `PRECACHE lists ${f}, which is not in public/golf/`);
  const js = readdirSync(join(GOLF, 'js')).filter((f) => f.endsWith('.js')).map((f) => 'js/' + f);
  const missing = js.filter((f) => !list.includes(f));
  assert.deepEqual(missing, [], `public/golf/sw.js PRECACHE is missing ${missing.join(', ')} — add new modules there (and bump VERSION) so the app works offline`);
  for (const f of ['index.html', 'styles.css', 'manifest.webmanifest', 'icon.svg', 'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css']) assert.ok(list.includes(f), `PRECACHE should include ${f}`);
  const imgs = readdirSync(join(GOLF, 'vendor/leaflet/images')).map((f) => 'vendor/leaflet/images/' + f);
  assert.deepEqual(imgs.filter((f) => !list.includes(f)), [], 'all vendored Leaflet images are precached');
  // everything index.html and the manifest reference is in the shell
  const html = readFileSync(join(GOLF, 'index.html'), 'utf8');
  for (const [, ref] of html.matchAll(/(?:href|src)="([^"#:]+)"/g)) assert.ok(list.includes(ref), `index.html references ${ref}, which is not precached`);
  const man = JSON.parse(readFileSync(join(GOLF, 'manifest.webmanifest'), 'utf8'));
  for (const i of man.icons) assert.ok(list.includes(i.src), `manifest icon ${i.src} is not precached`);
  assert.ok(man.icons.some((i) => i.type === 'image/png'), 'manifest has a PNG icon');
});

// ---- dispersion plot axis ---------------------------------------------------------------
test('niceTicks: 1/2/5 steps inside the range, about the requested count', () => {
  assert.deepEqual(niceTicks(143, 178, 3), [150, 160, 170]);
  assert.deepEqual(niceTicks(0, 100, 4), [0, 20, 40, 60, 80, 100]);
  assert.deepEqual(niceTicks(-17.25, 17.25, 4), [-10, 0, 10]);
  assert.deepEqual(niceTicks(-23, 23, 4), [-20, -10, 0, 10, 20]);
  assert.deepEqual(niceTicks(0.1, 0.9, 4), [0.2, 0.4, 0.6, 0.8]);
  for (const [lo, hi] of [[0, 1], [12, 13], [95, 260], [-3, 3], [140, 140]]) {
    const t = niceTicks(lo, hi, 4);
    assert.ok(t.length >= 1 && t.length <= 9, `${lo}..${hi} -> ${t}`);
    for (const x of t) assert.ok(x >= Math.min(lo, hi) - 1e-9 && x <= Math.max(lo, hi) + 1e-9 || lo === hi, `${x} outside ${lo}..${hi}`);
    const steps = t.slice(1).map((x, i) => +(x - t[i]).toFixed(9));
    assert.ok(new Set(steps).size <= 1, 'evenly spaced');
    if (steps[0]) assert.match(String(steps[0] / 10 ** Math.floor(Math.log10(steps[0]))), /^(1|2|5)$/);
  }
  assert.deepEqual(niceTicks(NaN, 5), []);
});

// ---- share: the share sheet must open straight from the tap ------------------------------
test('prepareShare/shareNow: navigator.share is called synchronously from the click', async () => {
  const calls = [];
  const nav = { canShare: ({ files }) => files[0].type === 'image/png', share: (d) => { calls.push(d); return Promise.resolve(); } };
  const p = prepareShare(new Blob(['x'], { type: 'image/png' }), 'shot.png', nav);
  assert.equal(p.canShare, true); assert.equal(p.file.name, 'shot.png');
  const pr = shareNow(p, nav);
  assert.equal(calls.length, 1, 'share() ran before shareNow returned (still inside the user gesture)');
  assert.equal(calls[0].files[0], p.file);
  assert.equal(await pr, 'shared');
  // cancelled / failed / unsupported
  assert.equal(await shareNow(p, { share: () => Promise.reject(Object.assign(new Error('x'), { name: 'AbortError' })) }), 'cancelled');
  assert.equal(await shareNow(p, { share: () => { throw new Error('NotAllowed'); } }), 'error');
  const v = prepareShare(new Blob(['x'], { type: 'video/webm' }), 'shot.webm', nav);
  assert.equal(v.canShare, false);
  assert.equal(await shareNow(v, nav), 'unsupported');
  assert.equal(prepareShare(new Blob(['x']), 'a', {}).canShare, false, 'no Web Share API');
  assert.equal(prepareShare(new Blob(['x']), 'a', { share() {}, canShare() { throw new Error('bad'); } }).canShare, false);
});

test('session start: a very long shot history does not overflow (no Math.max spread)', () => {
  const now = 1e12, many = Array.from({ length: 300000 }, (_, i) => ({ roundId: null, ts: now - 2 * H + i }));
  assert.equal(sessionStart(now - 4 * H, many, now), now - 4 * H, 'kept alive by the latest of 300k shots');
  assert.equal(sessionStart(now - 9 * H, many.map((s) => ({ ...s, ts: s.ts - 7 * H })), now), now, 'idle gap still starts a new session');
});

test('cues: no AudioContext is created by a tap while sound cues are off; one is once they are on', async () => {
  const listeners = [], made = [];
  const saved = globalThis.window;
  globalThis.window = {
    AudioContext: class { constructor() { made.push(this); this.state = 'suspended'; } resume() { this.state = 'running'; } },
    addEventListener(type, fn) { listeners.push({ type, fn }); },
    removeEventListener(type, fn) { const i = listeners.findIndex((l) => l.fn === fn); if (i >= 0) listeners.splice(i, 1); },
  };
  try {
    const { setSoundWanted } = await import('../public/golf/js/cues.js?audio-test');
    const tap = () => listeners.filter((l) => l.type === 'pointerdown').forEach((l) => l.fn());
    tap();
    assert.equal(made.length, 0, 'cues off by default until told: no context');
    let mode = 'off'; setSoundWanted(() => mode === 'both' || mode === 'sound');
    tap(); mode = 'vib'; tap();
    assert.equal(made.length, 0, 'off / vibration only: still no context');
    mode = 'sound'; tap();
    assert.equal(made.length, 1, 'sound on: the next tap unlocks audio');
    assert.equal(made[0].state, 'running');
    tap();
    assert.equal(made.length, 1, 'only once');
  } finally { globalThis.window = saved; }
});
