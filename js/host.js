// Authoritative server that runs on the host's browser: lobby, votes, shop, money and round flow.
import { Sim } from './sim.js';
import { ARENA } from './env.js';
import { VOTE_MAPS } from './maps.js';
import { TICK, SNAP_EVERY, MAX_PLAYERS, START_MONEY, PLACE_MONEY, KO_MONEY, UPGRADES, MOVES, MODES, UP_MAX,
  COLORS, BOT_NAMES, upCost, power, cleanAcc, randomAcc, isSafeName, randomSafeName } from './config.js';
import { forgeAttack, cleanForgeText, cleanKey, cleanLabel, defaultLabel, FORGE_SLOTS, SELL_BACK, DEFAULT_KEYS, BOT_FORGE } from './forge.js';

export class Server {
  // pub: the public online room. Everyone who presses "Play Online" lands in it. The people in it vote on the mode,
  // rounds start on their own, bots fill in while few people are on, and a new host keeps everyone's progress
  constructor(code, pub = false) {
    this.code = code;
    this.pub = pub;
    this.players = new Map();
    this.links = new Map();      // id -> { send(msg), remote: bool }
    this.nextId = 1;
    this.phase = 'lobby';
    this.round = 0;
    this.acc = 0;
    this.fxq = [];
    this.auto = -1;
    this.dirty = true;
    this.timer = 0;
    this.lastMap = null;
    this.botLevel = 'normal';
    this.mode = 'random'; // picked by the host (in the public room everyone votes instead)
    this.chaos = true;         // random chaos events during rounds
    this.loadLobby();
  }
  // ------------------------------------------------ connections
  join(hello, send, remote) {
    if (hello.spectate) { const id = this.nextId++; this.links.set(id, { send, remote }); send({ t: 'welcome', id, code: this.code }); send({ t: 'round', map: this.sim.mapId, mode: this.sim.modeId, lobby: this.sim.lobby }); return id; }
    const humans = [...this.players.values()].filter(p => !p.bot);
    if (this.players.size >= MAX_PLAYERS) {
      const bot = [...this.players.values()].find(p => p.bot);
      if (!bot || humans.length >= MAX_PLAYERS) { send({ t: 'full' }); return -1; }
      this.removePlayer(bot.id);
    }
    const id = this.nextId++;
    let name = String(hello.name || 'Player').slice(0, 16);
    if (ARENA && !isSafeName(name)) name = randomSafeName(); // IU Arena: only the ready-made names (other players see them)
    const info = this.makeInfo(id, name, hello.color || COLORS[id % COLORS.length], false);
    info.acc = cleanAcc(hello.acc);
    if (this.pub && hello.carry) this.applyCarry(info, hello.carry);
    this.players.set(id, info);
    this.links.set(id, { send, remote });
    send({ t: 'welcome', id, code: this.code });
    send({ t: 'round', map: this.sim.mapId, mode: this.sim.modeId, lobby: this.sim.lobby });
    if (this.sim.lobby) this.sim.addActor(info);
    this.fx(['ann', `${info.name} joined!`, '']);
    this.dirty = true;
    this.fillBots();
    return id;
  }
  // public room: bots keep it lively while fewer than 4 people are on, and step aside as people join
  fillBots() {
    if (!this.pub) return;
    const all = [...this.players.values()], humans = all.filter(p => !p.bot).length, bots = all.filter(p => p.bot);
    const want = Math.max(0, 4 - humans);
    for (let i = bots.length; i < want; i++) this.addBot();
    for (let i = want; i < bots.length; i++) this.removePlayer(bots[bots.length - 1 - (i - want)].id);
  }
  // progress a player brings along when the public room moves to a new host (checked, like everything from a client)
  applyCarry(p, c) {
    if (!c || typeof c !== 'object') return;
    const n = (v, a, b) => Math.max(a, Math.min(b, Math.floor(+v) || 0));
    p.money = n(c.money, 0, 200000); p.wins = n(c.wins, 0, 1e5); p.kos = n(c.kos, 0, 1e6); p.spent = n(c.spent, 0, 1e6);
    for (const k in p.up) p.up[k] = n(c.up?.[k], 0, UP_MAX);
    p.moves = Array.isArray(c.moves) ? [...new Set(c.moves.filter(m => typeof m === 'string' && MOVES[m]))] : [];
    if (Array.isArray(c.forges)) for (let i = 0; i < FORGE_SLOTS; i++) {
      const f = c.forges[i]; if (!f || typeof f.text !== 'string') continue;
      const t = cleanForgeText(f.text); if (t.length < 2) continue;
      const a = forgeAttack(t, f.lvl); a.key = this.keyFor(p, i, f.key); a.label = cleanLabel(f.label) || defaultLabel(a.name); a.paid = Math.min(a.price, n(f.paid, 0, 1e5)) || a.price;
      p.forges[i] = a;
    }
  }
  leave(id) {
    if (!this.players.has(id)) return;
    const p = this.players.get(id);
    this.removePlayer(id);
    this.fx(['ann', `${p.name} left`, '']);
    this.fillBots();
  }
  removePlayer(id) {
    this.players.delete(id); this.links.delete(id);
    this.sim.removeActor(id);
    this.dirty = true;
  }
  makeInfo(id, name, color, bot) {
    return { id, name, color, bot, money: START_MONEY, up: { str: 0, spd: 0, jmp: 0, bal: 0, grip: 0, chg: 0, wt: 0 }, moves: [], forges: Array(FORGE_SLOTS).fill(null), spent: 0, wins: 0, kos: 0, vMap: null, vMode: null };
  }
  addBot() {
    if (this.players.size >= MAX_PLAYERS) return;
    const used = new Set([...this.players.values()].map(p => p.name));
    const name = BOT_NAMES.filter(n => !used.has(n))[Math.floor(Math.random() * 8)] || 'Bot ' + this.nextId;
    const usedC = new Set([...this.players.values()].map(p => p.color));
    const cols = COLORS.filter(c => !usedC.has(c));
    const id = this.nextId++;
    const info = this.makeInfo(id, name, cols[Math.floor(Math.random() * cols.length)] || COLORS[id % COLORS.length], true);
    info.acc = randomAcc();
    info.vMap = VOTE_MAPS[Math.floor(Math.random() * VOTE_MAPS.length)];
    info.vMode = Object.keys(MODES)[Math.floor(Math.random() * Object.keys(MODES).length)];
    this.players.set(id, info);
    if (this.sim.lobby) this.sim.addActor(info);
    this.dirty = true;
  }
  // ------------------------------------------------ messages from clients
  onMessage(id, m) {
    const p = this.players.get(id); if (!p) return;
    switch (m.t) {
      case 'i': this.sim.setInput(id, m); break;
      case 'vote':
        if (m.kind === 'map' && VOTE_MAPS.includes(m.v)) p.vMap = m.v;
        if (m.kind === 'mode' && (MODES[m.v] || m.v === 'random')) p.vMode = m.v;
        this.dirty = true; break;
      case 'buy': this.buy(p, m.item, m); break;
      case 'sell': this.sellForge(p, m.slot | 0); break;
      case 'forgeset': this.setForgeKey(p, m.slot | 0, m.key, m.label); break;
      case 'start': if (this.isHost(id) && this.phase === 'lobby' && !this.pub) this.startRound(); break;
      case 'bots':
        if (!this.isHost(id) || this.pub) break;
        if (m.d > 0) this.addBot();
        else { const b = [...this.players.values()].reverse().find(x => x.bot); if (b) this.removePlayer(b.id); }
        break;
      case 'setmode': if (this.isHost(id) && !this.pub && (m.v === 'random' || MODES[m.v])) { this.mode = m.v; this.dirty = true; } break;
      case 'chaos': if (this.isHost(id)) { this.chaos = !!m.v; this.dirty = true; } break;
      case 'botlvl': if (this.isHost(id) && ['easy', 'normal', 'hard'].includes(m.v)) { this.botLevel = m.v; this.dirty = true; } break;
      case 'style': p.acc = cleanAcc(m.acc); this.dirty = true; break;
      case 'emote': this.fx(['emote', id, m.e | 0]); break;
    }
  }
  isHost(id) { return this.links.get(id) && !this.links.get(id).remote; }
  // the keys and the phone-button label of an attack: unique among your own attacks
  keyFor(p, slot, want) {
    const used = p.forges.map((x, i) => i !== slot && x ? x.key : null);
    const k = cleanKey(want);
    if (k && !used.includes(k)) return k;
    return [DEFAULT_KEYS[slot], ...DEFAULT_KEYS].find(x => !used.includes(x));
  }
  buy(p, item, m = {}) {
    if (this.phase === 'round' && !this.sim.lobby) return;
    if (item === 'forge') {
      // the Attack Forge: your description becomes one of your (up to 5) attacks, priced by how strong it is
      const slot = m.slot | 0; if (slot < 0 || slot >= FORGE_SLOTS || p.forges[slot]) return;
      const t = cleanForgeText(p.bot ? BOT_FORGE[Math.floor(Math.random() * BOT_FORGE.length)] : m.text);
      if (t.length < 2) return;
      const lvl = p.bot ? 1 + Math.floor(Math.random() * 3) : m.lvl, a = forgeAttack(t, lvl);
      if (p.money < a.price) return;
      a.key = this.keyFor(p, slot, m.key); a.label = cleanLabel(m.label) || defaultLabel(a.name); a.paid = a.price;
      p.money -= a.price; p.spent += a.price; p.forges[slot] = a;
      this.fx(['buy', p.id, item]); this.dirty = true;
      return;
    }
    if (UPGRADES[item]) {
      const lv = p.up[item] || 0, c = upCost(lv);
      if (lv >= UP_MAX || p.money < c) return;
      p.money -= c; p.spent += c; p.up[item] = lv + 1;
    } else if (MOVES[item]) {
      if (p.moves.includes(item) || p.money < MOVES[item].cost) return;
      p.money -= MOVES[item].cost; p.spent += MOVES[item].cost; p.moves.push(item);
    } else return;
    this.fx(['buy', p.id, item]);
    this.dirty = true;
  }
  // sell an attack back for part of what you paid, to free its slot for a new one
  sellForge(p, slot) {
    const a = p.forges[slot]; if (!a || (this.phase === 'round' && !this.sim.lobby)) return;
    p.money += Math.round(a.paid * SELL_BACK / 10) * 10; p.spent = Math.max(0, p.spent - a.paid); p.forges[slot] = null;
    this.fx(['buy', p.id, 'sell']); this.dirty = true;
  }
  setForgeKey(p, slot, key, label) {
    const a = p.forges[slot]; if (!a) return;
    a.key = this.keyFor(p, slot, key); const l = cleanLabel(label); if (l) a.label = l;
    this.dirty = true;
  }
  botShop(p) {
    // now and then a bot forges an attack into a free slot (at most two)
    const free = p.forges.findIndex(x => !x);
    if (free >= 0 && free < 2 && Math.random() < 0.35) this.buy(p, 'forge', { slot: free });
    const items = [...Object.keys(UPGRADES), ...Object.keys(MOVES)];
    for (let n = 0; n < 6; n++) {
      if (Math.random() < 0.25) break;
      const it = items[Math.floor(Math.random() * items.length)];
      const cost = UPGRADES[it] ? upCost(p.up[it] || 0) : (p.moves.includes(it) ? Infinity : MOVES[it].cost);
      if (cost <= p.money * 0.9) this.buy(p, it);
    }
    p.vMap = VOTE_MAPS[Math.floor(Math.random() * VOTE_MAPS.length)];
    p.vMode = Object.keys(MODES)[Math.floor(Math.random() * Object.keys(MODES).length)];
  }
  // ------------------------------------------------ flow
  loadLobby() {
    if (this.sim) this.sim.dispose();
    this.sim = new Sim(this, 'playground', 'lobby', (Math.random() * 1e9) | 0);
    this.phase = 'lobby';
    for (const p of this.players.values()) { this.sim.addActor(p); if (p.bot) this.botShop(p); }
    this.broadcast({ t: 'round', map: 'playground', mode: 'lobby', lobby: true });
    this.auto = this.pub ? (this.round > 0 ? 30 : 25) : this.round > 0 ? 35 : -1;
    this.dirty = true;
  }
  tally(kind, list) {
    const counts = {};
    for (const p of this.players.values()) { const v = kind === 'map' ? p.vMap : p.vMode; if (v) counts[v] = (counts[v] || 0) + 1; }
    let best = [], bc = 0;
    for (const k of list) { const c = counts[k] || 0; if (c > bc) { bc = c; best = [k]; } else if (c === bc && c > 0) best.push(k); }
    if (!best.length) best = list;
    return best[Math.floor(Math.random() * best.length)];
  }
  // public room: the mode with the most votes from people (bots don't vote on modes); ties and Random are a surprise
  modeVote() {
    const counts = {};
    for (const p of this.players.values()) if (!p.bot && p.vMode) counts[p.vMode] = (counts[p.vMode] || 0) + 1;
    let best = [], bc = 0;
    for (const k in counts) { if (counts[k] > bc) { bc = counts[k]; best = [k]; } else if (counts[k] === bc) best.push(k); }
    return best.length ? best[Math.floor(Math.random() * best.length)] : 'random';
  }
  startRound() {
    const map = this.tally('map', VOTE_MAPS);
    const modes = Object.keys(MODES);
    const pick = this.pub ? this.modeVote() : this.mode;
    const mode = MODES[pick] ? pick : modes[Math.floor(Math.random() * modes.length)];
    this.round++;
    this.sim.dispose();
    this.sim = new Sim(this, map, mode, (Math.random() * 1e9) | 0);
    this.phase = 'round';
    this.earn = {}; this.notes = {};
    for (const p of this.players.values()) { this.earn[p.id] = 0; this.notes[p.id] = []; this.sim.addActor(p); }
    this.broadcast({ t: 'round', map, mode, lobby: false });
    this.auto = -1; this.dirty = true;
  }
  onKO(killer, victim, cause, lobby) {
    const v = this.players.get(victim), k = killer != null ? this.players.get(killer) : null;
    let bonus = 0, giant = 0;
    if (!lobby && k && v) {
      k.kos++;
      bonus = KO_MONEY;
      const pk = power(k), pv = power(v);
      if (pv > pk * 1.2) { giant = 1; bonus += 150 + Math.round((pv - pk) * 0.6); this.notes[k.id]?.push(`Giant Slayer vs ${v.name} +$${bonus}`); }
      k.money += bonus; if (this.earn) this.earn[k.id] = (this.earn[k.id] || 0) + bonus;
      this.dirty = true;
    }
    this.fx(['ko', killer ?? -1, victim, cause, bonus, giant]);
  }
  onRoundEnd(rank) {
    const rows = [];
    const powers = rank.map(id => this.players.get(id)).filter(Boolean).map(power);
    const minP = Math.min(...powers);
    // team modes: everyone on the winning team wins (a draw pays both teams the same)
    const sim = this.sim, wt = sim.teams ? sim.winTeam : null;
    rank.forEach((id, i) => {
      const p = this.players.get(id); if (!p) return;
      let m = PLACE_MONEY[i] ?? 100;
      const notes = this.notes[id] || [];
      const team = sim.teams ? (sim.actorById(id)?.team ?? -1) : -1;
      if (wt != null) {
        m = wt < 0 ? 200 : team === wt ? 300 : 130;
        if (team === wt) { p.wins++; notes.push('Team win'); }
        const sc = Math.floor(sim.actorById(id)?.score || 0);
        if (sc > 0) { const b = Math.min(200, sc * 20); m += b; notes.push(`${sim.modeId === 'flag' ? 'Team play' : 'Knockouts'} +$${b}`); }
      } else if (i === 0) {
        p.wins++;
        if (rank.length > 2 && power(p) === minP && powers.some(x => x > minP)) { m += 250; notes.push('Underdog win +$250'); }
        // beat stronger players: bonus for each stronger player finishing below you
      }
      let beat = 0;
      if (wt == null) for (let j = i + 1; j < rank.length; j++) { const o = this.players.get(rank[j]); if (o && power(o) > power(p) * 1.2) beat += Math.round((power(o) - power(p)) * 0.25); }
      if (beat > 0) { beat = Math.min(beat, 600); m += beat; notes.push(`Outplaced stronger players +$${beat}`); }
      p.money += m;
      rows.push({ id, name: p.name, color: p.color, place: i + 1, earn: m + (this.earn[id] || 0), notes, money: p.money, bot: p.bot, team });
    });
    this.resultTeam = wt;
    this.dirty = true;
    this.resultsAt = this.sim.t + 2.2;
    this.pendingResults = rows;
  }
  // ------------------------------------------------ outgoing
  fx(e) { this.fxq.push(e); }
  broadcast(m) { for (const l of this.links.values()) l.send(m); }
  // IU Arena: the attacks go out without the words their owner typed (everyone sees the built name; the owner keeps
  // their own words in their window, see track() in main.js)
  lobbyMsg() {
    return {
      t: 'lobby', phase: this.phase, code: this.code, pub: this.pub, auto: this.auto, round: this.round, botLevel: this.botLevel, mode: this.mode, chaos: this.chaos,
      players: [...this.players.values()].map(p => ({ id: p.id, name: p.name, color: p.color, acc: p.acc, forges: ARENA ? p.forges.map(f => f && { ...f, text: '' }) : p.forges, bot: p.bot, money: p.money, up: p.up, moves: p.moves, wins: p.wins, kos: p.kos, spent: p.spent, power: power(p), vMap: p.vMap, vMode: p.vMode, host: this.isHost(p.id) })),
    };
  }
  // ------------------------------------------------ loop
  update(realDt) {
    this.acc = Math.min(this.acc + realDt, 0.25);
    while (this.acc >= TICK) { this.acc -= TICK; this.tickOnce(); }
  }
  tickOnce() {
    const sim = this.sim;
    let scale = 1;
    if (sim.slowmo > 0) { sim.slowmo -= TICK; scale = 0.3; }
    sim.step(TICK * scale);
    const snap = sim.writeSnap();
    for (const l of this.links.values()) if (!l.remote || sim.tick % SNAP_EVERY === 0) l.send(snap);
    if (this.fxq.length) { const m = { t: 'fx', k: sim.tick, e: this.fxq }; this.fxq = []; this.broadcast(m); }
    if (sim.tick % 15 === 0) this.broadcast({ ...sim.hud(), t: 'hud' });
    // flow timers
    if (this.phase === 'lobby' && this.auto > 0) {
      this.auto -= TICK;
      if (this.auto <= 0) { this.startRound(); return; }
      if (sim.tick % 60 === 0) this.dirty = true;
    }
    if (this.phase === 'round' && this.pendingResults && sim.t >= this.resultsAt) {
      this.broadcast({ t: 'results', rows: this.pendingResults, map: sim.mapId, mode: sim.modeId, team: this.resultTeam ?? null });
      this.pendingResults = null; this.phase = 'results'; this.timer = 9;
    }
    if (this.phase === 'results') { this.timer -= TICK; if (this.timer <= 0) { this.loadLobby(); return; } }
    if (this.dirty) { this.dirty = false; this.broadcast(this.lobbyMsg()); }
  }
}
