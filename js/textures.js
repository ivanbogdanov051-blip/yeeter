// Surface textures, drawn in code: colour + bump (normal map) for every material kind, and the
// "triplanar" shader patch that lays them on map pieces by world position. Mapping by position keeps
// slab sides from stretching, lines neighbouring slabs up, and works on boxes, cylinders and spheres alike.
import * as THREE from 'three';

let RES = 256;
export function setTexRes(r) { RES = r; }

// ---------------------------------------------------------------- tileable noise
// everything repeats over the [0,1) tile, so textures wrap without seams
function hash(x, y, s) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s + 1, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const md = (a, p) => ((a % p) + p) % p;
function vnoise(x, y, px, py, s) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const x0 = md(xi, px), y0 = md(yi, py), x1 = (x0 + 1) % px, y1 = (y0 + 1) % py;
  const a = hash(x0, y0, s), b = hash(x1, y0, s), c = hash(x0, y1, s), d = hash(x1, y1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
// fractal noise: fx, fy = whole cells across the tile, oct = octaves
function fbm(u, v, fx, fy, oct, s) {
  let sum = 0, amp = 0.5, tot = 0;
  for (let o = 0; o < oct; o++) { sum += amp * vnoise(u * fx, v * fy, fx, fy, s + o * 31); tot += amp; amp *= 0.5; fx *= 2; fy *= 2; }
  return sum / tot;
}
// cellular noise: distances to the nearest two feature points (edge = f2 - f1 is ~0 on cell borders) and the cell's id
function worley(u, v, f, s) {
  const x = u * f, y = v * f, xi = Math.floor(x), yi = Math.floor(y);
  let f1 = 9, f2 = 9, id = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = xi + i, cy = yi + j, wx = md(cx, f), wy = md(cy, f);
    const d = Math.hypot(cx + hash(wx, wy, s) - x, cy + hash(wx, wy, s + 7) - y);
    if (d < f1) { f2 = f1; f1 = d; id = hash(wx, wy, s + 13); } else if (d < f2) f2 = d;
  }
  return { edge: f2 - f1, f1, id };
}
const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const gray = (o, l, h) => { o.r = o.g = o.b = l; o.h = h; };
// rock-like domain warp (stays periodic: the offsets are periodic too)
const warp = (u, v, s, a) => [u + (fbm(u, v, 3, 3, 3, s) - 0.5) * a, v + (fbm(u, v, 3, 3, 3, s + 1) - 0.5) * a];

