// Merging: whole projects into each other, and scans onto each other.
import { scaleCalibration } from './survey.js';
import { identityPose, movePoint, register, rotation } from './registration.js';
import { newId } from './store.js';
import { scaleObjects } from './objects.js';

export const FACTOR = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };

export function scaleScanMeta(m, f) {
  for (const k of ['x', 'y', 'z']) m.pose[k] *= f;
  if (m.M) m.M = m.M.map(v => v * f);
  if (m.origin) m.origin = m.origin.map(v => v * f);
  for (const p of m.pairs || []) p.d *= f;
}
// Everything except the scans, which the app rescales together with their drawn layers.
export function scaleMeasurements(o, f) {
  for (const t of [o.net, ...(o.nets || [])]) {
    if (!t) continue;
    scaleCalibration(t.cal, f);
    for (const n of t.nodes) if (n.z != null) n.z *= f;
    for (const e of t.dists) e.d *= f;
  }
  for (const d of o.dists) d.d *= f;
  for (const p of o.points) { p.x *= f; p.y *= f; p.z *= f; }
}

// Adds a copy of `from` to `into`. Every id is renumbered, lengths are converted, and nothing already in `into` changes.
// Returns [old scan id, new scan id] pairs so the caller can copy the scan files.
export function mergeProject(into, from) {
  const o = structuredClone(from), f = FACTOR[o.unit] / FACTOR[into.unit], scanIds = new Map();
  if (f !== 1) { scaleMeasurements(o, f); for (const m of o.scans || []) scaleScanMeta(m, f); scaleObjects(o.objects, f); }
  const top = list => Math.max(0, ...list);
  const p0 = top([...into.points.map(p => p.id), ...(into.nets || []).flatMap(n => Object.values(n.pids)), ...(into.scans || []).flatMap(m => m.matches.map(t => t.pid || 0)), ...(into.objects || []).flatMap(x => (x.pins || []).map(t => t.pid || 0))]);
  const g0 = top(into.groups.map(g => g.id)), names = new Set(into.groups.map(g => g.name));
  const pid = id => id + p0, gid = id => id == null ? null : id + g0;
  const nets = (o.nets || []).filter(n => n.dists.length || Object.keys(n.pids).length);
  const surveyGroups = new Set(nets.flatMap(n => [n.gSurf, n.gSt])), used = new Set(o.points.map(p => p.g));
  for (const g of o.groups) {
    if (!used.has(g.id) && !surveyGroups.has(g.id)) continue;
    let name = g.name;
    if (names.has(name)) { const base = o.title && !name.includes(o.title) ? `${o.title}: ${name}` : name; name = base; for (let i = 2; names.has(name); i++) name = `${base} (${i})`; }
    names.add(name); into.groups.push({ ...g, id: gid(g.id), name });
  }
  into.points.push(...o.points.map(p => ({ ...p, id: pid(p.id), g: gid(p.g) })));
  into.edges.push(...o.edges.map(e => e.map(pid))); into.faces.push(...o.faces.map(e => e.map(pid)));
  into.dists.push(...o.dists.map(d => ({ ...d, a: pid(d.a), b: pid(d.b) })));
  const families = new Map(), family = k => { if (!families.has(k)) families.set(k, 'survey-' + newId()); return families.get(k); };
  for (const n of nets) {
    n.pids = Object.fromEntries(Object.entries(n.pids).map(([k, v]) => [k, pid(v)]));
    n.gSurf = gid(n.gSurf); n.gSt = gid(n.gSt);
    if (n.family != null) { const k = n.family; n.family = family(k); if (o.versions?.[k] != null) (into.versions ??= {})[n.family] = gid(o.versions[k]); }
  }
  if (nets.length) {
    // An untouched, empty default survey is only a placeholder.
    const keep = (into.nets || []).filter(n => n.dists.length || Object.keys(n.pids).length), current = keep.indexOf(into.nets?.[into.netCur]);
    into.nets = [...keep, ...nets]; into.netCur = Math.max(0, current);
  }
  for (const m of o.scans || []) scanIds.set(m.id, newId());
  for (const m of o.scans || []) (into.scans ??= []).push({ ...m, id: scanIds.get(m.id),
    matches: m.matches.map(t => t.ref ? { ...t, ref: { ...t.ref, scan: scanIds.get(t.ref.scan) || t.ref.scan } } : { ...t, pid: pid(t.pid) }) });
  const objectIds = new Map((o.objects || []).map(x => [x.id, newId()]));
  const taken = new Set((into.objects || []).map(x => x.name));
  for (const x of o.objects || []) {
    if (!scanIds.has(x.file)) scanIds.set(x.file, newId());
    let name = x.name; for (let i = 2; taken.has(name); i++) name = `${x.name} ${i}`; taken.add(name);
    (into.objects ??= []).push({ ...x, id: objectIds.get(x.id), file: scanIds.get(x.file), name, ...(x.joined ? { joined: objectIds.get(x.joined) } : {}), ...(x.pins ? { pins: x.pins.map(t => ({ ...t, pid: t.pid == null ? null : pid(t.pid) })) } : {}) });
  }
  if (o.notes?.trim()) into.notes = [into.notes, `${o.title || 'Added project'}: ${o.notes}`].filter(s => s?.trim()).join('\n\n');
  return [...scanIds];
}

