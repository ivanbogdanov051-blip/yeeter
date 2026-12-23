// IU Arena rooms: the same host-authoritative protocol as net.js (PeerJS), carried by IU room messages instead.
// The host is still the player whose browser runs the Server (IU tells us who that is: room.host). It checks every input
// and decides rounds and rewards, exactly as on the site. IU only finds the room and delivers the messages.
//
// On the wire every IU message is a small envelope:  { y:'YT1', n:<sender session>, s:<seq>, m:[messages], b:<snapshot> }
//  - the host sends one envelope to everybody (iu.send) about 20 times a second: the newest snapshot plus everything
//    the Server broadcast since the last one; messages for one player only (welcome, round, full) go with iu.sendTo.
//  - clients send their inputs (merged, newest wins, buttons kept) and other messages to the host with iu.sendTo.
//  - anything bigger than IU's limit is split into numbered parts { y, n, s, c:[i, count], d } and joined again.
//  - repeats are dropped (sender session + seq), so a message delivered twice is handled once.
import { getIU } from './env.js';

const TAG = 'YT1', RATE = 50, ALL_MAX = 7600, ONE_MAX = 60000;
export const IU_LIMIT = 8;
let iu = null, wired = false;
export const room = { cur: null, self: null, host: null, players: [], offline: false, joined: false, opts: null };
const subs = new Set();
const emit = (type, x) => { for (const f of [...subs]) { try { f(type, x); } catch (e) { console.error(e); } } };
export const onRoom = (f) => { subs.add(f); return () => subs.delete(f); };
export const iuAvailable = () => !!getIU()?.join;

// listeners go on once, before the first join (IU: "subscribe once, before channels open")
function wire() {
  iu = getIU();
  if (!iu?.join) return false;
  if (wired) return true;
  wired = true;
  iu.on('room', (r) => {
    if (!r || typeof r !== 'object') return;
    const prevHost = room.host;
    room.cur = r; room.self = r.self; room.host = r.host; room.offline = false;
    room.players = Array.isArray(r.players) ? r.players.map(p => p && p.id).filter(Boolean) : [];
    emit('room', { prevHost });
  });
  iu.on('host', (h) => {
    const id = typeof h === 'string' ? h : h?.host;
    if (!id || id === room.host) return;
    const prevHost = room.host; room.host = id;
    emit('room', { prevHost });
  });
  iu.on('message', (e) => { if (e && e.data && e.data.y === TAG) emit('message', e); });
  iu.on('offline', () => { room.offline = true; emit('offline'); });
  iu.on('roomError', (e) => emit('roomError', e));
  return true;
}
export function joinRoom(opts) {
  if (!wire()) return false;
  if (room.joined) leaveRoom();
  Object.assign(room, { cur: null, self: null, host: null, players: [], offline: false, joined: true, opts, error: null });
  iu.join(opts);
  return true;
}
export function leaveRoom() {
  if (iu && room.joined) { try { iu.leave(); } catch (e) { } }
  Object.assign(room, { cur: null, self: null, host: null, players: [], offline: false, joined: false, opts: null });
}
export const newRoomCode = () => String(getIU().roomCode()).toUpperCase();
// resolves with the room once IU has put us in one (or null on error / timeout)
export function whenRoom(ms = 20000) {
  if (room.cur) return Promise.resolve(room.cur);
  return new Promise((res) => {
    const t = setTimeout(() => { off(); res(null); }, ms);
    const off = onRoom((type, e) => {
      if (type === 'room' && room.cur) { clearTimeout(t); off(); res(room.cur); }
      if (type === 'roomError') { clearTimeout(t); off(); res(null); room.error = e; }
    });
  });
}

