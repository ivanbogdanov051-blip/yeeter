// Entry point: menu, settings, starting/joining games, main loop.
import { Engine, autoQuality } from './engine.js';
import { Input, isTouch } from './input.js';
import { Sfx } from './audio.js';
import { UI, renderStyle } from './ui.js';
import { Client } from './client.js';
import { Server } from './host.js';
import { HostNet, ClientNet, makeCode, PUBLIC_CODES } from './net.js';
import { IuHostNet, IuClientNet, iuAvailable, joinRoom, leaveRoom, newRoomCode, whenRoom, onRoom, room } from './iunet.js';
import { ARENA } from './env.js';
import { store, initStore, saveInfo } from './store.js';
import { COLORS, MAX_PLAYERS, cleanAcc, isSafeName, randomSafeName } from './config.js';
// PeerJS rooms on the site; the Arena build leaves them out entirely and uses IU rooms (iunet.js)
const SiteNet = typeof __ARENA__ === 'undefined' ? { HostNet, ClientNet } : null;
import { VOTE_MAPS } from './maps.js';
import { installIcons } from './icons.js';
import { warmTextures, setTexRes } from './textures.js';

const $ = (id) => document.getElementById(id);
// what IU Arena's checks look at (globalThis.IUArenaTest). Each method uses the game's own functions; see boot() below.
const hooks = {};
// saved things (name, look, settings) are read first: IUArena.storage may answer later than the page loads
// (IU Arena: the fonts are local files, so wait the moment it takes to load them: name tags are drawn with them)
const fontsReady = () => !document.fonts ? null : Promise.race([new Promise(r => setTimeout(r, 1500)),
  Promise.all(['400 20px "Lilita One"', '900 20px Nunito', '800 20px Nunito', '700 20px Nunito'].map(f => document.fonts.load(f))).catch(() => { })]);
const ready = Promise.all([initStore(), ARENA ? fontsReady() : null]).then(() => boot());
globalThis.IUArenaTest = {
  async state() { await ready; return hooks.state(); },
  async save() { await ready; return hooks.save(); },
  async progress() { await ready; return hooks.progress(); },
  async join() { await ready; return hooks.join(); },
  async send() { await ready; return hooks.send(); },
  async received() { await ready; return hooks.received(); },
};

