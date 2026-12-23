// Helpers for the IU Arena checks (tests/arena/run.mjs). Nothing here is part of the game.
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const OUT = path.join(ROOT, 'tests/arena/out');
export const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json' };

// a static server: { '/orig/': dir, '/arena/': dir } -> http://127.0.0.1:port/...
export function serve(mounts) {
  const srv = http.createServer((req, res) => {
    const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    for (const [pre, dir] of Object.entries(mounts)) {
      if (!u.startsWith(pre)) continue;
      const rel0 = u.slice(pre.length);
      const f = path.join(dir, !rel0 || rel0.endsWith('/') ? rel0 + 'index.html' : rel0);
      if (!path.resolve(f).startsWith(path.resolve(dir))) break;
      // exact case, like a real web server on Linux (GitHub Pages)
      const rel = path.relative(dir, f).split(path.sep);
      let cur = dir, ok = true;
      for (const part of rel) { if (!fs.existsSync(cur) || !fs.readdirSync(cur).includes(part)) { ok = false; break; } cur = path.join(cur, part); }
      if (!ok || !fs.statSync(f).isFile()) break;
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      return res.end(fs.readFileSync(f));
    }
    res.writeHead(404); res.end('not found');
  });
  return new Promise(r => srv.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${srv.address().port}`, close: () => srv.close() })));
}

// one HTML string with everything inside (for IU's checkLaunch, which loads the page as an iframe srcdoc with no network)
export function inline(dir) {
  let html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  const read = (f) => { const p = path.join(dir, f); if (!fs.existsSync(p)) throw Error('missing ' + f); return p; };
  html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (m, f) => {
    const css = fs.readFileSync(read(f), 'utf8').replace(/url\(([^)]+)\)/g, (m2, u) => {
      const p = read(path.posix.join(path.posix.dirname(f), u.replace(/['"]/g, '')));
      return `url(data:font/woff2;base64,${fs.readFileSync(p).toString('base64')})`;
    });
    return '<style>' + css + '</style>';
  });
  html = html.replace(/<script src="([^"]+)"><\/script>/g, (m, f) => {
    const js = fs.readFileSync(read(f), 'utf8');
    if (/<\/script/i.test(js)) throw Error(f + ' contains </script');
    return '<script>' + js + '</script>';
  });
  return html;
}

// the WebGL contexts and controls a player can see (from the parity check IU gave; it never calls getContext())
export async function inspect(page) {
  const controls = await page.evaluate(() => Array.from(
    document.querySelectorAll('button,select,[role="button"]')
  ).filter(e => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
    .map(e => (e.id || e.getAttribute('aria-label') || e.innerText.trim()) +
      (e.options ? '/' + e.options.length : '') + (e.disabled ? '/disabled' : '')));
  const cdp = await page.context().newCDPSession(page);
  const gl = [];
  try {
    for (const type of ['WebGLRenderingContext', 'WebGL2RenderingContext']) {
      const { result } = await cdp.send('Runtime.evaluate', { expression: 'window.' + type + '?.prototype' });
      if (!result.objectId) continue;
      const { objects } = await cdp.send('Runtime.queryObjects', { prototypeObjectId: result.objectId });
      const list = await cdp.send('Runtime.callFunctionOn', {
        objectId: objects.objectId, returnByValue: true,
        functionDeclaration: 'function(){return this.filter(g => !g.isContextLost() && g.canvas?.isConnected && g.canvas.checkVisibility({visibilityProperty:true,opacityProperty:true})).map(g => g.canvas.id || "canvas")}'
      });
      if (list.exceptionDetails) throw Error('Cannot inspect WebGL');
      gl.push(...list.result.value.map(id => type + '/' + id));
    }
  } finally { await cdp.detach(); }
  return [...gl, ...controls];
}
// IU's checkParity, as given
export async function checkParity(original, arena) {
  const expected = await inspect(original), actual = await inspect(arena);
  if (!expected.length) throw Error('Add checks for this scene');
  const missing = expected.filter(key => {
    const i = actual.indexOf(key);
    if (i < 0) return true;
    actual.splice(i, 1);
    return false;
  });
  if (missing.length) throw Error('Compare with original: ' + missing.join(', '));
}

// how many AudioContexts are running (observed from outside, like the WebGL check)
export async function audioRunning(page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { result } = await cdp.send('Runtime.evaluate', { expression: 'window.AudioContext?.prototype' });
    if (!result.objectId) return 0;
    const { objects } = await cdp.send('Runtime.queryObjects', { prototypeObjectId: result.objectId });
    const r = await cdp.send('Runtime.callFunctionOn', { objectId: objects.objectId, returnByValue: true, functionDeclaration: 'function(){return this.filter(c => c.state === "running").length}' });
    return r.result.value;
  } finally { await cdp.detach(); }
}

export const results = [];
export function report(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  — ' + detail : ''));
}
