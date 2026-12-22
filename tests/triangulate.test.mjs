import test from 'node:test';
import assert from 'node:assert/strict';
import {delaunay2, heightTris, alphaTris} from '../triangulate.js';

const point = (id, x, y, z = 0) => ({id, x, y, z});
const area = ([a, b, c]) => Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;

test('a regular grid is covered exactly once', () => {
  const pts = Array.from({length: 16}, (_, i) => point(i + 1, i % 4, Math.floor(i / 4), i));
  const tris = heightTris({alpha: 1}, pts);
  const total = tris.reduce((sum, t) => sum + area(t.map(id => pts[id - 1])), 0);
  assert.ok(Math.abs(total - 9) < 1e-9, 'area ' + total);
});

test('fewer than three points give no surface', () => {
  assert.deepEqual(delaunay2([[0, 0], [1, 1]]), []);
  assert.deepEqual(heightTris({alpha: 1}, [point(1, 0, 0)]), []);
});

test('a lower alpha leaves out long triangles', () => {
  const pts = [point(1, 0, 0), point(2, 1, 0), point(3, 0, 1), point(4, 20, 20)];
  assert.ok(heightTris({alpha: 1}, pts).flat().includes(4));
  assert.deepEqual(heightTris({alpha: .2}, pts).map(t => t.sort()), [[1, 2, 3]]);
});

test('a box gets a closed surface, although its corners lie on one sphere', () => {
  const pts = Array.from({length: 8}, (_, i) => point(i + 10, i & 1, i >> 1 & 1, i >> 2));
  const edges = new Map();
  for (const t of alphaTris({alpha: 1.5}, pts)) for (let i = 0; i < 3; i++) {
    const key = [t[i], t[(i + 1) % 3]].sort().join('-');
    edges.set(key, (edges.get(key) || 0) + 1);
  }
  assert.ok(edges.size >= 18);
  assert.ok([...edges.values()].every(n => n % 2 === 0));
});