function boot() {
const settings = Object.assign({ quality: autoQuality(), sens: 1, fov: 72, vol: 0.7, shake: 1, invert: false, toggleGrab: isTouch, fps: false }, store.get('settings', {}));

installIcons(); // every emoji the game shows becomes its own icon art
const app = { settings, remote: false, send: () => { }, client: null, server: null, net: null, attract: false, firstLobby: true };
app.engine = new Engine($('c'), settings.quality);
setTexRes(app.engine.q.low ? 256 : 512); warmTextures(); // map surfaces are drawn in code: get them ready while the menu is up
app.engine.baseFov = settings.fov;
app.sfx = new Sfx(); app.sfx.setVol(settings.vol);
app.input = new Input($('c'), settings);
app.ui = new UI(app);
app.input.onToggleView = () => { if (!app.attract) app.input.fp = !app.input.fp; };
app.input.onPanel = () => { if (!app.attract && app.client) app.ui.togglePanel(); };

// ---------------------------------------------------------------- menu
let myColor = store.get('color', COLORS[Math.floor(Math.random() * COLORS.length)]);
$('name').value = store.get('name', '');
if (ARENA) {
  // other players see your name, so in IU Arena it is a ready-made one: the dice gives a new one
  const inp = $('name'); inp.readOnly = true; inp.title = 'Press the dice for a new name';
  if (!isSafeName(inp.value)) { inp.value = randomSafeName(); store.set('name', inp.value); }
  const dice = document.createElement('button'); dice.id = 'bName'; dice.className = 'btn ghost dice'; dice.textContent = '🎲'; dice.setAttribute('aria-label', 'New name');
  dice.onclick = () => { inp.value = randomSafeName(); store.set('name', inp.value); app.sfx.unlock(); app.sfx.play('click'); };
  inp.after(dice);
}
function renderSwatches() {
  $('swatches').innerHTML = COLORS.map(c => `<button style="background:${c}" data-c="${c}" class="${c === myColor ? 'on' : ''}" aria-label="color ${c}"></button>`).join('') +
    `<input type="color" id="customColor" value="${/^#[0-9a-f]{6}$/i.test(myColor) ? myColor : '#ff5e3a'}" title="Custom color">`;
  for (const b of $('swatches').querySelectorAll('button')) b.onclick = () => { myColor = b.dataset.c; store.set('color', myColor); renderSwatches(); app.sfx.unlock(); app.sfx.play('click'); };
  $('customColor').addEventListener('input', (e) => { myColor = e.target.value; store.set('color', myColor); $('lookDot').style.background = myColor; for (const b of $('swatches').querySelectorAll('button')) b.classList.remove('on'); });
  $('lookDot').style.background = myColor;
}
renderSwatches();
// accessories: all free. Saved locally, picked in the menu or the Style tab, and sent to the host when changed in-game
app.acc = cleanAcc(store.get('acc', {}));
app.setAcc = (slot, k) => {
  app.acc = cleanAcc({ ...app.acc, [slot]: k }); store.set('acc', app.acc);
  renderMenuStyle();
  if (app.client && !app.attract) app.send({ t: 'style', acc: app.acc });
};
function renderMenuStyle() { renderStyle($('menuStyle'), app.acc, (slot, k) => { app.setAcc(slot, k); app.sfx.unlock(); app.sfx.play('click'); }); }
renderMenuStyle();
const playerName = () => {
  if (ARENA) return $('name').value;
  const n = $('name').value.trim().slice(0, 16) || 'Player' + Math.floor(Math.random() * 900 + 100); store.set('name', $('name').value.trim()); return n;
};
// the site's invite links carry the room code after # (the Arena build has no page addresses, so the bundler drops this)
if (typeof __ARENA__ === 'undefined') {
  const hashCode = location.hash.replace('#', '').toUpperCase();
  if (/^[A-Z0-9]{5}$/.test(hashCode)) { $('code').value = hashCode; $('privBox').classList.remove('hidden'); $('menuMsg').textContent = 'You were invited! Pick a name, then press Join.'; }
}
// a pasted room code keeps only its letters and digits, so a code copied with spaces or dashes still fits the field
$('code').addEventListener('paste', (e) => {
  const t = e.clipboardData?.getData('text'); if (t == null) return;
  e.preventDefault(); const el = $('code'); el.value = t.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, el.maxLength);
});
$('bLook').onclick = () => { app.sfx.unlock(); app.sfx.play('click'); openModal('skins'); };
$('bPriv').onclick = () => { app.sfx.unlock(); app.sfx.play('click'); $('privBox').classList.toggle('hidden'); if (!$('privBox').classList.contains('hidden')) $('code').focus(); };

function menuMsg(t) { $('menuMsg').textContent = t; }
function hideMenu() { $('menu').classList.add('hidden'); }

// settings modal
function openModal(id) { $(id).classList.remove('hidden'); }
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('.modal').classList.add('hidden');
$('bSettings').onclick = () => {
  $('sQuality').value = settings.quality; $('sSens').value = settings.sens; $('sFov').value = settings.fov; $('sVol').value = settings.vol;
  $('sShake').value = settings.shake; $('sInvert').checked = settings.invert; $('sToggle').checked = settings.toggleGrab; $('sFps').checked = settings.fps;
  openModal('settings');
};
$('bHelp').onclick = () => openModal('help');
const saveSettings = () => store.set('settings', settings);
$('sQuality').addEventListener('change', (e) => { settings.quality = e.target.value; saveSettings(); app.ui.toast('Graphics change applies after reload'); });
$('sSens').addEventListener('input', (e) => { settings.sens = +e.target.value; saveSettings(); });
$('sFov').addEventListener('input', (e) => { settings.fov = +e.target.value; app.engine.baseFov = settings.fov; saveSettings(); });
$('sVol').addEventListener('input', (e) => { settings.vol = +e.target.value; app.sfx.setVol(settings.vol); saveSettings(); });
$('sShake').addEventListener('input', (e) => { settings.shake = +e.target.value; saveSettings(); });
$('sInvert').addEventListener('change', (e) => { settings.invert = e.target.checked; saveSettings(); });
$('sToggle').addEventListener('change', (e) => { settings.toggleGrab = e.target.checked; saveSettings(); });
$('sFps').addEventListener('change', (e) => { settings.fps = e.target.checked; saveSettings(); });

