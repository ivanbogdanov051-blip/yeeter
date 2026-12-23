// IU Arena checks for YEETER. Run: npm run test:arena  (or node tests/arena/run.mjs [groups] [--arena=dir] [--orig=dir|ref])
// groups: static launch fields pointer progress net episode parity site pages (default: all but pages, which needs the network)
// Screenshots go to tests/arena/out/. Nothing in this folder is part of the game.
import { chromium } from 'playwright';
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { ROOT, OUT, sleep, serve, inline, checkParity, inspect, audioRunning, report, results } from './lib.mjs';
import { IuMock } from './iu-mock.mjs';

const argv = process.argv.slice(2), opt = (k) => argv.find(a => a.startsWith('--' + k + '='))?.split('=').slice(1).join('=');
const groups = argv.filter(a => !a.startsWith('--'));
const want = (g) => groups.length ? groups.includes(g) : g !== 'pages';
const ARENA_DIR = path.resolve(opt('arena') || path.join(ROOT, 'arena'));
const ORIG_REF = opt('orig') || 'ed752b7';
fs.mkdirSync(OUT, { recursive: true });
const until = async (fn, ms = 10000, step = 200) => { const t = Date.now(); for (;;) { let v; try { v = await fn(); } catch (e) { v = false; } if (v) return v; if (Date.now() - t > ms) return false; await sleep(step); } };
const timed = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Error(what + ': timed out')), ms))]);

// the original: a clean copy of the last version before the Arena work (or a folder given with --orig)
function origDir() {
  if (fs.existsSync(ORIG_REF)) return path.resolve(ORIG_REF);
  const d = path.join(OUT, 'orig-' + ORIG_REF);
  if (!fs.existsSync(path.join(d, 'index.html'))) {
    // a clean copy of that commit: git archive's tar, unpacked here (no tar program needed)
    const tar = execSync(`git archive --format=tar ${ORIG_REF}`, { cwd: ROOT, maxBuffer: 512 * 1024 * 1024 });
    for (let o = 0; o + 512 <= tar.length;) {
      const h = tar.subarray(o, o + 512); if (h.every(b => b === 0)) break;
      const str = (a, b) => h.subarray(a, b).toString('utf8').replace(/\0.*$/s, '');
      const name = (str(345, 500) ? str(345, 500) + '/' : '') + str(0, 100), size = parseInt(str(124, 136).trim() || '0', 8), type = String.fromCharCode(h[156] || 48);
      const body = tar.subarray(o + 512, o + 512 + size);
      if (type === '5') fs.mkdirSync(path.join(d, name), { recursive: true });
      else if (type === '0') { fs.mkdirSync(path.dirname(path.join(d, name)), { recursive: true }); fs.writeFileSync(path.join(d, name), body); }
      o += 512 + Math.ceil(size / 512) * 512;
    }
  }
  return d;
}
// the original loads three, cannon-es, PeerJS and its fonts from CDNs: serve the same versions from node_modules,
// so both versions run with no network at all
const NM = path.join(ROOT, 'node_modules');
const CDN = [
  [/^https:\/\/cdn\.jsdelivr\.net\/npm\/three@0\.160\.0\/(.+)$/, (m) => path.join(NM, 'three', m[1]), 'text/javascript'],
  [/^https:\/\/cdn\.jsdelivr\.net\/npm\/cannon-es@0\.20\.0\/(.+)$/, (m) => path.join(NM, 'cannon-es', m[1]), 'text/javascript'],
  [/^https:\/\/unpkg\.com\/peerjs@1\.5\.4\/(.+)$/, (m) => path.join(NM, 'peerjs', m[1]), 'text/javascript'],
  [/^https:\/\/fonts\.gstatic\.local\/(.+)$/, (m) => path.join(ROOT, 'fonts', m[1]), 'font/woff2'],
];
const GFONTS_CSS = fs.readFileSync(path.join(ROOT, 'fonts/fonts.css'), 'utf8').replace(/url\(([^)]+)\)/g, 'url(https://fonts.gstatic.local/$1)');
async function routeOriginal(ctx, base, issues) {
  await ctx.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    if (u.startsWith('https://fonts.googleapis.com/css2')) return route.fulfill({ contentType: 'text/css', body: GFONTS_CSS });
    for (const [re, file, type] of CDN) { const m = re.exec(u); if (m && fs.existsSync(file(m))) return route.fulfill({ contentType: type, body: fs.readFileSync(file(m)) }); }
    issues.push('external ' + u); return route.abort();
  });
}
async function routeArena(ctx, base, issues) {
  await ctx.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); issues.push('external ' + u); return route.abort(); });
}
function watch(page, issues, tag = '') {
  page.on('pageerror', e => issues.push(tag + 'pageerror ' + e.message));
  page.on('console', m => { if (m.type() === 'error') issues.push(tag + 'console ' + m.text().slice(0, 200)); });
  page.on('dialog', d => { issues.push(tag + 'dialog'); d.dismiss().catch(() => { }); });
}
const T = (page) => page.evaluate(() => globalThis.IUArenaTest.state());

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
// IU's launch, mouse, saving and network checks run on software WebGL (SwiftShader), as a server without a graphics card
// would. The long multi-window groups (episode, parity, site) use the same Chromium with this machine's graphics card
// (ANGLE/Direct3D 11), for the original and the Arena build alike: on software WebGL two 1280×720 windows take ~10 s a
// frame here. --soft runs them on software WebGL too.
const heavy = ['episode', 'parity', 'site'].some(want);
const gbrowser = heavy && process.platform === 'win32' && !argv.includes('--soft')
  ? await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] }) : browser;
const srv = await serve({ '/arena/': ARENA_DIR, '/orig/': want('parity') || want('episode') ? origDir() : ARENA_DIR });
console.log('arena:', ARENA_DIR, '\norig:', want('parity') ? origDir() : '-', '\n');

