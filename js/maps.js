// Map definitions. build() runs on host (physics) and on clients (visuals) from the same description.
// Host calls inst.update(dt,t,sim) and inst.state(); clients call inst.apply(state) and inst.frame(dt,t,view).
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { driveKinematic, makeTex, texSet } from './builder.js';
import { OBJ } from './config.js';

const PI = Math.PI;
function ring(n, r, y, a0 = 0) {
  const o = [];
  for (let i = 0; i < n; i++) { const a = a0 + i / n * PI * 2; o.push([Math.sin(a) * r, y, Math.cos(a) * r]); }
  return o;
}
function ballistic(from, to, T, g) {
  return [(to[0] - from[0]) / T, (to[1] - from[1]) / T - 0.5 * g * T, (to[2] - from[2]) / T];
}
// waving water surface (visual only). The swell moves the vertices (with matching normals, so it shades smoothly);
// two layers of small ripples drift across it, and it mirrors the sky at low angles
function water(B, y, color, amp, size = 420, opacity = 0.92) {
  if (!B.vis) return () => { };
  const geo = new THREE.PlaneGeometry(size, size, B.low ? 48 : 96, B.low ? 48 : 96); geo.rotateX(-PI / 2);
  const mat = B.low ? new THREE.MeshLambertMaterial({ color, transparent: true, opacity, flatShading: true })
    : new THREE.MeshStandardMaterial({ color, roughness: 0.07, metalness: 0.05, transparent: true, opacity, envMapIntensity: 1.4 });
  const uni = { uTime: { value: 0 }, uRip: { value: B.low ? null : texSet('ripple').nrm } }, A = amp.toFixed(3);
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uni.uTime; sh.uniforms.uRip = uni.uRip;
    sh.vertexShader = 'uniform float uTime;\nvarying vec2 vWP; varying vec3 vWX; varying vec3 vWZ;\n' + sh.vertexShader
      .replace('#include <beginnormal_vertex>', `float wa1 = position.x*0.18+uTime*1.3, wa2 = position.z*0.23+uTime*1.1, wa3 = (position.x+position.z)*0.31+uTime*2.1;
       vec3 objectNormal = normalize(vec3(-${A}*(0.18*cos(wa1)+0.155*cos(wa3)), 1.0, -${A}*(0.23*cos(wa2)+0.155*cos(wa3))));`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
       transformed.y += (sin(wa1)+sin(wa2)+sin(wa3)*0.5)*${A};
       vWP = position.xz; vWX = normalize(normalMatrix * vec3(1.0, 0.0, 0.0)); vWZ = normalize(normalMatrix * vec3(0.0, 0.0, 1.0));`);
    if (!B.low) sh.fragmentShader = 'uniform sampler2D uRip; uniform float uTime;\nvarying vec2 vWP; varying vec3 vWX; varying vec3 vWZ;\n' + sh.fragmentShader
      .replace('#include <normal_fragment_maps>', `vec3 wr1 = texture2D(uRip, vWP*0.045 + vec2(uTime*0.012, uTime*0.008)).xyz*2.0-1.0;
       vec3 wr2 = texture2D(uRip, vWP*0.11 + vec2(-uTime*0.02, uTime*0.015)).xyz*2.0-1.0;
       normal = normalize(normal + (vWX*(wr1.x+wr2.x) + vWZ*(wr1.y+wr2.y)) * 0.32);`);
  };
  mat.customProgramCacheKey = () => 'water' + A + (B.low ? 0 : 1);
  const m = new THREE.Mesh(geo, mat); m.position.y = y; m.receiveShadow = false;
  B.root.add(m); B.geos.push(geo); B.mats['water' + Math.random()] = mat;
  return (t) => { uni.uTime.value = t; };
}
// glowing launch pad (visual); the sim handles inst.pads generically
function pad(B, x, y, z, o = {}) {
  if (!B.vis) return;
  B.cyl(1.2 / B.s, 1.2 / B.s, 0.16, x, y + 0.08, z, { color: '#00e5ff', emissive: '#00e5ff', ei: 1.4, noPhys: true, comp: o.comp });
  B.cyl(1.45 / B.s, 1.55 / B.s, 0.12, x, y + 0.03, z, { color: '#2d3436', noPhys: true, comp: o.comp });
  // aimed pads show an arrow pointing where they throw you
  if (o.to) {
    const ry = Math.atan2((o.to[0] - x) * B.s, (o.to[1] - z) * B.s), ax = Math.sin(ry), az = Math.cos(ry);
    for (const k of [0, 1]) for (const sd of [-1, 1]) {
      const d = (-0.25 + k * 0.6) / B.s;
      B.box(0.18 / B.s, 0.05, 0.62 / B.s, x + ax * d - az * sd * 0.22 / B.s, y + 0.19, z + az * d + ax * sd * 0.22 / B.s, { color: '#063a56', rough: 0.6, noPhys: true, ry: ry + sd * 0.7, comp: o.comp });
    }
  }
}
// ---- floors that fall apart: every slab is a breakable piece flagged `floor`. The sim crumbles them
// over the round (outermost first), explosions punch holes in them, and anything standing on one drops with it.
const FLOOR_HP = 80;
function slab(B, w, h, d, x, top, z, o) {
  B.box(w, h, d, x, top - h / 2, z, { ...o, brk: o.hp || FLOOR_HP });
  const e = B.brk[B.brk.length - 1]; e.floor = true; e.core = !!o.core;
  return e;
}
// square grid of slabs covering [-R, R]², skipping the solid core |x|,|z| < core (and any cell skip() rejects);
// cells where keep(x, z) is true are core tiles that never crumble. o may be a function (x, z, odd) => material
function slabGrid(B, R, cell, core, top, h, o, alt = o, skip = null, keep = null) {
  const n = Math.round(2 * R / cell);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const x = -R + cell * (i + 0.5), z = -R + cell * (j + 0.5), k = (i + j) % 2;
    if (Math.abs(x) < core && Math.abs(z) < core) continue;
    if (skip && skip(x, z)) continue;
    slab(B, cell - 0.06, h, cell - 0.06, x, top + k * 0.02, z, { ...(typeof o === 'function' ? o(x, z, k) : k ? alt : o), core: !!(keep && keep(x, z)) });
  }
}
// where a bot should run to get away from (dx, dz): straight away first, then turning until there's floor there
function safeFlee(sim, x, y, z, dx, dz, dist = 6) {
  const d = Math.hypot(dx, dz) || 1;
  for (const an of [0, 0.7, -0.7, 1.4, -1.4, 2.1, -2.1]) {
    const c = Math.cos(an), s = Math.sin(an), ux = (dx * c - dz * s) / d, uz = (dz * c + dx * s) / d;
    const gy = sim?.groundAt ? sim.groundAt(x + ux * dist, y + 2, z + uz * dist, 6) : 0;
    if (gy != null && gy > y - 3) return [x + ux * dist, z + uz * dist];
  }
  return null;
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// a starry night sky (visual)
function starField(B, n = 1500) {
  const sg = new THREE.BufferGeometry(), pts = [];
  for (let i = 0; i < n; i++) { const v = new THREE.Vector3().randomDirection().multiplyScalar(450); if (v.y < -40) v.y = -v.y; pts.push(v.x, v.y, v.z); }
  sg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const m = new THREE.PointsMaterial({ color: 0xffffff, size: 1.5, sizeAttenuation: false, fog: false });
  const p = new THREE.Points(sg, m); B.root.add(p); B.geos.push(sg); B.mats['stars' + Math.random()] = m;
  return p;
}
// a w×d rectangle of nx×nz slabs centred on (x0, z0); cells where core(x, z) is true never crumble and cannot be blown up
function slabRect(B, x0, z0, w, d, nx, nz, top, h, o, alt = o, core = null) {
  const cw = w / nx, cd = d / nz;
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const x = x0 - w / 2 + cw * (i + 0.5), z = z0 - d / 2 + cd * (j + 0.5), k = (i + j) % 2;
    slab(B, cw - 0.06, h, cd - 0.06, x, top + k * 0.02, z, { ...(k ? alt : o), core: !!(core && core(x, z)) });
  }
}
// rings of slabs around a round core, from radius r0 out to r1
function slabRing(B, r0, r1, rings, top, h, o, alt = o) {
  const dr = (r1 - r0) / rings;
  for (let k = 0; k < rings; k++) {
    const rm = r0 + dr * (k + 0.5);
    let n = Math.round(2 * PI * rm / (dr * 1.1)); n += n % 2;
    const w = 2 * (rm + dr / 2) * Math.tan(PI / n); // sized to the outer edge so neighbours meet with no gaps
    for (let j = 0; j < n; j++) {
      const a = (j + (k % 2) * 0.5) / n * PI * 2;
      slab(B, w, h, dr, Math.sin(a) * rm, top + ((j + k) % 2) * 0.025, Math.cos(a) * rm, { ...(j % 2 ? alt : o), ry: a });
    }
  }
}
// ---- walls and structures that fit each map: cover to hide behind and climb on, until someone smashes through.
// Every panel is its own breakable piece (marked `wall`), so a blast or a thrown body punches a gap; panels standing
// on crumbling floor tiles fall with them (the sim links pieces that rest on each other).
// one breakable made of parts; x/z map-local (scaled here), hw/hd half-sizes in map-local units, y/hh in metres
function piece(B, hp, parts, x, y, z, hw, hh, hd, color, comp) {
  const S = B.s, e = B.brkAdd(hp, parts, { x: x * S, y, z: z * S, r: Math.hypot(hw * S, hh, hd * S), vol: 8 * hw * hh * hd * S * S, he: [hw * S, hh, hd * S], color, comp });
  e.wall = true; return e;
}
// a straight wall from (x0, z0) to (x1, z1) standing on y0, cut into panels about `seg` long.
// h: height, or (i, n) => height of panel i (ruins); o.t: thickness in metres (it doesn't grow with the map);
// o.skip: panels to leave out (doorways); o.deco(x, z, top, ry, len) => look-only parts that go with the panel
let wallRun = 0;
function wall(B, x0, z0, x1, z1, y0, h, o) {
  const run = ++wallRun, S = B.s, dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz), n = Math.max(1, Math.round(len / (o.seg || 2)));
  const ry = Math.abs(dz) < 1e-6 ? 0 : Math.atan2(-dz, dx), c = Math.abs(Math.cos(ry)), s = Math.abs(Math.sin(ry)), t = (o.t || 0.45) / S, pl = len / n - 0.06;
  for (let i = 0; i < n; i++) {
    if (o.skip?.includes(i)) continue;
    const u = (i + 0.5) / n, x = x0 + dx * u, z = z0 + dz * u, hh = typeof h === 'function' ? h(i, n) : h;
    const parts = [B.box(pl, hh, t, x, y0 + hh / 2, z, { ...o.mat, ry, comp: o.comp })];
    if (o.deco) parts.push(...o.deco(x, z, y0 + hh, ry, pl, i));
    piece(B, o.hp || 30, parts, x, y0 + hh / 2, z, (c * pl + s * t) / 2, hh / 2, (s * pl + c * t) / 2, o.mat.color, o.comp).run = run;
  }
}
// two posts and a beam across the top: walk under it, or knock both posts out and it comes down
function arch(B, x, z, along, span, h, o) {
  const S = B.s, pw = (o.post || 0.7) / S, bh = o.beam || 0.6, hs = span / 2 + pw / 2, ax = along === 'x';
  for (const sd of [-1, 1]) {
    const px = ax ? x + sd * hs : x, pz = ax ? z : z + sd * hs;
    piece(B, o.hp || 50, [B.box(pw, h, pw, px, h / 2, pz, o.mat)], px, h / 2, pz, pw / 2, h / 2, pw / 2, o.mat.color);
  }
  const L = span + pw * 2 + 0.3 / S, parts = [B.box(ax ? L : pw * 1.2, bh, ax ? pw * 1.2 : L, x, h + bh / 2, z, o.beamMat || o.mat)];
  if (o.deco) parts.push(...o.deco(x, z, h + bh));
  piece(B, o.hp || 50, parts, x, h + bh / 2, z, ax ? L / 2 : pw * 0.6, bh / 2, ax ? pw * 0.6 : L / 2, (o.beamMat || o.mat).color);
}
// a barrel / drum (cylinder standing up); returns the piece
function drum(B, x, y0, z, r, h, o) {
  return piece(B, o.hp || 18, [B.cyl(r / B.s, r / B.s, h, x, y0 + h / 2, z, { ...o.mat, comp: o.comp }), ...(o.deco ? o.deco(x, y0 + h, z) : [])], x, y0 + h / 2, z, r / B.s, h / 2, r / B.s, o.mat.color, o.comp);
}
// every battle map is built this much wider than its base scale (heights stay, so jumps still work)
export const MAP_GROW = 1.3;
// build a map with its horizontal scale applied to everything the sim reads
export function buildMap(id, B, ctx) {
  const def = MAPS[id];
  B.s = (def.scale || 1) * (def.lobby ? 1 : MAP_GROW);
  const inst = def.build(B, ctx), s = B.s;
  const sc = (p) => [p[0] * s, p[1], p[2] * s, ...p.slice(3)];
  inst.spawns = inst.spawns.map(sc);
  inst.hills = inst.hills.map(h => [h[0] * s, h[1], h[2] * s, h[3] * Math.min(1.3, s)]);
  inst.cps = inst.cps.map(c => [c[0] * s, c[1], c[2] * s, c[3] * Math.min(1.3, s)]);
  inst.objects = inst.objects.map(o => [o[0], o[1] * s, o[2], o[3] * s]);
  // a pad may carry an aim point [.., tx, tz(, ty)]: scale that too
  inst.pads = (inst.pads || []).map(p => { const q = sc(p); if (p.length > 6) { q[5] = p[5] * s; q[6] = p[6] * s; } return q; });
  inst.center = [inst.center[0] * s, inst.center[1] * s];
  inst.bound *= s;
  return inst;
}
function quatFromEuler(rx, ry, rz) { return new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')); }

// A moving rig (plane/ship): kinematic compound body + visual group, rotating around a pivot
function rig(B, pivot) {
  const c = B.compound();
  const q = new THREE.Quaternion(), pos = new THREE.Vector3(), P = new THREE.Vector3(...pivot), tmp = new THREE.Vector3(), qi = new THREE.Quaternion();
  c.set = (rx, ry, rz, heave, dt) => {
    q.copy(quatFromEuler(rx, ry, rz));
    pos.copy(P).sub(tmp.copy(P).applyQuaternion(q)); pos.y += heave;
    if (c.body) {
      if (dt) driveKinematic(c.body, pos.x, pos.y, pos.z, q.x, q.y, q.z, q.w, dt);
      else { c.body.position.set(pos.x, pos.y, pos.z); c.body.quaternion.set(q.x, q.y, q.z, q.w); }
    }
    if (c.group) { c.group.position.copy(pos); c.group.quaternion.copy(q); }
  };
  c.xform = (p) => { const v = new THREE.Vector3(p[0], p[1], p[2]).applyQuaternion(q).add(pos); return [v.x, v.y, v.z]; };
  c.toLocal = (x, y, z) => { qi.copy(q).invert(); return new THREE.Vector3(x, y, z).sub(pos).applyQuaternion(qi); };
  c.dir = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(q);
  c.set(0, 0, 0, 0, 0);
  return c;
}

export const MAPS = {
  // ---------------------------------------------------------------- LOBBY
  playground: {
    name: 'Playground', icon: '🎪', lobby: true, scale: 1.3,
    theme: { skyTop: '#4fa3ff', skyBot: '#cfeeff', fog: '#cfeeff', fogNear: 60, fogFar: 180, sun: '#fff4dd', sunI: 2.4, hemiSky: '#bfe3ff', hemiGround: '#5a8f4e', hemiI: 0.9, sunDir: [0.5, 1, 0.35], ambient: 'leaves' },
    build(B) {
      B.box(54, 2, 54, 0, -1, 0, { color: '#86d96f', tex: 'checker', texScale: 4 });
      for (const [x, z, w, d] of [[0, 27.3, 55, 0.6], [0, -27.3, 55, 0.6], [27.3, 0, 0.6, 55], [-27.3, 0, 0.6, 55]])
        B.box(w, 0.4, d, x, -0.1, z, { color: '#ffffff', noPhys: true });
      B.box(8, 3, 8, -10, 1.5, -10, { color: '#ffb84d', tex: 'checker', texScale: 2 });
      B.box(3, 0.3, 5.6, -10, 1.35, -3.6, { color: '#ff7f50', rx: 0.588 });
      B.box(4, 0.3, 4.4, 9, 0.55, 6, { color: '#ff5e7e', rx: -0.32 });
      for (const [x, z, c] of [[-14, 12, '#ff4757'], [14, 14, '#ffd32a'], [-3, 14, '#2ed573'], [14, -2, '#a55eea']])
        B.cyl(0.6, 0.8, 4, x, 2, z, { color: c, brk: 40 });
      B.sphere(1.2, -14, 1.2, 4, { color: '#ff9ff3' });
      // climbing wall: jump, hold grab on the edge, then jump again to climb
      B.box(6, 2.7, 1.2, 4, 1.35, -14, { color: '#70a1ff', tex: 'checker', texScale: 2 });
      B.box(3, 4.6, 3, 12, 2.3, -13, { color: '#ffd32a', tex: 'checker', texScale: 2 });
      pad(B, 8, 0, -8);
      // a second, bigger brick wall and some crate towers out in the new space
      for (let row = 0; row < 4; row++) for (let i = 0; i < 6; i++)
        B.box(1.5, 0.8, 0.6, -21 + i * 1.5, 0.4 + row * 0.8, -20, { color: (i + row) % 2 ? '#c0563b' : '#a94a33', tex: 'noise', texScale: 0, brk: 20 });
      for (const [x, z] of [[20, -18], [21.5, -18], [-20, 18]]) for (const y of [0.7, 2.1, 3.5])
        B.box(1.4, 1.4, 1.4, x, y, z, { color: '#c8873f', tex: 'planks', texScale: 0, brk: 16 });
      // brick wall: smash it
      for (let row = 0; row < 3; row++) for (let i = 0; i < 4; i++)
        B.box(1.5, 0.8, 0.6, 2.75 + i * 1.5, 0.4 + row * 0.8, 11, { color: (i + row) % 2 ? '#c0563b' : '#a94a33', tex: 'noise', texScale: 0, brk: 20 });
      return {
        spawns: ring(8, 5, 0.1), hills: [[0, 0, 0, 3.5]], cps: [[0, 0, 0, 3]],
        objects: [['crate', 4, 1, 2], ['crate', 4.2, 2, 2], ['crate', -4, 1, 3], ['tnt', 6, 1, -3], ['tnt', -6, 1, -4], ['beach', 0, 1, -6],
          ['bowling', -3, 1, 7], ['banana', 2, 1, 8], ['fish', -7, 1, 7], ['anvil', 10, 1, 10], ['duck', 3, 1, -3], ['duck', -10, 4, -10],
          ['tnt', -18, 1, -16], ['tnt', 18, 1, 20], ['crate', 22, 1, 4], ['beach', -22, 1, 0]],
        center: [0, 0], bound: 70, killY: () => -12, cause: 'fall',
        pads: [[8, 0, -8, 17]],
        state: () => [], apply() { }, frame() { },
      };
    },
  },

  // ---------------------------------------------------------------- VOLCANO
  volcano: {
    name: 'Volcano Isle', icon: '🌋', scale: 1.5, desc: 'A wide rock shelf crumbling into rising lava. Lava bombs! Get to high ground!',
    theme: { skyTop: '#1d0c0c', skyBot: '#a8381a', fog: '#5a1d0f', fogNear: 30, fogFar: 140, sun: '#ffb27a', sunI: 1.6, hemiSky: '#ff7a3d', hemiGround: '#2a0a00', hemiI: 0.8, sunDir: [-0.4, 1, 0.2], ambient: 'embers' },
    build(B, ctx) {
      const ffa = ctx.mode === 'ffa';
      const rock = { color: '#6b5a50', tex: 'rock', flat: true, texScale: 4 };
      const rock2 = { color: '#463a34', tex: 'rock', flat: true };
      B.cyl(9, 10.5, 8, 0, -4, 0, { ...rock, seg: 12 });
      B.cyl(2.4, 2.9, 3, 0, 1, 0, { ...rock2, seg: 10 });
      const pillars = [], stones = [];
      for (let k = 0; k < 3; k++) {
        const a = k * PI * 2 / 3 + PI / 6, x = Math.sin(a) * 13.2, z = Math.cos(a) * 13.2;
        B.cyl(3, 3.8, 10, x, -3.5, z, { ...rock, seg: 10 }); pillars.push([x, 1.5, z]);
        const a2 = a + PI / 3, x2 = Math.sin(a2) * 12.4, z2 = Math.cos(a2) * 12.4;
        B.cyl(1.7, 1.2, 1.6, x2, -0.2, z2, { ...rock2, seg: 8 }); stones.push([x2, 0.6, z2]);
      }
      B.box(1.6, 1.2, 1.4, 4.5, 0.6, 3, { ...rock2, ry: 0.5, brk: 30 });
      B.box(1.3, 1.0, 1.9, -5, 0.5, -2.5, { ...rock2, ry: 1.1, brk: 30 });
      B.box(1.4, 1.5, 1.4, -2.5, 0.75, 5.8, { ...rock2, ry: 0.3, brk: 30 });
      // basalt columns to climb
      for (const [x, z, h] of [[6.5, -6.5, 2.6], [-7.5, -1, 3.2], [1, 8, 2.4]]) B.box(1.3, h, 1.3, x, h / 2, z, { ...rock2, ry: x, brk: 45 });
      // the outer shelf: three rings of rock slabs that break off into the lava as the round goes on
      slabRing(B, 9, 25, 3, 0, 2.6, { color: '#6b5a50', tex: 'rock', flat: true, texScale: 3 }, { color: '#5e4f46', tex: 'rock', flat: true, texScale: 3 });
      for (const [x, z, w, h] of [[17, 5, 1.6, 1.3], [-6, 19, 1.4, 1.6], [-18, -9, 1.8, 1.2], [8, -19, 1.5, 1.5], [21, -8, 1.3, 2.4], [-14, 14, 1.3, 2.8]])
        B.box(w, h, w * 0.9, x, h / 2, z, { ...rock2, ry: z, brk: 30 });
      pad(B, -6, 0, 4); pad(B, 6, 0, -2.5);
      // ruined basalt walls out on the shelf, between the pillars (they go down with the slabs under them)
      for (const a of [0.2, 0.2 + PI * 2 / 3, 0.2 + PI * 4 / 3]) {
        const r = 22.5, d = 0.17;
        wall(B, Math.sin(a - d) * r, Math.cos(a - d) * r, Math.sin(a + d) * r, Math.cos(a + d) * r, 0, (i) => [1.6, 2.3, 1.2][i % 3],
          { mat: { ...rock2, color: '#3b302b' }, hp: 40, t: 0.8, seg: 2.6, deco: (x, z, top, ry, len) => [B.box(len * 0.9, 0.14, 0.95 / B.s, x, top + 0.02, z, { color: '#ff7a2a', emissive: '#ff5a00', ei: 0.9, noPhys: true, ry })] });
      }
      const S = B.s;
      // scenery
      let lava = null, glow = null;
      if (B.vis) {
        lava = B.box(420, 0.4, 420, 0, -4, 0, { color: '#ffffff', tex: 'lava', noPhys: true, rep: [42, 42], cast: false, recv: false, basic: true }).mesh;
        B.cyl(95, 75, 50, 0, 2, 0, { color: '#2a1f1b', tex: 'rock', open: true, side: true, noPhys: true, rep: [14, 3], cast: false });
        B.cyl(5, 28, 36, 0, 8, -60, { color: '#3b2c26', tex: 'rock', noPhys: true, flat: true, seg: 12, cast: false });
        glow = B.cyl(4.8, 4.8, 0.6, 0, 26.1, -60, { color: '#ffb300', basic: true, noPhys: true }).mesh;
        for (let i = 0; i < 14; i++) {
          const a = i / 14 * PI * 2, r = 52 + (i % 3) * 6;
          B.cyl(0.5 + (i % 4), 2 + (i % 5), 6 + (i % 4) * 5, Math.sin(a) * r, -2, Math.cos(a) * r, { ...rock2, noPhys: true, seg: 6 });
        }
      }
      let lavaY = -3.5, nextErupt = 10, announced = false;
      const tex = lava?.material.map;
      return {
        spawns: ring(8, 5.5, 0.1, 0.4), hills: [[0, 2.5, 0, 2.6], ...pillars.map(p => [...p, 3])],
        cps: [pillars[0], stones[0], pillars[1], stones[1], pillars[2], stones[2]].map(p => [...p, 2.6]),
        objects: [['tnt', 3, 0.8, -4], ['tnt', -6, 0.8, 1], ['crate', 2, 0.8, 6], ['crate', -3, 0.8, -6], ['bowling', 6, 0.8, -1],
          ['beach', -1, 0.8, -4], ['banana', 4, 0.3, 4.5], ['fish', -6, 0.8, 4], ['duck', 0, 3.2, 0],
          ['tnt', 15, 0.8, -12], ['tnt', -16, 0.8, 8], ['crate', 4, 0.8, 18], ['crate', -19, 0.8, -4], ['bowling', 12, 0.8, 14], ['anvil', -8, 0.8, -18]],
        center: [0, 0], bound: 70, cause: 'lava', pads: [[-6, 0, 4, 16, 3], [6, 0, -2.5, 16, 3]],
        killY: () => lavaY + 0.3,
        update(dt, t, sim) {
          lavaY = ffa ? Math.min(1.0, -3.5 + Math.max(0, t - 30) * 0.038) : -3.2 + Math.sin(t * 0.3) * 0.4;
          if (ffa && t > 30 && !announced) { announced = true; sim.announce('🔥 THE LAVA IS RISING', 'Get to high ground!'); }
          if (t > nextErupt) {
            nextErupt = t + 9 + sim.rng() * 5;
            const from = [0, 27, -60 * S], n = 3 + Math.floor(sim.rng() * 3);
            sim.fx('erupt', 0, 27, -60 * S);
            for (let i = 0; i < n; i++) {
              let to;
              const alive = sim.actors.filter(a => a.state === 'stand');
              if (alive.length && sim.rng() < 0.5) { const a = alive[Math.floor(sim.rng() * alive.length)]; to = [a.ctrl.position.x, 0, a.ctrl.position.z]; }
              else { const a = sim.rng() * PI * 2, r = sim.rng() * 24 * S; to = [Math.sin(a) * r, 0, Math.cos(a) * r]; }
              const T = 2.4 + sim.rng() * 0.8, v = ballistic(from, to, T, sim.world.gravity.y);
              sim.spawnObj('lavabomb', from[0] + (sim.rng() - 0.5) * 3, from[1], from[2], v[0], v[1], v[2]);
            }
          }
        },
        state: () => [lavaY],
        apply(s) { lavaY = s[0]; if (lava) lava.position.y = lavaY - 0.2; },
        frame(dt, t, view) {
          if (tex) { tex.offset.x = t * 0.012; tex.offset.y = Math.sin(t * 0.2) * 0.05; }
          if (glow) glow.material.color.setHSL(0.09 + Math.sin(t * 3) * 0.02, 1, 0.55);
          view.fx.ambientLava(lavaY, t);
          if (Math.random() < dt * 6) view.fx.smoke(0 + (Math.random() - 0.5) * 6, 27, -60 * S, 3.5, '#3a2a26', 5);
        },
      };
    },
  },

  // ---------------------------------------------------------------- PLANE
  plane: {
    name: 'Sky Liner', icon: '✈️', scale: 1.4, desc: 'Brawl on a flying jet with huge wings that tear off. Turbulence, propellers... and it might crash.',
    theme: { skyTop: '#2f7de1', skyBot: '#d6efff', fog: '#d6efff', fogNear: 80, fogFar: 260, sun: '#ffffff', sunI: 2.6, hemiSky: '#cfe8ff', hemiGround: '#88a', hemiI: 1.0, sunDir: [0.3, 1, -0.3], ambient: 'speed' },
    build(B, ctx) {
      const ffa = ctx.mode === 'ffa';
      const c = rig(B, [0, -2.5, 0]), S = B.s;
      const white = { comp: c, color: '#f4f6f8', metal: 0.35, rough: 0.35 };
      B.cyl(2.5, 2.5, 32, 0, -2.5, 0, { ...white, rx: PI / 2, seg: 16 });
      B.sphere(2.5, 0, -2.5, 16, { ...white, scale: [1, 1, 1.5] });
      B.cyl(0.8, 2.5, 6, 0, -2.5, -19, { ...white, rx: -PI / 2, seg: 12 });
      B.box(30, 0.5, 5.5, 0, -1.15, 2, { comp: c, color: '#dfe4ea', metal: 0.4, rough: 0.35 });
      B.box(11, 0.35, 3, 0, -1.9, -19.5, { comp: c, color: '#dfe4ea', metal: 0.4 });
      B.box(0.45, 5, 3.6, 0, 1.0, -20.5, { comp: c, color: '#1e5aa8', rx: -0.3, brk: 60 });
      for (const y of [0.6, 1.8]) B.box(1.2, 1.2, 1.2, 0, y, -13, { comp: c, color: '#c8873f', tex: 'planks', texScale: 0, brk: 16 });
      // long outer wings and tailplanes, in panels that tear off one by one (tips first)
      for (const s of [-1, 1]) {
        for (let k = 0; k < 4; k++) {
          const d = 5.5 - k * 0.55;
          slab(B, 3.94, 0.5, d, s * (17 + k * 4), -0.9, 2 - (5.5 - d) * 0.35, { comp: c, color: k % 2 ? '#d5dbe1' : '#dfe4ea', metal: 0.4, rough: 0.35 });
        }
        slab(B, 3.9, 0.35, 2.4, s * 7.5, -1.725, -19.6, { comp: c, color: '#d5dbe1', metal: 0.4 });
      }
      for (const y of [-0.3, 0.9]) for (const s of [-1, 1]) B.box(1.2, 1.2, 1.2, s * 21, y, 2.4, { comp: c, color: '#c8873f', tex: 'planks', texScale: 0, brk: 16 });
      // piles of luggage on the wing roots: cover from the wind, until somebody bowls into them
      const bag = (x, y0, z, col) => piece(B, 14, [B.box(1.0 / S, 0.6, 0.75 / S, x, y0 + 0.3, z, { comp: c, color: col, rough: 0.6 }),
        B.box(0.4 / S, 0.12, 0.12 / S, x, y0 + 0.66, z, { comp: c, color: '#2d3436', noPhys: true })], x, y0 + 0.3, z, 0.5 / S, 0.3, 0.375 / S, col, c);
      for (const s of [-1, 1]) { bag(s * 14.6, -0.9, 0.0, '#c0392b'); bag(s * 14.6, -0.3, 0.0, '#2980b9'); bag(s * 14.6, -0.9, 0.8, '#27ae60'); bag(s * 14.6, -0.9, 4.2, '#8e44ad'); }
      const engines = [];
      for (const s of [-1, 1]) {
        B.cyl(0.9, 0.9, 3.4, 7 * s, -2.1, 3.6, { comp: c, rx: PI / 2, color: '#b2bec3', metal: 0.5, rough: 0.3 });
        B.box(0.3, 0.8, 2, 7 * s, -1.4, 3.3, { comp: c, color: '#b2bec3', noPhys: true });
        engines.push([7 * s * S, -2.1, 5.5 * S]);
        B.box(0.5, 0.52, 1.2, 15 * s, -1.15, 1.5, { comp: c, color: '#ff4757', noPhys: true });
      }
      const props = [];
      if (B.vis) {
        for (let i = 0; i < 12; i++) for (const s of [-1, 1])
          B.box(0.08, 0.5, 0.8, 2.42 * s, -1.6, 13 - i * 2.3, { comp: c, color: '#2d3436', noPhys: true, rough: 0.2 });
        B.box(2.6, 0.9, 1.2, 0, -1.1, 17.7, { comp: c, color: '#1e272e', noPhys: true, rx: -0.6, rough: 0.1, metal: 0.5 });
        B.box(5.04, 0.3, 30, 0, -2.6, 0, { comp: c, color: '#1e5aa8', noPhys: true });
        for (const e of engines) {
          const g = new THREE.Group(); g.position.set(...e); c.group.add(g);
          for (let k = 0; k < 3; k++) {
            const b = new THREE.Mesh(new THREE.BoxGeometry(0.28, 2.0, 0.06), B.mat({ color: '#2d3436' }));
            b.position.y = 1.0; const h = new THREE.Group(); h.rotation.z = k * PI * 2 / 3; h.add(b); g.add(h); B.geos.push(b.geometry);
          }
          const disc = new THREE.Mesh(new THREE.CircleGeometry(2.0, 24), B.mat({ color: '#ffffff', opacity: 0.12, side: true, basic: true }));
          g.add(disc); B.geos.push(disc.geometry);
          props.push(g);
        }
        // ground far below
        const gnd = B.box(3000, 1, 3000, 0, -420, 0, { color: '#6fae5a', tex: 'checker', rep: [120, 120], noPhys: true, cast: false });
        c.ground = gnd.mesh;
        // clouds
        c.clouds = [];
        const cm = B.mat({ color: '#ffffff', flat: true, rough: 1, plain: true });
        for (let i = 0; i < 26; i++) {
          const g = new THREE.Group();
          for (let k = 0; k < 4; k++) {
            const m = new THREE.Mesh(new THREE.IcosahedronGeometry(3 + Math.random() * 4, 0), cm);
            m.position.set((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 8);
            m.castShadow = false; g.add(m); B.geos.push(m.geometry);
          }
          g.position.set((Math.random() - 0.5) * 260, -30 + (Math.random() - 0.5) * 80, (Math.random() - 0.5) * 500);
          if (Math.abs(g.position.x) < 30 && g.position.y > -25) g.position.y -= 40;
          B.root.add(g); c.clouds.push(g);
        }
      }
      let roll = 0, pitch = 0, yaw = 0, mayday = 0, nextTurb = 12, jolt = 0, announced = false;
      const inst = {
        spawns: [[0, 0.2, -8], [0, 0.2, -3], [0, 0.2, 3], [0, 0.2, 8], [6, -0.7, 3], [-6, -0.7, 3], [11, -0.7, 3], [-11, -0.7, 3]],
        hills: [[0, 0, 10, 3], [0, 0, -6, 3], [10, -0.9, 2, 3], [-10, -0.9, 2, 3]],
        cps: [[0, 0, 12, 3], [12, -0.9, 2, 3], [0, 0, -12, 3], [-12, -0.9, 2, 3]],
        objects: [['crate', 0, 1, 5], ['tnt', 4, 0, 1.5], ['tnt', -4, 0, 1.5], ['beach', 0, 1, -10], ['fish', 9, 0, 3], ['banana', 0, 1, -12], ['bowling', 0, 1, -1],
          ['tnt', 25, 0, 2], ['tnt', -25, 0, 2], ['bowling', -18, 0, 1]],
        center: [0, 0], bound: 90, cause: 'fall', killY: () => -28,
        wind: { x: 0, z: -1.4 },
        xform: (p) => c.xform(p),
        update(dt, t, sim) {
          const amp = mayday ? 0.24 : 0.07 + Math.min(0.05, t * 0.0005);
          jolt *= Math.exp(-dt * 3);
          roll = Math.sin(t * 0.45) * amp + Math.sin(t * 1.7) * 0.015 + jolt * 0.5 * Math.sin(t * 13);
          pitch = (mayday ? -0.1 - Math.min(0.08, (t - 100) * 0.003) : Math.sin(t * 0.27) * 0.03) + jolt * 0.3 * Math.sin(t * 11);
          yaw = Math.sin(t * 0.13) * 0.04;
          c.set(pitch, yaw, roll, Math.sin(t * 0.6) * 0.3, dt);
          inst.wind.z = mayday ? -2.4 : -1.4;
          if (ffa && t > 100 && !mayday) { mayday = 1; sim.announce('🚨 MAYDAY! MAYDAY!', 'Engine fire — the plane is going down!'); }
          if (t > nextTurb) {
            nextTurb = t + 8 + sim.rng() * 6; jolt = 1;
            sim.announce('⚠️ TURBULENCE', ''); sim.turbulence(1);
          }
          // propellers chop anyone who wanders in front of the engines
          for (const a of sim.actors) {
            if (a.state === 'dead' || a.state === 'fin') continue;
            const p = a.state === 'stand' ? a.ctrl.position : a.parts[1].position;
            const l = c.toLocal(p.x, p.y, p.z);
            for (const e of engines) {
              if (Math.abs(l.z - e[2]) < 1.0 && Math.hypot(l.x - e[0], l.y - e[1]) < 2.2) {
                const d = c.dir(Math.sign(e[0]) * 5, 9, -16);
                sim.knock(a, d.x, d.y, d.z, null, 2.5); sim.fx('hit', p.x, p.y, p.z, 1.5);
              }
            }
          }
        },
        state: () => [roll, pitch, yaw, mayday],
        apply(s) { roll = s[0]; pitch = s[1]; yaw = s[2]; mayday = s[3]; c.set(pitch, yaw, roll, 0, 0); },
        frame(dt, t, view) {
          for (const p of props) p.rotation.z += dt * 40;
          if (c.clouds) for (const g of c.clouds) {
            g.position.z -= dt * 70;
            if (g.position.z < -260) { g.position.z += 520; g.position.x = (Math.random() - 0.5) * 260; }
          }
          if (c.ground) { c.ground.material.map.offset.y -= dt * 0.15;  }
          if (mayday) {
            const e = c.xform([-7 * S, -2.1, 3 * S]);
            view.fx.fire(e[0], e[1] + 0.5, e[2], 1.2);
            if (Math.random() < 0.6) view.fx.smoke(e[0], e[1] + 1, e[2] - 1, 1.5, '#333', 3, [0, 2, -25]);
          }
          view.fx.ambientSpeed(t);
        },
      };
      return inst;
    },
  },

  // ---------------------------------------------------------------- ICE
  ice: {
    name: 'Frozen Floe', icon: '🧊', scale: 1.5, desc: 'Super slippery ice. Tiles crack and sink. Blizzards blow you around.',
    theme: { skyTop: '#7fa6c9', skyBot: '#eaf6ff', fog: '#dcefff', fogNear: 40, fogFar: 160, sun: '#ffffff', sunI: 2.2, hemiSky: '#e0f2ff', hemiGround: '#6b8fb0', hemiI: 1.1, sunDir: [0.4, 1, 0.6], ambient: 'snow' },
    traction: 0.2,
    build(B, ctx) {
      const ffa = ctx.mode === 'ffa';
      const N = 11, S = 3.5, off = -(N - 1) / 2 * S, RI = 2, RS = off + RI * S;
      const raised = new Set([`${RI},${RI}`, `${N - 1 - RI},${N - 1 - RI}`, `${RI},${N - 1 - RI}`, `${N - 1 - RI},${RI}`]);
      const tiles = [];
      for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
        const x = off + i * S, z = off + j * S, r = raised.has(i + ',' + j);
        const h = r ? 2.6 : 1.2, top = r ? 1.4 : 0;
        const b = B.box(3.4, h, 3.4, x, top - h / 2, z, { color: r ? '#eef9ff' : '#bfe6fb', tex: 'ice', pmat: 'ice', rough: 0.12, metal: 0.1, texScale: 0 });
        tiles.push({ x: x * B.s, z: z * B.s, top, h, raised: r, mesh: b.mesh, body: b.body, st: 0, t: 0, y0: top - h / 2 });
        if (r) {
          const sn = { color: '#ffffff', pmat: 'ice' };
          const parts = [B.sphere(0.6, x, top + 0.6, z, sn), B.sphere(0.42, x, top + 1.45, z, sn), B.sphere(0.3, x, top + 2.05, z, { ...sn, noPhys: true }),
            B.cyl(0.0, 0.07, 0.35, x, top + 2.05, z + 0.4, { color: '#ff8c1a', rx: PI / 2, noPhys: true })];
          B.brkAdd(26, parts, { x: x * B.s, y: top + 1.1, z: z * B.s, r: 1.1, vol: 1.5, he: [0.6, 1.0, 0.6], color: '#ffffff' });
        }
      }
      // snow forts on the outer tiles (each panel sits on one tile and sinks with it) and two igloos
      const snow = { color: '#f4fbff', tex: 'noise', texScale: 0, rough: 0.9 };
      const balls = (x, z, top, ry, len) => [-0.3, 0, 0.3].map(u => B.sphere(0.32, x + Math.cos(ry) * u * len, top + 0.12, z - Math.sin(ry) * u * len, { ...snow, noPhys: true }));
      for (const s of [-1, 1]) {
        wall(B, -5.25, s * 14, 5.25, s * 14, 0, 1.3, { mat: snow, hp: 24, t: 0.7, seg: 3.5, deco: balls });
        wall(B, s * 14, -5.25, s * 14, 5.25, 0, 1.3, { mat: snow, hp: 24, t: 0.7, seg: 3.5, deco: balls });
      }
      for (const [x, z] of [[-10.5, 0], [10.5, 0]]) {
        const dome = B.sphere(1.7, x, 0, z, { ...snow, color: '#eaf6ff' });
        const door = B.cyl(0.7, 0.7, 1.4 / B.s, x - Math.sign(x) * 1.55 / B.s, 0.05, z, { color: '#5a7f9a', rz: PI / 2, noPhys: true });
        piece(B, 40, [dome, door], x, 0.85, z, 1.7 / B.s, 0.85, 1.7 / B.s, '#eaf6ff');
      }
      const wfn = water(B, -1.2, '#1d7fae', 0.15);
      if (B.vis) {
        B.box(600, 1, 600, 0, -9, 0, { color: '#0b3550', noPhys: true, cast: false, recv: false });
        for (let i = 0; i < 18; i++) {
          const a = i / 18 * PI * 2, r = 50 + (i % 4) * 12;
          B.box(6 + (i % 3) * 4, 3 + (i % 5) * 3, 6 + (i % 2) * 5, Math.sin(a) * r, -1, Math.cos(a) * r, { color: '#f2fbff', noPhys: true, ry: a, flat: true, cast: false });
        }
      }
      let nextBreak = ffa ? 12 : 20, wind = [0, 0], windT = 0, nextWind = 22;
      const inst = {
        spawns: [[-5.25, 0.1, -5.25], [5.25, 0.1, 5.25], [-5.25, 0.1, 5.25], [5.25, 0.1, -5.25], [0, 0.1, -7], [0, 0.1, 7], [-7, 0.1, 0], [7, 0.1, 0]],
        hills: [[0, 0, 0, 3.5], [RS, 1.4, RS, 2.4], [-RS, 1.4, -RS, 2.4], [RS, 1.4, -RS, 2.4], [-RS, 1.4, RS, 2.4]],
        cps: [[off + S, 0, off + S, 3], [off + S, 0, -off - S, 3], [-off - S, 0, -off - S, 3], [-off - S, 0, off + S, 3]],
        objects: [['crate', 3.5, 0.6, 0], ['crate', 2, 0.6, -3], ['beach', -3, 0.8, 0], ['bowling', 3.5, 0.6, 3.5], ['banana', -3.5, 0.3, -3.5], ['banana', 3.5, 0.3, -3.5], ['fish', -7, 0.6, 7], ['tnt', 7, 0.6, -7], ['duck', 0, 0.6, 3.5],
          ['tnt', -14, 0.6, 10.5], ['tnt', 14, 0.6, -10.5], ['crate', 14, 0.6, 14], ['beach', -14, 0.8, -14], ['fish', 10.5, 0.6, -14]],
        // explosions crack the ice they land on
        blast(x, y, z, r, dmg, sim) {
          if (dmg < 30 || y > 3) return;
          for (const tl of tiles) if (tl.st === 0 && !tl.raised && Math.hypot(tl.x - x, tl.z - z) < r * 0.45 + 1.6 * B.s) { tl.st = 0.35; sim.fx('crack', tl.x, 0.2, tl.z); }
        },
        center: [0, 0], bound: 70, cause: 'water', killY: () => -1.1,
        wind: { x: 0, z: 0 },
        update(dt, t, sim) {
          // tiles
          for (const tl of tiles) {
            if (tl.st > 0 && tl.st < 1) {
              tl.st = Math.min(1, tl.st + dt / 2.2);
              if (tl.st >= 1) {
                sim.world.removeBody(tl.body); sim.fx('splash', tl.x, 0, tl.z, 2); for (const o of sim.objs) o.body.wakeUp(); for (const a of sim.actors) for (const p of a.parts) p.wakeUp();
                // snow walls and igloos on this tile go under with it
                for (const e of sim.brk) if (e.wall && !e.dead && Math.abs(e.x - tl.x) < 1.75 * B.s && Math.abs(e.z - tl.z) < 1.75 * B.s) sim.breakPiece(e);
              }
            } else if (tl.st >= 1 && tl.st < 2) tl.st = Math.min(2, tl.st + dt / 1.6);
            else if (tl.st >= 2 && !ffa) { tl.t += dt; if (tl.t > 10) { tl.st = 0; tl.t = 0; sim.world.addBody(tl.body); sim.fx('pop', tl.x, 0.3, tl.z); } }
          }
          if (t > nextBreak) {
            nextBreak = t + (ffa ? Math.max(1.2, 3.2 - t * 0.02) : 4);
            const intact = tiles.filter(tl => tl.st === 0 && !tl.raised);
            // the big floe sheds several tiles at a time, slowing down as it shrinks
            let n = ffa ? Math.max(1, Math.floor(intact.length / 30)) : 1;
            intact.sort((a, b) => Math.hypot(b.x, b.z) - Math.hypot(a.x, a.z) + (sim.rng() - 0.5) * 9);
            while (n-- > 0 && intact.length > (ffa ? 5 : 30)) { const tl = intact.shift(); tl.st = 0.001; sim.fx('crack', tl.x, 0.2, tl.z); }
          }
          if (t > nextWind) {
            nextWind = t + 18 + sim.rng() * 8; windT = 5;
            const a = sim.rng() * PI * 2; wind = [Math.sin(a) * 3, Math.cos(a) * 3];
            sim.announce('🌨️ BLIZZARD!', 'Hold on to something...');
          }
          windT -= dt;
          const k = windT > 0 ? 1 : 0;
          inst.wind.x += (wind[0] * k - inst.wind.x) * dt * 2; inst.wind.z += (wind[1] * k - inst.wind.z) * dt * 2;
        },
        state() { const s = [inst.wind.x, inst.wind.z]; for (const tl of tiles) s.push(tl.st); return s; },
        apply(s) {
          inst.wind.x = s[0]; inst.wind.z = s[1];
          for (let i = 0; i < tiles.length; i++) {
            const tl = tiles[i], st = s[i + 2]; tl.st = st;
            if (!tl.mesh) continue;
            if (st <= 0) { tl.mesh.visible = true; tl.mesh.position.set(tl.x, tl.y0, tl.z); tl.mesh.rotation.set(0, 0, 0); }
            else if (st < 1) { tl.mesh.position.set(tl.x + (Math.random() - 0.5) * 0.08 * st, tl.y0 - st * 0.15, tl.z + (Math.random() - 0.5) * 0.08 * st); }
            else { tl.mesh.position.y = tl.y0 - (st - 1) * 3; tl.mesh.rotation.x = (st - 1) * 0.4; tl.mesh.visible = st < 1.99; }
          }
        },
        frame(dt, t, view) { wfn(t); view.fx.ambientSnow(inst.wind, t); },
      };
      return inst;
    },
  },

  // ---------------------------------------------------------------- WRECKING YARD
  yard: {
    name: 'Wrecking Yard', icon: '🏗️', scale: 1.5, desc: 'Deck plates get ripped away around a wrecking ball, a sweeper and conveyor belts.',
    theme: { skyTop: '#f39c50', skyBot: '#ffe3b3', fog: '#f7d6a8', fogNear: 50, fogFar: 170, sun: '#ffe2b8', sunI: 2.4, hemiSky: '#ffd9a8', hemiGround: '#544', hemiI: 0.9, sunDir: [-0.6, 0.8, 0.3], ambient: 'dust' },
    build(B) {
      const metal = { color: '#9aa3ad', tex: 'metal', metal: 0.5, rough: 0.5, texScale: 2 };
      B.box(24, 1, 24, 0, -0.5, 0, metal);
      // hazard stripes mark the solid core; the deck plates outside it get torn away over the round
      for (const [x, z, w, d] of [[0, 12, 24.4, 0.4], [0, -12, 24.4, 0.4], [12, 0, 0.4, 24.4], [-12, 0, 0.4, 24.4]])
        B.box(w, 0.25, d, x, -0.12, z, { color: '#fff', tex: 'stripes', noPhys: true, texScale: 1 });
      slabGrid(B, 24, 6, 12, 0, 1, { color: '#8d969f', tex: 'metal', metal: 0.5, rough: 0.55, texScale: 0 }, { color: '#7f8891', tex: 'metal', metal: 0.5, rough: 0.55, texScale: 0 });
      for (const [x, z] of [[18, 18], [-18, -18], [18, -15], [-15, 21], [21, 3], [-21, -3]]) for (const y of [0.7, 2.1, 3.5])
        B.box(1.4, 1.4, 1.4, x, y, z, { color: y > 2 ? '#b97a3a' : '#c8873f', tex: 'planks', texScale: 0, brk: 16 });
      for (const [x, z, ry] of [[-17, 9, 0], [15, -21, PI / 2]]) B.box(5.5, 2.6, 2.4, x, 1.3, z, { color: ry ? '#2980b9' : '#c0392b', tex: 'metal', metal: 0.4, ry, brk: 70 });
      B.box(6, 2.5, 6, 8, 1.25, -8, { color: '#e1b12c', tex: 'metal', metal: 0.4 });
      B.box(2.5, 0.4, 6.2, 8, 1.05, -2.25, { color: '#c23616', rx: 0.43 });
      B.box(6, 2.5, 6, -8, 1.25, 8, { color: '#e1b12c', tex: 'metal', metal: 0.4 });
      B.box(2.5, 0.4, 6.2, -8, 1.05, 2.25, { color: '#c23616', rx: -0.43 });
      // conveyors
      const belts = [];
      for (const [x, z, vx] of [[-7, -6.5, -4.5], [7, 6.5, 4.5]]) {
        let mat = null;
        if (B.vis) {
          const t = makeTex('stripes').clone(); t.needsUpdate = true; t.repeat.set(4, 1); B.tex.push(t);
          mat = new THREE.MeshStandardMaterial({ map: t, color: '#777', roughness: 0.7 }); B.mats['belt' + x] = mat;
        }
        const b = B.box(10, 0.2, 3, x, 0.1, z, { material: mat, ud: { belt: [vx, 0, 0] } });
        belts.push({ mesh: b.mesh, vx });
      }
      // sweeper
      B.cyl(0.55, 0.7, 1.6, 0, 0.8, 0, { color: '#2d3436', metal: 0.6 });
      const sweep = B.box(12.4 / B.s, 0.35, 0.35, 0, 0.45, 0, { kin: true, color: '#ffcc00', tex: 'stripes', ud: { hazard: 11 }, texScale: 0 });
      // wrecking ball
      const ball = B.sphere(1.25, 0, 1.5, 0, { kin: true, color: '#2d3436', metal: 0.7, rough: 0.3, ud: { hazard: 22 } });
      let rope = null;
      if (B.vis) {
        B.box(2, 40, 2, 27, -5, 0, { color: '#f1c40f', noPhys: true, tex: 'stripes', texScale: 0 });
        B.box(29, 1.2, 1.2, 13.5, 15, 0, { color: '#f1c40f', noPhys: true });
        B.box(3, 2.5, 3, 27, 16, 0, { color: '#2d3436', noPhys: true });
        rope = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1, 6), B.mat({ color: '#222' }));
        B.root.add(rope); B.geos.push(rope.geometry);
        B.box(300, 1, 300, 0, -22, 0, { color: '#3d3027', noPhys: true, cast: false });
        for (let i = 0; i < 10; i++) { const a = i / 10 * PI * 2; B.box(4, 10 + (i % 3) * 8, 4, Math.sin(a) * 52, -10, Math.cos(a) * 52, { color: ['#c0392b', '#2980b9', '#27ae60'][i % 3], tex: 'metal', noPhys: true, cast: false }); }
      }
      pad(B, 10.5, 0, 3); pad(B, -10.5, 0, -3);
      // concrete barriers out on the deck plates, and a scaffold tower: knock out all four legs and the deck comes down
      const conc = { color: '#b9b4aa', tex: 'noise', texScale: 0, rough: 0.95 };
      const stripe = (x, z, top, ry, len) => [B.box(len, 0.22, 0.62 / B.s, x, top - 0.25, z, { color: '#ffffff', tex: 'stripes', texScale: 0, noPhys: true, ry })];
      for (const [x0, z0, x1, z1] of [[-7, 17, 3, 17], [-3, -17, 7, -17], [17, -7, 17, 1], [-17, -2, -17, 6]]) wall(B, x0, z0, x1, z1, 0, 1.05, { mat: conc, hp: 45, t: 0.6, seg: 3.3, deco: stripe });
      {
        const pipe = { color: '#d35400', metal: 0.5, rough: 0.5 }, P = 1.2, SH = 2.6, X = -19, Z = -10;
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const x = X + sx * P, z = Z + sz * P; piece(B, 30, [B.box(0.22 / B.s, SH, 0.22 / B.s, x, SH / 2, z, pipe)], x, SH / 2, z, 0.11 / B.s, SH / 2, 0.11 / B.s, pipe.color); }
        const deck = [B.box(2 * P + 0.5, 0.25, 2 * P + 0.5, X, SH + 0.125, Z, { color: '#8d6e63', tex: 'planks', texScale: 0 })];
        for (const sd of [-1, 1]) deck.push(B.box(2 * P + 0.5, 0.08, 0.08 / B.s, X, SH + 0.9, Z + sd * (P + 0.21), { ...pipe, noPhys: true }), B.box(0.08 / B.s, 0.65, 0.08 / B.s, X + sd * (P + 0.21), SH + 0.57, Z + sd * (P + 0.21), { ...pipe, noPhys: true }));
        piece(B, 40, deck, X, SH + 0.125, Z, P + 0.25, 0.125, P + 0.25, '#8d6e63');
      }
      for (const [x, z] of [[4.5, 10], [-4.5, -10], [-10, 4], [10, -3]]) for (const y of [0.7, 2.1])
        B.box(1.4, 1.4, 1.4, x, y, z, { color: '#c8873f', tex: 'planks', texScale: 0, brk: 16 });
      const PIV = [0, 14, 0], L = 12.5, LH = L * B.s;
      let th = 0, ph = 0, sa = 0, beltOff = 0;
      const place = (dt) => {
        const x = Math.sin(th) * LH * Math.cos(ph), y = PIV[1] - Math.cos(th) * L, z = Math.sin(th) * LH * Math.sin(ph);
        if (ball.body) { if (dt) driveKinematic(ball.body, x, y, z, 0, 0, 0, 1, dt); else ball.body.position.set(x, y, z); }
        if (ball.mesh) {
          ball.mesh.position.set(x, y, z);
          const dx = x - PIV[0], dy = y - PIV[1], dz = z - PIV[2], len = Math.hypot(dx, dy, dz);
          rope.position.set((x + PIV[0]) / 2, (y + PIV[1]) / 2, (z + PIV[2]) / 2); rope.scale.y = len;
          rope.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx / len, dy / len, dz / len));
        }
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), sa);
        if (sweep.body) { if (dt) driveKinematic(sweep.body, 0, 0.45, 0, q.x, q.y, q.z, q.w, dt); }
        if (sweep.mesh) sweep.mesh.quaternion.copy(q);
      };
      return {
        spawns: [[4, 0.1, 4], [-4, 0.1, -4], [4, 0.1, -4], [-4, 0.1, 4], [8, 2.6, -8], [-8, 2.6, 8], [0, 0.1, 9], [0, 0.1, -9]],
        hills: [[0, 0, 0, 3], [8, 2.5, -8, 2.8], [-8, 2.5, 8, 2.8], [-8, 0, -8, 3], [8, 0, 8, 3]],
        cps: [[8, 2.5, -8, 2.8], [8, 0, 8, 3], [-8, 2.5, 8, 2.8], [-8, 0, -8, 3]],
        objects: [['crate', -9, 0.6, -9], ['crate', -9, 1.6, -9], ['crate', -8, 0.6, -10], ['anvil', 9, 3, -9], ['bowling', 3, 0.6, -10], ['bowling', -3, 0.6, 10],
          ['tnt', 10, 0.6, 2], ['tnt', -10, 0.6, -2], ['fish', 2, 0.6, 10], ['banana', 0, 0.3, 4], ['duck', -8, 3, 8],
          ['tnt', 16, 0.6, 9], ['tnt', -9, 0.6, -18], ['tnt', -20, 0.6, 15], ['anvil', 9, 0.6, 19], ['bowling', -19, 0.6, 3], ['crate', 20, 0.6, -9]],
        center: [0, 0], bound: 70, cause: 'fall', killY: () => -10, pads: [[10.5, 0, 3, 15, 2], [-10.5, 0, -3, 15, 2]],
        update(dt, t) {
          th = 0.85 * Math.sin(t * 1.1); ph = t * 0.21; sa = t * Math.min(2.2, 1.1 + t * 0.006);
          place(dt);
        },
        state: () => [th, ph, sa],
        apply(s) { th = s[0]; ph = s[1]; sa = s[2]; place(0); },
        frame(dt, t, view) {
          for (const b of belts) if (b.mesh) b.mesh.material.map.offset.x -= dt * b.vx / 2.5;
          view.fx.ambientDust(t);
        },
      };
    },
  },

  // ---------------------------------------------------------------- MOON
  moon: {
    name: 'Moon Base', icon: '🌙', scale: 1.5, desc: 'Low gravity! A big crater rim cracks off into space. Meteors and gravity flux.',
    theme: { clouds: 0, skyTop: '#000004', skyBot: '#0b0f2a', fog: '#050818', fogNear: 120, fogFar: 400, sun: '#ffffff', sunI: 2.8, hemiSky: '#8fa0ff', hemiGround: '#222', hemiI: 0.6, sunDir: [-0.7, 0.8, 0.4], ambient: 'stars', stars: true },
    gravity: -7.5,
    build(B) {
      const reg = { color: '#a4a4ab', tex: 'rock', texScale: 5, flat: true };
      B.cyl(17, 15, 4, 0, -2, 0, { ...reg, seg: 20 });
      // the regolith shelf: three rings of slabs that crack off into space over the round
      slabRing(B, 16.8, 31, 3, 0, 2.4, { color: '#a4a4ab', tex: 'rock', texScale: 4, flat: true }, { color: '#94949c', tex: 'rock', texScale: 4, flat: true });
      for (const [x, z, r] of [[22, 8, 1.3], [-20, 14, 1.1], [3, -26, 1.4], [-24, -10, 1.2], [14, 22, 1.0]]) B.sphere(r, x, r, z, { color: '#8e8e96', ico: 1, flat: true, brk: 35 });
      const isl = [];
      for (let k = 0; k < 4; k++) {
        const a = PI / 4 + k * PI / 2, x = Math.sin(a) * 36, z = Math.cos(a) * 36;
        B.cyl(3, 2, 2.4, x, -0.2, z, { ...reg, seg: 10 }); isl.push([x, 1, z]);
      }
      B.sphere(3, 7, -1, -5, { color: '#eef2f7', metal: 0.3, rough: 0.3 });
      B.sphere(3, -7, -1, -5, { color: '#eef2f7', metal: 0.3, rough: 0.3 });
      B.box(3, 2, 6, 0, 1, 8, { color: '#dfe6e9', tex: 'metal', metal: 0.4 });
      for (const [x, z, r] of [[9, 6, 1.2], [-9, 6, 1.0], [4, -12, 1.1], [-12, -4, 1.3]]) B.sphere(r, x, r * 0.6, z, { color: '#8e8e96', ico: 1, flat: true, brk: 35 });
      // blast walls out on the regolith shelf (with a glowing strip) and a radio mast
      const hull = { color: '#dfe6e9', tex: 'metal', metal: 0.4, rough: 0.45, texScale: 0 };
      const strip = (x, z, top, ry, len) => [B.box(len * 0.92, 0.1, 0.7 / B.s, x, top - 0.3, z, { color: '#5dade2', emissive: '#3fb6ff', ei: 1.6, noPhys: true, ry })];
      for (const a of [PI * 0.75, PI * 1.25, PI * 1.75]) {
        const r = 23.5, d = 0.15;
        wall(B, Math.sin(a - d) * r, Math.cos(a - d) * r, Math.sin(a + d) * r, Math.cos(a + d) * r, 0, 1.8, { mat: hull, hp: 45, t: 0.6, seg: 2.4, deco: strip });
      }
      piece(B, 40, [B.cyl(0.15, 0.25, 6, 0, 3, 24.5, { color: '#b2bec3', metal: 0.6 }), B.cyl(1.1, 0.2, 0.5, 0, 6.2, 24.5, { color: '#eef2f7', metal: 0.4, rx: 0.6, noPhys: true }),
        B.sphere(0.2, 0, 6.6, 24.5, { color: '#ff3b3b', emissive: '#ff0000', noPhys: true })], 0, 3, 24.5, 0.25, 3, 0.25, '#b2bec3');
      const pads = [];
      for (let k = 0; k < 4; k++) { const a = k * PI / 2, x = Math.sin(a) * 10, z = Math.cos(a) * 10; pads.push([x, z]); }
      let stars = null;
      if (B.vis) {
        for (const [x, z, r] of [[4, 4, 2], [-5, 5, 1.5], [-9, -9, 2.5], [10, -2, 1.3], [2, -10, 1.8], [-11, 2, 1.2]])
          B.cyl(r, r * 0.85, 0.06, x, 0.03, z, { color: '#7d7d85', noPhys: true, cast: false });
        for (const [x, z] of pads) pad(B, x, 0, z);
        for (const s of [-1, 1]) B.cyl(3.05, 3.05, 0.3, 7 * s, 0.3, -5, { color: '#5dade2', emissive: '#1b4f72', noPhys: true, metal: 0.6 });
        B.cyl(0.08, 0.08, 6, 7, 4, -5, { color: '#ccc', noPhys: true }); B.sphere(0.3, 7, 7, -5, { color: '#ff3b3b', emissive: '#ff0000', noPhys: true });
        B.sphere(35, -140, 70, -240, { color: '#3d7bd9', emissive: '#0a2a66', ei: 0.4, tex: 'grass', noPhys: true, cast: false });
        const sg = new THREE.BufferGeometry(), pts = [];
        for (let i = 0; i < 1800; i++) { const v = new THREE.Vector3().randomDirection().multiplyScalar(450); if (v.y < -60) v.y = -v.y; pts.push(v.x, v.y, v.z); }
        sg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
        stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, fog: false }));
        B.root.add(stars); B.geos.push(sg);
      }
      let nextMeteor = 6, flux = 0, fluxAnn = -1;
      const S = B.s;
      return {
        spawns: ring(8, 6, 0.1, 0.3), hills: [[0, 0, 0, 3.5], [0, 2, 8, 2.5], ...isl.map(p => [...p, 2.6])],
        cps: [isl[0], [pads[1][0], 0, pads[1][1]], isl[1], [pads[2][0], 0, pads[2][1]], isl[2], [pads[3][0], 0, pads[3][1]], isl[3], [pads[0][0], 0, pads[0][1]]].map(p => [...p, 2.6]),
        objects: [['crate', 3, 0.6, 3], ['crate', -3, 0.6, -2], ['beach', 0, 0.8, -3], ['bowling', 5, 0.6, -10], ['tnt', -4, 0.6, 9], ['anvil', 2, 2.5, 8], ['fish', -10, 0.6, -2], ['duck', 9, 0.6, 3],
          ['tnt', 24, 0.6, -6], ['tnt', -12, 0.6, 24], ['crate', -26, 0.6, 2], ['beach', 18, 0.8, 18]],
        center: [0, 0], bound: 100, cause: 'space', killY: () => -25, pads: pads.map(([x, z]) => [x, 0, z, 13]),
        update(dt, t, sim) {
          if (t > nextMeteor) {
            nextMeteor = t + 2.5 + sim.rng() * 2.5;
            const a = sim.rng() * PI * 2, r = Math.sqrt(sim.rng()) * 30 * S, to = [Math.sin(a) * r, 0, Math.cos(a) * r];
            const b = sim.rng() * PI * 2, from = [to[0] + Math.sin(b) * 25, 45, to[2] + Math.cos(b) * 25];
            const v = ballistic(from, to, 1.9, sim.world.gravity.y);
            sim.spawnObj('meteor', from[0], from[1], from[2], v[0], v[1], v[2]);
          }
          const cyc = t > 35 ? (t - 35) % 40 : 99;
          flux = cyc < 8 ? 1 : 0;
          if (flux && fluxAnn !== Math.floor((t - 35) / 40)) { fluxAnn = Math.floor((t - 35) / 40); sim.announce('🌀 GRAVITY FLUX', 'Everything is floaty...'); }
          sim.world.gravity.y = flux ? -2.2 : -7.5;
        },
        state: () => [flux],
        apply(s) { flux = s[0]; },
        frame(dt, t, view) { if (stars) stars.rotation.y = t * 0.003; view.fx.ambientSpace(flux, t); },
      };
    },
  },

  // ---------------------------------------------------------------- PIRATE
  pirate: {
    name: 'Pirate Cove', icon: '🏴‍☠️', scale: 1.8, desc: 'A big rocking ship under cannon fire. The side walkways get shot away!',
    theme: { skyTop: '#3d8ed8', skyBot: '#bfe2f5', fog: '#a9d3ea', fogNear: 60, fogFar: 220, sun: '#fff2d6', sunI: 2.5, hemiSky: '#cde8ff', hemiGround: '#20506e', hemiI: 1.0, sunDir: [0.6, 0.9, -0.2], ambient: 'spray' },
    build(B, ctx) {
      const ffa = ctx.mode === 'ffa';
      const c = rig(B, [0, -2, 0]), S = B.s;
      const wood = { comp: c, color: '#b9834f', tex: 'planks', texScale: 2 };
      const dark = { comp: c, color: '#5b3a1e', noPhys: true };
      B.box(9, 1, 26, 0, -0.5, 0, wood);
      B.box(6.4, 1, 6.4, 0, -0.5, 13, { ...wood, ry: PI / 4 });
      B.box(9.6, 3.6, 26.4, 0, -2.4, 0, dark);
      B.box(6.9, 3.6, 6.9, 0, -2.4, 13, { ...dark, ry: PI / 4 });
      for (const s of [-1, 1]) for (const [z0, z1] of [[-13, -6.5], [-3, 3], [6.5, 12.5]])
        B.box(0.25, 0.8, z1 - z0, 4.45 * s, 0.4, (z0 + z1) / 2, { comp: c, color: '#6d4422', brk: 22 });
      B.box(9, 0.8, 0.25, 0, 2.0, -13, { comp: c, color: '#6d4422', brk: 22 });
      B.box(9, 1.6, 6.5, 0, 0.8, -9.75, wood);
      B.box(2.6, 0.3, 3.6, 2.8, 0.72, -4.95, { comp: c, color: '#8d5a2b', rx: 0.45 });
      B.cyl(0.32, 0.38, 13, 0, 6.5, 3, { comp: c, color: '#6d4422' });
      B.cyl(0.3, 0.35, 10, 0, 6.6, -9.5, { comp: c, color: '#6d4422' });
      B.cyl(1.3, 1.0, 0.6, 0, 11, 3, { comp: c, color: '#6d4422' });
      // plank walkways rigged along both sides: extra room to brawl, until the cannons shred them
      for (const s of [-1, 1]) for (let k = 0; k < 6; k++)
        slab(B, 3.4, 0.45, 3.94, s * 6.3, 0, -10 + k * 4, { comp: c, color: k % 2 ? '#a9773f' : '#b9834f', tex: 'planks', texScale: 0 });
      slab(B, 4.6, 0.2, 1, 10.25, 0, 0, { comp: c, color: '#b9834f', tex: 'planks', texScale: 0, hp: 40 });
      for (const [x, z] of [[-3.3, 0.5], [3.3, 9], [-3.3, 9], [3.3, -2]]) {
        const cr = B.box(0.9, 0.6, 1.3, x, 0.3, z, { comp: c, color: '#4a2f17' });
        const cn = B.cyl(0.2, 0.26, 1.6, x + Math.sign(x) * 0.6, 0.75, z, { comp: c, color: '#222', rz: PI / 2 * Math.sign(x), noPhys: true, metal: 0.6 });
        B.brkAdd(18, [cr, cn], { x: x * S, y: 0.45, z: z * S, r: 1, vol: 0.7, he: [0.45, 0.3, 0.65], color: '#4a2f17', comp: c });
      }
      // barrel stacks at the ends of the side walkways (over the side they go when the planks are shot away)
      const barrel = { color: '#8d5a2b', tex: 'planks', texScale: 0 };
      const hoops = (x, top, z) => [0.2, 0.65].map(d => B.cyl(0.44 / S, 0.44 / S, 0.06, x, top - d, z, { comp: c, color: '#3d3d3d', metal: 0.6, noPhys: true }));
      for (const [x, z] of [[6.7, -11], [-6.7, 11], [6.7, 11.2], [-6.7, -11.2]]) {
        for (const d of [-1, 1]) drum(B, x, 0, z + d * 0.45 / S, 0.42, 0.85, { mat: barrel, comp: c, deco: hoops });
        drum(B, x, 0.85, z, 0.42, 0.85, { mat: barrel, comp: c, deco: hoops });
      }
      let enemy = null;
      if (B.vis) {
        B.box(7, 5, 0.12, 0, 7.5, 3.3, { comp: c, color: '#f3e7c9', noPhys: true, cast: true });
        B.box(5, 4, 0.12, 0, 7.6, -9.2, { comp: c, color: '#f3e7c9', noPhys: true });
        B.cyl(0.12, 0.12, 8, 0, 10.2, 3.2, { comp: c, color: '#6d4422', rz: PI / 2, noPhys: true });
        B.box(1.6, 1, 0.05, 0.8, 12.6, 3, { comp: c, color: '#111', noPhys: true });
        enemy = new THREE.Group(); enemy.position.set(44 * S, -1.5, 0); enemy.rotation.y = 0.2; B.root.add(enemy);
        B.box(8, 4, 22, 0, -1, 0, { color: '#2d1f14', parent: enemy, noPhys: true });
        B.cyl(0.3, 0.3, 12, 0, 6, 0, { color: '#2d1f14', parent: enemy, noPhys: true });
        B.box(6, 4.5, 0.12, 0, 7, 0.4, { color: '#222', parent: enemy, noPhys: true });
        for (let i = 0; i < 9; i++) { const a = i * 0.7, r = 90 + i * 10; B.cyl(4 + i % 4, 14 + i % 5 * 3, 10 + i % 3 * 6, Math.sin(a) * r, -3, Math.cos(a) * r - 40, { color: i % 2 ? '#3f8f4f' : '#d8c38b', noPhys: true, cast: false, flat: true, seg: 7 }); }
      }
      const wfn = water(B, -2.6, '#1679b8', 0.35);
      pad(B, -2.2, 0, 8, { comp: c });
      let roll = 0, pitch = 0, heave = 0, nextFire = 8, storm = 0;
      return {
        spawns: [[2, 0.1, -3], [-2, 0.1, 3], [2, 0.1, 6], [-2, 0.1, -1], [0, 1.7, -10], [0, 0.1, 11], [2.5, 0.1, 2], [-2.5, 0.1, 8]],
        hills: [[0, 1.6, -10, 2.8], [0, 0, 1, 3], [0, 0, 12, 2.6], [6.3, 0, -6, 1.6]],
        cps: [[0, 0, 13, 2.6], [6.3, 0, 2, 1.8], [0, 1.6, -10.5, 3], [-6.3, 0, -2, 1.8]],
        objects: [['tnt', -3, 0.6, -5], ['tnt', 3, 0.6, 5], ['crate', -3, 0.6, 5], ['crate', 3, 0.6, -5], ['fish', 0, 0.6, 7], ['fish', 0, 2, -10], ['banana', 0, 0.3, -2], ['bowling', -2, 0.6, 11], ['duck', 1, 0.6, 1],
          ['tnt', 6.3, 0.6, 8], ['tnt', -6.3, 0.6, -8], ['crate', -6.3, 0.6, 6]],
        center: [0, 0], bound: 80, cause: 'water', killY: () => -2.4, pads: [[-2.2, 0, 8, 15, 2]],
        xform: (p) => c.xform(p),
        update(dt, t, sim) {
          if (ffa && t > 100 && !storm) { storm = 1; sim.announce('⛈️ A STORM ROLLS IN', 'Hold onto your hats!'); }
          const A = storm ? 0.16 : 0.07 + Math.min(0.03, t * 0.0003); // a wider ship: a little less roll, or the walkways dunk
          roll = Math.sin(t * 0.55) * A; pitch = Math.sin(t * 0.37) * A * 0.45; heave = Math.sin(t * 0.8) * 0.25;
          c.set(pitch, 0, roll, heave, dt);
          if (t > nextFire) {
            nextFire = t + 5 + sim.rng() * 4;
            const n = 1 + Math.floor(sim.rng() * 3);
            for (let i = 0; i < n; i++) {
              const from = [40 * S, 1.5, (-8 + sim.rng() * 16) * S];
              const to = c.xform([(sim.rng() - 0.5) * 14 * S, 0.4, (sim.rng() - 0.5) * 22 * S]);
              const v = ballistic(from, to, 1.5, sim.world.gravity.y);
              sim.spawnObj('cannonball', from[0], from[1], from[2], v[0], v[1], v[2], { life: 9 });
              sim.fx('cannon', from[0], from[1], from[2]);
            }
          }
        },
        state: () => [roll, pitch, heave, storm],
        apply(s) { roll = s[0]; pitch = s[1]; heave = s[2]; storm = s[3]; c.set(pitch, 0, roll, heave, 0); },
        frame(dt, t, view) {
          wfn(t);
          if (enemy) { enemy.rotation.z = Math.sin(t * 0.6 + 1) * 0.06; enemy.position.y = -1.5 + Math.sin(t * 0.7) * 0.3; }
          view.fx.ambientSpray(storm, t);
        },
      };
    },
  },

  // ---------------------------------------------------------------- TRAIN
  train: {
    name: 'Rail Rumble', icon: '🚂', scale: 1.6, desc: 'A runaway desert train. Duck under low bridges, brace when it brakes, and don\'t get left behind!',
    theme: { skyTop: '#d9693a', skyBot: '#ffd9a0', fog: '#f0c48c', fogNear: 70, fogFar: 240, sun: '#ffd2a0', sunI: 2.5, hemiSky: '#ffd8b0', hemiGround: '#8a5a32', hemiI: 0.9, sunDir: [-0.5, 0.6, -0.6], ambient: 'speed' },
    build(B, ctx) {
      const ffa = ctx.mode === 'ffa', S = B.s;
      const W = 5.4, L = 11, GAP = 1.1, KINDS = ['loco', 'box', 'gondola', 'flat', 'caboose'];
      const BAR_Y = 1.15, BAR_H = 1.7; // the low bridge: clears the low cars, not anyone standing on a roof
      const cars = [];
      const dark = { color: '#2b2b2b', metal: 0.6, rough: 0.5 };
      for (let i = 0; i < KINDS.length; i++) {
        const c = B.compound(), z = 24 - i * (L + GAP), k = KINDS[i], o = { comp: c };
        cars.push({ c, z: z * S, off: 0, v: 0, loose: -1, gone: false, len: L * S });
        // undercarriage & wheels (look only)
        B.box(W - 0.4, 0.7, L - 0.8, 0, -3.25, z, { ...o, ...dark, noPhys: true });
        if (B.vis) for (const zz of [z - L / 2 + 1.7, z - L / 2 + 3, z + L / 2 - 3, z + L / 2 - 1.7]) for (const s of [-1, 1])
          B.cyl(0.55, 0.55, 0.25, s * 1.75, -3.55, zz, { ...o, ...dark, rz: PI / 2, noPhys: true, seg: 12 });
        if (i > 0) {
          B.box(0.5, 0.3, GAP + 0.6, 0, -3.0, z + L / 2 + GAP / 2, { ...o, ...dark, noPhys: true }); // coupler
          // a footplate over the coupling, a step below the roofs (it leaves with this car if it breaks away)
          B.box(W - 1.4, 0.3, GAP + 0.3, 0, -1.55, z + L / 2 + GAP / 2, { ...o, color: '#4a4f55', tex: 'metal', metal: 0.5, texScale: 0 });
        }
        if (k === 'loco') {
          B.box(W, 1.6, L, 0, -2.2, z, { ...o, color: '#2d3436', metal: 0.5, rough: 0.5 });
          B.cyl(1.5, 1.5, 7.2, 0, -0.5, z + 1.6, { ...o, color: '#1e272e', metal: 0.6, rough: 0.35, rx: PI / 2, seg: 18 });
          B.box(W, 2.2, 3.2, 0, -0.3, z - L / 2 + 1.6, { ...o, color: '#b33939', tex: 'metal', metal: 0.4, texScale: 0 });
          B.cyl(0.45, 0.35, 1.0, 0, 1.0 - 0.45, z + 4.3, { ...o, ...dark, noPhys: true });
          B.box(W + 0.2, 0.5, 1.2, 0, -2.9, z + L / 2 + 0.4, { ...o, color: '#c0392b', rx: 0.5, noPhys: true });
          B.sphere(0.32, 0, -0.5, z + L / 2 - 0.4 + 0.2, { ...o, color: '#fff6c8', emissive: '#ffe08a', ei: 2, noPhys: true });
        } else if (k === 'box') {
          B.box(W, 3.4, L, 0, -1.7, z, { ...o, color: '#a93226', tex: 'planks', texScale: 2 });
          B.box(W + 0.06, 2.4, 3, 0, -1.9, z, { ...o, color: '#7b241c', noPhys: true });
          // low rails along the roof edges: something to brace against when it brakes (low enough for the bridges)
          for (const s of [-1, 1]) wall(B, s * (W / 2 - 0.2), z - 1.9, s * (W / 2 - 0.2), z + 1.9, 0, 0.8, { mat: { color: '#5d4037', tex: 'planks', texScale: 0 }, comp: c, hp: 25, t: 0.22, seg: 1.9 });
        } else if (k === 'gondola') {
          B.box(W, 1.8, L, 0, -2.7, z, { ...o, color: '#3c6e47', tex: 'metal', texScale: 2 });
          for (const s of [-1, 1]) {
            B.box(0.35, 1.8, L, s * (W / 2 - 0.175), -0.9, z, { ...o, color: '#2f5d3a', tex: 'metal', texScale: 0 });
            B.box(W - 0.7, 1.8, 0.35, 0, -0.9, z + s * (L / 2 - 0.175), { ...o, color: '#2f5d3a', tex: 'metal', texScale: 0 });
          }
          for (const [x, zz] of [[1, z - 3.5], [-1, z + 3.5]]) B.box(1.2, 1.2, 1.2, x, -1.2, zz, { ...o, color: '#c8873f', tex: 'planks', texScale: 0, brk: 16 });
        } else if (k === 'flat') {
          B.box(W, 1.0, L, 0, -1.9, z, { ...o, color: '#6d4c2f', tex: 'planks', texScale: 2 });
          for (const [x, zz, n] of [[1, z - 3, 2], [-1, z + 3, 1], [1, z + 2.5, 1]]) for (let h = 0; h < n; h++)
            B.box(1.4, 1.4, 1.4, x, -0.7 + h * 1.4, zz, { ...o, color: h ? '#b97a3a' : '#c8873f', tex: 'planks', texScale: 0, brk: 16 });
        } else {
          B.box(W, 3.4, L, 0, -1.7, z, { ...o, color: '#c0392b', tex: 'planks', texScale: 2 });
          B.box(2.4, 1.0, 3, 0, 0.5, z + 1, { ...o, color: '#922b21', tex: 'planks', texScale: 0 });
          B.box(W, 0.2, 1.4, 0, -3.0, z - L / 2 - 0.7, { ...o, color: '#5d4037', noPhys: true });
        }
      }
      // the low bridge: a kinematic girder that sweeps the length of the train
      const bar = B.box(16 / S, BAR_H, 1.4, 0, BAR_Y + BAR_H / 2, 0, { kin: true, color: '#55606a', tex: 'metal', metal: 0.6, texScale: 0, ud: { hazard: 17 } });
      let bridgeG = null;
      if (bar.mesh) {
        bridgeG = new THREE.Group(); B.root.add(bridgeG); bridgeG.add(bar.mesh); bar.mesh.position.set(0, BAR_Y + BAR_H / 2, 0);
        for (const s of [-1, 1]) {
          B.box(1.4, 12, 1.6, s * 8.5 / S, -3.5, 0, { color: '#6d7b85', tex: 'metal', noPhys: true, parent: bridgeG });
          B.box(0.3, 3.2, 1.4, s * 3.5 / S, BAR_Y + BAR_H + 1.2, 0, { color: '#4a545c', noPhys: true, parent: bridgeG });
        }
        B.box(18 / S, 0.6, 2.2, 0, BAR_Y + BAR_H + 2.9, 0, { color: '#4a545c', noPhys: true, parent: bridgeG });
      }
      // scenery that streams past
      const props = [];
      let sandTex = null, sleeperTex = null;
      if (B.vis) {
        sandTex = B.box(900 / S, 1, 900, 0, -4.9, 0, { color: '#e2b77a', tex: 'sand', rep: [90, 90], noPhys: true, cast: false }).mesh.material.map;
        sleeperTex = B.box(3.4, 0.14, 900, 0, -4.32, 0, { color: '#6d4c2f', tex: 'planks', rep: [1, 380], noPhys: true, cast: false }).mesh.material.map;
        for (const s of [-1, 1]) B.box(0.16, 0.2, 900, s * 0.72, -4.15, 0, { color: '#9aa3ad', metal: 0.8, rough: 0.3, noPhys: true, cast: false });
        for (let i = 0; i < 34; i++) {
          const g = new THREE.Group(), side = i % 2 ? 1 : -1, kind = i % 5;
          if (kind < 2) { // cactus
            B.cyl(0.5, 0.6, 5, 0, -2.4, 0, { color: '#3f8f4f', noPhys: true, seg: 8, parent: g });
            B.cyl(0.35, 0.35, 2.4, 0.9, -1.6, 0, { color: '#3f8f4f', noPhys: true, seg: 8, parent: g });
          } else if (kind === 2) { // telegraph pole
            B.cyl(0.18, 0.22, 9, 0, 0, 0, { color: '#6d4c2f', noPhys: true, seg: 6, parent: g });
            B.box(2.4 / S, 0.2, 0.2, 0, 4, 0, { color: '#6d4c2f', noPhys: true, parent: g });
          } else B.sphere(1.2 + (i % 3), 0, -4.3, 0, { color: '#b5835a', ico: 0, flat: true, noPhys: true, parent: g });
          g.position.set(side * (14 + (i * 7.3) % 40), 0, -300 + i * 18); B.root.add(g); props.push(g);
        }
        for (let i = 0; i < 9; i++) { const a = i / 9 * PI * 2 + 0.3; B.box(30 + (i % 3) * 14, 18 + (i % 4) * 8, 26, Math.sin(a) * 170, 4, Math.cos(a) * 170, { color: '#b5653a', tex: 'rock', noPhys: true, flat: true, cast: false }); }
      }
      let bridgeZ = 400, nextBridge = 14, brakeT = 0, nextBrake = 24, spd = 34, warnCar = -1;
      const loose = ffa ? [[4, 30], [3, 62], [2, 96]] : []; // [car, time]: rear cars break away in FFA
      const placeCar = (car, dt) => {
        if (car.c.body) { if (dt) driveKinematic(car.c.body, 0, 0, car.off, 0, 0, 0, 1, dt); else car.c.body.position.set(0, 0, car.off); }
        if (car.c.group) car.c.group.position.z = car.off;
      };
      const placeBar = (dt) => {
        if (bar.body) {
          if (dt && Math.abs(bridgeZ - bar.body.position.z) < 20) driveKinematic(bar.body, 0, BAR_Y + BAR_H / 2, bridgeZ, 0, 0, 0, 1, dt);
          else { bar.body.position.set(0, BAR_Y + BAR_H / 2, bridgeZ); bar.body.velocity.set(0, 0, 0); }
        }
        if (bridgeG) { bridgeG.position.z = bridgeZ; bridgeG.visible = Math.abs(bridgeZ) < 380; }
      };
      const onCar = (x, z, car) => Math.abs(x) < (W / 2 + 0.4) * S && Math.abs(z - car.z - car.off) < car.len / 2 + 0.5;
      const inst = {
        spawns: [[1.3, 0.1, 8], [-1.3, 0.1, 8], [1.3, 0.1, 14], [-1.3, 0.1, 14], [0, 0.9, 19.6], [1.3, -1.7, -1.6], [-1.3, -1.7, -1.6], [0, -1.7, 1.5]],
        hills: [[0, 0, 11.9, 2.4], [0, -1.8, -0.2, 2.4], [0, 0.8, 19.6, 1.6], [0, -1.4, -12.3, 2.4], [0, 1, -23.4, 1.6]],
        cps: [[0, 0.8, 19.6, 2], [0, -1.8, -0.2, 2.4], [0, 0, -25.4, 2.4], [0, 0, 11.9, 2.4]],
        objects: [['crate', 1, 0.6, 9], ['banana', 0, 0.3, 13], ['tnt', -1, -1.2, 0], ['bowling', 1, -1.2, -4], ['fish', -1, -1, -12], ['anvil', 1, -1, -17],
          ['beach', 0, 0.8, -28], ['duck', 0, 1.3, -26], ['tnt', 0, -1, 26], ['crate', 1, 0.6, 12]],
        center: [0, 13], bound: 70, cause: 'fall', killY: () => -3.4, // centre = middle of the boxcar roof (bots fall back here)
        wind: { x: 0, z: -0.8 },
        // bots: get off a car that's about to break away
        danger(x, y, z) {
          for (const [ci] of loose) { const car = cars[ci]; if ((car.loose >= 0 || warnCar === ci) && onCar(x, z, car)) return [0, cars[ci - 1].z]; }
          // a bridge is coming and I'm up on a roof: get down into a low car
          if (bridgeZ < 170 && bridgeZ > z - 6 && y > -0.6) {
            for (const ci of [2, 3]) if (cars[ci].loose < 0) return [0, cars[ci].z + (z > cars[ci].z ? 2 : -2)];
            return [2.2 * S * (x < 0 ? -1 : 1), cars[0].z + 2];
          }
          return null;
        },
        update(dt, t, sim) {
          // low bridges
          if (bridgeZ > 300 && t > nextBridge) { bridgeZ = 150; sim.announce('🌉 LOW BRIDGE!', 'Duck into a low car or hang off the side!'); }
          if (bridgeZ < 300) {
            bridgeZ -= 42 * dt;
            // it clips anything stacked too tall
            if (Math.abs(bridgeZ) < 50) for (const e of sim.brk) {
              if (e.dead) continue; const p = sim.brkPos(e);
              if (p[1] + e.he[1] > BAR_Y + 0.05 && Math.abs(p[2] - bridgeZ) < e.he[2] + 0.9) sim.breakPiece(e);
            }
            if (bridgeZ < -160) { bridgeZ = 400; nextBridge = t + 13 + sim.rng() * 8; }
          }
          placeBar(dt);
          // emergency brakes: everyone lurches toward the engine
          if (t > nextBrake) {
            nextBrake = t + 22 + sim.rng() * 10; brakeT = 1.6;
            sim.announce('🛑 BRAKES!', 'Brace yourself!'); sim.fx('shake', 1);
            for (const a of sim.actors) {
              if (a.state === 'stand') { a.ctrl.velocity.z += 8 + sim.rng() * 3; a.knockT = 0.5; if (sim.rng() < 0.35 - 0.04 * sim.up(a, 'bal') - (sim.has(a, 'sticky') ? 0.2 : 0)) sim.knock(a, 0, 4, 9, null, 1.3, true); }
              else if (a.state === 'rag') for (const p of a.parts) { p.velocity.z += 7; p.wakeUp(); }
            }
            for (const ob of sim.objs) if (!ob.heldBy) { ob.body.velocity.z += 7; ob.body.wakeUp(); }
          }
          brakeT = Math.max(0, brakeT - dt);
          spd += ((brakeT > 0 ? 16 : 34) - spd) * Math.min(1, dt * 1.5);
          // in FFA the rear cars break loose one by one
          for (const [ci, at] of loose) {
            const car = cars[ci];
            if (car.loose < 0 && t > at - 4 && warnCar !== ci) { warnCar = ci; sim.announce(['', '', '🔗 The gondola is coming loose!', '🔗 The flatcar is coming loose!', '🔗 The caboose is coming loose!'][ci], 'Jump forward!'); }
            if (car.loose < 0 && t > at) { car.loose = t; sim.fx('shake', 0.6); }
            if (car.loose >= 0 && !car.gone) {
              car.v = Math.min(26, car.v + dt * 4.5); car.off -= car.v * dt;
              placeCar(car, dt);
              if (car.off < -220) { car.gone = true; if (car.c.body) { car.c.body.position.set(0, -600, 0); car.c.body.velocity.set(0, 0, 0); } }
            }
          }
        },
        state: () => [bridgeZ, spd, brakeT, ...cars.map(c => c.off)],
        apply(s) {
          bridgeZ = s[0]; spd = s[1]; brakeT = s[2];
          cars.forEach((c, i) => { c.off = s[3 + i]; if (c.c.group) { c.c.group.position.z = c.off; c.c.group.visible = c.off > -400; } });
          placeBar(0);
        },
        frame(dt, t, view) {
          if (sandTex) sandTex.offset.y -= dt * spd / 10;
          if (sleeperTex) sleeperTex.offset.y -= dt * spd * 380 / 900;
          for (const g of props) { g.position.z -= spd * dt; if (g.position.z < -320) g.position.z += 34 * 18; }
          const cz = (cars[0].z + 4.3 * S) + cars[0].off;
          if (Math.random() < 0.7) view.fx.smoke((Math.random() - 0.5) * 0.4, 1.7, cz, 0.4, '#5a5a5a', 2.2, [0, 3, -spd * 0.7]);
          if (brakeT > 0) for (const car of cars) if (car.off > -5 && Math.random() < 0.5) view.fx.sparks((Math.random() < 0.5 ? -1 : 1) * 1.75 * S, -3.9, car.z + (Math.random() - 0.5) * car.len, 3, '#ffd27a', 5, 0.3, 0.12);
          view.fx.ambientSpeed(t); view.fx.ambientDust(t);
        },
      };
      return inst;
    },
  },

  // ---------------------------------------------------------------- ROOFTOPS
  roof: {
    name: 'Rooftop Rumble', icon: '🏙️', scale: 1.5, desc: 'Night-time city rooftops. Throw people through skylights, fight on a girder, and dodge the news chopper\'s downdraft.',
    theme: { skyTop: '#060a22', skyBot: '#3b2a63', fog: '#251c46', fogNear: 60, fogFar: 230, sun: '#aab8ff', sunI: 1.7, hemiSky: '#7d6bd6', hemiGround: '#1a1430', hemiI: 1.0, sunDir: [0.4, 1, 0.3], ambient: 'dust', stars: true },
    build(B) {
      const S = B.s;
      const con = { color: '#8a8f98', tex: 'noise', texScale: 0, rough: 0.95 }, con2 = { color: '#7c818a', tex: 'noise', texScale: 0, rough: 0.95 };
      const glass = { color: '#9fd8ff', opacity: 0.45, metal: 0.2, rough: 0.05, emissive: '#2a6a9a', ei: 0.4 };
      // roof A (main, 20×20): middle 3×3 never crumbles; its centre cell is a skylight over a deep atrium
      for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
        const x = -8 + i * 4, z = -8 + j * 4, k = (i + j) % 2, inner = Math.abs(x) < 6 && Math.abs(z) < 6;
        if (x === 0 && z === 0) { B.box(3.9, 0.3, 3.9, 0, -0.15, 0, { ...glass, brk: 14 }); continue; }
        slab(B, 3.94, 1, 3.94, x, k * 0.02, z, { ...(k ? con2 : con), core: inner });
      }
      // roof B (lower, east), all slabs, with a breakable ramp down from A and a pad to get back up
      slabRect(B, 19, 2, 12, 12, 3, 3, -3, 1, { color: '#6e5a4d', tex: 'noise', texScale: 0 }, { color: '#62503f', tex: 'noise', texScale: 0 });
      B.box(4.5, 0.3, 2.4, 11.5, -1.5, 0, { color: '#7a5a3a', tex: 'planks', texScale: 0, rz: -0.785, brk: 30 });
      // a second skylight on roof B
      B.box(2.6, 0.3, 2.6, 21, -3.15, 4, { ...glass, brk: 12 });
      pad(B, 16, -3, 6.5);
      // roof C (high, west): solid; reached by a ramp
      B.box(10, 1, 12, -18, 2.5, -2, { color: '#8a7f99', tex: 'noise', texScale: 0 });
      B.box(4.4, 0.3, 3, -11.5, 1.5, -2, { color: '#5a6066', tex: 'metal', texScale: 0, rz: -0.785 });
      // roof D (north) across a steel girder you have to balance along
      slabRect(B, 0, -21, 8, 8, 2, 2, 0, 1, con, con2);
      slab(B, 0.9, 0.5, 9, 0, 0.03, -12.5, { color: '#c0392b', tex: 'metal', texScale: 0, metal: 0.5, hp: 50 });
      // rooftop clutter: AC units, vents, a neon sign
      for (const [x, z, top] of [[7, 7, 0], [-7, 6, 0], [22, -2, -3], [16, -1, -3], [-20, -6, 3], [2, -23, 0]])
        B.box(1.8, 1.3, 1.4, x, top + 0.65, z, { color: '#c9ced6', tex: 'metal', metal: 0.4, texScale: 0, brk: 30 });
      for (const [x, z] of [[-7, -7], [7, -6]]) B.cyl(0.5, 0.5, 1.2, x, 0.6, z, { color: '#9aa0a8', metal: 0.5, brk: 20 });
      // low parapets round the roof edges, with gaps: something to lean on, and one good throw smashes through
      {
        const par = { color: '#6f7480', tex: 'noise', texScale: 0, rough: 0.95 }, cap = (x, z, top, ry, len) => [B.box(len, 0.08, 0.45 / S, x, top + 0.04, z, { color: '#a4a9b2', noPhys: true, ry })];
        const P = (x0, z0, x1, z1) => wall(B, x0, z0, x1, z1, 0, 0.9, { mat: par, hp: 14, t: 0.35, seg: 2.5, deco: cap });
        P(-9.9, 9.8, -1.6, 9.8); P(1.6, 9.8, 9.9, 9.8); P(-9.9, -9.8, -1.6, -9.8); P(1.6, -9.8, 9.9, -9.8);
        P(9.8, -9.5, 9.8, -2.2); P(9.8, 2.2, 9.8, 9.5); P(-9.8, -9.5, -9.8, -4.2); P(-9.8, 0.2, -9.8, 9.5);
        P(-3.8, -24.8, 3.8, -24.8); P(-3.8, -24.5, -3.8, -19); P(3.8, -24.5, 3.8, -19);
      }
      // neon billboard on roof C: smash the frame and the tubes go with it
      const sign = [B.box(7, 3, 0.4, -18, 4.5, -7.7, { color: '#1a1a2e' }),
        B.box(6.6, 0.5, 0.45, -18, 5.3, -7.5, { color: '#ff3fa4', emissive: '#ff3fa4', ei: 2.4, noPhys: true }),
        B.box(6.6, 0.5, 0.45, -18, 4.1, -7.5, { color: '#3fe0ff', emissive: '#3fe0ff', ei: 2.4, noPhys: true })];
      B.brkAdd(60, sign, { x: -18 * S, y: 4.5, z: -7.7 * S, r: 3.2, vol: 6, he: [3.5 * S, 1.5, 0.2 * S], color: '#1a1a2e' });
      if (B.vis) {
        // water tower
        for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) B.cyl(0.12, 0.12, 4, -20 + x * 1.2 / S, 5, 1 + z * 1.2 / S, { color: '#5d4037', noPhys: true, seg: 6 });
        B.cyl(1.8, 1.8, 3, -20, 8.5, 1, { color: '#8d6e63', tex: 'planks', noPhys: true });
        B.cyl(0.1, 2.0, 1.2, -20, 10.6, 1, { color: '#5d4037', noPhys: true });
        // the buildings under the roofs (hollow, so a broken skylight shows the drop)
        for (const [x, z, w, d, top, col] of [[0, 0, 20, 20, -1, '#3d3550'], [19, 2, 12, 12, -4, '#4a3b36'], [-18, -2, 10, 12, 2, '#40384f'], [0, -21, 8, 8, -1, '#353046']]) {
          const h = 60, y = top - h / 2;
          for (const s of [-1, 1]) {
            B.box(w, h, 0.5, x, y, z + s * (d / 2 - 0.25), { color: col, tex: 'windows', emissive: '#ffffff', ei: 0.9, noPhys: true, cast: false, rep: [Math.round(w / 3), 20] });
            B.box(0.5, h, d, x + s * (w / 2 - 0.25), y, z, { color: col, tex: 'windows', emissive: '#ffffff', ei: 0.9, noPhys: true, cast: false, rep: [Math.round(d / 3), 20] });
          }
        }
        B.box(4, 0.4, 4, 0, -16, 0, { color: '#ffcf70', emissive: '#ffb347', ei: 0.8, noPhys: true }); // atrium lobby far below
        // the city around
        for (let i = 0; i < 46; i++) {
          const a = i / 46 * PI * 2 + (i % 3) * 0.05, r = 34 + (i % 5) * 9 + (i % 2) * 6, w = 6 + (i % 4) * 2.5, h = 40 + ((i * 37) % 50);
          B.box(w, h, w, Math.sin(a) * r, -64 + h / 2 + (i % 3) * 6, Math.cos(a) * r, { color: '#2a2540', tex: 'windows', emissive: '#ffffff', ei: 0.85, noPhys: true, cast: false, rep: [2, Math.round(h / 8)] });
        }
        B.box(500, 1, 500, 0, -64, 0, { color: '#14121f', noPhys: true, cast: false });
      }
      // the news chopper: circles the block, then hovers and blasts a spot with its downdraft
      let heli = null, rotor = null, beam = null;
      if (B.vis) {
        heli = new THREE.Group(); B.root.add(heli);
        B.sphere(1.3, 0, 0, 0, { color: '#e8e8e8', metal: 0.4, rough: 0.35, noPhys: true, parent: heli, scale: [1, 0.9, 1.4] });
        B.box(0.4 / S, 0.4, 4, 0, 0.2, -2.6, { color: '#e8e8e8', noPhys: true, parent: heli });
        B.box(0.9 / S, 0.25, 0.6, 0, -1.1, 0, { color: '#333', noPhys: true, parent: heli });
        rotor = new THREE.Group(); rotor.position.y = 1.3; heli.add(rotor);
        B.box(9 / S, 0.08, 0.3, 0, 0, 0, { color: '#222', noPhys: true, parent: rotor }); B.box(0.3 / S, 0.08, 9, 0, 0, 0, { color: '#222', noPhys: true, parent: rotor });
        const bm = new THREE.Mesh(new THREE.ConeGeometry(4.5, 16, 24, 1, true), new THREE.MeshBasicMaterial({ color: '#fff6c8', transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide }));
        bm.position.y = -8; heli.add(bm); beam = bm; B.geos.push(bm.geometry); B.mats['beam'] = bm.material;
      }
      let hx = 30, hz = 0, hy = 16, mode = 0, tx = 0, tz = 0, nextHover = 20, hoverEnd = 0, ang = 0;
      const R = 7 * S; // downdraft radius
      const inst = {
        spawns: ring(8, 5.8, 0.1, 0.4),
        hills: [[0, 0, -5.5, 2.4], [-18, 3, -2, 2.6], [19, -3, 2, 2.6], [0, 0, -21, 2.2]],
        cps: [[-18, 3, -2, 2.5], [0, 0, -21, 2.2], [19, -3, -1, 2.5], [0, 0, 6, 2.5]],
        objects: [['crate', 4, 0.6, 3], ['crate', -4, 0.6, -3], ['tnt', 6, 0.6, -6], ['tnt', 20, -2.4, -3], ['tnt', -17, 3.6, 2], ['bowling', -3, 0.6, 5], ['beach', 3, 0.8, -4],
          ['banana', 0, 0.3, 6], ['fish', 18, -2.4, 6], ['anvil', -20, 3.6, -4], ['duck', 1, 0.6, -21]],
        center: [0, 4], bound: 70, cause: 'fall', killY: () => -12, pads: [[16, -3, 6.5, 16, 4]], // not the skylight!
        update(dt, t, sim) {
          if (mode === 0) {
            ang += dt * 0.25; tx = Math.sin(ang) * 30 * S; tz = Math.cos(ang) * 30 * S;
            if (t > nextHover) {
              mode = 1; hoverEnd = t + 9;
              const pick = sim.actors.filter(a => a.state === 'stand'); const a = pick.length && sim.rng() < 0.7 ? pick[Math.floor(sim.rng() * pick.length)] : null;
              tx = a ? a.ctrl.position.x : (sim.rng() - 0.5) * 20 * S; tz = a ? a.ctrl.position.z : (sim.rng() - 0.5) * 20 * S;
              sim.announce('🚁 NEWS CHOPPER!', 'Its downdraft blows everyone away!');
            }
          } else if (t > hoverEnd) { mode = 0; nextHover = t + 16 + sim.rng() * 8; ang = Math.atan2(hx, hz); }
          const k = Math.min(1, dt * (mode ? 0.9 : 0.6));
          hx += (tx - hx) * k; hz += (tz - hz) * k; hy += ((mode ? 11 : 17) - hy) * k;
          // downdraft once it is over the spot: blows people and things outward and down
          if (mode && t < hoverEnd - 0.5 && Math.hypot(tx - hx, tz - hz) < 3) {
            const push = (v, x, z, f) => { const dx = x - hx, dz = z - hz, d = Math.hypot(dx, dz); if (d > R || d < 0.01) return false; const s = (1 - d / R) * f * dt; v.x += dx / d * s; v.z += dz / d * s; v.y -= s * 0.3; return true; };
            for (const a of sim.actors) {
              if (a.state === 'stand') {
                const p = a.ctrl.position, sticky = sim.has(a, 'sticky');
                push(a.ctrl.velocity, p.x, p.z, sticky ? 25 : 70);
                // right under the rotor it can bowl you clean over
                const d = Math.hypot(p.x - hx, p.z - hz);
                if (d < R * 0.55 && !sticky && sim.rng() < dt * (1.1 - 0.1 * sim.up(a, 'bal'))) sim.knock(a, (p.x - hx) / (d || 1) * 9, 3, (p.z - hz) / (d || 1) * 9, null, 1.2, true);
              }
              else if (a.state === 'rag' && !a.heldBy) for (const p of a.parts) if (push(p.velocity, p.position.x, p.position.z, 30)) p.wakeUp();
            }
            for (const ob of sim.objs) if (!ob.heldBy && push(ob.body.velocity, ob.body.position.x, ob.body.position.z, 60 / Math.sqrt(OBJ[ob.type].mass))) ob.body.wakeUp();
          }
        },
        state: () => [hx, hz, hy, mode, tx, tz],
        apply(s) { hx = s[0]; hz = s[1]; hy = s[2]; mode = s[3]; tx = s[4]; tz = s[5]; },
        frame(dt, t, view) {
          if (heli) {
            heli.position.set(hx, hy, hz); heli.rotation.y = Math.atan2(tx - hx, tz - hz) || heli.rotation.y;
            heli.rotation.z = Math.sin(t * 0.8) * 0.05; rotor.rotation.y += dt * 30;
            beam.visible = mode > 0;
            if (mode && Math.hypot(tx - hx, tz - hz) < 3) {
              const n = Math.random() < 0.8 ? 1 : 0;
              for (let i = 0; i < n; i++) { const a = Math.random() * PI * 2, r = Math.random() * R; view.fx.dust(hx + Math.sin(a) * r, 0.1, hz + Math.cos(a) * r, 2, 1.2); }
            }
          }
          view.fx.ambientDust(t);
        },
      };
      return inst;
    },
  },

  // ---------------------------------------------------------------- KITCHEN
  kitchen: {
    name: 'Kitchen Chaos', icon: '🍳', scale: 1.5, desc: 'Tiny brawlers on a giant kitchen counter. Hot burners, a runaway rolling pin and a toaster that launches you.',
    theme: { skyTop: '#ffe2b8', skyBot: '#fff4e0', fog: '#f3dcbc', fogNear: 55, fogFar: 190, sun: '#fff1d8', sunI: 2.3, hemiSky: '#fff0dc', hemiGround: '#a0785a', hemiI: 1.0, sunDir: [0.3, 1, 0.6], ambient: 'leaves' },
    build(B) {
      const S = B.s;
      const marble = { color: '#eceae6', tex: 'noise', texScale: 0, rough: 0.35 };
      const tile = { color: '#ffffff', tex: 'tiles', texScale: 0, rough: 0.4 }, tile2 = { color: '#e8f4ff', tex: 'tiles', texScale: 0, rough: 0.4 };
      // main counter: a marble stove section in the middle, tiled wings either side that crack off
      B.box(14, 2, 12, 0, -1, 0, marble);
      slabRect(B, 13, 0, 12, 12, 3, 3, 0, 1, tile, tile2);
      slabRect(B, -13, 0, 12, 12, 3, 3, 0, 1, tile, tile2);
      // the island across the way: tiled, its middle two cells hold firm (the toaster sits there)
      slabRect(B, 0, -17, 16, 6, 4, 2, 0, 1, tile2, tile, (x) => Math.abs(x) < 4);
      // bridges: a baguette and a spatula (both breakable, both crumble)
      slab(B, 2.2, 0.9, 8.2, 8, 0.02, -10, { color: '#d9a25e', tex: 'noise', texScale: 0, rough: 0.9, hp: 45 });
      slab(B, 2.6, 0.25, 8.2, -9, 0.02, -10, { color: '#b2bec3', metal: 0.8, rough: 0.25, hp: 60 });
      // back wall behind the counter (solid, with a window)
      B.box(40, 16, 1, 0, 7, 6.5, { color: '#f6e7c8', tex: 'tiles', texScale: 1.5 });
      // breakable groceries
      for (const [x, z] of [[11, 3], [12.1, 3], [11.55, 2]]) B.box(1, 1, 1, x, 0.5, z, { color: '#ffffff', tex: 'noise', texScale: 0, brk: 10 }); // sugar cubes
      B.box(1, 1, 1, 11.55, 1.5, 2.6, { color: '#ffffff', tex: 'noise', texScale: 0, brk: 10 });
      B.box(3, 4.5, 1.2, -14, 2.25, 3.5, { color: '#e74c3c', brk: 45 }); // cereal box
      B.box(2.4, 3.2, 1.2, -10.5, 1.6, 4, { color: '#f1c40f', brk: 35 });
      for (let i = 0; i < 4; i++) B.cyl(1.3, 1.2, 0.25, 5, 0.125 + i * 0.25, -18, { color: '#ffffff', rough: 0.2, brk: 12 }); // plate stack
      B.cyl(0.8, 0.8, 2.2, -16, 1.1, -2.5, { color: '#c8d6e5', opacity: 0.7, rough: 0.05, brk: 25 }); // glass jar
      // cracker walls along the front of both wings and a row of spice jars at the back (the rolling pin flattens them!)
      {
        const cracker = { color: '#e3b266', tex: 'noise', texScale: 0, rough: 0.9 };
        const holes = (x, z, top, ry, len) => [-0.3, 0, 0.3].map(u => B.cyl(0.07, 0.07, 0.5 / S, x + u * len, top - 0.55, z, { color: '#b9853f', rx: PI / 2, noPhys: true, seg: 6 }));
        wall(B, 10.5, -4.8, 17.5, -4.8, 0, 1.3, { mat: cracker, hp: 20, t: 0.4, seg: 2.3, deco: holes });
        wall(B, -17.5, -4.8, -11, -4.8, 0, 1.3, { mat: cracker, hp: 20, t: 0.4, seg: 2.2, deco: holes });
        const lid = (col) => (x, top, z) => [B.cyl(0.5 / S, 0.5 / S, 0.25, x, top + 0.12, z, { color: col, rough: 0.5, noPhys: true })];
        for (const [x, col] of [[15.6, '#c0392b'], [17.2, '#27ae60'], [-12.4, '#8e44ad']]) drum(B, x, 0, 4.6, 0.48, 1.5, { mat: { color: '#fff3d6', opacity: 0.85, rough: 0.1 }, hp: 14, deco: lid(col) });
      }
      // toaster on the island (its slots are a launch pad)
      B.box(3, 1.6, 2.2, 0, 0.8, -17, { color: '#d0d6dc', metal: 0.8, rough: 0.2 });
      pad(B, 0, 1.6, -17);
      // stovetop burners (look only; the sim heats them)
      const burners = [[-4.5, -3], [4.5, -3], [-4.5, 3], [4.5, 3]];
      const rings = [];
      if (B.vis) {
        B.box(13, 0.06, 10.5, 0, 0.03, 0, { color: '#1b1b1b', rough: 0.15, metal: 0.3, noPhys: true });
        for (const [x, z] of burners) {
          const m = B.cyl(1.7, 1.7, 0.1, x, 0.09, z, { color: '#333333', emissive: '#ff4a1a', ei: 0, rough: 0.4, noPhys: true }).mesh;
          m.material = m.material.clone(); B.mats['burner' + x + z] = m.material; rings.push(m);
        }
        // cabinets, floor far below, window light
        // cabinets: just the outer panels, so a hole in the counter shows the long drop
        B.box(38, 14, 0.4, 0, -8.2, -5.8, { color: '#7a5a3a', tex: 'planks', noPhys: true, cast: false });
        for (const s of [-1, 1]) B.box(0.4, 14, 12, s * 18.8, -8.2, 0, { color: '#7a5a3a', tex: 'planks', noPhys: true, cast: false });
        for (const s of [-1, 1]) { B.box(16, 14, 0.4, 0, -8.2, -17 + s * 2.8, { color: '#5f7f9a', tex: 'planks', noPhys: true, cast: false }); B.box(0.4, 14, 6, s * 7.8, -8.2, -17, { color: '#5f7f9a', tex: 'planks', noPhys: true, cast: false }); }
        B.box(300, 1, 300, 0, -17, 0, { color: '#d9c7a7', tex: 'checker', rep: [60, 60], noPhys: true, cast: false });
        B.box(12, 6, 0.2, 0, 8, 5.95, { color: '#cfeeff', emissive: '#bfe6ff', ei: 1.1, noPhys: true });
        B.box(40, 4, 4, 0, 14, 4.5, { color: '#8a6a4a', tex: 'planks', noPhys: true }); // upper cabinets
      }
      // the rolling pin: rolls the length of the counter now and then — jump it!
      const PIN_R = 0.55;
      const pin = B.cyl(PIN_R, PIN_R, 12, 0, PIN_R, 0, { kin: true, rx: PI / 2, color: '#d7a86e', tex: 'planks', texScale: 0, ud: { hazard: 14 }, seg: 14 });
      let px = -30 * S, dir = 1, rolling = 0, nextRoll = 18, heat = [0, 0, 0, 0], hot = [0, 0, 0, 0], nextHeat = 9, nextToast = 12;
      const q = new THREE.Quaternion(), qa = new THREE.Quaternion(), X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);
      const placePin = (dt) => {
        qa.setFromAxisAngle(X, PI / 2); q.setFromAxisAngle(Z, -px / PIN_R).multiply(qa);
        if (pin.body) { if (dt) driveKinematic(pin.body, px, PIN_R, 0, q.x, q.y, q.z, q.w, dt); else { pin.body.position.set(px, PIN_R, 0); pin.body.quaternion.set(q.x, q.y, q.z, q.w); } }
        if (pin.mesh) { pin.mesh.position.set(px, PIN_R, 0); pin.mesh.quaternion.copy(q); }
      };
      placePin(0);
      const inst = {
        spawns: ring(8, 3.4, 0.1, 0.3),
        hills: [[0, 0, 0, 2.6], [13, 0, 0, 2.6], [-13, 0, 0, 2.6], [-4, 0, -17, 2.2]],
        cps: [[13, 0, 0, 2.6], [5, 0, -17, 2.4], [-13, 0, 0, 2.6], [-5, 0, -17, 2.4]],
        objects: [['fish', 2, 0.6, 2], ['banana', -2, 0.3, -2], ['banana', 14, 0.3, -3], ['duck', -12, 0.6, -3], ['bowling', 9, 0.6, -2], ['beach', -8, 0.8, 2],
          ['tnt', 15, 0.6, 3], ['tnt', -15, 0.6, -4], ['anvil', 6, 0.6, -18], ['crate', -4, 0.6, -18], ['toast', 1, 2.4, -17]],
        center: [0, 0], bound: 70, cause: 'fall', killY: () => -10, pads: [[0, 1.6, -17, 17, 3]],
        danger(x, y, z) {
          // jump the rolling pin as it arrives
          if (rolling && Math.abs(z) < 9 * S && y < 2.2 && Math.sign(x - px) === dir && Math.abs(x - px) < 1.9) return { jump: true };
          // step off a burner that is warming up
          for (let i = 0; i < 4; i++) if (hot[i] > 0.15) { const bx = burners[i][0] * S, bz = burners[i][1] * S, d = Math.hypot(x - bx, z - bz); if (d < 1.7 * S + 0.6) return [x + (x - bx) / (d || 1) * 4, z + (z - bz) / (d || 1) * 4]; }
          return null;
        },
        update(dt, t, sim) {
          // rolling pin
          if (!rolling && t > nextRoll) { rolling = 1; sim.announce('🥖 ROLLING PIN!', 'Jump over it!'); }
          if (rolling) {
            px += dir * 11 * dt;
            if (Math.abs(px) > 30 * S) { px = dir * 30 * S; dir = -dir; rolling = 0; nextRoll = t + 14 + sim.rng() * 8; }
            // flattens groceries in its way
            for (const e of sim.brk) if (!e.dead && !e.floor && Math.abs(e.x - px) < e.he[0] + PIN_R && Math.abs(e.z) < 9 * S && e.y - e.he[1] < 0.6) sim.breakPiece(e);
          }
          placePin(dt);
          // burners: one at a time warms up (glows) then goes red hot and pops anyone on it into the air
          if (t > nextHeat) { nextHeat = t + 6 + sim.rng() * 4; const i = Math.floor(sim.rng() * 4); if (!heat[i]) heat[i] = 0.01; }
          for (let i = 0; i < 4; i++) {
            if (heat[i] <= 0) continue;
            heat[i] += dt; hot[i] = heat[i] < 2 ? heat[i] / 2 * 0.5 : heat[i] < 6 ? 1 : 0;
            if (heat[i] > 6) { heat[i] = 0; hot[i] = 0; }
            if (hot[i] < 1) continue;
            const [bx, bz] = burners[i], x = bx * S, z = bz * S;
            for (const a of sim.actors) {
              if (a.state !== 'stand' || !a.grounded) continue;
              const p = a.ctrl.position;
              if (Math.hypot(p.x - x, p.z - z) < 1.7 * S && p.y < 1.6) { sim.knock(a, (sim.rng() - 0.5) * 6, 15, (sim.rng() - 0.5) * 6, null, 1.4, true); a.fire = 1.5; sim.fx('boom', p.x, 0.2, p.z, 1.2, 1); }
            }
            for (const ob of sim.objs) { const p = ob.body.position; if (!ob.heldBy && Math.hypot(p.x - x, p.z - z) < 1.7 * S && p.y < 1.2 && ob.body.velocity.y < 1) { ob.body.velocity.y = 9; ob.body.wakeUp(); } }
          }
          // the toaster pops out toast
          if (t > nextToast) {
            nextToast = t + 9 + sim.rng() * 6;
            if (sim.objs.filter(o => o.type === 'toast').length < 6) for (const s of [-0.5, 0.5]) sim.spawnObj('toast', s * S, 2, -17 * S, (sim.rng() - 0.5) * 6, 11 + sim.rng() * 3, (sim.rng() - 0.5) * 6, { life: 30 });
            sim.fx('pad', 0, 1.8, -17 * S);
          }
        },
        state: () => [px, ...hot],
        apply(s) { px = s[0]; for (let i = 0; i < 4; i++) hot[i] = s[1 + i]; placePin(0); },
        frame(dt, t, view) {
          rings.forEach((m, i) => {
            m.material.emissiveIntensity = hot[i] >= 1 ? 2.2 + Math.sin(t * 20) * 0.3 : hot[i] * 2;
            if (hot[i] >= 1 && Math.random() < 0.4) { const [bx, bz] = burners[i]; view.fx.smoke(bx * S + (Math.random() - 0.5) * 3, 0.3, bz * S + (Math.random() - 0.5) * 3, 0.5, '#ffffff', 1.2, [0, 2.5, 0]); }
          });
          view.fx.ambientDust(t);
        },
      };
      return inst;
    },
  },
  // ---------------------------------------------------------------- PINBALL
  pinball: {
    name: 'Pinball Palace', icon: '🕹️', scale: 1.4, desc: 'A giant pinball table. Flippers fling you up the table, bumpers bounce you away and the steel ball flattens anyone in its path. Mind the drain!',
    theme: { skyTop: '#12052a', skyBot: '#3a0f5c', fog: '#24103f', fogNear: 60, fogFar: 220, sun: '#ffe0ff', sunI: 2.0, hemiSky: '#b18cff', hemiGround: '#2a1240', hemiI: 1.1, sunDir: [0.2, 1, 0.5], ambient: 'dust', stars: true },
    build(B) {
      const S = B.s, W = 11;
      const felt = { color: '#1f5fbf', tex: 'noise', texScale: 0, rough: 0.55 }, felt2 = { color: '#2a74dc', tex: 'noise', texScale: 0, rough: 0.55 };
      const rail = { color: '#c9ced6', metal: 0.8, rough: 0.25 };
      // the playfield (z from -16 to 12) crumbles from the edges; the middle holds
      slabRect(B, 0, -2, 2 * W, 28, 6, 7, 0, 1, felt, felt2, (x, z) => Math.abs(x) < 4 && Math.abs(z + 2) < 5);
      // two inlanes lead down to the flippers; the gap between them is the drain
      for (const s of [-1, 1]) slab(B, 7.2, 1, 3.4, s * 7.4, 0, 13.7, felt2);
      // rails along the sides and the top (thrown hard enough, you fly right over them)
      for (const s of [-1, 1]) B.box(0.6, 1.3, 31.6, s * (W + 0.3), 0.65, -0.4, rail);
      B.box(2 * W + 1.2, 1.3, 0.6, 0, 0.65, -16.3, rail);
      for (const s of [-1, 1]) B.box(4.6, 1.3, 0.6, s * (W - 1.6), 0.65, -14.6, { ...rail, ry: s * 0.785 });
      // pop bumpers
      const BUMP = [[-4.2, -7.5], [4.2, -7.5], [0, -11.5]], caps = [];
      for (const [x, z] of BUMP) {
        B.cyl(1.3, 1.4, 1.1, x, 0.55, z, { color: '#e8e8f0', metal: 0.5, rough: 0.3 });
        if (B.vis) { const m = B.cyl(1.15, 1.15, 0.25, x, 1.2, z, { color: '#ff3fa4', emissive: '#ff3fa4', ei: 1.2, noPhys: true }).mesh; m.material = m.material.clone(); B.mats['bump' + x + z] = m.material; caps.push(m); }
      }
      // drop targets and lane posts (smash them)
      for (let i = 0; i < 3; i++) {
        B.box(1.2, 1.4, 0.4, -9 + i * 1.5, 0.7, -10, { color: '#ffd32a', emissive: '#ffb300', ei: 0.6, brk: 15 });
        B.box(1.2, 1.4, 0.4, 6 + i * 1.5, 0.7, -10, { color: '#00e5ff', emissive: '#00b8d4', ei: 0.6, brk: 15 });
      }
      for (const [x, z] of [[-6, 4], [6, 4], [0, 8]]) B.cyl(0.35, 0.35, 1.4, x, 0.7, z, { color: '#ffffff', emissive: '#7ff5ff', ei: 0.5, brk: 12 });
      // rollover lanes at the top of the table: three steel dividers with glowing tips
      for (const x of [-2.4, 0, 2.4]) wall(B, x, -15.8, x, -13.7, 0, 1.0, { mat: rail, hp: 30, t: 0.35, seg: 2.1, deco: (x2, z2, top) => [B.sphere(0.22, x2, top + 0.1, z2 + 1.0, { color: '#ffffff', emissive: '#ffd32a', ei: 1.4, noPhys: true })] });
      const lights = [];
      if (B.vis) {
        // the cabinet under the table, legs, and the backbox with its glowing score panel
        B.box(2 * W + 1.4, 6, 32, 0, -3.9, -0.4, { color: '#2b1846', tex: 'stripes', noPhys: true, cast: false });
        for (const [x, z] of [[-10, -14], [10, -14], [-10, 13], [10, 13]]) B.box(1, 30, 1, x, -22, z, { color: '#1a1a1a', metal: 0.6, noPhys: true, cast: false });
        B.box(2 * W + 1.4, 11, 1.4, 0, 5.5, -17.5, { color: '#2b1846', noPhys: true });
        B.box(18, 5, 0.3, 0, 6.5, -16.7, { color: '#ff3fa4', tex: 'windows', emissive: '#ff6fc8', ei: 1.4, noPhys: true });
        B.box(18, 0.6, 0.35, 0, 3.4, -16.7, { color: '#ffd32a', emissive: '#ffd32a', ei: 2, noPhys: true });
        // blinking lights along the rails
        for (let i = 0; i < 18; i++) {
          const s = i % 2 ? 1 : -1, z = -15 + Math.floor(i / 2) * 3.3;
          const m = B.sphere(0.25, s * (W + 0.3), 1.45, z, { color: '#ffffff', emissive: i % 3 ? '#00e5ff' : '#ffd32a', ei: 1.5, noPhys: true }).mesh;
          m.material = m.material.clone(); B.mats['pl' + i] = m.material; lights.push(m);
        }
        B.box(500, 1, 500, 0, -52, 0, { color: '#140a24', tex: 'checker', rep: [80, 80], noPhys: true, cast: false });
      }
      // flippers: swing up every few seconds (and when the ball comes) and fling whoever is on them up the table
      const FL = 4.4, FP = [[-7.6, 13.2], [7.6, 13.2]];
      const flips = FP.map(([x, z]) => B.box(FL, 0.7, 1.0, x, 0.37, z, { kin: true, color: '#f5f6fa', metal: 0.3, rough: 0.3 }));
      const fu = [0, 0], fT = [-9, -9], nextFlip = [6, 8], fired = [new Set(), new Set()];
      const fq = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0);
      const flipDir = (i) => { const side = i ? 1 : -1, th = 0.5 - fu[i] * 0.85; return [-side * Math.cos(th), Math.sin(th)]; };
      const placeFlip = (i, dt) => {
        const [dx, dz] = flipDir(i), cx = FP[i][0] * S + dx * FL * S / 2, cz = FP[i][1] * S + dz * FL * S / 2, f = flips[i];
        fq.setFromAxisAngle(Y, Math.atan2(-dz, dx));
        if (f.body) { if (dt) driveKinematic(f.body, cx, 0.37, cz, fq.x, fq.y, fq.z, fq.w, dt); else { f.body.position.set(cx, 0.37, cz); f.body.quaternion.set(fq.x, fq.y, fq.z, fq.w); } }
        if (f.mesh) { f.mesh.position.set(cx, 0.37, cz); f.mesh.quaternion.copy(fq); }
      };
      const fireFlip = (i, t) => { if (t - fT[i] > 0.8) { fT[i] = t; fired[i].clear(); } };
      const flipU = (i, t) => { const e = t - fT[i]; return e < 0.09 ? e / 0.09 : e < 0.45 ? 1 : e < 0.75 ? 1 - (e - 0.45) / 0.3 : 0; };
      const inFlip = (i, x, z, w = 1) => { const [dx, dz] = flipDir(i), rx = x - FP[i][0] * S, rz = z - FP[i][1] * S, al = rx * dx + rz * dz; return al > -0.8 && al < FL * S + 0.8 && Math.abs(-rx * dz + rz * dx) < w * S; };
      placeFlip(0, 0); placeFlip(1, 0);
      // the steel ball: rolls around the table on its own, bounces off the bumpers and gets flipped back up
      const BR = 1.6;
      const ball = B.sphere(BR, 0, -60, 0, { kin: true, color: '#dfe6ee', metal: 0.95, rough: 0.12, ud: { hazard: 16 } });
      let bx = 0, bz = 0, by = -60, vx = 0, vz = 0, live = 0, nextBall = 16, told = 0, jump = 1;
      const flash = [0, 0, 0], bcd = new Map(), bq = new THREE.Quaternion(), bqa = new THREE.Quaternion(), rax = new THREE.Vector3();
      const placeBall = (dt) => {
        if (ball.body) { if (dt && !jump) driveKinematic(ball.body, bx, by, bz, 0, 0, 0, 1, dt); else { ball.body.position.set(bx, by, bz); ball.body.velocity.set(0, 0, 0); } }
        jump = 0;
        if (ball.mesh) { ball.mesh.position.set(bx, by, bz); ball.mesh.quaternion.copy(bq); }
      };
      placeBall(0);
      const inst = {
        spawns: ring(8, 5, 0.1, 0.3).map(p => [p[0], p[1], p[2] - 2]),
        hills: [[0, 0, -2, 2.6], [-7, 0, -13, 2.2], [7, 0, -13, 2.2], [0, 0, 8, 2.2]],
        cps: [[-8, 0, -12, 2.5], [8, 0, -12, 2.5], [8, 0, 8, 2.5], [-8, 0, 8, 2.5]],
        objects: [['bowling', 2, 0.6, 2], ['bowling', -6, 0.6, 4], ['beach', 5, 0.8, 5], ['crate', -2, 0.6, -4], ['tnt', 8, 0.6, 2], ['tnt', -8, 0.6, -2], ['banana', 0, 0.3, 6], ['duck', -3, 0.6, 8]],
        center: [0, -2], bound: 70, cause: 'fall', killY: () => -10,
        danger(x, y, z) {
          // step out of the steel ball's way
          if (live) { const dx = x - bx, dz = z - bz, d = Math.hypot(dx, dz); if (d < 9 && vx * dx + vz * dz > 0) { const s = Math.hypot(vx, vz) || 1, px = -vz / s, pz = vx / s, side = dx * px + dz * pz >= 0 ? 1 : -1; return [x + px * side * 5, z + pz * side * 5]; } }
          return null;
        },
        update(dt, t, sim) {
          // flippers
          for (let i = 0; i < 2; i++) {
            if (t > nextFlip[i]) { nextFlip[i] = t + 2.5 + sim.rng() * 3; fireFlip(i, t); }
            fu[i] = flipU(i, t); placeFlip(i, dt);
            if (t - fT[i] > 0.2) continue;
            const side = i ? 1 : -1;
            for (const a of sim.actors) {
              if ((a.state !== 'stand' && a.state !== 'rag') || a.heldBy || fired[i].has(a)) continue;
              const p = a.state === 'stand' ? a.ctrl.position : a.parts[1].position;
              if (p.y > 3 || !inFlip(i, p.x, p.z)) continue;
              fired[i].add(a);
              sim.knock(a, -side * 5 + (sim.rng() - 0.5) * 4, 11, -21 - sim.rng() * 5, null, 1.3, true);
            }
            for (const ob of sim.objs) { const p = ob.body.position; if (!ob.heldBy && !fired[i].has(ob) && p.y < 3 && inFlip(i, p.x, p.z)) { fired[i].add(ob); ob.body.velocity.set(-side * 4, 10, -22); ob.body.wakeUp(); } }
          }
          // bumpers: anyone who touches one gets bounced away
          for (let i = 0; i < 3; i++) {
            const x = BUMP[i][0] * S, z = BUMP[i][1] * S, R = 1.4 * S + 0.6;
            flash[i] = Math.max(0, flash[i] - dt * 3);
            for (const a of sim.actors) {
              if ((a.state !== 'stand' && a.state !== 'rag') || a.heldBy || (bcd.get(a) || 0) > t) continue;
              const p = sim.chestPos(a), dx = p.x - x, dz = p.z - z, d = Math.hypot(dx, dz);
              if (d > R || p.y > 3) continue;
              bcd.set(a, t + 0.6); flash[i] = 1;
              sim.knock(a, dx / (d || 1) * 17, 6, dz / (d || 1) * 17, null, 1.0, true);
              sim.fx('pad', x, 1.4, z);
            }
            for (const ob of sim.objs) { const p = ob.body.position, dx = p.x - x, dz = p.z - z, d = Math.hypot(dx, dz); if (!ob.heldBy && d < R && p.y < 3 && (bcd.get(ob) || 0) < t) { bcd.set(ob, t + 0.4); ob.body.velocity.set(dx / (d || 1) * 15, 5, dz / (d || 1) * 15); ob.body.wakeUp(); flash[i] = 1; } }
          }
          // the ball
          if (!live && t > nextBall) {
            live = 1; jump = 1; bx = 9.4 * S; bz = 11 * S; by = BR; vx = -2; vz = -30;
            sim.fx('pad', bx, 0.3, bz);
            if (!told) { told = 1; sim.announce('🎱 BALL IN PLAY!', 'Dodge the giant pinball!'); }
          }
          if (live) {
            vz += 9 * dt; // the table tilts toward the drain
            const sp = Math.hypot(vx, vz); if (sp > 30) { vx *= 30 / sp; vz *= 30 / sp; }
            bx += vx * dt; bz += vz * dt;
            const xm = W * S - BR;
            if (bx > xm) { bx = xm; vx = -Math.abs(vx) * 0.85; } else if (bx < -xm) { bx = -xm; vx = Math.abs(vx) * 0.85; }
            if (bz < -16 * S + BR) { bz = -16 * S + BR; vz = Math.abs(vz) * 0.8; vx += bx > 0 ? -6 : 6; }
            // the angled top corners
            const pen = Math.abs(bx) - bz - (24 * S - BR * 1.414);
            if (pen > 0) { const nx = -Math.sign(bx) * 0.707, nz = 0.707, vn = vx * nx + vz * nz; if (vn < 0) { vx -= 2 * vn * nx; vz -= 2 * vn * nz; } bx += nx * pen / 1.414; bz += nz * pen / 1.414; }
            for (let i = 0; i < 3; i++) {
              const x = BUMP[i][0] * S, z = BUMP[i][1] * S, rr = 1.4 * S + BR, dx = bx - x, dz = bz - z, d = Math.hypot(dx, dz);
              if (d >= rr || d < 0.01) continue;
              const nx = dx / d, nz = dz / d, vn = vx * nx + vz * nz;
              bx = x + nx * rr; bz = z + nz * rr;
              if (vn < 0) { vx -= 2 * vn * nx; vz -= 2 * vn * nz; }
              const s2 = Math.hypot(vx, vz) || 1, k = Math.max(s2, 18) / s2; vx *= k; vz *= k; flash[i] = 1; sim.fx('pad', x, 1.4, z);
            }
            // a good player flips it back up (most of the time)
            for (let i = 0; i < 2; i++) if (bz > 10.5 * S && inFlip(i, bx, bz, 1.6)) {
              if (t - fT[i] > 0.8 && sim.rng() < 0.88) fireFlip(i, t);
              if (t - fT[i] < 0.25 && vz > -5) { vz = -(24 + sim.rng() * 8); vx = (i ? -1 : 1) * (2 + sim.rng() * 8); }
            }
            if (bz > 16.5 * S) { live = 0; by = -60; jump = 1; nextBall = t + 6 + sim.rng() * 5; }
            // it smashes whatever is in its way (and bowls people over even if a contact is missed)
            for (const e of sim.brk) if (!e.dead && !e.floor && Math.abs(e.x - bx) < e.he[0] + BR && Math.abs(e.z - bz) < e.he[2] + BR && e.y - e.he[1] < BR * 2) sim.breakPiece(e);
            for (const a of sim.actors) {
              if (a.state !== 'stand' || a.heldBy) continue;
              const p = a.ctrl.position, dx = p.x - bx, dz = p.z - bz, d = Math.hypot(dx, dz);
              if (d < BR + 0.55 && p.y < 3.4) sim.knock(a, vx * 0.6 + dx / (d || 1) * 8, 8, vz * 0.6 + dz / (d || 1) * 8, null, 1.8, true);
            }
          }
          placeBall(dt);
        },
        state: () => [bx, by, bz, fu[0], fu[1], flash[0], flash[1], flash[2]],
        apply(s) {
          // roll the ball mesh by how far it moved
          const dx = s[0] - bx, dz = s[2] - bz, d = Math.hypot(dx, dz);
          if (d > 0.001 && d < 5) { rax.set(dz / d, 0, -dx / d); bqa.setFromAxisAngle(rax, d / BR); bq.premultiply(bqa); }
          bx = s[0]; by = s[1]; bz = s[2]; fu[0] = s[3]; fu[1] = s[4]; flash[0] = s[5]; flash[1] = s[6]; flash[2] = s[7];
          placeFlip(0, 0); placeFlip(1, 0); placeBall(0);
        },
        frame(dt, t, view) {
          caps.forEach((m, i) => { m.material.emissiveIntensity = 1.2 + flash[i] * 3; });
          lights.forEach((m, i) => { m.material.emissiveIntensity = (Math.sin(t * 6 - i * 0.7) > 0.3 ? 2.2 : 0.3); });
          if (by > 0 && Math.random() < 0.5) view.fx.sparks(bx, 0.1, bz, 1, '#ffffff', 2, 0.25, 0.1, 0);
          view.fx.ambientDust(t);
        },
      };
      return inst;
    },
  },

  // ---------------------------------------------------------------- JUNGLE TEMPLE
  temple: {
    name: 'Jungle Temple', icon: '🛕', scale: 1.4, desc: 'Ancient ruins above a jungle river. Dodge the rolling boulder, time the swinging logs and climb the altar.',
    theme: { skyTop: '#7fc4e8', skyBot: '#e4f3d2', fog: '#b9d6a6', fogNear: 50, fogFar: 200, sun: '#fff2c2', sunI: 2.4, hemiSky: '#d4f0cf', hemiGround: '#2f4a22', hemiI: 1.0, sunDir: [0.5, 1, 0.2], ambient: 'leaves' },
    build(B) {
      const S = B.s;
      const st = { color: '#a39a84', tex: 'rock', texScale: 0, rough: 0.95 }, st2 = { color: '#8f8873', tex: 'rock', texScale: 0, rough: 0.95 }, moss = { color: '#6f8a4e', tex: 'rock', texScale: 0, rough: 1 };
      const plank = { color: '#9b6b3d', tex: 'planks', texScale: 0, hp: 25 };
      // the temple floor: a solid middle, stone slabs around it that crumble
      B.box(13, 2, 13, 0, -1, 0, st);
      slabGrid(B, 13, 3.25, 6.5, 0, 1, st, st2);
      // the stepped altar
      B.box(7, 1.2, 7, 0, 0.6, 0, moss);
      B.box(3.6, 1.2, 3.6, 0, 1.8, 0, st);
      // pillars, carved blocks and stone heads (all breakable)
      for (const [x, z] of [[-9.5, -9.5], [9.5, -9.5], [-9.5, 9.5], [9.5, 9.5]]) B.cyl(0.8, 0.9, 4.5, x, 2.25, z, { ...st, brk: 45 });
      B.box(1.4, 1.4, 1.4, 6, 0.7, -9, { ...moss, brk: 25 });
      B.box(1.4, 1.4, 1.4, -10, 0.7, 4, { ...moss, brk: 25 });
      for (const [x, z, ry] of [[-11, -1, PI / 2], [11, -5, -PI / 2]]) B.box(2, 2.4, 1.8, x, 1.2, z, { color: '#7f7a68', tex: 'rock', texScale: 0, brk: 50, ry });
      // east: a rope bridge of planks to the shrine island (with a golden idol)
      for (let i = 0; i < 6; i++) slab(B, 1.25, 0.3, 2.8, 13.7 + i * 1.33, 0, 0, i % 2 ? { ...plank, color: '#8a5d34' } : plank);
      slabRect(B, 26, 0, 10, 10, 3, 3, 0, 1, st2, moss, (x, z) => Math.abs(x - 26) < 1.7 && Math.abs(z) < 1.7);
      B.box(1.4, 1.6, 1.4, 28.5, 0.8, -3, { color: '#e1b33b', metal: 0.7, rough: 0.3, brk: 30 });
      // west: a fallen tree trunk to the overgrown ruin
      slab(B, 6.2, 0.9, 1.6, -16.1, 0.02, 3, { color: '#6b4a2b', tex: 'planks', texScale: 0, hp: 40 });
      slabRect(B, -23.5, 3, 9, 9, 3, 3, 0, 1, moss, st);
      // crumbling ruin walls round both islands (gaps where they've fallen in) and a stone arch where each crossing lands
      {
        const ruin = { color: '#8f8873', tex: 'rock', texScale: 0, rough: 0.95 }, H = (i) => [2.2, 1.5, 0.9, 1.9, 1.2][i % 5];
        const vine = (x, z, top, ry, len) => [B.box(len * 0.6, 0.5, 0.7 / S, x, top - 0.2, z, { color: '#4f7a34', rough: 1, noPhys: true, ry })];
        const R = (x0, z0, x1, z1, skip) => wall(B, x0, z0, x1, z1, 0, H, { mat: ruin, hp: 45, t: 0.6, seg: 2.2, skip, deco: vine });
        R(21.6, -4.6, 30.4, -4.6, [1]); R(21.6, 4.6, 30.4, 4.6, [2]); R(30.6, -4.2, 30.6, 4.2, [1]);
        R(-27.6, -1.1, -19.4, -1.1, [2]); R(-27.6, -0.7, -27.6, 7.1, [1]); R(-27.2, 7.1, -19.4, 7.1, [1]);
        const arc = { mat: ruin, hp: 60, beamMat: { ...ruin, color: '#7f7a68' } };
        arch(B, 21.9, 0, 'z', 3.2, 3.0, arc); arch(B, -19.7, 3, 'z', 2.4, 3.0, arc);
      }
      // the river below
      const wfn = water(B, -5, '#3f8f6f', 0.22);
      if (B.vis) {
        // rope rails and posts on the bridge
        for (const s of [-1, 1]) {
          B.cyl(0.05, 0.05, 8, 17, 1.1, s * 1.5, { rz: PI / 2, color: '#c9a66b', noPhys: true, seg: 5 });
          for (const x of [13.2, 20.8]) B.cyl(0.09, 0.09, 1.4, x, 0.6, s * 1.5, { color: '#6b4a2b', noPhys: true, seg: 6 });
        }
        // the cliffs the ruins stand on
        B.box(26, 30, 26, 0, -16, 0, { color: '#6f6a58', tex: 'rock', noPhys: true, cast: false, rep: [6, 6], shell: true });
        B.box(10, 30, 10, 26, -16, 0, { color: '#6f6a58', tex: 'rock', noPhys: true, cast: false, rep: [3, 6], shell: true });
        B.box(9, 30, 9, -23.5, -16, 3, { color: '#6f6a58', tex: 'rock', noPhys: true, cast: false, rep: [3, 6], shell: true });
        // the river runs east-west between two jungle banks
        for (const s of [-1, 1]) B.box(420 / S, 6, 130 / S, 0, -6.5, s * 118 / S, { color: '#3f6b2c', tex: 'noise', noPhys: true, cast: false, rep: [40, 12] });
        for (let i = 0; i < 70; i++) {
          const side = i % 2 ? 1 : -1, x = ((i * 37) % 180 - 90) / S, z = side * (58 + ((i * 53) % 40)) / S, h = 9 + (i % 5) * 2.5, g = (i * 7) % 3;
          B.cyl(0.18, 0.28, h + 4, x, -3.5 + (h + 4) / 2 - 0.5, z, { color: '#4a3220', noPhys: true, cast: false, seg: 6 });
          B.sphere(3.4 + g, x, h, z, { ico: 1, flat: true, color: ['#3f7d34', '#4f8f3a', '#2f6b2a'][g], noPhys: true, cast: false });
          B.sphere(2.4 + g * 0.6, x + 1.6 / S, h - 1.4, z - 1.2 / S, { ico: 1, flat: true, color: ['#4f8f3a', '#3f7d34', '#5c9c44'][g], noPhys: true, cast: false });
        }
        // a few trees on rocks in the river, near the ruins
        for (const [x, z] of [[-9, 21], [14, -19], [-30, -14], [34, 13], [20, 22]]) {
          B.cyl(1.2, 1.6, 6, x, -5, z, { color: '#59584a', tex: 'rock', noPhys: true, cast: false, seg: 8 });
          B.cyl(0.18, 0.28, 12, x, 3, z, { color: '#4a3220', noPhys: true, cast: false, seg: 6 });
          B.sphere(4, x, 9, z, { ico: 1, flat: true, color: '#3f7d34', noPhys: true, cast: false });
        }
      }
      // swinging logs: one sweeps across the rope bridge, one across the north side of the temple
      const PY = 11, LR = 9.5;
      const LOGS = [{ px: 17, pz: 0, along: 'z', ph: 0, sp: 1.35 }, { px: 0, pz: -10.5, along: 'x', ph: 1.7, sp: 1.15 }];
      for (const L of LOGS) {
        L.a = 0; L.m = B.cyl(0.75, 0.75, 4.5, L.px, 1.5, L.pz, { kin: true, ...(L.along === 'z' ? { rz: PI / 2 } : { rx: PI / 2 }), color: '#7a5532', tex: 'planks', texScale: 0, ud: { hazard: 13 }, seg: 10 });
        const q = L.m.body ? L.m.body.quaternion : L.m.mesh.quaternion;
        L.q0 = new THREE.Quaternion(q.x, q.y, q.z, q.w);
        if (B.vis) {
          L.rope = B.cyl(0.07, 0.07, LR, L.px, PY - LR / 2, L.pz, { color: '#c9a66b', noPhys: true, seg: 5 }).mesh;
          // the frame it hangs from
          const o = L.along === 'z' ? [3.8, 0] : [0, 3.8];
          for (const s of [-1, 1]) B.cyl(0.25, 0.3, PY + 1, L.px + s * o[0], (PY + 1) / 2 - 0.5, L.pz + s * o[1], { color: '#5b3d22', noPhys: true, seg: 8 });
          B.box(L.along === 'z' ? 8 : 0.5, 0.5, L.along === 'z' ? 0.5 : 8, L.px, PY + 0.2, L.pz, { color: '#5b3d22', noPhys: true });
        }
      }
      const lq = new THREE.Quaternion(), X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1), up = new THREE.Vector3(0, 1, 0), tv = new THREE.Vector3();
      const logPos = (L) => { const px = L.px * S, pz = L.pz * S, h = PY - LR * Math.cos(L.a), o = LR * Math.sin(L.a); return L.along === 'z' ? [px, h, pz + o] : [px + o, h, pz]; };
      const placeLog = (L, dt) => {
        const [x, y, z] = logPos(L);
        lq.setFromAxisAngle(L.along === 'z' ? X : Z, L.along === 'z' ? -L.a : L.a).multiply(L.q0);
        if (L.m.body) { if (dt) driveKinematic(L.m.body, x, y, z, lq.x, lq.y, lq.z, lq.w, dt); else { L.m.body.position.set(x, y, z); L.m.body.quaternion.set(lq.x, lq.y, lq.z, lq.w); } }
        if (L.m.mesh) { L.m.mesh.position.set(x, y, z); L.m.mesh.quaternion.copy(lq); }
        if (L.rope) { const px = L.px * S, pz = L.pz * S; L.rope.position.set((px + x) / 2, (PY + y) / 2, (pz + z) / 2); L.rope.quaternion.setFromUnitVectors(up, tv.set(px - x, PY - y, pz - z).normalize()); }
      };
      LOGS.forEach(L => placeLog(L, 0));
      // the boulder: every so often it rolls the length of the temple down one of four lanes
      const BRAD = 2.0, LANES = [[1, 0, 9.5], [-1, 0, -9.5], [0, 1, -9.5], [0, -1, 9.5]];
      const boulder = B.sphere(BRAD, 0, -60, 0, { kin: true, color: '#8d8272', tex: 'rock', ico: 1, flat: true, ud: { hazard: 17 } });
      let bl = 0, bp = -40, bOn = 0, warnT = 0, nextB = 18, jump = 1, rolling = 0, cbx = 0, cbz = 0;
      const bq = new THREE.Quaternion(), bqa = new THREE.Quaternion(), rax = new THREE.Vector3(), lcd = new Map();
      const bPos = () => { const [dx, dz, off] = LANES[bl]; return dx ? [dx * bp, off * S] : [off * S, dz * bp]; };
      const placeBoulder = (dt) => {
        const [x, z] = bPos(), y = rolling ? BRAD : -60;
        if (boulder.body) { if (dt && !jump) driveKinematic(boulder.body, x, y, z, 0, 0, 0, 1, dt); else { boulder.body.position.set(x, y, z); boulder.body.velocity.set(0, 0, 0); } }
        jump = 0;
        if (boulder.mesh) { boulder.mesh.position.set(x, y, z); boulder.mesh.quaternion.copy(bq); }
      };
      placeBoulder(0);
      const inst = {
        spawns: ring(8, 5.2, 0.1, 0.4),
        hills: [[0, 2.4, 0, 1.8], [26, 0, 2, 2.4], [-23.5, 0, 3, 2.2], [0, 0, 10, 2.4]],
        cps: [[0, 0, -10, 2.5], [26, 0, 0, 2.5], [0, 0, 10, 2.5], [-23.5, 0, 3, 2.4]],
        objects: [['crate', 4, 0.6, -9], ['crate', -4, 0.6, 9], ['tnt', 10, 0.6, 2], ['tnt', -24, 0.6, 3], ['banana', 2, 0.3, 8], ['bowling', -8, 0.6, -3], ['beach', 26, 0.8, 2], ['duck', 8, 0.6, 6], ['fish', 25, 0.6, -2]],
        center: [0, 0], bound: 70, cause: 'water', killY: () => -4.5,
        danger(x, y, z) {
          if (bOn) {
            const [ldx, ldz, off] = LANES[bl], [bx, bz] = bPos(), perp = ldx ? z - off * S : x - off * S, along = ldx ? (x - bx) * ldx : (z - bz) * ldz;
            if (Math.abs(perp) < BRAD + 2 && along > -3 && along < 22) { const s = perp >= 0 ? 1 : -1; return ldx ? [x, z + s * 6] : [x + s * 6, z]; }
          }
          for (const L of LOGS) { const [lx, ly, lz] = logPos(L); if (ly < 3.5 && Math.hypot(x - lx, z - lz) < 4.5) return [x + (x - lx) * 1.5, z + (z - lz) * 1.5]; }
          return null;
        },
        update(dt, t, sim) {
          // logs
          for (const L of LOGS) {
            const a0 = L.a; L.a = Math.sin(t * L.sp + L.ph); placeLog(L, dt);
            const [lx, ly, lz] = logPos(L), w = (L.a - a0) / (dt || 1);
            if (ly > 3.2 || Math.abs(w) < 0.4) continue;
            for (const a of sim.actors) {
              if (a.state !== 'stand' || a.heldBy || (lcd.get(a) || 0) > t) continue;
              const p = a.ctrl.position, ax = L.along === 'z' ? Math.abs(p.x - lx) : Math.abs(p.z - lz), bd = L.along === 'z' ? Math.abs(p.z - lz) : Math.abs(p.x - lx);
              if (ax < 2.4 * S && bd < 1.3 && Math.abs(p.y - ly) < 1.8) {
                lcd.set(a, t + 0.8); const s = Math.sign(w);
                sim.knock(a, L.along === 'x' ? s * 15 : 0, 7, L.along === 'z' ? s * 15 : 0, null, 1.6, true);
              }
            }
          }
          // boulder
          if (!bOn && t > nextB) { bOn = 1; bl = Math.floor(sim.rng() * 4); bp = -34 * S; warnT = t + 1.4; jump = 1; sim.announce('🪨 BOULDER!', 'Get out of its way!'); }
          rolling = bOn && t > warnT ? 1 : 0;
          if (rolling) {
            bp += 13 * dt;
            if (bp > 34 * S) { bOn = 0; rolling = 0; jump = 1; nextB = t + 13 + sim.rng() * 7; }
            const [bx, bz] = bPos(), [ldx, ldz] = LANES[bl];
            for (const e of sim.brk) if (!e.dead && !e.floor && Math.abs(e.x - bx) < e.he[0] + BRAD && Math.abs(e.z - bz) < e.he[2] + BRAD && e.y - e.he[1] < BRAD * 1.5) sim.breakPiece(e);
            for (const a of sim.actors) {
              if (a.state !== 'stand' || a.heldBy) continue;
              const p = a.ctrl.position, dx = p.x - bx, dz = p.z - bz, d = Math.hypot(dx, dz);
              if (d < BRAD + 0.6 && p.y < 4) sim.knock(a, ldx * 14 + dx / (d || 1) * 6, 8, ldz * 14 + dz / (d || 1) * 6, null, 1.8, true);
            }
          }
          placeBoulder(dt);
        },
        state: () => [bp, bl, rolling, bOn && !rolling ? 1 : 0, LOGS[0].a, LOGS[1].a],
        apply(s) {
          const was = rolling; bp = s[0]; bl = Math.round(s[1]); rolling = s[2] > 0.5 ? 1 : 0; bOn = rolling || s[3] > 0.5 ? 1 : 0;
          const [x, z] = bPos(), d = Math.hypot(x - cbx, z - cbz);
          if (was && rolling && d > 0.001 && d < 5) { rax.set((z - cbz) / d, 0, -(x - cbx) / d); bqa.setFromAxisAngle(rax, d / BRAD); bq.premultiply(bqa); }
          cbx = x; cbz = z; LOGS[0].a = s[4]; LOGS[1].a = s[5];
          LOGS.forEach(L => placeLog(L, 0)); placeBoulder(0);
        },
        frame(dt, t, view) {
          wfn(t);
          // rumble and dust where the boulder is about to come from, then a dust trail behind it
          if (bOn && !rolling && Math.random() < 0.5) { const [dx, dz, off] = LANES[bl], e = 30 * S; view.fx.dust(dx ? -dx * e : off * S, 0.2, dx ? off * S : -dz * e, 3, 1.5); }
          if (rolling && Math.random() < 0.6) { const [x, z] = bPos(); view.fx.dust(x, 0.2, z, 2, 1.2); }
          view.fx.ambientLeaves(t);
        },
      };
      return inst;
    },
  },

  // ---------------------------------------------------------------- SKY CASTLE
  sky: {
    name: 'Sky Castle', icon: '🏰', scale: 1.4, desc: 'A castle in the clouds. Bounce to the cloud islands, cross the rainbow bridges and stay off the glowing rings when the thunderstorm rolls in.',
    theme: { skyTop: '#2f7fe0', skyBot: '#bfe0ff', fog: '#9fc8f2', fogNear: 90, fogFar: 330, sun: '#fff6e0', sunI: 2.3, hemiSky: '#d8ecff', hemiGround: '#6f7f9c', hemiI: 0.95, sunDir: [0.3, 1, 0.4], ambient: 'snow' /* bright scene: softer bloom */ },
    build(B) {
      const S = B.s;
      const st = { color: '#b8ab95', tex: 'rock', texScale: 0, rough: 0.9 }, st2 = { color: '#a89b85', tex: 'rock', texScale: 0, rough: 0.9 };
      const cloud = { color: '#f4f8ff', tex: 'noise', texScale: 0, rough: 1 }, cloud2 = { color: '#dfeafa', tex: 'noise', texScale: 0, rough: 1 };
      // the courtyard: a solid fountain in the middle, stone slabs around it
      B.box(4, 2, 4, 0, -1, 0, st);
      slabGrid(B, 10, 4, 2.5, 0, 1, st, st2, null, (x, z) => Math.max(Math.abs(x), Math.abs(z)) < 5); // the ring round the fountain stays: pads land you there
      B.cyl(1.6, 1.8, 0.8, 0, 0.4, 0, { color: '#bfc8d6', rough: 0.4, brk: 40 });
      B.sphere(0.8, 0, 1.6, 0, { ico: 0, color: '#8ff0ff', emissive: '#4fd8ff', ei: 1.4, rough: 0.1, brk: 20 });
      // low battlements with gaps (breakable) and four towers
      for (const s of [-1, 1]) for (const k of [-1, 1]) {
        B.box(0.6, 1, 5.5, s * 10.3, 0.5, k * 6.3, { ...st, brk: 35 });
        B.box(5.5, 1, 0.6, k * 6.3, 0.5, s * 10.3, { ...st, brk: 35 });
        B.cyl(1.6, 1.8, 8, s * 11.2, 1, k * 11.2, st);
        if (B.vis) { B.cyl(0.05, 2.2, 3, s * 11.2, 6.5, k * 11.2, { color: '#3b6fd8', noPhys: true }); B.box(0.08, 1.2, 0.9, s * 11.2, 8.9, k * 11.2 + 0.5 / S, { color: '#ff5e5e', noPhys: true }); }
      }
      // merlons along the battlements (they tumble off when the wall under them breaks) and gate arches over the rainbow bridges
      for (const s of [-1, 1]) for (const k of [-1, 1]) for (const u of [-1.9, 0, 1.9]) {
        piece(B, 15, [B.box(0.6, 0.6, 0.8, s * 10.3, 1.3, k * 6.3 + u, st)], s * 10.3, 1.3, k * 6.3 + u, 0.3, 0.3, 0.4, st.color);
        piece(B, 15, [B.box(0.8, 0.6, 0.6, k * 6.3 + u, 1.3, s * 10.3, st)], k * 6.3 + u, 1.3, s * 10.3, 0.4, 0.3, 0.3, st.color);
      }
      for (const s of [-1, 1]) arch(B, 0, s * 9.5, 'x', 5.4, 3.0, { mat: st, hp: 55, deco: (x, z, top) => [B.cyl(0.05, 0.05, 1.6, x, top + 0.8, z, { color: '#dddddd', noPhys: true }),
        B.box(1.0 / S, 0.6, 0.06 / S, x + 0.5 / S, top + 1.3, z, { color: '#3b6fd8', noPhys: true })] });
      // four cloud islands; the north and south ones have rainbow bridges, the others need a launch pad
      const CL = [[0, -19], [0, 19], [19, 0], [-19, 0]];
      for (const [cx, cz] of CL) slabRect(B, cx, cz, 8, 8, 2, 2, 0, 1, cloud, cloud2);
      const RB = ['#ff5e5e', '#ffb347', '#ffe66d', '#6ee7a0', '#5ab8ff', '#a78bfa'];
      for (const s of [-1, 1]) for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++)
        slab(B, 0.73, 0.4, 2.48, (i - 2.5) * 0.75, 0, s * (11.25 + j * 2.5), { color: RB[i], emissive: RB[i], ei: 0.3, rough: 0.5, hp: 25 });
      // aimed pads: [x, y, z, up speed, -, land x, land z]. The castle pads throw you onto the east and west islands;
      // every island has one on its outer side that throws you back to the middle of the castle
      const PADS = [[8.2, 0, 0, 15, 0, 18, 0], [-8.2, 0, 0, 15, 0, -18, 0],
        [21, 0, 0, 16, 0, 3, 0], [-21, 0, 0, 16, 0, -3, 0], [0, 0, 21, 16, 0, 0, 3], [0, 0, -21, 16, 0, 0, -3]];
      for (const p of PADS) pad(B, p[0], p[1], p[2], { to: [p[5], p[6]] });
      const storm = [];
      if (B.vis) {
        // puffy cloud edges, a sea of clouds below, the sun
        for (const [cx, cz] of CL) for (let i = 0; i < 10; i++) { const a = i / 10 * PI * 2; B.sphere(2.2 + (i % 3) * 0.6, cx + Math.sin(a) * 4.2, -0.9 - (i % 2) * 0.5, cz + Math.cos(a) * 4.2, { color: '#ffffff', rough: 1, noPhys: true, cast: false }); }
        for (let i = 0; i < 50; i++) { const a = i * 2.39996, r = (45 + (i % 9) * 13) / S; B.sphere(6 + (i % 4) * 3, Math.sin(a) * r, -26 - (i % 5) * 3, Math.cos(a) * r, { color: i % 3 ? '#ffffff' : '#e6f0ff', rough: 1, noPhys: true, cast: false, recv: false, scale: [1.6, 0.6, 1.2] }); }
        B.box(22, 6, 22, 0, -4.2, 0, { color: '#8c8170', tex: 'rock', noPhys: true, cast: false, rep: [6, 2], shell: true });
        B.cyl(11, 0.1, 16, 0, -15, 0, { color: '#7d7262', tex: 'rock', noPhys: true, cast: false, open: true }); // the island's underside, tapering down
        B.sphere(14, 120 / S, 90, -160 / S, { color: '#fff6c2', emissive: '#fff1a8', ei: 1.5, basic: true, noPhys: true, cast: false });
        // storm clouds that gather over the strike spots
        for (let i = 0; i < 3; i++) { const m = B.sphere(3.2, 0, -80, 0, { ico: 1, flat: true, color: '#4a5266', rough: 1, noPhys: true, cast: false, scale: [1.6, 0.7, 1.3] }).mesh; m.visible = false; storm.push(m); }
      }
      // the thunderstorm: three glowing rings appear near players, then lightning strikes each one
      const N = 3, sx = [0, 0, 0], sz = [0, 0, 0], sw = [0, 0, 0], hit = [0, 0, 0], seen = [0, 0, 0];
      let nextStorm = 16, stormOn = 0, stormT = 0;
      const strike = (i, sim) => {
        const x = sx[i], z = sz[i], gy = sim.groundAt(x, 12, z, 40) ?? 0;
        for (const a of sim.actors) {
          if (a.state !== 'stand' && a.state !== 'rag') continue;
          const p = sim.chestPos(a), dx = p.x - x, dz = p.z - z, d = Math.hypot(dx, dz);
          if (d < 3.4 && p.y < gy + 4) sim.knock(a, dx / (d || 1) * 12, 12, dz / (d || 1) * 12, null, 1.8, true);
        }
        sim.blastBreak(x, gy + 0.3, z, 2.6, 45, null, 0.5);
        sim.fx('boom', x, gy + 0.3, z, 1.1, 0);
      };
      const inst = {
        spawns: ring(8, 6.5, 0.1, 0.4),
        hills: [[0, 0, -6, 2.4], [0, 0, -18.4, 2.2], [0, 0, 18.4, 2.2], [18.4, 0, 0, 2.2]],
        cps: [[0, 0, -19, 2.6], [19, 0, 0, 2.6], [0, 0, 19, 2.6], [-19, 0, 0, 2.6]],
        objects: [['crate', 5, 0.6, 5], ['crate', -5, 0.6, -5], ['tnt', 6, 0.6, -6], ['tnt', -19, 0.6, 2], ['beach', -6, 0.8, 6], ['banana', 3, 0.3, -3], ['duck', 19, 0.6, 2], ['bowling', 0, 0.6, 18], ['anvil', 2, 0.6, -18]],
        center: [0, 0], bound: 70, cause: 'fall', killY: () => -14, pads: PADS,
        danger(x, y, z, sim) {
          // run out of the ring, but toward ground: straight away first, then turning until there's floor there
          for (let i = 0; i < N; i++) if (sw[i] > 0 && sw[i] <= 1) {
            const dx = x - sx[i], dz = z - sz[i], d = Math.hypot(dx, dz) || 1; if (d >= 4.5) continue;
            for (const an of [0, 0.7, -0.7, 1.4, -1.4, 2.1, -2.1]) {
              const c = Math.cos(an), s = Math.sin(an), ux = (dx * c - dz * s) / d, uz = (dz * c + dx * s) / d;
              const gy = sim?.groundAt ? sim.groundAt(x + ux * 6, y + 2, z + uz * 6, 6) : 0;
              if (gy != null && gy > y - 3) return [x + ux * 6, z + uz * 6];
            }
            return null; // nowhere safe to run: stay put and hope
          }
          return null;
        },
        update(dt, t, sim) {
          if (!stormOn && t > nextStorm) {
            stormOn = 1; stormT = t; sim.announce('⛈️ THUNDERSTORM!', 'Get off the glowing rings!');
            const pick = sim.actors.filter(a => a.state === 'stand');
            for (let i = 0; i < N; i++) {
              const a = pick.length ? pick[Math.floor(sim.rng() * pick.length)] : null;
              sx[i] = a ? a.ctrl.position.x + (sim.rng() - 0.5) * 3 : (sim.rng() - 0.5) * 20 * S;
              sz[i] = a ? a.ctrl.position.z + (sim.rng() - 0.5) * 3 : (sim.rng() - 0.5) * 20 * S;
              hit[i] = 0;
            }
          }
          if (!stormOn) return;
          const e = t - stormT;
          for (let i = 0; i < N; i++) {
            const k = (e - i * 0.5) / 1.6; // staggered, 1.6 s warning each
            if (k < 0) sw[i] = 0;
            else if (k < 1) sw[i] = Math.max(0.01, k);
            else if (!hit[i]) { hit[i] = 1; sw[i] = 2; strike(i, sim); }
            else if (k > 1.3) sw[i] = 0;
          }
          if (e > 0.5 * (N - 1) + 2.2) { stormOn = 0; nextStorm = t + 11 + sim.rng() * 6; sw.fill(0); }
        },
        state: () => [sx[0], sz[0], sw[0], sx[1], sz[1], sw[1], sx[2], sz[2], sw[2]],
        apply(s) { for (let i = 0; i < N; i++) { sx[i] = s[i * 3]; sz[i] = s[i * 3 + 1]; sw[i] = s[i * 3 + 2]; } },
        frame(dt, t, view) {
          for (let i = 0; i < N; i++) {
            const w = sw[i], m = storm[i];
            if (m) { m.visible = w > 0; if (w > 0) m.position.set(sx[i], 13 + Math.sin(t * 2 + i) * 0.3, sz[i]); }
            if (w > 0 && w <= 1.2 && Math.random() < 0.25) view.fx.ring(sx[i], 0.12, sz[i], 3.4, '#ffe14d', 0.3, 0.35 + 0.5 * Math.min(1, w));
            // the bolt: a jagged line from the storm cloud down to the ground
            if (w >= 1.5 && !seen[i]) {
              seen[i] = 1;
              let x = sx[i], z = sz[i];
              for (let y = 12.5; y > 0; y -= 0.5) { x += (Math.random() - 0.5) * 0.7; z += (Math.random() - 0.5) * 0.7; view.fx.trail(x, y, z, '#fff7a8', 0.6, 0.35); view.fx.trail(x, y, z, '#ffffff', 0.3, 0.3); }
              view.fx.sparks(sx[i], 0.3, sz[i], 24, '#fff7a8', 8, 0.5, 0.16, -6);
              view.app?.sfx?.play('crack', [sx[i], 0, sz[i]], 1);
            }
            if (w < 1.5) seen[i] = 0;
          }
        },
      };
      return inst;
    },
  },

  // ---------------------------------------------------------------- NEON DISCO
  disco: {
    name: 'Neon Disco', icon: '🪩', scale: 1.4, desc: 'A glowing dance floor in the night sky. When the music stops, every tile but one colour drops away, so get on the right one fast. Jump the lasers!',
    theme: { skyTop: '#090418', skyBot: '#2a0b45', fog: '#1a0830', fogNear: 70, fogFar: 260, sun: '#ffd6ff', sunI: 1.7, hemiSky: '#c39bff', hemiGround: '#2a1240', hemiI: 1.15, sunDir: [0.3, 1, 0.2], ambient: 'dust', stars: true },
    build(B) {
      const S = B.s, N = 6, TS = 3.5, H = N * TS / 2, LR = 14 * S; // 6×6 light-up tiles spanning ±10.5; the lasers reach 14 out
      const COLS = ['#ff3fa4', '#33e1ff', '#ffe14d', '#57ff7a'], CN = ['PINK', 'BLUE', 'YELLOW', 'GREEN'], CE = ['🩷', '💙', '💛', '💚'];
      // tile colour = (a·i + b·j + rot) mod 4: neighbours always differ and every 2×2 block holds all four colours,
      // so wherever you stand a safe tile is one step away
      const PAT = [[1, 2], [2, 1], [3, 2], [2, 3]];
      const colOf = (T, p) => (T.i * PAT[p >> 2][0] + T.j * PAT[p >> 2][1] + (p & 3)) % 4;
      const walk = { color: '#2b2140', tex: 'checker', texScale: 0, rough: 0.45, metal: 0.2 }, walk2 = { color: '#3a2d57', tex: 'checker', texScale: 0, rough: 0.45, metal: 0.2 };
      // the walkway round the floor crumbles; the stage on the north side never does
      slabGrid(B, 14, 3.5, H, 0, 1, walk, walk2, (x, z) => z < -H && Math.abs(x) < 7);
      B.box(14, 2, 7, 0, -1, -H - 3.5, { color: '#241a36', tex: 'planks', texScale: 0, rough: 0.6 });
      // DJ booth and two speakers on the stage (breakable)
      {
        const d = B.box(4.4, 1.2, 1.3, 0, 0.6, -15.6, { color: '#1b1b2b', metal: 0.5, rough: 0.4 });
        const f = B.box(4.0, 0.25, 0.05, 0, 0.9, -14.93, { color: '#ff3fa4', emissive: '#ff3fa4', ei: 1.6, noPhys: true });
        const t1 = B.cyl(0.5, 0.5, 0.08, -0.9, 1.24, -15.6, { color: '#111', noPhys: true }), t2 = B.cyl(0.5, 0.5, 0.08, 0.9, 1.24, -15.6, { color: '#111', noPhys: true });
        B.brkAdd(40, [d, f, t1, t2], { x: 0, y: 0.6, z: -15.6 * S, r: 2.5, vol: 6, he: [2.2 * S, 0.6, 0.65 * S], color: '#1b1b2b' });
        for (const s of [-1, 1]) {
          const b = B.box(1.7, 2.6, 1.5, s * 5.2, 1.3, -15.8, { color: '#15121f', rough: 0.7 });
          const c1 = B.cyl(0.42, 0.42, 0.06, s * 5.2, 1.9, -15.03, { color: '#3a3550', metal: 0.4, noPhys: true, rx: PI / 2 });
          const c2 = B.cyl(0.6, 0.6, 0.06, s * 5.2, 0.8, -15.03, { color: '#3a3550', metal: 0.4, noPhys: true, rx: PI / 2 });
          B.brkAdd(45, [b, c1, c2], { x: s * 5.2 * S, y: 1.3, z: -15.8 * S, r: 1.8, vol: 6, he: [0.85 * S, 1.3, 0.75 * S], color: '#15121f' });
        }
      }
      // neon pillars at the walkway corners and glass screens along its edges (they smash beautifully)
      {
        const neon = ['#ff3fa4', '#33e1ff', '#ffe14d', '#57ff7a'];
        [[12.25, -12.25], [-12.25, -12.25]].forEach(([x, z], i) => drum(B, x, 0, z, 0.55, 3.4, {
          mat: { color: '#1b1b2b', metal: 0.5, rough: 0.4 }, hp: 35,
          deco: (x2, top, z2) => [0.6, 1.5, 2.4].map(y => B.cyl(0.6 / S, 0.6 / S, 0.14, x2, y, z2, { color: neon[i], emissive: neon[i], ei: 2, noPhys: true }))
            .concat([B.sphere(0.45, x2, top + 0.3, z2, { color: neon[i], emissive: neon[i], ei: 2.2, noPhys: true })]),
        }));
        const glass = { color: '#bfe9ff', opacity: 0.35, rough: 0.05, metal: 0.1, emissive: '#3fa0ff', ei: 0.35 };
        const rim = (x, z, top, ry, len) => [B.box(len, 0.1, 0.2 / S, x, top + 0.05, z, { color: '#ff3fa4', emissive: '#ff3fa4', ei: 1.8, noPhys: true, ry })];
        for (const [x, z0, z1] of [[13.7, 3.4, 8.6], [13.7, -8.6, -3.4], [-13.7, -8.6, -3.4]]) wall(B, x, z0, x, z1, 0, 1.4, { mat: glass, hp: 12, t: 0.15, seg: 2.6, deco: rim });
      }
      // the light-up tiles: kinematic, so they can drop away and come back
      const tiles = [], mats = B.vis ? COLS.map(c => B.mat({ color: c, emissive: c, ei: 0.5, rough: 0.3, metal: 0.15 })) : null;
      for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
        const x = -H + TS * (i + 0.5), z = -H + TS * (j + 0.5);
        const m = B.box(TS - 0.1, 0.6, TS - 0.1, x, -0.3, z, { kin: true, ...(mats ? { material: mats[0] } : { color: COLS[0] }) });
        tiles.push({ i, j, x: x * S, z: z * S, m, y: 0, c: 0 });
      }
      const paint = (p) => { for (const T of tiles) { T.c = colOf(T, p); if (T.m.mesh) T.m.mesh.material = mats[T.c]; } };
      paint(0);
      let ball = null, beamMat = null, stars = null, wasDrop = 0;
      const beams = [], cones = [];
      if (B.vis) {
        // the stage: a glowing back wall, neon pillars, the mirror ball over the floor
        B.box(14, 6, 0.4, 0, 3, -17.3, { color: '#1d0f33', emissive: '#5a1890', ei: 0.5, noPhys: true });
        for (let k = 0; k < 5; k++) B.box(12.5 - k * 2.2, 0.12, 0.1, 0, 1.2 + k * 1.05, -17.08, { color: COLS[k % 4], emissive: COLS[k % 4], ei: 1.8, noPhys: true });
        for (const s of [-1, 1]) B.cyl(0.25, 0.25, 6, s * 6.6, 3, -17.2, { color: '#33e1ff', emissive: '#33e1ff', ei: 1.6, noPhys: true });
        B.cyl(0.04, 0.04, 12, 0, 21, 0, { color: '#888', noPhys: true, cast: false });
        ball = B.sphere(1.7, 0, 15, 0, { ico: 2, flat: true, color: '#e8e8f4', metal: 1, rough: 0.12, noPhys: true }).mesh;
        // two laser beams that sweep the floor (shown during a laser show)
        beamMat = new THREE.MeshBasicMaterial({ color: '#ff2a3a', transparent: true, opacity: 0.9 }); B.mats.discoBeam = beamMat;
        for (let k = 0; k < 2; k++) { const m = B.mesh(new THREE.BoxGeometry(2 * LR, 0.1, 0.1), { material: beamMat, noPhys: true, cast: false, recv: false }, 0, 0.5, 0); m.visible = false; beams.push(m); }
        // soft spotlight cones from the ceiling
        for (let k = 0; k < 4; k++) {
          const cm = new THREE.MeshBasicMaterial({ color: COLS[k], transparent: true, opacity: 0.07, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
          B.mats['discoCone' + k] = cm;
          cones.push(B.mesh(new THREE.ConeGeometry(4.2, 15, 20, 1, true), { material: cm, noPhys: true, cast: false, recv: false }, 0, 7.5, 0));
        }
        // a glowing grid far below, neon pyramids on the horizon, stars
        const gc = document.createElement('canvas'); gc.width = gc.height = 64; const g2 = gc.getContext('2d');
        g2.fillStyle = '#0b0216'; g2.fillRect(0, 0, 64, 64); g2.fillStyle = '#ff3fd0'; g2.fillRect(0, 0, 64, 3); g2.fillRect(0, 0, 3, 64);
        const gtx = new THREE.CanvasTexture(gc); gtx.wrapS = gtx.wrapT = THREE.RepeatWrapping; gtx.repeat.set(70, 70); gtx.colorSpace = THREE.SRGBColorSpace; B.tex.push(gtx);
        const gm = new THREE.MeshBasicMaterial({ map: gtx }); B.mats.discoGrid = gm;
        const gg = new THREE.PlaneGeometry(1000, 1000); gg.rotateX(-PI / 2);
        B.mesh(gg, { material: gm, noPhys: true, cast: false, recv: false }, 0, -40, 0);
        for (let i = 0; i < 9; i++) { const a = i / 9 * PI * 2 + 0.3, r = 330 / S; B.cyl(0, 30 + (i % 3) * 12, 40 + (i % 3) * 18, Math.sin(a) * r, -40 + (20 + (i % 3) * 9), Math.cos(a) * r, { seg: 4, color: '#16052a', emissive: COLS[i % 4], ei: 0.35, flat: true, noPhys: true, cast: false }); }
        // the frame under the floor (so the tiles drop out of something)
        B.box(21.2, 0.4, 21.2, 0, -1.1, 0, { color: '#120a1f', noPhys: true, cast: false, opacity: 0.6 });
        stars = starField(B);
      }
      // ---- the show: the music stops (all but one colour drop away) or a laser show starts
      let w = 0, safe = 0, pat = 0, dy = 0, lz = 0, lOn = 0, ev = 0, evT = 0, next = 13, warn = 3.2, lastEv = 2, lsp = 0.6;
      const lcd = new Map();
      const dropAt = (e) => e < 0 ? 0 : e < 0.6 ? -40 * (e / 0.6) ** 2 : e < 3 ? -40 : e < 4.2 ? -6 * (1 - (e - 3) / 1.2) : 0;
      const placeTiles = (dt) => {
        for (const T of tiles) {
          const y = T.c === safe ? 0 : dy, b = T.m.body;
          if (b) { if (dt && Math.abs(y - T.y) < 3) driveKinematic(b, T.x, y - 0.3, T.z, 0, 0, 0, 1, dt); else { b.position.set(T.x, y - 0.3, T.z); b.velocity.set(0, 0, 0); } }
          if (T.m.mesh) T.m.mesh.position.y = y - 0.3;
          T.y = y;
        }
      };
      const tileAt = (x, z) => {
        if (Math.abs(x) >= H * S || Math.abs(z) >= H * S) return null;
        const i = clamp(Math.floor((x / S + H) / TS), 0, N - 1), j = clamp(Math.floor((z / S + H) / TS), 0, N - 1);
        return tiles[i * N + j];
      };
      const inst = {
        spawns: ring(8, 5.5, 0.1, 0.4),
        hills: [[0, 0, 0, 2.4], [0, 0, -14, 2.4], [12.25, 0, 12.25, 2.0], [-12.25, 0, 5.25, 2.0]],
        cps: [[0, 0, -14, 2.6], [12.25, 0, 0, 2.6], [0, 0, 12.25, 2.6], [-12.25, 0, 0, 2.6]],
        objects: [['crate', 12.25, 0.6, 8.75], ['crate', -12.25, 0.6, -8.75], ['tnt', 3, 0.6, -13], ['tnt', -12.25, 0.6, 12.25], ['beach', 0, 0.8, 5], ['banana', 4, 0.3, -4], ['duck', -5, 0.6, 3], ['bowling', 8.75, 0.6, 12.25], ['anvil', -4.5, 0.6, -12.5]],
        center: [0, 0], bound: 70, cause: 'fall', killY: () => -12,
        danger(x, y, z, sim) {
          if (ev === 1) {
            const T = tileAt(x, z);
            if (T) {
              // on the floor: get to (or stay on) a tile of the called colour
              if (T.c === safe) return [T.x, T.z];
              let best = null, bd = 1e9;
              for (const U of tiles) if (U.c === safe) { const d = Math.hypot(U.x - x, U.z - z); if (d < bd) { bd = d; best = U; } }
              return best ? [best.x, best.z] : null;
            }
            // off the floor: don't wander onto it now
            if (Math.abs(x) < H * S + 3 && Math.abs(z) < H * S + 3) return [x + Math.sign(x || 1) * 2 * (Math.abs(x) > Math.abs(z) ? 1 : 0), z + Math.sign(z || 1) * 2 * (Math.abs(z) >= Math.abs(x) ? 1 : 0)];
          }
          if (ev === 2 && lOn > 0.9 && Math.hypot(x, z) < LR) for (let k = 0; k < 2; k++) {
            // a beam about to sweep over me: jump it
            const th = lz + k * PI / 2, c = Math.cos(th), s = Math.sin(th), perp = -s * x + c * z, dp = -(c * x + s * z) * lsp;
            if (perp * dp < 0 && Math.abs(perp) / (Math.abs(dp) + 0.01) < 0.22) return { jump: true };
          }
          return null;
        },
        update(dt, t, sim) {
          if (!ev && t > next) {
            ev = lastEv === 1 && sim.rng() < 0.75 ? 2 : 1; lastEv = ev; evT = t;
            if (ev === 1) {
              pat = Math.floor(sim.rng() * 16); paint(pat); safe = Math.floor(sim.rng() * 4);
              warn = Math.max(2.2, 3.2 - t / 120); // less warning later in the round
              sim.announce(`${CE[safe]} THE MUSIC STOPPED!`, `Quick, get on a ${CN[safe]} tile!`);
            } else { lsp = 0.55 + Math.min(0.3, t / 400); sim.announce('🔴 LASER SHOW!', 'Jump over the beams!'); }
          }
          if (ev === 1) {
            const e = t - evT; w = e < warn ? Math.max(0.01, e / warn) : 0; dy = dropAt(e - warn);
            if (e - warn > 4.2) { ev = 0; w = 0; dy = 0; next = t + 6 + sim.rng() * 4; }
          } else if (ev === 2) {
            const e = t - evT; lOn = e < 1.2 ? Math.max(0.01, e / 1.2 * 0.99) : e < 11 ? 1 : Math.max(0, 1 - (e - 11) / 0.6);
            lz += dt * lsp * (e < 1.2 ? 0.3 : 1);
            if (lOn >= 1) for (const a of sim.actors) {
              if (a.state !== 'stand' || a.heldBy || !a.grounded || (lcd.get(a) || 0) > t) continue;
              const p = a.ctrl.position, r = Math.hypot(p.x, p.z); if (r > LR || p.y > 3) continue;
              for (let k = 0; k < 2; k++) {
                const th = lz + k * PI / 2, c = Math.cos(th), s = Math.sin(th);
                if (Math.abs(-s * p.x + c * p.z) > 0.5) continue;
                // pushed the way the beam is sweeping
                const along = c * p.x + s * p.z, vx = -s * along, vz = c * along, sp = Math.hypot(vx, vz) || 1;
                lcd.set(a, t + 1); sim.knock(a, vx / sp * 10, 6, vz / sp * 10, null, 1.2, true); sim.fx('pop', p.x, 0.5, p.z);
                break;
              }
            }
            if (e > 11.6) { ev = 0; lOn = 0; next = t + 6 + sim.rng() * 4; }
          }
          placeTiles(dt);
        },
        state: () => [w, safe, pat, dy, lz, lOn],
        apply(s) {
          w = s[0]; safe = Math.round(s[1]); const p = Math.round(s[2]); if (p !== pat) { pat = p; paint(p); }
          dy = s[3]; lz = s[4]; lOn = s[5]; placeTiles(0);
        },
        frame(dt, t, view) {
          // tiles pulse to the beat; when the music stops the safe colour glows and the rest blink
          const beat = t * PI * 4;
          for (let c = 0; c < 4; c++) {
            const m = mats[c];
            if (w > 0) m.emissiveIntensity = c === safe ? 1.6 + 0.4 * Math.sin(t * 12) : ((t * 6) | 0) % 2 ? 0.04 : 0.55;
            else if (dy < 0) m.emissiveIntensity = c === safe ? 1.6 : 0.04;
            else m.emissiveIntensity = 0.3 + 0.55 * Math.max(0, Math.sin(beat + c * PI / 2));
          }
          if (dy < -0.5 && !wasDrop) { wasDrop = 1; view.app?.sfx?.play('rumble', [0, 0, 0], 1); view.shake = Math.max(view.shake || 0, 0.25); }
          else if (dy === 0) wasDrop = 0;
          if (ball) ball.rotation.y = t * 0.6;
          for (let k = 0; k < 2; k++) { const m = beams[k]; m.visible = lOn > 0; if (m.visible) m.rotation.y = -(lz + k * PI / 2); }
          if (beamMat) beamMat.opacity = lOn >= 0.99 ? 0.95 : 0.15 + 0.2 * Math.abs(Math.sin(t * 25));
          for (let k = 0; k < 4; k++) {
            const m = cones[k]; m.position.x = Math.sin(t * 0.45 + k * 1.6) * 7 * S; m.position.z = Math.cos(t * 0.38 + k * 2.1) * 7 * S;
            m.material.color.set(w > 0 || dy < 0 ? COLS[safe] : COLS[k]);
          }
          // glints from the mirror ball dancing over the floor
          if (Math.random() < dt * 25) { const a = Math.random() * PI * 2, r = Math.random() * H * S; view.fx.star(Math.sin(a) * r, 0.2, Math.cos(a) * r); }
          if (lOn >= 0.99 && Math.random() < 0.5) for (let k = 0; k < 2; k++) { const th = lz + k * PI / 2, r = (Math.random() * 2 - 1) * LR; view.fx.sparks(Math.cos(th) * r, 0.5, Math.sin(th) * r, 1, '#ff5060', 1.5, 0.25, 0.12, 0); }
          if (stars) stars.rotation.y = t * 0.004;
          view.fx.ambientDust(t);
        },
      };
      return inst;
    },
  },

  // ---------------------------------------------------------------- TWISTER FARM
  farm: {
    name: 'Twister Farm', icon: '🌪️', scale: 1.4, desc: 'A farm on a hill above a flooded river. A tornado roams the fields, sucking up anyone it catches and flinging them away. Shelter in the barn and duck the windmill!',
    theme: { skyTop: '#62809c', skyBot: '#ddd5b8', fog: '#b9b49c', fogNear: 55, fogFar: 210, sun: '#fff0cc', sunI: 2.2, hemiSky: '#e4e8d8', hemiGround: '#4a3f2a', hemiI: 1.0, sunDir: [-0.4, 1, 0.3], ambient: 'dust' },
    build(B) {
      const S = B.s;
      const grass = { color: '#7cab4a', tex: 'grass', texScale: 0, rough: 1 }, grass2 = { color: '#70a043', tex: 'grass', texScale: 0, rough: 1 };
      const field = { color: '#8a6a3f', tex: 'sand', texScale: 0, rough: 1 }, field2 = { color: '#7f6138', tex: 'sand', texScale: 0, rough: 1 };
      const red = { color: '#b8322a', tex: 'planks', texScale: 0, rough: 0.8 }, roof = { color: '#5a4a44', tex: 'planks', texScale: 0, rough: 0.8 };
      const hay = { color: '#e3c15a', tex: 'grass', texScale: 0, rough: 1 }, corn = { color: '#9dbb4a', tex: 'grass', texScale: 0, rough: 1 };
      // the farmyard: a solid middle; grass and ploughed-field tiles round it crumble (not under the barn, the silo or the windmill)
      B.box(12, 2, 12, 0, -1, 0, { color: '#a5855a', tex: 'sand', texScale: 0, rough: 1 });
      const FIELD = (x, z) => x < -6 && Math.abs(z) < 9;
      slabGrid(B, 15, 3, 6, 0, 1, (x, z, k) => FIELD(x, z) ? (k ? field2 : field) : (k ? grass2 : grass), null, null,
        (x, z) => (Math.abs(x) < 6 && z < -6) || (Math.abs(x - 12) < 3 && Math.abs(z - 12) < 3) || (Math.abs(x + 12) < 3 && Math.abs(z + 12) < 3));
      // rows of corn on the field (cover that breaks)
      for (const x of [-13.5, -10.5]) for (const z of [-7.5, -1.5, 4.5]) for (const o of [-0.75, 0.75]) B.box(2.5, 1.7, 0.5, x, 0.85, z + o, { ...corn, brk: 10 });
      // the red barn, open at the front: its walls keep the tornado off you while the back wall stands
      B.box(8, 3.2, 0.4, 0, 1.6, -14.5, { ...red, brk: 70 }); const backE = B.brk[B.brk.length - 1];
      for (const s of [-1, 1]) {
        B.box(0.4, 3.2, 5.6, s * 3.8, 1.6, -11.5, { ...red, brk: 60 });
        B.box(2.2, 3.2, 0.4, s * 2.9, 1.6, -8.5, { ...red, brk: 45 });
      }
      { const th = Math.atan2(1.4, 3.4), len = Math.hypot(3.4, 1.4);
        B.box(8.8, 0.25, len, 0, 3.95, -13.2, { ...roof, rx: -th, brk: 50 });
        B.box(8.8, 0.25, len, 0, 3.95, -9.8, { ...roof, rx: th, brk: 50 }); }
      for (const [x, z] of [[-2.5, -13.4], [2.5, -13.4], [-2.6, -10.5]]) B.cyl(0.7, 0.7, 1.2, x, 0.6, z, { ...hay, brk: 15 });
      // hay bales round the yard
      for (const [x, z] of [[5, 7.5], [7, 9], [-3.5, 9.5], [9, -3], [-8, 10.5], [4.5, -7.5]]) B.cyl(0.7, 0.7, 1.2, x, 0.6, z, { ...hay, brk: 15 });
      // split-rail fences round the pasture and along the field (kindling for the tornado)
      {
        const wood = { color: '#8a6a45', tex: 'planks', texScale: 0, rough: 0.9 };
        const rails = (x, z, top, ry, len) => [0.35, 0.78].map(y => B.box(len, 0.12, 0.12 / S, x, y, z, { ...wood, noPhys: true, ry }))
          .concat([-1, 1].map(e => B.box(0.18 / S, top + 0.1, 0.18 / S, x + Math.cos(ry) * e * len / 2, (top + 0.1) / 2, z - Math.sin(ry) * e * len / 2, { ...wood, noPhys: true })));
        const F = (x0, z0, x1, z1) => wall(B, x0, z0, x1, z1, 0, 1.0, { mat: { ...wood, noVis: true }, hp: 16, t: 0.2, seg: 2.4, deco: rails });
        F(14.5, -13.3, 14.5, -3.5); F(7, -13.5, 14.2, -13.5); F(-15, 10, -9.6, 10);
      }
      // the silo and the windmill tower (solid)
      B.cyl(1.8, 1.8, 9, -12, 4.5, -12, { color: '#c9ccd1', metal: 0.5, rough: 0.4 });
      B.cyl(1.2, 1.7, 8, 12.5, 4, 11, { color: '#d9d2c3', tex: 'rock', texScale: 0 });
      // a tractor (breaks as one piece)
      {
        const b = B.box(2.2, 1.0, 1.2, 8, 0.9, 1, { color: '#2e8b3a', rough: 0.5 }), c = B.box(1.0, 1.0, 1.1, 7.4, 1.9, 1, { color: '#2e8b3a', rough: 0.5 });
        const wh = [[7.3, 1.6], [7.3, 0.4], [8.8, 1.6], [8.8, 0.4]].map(([x, z], i) => B.cyl(i < 2 ? 0.75 : 0.5, i < 2 ? 0.75 : 0.5, 0.35, x, i < 2 ? 0.75 : 0.5, z, { color: '#1d1d1d', noPhys: true, rx: PI / 2, seg: 12 }));
        B.brkAdd(45, [b, c, ...wh], { x: 8 * S, y: 1.2, z: 1 * S, r: 1.8, vol: 3, he: [1.1 * S, 1.2, 0.6 * S], color: '#2e8b3a' });
      }
      const wfn = water(B, -5, '#5a7f6a', 0.25);
      // the windmill's sails turn in the plane x = HX; the lowest tip sweeps chest height
      const HX = 12.5 * S - 2.6, HY = 7.2, HZ = 11 * S, ML = 6;
      let blades = null, funnel = null;
      const rings = [];
      if (B.vis) {
        B.cyl(0.1, 1.5, 2, 12.5, 9, 11, { color: '#7a3b2a', noPhys: true, seg: 12 });
        B.sphere(1.8 * S, -12, 9, -12, { color: '#b9bcc2', metal: 0.5, rough: 0.4, noPhys: true, scale: [1, 0.55, 1] });
        blades = new THREE.Group(); blades.position.set(HX, HY, HZ); B.root.add(blades);
        B.mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.8, 12), { color: '#5b3d22', noPhys: true, rz: PI / 2, parent: blades }, 0.2, 0, 0);
        for (let k = 0; k < 4; k++) {
          const arm = new THREE.Group(); arm.rotation.x = k * PI / 2; blades.add(arm);
          B.mesh(new THREE.BoxGeometry(0.15, ML, 0.25), { color: '#5b3d22', noPhys: true, parent: arm }, 0, ML / 2, 0);
          B.mesh(new THREE.BoxGeometry(0.08, ML - 1.2, 1.3), { color: '#efe6d2', noPhys: true, parent: arm }, -0.05, ML / 2 + 0.4, 0.7);
        }
        // the twister: a stack of open, spinning rings, widest at the top
        funnel = new THREE.Group(); funnel.visible = false; B.root.add(funnel);
        const fm = [0, 1].map(k => { const m = new THREE.MeshLambertMaterial({ color: k ? '#8c8370' : '#a39a86', transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false }); B.mats['funnel' + k] = m; return m; });
        for (let k = 0; k < 8; k++) { const rb = 0.7 + k * 0.75; rings.push(B.mesh(new THREE.CylinderGeometry(rb + 0.75, rb, 3.1, 18, 1, true), { material: fm[k % 2], noPhys: true, cast: false, recv: false, parent: funnel }, 0, k * 3 + 1.5, 0)); }
        B.mesh(new THREE.SphereGeometry(9, 16, 10), { color: '#6f6a60', noPhys: true, cast: false, recv: false, parent: funnel, scale: [1, 0.3, 1] }, 0, 25, 0);
        // the hill the farm stands on, fields and trees on the far banks, a farmhouse
        B.box(32, 30, 32, 0, -16, 0, { color: '#6b5a44', tex: 'rock', noPhys: true, cast: false, rep: [6, 6], shell: true });
        for (const s of [-1, 1]) B.box(420 / S, 6, 130 / S, 0, -6.5, s * 118 / S, { color: s > 0 ? '#86a84f' : '#9aa75a', tex: 'grass', noPhys: true, cast: false, rep: [40, 12] });
        for (let i = 0; i < 50; i++) {
          const side = i % 2 ? 1 : -1, x = ((i * 41) % 200 - 100) / S, z = side * (62 + ((i * 29) % 45)) / S, h = 5 + (i % 4) * 1.5;
          B.cyl(0.25, 0.35, h, x, -3.5 + h / 2, z, { color: '#5a3d24', noPhys: true, cast: false, seg: 6 });
          B.sphere(2.4 + (i % 3) * 0.6, x, -3.5 + h + 1, z, { ico: 1, flat: true, color: ['#4f7d32', '#5f8f3a', '#6c9a42'][i % 3], noPhys: true, cast: false });
        }
        B.box(10, 6, 8, -30 / S, -0.5, 66 / S, { color: '#e9e1cf', noPhys: true, cast: false });
        B.box(11, 0.5, 9, -30 / S, 3.2, 66 / S, { color: '#7a3b2a', noPhys: true, cast: false });
      }
      // ---- the tornado: wanders the farm, pulls you in, spins you up and throws you out
      const RI = 10, RC = 2.4, LIM = 13 * S;
      let tOn = 0, tStr = 0, tx = 0, tz = 0, tgx = 0, tgz = 0, nextT = 16, endT = 0, reT = 0, mill = 0;
      const tw = new Map(), tcd = new Map(), mcd = new Map();
      const barnIn = (x, y, z) => !backE.dead && Math.abs(x) < 3.5 * S && z > -14.2 * S && z < -8.8 * S && y < 4;
      const inst = {
        spawns: ring(8, 4.2, 0.1, 0.4),
        hills: [[0, 0, 0, 2.4], [0, 0, -11.5, 2.2], [-12, 0, 3, 2.2], [10, 0, -7.5, 2.2]],
        cps: [[0, 0, -10.5, 2.5], [13, 0, 0, 2.5], [0, 0, 13, 2.5], [-12, 0, 0, 2.5]],
        objects: [['crate', 2, 0.6, -12.5], ['crate', -4, 0.6, 4], ['tnt', 9, 0.6, 4.5], ['tnt', -12, 0.6, 6], ['duck', 3, 0.6, 3], ['duck', -9, 0.6, -4], ['beach', 6, 0.8, -4], ['banana', -2, 0.3, -3], ['bowling', 12, 0.6, -10], ['anvil', -3, 0.6, 12]],
        center: [0, 0], bound: 70, cause: 'water', killY: () => -4.5,
        danger(x, y, z, sim) {
          if (Math.abs(x - HX) < 2.2 && Math.abs(z - HZ) < ML + 1 && y < 4) return [HX - 5, z];
          if (!tOn || tStr < 0.15) return null;
          const dx = x - tx, dz = z - tz, d = Math.hypot(dx, dz);
          if (d > 13) return null;
          if (barnIn(x, y, z)) return [x * 0.5, -12 * S]; // stay in, away from the door
          // run for the barn if I'm in front of it and the twister isn't there
          const bz = -11.5 * S, db = Math.hypot(x, z - bz);
          if (!backE.dead && z > -8 * S && db < 16 && Math.hypot(tx, tz - bz) > 9 && db < d + 6) return [0, -10.5 * S];
          return safeFlee(sim, x, y, z, dx, dz, 7);
        },
        update(dt, t, sim) {
          // the windmill (faster in a storm)
          const om = tStr > 0.3 ? 2.2 : 0.9; mill += dt * om;
          for (const a of sim.actors) {
            if ((a.state !== 'stand' && a.state !== 'rag') || a.heldBy || (mcd.get(a) || 0) > t) continue;
            const p = sim.chestPos(a); if (Math.abs(p.x - HX) > 0.9) continue;
            const ry = p.y - HY, rz = p.z - HZ;
            for (let k = 0; k < 4; k++) {
              const al = mill + k * PI / 2, by = Math.cos(al), bz = Math.sin(al), s = ry * by + rz * bz;
              if (s < 0.6 || s > ML + 0.3 || Math.abs(-ry * bz + rz * by) > 0.75) continue;
              // swatted the way the sail is moving, and away from the tower
              mcd.set(a, t + 1); sim.knock(a, -7, Math.max(5, -bz * 12 + 4), by * 12, null, 1.5, true);
              break;
            }
          }
          if (!tOn && t > nextT) {
            tOn = 1; tStr = 0; endT = t + 17 + sim.rng() * 5; reT = 0;
            const an = sim.rng() * PI * 2; tx = tgx = Math.sin(an) * LIM; tz = tgz = Math.cos(an) * LIM;
            sim.announce('🌪️ TORNADO!', 'Run, or hide in the barn!');
          }
          if (!tOn) return;
          tStr = clamp(tStr + (t < endT ? dt / 2 : -dt / 2.5), 0, 1);
          if (t > endT && tStr <= 0) { tOn = 0; nextT = t + 11 + sim.rng() * 7; tw.clear(); return; }
          // it heads for someone out in the open (or just somewhere), and changes its mind every few seconds
          if (t > reT) {
            reT = t + 4.5 + sim.rng() * 3;
            const pick = sim.actors.filter(a => a.state === 'stand' && !barnIn(a.ctrl.position.x, a.ctrl.position.y, a.ctrl.position.z));
            if (pick.length && sim.rng() < 0.7) { const a = pick[Math.floor(sim.rng() * pick.length)]; tgx = a.ctrl.position.x; tgz = a.ctrl.position.z; }
            else { const an = sim.rng() * PI * 2, r = sim.rng() * 11 * S; tgx = Math.sin(an) * r; tgz = Math.cos(an) * r; }
            tgx = clamp(tgx, -LIM, LIM); tgz = clamp(tgz, -LIM, LIM);
          }
          const ex = tgx - tx, ez = tgz - tz, ed = Math.hypot(ex, ez);
          if (ed > 0.3) { const st = Math.min(3.4 * dt, ed); tx += ex / ed * st; tz += ez / ed * st; }
          if (tStr < 0.3) return;
          const k0 = tStr;
          for (const a of sim.actors) {
            if ((a.state !== 'stand' && a.state !== 'rag') || a.heldBy || tw.has(a)) continue;
            const p = sim.chestPos(a), qx = tx - p.x, qz = tz - p.z, d = Math.hypot(qx, qz) || 0.01;
            if (d > RI || p.y > 14 || barnIn(p.x, p.y, p.z)) continue;
            const ux = qx / d, uz = qz / d, k = (1 - d / RI) * k0;
            if (a.state === 'stand') {
              // pulled in and round; you can still run out of it
              a.blowX += (ux * 8 - uz * 4.5) * k; a.blowZ += (uz * 8 + ux * 4.5) * k;
              if (d < RC && (tcd.get(a) || 0) < t) {
                tcd.set(a, t + 3.5); sim.knock(a, -uz * 4, 7, ux * 4, null, 2.4, true);
                if (a.state === 'rag') tw.set(a, { t0: t, an: Math.atan2(p.z - tz, p.x - tx) });
              }
            } else for (const q of a.parts) { q.velocity.x += ux * 9 * k * dt; q.velocity.z += uz * 9 * k * dt; }
          }
          // caught: carried round and up the funnel, then thrown out
          for (const [a, T] of tw) {
            if (a.state !== 'rag' || a.heldBy) { tw.delete(a); continue; }
            const e = t - T.t0, p = a.parts[1].position;
            if (e < 1.5) {
              T.an += dt * 4.5;
              const r = 1.3 + e * 0.9, gx = tx + Math.cos(T.an) * r, gz = tz + Math.sin(T.an) * r, gy = 1.6 + e * 4.5;
              const vx = (gx - p.x) * 6, vy = (gy - p.y) * 6, vz = (gz - p.z) * 6;
              for (const q of a.parts) { q.velocity.set(vx, vy, vz); q.wakeUp(); }
              a.parts[1].angularVelocity.set(0, 7, 0);
              a.stun = Math.max(a.stun, 1);
            } else {
              tw.delete(a); const ox = Math.cos(T.an), oz = Math.sin(T.an);
              sim.knock(a, ox * 12 - oz * 7, 6, oz * 12 + ox * 7, null, 1.8, true);
            }
          }
          // loose things get sucked up too
          for (const ob of sim.objs) {
            if (!ob || ob.heldBy) continue;
            const b = ob.body, qx = tx - b.position.x, qz = tz - b.position.z, d = Math.hypot(qx, qz) || 0.01;
            if (d > RI || b.position.y > 14) continue;
            const k = (1 - d / RI) * k0, ux = qx / d, uz = qz / d, m = 3 / Math.sqrt(OBJ[ob.type]?.mass || 1);
            b.velocity.x += (ux * 10 - uz * 9) * k * m * dt; b.velocity.z += (uz * 10 + ux * 9) * k * m * dt;
            if (d < 3.5 && b.position.y < 9) b.velocity.y += 34 * k * dt;
            b.wakeUp();
          }
          // and it shreds what it runs over: corn and hay go at once, walls take a while
          if ((sim.tick & 3) === 0) for (const e of sim.brk) {
            if (e.dead || e.floor || e.comp || e.y > 6) continue;
            if (Math.hypot(e.x - tx, e.z - tz) - Math.max(e.he[0], e.he[2]) < RC) { if (e.hp0 <= 20) sim.breakPiece(e); else sim.damagePiece(e, 90 * k0 * dt, null); }
          }
        },
        state: () => [tx, tz, tStr, mill],
        apply(s) { tx = s[0]; tz = s[1]; tStr = s[2]; mill = s[3]; },
        frame(dt, t, view) {
          wfn(t);
          if (blades) blades.rotation.x = mill;
          if (funnel) {
            funnel.visible = tStr > 0.02;
            if (funnel.visible) {
              const sc = 0.3 + 0.7 * tStr; funnel.position.set(tx, 0, tz); funnel.scale.set(sc, 0.4 + 0.6 * tStr, sc);
              rings.forEach((m, k) => { m.rotation.y = t * (7 - k * 0.6); m.position.x = Math.sin(t * 1.3 + k * 0.7) * k * 0.3; m.position.z = Math.cos(t * 1.1 + k * 0.6) * k * 0.3; });
              if (Math.random() < 0.7) view.fx.dust(tx + (Math.random() - 0.5) * 5, 0.2, tz + (Math.random() - 0.5) * 5, 3, 1.6);
              if (Math.random() < 0.2 * tStr) view.fx.chunks(tx, 2 + Math.random() * 5, tz, 2, ['#8a6a3f', '#7cab4a', '#e3c15a'], 6, 0.2, 1.2);
            }
          }
          view.fx.ambientDust(t);
        },
      };
      return inst;
    },
  },

  // ---------------------------------------------------------------- HAUNTED GRAVEYARD
  grave: {
    name: 'Haunted Graveyard', icon: '👻', scale: 1.4, desc: 'A spooky graveyard on a cliff above a misty swamp. Ghosts drift through the tombstones and shove anyone they touch, and at midnight hands burst out of the ground.',
    theme: { skyTop: '#0a0d24', skyBot: '#3b2d5c', fog: '#2b2444', fogNear: 45, fogFar: 185, sun: '#c8d2ff', sunI: 1.7, hemiSky: '#9092da', hemiGround: '#2a2238', hemiI: 1.2, sunDir: [-0.5, 0.9, -0.4], ambient: 'dust', stars: true },
    build(B) {
      const S = B.s;
      const sod = { color: '#4d6b44', tex: 'grass', texScale: 0, rough: 1 }, sod2 = { color: '#435f3c', tex: 'grass', texScale: 0, rough: 1 };
      const pave = { color: '#76727f', tex: 'rock', texScale: 0, rough: 0.95 };
      const stone = { color: '#9a97a4', tex: 'rock', texScale: 0, rough: 0.95 }, stone2 = { color: '#7f7c8a', tex: 'rock', texScale: 0, rough: 0.95 };
      const plank = { color: '#6b5440', tex: 'planks', texScale: 0, hp: 25 };
      // the paved middle; turf round it crumbles (not in front of the mausoleum)
      B.box(12, 2, 12, 0, -1, 0, pave);
      slabGrid(B, 15, 3, 6, 0, 1, sod, sod2, null, (x, z) => Math.abs(x) < 6 && z < -9);
      // the mausoleum (solid; climb onto its roof) with columns that break
      B.box(6, 3, 4, 0, 1.5, -12.5, stone);
      B.box(7, 0.4, 5, 0, 3.2, -12.5, stone2);
      for (const s of [-1, 1]) B.cyl(0.28, 0.32, 3, s * 2.4, 1.5, -10.2, { ...stone, brk: 30 });
      // the old well in the middle
      {
        const b = B.cyl(1.1, 1.2, 0.9, 0, 0.45, 0, stone2);
        const parts = [b, B.cyl(0.85, 0.85, 0.05, 0, 0.92, 0, { color: '#0d0a12', noPhys: true })];
        for (const s of [-1, 1]) parts.push(B.box(0.15, 1.5, 0.15, s * 0.9, 1.6, 0, { color: '#4a3826', noPhys: true }));
        parts.push(B.box(2.3, 0.15, 1.2, 0, 2.4, 0, { color: '#3c2c22', noPhys: true }));
        B.brkAdd(50, parts, { x: 0, y: 0.45, z: 0, r: 2, vol: 3, he: [1.2 * S, 0.45, 1.2 * S], color: '#7f7c8a' });
      }
      // tombstones in four plots: headstones, crosses and obelisks (they all break)
      const GRAVES = [];
      for (const x of [8.5, 12]) for (const z of [-4, 0, 4]) GRAVES.push([x, z]);
      for (const x of [-8.5, -12]) for (const z of [-5, 5]) GRAVES.push([x, z]);
      for (const x of [-5, -1.5, 2, 5.5]) for (const z of [9, 12.5]) GRAVES.push([x, z]);
      for (const x of [-9, 9]) for (const z of [-9.5, -13]) GRAVES.push([x, z]);
      GRAVES.forEach(([x, z], i) => {
        const ry = ((i * 37) % 7 - 3) * 0.04, col = i % 2 ? stone : stone2;
        if (i % 3 === 0) B.box(1.0, 1.25, 0.28, x, 0.625, z, { ...col, ry, brk: 18 });
        else if (i % 3 === 1) {
          const a = B.box(0.25, 1.5, 0.25, x, 0.75, z, { ...col, ry }), b = B.box(0.9, 0.25, 0.25, x, 1.05, z, { ...col, ry, noPhys: true });
          B.brkAdd(14, [a, b], { x: x * S, y: 0.75, z: z * S, r: 0.9, vol: 0.2, he: [0.45 * S, 0.75, 0.13 * S], color: col.color });
        } else {
          const a = B.box(0.5, 1.8, 0.5, x, 0.9, z, { ...col, ry }), b = B.cyl(0, 0.36, 0.5, x, 2.05, z, { ...col, seg: 4, noPhys: true, ry: PI / 4 });
          B.brkAdd(22, [a, b], { x: x * S, y: 0.9, z: z * S, r: 1.1, vol: 0.5, he: [0.25 * S, 0.9, 0.25 * S], color: col.color });
        }
      });
      // dead trees in the corners
      for (const [x, z] of [[13, -12.5], [-13, -12.5], [13, 12.5], [-13, 12]]) {
        const tr = B.cyl(0.3, 0.5, 4.2, x, 2.1, z, { color: '#3b2f2a' });
        const br = [B.box(0.18, 2.2, 0.18, x + 0.5, 3.6, z, { color: '#3b2f2a', noPhys: true, rz: -0.7 }), B.box(0.16, 1.8, 0.16, x - 0.45, 3.2, z + 0.1, { color: '#3b2f2a', noPhys: true, rz: 0.8 }), B.box(0.14, 1.4, 0.14, x, 4.4, z - 0.3, { color: '#3b2f2a', noPhys: true, rx: 0.6 })];
        B.brkAdd(35, [tr, ...br], { x: x * S, y: 2.1, z: z * S, r: 2.2, vol: 1.2, he: [0.5 * S, 2.1, 0.5 * S], color: '#3b2f2a' });
      }
      // west: a plank bridge to the ruined chapel and its bell tower
      // a low stone wall with iron spikes round the graveyard, and the cemetery gate on the south side
      {
        const wm = { ...stone2, color: '#6e6b78' };
        const spikes = (x, z, top, ry, len) => [-0.35, 0, 0.35].map(u => B.cyl(0.0, 0.05, 0.7, x + Math.cos(ry) * u * len, top + 0.35, z - Math.sin(ry) * u * len, { color: '#2b2b33', metal: 0.7, noPhys: true, seg: 5 }));
        const W2 = (x0, z0, x1, z1) => wall(B, x0, z0, x1, z1, 0, 1.0, { mat: wm, hp: 35, t: 0.5, seg: 2.4, deco: spikes });
        W2(-11, 14.4, -2.2, 14.4); W2(2.2, 14.4, 11, 14.4); W2(14.4, -9, 14.4, -3); W2(14.4, 3, 14.4, 9); W2(-14.4, -10, -14.4, -4); W2(-14.4, 4.5, -14.4, 10);
        arch(B, 0, 14.4, 'x', 3.2, 3.2, { mat: wm, hp: 55, beamMat: { color: '#2b2b33', metal: 0.7, rough: 0.4 }, deco: (x, z, top) => [B.sphere(0.3, x, top + 0.3, z, { color: '#2b2b33', metal: 0.7, noPhys: true })] });
      }
      for (let i = 0; i < 5; i++) slab(B, 1.25, 0.3, 4.2, -15.65 - i * 1.3, 0, 0, i % 2 ? { ...plank, color: '#5d4836' } : plank);
      slabRect(B, -26, 0, 9, 9, 3, 3, 0, 1, stone, stone2, (x, z) => Math.abs(x + 26) < 1.7 && Math.abs(z) < 1.7);
      B.box(0.5, 3, 7, -30, 1.5, 0, { ...stone2, brk: 55 });
      for (const s of [-1, 1]) B.box(4.5, 1.8, 0.5, -27.5, 0.9, s * 3.6, { ...stone2, brk: 40 });
      {
        const tw = B.box(1.6, 4.5, 1.6, -27.5, 2.25, 2.4, stone2);
        const parts = [tw, B.box(1.9, 0.3, 1.9, -27.5, 4.65, 2.4, { color: '#4a4552', noPhys: true }), B.cyl(0.35, 0.5, 0.6, -27.5, 5.2, 2.4, { color: '#c9a54a', metal: 0.8, rough: 0.3, noPhys: true })];
        B.brkAdd(60, parts, { x: -27.5 * S, y: 2.25, z: 2.4 * S, r: 2.6, vol: 6, he: [0.8 * S, 2.25, 0.8 * S], color: '#7f7c8a' });
      }
      const wfn = water(B, -5, '#2f4a3b', 0.15, 420, 0.9);
      // the ghosts' paths: x = cx + ax·sin(wx·T + px), z = az·sin(wz·T + pz). The last one haunts the bridge and the chapel
      const GH = [
        { ax: 11, az: 9, wx: 0.23, wz: 0.17, px: 0, pz: 1.3, cx: 0 },
        { ax: 12, az: 6, wx: 0.14, wz: 0.29, px: 2.1, pz: 0.2, cx: 0 },
        { ax: 6, az: 12, wx: 0.27, wz: 0.13, px: 4.0, pz: 2.4, cx: 0 },
        { ax: 13, az: 3.5, wx: 0.16, wz: 0.41, px: 1.0, pz: 0.7, cx: -13 },
      ];
      const gpos = (g, T) => [(g.cx + Math.sin(T * g.wx + g.px) * g.ax) * S, Math.sin(T * g.wz + g.pz) * g.az * S];
      const ghosts = [], hands = [];
      let stars = null, base = null, tolled = 0;
      const NH = 4, hx = [0, 0, 0, 0], hz = [0, 0, 0, 0], hk = [2, 2, 2, 2], hhit = [0, 0, 0, 0], seen = [0, 0, 0, 0];
      if (B.vis) {
        // the cliffs, the swamp's far banks with dead trees, a big moon, stars
        B.box(32, 30, 32, 0, -16, 0, { color: '#3e3a44', tex: 'rock', noPhys: true, cast: false, rep: [6, 6], shell: true });
        B.box(9, 30, 9, -26, -16, 0, { color: '#3e3a44', tex: 'rock', noPhys: true, cast: false, rep: [3, 6], shell: true });
        for (const s of [-1, 1]) B.box(420 / S, 6, 130 / S, 0, -6.5, s * 118 / S, { color: '#2c3a2a', tex: 'noise', noPhys: true, cast: false, rep: [40, 12] });
        for (let i = 0; i < 40; i++) {
          const side = i % 2 ? 1 : -1, x = ((i * 43) % 200 - 100) / S, z = side * (60 + ((i * 31) % 45)) / S, h = 6 + (i % 4) * 2;
          B.cyl(0.25, 0.45, h, x, -3.5 + h / 2, z, { color: '#1f1a1e', noPhys: true, cast: false, seg: 5 });
          B.box(0.2, h * 0.4, 0.2, x + 0.6 / S, -3.5 + h * 0.8, z, { color: '#1f1a1e', noPhys: true, cast: false, rz: -0.8 });
        }
        B.sphere(16, -120 / S, 80, -170 / S, { color: '#f4efd6', emissive: '#f4efd6', ei: 1.1, basic: true, noPhys: true, cast: false });
        // lanterns at the corners of the paving, a door on the mausoleum
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          B.box(0.15, 1.6, 0.15, sx * 5.4, 0.8, sz * 5.4, { color: '#2a2a2a', noPhys: true });
          B.box(0.4, 0.45, 0.4, sx * 5.4, 1.8, sz * 5.4, { color: '#ffb347', emissive: '#ff9a2a', ei: 2.2, noPhys: true });
        }
        B.box(1.6, 2.2, 0.05, 0, 1.1, -10.48, { color: '#120d18', noPhys: true });
        stars = starField(B);
        // ghosts: a wispy body, a head, dark eyes
        const gm = { color: '#eaf2ff', emissive: '#a9c8ff', ei: 0.8, opacity: 0.78, rough: 0.6, noPhys: true, cast: false };
        for (let i = 0; i < GH.length; i++) {
          const g = new THREE.Group(); B.root.add(g);
          B.mesh(new THREE.CylinderGeometry(0.42, 0.75, 1.2, 14, 1, true), { ...gm, side: true, parent: g }, 0, -0.55, 0);
          B.mesh(new THREE.SphereGeometry(0.5, 16, 12), { ...gm, parent: g, scale: [1, 1.1, 1] }, 0, 0.25, 0);
          for (const s of [-1, 1]) B.mesh(new THREE.SphereGeometry(0.09, 8, 6), { color: '#140c22', noPhys: true, cast: false, parent: g }, s * 0.18, 0.32, 0.44);
          B.mesh(new THREE.SphereGeometry(0.1, 8, 6), { color: '#140c22', noPhys: true, cast: false, parent: g, scale: [1, 1.4, 0.6] }, 0, 0.08, 0.46);
          for (const s of [-1, 1]) B.mesh(new THREE.BoxGeometry(0.16, 0.6, 0.16), { ...gm, parent: g, rz: s * 1.1 }, s * 0.62, -0.2, 0.1);
          ghosts.push(g);
        }
        // the hands that come out of the ground at midnight
        const hm = { color: '#7f9a6a', rough: 0.9, noPhys: true };
        for (let i = 0; i < NH; i++) {
          const g = new THREE.Group(); g.visible = false; B.root.add(g);
          B.mesh(new THREE.CylinderGeometry(0.35, 0.45, 2.2, 10), { ...hm, parent: g }, 0, -0.9, 0);
          B.mesh(new THREE.BoxGeometry(1.0, 0.9, 0.4), { ...hm, parent: g }, 0, 0.6, 0);
          for (let f = 0; f < 4; f++) B.mesh(new THREE.BoxGeometry(0.2, 0.75, 0.22), { ...hm, parent: g, rz: (f - 1.5) * 0.12 }, (f - 1.5) * 0.25, 1.35, 0);
          B.mesh(new THREE.BoxGeometry(0.22, 0.6, 0.22), { ...hm, parent: g, rz: 0.9 }, 0.62, 0.75, 0);
          hands.push(g);
        }
      }
      let gt = 0, mid = 0, midT = 0, nextMid = 24;
      const gcd = new Map();
      const burst = (i, sim) => {
        const x = hx[i], z = hz[i], gy = sim.groundAt(x, 6, z, 12) ?? 0;
        for (const a of sim.actors) {
          if (a.state !== 'stand' && a.state !== 'rag') continue;
          const p = sim.chestPos(a), dx = p.x - x, dz = p.z - z, d = Math.hypot(dx, dz);
          if (d < 2.3 && p.y < gy + 3.5) sim.knock(a, dx / (d || 1) * 5, 15, dz / (d || 1) * 5, null, 1.8, true);
        }
        sim.blastBreak(x, gy + 0.2, z, 1.8, 30, null, 0); // breaks tombstones, not the floor
        sim.fx('pop', x, gy + 0.5, z);
      };
      const inst = {
        spawns: ring(8, 4.6, 0.1, 0.4),
        hills: [[0, 0, -7.5, 2.4], [0, 3.4, -12.5, 2.0], [-26, 0, 0, 2.4], [10.25, 0, 0, 2.2]],
        cps: [[0, 0, -8, 2.5], [11, 0, 6, 2.5], [-12, 0, 1.2, 2.4], [-26, 0, 0, 2.6], [-9, 0, -3, 2.4]],
        objects: [['crate', 4, 0.6, -7.5], ['crate', -26, 0.6, -2], ['tnt', 10, 0.6, -7], ['tnt', -10, 0.6, 9], ['beach', 3, 0.8, 4], ['banana', -3, 0.3, -3], ['duck', -24, 0.6, 2], ['bowling', 7, 0.6, 10.5], ['anvil', -4, 0.6, 4]],
        center: [0, 0], bound: 70, cause: 'water', killY: () => -4.5,
        danger(x, y, z, sim) {
          for (let i = 0; i < NH; i++) if (hk[i] >= 0 && hk[i] < 1) { const dx = x - hx[i], dz = z - hz[i]; if (Math.hypot(dx, dz) < 3.2) return safeFlee(sim, x, y, z, dx, dz, 5); }
          for (const g of GH) {
            const [gx, gz] = gpos(g, gt), [nx, nz] = gpos(g, gt + 0.3), dx = x - gx, dz = z - gz, d = Math.hypot(dx, dz);
            if (d > 4.5) continue;
            const vx = nx - gx, vz = nz - gz;
            if (vx * dx + vz * dz < 0 && d > 1.8) continue; // it's going away from me
            // step aside, off its path
            const side = vx * dz - vz * dx >= 0 ? 1 : -1;
            return safeFlee(sim, x, y, z, -vz * side, vx * side, 4);
          }
          return null;
        },
        update(dt, t, sim) {
          gt += dt * (mid ? 1.7 : 1);
          // ghosts shove whoever they float through
          for (const g of GH) {
            const [gx, gz] = gpos(g, gt), [nx, nz] = gpos(g, gt + 0.05), vx = nx - gx, vz = nz - gz, vl = Math.hypot(vx, vz) || 1;
            for (const a of sim.actors) {
              if ((a.state !== 'stand' && a.state !== 'rag') || a.heldBy || (gcd.get(a) || 0) > t) continue;
              const p = sim.chestPos(a), dx = p.x - gx, dz = p.z - gz, d = Math.hypot(dx, dz);
              if (d > 1.35 || Math.abs(p.y - 1.4) > 1.8) continue;
              const ux = vx / vl * 0.6 + dx / (d || 1) * 0.5, uz = vz / vl * 0.6 + dz / (d || 1) * 0.5, ul = Math.hypot(ux, uz) || 1;
              gcd.set(a, t + 1.6); sim.knock(a, ux / ul * 12, 8, uz / ul * 12, null, 1.5, true); sim.fx('boo', p.x, p.y, p.z);
            }
          }
          // midnight: the ghosts speed up and hands burst out of the ground near people (each one warns first)
          if (!mid && t > nextMid) {
            mid = 1; midT = t; hhit.fill(0); hk.fill(-1);
            sim.announce('🕛 MIDNIGHT!', 'The graves are opening!');
            const pick = sim.actors.filter(a => a.state === 'stand');
            for (let i = 0; i < NH; i++) {
              const a = pick.length ? pick[Math.floor(sim.rng() * pick.length)] : null;
              hx[i] = a ? a.ctrl.position.x + (sim.rng() - 0.5) * 3 : (sim.rng() - 0.5) * 20 * S;
              hz[i] = a ? a.ctrl.position.z + (sim.rng() - 0.5) * 3 : (sim.rng() - 0.5) * 20 * S;
            }
          }
          if (mid) {
            const e = t - midT;
            for (let i = 0; i < NH; i++) {
              const k = (e - 1 - i * 0.9) / 1.5;
              hk[i] = k < 0 ? -1 : Math.min(k, 2);
              if (k >= 1 && !hhit[i]) { hhit[i] = 1; burst(i, sim); }
            }
            if (e > 9) { mid = 0; hk.fill(2); nextMid = t + 22 + sim.rng() * 8; }
          }
        },
        state: () => [gt, mid, hx[0], hz[0], hk[0], hx[1], hz[1], hk[1], hx[2], hz[2], hk[2], hx[3], hz[3], hk[3]],
        apply(s) { gt = s[0]; mid = s[1]; for (let i = 0; i < NH; i++) { hx[i] = s[2 + i * 3]; hz[i] = s[3 + i * 3]; hk[i] = s[4 + i * 3]; } },
        frame(dt, t, view) {
          wfn(t);
          // ghosts bob along and face where they're going
          for (let i = 0; i < GH.length; i++) {
            const m = ghosts[i], [gx, gz] = gpos(GH[i], gt), [nx, nz] = gpos(GH[i], gt + 0.05);
            m.position.set(gx, 1.4 + Math.sin(t * 2.2 + i) * 0.25, gz); m.rotation.y = Math.atan2(nx - gx, nz - gz); m.rotation.z = Math.sin(t * 3 + i) * 0.08;
            if (Math.random() < 0.3) view.fx.trail(gx, m.position.y - 0.7, gz, '#bcd4ff', 0.5, 0.6);
          }
          // midnight: the bell tolls and the lights dim
          const E = view.engine?.hemi && view.engine.sun ? view.engine : null;
          if (E && !base) base = [E.hemi.intensity, E.sun.intensity];
          if (E && base) { const k = 1 - 0.45 * clamp(mid, 0, 1); E.hemi.intensity = base[0] * k; E.sun.intensity = base[1] * k; }
          if (mid > 0.5 && !tolled) { tolled = 1; view.app?.sfx?.play('ding', [-27.5 * S, 5, 2.4 * S], 1); view.fx.ring(-27.5 * S, 5.2, 2.4 * S, 3, '#ffe9a8', 0.8); }
          else if (mid < 0.1) tolled = 0;
          for (let i = 0; i < NH; i++) {
            const k = hk[i], g = hands[i];
            if (k >= 0 && k < 1 && Math.random() < 0.3) { view.fx.ring(hx[i], 0.12, hz[i], 2.3, '#b06cff', 0.3, 0.35 + 0.5 * k); if (Math.random() < 0.4) view.fx.dust(hx[i], 0.1, hz[i], 3, 1); }
            g.visible = k >= 1 && k < 2;
            if (g.visible) {
              const up = Math.min(1, (k - 1) * 5), down = k > 1.6 ? (k - 1.6) / 0.4 : 0;
              g.position.set(hx[i], -2.4 + 2.6 * up - 3 * Math.min(1, down), hz[i]); g.rotation.y = i * 1.3;
            }
            if (k >= 1 && !seen[i]) { seen[i] = 1; view.fx.chunks(hx[i], 0.3, hz[i], 14, ['#4d6b44', '#5b4a3c', '#3a2e24'], 6, 0.25, 1.2); view.app?.sfx?.play('crack', [hx[i], 0, hz[i]], 1); }
            if (k < 1) seen[i] = 0;
          }
          // mist creeping over the ground
          if (Math.random() < dt * 8) { const [x, , z] = view.fx.around(24); view.fx.puff(x, 0.3, z, 1, '#a99bd8', 1.5, 0.3, 4, 2, 5, 0.1, 0.16); }
          if (stars) stars.rotation.y = t * 0.003;
        },
      };
      return inst;
    },
  },

};

export const VOTE_MAPS = Object.keys(MAPS).filter(k => !MAPS[k].lobby);

// team modes: two bases far apart (picked from the map's spawn, hill and checkpoint spots, which the crumbling floor
// always keeps) and the flag's spot between them. Map-local coordinates: moving maps put them through inst.xform.
// The host and every client run this on the same map, so they agree without sending it.
export function teamBases(inst) {
  const xyz = (p) => [p[0], p[1], p[2]];
  // bases come from where the fighting is (spawns and hills); race checkpoints can sit far out, so they only
  // count as spots for the flag
  const core = [...inst.spawns, ...(inst.hills || [])].map(xyz), all = [...core, ...(inst.cps || []).map(xyz)];
  const hd = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
  // fair first: the flag the same distance from both bases, then bases a good run apart and at about the same height
  // ...and on the main floor (where people spawn), not on top of a pillar
  const fy = inst.spawns.map(s => s[1]).sort((a, b) => a - b)[Math.floor(inst.spawns.length / 2)] ?? 0;
  let best = null, bs = 1e9;
  for (let i = 0; i < core.length; i++) for (let j = i + 1; j < core.length; j++) {
    const A = core[i], Bp = core[j], d = hd(A, Bp); if (d < 12) continue;
    const mid = [(A[0] + Bp[0]) / 2, 0, (A[2] + Bp[2]) / 2];
    for (const F of all) {
      const fa = hd(F, A), fb = hd(F, Bp); if (Math.min(fa, fb) < 6) continue;
      const s = Math.abs(fa - fb) * 3 + hd(F, mid) * 0.4 + Math.max(0, Math.abs(d - 42) - 6) * 0.6 + Math.abs(A[1] - Bp[1]) * 2 + (Math.abs(A[1] - fy) + Math.abs(Bp[1] - fy)) * 3;
      if (s < bs) { bs = s; best = { bases: [A, Bp], flag: F }; }
    }
  }
  if (!best) { const A = core[0], Bp = core[Math.floor(core.length / 2)] || A; best = { bases: [A, Bp], flag: xyz(inst.hills?.[0] || A) }; }
  best.r = 2.8;
  return best;
}