// ---------------------------------------------------------------- sessions
function teardown() {
  clearTimeout(app.retryT); app.iuRole = null;
  app.net?.destroy(); app.net = null; app.onFull = null;
  app.client?.dispose(); app.client = null;
  app.server = null;
  // the last game's lobby is gone too: until the new room's lobby arrives there is none (no stale panel, and the
  // state IUArenaTest reports stays at "start" until then)
  app.ui.lob = null; app.ui.me = null; app.ui.myId = -1;
}
function startLocal(code, bots, attract = false, pub = false, carry = null) {
  teardown();
  const server = new Server(code, pub);
  const client = new Client(app);
  app.server = server; app.client = client; app.remote = false; app.attract = attract; app.sfx.muted = attract;
  let id = -1;
  app.send = (m) => { if (id >= 0) server.onMessage(id, m); };
  id = server.join({ name: attract ? 'Spectator' : playerName(), color: myColor, acc: app.acc, spectate: attract, carry }, (m) => { track(m, client); client.onMessage(m); }, false);
  for (let i = 0; i < bots; i++) server.addBot();
  return { server, client, id };
}
function startAttract() {
  const { server } = startLocal('LOCAL', 6, true); // pure bot show behind the menu
  for (const p of server.players.values()) { p.money = 1500 + Math.random() * 1500; server.botShop(p); }
  for (const p of server.players.values()) { p.vMap = VOTE_MAPS[Math.floor(Math.random() * VOTE_MAPS.length)]; p.vMode = 'ffa'; }
  server.startRound();
  server.onRoundEnd = () => { setTimeout(() => { for (const p of server.players.values()) { p.vMap = VOTE_MAPS[Math.floor(Math.random() * VOTE_MAPS.length)]; } server.startRound(); }, 2500); };
  app.input.enabled = false;
  $('hud').classList.add('hidden');
}
function enterGame() {
  hideMenu(); menuMsg(''); app.attract = false; app.sfx.muted = false; app.sfx.unlock();
  $('hud').classList.remove('hidden');
  if (!isTouch) app.ui.toast('Click the game to lock the mouse. Tab opens shop & voting.');
}
$('bSolo').onclick = () => {
  app.sfx.unlock(); app.firstLobby = true;
  startLocal('LOCAL', 5);
  enterGame();
};
$('bHost').onclick = () => {
  if (ARENA) { iuHostPrivate(); return; }
  app.sfx.unlock(); menuMsg('Opening a room…');
  const code = makeCode();
  const { server } = startLocal(code, 3);
  app.firstLobby = true;
  enterGame();
  app.net = new SiteNet.HostNet(server, (c) => {
    app.ui.setCode(c);
    app.ui.toast(`Room ${c} is open! Share the code or the invite link. Keep this tab open — you are the host.`);
  }, (err) => { app.ui.toast(err + ' — you can still play with bots.'); app.ui.setCode('LOCAL'); });
};
// what you own, kept from the last lobby message: if the public room's host leaves, you bring it to the new host
function track(m, client) {
  if (m instanceof ArrayBuffer || m.t !== 'lobby') return;
  // what other people did that reached you (IUArenaTest.received): a changed vote or look
  for (const p of m.players) {
    if (p.bot || p.id === client.myId) continue;
    const k = p.vMap + '|' + p.vMode + '|' + JSON.stringify(p.acc), was = app.seen.get(p.id);
    if (was !== undefined && was !== k) app.remoteActs++;
    app.seen.set(p.id, k);
  }
  const me = m.players.find(p => p.id === client.myId); if (!me) return;
  app.lastMe = { money: me.money, up: me.up, moves: me.moves, wins: me.wins, kos: me.kos, spent: me.spent,
    forges: (me.forges || []).map((f, i) => f && { text: f.text || app.myForgeText?.[i] || '', lvl: f.lvl, key: f.key, label: f.label, paid: f.paid }) };
}
// ---------------------------------------------------------------- the public online room (everyone in one room)
// Everyone who presses Play Online goes to the same room. The first one there hosts it; everyone after joins them.
// If the host leaves, whoever gets there first becomes the new host and the rest follow, keeping what they had.
function playOnline(shard = 0, carry = null, tries = 0) {
  if (ARENA) return iuOnline(carry);
  app.sfx.unlock();
  if (shard >= PUBLIC_CODES.length) { menuMsg('Every online room is full right now. Try again in a bit!'); startAttract(); return; }
  const code = PUBLIC_CODES[shard];
  menuMsg(tries || carry ? 'Reconnecting to the online room…' : 'Finding the online room…');
  const { server } = startLocal(code, 0, false, true, carry);
  app.firstLobby = true;
  app.net = new SiteNet.HostNet(server, () => {
    enterGame(); app.ui.setCode(code);
    app.ui.toast(carry ? 'You are now hosting the online room. Keep this tab open!' : 'You opened the online room! Everyone who presses Play Online joins you here. Keep this tab open.');
  }, (err) => { menuMsg(err + ' Playing with bots instead.'); app.net?.destroy(); app.net = null; enterGame(); app.ui.setCode('LOCAL'); },
  { fixed: true, onTaken: () => joinOnline(shard, carry, tries) });
}
function joinOnline(shard, carry, tries) {
  teardown();
  app.remote = true; app.attract = false; app.sfx.muted = false;
  const client = new Client(app);
  app.client = client; app.firstLobby = true;
  let entered = false, done = false;
  // the first of "full", "closed" or "failed" decides what happens next
  const retry = (next, msg) => { if (done) return; done = true; if (msg) menuMsg(msg); clearTimeout(app.retryT); app.retryT = setTimeout(next, 600 + Math.random() * 1400); };
  app.onFull = () => retry(() => playOnline(shard + 1, carry, 0), 'That room is full: trying the next one…');
  app.net = new SiteNet.ClientNet(PUBLIC_CODES[shard], { t: 'hello', name: playerName(), color: myColor, acc: app.acc, carry }, (m) => {
    if (!entered && !(m instanceof ArrayBuffer) && m.t === 'welcome') { entered = true; enterGame(); }
    track(m, client); client.onMessage(m);
  }, () => {
    // the host left: take the room over (or follow whoever does), with everything you had
    if (done) return;
    if (entered) app.ui.toast('The host left: moving the room…');
    const keep = app.lastMe || carry;
    retry(() => { $('menu').classList.remove('hidden'); playOnline(shard, keep, 0); }, 'Reconnecting to the online room…');
  }, (err, type) => {
    // the host is just leaving (its name is still taken for a moment): try again, then the next room
    if (tries < 3) retry(() => playOnline(shard, carry, tries + 1), 'Connecting…');
    else retry(() => playOnline(shard + 1, carry, 0));
  });
  app.send = (m) => app.net?.send(m);
}
$('bOnline').onclick = () => playOnline();
$('bJoin').onclick = () => {
  app.sfx.unlock();
  if (ARENA) { iuJoinPrivate($('code').value.trim().toUpperCase()); return; }
  const code = $('code').value.trim().toUpperCase();
  if (!/^[A-Z0-9]{5}$/.test(code)) { menuMsg('Enter the 5-letter room code.'); return; }
  menuMsg('Connecting…');
  teardown();
  app.remote = true; app.attract = false; app.sfx.muted = false;
  const client = new Client(app);
  app.client = client;
  app.firstLobby = true;
  let entered = false;
  app.net = new SiteNet.ClientNet(code, { t: 'hello', name: playerName(), color: myColor, acc: app.acc }, (m) => {
    if (!entered && !(m instanceof ArrayBuffer) && m.t === 'welcome') { entered = true; enterGame(); }
    client.onMessage(m);
  }, (why) => backToMenu(why), (err) => { menuMsg(err); if (!entered) startAttract(); });
  app.send = (m) => app.net?.send(m);
};
function backToMenu(msg) {
  app.ui.toast(msg);
  setTimeout(() => { if (ARENA) toMenu(); else { history.replaceState(null, '', location.pathname); location.reload(); } }, 1800);
}
// IU Arena: back to the menu without reloading the page (the game sits in IU's frame)
function toMenu(msg = '') {
  leaveRoom(); teardown();
  if (document.pointerLockElement) document.exitPointerLock();
  for (const id of ['hud', 'panel', 'results']) $(id).classList.add('hidden');
  app.ui.panelOpen = false;
  $('menu').classList.remove('hidden'); menuMsg(msg);
  startAttract();
}

