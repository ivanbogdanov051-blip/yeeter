// Rectangle ragdoll people: part definitions, procedural pose, and visual mesh.
import * as THREE from 'three';

// half extents. order matters (snapshot layout)
export const PARTS = [
  { n: 'hips', h: [0.24, 0.12, 0.15], shade: 0.78 },
  { n: 'chest', h: [0.28, 0.24, 0.17], shade: 1 },
  { n: 'head', h: [0.19, 0.19, 0.19], shade: 1.12 },
  { n: 'uArmL', h: [0.085, 0.17, 0.085], shade: 0.95 },
  { n: 'lArmL', h: [0.075, 0.16, 0.075], shade: 1.08 },
  { n: 'uArmR', h: [0.085, 0.17, 0.085], shade: 0.95 },
  { n: 'lArmR', h: [0.075, 0.16, 0.075], shade: 1.08 },
  { n: 'uLegL', h: [0.11, 0.2, 0.11], shade: 0.7 },
  { n: 'lLegL', h: [0.1, 0.21, 0.1], shade: 0.62 },
  { n: 'uLegR', h: [0.11, 0.2, 0.11], shade: 0.7 },
  { n: 'lLegR', h: [0.1, 0.21, 0.1], shade: 0.62 },
];
export const NP = PARTS.length;

// ragdoll joints: parent, child, pivot in parent, pivot in child, cone angle, twist
export const JOINTS = [
  [0, 1, [0, 0.12, 0], [0, -0.26, 0], Math.PI / 5, Math.PI / 6],
  [1, 2, [0, 0.24, 0], [0, -0.21, 0], Math.PI / 4, Math.PI / 5],
  [1, 3, [0.37, 0.19, 0], [0, 0.17, 0], Math.PI * 0.6, Math.PI / 4],
  [3, 4, [0, -0.17, 0], [0, 0.16, 0], Math.PI / 3, 0.2],
  [1, 5, [-0.37, 0.19, 0], [0, 0.17, 0], Math.PI * 0.6, Math.PI / 4],
  [5, 6, [0, -0.17, 0], [0, 0.16, 0], Math.PI / 3, 0.2],
  [0, 7, [0.13, -0.11, 0], [0, 0.205, 0], Math.PI / 3, Math.PI / 6],
  [7, 8, [0, -0.205, 0], [0, 0.21, 0], Math.PI / 4, 0.1],
  [0, 9, [-0.13, -0.11, 0], [0, 0.205, 0], Math.PI / 3, Math.PI / 6],
  [9, 10, [0, -0.205, 0], [0, 0.21, 0], Math.PI / 4, 0.1],
];

export const ANIM_KEYS = ['lean', 'roll', 'crouch', 'head', 'bob', 'aLx', 'aLz', 'aLe', 'aRx', 'aRz', 'aRe',
  'lLx', 'lLz', 'lLk', 'lRx', 'lRz', 'lRk', 'twist'];
export function makeAnim() {
  const a = {};
  for (const k of ANIM_KEYS) a[k] = 0;
  a.aLz = a.aRz = 0.12; a.aLe = a.aRe = 0.25;
  return a;
}

const AX = new THREE.Vector3(1, 0, 0), AY = new THREE.Vector3(0, 1, 0), AZ = new THREE.Vector3(0, 0, 1);
const R0 = new THREE.Quaternion(), hipsQ = new THREE.Quaternion(), chestQ = new THREE.Quaternion(),
  tq = new THREE.Quaternion(), uQ = new THREE.Quaternion(), lQ = new THREE.Quaternion(), hQ = new THREE.Quaternion();
const hipsP = new THREE.Vector3(), chestP = new THREE.Vector3(), tv = new THREE.Vector3(), j = new THREE.Vector3(),
  j2 = new THREE.Vector3(), p = new THREE.Vector3();

function put(outP, outQ, i, pos, q) {
  outP[i * 3] = pos.x; outP[i * 3 + 1] = pos.y; outP[i * 3 + 2] = pos.z;
  outQ[i * 4] = q.x; outQ[i * 4 + 1] = q.y; outQ[i * 4 + 2] = q.z; outQ[i * 4 + 3] = q.w;
}
function rx(a) { return tq.setFromAxisAngle(AX, a); }
function rz(a) { return tq.setFromAxisAngle(AZ, a); }
function ry(a) { return tq.setFromAxisAngle(AY, a); }
function rot(v, q) { return v.applyQuaternion(q); }