// ---------------------------------------------------------------- the kinds
// f(u, v, px, py, out) fills out.r/g/b (multiplied with the material colour, so mostly grey) and out.h (height 0..1)
// ns = bump strength. Kinds in TP_KINDS are laid on by world position; the rest keep the mesh's own UVs.
const GEN = {
  // plain-coloured pieces: faint stains and grain, so nothing looks like smooth plastic
  surface: { ns: 0.5, f(u, v, x, y, o) {
    const n1 = fbm(u, v, 3, 3, 4, 1), n2 = fbm(u, v, 12, 12, 3, 2), g = hash(x, y, 3);
    gray(o, 0.9 + (n1 - 0.5) * 0.16 + (n2 - 0.5) * 0.07 + (g - 0.5) * 0.035, n2 * 0.55 + g * 0.45);
  } },
  // plain metal: brushed streaks
  brushed: { ns: 0.35, f(u, v, x, y, o) {
    const st = fbm(u, v, 2, 96, 3, 4), n1 = fbm(u, v, 3, 3, 3, 5), g = hash(x, y, 6);
    gray(o, 0.86 + (st - 0.5) * 0.14 + (n1 - 0.5) * 0.1 + (g - 0.5) * 0.02, st);
  } },
  // concrete / plaster: mottling and small pores
  noise: { ns: 1.1, f(u, v, x, y, o) {
    const n1 = fbm(u, v, 3, 3, 5, 11), n2 = fbm(u, v, 10, 10, 3, 12), g = hash(x, y, 13);
    const w = worley(u, v, 22, 14), pore = (1 - sstep(0.05, 0.14, w.f1)) * (w.id > 0.55 ? 1 : 0);
    gray(o, 0.8 + (n1 - 0.5) * 0.25 + (n2 - 0.5) * 0.1 + (g - 0.5) * 0.07 - pore * 0.25, 0.25 + n2 * 0.5 + g * 0.25 - pore * 0.5);
  } },
  // stone: blocks split by cracks, each with its own tone, rough grainy faces
  rock: { ns: 2.4, f(u, v, x, y, o) {
    const [wu, wv] = warp(u, v, 21, 0.12);
    const n = fbm(wu, wv, 4, 4, 6, 23), fine = fbm(wu, wv, 24, 24, 2, 25), g = hash(x, y, 29);
    // cracks only run along some of the cell borders, so it reads as broken stone, not tiles
    const w = worley(wu, wv, 4, 24), w2 = worley(wu, wv, 11, 27);
    const c1 = (1 - sstep(0.0, 0.035, w.edge)) * sstep(0.42, 0.58, fbm(u, v, 6, 6, 3, 26));
    const c2 = (1 - sstep(0.0, 0.022, w2.edge)) * sstep(0.55, 0.7, fbm(u, v, 8, 8, 3, 28)) * 0.7;
    let l = 0.46 + n * 0.56 + (w.id - 0.5) * 0.1 + (fine - 0.5) * 0.18 + (g - 0.5) * 0.05;
    l *= (1 - 0.5 * c1) * (1 - 0.35 * c2);
    gray(o, l, n * 0.6 + fine * 0.25 + g * 0.05 - c1 * 0.3 - c2 * 0.15);
  } },
  // wooden boards: 6 long boards across the tile, butt-joined at staggered places, each with its own tone and
  // grain, a rare knot, and dark gaps
  planks: { ns: 1.6, f(u, v, x, y, o) {
    const rv = v * 6, row = Math.floor(rv), fv = rv - row;
    const lu = md(u - hash(row, 0, 41), 1);
    const bid = hash(row, 1, 42), tone = 0.84 + 0.16 * bid;
    const gr = 0.5 + 0.5 * Math.sin((fv * 3 + fbm(u, v, 2, 12, 3, 43) * 5 + bid * 20) * Math.PI * 2);
    const fiber = fbm(u, v, 4, 192, 2, 44);
    let l = tone * (0.8 + 0.14 * gr * gr + (fiber - 0.5) * 0.12);
    if (bid > 0.8) {
      const d = Math.hypot((lu - 0.2 - 0.6 * hash(row, 2, 45)) * 6, fv - 0.3 - 0.4 * hash(row, 3, 46));
      if (d < 0.16) l *= 0.72 + 0.28 * sstep(0.03, 0.16, d) * (0.85 + 0.15 * Math.cos(d * 90));
    }
    const gap = sstep(0.0, 0.05, Math.min(fv, 1 - fv)) * sstep(0.0, 0.004, Math.min(lu, 1 - lu));
    gray(o, l * (0.32 + 0.68 * gap), gap * (0.85 + 0.1 * gr + 0.05 * fiber));
  } },
  // metal plate: brushed, with a seam round the edge, rivets and grime gathered in the corners
  metal: { ns: 1.3, f(u, v, x, y, o) {
    const st = fbm(u, v, 2, 80, 3, 51), n1 = fbm(u, v, 3, 3, 4, 52), g = hash(x, y, 53);
    const e = Math.min(u, 1 - u, v, 1 - v), seam = sstep(0.004, 0.012, e), ri = 0.03;
    const gx = (Math.floor(u * 8) + 0.5) / 8, gy = (Math.floor(v * 8) + 0.5) / 8;
    const dr = Math.min(Math.hypot(u - gx, Math.min(Math.abs(v - ri), Math.abs(v - 1 + ri))), Math.hypot(v - gy, Math.min(Math.abs(u - ri), Math.abs(u - 1 + ri))));
    const rv = 1 - sstep(0.006, 0.011, dr), grime = (1 - sstep(0.0, 0.1, e)) * n1;
    let l = (0.8 + (st - 0.5) * 0.12 + (n1 - 0.5) * 0.1 + (g - 0.5) * 0.02) * (1 - 0.3 * grime);
    l = l * (0.45 + 0.55 * seam) + rv * 0.08;
    gray(o, l, 0.5 + (st - 0.5) * 0.15 - (1 - seam) * 0.5 + rv * 0.4);
  } },
  // checker floor: two tones of tile, grout lines, scuffs
  checker: { ns: 1.0, f(u, v, x, y, o) {
    const cx = Math.floor(u * 4), cy = Math.floor(v * 4), fu = u * 4 - cx, fv = v * 4 - cy;
    const grout = sstep(0.008, 0.03, Math.min(fu, 1 - fu, fv, 1 - fv)), wear = fbm(u, v, 6, 6, 4, 61);
    const l = ((cx + cy) % 2 ? 0.84 : 0.97) * (0.93 + 0.07 * wear) + (hash(cx, cy, 62) - 0.5) * 0.04 + (hash(x, y, 63) - 0.5) * 0.025;
    gray(o, l * (0.62 + 0.38 * grout), grout * (0.9 + 0.1 * wear));
  } },
  // glazed wall/floor tiles
  tiles: { ns: 1.0, f(u, v, x, y, o) {
    const cx = Math.floor(u * 4), cy = Math.floor(v * 4), fu = u * 4 - cx, fv = v * 4 - cy;
    const e = Math.min(fu, 1 - fu, fv, 1 - fv), grout = sstep(0.02, 0.05, e), wear = fbm(u, v, 5, 5, 4, 64);
    const l = (0.95 + (hash(cx, cy, 65) - 0.5) * 0.05 + 0.03 * sstep(0.05, 0.2, e)) * (0.95 + 0.05 * wear);
    gray(o, l * (0.66 + 0.34 * grout), grout * (0.92 + 0.08 * sstep(0.05, 0.2, e)));
  } },
  // grass: clumps, blades, a few bare patches of earth
  grass: { ns: 1.4, f(u, v, x, y, o) {
    const clump = fbm(u, v, 5, 5, 4, 71), blades = fbm(u, v, 64, 20, 2, 72), g = hash(x, y, 74);
    const dirt = sstep(0.68, 0.8, fbm(u, v, 2, 2, 4, 73)) * 0.8;
    const l = 0.72 + clump * 0.25 + (blades - 0.5) * 0.32 + (g - 0.5) * 0.06;
    o.r = mix(l * (1 + 0.08 * clump), 0.82, dirt); o.g = mix(l, 0.56, dirt); o.b = mix(l * 0.9, 0.42, dirt);
    o.h = blades * 0.7 + clump * 0.3 - dirt * 0.2;
  } },
  // sand: wind ripples and grains
  sand: { ns: 1.0, f(u, v, x, y, o) {
    const n = fbm(u, v, 3, 3, 4, 81), rip = 0.5 + 0.5 * Math.sin((v * 9 + n * 2.5) * Math.PI * 2);
    const g = hash(x, y, 83), g2 = fbm(u, v, 48, 48, 2, 82);
    gray(o, 0.86 + (rip - 0.5) * 0.08 + (g - 0.5) * 0.1 + (g2 - 0.5) * 0.06 + (n - 0.5) * 0.1, rip * 0.6 + g * 0.25 + g2 * 0.15);
  } },
  // ice: frost, big and small cracks
  ice: { ns: 0.9, f(u, v, x, y, o) {
    const n = fbm(u, v, 3, 3, 5, 91), c1 = 1 - sstep(0.0, 0.025, worley(u, v, 4, 92).edge);
    const c2 = (1 - sstep(0.0, 0.018, worley(u, v, 11, 93).edge)) * (n > 0.5 ? 1 : 0.3);
    const frost = sstep(0.45, 0.8, fbm(u, v, 8, 8, 4, 94));
    const l = 0.9 + (n - 0.5) * 0.1 + frost * 0.08 - c1 * 0.22 - c2 * 0.12;
    o.r = l * 0.94; o.g = l * 0.98; o.b = l; o.h = 0.6 + frost * 0.2 - c1 * 0.5 - c2 * 0.25 + (n - 0.5) * 0.1;
  } },
  // lava: cooling crust plates floating on glowing rivers
  lava: { ns: 2, f(u, v, x, y, o) {
    const [wu, wv] = warp(u, v, 111, 0.15);
    const w = worley(wu, wv, 5, 112), n = fbm(wu, wv, 4, 4, 5, 113);
    const crust = sstep(0.03, 0.13, w.edge) * sstep(0.38, 0.6, n + (w.id - 0.5) * 0.3);
    o.r = mix(1, 0.28 + 0.15 * n, crust); o.g = mix(0.55 + 0.35 * n, 0.07 + 0.04 * n, crust); o.b = mix(0.12 + 0.2 * n, 0.03, crust);
    o.h = crust * 0.8 + n * 0.2;
  } },
  // hazard stripes with chipped paint and dirt
  stripes: { ns: 1.2, f(u, v, x, y, o) {
    const on = md((x + y) / RES * 4, 1) < 0.5, chips = sstep(0.66, 0.7, fbm(u, v, 8, 8, 5, 121)), dirt = fbm(u, v, 4, 4, 4, 122);
    const k = 0.85 + 0.15 * dirt;
    o.r = mix(on ? 1 : 0.13, 0.42, chips) * k; o.g = mix(on ? 0.8 : 0.13, 0.42, chips) * k; o.b = mix(on ? 0 : 0.13, 0.43, chips) * k;
    o.h = 1 - chips * 0.4;
  } },
  // water ripples (only the bump is used)
  // (a sum of waves running in many directions: smooth like real ripples; whole-number wave counts keep it tiling)
  ripple: { ns: 1.2, f(u, v, x, y, o) {
    let h = 0;
    for (const [kx, ky, a, ph] of RIPPLES) h += a * Math.sin((kx * u + ky * v + ph) * Math.PI * 2);
    gray(o, 1, 0.5 + h * 0.5);
  } },
};
const RIPPLES = []; for (let i = 0; i < 14; i++) {
  const ang = hash(i, 0, 131) * Math.PI * 2, k = 3 + 11 * hash(i, 1, 132);
  RIPPLES.push([Math.round(Math.cos(ang) * k), Math.round(Math.sin(ang) * k), 0.9 / k, hash(i, 2, 133)]);
}
export const TP_KINDS = new Set(['surface', 'brushed', 'noise', 'rock', 'planks', 'metal', 'checker', 'tiles', 'grass', 'sand', 'ice']);

