// Makes the scans and objects of the courtyard example. The place does not exist: everything here is calculated.
//   node examples/courtyard/make.mjs <folder>
// writes the separate files, and courtyard-draft.cota with everything in place. examples/courtyard.cota is that draft, opened in
// Cota (which works out the measured ground from the laser distances) and saved again.
// Metres, x right, y forward, z up. The scans are coloured point clouds (PLY), the objects are glTF (GLB, y up).
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { packProject } from '../../store.js';

let seed = 7;
const rnd = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const between = (a, b) => a + (b - a) * rnd(), gauss = s => s * Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
const hash = (a, b, c = 0) => { let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c + 1, 1274126177); h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; };
const smooth = (x, y) => { const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g); return (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v; };
const SUN = [-.45, -.6, .66], lit = ([x, y, z]) => .52 + .55 * Math.max(0, x * SUN[0] + y * SUN[1] + z * SUN[2]);
const hex = h => [h >> 16 & 255, h >> 8 & 255, h & 255], mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t), dim = (c, f) => c.map(v => v * f);

// The uneven ground: a slope, bumps, a root lifting the paving by the tree and a hollow where water stands.
export const ground = (x, y) => .014 * y + .04 * Math.sin(x * 1.1 + .6) * Math.cos(y * .9) + .1 * Math.exp(-((x - 2.3) ** 2 + (y - 5.2) ** 2) / 1.3) - .11 * Math.exp(-((x - 6.4) ** 2 + (y - 3.3) ** 2) / 2.1);

function cloud() {
  const p = [];
  return { p, add: (x, y, z, c, noise = .004) => p.push([x + gauss(noise), y + gauss(noise), z + gauss(noise), ...c.map(v => Math.max(0, Math.min(255, v * between(.93, 1.07))))]) };
}
function ply(points) {
  const head = Buffer.from(`ply\nformat binary_little_endian 1.0\ncomment made-up courtyard, metres\nelement vertex ${points.length}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n`);
  const b = Buffer.alloc(points.length * 15);
  points.forEach((p, i) => { for (let k = 0; k < 3; k++) { b.writeFloatLE(p[k], i * 15 + k * 4); b[i * 15 + 12 + k] = p[3 + k]; } });
  return Buffer.concat([head, b]);
}

function makeGround() {
  const c = cloud(), S = .78, tones = [0xb9ab94, 0xa99a83, 0xc7baa3, 0x9d927f, 0xb5a38a].map(hex);
  for (let n = 0; n < 62000; n++) {
    const x = between(-.02, 10), y = between(-.9, 8), u = x / S, v = y / S; let a = 9, b = 9, id = 0;
    for (let i = Math.floor(u) - 1; i <= Math.floor(u) + 1; i++) for (let j = Math.floor(v) - 1; j <= Math.floor(v) + 1; j++) {   // irregular flagstones
      const d = Math.hypot(u - i - .15 - .7 * hash(i, j, 1), v - j - .15 - .7 * hash(i, j, 2)); if (d < a) { b = a; a = d; id = hash(i, j, 3); } else if (d < b) b = d;
    }
    const joint = b - a < .07, z = ground(x, y), nx = -(ground(x + .05, y) - z) / .05, ny = -(ground(x, y + .05) - z) / .05, l = Math.hypot(nx, ny, 1);
    const damp = Math.max(0, -z - .02) * 5, base = joint ? mix(hex(0x6f7a46), hex(0x7d6c52), smooth(x * 3, y * 3)) : mix(tones[id * 5 | 0], hex(0x8d8069), .5 * smooth(x * 5, y * 5));
    const shade = 1 - .3 * Math.exp(-(((x - 2.6) / 1.5) ** 2 + ((y - 5.7) / 1.4) ** 2));
    c.add(x, y, z - (joint ? .018 : 0) + (id - .5) * .012, dim(base, lit([nx / l, ny / l, 1 / l]) * (1 - .35 * Math.min(1, damp)) * shade), .003);
  }
  return c.p;
}

