// Client view: receives snapshots/events (from network or local host), interpolates and renders everything.
import * as THREE from 'three';
import { CharacterView, NP } from './character.js';
import { MAPS, buildMap, teamBases } from './maps.js';
import { Builder, makeTex } from './builder.js';
import { FX } from './fx.js';
import { makeWeapon, freeWeapon, WEAPON_FLIGHT } from './weapons.js';
import { steerVec } from './forge.js';
const TRAP_GEO = new THREE.CylinderGeometry(0.42, 0.5, 0.12, 14), TRAP_CAP = new THREE.SphereGeometry(0.12, 10, 8);
import { F, MODES, OBJ_BY_ID, OBJ, MOVES, TEAM_COLORS, SNAP_EVERY, mulberry } from './config.js';

const tq = new THREE.Quaternion(), tq2 = new THREE.Quaternion(), tv = new THREE.Vector3(), tv2 = new THREE.Vector3();
const UPV = new THREE.Vector3(0, 1, 0), tv3 = new THREE.Vector3(), tv4 = new THREE.Vector3();
const camRay = new THREE.Raycaster();

const BUBBLE_GEO = new THREE.SphereGeometry(0.95, 20, 14);
const LEAF = ['#ffffff', '#e8f5e9', '#8bc34a', '#c0ca33', '#ff9f43'].map(c => new THREE.Color(c));
function decode(buf) {
  const dv = new DataView(buf); let o = 0;
  const tick = dv.getUint32(o); o += 4;
  const np = dv.getUint8(o); o += 1;
  const pmap = new Map();
  for (let i = 0; i < np; i++) {
    const id = dv.getUint8(o); o += 1;
    const flags = dv.getUint16(o); o += 2;
    const chg = dv.getUint8(o) / 255; o += 1;
    const ex = dv.getUint8(o); o += 1;
    const ex2 = dv.getUint8(o); o += 1;
    const P = new Float32Array(NP * 3), Q = new Float32Array(NP * 4);
    for (let k = 0; k < NP; k++) {
      P[k * 3] = dv.getInt16(o) / 100; P[k * 3 + 1] = dv.getInt16(o + 2) / 100; P[k * 3 + 2] = dv.getInt16(o + 4) / 100; o += 6;
      Q[k * 4] = dv.getInt16(o) / 32767; Q[k * 4 + 1] = dv.getInt16(o + 2) / 32767; Q[k * 4 + 2] = dv.getInt16(o + 4) / 32767; Q[k * 4 + 3] = dv.getInt16(o + 6) / 32767; o += 8;
    }
    pmap.set(id, { id, flags, chg, ex, ex2, P, Q });
  }
  const no = dv.getUint16(o); o += 2;
  const objs = new Map();
  for (let i = 0; i < no; i++) {
    const id = dv.getUint16(o); o += 2;
    const tb = dv.getUint8(o); o += 1;
    const p = [dv.getInt16(o) / 100, dv.getInt16(o + 2) / 100, dv.getInt16(o + 4) / 100]; o += 6;
    const q = [dv.getInt16(o) / 32767, dv.getInt16(o + 2) / 32767, dv.getInt16(o + 4) / 32767, dv.getInt16(o + 6) / 32767]; o += 8;
    objs.set(id, { id, type: tb & 127, armed: !!(tb & 128), p, q });
  }
  const ns = dv.getUint8(o); o += 1;
  const ms = new Float32Array(ns);
  for (let i = 0; i < ns; i++) { ms[i] = dv.getFloat32(o); o += 4; }
  return { tick, pmap, objs, ms };
}

