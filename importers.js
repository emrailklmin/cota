// File importers. Every parser returns { pos: Float64Array(n*3), col: Float32Array(n*3)|null (0..1), idx: Uint32Array|null (triangles),
//   unit: 'mm'|'cm'|'m'|'in'|'ft'|null, up: 'z'|'y', note: string }
import * as THREE from 'three';

const td = new TextDecoder();
const fail = m => { throw new Error(m); };

function finish(P, C, I, extra = {}) {
  const pos = Float64Array.from(P);
  if (!pos.length) fail('No points found in this file.');
  return { pos, col: C && C.length ? Float32Array.from(C) : null, idx: I && I.length ? Uint32Array.from(I) : null, unit: null, up: 'z', note: '', ...extra };
}

/* ---- plain text: XYZ / TXT / CSV / PTS / ASC ---- */
function parseText(buf) {
  const lines = td.decode(buf).split(/\r?\n/);
  const P = [], C = [];
  let mode = null; // 'rgb' | 'none'
  let ncols = 0;
  for (const raw of lines) {
    const ln = raw.trim();
    if (!ln || ln[0] === '#' || ln.startsWith('//')) continue;
    const t = ln.split(/[\s,;]+/);
    if (t.length < 3) continue;
    const x = +t[0], y = +t[1], z = +t[2];
    if (!isFinite(x) || !isFinite(y) || !isFinite(z) || t[0] === '' ) continue;
    if (mode === null) {
      ncols = t.length;
      if (ncols >= 7) mode = 'rgb7';           // PTS: x y z intensity r g b
      else if (ncols === 6) { const v = t.slice(3, 6).map(Number); mode = v.every(a => Number.isInteger(a) && a >= 0 && a <= 255) && v.some(a => a > 1) ? 'rgb6' : 'none'; }
      else mode = 'none';
    }
    P.push(x, y, z);
    if (mode === 'rgb7') C.push(+t[4], +t[5], +t[6]);
    else if (mode === 'rgb6') C.push(+t[3], +t[4], +t[5]);
  }
  if (C.length) { let m = 0; for (const v of C) if (v > m) m = v; const s = m > 1 ? 1 / 255 : 1; for (let i = 0; i < C.length; i++) C[i] *= s; }
  return finish(P, C, null, { note: `text, ${ncols} columns${C.length ? ', with colour' : ''}` });
}

/* ---- PLY (ascii / binary little & big endian) ---- */
const PLY_T = { char: ['getInt8', 1], int8: ['getInt8', 1], uchar: ['getUint8', 1], uint8: ['getUint8', 1], short: ['getInt16', 2], int16: ['getInt16', 2], ushort: ['getUint16', 2], uint16: ['getUint16', 2], int: ['getInt32', 4], int32: ['getInt32', 4], uint: ['getUint32', 4], uint32: ['getUint32', 4], float: ['getFloat32', 4], float32: ['getFloat32', 4], double: ['getFloat64', 8], float64: ['getFloat64', 8] };
function parsePLY(buf) {
  const u8 = new Uint8Array(buf);
  const head = td.decode(u8.subarray(0, Math.min(u8.length, 65536)));
  const m = head.match(/end_header\r?\n/);
  if (!head.startsWith('ply') || !m) fail('Not a valid PLY file.');
  const hend = m.index + m[0].length;
  let format = 'ascii'; const els = [];
  for (const ln of head.slice(0, m.index).split(/\r?\n/)) {
    const t = ln.trim().split(/\s+/);
    if (t[0] === 'format') format = t[1];
    else if (t[0] === 'element') els.push({ name: t[1], n: +t[2], props: [] });
    else if (t[0] === 'property') {
      const e = els[els.length - 1];
      if (t[1] === 'list') e.props.push({ list: true, ct: t[2], t: t[3], name: t[4] });
      else e.props.push({ t: t[1], name: t[2] });
    }
  }
  let read;
  if (format === 'ascii') {
    const tok = td.decode(u8.subarray(hend)).split(/\s+/); let k = tok[0] === '' ? 1 : 0;
    read = () => +tok[k++];
  } else {
    const le = format === 'binary_little_endian', dv = new DataView(buf); let o = hend;
    const readers = {};
    for (const [n, [fn, sz]] of Object.entries(PLY_T)) readers[n] = () => { const v = dv[fn](o, le); o += sz; return v; };
    read = t => readers[t]();
    var binary = true;
  }
  const P = [], C = [], I = [], LB = [];
  for (const e of els) {
    const isV = e.name === 'vertex', isF = e.name === 'face';
    for (let i = 0; i < e.n; i++) {
      const v = {};
      for (const p of e.props) {
        if (p.list) {
          const c = binary ? read(p.ct) : read(); const a = [];
          for (let j = 0; j < c; j++) a.push(binary ? read(p.t) : read());
          if (isF && (p.name === 'vertex_indices' || p.name === 'vertex_index')) for (let j = 1; j < c - 1; j++) I.push(a[0], a[j], a[j + 1]);
        } else {
          const val = binary ? read(p.t) : read();
          if (isV) v[p.name] = val;
        }
      }
      if (isV) {
        P.push(v.x, v.y, v.z); if (v.label !== undefined) LB.push(v.label);
        const r = v.red ?? v.r, g = v.green ?? v.g, b = v.blue ?? v.b;
        if (r !== undefined) C.push(r, g, b);
      }
    }
  }
  if (C.length) { let mx = 0; for (const v of C) if (v > mx) mx = v; const s = mx > 1 ? 1 / 255 : 1; for (let i = 0; i < C.length; i++) C[i] *= s; }
  return finish(P, C.length === P.length ? C : null, I, { note: `PLY ${format}${I.length ? ', ' + I.length / 3 + ' triangles' : ''}${LB.length === P.length / 3 ? ', with labels' : ''}`, lab: LB.length === P.length / 3 ? Uint8Array.from(LB) : null });
}

