// Builds the IU Arena package in arena/ from the same sources the site uses.
//   node tools/build-arena.mjs          build arena/
//   node tools/build-arena.mjs --check  build to a temp folder and fail if arena/ is out of date
//
// arena/index.html  the site's index.html without CDN scripts, Google Fonts and preconnect; one classic <script src="game.js">
// arena/game.js     js/main.js and everything it imports (three, cannon-es included) in one file, no imports, built with
//                   __ARENA__ = true (see js/env.js) so the game uses IU rooms, IU storage and ready-made names
// arena/style.css   fonts/fonts.css + style.css
// arena/fonts/      the WOFF2 fonts
import * as esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const check = process.argv.includes('--check');
const OUT = check ? fs.mkdtempSync(path.join(os.tmpdir(), 'yeeter-arena-')) : path.join(ROOT, 'arena');
const LIMIT_FILES = 96, LIMIT_BYTES = 16 * 1024 * 1024;
const fail = (msg) => { console.error('build-arena: ' + msg); process.exit(1); };

// ---------------------------------------------------------------- game.js
const res = await esbuild.build({
  entryPoints: [path.join(ROOT, 'js/main.js')], bundle: true, format: 'iife', platform: 'browser', target: ['es2020'],
  minify: true, charset: 'utf8', legalComments: 'eof', write: false, logLevel: 'warning', define: { __ARENA__: 'true' },
  absWorkingDir: ROOT, nodePaths: [path.join(ROOT, 'node_modules')],
});
let js = new TextDecoder().decode(res.outputFiles[0].contents);
// three.js names a forum page in one deprecation warning (it only shows for an old lighting option the game doesn't use).
// No page is opened, but the Arena file should mention no addresses, so the warning names the release instead.
const THREE_NOTE = 'https://discourse.threejs.org/t/updates-to-lighting-in-three-js-r155/53733.';
js = js.split(THREE_NOTE).join('the three.js r155 release notes.');
// what Arena does not allow in the code: imports, eval / code generation, workers, network calls
const banned = [
  [/\bimport\s*\(/, 'dynamic import'], [/\bimportScripts\b/, 'importScripts'], [/\beval\s*\(/, 'eval'], [/\bnew\s+Function\b/, 'new Function'],
  [/\bnew\s+(Shared)?Worker\b/, 'Worker'], [/serviceWorker\.register/, 'service worker'], [/\bWebSocket\b/, 'WebSocket'], [/\bfetch\s*\(/, 'fetch'],
  [/\bXMLHttpRequest\b/, 'XMLHttpRequest'], [/\bEventSource\b/, 'EventSource'], [/\bRTCPeerConnection\b/, 'WebRTC'], [/\bsendBeacon\b/, 'sendBeacon'],
  [/<\/script/i, '</script inside the code'], [/\bnew\s+Peer\s*\(/, 'PeerJS'],
];
for (const [re, what] of banned) { const m = re.exec(js); if (m) fail(`game.js contains ${what}: …${js.slice(Math.max(0, m.index - 60), m.index + 60)}…`); }
// addresses: only XML namespaces may appear (they name SVG/XHTML, nothing is loaded from them)
const urls = [...new Set(js.match(/https?:\/\/[^\s"'`)]+/g) || [])];
const bad = urls.filter(u => !/^http:\/\/www\.w3\.org\/(2000\/svg|1999\/xhtml|1999\/xlink)$/.test(u));
if (bad.length) fail('game.js mentions addresses: ' + bad.join(', '));

// ---------------------------------------------------------------- index.html
const readText = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n'); // same output on a CRLF checkout
let html = readText('index.html');
const cut = (re, what) => { if (!re.test(html)) fail('index.html: could not find ' + what); html = html.replace(re, ''); };
cut(/[ \t]*<link rel="preconnect"[^>]*>\r?\n/, 'preconnect');
cut(/[ \t]*<link href="https:\/\/fonts\.googleapis\.com[^>]*>\r?\n/, 'Google Fonts link');
cut(/[ \t]*<script src="https:\/\/unpkg\.com\/peerjs[^>]*><\/script>\r?\n/, 'PeerJS script');
cut(/[ \t]*<script type="importmap">[\s\S]*?<\/script>\r?\n/, 'import map');
cut(/[ \t]*<script type="module" src="js\/main\.js"><\/script>\r?\n/, 'module script');
// IU room codes are 12 characters (the site's own codes are 5): the field says so before the script runs
const codeField = '<input id="code" maxlength="5" placeholder="ROOM CODE" autocomplete="off">';
if (!html.includes(codeField)) fail('index.html: room code field changed, update tools/build-arena.mjs');
html = html.replace(codeField, '<input id="code" maxlength="12" placeholder="ROOM CODE (12)" autocomplete="off" spellcheck="false" autocapitalize="characters">');
html = html.replace(/<\/body>/, '<script src="game.js"></script>\n</body>');
if (/https?:\/\//.test(html.replace(/<!--[\s\S]*?-->/g, ''))) fail('index.html still has an address: ' + /https?:\/\/\S+/.exec(html)[0]);
if (!html.includes('<link rel="stylesheet" href="style.css">')) fail('index.html: no style.css link');
if (!/data-iu-start/.test(html)) fail('index.html: no data-iu-start button');

// ---------------------------------------------------------------- style.css + fonts
const fontsCss = readText('fonts/fonts.css').replace(/url\(([^)]+)\)/g, (m, f) => `url(fonts/${f.replace(/['"]/g, '')})`);
const css = fontsCss + '\n' + readText('style.css');
if (/@import|https?:\/\//.test(css)) fail('style.css loads something from outside');
const fonts = [...css.matchAll(/url\(fonts\/([^)]+)\)/g)].map(m => m[1]);

// ---------------------------------------------------------------- write
fs.rmSync(path.join(OUT, 'fonts'), { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'fonts'), { recursive: true });
const files = { 'index.html': html, 'game.js': js, 'style.css': css };
for (const [f, s] of Object.entries(files)) fs.writeFileSync(path.join(OUT, f), s);
for (const f of fonts) fs.copyFileSync(path.join(ROOT, 'fonts', f), path.join(OUT, 'fonts', f));
const all = [...Object.keys(files), ...fonts.map(f => 'fonts/' + f)];
for (const f of all) if (!/^[A-Za-z0-9._\/-]+$/.test(f)) fail('file name not allowed: ' + f);
const bytes = all.reduce((n, f) => n + fs.statSync(path.join(OUT, f)).size, 0);
const fontBytes = fonts.reduce((n, f) => n + fs.statSync(path.join(OUT, 'fonts', f)).size, 0);
const inlined = bytes - fontBytes + Math.ceil(fontBytes / 3) * 4;
if (all.length > LIMIT_FILES) fail(`${all.length} files (limit ${LIMIT_FILES})`);
if (bytes > LIMIT_BYTES || inlined > LIMIT_BYTES) fail(`too big: ${bytes} bytes, ${inlined} inlined (limit ${LIMIT_BYTES})`);

if (check) {
  const stale = all.filter(f => !fs.existsSync(path.join(ROOT, 'arena', f)) || !fs.readFileSync(path.join(ROOT, 'arena', f)).equals(fs.readFileSync(path.join(OUT, f))));
  const extra = listFiles(path.join(ROOT, 'arena')).filter(f => !all.includes(f));
  fs.rmSync(OUT, { recursive: true, force: true });
  if (stale.length || extra.length) fail('arena/ is out of date (run npm run build:arena): ' + [...stale, ...extra.map(f => 'extra ' + f)].join(', '));
  console.log('arena/ matches the sources');
} else {
  for (const f of listFiles(OUT)) if (!all.includes(f)) fs.rmSync(path.join(OUT, f));
  console.log(`arena/: ${all.length} files, ${(bytes / 1048576).toFixed(2)} MiB (${(inlined / 1048576).toFixed(2)} MiB inlined)`);
}
function listFiles(dir, pre = '') {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => d.isDirectory() ? listFiles(path.join(dir, d.name), pre + d.name + '/') : [pre + d.name]);
}