// Build world transforms for all parts from a root (feet) position, yaw and anim params.
export function computePose(outP, outQ, x, y, z, yaw, a) {
  R0.setFromAxisAngle(AY, yaw);
  hipsQ.copy(R0).multiply(rx(a.lean * 0.4)).multiply(rz(a.roll));
  hipsP.set(0, 0.95 - a.crouch + a.bob, 0).applyQuaternion(R0).add(tv.set(x, y, z));
  put(outP, outQ, 0, hipsP, hipsQ);

  chestQ.copy(R0).multiply(rx(a.lean)).multiply(rz(a.roll)).multiply(ry(a.twist));
  chestP.copy(hipsP).add(rot(tv.set(0, 0.12, 0), hipsQ)).add(rot(j.set(0, 0.26, 0), chestQ));
  put(outP, outQ, 1, chestP, chestQ);

  hQ.copy(chestQ).multiply(rx(a.head));
  p.copy(chestP).add(rot(tv.set(0, 0.24, 0), chestQ)).add(rot(j.set(0, 0.21, 0), hQ));
  put(outP, outQ, 2, p, hQ);

  for (let s = 1; s >= -1; s -= 2) {
    const i = s > 0 ? 3 : 5;
    const ax = s > 0 ? a.aLx : a.aRx, az = (s > 0 ? a.aLz : a.aRz) * s, el = s > 0 ? a.aLe : a.aRe;
    j.set(0.37 * s, 0.19, 0).applyQuaternion(chestQ).add(chestP); // shoulder
    uQ.copy(chestQ).multiply(rz(az)).multiply(rx(ax));
    p.copy(j).add(rot(tv.set(0, -0.17, 0), uQ));
    put(outP, outQ, i, p, uQ);
    j2.copy(j).add(rot(tv.set(0, -0.34, 0), uQ)); // elbow
    lQ.copy(uQ).multiply(rx(-el));
    p.copy(j2).add(rot(tv.set(0, -0.16, 0), lQ));
    put(outP, outQ, i + 1, p, lQ);
  }
  for (let s = 1; s >= -1; s -= 2) {
    const i = s > 0 ? 7 : 9;
    const lx = s > 0 ? a.lLx : a.lRx, lz = (s > 0 ? a.lLz : a.lRz) * s, kn = s > 0 ? a.lLk : a.lRk;
    j.set(0.13 * s, -0.11, 0).applyQuaternion(R0).add(hipsP); // hip joint
    uQ.copy(R0).multiply(rz(lz)).multiply(rx(lx));
    p.copy(j).add(rot(tv.set(0, -0.205, 0), uQ));
    put(outP, outQ, i, p, uQ);
    j2.copy(j).add(rot(tv.set(0, -0.41, 0), uQ));
    lQ.copy(uQ).multiply(rx(kn));
    p.copy(j2).add(rot(tv.set(0, -0.21, 0), lQ));
    put(outP, outQ, i + 1, p, lQ);
  }
}

// ---------- visuals (client) ----------
const geoCache = {};
function boxGeo(h) {
  const k = h.join(',');
  if (!geoCache[k]) geoCache[k] = new THREE.BoxGeometry(h[0] * 2, h[1] * 2, h[2] * 2);
  return geoCache[k];
}
const eyeGeo = new THREE.BoxGeometry(0.075, 0.09, 0.03);
const pupilGeo = new THREE.BoxGeometry(0.04, 0.05, 0.02);
const mouthGeo = new THREE.BoxGeometry(0.14, 0.035, 0.02);
const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
const pupilMat = new THREE.MeshBasicMaterial({ color: 0x111111 });
// soft rim light so the block people pop out of busy backgrounds
function rim(sh) {
  sh.fragmentShader = sh.fragmentShader.replace('#include <dithering_fragment>',
    `#include <dithering_fragment>
    { float r = 1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0);
      gl_FragColor.rgb += (diffuseColor.rgb * 0.5 + 0.25) * pow(r, 2.5) * 0.45; }`);
}