/* ---------- automatic fine-tuning (point-to-plane ICP, trimmed) ---------- */
function gridOf(P, n, cell) {
  const map = new Map(), key = (a, b, c) => (a * 73856093) ^ (b * 19349663) ^ (c * 83492791);
  const at = (i, k) => Math.floor(P[3 * i + k] / cell);
  for (let i = 0; i < n; i++) { const k = key(at(i, 0), at(i, 1), at(i, 2)), l = map.get(k); l ? l.push(i) : map.set(k, [i]); }
  // Visits every point within `cell` of (x, y, z).
  return (x, y, z, visit) => {
    const a = Math.floor(x / cell), b = Math.floor(y / cell), c = Math.floor(z / cell), seen = new Set();
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) {
      const h = key(a + i, b + j, c + k); if (seen.has(h)) continue; seen.add(h);
      for (const q of map.get(h) || []) { const d = (P[3 * q] - x) ** 2 + (P[3 * q + 1] - y) ** 2 + (P[3 * q + 2] - z) ** 2; if (d <= cell * cell) visit(q, d); }
    }
  };
}
function thin(P, max) {
  const n = P.length / 3, step = Math.max(1, n / max), m = Math.floor(n / step), o = new Float64Array(m * 3);
  for (let i = 0; i < m; i++) { const j = Math.floor(i * step); o[3 * i] = P[3 * j]; o[3 * i + 1] = P[3 * j + 1]; o[3 * i + 2] = P[3 * j + 2]; }
  return o;
}
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    if (Math.abs(M[p][i]) < 1e-12) return null;
    [M[i], M[p]] = [M[p], M[i]];
    for (let r = 0; r < n; r++) if (r !== i) { const f = M[r][i] / M[i][i]; for (let k = i; k <= n; k++) M[r][k] -= f * M[i][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
// Smallest-variance direction of a small neighbourhood, by power iteration on (trace·I − C).
function normalAt(P, list) {
  const m = [0, 0, 0]; for (const i of list) for (let k = 0; k < 3; k++) m[k] += P[3 * i + k] / list.length;
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const i of list) { const d = [0, 1, 2].map(k => P[3 * i + k] - m[k]); for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a][b] += d[a] * d[b]; }
  const t = C[0][0] + C[1][1] + C[2][2]; if (!(t > 0)) return null;
  let v = [.577, .578, .576];
  for (let it = 0; it < 40; it++) { const w = [0, 1, 2].map(a => t * v[a] - C[a][0] * v[0] - C[a][1] * v[1] - C[a][2] * v[2]), l = Math.hypot(...w); if (!l) return null; v = w.map(x => x / l); }
  return v;
}
// source: points of the moving scan before its placement. target: points of the fixed scan in project coordinates.
// Starts from `pose`, keeps its scale, and only turns the scan level unless tilt is on.
export function refine(source, target, pose, { tilt = false } = {}) {
  const T = thin(target, 120000), A = thin(source, 5000), nT = T.length / 3, nA = A.length / 3;
  if (nA < 30 || nT < 30) throw Error('These scans have too few points to fine-tune.');
  const lo = [1 / 0, 1 / 0, 1 / 0], hi = [-1 / 0, -1 / 0, -1 / 0];
  for (let i = 0; i < T.length; i++) { lo[i % 3] = Math.min(lo[i % 3], T[i]); hi[i % 3] = Math.max(hi[i % 3], T[i]); }
  const size = Math.hypot(...hi.map((v, k) => v - lo[k])), start = { ...identityPose(), ...pose };
  const W = new Float64Array(A.length), R0 = rotation(start);
  for (let i = 0; i < nA; i++) W.set(movePoint([A[3 * i], A[3 * i + 1], A[3 * i + 2]], start, R0), 3 * i);
  function nearest(near, P, i) { let best = -1, bd = 1 / 0; near(P[3 * i], P[3 * i + 1], P[3 * i + 2], (q, d) => { if (d < bd) { bd = d; best = q; } }); return best < 0 ? null : [best, bd]; }
  const finalReach = size * .01;
  const coarse = thin(T, 5000), nearFinal = gridOf(T, nT, finalReach);
  const score = P => { let n = 0, s = 0; for (let i = 0; i < nA; i++) { const q = nearest(nearFinal, P, i); s += q ? q[1] : finalReach ** 2; if (q) n++; } return { overlap: n / nA, rms: Math.sqrt(s / nA) }; };
  const before = score(W);
  // From far to near. The first rounds use few points and a long reach, to recover from a rough start.
  for (const [reach, rounds, T, use] of [[size * .12, 25, coarse, 4], [size * .05, 15, thin(target, 30000), 2], [size * .02, 15, thin(target, 120000), 1], [size * .01, 15, thin(target, 120000), 1]]) {
    const near = gridOf(T, T.length / 3, reach), normals = new Map();
    const normal = q => { if (!normals.has(q)) { const l = []; near(T[3 * q], T[3 * q + 1], T[3 * q + 2], (i, d) => l.push([d, i])); l.sort((a, b) => a[0] - b[0]); normals.set(q, l.length < 6 ? null : normalAt(T, l.slice(0, 14).map(x => x[1]))); } return normals.get(q); };
    for (let round = 0; round < rounds; round++) {
      const pairs = []; for (let i = 0; i < nA; i += use) { const q = nearest(near, W, i); if (q) pairs.push([i, q[0], q[1]]); }
      if (pairs.length < Math.max(8, nA / use * .1)) throw Error('The scans overlap too little here. Click a few matching spots and press Align first.');
      pairs.sort((a, b) => a[2] - b[2]); pairs.length = Math.ceil(pairs.length * .85);
      const c = [0, 0, 0]; for (const [i] of pairs) for (let k = 0; k < 3; k++) c[k] += W[3 * i + k] / pairs.length;
      const dim = tilt ? 6 : 4, H = Array.from({ length: dim }, () => Array(dim).fill(0)), g = Array(dim).fill(0);
      for (const [i, q] of pairs) {
        const v = normal(q); if (!v) continue;
        const p = [0, 1, 2].map(k => (W[3 * i + k] - c[k]) / size), r = v.reduce((s, x, k) => s + x * (T[3 * q + k] - W[3 * i + k]), 0) / size;
        const turn = [p[1] * v[2] - p[2] * v[1], p[2] * v[0] - p[0] * v[2], p[0] * v[1] - p[1] * v[0]], J = [...v, ...(tilt ? turn : [turn[2]])];
        for (let a = 0; a < dim; a++) { g[a] += J[a] * r; for (let b = 0; b < dim; b++) H[a][b] += J[a] * J[b]; }
      }
      // Directions the shape says nothing about (sliding along one flat wall) stay put.
      for (let a = 0; a < dim; a++) H[a][a] += pairs.length * 1e-4;
      const s = solve(H, g); if (!s) break;
      const w = tilt ? s.slice(3) : [0, 0, s[3]], ang = Math.hypot(...w), u = ang ? w.map(x => x / ang) : [0, 0, 1], co = Math.cos(ang), si = Math.sin(ang);
      for (let i = 0; i < nA; i++) {
        const p = [0, 1, 2].map(k => W[3 * i + k] - c[k]), d = u[0] * p[0] + u[1] * p[1] + u[2] * p[2];
        const x = [u[1] * p[2] - u[2] * p[1], u[2] * p[0] - u[0] * p[2], u[0] * p[1] - u[1] * p[0]];
        for (let k = 0; k < 3; k++) W[3 * i + k] = p[k] * co + x[k] * si + u[k] * d * (1 - co) + c[k] + s[k] * size;
      }
      if (Math.hypot(...s) < 1e-7) break;
    }
  }
  const after = score(W);
  if (after.overlap < .15) throw Error('The scans overlap too little here. Click a few matching spots and press Align first.');
  if (after.rms >= before.rms * .999) return { pose: start, before, after: before, moved: false };
  // Read the final placement back from where the points ended up.
  const step = Math.max(1, Math.floor(nA / 400)), matches = [];
  for (let i = 0; i < nA; i += step) matches.push({ source: [0, 1, 2].map(k => A[3 * i + k] * start.scale), target: [W[3 * i], W[3 * i + 1], W[3 * i + 2]] });
  const level = !tilt && !start.pitch && !start.roll;
  return { pose: { ...register(matches, { tilt: !level }), scale: start.scale }, before, after, moved: true };
}

