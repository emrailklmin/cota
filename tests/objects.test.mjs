import test from 'node:test';
import assert from 'node:assert/strict';
import { outermost, pinSpot, fitPins, spotOf, familyOf, carry, placeAt, standOn, resize, swapUp, boundsOf, toWorld, cornersOf, filesOf } from '../objects.js';
import { cleanProject, contentOf, packProject, readProject, hasData } from '../store.js';
import { mergeProject } from '../merge.js';
const near = (a, b, t = 1e-9) => [].concat(a).forEach((v, i) => assert.ok(Math.abs(v - [].concat(b)[i]) < t, `${a} is not ${b}`));
const object = (over = {}) => ({ id: 'o1', file: 'f1', source: 'chair.glb', name: 'Chair', count: 12, size: 3, unit: 'm', up: 'y', x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, w: 400, d: 600, h: 900, color: null, opacity: 100, visible: true, locked: false, ...over });
const project = (over = {}) => ({ id: 'p1', title: 'Room', by: '', for: '', notes: '', unit: 'mm', edges: [], faces: [], dists: [], active: 1, groups: [{ id: 1, name: 'Object 1', color: '#000', visible: true, surface: 'hull', alpha: 1 }], points: [], ...over });

test('any corner of a turned object lands exactly on a measured point', () => {
  const o = object({ yaw: 30 }), p = { x: 1000, y: 2000, z: 50 };
  placeAt(o, p, 'front left'); near(toWorld(o, [-200, -300, 0]), [1000, 2000, 50]);
  placeAt(o, p, 'back right'); near(toWorld(o, [200, 300, 0]), [1000, 2000, 50]);
  placeAt(o, p); near([o.x, o.y, o.z], [1000, 2000, 50]);
});
test('turning, bounds and standing on the floor', () => {
  const o = object({ yaw: 90, x: 100 }); let b = boundsOf(o); near(b.min, [-200, -200, 0]); near(b.max, [400, 200, 900]);
  o.roll = 25; o.z = 500; standOn(o); near(boundsOf(o).min[2], 0); assert.equal(cornersOf(o).length, 8);
});
test('resizing keeps proportions only when asked, and refuses nonsense', () => {
  const o = object(); assert.ok(resize(o, 'h', 1800, true)); near([o.w, o.d, o.h], [800, 1200, 1800]);
  resize(o, 'w', 500, false); near([o.w, o.d, o.h], [500, 1200, 1800]);
  for (const v of [0, -5, NaN]) assert.equal(resize(o, 'w', v, true), false); near(o.w, 500);
  swapUp(o); assert.equal(o.up, 'z'); near([o.d, o.h], [1800, 1200]);
});
test('a project file carries the objects and each original once', async () => {
  const p = cleanProject(project({ objects: [object(), object({ id: 'o2', name: 'Chair 2', x: 900 })] })); assert.ok(hasData(p));
  let asked = 0; const { blob, missing } = await packProject(p, async () => { asked++; return new Blob(['glb']); });
  assert.equal(asked, 1); assert.deepEqual(missing, []);
  const r = await readProject(blob); assert.equal(contentOf(r.project), contentOf(p)); assert.equal(await r.scans.get('f1').text(), 'glb'); assert.equal(r.scans.get('f1').name, 'chair.glb');
  assert.throws(() => cleanProject(project({ objects: [object({ w: null })] })), /3D objects/); assert.throws(() => cleanProject(project({ objects: [object(), object()] })), /repeated/);
});
test('merging converts units, renames copies and leaves the open project alone', () => {
  const a = project({ objects: [object()] }), before = JSON.stringify(a.objects[0]), b = project({ id: 'p2', unit: 'm', objects: [object({ x: 1, w: .4, d: .6, h: .9 }), object({ id: 'o2', name: 'Table', w: 1, d: 1, h: 1 })] });
  const files = mergeProject(a, b); assert.equal(JSON.stringify(a.objects[0]), before);
  assert.deepEqual(a.objects.map(o => o.name), ['Chair', 'Chair 2', 'Table']); near([a.objects[1].x, a.objects[1].w], [1000, 400]);
  assert.equal(files.length, 1); assert.equal(a.objects[1].file, files[0][1]); assert.equal(new Set(a.objects.map(o => o.id)).size, 3); assert.deepEqual([...filesOf(a).keys()], ['f1', files[0][1]]);
});