/* ---- PCD (ascii, binary) ---- */
function parsePCD(buf) {
  const u8 = new Uint8Array(buf);
  const head = td.decode(u8.subarray(0, Math.min(u8.length, 4096)));
  const dm = head.match(/DATA\s+(\w+)\r?\n/);
  if (!dm) fail('Not a valid PCD file.');
  const hdr = {}; for (const ln of head.slice(0, dm.index).split(/\r?\n/)) { const t = ln.trim().split(/\s+/); hdr[t[0]] = t.slice(1); }
  const fields = hdr.FIELDS, size = hdr.SIZE.map(Number), type = hdr.TYPE, count = (hdr.COUNT || fields.map(() => 1)).map(Number), n = +hdr.POINTS[0];
  const kind = dm[1]; if (kind === 'binary_compressed') fail('PCD "binary_compressed" is not supported. Convert with: pcl_convert_pcd_ascii_binary in.pcd out.pcd 1  (or open in CloudCompare and save as PLY/XYZ).');
  const dstart = dm.index + dm[0].length;
  const fi = n => fields.indexOf(n);
  const P = [], C = [];
  const ix = fi('x'), iy = fi('y'), iz = fi('z'), irgb = fi('rgb') >= 0 ? fi('rgb') : fi('rgba');
  if (ix < 0) fail('PCD has no x/y/z fields.');
  const unpack = v => [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  if (kind === 'ascii') {
    const lines = td.decode(u8.subarray(dstart)).split(/\r?\n/); const offs = []; let a = 0; fields.forEach((f, i) => { offs.push(a); a += count[i]; });
    for (const ln of lines) { const t = ln.trim().split(/\s+/); if (t.length < a) continue;
      P.push(+t[offs[ix]], +t[offs[iy]], +t[offs[iz]]);
      if (irgb >= 0) { const f = new Float32Array([+t[offs[irgb]]]); const v = type[irgb] === 'F' ? new Uint32Array(f.buffer)[0] : +t[offs[irgb]]; C.push(...unpack(v)); } }
  } else {
    const dv = new DataView(buf), offs = []; let rec = 0; fields.forEach((f, i) => { offs.push(rec); rec += size[i] * count[i]; });
    const rd = (o, i) => { const s = size[i], t = type[i]; return t === 'F' ? (s === 4 ? dv.getFloat32(o, true) : dv.getFloat64(o, true)) : t === 'I' ? (s === 4 ? dv.getInt32(o, true) : s === 2 ? dv.getInt16(o, true) : dv.getInt8(o)) : (s === 4 ? dv.getUint32(o, true) : s === 2 ? dv.getUint16(o, true) : dv.getUint8(o)); };
    for (let i = 0; i < n; i++) { const b = dstart + i * rec;
      P.push(rd(b + offs[ix], ix), rd(b + offs[iy], iy), rd(b + offs[iz], iz));
      if (irgb >= 0) C.push(...unpack(dv.getUint32(b + offs[irgb], true))); }
  }
  const clean = [], cc = []; for (let i = 0; i < P.length; i += 3) if (isFinite(P[i]) && isFinite(P[i + 1]) && isFinite(P[i + 2])) { clean.push(P[i], P[i + 1], P[i + 2]); if (C.length) cc.push(C[i] / 255, C[i + 1] / 255, C[i + 2] / 255); }
  return finish(clean, cc, null, { note: 'PCD ' + kind });
}

/* ---- LAS (uncompressed, 1.0–1.4) ---- */
function parseLAS(buf) {
  const dv = new DataView(buf);
  if (td.decode(new Uint8Array(buf, 0, 4)) !== 'LASF') fail('Not a LAS file.');
  const minor = dv.getUint8(25), off = dv.getUint32(96, true), fmtRaw = dv.getUint8(104), rec = dv.getUint16(105, true);
  if (fmtRaw & 0x80) fail('LAZ (compressed LAS) is not supported. Convert to LAS/PLY/XYZ with CloudCompare or "laszip -i in.laz -o out.las".');
  const fmt = fmtRaw & 0x3f;
  let n = dv.getUint32(107, true); if (minor >= 4) n = Number(dv.getBigUint64(247, true));
  const sc = [131, 139, 147].map(o => dv.getFloat64(o, true)), of = [155, 163, 171].map(o => dv.getFloat64(o, true));
  const colOff = { 2: 20, 3: 28, 5: 28, 7: 30, 8: 30, 10: 30 }[fmt];
  n = Math.min(n, Math.floor((buf.byteLength - off) / rec));
  const pos = new Float64Array(n * 3); const col = colOff !== undefined ? new Float32Array(n * 3) : null; let mx = 0;
  for (let i = 0; i < n; i++) { const b = off + i * rec;
    pos[3 * i] = dv.getInt32(b, true) * sc[0] + of[0]; pos[3 * i + 1] = dv.getInt32(b + 4, true) * sc[1] + of[1]; pos[3 * i + 2] = dv.getInt32(b + 8, true) * sc[2] + of[2];
    if (col) for (let c = 0; c < 3; c++) { const v = dv.getUint16(b + colOff + 2 * c, true); col[3 * i + c] = v; if (v > mx) mx = v; } }
  if (col) { const s = mx > 255 ? 1 / 65535 : 1 / 255; for (let i = 0; i < col.length; i++) col[i] *= s; }
  return { pos, col, idx: null, unit: 'm', up: 'z', origin: true, note: `LAS 1.${minor} format ${fmt}` };
}

/* ---- STL (binary + ascii), duplicate vertices merged ---- */
function mergeTris(flat) {
  const map = new Map(), P = [], I = [];
  for (let i = 0; i < flat.length; i += 3) {
    const k = Math.fround(flat[i]) + ',' + Math.fround(flat[i + 1]) + ',' + Math.fround(flat[i + 2]);
    let id = map.get(k); if (id === undefined) { id = P.length / 3; map.set(k, id); P.push(flat[i], flat[i + 1], flat[i + 2]); } I.push(id);
  }
  return [P, I];
}
function parseSTL(buf) {
  const dv = new DataView(buf); const nTri = buf.byteLength >= 84 ? dv.getUint32(80, true) : 0;
  const flat = [];
  if (buf.byteLength === 84 + 50 * nTri) {
    for (let i = 0; i < nTri; i++) { const b = 84 + i * 50 + 12; for (let v = 0; v < 3; v++) flat.push(dv.getFloat32(b + v * 12, true), dv.getFloat32(b + v * 12 + 4, true), dv.getFloat32(b + v * 12 + 8, true)); }
  } else {
    const txt = td.decode(buf); const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g; let m;
    while ((m = re.exec(txt))) flat.push(+m[1], +m[2], +m[3]);
  }
  if (!flat.length) fail('No triangles found in STL.');
  const [P, I] = mergeTris(flat);
  return finish(P, null, I, { note: `STL, ${I.length / 3} triangles` });
}

/* ---- OBJ ---- */
function parseOBJ(buf) {
  const P = [], C = [], I = []; let hasC = false;
  for (const raw of td.decode(buf).split(/\r?\n/)) {
    const t = raw.trim().split(/\s+/);
    if (t[0] === 'v') { P.push(+t[1], +t[2], +t[3]); if (t.length >= 7) { hasC = true; C.push(+t[4], +t[5], +t[6]); } else if (hasC) C.push(1, 1, 1); }
    else if (t[0] === 'f') { const n = P.length / 3, f = t.slice(1).map(s => { const i = parseInt(s); return i < 0 ? n + i : i - 1; }); for (let j = 1; j < f.length - 1; j++) I.push(f[0], f[j], f[j + 1]); }
  }
  return finish(P, hasC ? C : null, I, { note: 'OBJ' + (I.length ? `, ${I.length / 3} triangles` : '') });
}

/* ---- OFF ---- */
function parseOFF(buf) {
  const tok = td.decode(buf).replace(/#.*$/gm, '').split(/\s+/).filter(Boolean);
  let k = 0; const h = tok[k++]; if (!/OFF$/.test(h)) fail('Not an OFF file.');
  const nv = +tok[k++], nf = +tok[k++]; k++;
  const P = [], I = [], extra = h.startsWith('C') ? 4 : 0;
  for (let i = 0; i < nv; i++) { P.push(+tok[k], +tok[k + 1], +tok[k + 2]); k += 3 + extra; }
  for (let i = 0; i < nf; i++) { const c = +tok[k++], f = []; for (let j = 0; j < c; j++) f.push(+tok[k++]); for (let j = 1; j < c - 1; j++) I.push(f[0], f[j], f[j + 1]); }
  return finish(P, null, I, { note: 'OFF' });
}

/* ---- DXF (ASCII): POINT, 3DFACE, LINE, LWPOLYLINE, POLYLINE/VERTEX ---- */
function parseDXF(buf) {
  const L = td.decode(buf).split(/\r?\n/);
  if (L.length > 1 && /^AutoCAD Binary DXF/.test(L[0])) fail('Binary DXF is not supported; save as ASCII DXF.');
  const P = [], I = []; let unit = null, section = '', ent = null, lw = null;
  const U = { 1: 'in', 2: 'ft', 4: 'mm', 5: 'cm', 6: 'm' }; let pendingVar = null;
  const flush = () => {
    if (!ent) return; const d = ent.d;
    const pt = i => [d[10 + i] ?? 0, d[20 + i] ?? 0, d[30 + i] ?? 0];
    if (ent.t === 'POINT' || ent.t === 'VERTEX') P.push(...pt(0));
    else if (ent.t === 'LINE') P.push(...pt(0), ...pt(1));
    else if (ent.t === '3DFACE') { const n = P.length / 3, a = pt(0), b = pt(1), c = pt(2), e = pt(3); P.push(...a, ...b, ...c); I.push(n, n + 1, n + 2); if (e[0] !== c[0] || e[1] !== c[1] || e[2] !== c[2]) { P.push(...e); I.push(n, n + 2, n + 3); } }
    else if (ent.t === 'LWPOLYLINE' && lw) for (const v of lw.v) P.push(v[0], v[1], lw.z);
    ent = null; lw = null;
  };
  for (let i = 0; i + 1 < L.length; i += 2) {
    const c = parseInt(L[i]), v = L[i + 1].trim();
    if (c === 0) { flush(); if (v === 'SECTION' || v === 'ENDSEC') { if (v === 'ENDSEC') section = ''; continue; } if (section === 'ENTITIES') { ent = { t: v, d: {} }; if (v === 'LWPOLYLINE') lw = { v: [], z: 0 }; } continue; }
    if (c === 2 && !ent && section === '' ) { section = v; continue; }
    if (section === 'HEADER') { if (c === 9) pendingVar = v; else if (pendingVar === '$INSUNITS' && c === 70) { unit = U[+v] || null; pendingVar = null; } continue; }
    if (!ent) continue;
    if (lw) { if (c === 10) lw.v.push([+v, 0]); else if (c === 20 && lw.v.length) lw.v[lw.v.length - 1][1] = +v; else if (c === 38) lw.z = +v; continue; }
    if (c >= 10 && c <= 39) ent.d[c] = +v;
  }
  flush();
  if (!P.length) fail('No supported DXF entities found (POINT, 3DFACE, LINE, POLYLINE). In your CAD program export the solid as STL, OBJ or STEP instead.');
  return finish(P, null, I, { unit, note: 'DXF' + (unit ? ', units ' + unit : ', no units in file') });
}

/* ---- glTF / GLB ---- */
async function loadGLTF(buf, name) {
  const { GLTFLoader } = await import('./vendor/GLTFLoader.js'), text = name.toLowerCase().endsWith('.gltf') ? td.decode(buf) : null;
  if (text && /"uri"\s*:\s*"(?!data:)/.test(text)) fail('This .gltf keeps its shape or pictures in separate files. Export it as one .glb file instead.');
  try { return await new Promise((res, rej) => new GLTFLoader().parse(text ?? buf, '', res, rej)); }
  catch (e) { fail(/DRACO|KTX2|Meshopt/i.test(e.message) ? 'This file is compressed in a way Cota cannot read. Export it as .glb without compression.' : 'Could not read this glTF file: ' + e.message); }
}
async function parseGLTF(buf, name) {
  const gltf = await loadGLTF(buf, name);
  gltf.scene.updateMatrixWorld(true);
  const P = [], I = [], v = new THREE.Vector3();
  gltf.scene.traverse(o => {
    const g = o.geometry; if (!g || !g.attributes.position) return;
    const n0 = P.length / 3, a = g.attributes.position;
    for (let i = 0; i < a.count; i++) { v.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld); P.push(v.x, v.y, v.z); }
    if (o.isMesh) { if (g.index) for (let i = 0; i < g.index.count; i++) I.push(n0 + g.index.getX(i)); else for (let i = 0; i < a.count; i++) I.push(n0 + i); }
  });
  return finish(P, null, I, { unit: 'm', up: 'y', note: 'glTF/GLB (metres, Y-up per spec)' });
}

/* ---- STEP / IGES / BREP via OpenCascade (WebAssembly, loaded on demand) ---- */
let occtP = null;
function loadOcct() {
  if (occtP) return occtP;
  occtP = new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = './vendor/occt-import-js.js';
    s.onload = () => globalThis.occtimportjs({ locateFile: f => './vendor/' + f }).then(res, rej);
    s.onerror = () => rej(new Error('Could not load ./vendor/occt-import-js.js'));
    document.head.append(s);
  });
  return occtP;
}
async function parseCAD(buf, ext) {
  const occt = await loadOcct(), u8 = new Uint8Array(buf);
  const r = ext === 'brep' || ext === 'brp' ? occt.ReadBrepFile(u8, null) : /^ig(s|es)$/.test(ext) ? occt.ReadIgesFile(u8, null) : occt.ReadStepFile(u8, null);
  if (!r.success || !r.meshes.length) fail('Could not read this CAD file (' + ext.toUpperCase() + ').');
  const P = [], I = [], C = [], tinted = r.meshes.some(m => m.color);
  for (const m of r.meshes) { const n0 = P.length / 3, p = m.attributes.position.array; for (let i = 0; i < p.length; i++) P.push(p[i]); for (const i of m.index.array) I.push(n0 + i); if (tinted) for (let i = 0; i < p.length; i += 3) C.push(...(m.color || [.72, .74, .76])); }
  return finish(P, C, I, { unit: 'mm', up: 'z', note: `${ext.toUpperCase()} → tessellated surface, ${r.meshes.length} part(s); assumed mm` });
}

