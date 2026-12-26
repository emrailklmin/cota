// Projects on this device, and project files.
// Every project has its own id and its own record. Saving one project can never touch another.
import { checkObjects, filesOf } from './objects.js';
const UNITS = ['mm', 'cm', 'm', 'in', 'ft'];
export const newId = () => globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
export const hasData = o => !!(o?.points?.length || o?.scans?.length || o?.objects?.length || o?.nets?.some(n => n.dists.length) || o?.net?.dists?.length || o?.tri?.rows?.length);
// What the project says, without the time stamp: two equal strings mean nothing has changed.
export const contentOf = o => JSON.stringify({ ...o, updated: 0 });

function hash(text) {
  let a = 0x811c9dc5, b = 0x1234567;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b ^ c, 2246822519) ^ (b >>> 13); }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

// Check a project before it replaces anything on screen. Throws with a readable reason.
export function cleanProject(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !Array.isArray(input.points)) throw Error('This is not a Cota project.');
  if (input.format > 2) throw Error('This project was made with a newer version of Cota.');
  const o = structuredClone(input);
  delete o.app; delete o.format;
  // Files from before projects had ids: the same file always gets the same id, so opening it twice makes no duplicate.
  if (typeof o.id !== 'string' || !o.id) o.id = 'file-' + hash(JSON.stringify({ ...o, updated: 0 }));
  if (!UNITS.includes(o.unit)) o.unit = 'mm';
  for (const k of ['title', 'by', 'for', 'notes']) o[k] = o[k] == null ? '' : String(o[k]);
  const ids = new Set();
  for (const p of o.points) {
    if (!p || !Number.isInteger(p.id) || ids.has(p.id)) throw Error('The project file is damaged: its points have missing or repeated ids.');
    for (const k of ['x', 'y', 'z']) if (typeof p[k] !== 'number' || !Number.isFinite(p[k])) throw Error(`The project file is damaged: point ${p.label ?? p.id} has no ${k.toUpperCase()} value.`);
    ids.add(p.id); p.label = String(p.label ?? '');
  }
  const known = list => Array.isArray(list) ? list.filter(e => Array.isArray(e) && e.every(id => ids.has(id))) : [];
  o.edges = known(o.edges); o.faces = known(o.faces);
  o.dists = Array.isArray(o.dists) ? o.dists.filter(d => ids.has(d?.a) && ids.has(d?.b)) : [];
  if (o.groups != null && !Array.isArray(o.groups)) throw Error('The project file is damaged: its groups cannot be read.');
  if (o.nets != null) {
    if (!Array.isArray(o.nets) || o.nets.some(n => !Array.isArray(n?.nodes) || !Array.isArray(n?.dists))) throw Error('The project file is damaged: its station readings cannot be read.');
    for (const n of o.nets) { n.pids ??= {}; n.flip ??= {}; n.pick ??= {}; }
  }
  if (o.scans != null) {
    if (!Array.isArray(o.scans) || o.scans.some(m => typeof m?.id !== 'string' || !m.pose)) throw Error('The project file is damaged: its scan list cannot be read.');
    for (const m of o.scans) m.matches ??= [];
  }
  if (o.objects != null) checkObjects(o.objects, o.points);
  return o;
}

