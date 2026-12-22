// 3D objects placed among the measurements. An object keeps its original file; everything you change is numbers in the project:
// {id, file, name, count, size, unit, up, x, y, z, yaw, pitch, roll, w, d, h, color, opacity, visible, locked, joined, pins, fitSize, lean}
// x, y, z is the middle of its underside. w, d, h is its real size along its own axes. Lengths in project units, angles in degrees.
// joined is the id of the object it moves together with, if any.
// pins are spots on the object and the measured points they belong to: {at, pid}. at is a fraction of width, depth and height, so it survives a resize.
import { register, rotation } from './registration.js';

export const LENGTHS = ['x', 'y', 'z', 'w', 'd', 'h'], ANGLES = ['yaw', 'pitch', 'roll'];
// Spots of the underside that can be put on a measured point, as fractions of width and depth from the middle.
export const ANCHORS = { middle: [0, 0], 'front left': [-.5, -.5], 'front right': [.5, -.5], 'back left': [-.5, .5], 'back right': [.5, .5] };

export const toWorld = (o, [x, y, z], R = rotation(o)) => [o.x + R[0] * x + R[1] * y + R[2] * z, o.y + R[3] * x + R[4] * y + R[5] * z, o.z + R[6] * x + R[7] * y + R[8] * z];
export const cornersOf = o => [0, 1].flatMap(k => Object.values(ANCHORS).slice(1).map(([a, b]) => toWorld(o, [a * o.w, b * o.d, k * o.h])));
export function boundsOf(o) {
  const c = cornersOf(o), pick = f => [0, 1, 2].map(k => f(...c.map(p => p[k])));
  return { min: pick(Math.min), max: pick(Math.max) };
}
// Puts one spot of the underside exactly on a point.
export function placeAt(o, point, anchor = 'middle') {
  const [a, b] = ANCHORS[anchor], at = toWorld({ ...o, x: 0, y: 0, z: 0 }, [a * o.w, b * o.d, 0]);
  o.x = point.x - at[0]; o.y = point.y - at[1]; o.z = point.z - at[2];
}
// A spot on another object to put something on: 'top middle', 'bottom front left'…
export const SPOTS = ['top', 'bottom'].flatMap(level => Object.keys(ANCHORS).map(k => level + ' ' + k));
export function spotOf(o, spot) {
  const i = spot.indexOf(' '), [a, b] = ANCHORS[spot.slice(i + 1)], [x, y, z] = toWorld(o, [a * o.w, b * o.d, spot.slice(0, i) === 'top' ? o.h : 0]);
  return { x, y, z };
}
// Objects that move along with o: joined to it, or to one of those, parents first. A locked one stays where it is.
export function familyOf(o, list) {
  const out = [], seen = new Set([o.id]);
  for (let at = [o]; at.length;) at = list.filter(x => !seen.has(x.id) && !x.locked && at.some(p => p.id === x.joined)).map(x => { seen.add(x.id); out.push(x); return x; });
  return out;
}
// Of the chosen objects, those that do not already move along with another chosen one.
export const outermost = (chosen, list) => chosen.filter(o => !chosen.some(p => p !== o && familyOf(p, list).includes(o)));
// Keeps c on the same spot of its parent after the parent went from `was` to `now`: moved, turned, tilted or resized.
export function carry(c, was, now) {
  const A = rotation(was), B = rotation(now), C = rotation(c), v = [c.x - was.x, c.y - was.y, c.z - was.z];
  const local = [0, 1, 2].map(k => (A[k] * v[0] + A[k + 3] * v[1] + A[k + 6] * v[2]) * (was['wdh'[k]] > 0 ? now['wdh'[k]] / was['wdh'[k]] : 1));
  [c.x, c.y, c.z] = toWorld(now, local, B);
  if (ANGLES.every(k => was[k] === now[k])) return;
  const mul = (P, Q) => P.map((_, i) => [0, 1, 2].reduce((s, k) => s + P[3 * Math.floor(i / 3) + k] * Q[3 * k + i % 3], 0)), T = A.map((_, i) => A[3 * (i % 3) + Math.floor(i / 3)]), R = mul(mul(B, T), C);
  const deg = 180 / Math.PI, clean = x => +(x * deg).toFixed(6) + 0, level = Math.abs(R[6]) > 1 - 1e-12;
  c.pitch = clean(Math.asin(Math.max(-1, Math.min(1, -R[6]))));
  c.yaw = clean(level ? Math.atan2(-R[1], R[4]) : Math.atan2(R[3], R[0])); c.roll = level ? 0 : clean(Math.atan2(R[7], R[8]));
}
export const pinSpot = (o, at) => toWorld(o, [at[0] * o.w, at[1] * o.d, at[2] * o.h]);
// Moves and turns o so that its spots land on the measured points as well as they can. pairs: [{at, target: [x, y, z]}].
// size: the measurements also decide how big it is, in the same proportions. lean: it may tilt; otherwise it keeps the tilt it has.
// Returns how many times bigger the measurements make it, or null when they cannot tell. Nothing changes if it fails.
export function fitPins(o, pairs, { size = false, lean = false } = {}) {
  if (!pairs.length) throw Error('Pick a spot on the object first.');
  if (pairs.length === 1) {
    const p = pinSpot(o, pairs[0].at);['x', 'y', 'z'].forEach((k, i) => o[k] += pairs[0].target[i] - p[i]);
    return null;
  }
  if (lean && pairs.length < 3) throw Error('Three points are needed when it may lean.');
  const T = lean ? null : { ...o, x: 0, y: 0, z: 0, yaw: 0 }, list = pairs.map(({ at, target }) => { const v = [at[0] * o.w, at[1] * o.d, at[2] * o.h]; return { source: T ? toWorld(T, v) : v, target }; });
  const spread = (key, n) => Math.max(...list.flatMap(a => list.map(b => Math.hypot(...a[key].slice(0, n).map((v, i) => v - b[key][i])))));
  for (const key of ['source', 'target']) {
    const all = spread(key, 3);
    if (!(all > 0)) throw Error('Those points are all in the same place.');
    if (!lean && spread(key, 2) < all * .05) throw Error('Those points are straight above each other, so they don’t show which way it faces. Add one further to the side.');
    if (lean) {   // how far the points are from being on one line
      const [a, b] = list.flatMap(p => list.map(q => [p[key], q[key]])).reduce((m, x) => Math.hypot(...x[0].map((v, i) => v - x[1][i])) > Math.hypot(...m[0].map((v, i) => v - m[1][i])) ? x : m);
      const u = b.map((v, i) => (v - a[i]) / all), off = Math.max(...list.map(p => { const v = p[key].map((x, i) => x - a[i]), t = v.reduce((s, x, i) => s + x * u[i], 0); return Math.sqrt(Math.max(0, v.reduce((s, x) => s + x * x, 0) - t * t)); }));
      if (off < all * .03) throw Error('Those points are almost in one line, so they don’t show the tilt. Add one to the side.');
    }
  }
  const pose = register(list, { tilt: lean, rescale: size }), ratio = size ? pose.scale : register(list, { tilt: lean, rescale: true }).scale;
  Object.assign(o, { x: pose.x, y: pose.y, z: pose.z, yaw: pose.yaw }, lean ? { pitch: pose.pitch, roll: pose.roll } : {});
  if (size) for (const k of ['w', 'd', 'h']) o[k] *= pose.scale;
  return ratio;
}
// Lowers or lifts it until its lowest corner is at height z.
export function standOn(o, z = 0) { o.z += z - boundsOf(o).min[2]; }
export function resize(o, key, value, keep) {
  if (!(value > 0) || !(o[key] > 0)) return false;
  const f = value / o[key];
  for (const k of keep ? ['w', 'd', 'h'] : [key]) o[k] *= f;
  return true;
}
// The file has the other axis pointing up: depth and height change places.
export function swapUp(o) { for (const p of o.pins || []) { const [x, y, z] = p.at; p.at = o.up === 'y' ? [x, z - .5, .5 - y] : [x, .5 - z, y + .5]; } o.up = o.up === 'y' ? 'z' : 'y';[o.d, o.h] = [o.h, o.d]; }
export function scaleObjects(list, f) { for (const o of list || []) for (const k of LENGTHS) o[k] *= f; }
export function checkObjects(list, points) {
  if (!Array.isArray(list) || list.some(o => typeof o?.id !== 'string' || typeof o.file !== 'string' || ![...LENGTHS, ...ANGLES].every(k => Number.isFinite(o[k])) || !['w', 'd', 'h'].every(k => o[k] >= 0)))
    throw Error('The project file is damaged: its 3D objects cannot be read.');
  for (const o of list) if (o.pins) {
    o.pins = Array.isArray(o.pins) ? o.pins.filter(p => Array.isArray(p?.at) && p.at.length === 3 && p.at.every(Number.isFinite)) : [];
    if (points) for (const p of o.pins) if (!points.some(q => q.id === p.pid)) p.pid = null;   // that point was deleted
  }
  const ids = new Set();
  for (const o of list) { if (ids.has(o.id)) throw Error('The project file is damaged: its 3D objects have repeated ids.'); ids.add(o.id); o.name = String(o.name ?? 'Object'); }
  for (const o of list) if (o.joined != null) {   // no links to nowhere, and none in a circle
    const seen = new Set([o.id]); let p = o;
    while (p?.joined != null && !seen.has(p.joined)) { seen.add(p.joined); p = list.find(x => x.id === p.joined); }
    if (!p || p.joined != null) delete o.joined;
  }
}
// Every stored file a project needs, once each: scans and the originals of its 3D objects.
export function filesOf(project) {
  const out = new Map((project.scans || []).map(m => [m.id, m.name]));
  for (const o of project.objects || []) if (!out.has(o.file)) out.set(o.file, o.source || o.name);
  return out;
}
