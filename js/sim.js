// Host-side authoritative game simulation for one round on one map.
import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import { createWorld, makeCtrl, makeRagdoll, setGroup, makeObjBody, CTRL_FOOT, V3 } from './physics.js';
import { computePose, makeAnim, ANIM_KEYS, NP } from './character.js';
import { MAPS } from './maps.js';
import { Builder } from './builder.js';
import { G, F, B, OBJ, MODES, CHG_KIND, clamp, lerpAngle, mulberry } from './config.js';
import { botThink, BOT_LEVELS } from './bots.js';

const PART_MASK = G.STATIC | G.CTRL | G.PART | G.OBJ;
const OBJ_MASK = G.STATIC | G.CTRL | G.PART | G.OBJ;
const _q0 = new THREE.Quaternion(), _q1 = new THREE.Quaternion();
const ray = new CANNON.RaycastResult();
const rf = new V3(), rt = new V3();

export class Sim {
  constructor(host, mapId, modeId, seed) {
    this.host = host;
    this.mapId = mapId; this.modeId = modeId; this.lobby = modeId === 'lobby';
    this.rng = mulberry(seed);
    this.def = MAPS[mapId];
    this.baseGravity = this.def.gravity ?? -22;
    this.world = createWorld(this.baseGravity);
    this.B = new Builder(this.world, null);
    this.map = this.def.build(this.B, { mode: modeId, rng: this.rng });
    this.traction = this.def.traction ?? 1;
    this.t = 0; this.playT = 0; this.tick = 0;
    this.actors = []; this.objs = []; this.nextObjId = 1; this.respawnQ = [];
    this.hitQ = []; this.boomQ = [];
    this.phase = this.lobby ? 'play' : 'intro';
    this.introLen = this.lobby ? 0 : 3.5;
    this.timeLimit = MODES[modeId]?.time ?? 0;
    this.elim = []; this.finish = [];
    this.slowmo = 0; this.lastCount = 4;
    for (const o of this.map.objects) this.spawnObj(o[0], o[1], o[2], o[3], 0, 0, 0, { home: [o[1], o[2], o[3]] });
    this.hillIdx = 0; this.hillT = 0; this.bomb = null; this.bombT = 2; this.bombLeft = 0; this.bombOwner = -1;
    this.coinT = 0; this.raceEnd = Infinity;
    this.map.update?.(1 / 60, 0, this);
  }
  fx(...e) { this.host.fx(e); }
  // cheap per-tick guard: clamp runaway spins and repair any NaN ragdoll/object before it spreads
  sanitize() {
    const ok = (b) => isFinite(b.position.x + b.position.y + b.position.z + b.velocity.x + b.velocity.y + b.velocity.z + b.quaternion.x + b.quaternion.y + b.quaternion.z + b.quaternion.w + b.angularVelocity.x + b.angularVelocity.y + b.angularVelocity.z);
    for (const a of this.actors) {
      if (a.state === 'rag') {
        let bad = false;
        for (const p of a.parts) {
          if (!ok(p)) { bad = true; break; }
          const w = p.angularVelocity, wl = w.length(); if (wl > 35) w.scale(35 / wl, w);
          const v = p.velocity, vl = v.length(); if (vl > 70) v.scale(70 / vl, v);
        }
        if (bad) for (let i = 0; i < NP; i++) {
          const p = a.parts[i];
          p.position.set(a.P[i * 3], a.P[i * 3 + 1], a.P[i * 3 + 2]); p.quaternion.set(a.Q[i * 4], a.Q[i * 4 + 1], a.Q[i * 4 + 2], a.Q[i * 4 + 3]);
          p.velocity.set(0, 0, 0); p.angularVelocity.set(0, 0, 0);
        }
      } else if (a.state === 'stand' && !ok(a.ctrl)) { a.ctrl.position.set(a.P[0], a.P[1], a.P[2]); a.ctrl.velocity.set(0, 0, 0); }
    }
    for (const o of this.objs) if (!ok(o.body)) { o.body.position.set(0, -999, 0); o.body.velocity.set(0, 0, 0); o.body.angularVelocity.set(0, 0, 0); o.body.quaternion.set(0, 0, 0, 1); }
  }
  // physics safety net: if the solver ever blows up, sanitize broken bodies instead of freezing the game
  recover(e) {
    if (!this._warned) { console.warn('physics step error (recovered)', e); this._warned = true; }
    for (const b of this.world.bodies) {
      const bad = !isFinite(b.position.x + b.position.y + b.position.z + b.quaternion.x + b.quaternion.w + b.velocity.x + b.velocity.y + b.velocity.z);
      if (bad || b.velocity.length() > 200) {
        if (!isFinite(b.position.x + b.position.y + b.position.z)) b.position.set(0, -500, 0);
        if (!isFinite(b.quaternion.x + b.quaternion.y + b.quaternion.z + b.quaternion.w)) b.quaternion.set(0, 0, 0, 1);
        b.velocity.set(0, 0, 0); b.angularVelocity.set(0, 0, 0);
      }
    }
  }
  announce(text, sub = '') { this.host.fx(['ann', text, sub]); }
  get alive() { return this.actors.filter(a => a.state !== 'dead' && a.state !== 'fin' && !a.out); }
  actorById(id) { return this.actors.find(a => a.id === id); }
  dispose() { this.world.bodies.slice().forEach(b => this.world.removeBody(b)); }

  // ---------------------------------------------------------------- actors
  addActor(info, spectate = false) {
    const rag = makeRagdoll(this.world);
    const a = {
      id: info.id, info, bot: !!info.bot, state: 'stand', ctrl: makeCtrl(this.world), parts: rag.parts, joints: rag.joints,
      ctrlIn: false, partsIn: false,
      P: new Float32Array(NP * 3), Q: new Float32Array(NP * 4), bP: new Float32Array(NP * 3), bQ: new Float32Array(NP * 4),
      anim: makeAnim(), tgt: makeAnim(), yaw: 0, phase: 0, blend: 0,
      input: { mx: 0, mz: 0, yaw: 0, pitch: 0, b: 0, pressed: 0, released: 0, fp: 0 },
      grounded: false, coyote: 0, jumps: 1, gVel: new V3(), groundBody: null, airT: 0, fallV: 0,
      holding: null, heldBy: null, stun: 0, ragT: 0, escape: 0, heldT: 0, lastHit: null, thrownBy: null, thrownT: -9,
      cd: { grab: 0, push: 0, dash: 0, kick: 0, clap: 0, pound: 0 }, chg: null, chgT: 0,
      pushT: 0, kickT: 0, kickC: 0, poundT: 0, clapT: 0, dashT: 0, knockT: 0, prot: 2, swingA: 0, fire: 0,
      score: 0, cp: 0, lap: 0, respawnT: 0, out: false, inHill: false, ai: {},
    };
    a.ctrl.ud = { kind: 'ctrl', actor: a };
    for (const p of a.parts) p.ud = { kind: 'part', actor: a };
    a.ctrl.addEventListener('collide', (e) => {
      const imp = Math.abs(e.contact.getImpactVelocityAlongNormal());
      this.hitQ.push({ a, body: e.body, imp });
    });
    this.actors.push(a);
    if (spectate) { a.state = 'dead'; a.out = true; }
    else this.spawnActor(a, this.actors.length - 1);
    return a;
  }
  removeActor(id) {
    const a = this.actorById(id); if (!a) return;
    if (a.holding) this.release(a, 0, true);
    if (a.heldBy) this.release(a.heldBy, 0, true);
    this.setCtrl(a, false); this.setRag(a, false);
    this.actors.splice(this.actors.indexOf(a), 1);
    if (this.bombOwner === id) this.bombOwner = -1;
  }
  setCtrl(a, on) {
    if (on && !a.ctrlIn) { this.world.addBody(a.ctrl); a.ctrlIn = true; }
    else if (!on && a.ctrlIn) { this.world.removeBody(a.ctrl); a.ctrlIn = false; }
  }
  setRag(a, on) {
    if (on && !a.partsIn) { for (const p of a.parts) this.world.addBody(p); for (const j of a.joints) this.world.addConstraint(j); a.partsIn = true; }
    else if (!on && a.partsIn) { for (const j of a.joints) this.world.removeConstraint(j); for (const p of a.parts) this.world.removeBody(p); a.partsIn = false; }
  }
  spawnPoint(idx) {
    const s = this.map.spawns[((idx % this.map.spawns.length) + this.map.spawns.length) % this.map.spawns.length];
    return this.map.xform ? this.map.xform(s) : s;
  }
  spawnActor(a, idx, at) {
    const p = at || this.spawnPoint(idx);
    this.setRag(a, false); this.setCtrl(a, true);
    a.ctrl.position.set(p[0] + (this.rng() - 0.5) * 0.4, p[1] + CTRL_FOOT + 0.15, p[2] + (this.rng() - 0.5) * 0.4);
    a.ctrl.velocity.set(0, 0, 0);
    setGroup(a.parts, G.PART, PART_MASK);
    Object.assign(a, { state: 'stand', stun: 0, holding: null, heldBy: null, chg: null, pushT: 0, kickT: 0, poundT: 0, dashT: 0, clapT: 0, knockT: 0, prot: 2, blend: 0, fire: 0, lastHit: null });
    const c = this.map.center;
    a.yaw = Math.atan2(c[0] - p[0], c[1] - p[2]);
    if (Math.hypot(c[0] - p[0], c[1] - p[2]) < 0.5) a.yaw = 0;
    a.input.yaw = a.yaw;
    this.updatePose(a, 0);
    this.fx('spawn', p[0], p[1], p[2], a.id);
  }
  setInput(id, m) {
    const a = this.actorById(id); if (!a) return;
    const inp = a.input, nb = m.b | 0;
    inp.pressed |= nb & ~inp.b; inp.released |= inp.b & ~nb; inp.b = nb;
    inp.mx = clamp(+m.mx || 0, -1, 1); inp.mz = clamp(+m.mz || 0, -1, 1);
    inp.yaw = +m.yaw || 0; inp.pitch = clamp(+m.pitch || 0, -1.45, 1.45); inp.fp = m.fp ? 1 : 0;
  }