export const FORMATS = 'xyz txt csv pts asc ply pcd las stl obj off dxf glb gltf step stp iges igs brep';
export async function importFile(file) {
  const ext = file.name.split('.').pop().toLowerCase(), buf = await file.arrayBuffer();
  let r;
  if (['xyz', 'txt', 'csv', 'pts', 'asc', 'pcl'].includes(ext)) r = parseText(buf);
  else if (ext === 'ply') r = parsePLY(buf);
  else if (ext === 'pcd') r = parsePCD(buf);
  else if (ext === 'las') r = parseLAS(buf);
  else if (ext === 'laz') fail('LAZ (compressed LAS) is not supported. Convert to LAS/PLY/XYZ with CloudCompare or "laszip".');
  else if (ext === 'stl') r = parseSTL(buf);
  else if (ext === 'obj') r = parseOBJ(buf);
  else if (ext === 'off') r = parseOFF(buf);
  else if (ext === 'dxf') r = parseDXF(buf);
  else if (ext === 'glb' || ext === 'gltf') r = await parseGLTF(buf, file.name);
  else if (['step', 'stp', 'iges', 'igs', 'brep', 'brp'].includes(ext)) r = await parseCAD(buf, ext);
  else if (['e57', 'dwg', 'fbx', '3ds', 'skp', 'rvt', 'ifc', 'rcp'].includes(ext)) fail(`.${ext} is not supported directly. Export from your software as STEP, STL, OBJ, DXF (CAD) or PLY/LAS/XYZ (point cloud).`);
  else fail('Unknown file type ".' + ext + '". Supported: ' + FORMATS);
  r.name = file.name; r.n = r.pos.length / 3;
  return r;
}