// ================================================================ 1. files
if (want('static')) {
  const html = fs.readFileSync(path.join(ARENA_DIR, 'index.html'));
  const text = html.toString('utf8');
  report('static: index.html is UTF-8 with <meta charset>', Buffer.from(text, 'utf8').equals(html) && /<meta charset="utf-8">/i.test(text));
  const refs = [...text.matchAll(/(?:href|src)="([^"]+)"/g)].map(m => m[1]);
  const css = refs.filter(r => r.endsWith('.css')).flatMap(c => [...fs.readFileSync(path.join(ARENA_DIR, c), 'utf8').matchAll(/url\(([^)]+)\)/g)].map(m => path.posix.join(path.posix.dirname(c), m[1].replace(/['"]/g, ''))));
  const all = ['index.html', ...refs, ...css];
  const exact = (f) => { let cur = ARENA_DIR; for (const p of f.split('/')) { if (!fs.readdirSync(cur).includes(p)) return false; cur = path.join(cur, p); } return true; };
  const badRef = all.filter(f => /^(\/|https?:|\/\/|data:)/.test(f) || !exact(f) || /\s|[^\x21-\x7e]/.test(f));
  report('static: every file the page uses is local, relative, exact case, no spaces', !badRef.length, badRef.join(', ') || all.join(' '));
  const types = all.filter(f => !/\.(html|css|js|png|jpe?g|webp|gif|avif|mp3|wav|ogg|woff2?)$/i.test(f));
  report('static: only allowed file types', !types.length, types.join(', '));
  const bytes = all.reduce((n, f) => n + fs.statSync(path.join(ARENA_DIR, f)).size, 0), inl = Buffer.byteLength(inline(ARENA_DIR));
  report('static: ≤96 files and ≤16 MiB before and after inlining', all.length <= 96 && bytes <= 16 * 1048576 && inl <= 16 * 1048576, `${all.length} files, ${(bytes / 1048576).toFixed(2)} MiB, inlined ${(inl / 1048576).toFixed(2)} MiB`);
  report('static: CSS via <link rel="stylesheet" href="style.css">, one classic script at the end of body',
    /<link rel="stylesheet" href="style.css">/.test(text) && /<script src="game.js"><\/script>\s*<\/body>/.test(text) && !/type="module"|importmap|async|defer/.test(text));
  const js = fs.readFileSync(path.join(ARENA_DIR, 'game.js'), 'utf8');
  const banned = [/\bimport\s*\(/, /^\s*import\s/m, /\bexport\s/, /\beval\s*\(/, /\bnew\s+Function\b/, /\bWorker\b/, /\bWebSocket\b/, /\bfetch\s*\(/, /XMLHttpRequest/, /RTCPeerConnection/, /<iframe|<form/i, /\blocation\.\w+|window\.open\(|\bhistory\.(push|replace)State/, /<(input|textarea|select|button)\b[^>]*\son[a-z]+=/i, /fonts\.googleapis|cdn\.jsdelivr|unpkg\.com|peerjs\.com/];
  const hits = banned.filter(re => re.test(js)).map(String);
  report('static: game.js has no imports, eval, workers, network, frames, forms, page addresses (location, history), inline handlers or CDN', !hits.length, hits.join(' '));
  const inlineOn = /<[a-z]+\b[^>]*\son[a-z]+=/i.exec(text);
  report('static: index.html has no forms, frames or inline on…= handlers', !inlineOn && !/<form|<iframe/i.test(text), inlineOn?.[0] || 'none');
  const urls = [...new Set(js.match(/https?:\/\/[^\s"'`)]+/g) || [])];
  report('static: game.js names no addresses (only SVG/XHTML namespaces)', urls.every(u => /^http:\/\/www\.w3\.org\//.test(u)), urls.join(' '));
  if (ARENA_DIR === path.join(ROOT, 'arena')) {
    let ok = true, out = '';
    try { out = execSync('node tools/build-arena.mjs --check', { cwd: ROOT }).toString().trim(); } catch (e) { ok = false; out = e.stdout + e.stderr; }
    report('static: arena/ is built from the current sources', ok, out);
  }
}

// ================================================================ 2. IU's launch check, as given (separately for mouse and touch)
async function checkLaunch(browser, html, touch) {
  const viewport = touch ? {width:390,height:844} : {width:1280,height:720}
  const ctx = await browser.newContext({viewport, hasTouch:touch, isMobile:touch, offline:true, serviceWorkers:'block'})
  try {
    const page = await ctx.newPage(), issues = []
    page.setDefaultTimeout(5000)
    page.on('pageerror', e => issues.push(e.name))
    page.on('dialog', d => { issues.push('dialog'); d.dismiss().catch(()=>{}) })
    await ctx.route('**/*', route => { issues.push('external'); return route.abort() })
    await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1"><body style="margin:0"><iframe sandbox="allow-scripts allow-pointer-lock" style="border:0;width:100vw;height:100vh"></iframe>')
    const [f] = await Promise.all([
      page.waitForEvent('framenavigated', {predicate: frame => frame.url()==='about:srcdoc'}),
      page.locator('iframe').evaluate((f, code) => { f.srcdoc = code }, html)
    ])
    await f.waitForLoadState()
    const state = () => f.evaluate(async () => {
      const value = await globalThis.IUArenaTest.state()
      if (!['string','number','boolean'].includes(typeof value)) throw Error('state')
      return String(value).slice(0,512)
    })
    const before = await state()
    const start = f.locator('[data-iu-start]').first()
    const r = await start.count() ? await start.boundingBox() : null
    const x = r ? r.x+r.width/2 : viewport.width/2
    const y = r ? r.y+r.height/2 : viewport.height/2
    if (touch) await page.touchscreen.tap(x,y)
    else { await page.mouse.click(x,y); await page.keyboard.press('ArrowRight') }
    await page.waitForTimeout(700)
    if (before === await state()) issues.push('input')
    if (await f.evaluate(() => document.documentElement.scrollWidth > innerWidth+5)) issues.push('width')
    if (issues.length) throw Error(viewport.width+' '+issues.join(', '))
  } finally { await ctx.close() }
}
if (want('launch')) {
  const html = inline(ARENA_DIR);
  for (const touch of [false, true]) {
    try { await timed(checkLaunch(browser, html, touch), 60000, 'checkLaunch'); report(`launch: checkLaunch(${touch ? 'touch 390×844' : 'mouse 1280×720'})`, true); }
    catch (e) { report(`launch: checkLaunch(${touch ? 'touch 390×844' : 'mouse 1280×720'})`, false, e.message); }
  }
}

// ================================================================ 2b. input fields (IU review: location.pathname, <textarea>, <input>)
// Every field stays a game control: limited length, no autofill, handlers via addEventListener, no form, no navigation.
// Checked in IU's own setup (the inlined page in a sandboxed srcdoc frame, no network), on a computer and a phone.
if (want('fields')) {
  const html = inline(ARENA_DIR);
  for (const touch of [false, true]) {
    const tag = touch ? 'phone 390×844' : 'computer 1280×720', viewport = touch ? { width: 390, height: 844 } : { width: 1280, height: 720 };
    const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, offline: true, serviceWorkers: 'block' }), issues = [];
    await ctx.route('**/*', (r) => { issues.push('external ' + r.request().url().slice(0, 60)); return r.abort(); });
    try {
      const { page, f } = await arenaFrame(ctx, html);
      page.on('pageerror', (e) => issues.push(e.message)); page.on('dialog', (d) => { issues.push('dialog'); d.dismiss().catch(() => { }); });
      let navs = 0; page.on('framenavigated', (fr) => { if (fr !== page.mainFrame()) navs++; });
      const audit = () => f.evaluate(() => {
        const bad = [], all = [...document.querySelectorAll('input, textarea, select')];
        for (const el of all) {
          const id = el.id || (el.dataset.l != null ? 'slot' + el.dataset.l : el.tagName.toLowerCase());
          const text = el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && ['text', 'search'].includes(el.type));
          if (text && !(el.maxLength > 0)) bad.push(id + ': no maxlength');
          if (text && el.getAttribute('autocomplete') !== 'off') bad.push(id + ': autocomplete');
          for (const h of ['oninput', 'onchange', 'onkeydown', 'onkeyup', 'onpaste', 'oncopy', 'onclick', 'onfocus', 'onblur']) if (el[h]) bad.push(id + ': ' + h);
          if (el.closest('form')) bad.push(id + ': in a form');
        }
        return { n: all.length, ids: all.map(e => e.id || e.dataset.l || e.type).join(','), bad };
      });
      const menuA = await audit();
      report(`fields (${tag}): menu and settings fields have maxlength + autocomplete="off", handlers via addEventListener, no form`, menuA.n >= 9 && !menuA.bad.length, menuA.bad.join('; ') || menuA.n + ' fields: ' + menuA.ids);
      // the room code: IU codes are 12 characters; a long code pasted with spaces/dashes keeps its letters and digits
      await f.evaluate(() => document.getElementById('bPriv').click());
      const pasted = await f.evaluate(() => {
        const el = document.getElementById('code'); el.value = '';
        const dt = new DataTransfer(); dt.setData('text/plain', ' ab12-cd34 ef56\n');
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        return el.value + '/' + el.maxLength;
      });
      await f.locator('#code').fill(''); await f.locator('#code').click(); await page.keyboard.type('a1b2'); await page.keyboard.press('Enter');
      const typed = await f.evaluate(() => document.getElementById('code').value);
      report(`fields (${tag}): room code field takes typed and pasted codes (12 characters, cleaned), Enter stays in the game`, pasted === 'AB12CD34EF56/12' && /^a1b2$/i.test(typed) && navs === 0, `pasted "${pasted}", typed "${typed}", navigations ${navs}`);
      // settings: each control still changes and saves its setting
      await f.evaluate(() => { document.getElementById('menuMsg').scrollIntoView(); document.getElementById('bSettings').click(); });
      const p0 = await f.evaluate(() => globalThis.IUArenaTest.progress());
      await f.evaluate(() => { const s = document.getElementById('sFov'); s.value = '80'; s.dispatchEvent(new Event('input', { bubbles: true })); });
      await f.locator('#sFps').click(); await f.locator('#sInvert').click();
      const p1 = await f.evaluate(() => globalThis.IUArenaTest.progress());
      const a0 = p0.split('|'), a1 = p1.split('|');
      report(`fields (${tag}): settings change and save (field of view, FPS, invert look)`, a1[5] === '80' && a1[10] !== a0[10] && a1[8] !== a0[8], `${p0} -> ${p1}`);
      await f.evaluate(() => document.querySelector('#settings [data-close]').click());
      // the Attack Forge: its fields follow the same rules; typing in them doesn't steer the game (B is the panel key)
      await f.locator('#bSolo').click();
      await until(async () => (await f.evaluate(() => globalThis.IUArenaTest.state())).startsWith('game:local'), 20000);
      await f.evaluate(() => { if (document.getElementById('panel').classList.contains('hidden')) document.getElementById('bMenu').click(); document.querySelector('.tabs [data-tab=shop]').click(); document.getElementById('forgeBanner').click(); });
      await until(() => f.evaluate(() => !!document.getElementById('forgeIn')), 8000);
      const forgeA = await audit();
      const s0 = await f.evaluate(() => globalThis.IUArenaTest.state());
      await f.locator('#forgeIn').click(); await page.keyboard.type('bubble ring that bounces'); await page.keyboard.press('Enter'); await page.keyboard.press('Tab');
      await sleep(400);
      const s1 = await f.evaluate(() => globalThis.IUArenaTest.state());
      const fv = await f.evaluate(() => [document.getElementById('forgeIn').value, document.getElementById('forgePrev').textContent.trim().length, document.getElementById('forgeIn').maxLength]);
      report(`fields (${tag}): Attack Forge fields follow the same rules, typing builds the attack and doesn't steer the game`,
        forgeA.n > menuA.n && !forgeA.bad.length && fv[0].startsWith('bubble ring that bounces') && fv[1] > 0 && fv[2] > 0 && s0.endsWith(':panel:') && s1 === s0 && navs === 0,
        (forgeA.bad.join('; ') || forgeA.n + ' fields') + ` | "${fv[0].trim()}" preview ${fv[1]} chars | ${s0} -> ${s1}`);
      report(`fields (${tag}): no errors, dialogs, outside requests or page changes`, !issues.length && navs === 0, issues.slice(0, 4).join(' | ') || 'none');
    } catch (e) { report(`fields (${tag}): the checks ran`, false, e.message.split('\n')[0]); }
    finally { await ctx.close(); }
  }
}

// an Arena window like IU's: the inlined page in a sandboxed srcdoc iframe, no network
async function arenaFrame(ctx, html) {
  const page = await ctx.newPage(); page.setDefaultTimeout(30000);
  await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1"><body style="margin:0"><iframe sandbox="allow-scripts allow-pointer-lock" style="border:0;width:100vw;height:100vh"></iframe>');
  const [f] = await Promise.all([page.waitForEvent('framenavigated', { predicate: fr => fr.url() === 'about:srcdoc' }), page.locator('iframe').evaluate((f, c) => { f.srcdoc = c; }, html)]);
  await f.waitForLoadState();
  await f.evaluate(() => globalThis.IUArenaTest.state());
  return { page, f };
}

// ================================================================ 3. mouse look (pointer lock)
if (want('pointer')) {
  const issues = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await routeArena(ctx, srv.url, issues);
  const page = await ctx.newPage(); page.setDefaultTimeout(30000); watch(page, issues);
  await page.goto(srv.url + '/arena/'); await until(async () => (await T(page)) === 'menu');
  await page.click('#bSolo'); await until(async () => (await T(page)).startsWith('game:local'));
  await page.click('#bClose'); await sleep(1500);
  const locked = () => page.evaluate(() => document.pointerLockElement?.id || '');
  await page.mouse.click(640, 400); const lock1 = await until(async () => (await locked()) === 'c', 3000);
  const shot = async (n) => { await sleep(500); return page.screenshot({ path: path.join(OUT, `pointer-${n}.png`) }); };
  const a = await shot('0');
  for (let i = 0; i < 12; i++) { await page.mouse.move(640 + (i + 1) * 60, 400); } // past the right edge
  const b = await shot('1-right');
  for (let i = 0; i < 24; i++) { await page.mouse.move(1360 - (i + 1) * 60, 400); } // back and past the left edge
  const c = await shot('2-left');
  await page.keyboard.press('Escape'); await sleep(300);
  // headless Chromium may not hand Esc to the lock: then leave it the way the browser would
  if (await locked()) await page.evaluate(() => document.exitPointerLock());
  const freed = !(await locked());
  await page.mouse.click(640, 400); const lock2 = await until(async () => (await locked()) === 'c', 3000);
  report('pointer: click locks the mouse, camera turns both ways past the screen edge, Esc frees it, a click locks again',
    !!lock1 && !a.equals(b) && !b.equals(c) && freed && !!lock2 && !issues.length, `lock ${!!lock1}, turned right ${!a.equals(b)}, turned left ${!b.equals(c)}, freed ${freed}, relock ${!!lock2} ${issues.join(' ')}`);
  await ctx.close();
}

// ================================================================ 4. saved progress: two accounts, another device, reload, old tab
if (want('progress')) {
  const html = inline(ARENA_DIR), mock = new IuMock(), issues = [];
  const win = async (pid, touch = false, small = false) => {
    const ctx = await browser.newContext({ viewport: touch ? { width: 390, height: 844 } : small ? { width: 640, height: 400 } : { width: 1280, height: 720 }, hasTouch: touch, isMobile: touch, offline: true });
    await mock.attach(ctx, pid);
    const w = await arenaFrame(ctx, html); watch(w.page, issues, pid + ' '); w.ctx = ctx; return w;
  };
  const P = (w) => w.f.evaluate(() => globalThis.IUArenaTest.progress());
  const saved = (pid) => { const v = mock.stores.get(pid)?.get('progress.v1'); return v ? JSON.parse(v) : null; };
  // account 1 on a computer: pick a color and a new name, turn the volume down, save
  const a1 = await win('acct-1');
  const p0 = await P(a1);
  await a1.f.click('#bLook'); await a1.f.click('#swatches button:nth-child(4)'); await a1.f.click('#skins [data-close]');
  await a1.f.click('#bName');
  await a1.f.click('#bSettings'); await a1.f.focus('#sVol'); for (let i = 0; i < 4; i++) await a1.f.press('#sVol', 'ArrowLeft'); await a1.f.click('#settings [data-close]');
  await a1.f.evaluate(() => globalThis.IUArenaTest.save());
  const pA = await P(a1), volA = saved('acct-1')?.settings?.vol;
  report('progress: a change is saved to IUArena.storage "progress.v1"', pA !== p0 && saved('acct-1')?.v === 1, `${p0} -> ${pA}`);
  // account 2 sees none of it
  const b = await win('acct-2'); const pB = await P(b);
  const sA = saved('acct-1'), sB = saved('acct-2') || {};
  report('progress: a second account does not see the first one\'s save (it only has its own)', pB !== pA && sB.color !== sA.color && sB.name !== sA.name && pB.split('|')[1] !== pA.split('|')[1], pB);
  await a1.ctx.close(); await b.ctx.close();
  // account 1 again, on a phone (another device), before any press, then after a reload
  const a2 = await win('acct-1', true); const pA2 = await P(a2);
  report('progress: same account on another device (phone) gets it back before the first press, phone defaults don\'t overwrite it', pA2 === pA, pA2);
  await a2.page.close(); const a3 = await arenaFrame(a2.ctx, html); const pA3 = await P(a3);
  report('progress: and again after reloading', pA3 === pA, pA3);
  await a2.ctx.close();
  // an old tab (opened before) changes the volume; a newer tab changed the color: neither undoes the other
  // (two small windows: two big ones at once are too much for this machine's software GPU)
  const old = await win('acct-1', false, true); const nw = await win('acct-1', false, true);
  await nw.f.click('#bLook'); await nw.f.click('#swatches button:nth-child(7)'); await nw.f.click('#skins [data-close]');
  await nw.f.evaluate(() => globalThis.IUArenaTest.save());
  const colorNew = saved('acct-1').color;
  await old.f.click('#bSettings'); await old.f.focus('#sFov'); for (let i = 0; i < 3; i++) await old.f.press('#sFov', 'ArrowRight'); await old.f.click('#settings [data-close]');
  await old.f.evaluate(() => new Promise(r => setTimeout(r, 900))); // the game saves 0.4 s after a change
  const after = saved('acct-1');
  report('progress: an old tab writing later keeps the newer tab\'s changes (only its own change is written)', after.color === colorNew && after.settings.fov === 75 && after.settings.vol === volA && volA < 0.7,
    `color ${after.color} (newer tab ${colorNew}), fov ${after.settings.fov}, vol ${after.settings.vol}`);
  const keys = Object.keys(after);
  report('progress: nothing that pays out is saved (money and upgrades last for the session, as on the site)', !keys.some(k => /money|up|moves|wins|kos|forge/.test(k)), keys.join(','));
  report('progress: no errors in any window', !issues.length, issues.slice(0, 5).join(' | '));
  for (const w of [old, nw]) await w.ctx.close().catch(() => { });
}

// ================================================================ 5. playing together through IU rooms (local imitation of IU)
if (want('net')) {
  // the words a player types into the Attack Forge stay theirs: the game's own Server, built as for IU Arena, sends the
  // other players the attack and its built name only (a forge costs more than the starting money, so this runs on the
  // Server directly instead of buying one in two windows); the site's Server is unchanged
  const fp = (mode) => JSON.parse(execSync(`node tests/arena/forge-privacy.mjs ${mode}`, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').pop());
  const fa = fp('arena'), fs0 = fp('site');
  report('net: forge words typed by one player never reach the other (they get the attack and its built name)', fa.forged && fa.nameToOther && !fa.wordsToOther && fs0.forged && fs0.wordsInOwnLobby, `Arena: "${fa.name}" sent ${fa.nameToOther}, typed words sent ${fa.wordsToOther} · site keeps them for the owner ${fs0.wordsInOwnLobby}`);
  const mock = new IuMock(), issues = [], wins = {};
  const open = async (pid, ctx) => {
    ctx = ctx || await browser.newContext({ viewport: { width: 640, height: 400 } }); // small: up to four windows share this machine's software GPU
    if (!wins[pid]) { await mock.attach(ctx, pid); await routeArena(ctx, srv.url, issues); }
    const page = await ctx.newPage(); page.setDefaultTimeout(30000); watch(page, issues, pid + ' ');
    await page.goto(srv.url + '/arena/'); await until(async () => (await T(page)) === 'menu', 20000);
    page.on('close', () => mock.closed(pid));
    return (wins[pid] = { pid, ctx, page });
  };
  // buttons are pressed with their own click() here: four windows share one software GPU on this machine, and real
  // mouse clicks then wait seconds for each window (real clicks and taps are checked in the launch/pointer/episode groups)
  const press = (w, sel) => w.page.evaluate((s) => document.querySelector(s).click(), sel);
  const typeIn = (w, sel, v) => w.page.evaluate(([s, v]) => { const e = document.querySelector(s); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, [sel, v]);
  const call = (w, m) => w.page.evaluate((m) => globalThis.IUArenaTest[m](), m);
  // "name=$money" for everyone in the Players list (the name text, without the host crown or bot icon after it)
  const names = (w) => w.page.evaluate(() => [...document.querySelectorAll('#plist .pl')].map(e => e.querySelector('.nm').firstChild.textContent.replace(/[^A-Za-z ]+/g, '').trim() + '=' + e.querySelector('.m').textContent));
  const myName = (w) => w.page.evaluate(() => document.getElementById('name').value);
  const money = (w) => w.page.evaluate(() => document.getElementById('hudMoney').textContent);
  const A = await open('p-alice'), B = await open('p-bob');
  // like IU's check: start the single-player game first, then go online from there
  for (const w of [A, B]) { await press(w, '#bSolo'); await until(async () => (await T(w.page)).startsWith('game:local')); }
  const jA = await call(A, 'join'), jB = await call(B, 'join');
  const sA = await T(A.page), sB = await T(B.page);
  report('net: join() puts two players in one IU room (first hosts, second joins)', jA && jB && sA.startsWith('game:host') && sB.startsWith('game:guest'), `${sA} / ${sB}`);
  const nA = await myName(A), nB = await myName(B);
  report('net: both players see each other (ready-made names)', !!await until(async () => (await names(A)).some(x => x.startsWith(nB + '=')) && (await names(B)).some(x => x.startsWith(nA + '='))), (await names(B)).join(', '));
  const r0 = await call(B, 'received'); await call(A, 'send');
  const r1 = await until(async () => { const v = await call(B, 'received'); return v > r0 && v; });
  const q0 = await call(A, 'received'); await call(B, 'send');
  const q1 = await until(async () => { const v = await call(A, 'received'); return v > q0 && v; });
  report('net: send() by one player is received() by the other, both ways', !!r1 && !!q1, `B received ${r0}→${r1}, A received ${q0}→${q1}`);
  // the guest buys an upgrade while every message of theirs arrives twice: it is bought once
  await B.page.evaluate(() => { document.querySelector('.tabs [data-tab=shop]').click(); });
  // pick the upgrade, then its Buy button (the shop's two taps)
  await B.page.evaluate(() => document.querySelector('#ups [data-up=str]').click());
  const price = await B.page.evaluate(() => +(/\$(\d+)/.exec(document.querySelector('#shopInfo .buyb, .buyb').textContent) || [])[1]);
  const m0 = await money(B);
  mock.dup.add('p-bob');
  await B.page.evaluate(() => document.querySelector('#shopInfo .buyb, .buyb').click());
  await sleep(2500); mock.dup.delete('p-bob');
  const m1 = await money(B), onHost = (await names(A)).find(x => x.startsWith(nB + '='));
  report('net: a message delivered twice is handled once (one purchase, paid once)', +m0.slice(1) - +m1.slice(1) === price && onHost.endsWith(m1), `${m0} -> ${m1}, price $${price}, host shows ${onHost}`);
  mock.replay('p-bob', (e) => JSON.stringify(e.data).includes('"buy"')); mock.replay('p-bob', (e) => JSON.stringify(e.data).includes('"hello"'));
  await sleep(2000);
  const m2 = await money(B), cnt = (await names(A)).length;
  report('net: an old message sent again (a purchase, a hello) changes nothing', m2 === m1 && cnt === (await names(B)).length, `${m2}, players ${cnt}`);
  // connection lost for 3 s, then back: still in, still getting updates
  await mock.goOffline('p-bob', 3000); await sleep(1500);
  const r2 = await call(B, 'received'); await call(A, 'send');
  const r3 = await until(async () => { const v = await call(B, 'received'); return v > r2 && v; });
  report('net: after a dropped connection the guest is back in the game and gets updates', (await T(B.page)).startsWith('game:guest') && !!r3, `${await T(B.page)}, received ${r2}→${r3}`);
  // leave and come back (as on the site, leaving ends the session: you come back with the starting money)
  const keep = '$250';
  await B.page.evaluate(() => [...document.querySelectorAll('.panel-head button')].find(b => /Leave/.test(b.textContent)).click());
  const left = await until(async () => (await T(B.page)) === 'menu' && !(await names(A)).some(x => x.startsWith(nB + '=')), 15000);
  await call(B, 'join');
  const back = await until(async () => (await T(B.page)).startsWith('game:guest') && (await money(B)) === keep, 20000);
  report('net: leave and return (back in the room, fresh session money as on the site)', !!left && !!back, `left ${!!left}, back ${await T(B.page)} ${await money(B)} (had ${keep})`);
  // the host closes the game: IU makes the other player host, they keep what they had, the old host can come back as a guest
  // (spend some first, so "keeps their money" means something)
  await B.page.evaluate(() => { document.querySelector('.tabs [data-tab=shop]').click(); document.querySelector('#ups [data-up=spd]').click(); });
  await B.page.evaluate(() => document.querySelector('#shopInfo .buyb, .buyb').click());
  await until(async () => (await money(B)) !== '$250', 8000); await sleep(1000);
  const keepB = await money(B);
  await A.page.close();
  const took = await until(async () => (await T(B.page)).startsWith('game:host'), 20000);
  report('net: host leaves → the other player hosts the room and keeps their money', keepB !== '$250' && !!took && (await until(async () => (await money(B)) === keepB, 8000)), `${await T(B.page)} ${await money(B)} (had ${keepB})`);
  const A2 = await open('p-alice', A.ctx);
  await press(A2, '#bSolo'); await until(async () => (await T(A2.page)).startsWith('game:local'));
  await call(A2, 'join');
  const rejoin = await until(async () => /^game:guest:(?!start:)/.test(await T(A2.page)), 20000); // the lobby has arrived, not just the welcome
  const r4 = await call(A2, 'received'), sentB = await call(B, 'send');
  const r5 = await until(async () => { const v = await call(A2, 'received'); return v > r4 && v; });
  const votesSeen = (w) => w.page.evaluate(() => [...document.querySelectorAll('#maps > *')].map(c => c.dataset.map + ':' + c.querySelectorAll('i').length).filter(x => !x.endsWith(':0')).join(' '));
  report('net: the old host comes back as a guest of the new host, actions still arrive', !!rejoin && !!r5, `${await T(A2.page)}, received ${r4}→${r5}, B voted ${sentB}, votes on B [${await votesSeen(B)}] on A2 [${await votesSeen(A2)}]`);
  // private rooms: two codes stay apart; a full room and a wrong code are refused
  for (const w of [A2, B]) {
    await w.page.evaluate(() => [...document.querySelectorAll('.panel-head button')].find(b => /Leave/.test(b.textContent)).click());
    await until(async () => (await T(w.page)) === 'menu', 15000);
    await press(w, '#bPriv'); await press(w, '#bHost');
    await until(async () => (await T(w.page)).startsWith('game:host'), 20000);
  }
  await sleep(1500);
  const codeA = await A2.page.evaluate(() => document.getElementById('roomCode').textContent), codeB = await B.page.evaluate(() => document.getElementById('roomCode').textContent);
  const C = await open('p-carol');
  await press(C, '#bPriv'); await typeIn(C, '#code', codeA); await press(C, '#bJoin');
  const nameA2 = await myName(A2);
  const inA = await until(async () => (await T(C.page)).startsWith('game:guest') && (await names(C)).some(x => x.startsWith(nameA2 + '=')), 20000);
  const nameB2 = await myName(B), notB = !(await names(C)).some(x => x.startsWith(nameB2 + '='));
  const bSees = await names(B);
  report('net: private rooms — the code shows only in that room, a friend with code 1 lands in room 1, not room 2', /^[0-9A-F]{12}$/.test(codeA) && codeA !== codeB && !!inA && notB && !bSees.some(x => x.startsWith(nameA2 + '=')), `${codeA} / ${codeB}`);
  await C.ctx.close(); await B.ctx.close(); // fewer windows on this machine's software GPU
  const D = await open('p-dave');
  await press(D, '#bPriv'); await typeIn(D, '#code', '0123456789AB'); await press(D, '#bJoin');
  const wrong = await until(async () => /No room/.test(await D.page.textContent('#menuMsg')), 15000);
  const key = [...mock.rooms.values()].find(r => r.code === codeA);
  for (let i = 0; key && key.members.length < 8; i++) key.members.push('fake-' + i); // fill room 1 to IU's limit (8)
  await typeIn(D, '#code', codeA); await press(D, '#bJoin');
  const full = await until(async () => /can't be opened/.test(await D.page.textContent('#menuMsg')), 15000);
  report('net: a wrong code and a full room (IU error 4013) are refused with a message, game keeps running', !!wrong && !!full && (await T(D.page)).startsWith('menu'), await D.page.textContent('#menuMsg'));
  const st = mock.stats;
  report('net: messages stay inside IU limits (8192 chars to all, 65536 to one)', !st.tooBigAll && !st.tooBigOne, `biggest ${st.biggest} chars, ${st.sent} messages`);
  report('net: about 20 messages a second per player (IU guide)', st.maxPerSec <= 26, `most from one player in one second: ${st.maxPerSec}`);
  report('net: no errors in any window', !issues.length, issues.slice(0, 6).join(' | '));
  for (const w of Object.values(wins)) await w.ctx.close().catch(() => { });
}

// ================================================================ 6. one real episode: a whole round, results, the next round
async function episode(base, label, touch) {
  const issues = [], viewport = touch ? { width: 390, height: 844 } : { width: 1280, height: 720 };
  const ctx = await gbrowser.newContext({ viewport, hasTouch: touch, isMobile: touch });
  await (base.includes('/orig/') ? routeOriginal(ctx, srv.url, issues) : routeArena(ctx, srv.url, issues));
  const page = await ctx.newPage(); page.setDefaultTimeout(30000); watch(page, issues);
  await page.goto(base); await page.waitForSelector('#loading.hidden', { state: 'attached', timeout: 60000 });
  await page.click('#bSolo'); await sleep(1500);
  await page.click('#modes [data-mode=gold]'); await page.click('#bStart');
  const tag = `${label}-${touch ? 'phone' : 'desktop'}`;
  await sleep(9000); await page.screenshot({ path: path.join(OUT, `episode-${tag}-1-round.png`) });
  const m0 = await page.textContent('#hudMoney');
  // play: run around, jump, grab, push (keys on a computer, the on-screen buttons on a phone)
  // the results card is watched on its own (it shows for a few seconds; a busy input loop could miss it)
  let resultsSeen = false, title = '';
  const watcher = page.waitForSelector('#results:not(.hidden)', { state: 'visible', timeout: 170000 })
    .then(async () => { resultsSeen = true; title = await page.textContent('#resTitle').catch(() => ''); await page.screenshot({ path: path.join(OUT, `episode-${tag}-2-results.png`) }).catch(() => { }); }).catch(() => { });
  const t0 = Date.now(); let n = 0;
  while (Date.now() - t0 < 160000 && !resultsSeen) {
    if (touch) { for (const b of ['JUMP', 'ACT', 'GRAB']) { const el = page.locator(`#touch [data-b=${b}]`); if (await el.isVisible()) await el.tap().catch(() => { }); } }
    else { await page.keyboard.down(['KeyW', 'KeyA', 'KeyD'][n % 3]); await page.keyboard.press('Space'); await page.mouse.down({ button: n % 2 ? 'left' : 'right' }); await sleep(600); await page.mouse.up({ button: n % 2 ? 'left' : 'right' }); await page.keyboard.up(['KeyW', 'KeyA', 'KeyD'][n % 3]); }
    n++; await sleep(400);
  }
  await watcher;
  const done = resultsSeen;
  const audio = await audioRunning(page);
  // the next round starts again
  await until(async () => !(await page.locator('#results').evaluate(e => e.classList.contains('hidden'))) === false, 30000);
  await sleep(1500);
  if (!(await page.locator('#bStart').isVisible())) await page.click(touch ? '#tpanel' : '#bMenu').catch(() => { });
  const m1 = await page.textContent('#hudMoney');
  await page.click('#bStart').catch(() => { });
  await sleep(9000); await page.screenshot({ path: path.join(OUT, `episode-${tag}-3-next.png`) });
  const again = await page.locator('#hud').isVisible() && await page.locator('#panel').evaluate(e => e.classList.contains('hidden')) && /\d/.test(await page.locator('#timer').textContent());
  report(`episode (${label}, ${touch ? 'phone 390×844' : 'computer 1280×720'}): a whole Gold Rush round to the results, paid, sound on, next round starts`,
    done && m1 !== m0 && audio > 0 && again && !issues.length, `results "${title}", money ${m0}→${m1}, audio running ${audio}, next round ${again} ${issues.slice(0, 4).join(' | ')}`);
  await ctx.close();
}
if (want('episode')) {
  const which = opt('episode') || 'arena-computer,arena-phone,original-computer,original-phone';
  await Promise.all(which.split(',').map(w => { const [v, d] = w.split('-'); return episode(srv.url + (v === 'arena' ? '/arena/' : '/orig/'), v === 'arena' ? 'arena' : 'original', d === 'phone'); }));
}

// ================================================================ 7. the same scenes in the original and the Arena build
if (want('parity')) {
  for (const touch of (opt('parity') || 'desktop,phone').split(',').map(x => x === 'phone')) {
    const viewport = touch ? { width: 390, height: 844 } : { width: 1280, height: 720 }, tag = touch ? 'phone' : 'desktop';
    const issues = [];
    const mk = async (which) => {
      const ctx = await gbrowser.newContext({ viewport, hasTouch: touch, isMobile: touch, serviceWorkers: 'block' });
      await (which === 'orig' ? routeOriginal(ctx, srv.url, issues) : routeArena(ctx, srv.url, issues));
      const page = await ctx.newPage(); page.setDefaultTimeout(30000); watch(page, issues, which + ' ');
      await page.goto(`${srv.url}/${which}/`); await page.waitForSelector('#loading.hidden', { state: 'attached', timeout: 60000 });
      return { ctx, page };
    };
    const O = await mk('orig'), A = await mk('arena');
    const fails = [];
    const scene = async (name, act, wait = 800) => {
      try {
        await Promise.all([act(O.page), act(A.page)]);
        await sleep(wait);
        await Promise.all([O.page.screenshot({ path: path.join(OUT, `parity-${tag}-${name}-original.png`) }), A.page.screenshot({ path: path.join(OUT, `parity-${tag}-${name}-arena.png`) })]);
        await checkParity(O.page, A.page);
        console.log(`  ok ${tag} ${name}`);
      } catch (e) { fails.push(name + ': ' + e.message.split('\n')[0]); console.log(`  DIFF ${tag} ${name}: ${e.message.split('\n')[0]}`); }
    };
    const leave = (p) => p.evaluate(() => [...document.querySelectorAll('.panel-head button')].find(b => /Leave/.test(b.textContent)).click());
    const openPanel = async (p) => { if (await p.locator('#panel').evaluate(e => e.classList.contains('hidden'))) await p.click(touch ? '#tpanel' : '#bMenu'); }; // phones: the ☰ touch button
    await scene('menu', async () => { }, 1500);
    await scene('private', (p) => p.click('#bPriv'));
    await scene('look', async (p) => { await p.click('#bPriv'); await p.click('#bLook'); });
    await scene('settings', async (p) => { await p.click('#skins [data-close]'); await p.click('#bSettings'); });
    await scene('help', async (p) => { await p.click('#settings [data-close]'); await p.click('#bHelp'); });
    await scene('lobby-vote', async (p) => { await p.evaluate(() => document.querySelector('#help [data-close]').scrollIntoView({ block: 'center' })); await p.click('#help [data-close]'); await p.click('#bSolo'); }, 2500);
    for (const t of ['shop', 'style', 'players']) await scene('lobby-' + t, (p) => p.click(`.tabs [data-tab=${t}]`));
    await scene('lobby-room', async (p) => { await p.click('.tabs [data-tab=vote]'); await p.click('#bRoom'); });
    for (const mode of ['ffa', 'koth', 'race', 'potato', 'gold', 'bounty', 'infect', 'team', 'tko', 'flag']) {
      await scene('round-' + mode, async (p) => {
        await openPanel(p);
        if (await p.locator('#bStart').isHidden()) { await leave(p); await p.waitForSelector('#menu:not(.hidden)', { timeout: 30000 }); await p.waitForSelector('#loading.hidden', { state: 'attached', timeout: 60000 }); await sleep(1500); await p.click('#bSolo'); await sleep(2000); }
        await p.click('.tabs [data-tab=vote]');
        await p.click(`#modes [data-mode=${mode}]`); await p.click('#bStart');
      }, 10000);
      // controls in the round: move, jump, push / the touch buttons
      await scene('play-' + mode, async (p) => {
        if (touch) { for (const b of ['JUMP', 'ACT']) await p.locator(`#touch [data-b=${b}]`).tap().catch(() => { }); }
        else { await p.keyboard.down('KeyW'); await p.keyboard.press('Space'); await sleep(700); await p.keyboard.up('KeyW'); }
      }, 1200);
      // leave this round for the next mode (same button on both)
      await Promise.all([O.page, A.page].map(async (p) => { await openPanel(p); await leave(p); }));
      await Promise.all([O.page, A.page].map(async (p) => { await p.waitForSelector('#menu:not(.hidden)', { timeout: 30000 }); await p.waitForSelector('#loading.hidden', { state: 'attached', timeout: 60000 }); await sleep(1500); await p.click('#bSolo'); }));
      await sleep(2000);
    }
    report(`parity (${tag} ${viewport.width}×${viewport.height}): menu, look, settings, help, lobby tabs and every mode match the original`, !fails.length, fails.join(' || ') || 'all scenes');
    report(`parity (${tag}): no errors or outside requests in either version`, !issues.length, issues.slice(0, 6).join(' | '));
    await O.ctx.close(); await A.ctx.close();
  }
}

// ================================================================ 8. the site build (index.html at the root) still works the same way
if (want('site')) {
  const s2 = await serve({ '/site/': path.resolve(opt('site') || ROOT) });
  for (const touch of [false, true]) {
    const issues = [], viewport = touch ? { width: 390, height: 844 } : { width: 1280, height: 720 };
    const ctx = await gbrowser.newContext({ viewport, hasTouch: touch, isMobile: touch });
    await routeOriginal(ctx, s2.url, issues);
    const page = await ctx.newPage(); page.setDefaultTimeout(30000); watch(page, issues);
    await page.goto(s2.url + '/site/'); await page.waitForSelector('#loading.hidden', { state: 'attached', timeout: 60000 });
    const m0 = await T(page);
    await page.click('#bSolo'); const inGame = await until(async () => (await T(page)).startsWith('game:local'), 20000);
    // the site keeps typed names, invite links and PeerJS rooms
    const site = await page.evaluate(() => [!document.getElementById('name').readOnly, !document.getElementById('bName'), typeof window.Peer === 'function', document.getElementById('code').maxLength === 5]);
    await page.screenshot({ path: path.join(OUT, `site-${touch ? 'phone' : 'desktop'}.png`) });
    report(`site (${touch ? 'phone' : 'computer'}): index.html still runs as before (modules from CDN, typed name, PeerJS rooms), Vs Bots starts`, m0 === 'menu' && !!inGame && site.every(Boolean) && !issues.length, site.join(',') + ' ' + issues.slice(0, 4).join(' | '));
    await ctx.close();
  }
  s2.close();
}

// ================================================================ 9. the site on GitHub Pages still works (network)
if (want('pages')) {
  const url = opt('pages') || 'https://ivanbogdanov051-blip.github.io/yeeter/';
  const issues = [], ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage(); watch(page, issues);
  await page.goto(url); await page.waitForSelector('#loading.hidden', { state: 'attached', timeout: 90000 });
  await page.click('#bSolo'); const ok = await until(() => page.locator('#hud').isVisible(), 20000);
  await sleep(3000); await page.screenshot({ path: path.join(OUT, 'pages-site.png') });
  report('pages: the site on GitHub Pages loads and Vs Bots starts', !!ok && !issues.length, url + ' ' + issues.slice(0, 4).join(' | '));
  await ctx.close();
}

if (gbrowser !== browser) await gbrowser.close();
await browser.close(); srv.close();
const bad = results.filter(r => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} passed${bad.length ? '\nFAILED:\n' + bad.map(r => ' - ' + r.name + ': ' + r.detail).join('\n') : ''}`);
fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 1));
process.exit(bad.length ? 1 : 0);
