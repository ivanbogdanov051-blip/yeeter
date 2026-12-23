// Pooled particle effects: two point systems (additive + normal), instanced debris cubes and shockwave rings.
// Everything is one draw call per system, and counts scale with the quality setting.
import * as THREE from 'three';

const VS = `attribute float size; attribute float alpha; attribute vec3 color; varying vec3 vC; varying float vA; uniform float uScale;
void main(){ vC=color; vA=alpha; vec4 mv=modelViewMatrix*vec4(position,1.0); gl_PointSize=size*uScale/max(0.1,-mv.z); gl_Position=projectionMatrix*mv; }`;
const FS = `varying vec3 vC; varying float vA; uniform float uSoft;
void main(){ vec2 c=gl_PointCoord-0.5; float d=length(c); if(d>0.5) discard; float a=mix(1.0, smoothstep(0.5,0.0,d), uSoft)*vA; gl_FragColor=vec4(vC,a);
#include <colorspace_fragment>
}`;

class PointSys {
  constructor(scene, max, additive, soft) {
    this.max = max; this.n = 0;
    this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max); this.alpha = new Float32Array(max);
    this.d = new Float32Array(max * 12); // vx vy vz life max s0 s1 grav drag a0 spin r
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage);
    this.aAlpha = new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos); g.setAttribute('color', this.aCol); g.setAttribute('size', this.aSize); g.setAttribute('alpha', this.aAlpha);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, toneMapped: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uScale: { value: 500 }, uSoft: { value: soft ? 1 : 0.35 } },
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false; this.points.renderOrder = 5;
    this.geo = g;
    scene.add(this.points);
  }
  add(x, y, z, vx, vy, vz, life, s0, s1, c, grav, drag, a0) {
    let i = this.n;
    if (i >= this.max) i = Math.floor(Math.random() * this.max); else this.n++;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.col[i * 3] = c.r; this.col[i * 3 + 1] = c.g; this.col[i * 3 + 2] = c.b;
    const d = this.d, k = i * 12;
    d[k] = vx; d[k + 1] = vy; d[k + 2] = vz; d[k + 3] = life; d[k + 4] = life; d[k + 5] = s0; d[k + 6] = s1; d[k + 7] = grav; d[k + 8] = drag; d[k + 9] = a0;
    this.size[i] = s0; this.alpha[i] = a0;
  }
  update(dt) {
    const d = this.d, P = this.pos;
    for (let i = 0; i < this.n; i++) {
      const k = i * 12;
      d[k + 3] -= dt;
      if (d[k + 3] <= 0) { this.kill(i); i--; continue; }
      const t = 1 - d[k + 3] / d[k + 4];
      const dr = Math.exp(-d[k + 8] * dt);
      d[k] *= dr; d[k + 2] *= dr; d[k + 1] = d[k + 1] * dr + d[k + 7] * dt;
      P[i * 3] += d[k] * dt; P[i * 3 + 1] += d[k + 1] * dt; P[i * 3 + 2] += d[k + 2] * dt;
      this.size[i] = d[k + 5] + (d[k + 6] - d[k + 5]) * t;
      this.alpha[i] = d[k + 9] * (t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85);
    }
    this.geo.setDrawRange(0, this.n);
    this.aPos.needsUpdate = this.aCol.needsUpdate = this.aSize.needsUpdate = this.aAlpha.needsUpdate = true;
  }
  kill(i) {
    const j = --this.n;
    if (i === j) return;
    this.pos.copyWithin(i * 3, j * 3, j * 3 + 3); this.col.copyWithin(i * 3, j * 3, j * 3 + 3);
    this.size[i] = this.size[j]; this.alpha[i] = this.alpha[j];
    this.d.copyWithin(i * 12, j * 12, j * 12 + 12);
  }
  clear() { this.n = 0; this.geo.setDrawRange(0, 0); }
}