function makeHouse() {
  const c = cloud(), plaster = hex(0xd9a566), wood = hex(0x3f6b62), glass = hex(0x33424a), tile = hex(0xb4593a), light = lit([0, -1, 0]);
  const holes = [[4.35, 5.65, 0, 2.3, 'door'], [1.5, 2.6, .95, 2.25, 'window'], [7.35, 8.45, .95, 2.25, 'window']];
  for (let n = 0; n < 52000; n++) {
    const x = between(0, 10), z = between(ground(0, 8), 3.35), h = holes.find(([a, b, l, t]) => x > a && x < b && z > l && z < t);
    if (h) {
      const [a, b, l, t, kind] = h, u = (x - a) / (b - a), v = (z - l) / (t - l), frame = Math.min(u, 1 - u) < .06 || v > .95 || (kind === 'window' && v < .05);
      if (frame) c.add(x, 8.0, z, dim(hex(0xe9dcc3), light)); else if (kind === 'door') c.add(x, 8.12 + (Math.abs((u * 5) % 1 - .5) > .44 ? .02 : 0), z, dim(wood, light * (Math.abs((u * 5) % 1 - .5) > .44 ? .6 : .95)));
      else c.add(x, 8.14, z, dim(Math.abs(u - .5) < .03 || Math.abs(v - .5) < .025 ? hex(0xe9dcc3) : glass, light));
      continue;
    }
    const shutter = holes.slice(1).some(([a, b, l, t]) => z > l && z < t && ((x > a - .5 && x < a - .03) || (x < b + .5 && x > b + .03)));
    if (shutter) { const s = (z * 14) % 1; c.add(x, 7.94 - s * .02, z, dim(wood, light * (.75 + .35 * s))); continue; }
    const stone = z < .5 + .05 * smooth(x * 3, 1), worn = smooth(x * 1.3, z * 1.6), old = smooth(x * 6, z * 6);
    const eaves = 1 - .4 * Math.max(0, (z - 2.95) / .4);
    c.add(x, stone ? 7.96 : 8, z, dim(stone ? mix(hex(0x9b8e79), hex(0x786c5b), old) : mix(mix(plaster, hex(0xe8c48e), worn), hex(0xa77b4d), old > .8 ? .5 : 0), light * eaves));
  }
  for (let n = 0; n < 30000; n++) {   // roof tiles
    const x = between(-.25, 10.25), s = rnd(), w = (x / .2) % 1, up = Math.sin(Math.PI * Math.abs(w)), row = (s * 9) % 1, k = hash(Math.floor(x / .2), Math.floor(s * 9));
    c.add(x, 7.6 + s * 2.5, 3.32 + s * .95 + up * .055 + (1 - row) * .025, dim(mix(tile, hex(0xd08a5c), k), (.55 + .55 * up) * (row < .08 ? .65 : 1)));
  }
  return c.p;
}

function makeWalls() {
  const c = cloud(), tones = [0xa89b86, 0x8f8371, 0xbcae96, 0x9a8a72, 0x857c70].map(hex);
  const face = (from, to, normal, height, density = 5200, key = 0) => {   // rough stones with deep joints
    const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
    for (let n = 0; n < len * height * density * .46; n++) {
      const s = between(0, len), x = from[0] + (to[0] - from[0]) * s / len, y = from[1] + (to[1] - from[1]) * s / len, top = height + .05 * smooth(s * 3, key + 5), g = ground(Math.max(0, Math.min(10, x)), Math.max(0, y)), z = rnd() * top;
      const row = Math.floor(z / .21), long = .3 + .22 * hash(row, key, 4), u = s / long + hash(row, key, 5), i = Math.floor(u), fu = Math.min(u - i, 1 - u + i) * long, fz = Math.min(z % .21, .21 - z % .21), edge = Math.min(1, Math.min(fu, fz) / .035);
      const bulge = .045 * Math.sqrt(edge) + .02 * hash(i, row, key), t = tones[hash(i, row, key + 9) * 5 | 0], moss = z < .3 ? .35 * smooth(s * 4, z * 8) : 0;
      c.add(x + normal[0] * bulge, y + normal[1] * bulge, g + z, dim(mix(mix(t, hex(0x6d6558), .4 * smooth(s * 9, z * 9)), hex(0x66733f), moss), lit([normal[0], normal[1], .15]) * (.5 + .5 * edge)));
    }
  };
  const cap = (x0, x1, y0, y1, h, key) => { for (let n = 0; n < (x1 - x0) * (y1 - y0) * 5000; n++) { const x = between(x0, x1), y = between(y0, y1); c.add(x, y, ground(Math.max(0, Math.min(10, x)), Math.max(0, y)) + h + .03 * smooth(x * 5 + key, y * 5), dim(mix(tones[2], tones[1], smooth(x * 4, y * 4 + key)), 1.02)); } };
  face([0, 0], [0, 8], [1, 0], 1.45, 1900, 1); cap(-.32, .03, 0, 8, 1.47, 1);
  face([10, 0], [10, 8], [-1, 0], 1.45, 1900, 2); cap(9.97, 10.32, 0, 8, 1.47, 2);
  for (const [a, b, k] of [[-.32, 5.75, 3], [9.25, 10.32, 4]]) { face([a, -.3], [b, -.3], [0, -1], 1.05, 2100, k); face([a, 0], [b, 0], [0, 1], 1.05, 1500, k + 10); cap(a, b, -.32, .02, 1.07, k); }
  for (const [x, k] of [[5.75, 20], [8.75, 30]]) {   // gate posts
    const y0 = -.4, y1 = .1, X = x + .5;
    face([x, y0], [X, y0], [0, -1], 2.05, 3800, k); face([x, y1], [X, y1], [0, 1], 2.05, 3800, k + 1); face([x, y0], [x, y1], [-1, 0], 2.05, 3800, k + 2); face([X, y0], [X, y1], [1, 0], 2.05, 3800, k + 3); cap(x - .05, X + .05, y0 - .05, y1 + .05, 2.08, k);
  }
  return c.p;
}

