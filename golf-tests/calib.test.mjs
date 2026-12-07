// In-app calibration: landing taps, labels, corrections switch, export, and offline re-scoring.
import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.localStorage = { getItem: () => null, setItem() {} };
const { defaults } = await import('../public/golf/js/store.js');
const { corrections, predict } = await import('../public/golf/js/learn.js');
const { makeCamera, focalPx } = await import('../public/golf/js/fit.js');
const { simulate, typicalLaunch } = await import('../public/golf/js/physics.js');
const { landingFromTap, landingPixel, makeLabel, exportJSON, exportCSV, labelledShots, pruneThumbs, trustedLabel } = await import('../public/golf/js/calib.js');
const { scoreLabelled } = await import('./score-labelled.mjs');

const W = 960, H = 540, f = focalPx(26, W);
const dtl = () => makeCamera({ view: 'dtl', hand: 'R', f, W, H, dist: 3, height: 1, ball: [470, 430], target: [490, 250] });

test('a tap on the video gives the landing direction once the distance is known', () => {
  const cam = dtl();
  for (const [along, right] of [[150, 0], [150, 12], [80, -9], [230, 25]]) {
    const q = landingPixel(cam, along, right);
    assert.ok(q, 'projects');
    const r = landingFromTap(cam, q[0], q[1], along);
    assert.ok(Math.abs(r.right - right) < 0.05, `${along},${right} -> ${r.right}`);
  }
  // a wrong distance guess moves the lateral only in proportion: direction is what the tap pins down
  const q = landingPixel(cam, 150, 12), r = landingFromTap(cam, q[0], q[1], 165);
  assert.ok(Math.abs(r.angle - (Math.atan2(12, 150) * 180) / Math.PI) < 0.3, 'angle ' + r.angle);
  // the target pixel itself is on the target line
  assert.ok(Math.abs(landingFromTap(cam, 490, 250, 180).right) < 0.5);
  assert.equal(landingFromTap(cam, 470, 430, 0), null);
});

test('labels: what the golfer gives decides what is known', () => {
  const raw = { carry: 140, total: 150 };
  assert.equal(makeLabel({ raw }), null);
  const carryOnly = makeLabel({ carry: 130, raw });
  assert.ok(carryOnly.distKnown && !carryOnly.dirKnown && carryOnly.totalFrom === 'carry');
  assert.ok(Math.abs(carryOnly.total - 130 * 150 / 140) < 1e-9);
  const tapOnly = makeLabel({ raw, tapAt: () => ({ angle: 3 }) });
  assert.ok(!tapOnly.distKnown && tapOnly.dirKnown && tapOnly.lateral > 7 && tapOnly.lateral < 8.2);
  const full = makeLabel({ carry: 128, total: 141, offline: -6, raw, how: 'monitor' });
  assert.deepEqual([full.total, full.carry, full.lateral, full.totalFrom, full.how], [141, 128, -6, 'typed', 'monitor']);
  assert.ok(trustedLabel(full) && !trustedLabel({ ...full, how: 'eye' }) && !trustedLabel(tapOnly));
  assert.equal(makeLabel({ carry: 120, raw, how: 'nonsense' }).how, 'eye');
});

function camShot(s, club, k, extra = {}) {
  const L = typicalLaunch(club, 0.82), p = predict(s, club, L, null);
  return { id: 'cs' + k, ts: 1000 + k, clubId: club.id, source: 'camera', swing: 'full', contact: 'solid', launch: L, raw: p.raw,
    predicted: { total: p.total, lateral: p.lateral, carry: p.carry }, ...extra };
}

test('corrections learn from marked shots, honour the switch and the reset', () => {
  const s = defaults(), c = s.clubs.find((x) => x.name === '7 Iron');
  for (let i = 0; i < 10; i++) {
    const sh = camShot(s, c, i);
    sh.actual = makeLabel({ carry: sh.raw.carry * 0.9, total: sh.raw.total * 0.92, raw: sh.raw, tapAt: () => ({ angle: 4 }) });
    s.shots.push(sh);
  }
  // direction-only shots must not drag the distance ratio toward 1
  for (let i = 10; i < 20; i++) { const sh = camShot(s, c, i); sh.actual = makeLabel({ raw: sh.raw, tapAt: () => ({ angle: 4 }) }); s.shots.push(sh); }
  const cor = corrections(s, c.id);
  assert.equal(cor.n, 20); assert.equal(cor.nDist, 10); assert.equal(cor.nDir, 20);
  assert.ok(cor.distRatio < 0.95 && cor.distRatio > 0.9, 'dist ' + cor.distRatio);
  assert.ok(cor.carryRatio < 0.93 && cor.carryRatio > 0.88, 'carry ' + cor.carryRatio);
  assert.ok(cor.angBias > 3, 'angle ' + cor.angBias);
  const p = predict(s, c, typicalLaunch(c, 0.82), null);
  assert.ok(p.carry < p.raw.carry * 0.93 && p.lateral > 0);
  s.settings.useCorrections = false;
  const off = predict(s, c, typicalLaunch(c, 0.82), null);
  assert.ok(Math.abs(off.total - off.raw.total) < 1e-6 && Math.abs(off.carry - off.raw.carry) < 1e-6);
  s.settings.useCorrections = true; s.settings.corrSince = Date.now() + 1e6;
  assert.equal(corrections(s, c.id).n, 0);
});