// night-time office windows (kept as a simple drawing: mostly dark, some lit; used as an emissive map)
function windowsCanvas() {
  const S = 128, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#141414'; g.fillRect(0, 0, S, S);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 4; x++) {
    const r = Math.random();
    g.fillStyle = r < 0.45 ? '#ffd98a' : r < 0.55 ? '#9fd8ff' : '#262626';
    g.fillRect(x * 32 + 6, y * 16 + 4, 20, 9);
  }
  return c;
}

const cache = {};
// { map: colour texture, nrm: normal map (or null), mean: average brightness }
export function texSet(kind) {
  const key = kind + RES;
  if (cache[key]) return cache[key];
  const finish = (t, srgb) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = 8; t.needsUpdate = true; return t; };
  const gen = GEN[kind] || GEN.noise;
  if (kind === 'windows') return (cache[key] = { map: finish(new THREE.CanvasTexture(windowsCanvas()), true), nrm: null, mean: 0.4 });
  const N = RES, ca = document.createElement('canvas'), cn = document.createElement('canvas');
  ca.width = ca.height = cn.width = cn.height = N;
  const ga = ca.getContext('2d'), gn = cn.getContext('2d');
  const ia = ga.createImageData(N, N), inn = gn.createImageData(N, N), H = new Float32Array(N * N);
  const o = { r: 0, g: 0, b: 0, h: 0 }, c255 = (x) => Math.max(0, Math.min(255, Math.round(x * 255)));
  let sum = 0;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    gen.f((x + 0.5) / N, 1 - (y + 0.5) / N, x, y, o);
    const i = (y * N + x) * 4;
    ia.data[i] = c255(o.r); ia.data[i + 1] = c255(o.g); ia.data[i + 2] = c255(o.b); ia.data[i + 3] = 255;
    H[y * N + x] = o.h; sum += (o.r + o.g + o.b) / 3;
  }
  // bump: slope of the height field (wrapping), +Y up in texture space
  const k = gen.ns * 3 * Math.min(1, N / 256);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const hl = H[y * N + (x + N - 1) % N], hr = H[y * N + (x + 1) % N], hu = H[((y + N - 1) % N) * N + x], hd = H[((y + 1) % N) * N + x];
    const nx = -(hr - hl) * k, ny = (hd - hu) * k, il = 1 / Math.hypot(nx, ny, 1), i = (y * N + x) * 4;
    inn.data[i] = c255(nx * il * 0.5 + 0.5); inn.data[i + 1] = c255(ny * il * 0.5 + 0.5); inn.data[i + 2] = c255(il * 0.5 + 0.5); inn.data[i + 3] = 255;
  }
  ga.putImageData(ia, 0, 0); gn.putImageData(inn, 0, 0);
  return (cache[key] = { map: finish(new THREE.CanvasTexture(ca), true), nrm: finish(new THREE.CanvasTexture(cn), false), mean: sum / (N * N) });
}
// draw every texture ahead of time, one per pause, so starting a map later doesn't stall
export function warmTextures() {
  const left = [...TP_KINDS, 'ripple', 'lava', 'stripes'];
  const next = () => { const k = left.shift(); if (!k) return; texSet(k); setTimeout(next, 120); };
  setTimeout(next, 1500);
}
// the colour texture alone (for things mapped by their own UVs, like crates)
export function makeTex(kind) { return texSet(kind).map; }