function makePlants() {
  const c = cloud(), leaf = [0x7d8f63, 0x93a37a, 0x5f7350, 0xa9b592].map(hex), pink = [0xc92f75, 0xdf4f90, 0xa82464, 0xe77fae].map(hex), green = [0x4a6b3a, 0x5d7f45].map(hex), dark = [0x2f4a33, 0x3d5a3c, 0x26402d].map(hex);
  const limb = (a, b, r0, r1, n) => { for (let i = 0; i < n; i++) { const t = rnd(), w = 2 * Math.PI * rnd(), r = (r0 + (r1 - r0) * t) * (1 + .25 * Math.sin(w * 3 + t * 9)), wob = .05 * Math.sin(t * 8); c.add(a[0] + (b[0] - a[0]) * t + r * Math.cos(w) + wob, a[1] + (b[1] - a[1]) * t + r * Math.sin(w), a[2] + (b[2] - a[2]) * t, dim(mix(hex(0x6b5a47), hex(0x94826a), .5 + .5 * Math.sin(w * 6 + t * 20)), lit([Math.cos(w), Math.sin(w), 0]))); } };
  const blob = (x, y, z, rx, ry, rz, colours, n) => { for (let i = 0; i < n; i++) { const w = 2 * Math.PI * rnd(), q = between(-1, 1), s = Math.sqrt(1 - q * q), d = [s * Math.cos(w), s * Math.sin(w), q], r = Math.pow(rnd(), .22) * (.8 + .4 * smooth(d[0] * 4 + x * 9, d[1] * 4 + d[2] * 4 + y * 9)); c.add(x + d[0] * rx * r, y + d[1] * ry * r, z + d[2] * rz * r, dim(colours[rnd() * colours.length | 0], lit(d) * (.55 + .5 * r)), .015); } };
  const [x, y] = [2.3, 5.2], z = ground(x, y);   // olive tree
  limb([x, y, z - .05], [x + .12, y + .05, z + 1.25], .24, .15, 5200);
  for (const [dx, dy, h, r] of [[-.75, -.2, 2.35, .85], [.85, .1, 2.5, .95], [.05, .7, 2.6, .85], [.1, -.65, 2.45, .8], [.1, .05, 3.05, .9]]) { limb([x + .12, y + .05, z + 1.2], [x + dx, y + dy, z + h - .2], .1, .035, 1100); blob(x + dx, y + dy, z + h, r, r, r * .68, leaf, 6200); }
  for (const [px, pz, r] of [[9.55, .8, .42], [9.6, 1.45, .5], [9.4, 2.1, .58], [9.05, 2.7, .6], [8.35, 2.95, .42], [9.7, 2.75, .5]]) { blob(px, 7.72, pz, r, .3, r * .85, green, 900); blob(px, 7.66, pz, r * 1.06, .34, r * .92, pink, 2600); }   // bougainvillea
  for (const [cx, cy, h] of [[-1.3, 6.9, 5.2], [-1.6, 4.9, 4.5], [11.5, 6.4, 4.9]]) for (let i = 0; i < 6500; i++) { const t = rnd(), w = 2 * Math.PI * rnd(), r = .52 * Math.pow(Math.sin(Math.PI * Math.min(1, .12 + .88 * t)), .7) * (.8 + .3 * smooth(w * 3, t * 14)); c.add(cx + r * Math.cos(w), cy + r * Math.sin(w), .1 + t * h, dim(dark[rnd() * 3 | 0], .25 + lit([Math.cos(w), Math.sin(w), .2])), .02); }   // cypresses
  return c.p;
}