  // ---------------------------------------------------------------- main step
  step(dt) {
    this.t += dt; this.tick++;
    if (this.phase === 'intro') {
      const left = Math.ceil(this.introLen - this.t);
      if (left !== this.lastCount && left >= 0) { this.lastCount = left; if (left > 0) this.fx('count', left); }
      if (this.t >= this.introLen) { this.phase = 'play'; this.fx('count', 0); }
    }
    this.playT = Math.max(0, this.t - this.introLen);
    const frozen = this.phase === 'intro';
    this.map.update?.(dt, this.playT, this);
    for (const a of this.actors) if (a.bot && (a.state === 'stand' || a.state === 'rag')) botThink(this, a, dt);
    for (const a of this.actors) this.updateActor(a, dt, frozen);
    this.updateObjs(dt);
    try { this.world.step(dt); } catch (e) { this.recover(e); }
    this.sanitize();
    this.processHits();
    this.postStep();
    for (const a of this.actors) { this.updatePose(a, dt); a.input.pressed = 0; a.input.released = 0; }
    this.checkDeaths();
    if (this.phase === 'play' && !this.lobby) this.modeUpdate(dt);
    if (this.phase === 'end') this.endT += dt;
  }

  updateActor(a, dt, frozen) {
    if (a.state === 'dead' || a.state === 'fin') {
      if (!a.out && a.respawnT > 0) {
        a.respawnT -= dt;
        if (a.respawnT <= 0) {
          let at = null;
          if (this.modeId === 'race' && (a.cp > 0 || a.lap > 0)) {
            const cps = this.map.cps, c = cps[(a.cp - 1 + cps.length) % cps.length];
            at = this.map.xform ? this.map.xform([c[0], c[1] + 0.2, c[2]]) : [c[0], c[1] + 0.2, c[2]];
          }
          this.spawnActor(a, Math.floor(this.rng() * 8), at);
        }
      }
      return;
    }
    a.prot = Math.max(0, a.prot - dt);
    for (const k in a.cd) a.cd[k] -= dt;
    a.pushT -= dt; a.clapT -= dt; a.fire -= dt;
    if (a.state === 'stand') this.updateStand(a, dt, frozen);
    else this.updateRag(a, dt);
    if (a.holding) this.updateHold(a, dt);
  }

  has(a, m) { return a.info.moves && a.info.moves.includes(m); }
  up(a, k) { return (a.info.up && a.info.up[k]) || 0; }

