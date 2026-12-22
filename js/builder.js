// Builder: creates visuals (client) and/or physics (host) for map geometry from one description.
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { G } from './config.js';

const texCache = {};
export function makeTex(kind) {
  if (texCache[kind]) return texCache[kind];
  const S = 128, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d');
  const noise = (amt, base = 235) => {
    const d = g.getImageData(0, 0, S, S);
    for (let i = 0; i < d.data.length; i += 4) {
      const n = (Math.random() - 0.5) * amt;
      d.data[i] = Math.min(255, d.data[i] + n); d.data[i + 1] = Math.min(255, d.data[i + 1] + n); d.data[i + 2] = Math.min(255, d.data[i + 2] + n);
    }
    g.putImageData(d, 0, 0);
  };
  g.fillStyle = '#ebebeb'; g.fillRect(0, 0, S, S);
  if (kind === 'noise') { noise(40); }
  else if (kind === 'rock') {
    noise(30);
    for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.12})`; g.beginPath(); g.arc(Math.random() * S, Math.random() * S, 4 + Math.random() * 14, 0, 7); g.fill(); }
  } else if (kind === 'checker') {
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { g.fillStyle = (x + y) % 2 ? '#d9d9d9' : '#f4f4f4'; g.fillRect(x * 32, y * 32, 32, 32); }
    noise(12);
  } else if (kind === 'planks') {
    for (let i = 0; i < 4; i++) { g.fillStyle = i % 2 ? '#e0e0e0' : '#f0f0f0'; g.fillRect(0, i * 32, S, 32); g.fillStyle = '#a0a0a0'; g.fillRect(0, i * 32, S, 2); g.fillRect((i * 53) % S, i * 32, 2, 32); }
    noise(18);
  } else if (kind === 'metal') {
    g.fillStyle = '#d8d8d8'; g.fillRect(0, 0, S, S);
    g.strokeStyle = '#9a9a9a'; g.lineWidth = 2; g.strokeRect(1, 1, S - 2, S - 2);
    g.fillStyle = '#a8a8a8'; for (const [x, y] of [[8, 8], [S - 8, 8], [8, S - 8], [S - 8, S - 8]]) { g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill(); }
    for (let i = 0; i < 30; i++) { g.fillStyle = 'rgba(255,255,255,0.15)'; g.fillRect(Math.random() * S, Math.random() * S, 30, 1); }
    noise(10);
  } else if (kind === 'stripes') {
    g.fillStyle = '#ffcc00'; g.fillRect(0, 0, S, S); g.fillStyle = '#222';
    for (let i = -S; i < S * 2; i += 32) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 16, 0); g.lineTo(i + 16 - S, S); g.lineTo(i - S, S); g.fill(); }
  } else if (kind === 'lava') {
    const gr = g.createLinearGradient(0, 0, S, S); gr.addColorStop(0, '#ff3d00'); gr.addColorStop(0.5, '#ff9100'); gr.addColorStop(1, '#ff3d00');
    g.fillStyle = gr; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 26; i++) { g.fillStyle = `rgba(60,10,0,${0.3 + Math.random() * 0.4})`; g.beginPath(); g.ellipse(Math.random() * S, Math.random() * S, 6 + Math.random() * 18, 4 + Math.random() * 10, Math.random() * 3, 0, 7); g.fill(); }
    for (let i = 0; i < 20; i++) { g.fillStyle = 'rgba(255,240,120,0.5)'; g.beginPath(); g.arc(Math.random() * S, Math.random() * S, 1 + Math.random() * 3, 0, 7); g.fill(); }
  } else if (kind === 'ice') {
    g.fillStyle = '#f2fbff'; g.fillRect(0, 0, S, S);
    g.strokeStyle = 'rgba(150,200,230,0.6)'; g.lineWidth = 1.5;
    for (let i = 0; i < 9; i++) { g.beginPath(); let x = Math.random() * S, y = Math.random() * S; g.moveTo(x, y); for (let k = 0; k < 4; k++) { x += (Math.random() - 0.5) * 50; y += (Math.random() - 0.5) * 50; g.lineTo(x, y); } g.stroke(); }
  } else if (kind === 'grass') {
    g.fillStyle = '#e6e6e6'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(0,${60 + Math.random() * 80},0,0.12)`; g.fillRect(Math.random() * S, Math.random() * S, 2, 5); }
  } else if (kind === 'sand') { noise(25); }
  else if (kind === 'windows') {
    // night-time office windows: mostly dark, some lit (used as an emissive map, so lit ones glow)
    g.fillStyle = '#141414'; g.fillRect(0, 0, S, S);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 4; x++) {
      const r = Math.random();
      g.fillStyle = r < 0.45 ? '#ffd98a' : r < 0.55 ? '#9fd8ff' : '#262626';
      g.fillRect(x * 32 + 6, y * 16 + 4, 20, 9);
    }
  } else if (kind === 'tiles') {
    // kitchen tiles: white squares with grout lines
    g.fillStyle = '#bdbdbd'; g.fillRect(0, 0, S, S);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { g.fillStyle = '#f4f4f4'; g.fillRect(x * 32 + 1.5, y * 32 + 1.5, 29, 29); }
    noise(8);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  texCache[kind] = t;
  return t;
}

