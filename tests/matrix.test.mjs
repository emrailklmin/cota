import test from 'node:test';
import assert from 'node:assert/strict';
import {crs3, dot3, mm, mv, inv, chol, eig3} from '../matrix.js';

const near = (a, b) => a.flat().forEach((x, i) => assert.ok(Math.abs(x - b.flat()[i]) < 1e-9, x + ' does not match ' + b.flat()[i]));
const A = [[4, 1, .5], [1, 3, -.2], [.5, -.2, 2]], I = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

test('a cross product is at right angles to both vectors', () => {
  const a = [1, 2, 3], b = [-2, .5, 4], c = crs3(a, b);
  near([dot3(a, c), dot3(b, c)], [0, 0]);
});

test('a matrix times its inverse is the identity, also when rows must be swapped', () => {
  near(mm(A, inv(A)), I);
  const swapped = [[0, 2, 0], [1, 0, 0], [0, 0, 4]];
  near(mm(swapped, inv(swapped)), I);
});

test('the Cholesky factor gives the matrix back', () => {
  const L = chol(A), Lt = L.map((_, i) => L.map(r => r[i]));
  near(mm(L, Lt), A);
});

test('eigenvectors keep their direction, largest value first', () => {
  const found = eig3(A);
  for (const {val, vec} of found) near(mv(A, vec), vec.map(v => v * val));
  assert.ok(found[0].val >= found[1].val && found[1].val >= found[2].val);
});
