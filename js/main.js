// Entry point: menu, settings, starting/joining games, main loop.
import { Engine, autoQuality } from './engine.js';
import { Input, isTouch } from './input.js';
import { Sfx } from './audio.js';
import { UI, renderStyle } from './ui.js';
import { Client } from './client.js';
import { Server } from './host.js';
import { HostNet, ClientNet, makeCode } from './net.js';
import { COLORS, cleanAcc } from './config.js';
import { VOTE_MAPS } from './maps.js';
import { installIcons } from './icons.js';

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem('yeeter.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('yeeter.' + k, JSON.stringify(v)); } catch (e) { } },
};
const settings = Object.assign({ quality: autoQuality(), sens: 1, fov: 72, vol: 0.7, shake: 1, invert: false, toggleGrab: isTouch, fps: false }, store.get('settings', {}));

installIcons(); // every emoji the game shows becomes its own icon art
const app = { settings, remote: false, send: () => { }, client: null, server: null, net: null, attract: false, firstLobby: true };
app.engine = new Engine($('c'), settings.quality);
app.engine.baseFov = settings.fov;
app.sfx = new Sfx(); app.sfx.setVol(settings.vol);
app.input = new Input($('c'), settings);
app.ui = new UI(app);
app.input.onToggleView = () => { if (!app.attract) app.input.fp = !app.input.fp; };
app.input.onPanel = () => { if (!app.attract && app.client) app.ui.togglePanel(); };

// ---------------------------------------------------------------- menu
let myColor = store.get('color', COLORS[Math.floor(Math.random() * COLORS.length)]);
$('name').value = store.get('name', '');
function renderSwatches() {
  $('swatches').innerHTML = COLORS.map(c => `<button style="background:${c}" data-c="${c}" class="${c === myColor ? 'on' : ''}" aria-label="color ${c}"></button>`).join('') +
    `<input type="color" id="customColor" value="${/^#[0-9a-f]{6}$/i.test(myColor) ? myColor : '#ff5e3a'}" title="Custom color">`;
  for (const b of $('swatches').querySelectorAll('button')) b.onclick = () => { myColor = b.dataset.c; store.set('color', myColor); renderSwatches(); app.sfx.unlock(); app.sfx.play('click'); };
  $('customColor').oninput = (e) => { myColor = e.target.value; store.set('color', myColor); for (const b of $('swatches').querySelectorAll('button')) b.classList.remove('on'); };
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
const playerName = () => { const n = $('name').value.trim().slice(0, 16) || 'Player' + Math.floor(Math.random() * 900 + 100); store.set('name', $('name').value.trim()); return n; };
const hashCode = location.hash.replace('#', '').toUpperCase();
if (/^[A-Z0-9]{5}$/.test(hashCode)) { $('code').value = hashCode; $('menuMsg').textContent = 'You were invited! Pick a name & color, then press Join.'; }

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
$('sQuality').onchange = (e) => { settings.quality = e.target.value; saveSettings(); app.ui.toast('Graphics change applies after reload'); };
$('sSens').oninput = (e) => { settings.sens = +e.target.value; saveSettings(); };
$('sFov').oninput = (e) => { settings.fov = +e.target.value; app.engine.baseFov = settings.fov; saveSettings(); };
$('sVol').oninput = (e) => { settings.vol = +e.target.value; app.sfx.setVol(settings.vol); saveSettings(); };
$('sShake').oninput = (e) => { settings.shake = +e.target.value; saveSettings(); };
$('sInvert').onchange = (e) => { settings.invert = e.target.checked; saveSettings(); };
$('sToggle').onchange = (e) => { settings.toggleGrab = e.target.checked; saveSettings(); };
$('sFps').onchange = (e) => { settings.fps = e.target.checked; saveSettings(); };

// ---------------------------------------------------------------- sessions
function teardown() {
  app.net?.destroy(); app.net = null;
  app.client?.dispose(); app.client = null;
  app.server = null;
}
function startLocal(code, bots, attract = false) {
  teardown();
  const server = new Server(code);
  const client = new Client(app);
  app.server = server; app.client = client; app.remote = false; app.attract = attract; app.sfx.muted = attract;
  let id = -1;
  app.send = (m) => { if (id >= 0) server.onMessage(id, m); };
  id = server.join({ name: attract ? 'Spectator' : playerName(), color: myColor, acc: app.acc, spectate: attract }, (m) => client.onMessage(m), false);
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
  hideMenu(); app.attract = false; app.sfx.muted = false; app.sfx.unlock();
  $('hud').classList.remove('hidden');
  if (!isTouch) app.ui.toast('Click the game to lock the mouse. Tab opens shop & voting.');
}
$('bSolo').onclick = () => {
  app.sfx.unlock(); app.firstLobby = true;
  startLocal('LOCAL', 5);
  enterGame();
};
$('bHost').onclick = () => {
  app.sfx.unlock(); menuMsg('Opening a room…');
  const code = makeCode();
  const { server } = startLocal(code, 3);
  app.firstLobby = true;
  enterGame();
  app.net = new HostNet(server, (c) => {
    app.ui.setCode(c);
    app.ui.toast(`Room ${c} is open! Share the code or the invite link. Keep this tab open — you are the host.`);
  }, (err) => { app.ui.toast(err + ' — you can still play with bots.'); app.ui.setCode('LOCAL'); });
};
$('bJoin').onclick = () => {
  app.sfx.unlock();
  const code = $('code').value.trim().toUpperCase();
  if (!/^[A-Z0-9]{5}$/.test(code)) { menuMsg('Enter the 5-letter room code.'); return; }
  menuMsg('Connecting…');
  teardown();
  app.remote = true; app.attract = false; app.sfx.muted = false;
  const client = new Client(app);
  app.client = client;
  app.firstLobby = true;
  let entered = false;
  app.net = new ClientNet(code, { t: 'hello', name: playerName(), color: myColor, acc: app.acc }, (m) => {
    if (!entered && !(m instanceof ArrayBuffer) && m.t === 'welcome') { entered = true; enterGame(); }
    client.onMessage(m);
  }, (why) => backToMenu(why), (err) => { menuMsg(err); if (!entered) startAttract(); });
  app.send = (m) => app.net?.send(m);
};
function backToMenu(msg) {
  app.ui.toast(msg);
  setTimeout(() => { history.replaceState(null, '', location.pathname); location.reload(); }, 1800);
}
app.leave = () => backToMenu('Leaving…');
// leave button inside the panel
const leave = document.createElement('button');
leave.className = 'btn tiny ghost'; leave.textContent = '🚪 Leave';
leave.onclick = () => { history.replaceState(null, '', location.pathname); location.reload(); };
document.querySelector('.panel-head').appendChild(leave);
$('code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('bJoin').click(); });

// ---------------------------------------------------------------- loops
// host simulation ticks from a worker timer so it keeps running smoothly (and when the tab is in the background)
let lastS = performance.now();
try {
  const w = new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),8)'], { type: 'text/javascript' })));
  w.onmessage = () => { const n = performance.now(); app.server?.update((n - lastS) / 1000); lastS = n; };
} catch (e) {
  setInterval(() => { const n = performance.now(); app.server?.update((n - lastS) / 1000); lastS = n; }, 8);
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
startAttract();
$('loading').classList.add('hidden');
loop();
