// DOM UI: lobby panel (vote / shop / players), HUD, kill feed, popups, results.
import { MAPS, VOTE_MAPS } from './maps.js';
import { MODES, UPGRADES, MOVES, UP_COST, UP_MAX, F, upCost } from './config.js';
import { isTouch } from './input.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtT = (s) => { s = Math.max(0, Math.ceil(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

export class UI {
  constructor(app) {
    this.app = app;
    this.panelOpen = false; this.lob = null; this.myId = -1; this.mode = 'lobby';
    this.annT = 0; this.fpsT = 0; this.frames = 0;
    if (isTouch) document.body.classList.add('touch');
    for (const b of document.querySelectorAll('.tabs button')) b.onclick = () => this.tab(b.dataset.tab);
    $('bClose').onclick = () => this.showPanel(false);
    $('bMenu').onclick = () => this.showPanel(true);
    $('bStart').onclick = () => { app.sfx.play('click'); app.send({ t: 'start' }); };
    $('bBotPlus').onclick = () => app.send({ t: 'bots', d: 1 });
    $('bBotMinus').onclick = () => app.send({ t: 'bots', d: -1 });
    $('botLvl').onchange = (e) => app.send({ t: 'botlvl', v: e.target.value });
    $('bCopy').onclick = () => {
      const url = location.origin + location.pathname + '#' + this.code;
      navigator.clipboard?.writeText(url).then(() => this.toast('Invite link copied! Send it to friends.'), () => this.toast('Room code: ' + this.code));
    };
  }
  tab(name) {
    for (const b of document.querySelectorAll('.tabs button')) b.classList.toggle('on', b.dataset.tab === name);
    for (const s of ['vote', 'shop', 'players']) $('t' + s[0].toUpperCase() + s.slice(1)).classList.toggle('on', s === name);
  }
  showPanel(on) {
    this.panelOpen = on;
    $('panel').classList.toggle('hidden', !on);
    this.app.input.enabled = !on;
    if (on && document.pointerLockElement) document.exitPointerLock();
    if (on) this.renderPanel();
  }
  togglePanel() { this.showPanel(!this.panelOpen); }
  setCode(code) {
    this.code = code;
    $('roomCode').textContent = code === 'LOCAL' ? 'Offline' : code;
    $('roomLbl').textContent = code === 'LOCAL' ? '' : 'Room';
    $('bCopy').style.display = code === 'LOCAL' ? 'none' : '';
  }
  // ------------------------------------------------ lobby
  lobby(m, myId) {
    this.lob = m; this.myId = myId;
    const me = m.players.find(p => p.id === myId);
    this.me = me;
    if (me) { $('hudMoney').textContent = '$' + me.money; $('money').textContent = '$' + me.money; $('money2').textContent = '$' + me.money; }
    for (const b of document.querySelectorAll('.tb.sp')) b.classList.toggle('on', !!me?.moves.includes(b.dataset.move));
    if (this.panelOpen) this.renderPanel();
    const isHost = !!me?.host;
    $('bStart').style.display = isHost && m.phase === 'lobby' ? '' : 'none';
    $('botCtl').style.display = isHost ? '' : 'none';
    $('botLvl').value = m.botLevel || 'normal';
  }
  renderPanel() {
    const m = this.lob; if (!m) return;
    const me = this.me, send = this.app.send;
    const votes = (kind, key) => m.players.filter(p => (kind === 'map' ? p.vMap : p.vMode) === key).map(p => `<i style="background:${esc(p.color)}"></i>`).join('');
    $('maps').innerHTML = VOTE_MAPS.map(k => { const d = MAPS[k]; return `<button class="card ${me?.vMap === k ? 'on' : ''}" data-map="${k}"><span class="votes">${votes('map', k)}</span><span class="ic">${d.icon}</span><span class="nm">${esc(d.name)}</span><span class="ds">${esc(d.desc)}</span></button>`; }).join('');
    $('modes').innerHTML = Object.keys(MODES).map(k => { const d = MODES[k]; return `<button class="card ${me?.vMode === k ? 'on' : ''}" data-mode="${k}"><span class="votes">${votes('mode', k)}</span><span class="ic">${d.icon}</span><span class="nm">${esc(d.name)}</span><span class="ds">${esc(d.desc)}</span></button>`; }).join('');
    for (const el of $('maps').children) el.onclick = () => { send({ t: 'vote', kind: 'map', v: el.dataset.map }); this.app.sfx.play('click'); };
    for (const el of $('modes').children) el.onclick = () => { send({ t: 'vote', kind: 'mode', v: el.dataset.mode }); this.app.sfx.play('click'); };
    const money = me?.money ?? 0, shopOpen = m.phase !== 'round';
    $('powerLbl').textContent = me ? `power ${me.power}${shopOpen ? '' : ' · shop opens after the round'}` : '';
    $('ups').innerHTML = Object.keys(UPGRADES).map(k => {
      const d = UPGRADES[k], lv = me?.up[k] || 0, c = upCost(lv), max = lv >= UP_MAX;
      return `<button class="card ${max ? 'owned' : money < c || !shopOpen ? 'cant' : ''}" data-up="${k}"><span class="ic">${d.icon}</span><span class="nm">${d.name}</span><span class="ds">${d.desc}</span><span class="lv">${Array.from({ length: UP_MAX }, (_, i) => `<i class="${i < lv ? 'f' : ''}"></i>`).join('')}</span><span class="cost">${max ? 'MAXED' : '$' + c}</span></button>`;
    }).join('');
    $('moves').innerHTML = Object.keys(MOVES).map(k => {
      const d = MOVES[k], own = me?.moves.includes(k);
      return `<button class="card ${own ? 'owned' : money < d.cost || !shopOpen ? 'cant' : ''}" data-mv="${k}"><span class="ic">${d.icon}</span><span class="nm">${d.name}</span><span class="ds">${d.desc}</span><span class="ds">Key: ${d.key}</span><span class="cost">${own ? 'OWNED' : '$' + d.cost}</span></button>`;
    }).join('');
    for (const el of $('ups').children) el.onclick = () => this.buy(el.dataset.up);
    for (const el of $('moves').children) el.onclick = () => this.buy(el.dataset.mv);
    $('plist').innerHTML = m.players.map(p => `<div class="pl"><span class="dot" style="background:${esc(p.color)}"></span><span class="nm">${esc(p.name)}${p.id === this.myId ? ' (you)' : ''}${p.host ? ' 👑' : ''}${p.bot ? ' 🤖' : ''}<small>power ${p.power} · ${p.wins} wins · ${p.kos} KOs</small></span><span class="m">$${p.money}</span></div>`).join('');
    $('autoT').textContent = m.phase === 'lobby' && m.auto > 0 ? `Next round in ${Math.ceil(m.auto)}s` : m.phase === 'lobby' ? (me?.host ? 'Pick a map & press Start' : 'Waiting for host…') : 'Round in progress — vote for the next one';
  }
  buy(item) {
    const me = this.me; if (!me) return;
    if (this.lob.phase === 'round') { this.toast('The shop opens between rounds'); return; }
    const cost = UPGRADES[item] ? upCost(me.up[item] || 0) : MOVES[item].cost;
    if (me.money < cost) { this.toast('Not enough cash — win rounds and KO stronger players!'); this.app.sfx.play('lose'); return; }
    this.app.send({ t: 'buy', item });
  }
  round(m) {
    if (this.app.attract) return;
    this.mode = m.mode;
    $('results').classList.add('hidden');
    $('hud').classList.remove('hidden');
    if (m.lobby) {
      if (this.app.firstLobby !== false) { this.app.firstLobby = false; this.showPanel(true); }
      else if (this.lob && this.lob.round > 0) { this.showPanel(true); this.tab('shop'); }
      this.announce('🎪 PLAYGROUND', 'Mess around, shop and vote for the next map');
    } else {
      this.showPanel(false);
      const md = MODES[m.mode], mp = MAPS[m.map];
      this.announce(`${mp.icon} ${mp.name.toUpperCase()}`, `${md.icon} ${md.name} — ${md.desc}`);
    }
    $('feed').innerHTML = '';
  }
  // ------------------------------------------------ HUD
  hudData(h, client) {
    if (this.app.attract) return;
    const md = MODES[h.mode], me = client.myId;
    const nm = (id) => esc(client.name(id)), col = (id) => esc(client.players.get(id)?.color || '#fff');
    if (h.mode === 'lobby') {
      $('modeLbl').textContent = '🎪 Playground';
      const a = this.lob?.auto;
      $('timer').textContent = a > 0 ? fmtT(a) : '';
      $('info').textContent = this.lob?.phase === 'results' ? '' : (isTouch ? 'Tap ☰ to shop & vote' : 'Tab: shop & vote');
      $('board').innerHTML = '';
      return;
    }
    $('modeLbl').textContent = `${md.icon} ${md.name}`;
    $('timer').textContent = h.ph === 'intro' ? '' : fmtT(h.left);
    let info = '', board = [];
    const ids = Object.keys(h.sc).map(Number);
    if (h.mode === 'ffa') info = `🧍 ${h.alive} left`;
    if (h.mode === 'koth') { info = `👑 ${Math.floor(h.sc[me] || 0)}/30 · hill moves ${Math.ceil(h.hillT || 0)}s`; board = ids.sort((a, b) => h.sc[b] - h.sc[a]).map(id => [id, Math.floor(h.sc[id])]); }
    if (h.mode === 'gold') { info = `🪙 ${h.sc[me] || 0} coins`; board = ids.sort((a, b) => h.sc[b] - h.sc[a]).map(id => [id, h.sc[id]]); }
    if (h.mode === 'race') {
      const c = h.cp?.[me]; const n = client.inst?.cps.length || 1;
      info = h.fin?.includes(me) ? '🏁 Finished!' : c ? `Lap ${Math.min(2, c[0] + 1)}/2 · CP ${c[1] + 1}/${n}` : '';
      board = ids.sort((a, b) => (h.fin.indexOf(a) + 1 || 99) - (h.fin.indexOf(b) + 1 || 99) || h.sc[b] - h.sc[a]).map(id => [id, h.fin.includes(id) ? '🏁' : h.sc[id]]);
    }
    if (h.mode === 'potato') info = h.bomb >= 0 ? `💣 ${h.bomb === me ? 'YOU!' : client.name(h.bomb)} · ${Math.max(0, h.bl).toFixed(1)}s` : '💣 incoming…';
    $('info').textContent = info;
    $('board').innerHTML = board.slice(0, 8).map(([id, s]) => `<span class="b ${id === me ? 'me' : ''}"><i style="background:${col(id)}"></i>${nm(id)} <b>${s}</b></span>`).join('');
    if (h.mode === 'potato' && h.bomb === me && h.bl < 4) $('info').style.color = '#ff5e3a'; else $('info').style.color = '';
  }
  frame(client, dt) {
    if (this.app.attract) return;
    const me = client.me();
    const chg = me && (me.flags & F.CHG) ? me.chg : 0;
    $('charge').classList.toggle('on', chg > 0);
    $('charge').firstElementChild.style.width = (chg * 100) + '%';
    const locked = !!document.pointerLockElement;
    if (!isTouch) {
      let h = '';
      if (this.panelOpen) h = '';
      else if (!locked) h = '🖱️ Click to play';
      else if (me && (me.flags & F.HOLD)) h = 'Hold RIGHT click to charge, release to THROW · let go of LEFT to drop';
      else if (me && (me.flags & F.HELD)) h = 'You got grabbed! MASH SPACE to escape!';
      else h = 'LMB grab · RMB push/throw · Space jump · V view · Tab shop';
      if (h !== this._hint) { $('hint').textContent = h; this._hint = h; }
      $('hint').style.display = h ? '' : 'none';
    } else if (me && (me.flags & F.HELD)) { if (this._hint !== 'held') { this.pop('MASH ⤒ TO ESCAPE!', 'bad'); this._hint = 'held'; } } else this._hint = '';
    const spec = client.spectating && client.spectate != null;
    $('spec').style.display = spec && !client.isLobby ? 'block' : 'none';
    if (spec) $('spec').textContent = `👀 Spectating ${client.name(client.spectate)} — ${isTouch ? 'tap' : 'click'} to switch`;
    $('cross').style.display = this.app.input.fp || locked ? '' : 'none';
    if (this.annT > 0) { this.annT -= dt; if (this.annT <= 0) $('ann').classList.remove('on'); }
    // fps
    this.frames++; this.fpsT += dt;
    if (this.fpsT > 0.5) { if (this.app.settings.fps) $('fps').textContent = Math.round(this.frames / this.fpsT) + ' fps'; else $('fps').textContent = ''; this.frames = 0; this.fpsT = 0; }
  }
  announce(text, sub = '') {
    if (this.app.attract) return;
    const a = $('ann'); a.querySelector('b').textContent = text; a.querySelector('small').textContent = sub;
    a.classList.remove('on'); void a.offsetWidth; a.classList.add('on'); this.annT = 3.2;
  }
  big(text, sub, cls) {
    if (this.app.attract) return;
    const b = $('big'); b.className = cls || ''; b.innerHTML = esc(text) + (sub ? `<small>${esc(sub)}</small>` : '');
    void b.offsetWidth; b.classList.add('on');
    clearTimeout(this._bigT); this._bigT = setTimeout(() => b.classList.remove('on'), cls === 'bad' ? 2600 : 1300);
  }
  pop(text, cls = '') {
    if (this.app.attract) return;
    const el = document.createElement('div'); el.className = cls; el.textContent = text;
    $('pops').appendChild(el); setTimeout(() => el.remove(), 1900);
  }
  feed(killer, victim, cause, kc, vc, txt) {
    if (this.app.attract) return;
    const el = document.createElement('div');
    el.innerHTML = killer ? `<b style="color:${esc(kc)}">${esc(killer)}</b> yeeted <b style="color:${esc(vc)}">${esc(victim)}</b>` : `<b style="color:${esc(vc)}">${esc(victim)}</b> ${esc(txt)}`;
    $('feed').prepend(el);
    while ($('feed').children.length > 5) $('feed').lastChild.remove();
    setTimeout(() => el.remove(), 6000);
  }
  results(m, myId) {
    if (this.app.attract) return;
    const medal = ['🥇', '🥈', '🥉'];
    $('resTitle').textContent = `${m.rows[0] ? m.rows[0].name : 'Nobody'} wins!`;
    $('resRows').innerHTML = m.rows.map(r => `<div class="rr ${r.id === myId ? 'me' : ''}"><span class="pl">${medal[r.place - 1] || '#' + r.place}</span><span class="who"><b><i style="background:${esc(r.color)}"></i>${esc(r.name)}${r.bot ? ' 🤖' : ''}</b>${r.notes.map(n => `<small>⭐ ${esc(n)}</small>`).join('')}</span><span class="earn">+$${r.earn}</span></div>`).join('');
    $('results').classList.remove('hidden');
    if (document.pointerLockElement) document.exitPointerLock();
  }
  toast(msg) {
    const t = $('toast'); t.textContent = msg; t.classList.add('on');
    clearTimeout(this._toastT); this._toastT = setTimeout(() => t.classList.remove('on'), 3200);
  }
}
