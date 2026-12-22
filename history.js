// Undo and redo for the open project. Each step is the whole project as text, so every kind of change is covered.
// Looking around is not a step: which group, scan or station is chosen. It is kept along with the next real change.
const VIEW = new Set(['updated', 'active', 'netCur', 'activeScan', 'cur', 'sel']);
const essence = text => JSON.stringify(JSON.parse(text), (k, v) => VIEW.has(k) || v === null || (Array.isArray(v) && !v.length) ? undefined : v);

export function makeHistory({ steps = 100, size = 4e7, pause = 1500 } = {}) {
  let id = null, now = '', seen = '', past = [], next = [], token = null, t = 0;
  const h = {
    get id() { return id; }, get canUndo() { return past.length > 0; }, get canRedo() { return next.length > 0; },
    start(pid, text) { id = pid; now = text; seen = essence(text); past = []; next = []; token = null; },
    // key: what is being edited. Changes with the same key right after each other become one step, such as the letters of a name.
    note(pid, text, key = null, time = Date.now()) {
      if (pid !== id) return h.start(pid, text);
      if (text === now) return;
      const e = essence(text); if (e === seen) { now = text; return; }
      if (!(key && key === token && time - t < pause && past.length)) past.push(now);
      now = text; seen = e; next = []; token = key; t = time;
      let sum = past.reduce((s, x) => s + x.length, 0);
      while (past.length > steps || (past.length > 1 && sum > size)) sum -= past.shift().length;
    },
    undo() { if (!past.length) return null; next.push(now); return set(past.pop()); },
    redo() { if (!next.length) return null; past.push(now); return set(next.pop()); },
    settle(text) { now = text; seen = essence(text); },   // how the step looks once it has been opened
  };
  const set = text => { now = text; seen = essence(text); token = null; return text; };
  return h;
}