// ---------- object visuals
const OG = {};
function stripeTex() {
  if (OG.stripe) return OG.stripe;
  const c = document.createElement('canvas'); c.width = 128; c.height = 8; const g = c.getContext('2d');
  ['#ff4757', '#ffffff', '#1e90ff', '#ffffff', '#ffd32a', '#ffffff'].forEach((col, i) => { g.fillStyle = col; g.fillRect(i * 128 / 6, 0, 128 / 6 + 1, 8); });
  OG.stripe = new THREE.CanvasTexture(c); OG.stripe.colorSpace = THREE.SRGBColorSpace; return OG.stripe;
}
function M(color, o = {}) { return new THREE.MeshStandardMaterial({ color, roughness: o.r ?? 0.6, metalness: o.m ?? 0, emissive: o.e || 0x000000, emissiveIntensity: o.ei ?? 1, map: o.map || null }); }
// ---- attack visuals that need real shapes, not just particles: sword slashes and beams
// a slash: a flat crescent in front of you. 'a' runs along the arc (0 tail → 1 leading edge), 'b' across it (inner → outer)
const SLASH_GEO = (() => {
  const n = 28, pos = [], A = [], Bv = [], idx = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n, th = -1.25 + u * 2.5;
    for (const r of [0.3, 1]) { pos.push(Math.sin(th) * r, 0, Math.cos(th) * r); A.push(u); Bv.push(r === 1 ? 1 : 0); }
    if (i < n) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('a', new THREE.Float32BufferAttribute(A, 1)); g.setAttribute('b', new THREE.Float32BufferAttribute(Bv, 1));
  g.setIndex(idx); return g;
})();
const SLASH_VS = 'attribute float a; attribute float b; varying float vA; varying float vB; void main() { vA = a; vB = b; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const SLASH_FS = `uniform vec3 uC; uniform float uP; uniform float uOp; varying float vA; varying float vB;
void main() {
  float lead = smoothstep(uP - 0.9, uP, vA) * (1.0 - smoothstep(uP, uP + 0.03, vA));
  float edge = smoothstep(0.0, 0.7, vB);
  vec3 c = mix(uC, vec3(1.0), pow(vB, 6.0) * 0.7 + lead * lead * lead * 0.3);
  gl_FragColor = vec4(c * (0.85 + lead * 0.5), min(0.92, lead * edge * uOp));
}`;
// a beam: an open tube along +z (0..1); bright where you look straight at it, soft at its edges
const BEAM_GEO = new THREE.CylinderGeometry(1, 1, 1, 14, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.5);
const BEAM_VS = 'varying vec3 vN; varying vec3 vV; void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }';
const BEAM_FS = 'uniform vec3 uC; uniform float uOp; uniform float uPow; varying vec3 vN; varying vec3 vV; void main() { float f = pow(abs(dot(normalize(vN), normalize(vV))), uPow); gl_FragColor = vec4(uC, min(1.0, f * uOp)); }';
const vfxMat = (vs, fs, u, add = true) => new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: fs, uniforms: u, transparent: true, depthWrite: false, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending, side: THREE.DoubleSide });
function mk(geo, mat, x = 0, y = 0, z = 0, parent) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; if (parent) parent.add(m); return m; }
function makeObjMesh(type) {
  const g = new THREE.Group();
  const d = OBJ[type];
  switch (type) {
    case 'crate': { const t = makeTex('planks'); mk(new THREE.BoxGeometry(0.9, 0.9, 0.9), M('#c8873f', { map: t }), 0, 0, 0, g); for (const s of [-1, 1]) mk(new THREE.BoxGeometry(0.94, 0.12, 0.94), M('#8b5a2b'), 0, 0.38 * s, 0, g); break; }
    case 'tnt': { mk(new THREE.CylinderGeometry(0.38, 0.38, 0.9, 16), M('#e8392e'), 0, 0, 0, g); mk(new THREE.CylinderGeometry(0.39, 0.39, 0.25, 16), M('#f5f5f5'), 0, 0, 0, g); mk(new THREE.CylinderGeometry(0.03, 0.03, 0.25, 6), M('#333'), 0, 0.55, 0, g); g.userData.fuse = true; break; }
    case 'beach': mk(new THREE.SphereGeometry(0.6, 20, 14), M('#ffffff', { map: stripeTex(), r: 0.35 }), 0, 0, 0, g); break;
    case 'bowling': { mk(new THREE.SphereGeometry(0.33, 18, 12), M('#2b2d42', { r: 0.15, m: 0.3 }), 0, 0, 0, g); for (const [x, z] of [[0.1, 0.25], [-0.08, 0.27], [0.02, 0.3]]) mk(new THREE.SphereGeometry(0.04, 6, 4), M('#000'), x, 0.12, z * 0.95, g); break; }
    case 'banana': { const b = mk(new THREE.BoxGeometry(0.45, 0.12, 0.18), M('#ffe135', { r: 0.5 }), 0, 0, 0, g); mk(new THREE.BoxGeometry(0.06, 0.1, 0.12), M('#5a3d1e'), 0.25, 0.03, 0, g); mk(new THREE.BoxGeometry(0.06, 0.08, 0.1), M('#5a3d1e'), -0.25, 0.03, 0, g); b.scale.set(1, 1, 1); break; }
    case 'fish': { mk(new THREE.BoxGeometry(0.24, 0.3, 0.8), M('#7fb3d5', { r: 0.3, m: 0.2 }), 0, 0, 0.05, g); mk(new THREE.BoxGeometry(0.08, 0.36, 0.22), M('#5d8fb3'), 0, 0, -0.45, g); for (const s of [-1, 1]) mk(new THREE.BoxGeometry(0.02, 0.07, 0.07), M('#111'), 0.13 * s, 0.05, 0.32, g); break; }
    case 'anvil': { mk(new THREE.BoxGeometry(0.5, 0.15, 0.8), M('#4a4e57', { m: 0.7, r: 0.35 }), 0, 0.15, 0, g); mk(new THREE.BoxGeometry(0.28, 0.2, 0.4), M('#3a3d44', { m: 0.7 }), 0, -0.02, 0, g); mk(new THREE.BoxGeometry(0.46, 0.1, 0.6), M('#3a3d44', { m: 0.7 }), 0, -0.17, 0, g); break; }
    case 'bomb': { mk(new THREE.SphereGeometry(0.36, 18, 12), M('#1b1b1b', { r: 0.3, m: 0.4 }), 0, 0, 0, g); mk(new THREE.CylinderGeometry(0.1, 0.1, 0.12, 8), M('#555'), 0, 0.38, 0, g); g.userData.fuse = true; break; }
    case 'coin': { const c = mk(new THREE.CylinderGeometry(0.28, 0.28, 0.08, 18), M('#ffcf33', { m: 0.8, r: 0.25, e: '#5a3d00' }), 0, 0, 0, g); c.rotation.x = 0; g.userData.spin = true; break; }
    case 'lavabomb': mk(new THREE.IcosahedronGeometry(0.5, 0), M('#ff5a1f', { e: '#ff3300', ei: 1.4 }), 0, 0, 0, g); g.userData.trail = '#ff8a2a'; break;
    case 'meteor': mk(new THREE.IcosahedronGeometry(0.75, 0), M('#5b4636', { e: '#ff4400', ei: 0.6 }), 0, 0, 0, g); g.userData.trail = '#ffb040'; break;
    case 'cannonball': mk(new THREE.SphereGeometry(0.3, 14, 10), M('#222', { m: 0.6, r: 0.4 }), 0, 0, 0, g); break;
    case 'rubble': { const t = makeTex('rock'); const m = mk(new THREE.DodecahedronGeometry(0.34, 0), new THREE.MeshStandardMaterial({ color: '#8d8277', map: t, roughness: 0.95, flatShading: true }), 0, 0, 0, g); m.scale.set(1, 0.75, 0.9); break; }
    case 'toast': { mk(new THREE.BoxGeometry(0.85, 0.85, 0.2), M('#c98a45', { r: 0.9 }), 0, 0, 0, g); mk(new THREE.BoxGeometry(0.72, 0.72, 0.21), M('#f2d49b', { r: 0.95 }), 0, -0.03, 0, g); break; }
    case 'flag': {
      // pole, gold tip, cloth (coloured by whoever holds it) and a tall faint beam so you can find it across the map
      mk(new THREE.CylinderGeometry(0.045, 0.045, 1.5, 8), M('#d9d9d9', { m: 0.6, r: 0.3 }), 0, 0, 0, g);
      mk(new THREE.SphereGeometry(0.08, 10, 8), M('#ffd32a', { m: 0.8, r: 0.25, e: '#7a5a00' }), 0, 0.78, 0, g);
      const cloth = mk(new THREE.BoxGeometry(0.03, 0.42, 0.62), M('#ffffff', { r: 0.8, e: '#ffffff', ei: 0.15 }), 0, 0.5, 0.33, g);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 26, 10, 1, true), new THREE.MeshBasicMaterial({ color: '#ffd32a', transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
      beam.position.y = 13.5; g.add(beam);
      g.userData.cloth = cloth; g.userData.beam = beam; break;
    }
    case 'duck': { mk(new THREE.BoxGeometry(0.5, 0.38, 0.6), M('#ffd700', { r: 0.3 }), 0, -0.08, 0, g); mk(new THREE.BoxGeometry(0.3, 0.3, 0.3), M('#ffd700', { r: 0.3 }), 0, 0.22, 0.17, g); mk(new THREE.BoxGeometry(0.16, 0.06, 0.14), M('#ff8c1a'), 0, 0.18, 0.38, g); for (const s of [-1, 1]) mk(new THREE.BoxGeometry(0.04, 0.06, 0.02), M('#111'), 0.08 * s, 0.27, 0.33, g); break; }
    case 'watermelon': { const w = mk(new THREE.SphereGeometry(0.42, 18, 12), M('#3f8f3a', { r: 0.4 }), 0, 0, 0, g); w.scale.set(1, 0.92, 1.12); for (let i = 0; i < 6; i++) { const s = mk(new THREE.TorusGeometry(0.42, 0.05, 4, 24, Math.PI), M('#2b6b2a', { r: 0.4 }), 0, 0, 0, g); s.rotation.set(0, i * Math.PI / 6, Math.PI / 2); s.scale.set(0.92, 1.12, 1); } break; }
    case 'melon': { mk(new THREE.BoxGeometry(0.4, 0.2, 0.3), M('#e84a5f', { r: 0.6 }), 0, 0, 0, g); mk(new THREE.BoxGeometry(0.41, 0.07, 0.31), M('#3f8f3a'), 0, -0.1, 0, g); for (const x of [-0.1, 0.08]) mk(new THREE.BoxGeometry(0.04, 0.02, 0.04), M('#222'), x, 0.105, 0.03, g); break; }
    case 'firework': { mk(new THREE.CylinderGeometry(0.13, 0.13, 0.62, 12), M('#e84393', { r: 0.5 }), 0, -0.05, 0, g); mk(new THREE.CylinderGeometry(0.135, 0.135, 0.12, 12), M('#ffd32a', { r: 0.4 }), 0, 0.05, 0, g); mk(new THREE.ConeGeometry(0.15, 0.22, 12), M('#3fe0ff', { r: 0.4 }), 0, 0.37, 0, g); mk(new THREE.CylinderGeometry(0.02, 0.02, 0.5, 5), M('#8d6e63'), 0.1, -0.5, 0, g); g.userData.fuse = true; g.userData.rocket = true; break; }
    case 'boomerang': { const m = M('#e17055', { r: 0.5 }); for (const s of [-1, 1]) { const arm = mk(new THREE.BoxGeometry(0.44, 0.08, 0.16), m, s * 0.17, 0, -0.05, g); arm.rotation.y = s * 0.45; } mk(new THREE.BoxGeometry(0.2, 0.085, 0.06), M('#fdcb6e'), 0, 0, 0.03, g); break; }
    case 'tire': { const t = mk(new THREE.TorusGeometry(0.3, 0.15, 10, 22), M('#2d3436', { r: 0.85 }), 0, 0, 0, g); t.rotation.y = Math.PI / 2; const h = mk(new THREE.CylinderGeometry(0.17, 0.17, 0.16, 14), M('#b2bec3', { m: 0.7, r: 0.3 }), 0, 0, 0, g); h.rotation.z = Math.PI / 2; break; }
    case 'pie': { mk(new THREE.CylinderGeometry(0.3, 0.24, 0.1, 18), M('#d9a25e', { r: 0.8 }), 0, -0.02, 0, g); mk(new THREE.SphereGeometry(0.27, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), M('#fffaf0', { r: 0.7 }), 0, 0.03, 0, g).scale.y = 0.45; mk(new THREE.SphereGeometry(0.06, 8, 6), M('#e74c3c', { r: 0.3 }), 0, 0.16, 0, g); break; }
    default: mk(new THREE.BoxGeometry(0.5, 0.5, 0.5), M(d?.color || '#888'), 0, 0, 0, g);
  }
  return g;
}
function disposeGroup(g) { g.traverse(o => { if (o.isMesh) { o.geometry.dispose(); if (o.material.map && o.material.map !== OG.stripe && !o.material.map.isCanvasTexture) o.material.map.dispose(); o.material.dispose(); } }); }

const CAUSE_TXT = { lava: '🔥 got toasted', water: '💦 went for a swim', fall: '💨 fell off', space: '🌌 drifted into space', bomb: '💣 exploded' };
const HIT_WORDS = ['POW!', 'BONK!', 'WHAM!', 'OOF!', 'BAM!', 'SMACK!', 'THWACK!'];
const YEET_WORDS = ['YEET!', 'YEEEET!', 'BYE!', 'SEE YA!', 'SKADOOSH!'];

export class Client {
  constructor(app) {
    this.app = app;
    const { engine } = app;
    this.engine = engine; this.scene = engine.scene; this.camera = engine.camera;
    this.fx = new FX(this.scene, engine.q);
    this.views = new Map(); this.objViews = new Map();
    this.snaps = []; this.fxq = []; this.off = null; this.delay = app.remote ? 0.11 : 0.025; this.delayTo = this.delay; this.jit = 0.03;
    this.myId = -1; this.fcdEnd = [0, 0, 0, 0, 0]; this.players = new Map(); this.lobby = null; this.hud = null;
    this.camT = new THREE.Vector3(0, 2, 0); this.shake = 0; this.spectate = null;
    this.fpB = 0; this.fpPos = new THREE.Vector3(); this.bobPh = 0; this.landDip = 0; this.fpGround = true; this.fpVy = 0; this.camDist = 6; this.canGrab = false;
    this.texts = []; this.vstate = new Map();
    this.lastSend = 0; this.lastInput = '';
    this.markers = [];
    this.crumbling = new Map(); this.falling = [];
    this.zones = []; this.ghosts = []; this.fprojs = new Map(); this.forbits = []; this.ftraps = new Map(); this.fprops = new Map();
    this.t = 0;
    app.input.onSpectate = () => { if (this.spectating) this.nextSpectate(); };
  }
  // ------------------------------------------------ network in
  onMessage(m) {
    if (m instanceof ArrayBuffer) return this.onSnap(m);
    const ui = this.app.ui;
    switch (m.t) {
      case 'welcome': this.myId = m.id; this.code = m.code; ui.setCode(m.code); break;
      case 'lobby':
        this.lobby = m;
        for (const p of m.players) this.players.set(p.id, p);
        for (const id of [...this.players.keys()]) if (!m.players.find(p => p.id === id)) { this.players.delete(id); this.dropView(id); }
        for (const p of m.players) { const v = this.views.get(p.id); if (v && (v.color !== p.color || v.accKey !== JSON.stringify(p.acc || {}))) this.dropView(p.id); }
        ui.lobby(m, this.myId);
        break;
      case 'round': this.loadMap(m.map, m.mode, m.lobby); ui.round(m); break;
      case 'fx': for (const e of m.e) this.fxq.push([m.k, e]); break;
      case 'hud': this.hud = m; if (m.brk) for (const i of m.brk) this.breakVis(i, this.hudSeen); this.hudSeen = true; ui.hudData(m, this); break;
      case 'results': ui.results(m, this.myId); { const me = m.rows.find(r => r.id === this.myId); this.app.sfx.play(me && (m.team != null ? me.team === m.team : me.place === 1) ? 'win' : 'lose'); if (m.rows[0]) { const v = this.views.get(m.rows[0].id); if (v) { const p = v.meshes[1].position; this.fx.confetti(p.x, p.y + 1, p.z, 140); } } } break;
      case 'full': if (this.app.onFull) this.app.onFull(); else { ui.toast('That room is full (8 players).'); this.app.leave?.(); } break;
    }
  }
  onSnap(buf) {
    const s = decode(buf);
    const last = this.snaps[this.snaps.length - 1];
    if (last && s.tick < last.tick) { this.snaps.length = 0; this.off = null; }
    const now = performance.now() / 1000, sample = now - s.tick / 60;
    if (this.off === null || sample < this.off) this.off = sample; else this.off += (sample - this.off) * 0.02;
    // online, measure how unevenly snapshots arrive and only buffer as much as that needs: a steady connection
    // plays closer to live (less input lag), a jittery one buffers more so movement stays smooth
    if (this.app.remote && this.off !== null) {
      const late = sample - this.off;
      this.jit = late > this.jit ? this.jit + (late - this.jit) * 0.3 : this.jit + (late - this.jit) * 0.01;
      this.delayTo = Math.min(0.25, Math.max(0.065, SNAP_EVERY / 60 + 0.025 + this.jit * 1.3));
    }
    this.snaps.push(s);
    if (this.snaps.length > 90) this.snaps.shift();
  }
  // ------------------------------------------------ map
  loadMap(mapId, mode, lobby) {
    if (this.B) this.B.dispose();
    for (const [id, v] of this.objViews) { this.scene.remove(v); disposeGroup(v); }
    this.objViews.clear();
    for (const m of this.markers) { this.scene.remove(m.mesh); m.mesh.geometry.dispose(); m.mesh.material.dispose(); }
    this.markers = [];
    this.fx.clear(); this.fxq.length = 0; this.snaps.length = 0; this.off = null;
    this.mapId = mapId; this.mode = mode; this.isLobby = lobby;
    this.crumbling.clear(); this.falling.length = 0; this.hudSeen = false; this.zones = []; this.clearGhosts(); this.clearVfx();
    this.def = MAPS[mapId];
    this.B = new Builder(null, this.scene, this.engine.q.low);
    this.inst = buildMap(mapId, this.B, { mode, rng: mulberry(1) });
    this.floorShadows();
    this.engine.applyTheme(this.def.theme);
    this.engine.warmUp();
    this.hud = null; this.spectate = null;
    const xf = (p) => this.inst.xform ? this.inst.xform(p) : p;
    if (mode === 'koth') {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 3, 40, 1, true), new THREE.MeshBasicMaterial({ color: '#ffd32a', transparent: true, opacity: 0.25, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
      this.scene.add(mesh); this.markers.push({ mesh, kind: 'hill', xf });
    }
    if (mode === 'flag') {
      const tb = teamBases(this.inst);
      tb.bases.forEach((b, t) => {
        const mesh = new THREE.Mesh(new THREE.CylinderGeometry(tb.r, tb.r, 2.4, 40, 1, true), new THREE.MeshBasicMaterial({ color: TEAM_COLORS[t], transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
        this.scene.add(mesh); this.markers.push({ mesh, kind: 'base', b, t, xf });
      });
    }
    if (mode === 'race') {
      this.inst.cps.forEach((c, i) => {
        const mesh = new THREE.Mesh(new THREE.TorusGeometry(c[3], 0.12, 8, 40), new THREE.MeshBasicMaterial({ color: '#2ed573', transparent: true, opacity: 0.5, depthWrite: false }));
        mesh.rotation.x = Math.PI / 2; this.scene.add(mesh); this.markers.push({ mesh, kind: 'cp', i, xf });
      });
    }
  }
  dispose() {
    if (this.B) this.B.dispose();
    for (const [, v] of this.views) v.dispose(this.scene); this.views.clear(); this.clearGhosts();
    for (const [, g] of this.objViews) { this.scene.remove(g); disposeGroup(g); } this.objViews.clear();
    for (const m of this.markers) { this.scene.remove(m.mesh); m.mesh.geometry.dispose(); m.mesh.material.dispose(); }
    this.markers = [];
    this.fx.dispose();
    document.getElementById('texts').innerHTML = '';
  }
  clearGhosts() {
    for (const g of this.ghosts || []) g.v.dispose(this.scene); this.ghosts = [];
    // forged projectiles, orbiting pieces, mines and weapons in hand
    for (const [, q] of this.fprojs || []) freeWeapon(q.g);
    for (const o of this.forbits || []) for (const g of o.gs) freeWeapon(g);
    for (const [, m] of this.ftraps || []) freeWeapon(m.g);
    for (const [, h] of this.fprops || []) freeWeapon(h.g);
    this.fprojs = new Map(); this.forbits = []; this.ftraps = new Map(); this.fprops = new Map();
  }
  // the forged weapon in your hand while you use it (in the lower right arm, sticking out of the fist)
  // charging a forged attack: your weapon out and glowing brighter, energy pulled in to your hands, rings tightening
  // at your feet, and a flash (with "MAX!") once it's fully charged
  chargeFx(id, v, st, P, dt, fc) {
    const c = st.chg, col = fc.c, fx = this.fx, pf = this.players.get(id)?.forges?.[fc.slot], wpn = fc.weapon || pf?.weapon;
    const hx = P[18], hy = P[19], hz = P[20]; // right forearm (the weapon hand)
    if (wpn) {
      this.holdWeapon(id, wpn, pf?.color || fc.col, 0.3);
      const h = this.fprops.get(id);
      if (h && !h.glow) {
        h.glow = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }); h.glow.userData.own = true;
        const ms = []; h.g.traverse(o => { if (o.isMesh && !o.userData.shell) ms.push(o); });
        h.shells = ms.map(m => { const s = new THREE.Mesh(m.geometry, h.glow); s.userData.shell = true; s.scale.setScalar(1.3); s.renderOrder = 4; m.add(s); return s; });
      }
      if (h?.glow) {
        h.g.scale.setScalar(0.85 * (1 + 0.35 * c)); // the weapon swells as it charges
        h.glow.opacity = 0.35 + 0.6 * c + (c > 0.98 ? Math.sin(this.t * 26) * 0.2 : 0);
        if (h.shells.length && Math.random() < 0.35 + c) { h.shells[Math.floor(Math.random() * h.shells.length)].getWorldPosition(tv); fx.sparks(tv.x, tv.y, tv.z, 1, Math.random() < 0.3 ? '#ffffff' : col, 1 + 2.5 * c, 0.3, 0.09, 1); }
      }
    }
    // energy streaming in from all around to the hands
    const n = Math.random() < 0.5 + c ? (c > 0.6 ? 2 : 1) : 0;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28, b = (Math.random() - 0.3) * 1.6, r = 1.3 + Math.random() * 0.6, sx = P[3] + Math.cos(a) * r, sy = P[4] + b, sz = P[5] + Math.sin(a) * r, L = 0.32;
      fx.norm.add(sx, sy, sz, (hx - sx) / L, (hy - sy) / L, (hz - sz) / L, L, 0.12 + 0.12 * c, 0.05, col, 0, 0, 0.9);
    }
    if ((fc.ring -= dt) <= 0) { fc.ring = 0.32 - 0.14 * c; fx.ring(P[0], P[1] - 0.85, P[2], 0.6 + 0.9 * (1 - c), col, 0.3, 0.4 + 0.4 * c); }
    if (c >= 0.99 && !fc.full) {
      fc.full = true;
      fx.ring(P[0], P[1] - 0.85, P[2], 2, col, 0.45, 0.9); fx.ring(P[3], P[4], P[5], 1.2, '#ffffff', 0.25); fx.sparks(hx, hy, hz, 18, col, 4, 0.4, 0.14, 0);
      if (id === this.myId) this.app.sfx.play('ding', null, 1.5); // (the charge bar says MAX!)
    }
  }
  endCharge(id) {
    this.fchgs?.delete(id);
    const h = this.fprops.get(id);
    if (h?.glow) { for (const s of h.shells) s.removeFromParent(); h.glow.dispose(); h.glow = null; h.shells = null; h.g.scale.setScalar(0.85); }
  }
  holdWeapon(who, kind, col, dur) {
    const v = this.views.get(who); if (!v || !kind) return;
    let h = this.fprops.get(who);
    if (h && (h.kind !== kind || h.v !== v)) { freeWeapon(h.g); h = null; }
    if (!h) { const g = makeWeapon(kind, col); g.scale.setScalar(0.85); g.position.set(0, -0.17, 0.02); g.rotation.set(Math.PI * 0.72, 0, 0); v.meshes[6].add(g); h = { g, kind, v, until: 0 }; this.fprops.set(who, h); }
    h.g.visible = true; h.until = Math.max(h.until, this.t + dur);
  }
  // projectiles fly and steer the same way the host does (toward the target's chest), orbits circle their owner
  // a glowing crescent sweeping across in front of someone: the swing of a sword (or a claw, an axe...)
  // (the coloured one is drawn solid so it keeps its colour on a bright map; the bright edge on top glows)
  slash(x, y, z, yaw, r, col, sd = 1, tilt = 0, life = 0.34, glow = false) {
    const m = new THREE.Mesh(SLASH_GEO, vfxMat(SLASH_VS, SLASH_FS, { uC: { value: new THREE.Color(col) }, uP: { value: 0 }, uOp: { value: glow ? 0.8 : 1.15 } }, glow));
    m.rotation.order = 'YXZ'; m.rotation.set(0, yaw, tilt); m.position.set(x, y, z); m.scale.set(r * sd, r, r); m.frustumCulled = false; m.renderOrder = 5;
    this.addVfx({ kind: 'slash', m, t: 0, life, add: glow });
  }
  // a beam from (x,y,z) to (x2,y2,z2): a white-hot core inside a thicker glow in the attack's colour, flaring then thinning out
  beam(x, y, z, x2, y2, z2, w, col, life = 0.5) {
    const g = new THREE.Group(), L = Math.max(0.1, Math.hypot(x2 - x, y2 - y, z2 - z));
    const glow = new THREE.Mesh(BEAM_GEO, vfxMat(BEAM_VS, BEAM_FS, { uC: { value: new THREE.Color(col) }, uOp: { value: 1.3 }, uPow: { value: 1.3 } }));
    const core = new THREE.Mesh(BEAM_GEO, vfxMat(BEAM_VS, BEAM_FS, { uC: { value: new THREE.Color('#ffffff').lerp(new THREE.Color(col), 0.15) }, uOp: { value: 1.4 }, uPow: { value: 0.8 } }));
    for (const m of [glow, core]) { m.frustumCulled = false; m.renderOrder = 5; g.add(m); }
    g.position.set(x, y, z); g.lookAt(x2, y2, z2);
    this.addVfx({ kind: 'beam', m: g, glow, core, t: 0, life, w, L });
  }
  addVfx(v) {
    if (!this.vfx) this.vfx = [];
    if (this.vfx.length >= 24) this.dropVfx(this.vfx.shift());
    this.scene.add(v.m); this.vfx.push(v);
    if (v.kind === 'beam') this.animVfx(0); // so it shows this very frame
  }
  dropVfx(v) { this.scene.remove(v.m); v.m.traverse(o => o.material?.dispose()); }
  clearVfx() { if (this.vfx) { for (const v of this.vfx) this.dropVfx(v); this.vfx.length = 0; } }
  animVfx(dt) {
    for (let i = this.vfx.length - 1; i >= 0; i--) {
      const v = this.vfx[i]; v.t += dt; const u = v.t / v.life;
      if (u >= 1) { this.dropVfx(v); this.vfx.splice(i, 1); continue; }
      if (v.kind === 'slash') {
        const s = Math.min(1, u / 0.5), U = v.m.material.uniforms;
        U.uP.value = 1.25 * (1 - (1 - s) * (1 - s)); U.uOp.value = (v.add ? 0.8 : 1.15) * (u < 0.5 ? 1 : 1 - (u - 0.5) / 0.5);
      } else {
        const flare = u < 0.12 ? 0.6 + u / 0.12 * 0.6 : 1.2 * (1 - (u - 0.12) / 0.88) + 0.05, wob = 1 + Math.sin(v.t * 70) * 0.08;
        v.glow.scale.set(v.w * flare * wob, v.w * flare * wob, v.L); v.core.scale.set(v.w * 0.32 * flare, v.w * 0.32 * flare, v.L);
        v.glow.material.uniforms.uOp.value = Math.min(1.3, 2 * (1 - u)); v.core.material.uniforms.uOp.value = 1.6 * (1 - u * u);
      }
    }
  }
  animForge(dt) {
    // a passive weapon attack: you always carry the weapon
    for (const [id, p] of this.players) { const pw = p.forges?.find(x => x?.passive && x.weapon); if (pw && this.cur?.get(id) && !(this.cur.get(id).flags & F.DEAD)) this.holdWeapon(id, pw.weapon, pw.color, 0.3); }
    this.app.ui.fbarTick?.(this.fcdEnd);
    const fx = this.fx, chest = (id) => { const st = this.cur?.get(id); return st ? [st.P[3], st.P[4], st.P[5]] : null; };
    for (const [id, q] of this.fprojs) {
      q.t += dt;
      if (q.t > q.life + 1.5) { freeWeapon(q.g); this.fprojs.delete(id); continue; }
      if (q.ret && !q.back && q.t > (q.life - 1.6) / 2) q.back = true;
      const c = q.back ? chest(q.who) : q.turn > 0 && q.tgt >= 0 ? chest(q.tgt) : null;
      if (c) {
        [q.vx, q.vy, q.vz] = steerVec(q.vx, q.vy, q.vz, c[0] - q.x, c[1] - q.y, c[2] - q.z, (q.back ? 5 : q.turn) * dt * (q.t < 0.12 ? 0.3 : 1));
      }
      q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt;
      q.g.position.set(q.x, q.y, q.z); tv.set(q.x + q.vx, q.y + q.vy, q.z + q.vz); q.g.lookAt(tv);
      if (q.fl === 'point') q.w.rotation.set(Math.PI / 2, 0, 0);
      else if (q.fl === 'flip') q.w.rotation.set(q.t * 16, 0, 0);
      else if (q.fl === 'flat') q.w.rotation.set(Math.PI / 2, 0, q.t * 22);
      else q.w.rotation.set(q.t * 5, q.t * 7, 0);
      fx.trail(q.x, q.y, q.z, q.col, q.kind ? 0.22 : 0.45, 0.3);
      if (Math.random() < 0.3) this.forgeFlavor(q.x, q.y, q.z, q.els[Math.floor(Math.random() * q.els.length)], q.col, 0.3);
    }
    for (let i = this.forbits.length - 1; i >= 0; i--) {
      const o = this.forbits[i]; o.t += dt;
      const c = chest(o.who);
      if (o.t > o.dur || !c) { for (const g of o.gs) { fx.puff(g.position.x, g.position.y, g.position.z, 3, o.col, 0.2, 1, 0.4, 0.2, 0.5, 0.3, 0.4); freeWeapon(g); } this.forbits.splice(i, 1); continue; }
      const th = o.ang + o.t * 4.2;
      o.gs.forEach((g, k) => {
        const pa = th + k * 6.2832 / o.n, x = c[0] + o.off[0] + Math.cos(pa) * o.r, z = c[2] + o.off[1] + Math.sin(pa) * o.r, y = c[1] + Math.sin(o.t * 3 + k) * 0.12;
        g.position.set(x, y, z); g.rotation.set(0, -pa - Math.PI / 2, 0);
        if (Math.random() < 0.25) fx.trail(x, y, z, o.col, 0.3, 0.25);
      });
    }
    for (const [, m] of this.ftraps) {
      m.t += dt; const armed = m.t > 0.7;
      m.mat.emissiveIntensity = !armed ? 0.25 : Math.sin(m.t * (m.t > 8 ? 22 : 9)) > 0 ? 1.8 : 0.35;
      if (armed && (m.ring -= dt) <= 0) { m.ring = 1.1; fx.ring(m.x, m.y + 0.06, m.z, Math.max(1.3, m.r * 0.55), m.col, 0.5, 0.35); }
    }
    for (const [who, h] of this.fprops) if (this.t > h.until || this.views.get(who) !== h.v) { freeWeapon(h.g); this.fprops.delete(who); }
  }
  // forge clones (follow your moves beside you) and decoys (a frozen copy of you)
  addGhost(who, kind, dx, dz, dur, col) {
    const p = this.players.get(who), st = this.cur?.get(who); if (!p || !st || this.ghosts.length > 12) return;
    const v = new CharacterView(this.scene, p.color, p.name, true, p.acc);
    v.tag.visible = kind === 'decoy' && who !== this.myId;
    if (kind === 'clone') { v.setTint(col, 0.45); v.setAlpha(0.5); for (const m of v.mats) if (m.emissive) m.emissive.set(col).multiplyScalar(0.35); }
    this.ghosts.push({ v, who, kind, dx, dz, dur, t: 0, col, P: Float32Array.from(st.P), Q: Float32Array.from(st.Q), P2: new Float32Array(NP * 3) });
    const x = st.P[0] + dx, y = st.P[1], z = st.P[2] + dz;
    if (kind === 'clone') { this.fx.puff(x, y, z, 6, col, 0.4, 1.5, 0.5, 0.3, 0.8, 0.4, 0.5); this.fx.sparks(x, y + 0.5, z, 10, col, 3, 0.4, 0.14, 0); }
  }
  animGhosts(dt) {
    for (let i = this.ghosts.length - 1; i >= 0; i--) {
      const g = this.ghosts[i]; g.t += dt;
      if (g.t > g.dur) {
        if (g.kind === 'clone') this.fx.puff(g.P2[0], g.P2[1], g.P2[2], 6, g.col, 0.4, 1.2, 0.5, 0.3, 0.8, 0.4, 0.45);
        g.v.dispose(this.scene); this.ghosts.splice(i, 1); continue;
      }
      if (g.kind === 'clone') { const st = this.cur.get(g.who); if (st) { g.P = st.P; g.Q = st.Q; } }
      const P = g.P, P2 = g.P2, bob = g.kind === 'decoy' ? Math.sin(g.t * 2.5) * 0.012 : 0;
      for (let k = 0; k < NP; k++) { P2[k * 3] = P[k * 3] + g.dx; P2[k * 3 + 1] = P[k * 3 + 1] + bob; P2[k * 3 + 2] = P[k * 3 + 2] + g.dz; }
      g.v.setPose(P2, g.Q);
      if (g.kind === 'clone') { g.v.setAlpha(0.5 * Math.max(0.05, Math.min(1, g.t / 0.15, (g.dur - g.t) / 0.3))); if (Math.random() < 0.3) this.fx.sparks(P2[3], P2[4], P2[5], 1, g.col, 0.5, 0.4, 0.12, 1); }
      g.v.animate({ t: this.t, dt, speed: 0, air: false, rag: false });
    }
  }
  dropView(id) { const v = this.views.get(id); if (v) { if (v.bubble) { this.scene.remove(v.bubble); v.bubble.material.dispose(); } v.dispose(this.scene); this.views.delete(id); } }
  getView(id) {
    let v = this.views.get(id);
    if (!v) {
      const p = this.players.get(id);
      if (!p) return null;
      v = new CharacterView(this.scene, p.color, p.name, this.engine.q.low, p.acc);
      v.color = p.color; v.accKey = JSON.stringify(p.acc || {}); v.tag.visible = id !== this.myId;
      this.views.set(id, v);
    }
    return v;
  }
  me() { return this.cur && this.cur.get(this.myId); }
  // a hit with weight: whoever took it flashes white, and a big one close to you freezes the action for a split second
  impact(x, y, z, m) {
    let best = null, bd = 1.6;
    if (this.cur) for (const [id, s] of this.cur) { const d = Math.hypot(s.P[3] - x, s.P[4] - y, s.P[5] - z); if (d < bd) { bd = d; best = id; } }
    const v = best != null && this.views.get(best); if (v) v.hitT = 0.11;
    const now = performance.now() / 1000;
    if (m > 1.2 && this.near(x, y, z, 14) && now > (this.hsNext || 0)) { this.hs = Math.min(0.09, 0.035 + m * 0.02); this.hsNext = now + 0.3; }
  }
  // floor slabs are most of the map's pieces, and a slab with nothing under it casts its shadow into thin air.
  // Only slabs over another floor keep their shadow (a falling slab gets one back), which cuts the shadow pass a lot.
  floorShadows() {
    const fl = this.B.brk.filter(e => e.floor && e.he);
    for (const e of fl) {
      const under = fl.some(o => o !== e && o.y + o.he[1] < e.y - e.he[1] - 0.5 && Math.abs(o.x - e.x) < o.he[0] + e.he[0] && Math.abs(o.z - e.z) < o.he[2] + e.he[2]);
      if (!under) for (const m of e.meshes) m.castShadow = false;
    }
  }
  breakVis(i, drop = false) {
    const e = this.B?.brk[i]; if (!e || e.dead) return false;
    e.dead = true; this.crumbling.delete(e);
    for (const m of e.meshes) {
      const k = this.B.solids.indexOf(m); if (k >= 0) this.B.solids.splice(k, 1);
      if (m.userData.p0) m.position.copy(m.userData.p0);
      // floor slabs tumble down out of sight instead of vanishing
      if (drop && e.floor) { m.castShadow = !this.engine.q.low; this.falling.push({ m, t: 0, vy: 0, sx: (Math.random() - 0.5) * 1.2, sz: (Math.random() - 0.5) * 1.2 }); }
      else m.visible = false;
    }
    return true;
  }
  // a tile that is about to drop: shake it and make it glow hot
  crumbleVis(i) {
    const e = this.B?.brk[i]; if (!e || e.dead || this.crumbling.has(e)) return;
    for (const m of e.meshes) {
      m.userData.p0 = m.position.clone();
      if (m.material.emissive) { m.material = m.material.clone(); this.B.mats['crumble' + i + '_' + m.id] = m.material; m.material.emissive.set('#ff3a1a'); m.material.emissiveIntensity = 0; }
    }
    this.crumbling.set(e, this.t);
  }
  animMap(dt) {
    for (const [e, t0] of this.crumbling) {
      const k = Math.min(1, (this.t - t0) / 2.6), j = 0.02 + k * k * 0.14;
      for (const m of e.meshes) {
        const p = m.userData.p0; m.position.set(p.x + (Math.random() - 0.5) * j, p.y - k * 0.12 + (Math.random() - 0.5) * j * 0.5, p.z + (Math.random() - 0.5) * j);
        if (m.material.emissive) m.material.emissiveIntensity = k * (0.5 + 0.5 * Math.sin(this.t * (8 + k * 14)));
      }
    }
    for (let i = this.falling.length - 1; i >= 0; i--) {
      const f = this.falling[i]; f.t += dt; f.vy -= 22 * dt;
      f.m.position.y += f.vy * dt; f.m.rotation.x += f.sx * dt; f.m.rotation.z += f.sz * dt;
      if (f.t > 2.2) { f.m.visible = false; this.falling.splice(i, 1); }
    }
  }
  // ------------------------------------------------ per-frame
  frame(dt) {
    this.t += dt;
    const app = this.app, input = app.input;
    if (!this.snaps.length || !this.inst) { this.engine.render(); return; }
    const now = performance.now() / 1000;
    this.delay += (this.delayTo - this.delay) * Math.min(1, dt * 0.8); // ease, so the playback never visibly jumps
    // hit-stop: the picture nearly stops for a moment on a big hit, then catches back up a little faster than real time
    if (this.hs > 0) { this.hs -= dt; this.hsOff = (this.hsOff || 0) + dt * 0.85; } else if (this.hsOff > 0) this.hsOff = Math.max(0, this.hsOff - dt * 0.6);
    const rtick = (now - this.off - this.delay - (this.hsOff || 0)) * 60;
    let a = this.snaps[0], b = a;
    for (let i = 0; i < this.snaps.length; i++) {
      if (this.snaps[i].tick <= rtick) { a = this.snaps[i]; b = this.snaps[i + 1] || a; } else break;
    }
    const ia = this.snaps.indexOf(a); if (ia > 1) this.snaps.splice(0, ia - 1);
    const al = b === a ? 0 : Math.min(1, Math.max(0, (rtick - a.tick) / (b.tick - a.tick)));
    this.rtick = rtick;
    // map state
    if (b.ms.length) { const ms = new Array(b.ms.length); for (let i = 0; i < ms.length; i++) ms[i] = a.ms.length === b.ms.length ? a.ms[i] + (b.ms[i] - a.ms[i]) * al : b.ms[i]; this.inst.apply(ms); }
    this.inst.frame(dt, this.hud ? this.hud.pt : this.t, this);
    if (this.crumbling.size || this.falling.length) this.animMap(dt);
    if (this.zones.length) this.animZones(dt);
    // players
    this.cur = new Map();
    const seen = new Set();
    for (const [id, pb] of b.pmap) {
      const pa = a.pmap.get(id) || pb;
      const v = this.getView(id); if (!v) continue;
      seen.add(id);
      const P = v._P || (v._P = new Float32Array(NP * 3)), Q = v._Q || (v._Q = new Float32Array(NP * 4)); // reused: no garbage every frame
      for (let i = 0; i < NP * 3; i++) P[i] = pa.P[i] + (pb.P[i] - pa.P[i]) * al;
      for (let i = 0; i < NP; i++) { tq.fromArray(pa.Q, i * 4); tq2.fromArray(pb.Q, i * 4); tq.slerp(tq2, al); tq.toArray(Q, i * 4); }
      const st = { id, flags: pb.flags, chg: pb.chg, ex: pb.ex, ex2: pb.ex2, P, Q };
      this.cur.set(id, st);
      if (pb.flags & F.DEAD) { v.setVisible(false); if (v.bubble) v.bubble.visible = false; continue; }
      // the decoy trick: invisible to everyone else, see-through to you
      const hid = (pb.ex2 & 8) && id !== this.myId;
      if (hid) { v.setVisible(false); if (v.bubble) v.bubble.visible = false; if (Math.random() < 0.04) this.fx.sparks(P[3], P[4], P[5], 1, '#ffffff', 0.4, 0.4, 0.1, 0); continue; }
      v.setAlpha(pb.ex2 & 8 ? 0.3 : 1);
      v.setVisible(true);
      v.setPose(P, Q);
      this.effects(id, v, st, dt);
    }
    for (const [id, v] of this.views) if (!seen.has(id)) { v.setVisible(false); if (v.bubble) v.bubble.visible = false; }
    if (this.ghosts.length) this.animGhosts(dt);
    this.animForge(dt);
    if (this.vfx?.length) this.animVfx(dt);
    // objects
    for (const [id, ob] of b.objs) {
      const oa = a.objs.get(id) || ob;
      let g = this.objViews.get(id);
      if (!g) { const def = OBJ_BY_ID[ob.type]; if (!def) continue; g = makeObjMesh(def.key); g.userData.type = def.key; this.scene.add(g); this.objViews.set(id, g); }
      g.position.set(oa.p[0] + (ob.p[0] - oa.p[0]) * al, oa.p[1] + (ob.p[1] - oa.p[1]) * al, oa.p[2] + (ob.p[2] - oa.p[2]) * al);
      tq.fromArray(oa.q); tq2.fromArray(ob.q); g.quaternion.copy(tq.slerp(tq2, al));
      const u = g.userData;
      if (u.spin) g.rotateY(this.t * 3);
      if (u.cloth) {
        const ft = this.hud?.ft ?? -1, held = (this.hud?.fl ?? -1) >= 0;
        u.cloth.material.color.set(ft >= 0 ? TEAM_COLORS[ft] : '#ffffff'); u.cloth.material.emissive.set(ft >= 0 ? TEAM_COLORS[ft] : '#ffffff');
        u.cloth.rotation.y = Math.sin(this.t * 7) * 0.25; u.cloth.scale.z = 1 + Math.sin(this.t * 11) * 0.06;
        u.beam.visible = !held; u.beam.quaternion.copy(g.quaternion).invert(); u.beam.position.set(0, 13.5, 0).applyQuaternion(u.beam.quaternion); // the beam stays upright
      }
      if (u.trail) { this.fx.fire(g.position.x, g.position.y, g.position.z, u.type === 'meteor' ? 1.6 : 1); this.fx.trail(g.position.x, g.position.y, g.position.z, '#444', 1.2, 0.8); }
      if (u.rocket && ob.armed) { tv.set(0, -0.45, 0).applyQuaternion(g.quaternion).add(g.position); this.fx.fire(tv.x, tv.y, tv.z, 0.45); if (Math.random() < 0.7) this.fx.sparks(tv.x, tv.y, tv.z, 2, ['#ff3fa4', '#3fe0ff', '#ffd32a'][Math.floor(Math.random() * 3)], 2, 0.4, 0.12, -6); }
      if (u.fuse && (ob.armed || u.type === 'bomb')) {
        tv.set(0, 0.6, 0).applyQuaternion(g.quaternion).add(g.position);
        if (Math.random() < 0.6) this.fx.sparks(tv.x, tv.y, tv.z, 1, '#ffd060', 2, 0.3, 0.1, -4);
        if (u.type === 'bomb' && this.hud && this.hud.bl != null) { const s = 1 + Math.max(0, Math.sin(this.t * (4 + 30 / Math.max(1, this.hud.bl)))) * 0.15; g.scale.setScalar(s); }
      }
    }
    for (const [id, g] of this.objViews) if (!b.objs.has(id)) { this.scene.remove(g); disposeGroup(g); this.objViews.delete(id); }
    // events
    while (this.fxq.length && this.fxq[0][0] <= rtick + 1) this.event(this.fxq.shift()[1]);
    if (this.fxq.length > 400) this.fxq.splice(0, this.fxq.length - 400);
    this.updateMarkers();
    this.updateGrabHint(b);
    this.updateCamera(dt);
    this.sendInput(now);
    this.updateTexts();
    app.ui.frame(this, dt);
    this.fx.setScale(this.engine.pointScale);
    this.fx.update(dt, this.camera);
    this.engine.render();
  }
  effects(id, v, st, dt) {
    const f = st.flags, P = st.P, mine = id === this.myId;
    let vs = this.vstate.get(id);
    if (!vs) { vs = { last: new THREE.Vector3(P[3], P[4], P[5]), vel: new THREE.Vector3(), step: 0, star: 0, ground: true, vy: 0, flash: 0 }; this.vstate.set(id, vs); }
    tv.set(P[3], P[4], P[5]);
    if (dt > 0) { vs.vel.subVectors(tv, vs.last).divideScalar(dt); }
    vs.last.copy(tv);
    const speed = vs.vel.length();
    st.speed = speed;
    const hs = Math.hypot(vs.vel.x, vs.vel.z);
    // charging glow & swirl at hands
    let flash = 0;
    const fch = (f & F.CHG) && this.fchgs?.get(id);
    if (!fch && this.fchgs?.has(id)) this.endCharge(id);
    if (fch) this.chargeFx(id, v, st, P, dt, fch);
    if (f & F.CHG) {
      const c = st.chg;
      flash = (fch ? 0.08 : 0.5) * c + (c > 0.98 ? Math.sin(this.t * 30) * (fch ? 0.05 : 0.2) : 0); // a forged charge: the weapon glows instead of the body
      const col = fch ? fch.c : new THREE.Color().setHSL(0.15 - c * 0.15, 1, 0.6 + (1 - c) * 0.3);
      for (const i of [4, 6]) {
        const ang = this.t * 12 + i, r = 0.25;
        if (Math.random() < 0.3 + c) this.fx.trail(P[i * 3] + Math.cos(ang) * r, P[i * 3 + 1] - 0.1, P[i * 3 + 2] + Math.sin(ang) * r, col, 0.2 + c * 0.35, 0.3);
      }
    }
    if (f & F.PROT) flash = Math.max(flash, 0.25 + Math.sin(this.t * 20) * 0.25);
    if (Math.abs(flash - vs.flash) > 0.01) { v.flash(flash); vs.flash = flash; }
    v.setFace((f & (F.STUN | F.HELD)) ? 1 : 0);
    // dizzy stars
    if (f & F.STUN) {
      vs.star -= dt;
      if (vs.star <= 0) { vs.star = 0.09; const a = this.t * 7; this.fx.star(P[6] + Math.cos(a) * 0.35, P[7] + 0.35, P[8] + Math.sin(a) * 0.35); }
    }
    // flying trails
    if ((f & F.RAG) && speed > 9) {
      this.fx.trail(P[3], P[4], P[5], v.color, 0.45, 0.4);
      if (st.ex & 1) this.fx.fire(P[3], P[4], P[5], 1.2);
      if (mine) this.shake = Math.max(this.shake, 0.05);
    }
    if (f & (F.DASH | F.KICK)) this.fx.trail(P[3], P[4], P[5], '#ffffff', 0.7, 0.3);
    if (st.ex & 4) { if (Math.random() < 0.7) this.fx.dust(P[24] + (Math.random() - 0.5) * 0.4, P[25] - 0.15, P[26] + (Math.random() - 0.5) * 0.4, 1, 0.8); if (Math.random() < 0.3) this.fx.sparks(P[0], P[1] - 0.4, P[2], 1, '#ffffff', 2, 0.25, 0.1, 0); }
    // footsteps & landings
    const ground = !!(f & F.GROUND) && !(f & F.RAG);
    if (ground && hs > 3) {
      vs.step -= dt;
      if (vs.step <= 0) { vs.step = 0.3; const fi = Math.random() < 0.5 ? 8 : 10; this.fx.dust(P[fi * 3], P[fi * 3 + 1] - 0.2, P[fi * 3 + 2], 2, 0.6); if (mine) this.app.sfx.play('step'); }
    }
    if (ground && !vs.ground && vs.vy < -6) { this.fx.dust(P[0], P[1] - 0.9, P[2], 6, 1.2); this.app.sfx.play('land', [P[0], P[1], P[2]], 0.5); }
    vs.ground = ground; vs.vy = vs.vel.y;
    if (st.ex & 2 && Math.random() < 0.3) this.fx.sparks(P[0] + (Math.random() - 0.5), P[1] - 0.9, P[2] + (Math.random() - 0.5), 1, '#ffd32a', 1.5, 0.6, 0.15, 2);
    if (f & F.BOMB && Math.random() < 0.2) this.fx.sparks(P[6], P[7] + 0.4, P[8], 1, '#ff5533', 1.5, 0.4, 0.15, 1);
    this.extraFx(v, st, dt, hs, ground, mine);
    // first person: hide own head
    if (mine) v.meshes[2].visible = this.fpB < 0.5;
  }
  // forged vortexes: a swirl of the element's colour until they burst
  animZones(dt) {
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const z = this.zones[i]; z.t += dt;
      if (z.t > z.dur) { this.zones.splice(i, 1); continue; }
      for (let k = 0; k < 4; k++) {
        const a = z.t * 7 + k * 1.57 + Math.random() * 0.4, r = z.r * (0.25 + Math.random() * 0.75), h = Math.random() * 3.5;
        this.fx.norm.add(z.x + Math.cos(a) * r, z.y + h, z.z + Math.sin(a) * r, -Math.sin(a) * 6 - Math.cos(a) * 2, 1.5, Math.cos(a) * 6 - Math.sin(a) * 2, 0.5, 0.25, 0.5, z.c, 0, 1, 0.6);
      }
      if (Math.random() < 0.15) this.fx.ring(z.x, z.y + 0.1, z.z, z.r, z.col, 0.4, 0.5);
    }
  }
  forgeFlavor(x, y, z, elem, col, n = 1) {
    const fx = this.fx;
    if (elem && elem.includes(',')) { for (const el of elem.split(',')) this.forgeFlavor(x, y, z, el, col, n * 0.7); return; }
    if (elem === 'nature') { fx.chunks(x, y, z, Math.ceil(5 * n), ['#4fd36b', '#2f9e4a', '#b8f27a'], 3, 0.14); return; }
    if (elem === 'sound') { fx.ring(x, y, z, 0.8 * n + 0.3, '#ff9ee8', 0.35, 0.6); fx.ring(x, y, z, 1.4 * n + 0.3, '#ffffff', 0.45, 0.3); return; }
    if (elem === 'steel') { fx.sparks(x, y, z, Math.ceil(9 * n), '#f2f6ff', 7, 0.25, 0.1, -6); return; }
    if (elem === 'fire') for (let i = 0; i < 2 * n; i++) fx.fire(x + (Math.random() - 0.5) * n, y, z + (Math.random() - 0.5) * n, 1.2);
    else if (elem === 'ice') fx.chunks(x, y, z, 4 * n, ['#e6f7ff', '#bfe6fb'], 4, 0.15);
    else if (elem === 'lightning') fx.sparks(x, y, z, 10 * n, '#ffffff', 9, 0.2, 0.1, 0);
    else if (elem === 'poison') fx.puff(x, y, z, 5 * n, '#8ee34b', 0.4 * n, 1.2, 1, 0.3, 1, 0.5, 0.5);
    else if (elem === 'earth') fx.chunks(x, y, z, 6 * n, ['#8d8277', '#c08a4e'], 6, 0.2);
    else if (elem === 'water') fx.splash(x, y, z, 0.6 * n);
    else if (elem === 'gravity') fx.sparks(x, y, z, 8 * n, '#d6b8ff', 2, 0.8, 0.14, 4);
    else if (elem === 'silly') fx.confetti(x, y, z, 12 * n);
    else fx.sparks(x, y, z, 8 * n, col, 4, 0.5, 0.16, 0);
  }
  // shop-ability visuals, mode markers and accessories
  extraFx(v, st, dt, hs, ground, mine) {
    const f = st.flags, P = st.P, ex = st.ex, ex2 = st.ex2 || 0, fx = this.fx, t = this.t, rag = !!(f & F.RAG);
    // body tint: frozen beats zombie
    // body tint: frozen beats zombie beats team colour
    const team = ex2 & 16 ? 0 : ex2 & 32 ? 1 : -1;
    if (v.hitT > 0) { v.hitT -= dt; v.setTint('#ffffff', 0.7); }
    else v.setTint(ex & 64 ? '#bfeaff' : ex2 & 2 ? '#78b84a' : team >= 0 ? TEAM_COLORS[team] : null, ex & 64 ? 0.75 : team >= 0 && !(ex2 & 2) ? 0.42 : 0.55);
    // carrying the flag: a trail of sparks in your team's colour
    if (ex2 & 64 && Math.random() < 0.5) fx.sparks(P[3], P[4] + 0.4, P[5], 1, team >= 0 ? TEAM_COLORS[team] : '#ffd32a', 1.2, 0.6, 0.18, 1);
    // bubble shield
    if (ex & 16) {
      if (!v.bubble) {
        v.bubble = new THREE.Mesh(BUBBLE_GEO, new THREE.MeshBasicMaterial({ color: '#8fe8ff', transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending }));
        this.scene.add(v.bubble);
      }
      v.bubble.visible = true; v.bubble.position.set(P[3], P[4] + 0.1, P[5]);
      const k = 1 + Math.sin(t * 9) * 0.04; v.bubble.scale.set(k, k * 1.08, k);
      v.bubble.material.opacity = 0.18 + Math.sin(t * 5) * 0.06;
      if (Math.random() < 0.25) { const a = Math.random() * 6.28, b = Math.random() * 3.14; fx.sparks(P[3] + Math.sin(b) * Math.cos(a) * 0.95, P[4] + Math.cos(b) * 0.95, P[5] + Math.sin(b) * Math.sin(a) * 0.95, 1, '#c8f6ff', 0.3, 0.4, 0.12, 0); }
    } else if (v.bubble) v.bubble.visible = false;
    // jetpack flame
    if (ex & 32) { fx.fire(P[3] - Math.sin(0) * 0, P[4] - 0.55, P[5], 0.8); fx.sparks(P[3], P[4] - 0.6, P[5], 1, '#ffb347', 3, 0.3, 0.12, -6); fx.trail(P[3], P[4] - 0.8, P[5], '#999999', 0.5, 0.5); }
    // frozen: frosty sparkles
    if ((ex & 64) && Math.random() < 0.3) fx.sparks(P[3] + (Math.random() - 0.5) * 0.6, P[4] + (Math.random() - 0.5) * 0.8, P[5] + (Math.random() - 0.5) * 0.6, 1, '#e8fbff', 0.6, 0.6, 0.12, -1);
    // leaf blower: a stream of air and leaves out of the front
    if (ex & 128) {
      tq.fromArray(st.Q, 4); tv.set(0, 0, 1).applyQuaternion(tq); tv.y = 0; tv.normalize();
      const x = P[3] + tv.x * 0.6, y = P[4] + 0.1, z = P[5] + tv.z * 0.6;
      for (let i = 0; i < 3; i++) {
        const sp = 9 + Math.random() * 6, a = (Math.random() - 0.5) * 0.7, c = Math.cos(a), sn = Math.sin(a);
        const dx = tv.x * c - tv.z * sn, dz = tv.z * c + tv.x * sn;
        fx.norm.add(x, y, z, dx * sp, (Math.random() - 0.4) * 2, dz * sp, 0.55, 0.22, 0.6, LEAF[Math.floor(Math.random() * LEAF.length)], 0, 1, 0.55);
      }
      if (Math.random() < 0.15) this.app.sfx.play('dash', [x, y, z], 0.25);
    }
    // revenge: steaming mad
    if ((ex2 & 1) && Math.random() < 0.35) fx.puff(P[6], P[7] + 0.25, P[8], 1, '#ff5544', 0.15, 1.5, 0.5, 0.15, 0.5, 2, 0.6);
    // bounty target
    if (ex2 & 4) { const a = t * 4; for (let i = 0; i < 2; i++) { const b = a + i * Math.PI; if (Math.random() < 0.6) fx.sparks(P[6] + Math.cos(b) * 0.4, P[7] + 0.5 + (v.tagY - 0.55), P[8] + Math.sin(b) * 0.4, 1, '#ff3b3b', 0.3, 0.3, 0.16, 0); } }
    // zombie drool / green haze
    if ((ex2 & 2) && Math.random() < 0.08) fx.puff(P[6], P[7], P[8], 1, '#9be36b', 0.2, 0.5, 0.8, 0.15, 0.4, 0.3, 0.35);
    // accessories
    const acc = v.acc;
    if (acc) {
      v.animate({ t, dt, speed: hs, air: !ground && !rag, rag });
      const far = !this.near(P[3], P[4], P[5], 40);
      if (!far) {
        if (acc.hat === 'flame' && !(mine && this.fpB > 0.5) && Math.random() < 0.8) fx.fire(P[6], P[7] + 0.25, P[8], 0.55);
        switch (acc.aura) {
          case 'sparkle': if (Math.random() < 0.18) fx.sparks(P[3] + (Math.random() - 0.5) * 0.9, P[4] + (Math.random() - 0.4) * 1.3, P[5] + (Math.random() - 0.5) * 0.9, 1, Math.random() < 0.5 ? '#fff3a0' : '#ffffff', 0.4, 0.7, 0.14, 0); break;
          case 'hearts': if (Math.random() < 0.08) fx.sparks(P[3] + (Math.random() - 0.5) * 0.6, P[4] + 0.3, P[5] + (Math.random() - 0.5) * 0.6, 1, Math.random() < 0.5 ? '#ff6b9d' : '#ff2e63', 0.3, 1.2, 0.2, 1.5); break;
          case 'rainbow': if (hs > 2.5 || rag) fx.trail(P[3], P[4] - 0.1, P[5], new THREE.Color().setHSL((t * 0.6) % 1, 0.9, 0.6), 0.42, 0.55); break;
          case 'bubbles': if (Math.random() < 0.1) fx.sparks(P[3] + (Math.random() - 0.5) * 0.8, P[4] - 0.2, P[5] + (Math.random() - 0.5) * 0.8, 1, '#aeeaff', 0.3, 1.4, 0.16, 1.2); break;
          case 'storm':
            if (Math.random() < 0.3) fx.puff(P[6] + (Math.random() - 0.5) * 0.5, P[7] + 0.95 + (v.tagY - 0.55) * 0.5, P[8] + (Math.random() - 0.5) * 0.5, 1, '#5b6170', 0.2, 0.2, 0.7, 0.25, 0.45, 0, 0.6);
            if (Math.random() < 0.02) fx.sparks(P[6], P[7] + 0.85, P[8], 4, '#d8f0ff', 3, 0.15, 0.1, -10);
            break;
        }
      }
    }
  }
  updateMarkers() {
    const h = this.hud;
    for (const m of this.markers) {
      if (m.kind === 'base') {
        const p = m.xf(m.b); m.mesh.position.set(p[0], p[1] + 1.2, p[2]);
        // your own base pulses brighter while you carry the flag
        const mine = h?.tm?.[this.myId] === m.t, carrying = h?.fl === this.myId;
        m.mesh.material.opacity = (mine && carrying ? 0.42 : 0.22) + Math.sin(this.t * (carrying && mine ? 9 : 3)) * 0.07;
        if (Math.random() < 0.35) { const a = Math.random() * 6.28, r = m.mesh.geometry.parameters.radiusTop; this.fx.sparks(p[0] + Math.cos(a) * r, p[1] + 0.1, p[2] + Math.sin(a) * r, 1, TEAM_COLORS[m.t], 0.5, 1, 0.2, 3); }
      } else if (m.kind === 'hill') {
        const hh = this.inst.hills[h?.hill ?? 0]; const p = m.xf(hh);
        m.mesh.position.set(p[0], p[1] + 1.5, p[2]); m.mesh.scale.set(hh[3], 1, hh[3]);
        m.mesh.material.opacity = 0.18 + Math.sin(this.t * 4) * 0.07;
        if (Math.random() < 0.5) { const a = Math.random() * 6.28; this.fx.sparks(p[0] + Math.cos(a) * hh[3], p[1] + 0.1, p[2] + Math.sin(a) * hh[3], 1, '#ffd32a', 0.5, 1, 0.2, 3); }
      } else {
        const c = this.inst.cps[m.i], p = m.xf(c);
        m.mesh.position.set(p[0], p[1] + 0.15, p[2]);
        const myCp = h?.cp?.[this.myId]?.[1];
        const next = myCp === m.i;
        m.mesh.material.color.set(next ? '#2ed573' : '#ffffff');
        m.mesh.material.opacity = next ? 0.85 : 0.18;
        m.mesh.scale.setScalar(next ? 1 + Math.sin(this.t * 6) * 0.06 : 1);
        if (next && Math.random() < 0.6) this.fx.sparks(p[0], p[1] + 0.2, p[2], 1, '#7bed9f', 1, 1.4, 0.25, 4);
      }
    }
  }
  // ------------------------------------------------ camera
  nextSpectate() {
    const alive = [...(this.cur || new Map()).values()].filter(s => !(s.flags & F.DEAD) && s.id !== this.myId).map(s => s.id);
    if (!alive.length) return;
    const i = alive.indexOf(this.spectate);
    this.spectate = alive[(i + 1) % alive.length];
  }
  updateCamera(dt) {
    const input = this.app.input, cam = this.camera;
    const me = this.me();
    const meAlive = me && !(me.flags & F.DEAD);
    let follow = meAlive ? me : null;
    this.spectating = !meAlive;
    if (!follow) {
      if (this.spectate == null || !this.cur.get(this.spectate) || (this.cur.get(this.spectate).flags & F.DEAD)) this.nextSpectate();
      follow = this.cur.get(this.spectate);
    }
    const d = tv2.set(Math.sin(input.yaw) * Math.cos(input.pitch), Math.sin(input.pitch), Math.cos(input.yaw) * Math.cos(input.pitch));
    if (follow) {
      const P = follow.P;
      tv.set(P[3], P[4], P[5]);
      const k = 1 - Math.exp(-(follow.flags & F.RAG ? 10 : 22) * dt);
      if (this.camT.distanceTo(tv) > 15) this.camT.copy(tv); else this.camT.lerp(tv, k);
    }
    // first person, except while ragdolling/held (auto third person so you can see what happened)
    const fpWant = input.fp && meAlive && !(me.flags & (F.RAG | F.HELD));
    this.fpB += ((fpWant ? 1 : 0) - this.fpB) * Math.min(1, dt * 12);
    if (this.fpB < 0.01) this.fpB = 0; else if (this.fpB > 0.99) this.fpB = 1;
    // third person: orbit with wall collision
    const pivot = tv3.copy(this.camT).add(tv.set(0, 0.75, 0));
    let want = input.zoom;
    if (this.B && this.B.solids.length && this.fpB < 1) {
      camRay.set(pivot, tv.copy(d).negate()); camRay.far = input.zoom + 0.3;
      const hit = camRay.intersectObjects(this.B.solids, false)[0];
      if (hit) want = Math.max(0.9, hit.distance - 0.3);
    }
    this.camDist += (want - this.camDist) * Math.min(1, dt * (want < this.camDist ? 20 : 4));
    cam.position.copy(pivot).addScaledVector(d, -this.camDist);
    const ky = this.inst.killY ? this.inst.killY(this.hud?.pt || 0) : -50;
    if (cam.position.y < ky + 0.5) cam.position.y = ky + 0.5;
    if (this.fpB > 0 && me) {
      // smoothed eye position just in front of the face; steadier than the raw head bone
      const P = me.P, kx = 1 - Math.exp(-30 * dt), ky2 = 1 - Math.exp(-18 * dt);
      tv4.set(P[6] + Math.sin(input.yaw) * 0.16, P[7] + 0.07, P[8] + Math.cos(input.yaw) * 0.16);
      if (this.fpPos.distanceTo(tv4) > 2) this.fpPos.copy(tv4);
      else { this.fpPos.x += (tv4.x - this.fpPos.x) * kx; this.fpPos.z += (tv4.z - this.fpPos.z) * kx; this.fpPos.y += (tv4.y - this.fpPos.y) * ky2; }
      // subtle head bob while running, and a dip when you land
      const hs = me.speed || 0, grounded = !!(me.flags & F.GROUND);
      if (grounded && hs > 1.5) this.bobPh += dt * hs * 1.35; else this.bobPh += (Math.round(this.bobPh / Math.PI) * Math.PI - this.bobPh) * Math.min(1, dt * 8);
      if (grounded && !this.fpGround && this.fpVy < -7) this.landDip = Math.min(0.22, -this.fpVy * 0.012);
      this.fpGround = grounded; this.fpVy = this.vstate.get(this.myId)?.vel.y || 0;
      this.landDip *= Math.exp(-dt * 7);
      const bob = Math.abs(Math.sin(this.bobPh)) * 0.045 * Math.min(1, hs / 9);
      this.fpPos.y += bob - this.landDip;
      cam.position.lerp(this.fpPos, this.fpB);
      this.fpPos.y -= bob - this.landDip;
    }
    const near = this.fpB > 0.5 ? 0.04 : 0.1;
    if (cam.near !== near) { cam.near = near; cam.updateProjectionMatrix(); }
    if (this.shake > 0) {
      const s = this.shake * this.app.settings.shake;
      cam.position.x += (Math.random() - 0.5) * s; cam.position.y += (Math.random() - 0.5) * s; cam.position.z += (Math.random() - 0.5) * s;
      this.shake = Math.max(0, this.shake - dt * 2.5);
    }
    tv.copy(cam.position).add(d); cam.lookAt(tv);
    const fast = me && (me.flags & F.RAG) && me.speed > 8 ? Math.min(14, (me.speed - 8) * 1.2) : 0;
    const fov = this.engine.baseFov + fast + (me && (me.flags & F.DASH) ? 8 : 0) + (me && (me.ex & 4) ? 6 : 0) + this.fpB * 8;
    if (Math.abs(cam.fov - fov) > 0.1) { cam.fov += (fov - cam.fov) * Math.min(1, dt * 8); cam.updateProjectionMatrix(); }
    this.engine.follow(this.camT);
    const l = this.app.sfx.listener; l.x = cam.position.x; l.y = cam.position.y; l.z = cam.position.z;
  }
  // is there something grabbable in front of me? (for the crosshair)
  updateGrabHint(b) {
    const me = this.me(); let can = false;
    if (me && !(me.flags & (F.DEAD | F.RAG | F.HOLD | F.HELD))) {
      const yaw = this.app.input.yaw, fx = Math.sin(yaw), fz = Math.cos(yaw), cx = me.P[3], cy = me.P[4], cz = me.P[5];
      const test = (x, y, z, r) => { const dx = x - cx, dz = z - cz, hd = Math.hypot(dx, dz); return Math.hypot(dx, y - cy, dz) < r && (hd < 0.6 || (dx * fx + dz * fz) / hd > 0.35); };
      for (const [id, s] of this.cur) if (id !== this.myId && !(s.flags & (F.DEAD | F.HELD | F.PROT)) && test(s.P[3], s.P[4], s.P[5], 1.9)) { can = true; break; }
      if (!can) for (const [, ob] of b.objs) { const def = OBJ_BY_ID[ob.type]; if (def && !def.explode && def.key !== 'coin' && test(ob.p[0], ob.p[1], ob.p[2], 2.1)) { can = true; break; } }
    }
    this.canGrab = can;
  }
  sendInput(now) {
    const input = this.app.input;
    const [mx, mz] = input.move();
    const fp = input.fp ? 1 : 0;
    const msg = { t: 'i', mx: +mx.toFixed(2), mz: +mz.toFixed(2), yaw: +input.yaw.toFixed(3), pitch: +(fp ? input.pitch : input.pitch + 0.28).toFixed(3), b: input.buttons(), fp };
    const key = msg.b + ',' + msg.mx + ',' + msg.mz + ',' + fp;
    const me = this.me();
    input.syncHolding(!!(me && me.flags & F.HOLD));
    if (!this.app.remote || key !== this.lastInput || now - this.lastSend > 0.05) {
      this.lastInput = key; this.lastSend = now;
      this.app.send(msg);
    }
  }
  // ------------------------------------------------ floating text
  text(str, x, y, z, cls = '') {
    const el = document.createElement('div');
    el.className = 'wtext ' + cls; el.textContent = str;
    document.getElementById('texts').appendChild(el);
    this.texts.push({ el, p: new THREE.Vector3(x, y, z), t: 0, rot: (Math.random() - 0.5) * 24 });
    if (this.texts.length > 14) { const o = this.texts.shift(); o.el.remove(); }
  }
  updateTexts() {
    const w = innerWidth / 2, h = innerHeight / 2;
    for (let i = this.texts.length - 1; i >= 0; i--) {
      const o = this.texts[i];
      o.t += 1 / 60;
      if (o.t > 1.1) { o.el.remove(); this.texts.splice(i, 1); continue; }
      tv.copy(o.p); tv.y += o.t * 1.2; tv.project(this.camera);
      if (tv.z > 1) { o.el.style.display = 'none'; continue; }
      o.el.style.display = '';
      const s = o.t < 0.12 ? 0.4 + o.t / 0.12 * 0.9 : 1.3 - Math.min(0.3, (o.t - 0.12));
      o.el.style.transform = `translate(${tv.x * w + w}px,${-tv.y * h + h}px) translate(-50%,-50%) rotate(${o.rot}deg) scale(${s})`;
      o.el.style.opacity = o.t > 0.8 ? (1.1 - o.t) / 0.3 : 1;
    }
  }
  near(x, y, z, r = 14) { return this.camera.position.distanceTo(tv.set(x, y, z)) < r; }
  name(id) { const p = this.players.get(id); return p ? p.name : '???'; }
  // ------------------------------------------------ discrete events
  event(e) {
    const fx = this.fx, sfx = this.app.sfx, ui = this.app.ui, [k] = e;
    const P = (i) => [e[i], e[i + 1], e[i + 2]];
    switch (k) {
      case 'jump': fx.dust(e[1], e[2], e[3], 4, 0.7); sfx.play('jump', P(1), 0.7); break;
      case 'djump': fx.ring(e[1], e[2], e[3], 1.2, '#ffffff', 0.35); fx.sparks(e[1], e[2], e[3], 8, '#bff', 3, 0.4, 0.15); sfx.play('djump', P(1)); break;
      case 'roll': fx.dust(e[1], e[2], e[3], 8, 1.2); sfx.play('land', P(1)); break;
      case 'land': fx.dust(e[1], e[2], e[3], 10, 1.6); fx.ring(e[1], e[2] + 0.05, e[3], 2, '#e8dcc0', 0.4, 0.5); sfx.play('land', P(1)); break;
      case 'grab': fx.sparks(e[1], e[2], e[3], 6, '#ffffff', 3, 0.25, 0.15); sfx.play('grab', P(1)); break;
      case 'throw': {
        const c = e[4];
        fx.ring(e[1], e[2], e[3], 1 + c * 2.5, c > 0.9 ? '#ff7a3d' : '#ffffff', 0.35);
        fx.sparks(e[1], e[2], e[3], 6 + c * 20, c > 0.9 ? '#ff9a3d' : '#ffffff', 4 + c * 6, 0.4, 0.15);
        sfx.play('throw', P(1), 0.6 + c * 0.6);
        if (c > 0.75) this.text(YEET_WORDS[Math.floor(Math.random() * YEET_WORDS.length)], e[1], e[2] + 0.8, e[3], c > 0.97 ? 'big hot' : 'hot');
        if (e[6]) this.text('GIANT SWING!', e[1], e[2] + 1.4, e[3], 'hot');
        if (e[5] === this.myId) this.shake = Math.max(this.shake, 0.15 + c * 0.25);
        break;
      }
      case 'push': {
        const yaw = e[4], c = e[5], n = 6 + c * 16;
        for (let i = 0; i < n; i++) { const a = yaw + (Math.random() - 0.5) * 1.2, sp = 5 + c * 10; fx.norm.add(e[1], e[2], e[3], Math.sin(a) * sp, (Math.random() - 0.3) * 2, Math.cos(a) * sp, 0.3, 0.3, 0.9, new THREE.Color('#ffffff'), 0, 6, 0.5); }
        sfx.play('push', P(1), 0.6 + c * 0.5);
        break;
      }
      case 'hit': {
        const m = e[4];
        this.impact(e[1], e[2], e[3], m);
        fx.sparks(e[1], e[2], e[3], 8 + m * 8, '#ffe866', 4 + m * 3, 0.4, 0.2, -8);
        fx.ring(e[1], e[2], e[3], 0.8 + m * 0.6, '#ffffff', 0.25);
        sfx.play('hit', P(1), Math.min(1.2, 0.5 + m * 0.3));
        if (m > 1.4 && Math.random() < 0.6) this.text(HIT_WORDS[Math.floor(Math.random() * HIT_WORDS.length)], e[1], e[2] + 0.5, e[3]);
        if (this.near(e[1], e[2], e[3], 8)) this.shake = Math.max(this.shake, Math.min(0.5, m * 0.15));
        break;
      }
      case 'slam': { // a body slamming into a wall or the floor at speed
        const k = e[4];
        fx.dust(e[1], e[2] - 0.3, e[3], 4 + Math.round(k * 4), 0.6 + k * 0.4); fx.chunks(e[1], e[2], e[3], 3 + Math.round(k * 3), ['#8d8277', '#bba98f'], 3 + k * 2, 0.1, 0.8);
        sfx.play('bonk', P(1), 0.35 + k * 0.3);
        if (this.near(e[1], e[2], e[3], 9)) this.shake = Math.max(this.shake, 0.08 + k * 0.1);
        if (k > 1.2 && Math.random() < 0.5) this.text(['THUD!', 'OOF!', 'SPLAT!'][Math.floor(Math.random() * 3)], e[1], e[2] + 0.7, e[3]);
        break;
      }
      case 'bump': fx.puff(e[1], e[2], e[3], 4, '#ffffff', 0.2, 2, 0.3, 0.2, 0.6); sfx.play('bonk', P(1), 0.4); break;
      case 'bonk': fx.sparks(e[1], e[2], e[3], 10, '#ffe866', 5, 0.4, 0.2); sfx.play('bonk', P(1)); this.text('BONK!', e[1], e[2] + 0.6, e[3]); break;
      case 'boom': fx.explosion(e[1], e[2], e[3], e[4], e[5]); sfx.play('boom', P(1), 1.2); if (this.near(e[1], e[2], e[3], 25)) this.shake = Math.max(this.shake, 0.8 * (1 - this.camera.position.distanceTo(tv.set(e[1], e[2], e[3])) / 25)); if (e[5] === 0 && Math.random() < 0.5) this.text('KABOOM!', e[1], e[2] + 1, e[3], 'big hot'); break;
      case 'shock': fx.ring(e[1], e[2], e[3], e[4], '#ffffff', 0.5); fx.ring(e[1], e[2], e[3], e[4] * 0.6, '#ffd080', 0.4); fx.dust(e[1], e[2], e[3], 24, 2.2); fx.chunks(e[1], e[2], e[3], 10, ['#8a7a66', '#6b5d4c'], 6, 0.18); sfx.play('shock', P(1)); if (this.near(e[1], e[2], e[3], 15)) this.shake = Math.max(this.shake, 0.6); this.text('SLAM!', e[1], e[2] + 1, e[3], 'hot'); break;
      case 'clap': fx.ring(e[1], e[2], e[3], e[4], '#9be7ff', 0.45); fx.ring(e[1], e[2] + 0.6, e[3], e[4] * 0.8, '#ffffff', 0.35); fx.sparks(e[1], e[2], e[3], 30, '#cdf3ff', 8, 0.4, 0.18, 0); sfx.play('clap', P(1)); if (this.near(e[1], e[2], e[3], 12)) this.shake = Math.max(this.shake, 0.4); this.text('CLAP!', e[1], e[2] + 1, e[3]); break;
      case 'kick': sfx.play('kick', P(1)); fx.ring(e[1], e[2], e[3], 1.5, '#ffffff', 0.3); if (e[4] > 0.8) this.text('HIYAAA!', e[1], e[2] + 1, e[3], 'hot'); break;
      case 'dash': sfx.play('dash', P(1)); fx.puff(e[1], e[2] - 0.8, e[3], 8, '#ffffff', 0.3, 3, 0.4, 0.3, 1); break;
      case 'poundstart': sfx.play('whistle', P(1)); break;
      case 'die': {
        const [x, y, z] = P(1), cause = e[4], id = e[5];
        if (cause === 'lava') { for (let i = 0; i < 6; i++) fx.fire(x, y + 0.3, z, 2); fx.explosion(x, y, z, 2, 1); sfx.play('sizzle', [x, y, z]); }
        else if (cause === 'water') { fx.splash(x, y, z, 1.4); sfx.play('splash', [x, y, z]); }
        else { fx.sparks(x, y, z, 20, '#ffffff', 5, 0.8, 0.2, 0); }
        if (id === this.myId && !this.isLobby) ui.big('YOU GOT YEETED!', 'Spectating — click/tap to switch player', 'bad');
        break;
      }
      case 'ko': {
        const [, killer, victim, cause, bonus, giant] = e;
        ui.feed(killer >= 0 ? this.name(killer) : null, this.name(victim), cause, killer >= 0 ? this.players.get(killer)?.color : null, this.players.get(victim)?.color, CAUSE_TXT[cause] || 'was yeeted');
        if (killer === this.myId && !this.isLobby) {
          sfx.play('ko');
          ui.pop(giant ? `🗡️ GIANT SLAYER! +$${bonus}` : `💥 KO! +$${bonus}`, giant ? 'gold' : '');
          if (giant) fx.confetti(this.camT.x, this.camT.y + 1, this.camT.z, 60);
        }
        break;
      }
      case 'spawn': fx.sparks(e[1], e[2] + 0.5, e[3], 14, '#ffffff', 2, 0.8, 0.2, 3); fx.ring(e[1], e[2] + 0.05, e[3], 1.5, '#ffffff', 0.5); break;
      case 'pad': fx.ring(e[1], e[2], e[3], 2, '#00e5ff', 0.4); fx.sparks(e[1], e[2], e[3], 16, '#7ff5ff', 4, 0.6, 0.2, 2); sfx.play('pad', P(1)); break;
      case 'erupt': for (let i = 0; i < 20; i++) fx.smoke(e[1], e[2], e[3], 5, '#3a2a26', 6, [0, 6, 0]); for (let i = 0; i < 12; i++) fx.fire(e[1] + (Math.random() - 0.5) * 4, e[2], e[3], 3); sfx.play('rumble', null, 0.8); this.shake = Math.max(this.shake, 0.35); break;
      case 'cannon': fx.puff(e[1], e[2], e[3], 18, '#dddddd', 1, 3, 1.5, 1, 3, 1, 0.7); fx.flashAt(e[1], e[2], e[3], 5); sfx.play('cannon', null, 0.6); break;
      case 'crack': fx.chunks(e[1], e[2], e[3], 10, ['#e6f7ff', '#bfe6fb'], 4, 0.25); sfx.play('crack', P(1)); break;
      case 'splash': fx.splash(e[1], e[2], e[3], e[4] || 1); sfx.play('splash', P(1), 0.5); break;
      case 'sizzle': fx.puff(e[1], e[2], e[3], 8, '#eeeeee', 0.4, 2, 1, 0.5, 1.6, 1.5, 0.5); sfx.play('sizzle', P(1), 0.4); break;
      case 'pop': fx.sparks(e[1], e[2], e[3], 10, '#ffffff', 3, 0.5, 0.15, 0); sfx.play('pop', P(1), 0.4); break;
      case 'boo': this.text('BOO!', e[1], e[2] + 1, e[3], 'hot'); fx.puff(e[1], e[2], e[3], 10, '#dfe8ff', 0.5, 2, 0.7, 0.4, 1.2, 0.3, 0.5); sfx.play('whistle', P(1), 0.6); break;
      case 'slip': this.text('WHOOPS!', e[1], e[2] + 1.2, e[3]); sfx.play('squeak', P(1)); break;
      case 'slap': this.text('SLAP!', e[1], e[2] + 0.8, e[3], 'hot'); sfx.play('slap', P(1)); break;
      case 'squeak': sfx.play('squeak', P(1)); this.text('SQUEAK!', e[1], e[2] + 0.6, e[3]); break;
      case 'boing': sfx.play('boing', P(1)); this.text('BOING!', e[1], e[2] + 0.8, e[3]); break;
      case 'coin': fx.sparks(e[1], e[2], e[3], 10, '#ffd700', 3, 0.5, 0.2, 0); sfx.play('coin', P(1), e[4] === this.myId ? 1 : 0.4); break;
      case 'spill': fx.sparks(e[1], e[2], e[3], 20, '#ffd700', 5, 0.6, 0.2, -6); this.text(`-${e[4]} 🪙`, e[1], e[2] + 1, e[3], 'gold'); break;
      case 'flagspawn': fx.ring(e[1], e[2] - 1, e[3], 3, '#ffd32a', 0.6); fx.sparks(e[1], e[2], e[3], 20, '#ffd32a', 4, 0.6, 0.18, 0); sfx.play('pop', P(1)); break;
      case 'flagtake': sfx.play('ding', P(1)); fx.sparks(e[1], e[2], e[3], 14, TEAM_COLORS[e[4]], 3, 0.5, 0.16, 0);
        if (e[5] === this.myId) ui.pop('🚩 YOU HAVE THE FLAG! RUN IT HOME!', 'gold'); else this.text('FLAG!', e[1], e[2] + 1, e[3], 'hot'); break;
      case 'capture': fx.confetti(e[1], e[2] + 1.5, e[3], 120); fx.ring(e[1], e[2] + 0.1, e[3], 4, TEAM_COLORS[e[4]], 0.8); fx.sparks(e[1], e[2] + 1, e[3], 40, TEAM_COLORS[e[4]], 6, 0.8, 0.2, 2);
        sfx.play(this.hud?.tm?.[this.myId] === e[4] ? 'win' : 'lose'); break;
      case 'cp': if (e[4] === this.myId) { sfx.play('ding'); ui.pop('✅ Checkpoint!'); fx.ring(e[1], e[2] + 0.2, e[3], 3, '#2ed573', 0.5); } break;
      case 'lap': if (e[4] === this.myId) { sfx.play('ding'); ui.pop('🏁 FINAL LAP!', 'gold'); } break;
      case 'finish': fx.confetti(e[1], e[2], e[3], 80); if (e[4] === this.myId) { sfx.play('win'); ui.big(`FINISHED #${e[5]}!`, '', 'good'); } break;
      case 'bombpass': sfx.play('pop', P(1)); if (e[4] === this.myId) ui.pop('💣 YOU HAVE THE BOMB! PASS IT!', 'bad'); else this.text('HOT POTATO!', e[1], e[2] + 1.5, e[3], 'hot'); break;
      case 'count': if (e[1] < 0) {
        // the round is about to start: which mode, and in a team mode whose side you're on
        const md = MODES[this.mode], t = this.hud?.tm?.[this.myId];
        ui.big('GET READY', (md ? md.icon + ' ' + md.name : '') + (md?.team && t != null ? ` · you're on ${t ? '🔵 Blue' : '🔴 Red'}` : ''), 'ready');
      } else if (e[1] > 0) { ui.big(String(e[1]), '', 'count'); sfx.play('count'); } else { ui.big('GO!', '', 'go'); sfx.play('go'); } break;
      case 'vortex': fx.vortex(e[1], e[2], e[3], e[4]); break;
      case 'splat': if (e[4]) { fx.puff(e[1], e[2], e[3], 12, '#fffaf0', 0.4, 2.5, 0.8, 0.3, 0.9, 0.5, 0.8); fx.chunks(e[1], e[2], e[3], 6, ['#d9a25e', '#fffaf0'], 3, 0.12, 0.8); sfx.play('slap', P(1), 0.7); }
        else { fx.chunks(e[1], e[2], e[3], 18, ['#e84a5f', '#3f8f3a', '#ff7a8a'], 5, 0.16, 1.2); fx.puff(e[1], e[2], e[3], 10, '#ff6b81', 0.5, 2.5, 0.6, 0.3, 1, 0.4, 0.7); sfx.play('splash', P(1), 0.7); this.text('SPLAT!', e[1], e[2] + 0.8, e[3], 'hot'); }
        break;
      case 'pie': fx.puff(e[1], e[2], e[3], 16, '#fffaf0', 0.35, 2, 0.9, 0.3, 1, 0.3, 0.9); sfx.play('slap', P(1)); this.text('PIE!', e[1], e[2] + 0.7, e[3], 'hot'); if (e[4] === this.myId) ui.pop('🥧 Pied! You\'re slowed for a moment', 'bad'); break;
      case 'ann': ui.announce(e[1], e[2]); if (/MAYDAY|LAVA|STORM|TORNADO|MIDNIGHT|METEOR|BLACK HOLE/.test(e[1])) sfx.play('alarm'); else if (/POGO/.test(e[1])) sfx.play('boing'); else if (/MUSIC|LASER/.test(e[1])) sfx.play('whistle'); else if (/TURBULENCE/.test(e[1])) this.shake = Math.max(this.shake, 0.5); break;
      case 'shake': this.shake = Math.max(this.shake, e[1]); break;
      case 'buy': if (e[1] === this.myId) sfx.play('buy'); break;
      case 'struggle': fx.sparks(e[1], e[2], e[3], 2, '#9be7ff', 2, 0.3, 0.12); sfx.play('struggle', P(1), 0.5); break;
      case 'escape': fx.ring(e[1], e[2], e[3], 1.4, '#9be7ff', 0.35); this.text('ESCAPED!', e[1], e[2] + 0.8, e[3]); break;
      case 'slide': fx.dust(e[1], e[2], e[3], 8, 1.1); sfx.play('dash', P(1), 0.5); break;
      case 'trip': fx.sparks(e[1], e[2], e[3], 10, '#ffe866', 4, 0.4, 0.18); sfx.play('bonk', P(1)); this.text('TRIPPED!', e[1], e[2] + 0.9, e[3]); break;
      case 'walljump': fx.ring(e[1], e[2], e[3], 0.9, '#ffffff', 0.3); fx.dust(e[1], e[2], e[3], 5, 0.7); sfx.play('djump', P(1), 0.6); break;
      case 'ledge': fx.dust(e[1], e[2], e[3], 3, 0.5); sfx.play('grab', P(1), 0.6); break;
      case 'climb': fx.dust(e[1], e[2], e[3], 4, 0.6); sfx.play('jump', P(1), 0.7); break;
      case 'clutch': fx.sparks(e[1], e[2], e[3], 16, '#7bed9f', 4, 0.5, 0.18); this.text('CLUTCH!', e[1], e[2] + 0.8, e[3], 'hot'); if (e[4] === this.myId) { sfx.play('ding'); ui.pop('🧗 Clutch save!'); } break;
      case 'rebound': fx.ring(e[1], e[2] + 0.2, e[3], 2.5, '#7bed9f', 0.6); fx.sparks(e[1], e[2], e[3], 24, '#7bed9f', 6, 0.8, 0.2, 4); sfx.play('pad', P(1)); this.text('SECOND WIND!', e[1], e[2] + 1.2, e[3], 'hot'); if (e[4] === this.myId) ui.pop('🔁 Second Wind — back in the fight!', 'gold'); break;
      case 'break': {
        const [, i, x, y, z, r, col] = e;
        if (this.B?.brk[i]?.floor) {
          // a floor slab gives way: dust ring and a falling slab, not a fireworks show
          this.breakVis(i, true);
          fx.chunks(x, y + 0.5, z, 14, [col, '#5a4a3a'], 4, 0.3, 1.6); fx.puff(x, y + 0.6, z, 8, '#cfc4b6', r * 0.5, 1.5, 1.2, 0.4, 1.6, 0.4, 0.4);
          sfx.play('crack', [x, y, z], 0.8);
          if (this.near(x, y, z, 10)) this.shake = Math.max(this.shake, 0.18);
          break;
        }
        this.breakVis(i);
        const c2 = new THREE.Color(col).multiplyScalar(0.6).getStyle();
        fx.chunks(x, y, z, Math.min(28, 8 + Math.round(r * 9)), [col, c2], 6 + r * 1.5, 0.16 + r * 0.06, 1.8);
        fx.puff(x, y, z, 10, '#d9cfc2', r * 0.6, 2.2, 1.1, 0.5, 1.8, 0.5, 0.5);
        sfx.play('crack', [x, y, z], 1); sfx.play('bonk', [x, y, z], 0.5);
        if (this.near(x, y, z, 14)) this.shake = Math.max(this.shake, 0.25 + r * 0.08);
        if (r > 0.9 && Math.random() < 0.6) this.text(['CRASH!', 'SMASH!', 'CRUNCH!'][Math.floor(Math.random() * 3)], x, y + 0.8, z, 'hot');
        break;
      }
      case 'crumble': this.crumbleVis(e[1]); fx.dust(e[2], e[3], e[4], 6, e[5] * 0.6); sfx.play('crack', [e[2], e[3], e[4]], 0.45); break;
      case 'chip': fx.chunks(e[1], e[2], e[3], 4, [e[4]], 4, 0.12, 0.8); fx.dust(e[1], e[2], e[3], 2, 0.6); sfx.play('crack', P(1), 0.35); break;
      case 'hook': {
        const [, x1, y1, z1, x2, y2, z2, k] = e, n = 18;
        for (let i = 0; i <= n; i++) { const t = i / n; fx.trail(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, z1 + (z2 - z1) * t, k === 2 ? '#bbbbbb' : '#e0b070', 0.16, 0.3 + t * 0.15); }
        if (k !== 2) { fx.sparks(x2, y2, z2, 8, '#ffe0a0', 3, 0.3, 0.12); fx.ring(x2, y2, z2, 0.8, '#ffe0a0', 0.25); }
        sfx.play('grab', [x1, y1, z1], 0.8); sfx.play('dash', [x1, y1, z1], 0.4);
        if (k === 1) this.text('GET OVER HERE!', x2, y2 + 0.8, z2);
        break;
      }
      case 'upper': fx.sparks(e[1], e[2], e[3], 18, '#ffe866', 7, 0.45, 0.2, -4); fx.ring(e[1], e[2], e[3], 1.2, '#ffffff', 0.3); sfx.play('kick', P(1)); sfx.play('bonk', P(1), 0.6); if (this.near(e[1], e[2], e[3], 10)) this.shake = Math.max(this.shake, 0.35); this.text('UPPERCUT!', e[1], e[2] + 0.9, e[3], 'hot'); break;
      case 'whoosh': fx.puff(e[1], e[2], e[3], 4, '#ffffff', 0.2, 2, 0.3, 0.2, 0.6); sfx.play('dash', P(1), 0.4); break;
      case 'blink': for (const o of [1, 4]) { fx.sparks(e[o], e[o + 1], e[o + 2], 22, '#c58bff', 4, 0.5, 0.18, 0); fx.ring(e[o], e[o + 1] - 0.6, e[o + 2], 1.3, '#c58bff', 0.35); } { const n = 10; for (let i = 0; i <= n; i++) { const t = i / n; fx.trail(e[1] + (e[4] - e[1]) * t, e[2] + (e[5] - e[2]) * t, e[3] + (e[6] - e[3]) * t, '#c58bff', 0.3, 0.35); } } sfx.play('pad', P(4), 0.7); break;
      case 'skid': fx.dust(e[1], e[2], e[3], 2, 0.7); break;
      case 'shield': fx.ring(e[1], e[2], e[3], 1.4, '#8fe8ff', 0.4); fx.sparks(e[1], e[2], e[3], 16, '#c8f6ff', 3, 0.5, 0.15, 0); sfx.play('pad', P(1), 0.6); if (e[4] === this.myId) ui.pop('🫧 Shield up!'); break;
      case 'shieldhit': fx.sparks(e[1], e[2], e[3], 8, '#8fe8ff', 4, 0.3, 0.14, 0); fx.ring(e[1], e[2], e[3], 1.1, '#c8f6ff', 0.25); sfx.play('boing', P(1), 0.5); if (Math.random() < 0.4) this.text('BLOCKED!', e[1], e[2] + 0.9, e[3]); break;
      case 'freeze': {
        const [, x1, y1, z1, x2, y2, z2, k] = e, n = 22;
        for (let i = 0; i <= n; i++) { const tt = i / n; fx.trail(x1 + (x2 - x1) * tt, y1 + (y2 - y1) * tt, z1 + (z2 - z1) * tt, '#9be7ff', 0.22, 0.25 + tt * 0.2); }
        fx.sparks(x2, y2, z2, k === 1 ? 26 : 8, '#e8fbff', 4, 0.6, 0.15, -4);
        if (k === 1) { fx.chunks(x2, y2, z2, 8, ['#e6f7ff', '#bfe6fb'], 3, 0.15); this.text('FROZEN!', x2, y2 + 0.9, z2, 'hot'); }
        sfx.play('crack', [x2, y2, z2], 0.7); sfx.play('dash', [x1, y1, z1], 0.4);
        break;
      }
      case 'forge': {
        const [, shape, who, x, y, z, x2, y2, z2, r, col, elem, anim, wpn, sd] = e, c = new THREE.Color(col), el0 = String(elem).split(',')[0];
        if (shape === 'cone' && (anim === 'swing' || wpn)) {
          // a sword swing reads as a slash, not a shove: two crescents (the colour and a bright edge) sweeping across, sparks off the edge
          const yaw = Math.atan2(x2 - x, z2 - z), R = Math.min(4.2, Math.max(1.8, r * 0.62)), s = sd < 0 ? -1 : 1, tilt = s * (0.7 + Math.random() * 0.3);
          this.slash(x, y + 0.05, z, yaw, R, col, s, tilt);
          this.slash(x, y + 0.08, z, yaw, R * 0.86, new THREE.Color(col).lerp(new THREE.Color('#ffffff'), 0.45), s, tilt, 0.26, true);
          for (let i = 0; i < 10; i++) { const th = (i / 9 - 0.5) * 2.2 * s, ax = Math.sin(yaw + th), az = Math.cos(yaw + th); fx.norm.add(x + ax * R, y, z + az * R, ax * 3 + Math.cos(yaw + th) * s * 4, 1 + Math.random() * 2, az * 3 - Math.sin(yaw + th) * s * 4, 0.3, 0.12, 0.6, c, 0, 6, 0.6); }
          sfx.play('whistle', [x, y, z], 1.6);
        }
        if (shape === 'ring') { fx.ring(x, y, z, r, col, 0.5); fx.ring(x, y + 0.5, z, r * 0.7, '#ffffff', 0.35); fx.sparks(x, y + 0.4, z, 36, col, r * 1.6, 0.5, 0.2, 0); fx.dust(x, y, z, 14, r * 0.4); for (let i = 0; i < 6; i++) { const a = i / 6 * 6.28; this.forgeFlavor(x + Math.cos(a) * r * 0.7, y + 0.3, z + Math.sin(a) * r * 0.7, elem, col); } sfx.play('clap', [x, y, z]); }
        else if (shape === 'cone') { const dx = (x2 - x) / r, dz = (z2 - z) / r; for (let i = 0; i < (anim === 'swing' || wpn ? 14 : 46); i++) { const a = (Math.random() - 0.5) * 1.1, cs = Math.cos(a), sn = Math.sin(a), sp = r * (1.5 + Math.random() * 1.5); fx.norm.add(x + dx * 0.5, y, z + dz * 0.5, (dx * cs - dz * sn) * sp, (Math.random() - 0.4) * 2, (dz * cs + dx * sn) * sp, 0.4, 0.3, 0.8, c, 0, 2, 0.7); } this.forgeFlavor(x2, y2, z2, elem, col, 1.5); sfx.play('push', [x, y, z], 1.2); }
        else if (shape === 'beam') {
          // a solid glowing beam (with sparkles along it), a flash where it leaves your hands and a burst where it lands
          const L = Math.hypot(x2 - x, y2 - y, z2 - z) || 1, ux = (x2 - x) / L, uy = (y2 - y) / L, uz = (z2 - z) / L, sx = x + ux * 0.6, sy = y + uy * 0.6 + 0.1, sz = z + uz * 0.6;
          this.beam(sx, sy, sz, x2, y2, z2, Math.max(0.28, r * 0.32), col);
          const n = Math.min(40, Math.ceil(L * 1.5)); for (let i = 0; i <= n; i++) { const tt = i / n; fx.trail(sx + (x2 - sx) * tt, sy + (y2 - sy) * tt, sz + (z2 - sz) * tt, col, 0.45, 0.3 + tt * 0.25); }
          fx.flashAt(sx, sy, sz, 2.5); fx.sparks(sx, sy, sz, 10, '#ffffff', 3, 0.25, 0.12, 0);
          fx.sparks(x2, y2, z2, 22, col, 6, 0.45, 0.16, -4); fx.ring(x2, y2, z2, 1.2, col, 0.35);
          fx.flashAt(x2, y2, z2, 4); this.forgeFlavor(x2, y2, z2, elem, col, 1.5); sfx.play('dash', [x, y, z], 1); sfx.play('crack', [x2, y2, z2], 0.6); }
        else if (shape === 'strike') { for (let i = 0; i < 16; i++) fx.trail(x, y + i * 0.6, z, col, 0.7, 0.4); fx.explosion(x, y + 0.3, z, r * 0.8, el0 === 'fire' ? 1 : el0 === 'earth' ? 2 : 0); fx.ring(x, y + 0.1, z, r * 1.2, col, 0.6); this.forgeFlavor(x, y + 0.5, z, elem, col, 2); sfx.play('boom', [x, y, z], 1); if (this.near(x, y, z, 20)) this.shake = Math.max(this.shake, 0.5); }
        else if (shape === 'boom') { fx.ring(x, y + 0.1, z, r, col, 0.5); for (let i = 0; i < 5; i++) { const a = i / 5 * 6.28; this.forgeFlavor(x + Math.cos(a) * r * 0.6, y + 0.4, z + Math.sin(a) * r * 0.6, elem, col); } }
        else if (shape === 'pop') { fx.ring(x, y + 0.1, z, r, col, 0.35, 0.6); fx.sparks(x, y + 0.5, z, 12, col, 4, 0.35, 0.14, -4); this.forgeFlavor(x, y + 0.5, z, elem, col, 0.8); }
        else if (shape === 'dash') { const n = 14; for (let i = 0; i <= n; i++) { const tt = i / n; fx.trail(x + (x2 - x) * tt, y, z + (z2 - z) * tt, col, 0.6, 0.5); } this.forgeFlavor(x, y, z, elem, col); sfx.play('dash', [x, y, z], 1.2); }
        break;
      }
      case 'forgewarn': { const [, x, y, z, r, col] = e; fx.ring(x, y, z, r, col, 0.65, 0.9); fx.ring(x, y, z, r * 0.5, '#ffffff', 0.65, 0.6); fx.sparks(x, y + 6, z, 12, col, 2, 0.6, 0.2, -12); sfx.play('whistle', [x, y, z], 0.7); break; }
      case 'forgezone': { const [, x, y, z, r, dur, col, who] = e; if (this.zones.length < 24) this.zones.push({ x, y, z, r, dur, t: 0, col, c: new THREE.Color(col) }); sfx.play('rumble', [x, y, z], 0.6); break; }
      case 'fcast': {
        // the attack's name and a flourish for the move
        const [, who, x, y, z, anim, col, slot, big] = e, pf = this.players.get(who)?.forges?.[slot | 0], nm = pf?.name;
        this.endCharge(who);
        if (nm) this.text(nm.toUpperCase() + '!', x, y + 2.6, z, 'big hot');
        if (big) { this.text('CHARGED!', x, y + 3.3, z, 'hot'); fx.ring(x, y + 1, z, 2.2, col, 0.5, 0.8); }
        if (who === this.myId && pf) this.fcdEnd[slot | 0] = performance.now() / 1000 + pf.cd;
        if (pf?.weapon) this.holdWeapon(who, pf.weapon, pf.color, 0.9 + ((pf.combo || (pf.shape === 'projectile' ? 1 : pf.count) || 1) - 1) * 0.4);
        fx.ring(x, y + 0.08, z, 1.3, col, 0.4, 0.6); fx.sparks(x, y + 1, z, 12, col, 3, 0.4, 0.14, 2);
        if (anim === 'cast') { fx.sparks(x, y + 2.3, z, 26, col, 2.5, 0.7, 0.14, 3); fx.ring(x, y + 2.4, z, 0.7, col, 0.6, 0.8); }
        else if (anim === 'dance') { fx.confetti(x, y + 1.6, z, 24); sfx.play('ding', [x, y, z], 1.4); }
        else if (anim === 'leap' || anim === 'stomp' || anim === 'kick') fx.dust(x, y, z, 10, 0.9);
        else if (anim === 'charge') for (let i = 0; i < 16; i++) { const a = i / 16 * 6.28; this.fx.norm.add(x + Math.cos(a) * 1.6, y + 1, z + Math.sin(a) * 1.6, -Math.cos(a) * 2.6, 0.3, -Math.sin(a) * 2.6, 0.6, 0.25, 0.05, new THREE.Color(col), 0, 0, 0.9); }
        else if (anim === 'roar') { fx.ring(x, y + 1.6, z, 1.8, col, 0.5, 0.6); fx.ring(x, y + 1.6, z, 3, '#ffffff', 0.6, 0.35); this.text('RAAAH!', x, y + 2.2, z, 'hot'); }
        else if (anim === 'float') fx.puff(x, y + 0.1, z, 8, col, 0.6, 0.8, 0.9, 0.3, 1, 0.6, 0.45);
        else if (anim === 'swing' || anim === 'throw') sfx.play('whistle', [x, y, z], 1.3);
        else if (anim === 'spin') for (let i = 0; i < 14; i++) { const a = i / 14 * 6.28; fx.trail(x + Math.cos(a) * 0.9, y + 1, z + Math.sin(a) * 0.9, col, 0.45, 0.4); }
        else if (anim === 'flip') for (let i = 0; i < 10; i++) { const a = i / 10 * 6.28; fx.trail(x, y + 1.1 + Math.sin(a) * 0.9, z + Math.cos(a) * 0.9, col, 0.4, 0.45); }
        sfx.play(anim === 'leap' || anim === 'flip' ? 'jump' : 'dash', [x, y, z], 0.8);
        break;
      }
      case 'fchg': { const [, who, x, y, z, col, slot, weapon] = e; (this.fchgs || (this.fchgs = new Map())).set(who, { col, c: new THREE.Color(col), slot: slot | 0, weapon: weapon || '', full: false, ring: 0 }); fx.ring(x, y - 0.8, z, 1.1, col, 0.5, 0.7); fx.sparks(x, y, z, 10, col, 2, 0.6, 0.14, 3); sfx.play('pad', [x, y, z], 0.5); break; }
      case 'fcombo': { const [, , x, y, z, n, col] = e; this.text('×' + n + '!', x, y + 0.4, z, 'hot'); fx.sparks(x, y - 0.4, z, 8, col, 3, 0.3, 0.14, 0); break; }
      case 'fclone': { const [, who, dx, dz, dur, col] = e; this.addGhost(who, 'clone', dx, dz, dur, col); sfx.play('pop', null, 1.2); break; }
      case 'fdecoy': {
        const [, who, x, y, z, dur] = e, st = this.cur?.get(who);
        if (st) this.addGhost(who, 'decoy', x - st.P[0], z - st.P[2], dur + 0.5, '#ffffff');
        fx.puff(x, y + 0.8, z, 10, '#e8e0ff', 0.5, 1.5, 0.6, 0.4, 1.2, 0.4, 0.5); sfx.play('pop', [x, y, z], 0.8);
        break;
      }
      case 'fdecoyend': {
        const [, who, x, y, z, col] = e, i = this.ghosts.findIndex(g => g.kind === 'decoy' && g.who === who);
        if (i >= 0) { this.ghosts[i].v.dispose(this.scene); this.ghosts.splice(i, 1); }
        fx.confetti(x, y + 1, z, 20); fx.puff(x, y + 0.8, z, 8, col, 0.5, 2, 0.6, 0.4, 1.2, 0.4, 0.5);
        if (this.near(x, y, z, 30)) this.text('DECOY!', x, y + 2.2, z, 'hot');
        break;
      }
      case 'fproj': {
        const [, id, who, x, y, z, vx, vy, vz, tgt, turn, life, kind, col, els, ret] = e;
        if (this.fprojs.size > 40) break;
        const w = makeWeapon(kind, col), g = new THREE.Group(); if (kind) w.scale.setScalar(1.25);
        g.add(w); g.position.set(x, y, z); this.scene.add(g);
        this.fprojs.set(id, { g, w, kind, fl: WEAPON_FLIGHT[kind] || 'orb', x, y, z, vx, vy, vz, sp: Math.hypot(vx, vy, vz) || 1, tgt, who, turn, life, ret, t: 0, col, els: String(els).split(','), back: false });
        const h = this.fprops.get(who); if (kind && h) h.until = 0; // it left your hand
        sfx.play(kind ? 'dash' : 'whistle', [x, y, z], 0.9);
        break;
      }
      case 'fprojend': {
        const [, id, x, y, z, how] = e, q = this.fprojs.get(id);
        if (q) { freeWeapon(q.g); this.fprojs.delete(id); }
        if (how === 2) { fx.puff(x, y, z, 4, '#ffffff', 0.2, 1, 0.4, 0.2, 0.5, 0.3, 0.4); if (q?.kind) this.holdWeapon(q.who, q.kind, q.col, 0.6); sfx.play('pop', [x, y, z], 1); }
        else { fx.sparks(x, y, z, 14, q?.col || '#ffffff', 5, 0.4, 0.16, -4); if (q) this.forgeFlavor(x, y, z, q.els.join(','), q.col); sfx.play('hit', [x, y, z], 0.7); }
        break;
      }
      case 'forbit': {
        const [, who, n, r, dur, ang, kind, col, els, ox, oz] = e, gs = [];
        if (this.forbits.length > 12) break;
        for (let k = 0; k < n; k++) { const w = makeWeapon(kind, col), g = new THREE.Group(); if (kind) { w.rotation.set(0, 0, -Math.PI / 2); w.position.x = -0.45; } g.add(w); this.scene.add(g); gs.push(g); }
        this.forbits.push({ who, n, r, dur, ang, t: 0, gs, off: [ox, oz], col, els });
        sfx.play('whistle', null, 1.1);
        break;
      }
      case 'forbitend': { for (let i = this.forbits.length - 1; i >= 0; i--) if (this.forbits[i].who === e[1]) this.forbits[i].t = 99; break; }
      case 'ftrap': {
        const [, id, who, x, y, z, r, col, els] = e;
        const g = new THREE.Group(), mat = new THREE.MeshStandardMaterial({ color: '#2b2b33', emissive: col, emissiveIntensity: 0.3, metalness: 0.5, roughness: 0.4 }); mat.userData.own = true;
        const disc = new THREE.Mesh(TRAP_GEO, mat); disc.castShadow = true; g.add(disc);
        const cap = new THREE.Mesh(TRAP_CAP, mat); cap.position.y = 0.09; g.add(cap);
        g.position.set(x, y + 0.06, z); this.scene.add(g);
        this.ftraps.set(id, { g, mat, t: 0, r, x, y, z, col, ring: 0.7 });
        fx.dust(x, y, z, 4, 0.5); sfx.play('pop', [x, y, z], 0.7);
        break;
      }
      case 'ftrapend': {
        const [, id, boom] = e, m = this.ftraps.get(id);
        if (m) { if (!boom) fx.puff(m.x, m.y + 0.2, m.z, 5, '#9aa0a8', 0.3, 1, 0.6, 0.2, 0.6, 0.4, 0.4); freeWeapon(m.g); this.ftraps.delete(id); }
        break;
      }
      case 'fbolt': {
        // a jagged bolt of lightning from the sky
        const [, x, y, z, col] = e; let px = x, pz = z; const top = y + 24;
        for (let i = 0; i <= 26; i++) { const tt = i / 26, yy = top + (y - top) * tt; if (i % 3 === 0) { px = x + (Math.random() - 0.5) * 1.4 * (1 - tt); pz = z + (Math.random() - 0.5) * 1.4 * (1 - tt); } fx.trail(px, yy, pz, col, 0.55, 0.22); fx.trail(px, yy, pz, '#ffffff', 0.25, 0.18); }
        fx.flashAt(x, y + 1, z, 5); fx.sparks(x, y + 0.2, z, 18, '#ffffff', 8, 0.3, 0.12, -6); sfx.play('crack', [x, y, z], 1);
        if (this.near(x, y, z, 25)) this.shake = Math.max(this.shake, 0.25);
        break;
      }
      case 'forgehit': { const [, x, y, z, col, elem] = e; this.impact(x, y, z, 1.6); fx.sparks(x, y, z, 10, col, 4, 0.4, 0.16, -4); this.forgeFlavor(x, y, z, elem, col); sfx.play('hit', [x, y, z], 0.8); break; }
      case 'zgrab': fx.puff(e[1], e[2], e[3], 6, '#8fd65a', 0.3, 1.5, 0.6, 0.2, 0.6, 0.5, 0.5); this.text('NOM!', e[1], e[2] + 0.8, e[3], 'hot'); if (e[4] === this.myId) ui.pop('🧟 A ZOMBIE GOT YOU! MASH TO ESCAPE!', 'bad'); break;
      case 'jet': fx.puff(e[1], e[2], e[3], 1, '#cccccc', 0.15, 1, 0.5, 0.2, 0.6, -0.5, 0.4); if (Math.random() < 0.5) sfx.play('dash', P(1), 0.2); break;
      case 'ouch': fx.sparks(e[1], e[2], e[3], 14, '#7bed9f', 4, 0.35, 0.14); sfx.play('bonk', P(1)); this.text('OUCH! PRICKLY!', e[1], e[2] + 0.9, e[3], 'hot'); break;
      case 'rage': fx.ring(e[1], e[2] + 0.1, e[3], 1.6, '#ff4444', 0.4); fx.sparks(e[1], e[2] + 1, e[3], 18, '#ff5544', 4, 0.5, 0.16, 0); sfx.play('whistle', P(1), 0.5); this.text('REVENGE!', e[1], e[2] + 1.6, e[3], 'hot'); if (e[4] === this.myId) ui.pop('😤 REVENGE! Faster and stronger for 4 s'); break;
      case 'infect': fx.puff(e[1], e[2], e[3], 14, '#8fd65a', 0.5, 2, 0.8, 0.3, 1, 0.5, 0.6); fx.sparks(e[1], e[2], e[3], 14, '#b7f27a', 3, 0.5, 0.15, 0); sfx.play('struggle', P(1)); this.text('BRAINS!', e[1], e[2] + 1, e[3], 'hot'); if (e[4] === this.myId) { ui.big('YOU WERE INFECTED!', 'Grab the humans!', 'bad'); sfx.play('lose'); } break;
      case 'quake': sfx.play('rumble', null, 0.6); for (let i = 0; i < 6; i++) { const [x, y, z] = fx.around(10); fx.dust(x, this.camT.y - 0.9, z, 2, 1); } break;
      case 'slipoff': this.text('SLIP!', e[1], e[2] + 0.5, e[3]); break;
      case 'drop': fx.ring(e[1], e[2] + 0.1, e[3], 2.2, '#ff5e3a', 1.4, 0.9); fx.sparks(e[1], e[2] + 0.2, e[3], 12, '#ffd32a', 3, 0.8, 0.2, 2); sfx.play('whistle', P(1), 0.7); break;
    }
  }
}