export class CharacterView {
  constructor(scene, color, name, lowQ, acc = null) {
    this.group = new THREE.Group();
    this.meshes = [];
    const base = new THREE.Color(color);
    this.mats = [];
    const Mat = lowQ ? THREE.MeshLambertMaterial : THREE.MeshStandardMaterial;
    for (let i = 0; i < NP; i++) {
      const c = base.clone().multiplyScalar(PARTS[i].shade);
      if (base.getHSL({}).l > 0.85 && PARTS[i].shade < 1) c.offsetHSL(0, 0, -0.12);
      const m = new Mat(lowQ ? { color: c } : { color: c, roughness: 0.5, metalness: 0.05 });
      if (!lowQ) { m.onBeforeCompile = rim; m.customProgramCacheKey = () => 'rim'; }
      this.mats.push(m);
      const mesh = new THREE.Mesh(boxGeo(PARTS[i].h), m);
      mesh.castShadow = true; mesh.receiveShadow = !lowQ;
      this.group.add(mesh);
      this.meshes.push(mesh);
    }
    // face
    const head = this.meshes[2];
    for (const s of [-1, 1]) {
      const e = new THREE.Mesh(eyeGeo, eyeMat); e.position.set(0.075 * s, 0.04, 0.19); head.add(e);
      const pu = new THREE.Mesh(pupilGeo, pupilMat); pu.position.set(0, -0.01, 0.012); e.add(pu);
    }
    this.mouth = new THREE.Mesh(mouthGeo, pupilMat); this.mouth.position.set(0, -0.08, 0.19); head.add(this.mouth);
    // accessories
    this.acc = acc || {}; this.accMats = []; this.accGeos = []; this.anims = []; this.tagY = 0.55;
    this.tint = null; this.baseCols = this.mats.map(m => m.color.clone());
    buildAcc(this, this.acc);
    // name tag
    this.tag = makeTag(name, color);
    this.group.add(this.tag);
    scene.add(this.group);
    this.visible = true;
  }
  setPose(P, Q) {
    for (let i = 0; i < NP; i++) {
      const m = this.meshes[i];
      m.position.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
      m.quaternion.set(Q[i * 4], Q[i * 4 + 1], Q[i * 4 + 2], Q[i * 4 + 3]);
    }
    this.tag.position.set(P[6], P[7] + this.tagY, P[8]);
  }
  // per-frame accessory animation. s = { t, dt, speed, air, rag }
  animate(s) { for (const f of this.anims) f(s); }
  // body tint (zombie green, frozen ice blue); null restores the player's colors
  setTint(col, k = 0.6) {
    const key = col ? col + k : null;
    if (key === this.tint) return;
    this.tint = key;
    const c = col ? new THREE.Color(col) : null;
    this.mats.forEach((m, i) => { m.color.copy(this.baseCols[i]); if (c) m.color.lerp(c, k); });
  }
  // see-through (forge clones, or you while you're invisible). Accessories keep their own transparency settings.
  setAlpha(al) {
    if (al === (this.alpha ?? 1)) return;
    const tr = al < 0.999, was = (this.alpha ?? 1) < 0.999; this.alpha = al;
    for (const m of this.mats.concat(this.accMats)) {
      if (m.userData.tr0 === undefined) m.userData.tr0 = m.transparent;
      m.opacity = tr ? al : 1;
      if (tr !== was) { m.transparent = tr || m.userData.tr0; m.depthWrite = !tr; m.needsUpdate = true; }
    }
  }
  setVisible(v) { if (v !== this.visible) { this.group.visible = v; this.visible = v; } }
  setFace(kind) { // 0 normal, 1 dizzy/shock
    const s = kind ? 1.8 : 1;
    this.mouth.scale.set(kind ? 0.6 : 1, s * 1.6 - 0.6, 1);
  }
  flash(intensity) {
    for (const m of this.mats) if (m.emissive) m.emissive.setScalar(intensity);
  }
  dispose(scene) {
    scene.remove(this.group);
    for (const m of this.mats) m.dispose();
    for (const m of this.accMats) { m.map?.dispose(); m.dispose(); }
    for (const g of this.accGeos) g.dispose();
    this.tag.material.map.dispose(); this.tag.material.dispose();
  }
}