test('export: JSON keeps the replay data, CSV is spreadsheet-safe, rounds filter, thumbs are capped', () => {
  const s = defaults(), c = s.clubs.find((x) => x.name === '7 Iron');
  s.rounds.push({ id: 'r1', ts: 5, course: { name: 'Pebble, "Links"' }, holes: [] }, { id: 'r2', ts: 6, course: null, holes: [] });
  for (let i = 0; i < 6; i++) {
    const sh = camShot(s, c, i, { roundId: i < 4 ? 'r1' : 'r2', hole: 1 + i });
    if (i !== 3) sh.actual = makeLabel({ total: 140 + i, raw: sh.raw });
    sh.calib = { v: 1, view: 'dtl', obs: [[1, 0.01, 1, 2, 0]], thumb: 'data:image/jpeg;base64,xx' };
    s.shots.push(sh);
  }
  assert.equal(labelledShots(s).length, 5);
  const j = exportJSON(s, { roundId: 'r1' });
  assert.equal(j.format, 'caddie-cam-labelled'); assert.equal(j.shots.length, 3); assert.equal(j.rounds.length, 1);
  assert.ok(j.shots[0].calib.obs.length && j.shots[0].club.name === '7 Iron' && j.shots[0].actual.total === 140);
  assert.equal(exportJSON(s, { thumbs: false }).shots[0].calib.thumb, undefined);
  assert.ok(s.shots[0].calib.thumb, 'export does not strip the stored thumb');
  const csv = exportCSV(s).trim().split('\n');
  assert.equal(csv.length, 6);
  assert.ok(csv[1].includes('"Pebble, ""Links"""'));
  pruneThumbs(s, 2);
  assert.equal(s.shots.filter((x) => x.calib.thumb).length, 2);
  assert.ok(s.shots[5].calib.thumb && !s.shots[0].calib.thumb, 'newest keep theirs');
});

test('exported shots replay through the current tracker (score-labelled)', () => {
  const cam = dtl(), launch = { ballSpeed: 52, vla: 17, hla: 1.5, spin: 6500, spinAxis: 0 };
  const sim = simulate(launch, { z0: 0.0213 }, { dt: 0.002, maxT: 0.6 });
  const gap = 1 / 60, obs = [];
  for (let i = 1; i <= 20; i++) { const t = i * gap, p = sim.pts[Math.round(t / 0.002)]; const q = cam.project([p.x, p.y, Math.max(0.0213, p.z)]); obs.push([i, t, q[0], q[1], 0]); }
  const truth = simulate(launch);
  const shot = {
    id: 'x', source: 'camera', club: { name: '7 Iron' }, launch, env: null, raw: { total: truth.total * 1.2, carry: truth.carry * 1.2, lateral: truth.totalLateral },
    predicted: { total: truth.total * 1.1, carry: truth.carry * 1.1, lateral: truth.totalLateral },
    actual: { total: truth.total, carry: truth.carry, lateral: truth.totalLateral, distKnown: true, dirKnown: true, totalFrom: 'typed' },
    calib: { view: 'dtl', hand: 'R', W, H, f, cam: { dist: 3, height: 1 }, ball: [470, 430], target: [490, 250], obs, frameGap: gap, z0: 0, prior: { ballSpeed: 45, vla: 18, hla: 0, spin: 7000, spinAxis: 0 } },
  };
  const r = scoreLabelled([{ shots: [shot] }]);
  assert.equal(r.shots, 1);
  assert.ok(r.saved.distPct > 0.15 && Math.abs(r.app.distPct - 0.1) < 1e-9);
  assert.ok(r.refit.distPct < 0.08, 'refit error ' + r.refit.distPct);
  assert.ok(r.refit.dirMAE < 1, 'dir ' + r.refit.dirMAE);
});