/* ---------- library (IndexedDB) ---------- */
const wait = q => new Promise((res, rej) => { q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
let opening = null;
function open() {
  return opening ??= new Promise((res, rej) => {
    const q = indexedDB.open('cota.library', 1);
    q.onupgradeneeded = () => {
      const d = q.result;
      d.createObjectStore('projects', { keyPath: 'id' });
      d.createObjectStore('versions', { keyPath: 'key', autoIncrement: true }).createIndex('pid', 'pid');
      d.createObjectStore('scans', { keyPath: 'id' });
      d.createObjectStore('files', { keyPath: 'id' });
      d.createObjectStore('meta');
    };
    q.onsuccess = () => { q.result.onclose = q.result.onversionchange = () => { q.result.close(); opening = null; }; res(q.result); };
    q.onerror = () => { opening = null; rej(q.error); };
  });
}
// Resolves only after the browser has committed the whole transaction.
async function tx(names, mode, work) {
  const d = await open(), t = d.transaction(names, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined);
  const done = new Promise((res, rej) => { t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || Error('Storage is full or blocked')); });
  done.catch(() => {});
  let out;
  try { out = await work(...[].concat(names).map(n => t.objectStore(n))); } catch (e) { try { t.abort(); } catch {} throw e; }
  await done;
  return out;
}

const KEEP = 30;                      // newest versions kept per project, plus the last one of each older day
const GAP = 120000;                   // while working, at most one automatic version every two minutes
const count = o => o.points.length + (o.scans?.length || 0) + (o.objects?.length || 0) + (o.nets || []).reduce((s, n) => s + n.dists.length, 0);
export function versionsToDrop(list) { // [{key,t}], any order
  const days = new Set(), sorted = [...list].sort((a, b) => b.t - a.t);
  return sorted.filter((v, i) => { if (i < KEEP) return false; const d = new Date(v.t).toDateString(); if (days.has(d)) return true; days.add(d); return false; }).map(v => v.key);
}
async function addVersion(store, pid, json, why, t = Date.now()) {
  const old = await wait(store.index('pid').getAll(pid)), last = old.sort((a, b) => a.t - b.t).at(-1);
  if (last && contentOf(JSON.parse(last.json)) === contentOf(JSON.parse(json))) return;
  const o = JSON.parse(json);
  store.add({ pid, t, why, title: o.title || '', n: o.points.length, scans: o.scans?.length || 0, objects: o.objects?.length || 0, json });
  for (const key of versionsToDrop(old.filter(v => !v.keep))) store.delete(key);
}

export const library = {
  // base = the revision this window last read or wrote. If another window has saved since, nothing is written and {conflict} is returned.
  put: (state, base) => tx(['projects', 'versions'], 'readwrite', async (projects, versions) => {
    const json = JSON.stringify(state), rec = await wait(projects.get(state.id));
    if (rec && rec.rev !== base) return { conflict: rec };
    if (rec) {
      const before = JSON.parse(rec.json), last = (await wait(versions.index('pid').getAll(state.id))).reduce((t, v) => Math.max(t, v.t), 0);
      // Keep the earlier state now and then, and always before a change that removes a lot.
      if (hasData(before) && (Date.now() - last > GAP || count(state) < count(before) * .75)) await addVersion(versions, state.id, rec.json, 'While working', rec.updated);
    }
    const rev = newId();
    projects.put({ id: state.id, rev, title: state.title || '', n: state.points.length, scans: state.scans?.length || 0, objects: state.objects?.length || 0,
      readings: (state.nets || []).reduce((s, n) => s + n.dists.length, 0), updated: state.updated || Date.now(), json });
    return { rev };
  }),
  get: id => tx('projects', 'readonly', s => wait(s.get(id))),
  list: async () => (await tx('projects', 'readonly', s => wait(s.getAll()))).sort((a, b) => b.updated - a.updated),
  setDeleted: (id, on) => tx('projects', 'readwrite', async s => { const r = await wait(s.get(id)); if (!r) return; if (on) r.deleted = Date.now(); else delete r.deleted; s.put(r); }),
  addVersion: (state, why) => tx('versions', 'readwrite', s => addVersion(s, state.id, JSON.stringify(state), why)),
  versions: async pid => (await tx('versions', 'readonly', s => wait(s.index('pid').getAll(pid)))).sort((a, b) => b.t - a.t),
  // Removes one project for good, with its versions and any scan that no other project or version uses.
  purge: id => tx(['projects', 'versions', 'scans', 'files'], 'readwrite', async (projects, versions, scans, files) => {
    projects.delete(id); files.delete(id);
    for (const key of await wait(versions.index('pid').getAllKeys(id))) versions.delete(key);
    const used = [...await wait(projects.getAll()), ...await wait(versions.getAll())].map(r => r.json).join('\n');
    for (const key of await wait(scans.getAllKeys())) if (!used.includes(key)) { const s = await wait(scans.get(key)); if (Date.now() - s.t > 86400000) scans.delete(key); }
  }),
  putScan: (id, file) => tx('scans', 'readwrite', s => { s.put({ id, file, t: Date.now() }); }),
  getScan: async id => (await tx('scans', 'readonly', s => wait(s.get(id))))?.file,
  // Which file on disk a project was last saved to. One link per project, never one for the whole app.
  link: id => tx('files', 'readonly', s => wait(s.get(id))),
  setLink: rec => tx('files', 'readwrite', s => { s.put(rec); }),
  importOld,
  // Everything on this device in one file: all projects with their earlier versions and scans, and the given settings.
  exportAll: async settings => {
    const [projects, versions] = await tx(['projects', 'versions'], 'readonly', async (p, v) => [await wait(p.getAll()), await wait(v.getAll())]);
    return packAll({ projects, versions, settings }, library.getScan);
  },
  // Adds what readAll returns. Nothing here is lost: of two different versions the newest is used and the other becomes an earlier version.
  importAll: async ({ projects: list, versions: older, scans }) => {
    for (const [id, file] of scans) if (!await library.getScan(id)) await library.putScan(id, file);
    return tx(['projects', 'versions'], 'readwrite', async (projects, versions) => {
      const out = { added: [], updated: [], same: [], kept: [] };
      for (const rec of list) {
        const mine = await wait(projects.get(rec.id)), what = compare(mine, rec); out[what].push(rec.id);
        if (what === 'updated') await addVersion(versions, rec.id, mine.json, 'Before bringing projects in', mine.updated);
        if (what === 'kept') await addVersion(versions, rec.id, rec.json, 'From the file with all projects', rec.updated);
        if (what === 'added' || what === 'updated') projects.put({ ...rec, rev: newId() });
      }
      for (const { key, ...v } of older) if (!(await wait(versions.index('pid').getAll(v.pid))).some(x => x.t === v.t)) versions.add(v);
      return out;
    });
  },
};
export const compare = (mine, theirs) => !mine ? 'added' : contentOf(JSON.parse(mine.json)) === contentOf(JSON.parse(theirs.json)) ? 'same' : theirs.updated > mine.updated ? 'updated' : 'kept';

const nameOf = o => o.title || (o.nets || []).find(n => n.dists.length)?.name.replace(/ · (fit|survey) \d+$/, '') || o.scans?.[0]?.name || 'Untitled';
export const oldId = o => 'old-' + hash(nameOf(o));
// Bring in everything the first version of the app kept: its snapshots become projects with a history. The old data stays where it is.
async function importOld() {
  if (await tx('meta', 'readonly', s => wait(s.get('old')))) return 0;
  const names = indexedDB.databases ? (await indexedDB.databases()).map(d => d.name) : ['cota'];
  let snaps = [], scans = [];
  if (names.includes('cota')) {
    const d = await wait(indexedDB.open('cota'));
    try {
      if (d.objectStoreNames.contains('snaps')) snaps = await wait(d.transaction('snaps').objectStore('snaps').getAll());
      if (d.objectStoreNames.contains('kv')) {
        const kv = d.transaction('kv').objectStore('kv'), keys = (await wait(kv.getAllKeys())).filter(k => String(k).startsWith('scan:'));
        for (const k of keys) scans.push([k.slice(5), await wait(kv.get(k))]);
      }
    } finally { d.close(); }
  }
  const groups = new Map();
  for (const s of snaps.sort((a, b) => a.t - b.t)) {
    let o; try { o = cleanProject(JSON.parse(s.json)); } catch { continue; }
    if (!hasData(o)) continue;
    const name = nameOf(o);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push({ t: s.t, o });
  }
  await tx(['projects', 'versions', 'scans', 'meta'], 'readwrite', async (projects, versions, scanStore, meta) => {
    for (const [id, file] of scans) scanStore.put({ id, file, t: Date.now() });
    for (const [name, list] of groups) {
      const id = oldId({ title: name });
      for (const { o } of list) { o.id = id; o.title ||= name; }
      const { o, t } = list.at(-1);
      o.updated = t;
      projects.put({ id, rev: newId(), title: o.title, n: o.points.length, scans: o.scans?.length || 0, readings: (o.nets || []).reduce((s, n) => s + n.dists.length, 0), updated: t, json: JSON.stringify(o) });
      for (const v of list.slice(0, -1)) versions.add({ pid: id, t: v.t, keep: true, why: 'Earlier snapshot', title: v.o.title, n: v.o.points.length, scans: v.o.scans?.length || 0, json: JSON.stringify(v.o) });
    }
    meta.put(Date.now(), 'old');
  });
  return groups.size;
}

/* ---------- project file: a plain .zip holding project.json and the original scan files ---------- */
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
async function crc32(blob) {
  let c = ~0;
  for (let at = 0; at < blob.size; at += 8388608) { const u = new Uint8Array(await blob.slice(at, at + 8388608).arrayBuffer()); for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 255] ^ (c >>> 8); }
  return ~c >>> 0;
}
async function zip(files) {
  const parts = [], central = [], enc = new TextEncoder(); let at = 0, size = 0;
  for (const { name, blob } of files) {
    const n = enc.encode(name), crc = await crc32(blob);
    const field = (sig, extra) => { const b = new DataView(new ArrayBuffer(extra ? 46 : 30)); let i = 0; const u4 = v => { b.setUint32(i, v, true); i += 4; }, u2 = v => { b.setUint16(i, v, true); i += 2; };
      u4(sig); if (extra) u2(20); u2(20); u2(0x800); u2(0); u2(0); u2(33); u4(crc); u4(blob.size); u4(blob.size); u2(n.length); u2(0); if (extra) { u2(0); u2(0); u2(0); u4(0); u4(at); } return b.buffer; };
    parts.push(field(0x04034b50), n, blob); const head = field(0x02014b50, true); central.push(head, n);
    at += 30 + n.length + blob.size; size += 46 + n.length;
  }
  if (at + size > 0xfffffff0) throw Error('The scans are larger than 4 GB together. Remove a layer before saving to a file.');
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, at, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}
async function unzip(blob) {
  const bad = () => Error('The project file is incomplete or damaged.');
  const tail = new DataView(await blob.slice(Math.max(0, blob.size - 65558)).arrayBuffer()); let e = tail.byteLength - 22;
  while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw bad();
  const n = tail.getUint16(e + 10, true), size = tail.getUint32(e + 12, true), at = tail.getUint32(e + 16, true);
  if (at + size > blob.size) throw bad();
  const dir = new DataView(await blob.slice(at, at + size).arrayBuffer()), out = new Map(); let i = 0;
  for (let k = 0; k < n; k++) {
    if (i + 46 > dir.byteLength || dir.getUint32(i, true) !== 0x02014b50) throw bad();
    const method = dir.getUint16(i + 10, true), crc = dir.getUint32(i + 16, true), packed = dir.getUint32(i + 20, true), nl = dir.getUint16(i + 28, true), xl = dir.getUint16(i + 30, true), cl = dir.getUint16(i + 32, true), off = dir.getUint32(i + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(dir.buffer, i + 46, nl));
    const h = new DataView(await blob.slice(off, off + 30).arrayBuffer());
    if (h.byteLength < 30 || h.getUint32(0, true) !== 0x04034b50) throw bad();
    const start = off + 30 + h.getUint16(26, true) + h.getUint16(28, true);
    let data = blob.slice(start, start + packed);
    // Re-zipped by hand (for example in Finder): entries are deflated.
    if (method === 8) data = await new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
    else if (method) throw Error('This project file uses a compression Cota cannot read.');
    if (await crc32(data) !== crc) throw bad();
    out.set(name, data); i += 46 + nl + xl + cl;
  }
  return out;
}