  updateStand(a, dt, frozen) {
    const c = a.ctrl, v = c.velocity, inp = a.input;
    let mx = frozen ? 0 : inp.mx, mz = frozen ? 0 : inp.mz;
    const ml = Math.hypot(mx, mz); if (ml > 1) { mx /= ml; mz /= ml; }
    const charging = !!a.chg;
    const spd = 6.4 * (1 + 0.07 * this.up(a, 'spd')) * (a.holding ? 0.85 : 1) * (charging ? 0.55 : 1);
    const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw);
    if (a.dashT > 0) {
      a.dashT -= dt;
      for (const o of this.actors) if (o !== a && o.state === 'stand' && this.dist(o.ctrl.position, c.position) < 1.25)
        this.knock(o, fx * 13, 5, fz * 13, a.id, 1.4, true);
    } else if (a.kickT > 0) {
      a.kickT -= dt;
      const k = a.kickC;
      for (const o of this.actors) {
        if (o === a || o.state === 'dead' || o.state === 'fin' || o.heldBy) continue;
        const op = o.state === 'stand' ? o.ctrl.position : o.parts[1].position;
        if (this.dist(op, c.position) < 1.45) {
          const pw = (15 + 11 * k) * (1 + 0.15 * this.up(a, 'str'));
          this.knock(o, fx * pw, 6 + 3 * k, fz * pw, a.id, 2 + k, true);
          this.fx('hit', op.x, op.y + 0.4, op.z, 2 + k); a.kickT = Math.min(a.kickT, 0.05);
        }
      }
      if (a.kickT <= 0) { this.ragdollify(a, -fx * 2, 2, -fz * 2, 0.6); return; }
    } else {
      const trac = a.grounded ? this.traction * (a.groundBody?.ud?.traction ?? 1) : 1;
      const w = this.map.wind;
      const gx = a.grounded ? a.gVel.x : 0, gz = a.grounded ? a.gVel.z : 0;
      const tx = mx * spd + gx + (w ? w.x : 0), tz = mz * spd + gz + (w ? w.z : 0);
      let k = a.grounded ? 14 * trac : 4;
      if (a.knockT > 0) k *= 0.2;
      const f = 1 - Math.exp(-k * dt);
      v.x += (tx - v.x) * f; v.z += (tz - v.z) * f;
    }
    a.knockT -= dt;
    if (a.grounded) { a.coyote = 0.12; a.jumps = 1; a.airT = 0; } else { a.coyote -= dt; a.airT += dt; }
    if (!frozen && (inp.pressed & B.JUMP)) {
      const jv = 8.6 * (1 + 0.08 * this.up(a, 'jmp'));
      if (a.grounded || a.coyote > 0) {
        v.y = jv + Math.max(0, a.gVel.y); a.coyote = 0; a.grounded = false;
        this.fx('jump', c.position.x, c.position.y - CTRL_FOOT, c.position.z);
      } else if (this.has(a, 'djump') && a.jumps > 0) {
        a.jumps = 0; v.y = jv * 0.95; this.fx('djump', c.position.x, c.position.y - CTRL_FOOT, c.position.z);
      }
    }
    // facing
    const aim = charging || a.holding || inp.fp;
    let ty = a.yaw;
    if (aim) ty = inp.yaw; else if (mx * mx + mz * mz > 0.01) ty = Math.atan2(mx, mz);
    if (a.kickT <= 0 && a.dashT <= 0) a.yaw = lerpAngle(a.yaw, ty, 1 - Math.exp(-14 * dt));
    if (!frozen) this.actions(a, dt, inp);
    if (a.poundT > 0) {
      a.poundT -= dt;
      if (a.grounded) {
        a.poundT = 0;
        const p = c.position, pw = 13 * (1 + 0.15 * this.up(a, 'str'));
        this.shockwave(a, p.x, p.y - CTRL_FOOT, p.z, 4.8, pw);
        this.fx('shock', p.x, p.y - CTRL_FOOT + 0.1, p.z, 4.8);
      }
    }
    if (v.y < -1) a.fallV = Math.min(a.fallV, v.y); else if (a.grounded) {
      if (a.fallV < -16) this.fx('land', c.position.x, c.position.y - CTRL_FOOT, c.position.z, -a.fallV);
      a.fallV = 0;
    }
  }

  actions(a, dt, inp) {
    // grab (hold) / drop (release)
    if (inp.b & B.GRAB) {
      if (!a.holding && a.cd.grab <= 0) { this.tryGrab(a); a.cd.grab = 0.12; }
    } else if (a.holding && !(a.holding.kind === 'o' && a.holding.o.type === 'bomb')) this.release(a, 0, true);
    // throw / push (hold to charge)
    if ((inp.pressed & B.ACT) && !a.chg && a.cd.push <= 0) { a.chg = a.holding ? 'throw' : 'push'; a.chgT = 0; }
    if (a.chg === 'throw' || a.chg === 'push') {
      a.chgT += dt;
      if (!(inp.b & B.ACT)) {
        if (a.chg === 'throw' && a.holding) this.release(a, Math.min(1, a.chgT / 1.1), false);
        else if (a.chg === 'push') this.push(a, Math.min(1, a.chgT / 0.9));
        a.chg = null;
      } else if (a.chg === 'throw' && !a.holding) a.chg = null;
    }
    if (this.has(a, 'kick') && (inp.pressed & B.KICK) && a.cd.kick <= 0 && !a.chg) { a.chg = 'kick'; a.chgT = 0; }
    if (a.chg === 'kick') { a.chgT += dt; if (!(inp.b & B.KICK)) { this.dropkick(a, Math.min(1, a.chgT / 0.8)); a.chg = null; } }
    if (this.has(a, 'clap') && (inp.pressed & B.CLAP) && a.cd.clap <= 0 && !a.chg) { a.chg = 'clap'; a.chgT = 0; }
    if (a.chg === 'clap') { a.chgT += dt; if (!(inp.b & B.CLAP)) { this.clap(a, Math.min(1, a.chgT / 1.0)); a.chg = null; } }
    if (this.has(a, 'dash') && (inp.pressed & B.DASH) && a.cd.dash <= 0) {
      a.cd.dash = 1.8; a.dashT = 0.24;
      let dx = inp.mx, dz = inp.mz; const l = Math.hypot(dx, dz);
      if (l < 0.2) { dx = Math.sin(a.yaw); dz = Math.cos(a.yaw); } else { dx /= l; dz /= l; a.yaw = Math.atan2(dx, dz); }
      a.ctrl.velocity.set(dx * 19, Math.max(a.ctrl.velocity.y, 2), dz * 19);
      const p = a.ctrl.position; this.fx('dash', p.x, p.y, p.z, a.yaw);
    }
    if (this.has(a, 'pound') && (inp.pressed & B.POUND) && !a.grounded && a.airT > 0.08 && a.cd.pound <= 0 && a.poundT <= 0) {
      a.cd.pound = 2.5; a.poundT = 2;
      a.ctrl.velocity.set(a.ctrl.velocity.x * 0.2, -24, a.ctrl.velocity.z * 0.2);
      const p = a.ctrl.position; this.fx('poundstart', p.x, p.y, p.z);
    }
  }

  dist(p, q) { return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z); }
  chestPos(o) { return o.state === 'stand' ? o.ctrl.position : o.parts[1].position; }

  tryGrab(a) {
    const range = 1.6 + 0.15 * this.up(a, 'grip');
    const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw), cp = a.ctrl.position;
    let best = null, bd = 1e9, kind = null;
    const test = (p, extra) => {
      const dx = p.x - cp.x, dy = p.y - (cp.y + 0.2), dz = p.z - cp.z, hd = Math.hypot(dx, dz);
      const d = Math.hypot(dx, dy, dz);
      if (d > range + extra || Math.abs(dy) > 1.8) return 1e9;
      const dot = hd > 0.01 ? (dx * fx + dz * fz) / hd : 1;
      if (hd > 0.7 && dot < 0.25) return 1e9;
      return d - dot * 0.4;
    };
    for (const o of this.actors) {
      if (o === a || o.state === 'dead' || o.state === 'fin' || o.prot > 0 || o.heldBy || o.holding?.a === a) continue;
      const s = test(this.chestPos(o), 0);
      if (s < bd) { bd = s; best = o; kind = 'p'; }
    }
    for (const ob of this.objs) {
      if (ob.heldBy || ob.dead || ob.type === 'coin' || OBJ[ob.type].explode >= 2) continue;
      const s = test(ob.body.position, 0.35);
      if (s < bd) { bd = s; best = ob; kind = 'o'; }
    }
    if (!best) return;
    if (kind === 'p') this.grabActor(a, best); else this.grabObj(a, best);
  }
  grabActor(a, o) {
    if (o.state === 'stand') this.ragdollify(o, 0, 1, 0, 99);
    if (o.holding) this.release(o, 0, true);
    o.heldBy = a; o.heldT = 0; o.escape = 0; o.stun = 99;
    setGroup(o.parts, G.HELD, G.STATIC);
    a.holding = { kind: 'p', a: o };
    o.lastHit = { by: a.id, t: this.t };
    const p = o.parts[1].position; this.fx('grab', p.x, p.y, p.z);
  }
  grabObj(a, ob) {
    ob.heldBy = a; ob.body.collisionFilterGroup = G.HELD; ob.body.collisionFilterMask = G.STATIC; ob.body.wakeUp();
    a.holding = { kind: 'o', o: ob };
    const p = ob.body.position; this.fx('grab', p.x, p.y, p.z);
  }
  updateHold(a, dt) {
    const h = a.holding;
    if (a.state !== 'stand') { this.release(a, 0, true); return; }
    const body = h.kind === 'p' ? h.a.parts[1] : h.o.body;
    const c = a.ctrl.position, cv = a.ctrl.velocity, fx = Math.sin(a.yaw), fz = Math.cos(a.yaw);
    const k = a.chg === 'throw' ? Math.min(1, a.chgT / 1.1) : 0;
    let tx, ty, tz;
    if (a.chg === 'throw' && h.kind === 'p' && this.has(a, 'swing')) {
      a.swingA += dt * (5 + k * 10);
      tx = c.x + Math.sin(a.swingA) * 1.8; ty = c.y + 0.45; tz = c.z + Math.cos(a.swingA) * 1.8;
    } else {
      const fwd = 1.0 - k * 1.25;
      tx = c.x + fx * fwd; ty = c.y + 0.75 + k * 0.6 + (h.kind === 'p' ? 0.25 : 0); tz = c.z + fz * fwd;
    }
    const p = body.position, bv = body.velocity, K = 16;
    const dx = tx - p.x, dy = ty - p.y, dz = tz - p.z;
    bv.x += (dx * K + cv.x - bv.x) * 0.6; bv.y += (dy * K + cv.y - bv.y) * 0.6; bv.z += (dz * K + cv.z - bv.z) * 0.6;
    body.wakeUp();
    if (h.kind === 'o') body.angularVelocity.scale(0.85, body.angularVelocity);
    if (Math.hypot(dx, dy, dz) > 3.5) { this.release(a, 0, true); return; }
    if (h.kind === 'p') {
      const o = h.a;
      o.heldT += dt;
      if (o.input.pressed & B.JUMP) { o.escape++; this.fx('struggle', p.x, p.y, p.z); }
      if (o.escape >= 7 + 2 * this.up(a, 'grip') || o.heldT > 4.5 + 0.6 * this.up(a, 'grip')) {
        this.release(a, 0, true, true); this.fx('escape', p.x, p.y, p.z);
      }
    }
  }
  release(a, charge, gentle, escaped = false) {
    const h = a.holding; if (!h) return;
    a.holding = null; a.swingA = 0;
    if (a.chg === 'throw') a.chg = null;
    const inp = a.input, cp = Math.cos(inp.pitch);
    let dx = Math.sin(inp.yaw) * cp, dy = Math.sin(inp.pitch) + 0.3, dz = Math.cos(inp.yaw) * cp;
    if (a.bot) { dx = Math.sin(a.yaw) * cp; dz = Math.cos(a.yaw) * cp; }
    const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
    const str = this.up(a, 'str');
    const swing = h.kind === 'p' && this.has(a, 'swing') && charge > 0.3 ? 1.5 : 1;
    const yeet = this.has(a, 'yeet') && charge > 0.95 ? 1.4 : 1;
    let pw = gentle ? 2.2 : (7 + 17 * charge) * (1 + 0.15 * str) * swing * yeet;
    if (a.bot) pw *= (BOT_LEVELS[this.host.botLevel] || BOT_LEVELS.normal).power;
    const cv = a.state === 'stand' ? a.ctrl.velocity : a.parts[1].velocity;
    if (h.kind === 'p') {
      const o = h.a; o.heldBy = null;
      setGroup(o.parts, G.PART, PART_MASK);
      for (const p of o.parts) { p.velocity.set(dx * pw + cv.x * 0.5, dy * pw + Math.max(0, cv.y) * 0.3, dz * pw + cv.z * 0.5); p.wakeUp(); }
      if (!gentle) {
        o.parts[1].angularVelocity.set((this.rng() - 0.5) * 14, (this.rng() - 0.5) * 8, (this.rng() - 0.5) * 14);
        o.stun = 1.0 + 1.6 * charge; o.thrownBy = a.id; o.thrownT = this.t; o.lastHit = { by: a.id, t: this.t };
        if (yeet > 1) o.fire = 2.5;
        const p = o.parts[1].position; this.fx('throw', p.x, p.y, p.z, charge, a.id, swing > 1 ? 1 : 0);
      } else o.stun = escaped ? 0.2 : 0.6;
      o.ragT = 0;
    } else {
      const ob = h.o; ob.heldBy = null;
      ob.body.collisionFilterGroup = G.OBJ; ob.body.collisionFilterMask = OBJ_MASK;
      const mf = clamp(Math.sqrt(12 / OBJ[ob.type].mass), 0.35, 1.4);
      ob.body.velocity.set(dx * pw * mf + cv.x * 0.5, dy * pw * mf, dz * pw * mf + cv.z * 0.5);
      ob.body.angularVelocity.set((this.rng() - 0.5) * 10, (this.rng() - 0.5) * 10, (this.rng() - 0.5) * 10);
      ob.body.wakeUp();
      ob.thrower = a.id; ob.thrownT = this.t;
      if (!gentle) { ob.armed = true; const p = ob.body.position; this.fx('throw', p.x, p.y, p.z, charge, a.id, 0); }
    }
  }

  push(a, c) {
    a.pushT = 0.25; a.cd.push = 0.35;
    const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw), cp = a.ctrl.position;
    const range = 2.0 + 0.6 * c, pw = (7 + 13 * c) * (1 + 0.15 * this.up(a, 'str')) * (a.bot ? (BOT_LEVELS[this.host.botLevel] || BOT_LEVELS.normal).power : 1);
    this.fx('push', cp.x + fx * 0.8, cp.y + 0.4, cp.z + fz * 0.8, a.yaw, c);
    const bombHeld = a.holding?.kind === 'o' && a.holding.o.type === 'bomb';
    for (const o of this.actors) {
      if (o === a || o.state === 'dead' || o.state === 'fin' || o.heldBy) continue;
      const p = this.chestPos(o), dx = p.x - cp.x, dz = p.z - cp.z, hd = Math.hypot(dx, dz);
      if (hd > range || Math.abs(p.y - cp.y) > 1.8) continue;
      const dot = hd > 0.01 ? (dx * fx + dz * fz) / hd : 1;
      if (dot < 0.35 && hd > 0.7) continue;
      const nx = hd > 0.01 ? dx / hd : fx, nz = hd > 0.01 ? dz / hd : fz;
      this.knock(o, nx * pw, 3 + 3 * c, nz * pw, a.id, 0.8 + 1.2 * c);
      if (bombHeld && o.state !== 'dead') { this.passBomb(a, o); }
    }
    for (const ob of this.objs) {
      if (ob.heldBy || ob.dead) continue;
      const p = ob.body.position, dx = p.x - cp.x, dz = p.z - cp.z, hd = Math.hypot(dx, dz);
      if (hd > range + 0.4 || Math.abs(p.y - cp.y) > 1.8) continue;
      const dot = hd > 0.01 ? (dx * fx + dz * fz) / hd : 1;
      if (dot < 0.3 && hd > 0.8) continue;
      const mf = clamp(Math.sqrt(12 / OBJ[ob.type].mass), 0.3, 1.5);
      ob.body.velocity.x += fx * pw * mf; ob.body.velocity.y += (3 + 3 * c) * mf; ob.body.velocity.z += fz * pw * mf;
      ob.body.wakeUp(); ob.thrower = a.id; ob.thrownT = this.t; ob.armed = true;
    }
  }
  dropkick(a, c) {
    a.cd.kick = 3.5; a.kickT = 0.65; a.kickC = c;
    const fx = Math.sin(a.input.yaw), fz = Math.cos(a.input.yaw);
    a.yaw = a.input.yaw;
    a.ctrl.velocity.set(fx * (11 + 8 * c), 4.5 + 2.5 * c, fz * (11 + 8 * c));
    const p = a.ctrl.position; this.fx('kick', p.x, p.y, p.z, c);
  }
  clap(a, c) {
    a.cd.clap = 4.5; a.clapT = 0.3;
    const p = a.ctrl.position, r = 3 + 3.2 * c, pw = (10 + 11 * c) * (1 + 0.15 * this.up(a, 'str'));
    this.shockwave(a, p.x, p.y, p.z, r, pw);
    this.fx('clap', p.x, p.y + 0.4, p.z, r);
  }
  shockwave(a, x, y, z, r, pw) {
    for (const o of this.actors) {
      if (o === a || o.state === 'dead' || o.state === 'fin' || o.heldBy) continue;
      const p = this.chestPos(o), dx = p.x - x, dz = p.z - z, d = Math.hypot(dx, p.y - y, dz);
      if (d > r) continue;
      const f = 1 - (d / r) * 0.5, hd = Math.max(0.01, Math.hypot(dx, dz));
      this.knock(o, dx / hd * pw * f, 6 + 4 * f, dz / hd * pw * f, a.id, 1.6, true);
    }
    for (const ob of this.objs) {
      if (ob.heldBy || ob.dead) continue;
      const p = ob.body.position, dx = p.x - x, dz = p.z - z, d = Math.hypot(dx, p.y - y, dz);
      if (d > r) continue;
      const hd = Math.max(0.01, Math.hypot(dx, dz)), mf = clamp(Math.sqrt(12 / OBJ[ob.type].mass), 0.3, 1.5);
      ob.body.velocity.set(ob.body.velocity.x + dx / hd * pw * mf, ob.body.velocity.y + 7 * mf, ob.body.velocity.z + dz / hd * pw * mf);
      ob.body.wakeUp(); ob.thrower = a ? a.id : null; ob.thrownT = this.t; ob.armed = true;
    }
  }

  // knock a player: either a stagger or a full ragdoll
  knock(o, vx, vy, vz, by, stun, force = false) {
    if (o.state === 'dead' || o.state === 'fin' || o.heldBy) return;
    if (o.prot > 0 && by != null) return;
    if (by != null && by !== o.id) o.lastHit = { by, t: this.t };
    const mag = Math.hypot(vx, vy, vz);
    if (o.state === 'stand') {
      const thr = 9 + 2.4 * this.up(o, 'bal');
      if (!force && mag < thr) {
        o.ctrl.velocity.x += vx * 0.75; o.ctrl.velocity.y = Math.max(o.ctrl.velocity.y, vy * 0.5 + 1.5); o.ctrl.velocity.z += vz * 0.75;
        o.knockT = 0.35; const p = o.ctrl.position; this.fx('bump', p.x, p.y + 0.4, p.z, mag);
        return;
      }
      this.ragdollify(o, vx, vy, vz, stun * (1 - 0.08 * this.up(o, 'bal')));
      if (this.modeId === 'gold' && by != null) this.spillCoins(o);
    } else {
      for (const p of o.parts) { p.velocity.x += vx * 0.8; p.velocity.y += vy * 0.8; p.velocity.z += vz * 0.8; p.wakeUp(); }
      o.stun = Math.max(o.stun, stun * 0.6);
    }
    const p = o.parts[1].position;
    if (mag > 6) this.fx('hit', p.x, p.y, p.z, mag / 10);
  }
  ragdollify(o, vx, vy, vz, stun) {
    if (o.state !== 'stand') return;
    if (o.holding) this.release(o, 0, true);
    o.chg = null; o.kickT = 0; o.dashT = 0; o.poundT = 0;
    const cv = o.ctrl.velocity;
    for (let i = 0; i < NP; i++) {
      const p = o.parts[i];
      p.position.set(o.P[i * 3], o.P[i * 3 + 1], o.P[i * 3 + 2]);
      p.quaternion.set(o.Q[i * 4], o.Q[i * 4 + 1], o.Q[i * 4 + 2], o.Q[i * 4 + 3]);
      p.velocity.set(cv.x + vx, cv.y + vy, cv.z + vz);
      p.angularVelocity.set(0, 0, 0);
      p.wakeUp();
    }
    o.parts[1].angularVelocity.set((this.rng() - 0.5) * 6, (this.rng() - 0.5) * 4, (this.rng() - 0.5) * 6);
    setGroup(o.parts, G.PART, PART_MASK);
    this.setCtrl(o, false); this.setRag(o, true);
    o.state = 'rag'; o.stun = stun; o.ragT = 0; o.escape = 0; o.blend = 0;
  }
  updateRag(o, dt) {
    o.ragT += dt;
    if (o.heldBy) return;
    if (o.input.pressed & B.JUMP) o.stun -= 0.22;
    o.stun -= dt * (1 + 0.1 * this.up(o, 'bal'));
    const w = this.map.wind;
    if (w && (w.x || w.z)) for (const p of o.parts) { p.velocity.x += w.x * 3 * dt; p.velocity.z += w.z * 3 * dt; }
    if (o.stun > 0) return;
    const h = o.parts[0];
    if (h.velocity.length() < 1.8 || o.ragT > 7) {
      rf.set(h.position.x, h.position.y + 0.4, h.position.z); rt.set(h.position.x, h.position.y - 1.6, h.position.z);
      ray.reset();
      this.world.raycastClosest(rf, rt, { collisionFilterMask: G.STATIC | G.OBJ, skipBackfaces: true }, ray);
      if (ray.hasHit) this.getUp(o, ray.hitPointWorld.y);
    }
  }
  getUp(o, gy) {
    o.bP.set(o.P); o.bQ.set(o.Q); o.blend = 1;
    const h = o.parts[0].position, hd = o.parts[2].position;
    const dx = hd.x - h.x, dz = hd.z - h.z;
    if (Math.hypot(dx, dz) > 0.15) o.yaw = Math.atan2(dx, dz);
    this.setRag(o, false); this.setCtrl(o, true);
    o.ctrl.position.set(h.x, gy + CTRL_FOOT + 0.05, h.z);
    o.ctrl.velocity.set(0, 0, 0);
    o.state = 'stand'; o.prot = 0.6; o.knockT = 0; o.fire = 0; o.grounded = true;
  }

  // ---------------------------------------------------------------- collisions
  processHits() {
    const q = this.hitQ; this.hitQ = [];
    for (const h of q) {
      const a = h.a; if (a.state !== 'stand') continue;
      const b = h.body, ud = b.ud || {};
      if (ud.kind === 'obj') {
        const ob = ud.obj; if (ob.heldBy || ob.dead) continue;
        if (ob.thrower === a.id && this.t - ob.thrownT < 0.5) continue; // your own throw can't floor you
        const d = OBJ[ob.type];
        if (d.explode) { if (d.explode >= 2 || (ob.armed && h.imp > 3)) this.boomQ.push(ob); continue; }
        if (ob.type === 'bomb') { this.catchBomb(a, ob); continue; }
        if (h.imp > d.knockV) {
          const v = b.velocity, m = clamp(d.mass / 25, 0.5, 1.4);
          const by = ob.thrower != null && this.t - ob.thrownT < 5 ? ob.thrower : null;
          this.knock(a, v.x * d.k * m, Math.max(3, v.y * 0.4 + 3), v.z * d.k * m, by, 1.5, d.k * m * h.imp > 7);
          const p = b.position;
          if (ob.type === 'fish') this.fx('slap', p.x, p.y, p.z);
          else if (ob.type === 'duck') this.fx('squeak', p.x, p.y, p.z);
          else if (ob.type === 'beach') this.fx('boing', p.x, p.y, p.z);
        }
      } else if (ud.kind === 'part') {
        const o = ud.actor; if (o === a || o.heldBy) continue;
        if (o.thrownBy === a.id && this.t - o.thrownT < 0.5) continue;
        if (h.imp > 6.5) {
          const v = b.velocity;
          const by = o.thrownBy != null && this.t - o.thrownT < 4 ? o.thrownBy : (o.lastHit && this.t - o.lastHit.t < 4 ? o.lastHit.by : null);
          this.knock(a, v.x * 0.65, 4, v.z * 0.65, by === a.id ? null : by, 1.6, true);
          this.fx('bonk', b.position.x, b.position.y, b.position.z);
        }
      } else if (ud.hazard) {
        const p = a.ctrl.position, dx = p.x - b.position.x, dz = p.z - b.position.z, hd = Math.max(0.01, Math.hypot(dx, dz));
        this.knock(a, dx / hd * ud.hazard + b.velocity.x * 0.5, 7, dz / hd * ud.hazard + b.velocity.z * 0.5, null, 2, true);
      }
    }
    const bq = this.boomQ; this.boomQ = [];
    for (const ob of bq) this.explodeObj(ob);
  }
  postStep() {
    for (const a of this.actors) { a.grounded = false; a.groundBody = null; a.gVel.set(0, 0, 0); }
    for (const c of this.world.contacts) {
      const bi = c.bi, bj = c.bj;
      let a = null, other = null, ny = 0, r = null;
      if (bi.ud && bi.ud.kind === 'ctrl') { a = bi.ud.actor; other = bj; ny = -c.ni.y; r = c.rj; }
      else if (bj.ud && bj.ud.kind === 'ctrl') { a = bj.ud.actor; other = bi; ny = c.ni.y; r = c.ri; }
      if (a) {
        if (ny > 0.45) {
          a.grounded = true; a.groundBody = other;
          if (other.type !== CANNON.Body.STATIC) {
            const w = other.angularVelocity;
            a.gVel.set(other.velocity.x + w.y * r.z - w.z * r.y, other.velocity.y + w.z * r.x - w.x * r.z, other.velocity.z + w.x * r.y - w.y * r.x);
          }
          const belt = other.ud && other.ud.belt;
          if (belt) { a.gVel.x += belt[0]; a.gVel.z += belt[2]; }
        }
        continue;
      }
      const beltI = bi.ud && bi.ud.belt, beltJ = bj.ud && bj.ud.belt;
      if (beltI && bj.type === CANNON.Body.DYNAMIC) { bj.velocity.x += (beltI[0] - bj.velocity.x) * 0.08; bj.velocity.z += (beltI[2] - bj.velocity.z) * 0.08; }
      if (beltJ && bi.type === CANNON.Body.DYNAMIC) { bi.velocity.x += (beltJ[0] - bi.velocity.x) * 0.08; bi.velocity.z += (beltJ[2] - bi.velocity.z) * 0.08; }
    }
  }

  // ---------------------------------------------------------------- objects
  spawnObj(type, x, y, z, vx = 0, vy = 0, vz = 0, opts = {}) {
    const body = makeObjBody(this.world, type);
    body.position.set(x, y, z); body.velocity.set(vx, vy, vz);
    const d = OBJ[type];
    const ob = { id: this.nextObjId++, type, body, heldBy: null, thrower: null, thrownT: -9, armed: d.explode >= 2, home: opts.home || null, life: opts.life || (d.explode >= 2 ? 12 : 0), age: 0, dead: false, fuse: 0 };
    if (this.nextObjId > 65000) this.nextObjId = 1;
    body.ud = { kind: 'obj', obj: ob };
    if (d.explode) body.addEventListener('collide', (e) => {
      if (ob.heldBy || ob.dead) return;
      const other = e.body.ud;
      if (d.explode >= 2) { if (!(other && other.kind === 'obj' && OBJ[other.obj.type].explode >= 2)) this.boomQ.push(ob); }
      else if (ob.armed && Math.abs(e.contact.getImpactVelocityAlongNormal()) > 4) this.boomQ.push(ob);
    });
    this.world.addBody(body); this.objs.push(ob);
    return ob;
  }
  removeObj(ob) {
    if (ob.dead) return;
    ob.dead = true;
    if (ob.heldBy) { if (ob.heldBy.holding?.o === ob) ob.heldBy.holding = null; ob.heldBy = null; }
    this.world.removeBody(ob.body);
    const i = this.objs.indexOf(ob); if (i >= 0) this.objs.splice(i, 1);
    if (ob.home) this.respawnQ.push({ type: ob.type, home: ob.home, t: this.t + (ob.type === 'tnt' ? 8 : 5) });
  }
  explodeObj(ob) {
    if (ob.dead) return;
    const p = ob.body.position, x = p.x, y = p.y, z = p.z;
    const by = ob.thrower != null && this.t - ob.thrownT < 6 ? ob.thrower : null;
    this.removeObj(ob);
    const [r, pw] = ob.type === 'tnt' ? [4.6, 17] : ob.type === 'meteor' ? [4.5, 15] : [3.4, 12];
    this.explode(x, y, z, r, pw, by, ob.type);
  }
  explode(x, y, z, r, pw, by, kind = 'tnt') {
    this.fx('boom', x, y, z, r, kind === 'lavabomb' ? 1 : kind === 'meteor' ? 2 : 0);
    for (const o of this.actors) {
      if (o.state === 'dead' || o.state === 'fin') continue;
      const p = this.chestPos(o), dx = p.x - x, dy = p.y - y + 0.8, dz = p.z - z, d = Math.hypot(p.x - x, p.y - y, p.z - z);
      if (d > r) continue;
      const f = 1 - (d / r) * 0.6, l = Math.max(0.01, Math.hypot(dx, dy, dz));
      if (o.heldBy) { const h = o.heldBy; this.release(h, 0, true); }
      this.knock(o, dx / l * pw * f, dy / l * pw * f + 4, dz / l * pw * f, by, 2.2, true);
    }
    for (const ob of this.objs) {
      if (ob.dead || ob.heldBy) continue;
      const p = ob.body.position, d = Math.hypot(p.x - x, p.y - y, p.z - z);
      if (d > r) continue;
      if (ob.type === 'tnt') { if (!ob.fuse) ob.fuse = 0.15; ob.thrower = by; ob.thrownT = this.t; continue; }
      const mf = clamp(Math.sqrt(12 / OBJ[ob.type].mass), 0.3, 1.6), l = Math.max(0.01, d);
      ob.body.velocity.set(ob.body.velocity.x + (p.x - x) / l * pw * mf, ob.body.velocity.y + pw * 0.6 * mf, ob.body.velocity.z + (p.z - z) / l * pw * mf);
      ob.body.wakeUp();
    }
  }
  updateObjs(dt) {
    const ky = this.map.killY(this.playT), c = this.map.center, bound = this.map.bound;
    for (let i = this.objs.length - 1; i >= 0; i--) {
      const ob = this.objs[i];
      if (!ob) continue;
      ob.age += dt;
      if (ob.fuse > 0) { ob.fuse -= dt; if (ob.fuse <= 0) { this.explodeObj(ob); continue; } }
      if (ob.life && ob.age > ob.life) { this.removeObj(ob); continue; }
      const p = ob.body.position;
      if (p.y < ky - 2 || Math.hypot(p.x - c[0], p.z - c[1]) > bound) {
        if (ob.type === 'lavabomb' || ob.type === 'meteor') { this.removeObj(ob); continue; }
        if (p.y < ky + 1 && this.map.cause !== 'fall' && this.map.cause !== 'space') this.fx(this.map.cause === 'lava' ? 'sizzle' : 'splash', p.x, ky, p.z, 0.6);
        if (ob.type === 'bomb') { this.bombLost(ob); continue; }
        this.removeObj(ob); continue;
      }
      if (ob.type === 'banana' && !ob.heldBy) {
        for (const a of this.actors) {
          if (a.state !== 'stand') continue;
          const cp = a.ctrl.position, hs = Math.hypot(a.ctrl.velocity.x, a.ctrl.velocity.z);
          if (hs > 2.5 && Math.abs(cp.y - CTRL_FOOT - p.y) < 0.6 && Math.hypot(cp.x - p.x, cp.z - p.z) < 0.75) {
            const fx = a.ctrl.velocity.x / hs, fz = a.ctrl.velocity.z / hs;
            this.knock(a, fx * 6, 9, fz * 6, ob.thrower, 1.8, true);
            a.parts[1].angularVelocity.set(fz * 12, 0, -fx * 12);
            ob.body.velocity.set(-fx * 4, 3, -fz * 4);
            this.fx('slip', p.x, p.y, p.z);
          }
        }
      }
    }
    for (let i = this.respawnQ.length - 1; i >= 0; i--) {
      const r = this.respawnQ[i];
      if (this.t >= r.t) {
        this.respawnQ.splice(i, 1);
        if (this.objs.length < 60) {
          const h = this.map.xform ? this.map.xform([r.home[0], r.home[1] + 0.5, r.home[2]]) : [r.home[0], r.home[1] + 0.5, r.home[2]];
          this.spawnObj(r.type, h[0], h[1], h[2], 0, 0, 0, { home: r.home }); this.fx('pop', h[0], h[1], h[2]);
        }
      }
    }
  }

  // ---------------------------------------------------------------- deaths & modes
  checkDeaths() {
    const ky = this.map.killY(this.playT), c = this.map.center, bound = this.map.bound;
    for (const a of this.actors) {
      if (a.state !== 'stand' && a.state !== 'rag') continue;
      const p = a.state === 'stand' ? a.ctrl.position : a.parts[0].position;
      if (p.y < ky || Math.hypot(p.x - c[0], p.z - c[1]) > bound || p.y > 250) this.kill(a, this.map.cause);
    }
  }
  kill(a, cause) {
    if (a.holding) this.release(a, 0, true);
    if (a.heldBy) { const h = a.heldBy; h.holding = null; a.heldBy = null; }
    const p = a.state === 'stand' ? a.ctrl.position : a.parts[0].position;
    this.fx('die', p.x, Math.max(p.y, this.map.killY(this.playT)), p.z, cause, a.id);
    this.setCtrl(a, false); this.setRag(a, false);
    a.state = 'dead';
    const kb = a.lastHit && this.t - a.lastHit.t < 8 && a.lastHit.by !== a.id ? a.lastHit.by : null;
    if (this.phase === 'play' || this.lobby) this.host.onKO(kb, a.id, cause, this.lobby);
    a.lastHit = null;
    if (this.lobby) { a.respawnT = 2; return; }
    if (this.phase !== 'play') { a.respawnT = 2.5; return; }
    switch (this.modeId) {
      case 'ffa': a.out = true; this.elim.push(a.id); break;
      case 'potato': a.respawnT = 2.5; if (cause === 'bomb') { a.out = true; this.elim.push(a.id); } break;
      case 'gold': a.score = Math.floor(a.score / 2); a.respawnT = 2.5; break;
      default: a.respawnT = 2.5;
    }
  }
  modeUpdate(dt) {
    const pt = this.playT, m = this.modeId;
    const alive = this.alive;
    if (m === 'ffa') {
      if (this.actors.length > 1 && alive.length <= 1) return this.end(true);
    } else if (m === 'koth') {
      this.hillT += dt;
      if (this.hillT > 25) { this.hillT = 0; this.hillIdx = (this.hillIdx + 1) % this.map.hills.length; this.announce('👑 THE HILL MOVED!', ''); }
      const h = this.hillPos();
      const inside = [];
      for (const a of this.actors) {
        a.inHill = false;
        if (a.state !== 'stand') continue;
        const p = a.ctrl.position;
        if (Math.hypot(p.x - h[0], p.z - h[2]) < h[3] && Math.abs(p.y - CTRL_FOOT - h[1]) < 2.5) { inside.push(a); a.inHill = true; }
      }
      // alone = full rate; contested = trickle, so crowded hills still progress
      const rate = inside.length === 1 ? 1 : 0.3;
      for (const a of inside) { a.score += dt * rate; if (a.score >= 30) return this.end(); }
    } else if (m === 'race') {
      const cps = this.map.cps;
      for (const a of this.actors) {
        if (a.state !== 'stand' && a.state !== 'rag') continue;
        const p = a.state === 'stand' ? a.ctrl.position : a.parts[0].position;
        const c = this.map.xform ? [...this.map.xform(cps[a.cp]), cps[a.cp][3]] : cps[a.cp];
        if (Math.hypot(p.x - c[0], p.z - c[2]) < c[3] && Math.abs(p.y - c[1]) < 3) {
          a.cp++; a.score = a.lap * cps.length + a.cp;
          if (a.cp >= cps.length) {
            a.cp = 0; a.lap++;
            if (a.lap >= 2) {
              this.finish.push(a.id);
              if (a.holding) this.release(a, 0, true);
              this.fx('finish', p.x, p.y, p.z, a.id, this.finish.length);
              this.setCtrl(a, false); this.setRag(a, false); a.state = 'fin';
              if (this.finish.length === 1) { this.raceEnd = pt + 20; this.announce(`🏁 ${a.info.name} FINISHED!`, '20 seconds left!'); }
              continue;
            } else this.fx('lap', p.x, p.y, p.z, a.id);
          } else this.fx('cp', c[0], c[1], c[2], a.id);
        }
      }
      if (this.actors.every(a => a.state === 'fin' || a.out) || pt > this.raceEnd) return this.end();
    } else if (m === 'potato') {
      if (!this.bomb) {
        this.bombT -= dt;
        if (this.bombT <= 0) {
          const cand = alive.filter(a => a.state === 'stand' || a.state === 'rag');
          if (cand.length) {
            const a = cand[Math.floor(this.rng() * cand.length)];
            const p = this.chestPos(a);
            this.bomb = this.spawnObj('bomb', p.x, p.y + 1, p.z);
            this.bombLeft = 12 + this.rng() * 8 - Math.min(6, pt * 0.03);
            this.bombOwner = a.id;
            if (a.state === 'stand') { if (a.holding) this.release(a, 0, true); this.grabObj(a, this.bomb); }
            this.announce(`💣 ${a.info.name} HAS THE BOMB!`, 'Shove someone or throw it!');
          }
        }
      } else {
        const b = this.bomb;
        this.bombLeft -= dt;
        if (b.heldBy) this.bombOwner = b.heldBy.id;
        else if (this.t - b.thrownT > 0.35) {
          for (const a of this.actors) if (a.state === 'stand' && !a.holding && this.dist(a.ctrl.position, b.body.position) < 1.25) { this.catchBomb(a, b); break; }
        }
        if (this.bombLeft <= 0) {
          const p = b.body.position, x = p.x, y = p.y, z = p.z;
          this.removeObj(b); this.bomb = null; this.bombT = 2.5;
          this.explode(x, y, z, 4.5, 15, null, 'tnt');
          const victim = this.actorById(this.bombOwner);
          if (victim && !victim.out) {
            if (victim.state === 'stand' || victim.state === 'rag') this.kill(victim, 'bomb');
            else { victim.out = true; this.elim.push(victim.id); }
          }
        }
      }
      if (this.actors.length > 1 && this.actors.filter(a => !a.out).length <= 1) return this.end(true);
    } else if (m === 'gold') {
      this.coinT -= dt;
      const coins = this.objs.filter(o => o.type === 'coin').length;
      if (this.coinT <= 0 && coins < 22) {
        this.coinT = 0.55;
        const pts = [...this.map.spawns, ...this.map.hills];
        const s = pts[Math.floor(this.rng() * pts.length)];
        const w = this.map.xform ? this.map.xform([s[0] + (this.rng() - 0.5) * 5, s[1] + 6, s[2] + (this.rng() - 0.5) * 5]) : [s[0] + (this.rng() - 0.5) * 5, s[1] + 6, s[2] + (this.rng() - 0.5) * 5];
        this.spawnObj('coin', w[0], w[1], w[2], 0, 0, 0, { life: 30 });
      }
      for (const ob of this.objs) {
        if (ob.type !== 'coin' || ob.dead || ob.age < 0.4) continue;
        for (const a of this.actors) {
          if (a.state !== 'stand') continue;
          if (this.dist(a.ctrl.position, ob.body.position) < 1.15) { a.score++; this.removeObj(ob); this.fx('coin', ob.body.position.x, ob.body.position.y, ob.body.position.z, a.id); break; }
        }
      }
    }
    if (pt > this.timeLimit) this.end();
  }
  hillPos() {
    const h = this.map.hills[this.hillIdx % this.map.hills.length];
    return this.map.xform ? [...this.map.xform(h), h[3]] : h;
  }
  catchBomb(a, b) {
    if (a.state !== 'stand' || b.heldBy || this.t - b.thrownT < 0.3 && b.thrower === a.id) return;
    if (a.holding) this.release(a, 0, true);
    this.grabObj(a, b); this.bombOwner = a.id;
    this.fx('bombpass', a.ctrl.position.x, a.ctrl.position.y, a.ctrl.position.z, a.id);
  }
  passBomb(a, o) {
    const b = this.bomb; if (!b || a.holding?.o !== b) return;
    a.holding = null; b.heldBy = null;
    b.body.collisionFilterGroup = G.OBJ; b.body.collisionFilterMask = OBJ_MASK;
    b.thrownT = this.t; b.thrower = a.id;
    const p = this.chestPos(o);
    b.body.position.set(p.x, p.y + 0.8, p.z); b.body.velocity.set(0, 2, 0);
    if (o.state === 'stand') this.catchBomb(o, b);
    this.bombOwner = o.id;
  }
  bombLost(b) {
    const keep = this.bombLeft;
    this.removeObj(b); this.bomb = null;
    const cand = this.alive.filter(a => a.state === 'stand');
    if (cand.length) {
      const a = cand[Math.floor(this.rng() * cand.length)], p = a.ctrl.position;
      this.bomb = this.spawnObj('bomb', p.x, p.y + 1, p.z); this.bombLeft = Math.max(4, keep);
      if (a.holding) this.release(a, 0, true);
      this.grabObj(a, this.bomb); this.bombOwner = a.id;
      this.announce(`💣 ${a.info.name} gets the bomb!`, '');
    } else this.bombT = 1;
  }
  spillCoins(o) {
    const n = Math.min(8, Math.floor(o.score / 2));
    if (n <= 0) return;
    o.score -= n;
    const p = o.parts[1].position;
    for (let i = 0; i < n; i++) {
      const a = this.rng() * Math.PI * 2;
      this.spawnObj('coin', p.x, p.y + 0.5, p.z, Math.sin(a) * 4, 6 + this.rng() * 3, Math.cos(a) * 4, { life: 25 });
    }
    this.fx('spill', p.x, p.y, p.z, n);
  }
  ranking() {
    const m = this.modeId, ids = this.actors.map(a => a.id);
    const by = (f) => ids.slice().sort((x, y) => f(this.actorById(y)) - f(this.actorById(x)));
    if (m === 'ffa' || m === 'potato') {
      const alive = this.actors.filter(a => !a.out).map(a => a.id);
      return [...alive, ...this.elim.slice().reverse().filter(id => ids.includes(id))];
    }
    if (m === 'race') {
      const rest = by(a => a.score).filter(id => !this.finish.includes(id));
      return [...this.finish.filter(id => ids.includes(id)), ...rest];
    }
    return by(a => a.score);
  }
  end(slow = false) {
    if (this.phase === 'end') return;
    this.phase = 'end'; this.endT = 0;
    if (slow) this.slowmo = 1.6;
    const rank = this.ranking();
    this.winner = rank[0];
    this.host.onRoundEnd(rank);
  }

  // ---------------------------------------------------------------- environment events
  turbulence(s) {
    for (const a of this.actors) {
      if (a.state !== 'stand') continue;
      const v = a.ctrl.velocity;
      v.y += 5 + this.rng() * 4 * s; v.x += (this.rng() - 0.5) * 5; v.z += (this.rng() - 0.5) * 5;
      a.knockT = 0.5;
      if (this.rng() < 0.3 - 0.04 * this.up(a, 'bal')) this.knock(a, (this.rng() - 0.5) * 6, 6, (this.rng() - 0.5) * 6, null, 1.2, true);
    }
    this.fx('shake', 0.8);
  }

  // ---------------------------------------------------------------- pose / animation
  animTarget(a, dt) {
    const T = a.tgt, t = this.t, v = a.ctrl.velocity;
    const hs = Math.hypot(v.x - a.gVel.x, v.z - a.gVel.z), w = clamp(hs / 6.5, 0, 1);
    if (a.grounded) a.phase += dt * hs * 1.75;
    const s = Math.sin(a.phase), c = Math.cos(a.phase);
    T.lean = 0.12 * w; T.roll = 0; T.crouch = 0; T.head = 0; T.twist = 0;
    T.bob = Math.abs(s) * 0.07 * w + (w < 0.1 ? Math.sin(t * 2.2) * 0.012 : 0);
    T.lLx = s * 0.85 * w; T.lRx = -s * 0.85 * w; T.lLz = 0.02; T.lRz = 0.02;
    T.lLk = Math.max(0, c) * 1.1 * w + 0.05; T.lRk = Math.max(0, -c) * 1.1 * w + 0.05;
    T.aLx = -s * 0.75 * w; T.aRx = s * 0.75 * w; T.aLz = T.aRz = 0.12 + Math.sin(t * 2.2) * 0.03; T.aLe = T.aRe = 0.3 + 0.5 * w;
    if (!a.grounded && a.airT > 0.08) {
      T.lLx = -0.7; T.lRx = 0.3; T.lLk = 1.1; T.lRk = 0.5;
      T.aLx = -2.3 + Math.sin(t * 17) * 0.5; T.aRx = -2.3 + Math.cos(t * 15) * 0.5; T.aLz = T.aRz = 0.7; T.aLe = T.aRe = 0.3;
    }
    if (a.holding) { T.aLx = T.aRx = a.holding.kind === 'p' ? -2.5 : -1.9; T.aLz = T.aRz = 0.2; T.aLe = T.aRe = 0.2; }
    const k = a.chg ? Math.min(1, a.chgT / (a.chg === 'throw' ? 1.1 : a.chg === 'push' ? 0.9 : a.chg === 'kick' ? 0.8 : 1)) : 0;
    if (a.chg === 'throw') {
      const sw = this.has(a, 'swing') && a.holding?.kind === 'p';
      T.aLx = T.aRx = sw ? -1.6 : -2.2 - 1.2 * k; T.lean = sw ? -0.2 : -0.35 * k; T.twist = Math.sin(t * 40) * 0.06 * k;
      if (sw) T.twist = 0;
    } else if (a.chg === 'push') { T.aLx = T.aRx = 0.6 * k; T.aLe = T.aRe = 1.7; T.lean = -0.12 * k; T.crouch = 0.12 * k; T.twist = Math.sin(t * 40) * 0.04 * k; }
    else if (a.chg === 'kick') { T.crouch = 0.28 * k; T.lean = 0.25; T.lLk = T.lRk = 0.9 * k; T.lLx = T.lRx = -0.4 * k; T.aLx = T.aRx = 0.5; }
    else if (a.chg === 'clap') { T.aLz = T.aRz = 1.5; T.aLx = T.aRx = -0.7; T.aLe = T.aRe = 0.4; T.crouch = 0.15 * k; T.twist = Math.sin(t * 45) * 0.05 * k; }
    if (a.pushT > 0) { T.aLx = T.aRx = -1.55; T.aLe = T.aRe = 0; T.lean = 0.35; T.aLz = T.aRz = 0.04; }
    if (a.clapT > 0) { T.aLz = T.aRz = 0.0; T.aLx = T.aRx = -1.5; T.aLe = T.aRe = 0; }
    if (a.kickT > 0) { T.lean = -1.15; T.lLx = -1.5; T.lRx = -1.3; T.lLk = 0; T.lRk = 0.2; T.aLx = T.aRx = 0.9; T.aLz = T.aRz = 0.9; }
    if (a.poundT > 0) { T.lean = 0.5; T.lLx = T.lRx = -1.5; T.lLk = T.lRk = 2.0; T.aLx = T.aRx = -1.0; T.aLe = T.aRe = 1.6; T.crouch = 0.3; }
    if (a.dashT > 0) { T.lean = 0.8; T.aLx = T.aRx = 1.4; T.aLz = T.aRz = 0.25; T.aLe = T.aRe = 0.1; }
    if (this.phase === 'end' && this.winner === a.id) { T.aLx = -3.0 + Math.sin(t * 10) * 0.3; T.aRx = -3.0 + Math.cos(t * 10) * 0.3; T.aLz = T.aRz = 0.4; T.head = -0.3; }
  }
  updatePose(a, dt) {
    if (a.state === 'stand') {
      this.animTarget(a, dt);
      const f = dt ? 1 - Math.exp(-22 * dt) : 1;
      for (const k of ANIM_KEYS) a.anim[k] += (a.tgt[k] - a.anim[k]) * f;
      const c = a.ctrl.position;
      computePose(a.P, a.Q, c.x, c.y - CTRL_FOOT, c.z, a.yaw, a.anim);
      if (a.blend > 0) {
        const t = 1 - a.blend;
        for (let i = 0; i < NP; i++) {
          for (let k = 0; k < 3; k++) a.P[i * 3 + k] = a.bP[i * 3 + k] + (a.P[i * 3 + k] - a.bP[i * 3 + k]) * t;
          _q0.fromArray(a.bQ, i * 4); _q1.fromArray(a.Q, i * 4); _q0.slerp(_q1, t); _q0.toArray(a.Q, i * 4);
        }
        a.blend -= dt / 0.35;
      }
    } else if (a.state === 'rag') {
      for (let i = 0; i < NP; i++) {
        const p = a.parts[i];
        a.P[i * 3] = p.position.x; a.P[i * 3 + 1] = p.position.y; a.P[i * 3 + 2] = p.position.z;
        a.Q[i * 4] = p.quaternion.x; a.Q[i * 4 + 1] = p.quaternion.y; a.Q[i * 4 + 2] = p.quaternion.z; a.Q[i * 4 + 3] = p.quaternion.w;
      }
    }
  }

  // ---------------------------------------------------------------- network
  flags(a) {
    let f = 0;
    if (a.state === 'rag') f |= F.RAG;
    if (a.state === 'dead' || a.state === 'fin') f |= F.DEAD;
    if (a.state === 'fin') f |= F.FIN;
    if (a.holding) f |= F.HOLD;
    if (a.chg) f |= F.CHG | (CHG_KIND[a.chg] << 13);
    if (a.heldBy) f |= F.HELD;
    if (a.grounded) f |= F.GROUND;
    if (a.dashT > 0) f |= F.DASH;
    if (a.kickT > 0) f |= F.KICK;
    if (a.poundT > 0) f |= F.POUND;
    if (a.state === 'rag' && a.stun > 0.25 && !a.heldBy) f |= F.STUN;
    if (a.prot > 0 && a.state === 'stand') f |= F.PROT;
    if (this.bomb && this.bombOwner === a.id) f |= F.BOMB;
    return f;
  }
  writeSnap() {
    const ms = this.map.state();
    const objs = this.objs;
    const size = 4 + 1 + this.actors.length * (5 + NP * 14) + 2 + objs.length * 17 + 1 + ms.length * 4;
    const buf = new ArrayBuffer(size), dv = new DataView(buf);
    let o = 0;
    dv.setUint32(o, this.tick); o += 4;
    dv.setUint8(o, this.actors.length); o += 1;
    const i16 = (v) => { dv.setInt16(o, clamp(Math.round(v), -32767, 32767)); o += 2; };
    for (const a of this.actors) {
      dv.setUint8(o, a.id); o += 1;
      dv.setUint16(o, this.flags(a)); o += 2;
      const ct = a.chg ? Math.min(1, a.chgT / (a.chg === 'throw' ? 1.1 : a.chg === 'push' ? 0.9 : a.chg === 'kick' ? 0.8 : 1)) : 0;
      dv.setUint8(o, Math.round(ct * 255)); o += 1;
      dv.setUint8(o, (a.fire > 0 ? 1 : 0) | (a.inHill ? 2 : 0)); o += 1;
      for (let i = 0; i < NP; i++) {
        i16(a.P[i * 3] * 100); i16(a.P[i * 3 + 1] * 100); i16(a.P[i * 3 + 2] * 100);
        i16(a.Q[i * 4] * 32767); i16(a.Q[i * 4 + 1] * 32767); i16(a.Q[i * 4 + 2] * 32767); i16(a.Q[i * 4 + 3] * 32767);
      }
    }
    dv.setUint16(o, objs.length); o += 2;
    for (const ob of objs) {
      dv.setUint16(o, ob.id); o += 2;
      dv.setUint8(o, OBJ[ob.type].id | (ob.armed && ob.type === 'tnt' ? 128 : 0)); o += 1;
      const p = ob.body.position, q = ob.body.quaternion;
      i16(p.x * 100); i16(p.y * 100); i16(p.z * 100);
      i16(q.x * 32767); i16(q.y * 32767); i16(q.z * 32767); i16(q.w * 32767);
    }
    dv.setUint8(o, ms.length); o += 1;
    for (const v of ms) { dv.setFloat32(o, v); o += 4; }
    return buf;
  }
  hud() {
    const h = { ph: this.phase, left: Math.max(0, this.timeLimit - this.playT), pt: this.playT, mode: this.modeId, sc: {}, out: [] };
    if (this.phase === 'intro') h.cd = Math.ceil(this.introLen - this.t);
    for (const a of this.actors) { h.sc[a.id] = Math.floor(a.score * 10) / 10; if (a.out) h.out.push(a.id); }
    h.alive = this.actors.filter(a => !a.out && a.state !== 'fin').length;
    if (this.modeId === 'koth') { h.hill = this.hillIdx; h.hillT = 25 - this.hillT; }
    if (this.modeId === 'race') { h.cp = {}; for (const a of this.actors) h.cp[a.id] = [a.lap, a.cp]; h.fin = this.finish; if (this.raceEnd < Infinity) h.left = Math.max(0, this.raceEnd - this.playT); }
    if (this.modeId === 'potato') { h.bomb = this.bomb ? this.bombOwner : -1; h.bl = this.bombLeft; }
    return h;
  }
}
