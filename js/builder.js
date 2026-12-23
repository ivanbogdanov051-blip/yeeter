// Builder: creates visuals (client) and/or physics (host) for map geometry from one description.
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { G } from './config.js';
import { makeTex, texSet, setTexRes, addTP, tpOffset, TP_KINDS } from './textures.js';
export { makeTex, texSet };

// a box with no top or bottom face, seen from both sides: the rock under a floor of breakable slabs.
// A slab that breaks leaves a hole you can see down through, not a fake floor just below it.
function shellBox(w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d), idx = [];
  for (const gr of g.groups) if (gr.materialIndex !== 2 && gr.materialIndex !== 3) for (let k = gr.start; k < gr.start + gr.count; k++) idx.push(g.index.getX(k));
  g.setIndex(idx); g.clearGroups();
  return g;
}

export class Builder {
  constructor(world, scene, low = false) {
    this.world = world; this.scene = scene; this.vis = !!scene; this.phys = !!world; this.low = low;
    this.root = scene ? new THREE.Group() : null;
    if (scene) scene.add(this.root);
    this.mats = {}; this.bodies = []; this.geos = []; this.tex = []; this.solids = [];
    this.brk = []; // breakable pieces, registered in the same order on host & clients
    this.s = 1; // horizontal map scale: x/z positions and footprints grow, heights stay (so jumps still work)
    if (scene) setTexRes(low ? 256 : 512);
  }
  // which surface a piece gets laid on by world position (null: its own UVs, or nothing).
  // Plain-coloured pieces get faint grain (brushed if metallic); glowing, see-through and 'plain' ones stay clean.
  tpKind(o) {
    if (o.basic || o.plain) return null;
    if (o.tex) return TP_KINDS.has(o.tex) && !o.rep && o.texScale !== 0 ? o.tex : null;
    if (o.emissive || (o.opacity != null && o.opacity < 1)) return null;
    return (o.metal ?? 0) >= 0.3 ? 'brushed' : 'surface';
  }
  // scale a tilt angle around a horizontal axis: keeps the rise, stretches the run
  tilt(len, th, axisHorizontalAfter) {
    const s = this.s, sn = Math.sin(th), cs = Math.cos(th);
    return axisHorizontalAfter ? [len * Math.hypot(cs, s * sn), Math.atan2(s * sn, cs)] : [len * Math.hypot(sn, s * cs), Math.atan2(sn, s * cs)];
  }
  mat(o) {
    if (o.material) return o.material;
    const tp = this.tpKind(o);
    const key = [o.color, o.tex, o.emissive, o.ei, o.opacity, o.rough, o.metal, o.flat, o.side, o.rep, o.basic, tp, tp && o.texScale, o.bump].join('|');
    if (this.mats[key]) return this.mats[key];
    const p = { color: new THREE.Color(o.color ?? '#888') };
    if (o.tex && !tp) {
      const ts = texSet(o.tex), rep = (t) => { if (!o.rep) return t; const c = t.clone(); c.needsUpdate = true; c.repeat.set(o.rep[0], o.rep[1]); this.tex.push(c); return c; };
      p.map = rep(ts.map);
      if (ts.nrm && !o.basic && !this.low) { p.normalMap = rep(ts.nrm); p.normalScale = new THREE.Vector2(o.bump ?? 1, o.bump ?? 1); p.normalMap.offset = p.map.offset; }
    }
    if (o.emissive && !o.basic) { p.emissive = new THREE.Color(o.emissive); p.emissiveIntensity = o.ei ?? 1; if (o.tex === 'lava' || o.tex === 'windows') p.emissiveMap = p.map; }
    if (o.opacity != null) { p.transparent = true; p.opacity = o.opacity; p.depthWrite = o.opacity > 0.9; }
    if (o.side) p.side = THREE.DoubleSide;
    if (o.flat) p.flatShading = true;
    let m;
    if (o.basic) m = new THREE.MeshBasicMaterial(p);
    else if (this.low) m = new THREE.MeshLambertMaterial(p);
    else { p.roughness = o.rough ?? 0.85; p.metalness = o.metal ?? 0; m = new THREE.MeshStandardMaterial(p); }
    if (tp) addTP(m, tp, 1 / (o.texScale || (o.tex ? 3 : 2.5)), o.bump ?? 1, !this.low);
    this.mats[key] = m;
    return m;
  }
  mesh(geo, o, x, y, z) {
    this.geos.push(geo);
    const mat = this.mat(o);
    if (mat._tp) tpOffset(geo, x, y, z);
    const m = new THREE.Mesh(geo, mat);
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
      if (o.tex && !o.rep && o.texScale !== 0 && !TP_KINDS.has(o.tex)) o = { ...o, rep: [Math.max(1, Math.round(w / (o.texScale || 3))), Math.max(1, Math.round(d / (o.texScale || 3)))] };
      mesh = this.mesh(o.shell ? shellBox(w, h, d) : new THREE.BoxGeometry(w, h, d), o.shell ? { ...o, side: true } : o, x, y, z);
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
