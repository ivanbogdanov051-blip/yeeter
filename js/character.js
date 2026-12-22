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
  constructor(scene, color, name, lowQ) {
    this.group = new THREE.Group();
    this.meshes = [];
    const base = new THREE.Color(color);
    this.mats = [];
    const Mat = lowQ ? THREE.MeshLambertMaterial : THREE.MeshStandardMaterial;
    for (let i = 0; i < NP; i++) {
      const c = base.clone().multiplyScalar(PARTS[i].shade);
      if (base.getHSL({}).l > 0.85 && PARTS[i].shade < 1) c.offsetHSL(0, 0, -0.12);
      const m = new Mat({ color: c, roughness: 0.5, metalness: 0.05 });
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
    this.tag.position.set(P[6], P[7] + 0.55, P[8]);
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
