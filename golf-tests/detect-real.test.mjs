// Detector on messy, phone-like synthetic footage (see synth.mjs). Run: node --test golf-tests/
// The full table, including the known limits (30 fps, heavy blur on a tiny ball), is: node golf-tests/bench-detect.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { SCENARIOS, runScenario } from './bench-detect.mjs';

const CASES = [
  ['noisy', 'dtl'], ['exposure', 'dtl'], ['shake', 'dtl'], ['full blur', 'dtl'], ['small+faint', 'dtl'], ['dup frames', 'dtl'], ['everything', 'dtl'],
  ['exposure', 'faceon'], ['shake', 'faceon'], ['full blur', 'faceon'], ['small+faint', 'faceon'], ['everything', 'faceon'],
];

for (const [name, view] of CASES) {
  test(`real-ish footage: ${name} (${view})`, () => {
    const r = runScenario(name, SCENARIOS[name], view);
    assert.ok(r.impactOk, 'impact frame');
    assert.ok(r.n >= (name === 'everything' && view === 'dtl' ? 5 : 8), 'tracked points: ' + r.n);
    assert.ok(r.onBall >= 0.8 * r.n, `points on the ball: ${r.onBall}/${r.n}`);
    assert.ok(Math.abs(r.dVla) < 2.5, 'launch angle error ' + r.dVla);
    if (view === 'dtl') assert.ok(Math.abs(r.dHla) < 1, 'direction error ' + r.dHla);
  });
}