// ---------------------------------------------------------------- envelopes
function b64(buf) {
  const u = new Uint8Array(buf); let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(s) { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; }

class Wire {
  constructor() { this.n = Math.random().toString(36).slice(2, 10); this.seq = 0; this.seen = new Map(); this.parts = new Map(); }
  // send one envelope to everybody (to = null) or one player, split if it is too big
  out(to, body) {
    const s = ++this.seq, env = { y: TAG, n: this.n, s, ...body }, str = JSON.stringify(env), max = to ? ONE_MAX : ALL_MAX;
    if (str.length <= max) return this.raw(to, env);
    const step = max - 200, count = Math.ceil(str.length / step);
    for (let i = 0; i < count; i++) this.raw(to, { y: TAG, n: this.n, s, c: [i, count], d: str.slice(i * step, (i + 1) * step) });
  }
  raw(to, env) { try { to ? iu.sendTo(to, env) : iu.send(env); } catch (e) { } }
  // an envelope arrived: the whole thing once, or null (a part, a repeat, or not ours)
  in(from, d) {
    if (!d || d.y !== TAG || typeof d.n !== 'string' || !Number.isInteger(d.s)) return null;
    const key = from + ':' + d.n;
    if (Array.isArray(d.c)) {
      const [i, count] = d.c, pk = key + ':' + d.s;
      if (!Number.isInteger(i) || !Number.isInteger(count) || count < 1 || count > 64 || i < 0 || i >= count || typeof d.d !== 'string') return null;
      let p = this.parts.get(pk);
      if (!p) { p = { got: 0, bits: Array(count).fill(null), t: Date.now() }; this.parts.set(pk, p); }
      if (p.bits[i] == null) { p.bits[i] = d.d; p.got++; }
      for (const [k, q] of this.parts) if (Date.now() - q.t > 5000) this.parts.delete(k);
      if (p.got < count) return null;
      this.parts.delete(pk);
      try { d = JSON.parse(p.bits.join('')); } catch (e) { return null; }
      if (!d || d.y !== TAG) return null;
    }
    let seen = this.seen.get(key);
    if (!seen) { seen = { set: new Set(), top: 0 }; this.seen.set(key, seen); }
    if (seen.set.has(d.s) || d.s <= seen.top - 400) return null; // a repeat
    seen.set.add(d.s); seen.top = Math.max(seen.top, d.s);
    if (seen.set.size > 600) for (const x of seen.set) { if (x <= seen.top - 400) seen.set.delete(x); }
    return d;
  }
}

// ---------------------------------------------------------------- host
// same job as HostNet in net.js: every other player in the IU room is a link to the Server
export class IuHostNet {
  constructor(server, onOpen) {
    this.server = server; this.wire = new Wire(); this.links = new Map(); this.last = 0; this.paused = false;
    this.off = onRoom((type, e) => {
      if (type === 'message') this.onMsg(e.from, e.data);
      else if (type === 'room') this.sync();
      else if (type === 'offline') { this.paused = true; for (const l of this.links.values()) { l.q = []; l.snap = null; } }
    });
    setTimeout(() => onOpen(server.code), 0);
  }
  // someone left the room: they leave the game. Back from offline: tell everyone everything again.
  sync() {
    const here = new Set(room.players);
    for (const [pid, l] of this.links) if (!here.has(pid)) { this.links.delete(pid); this.server.leave(l.id); }
    if (this.paused) { this.paused = false; this.server.dirty = true; }
  }
  linkSend(pid) {
    return (m) => {
      const l = this.links.get(pid);
      if (!l) return;
      if (m instanceof ArrayBuffer) l.snap = m; else l.q.push(m);
    };
  }
  onMsg(from, data) {
    if (!from || from === room.self || !room.players.includes(from)) return; // only players IU says are in this room
    const d = this.wire.in(from, data); if (!d) return;
    if (d.ctl === 'sync') { this.server.dirty = true; return; }
    if (!Array.isArray(d.m)) return;
    for (const m of d.m.slice(0, 64)) {
      if (!m || typeof m !== 'object' || typeof m.t !== 'string') continue;
      const l = this.links.get(from);
      if (m.t === 'hello') {
        // the same hello again (it is re-sent until the welcome arrives): already in
        if (l && l.h === d.h) continue;
        // a new hello from someone already in (they reconnected): it replaces the old player, bringing what they had
        if (l) { this.links.delete(from); this.server.leave(l.id); }
        const link = { id: -1, h: d.h, q: [], snap: null };
        this.links.set(from, link);
        const id = this.server.join(m, this.linkSend(from), true);
        if (id < 0) { this.links.delete(from); if (link.q.length) this.wire.out(from, { to: 1, m: link.q }); } else link.id = id;
        continue;
      }
      if (l && l.id >= 0) this.server.onMessage(l.id, m);
    }
  }
  // called from the host tick (it keeps running in a background tab): at most one envelope to all every 50 ms
  pump(now) {
    if (this.paused || now - this.last < RATE) return;
    this.last = now;
    const links = [...this.links.entries()].filter(([, l]) => l.id >= 0);
    if (!links.length) return;
    // a message queued for every link goes to all at once; the rest (a new player's welcome) goes to that player first.
    // With one link nothing goes to all: someone still knocking must never see another player's welcome.
    const count = new Map(), many = links.length > 1;
    for (const [, l] of links) for (const m of l.q) count.set(m, (count.get(m) || 0) + (many ? 1 : 0));
    const all = [], seen = new Set();
    for (const [pid, l] of links) {
      const own = l.q.filter(m => count.get(m) !== links.length);
      if (own.length) this.wire.out(pid, { to: 1, m: own });
      for (const m of l.q) if (count.get(m) === links.length && !seen.has(m)) { seen.add(m); all.push(m); }
    }
    const snap = links[0][1].snap, sameSnap = many && snap && links.every(([, l]) => l.snap === snap);
    if (!sameSnap) for (const [pid, l] of links) if (l.snap) this.wire.out(pid, { to: 1, b: b64(l.snap) });
    if (all.length || sameSnap) this.wire.out(null, sameSnap ? { b: b64(snap), m: all } : { m: all });
    for (const [, l] of links) { l.q = []; l.snap = null; }
  }
  destroy() { this.off(); this.links.clear(); }
}

// ---------------------------------------------------------------- client
// same job as ClientNet in net.js: talk to the room's host
export class IuClientNet {
  constructor(hello, onMsg, onClose, onError) {
    this.wire = new Wire(); this.hello = hello; this.h = this.wire.n; this.onMsg = onMsg; this.onClose = onClose; this.q = []; this.inp = null;
    this.host = room.host; this.welcomed = false; this.closed = false; this.paused = false;
    this.off = onRoom((type, e) => {
      if (type === 'message') this.got(e.from, e.data);
      else if (type === 'offline') { this.paused = true; this.q = []; this.inp = null; }
      else if (type === 'room') {
        if (room.host !== this.host || !room.players.includes(this.host)) return this.close('The host left.');
        if (this.paused) { this.paused = false; if (this.welcomed) this.wire.out(this.host, { ctl: 'sync' }); }
      }
    });
    const t0 = Date.now();
    const knock = () => {
      if (this.closed || this.welcomed) return;
      if (Date.now() - t0 > 15000) { this.destroy(); onError('Could not reach the room\'s host. Try again.', 'timeout'); return; }
      if (!this.paused) this.wire.out(this.host, { h: this.h, m: [this.hello] });
      this.knockT = setTimeout(knock, 1500);
    };
    knock();
    this.timer = setInterval(() => this.flush(), RATE);
  }
  close(why) { if (this.closed) return; this.destroy(); this.onClose(why); }
  got(from, data) {
    if (this.closed || from !== this.host) return; // only the host speaks to us
    const d = this.wire.in(from, data); if (!d) return;
    const ms = Array.isArray(d.m) ? d.m : [];
    if (!this.welcomed) {
      // nothing counts until our own welcome, which comes only to us (the host also talks to everyone else in the room)
      const w = d.to === 1 ? ms.findIndex(m => m && (m.t === 'welcome' || m.t === 'full')) : -1;
      if (w < 0) return;
      if (ms[w].t === 'welcome') { this.welcomed = true; clearTimeout(this.knockT); }
      for (const m of ms.slice(w)) this.onMsg(m);
      return;
    }
    if (typeof d.b === 'string') { try { this.onMsg(unb64(d.b)); } catch (e) { } }
    for (const m of ms) if (m && typeof m === 'object' && typeof m.t === 'string') this.onMsg(m);
  }
  send(m) {
    if (this.closed || this.paused || !this.welcomed) return;
    if (m.t === 'i') { const b = this.inp ? this.inp.b | m.b : m.b; this.inp = { ...m, b }; this.inpB = m.b; } // newest input, but no tapped button is lost
    else this.q.push(m);
  }
  flush() {
    if (this.closed || this.paused || !this.welcomed) return;
    const m = this.q; this.q = [];
    if (this.inp) { m.push(this.inp); this.inp = this.inpB !== this.inp.b ? { ...this.inp, b: this.inpB } : null; }
    if (m.length) this.wire.out(this.host, { m });
  }
  destroy() { this.closed = true; this.off(); clearTimeout(this.knockT); clearInterval(this.timer); }
}