/* ---------- several scans → one cloud ---------- */
// layers: [{pos: Float32Array in project units, col: Float32Array | null}]. spacing > 0 keeps one point per cube of that size.
export function combineClouds(layers, unit, spacing = 0) {
  let total = 0; for (const l of layers) total += l.pos.length / 3;
  let buf = new DataView(new ArrayBuffer(total * 15)), n = 0;
  const seen = spacing > 0 ? new Set() : null;
  for (const { pos, col } of layers) for (let i = 0; i < pos.length; i += 3) {
    if (seen) { const k = Math.floor(pos[i] / spacing) + ',' + Math.floor(pos[i + 1] / spacing) + ',' + Math.floor(pos[i + 2] / spacing); if (seen.has(k)) continue; seen.add(k); }
    for (let k = 0; k < 3; k++) { buf.setFloat32(n * 15 + 4 * k, pos[i + k], true); buf.setUint8(n * 15 + 12 + k, col ? Math.round(Math.min(1, Math.max(0, col[i + k])) * 255) : 150); }
    n++;
  }
  const head = `ply\nformat binary_little_endian 1.0\ncomment units: ${unit}, Z up\nelement vertex ${n}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n`;
  return { blob: new Blob([head, new Uint8Array(buf.buffer, 0, n * 15)]), count: n, total };
}