test('review fixes: partial marks stay estimates, face-on does not train direction, carry prior, CSV formulas, wording', async () => {
  const { result, strength, clubStats } = await import('../public/golf/js/learn.js');
  const { describeCor } = await import('../public/golf/js/calib.js');
  const s = defaults(), c = s.clubs.find((x) => x.name === '7 Iron');
  const sh = camShot(s, c, 1); sh.actual = makeLabel({ raw: sh.raw, tapAt: () => ({ angle: 5 }) });
  const r = result(sh);
  assert.equal(r.known, 'camera', 'a tap alone does not confirm the distance');
  assert.ok(Math.abs(r.total - sh.predicted.total) < 1e-9 && r.lateral > 0);
  s.shots.push(sh);
  assert.equal(strength(s).n, 0); assert.equal(clubStats(s, c.id).nConfirmed, 0);
  // typed offline beats the tap
  assert.equal(makeLabel({ total: 140, offline: -4, raw: sh.raw, tapAt: () => ({ angle: 9 }) }).lateral, -4);
  // face-on offline marks never move the direction correction
  const t = defaults(), c7 = t.clubs.find((x) => x.name === '7 Iron');
  for (let i = 0; i < 8; i++) { const x = camShot(t, c7, i, { fit: { view: 'faceon' } }); x.actual = makeLabel({ total: x.raw.total, offline: 20, raw: x.raw, how: 'monitor' }); t.shots.push(x); }
  assert.equal(corrections(t).angBias, 0);
  // carry prior: total-only rows set the carry correction; the first carry row does not yank it back to 1
  const u = defaults(), d = u.clubs.find((x) => x.name === '7 Iron');
  for (let i = 0; i < 10; i++) { const x = camShot(u, d, i); x.actual = makeLabel({ total: x.raw.total * 0.8, raw: x.raw, how: 'monitor' }); u.shots.push(x); }
  const before = corrections(u).carryRatio;
  const y = camShot(u, d, 99); y.actual = makeLabel({ carry: y.raw.carry * 0.8, total: y.raw.total * 0.8, raw: y.raw, how: 'monitor' }); u.shots.push(y);
  assert.ok(before < 0.9 && corrections(u).carryRatio < 0.87, `${before} -> ${corrections(u).carryRatio}`);
  // eyeballed marks count half
  const e = defaults(), ce = e.clubs.find((x) => x.name === '7 Iron');
  const one = (how) => { const q = defaults(); const x = camShot(q, ce, 1); x.actual = makeLabel({ total: x.raw.total * 0.8, raw: x.raw, how }); q.shots.push(x); return corrections(q).distRatio; };
  assert.ok(one('eye') > one('monitor'));
  const csv = exportCSV({ ...s, clubs: s.clubs.map((x) => (x.id === c.id ? { ...x, name: '=HYPERLINK("x")' } : x)), shots: [{ ...sh, actual: makeLabel({ total: 100, raw: sh.raw }) }], rounds: [] });
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`), csv);
  assert.match(describeCor({ distRatio: 0.92, carryRatio: 1, angBias: -2 }).dist, /8% shorter/);
  assert.equal(describeCor({ distRatio: 1, carryRatio: 1, angBias: 0.2 }).dir, 'spot on');
});

test('review round 2: weighted median, partial marks in accuracy / pending, carry never past total', async () => {
  const { accuracy } = await import('../public/golf/js/learn.js');
  const { isConfirmed, shownTotal } = await import('../public/golf/js/calib.js');
  const s = defaults(), c = s.clubs.find((x) => x.name === '7 Iron');
  const mk = (i, ratio, how) => { const x = camShot(s, c, i); x.actual = makeLabel({ total: x.raw.total * ratio, raw: x.raw, how }); return x; };
  s.shots.push(mk(1, 1.2, 'monitor'), mk(2, 1.0, 'eye'), mk(3, 1.0, 'eye'));
  assert.ok(corrections(s).distRatio > 1.02, 'one monitor mark outweighs two eyeballed ones: ' + corrections(s).distRatio);
  // a distance-only mark that nailed the distance is not an offline error
  const t = defaults(), x = camShot(t, c, 1); x.predicted.lateral = 12; x.actual = makeLabel({ total: x.predicted.total, raw: x.raw }); t.shots.push(x);
  assert.ok(accuracy(t).mean < 1e-6, 'accuracy ' + accuracy(t).mean);
  const y = camShot(t, c, 2); y.actual = makeLabel({ raw: y.raw, tapAt: () => ({ angle: 2 }) });
  assert.ok(!isConfirmed(y) && shownTotal(y) === y.predicted.total && isConfirmed(x));
  const u = defaults(), d = u.clubs.find((q) => q.name === '7 Iron');
  for (let i = 0; i < 6; i++) { const z = camShot(u, d, i); z.actual = makeLabel({ carry: z.raw.carry * 1.15, raw: z.raw, how: 'monitor' }); z.actual.totalFrom = 'typed'; z.actual.total = z.raw.total * 0.85; u.shots.push(z); }
  const p = predict(u, d, typicalLaunch(d, 0.82), null);
  assert.ok(p.carry <= Math.hypot(p.total, p.lateral) + 1e-9);
});