// ---------------------------------------------------------------- triplanar shader patch
// tpOff (per-vertex attribute, set by the Builder) = where the piece was placed, so the pattern is fixed to the
// piece even once it moves or falls, and continues across neighbouring pieces
const TP_VERT = `attribute vec3 tpOff;
varying vec3 vTP; varying vec3 vTN; varying vec3 vNX; varying vec3 vNY; varying vec3 vNZ;
`;
const TP_VERT_MAIN = `#include <begin_vertex>
  vTP = position + tpOff; vTN = normal;
  vNX = normalize(normalMatrix * vec3(1.0, 0.0, 0.0)); vNY = normalize(normalMatrix * vec3(0.0, 1.0, 0.0)); vNZ = normalize(normalMatrix * vec3(0.0, 0.0, 1.0));`;
const TP_FRAG = `uniform sampler2D tpMap; uniform sampler2D tpNrm; uniform float tpScale; uniform float tpNS; uniform float tpMean;
varying vec3 vTP; varying vec3 vTN; varying vec3 vNX; varying vec3 vNY; varying vec3 vNZ;
`;
const TP_MAP = `vec3 tpN = normalize(vTN);
#ifdef FLAT_SHADED
  vec3 tpF = normalize(cross(dFdx(vTP), dFdy(vTP)));
  tpN = dot(tpF, tpN) < 0.0 ? -tpF : tpF;
#endif
  vec3 tpW = pow(abs(tpN), vec3(4.0)); tpW /= (tpW.x + tpW.y + tpW.z);
  vec2 tpUX = vTP.zy * tpScale, tpUY = vTP.xz * tpScale, tpUZ = vTP.xy * tpScale;
  vec4 tpC = texture2D(tpMap, tpUX) * tpW.x + texture2D(tpMap, tpUY) * tpW.y + texture2D(tpMap, tpUZ) * tpW.z;
  // a second, much bigger sample breaks up the repeat (and streaks walls a little, like weathering)
  tpC.rgb *= mix(1.0, texture2D(tpMap, vTP.xz * tpScale * 0.19 + vec2(0.37, 0.11)).g / tpMean, 0.45);
  float tpL = clamp(dot(tpC.rgb, vec3(0.333)), 0.0, 1.0);
  diffuseColor.rgb *= tpC.rgb;`;