// getScan(id) returns the original scan file, or nothing when this browser does not have it.
export async function packProject(state, getScan) {
  const files = [{ name: 'project.json', blob: new Blob([JSON.stringify({ app: 'cota', format: 2, ...state }, null, 1)]) }], missing = [];
  for (const [id, name] of filesOf(state)) {
    const file = await getScan(id);
    if (file) files.push({ name: `scans/${id}/${name.replace(/[/\\]/g, '_')}`, blob: file }); else missing.push(name);
  }
  return { blob: await zip(files), missing };
}
// Reads both .cota files and the older plain .json. Nothing is stored or changed here.
export async function readProject(blob) {
  const zipped = new DataView(await blob.slice(0, 4).arrayBuffer());
  let text, entries = new Map();
  if (zipped.byteLength === 4 && zipped.getUint32(0, true) === 0x04034b50) {
    entries = await unzip(blob);
    const main = [...entries.keys()].filter(k => /(^|\/)project\.json$/.test(k) && !k.startsWith('__MACOSX')).sort((a, b) => a.length - b.length)[0];
    if (!main) throw Error('There is no Cota project in this file.');
    text = await entries.get(main).text();
  } else text = await blob.text();
  let raw; try { raw = JSON.parse(text); } catch { throw Error(text.trim() ? 'This file is not a complete Cota project.' : 'This file is empty.'); }
  const project = cleanProject(raw), scans = new Map();
  for (const [id, name] of filesOf(project)) for (const [k, b] of entries) if (k.includes(`scans/${id}/`) && !k.startsWith('__MACOSX') && !k.endsWith('/')) scans.set(id, new File([b], name));
  return { project, scans };
}

