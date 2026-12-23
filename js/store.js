// What the game remembers between visits: your name, color, accessories and settings. (Money and upgrades last for a
// session and travel with you inside a room, as before: they are not saved.)
// On the site this is localStorage, exactly as it always was (keys "yeeter.<name>").
// In IU Arena it is IUArena.storage: one JSON string under "progress.v1", checked when read.
import { getIU } from './env.js';

const KEY = 'progress.v1', V = 1;
const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const num = (v, a, b) => typeof v === 'number' && Number.isFinite(v) && v >= a && v <= b;
const SETTINGS = {
  quality: (v) => ['low', 'medium', 'high'].includes(v), sens: (v) => num(v, 0.3, 2.5), fov: (v) => num(v, 60, 95),
  vol: (v) => num(v, 0, 1), shake: (v) => num(v, 0, 1.5), invert: (v) => typeof v === 'boolean',
  toggleGrab: (v) => typeof v === 'boolean', fps: (v) => typeof v === 'boolean',
};
const FIELDS = {
  name: (v) => typeof v === 'string' && v.length <= 16,
  color: (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v),
  acc: (v) => isObj(v) && Object.keys(v).length <= 16 && Object.values(v).every(x => x == null || (typeof x === 'string' && x.length <= 32)),
  settings: isObj,
};
// keep only what is the right type and in range; anything else falls back to its default in the game
function clean(o) {
  const out = {};
  if (!isObj(o)) return out;
  for (const k in FIELDS) if (FIELDS[k](o[k])) out[k] = o[k];
  if (out.settings) { const s = {}; for (const k in SETTINGS) if (SETTINGS[k](out.settings[k])) s[k] = out.settings[k]; out.settings = s; }
  return out;
}
function parse(raw) { if (typeof raw !== 'string') return null; try { return JSON.parse(raw); } catch (e) { return null; } }
const copy = (v) => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

let iu = null, data = {}, seq = 0, timer = 0, writing = Promise.resolve();
const base = new Map(); // what each changed field was before this tab changed it (to merge with other tabs/devices)
export const saveInfo = { rev: null, writes: 0, skipped: 0, error: null };

export const store = {
  get(k, d) {
    if (!iu) { try { const v = localStorage.getItem('yeeter.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }
    return data[k] === undefined ? d : copy(data[k]);
  },
  set(k, v) {
    if (!iu) { try { localStorage.setItem('yeeter.' + k, JSON.stringify(v)); } catch (e) { } return; }
    if (!base.has(k)) base.set(k, copy(data[k]));
    data[k] = copy(v);
    clearTimeout(timer); timer = setTimeout(() => store.flush(), 400);
  },
  // write now. Reads what is saved first, so an older tab or another device never undoes fields it did not change.
  flush(all = false) {
    clearTimeout(timer); timer = 0;
    if (!iu) return Promise.resolve(false);
    if (all) for (const k in FIELDS) if (!base.has(k) && data[k] !== undefined) base.set(k, undefined);
    writing = writing.then(() => write()).catch((e) => { saveInfo.error = String(e?.message || e); return false; });
    return writing;
  },
};

async function write() {
  if (!base.size) return false;
  const changed = new Map(base); base.clear();
  const raw = parse(await iu.storage.getItem(KEY));
  if (isObj(raw) && typeof raw.v === 'number' && raw.v > V) { saveInfo.skipped++; return false; } // a newer version of the game saved this: leave it alone
  const cur = clean(raw);
  for (const k in FIELDS) {
    if (!changed.has(k)) { if (cur[k] !== undefined) data[k] = cur[k]; continue; }
    const was = changed.get(k), now = data[k];
    if (isObj(now) && isObj(cur[k]) && isObj(was)) {
      // a settings-style object: only the fields this tab really changed replace what is saved
      const m = { ...cur[k] };
      for (const f of new Set([...Object.keys(was), ...Object.keys(now)])) if (!same(was[f], now[f])) { if (now[f] === undefined) delete m[f]; else m[f] = now[f]; }
      data[k] = m;
    }
  }
  seq = Math.max(seq, isObj(raw) && Number.isInteger(raw.seq) ? raw.seq : 0) + 1;
  const out = { v: V, seq, ...clean(data) };
  await iu.storage.setItem(KEY, JSON.stringify(out));
  saveInfo.writes++;
  return true;
}

// call once before the game starts. Works whether IUArena.storage answers right away or with a Promise.
export async function initStore() {
  iu = getIU();
  if (!iu?.storage) { iu = null; return; }
  try { iu.on?.('saved', (e) => { saveInfo.rev = e?.rev ?? null; }); } catch (e) { }
  try {
    const raw = parse(await iu.storage.getItem(KEY));
    data = clean(raw);
    seq = isObj(raw) && Number.isInteger(raw.seq) ? raw.seq : 0;
  } catch (e) { data = {}; saveInfo.error = String(e?.message || e); }
}