// ---------------------------------------------------------------- IU Arena rooms
// The same two ways to play with people as on the site: the one shared online room, and private rooms with a code.
// IU finds the room and says who hosts it (room.host); that player's browser runs the Server, as on the site.
// If the host of the online room leaves, IU picks a new one and everybody follows, keeping what they had.
const IU_ONLINE = { mode: 'online', limit: MAX_PLAYERS };
const iuPrivate = (code) => ({ mode: 'private', limit: MAX_PLAYERS, code });
function iuReady() {
  if (iuAvailable()) return true;
  menuMsg('Playing with other people works inside IU Arena. Vs Bots works right here.');
  return false;
}
function iuFail(e) {
  leaveRoom();
  const code = e && typeof e === 'object' ? e.code : e;
  menuMsg(code === 4013 ? 'That room can\'t be opened right now. Press the button to try again.' : 'Could not get into a room. Press the button to try again.');
  if (!app.client) startAttract();
}
function whenHost(ms = 10000) {
  const ok = () => room.host && room.players.includes(room.host);
  if (ok()) return Promise.resolve(true);
  return new Promise((res) => {
    const t = setTimeout(() => { off(); res(false); }, ms);
    const off = onRoom((type) => { if (type === 'room' && ok()) { clearTimeout(t); off(); res(true); } });
  });
}
async function iuOnline(carry = null) {
  app.sfx.unlock();
  if (!iuReady()) return false;
  menuMsg(carry ? 'Reconnecting to the online room…' : 'Finding the online room…');
  if (!room.joined || room.opts?.mode !== 'online') joinRoom({ ...IU_ONLINE });
  if (!await whenRoom() || !await whenHost()) { iuFail(room.error); return false; }
  iuPlay('online', carry);
  return true;
}
async function iuHostPrivate() {
  app.sfx.unlock();
  if (!iuReady()) return;
  menuMsg('Opening a room…');
  joinRoom(iuPrivate(newRoomCode()));
  if (!await whenRoom() || !await whenHost()) { iuFail(room.error); return; }
  iuPlay('private');
}
async function iuJoinPrivate(code) {
  if (!/^[0-9A-F]{12}$/.test(code)) { menuMsg('Enter the 12-character room code.'); return; }
  if (!iuReady()) return;
  menuMsg('Connecting…');
  joinRoom(iuPrivate(code));
  if (!await whenRoom() || !await whenHost()) { iuFail(room.error); return; }
  if (room.host === room.self) { leaveRoom(); menuMsg('No room with that code.'); return; } // nobody else is there
  iuPlay('private');
}
// host or guest, whichever IU says we are
function iuPlay(kind, carry = null) {
  if (room.host === room.self) iuHost(kind, carry); else iuGuest(kind, carry);
}
function iuHost(kind, carry) {
  const pub = kind === 'online', code = pub ? PUBLIC_CODES[0] : room.opts.code;
  const { server } = startLocal(code, pub ? 0 : 3, false, pub, carry);
  app.iuRole = 'host'; app.iuKind = kind; app.firstLobby = true;
  enterGame();
  app.net = new IuHostNet(server, (c) => {
    app.ui.setCode(c);
    app.ui.toast(pub ? (carry ? 'You are now hosting the online room. Keep this tab open!' : 'You opened the online room! Everyone who presses Play Online joins you here. Keep this tab open.')
      : `Room ${c} is open! Friends enter this code under Private room. Keep this tab open: you are the host.`);
  });
}
function iuGuest(kind, carry) {
  teardown();
  app.remote = true; app.attract = false; app.sfx.muted = false;
  const client = new Client(app);
  app.client = client; app.firstLobby = true; app.iuRole = 'guest'; app.iuKind = kind;
  let entered = false;
  app.onFull = () => { toMenu(kind === 'online' ? 'The online room is full right now. Try again in a bit!' : 'That room is full (8 players).'); };
  app.net = new IuClientNet({ t: 'hello', name: playerName(), color: myColor, acc: app.acc, carry }, (m) => {
    if (!entered && !(m instanceof ArrayBuffer) && m.t === 'welcome') { entered = true; enterGame(); }
    track(m, client); client.onMessage(m);
  }, async (why) => {
    if (kind !== 'online') { backToMenu('Disconnected from host.'); return; }
    // the host left the online room: IU picks a new host; take over or follow them, with everything you had
    if (entered) app.ui.toast('The host left: moving the room…');
    const keep = app.lastMe || carry;
    if (await whenHost()) iuPlay('online', keep); else toMenu('Lost the online room. Press Play Online to go back in.');
  }, (err) => { if (!entered) toMenu(err); else app.ui.toast(err); });
  app.send = (m) => app.net?.send(m);
}
// we hosted, and IU moved the room to someone else (we were offline for a while): follow them
onRoom((type, e) => {
  if (type === 'offline' && app.iuRole) app.ui.toast('Connection lost: reconnecting…');
  if (type === 'roomError' && app.iuRole) app.ui.toast('Room problem: you can leave and press the button again.');
  if (type === 'room' && app.iuRole === 'host' && room.host && room.host !== room.self) {
    if (app.iuKind === 'online') iuPlay('online', app.lastMe); else backToMenu('The room moved to another host.');
  }
});
app.leave = () => backToMenu('Leaving…');
// leave button inside the panel
const leave = document.createElement('button');
leave.className = 'btn tiny ghost'; leave.textContent = '🚪 Leave';
leave.onclick = () => { if (ARENA) toMenu(); else { history.replaceState(null, '', location.pathname); location.reload(); } };
document.querySelector('.panel-head').appendChild(leave);
$('code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('bJoin').click(); });

// ---------------------------------------------------------------- loops
// host simulation ticks from a worker timer so it keeps running smoothly (and when the tab is in the background)
let lastS = performance.now();
const hostTick = () => { const n = performance.now(); app.server?.update((n - lastS) / 1000); lastS = n; app.net?.pump?.(n); };
if (typeof __ARENA__ === 'undefined') { // the site (the Arena build has no workers at all)
  try {
    const w = new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),8)'], { type: 'text/javascript' })));
    w.onmessage = hostTick;
  } catch (e) {
    setInterval(hostTick, 8);
  }
} else {
  // IU Arena allows no background workers. A plain timer runs the host while the tab is open; when the tab is hidden
  // (and timers slow to once a second) the sound card's clock keeps the host ticking for the other players.
  setInterval(hostTick, 8);
  let clock = null;
  const background = () => {
    const ctx = app.sfx.ctx, want = document.hidden && app.server && app.net && ctx && ctx.state === 'running';
    if (want && !clock) {
      clock = ctx.createScriptProcessor(1024, 1, 1); const g = ctx.createGain(); g.gain.value = 0;
      clock.onaudioprocess = hostTick; clock.connect(g); g.connect(ctx.destination); clock.out = g;
    } else if (!want && clock) { clock.onaudioprocess = null; clock.disconnect(); clock.out.disconnect(); clock = null; }
  };
  document.addEventListener('visibilitychange', background);
}
let last = performance.now();
function loop() {
  requestAnimationFrame(loop);
  const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (app.attract) { app.input.yaw += dt * 0.12; app.input.pitch = -0.35; app.input.zoom = 9; }
  if (app.client) app.client.frame(dt);
  else app.engine.render();
}
$('c').addEventListener('click', () => app.sfx.unlock());
app.input.onLock = (on, failed) => {
  if (isTouch || app.attract || !app.client || app.ui.panelOpen) return;
  if (failed) app.ui.toast('The mouse could not be locked: hold a mouse button and drag to look around.');
  else if (!on) app.ui.toast('Mouse free. Click the game to look around again.');
};

