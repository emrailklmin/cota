import test from 'node:test';
import assert from 'node:assert/strict';
import { fitWall, fitFacing, combine, suspect } from '../calibrate.js';
const near = (a, b, t) => assert.ok(Math.abs(a - b) < t, `${a} is not ${b}`);
// off = what must be added, side = beam passing beside the axis, foot = where the tripod stands along the wall
const wall = ({ off, depth = 1000, foot = 2000, side = 0, up = 0, n = 9, step = 500, err = () => 0 }) =>
  Array.from({ length: n }, (_, i) => ({ x: i * step, r: Math.sqrt(depth ** 2 + (i * step - foot) ** 2 + up ** 2 - side ** 2) - off + err(i) }));

test('the wall test finds the offset wherever the tripod stands', () => {
  for (const off of [-85, 0, 62.4, 140]) for (const foot of [1700, 2000, 2450]) {
    const f = fitWall(wall({ off, foot })); near(f.offset, off, 1e-4); near(f.foot, foot, 1e-3); near(f.rms, 0, 1e-4);
  }
});
test('a beam beside the axis and marks above the laser do not disturb it', () => near(fitWall(wall({ off: 50, side: 15, up: 40 })).offset, 50, 1e-4));
test('realistic errors stay within the stated uncertainty', () => {
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, g = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(6.283185 * rnd());
  let inside = 0; for (let k = 0; k < 300; k++) { const f = fitWall(wall({ off: 60, err: () => 1.4 * g() })); if (Math.abs(f.offset - 60) < 2 * f.sigma) inside++; }
  assert.ok(inside > 270, inside + ' of 300');
});
test('a wrong mark shows up, and poor setups are reported', () => {
  const s = wall({ off: 60 }); s[6].r += 40; const f = fitWall(s);
  assert.equal(f.res.map(Math.abs).indexOf(Math.max(...f.res.map(Math.abs))), 6); assert.ok(f.rms > 5);
  assert.ok(fitWall(wall({ off: 60, depth: 3000 })).sigma > 3 * fitWall(wall({ off: 60 })).sigma);
  assert.match(fitWall(wall({ off: 0, n: 4 })).error, /at least 5/);
  assert.ok(fitWall(Array.from({ length: 6 }, () => ({ x: 0, r: 1000 }))).error);
});
test('facing walls, and both tests together', () => {
  near(fitFacing(4000, [[1800, 2080]]).offset, 60, 1e-9);
  const two = fitFacing(1000, [[380, 500], [578, 300]]); near(two.offset, 60.5, 1e-9); near(two.gap, 2, 1e-9); assert.ok(two.sigma < fitFacing(1000, [[380, 500]]).sigma);
  const c = combine({ offset: 61, sigma: 1.5 }, { offset: 60, sigma: 1.3 }); assert.ok(c.agree && c.offset > 60 && c.offset < 61 && c.sigma < 1.3);
  assert.equal(combine({ offset: 80, sigma: 1.5 }, { offset: 60, sigma: 1.3 }).agree, false);
});

test('the wrong mark is named, wherever it is', () => {
  const small = i => [.8, -1, .4, -.6, 1.1, -.3, .9, -.8, .2][i];
  for (let k = 0; k < 9; k++) { const s = wall({ off: 60, err: small }); s[k].r += 40; assert.equal(suspect(s), k); }
  assert.equal(suspect(wall({ off: 60, err: small })), -1);
});
