// LOCAL IMITATION of IU Arena's globalThis.IUArena, for tests only (there is no access to IU's real service here).
// It follows the IU guide (v1): storage.getItem/setItem + 'saved', join({mode,limit,code}), leave, send, sendTo,
// roomCode, events room/message/offline/roomError, error 4013. Each test window is one IU player (playerId);
// the rooms and the per-player storage live here in Node and talk to the windows through Playwright bindings.
// It also counts what the game sends, to compare with IU's limits (8192 chars to all, 65536 to one, ~20 messages/s).

const PAGE_SIDE = `(() => {
  if (!(location.href === 'about:srcdoc' || /\\/arena\\//.test(location.pathname))) return;
  const cfg = globalThis.__IU_CFG__; if (!cfg) return;
  const handlers = {};
  const call = (op, ...a) => globalThis.__iuCall(op, a);
  globalThis.__iuEmit = (t, d) => { for (const f of handlers[t] || []) { try { f(d); } catch (e) { console.error(e); } } };
  globalThis.IUArena = {
    gameId: 'yeeter-test', playerId: cfg.pid,
    storage: { getItem: (k) => call('get', k), setItem: (k, v) => call('set', k, v) },
    on(t, f) { (handlers[t] ||= []).push(f); },
    join(o) { call('join', o || {}); }, leave() { call('leave'); },
    send(d) { call('send', d); }, sendTo(id, d) { call('sendTo', id, d); },
    roomCode() { return Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('').toUpperCase(); },
  };
  call('hello');
})();`;