test('something on a table follows it when it is moved, turned, tilted or resized', () => {
  const table = object({ id: 't', x: 100, y: 50, w: 2000, d: 1000, h: 950, yaw: 20 }), lamp = object({ id: 'l', joined: 't', yaw: 5, w: 100, d: 100, h: 300 });
  placeAt(lamp, spotOf(table, 'top back right')); const was = structuredClone(table), start = structuredClone(lamp);
  const step = f => { const before = structuredClone(table); f(table); carry(lamp, before, table); const s = spotOf(table, 'top back right'); near([lamp.x, lamp.y, lamp.z], [s.x, s.y, s.z], 1e-6); };
  step(o => { o.x = 900; o.y = -300; o.z = 40; }); step(o => { o.yaw = 110; }); near(lamp.yaw, 95, 1e-5);
  step(o => { o.h = 700; o.w = 1500; }); step(o => { o.roll = 30; o.pitch = -15; }); step(o => { o.pitch = 90; });
  step(o => Object.assign(o, was)); near([lamp.x, lamp.y, lamp.z, lamp.yaw, lamp.pitch, lamp.roll], [start.x, start.y, start.z, 5, 0, 0], 1e-4);
});
test('who moves along: joined objects and theirs, but not locked ones, and never in a circle', () => {
  const list = [object({ id: 'a' }), object({ id: 'b', joined: 'a' }), object({ id: 'c', joined: 'b' }), object({ id: 'd', joined: 'a', locked: true }), object({ id: 'e', joined: 'd' })];
  assert.deepEqual(familyOf(list[0], list).map(o => o.id), ['b', 'c']);
  const loop = cleanProject(project({ objects: [object({ id: 'a', joined: 'b' }), object({ id: 'b', joined: 'a' }), object({ id: 'c', joined: 'gone' }), object({ id: 'd', joined: 'c' })] })).objects;
  assert.deepEqual(loop.map(o => o.joined), [undefined, 'a', undefined, 'c']);
  const a = project({ objects: [] }), m = mergeProject(a, project({ id: 'q', objects: list })); assert.ok(m); assert.equal(a.objects[2].joined, a.objects[1].id); assert.notEqual(a.objects[1].id, 'b');
});

const spots = [[-.5, -.5, 0], [.5, -.5, 0], [.5, .5, 1], [-.5, .5, 1]];
const measured = (truth, n = 4) => spots.slice(0, n).map(at => ({ at, target: pinSpot(truth, at) }));
test('two matched points place and turn an upright object, and only change its size when asked', () => {
  const truth = object({ x: 3000, y: -500, z: 20, yaw: 137, w: 440, d: 660, h: 990 });
  const cad = object(), r = fitPins(cad, measured(truth, 2)); near(r, 1.1); near([cad.w, cad.d, cad.h], [400, 600, 900]); near(cad.yaw, 137);
  const mid = o => [0, 1, 2].map(k => (pinSpot(o, spots[0])[k] + pinSpot(o, spots[1])[k]) / 2); near(mid(cad), mid(truth), 1e-6);
  const scan = object(); near(fitPins(scan, measured(truth, 2), { size: true }), 1.1);
  near(['x', 'y', 'z', 'yaw', 'w', 'd', 'h'].map(k => scan[k]), ['x', 'y', 'z', 'yaw', 'w', 'd', 'h'].map(k => truth[k]), 1e-6);
});
test('three or more points also find a lean, and an object keeps the tilt it has otherwise', () => {
  const truth = object({ x: 100, y: 200, z: 300, yaw: -40, pitch: 12, roll: -25, w: 380, d: 570, h: 855 }), o = object();
  near(fitPins(o, measured(truth), { size: true, lean: true }), .95); for (const at of spots) near(pinSpot(o, at), pinSpot(truth, at), 1e-6);
  const tilted = object({ pitch: 12, roll: -25 }); fitPins(tilted, measured(truth), { size: true }); near([tilted.yaw, tilted.pitch, tilted.roll, tilted.w], [-40, 12, -25, 380], 1e-6);
  const one = object({ yaw: 15 }); assert.equal(fitPins(one, measured(truth, 1), { size: true }), null); near(pinSpot(one, spots[0]), pinSpot(truth, spots[0])); near([one.yaw, one.w], [15, 400]);
});
test('points that cannot tell the direction or tilt are refused and nothing moves', () => {
  const o = object(), was = structuredClone(o), up = [[0, 0, 0], [0, 0, 1]], row = [[-.5, 0, 0], [0, 0, 0], [.5, 0, 0]], on = l => l.map(at => ({ at, target: pinSpot(o, at) }));
  assert.throws(() => fitPins(o, on(up), { size: true }), /above each other/); assert.throws(() => fitPins(o, on(row), { lean: true }), /one line/);
  assert.throws(() => fitPins(o, on(row.slice(0, 2)), { lean: true }), /Three points/); assert.throws(() => fitPins(o, [])); assert.deepEqual(o, was);
});
test('matched spots stay on the object when it is stood up, and follow into files and merges', () => {
  const o = object({ pins: [{ at: [.5, -.5, 1], pid: 2 }, { at: [0, .1, .2], pid: 99 }, { at: 'x' }] }), before = structuredClone(o.pins.slice(0, 2)); o.pins.length = 2;
  swapUp(o); swapUp(o); o.pins.forEach((p, i) => near(p.at, before[i].at)); o.pins.push({ at: 'x' });
  const p = cleanProject(project({ points: [{ id: 2, g: 1, label: 'A', x: 0, y: 0, z: 0 }], objects: [o] })); assert.deepEqual(p.objects[0].pins.map(t => t.pid), [2, null]);
  const a = project({ points: [{ id: 7, g: 1, label: 'Z', x: 0, y: 0, z: 0 }] }); mergeProject(a, p); assert.deepEqual(a.objects[0].pins.map(t => t.pid), [9, null]); assert.equal(a.points[1].id, 9);
});

test('of several selected objects, only those that do not follow another are moved', () => {
  const list = [object({ id: 'a' }), object({ id: 'b', joined: 'a' }), object({ id: 'c', joined: 'b' }), object({ id: 'd' }), object({ id: 'e', joined: 'd', locked: true })];
  assert.deepEqual(outermost(list.slice(0, 4), list).map(o => o.id), ['a', 'd']); assert.deepEqual(outermost([list[1], list[2]], list).map(o => o.id), ['b']);
  assert.deepEqual(outermost([list[3], list[4]], list).map(o => o.id), ['d', 'e']);
});