/* ---------- objects ---------- */
function model() {
  const parts = new Map();
  const put = (mat, quad) => { const m = parts.get(mat) || parts.set(mat, { p: [], n: [] }).get(mat), [a, b, c] = quad, u = b.map((v, i) => v - a[i]), v = c.map((q, i) => q - a[i]), n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n) || 1; for (const i of quad.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2]) { m.p.push(...quad[i]); m.n.push(...n.map(q => q / l)); } };
  const box = (mat, x, y, z, w, h, d) => { const [a, b, c, e, f, g] = [x - w / 2, x + w / 2, y, y + h, z - d / 2, z + d / 2]; put(mat, [[a, c, g], [b, c, g], [b, e, g], [a, e, g]]); put(mat, [[b, c, f], [a, c, f], [a, e, f], [b, e, f]]); put(mat, [[b, c, g], [b, c, f], [b, e, f], [b, e, g]]); put(mat, [[a, c, f], [a, c, g], [a, e, g], [a, e, f]]); put(mat, [[a, e, g], [b, e, g], [b, e, f], [a, e, f]]); put(mat, [[a, c, f], [b, c, f], [b, c, g], [a, c, g]]); };
  const tube = (mat, a, b, r, s = r, k = 10) => {   // from a to b, radius r to s
    const d = b.map((v, i) => v - a[i]), l = Math.hypot(...d), w = d.map(v => v / l), h = Math.abs(w[1]) < .9 ? [0, 1, 0] : [1, 0, 0], cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    let u = cross(h, w); const m = Math.hypot(...u); u = u.map(q => q / m); const v = cross(w, u), at = (c, R, i) => c.map((q, j) => q + R * (u[j] * Math.cos(2 * Math.PI * i / k) + v[j] * Math.sin(2 * Math.PI * i / k)));
    for (let i = 0; i < k; i++) { put(mat, [at(a, r, i), at(a, r, i + 1), at(b, s, i + 1), at(b, s, i)]); if (r) put(mat, [a, at(a, r, i + 1), at(a, r, i)]); if (s) put(mat, [b, at(b, s, i), at(b, s, i + 1)]); }
  };
  return { parts, box, tube };
}
function glb(parts, materials) {
  const views = [], accessors = [], prims = [], bufs = []; let at = 0;
  for (const [mat, m] of parts) {
    const ids = [m.p, m.n].map((a, k) => { const f = Buffer.from(new Float32Array(a).buffer), col = i => a.filter((_, j) => j % 3 === i); views.push({ buffer: 0, byteOffset: at, byteLength: f.length, target: 34962 }); accessors.push({ bufferView: views.length - 1, componentType: 5126, count: a.length / 3, type: 'VEC3', ...(k ? {} : { min: [0, 1, 2].map(i => col(i).reduce((p, q) => Math.min(p, Math.fround(q)), Infinity)), max: [0, 1, 2].map(i => col(i).reduce((p, q) => Math.max(p, Math.fround(q)), -Infinity)) }) }); bufs.push(f); at += f.length; return accessors.length - 1; });
    prims.push({ attributes: { POSITION: ids[0], NORMAL: ids[1] }, material: Object.keys(materials).indexOf(mat) });
  }
  const lin = h => hex(h).map(v => +Math.pow(v / 255, 2.2).toFixed(4));
  let json = Buffer.from(JSON.stringify({ asset: { version: '2.0', generator: 'Cota courtyard example' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: prims }], materials: Object.entries(materials).map(([name, m]) => ({ name, pbrMetallicRoughness: { baseColorFactor: [...lin(m.color), 1], metallicFactor: m.metal || 0, roughnessFactor: .7 }, ...(m.glow ? { emissiveFactor: lin(m.glow) } : {}) })), accessors, bufferViews: views, buffers: [{ byteLength: at }] }));
  json = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 32)]);
  const head = Buffer.alloc(20), mid = Buffer.alloc(8); head.write('glTF'); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + json.length + at, 8); head.writeUInt32LE(json.length, 12); head.write('JSON', 16); mid.writeUInt32LE(at, 0); mid.write('BIN\0', 4);
  return Buffer.concat([head, json, mid, ...bufs]);
}
const IRON = { iron: { color: 0x2b3134, metal: .3 } };
function gate() {   // two leaves, 2.45 m wide, bars rising to the middle
  const { parts, box, tube } = model(), W = 2.45, top = x => 1.45 + .4 * Math.cos(Math.PI * x / W);
  for (const s of [-1, 1]) {
    for (const x of [.03, W / 2 - .02]) box('iron', s * x, .04, 0, .045, top(x) - .04, .045);
    for (const y of [.12, .62, 1.12]) box('iron', s * W / 4, y, 0, W / 2 - .05, .04, .03);
    for (let i = 1; i < 10; i++) { const x = i * W / 20, h = top(x); tube('iron', [s * x, .12, 0], [s * x, h, 0], .011, .011, 8); tube('iron', [s * x, h, 0], [s * x, h + .11, 0], .026, 0, 6); }
    for (let i = 0; i < 12; i++) { const a = .03 + i * (W / 2 - .05) / 12, b = .03 + (i + 1) * (W / 2 - .05) / 12; tube('iron', [s * a, top(a) - .06, 0], [s * b, top(b) - .06, 0], .017, .017, 8); }
    for (let k = 0; k < 4; k++) for (let i = 0; i < 16; i++) { const f = j => [s * (.2 + k * .28 + .1 * Math.cos(j * Math.PI / 8)), .89 + .1 * Math.sin(j * Math.PI / 8), 0]; tube('iron', f(i), f(i + 1), .009, .009, 6); }   // rings
  }
  tube('brass', [.07, .95, -.05], [.07, .95, .05], .022); return glb(parts, { ...IRON, brass: { color: 0xc9973f, metal: .3 } });
}
function lantern() {   // 2.35 m, on a post
  const { parts, box, tube } = model();
  tube('iron', [0, 0, 0], [0, .1, 0], .15, .13, 16); tube('iron', [0, .1, 0], [0, .38, 0], .085, .05, 16); tube('iron', [0, .38, 0], [0, 1.78, 0], .035, .028, 14); tube('iron', [0, 1.0, 0], [0, 1.05, 0], .05, .05, 14); tube('iron', [0, 1.74, 0], [0, 1.82, 0], .05, .12, 14);
  tube('glass', [0, 1.83, 0], [0, 2.13, 0], .1, .145, 6); for (let i = 0; i < 6; i++) { const w = i * Math.PI / 3; tube('iron', [.107 * Math.cos(w), 1.82, .107 * Math.sin(w)], [.152 * Math.cos(w), 2.14, .152 * Math.sin(w)], .009, .009, 6); }
  tube('iron', [0, 2.13, 0], [0, 2.29, 0], .19, .03, 12); tube('iron', [0, 2.29, 0], [0, 2.35, 0], .018, .004, 8); return glb(parts, { ...IRON, glass: { color: 0xffd58a, glow: 0xffb545 } });
}
function bench() {   // 1.6 m
  const { parts, box, tube } = model();
  for (let i = 0; i < 4; i++) box('wood', 0, .43, -.17 + i * .115, 1.6, .035, .095);
  for (let i = 0; i < 3; i++) box('wood', 0, .56 + i * .125, -.235 - i * .025, 1.6, .1, .03);
  for (const s of [-.68, .68]) { box('iron', s, 0, .17, .045, .43, .045); box('iron', s, 0, -.23, .045, .43, .045); box('iron', s, .395, -.03, .04, .035, .44); tube('iron', [s, .43, -.24], [s, .95, -.32], .02); tube('iron', [s, .64, -.27], [s, .64, .18], .016); tube('iron', [s, .64, .17], [s, .42, .17], .016); }
  return glb(parts, { ...IRON, wood: { color: 0x9b6a3c } });
}