/* ---- a 3D object to place in the project: shape, colours and pictures as in the file ---- */
export const OBJECT_FORMATS = 'glb gltf obj stl step stp iges igs brep brp off ply dxf';
// Returns { root, unit, up, count, size: [x, y, z] } where size is in the file's own units and axes.
export async function loadObject(file) {
  const ext = file.name.split('.').pop().toLowerCase(), root = new THREE.Group(); let unit, up, count = 0;
  if (ext === 'glb' || ext === 'gltf') {
    const { scene } = await loadGLTF(await file.arrayBuffer(), file.name); unit = 'm'; up = 'y';
    scene.updateMatrixWorld(true);
    const drop = []; scene.traverse(o => { if (o.isMesh) count += (o.geometry.index || o.geometry.attributes.position).count / 3; else if (o.isLight || o.isCamera || o.isPoints || o.isLine) drop.push(o); });
    for (const o of drop) o.removeFromParent();
    // Figures with a skeleton are frozen in the pose of the file, so that they can be copied and exported like anything else.
    const posed = []; scene.traverse(o => { if (o.isSkinnedMesh || o.morphTargetInfluences) posed.push(o); });
    for (const o of posed) {
      const g = o.geometry.clone(), n = g.attributes.position.count, pos = new Float32Array(n * 3), v = new THREE.Vector3();
      for (let i = 0; i < n; i++) o.getVertexPosition(i, v).toArray(pos, 3 * i);
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.morphAttributes = {}; g.deleteAttribute('skinIndex'); g.deleteAttribute('skinWeight'); g.computeVertexNormals();
      const m = new THREE.Mesh(g, o.material); m.position.copy(o.position); m.quaternion.copy(o.quaternion); m.scale.copy(o.scale); for (const c of [...o.children]) m.add(c);
      o.parent.add(m); o.removeFromParent();
    }
    root.add(scene);
  } else {
    const r = await importFile(file); if (!r.idx) fail('This file has points but no surfaces. Add it as a scan instead.');
    ({ unit, up } = r); count = r.idx.length / 3;
    // Large coordinates are moved close to zero before they lose precision on the graphics card.
    const o = [r.pos[0], r.pos[1], r.pos[2]], pos = new Float32Array(r.pos.length); for (let i = 0; i < pos.length; i++) pos[i] = r.pos[i] - o[i % 3];
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(new THREE.BufferAttribute(r.idx, 1)); g.computeVertexNormals();
    if (r.col) g.setAttribute('color', new THREE.BufferAttribute(Float32Array.from(r.col, v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4), 3));
    root.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: r.col ? 0xffffff : 0xb8bcc2, vertexColors: !!r.col, side: THREE.DoubleSide, flatShading: true })));
  }
  if (!count) fail('There are no surfaces in this file.');
  const box = new THREE.Box3().setFromObject(root, true), size = box.getSize(new THREE.Vector3()).toArray();
  if (!size.every(Number.isFinite) || !Math.max(...size)) fail('This object has no size.');
  root.position.sub(box.getCenter(new THREE.Vector3()));   // its middle is now at zero
  const top = new THREE.Group(); top.add(root);
  return { root: top, unit, up, count: Math.round(count), size };
}
