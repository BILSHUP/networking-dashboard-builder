import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.localStorage = { getItem: () => null, setItem() {} };
const { defaults } = await import('../public/golf/js/store.js');
const { predict, corrections, clubStats, expected, recommend, accuracy, strength } = await import('../public/golf/js/learn.js');
const { insights, classifyShape, classifyContact } = await import('../public/golf/js/tips.js');
const { parseCourse, greenDistances } = await import('../public/golf/js/course.js');
const { typicalLaunch } = await import('../public/golf/js/physics.js');
const { dest } = await import('../public/golf/js/geo.js');

const club = (s, name) => s.clubs.find((c) => c.name === name);
let t = 1;
const push = (s, o) => s.shots.push({ id: 'x' + t, ts: t++, swing: 'full', contact: 'solid', ...o });

test('club distances converge on the golfer\'s own numbers', () => {
  const s = defaults(), c = club(s, '7 Iron');
  const before = expected(s, c).total;
  for (let i = 0; i < 12; i++) push(s, { clubId: c.id, source: 'manual', predicted: { total: before, lateral: 0 }, actual: { total: 150 + (i % 3) - 1, lateral: 6 } });
  const e = expected(s, c), st = clubStats(s, c.id);
  assert.ok(Math.abs(e.total - 150) < 4, 'expected ' + e.total);
  assert.equal(st.n, 12);
  assert.ok(st.consistency > 80, 'tight grouping scores high: ' + st.consistency);
  // and what was learned on the 7 iron moves the clubs never hit
  assert.ok(strength(s).value > 1 === 150 > before);
  assert.notEqual(Math.round(expected(s, club(s, '5 Iron')).total), Math.round(expected(defaults(), club(defaults(), '5 Iron')).total));
});

test('camera model self-corrects from confirmed landings', () => {
  const s = defaults(), c = club(s, 'Driver'), L = typicalLaunch(c, 0.82);
  const p0 = predict(s, c, L, null);
  assert.equal(corrections(s, c.id).distRatio, 1);
  // reality: ball consistently finishes 12% longer and 4 degrees right of the raw camera estimate
  for (let i = 0; i < 12; i++) {
    const p = predict(s, c, L, null), d = p.raw.total * 1.12, a = Math.atan2(p.raw.lateral, p.raw.total) + (4 * Math.PI) / 180;
    push(s, { clubId: c.id, source: 'camera', launch: L, raw: p.raw, predicted: { total: p.total, lateral: p.lateral }, actual: { total: d * Math.cos(a), lateral: d * Math.sin(a) } });
  }
  const cor = corrections(s, c.id), p1 = predict(s, c, L, null);
  assert.ok(cor.distRatio > 1.08 && cor.distRatio < 1.13, 'ratio ' + cor.distRatio);
  assert.ok(cor.angBias > 3 && cor.angBias < 4.2, 'bias ' + cor.angBias);
  assert.ok(p1.total > p0.total * 1.07 && p1.lateral > p0.lateral + 5);
  const acc = accuracy(s);
  assert.ok(acc.recent < acc.first, `error shrinks: ${acc.first} -> ${acc.recent}`);
});

test('club recommendation picks the club that matches the distance', () => {
  const s = defaults();
  const r = recommend(s, expected(s, club(s, '8 Iron')).total, null);
  assert.equal(r[0].club.name, '8 Iron');
});

test('swing-fault detection: slice and topped shots produce tips', () => {
  const s = defaults(), d = club(s, 'Driver'), i7 = club(s, '7 Iron');
  for (let i = 0; i < 6; i++) push(s, { clubId: d.id, source: 'manual', shape: i < 4 ? 'slice' : 'straight' });
  for (let i = 0; i < 6; i++) push(s, { clubId: i7.id, source: 'manual', shape: 'straight', contact: i % 2 ? 'top' : 'solid' });
  const keys = insights(s).map((x) => x.key);
  assert.ok(keys.includes('slice') && keys.includes('top'), keys.join());
  assert.equal(classifyShape(-1, 20, 180, 'R'), 'slice');
  assert.equal(classifyShape(1, -20, 180, 'L'), 'slice', 'mirrored for left-handers');
  assert.equal(classifyShape(6, 0, 150, 'R'), 'push');
  assert.equal(classifyContact({ ballSpeed: 20, vla: 1 }, i7, s, { vla: true, speed: true }), 'top');
  assert.equal(classifyContact({ ...typicalLaunch(i7, 0.82), ballSpeed: 24 }, i7, s, { vla: true, speed: true }), 'fat');
});

test('OpenStreetMap course parsing: holes, pars, pin on the green, front/back yardages', () => {
  const tee = { lat: 36.57, lng: -121.95 }, pin = dest(tee, 40, 340), g = (p) => ({ lat: p.lat, lon: p.lng });
  const ring = []; for (let a = 0; a < 360; a += 20) ring.push(g(dest(pin, a, 14)));
  const { holes, feats } = parseCourse([
    { type: 'way', tags: { golf: 'hole', ref: '2', par: '3' }, geometry: [g(dest(tee, 0, 500)), g(dest(tee, 0, 650))] },
    { type: 'way', tags: { golf: 'hole', ref: '1', par: '4' }, geometry: [g(tee), g(dest(pin, 40, 5))] },
    { type: 'way', tags: { golf: 'green' }, geometry: ring },
    { type: 'way', tags: { golf: 'bunker' }, geometry: ring.slice(0, 4) },
  ]);
  assert.deepEqual(holes.map((h) => [h.n, h.par]), [[1, 4], [2, 3]]);
  assert.equal(feats.bunker.length, 1);
  const d = greenDistances(tee, holes[0]);
  assert.ok(Math.abs(d.center - 340) < 2 && Math.abs(d.front - 326) < 3 && Math.abs(d.back - 354) < 3, JSON.stringify(d));
});
