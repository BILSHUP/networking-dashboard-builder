// Detector on the harder synthetic conditions (see HARD in bench-detect.mjs): locks in what the tracker
// already handles. The full scored table, including the ones it does not handle yet, is:
//   node golf-tests/bench-detect.mjs --hard
import test from 'node:test';
import assert from 'node:assert/strict';
import { HARD, runScenario, scoreRow } from './bench-detect.mjs';

// [scenario, view, minimum score 0-100]
const CASES = [
  ['dark ball', 'dtl', 90], ['clouds', 'dtl', 90], ['windy trees', 'dtl', 85], ['birds', 'dtl', 90],
  ['dropped frames', 'dtl', 90], ['jpeg q40', 'dtl', 90], ['low light', 'dtl', 85], ['long blur', 'dtl', 70],
  ['windy trees', 'faceon', 90], ['birds', 'faceon', 90], ['jpeg q40', 'faceon', 90], ['low light', 'faceon', 65],
];

for (const [name, view, min] of CASES) {
  test(`hard footage: ${name} (${view})`, () => {
    const r = runScenario(name, HARD[name], view, 11);
    const s = scoreRow(r);
    assert.ok(r.impactOk, 'impact frame');
    assert.ok(s >= min, `score ${s.toFixed(1)} < ${min} (${r.onBall}/${r.n} on the ball of ${r.truthN} visible, dVLA ${r.dVla.toFixed(1)})`);
  });
}
