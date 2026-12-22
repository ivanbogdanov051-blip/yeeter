// DOM UI: lobby panel (vote / shop / players), HUD, kill feed, popups, results.
import { MAPS, VOTE_MAPS } from './maps.js';
import { MODES, UPGRADES, MOVES, UP_COST, UP_MAX, F, upCost, ACC, ACC_SLOTS } from './config.js';
import { isTouch } from './input.js';
import { forgeAttack, describeForge, forgeExtras, FORGE_COST, REFORGE_COST, FORGE_MAX, FORGE_ADDONS, FORGE_GROUPS } from './forge.js';
const FORGE_IDEAS = ['homing sword throw with lightning', '5 lightning', '3 clones ice punch', 'explosive boomerang', 'orbiting fire swords', 'ice mines x3',
  'homing fireball x3', 'giant hammer slam', 'fire tornado', 'meteor rain', 'banana decoy', 'poison dagger throw', 'shuriken spread', 'frying pan bonk'];

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CAUSE_IC = { lava: '🔥', water: '💦', fall: '💨', space: '🌌', bomb: '💣' };
const kb = (k) => `<kbd>${k}</kbd>`;
// how to use a move on a phone (the rest just have their own icon button)
const SHAPE_SHORT = { ring: 'Burst', cone: 'Cone', beam: 'Beam', strike: 'Sky strike', dash: 'Dash', vortex: 'Vortex', projectile: 'Projectile', orbit: 'Orbit', trap: 'Mine' };
const TOUCH_USE = { djump: 'tap ⤒ again in the air', glide: 'hold ⤒ while falling', pound: 'tap ⤓ in the air', kick: 'hold the 🦶 button, let go to kick', clap: 'hold the 👏 button, let go to clap', jet: 'hold the 🎒 button', blower: 'hold the 🍃 button', forge: 'tap the ⭐ button' };
// accessory picker (menu + Style tab): one row of buttons per slot
export function renderStyle(el, acc, onPick) {
  el.innerHTML = Object.keys(ACC).map(slot => `<div class="slot"><b>${ACC_SLOTS[slot]}</b>${Object.keys(ACC[slot]).map(k => { const d = ACC[slot][k]; return `<button data-s="${slot}" data-k="${k}" class="${(acc[slot] || 'none') === k ? 'on' : ''}" title="${esc(d.name)}${d.anim ? ' (animated)' : ''}">${d.icon}${d.anim ? '<i>✦</i>' : ''}</button>`; }).join('')}</div>`).join('');
  for (const b of el.querySelectorAll('button')) b.onclick = () => onPick(b.dataset.s, b.dataset.k);
}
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
    $('chaosSel').onchange = (e) => app.send({ t: 'chaos', v: e.target.value === '1' });
    $('bCopy').onclick = () => {
      const url = location.origin + location.pathname + '#' + this.code;
      navigator.clipboard?.writeText(url).then(() => this.toast('Invite link copied! Send it to friends.'), () => this.toast('Room code: ' + this.code));
    };
  }
  tab(name) {
    for (const b of document.querySelectorAll('.tabs button')) b.classList.toggle('on', b.dataset.tab === name);
    for (const s of ['vote', 'shop', 'style', 'players']) $('t' + s[0].toUpperCase() + s.slice(1)).classList.toggle('on', s === name);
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
    $('chaosSel').value = m.chaos === false ? '0' : '1';
  }
  renderPanel() {
    const m = this.lob; if (!m) return;
    const me = this.me, send = this.app.send;
    const votes = (kind, key) => m.players.filter(p => (kind === 'map' ? p.vMap : p.vMode) === key).map(p => `<i style="background:${esc(p.color)}"></i>`).join('');
    const card = (attr, k, d, on, kind) => `<button class="card vote ${on ? 'on' : ''}" data-${attr}="${k}" title="${esc(d.desc)}"><span class="ic">${d.icon}</span><span class="nm">${esc(d.name)}</span><span class="votes">${votes(kind, k)}</span></button>`;
    $('maps').innerHTML = VOTE_MAPS.map(k => card('map', k, MAPS[k], me?.vMap === k, 'map')).join('');
    // the host picks the mode; everyone else sees the pick
    const host = !!me?.host, pick = m.mode || 'random';
    const RND = { name: 'Random', icon: '🎲', desc: 'A surprise mode every round.' };
    const mcard = (k, d) => `<button class="card vote ${pick === k ? 'on' : ''} ${host ? '' : 'locked'}" data-mode="${k}" title="${esc(d.desc)}"><span class="ic">${d.icon}</span><span class="nm">${esc(d.name)}</span><span class="pick">${pick === k ? 'HOST PICK' : ''}</span></button>`;
    $('modes').innerHTML = [mcard('random', RND), ...Object.keys(MODES).map(k => mcard(k, MODES[k]))].join('');
    $('modePick').textContent = host ? '· you pick' : '· host picks';
    $('mapDesc').textContent = me?.vMap ? MAPS[me.vMap].desc : 'Tap a map to vote.';
    $('modeDesc').textContent = (MODES[pick] || RND).desc + (host ? '' : ' (chosen by the host)');
    for (const el of $('maps').children) el.onclick = () => { send({ t: 'vote', kind: 'map', v: el.dataset.map }); this.app.sfx.play('click'); };
    for (const el of $('modes').children) el.onclick = () => { if (!host) { this.toast('Only the host can pick the mode'); return; } send({ t: 'setmode', v: el.dataset.mode }); this.app.sfx.play('click'); };
    const money = me?.money ?? 0, shopOpen = m.phase !== 'round';
    $('powerLbl').textContent = me ? (shopOpen ? `power ${me.power}` : 'Shop opens after the round') : '';
    $('ups').innerHTML = Object.keys(UPGRADES).map(k => {
      const d = UPGRADES[k], lv = me?.up[k] || 0, c = upCost(lv), max = lv >= UP_MAX;
      return `<button class="card item ${max ? 'owned' : money < c || !shopOpen ? 'cant' : ''}" data-up="${k}" title="${esc(d.desc)}"><span class="ic">${d.icon}</span><span class="nm">${d.name}</span><span class="lv">${Array.from({ length: UP_MAX }, (_, i) => `<i class="${i < lv ? 'f' : ''}"></i>`).join('')}</span><span class="cost">${max ? 'MAX' : '$' + c}</span></button>`;
    }).join('');
    // the Attack Forge gets its own banner at the top of the shop instead of hiding at the end of the moves
    const fOwn = !!me?.moves.includes('forge'), fb = $('forgeBanner');
    fb.className = 'fbanner' + (this.sel === 'forge' ? ' on' : '') + (!fOwn && shopOpen && money >= FORGE_COST ? ' ready' : '');
    fb.innerHTML = `<span class="ic">⭐</span><span class="t"><b>Attack Forge</b><small>${fOwn ? esc(me.forge?.name || 'Your own attack') : 'Make your own attack'}</small></span><span class="cost">${fOwn ? 'Edit' : '$' + FORGE_COST}</span>`;
    fb.onclick = () => { if (this.sel !== 'forge') { this.sel = 'forge'; this.app.sfx.play('click'); this.renderPanel(); } $('forgeIn')?.focus(); };
    $('moves').innerHTML = Object.keys(MOVES).filter(k => k !== 'forge').map(k => {
      const d = MOVES[k], own = me?.moves.includes(k);
      return `<button class="card item ${own ? 'owned' : money < d.cost || !shopOpen ? 'cant' : ''}" data-mv="${k}" title="${esc(d.desc)}"><span class="ic">${d.icon}</span><span class="nm">${d.name}</span><span class="key">${isTouch ? '' : esc(d.key)}</span><span class="cost">${own ? '✓' : '$' + d.cost}</span></button>`;
    }).join('');
    // tap once to see what it does, tap again (or press Buy) to buy it
    const pickCard = (k) => { if (this.sel === k) this.buy(k); else { this.sel = k; this.app.sfx.play('click'); this.renderPanel(); } };
    for (const el of $('ups').children) { el.classList.toggle('on', el.dataset.up === this.sel); el.onclick = () => pickCard(el.dataset.up); }
    for (const el of $('moves').children) { el.classList.toggle('on', el.dataset.mv === this.sel); el.onclick = () => pickCard(el.dataset.mv); }
    this.renderInfo(me, money, shopOpen);
    renderStyle($('panelStyle'), this.app.acc || {}, (slot, k) => { this.app.setAcc(slot, k); this.app.sfx.play('click'); this.renderPanel(); });
    $('plist').innerHTML = m.players.map(p => `<div class="pl ${p.id === this.myId ? 'me' : ''}"><span class="dot" style="background:${esc(p.color)}"></span><span class="nm">${esc(p.name)}${p.host ? ' 👑' : ''}${p.bot ? ' 🤖' : ''}<small>${p.wins} wins · ${p.kos} KOs · power ${p.power}</small></span><span class="m">$${p.money}</span></div>`).join('');
    $('autoT').textContent = m.phase === 'lobby' && m.auto > 0 ? `Next round in ${Math.ceil(m.auto)}s` : m.phase === 'lobby' ? (me?.host ? 'Vote, then press Start' : 'Waiting for host…') : 'Voting for the next round';
  }
  // the Attack Forge editor: type a description, see the attack it makes, then buy it. Built once and then only
  // updated, so lobby refreshes don't wipe what you're typing.
  renderForge(me, money, shopOpen) {
    const box = $('shopInfo'), own = !!me?.moves.includes('forge'), cost = own ? REFORGE_COST : FORGE_COST;
    if (!box.querySelector('#forgeIn')) {
      box.innerHTML = `<div class="fhead"><span class="ic">⭐</span><div><b>Attack Forge</b><p>Type an attack. The game builds it for you.</p></div></div>
        <textarea id="forgeIn" maxlength="${FORGE_MAX}" rows="2" placeholder="e.g. throw a homing sword that explodes with lightning"></textarea>
        <div class="fideas">${FORGE_IDEAS.map(t => `<button data-t="${esc(t)}">${esc(t)}</button>`).join('')}</div>
        <div class="faddons">${FORGE_GROUPS.map(([g, l]) => `<div><small>${l}</small>${FORGE_ADDONS.filter(o => o.g === g).map(o => `<button data-k="${o.k}" data-v="${o.v}">${o.icon} ${esc(o.label)}</button>`).join('')}</div>`).join('')}</div>
        <div id="forgePrev" class="fprev"></div><small id="forgeUse"></small><button class="btn buyb" id="forgeBuy"></button>`;
      const inp = $('forgeIn'); inp.value = this.forgeText || '';
      inp.oninput = () => { this.forgeText = inp.value; this.renderForge(this.me, this.me?.money ?? 0, this.lob?.phase !== 'round'); };
      inp.addEventListener('keydown', (e) => e.stopPropagation());
      for (const b of box.querySelectorAll('.fideas button')) b.onclick = () => { inp.value = this.forgeText = b.dataset.t; this.renderForge(this.me, this.me?.money ?? 0, this.lob?.phase !== 'round'); };
      // option chips add (or take back) a phrase the keyword reader understands; one per group
      for (const b of box.querySelectorAll('.faddons button')) b.onclick = () => {
        const o = FORGE_ADDONS.find(x => x.k === b.dataset.k && x.v === b.dataset.v); if (!o) return;
        let t = this.forgeText || '';
        const rm = (ph) => { const i = t.toLowerCase().lastIndexOf(ph); if (i >= 0) t = (t.slice(0, i) + t.slice(i + ph.length)).replace(/\s+/g, ' ').trim(); };
        const cur = t.trim().length >= 2 ? forgeAttack(t) : null;
        if (cur && String(cur[o.k]) === o.v && (o.k !== 'anim' || cur.animSet)) rm(o.add);
        else { for (const x of FORGE_ADDONS) if (x.k === o.k) rm(x.add); t = (t.trim() + ' ' + o.add).trim(); }
        if (t.length > FORGE_MAX) { this.toast('Too long: take out a few words first'); return; }
        inp.value = this.forgeText = t; this.app.sfx.play('click');
        this.renderForge(this.me, this.me?.money ?? 0, this.lob?.phase !== 'round');
      };
      $('forgeBuy').onclick = () => this.buyForge();
    }
    const text = (this.forgeText || '').trim(), f = text.length >= 2 ? forgeAttack(text) : null, cur = me?.forge;
    // short preview: name, what it does, then the numbers as small chips
    const line = (x, lbl) => { const r = x.shape === 'beam' || x.shape === 'dash' || x.shape === 'projectile' ? x.range : x.radius;
      return `<b>${lbl ? `<em>${esc(lbl)}</em>` : ''}${x.icon} ${esc(x.name)}</b><span>${esc(SHAPE_SHORT[x.shape] || x.shape)} · ${esc(describeForge(x)[1])}</span>`
        + `<span class="chips"><i>💥 ${x.power}</i><i>📏 ${r} m</i><i>⏱ ${x.cd} s</i></span>`
        + (forgeExtras(x).length ? `<span class="chips xtra">${forgeExtras(x).map(e => `<i>${e.icon} ${esc(e.label)}</i>`).join('')}</span>` : ''); };
    $('forgePrev').innerHTML = (f ? line(f, own ? 'New' : '') + (f.guessed ? '<span class="dim">No keywords found, so it picked for you.</span>' : '') : '<span class="dim">Your attack shows up here.</span>')
      + (cur ? `<hr>${line(cur, 'Yours')}` : '');
    for (const b of box.querySelectorAll('.faddons button')) b.classList.toggle('on', !!f && String(f[b.dataset.k]) === b.dataset.v && (b.dataset.k !== 'anim' || f.animSet));
    $('forgeUse').textContent = 'Use: ' + (isTouch ? 'tap the ⭐ button' : 'U') + (own ? ' · you own this' : '');
    const why = !shopOpen ? 'Shop opens after the round' : money < cost ? `Need $${cost - money} more` : !f ? 'Describe it first' : '';
    const b = $('forgeBuy'); b.disabled = !!why; b.textContent = why || (own ? `Re-forge $${cost}` : `Forge it! $${cost}`);
  }
  buyForge() {
    const me = this.me, text = (this.forgeText || '').trim(); if (!me || text.length < 2) return;
    if (this.lob.phase === 'round') { this.toast('The shop opens between rounds'); return; }
    const cost = me.moves.includes('forge') ? REFORGE_COST : FORGE_COST;
    if (me.money < cost) { this.toast('Not enough cash yet: the Attack Forge costs $' + cost); this.app.sfx.play('lose'); return; }
    this.app.send({ t: 'buy', item: 'forge', text }); this.app.sfx.play('buy');
    this.toast(`⭐ Forged: ${forgeAttack(text).name}! Press ${isTouch ? '⭐' : 'U'} to use it.`);
  }
  renderInfo(me, money, shopOpen) {
    const box = $('shopInfo'), k = this.sel, up = UPGRADES[k], mv = MOVES[k], d = up || mv;
    box.classList.toggle('forgebox', k === 'forge');
    if (k === 'forge') return this.renderForge(me, money, shopOpen);
    if (!d) { box.innerHTML = '<p class="hint">Tap an item to see what it does.</p>'; return; }
    let use, state, cost, can;
    if (up) {
      const lv = me?.up[k] || 0; cost = upCost(lv); can = lv < UP_MAX;
      use = 'Upgrade · always on';
      state = can ? `Level ${lv} → ${lv + 1} of ${UP_MAX}` : 'Maxed out';
    } else {
      const own = !!me?.moves.includes(k); cost = mv.cost; can = !own;
      use = mv.key === 'passive' ? 'Passive · always on' : 'Use: ' + (isTouch ? (TOUCH_USE[k] || `tap the ${mv.icon} button`) : mv.key);
      state = own ? 'You own this' : '';
    }
    const why = !can ? '' : !shopOpen ? 'Shop opens after the round' : money < cost ? `Need $${cost - money} more` : '';
    box.innerHTML = `<span class="ic">${d.icon}</span><div class="txt"><b>${esc(d.name)}</b><p>${esc(d.desc)}</p><small>${esc(use)}${state ? ' · ' + esc(state) : ''}</small></div>`
      + (can ? `<button class="btn buyb" ${why ? 'disabled' : ''}>${why ? esc(why) : 'Buy $' + cost}</button>` : '');
    const b = box.querySelector('.buyb'); if (b) b.onclick = () => this.buy(k);
  }
  buy(item) {
    const me = this.me; if (!me) return;
    if (item === 'forge') { $('forgeIn')?.focus(); return; }
    if (me.moves.includes(item) || (UPGRADES[item] && (me.up[item] || 0) >= UP_MAX)) return;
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
      this.announce('Playground', isTouch ? 'Tap ☰ to vote & shop' : 'Press Tab to vote & shop');
    } else {
      this.showPanel(false);
      const md = MODES[m.mode], mp = MAPS[m.map];
      this.announce(`${mp.icon} ${mp.name}`, `${md.icon} ${md.name}`);
      this.tipUntil = performance.now() + 9000;
    }
    $('feed').innerHTML = '';
  }
  // ------------------------------------------------ HUD
  hudData(h, client) {
    if (this.app.attract) return;
    const md = MODES[h.mode], me = client.myId;
    const nm = (id) => esc(client.name(id)), col = (id) => esc(client.players.get(id)?.color || '#fff');
    $('ev').textContent = h.ev ? `${h.ev} ${Math.ceil(h.evL)}s` : '';
    if (h.mode === 'lobby') {
      $('modeLbl').textContent = '🎪';
      const a = this.lob?.auto;
      $('timer').textContent = a > 0 ? fmtT(a) : '';
      $('info').textContent = this.lob?.phase === 'results' ? '' : 'Warm-up';
      $('board').innerHTML = '';
      return;
    }
    $('modeLbl').textContent = md.icon; $('modeLbl').title = md.name;
    $('timer').textContent = h.ph === 'intro' ? '' : fmtT(h.left);
    let info = '', board = [];
    const ids = Object.keys(h.sc).map(Number);
    if (h.mode === 'ffa') info = `${h.alive} left`;
    if (h.mode === 'koth') { info = `${Math.floor(h.sc[me] || 0)} / 30`; board = ids.sort((a, b) => h.sc[b] - h.sc[a]).map(id => [id, Math.floor(h.sc[id])]); }
    if (h.mode === 'gold') { info = `${h.sc[me] || 0} coins`; board = ids.sort((a, b) => h.sc[b] - h.sc[a]).map(id => [id, h.sc[id]]); }
    if (h.mode === 'race') {
      const c = h.cp?.[me]; const n = client.inst?.cps.length || 1;
      info = h.fin?.includes(me) ? 'Finished!' : c ? `Lap ${Math.min(2, c[0] + 1)}/2 · ${c[1] + 1}/${n}` : '';
      board = ids.sort((a, b) => (h.fin.indexOf(a) + 1 || 99) - (h.fin.indexOf(b) + 1 || 99) || h.sc[b] - h.sc[a]).map(id => [id, h.fin.includes(id) ? '🏁' : h.sc[id]]);
    }
    if (h.mode === 'bounty') {
      info = `${Math.floor(h.sc[me] || 0)} / 15 KOs${h.bty === me ? ' · 🎯 YOU HAVE THE BOUNTY' : ''}`;
      board = ids.sort((a, b) => h.sc[b] - h.sc[a]).map(id => [id, (id === h.bty ? '🎯 ' : '') + Math.floor(h.sc[id])]);
    }
    if (h.mode === 'infect') {
      const z = h.zom || [];
      info = !h.inf ? 'Infection starting…' : z.includes(me) ? `🧟 ZOMBIE · ${h.hum} humans left` : `🧍 SURVIVE · ${h.hum} humans left`;
      board = ids.sort((a, b) => (z.includes(a) - z.includes(b)) || h.sc[b] - h.sc[a]).map(id => [id, z.includes(id) ? '🧟' : '🧍']);
    }
    if (h.mode === 'potato') info = h.bomb >= 0 ? `${h.bomb === me ? 'YOU' : client.name(h.bomb)} · ${Math.max(0, h.bl).toFixed(1)}s` : 'Bomb incoming';
    $('info').textContent = info;
    $('board').innerHTML = board.slice(0, 5).map(([id, s]) => `<span class="b ${id === me ? 'me' : ''}"><i style="background:${col(id)}"></i>${nm(id)} <b>${s}</b></span>`).join('');
    if (h.mode === 'potato' && h.bomb === me && h.bl < 4) $('info').style.color = '#ff5e3a'; else $('info').style.color = '';
  }
  frame(client, dt) {
    if (this.app.attract) return;
    const me = client.me();
    const chg = me && (me.flags & F.CHG) ? me.chg : 0;
    $('charge').classList.toggle('on', chg > 0);
    $('charge').firstElementChild.style.width = (chg * 100) + '%';
    const locked = !!document.pointerLockElement;
    // one short, contextual hint at a time
    const T = isTouch, f = me ? me.flags : 0;
    let h = '';
    if (this.panelOpen) h = '';
    else if (!T && !locked) h = 'Click to play';
    else if (f & F.HELD) h = T ? 'Mash ⤒ to escape!' : `Mash ${kb('Space')} to escape!`;
    else if (me && (me.ex & 8)) h = T ? '⤒ climb · release ✊ to drop' : `${kb('Space')} climb · release ${kb('LMB')} to drop`;
    else if (f & F.RAG) h = T ? 'Hold ✊ near an edge to catch it' : `Hold ${kb('LMB')} near an edge to catch it`;
    else if (f & F.HOLD) h = T ? 'Hold 💥 to charge, release to throw' : `Hold ${kb('RMB')} to charge, release to throw`;
    else if (!T && performance.now() < (this.tipUntil || 0)) h = `${kb('LMB')} grab ${kb('RMB')} throw ${kb('C')} slide ${kb('V')} view`;
    if (h !== this._hint) { $('hint').innerHTML = h; this._hint = h; }
    $('hint').style.display = h ? '' : 'none';
    $('cross').classList.toggle('grab', !!client.canGrab);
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
    const ic = CAUSE_IC[cause] || '💥';
    el.innerHTML = killer ? `<b style="color:${esc(kc)}">${esc(killer)}</b> <span>${ic}</span> <b style="color:${esc(vc)}">${esc(victim)}</b>` : `<span>${ic}</span> <b style="color:${esc(vc)}">${esc(victim)}</b>`;
    el.title = txt;
    $('feed').prepend(el);
    while ($('feed').children.length > 4) $('feed').lastChild.remove();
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