const TP_ROUGH = `#include <roughnessmap_fragment>
  roughnessFactor = clamp(roughnessFactor * mix(1.15, 0.9, tpL), 0.03, 1.0);`;
const TP_NORMAL = `vec3 tpA = texture2D(tpNrm, tpUX).xyz * 2.0 - 1.0, tpB = texture2D(tpNrm, tpUY).xyz * 2.0 - 1.0, tpZ = texture2D(tpNrm, tpUZ).xyz * 2.0 - 1.0;
  tpA.xy *= tpNS; tpB.xy *= tpNS; tpZ.xy *= tpNS;
  tpA = vec3(tpA.xy + tpN.zy, abs(tpA.z) * tpN.x);
  tpB = vec3(tpB.xy + tpN.xz, abs(tpB.z) * tpN.y);
  tpZ = vec3(tpZ.xy + tpN.xy, abs(tpZ.z) * tpN.z);
  vec3 tpO = normalize(tpA.zyx * tpW.x + tpB.xzy * tpW.y + tpZ.xyz * tpW.z);
  normal = normalize(vNX * tpO.x + vNY * tpO.y + vNZ * tpO.z);
#ifdef DOUBLE_SIDED
  normal *= faceDirection;
#endif`;
// turn a Standard (or Lambert) material into a triplanar one. bumps: also use the normal map
export function addTP(m, kind, scale, bump, bumps) {
  const ts = texSet(kind);
  const U = { tpMap: { value: ts.map }, tpNrm: { value: ts.nrm }, tpScale: { value: scale }, tpNS: { value: bump }, tpMean: { value: Math.max(0.2, ts.mean) } };
  m._tp = U;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = TP_VERT + sh.vertexShader.replace('#include <begin_vertex>', TP_VERT_MAIN);
    let f = TP_FRAG + sh.fragmentShader.replace('#include <map_fragment>', TP_MAP).replace('#include <roughnessmap_fragment>', TP_ROUGH);
    if (bumps) f = f.replace('#include <normal_fragment_maps>', TP_NORMAL);
    sh.fragmentShader = f;
  };
  m.customProgramCacheKey = () => 'tp' + (bumps ? 1 : 0);
  // clones (e.g. a slab that starts glowing as it crumbles) keep the look
  const base = m.clone;
  m.clone = function () { const c = base.call(this); addTP(c, kind, scale, bump, bumps); return c; };
  return m;
}
// the attribute addTP's shader reads: the piece's placement, the same for every vertex
export function tpOffset(geo, x, y, z) {
  const n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = x; a[i * 3 + 1] = y; a[i * 3 + 2] = z; }
  geo.setAttribute('tpOff', new THREE.BufferAttribute(a, 3));
}