export class Builder {
  constructor(world, scene, low = false) {
    this.world = world; this.scene = scene; this.vis = !!scene; this.phys = !!world; this.low = low;
    this.root = scene ? new THREE.Group() : null;
    if (scene) scene.add(this.root);
    this.mats = {}; this.bodies = []; this.geos = []; this.tex = []; this.solids = [];
    this.brk = []; // breakable pieces, registered in the same order on host & clients
    this.s = 1; // horizontal map scale: x/z positions and footprints grow, heights stay (so jumps still work)
  }
  // scale a tilt angle around a horizontal axis: keeps the rise, stretches the run
  tilt(len, th, axisHorizontalAfter) {
    const s = this.s, sn = Math.sin(th), cs = Math.cos(th);
    return axisHorizontalAfter ? [len * Math.hypot(cs, s * sn), Math.atan2(s * sn, cs)] : [len * Math.hypot(sn, s * cs), Math.atan2(sn, s * cs)];
  }
  mat(o) {
    if (o.material) return o.material;
    const key = [o.color, o.tex, o.emissive, o.ei, o.opacity, o.rough, o.metal, o.flat, o.side, o.rep, o.basic].join('|');
    if (this.mats[key]) return this.mats[key];
    const p = { color: new THREE.Color(o.color ?? '#888') };
    if (o.tex) {
      const base = makeTex(o.tex);
      if (o.rep) { const t = base.clone(); t.needsUpdate = true; t.repeat.set(o.rep[0], o.rep[1]); this.tex.push(t); p.map = t; } else p.map = base;
    }
    if (o.emissive) { p.emissive = new THREE.Color(o.emissive); p.emissiveIntensity = o.ei ?? 1; if (o.tex === 'lava' || o.tex === 'windows') p.emissiveMap = p.map; }
    if (o.opacity != null) { p.transparent = true; p.opacity = o.opacity; p.depthWrite = o.opacity > 0.9; }
    if (o.side) p.side = THREE.DoubleSide;
    if (o.flat) p.flatShading = true;
    let m;
    if (o.basic) m = new THREE.MeshBasicMaterial(p);
    else if (this.low) m = new THREE.MeshLambertMaterial(p);
    else { p.roughness = o.rough ?? 0.85; p.metalness = o.metal ?? 0; m = new THREE.MeshStandardMaterial(p); }
    this.mats[key] = m;
    return m;
  }
  mesh(geo, o, x, y, z) {
    this.geos.push(geo);
    const m = new THREE.Mesh(geo, this.mat(o));
    m.position.set(x, y, z);
    m.rotation.set(o.rx || 0, o.ry || 0, o.rz || 0);
    if (o.scale) m.scale.set(...o.scale);
    m.castShadow = o.cast ?? !this.low;
    m.receiveShadow = o.recv ?? true;
    (o.comp?.group || o.parent || this.root).add(m);
    if (!o.noPhys && !o.kin && !(o.opacity < 1)) this.solids.push(m);
    return m;
  }
  body(shape, o, x, y, z) {
    if (o.comp) {
      const q = new CANNON.Quaternion().setFromEuler(o.rx || 0, o.ry || 0, o.rz || 0);
      o.comp.body.addShape(shape, new CANNON.Vec3(x, y, z), q); this._shape = shape;
      if (o.pmat) o.comp.body.material = o.pmat === 'ice' ? this.world.mats.ice : this.world.mats.ground;
      return o.comp.body;
    }
    const b = new CANNON.Body({
      mass: 0, type: o.kin ? CANNON.Body.KINEMATIC : CANNON.Body.STATIC,
      material: o.pmat === 'ice' ? this.world.mats.ice : this.world.mats.ground,
      collisionFilterGroup: G.STATIC, collisionFilterMask: -1,
    });
    b.addShape(shape); this._shape = shape;
    b.position.set(x, y, z);
    b.quaternion.setFromEuler(o.rx || 0, o.ry || 0, o.rz || 0);
    b.ud = { kind: 'static', ...(o.ud || {}) };
    if (o.kin) b.allowSleep = false;
    this.world.addBody(b); this.bodies.push(b);
    return b;
  }
  box(w, h, d, x, y, z, o = {}) {
    let mesh = null, body = null;
    const s = this.s;
    if (s !== 1) {
      x *= s; z *= s;
      if (o.rx && !o.rz && !o.ry) { const [l, t] = this.tilt(d, o.rx, false); d = l; o = { ...o, rx: t }; w *= s; }
      else if (o.rz && !o.rx && !o.ry) { const [l, t] = this.tilt(w, o.rz, false); w = l; o = { ...o, rz: t }; d *= s; }
      else { w *= s; d *= s; }
    }
    if (this.vis && !o.noVis) {
      if (o.tex && !o.rep && o.texScale !== 0) o = { ...o, rep: [Math.max(1, Math.round(w / (o.texScale || 3))), Math.max(1, Math.round(d / (o.texScale || 3)))] };
      mesh = this.mesh(new THREE.BoxGeometry(w, h, d), o, x, y, z);
    }
    if (this.phys && !o.noPhys) body = this.body(new CANNON.Box(new CANNON.Vec3(w / 2, h / 2, d / 2)), o, x, y, z);
    return this.done({ mesh, body, shape: body ? this._shape : null, comp: o.comp || null }, o, x, y, z, Math.hypot(w, h, d) / 2, w * h * d, [w / 2, h / 2, d / 2]);
  }
  cyl(rt, rb, h, x, y, z, o = {}) {
    let mesh = null, body = null;
    const s = this.s;
    if (s !== 1) {
      x *= s; z *= s;
      if (o.rx) { const [l, t] = this.tilt(h, o.rx, true); h = l; o = { ...o, rx: t }; }
      else if (o.rz) { const [l, t] = this.tilt(h, o.rz, true); h = l; o = { ...o, rz: t }; }
      else { rt *= s; rb *= s; }
    }
    const seg = o.seg || 16;
    if (this.vis && !o.noVis) mesh = this.mesh(new THREE.CylinderGeometry(rt, rb, h, o.vseg || seg * 2, 1, !!o.open), o, x, y, z);
    if (this.phys && !o.noPhys) body = this.body(new CANNON.Cylinder(rt, rb, h, seg), o, x, y, z);
    return this.done({ mesh, body, shape: body ? this._shape : null, comp: o.comp || null }, o, x, y, z, Math.hypot(Math.max(rt, rb), h / 2), 3 * Math.max(rt, rb) ** 2 * h, [Math.max(rt, rb), h / 2, Math.max(rt, rb)]);
  }
  sphere(r, x, y, z, o = {}) {
    let mesh = null, body = null;
    if (this.s !== 1) { x *= this.s; z *= this.s; }
    if (this.vis && !o.noVis) mesh = this.mesh(o.ico ? new THREE.IcosahedronGeometry(r, o.ico) : new THREE.SphereGeometry(r, 20, 14), o, x, y, z);
    if (this.phys && !o.noPhys) body = this.body(new CANNON.Sphere(r), o, x, y, z);
    return this.done({ mesh, body, shape: body ? this._shape : null, comp: o.comp || null }, o, x, y, z, r, 4 * r * r * r, [r, r, r]);
  }
  done(res, o, x, y, z, r, vol, he) {
    if (o.brk) this.brkAdd(o.brk, [res], { x, y, z, r, vol, he, color: o.color, comp: o.comp });
    return res;
  }
  // one breakable piece made of several parts (e.g. a snowman). x/y/z are world coords, or rig-local for comp parts
  brkAdd(hp, parts, info) {
    const e = { i: this.brk.length, hp, hp0: hp, meshes: [], bodies: [], shapes: [], dead: false, x: info.x, y: info.y, z: info.z, r: info.r || 1, vol: info.vol || 1, he: info.he || [info.r || 1, info.r || 1, info.r || 1], color: info.color || '#888', comp: info.comp || null, above: [], below: [] };
    for (const p of parts) {
      if (p.mesh) e.meshes.push(p.mesh);
      if (p.body) { if (p.comp) e.shapes.push({ body: p.body, shape: p.shape }); else e.bodies.push(p.body); }
    }
    this.brk.push(e);
    return e;
  }
  compound(o = {}) {
    const c = { body: null, group: null };
    if (this.phys) {
      c.body = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC, material: this.world.mats.ground, collisionFilterGroup: G.STATIC, collisionFilterMask: -1 });
      c.body.ud = { kind: 'static', ...(o.ud || {}) };
      c.body.allowSleep = false;
      this.world.addBody(c.body); this.bodies.push(c.body);
    }
    if (this.vis) { c.group = new THREE.Group(); this.root.add(c.group); }
    return c;
  }
  add(obj, parent) { if (this.vis) (parent || this.root).add(obj); return obj; }
  dispose() {
    if (this.root) { this.scene.remove(this.root); }
    for (const g of this.geos) g.dispose();
    for (const k in this.mats) this.mats[k].dispose();
    for (const t of this.tex) t.dispose();
    if (this.world) for (const b of this.bodies) this.world.removeBody(b);
  }
}

// helper: set kinematic body to follow a target transform smoothly (sets velocities so contacts carry players)
const _q = new CANNON.Quaternion(), _qi = new CANNON.Quaternion();
export function driveKinematic(body, x, y, z, qx, qy, qz, qw, dt) {
  body.velocity.set((x - body.position.x) / dt, (y - body.position.y) / dt, (z - body.position.z) / dt);
  _q.set(qx, qy, qz, qw);
  _qi.copy(body.quaternion); _qi.conjugate(_qi);
  const dq = _q.mult(_qi);
  if (dq.w < 0) { dq.x = -dq.x; dq.y = -dq.y; dq.z = -dq.z; dq.w = -dq.w; }
  body.angularVelocity.set(2 * dq.x / dt, 2 * dq.y / dt, 2 * dq.z / dt);
}
