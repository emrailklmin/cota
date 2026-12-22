import test from 'node:test';
import assert from 'node:assert/strict';
import { makeHistory } from '../history.js';
const T = (o = {}) => JSON.stringify({ id: 'p', points: [], active: 1, updated: 0, ...o });

test('undo and redo walk through every change, and a new change ends redo', () => {
  const h = makeHistory(), [a, b, c, d] = [T(), T({ title: 'b' }), T({ title: 'c' }), T({ title: 'd' })];
  h.start('p', a); h.note('p', b); h.note('p', c);
  assert.equal(h.undo(), b); assert.equal(h.undo(), a); assert.equal(h.undo(), null); assert.equal(h.redo(), b); assert.equal(h.redo(), c); assert.equal(h.redo(), null);
  h.undo(); h.note('p', d); assert.equal(h.canRedo, false); assert.equal(h.undo(), b);
});
test('typing in one field is one step until you pause or go to another field', () => {
  const h = makeHistory(), f = {}, g = {}; h.start('p', T());
  h.note('p', T({ title: 'S' }), f, 0); h.note('p', T({ title: 'Sh' }), f, 500); h.note('p', T({ title: 'She' }), f, 1000); h.note('p', T({ title: 'She', by: 'M' }), g, 1200); h.note('p', T({ title: 'Shed', by: 'M' }), f, 9000);
  assert.equal(h.undo(), T({ title: 'She', by: 'M' })); assert.equal(h.undo(), T({ title: 'She' })); assert.equal(h.undo(), T()); assert.equal(h.canUndo, false);
});
test('looking around is not a step and does not end redo; another project starts afresh', () => {
  const h = makeHistory(); h.start('p', T()); h.note('p', T({ active: 2 })); assert.equal(h.canUndo, false);
  h.note('p', T({ title: 'x' })); h.undo(); h.note('p', T({ active: 3, updated: 5 })); assert.equal(h.canRedo, true);
  h.note('q', T({ id: 'q' })); assert.equal(h.canUndo || h.canRedo, false);
});
test('a long history drops the oldest steps', () => {
  const h = makeHistory({ steps: 3 }); h.start('p', T()); for (let i = 1; i < 9; i++) h.note('p', T({ title: String(i) }));
  let n = 0; while (h.undo()) n++; assert.equal(n, 3);
});