// ---------------------------------------------------------------- IUArenaTest (IU Arena's checks)
app.seen = new Map(); app.remoteActs = 0;
const shown = (id) => !$(id).classList.contains('hidden');
hooks.state = () => {
  if (shown('menu')) return 'menu' + (shown('privBox') ? ':private' : '') + (shown('skins') ? ':look' : shown('settings') ? ':settings' : shown('help') ? ':help' : '');
  const lob = app.ui.lob;
  return ['game', app.remote ? 'guest' : app.net ? 'host' : 'local', lob?.phase || 'start', lob?.round ?? 0, shown('panel') ? 'panel' : 'play', shown('results') ? 'results' : ''].join(':');
};
// progress = what is saved: your look, name and settings
hooks.progress = () => [myColor, $('name').value, Object.entries(app.acc).filter(([, v]) => v).map(([k, v]) => k + '=' + v).sort().join(','),
  settings.quality, settings.sens, settings.fov, settings.vol, settings.shake, +settings.invert, +settings.toggleGrab, +settings.fps].join('|').slice(0, 500);
hooks.save = async () => {
  store.set('color', myColor); store.set('acc', app.acc); store.set('settings', settings); store.set('name', $('name').value.trim());
  return (await store.flush(true)) !== false || !iuAvailable();
};
hooks.join = async () => {
  if (app.iuRole && room.joined) return true;
  const ok = await iuOnline();
  if (!ok) return false;
  // joined = in the room with the room's lobby on screen (a guest gets the welcome first, then the lobby)
  const inRoom = () => /^game:(host|guest):(?!start:)/.test(hooks.state());
  for (let i = 0; i < 200 && !inRoom(); i++) await new Promise(r => setTimeout(r, 100));
  return inRoom();
};
// one action another player sees: vote for the next map, with the vote card's own handler
hooks.send = () => {
  app.ui.renderPanel(); // the vote cards as they are now (what opening the panel shows)
  const cards = [...$('maps').children], me = app.ui.lob?.players?.find(p => p.id === app.client?.myId);
  if (!cards.length) return false;
  const i = cards.findIndex(el => el.dataset.map === me?.vMap);
  cards[(i + 1) % cards.length].click();
  return true;
};
hooks.received = () => app.remoteActs;
hooks.saveInfo = saveInfo;

startAttract();
$('loading').classList.add('hidden');
loop();
// loaded = the first picture is on screen. (On a slow GPU or a software renderer the first frames take seconds:
// the map's lighting and shaders are prepared then. IUArenaTest answers once that is done.)
return Promise.race([new Promise(r => setTimeout(r, 25000)), new Promise((res) => {
  const tick = () => { if (app.engine.drawn >= 2) { try { app.engine.renderer.getContext().getError(); } catch (e) { } res(); } else setTimeout(tick, 50); };
  tick();
})]);
}