function makeTag(name, color) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.font = '900 34px Nunito, Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const w = Math.min(250, g.measureText(name).width + 28);
  g.fillStyle = 'rgba(0,0,0,0.45)';
  roundRect(g, 128 - w / 2, 10, w, 44, 14); g.fill();
  g.fillStyle = color; g.fillRect(128 - w / 2 + 10, 46, w - 20, 4);
  g.fillStyle = '#fff'; g.fillText(name, 128, 31);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  sp.scale.set(1.6, 0.4, 1);
  sp.renderOrder = 10;
  return sp;
}
function roundRect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

// ---------- accessories (client visuals only) ----------
// head mesh: origin at head centre, top at y 0.19, face at +z 0.19. chest: back at -z 0.17, half height 0.24.
const _wq = new THREE.Quaternion(), _wq2 = new THREE.Quaternion();
function buildAcc(v, acc) {
  const head = v.meshes[2], chest = v.meshes[1];
  const mk = (geo, o, parent, x = 0, y = 0, z = 0) => {
    const Mat = o.basic ? THREE.MeshBasicMaterial : THREE.MeshStandardMaterial;
    const p = { color: o.c ?? '#888' };
    if (!o.basic) { p.roughness = o.r ?? 0.55; p.metalness = o.m ?? 0; if (o.e) { p.emissive = new THREE.Color(o.e); p.emissiveIntensity = o.ei ?? 1; } }
    if (o.side) p.side = THREE.DoubleSide;
    if (o.op != null) { p.transparent = true; p.opacity = o.op; p.depthWrite = false; }
    const mat = new Mat(p); v.accMats.push(mat); v.accGeos.push(geo);
    // tiny bits (buttons, gems, eyes, see-through or glowing parts) cost a shadow draw each but their shadow is invisible
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = !o.noShadow && !o.basic && o.op == null && geo.boundingSphere.radius > 0.09;
    parent.add(m); return m;
  };
  const grp = (parent, x = 0, y = 0, z = 0) => { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; };
  const Box = (w, h, d) => new THREE.BoxGeometry(w, h, d), Cyl = (a, b, h, n = 16, open = false) => new THREE.CylinderGeometry(a, b, h, n, 1, open);
  const Sph = (r, w = 14, h = 10, ts = 0, tl = Math.PI) => new THREE.SphereGeometry(r, w, h, 0, Math.PI * 2, ts, tl);
  // ---- hats
  switch (acc.hat) {
    case 'tophat': mk(Cyl(0.27, 0.27, 0.03, 24), { c: '#1b1b22' }, head, 0, 0.205, 0); mk(Cyl(0.165, 0.17, 0.3, 20), { c: '#1b1b22' }, head, 0, 0.36, 0); mk(Cyl(0.172, 0.172, 0.05, 20), { c: '#c0392b' }, head, 0, 0.245, 0); v.tagY = 0.85; break;
    case 'crown': {
      mk(Cyl(0.2, 0.2, 0.12, 20, true), { c: '#ffcc33', m: 0.8, r: 0.25, side: 1 }, head, 0, 0.25, 0);
      for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2; mk(new THREE.ConeGeometry(0.045, 0.11, 6), { c: '#ffcc33', m: 0.8, r: 0.25 }, head, Math.sin(a) * 0.19, 0.36, Math.cos(a) * 0.19); mk(Sph(0.025, 8, 6), { c: ['#e84393', '#0984e3', '#00b894'][i % 3], e: '#ffffff', ei: 0.15 }, head, Math.sin(a) * 0.2, 0.25, Math.cos(a) * 0.2); }
      v.tagY = 0.72; break;
    }
    case 'cowboy': mk(Cyl(0.36, 0.36, 0.03, 24), { c: '#8b5a2b' }, head, 0, 0.21, 0).scale.set(1, 1, 0.9); mk(Cyl(0.15, 0.19, 0.17, 18), { c: '#8b5a2b' }, head, 0, 0.3, 0); mk(Cyl(0.192, 0.192, 0.035, 18), { c: '#3d2412' }, head, 0, 0.24, 0); v.tagY = 0.72; break;
    case 'party': { const g = grp(head, 0.02, 0.2, 0); g.rotation.z = -0.18; mk(new THREE.ConeGeometry(0.13, 0.34, 16), { c: '#ff6bcb' }, g, 0, 0.17, 0); mk(Cyl(0.105, 0.115, 0.04, 16), { c: '#ffd32a' }, g, 0, 0.1, 0); mk(Sph(0.045), { c: '#7bed9f' }, g, 0, 0.35, 0); v.tagY = 0.85; break; }
    case 'viking': {
      mk(Sph(0.215, 18, 10, 0, Math.PI / 2), { c: '#9aa3ad', m: 0.7, r: 0.35 }, head, 0, 0.09, 0);
      mk(Cyl(0.215, 0.215, 0.04, 18), { c: '#6d5a3a' }, head, 0, 0.1, 0);
      for (const sx of [-1, 1]) { const h = mk(new THREE.ConeGeometry(0.05, 0.24, 10), { c: '#f3ead2' }, head, sx * 0.24, 0.26, 0); h.rotation.z = -sx * 0.75; }
      v.tagY = 0.75; break;
    }
    case 'chef': mk(Cyl(0.17, 0.17, 0.13, 18), { c: '#ffffff' }, head, 0, 0.26, 0); mk(Sph(0.21), { c: '#ffffff' }, head, 0, 0.4, 0).scale.set(1, 0.62, 1); v.tagY = 0.8; break;
    case 'cone': mk(Cyl(0.03, 0.17, 0.38, 16), { c: '#ff7f27' }, head, 0, 0.38, 0); mk(Cyl(0.095, 0.13, 0.07, 16), { c: '#ffffff' }, head, 0, 0.36, 0); mk(Box(0.34, 0.03, 0.34), { c: '#ff7f27' }, head, 0, 0.2, 0); v.tagY = 0.85; break;
    case 'propeller': {
      const cols = ['#ff4757', '#ffd32a', '#1e90ff', '#2ed573'];
      for (let i = 0; i < 4; i++) { const m = mk(new THREE.SphereGeometry(0.205, 6, 8, i * Math.PI / 2, Math.PI / 2, 0, Math.PI / 2), { c: cols[i] }, head, 0, 0.1, 0); m.castShadow = false; }
      mk(Box(0.2, 0.02, 0.14), { c: '#ff4757' }, head, 0, 0.11, 0.24);
      mk(Cyl(0.015, 0.015, 0.09, 6), { c: '#dddddd', m: 0.6 }, head, 0, 0.35, 0);
      const rot = grp(head, 0, 0.4, 0);
      for (const sx of [-1, 1]) mk(Box(0.24, 0.012, 0.06), { c: sx > 0 ? '#ffd32a' : '#1e90ff' }, rot, sx * 0.13, 0, 0).rotation.x = sx * 0.25;
      mk(Sph(0.025, 8, 6), { c: '#ff4757' }, rot, 0, 0.01, 0);
      let a = 0; v.anims.push((s) => { a += s.dt * (12 + Math.min(40, s.speed * 3) + (s.air ? 25 : 0)); rot.rotation.y = a; });
      v.tagY = 0.75; break;
    }
    case 'halo': {
      const g = grp(head, 0, 0.42, 0);
      mk(new THREE.TorusGeometry(0.16, 0.028, 8, 28), { basic: 1, c: '#ffe27a', noShadow: 1 }, g).rotation.x = Math.PI / 2;
      mk(new THREE.TorusGeometry(0.16, 0.06, 8, 28), { basic: 1, c: '#fff3b0', op: 0.25, noShadow: 1 }, g).rotation.x = Math.PI / 2;
      v.anims.push((s) => { g.position.y = 0.42 + Math.sin(s.t * 3) * 0.03; g.rotation.y = s.t * 0.8; g.rotation.z = s.rag ? Math.sin(s.t * 9) * 0.4 : Math.sin(s.t * 1.7) * 0.06; });
      v.tagY = 0.78; break;
    }
    case 'bunny': {
      const ears = [];
      for (const sx of [-1, 1]) {
        const g = grp(head, sx * 0.085, 0.18, -0.02);
        mk(Box(0.075, 0.32, 0.035), { c: '#f5f5f5' }, g, 0, 0.16, 0); mk(Box(0.04, 0.24, 0.01), { c: '#ffb3c7' }, g, 0, 0.16, 0.02);
        ears.push([g, sx]);
      }
      let flop = 0;
      v.anims.push((s) => {
        flop += ((s.rag || s.air ? 1 : 0) - flop) * Math.min(1, s.dt * 6);
        for (const [g, sx] of ears) {
          g.rotation.z = -sx * (0.12 + flop * 0.9 + Math.sin(s.t * 2.3 + sx) * 0.05);
          g.rotation.x = -0.1 - Math.min(0.9, s.speed * 0.07) + Math.sin(s.t * (3 + s.speed * 0.6) + sx * 2) * (0.06 + Math.min(0.2, s.speed * 0.02));
        }
      });
      v.tagY = 0.88; break;
    }
    case 'antenna': {
      const g = grp(head, 0, 0.19, 0);
      mk(Cyl(0.012, 0.012, 0.26, 6), { c: '#cccccc', m: 0.7 }, g, 0, 0.13, 0);
      const ball = mk(Sph(0.055, 10, 8), { c: '#ff3b6b', e: '#ff3b6b', ei: 0.8 }, g, 0, 0.28, 0);
      let sw = 0, sv = 0, sw2 = 0, sv2 = 0;
      v.anims.push((s) => {
        // a springy stalk: it swings with your speed and wobbles when you land or tumble
        const push = (s.air ? 0.5 : 0) + s.speed * 0.04 + (s.rag ? Math.sin(s.t * 13) * 2 : 0);
        sv += (-sw * 90 - sv * 6 + push * 20) * s.dt; sw += sv * s.dt;
        sv2 += (-sw2 * 70 - sv2 * 5 + Math.sin(s.t * 5.3) * (s.speed * 0.3 + 0.5)) * s.dt; sw2 += sv2 * s.dt;
        g.rotation.x = -Math.max(-0.8, Math.min(0.8, sw)); g.rotation.z = Math.max(-0.6, Math.min(0.6, sw2));
        ball.material.emissiveIntensity = 0.5 + 0.5 * Math.sin(s.t * 6);
      });
      v.tagY = 0.8; break;
    }
    case 'flame': v.tagY = 0.8; break; // particles: see client effects
  }
  // ---- face
  switch (acc.face) {
    case 'shades': for (const sx of [-1, 1]) mk(Box(0.12, 0.075, 0.02), { c: '#111111', m: 0.9, r: 0.1 }, head, sx * 0.08, 0.045, 0.205); mk(Box(0.36, 0.02, 0.02), { c: '#111111', m: 0.9, r: 0.1 }, head, 0, 0.07, 0.205); break;
    case 'mustache': mk(Box(0.18, 0.045, 0.03), { c: '#4b2e1a' }, head, 0, -0.035, 0.205); for (const sx of [-1, 1]) { const m = mk(Box(0.07, 0.035, 0.03), { c: '#4b2e1a' }, head, sx * 0.11, -0.025, 0.205); m.rotation.z = sx * 0.5; } break;
    case 'monocle': { const m = mk(new THREE.TorusGeometry(0.055, 0.01, 6, 20), { c: '#ffcc33', m: 0.9, r: 0.2 }, head, 0.075, 0.04, 0.215); mk(new THREE.CircleGeometry(0.05, 16), { c: '#cfefff', op: 0.35 }, head, 0.075, 0.04, 0.214); mk(Box(0.006, 0.2, 0.006), { c: '#ffcc33', m: 0.9 }, head, 0.12, -0.07, 0.21).rotation.z = 0.3; m.castShadow = false; break; }
    case 'clown': mk(Sph(0.055, 12, 10), { c: '#ff2a2a', r: 0.3 }, head, 0, -0.005, 0.225); break;
    case 'visor': {
      mk(Box(0.4, 0.085, 0.04), { c: '#222831', m: 0.6, r: 0.3 }, head, 0, 0.045, 0.2);
      const dot = mk(Box(0.07, 0.04, 0.01), { basic: 1, c: '#ff2020', noShadow: 1 }, head, 0, 0.045, 0.222);
      const glow = mk(Box(0.12, 0.07, 0.005), { basic: 1, c: '#ff5050', op: 0.35, noShadow: 1 }, head, 0, 0.045, 0.224);
      v.anims.push((s) => { const x = Math.sin(s.t * 3.2) * 0.14; dot.position.x = x; glow.position.x = x; });
      break;
    }
    case 'googly': {
      const pupils = [];
      for (const sx of [-1, 1]) { mk(Sph(0.06, 12, 10), { c: '#ffffff', r: 0.3 }, head, sx * 0.075, 0.045, 0.2).scale.z = 0.5; pupils.push(mk(Sph(0.028, 8, 6), { c: '#111111' }, head, sx * 0.075, 0.03, 0.228)); }
      const st = pupils.map(() => ({ x: 0, y: 0, vx: 0, vy: 0 }));
      v.anims.push((s) => {
        st.forEach((q, i) => {
          // pupils rattle around their eye like loose marbles
          const kick = (s.rag ? 3 : 0) + (s.air ? 1 : 0) + s.speed * 0.25;
          q.vx += ((Math.random() - 0.5) * kick * 8 - q.x * 60 - q.vx * 2) * s.dt; q.vy += ((Math.random() - 0.5) * kick * 8 - 9 - q.y * 40 - q.vy * 2) * s.dt;
          q.x += q.vx * s.dt; q.y += q.vy * s.dt;
          const l = Math.hypot(q.x, q.y); if (l > 0.03) { q.x *= 0.03 / l; q.y *= 0.03 / l; q.vx *= -0.4; q.vy *= -0.4; }
          pupils[i].position.x = (i ? 0.075 : -0.075) + q.x; pupils[i].position.y = 0.045 + q.y;
        });
      });
      break;
    }
  }
  // ---- back
  switch (acc.back) {
    case 'shell': { const m = mk(Sph(0.27, 16, 10, 0, Math.PI / 2), { c: '#2e7d32', r: 0.7 }, chest, 0, 0, -0.17); m.rotation.x = -Math.PI / 2; m.scale.set(1, 0.65, 1.05); const rim = mk(new THREE.TorusGeometry(0.265, 0.03, 6, 20), { c: '#a5d6a7' }, chest, 0, 0, -0.17); rim.scale.set(1, 1.05, 1); break; }
    case 'fin': { const sh = new THREE.Shape(); sh.moveTo(-0.15, 0); sh.lineTo(0.14, 0); sh.quadraticCurveTo(0.02, 0.12, -0.12, 0.33); sh.lineTo(-0.15, 0); const geo = new THREE.ExtrudeGeometry(sh, { depth: 0.035, bevelEnabled: false }); const m = mk(geo, { c: '#6c7a89' }, chest, 0.0175, 0.02, -0.19); m.rotation.y = Math.PI / 2; m.rotation.order = 'YXZ'; break; }
    case 'cape': {
      const W = 0.5, H = 0.72, geo = new THREE.PlaneGeometry(W, H, 4, 6); geo.translate(0, -H / 2, 0);
      const g = grp(chest, 0, 0.22, -0.19);
      const m = mk(geo, { c: '#d63031', side: 1, r: 0.8 }, g); m.castShadow = true;
      const pos = geo.attributes.position, base = Float32Array.from(pos.array);
      let lift = 0;
      v.anims.push((s) => {
        // the faster you go the more it streams out behind you, with a ripple along it
        lift += (Math.min(1.25, 0.08 + s.speed * 0.1 + (s.air ? 0.35 : 0)) - lift) * Math.min(1, s.dt * 5);
        g.rotation.x = lift;
        for (let i = 0; i < pos.count; i++) {
          const y = base[i * 3 + 1], x = base[i * 3], d = -y / H;
          pos.array[i * 3 + 2] = -Math.sin(s.t * (6 + s.speed * 0.6) + d * 5 + x * 3) * 0.05 * d * (0.4 + lift);
        }
        pos.needsUpdate = true;
      });
      break;
    }
    case 'wings': {
      const ws = [];
      for (const sx of [-1, 1]) {
        const g = grp(chest, sx * 0.08, 0.12, -0.18);
        const sh = new THREE.Shape(); sh.moveTo(0, 0); sh.quadraticCurveTo(0.25, 0.28, 0.5, 0.18); sh.quadraticCurveTo(0.42, 0.02, 0.48, -0.06); sh.quadraticCurveTo(0.3, -0.06, 0.34, -0.2); sh.quadraticCurveTo(0.15, -0.12, 0, 0);
        const geo = new THREE.ShapeGeometry(sh, 8);
        const m = mk(geo, { c: '#ffffff', side: 1, r: 0.9, e: '#ffffff', ei: 0.15 }, g); m.scale.x = sx;
        ws.push([g, sx]);
      }
      let ph = 0;
      v.anims.push((s) => {
        ph += s.dt * (s.air ? 14 : 2.4 + s.speed * 0.3);
        const amp = s.air ? 0.75 : 0.18;
        for (const [g, sx] of ws) g.rotation.y = sx * (0.5 + Math.sin(ph) * amp);
      });
      break;
    }
    case 'tail': {
      const segs = []; let parent = grp(chest, 0, -0.2, -0.16); parent.rotation.x = 0.9;
      const root = parent;
      for (let i = 0; i < 5; i++) {
        const r = 0.065 - i * 0.01;
        mk(new THREE.ConeGeometry(r, 0.16, 8), { c: i % 2 ? '#27ae60' : '#2ecc71' }, parent, 0, -0.08, 0).rotation.x = Math.PI;
        if (i === 4) mk(new THREE.ConeGeometry(0.06, 0.1, 4), { c: '#e17055' }, parent, 0, -0.18, 0).rotation.x = Math.PI;
        const n = grp(parent, 0, -0.15, 0); segs.push(n); parent = n;
      }
      v.anims.push((s) => {
        const sp = 3 + Math.min(8, s.speed * 0.8), amp = 0.25 + (s.rag ? 0.3 : 0);
        root.rotation.z = Math.sin(s.t * sp) * amp * 0.6;
        segs.forEach((g, i) => { g.rotation.z = Math.sin(s.t * sp - (i + 1) * 0.7) * amp; g.rotation.x = -0.12 - Math.min(0.2, s.speed * 0.02); });
      });
      break;
    }
    case 'balloon': {
      // the balloon floats above you on its string, whatever your body is doing
      const g = grp(chest, 0.18, 0.15, -0.12);
      const str = mk(Cyl(0.006, 0.006, 0.9, 4), { c: '#eeeeee', noShadow: 1 }, g, 0, 0.45, 0);
      const ball = mk(Sph(0.17, 16, 12), { c: '#ff4757', r: 0.25, m: 0.1 }, g, 0, 1.02, 0); ball.scale.set(1, 1.18, 1);
      mk(new THREE.ConeGeometry(0.03, 0.05, 6), { c: '#ff4757' }, g, 0, 0.82, 0).rotation.x = Math.PI;
      let sx = 0, sz = 0;
      v.anims.push((s) => {
        chest.getWorldQuaternion(_wq); _wq2.copy(_wq).invert();
        g.quaternion.copy(_wq2);
        sx += (Math.sin(s.t * 1.3) * 0.15 - sx) * Math.min(1, s.dt * 3); sz += ((s.air ? 0.1 : 0) + Math.min(0.5, s.speed * 0.04) + Math.cos(s.t * 1.1) * 0.08 - sz) * Math.min(1, s.dt * 3);
        _wq.setFromEuler(new THREE.Euler(-sz, 0, sx)); g.quaternion.multiply(_wq);
        ball.position.y = 1.02 + Math.sin(s.t * 2.1) * 0.03; str.scale.y = 1;
      });
      v.tagY = 0.65; break;
    }
  }
}