/* ---------- the project ---------- */
const FROM = [.5, .6];   // station A stands here. In Cota it is 0, 0
function project(files) {
  const mm = v => Math.round(v * 1000), at = (x, y) => ({ x: mm(x - FROM[0]), y: mm(y - FROM[1]), z: mm(ground(x, y)) });
  const scans = Object.entries(files).filter(([n]) => n.endsWith('.ply')).map(([name, data]) => ({ name, id: 'courtyard-' + name.replace(/\W+/g, '-'), count: +data.toString('latin1', 0, 200).match(/vertex (\d+)/)[1], size: data.length, defaultUnit: 'm',
    cunit: 'm', cup: 'z', corg: false, cverts: false, ccol: 'file', cramp: 'viridis', cshow: true, csize: 4, cOpacity: 100, cTilt: false, cScaleFit: false, pose: { x: mm(-FROM[0]), y: mm(-FROM[1]), z: 0, yaw: 0, pitch: 0, roll: 0, scale: 1 }, matches: [] }));
  const obj = (name, source, [w, d, h], x, y, yaw = 0, unit = 'm', up = 'y') => ({ id: 'courtyard-' + name.replace(/\W+/g, '-').toLowerCase(), file: 'courtyard-' + source.replace(/\W+/g, '-'), source, name, count: 0, size: files[source].length, unit, up, ...at(x, y), yaw, pitch: 0, roll: 0, w, d, h, color: null, opacity: 100, visible: true, locked: false });
  const L = [300, 300, 2350], B = [1600, 518, 951];
  const objects = [obj('Gate', 'gate.glb', [2451, 100, 1960], 7.5, -.15), ...[[3.75, 7.3], [6.25, 7.3], [5.45, .5], [9.55, .5], [.6, 1.7]].map(([x, y], i) => obj('Lantern ' + (i + 1), 'lantern.glb', L, x, y)),
    obj('Table', 'table.step', [2000, 1000, 750], 5.3, 4.9, 6, 'mm', 'z'), obj('Bench by the table', 'bench.glb', B, 5.2, 5.85, 6), obj('Bench by the table 2', 'bench.glb', B, 5.4, 3.95, 186), obj('Bench by the wall', 'bench.glb', B, .5, 3.3, 90)];
  // Two stations and 30 spots. The distances are what a laser would show.
  const st = { A: [.5, .6], B: [9, .6] }, spots = [];
  for (let r = 0; r < 5; r++) for (let c = 0; c < 6; c++) { const x = .75 + c * 1.7 + .35 * (hash(r, c, 7) - .5), y = 1.35 + r * 1.45 + .35 * (hash(r, c, 8) - .5); spots.push([String(spots.length + 1), x, y, mm(ground(x, y))]); }
  const dist = (s, [, x, y, z]) => +Math.hypot(mm(x) - mm(st[s][0]), mm(y) - mm(st[s][1]), z).toFixed(1);
  const net = { name: 'Uneven ground', gSurf: 2, gSt: 3, pids: {}, flip: {}, side: 'left', cur: 'A', sel: null, nextPt: spots.length + 1,
    nodes: [...Object.keys(st).map(id => ({ id, label: id, kind: 'station', z: 0 })), ...spots.map(([id, , , z]) => ({ id, label: id, kind: 'point', z }))], dists: [{ a: 'A', b: 'B', d: 8500 }, ...Object.keys(st).flatMap(s => spots.map(p => ({ a: s, b: p[0], d: dist(s, p) })))] };
  const group = (id, name, color, surface) => ({ id, name, color, visible: true, surface, alpha: 1 });
  return { id: 'example-courtyard', title: 'Courtyard', by: '', for: '', notes: 'A made-up place, to show what Cota can do.', unit: 'mm', updated: 1, points: [], edges: [], faces: [], dists: [], active: 2, groups: [group(2, 'Uneven ground', '#c2742a', 'heightmap'), group(3, 'Laser stations', '#6d3fd6', 'none')], nets: [net], netCur: 0, scans, objects };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const out = process.argv[2]; if (!out) throw Error('Say which folder to write to.');
  mkdirSync(out, { recursive: true });
  const files = { 'ground.ply': ply(makeGround()), 'house.ply': ply(makeHouse()), 'stone walls.ply': ply(makeWalls()), 'olive tree and flowers.ply': ply(makePlants()), 'gate.glb': gate(), 'lantern.glb': lantern(), 'bench.glb': bench(), 'table.step': readFileSync(new URL('../GenericTable_1x2m.step', import.meta.url)) };
  for (const [name, data] of Object.entries(files)) { writeFileSync(out + '/' + name, data); console.log(name, name.endsWith('ply') ? data.toString('latin1', 0, 200).match(/vertex (\d+)/)[1] + ' points' : '', (data.length / 1024 | 0) + ' KB'); }
  const byId = id => Object.entries(files).find(([n]) => 'courtyard-' + n.replace(/\W+/g, '-') === id), { blob, missing } = await packProject(project(files), async id => new File([byId(id)[1]], byId(id)[0]));
  if (missing.length) throw Error('Missing: ' + missing); writeFileSync(out + '/courtyard-draft.cota', Buffer.from(await blob.arrayBuffer())); console.log('courtyard-draft.cota', (blob.size / 1024 | 0) + ' KB');
}