const C = (h) => new THREE.Color(h);
const WHITE = C('#ffffff'), DUST = C('#d8cbb5'), FIRE1 = C('#ffcf40'), FIRE2 = C('#ff6a1a'), SMOKE = C('#555555'), STAR = C('#ffe866');
const VIO1 = C('#b388ff'), VIO2 = C('#e8dcff'), VOID = C('#12041f');
const tmpC = new THREE.Color();
const rnd = (a = 1) => (Math.random() - 0.5) * 2 * a;

export class FX {
  constructor(scene, q) {
    this.scene = scene; this.q = q;
    const n = q.particles;
    this.add = new PointSys(scene, n, true, true);
    this.norm = new PointSys(scene, Math.floor(n * 0.8), false, true);
    // debris cubes
    this.dmax = Math.floor(n / 8);
    this.debris = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial(), this.dmax);
    this.debris.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.debris.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.dmax * 3), 3);
    this.debris.frustumCulled = false; this.debris.count = 0; this.debris.castShadow = false;
    scene.add(this.debris);
    this.db = []; // {p,v,r,rv,life,max,s}
    this.m4 = new THREE.Matrix4(); this.qt = new THREE.Quaternion(); this.eu = new THREE.Euler(); this.v3 = new THREE.Vector3(); this.s3 = new THREE.Vector3();
    // rings
    this.rings = [];
    const rg = new THREE.RingGeometry(0.82, 1, 48); rg.rotateX(-Math.PI / 2);
    for (let i = 0; i < 14; i++) {
      const m = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
      m.visible = false; m.renderOrder = 6; scene.add(m); this.rings.push({ m, t: 0, d: 1, r: 1 });
    }
    // flash light for explosions (always present, so no shader recompiles)
    this.flash = new THREE.PointLight(0xffaa55, 0, 30, 1.6);
    scene.add(this.flash);
    this.flashT = 0;
    this.camPos = new THREE.Vector3();
    this.amb = 0;
  }
  dispose() {
    for (const s of [this.add, this.norm]) { this.scene.remove(s.points); s.geo.dispose(); s.mat.dispose(); }
    this.scene.remove(this.debris); this.debris.geometry.dispose(); this.debris.material.dispose();
    for (const r of this.rings) { this.scene.remove(r.m); r.m.material.dispose(); }
    this.rings[0]?.m.geometry.dispose();
    this.scene.remove(this.flash);
  }
  setScale(s) { this.add.mat.uniforms.uScale.value = s; this.norm.mat.uniforms.uScale.value = s; }
  clear() { this.add.clear(); this.norm.clear(); this.db.length = 0; this.debris.count = 0; for (const r of this.rings) { r.m.visible = false; r.t = r.d; } }
  get k() { return this.q.fxMul; }

  // ---- primitives
  sparks(x, y, z, n, color, speed = 6, life = 0.5, size = 0.18, grav = -12) {
    const c = color instanceof THREE.Color ? color : tmpC.set(color);
    n = Math.ceil(n * this.k);
    for (let i = 0; i < n; i++) this.add.add(x, y, z, rnd(speed), rnd(speed) * 0.7 + speed * 0.4, rnd(speed), life * (0.6 + Math.random() * 0.6), size, size * 0.2, c, grav, 1.5, 1);
  }
  puff(x, y, z, n, color, spread = 0.4, speed = 1.5, life = 0.8, s0 = 0.4, s1 = 1.2, up = 0.6, alpha = 0.55) {
    const c = color instanceof THREE.Color ? color : tmpC.set(color);
    n = Math.ceil(n * this.k);
    for (let i = 0; i < n; i++) this.norm.add(x + rnd(spread), y + rnd(spread) * 0.5, z + rnd(spread), rnd(speed), Math.random() * speed * up, rnd(speed), life * (0.7 + Math.random() * 0.5), s0, s1, c, 0.5, 2.5, alpha);
  }
  smoke(x, y, z, spread, color, life = 3, vel = [0, 2, 0]) {
    const c = tmpC.set(color);
    this.norm.add(x + rnd(spread), y + rnd(spread * 0.3), z + rnd(spread), vel[0] + rnd(0.6), vel[1] + Math.random(), vel[2] + rnd(0.6), life, spread * 0.6 + 0.8, spread * 1.5 + 2.5, c, 0.2, 0.3, 0.45);
  }
  fire(x, y, z, s = 1) {
    const n = Math.ceil(2 * this.k);
    for (let i = 0; i < n; i++) {
      this.add.add(x + rnd(0.3 * s), y + rnd(0.2 * s), z + rnd(0.3 * s), rnd(0.6), 2 + Math.random() * 2, rnd(0.6), 0.4 + Math.random() * 0.3, 0.9 * s, 0.1, Math.random() < 0.5 ? FIRE1 : FIRE2, 2, 1, 0.9);
    }
  }
  // light swirling into a point, round a dark core (the black hole)
  vortex(x, y, z, r) {
    const n = Math.ceil(10 * this.k), life = 0.9;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, d = r * (0.35 + Math.random() * 0.65), px = x + Math.sin(a) * d, pz = z + Math.cos(a) * d, py = y + rnd(1.4);
      this.add.add(px, py, pz, (x - px) / life + Math.cos(a) * d * 1.6, (y - py) / life, (z - pz) / life - Math.sin(a) * d * 1.6, life, 0.34, 0.04, Math.random() < 0.5 ? VIO1 : VIO2, 0, 0.5, 1);
    }
    this.norm.add(x + rnd(0.3), y + rnd(0.3), z + rnd(0.3), 0, 0, 0, 0.5, 1.8, 2.8, VOID, 0, 0, 0.7);
  }
  ring(x, y, z, r, color = '#ffffff', dur = 0.45, op = 0.8) {
    const ring = this.rings.find(q => q.t >= q.d) || this.rings[0];
    ring.t = 0; ring.d = dur; ring.r = r; ring.op = op;
    ring.m.position.set(x, y, z); ring.m.material.color.set(color); ring.m.visible = true; ring.m.scale.setScalar(0.1);
  }
  chunks(x, y, z, n, colors, speed = 7, size = 0.22, life = 1.6) {
    n = Math.ceil(n * this.k);
    for (let i = 0; i < n; i++) {
      if (this.db.length >= this.dmax) this.db.shift();
      const c = colors[i % colors.length];
      this.db.push({ p: [x + rnd(0.3), y + rnd(0.3), z + rnd(0.3)], v: [rnd(speed), Math.random() * speed + 2, rnd(speed)], r: [rnd(3), rnd(3), rnd(3)], rv: [rnd(12), rnd(12), rnd(12)], life, max: life, s: size * (0.5 + Math.random()), c: new THREE.Color(c) });
    }
  }
  flashAt(x, y, z, i = 6) { this.flash.position.set(x, y, z); this.flash.intensity = i * 40; this.flashT = 0.25; }

  // ---- composite effects
  explosion(x, y, z, r, kind = 0) {
    if (kind === 3) { // a firework: rings and sparks of colour, a pop of confetti, hardly any smoke
      for (const c of ['#ff3fa4', '#3fe0ff', '#ffd32a', '#57ff7a']) this.sparks(x, y, z, 16, c, 11, 0.9, 0.2, -5);
      this.confetti(x, y, z, 40); this.ring(x, y, z, r * 1.2, '#ff8ad8', 0.45); this.flashAt(x, y + 0.5, z, 6);
      for (let i = 0; i < Math.ceil(4 * this.k); i++) this.norm.add(x + rnd(0.5), y, z + rnd(0.5), rnd(1), 1, rnd(1), 1.2, 1, 2.5, SMOKE, 0.2, 1, 0.35);
      return;
    }
    const n = Math.ceil(26 * this.k);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, e = Math.random() * 1.2, sp = 4 + Math.random() * r * 2.2;
      this.add.add(x, y, z, Math.cos(a) * Math.cos(e) * sp, Math.sin(e) * sp + 2, Math.sin(a) * Math.cos(e) * sp, 0.35 + Math.random() * 0.4, 1.8 + Math.random() * 1.2, 0.3, Math.random() < 0.5 ? FIRE1 : FIRE2, -2, 3, 1);
    }
    for (let i = 0; i < Math.ceil(12 * this.k); i++) this.norm.add(x + rnd(r * 0.3), y + rnd(0.5), z + rnd(r * 0.3), rnd(3), 1.5 + Math.random() * 3, rnd(3), 1.4 + Math.random(), 1.5, 4.5, kind === 1 ? tmpC.set('#3b2a24') : SMOKE, 0.3, 1.2, 0.6);
    this.sparks(x, y, z, 24, '#fff2b0', 14, 0.7, 0.14, -18);
    this.chunks(x, y, z, 12, kind === 2 ? ['#5b4636', '#7a6656', '#3a2c22'] : kind === 1 ? ['#3b2a24', '#ff6a1a', '#2a1a14'] : ['#8b5a2b', '#e8392e', '#333'], 9);
    this.ring(x, y + 0.2, z, r * 1.3, '#ffcc66', 0.5);
    this.flashAt(x, y + 1, z, 8);
  }
  splash(x, y, z, s = 1, color = '#bfe9ff') {
    const c = tmpC.set(color), n = Math.ceil(30 * s * this.k);
    for (let i = 0; i < n; i++) { const a = Math.random() * 6.28, sp = 1 + Math.random() * 3 * s; this.norm.add(x, y + 0.1, z, Math.cos(a) * sp, 5 + Math.random() * 6 * s, Math.sin(a) * sp, 0.9 + Math.random() * 0.5, 0.35, 0.15, c, -18, 0.5, 0.9); }
    this.ring(x, y + 0.05, z, 2.5 * s, color, 0.7, 0.6);
  }
  confetti(x, y, z, n = 60) {
    n = Math.ceil(n * this.k);
    for (let i = 0; i < n; i++) { tmpC.setHSL(Math.random(), 0.9, 0.6); this.norm.add(x + rnd(1), y, z + rnd(1), rnd(6), 6 + Math.random() * 8, rnd(6), 2 + Math.random() * 1.5, 0.3, 0.25, tmpC, -6, 1.5, 1); }
  }
  trail(x, y, z, color, s = 0.5, life = 0.45) { const c = color instanceof THREE.Color ? color : tmpC.set(color); this.add.add(x + rnd(0.1), y + rnd(0.1), z + rnd(0.1), 0, 0, 0, life, s, 0.05, c, 0, 0, 0.7); }
  star(x, y, z) { this.add.add(x, y, z, rnd(1), 0.5, rnd(1), 0.5, 0.22, 0.1, STAR, 0, 3, 1); }
  dust(x, y, z, n = 6, s = 1) { this.puff(x, y + 0.1, z, n, DUST, 0.3 * s, 2 * s, 0.6, 0.3 * s, 1.0 * s, 0.4, 0.5); }

  // ---- map ambience (rates scale with quality)
  around(r) { const c = this.camPos; return [c.x + rnd(r), c.y + rnd(r * 0.5), c.z + rnd(r)]; }
  tick(rate, dt) { this.amb += rate * dt * this.k; const n = Math.floor(this.amb); this.amb -= n; return n; }
  ambientLava(ly, t) {
    for (let i = this.tick(30, this.dt); i > 0; i--) { const [x, , z] = this.around(26); this.add.add(x, ly + 0.2, z, rnd(0.4), 1.5 + Math.random() * 2.5, rnd(0.4), 2 + Math.random() * 2, 0.22, 0.05, Math.random() < 0.5 ? FIRE1 : FIRE2, 0.3, 0.2, 1); }
    if (Math.random() < this.dt * 4) { const [x, , z] = this.around(20); this.add.add(x, ly + 0.2, z, 0, 0.5, 0, 0.6, 1.4, 0.2, FIRE1, 0, 0, 0.8); }
  }
  ambientSnow(w, t) {
    for (let i = this.tick(70, this.dt); i > 0; i--) { const [x, , z] = this.around(30); this.norm.add(x - w.x * 3, this.camPos.y + 10 + Math.random() * 6, z - w.z * 3, w.x * 3 + rnd(0.5), -2 - Math.random(), w.z * 3 + rnd(0.5), 6, 0.16, 0.16, WHITE, 0, 0, 0.9); }
  }
  ambientSpeed(t) {
    for (let i = this.tick(40, this.dt); i > 0; i--) { const [x, y, z] = this.around(30); this.add.add(x, y, this.camPos.z + 25, 0, 0, -90, 0.6, 0.12, 0.12, WHITE, 0, 0, 0.35); }
  }
  ambientDust(t) {
    for (let i = this.tick(8, this.dt); i > 0; i--) { const [x, y, z] = this.around(25); this.norm.add(x, y, z, 0.6 + rnd(0.3), rnd(0.2), rnd(0.3), 5, 0.12, 0.12, DUST, 0, 0, 0.5); }
  }
  ambientSpace(flux, t) {
    if (flux) for (let i = this.tick(30, this.dt); i > 0; i--) { const [x, , z] = this.around(20); this.add.add(x, this.camPos.y - 3, z, 0, 2 + Math.random() * 2, 0, 3, 0.18, 0.05, tmpC.set('#8fdcff'), 0, 0, 0.8); }
  }
  ambientSpray(storm, t) {
    if (storm) for (let i = this.tick(90, this.dt); i > 0; i--) { const [x, , z] = this.around(25); this.norm.add(x, this.camPos.y + 12, z, -4, -16, 0, 1.6, 0.1, 0.1, tmpC.set('#a8c8e8'), 0, 0, 0.6); }
  }
  ambientLeaves(t) {
    for (let i = this.tick(4, this.dt); i > 0; i--) { const [x, , z] = this.around(25); tmpC.setHSL(0.25 + Math.random() * 0.1, 0.6, 0.5); this.norm.add(x, this.camPos.y + 8, z, 1 + rnd(0.5), -1, rnd(0.5), 9, 0.2, 0.2, tmpC, 0, 0, 0.8); }
  }

  update(dt, camera) {
    this.dt = dt;
    this.camPos.copy(camera.position);
    this.add.update(dt); this.norm.update(dt);
    // debris
    let k = 0;
    for (let i = this.db.length - 1; i >= 0; i--) {
      const d = this.db[i];
      d.life -= dt;
      if (d.life <= 0) { this.db.splice(i, 1); continue; }
      d.v[1] -= 22 * dt;
      for (let j = 0; j < 3; j++) { d.p[j] += d.v[j] * dt; d.r[j] += d.rv[j] * dt; }
    }
    for (const d of this.db) {
      const s = d.s * Math.min(1, d.life / (d.max * 0.3));
      this.qt.setFromEuler(this.eu.set(d.r[0], d.r[1], d.r[2]));
      this.m4.compose(this.v3.set(d.p[0], d.p[1], d.p[2]), this.qt, this.s3.set(s, s, s));
      this.debris.setMatrixAt(k, this.m4); this.debris.setColorAt(k, d.c); k++;
    }
    this.debris.count = k;
    this.debris.instanceMatrix.needsUpdate = true;
    if (this.debris.instanceColor) this.debris.instanceColor.needsUpdate = true;
    for (const r of this.rings) {
      if (r.t >= r.d) { r.m.visible = false; continue; }
      r.t += dt;
      const t = Math.min(1, r.t / r.d), e = 1 - (1 - t) * (1 - t) * (1 - t);
      r.m.scale.setScalar(Math.max(0.05, r.r * e));
      r.m.material.opacity = (1 - t) * r.op;
    }
    if (this.flashT > 0) { this.flashT -= dt; this.flash.intensity = Math.max(0, this.flashT / 0.25) * 320; } else this.flash.intensity = 0;
  }
}