export class IuMock {
  constructor() {
    this.stores = new Map();   // playerId -> Map(key -> string)
    this.rooms = new Map();    // room key -> { key, mode, limit, code, members: [pid], host }
    this.where = new Map();    // pid -> room key
    this.frames = new Map();   // pid -> frame
    this.q = new Map();        // pid -> promise chain (keeps delivery in order)
    this.offline = new Set();
    this.dup = new Set();      // pids whose outgoing messages are delivered twice
    this.log = new Map();      // pid -> [{to, data, t}]
    this.stats = { tooBigAll: 0, tooBigOne: 0, maxPerSec: 0, perSec: new Map(), biggest: 0, sent: 0 };
    this.rev = 0;
  }
  // a new window for player pid (one Playwright context per player and device)
  async attach(ctx, pid) {
    await ctx.addInitScript({ content: `globalThis.__IU_CFG__ = ${JSON.stringify({ pid })};\n${PAGE_SIDE}` });
    await ctx.exposeBinding('__iuCall', (src, op, args) => this.call(pid, src.frame, op, args));
  }
  // events reach a window in order, in batches (one round trip per batch: a busy window then doesn't fall behind)
  emit(pid, type, data) {
    if (!this.frames.get(pid)) return;
    const q = this.q.get(pid) || { list: [], busy: false }; this.q.set(pid, q);
    q.list.push([type, data]);
    if (!q.busy) this.pump(pid, q);
  }
  async pump(pid, q) {
    q.busy = true;
    while (q.list.length) {
      const batch = q.list.splice(0), f = this.frames.get(pid); if (!f) { q.list.length = 0; break; }
      await f.evaluate((b) => { for (const [t, d] of b) globalThis.__iuEmit?.(t, d); }, batch).catch(() => { });
    }
    q.busy = false;
  }
  roomInfo(r, pid) { return { self: pid, players: r.members.map(id => ({ id })), host: r.host, mode: r.mode, limit: r.limit }; }
  announce(r) { for (const id of r.members) this.emit(id, 'room', this.roomInfo(r, id)); }
  call(pid, frame, op, args) {
    if (op === 'hello') { this.frames.set(pid, frame); return; }
    if (op === 'get') { const v = this.stores.get(pid)?.get(args[0]); return v === undefined ? null : v; }
    if (op === 'set') {
      const [k, v] = args;
      if (typeof k !== 'string' || typeof v !== 'string') throw Error('storage: strings only');
      if (v.length > 512 * 1024) throw Error('storage: too big');
      if (!this.stores.has(pid)) this.stores.set(pid, new Map());
      const s = this.stores.get(pid); s.set(k, v);
      if (s.size > 128) throw Error('storage: too many keys');
      this.emit(pid, 'saved', { rev: ++this.rev });
      return true;
    }
    if (op === 'join') return this.join(pid, args[0] || {});
    if (op === 'leave') return this.leave(pid);
    if (op === 'send' || op === 'sendTo') {
      const data = op === 'send' ? args[0] : args[1];
      const to = op === 'sendTo' ? args[0] : null;
      return this.deliver(pid, to, data);
    }
  }
  join(pid, o) {
    const err = (code) => this.emit(pid, 'roomError', { code });
    if (o.mode !== undefined && !/^[a-z0-9_-]{1,32}$/.test(o.mode)) return err(4013);
    if (o.limit !== undefined && !(Number.isInteger(o.limit) && o.limit >= 2 && o.limit <= 16)) return err(4013);
    if (o.code !== undefined && !/^[0-9A-F]{12}$/.test(o.code)) return err(4013);
    this.leave(pid);
    const mode = o.mode || 'default', limit = o.limit || 8;
    let r;
    if (o.code) {
      const key = mode + '|' + limit + '|' + o.code;
      r = this.rooms.get(key);
      if (r && r.members.length >= r.limit) return err(4013);
      if (!r) { r = { key, mode, limit, code: o.code, members: [], host: null }; this.rooms.set(key, r); }
    } else {
      // matchmaking: the first public room of this mode with space
      r = [...this.rooms.values()].find(x => !x.code && x.mode === mode && x.limit === limit && x.members.length < x.limit);
      if (!r) { const key = mode + '|' + limit + '|pub' + Math.random().toString(36).slice(2, 7); r = { key, mode, limit, code: null, members: [], host: null }; this.rooms.set(key, r); }
    }
    r.members.push(pid); this.where.set(pid, r.key);
    if (!r.host) r.host = pid;
    this.announce(r);
  }
  leave(pid) {
    const key = this.where.get(pid); if (!key) return;
    this.where.delete(pid);
    const r = this.rooms.get(key); if (!r) return;
    r.members = r.members.filter(x => x !== pid);
    if (!r.members.length) { this.rooms.delete(key); return; }
    if (r.host === pid) r.host = r.members[0];
    this.announce(r);
  }
  deliver(from, to, data) {
    const key = this.where.get(from); if (!key || this.offline.has(from)) return;
    const r = this.rooms.get(key);
    const size = JSON.stringify({ from, data }).length;
    this.stats.biggest = Math.max(this.stats.biggest, size); this.stats.sent++;
    if (!to && size > 8192) { this.stats.tooBigAll++; return; }
    if (to && size > 65536) { this.stats.tooBigOne++; return; }
    const sec = Math.floor(Date.now() / 1000), k = from + ':' + sec, n = (this.stats.perSec.get(k) || 0) + 1;
    this.stats.perSec.set(k, n); this.stats.maxPerSec = Math.max(this.stats.maxPerSec, n);
    const copy = JSON.parse(JSON.stringify(data)); // JSON only, like IU
    (this.log.get(from) || this.log.set(from, []).get(from)).push({ to, data: copy });
    const targets = to ? (r.members.includes(to) ? [to] : []) : r.members.filter(x => x !== from);
    for (const t of targets) {
      if (this.offline.has(t)) continue;
      this.emit(t, 'message', { from, data: copy });
      if (this.dup.has(from)) this.emit(t, 'message', { from, data: copy });
    }
  }
  // the window lost its connection for a while, then IU reconnected it (same room)
  async goOffline(pid, ms) {
    this.offline.add(pid); this.emit(pid, 'offline', {});
    await new Promise(r => setTimeout(r, ms));
    this.offline.delete(pid);
    const r = this.rooms.get(this.where.get(pid)); if (r) this.emit(pid, 'room', this.roomInfo(r, pid));
  }
  // send again something this player sent earlier (a replayed message)
  replay(pid, pick) {
    const items = (this.log.get(pid) || []).filter(pick); const it = items[items.length - 1]; if (!it) return false;
    const r = this.rooms.get(this.where.get(pid)); if (!r) return false;
    const targets = it.to ? [it.to] : r.members.filter(x => x !== pid);
    for (const t of targets) this.emit(t, 'message', { from: pid, data: it.data });
    return true;
  }
  closed(pid) { this.leave(pid); this.frames.delete(pid); }
}