const ALL = 'cota-all.json';
export async function packAll({ projects, versions, settings = {} }, getScan) {
  const names = new Map(), files = [], list = [], missing = [];
  for (const r of [...projects, ...versions]) for (const [id, name] of filesOf(JSON.parse(r.json))) names.set(id, name);
  for (const [id, name] of names) { const file = await getScan(id); if (file) { list.push({ id, name: file.name || name }); files.push({ name: 'scans/' + id, blob: file }); } else missing.push(name); }
  const main = new Blob([JSON.stringify({ app: 'cota', format: 2, all: true, settings, projects, versions, files: list })]);
  return { blob: await zip([{ name: ALL, blob: main }, ...files]), count: projects.filter(p => !p.deleted).length, missing };
}
// Returns nothing when the file holds a single project. Throws when anything in it is damaged, before anything is stored.
export async function readAll(blob) {
  if (await blob.slice(30, 30 + ALL.length).text() !== ALL) return null;
  const entries = await unzip(blob), o = JSON.parse(await entries.get(ALL).text());
  if (o.format > 2) throw Error('This file was made with a newer version of Cota.');
  const ids = new Set(o.projects.map(r => { if (cleanProject(JSON.parse(r.json)).id !== r.id) throw Error('The file is damaged: a project has the wrong id.'); return r.id; }));
  for (const v of o.versions) JSON.parse(v.json);
  return { projects: o.projects, versions: o.versions.filter(v => ids.has(v.pid)), settings: o.settings || {}, scans: new Map(o.files.map(f => { const b = entries.get('scans/' + f.id); if (!b) throw Error('The file is damaged: a scan is missing.'); return [f.id, new File([b], f.name)]; })) };
}
