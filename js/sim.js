// Host-side authoritative game simulation for one round on one map.
import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import { createWorld, makeCtrl, makeRagdoll, setGroup, makeObjBody, CTRL_FOOT, V3 } from './physics.js';
import { computePose, makeAnim, ANIM_KEYS, NP } from './character.js';
import { MAPS, buildMap } from './maps.js';
import { Builder } from './builder.js';
import { G, F, B, OBJ, MODES, CHG_KIND, THROWABLE, clamp, lerpAngle, mulberry } from './config.js';
import { botThink, BOT_LEVELS } from './bots.js';
import { WEAPONS, steerVec } from './forge.js';

const PART_MASK = G.STATIC | G.CTRL | G.PART | G.OBJ;
const OBJ_MASK = G.STATIC | G.CTRL | G.PART | G.OBJ;
const _q0 = new THREE.Quaternion(), _q1 = new THREE.Quaternion();
const ray = new CANNON.RaycastResult();
const rf = new V3(), rt = new V3(), _w = new V3(), _n = new V3(), _bv = new V3();
// forged-attack moves: how long the animation lasts and when the attack goes off. FANIM_RE: replayed on each combo hit
const FANIM = { spin: { dur: 0.6, at: 0.08 }, flip: { dur: 0.6, at: 0.3 }, leap: { dur: 1.3, at: 0 }, punch: { dur: 0.35, at: 0 }, cast: { dur: 0.7, at: 0.22 }, dance: { dur: 0.9, at: 0.3 }, stomp: { dur: 0.45, at: 0.15 }, point: { dur: 0.5, at: 0 }, throw: { dur: 0.5, at: 0.22 }, swing: { dur: 0.45, at: 0.12 }, kick: { dur: 0.5, at: 0.14 }, roar: { dur: 0.8, at: 0.3 }, float: { dur: 1.0, at: 0.5 }, charge: { dur: 0.95, at: 0.65 }, none: { dur: 0, at: 0 } };
const FANIM_RE = { spin: 1, punch: 1, cast: 1, stomp: 1, point: 1, throw: 1, swing: 1, kick: 1 };
// a forged attack's elements as one string for the visuals ("lightning,fire")
const fe = (f) => f.elems?.length ? [f.elem, ...f.elems].join(',') : f.elem;
const ORBIT_W = 4.2; // how fast orbiting pieces go round (rad/s); the client uses the same
const _fq = new THREE.Quaternion(), _fq2 = new THREE.Quaternion(), _fa = new THREE.Vector3(), _fv = new THREE.Vector3();
const RUN = 9.2, JUMP = 9.6; // run speed (m/s) & jump velocity
// chaos events: icon, name, subtitle, duration (s)
const EVENTS = {
  lowgrav: ['🌙', 'LOW GRAVITY', 'Everything floats for a bit', 10],
  gust: ['🌪️', 'HURRICANE', 'Hold on to something!', 7],
  slippery: ['🧈', 'BUTTER FLOOR', 'Everything is slippery!', 10],
  hyper: ['⚡', 'HYPER SPEED', 'Everyone is super fast!', 10],
  airstrike: ['✈️', 'AIRSTRIKE', 'TNT incoming. Scatter!', 6],
  quake: ['🌋', 'EARTHQUAKE', 'The ground is shaking apart!', 5],
};

export class Sim {
  constructor(host, mapId, modeId, seed) {
    this.host = host;
    this.mapId = mapId; this.modeId = modeId; this.lobby = modeId === 'lobby';
    this.rng = mulberry(seed);
    this.def = MAPS[mapId];
    this.baseGravity = this.def.gravity ?? -22;
    this.world = createWorld(this.baseGravity);
    this.B = new Builder(this.world, null);
    this.map = buildMap(mapId, this.B, { mode: modeId, rng: this.rng });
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
    this.bountyId = -1; this.infStarted = false; this.forgeQ = []; this.zones = []; this.decoys = []; this.projs = []; this.orbits = []; this.traps = []; this.fid = 0;
    this.hillIdx = 0; this.hillT = 0; this.bomb = null; this.bombT = 2; this.bombLeft = 0; this.bombOwner = -1;
    this.coinT = 0; this.raceEnd = Infinity; this.dropT = this.lobby ? 4 : 9; this.padCd = {};
    this.map.update?.(1 / 60, 0, this);
    // destruction & chaos events
    this.brk = this.B.brk; this.brkQ = []; this.broken = []; this.brkShape = new Map(); this.collapseQ = [];
    this.initBreakables(); this.initDecay();
    this.ev = null; this.evT = 26 + this.rng() * 10; this.evWind = { x: 0, z: 0 }; this.wind = { x: 0, z: 0 }; this.spdMul = 1; this.tracMul = 1;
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
      holding: null, heldBy: null, stun: 0, ragT: 0, escape: 0, heldT: 0, lastHit: null, thrownBy: null, thrownT: -9, grabLock: false, freeFrom: -1, freeT: -9,
      cd: { grab: 0, push: 0, dash: 0, kick: 0, clap: 0, pound: 0, hang: 0, slide: 0, wj: 0, hook: 0, upper: 0, blink: 0, tnt: 0, shield: 0, freeze: 0, forge: 0 }, zipT: 0, upT: 0, skidT: 0, chg: null, chgT: 0, hang: null, hangT: 0, slideT: 0, climbT: 0,
      pushT: 0, kickT: 0, kickC: 0, poundT: 0, clapT: 0, dashT: 0, knockT: 0, prot: 2, swingA: 0, fire: 0,
      score: 0, cp: 0, lap: 0, respawnT: 0, out: false, inHill: false, ai: {},
      shieldT: 0, jetFuel: 1.1, jetOn: false, frozen: 0, blowFuel: 2.2, blowOn: false, blowX: 0, blowZ: 0, rageT: 0, zom: false, hideT: 0, fanim: null, fspin: 0, fflip: 0,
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
    if (on) a.padFly = false; // knocked out of a pad arc
    if (on && !a.partsIn) { for (const p of a.parts) this.world.addBody(p); for (const j of a.joints) this.world.addConstraint(j); a.partsIn = true; }
    else if (!on && a.partsIn) { for (const j of a.joints) this.world.removeConstraint(j); for (const p of a.parts) this.world.removeBody(p); a.partsIn = false; }
  }
  spawnPoint(idx) {
    const S = this.map.spawns, n = S.length;
    // once the floor starts falling apart, skip spawns that have nothing under them
    const holes = !!this.broken?.length;
    for (let k = 0; k < (holes ? n : 1); k++) {
      const s = S[(((idx + k) % n) + n) % n], w = this.map.xform ? this.map.xform(s) : s;
      if (!holes || this.groundAt(w[0], w[1] + 1.5, w[2], 5) !== null) return w;
    }
    const c = this.map.center; return [c[0], 2, c[1]];
  }
  groundAt(x, y, z, depth) {
    rf.set(x, y, z); rt.set(x, y - depth, z); ray.reset();
    this.world.raycastClosest(rf, rt, { collisionFilterMask: G.STATIC, skipBackfaces: true }, ray);
    return ray.hasHit ? ray.hitPointWorld.y : null;
  }
  spawnActor(a, idx, at) {
    const p = at || this.spawnPoint(idx);
    this.setRag(a, false); this.setCtrl(a, true);
    a.ctrl.position.set(p[0] + (this.rng() - 0.5) * 0.4, p[1] + CTRL_FOOT + 0.15, p[2] + (this.rng() - 0.5) * 0.4);
    a.ctrl.velocity.set(0, 0, 0);
    setGroup(a.parts, G.PART, PART_MASK);
    Object.assign(a, { state: 'stand', stun: 0, holding: null, heldBy: null, grabLock: false, freeFrom: -1, chg: null, hang: null, slideT: 0, pushT: 0, kickT: 0, poundT: 0, dashT: 0, clapT: 0, knockT: 0, prot: 2, blend: 0, fire: 0, lastHit: null, fallV: 0, airT: 0, lastSp: null,
      shieldT: 0, frozen: 0, jetFuel: 1.1, jetOn: false, blowOn: false, blowX: 0, blowZ: 0, rageT: 0, fdash: null, hideT: 0, fanim: null, fspin: 0, fflip: 0 });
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
    const mw = this.map.wind; this.wind.x = (mw ? mw.x : 0) + this.evWind.x; this.wind.z = (mw ? mw.z : 0) + this.evWind.z;
    for (const a of this.actors) if (a.bot && (a.state === 'stand' || a.state === 'rag')) botThink(this, a, dt);
    for (const a of this.actors) this.updateActor(a, dt, frozen);
    this.updateObjs(dt);
    if (this.phase === 'play') { this.envUpdate(dt); this.chaosUpdate(dt); this.decayUpdate(); }
    if (this.forgeQ.length || this.zones.length || this.decoys.length || this.projs.length || this.orbits.length || this.traps.length) this.forgeUpdate(dt);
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
    a.pushT -= dt; a.clapT -= dt; a.fire -= dt; a.upT -= dt; a.shieldT -= dt; a.rageT -= dt; a.frozen -= dt; a.hideT -= dt;
    if (a.state !== 'stand') { a.hideT = 0; a.fanim = null; } // knocked over: the decoy trick and any move end
    if (a.state === 'stand') this.updateStand(a, dt, frozen);
    else this.updateRag(a, dt);
    if (a.holding) this.updateHold(a, dt);
  }

  has(a, m) { return a.info.moves && a.info.moves.includes(m); }
  up(a, k) { return (a.info.up && a.info.up[k]) || 0; }

  updateStand(a, dt, frozen) {
    const c = a.ctrl, v = c.velocity, inp = a.input;
    if (a.hang) return this.updateHang(a, dt, frozen);
    let mx = frozen ? 0 : inp.mx, mz = frozen ? 0 : inp.mz;
    const ml = Math.hypot(mx, mz); if (ml > 1) { mx /= ml; mz /= ml; }
    const charging = !!a.chg;
    const spd = RUN * this.spdMul * (1 + 0.07 * this.up(a, 'spd')) * this.carryMul(a) * (charging ? 0.6 : 1) * (a.rageT > 0 ? 1.22 : 1) * (a.zom ? 1.07 : 1) * (a.blowOn ? 0.55 : 1);
    const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw);
    if (a.dashT > 0) {
      a.dashT -= dt;
      if (a.fdash) {
        // forged dash: everyone you pass through gets the custom hit once
        const fd = a.fdash;
        for (const o of this.actors) if (o !== a && !fd.hit.has(o) && (o.state === 'stand' || o.state === 'rag') && !o.heldBy && this.dist(this.chestPos(o), c.position) < fd.f.radius + 0.4) { fd.hit.add(o); this.forgeHit(a, o, fd.f, c.position.x, c.position.z, fx, fz, fd.cast); }
        if (a.dashT <= 0) a.fdash = null;
      } else for (const o of this.actors) if (o !== a && o.state === 'stand' && this.dist(o.ctrl.position, c.position) < 1.25)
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
    } else if (a.slideT > 0) {
      // slide tackle: keep momentum, trip anyone standing in the way
      a.slideT -= dt;
      const f = 1 - Math.exp(-(a.grounded ? 1.6 : 0.3) * dt);
      v.x -= (v.x - a.gVel.x) * f; v.z -= (v.z - a.gVel.z) * f;
      const hs = Math.hypot(v.x - a.gVel.x, v.z - a.gVel.z), dx = hs > 0.1 ? (v.x - a.gVel.x) / hs : fx, dz = hs > 0.1 ? (v.z - a.gVel.z) / hs : fz;
      for (const o of this.actors) {
        if (o === a || o.state !== 'stand' || o.prot > 0) continue;
        const op = o.ctrl.position;
        if (Math.hypot(op.x - c.position.x, op.z - c.position.z) < 1.15 && Math.abs(op.y - c.position.y) < 1.2) {
          const pw = (6 + hs * 0.5) * (1 + 0.12 * this.up(a, 'str')) * (a.bot ? (BOT_LEVELS[this.host.botLevel] || BOT_LEVELS.normal).power : 1);
          this.knock(o, dx * pw, 6.5, dz * pw, a.id, 1.5, true);
          if (o.state === 'rag') for (const p of o.parts) p.angularVelocity.set(-dz * 9, 0, dx * 9);
          this.fx('trip', op.x, op.y, op.z);
        }
      }
      if (hs < 3) a.slideT = 0;
    } else {
      const sticky = this.has(a, 'sticky');
      let trac = a.grounded ? this.traction * this.tracMul * (a.groundBody?.ud?.traction ?? 1) : 1;
      if (sticky) trac = Math.max(trac, 1);
      const w = frozen ? null : this.wind, ws = sticky ? 0.3 : 1;
      const gx = a.grounded ? a.gVel.x : 0, gz = a.grounded ? a.gVel.z : 0;
      const bs = sticky ? 0.45 : 1;
      const tx = mx * spd + gx + (w ? w.x * ws : 0) + a.blowX * bs, tz = mz * spd + gz + (w ? w.z * ws : 0) + a.blowZ * bs;
      let k = a.grounded ? 15 * trac : 6.5;
      if (a.knockT > 0) k *= 0.2;
      // momentum: reversing at speed takes a moment and kicks up dust
      const hv2 = (v.x - gx) ** 2 + (v.z - gz) ** 2;
      if (a.grounded && hv2 > 40 && (tx - gx) * (v.x - gx) + (tz - gz) * (v.z - gz) < 0) {
        k *= 0.5;
        if ((a.skidT -= dt) <= 0) { a.skidT = 0.12; this.fx('skid', c.position.x, c.position.y - CTRL_FOOT, c.position.z); }
      }
      const f = 1 - Math.exp(-k * dt);
      if (a.zipT > 0) {
        a.zipT -= dt; if (a.grounded && a.zipT < 0.2) a.zipT = 0; // grapple zip keeps its momentum
        // riding an aimed pad: steer the arc so a bump in the air (a crate, another flyer) can't drop you short
        const rem = a.padFly ? a.padEnd - this.t : 0;
        if (rem > 0.08) { v.x = (a.padTo[0] - c.position.x) / rem; v.z = (a.padTo[2] - c.position.z) / rem; }
      }
      else if (a.climbT > 0) { a.climbT -= dt; v.x = a.climbD[0]; v.z = a.climbD[1]; if (a.grounded && a.climbT < 0.45) a.climbT = 0; } // carry over the lip
      else { v.x += (tx - v.x) * f; v.z += (tz - v.z) * f; }
    }
    a.knockT -= dt; a.blowX = a.blowZ = 0;
    if (a.grounded) { a.coyote = 0.12; a.jumps = 1; a.airT = 0; } else { a.coyote -= dt; a.airT += dt; }
    if (!frozen && (inp.pressed & B.JUMP)) {
      const jv = JUMP * (1 + 0.08 * this.up(a, 'jmp')) * (this.spdMul > 1 ? 1.12 : 1) * (1 - this.carryMass(a) / 700);
      let wall;
      if (a.grounded || a.coyote > 0) {
        v.y = jv + Math.max(0, a.gVel.y); a.coyote = 0; a.grounded = false; a.slideT = 0;
        this.fx('jump', c.position.x, c.position.y - CTRL_FOOT, c.position.z);
      } else if (a.cd.wj <= 0 && a.airT > 0.12 && (wall = this.wallNear(a, mx, mz))) {
        // wall jump: kick off whatever wall you're touching
        a.cd.wj = 0.3; a.yaw = Math.atan2(wall.x, wall.z);
        v.set(wall.x * 8.5 + mx * 2, jv * 0.95, wall.z * 8.5 + mz * 2);
        this.fx('walljump', c.position.x - wall.x * 0.4, c.position.y, c.position.z - wall.z * 0.4);
      } else if (this.has(a, 'djump') && a.jumps > 0) {
        a.jumps = 0; v.y = jv * 0.95; if (a.padFly) a.zipT = 0; this.fx('djump', c.position.x, c.position.y - CTRL_FOOT, c.position.z);
      }
    }
    // glider: hold jump while falling to drift down slowly
    a.gliding = !frozen && !a.grounded && a.airT > 0.25 && (v.y < -1.5 || a.gliding) && (inp.b & B.JUMP) && !a.holding && a.poundT <= 0 && a.kickT <= 0 && this.has(a, 'glide');
    if (a.gliding) { v.y += (-1.2 - v.y) * (1 - Math.exp(-20 * dt)); if (a.padFly) a.zipT = 0; }
    if ((a.grounded && this.t - (a.padFlyT || 0) > 0.3) || a.zipT <= 0) a.padFly = false;
    // jetpack: hold to thrust upward while there's fuel; it refuels on the ground
    a.jetOn = !frozen && !!(inp.b & B.JET) && a.jetFuel > 0 && this.has(a, 'jet') && a.poundT <= 0 && a.kickT <= 0;
    if (a.jetOn) {
      const top = 8.5 * (1 - this.carryMass(a) / 260);
      if (v.y < top) v.y += (top - v.y) * (1 - Math.exp(-7 * dt));
      a.jetFuel -= dt; a.fallV = 0; a.gliding = false; a.slideT = 0; if (a.padFly) a.zipT = 0;
      if ((this.tick & 7) === 0) this.fx('jet', c.position.x, c.position.y - CTRL_FOOT, c.position.z);
    } else if (a.grounded) a.jetFuel = Math.min(1.1, a.jetFuel + dt * 0.8);
    // facing
    const aim = charging || a.holding || inp.fp || a.blowOn;
    let ty = a.yaw;
    if (aim) ty = inp.yaw; else if (mx * mx + mz * mz > 0.01) ty = Math.atan2(mx, mz);
    if (a.kickT <= 0 && a.dashT <= 0 && a.slideT <= 0) a.yaw = lerpAngle(a.yaw, ty, 1 - Math.exp(-14 * dt));
    if (!frozen) this.actions(a, dt, inp);
    if (a.poundT > 0) {
      a.poundT -= dt;
      if (a.grounded) {
        a.poundT = 0; a.fallV = 0;
        const p = c.position, pw = 13 * (1 + 0.15 * this.up(a, 'str'));
        this.shockwave(a, p.x, p.y - CTRL_FOOT, p.z, 4.8, pw);
        this.fx('shock', p.x, p.y - CTRL_FOOT + 0.1, p.z, 4.8);
      }
    }
    if (v.y < -1) a.fallV = Math.min(a.fallV, v.y); else if (a.grounded) {
      if (a.fallV < -16) this.fx('land', c.position.x, c.position.y - CTRL_FOOT, c.position.z, -a.fallV);
      // a really big drop knocks you off your feet
      const big = a.fallV < -20.5 && !frozen && !this.lobby;
      const fv = a.fallV; a.fallV = 0;
      if (big && this.has(a, 'rubber')) { v.y = Math.min(15, -fv * 0.55); a.grounded = false; this.fx('boing', c.position.x, c.position.y, c.position.z); }
      else if (big) { this.ragdollify(a, v.x * 0.4, 2.5, v.z * 0.4, Math.min(1.6, 0.5 + (-fv - 20.5) * 0.08)); return; }
    }
  }

  actions(a, dt, inp) {
    // grab (hold) / drop (release)
    // after a throw your hands stay empty until you let go of grab, so you don't snatch them straight back
    if (!(inp.b & B.GRAB)) a.grabLock = false;
    if (inp.b & B.GRAB) {
      if (!a.holding && !a.grounded && a.cd.hang <= 0 && a.ctrl.velocity.y < 7 && this.tryHang(a)) return;
      if (!a.holding && a.cd.grab <= 0 && !a.grabLock) { this.tryGrab(a); a.cd.grab = 0.12; }
    } else if (a.holding && !(a.holding.kind === 'o' && (a.holding.o.type === 'bomb' || a.holding.o.keep))) this.release(a, 0, true);
    // throw / push (hold to charge)
    if ((inp.pressed & B.ACT) && !a.chg && a.cd.push <= 0) { a.chg = a.holding ? 'throw' : 'push'; a.chgT = 0; }
    if (a.chg === 'throw' || a.chg === 'push') {
      a.chgT += dt * (1 + 0.14 * this.up(a, 'chg'));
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
      a.cd.dash = 1.5; a.dashT = 0.24; a.slideT = 0;
      let dx = inp.mx, dz = inp.mz; const l = Math.hypot(dx, dz);
      if (l < 0.2) { dx = Math.sin(a.yaw); dz = Math.cos(a.yaw); } else { dx /= l; dz /= l; a.yaw = Math.atan2(dx, dz); }
      a.ctrl.velocity.set(dx * 23, Math.max(a.ctrl.velocity.y, 2), dz * 23);
      const p = a.ctrl.position; this.fx('dash', p.x, p.y, p.z, a.yaw);
    }
    if ((inp.pressed & B.POUND) && a.grounded && a.cd.slide <= 0 && !a.holding && !a.chg && a.dashT <= 0) {
      const v = a.ctrl.velocity, hs = Math.hypot(v.x - a.gVel.x, v.z - a.gVel.z);
      if (hs > 3) {
        const sp = Math.max(hs + 3.5, 13) * (1 + 0.05 * this.up(a, 'spd'));
        a.cd.slide = 1.0; a.slideT = 0.7;
        v.x = a.gVel.x + (v.x - a.gVel.x) / hs * sp; v.z = a.gVel.z + (v.z - a.gVel.z) / hs * sp;
        a.yaw = Math.atan2(v.x - a.gVel.x, v.z - a.gVel.z);
        const p = a.ctrl.position; this.fx('slide', p.x, p.y - CTRL_FOOT, p.z);
      }
    }
    // shop abilities
    if ((inp.pressed & B.HOOK) && this.has(a, 'hook') && a.cd.hook <= 0) this.hook(a);
    if ((inp.pressed & B.UPPER) && this.has(a, 'upper') && a.cd.upper <= 0 && !a.holding) this.uppercut(a);
    if ((inp.pressed & B.BLINK) && this.has(a, 'blink') && a.cd.blink <= 0) this.blink(a);
    if ((inp.pressed & B.TNT) && this.has(a, 'pockettnt') && a.cd.tnt <= 0 && !a.holding && this.objs.length < 58) this.pocketTnt(a);
    if ((inp.pressed & B.SHIELD) && this.has(a, 'shield') && a.cd.shield <= 0) { a.cd.shield = 13; a.shieldT = 3; const p = a.ctrl.position; this.fx('shield', p.x, p.y, p.z, a.id); }
    if ((inp.pressed & B.FREEZE) && this.has(a, 'freeze') && a.cd.freeze <= 0) this.freezeRay(a);
    if ((inp.pressed & B.FORGE) && this.has(a, 'forge') && a.info.forge && a.cd.forge <= 0 && !a.holding) this.forgeUse(a);
    // leaf blower: hold to blow. Needs a little fuel to start, refills while you're not blowing
    const blowing = (inp.b & B.BLOW) && this.has(a, 'blower') && a.blowFuel > 0 && (a.blowOn || a.blowFuel > 0.4) && !a.chg;
    if (blowing) { a.blowOn = true; a.blowFuel -= dt; this.blowAt(a, dt); }
    else { a.blowOn = false; a.blowFuel = Math.min(2.2, a.blowFuel + dt * 0.45); }
    if (this.has(a, 'pound') && (inp.pressed & B.POUND) && !a.grounded && a.airT > 0.08 && a.cd.pound <= 0 && a.poundT <= 0) {
      a.cd.pound = 2.5; a.poundT = 2;
      a.ctrl.velocity.set(a.ctrl.velocity.x * 0.2, -24, a.ctrl.velocity.z * 0.2);
      const p = a.ctrl.position; this.fx('poundstart', p.x, p.y, p.z);
    }
  }

  dist(p, q) { return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z); }
  chestPos(o) { return o.state === 'stand' ? o.ctrl.position : o.parts[1].position; }

  tryGrab(a) {
    const range = 1.6 + 0.15 * this.up(a, 'grip') + (a.zom ? 0.3 : 0);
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
      if (o === a || o.state === 'dead' || o.state === 'fin' || o.prot > 0 || o.heldBy || o.holding?.a === a || o.shieldT > 0) continue;
      if (o.freeFrom === a.id && this.t - o.freeT < 1.2) continue; // just threw them / they just broke free
      if (a.zom && o.zom) continue; // zombies don't bother each other
      const s = test(this.chestPos(o), 0);
      if (s < bd) { bd = s; best = o; kind = 'p'; }
    }
    for (const ob of this.objs) {
      if (ob.heldBy || ob.dead || ob.type === 'coin' || OBJ[ob.type].explode >= 2) continue;
      if (ob.thrower === a.id && this.t - ob.thrownT < 0.6) continue;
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
    a.shieldT = 0; a.hideT = 0; // no hiding in a bubble (or invisible) while you manhandle someone
    const p = o.parts[1].position; this.fx('grab', p.x, p.y, p.z);
    if (this.modeId === 'infect' && a.zom && !o.zom) this.fx('zgrab', p.x, p.y, p.z, o.id);
  }
  grabObj(a, ob) {
    ob.heldBy = a; ob.body.collisionFilterGroup = G.HELD; ob.body.collisionFilterMask = G.STATIC; ob.body.wakeUp();
    a.holding = { kind: 'o', o: ob };
    const p = ob.body.position; this.fx('grab', p.x, p.y, p.z);
  }
  // how heavy is what you're carrying (kg): a person is ~70, more if they bought Heavyweight
  carryMass(a) {
    const h = a.holding; if (!h) return 0;
    return h.kind === 'p' ? 70 * (1 + 0.08 * this.up(h.a, 'wt')) : OBJ[h.o.type].mass;
  }
  // carrying slows you down by weight; Strength helps
  carryMul(a) {
    const m = this.carryMass(a); if (!m) return 1;
    return clamp(1 - m / 380 * (1 - 0.1 * this.up(a, 'str')), 0.7, 0.99);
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
      // escaping takes real mashing: progress drains if you stop, and a hug lasts a while
      const hug = this.has(a, 'bearhug') ? 1.6 : 1, g = this.up(a, 'grip');
      o.heldT += dt;
      o.escape = Math.max(0, o.escape - dt * 1.2);
      if (o.input.pressed & B.JUMP) {
        o.escape++; this.fx('struggle', p.x, p.y, p.z);
        // a thrashing captive throws their carrier off balance
        const k = 1.6 * (1 - 0.1 * this.up(a, 'str'));
        cv.x += (this.rng() - 0.5) * 2 * k; cv.z += (this.rng() - 0.5) * 2 * k;
      }
      // Infection: hold a human for 1.3 s to turn them; they can mash free (it's easier than a normal hold)
      const zgrab = this.modeId === 'infect' && a.zom && !o.zom;
      if (zgrab && o.heldT > 1.3 && this.phase === 'play') { this.infect(o, a); this.release(a, 0, true); o.stun = 0.9; return; }
      if (this.has(o, 'cactus') && o.heldT > 1.4) {
        // prickly! the carrier lets go and stumbles back
        this.release(a, 0, true, true); this.fx('ouch', p.x, p.y, p.z);
        this.knock(a, -fx * 7, 5, -fz * 7, o.id, 1.0, true);
        return;
      }
      if (o.escape >= (zgrab ? 10 + g : (12 + 3 * g) * hug) || o.heldT > (7 + 0.8 * g) * hug) {
        this.release(a, 0, true, true); this.fx('escape', p.x, p.y, p.z);
      }
    }
  }
  release(a, charge, gentle, escaped = false) {
    const h = a.holding; if (!h) return;
    a.holding = null; a.swingA = 0;
    if (a.chg === 'throw') a.chg = null;
    if (!gentle) a.grabLock = true;
    if (h.kind === 'p' && (!gentle || escaped)) { h.a.freeFrom = a.id; h.a.freeT = this.t; }
    const inp = a.input, cp = Math.cos(inp.pitch);
    let dx = Math.sin(inp.yaw) * cp, dy = Math.sin(inp.pitch) + 0.3, dz = Math.cos(inp.yaw) * cp;
    if (a.bot) { dx = Math.sin(a.yaw) * cp; dz = Math.cos(a.yaw) * cp; }
    const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
    const str = this.up(a, 'str');
    const swing = h.kind === 'p' && this.has(a, 'swing') && charge > 0.3 ? 1.5 : 1;
    const yeet = this.has(a, 'yeet') && charge > 0.95 ? 1.4 : 1;
    let pw = gentle ? 2.2 : (10 + 24 * charge) * (1 + 0.15 * str) * swing * yeet * (a.rageT > 0 ? 1.3 : 1);
    if (a.bot) pw *= (BOT_LEVELS[this.host.botLevel] || BOT_LEVELS.normal).power;
    const cv = a.state === 'stand' ? a.ctrl.velocity : a.parts[1].velocity;
    if (h.kind === 'p') {
      const o = h.a; o.heldBy = null;
      if (!gentle) pw *= 1 - 0.06 * this.up(o, 'wt');
      o.cannon = !gentle && charge > 0.35 && this.has(a, 'cannon') ? { by: a.id, t: this.t, v: 0 } : null;
      setGroup(o.parts, G.PART, PART_MASK);
      for (const p of o.parts) { p.velocity.set(dx * pw + cv.x * 0.8, dy * pw + Math.max(0, cv.y) * 0.4, dz * pw + cv.z * 0.8); p.wakeUp(); }
      if (!gentle) {
        o.parts[1].angularVelocity.set((this.rng() - 0.5) * 14, (this.rng() - 0.5) * 8, (this.rng() - 0.5) * 14);
        o.stun = 1.2 + 1.8 * charge; o.thrownBy = a.id; o.thrownT = this.t; o.lastHit = { by: a.id, t: this.t };
        if (yeet > 1) o.fire = 2.5;
        const p = o.parts[1].position; this.fx('throw', p.x, p.y, p.z, charge, a.id, swing > 1 ? 1 : 0);
      } else o.stun = escaped ? 0.2 : 0.6;
      o.ragT = 0; o.lastSp = null;
    } else {
      const ob = h.o; ob.heldBy = null;
      ob.body.collisionFilterGroup = G.OBJ; ob.body.collisionFilterMask = OBJ_MASK;
      const mf = clamp(Math.sqrt(12 / OBJ[ob.type].mass), 0.35, 1.4);
      ob.body.velocity.set(dx * pw * mf + cv.x * 0.8, dy * pw * mf, dz * pw * mf + cv.z * 0.8); ob.keep = false;
      ob.body.angularVelocity.set((this.rng() - 0.5) * 10, (this.rng() - 0.5) * 10, (this.rng() - 0.5) * 10);
      ob.body.wakeUp();
      ob.thrower = a.id; ob.thrownT = this.t;
      if (!gentle) { ob.armed = true; const p = ob.body.position; this.fx('throw', p.x, p.y, p.z, charge, a.id, 0); }
    }
    if (!gentle && a.state === 'stand') {
      const m = h.kind === 'p' ? 70 : OBJ[h.o.type].mass, v = h.kind === 'p' ? pw : pw * clamp(Math.sqrt(12 / m), 0.35, 1.4);
      const r = Math.min(3.5, m * v / (70 + m) * 0.25) * (1 - 0.06 * this.up(a, 'wt'));
      a.ctrl.velocity.x -= dx * r; a.ctrl.velocity.z -= dz * r;
    }
  }

  push(a, c) {
    a.pushT = 0.25; a.cd.push = 0.3;
    const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw), cp = a.ctrl.position;
    const range = 2.1 + 0.7 * c, pw = (8 + 15 * c) * (1 + 0.15 * this.up(a, 'str')) * (a.rageT > 0 ? 1.3 : 1) * (a.bot ? (BOT_LEVELS[this.host.botLevel] || BOT_LEVELS.normal).power : 1);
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
      if (bombHeld && o.state !== 'dead' && !(o.shieldT > 0)) { this.passBomb(a, o); }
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
  // ---------------------------------------------------------------- shop abilities
  aimDir(a) {
    const inp = a.input, pitch = a.bot ? 0.08 : inp.pitch, yaw = a.bot ? a.yaw : inp.yaw, cp = Math.cos(pitch);
    return [Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp];
  }
  // grapple hook: yank a player (or object) to you, or zip yourself to a wall
  hook(a) {
    a.cd.hook = 3.5;
    const [dx, dy, dz] = this.aimDir(a), c = a.ctrl.position, ox = c.x, oy = c.y + 0.5, oz = c.z, R = 24;
    let best = null, bd = R;
    for (const o of this.actors) {
      if (o === a || (o.state !== 'stand' && o.state !== 'rag') || o.heldBy || o.prot > 0 || o.shieldT > 0) continue;
      const p = this.chestPos(o), vx = p.x - ox, vy = p.y - oy, vz = p.z - oz, t = vx * dx + vy * dy + vz * dz;
      if (t < 1 || t > bd) continue;
      if (Math.hypot(vx - dx * t, vy - dy * t, vz - dz * t) < 1.1 + t * 0.05) { bd = t; best = o; }
    }
    rf.set(ox, oy, oz); rt.set(ox + dx * R, oy + dy * R, oz + dz * R); ray.reset();
    this.world.raycastClosest(rf, rt, { collisionFilterMask: G.STATIC | G.OBJ, skipBackfaces: true }, ray);
    if (best && (!ray.hasHit || bd < ray.distance)) {
      if (best.state === 'stand') this.ragdollify(best, 0, 0, 0, 1.3);
      const p = best.parts[1].position, ex = ox - p.x, ey = oy - p.y, ez = oz - p.z, l = Math.max(0.5, Math.hypot(ex, ey, ez));
      const sp = Math.min(19, l * 1.5 + 6);
      for (const q of best.parts) { q.velocity.set(ex / l * sp, ey / l * sp + 4, ez / l * sp); q.wakeUp(); }
      best.stun = Math.max(best.stun, 1.3); best.lastHit = { by: a.id, t: this.t }; best.thrownBy = a.id; best.thrownT = this.t;
      this.fx('hook', ox, oy, oz, p.x, p.y, p.z, 1);
    } else if (ray.hasHit) {
      const hp = ray.hitPointWorld, ud = ray.body.ud;
      if (ud && ud.kind === 'obj' && !ud.obj.heldBy) {
        const b = ray.body, ex = ox - hp.x, ey = oy - hp.y, ez = oz - hp.z, l = Math.max(0.5, Math.hypot(ex, ey, ez)), mf = clamp(Math.sqrt(12 / OBJ[ud.obj.type].mass), 0.4, 1.3);
        b.velocity.set(ex / l * 15 * mf, (ey / l * 15 + 4) * mf, ez / l * 15 * mf); b.wakeUp();
        ud.obj.thrower = a.id; ud.obj.thrownT = this.t;
      } else {
        // zip toward the hook point
        const ex = hp.x - ox, ey = hp.y - oy, ez = hp.z - oz, l = Math.max(0.5, Math.hypot(ex, ey, ez)), sp = Math.min(20, 8 + l * 0.9);
        a.ctrl.velocity.set(ex / l * sp, Math.max(5, ey / l * sp + 5), ez / l * sp);
        a.grounded = false; a.slideT = 0; a.hang = null; a.zipT = 0.45;
      }
      this.fx('hook', ox, oy, oz, hp.x, hp.y, hp.z, 0);
    } else this.fx('hook', ox, oy, oz, ox + dx * 14, oy + dy * 14, oz + dz * 14, 2);
  }
  uppercut(a) {
    a.cd.upper = 2.2; a.upT = 0.3;
    const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw), cp = a.ctrl.position;
    const pw = (1 + 0.15 * this.up(a, 'str')) * (a.bot ? (BOT_LEVELS[this.host.botLevel] || BOT_LEVELS.normal).power : 1);
    let hit = false;
    for (const o of this.actors) {
      if (o === a || o.state === 'dead' || o.state === 'fin' || o.heldBy) continue;
      const p = this.chestPos(o), dx = p.x - cp.x, dz = p.z - cp.z, hd = Math.hypot(dx, dz);
      if (hd > 1.8 || Math.abs(p.y - cp.y) > 1.6) continue;
      if (hd > 0.6 && (dx * fx + dz * fz) / hd < 0.3) continue;
      this.knock(o, fx * 3 * pw, 17 * pw, fz * 3 * pw, a.id, 2.2, true);
      if (o.state === 'rag') o.parts[1].angularVelocity.set(-fz * 10, 0, fx * 10);
      this.fx('upper', p.x, p.y, p.z); hit = true;
    }
    for (const ob of this.objs) {
      if (ob.heldBy || ob.dead) continue;
      const p = ob.body.position, dx = p.x - cp.x, dz = p.z - cp.z, hd = Math.hypot(dx, dz);
      if (hd > 1.8 || Math.abs(p.y - cp.y) > 1.6 || (hd > 0.6 && (dx * fx + dz * fz) / hd < 0.3)) continue;
      const mf = clamp(Math.sqrt(12 / OBJ[ob.type].mass), 0.3, 1.5);
      ob.body.velocity.y += 14 * mf; ob.body.velocity.x += fx * 3; ob.body.velocity.z += fz * 3; ob.body.wakeUp(); ob.thrower = a.id; ob.thrownT = this.t; ob.armed = true;
    }
    this.blastBreak(cp.x + fx * 1.0, cp.y + 0.3, cp.z + fz * 1.0, 1.2, 12 * pw, a.id);
    if (!hit) this.fx('whoosh', cp.x + fx * 0.8, cp.y + 0.5, cp.z + fz * 0.8);
  }
  // short teleport where you're heading; stops at walls
  blink(a) {
    a.cd.blink = 5;
    const inp = a.input, c = a.ctrl.position;
    let dx = inp.mx, dz = inp.mz; const l = Math.hypot(dx, dz);
    if (l < 0.2) { dx = Math.sin(a.yaw); dz = Math.cos(a.yaw); } else { dx /= l; dz /= l; }
    let dist = 7;
    rf.set(c.x, c.y, c.z); rt.set(c.x + dx * dist, c.y, c.z + dz * dist); ray.reset();
    this.world.raycastClosest(rf, rt, { collisionFilterMask: G.STATIC, skipBackfaces: true }, ray);
    if (ray.hasHit) dist = Math.max(0, ray.distance - 0.6);
    const x0 = c.x, y0 = c.y, z0 = c.z;
    if (a.holding) this.release(a, 0, true);
    c.set(c.x + dx * dist, c.y + 0.05, c.z + dz * dist);
    a.hang = null; a.slideT = 0; a.prot = Math.max(a.prot, 0.3);
    this.fx('blink', x0, y0, z0, c.x, c.y, c.z);
  }
  blinkFree(o) {
    const h = o.heldBy; o.cd.blink = 5;
    const fx = Math.sin(h.yaw), fz = Math.cos(h.yaw), p0 = o.parts[1].position, x0 = p0.x, y0 = p0.y, z0 = p0.z;
    this.release(h, 0, true, true);
    const hp = h.ctrl.position;
    for (const q of o.parts) { q.position.x += hp.x - fx * 4.5 - x0; q.position.z += hp.z - fz * 4.5 - z0; q.velocity.set(0, 1, 0); }
    o.stun = 0;
    this.fx('blink', x0, y0, z0, o.parts[1].position.x, o.parts[1].position.y, o.parts[1].position.z);
  }
  pocketTnt(a) {
    a.cd.tnt = 12;
    const p = a.ctrl.position, fx = Math.sin(a.yaw), fz = Math.cos(a.yaw);
    const ob = this.spawnObj('tnt', p.x + fx * 0.8, p.y + 0.9, p.z + fz * 0.8, 0, 0, 0, { life: 14 });
    ob.armed = true; ob.fuse = 4.5; ob.thrower = a.id; ob.thrownT = this.t; ob.keep = true;
    this.grabObj(a, ob);
  }
  // ---- Attack Forge: run a player's custom attack (see forge.js for how it's built and balanced)
  forgePoint(a, range) {
    const [dx, dy, dz] = this.aimDir(a), c = a.ctrl.position, ox = c.x, oy = c.y + 0.5, oz = c.z;
    rf.set(ox, oy, oz); rt.set(ox + dx * range, oy + dy * range, oz + dz * range); ray.reset();
    this.world.raycastClosest(rf, rt, { collisionFilterMask: G.STATIC, skipBackfaces: true }, ray);
    let x, y, z;
    if (ray.hasHit) { x = ray.hitPointWorld.x - dx * 0.3; y = ray.hitPointWorld.y; z = ray.hitPointWorld.z - dz * 0.3; }
    else { const d = Math.min(range, 12); x = ox + dx * d; z = oz + dz * d; const g = this.groundAt(x, oy + 2, z, 12); y = g ?? c.y - CTRL_FOOT; }
    // aim assist: land on whoever is closest to where you're aiming (bots: on their target)
    let best = null, bd = 2.6;
    for (const o of this.actors) {
      if (o === a || (o.state !== 'stand' && o.state !== 'rag') || o.heldBy || o.hideT > 0) continue;
      const p = this.chestPos(o), vx = p.x - ox, vy = p.y - oy, vz = p.z - oz, t = vx * dx + vy * dy + vz * dz;
      if (t < 1 || t > range) continue;
      const off = a.bot ? (o === a.ai.target ? 0 : 99) : Math.hypot(vx - dx * t, vz - dz * t) - Math.min(1.5, t * 0.08);
      if (off < bd) { bd = off; best = o; }
    }
    if (best) { const p = this.chestPos(best); x = p.x; z = p.z; const g = this.groundAt(x, p.y + 0.5, z, 6); y = g ?? p.y - 0.8; }
    return [x, y, z];
  }
  forgeUse(a) {
    const f = a.info.forge, A = FANIM[f.anim] || FANIM.none; a.cd.forge = f.cd;
    const c = a.ctrl.position, yaw = a.bot ? a.yaw : a.input.yaw; a.yaw = yaw;
    // the move you do when you use it: some of them throw you in the air
    a.fanim = f.anim ? { k: f.anim, t0: this.t, dur: A.dur, alt: 0 } : null;
    if (f.anim === 'leap') { a.ctrl.velocity.y = Math.max(a.ctrl.velocity.y, 8.5); a.ctrl.velocity.x += Math.sin(yaw) * 3; a.ctrl.velocity.z += Math.cos(yaw) * 3; }
    else if (f.anim === 'flip') a.ctrl.velocity.y = Math.max(a.ctrl.velocity.y, 6.5);
    else if (f.anim === 'float') a.ctrl.velocity.y = Math.max(a.ctrl.velocity.y, 4.5);
    this.fx('fcast', a.id, c.x, c.y - CTRL_FOOT, c.z, f.anim || '', f.color);
    const cast = { hits: new Map() }, go = () => this.forgeFire(a, f, cast);
    if (f.anim === 'leap') this.forgeQ.push({ t: this.t + 0.25, until: this.t + 1.2, land: a, fn: go }); // goes off when you land
    else if (A.at > 0) this.forgeQ.push({ t: this.t + A.at, fn: go });
    else go();
  }
  // the attack goes off: once, or 2-3 times for a combo. Knocked over mid-move cancels the rest.
  forgeFire(a, f, cast) {
    if (a.state !== 'stand') return;
    if (f.anim === 'leap') a.fanim = { k: 'stomp', t0: this.t - 0.16, dur: 0.45, alt: 0 };
    const n = f.combo || 1;
    this.forgeVolley(a, f, cast, 0);
    for (let i = 1; i < n; i++) this.forgeQ.push({ t: this.t + i * 0.4, fn: () => { if (a.state === 'stand') this.forgeVolley(a, f, cast, i); } });
  }
  // one volley: you (and your clones) fire the attack in its pattern
  forgeVolley(a, f, cast, step) {
    const c = a.ctrl.position, yaw = a.bot ? a.yaw : a.input.yaw, fx = Math.sin(yaw), fz = Math.cos(yaw), [dx, dy, dz] = this.aimDir(a);
    const o = { x: c.x, y: c.y + 0.4, z: c.z, feet: c.y - CTRL_FOOT, fx, fz, dx, dy, dz, self: true, off: null };
    if (step > 0) { this.fx('fcombo', a.id, c.x, c.y + 1.5, c.z, step + 1, f.color); if (FANIM_RE[f.anim]) a.fanim = { k: f.anim, t0: this.t, dur: FANIM[f.anim].dur, alt: step & 1 }; }
    if (f.trick === 'decoy') return this.forgeDecoy(a, f, o);
    this.forgePattern(a, f, cast, o);
    if (f.trick !== 'clone') return;
    // ghost clones on an arc beside and behind you copy the attack a moment later
    const nc = f.clones || 2;
    for (let i = 0; i < nc; i++) {
      const th = nc === 1 ? 1.6 : -1.6 + 3.2 * i / (nc - 1), rad = 2.3 + (nc > 4 ? (i % 2) * 1.3 : 0), lat = Math.sin(th) * rad, back = Math.max(0.4, Math.cos(th) * rad * 0.8);
      const x = c.x + fz * lat - fx * back, z = c.z - fx * lat - fz * back, g = this.groundAt(x, c.y + 1, z, 4), feet = g ?? o.feet;
      const cl = { ...o, x, z, y: feet + CTRL_FOOT + 0.4, feet, self: false, off: [x - c.x, z - c.z] };
      if (step === 0) this.fx('fclone', a.id, x - c.x, z - c.z, (f.combo || 1) * 0.4 + 1.1, f.color);
      this.forgeQ.push({ t: this.t + 0.2, fn: () => this.forgePattern(a, f, cast, cl) });
    }
  }
  // where a strike / vortex lands: where you aim (clones: beside it)
  forgeTarget(a, f, o) {
    const [x, y, z] = this.forgePoint(a, Math.max(f.range, 12));
    if (!o.off) return [x, y, z];
    const gx = x + o.off[0], gz = z + o.off[1], g = this.groundAt(gx, y + 2, gz, 8);
    return [gx, g ?? y, gz];
  }
  // the pattern: the attack copied in several directions or spots
  forgePattern(a, f, cast, o) {
    const P = f.pattern, sh = f.shape, R = f.radius, small = Math.max(1.6, R * 0.6);
    if (!P) return f.count > 1 && sh !== 'orbit' && sh !== 'trap' ? this.forgeMulti(a, f, cast, o) : this.forgeShot(a, f, cast, o);
    const later = (d, fn) => { if (d > 0) this.forgeQ.push({ t: this.t + d, fn }); else fn(); };
    // a small blast at a spot: strikes (and rain) fall from the sky, vortexes swirl, the rest burst
    const blast = (x, z, r, y0) => {
      const y1 = y0 ?? o.feet, g = this.groundAt(x, y1 + 2.5, z, 9), y = g ?? y1;
      if (sh === 'strike' || P === 'rain') this.forgeStrike(a, f, cast, x, y, z, r);
      else if (sh === 'vortex') { this.zones.push({ a, f, cast, x, y, z, r, end: this.t + 2.2 }); this.fx('forgezone', x, y, z, r, 2.2, f.color, a.id); }
      else this.forgeBlast(a, f, cast, x, y, z, r, 'ring');
    };
    if (P === 'fan' || P === 'cross' || P === 'star' || P === 'spiral') {
      let n = P === 'fan' ? f.count || 3 : P === 'cross' ? 4 : P === 'spiral' ? f.count || 8 : 8; if (sh === 'vortex') n = Math.min(n, 4);
      const T = sh === 'strike' || sh === 'vortex' ? this.forgeTarget(a, f, o) : null;
      for (let i = 0; i < n; i++) {
        const ang = P === 'fan' ? (i - (n - 1) / 2) * (n > 3 ? 1.35 / (n - 1) : 0.45) : i / n * Math.PI * 2, cs = Math.cos(ang), sn = Math.sin(ang);
        const rx = o.fx * cs + o.fz * sn, rz = -o.fx * sn + o.fz * cs;
        later(P === 'spiral' ? i * 0.08 : 0, () => {
          if (sh === 'ring') blast(o.x + rx * R * 0.9, o.z + rz * R * 0.9, R * 0.6);
          else if (T) blast(T[0] + rx * R * 0.5, T[2] + rz * R * 0.5, R * 0.6, T[1]); // around the aim point, overlapping in the middle
          else this.forgeShot(a, f, cast, ang === 0 ? o : { ...o, fx: rx, fz: rz, dx: rx, dy: 0, dz: rz, self: false });
        });
      }
    } else if (P === 'rain') {
      const T = this.forgeTarget(a, f, o);
      for (let i = 0, nr = f.count || 5; i < nr; i++) { const an = this.rng() * 6.28, d = i ? R * (0.6 + this.rng()) : 0; later(i * 0.15, () => blast(T[0] + Math.cos(an) * d, T[2] + Math.sin(an) * d, small, T[1])); }
    } else if (P === 'line') {
      const st = Math.max(2, R * 0.8);
      for (let i = 0, nl = f.count || 4; i < nl; i++) { const d = 1.8 + i * st; later(i * 0.12, () => blast(o.x + o.fx * d, o.z + o.fz * d, small)); }
    } else if (P === 'surround') {
      const T = this.forgeTarget(a, f, o);
      for (let i = 0, ns = f.count || 6; i < ns; i++) { const an = i / ns * 6.28; later(i * 0.06, () => blast(T[0] + Math.cos(an) * R * 0.5, T[2] + Math.sin(an) * R * 0.5, Math.max(1.6, R * 0.6), T[1])); }
    }
  }
  // an amount with no pattern ("5 lightning", "3 fireballs"): copies of the attack, spread out the way that suits its shape
  forgeMulti(a, f, cast, o) {
    const n = f.count, sh = f.shape, R = f.radius, later = (d, fn) => { if (d > 0) this.forgeQ.push({ t: this.t + d, fn }); else fn(); };
    if (sh === 'strike' || sh === 'vortex') {
      // around the aim point: the first one right on it
      const T = this.forgeTarget(a, f, o), m = sh === 'vortex' ? Math.min(n, 4) : n, a0 = this.rng() * 6.28;
      for (let i = 0; i < m; i++) {
        const an = a0 + i / Math.max(1, m - 1) * 6.28, d = i ? R * (0.75 + this.rng() * 0.5) : 0, x = T[0] + Math.cos(an) * d, z = T[2] + Math.sin(an) * d;
        const g = this.groundAt(x, T[1] + 2.5, z, 9), y = g ?? T[1];
        later(i * 0.13, () => {
          if (sh === 'strike') this.forgeStrike(a, f, cast, x, y, z, R * 0.8);
          else { this.zones.push({ a, f, cast, x, y, z, r: R * 0.65, end: this.t + 2.2 }); this.fx('forgezone', x, y, z, R * 0.65, 2.2, f.color, a.id); }
        });
      }
    } else if (sh === 'beam' || sh === 'projectile') {
      // a fan of beams, or a volley of shots that spread out (homing ones curve back in)
      const step = sh === 'beam' ? 0.2 : 0.24;
      for (let i = 0; i < n; i++) {
        const ang = (i - (n - 1) / 2) * step, cs = Math.cos(ang), sn = Math.sin(ang);
        const o2 = { ...o, fx: o.fx * cs + o.fz * sn, fz: -o.fx * sn + o.fz * cs, dx: o.dx * cs + o.dz * sn, dz: -o.dx * sn + o.dz * cs, spread: ang };
        later(sh === 'projectile' ? i * 0.07 : 0, () => this.forgeShot(a, f, cast, o2));
      }
    } else {
      // a burst, cone or dash: again and again from wherever you are now
      for (let i = 0; i < n; i++) later(i * (sh === 'dash' ? 0.45 : 0.3), () => {
        if (!o.self) return this.forgeShot(a, f, cast, o);
        if (a.state !== 'stand') return;
        const c = a.ctrl.position, yaw = a.bot ? a.yaw : a.input.yaw, [dx, dy, dz] = this.aimDir(a);
        if (i && FANIM_RE[f.anim]) a.fanim = { k: f.anim, t0: this.t, dur: FANIM[f.anim].dur, alt: i & 1 };
        this.forgeShot(a, f, cast, { ...o, x: c.x, y: c.y + 0.4, z: c.z, feet: c.y - CTRL_FOOT, fx: Math.sin(yaw), fz: Math.cos(yaw), dx, dy, dz });
      });
    }
  }
  // one shot of the attack's own shape from o (you or a clone)
  forgeShot(a, f, cast, o) {
    const R = f.radius, dmg = f.power * (f.elem === 'earth' ? 3 : 1.8), { x: ox, y: oy, z: oz, fx, fz } = o;
    if (f.shape === 'ring') this.forgeBlast(a, f, cast, ox, o.feet, oz, R, 'ring');
    else if (f.shape === 'cone') {
      for (const t of this.actors) {
        if (t === a || (t.state !== 'stand' && t.state !== 'rag') || t.heldBy) continue;
        const p = this.chestPos(t), ex = p.x - ox, ez = p.z - oz, hd = Math.hypot(ex, ez);
        if (hd < R && Math.abs(p.y - oy) < 2.5 && (hd < 0.6 || (ex * fx + ez * fz) / hd > 0.55)) this.forgeHit(a, t, f, ox, oz, fx, fz, cast);
      }
      this.forgeObjs(a, f, ox, oy, oz, R, fx, fz, 0.55);
      this.blastBreak(ox + fx * R * 0.5, oy, oz + fz * R * 0.5, R * 0.5, dmg, a.id, 0.4);
      this.fx('forge', 'cone', a.id, ox, oy, oz, ox + fx * R, oy, oz + fz * R, R, f.color, fe(f));
      if (f.boom) this.forgeBlast(a, f, cast, ox + fx * R * 0.6, o.feet, oz + fz * R * 0.6, 2.6, 'boom');
    } else if (f.shape === 'beam' || (f.shape === 'dash' && !o.self)) {
      // a piercing line until it meets a wall (a clone's or a sideways dash is a ghostly rush along the line)
      const ghost = f.shape === 'dash', w = ghost ? R + 0.4 : R, dx = ghost ? fx : o.dx, dy = ghost ? 0 : o.dy, dz = ghost ? fz : o.dz;
      rf.set(ox, oy, oz); rt.set(ox + dx * f.range, oy + dy * f.range, oz + dz * f.range); ray.reset();
      this.world.raycastClosest(rf, rt, { collisionFilterMask: G.STATIC, skipBackfaces: true }, ray);
      const L = ray.hasHit ? ray.distance : f.range;
      for (const t of this.actors) {
        if (t === a || (t.state !== 'stand' && t.state !== 'rag') || t.heldBy) continue;
        const p = this.chestPos(t), vx = p.x - ox, vy = p.y - oy, vz = p.z - oz, k = vx * dx + vy * dy + vz * dz;
        if (k > 0.3 && k < L && Math.hypot(vx - dx * k, vy - dy * k, vz - dz * k) < w) this.forgeHit(a, t, f, ox, oz, dx, dz, cast);
      }
      const ex = ox + dx * L, ey = oy + dy * L, ez = oz + dz * L;
      this.blastBreak(ex, ey, ez, 1.6, dmg, a.id, 0.4);
      this.fx('forge', ghost ? 'dash' : 'beam', a.id, ox, oy, oz, ex, ey, ez, R, f.color, fe(f));
      if (f.boom) { const g = this.groundAt(ex, ey + 0.5, ez, 4); this.forgeBlast(a, f, cast, ex, g ?? ey - 1, ez, 3, 'boom'); }
    } else if (f.shape === 'strike') { const [x, y, z] = this.forgeTarget(a, f, o); this.forgeStrike(a, f, cast, x, y, z, R); }
    else if (f.shape === 'dash') {
      a.dashT = f.range / 24; a.fdash = { f, cast, hit: new Set() }; a.slideT = 0;
      a.ctrl.velocity.set(fx * 24, Math.max(a.ctrl.velocity.y, 3), fz * 24);
      if (f.boom) this.forgeQ.push({ t: this.t + a.dashT + 0.05, fn: () => { if (a.state === 'stand') { const p = a.ctrl.position; this.forgeBlast(a, f, cast, p.x, p.y - CTRL_FOOT, p.z, 3, 'boom'); } } });
      this.fx('forge', 'dash', a.id, ox, oy, oz, ox + fx * f.range, oy, oz + fz * f.range, R, f.color, fe(f));
    } else if (f.shape === 'vortex') {
      const [x, y, z] = this.forgeTarget(a, f, o);
      this.zones.push({ a, f, cast, x, y, z, r: R, end: this.t + 2.5 });
      this.fx('forgezone', x, y, z, R, 2.5, f.color, a.id);
    } else if (f.shape === 'projectile') this.forgeLaunch(a, f, cast, o);
    else if (f.shape === 'orbit') this.forgeOrbit(a, f, cast, o);
    else if (f.shape === 'trap') this.forgeTraps(a, f, cast, o);
  }
  // a round blast on the ground at x,y,z (kind 'ring' bursts, 'strike' comes down from the sky)
  forgeBlast(a, f, cast, x, y, z, r, kind, skip = null) {
    const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw), sk = kind === 'strike', bm = !!f.boom || kind === 'boom';
    for (const t of this.actors) { if (t === a || t === skip || (t.state !== 'stand' && t.state !== 'rag') || t.heldBy) continue; const p = this.chestPos(t); if (Math.hypot(p.x - x, p.z - z) < r && p.y > y - 1.5 && p.y < y + 4) this.forgeHit(a, t, f, x, z, fx, fz, cast); }
    this.forgeObjs(a, f, x, y + 0.5, z, r, fx, fz, null);
    this.blastBreak(x, y + 0.4, z, r, f.power * (f.elem === 'earth' ? (sk ? 3.5 : 3) : (sk ? 2.2 : 1.8)) * (bm ? 1.6 : kind === 'pop' ? 0.6 : 1), a.id, sk ? 0.5 : 0.4);
    this.fx('forge', kind, a.id, x, y + (sk ? 0 : 0.15), z, x, y + (sk ? 8 : 0.5), z, r, f.color, fe(f));
    if (bm && kind !== 'pop') this.fx('boom', x, y + 0.4, z, Math.min(1.3, 0.5 + r * 0.18), 0);
  }
  // a strike: a warning ring, then it lands
  forgeStrike(a, f, cast, x, y, z, r) {
    this.fx('forgewarn', x, y + 0.1, z, r, f.color);
    this.forgeQ.push({ t: this.t + 0.65, fn: () => this.forgeBlast(a, f, cast, x, y, z, r, 'strike') });
  }
  // decoy: you turn invisible and a fake you stays behind. It blows up when someone comes close (or after 3 s)
  forgeDecoy(a, f, o) {
    a.hideT = 2.6;
    this.decoys.push({ a, f, x: o.x, y: o.feet, z: o.z, arm: this.t + 0.35, end: this.t + 3.2 });
    this.fx('fdecoy', a.id, o.x, o.feet, o.z, 3.2);
  }
  forgeUpdate(dt) {
    for (let i = this.forgeQ.length - 1; i >= 0; i--) {
      const q = this.forgeQ[i]; if (this.t < q.t) continue;
      if (q.land && !q.land.grounded && this.t < q.until && q.land.state === 'stand') continue; // still in the air
      this.forgeQ.splice(i, 1);
      q.fn();
    }
    for (let i = this.decoys.length - 1; i >= 0; i--) {
      const d = this.decoys[i]; let go = this.t >= d.end;
      if (!go && this.t >= d.arm) for (const o of this.actors) {
        if (o === d.a || (o.state !== 'stand' && o.state !== 'rag')) continue;
        const p = this.chestPos(o); if (Math.hypot(p.x - d.x, p.z - d.z) < 1.9 && p.y > d.y - 1 && p.y < d.y + 3) { go = true; break; }
      }
      if (!go) continue;
      this.decoys.splice(i, 1);
      const { a, f, x, y, z } = d, cast = { hits: new Map() };
      this.fx('fdecoyend', a.id, x, y, z, f.color);
      if (f.shape === 'vortex') { this.zones.push({ a, f, cast, x, y, z, r: f.radius, end: this.t + 2 }); this.fx('forgezone', x, y, z, f.radius, 2, f.color, a.id); }
      else this.forgeBlast(a, f, cast, x, y, z, Math.max(f.radius * 0.85, 3.2), f.shape === 'strike' ? 'strike' : 'ring');
    }
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const zn = this.zones[i], { a, f, x, y, z } = zn, R = zn.r ?? f.radius;
      const done = this.t >= zn.end;
      for (const o of this.actors) {
        if (o === a || (o.state !== 'stand' && o.state !== 'rag') || o.heldBy) continue;
        const p = this.chestPos(o), ex = x - p.x, ez = z - p.z, d = Math.hypot(ex, ez);
        if (d > R || p.y < y - 2 || p.y > y + 5) continue;
        if (done) { this.forgeHit(a, o, f, x, z, 0, 1, zn.cast); continue; }
        // while it lasts: drag everyone toward the middle and swirl them
        const k = (1 - d / R * 0.5) * (o.shieldT > 0 ? 0.3 : 1), nx = d > 0.1 ? ex / d : 0, nz = d > 0.1 ? ez / d : 0;
        if (o.state === 'stand') { o.blowX += (nx * 7 - nz * 3) * k; o.blowZ += (nz * 7 + nx * 3) * k; }
        else for (const q of o.parts) { q.velocity.x += (nx * 14 - nz * 6) * k * dt; q.velocity.z += (nz * 14 + nx * 6) * k * dt; q.velocity.y += 8 * k * dt; }
        if (o.prot <= 0) o.lastHit = { by: a.id, t: this.t };
      }
      if (done) { this.zones.splice(i, 1); this.forgeObjs(a, f, x, y + 0.5, z, R, 0, 1, null); this.blastBreak(x, y + 0.5, z, R, f.power * 1.5, a.id, 0.4); this.fx('forge', 'ring', a.id, x, y + 0.15, z, x, y, z, R, f.color, fe(f)); }
    }
    if (this.projs.length) this.projUpdate(dt);
    if (this.orbits.length) this.orbitUpdate();
    if (this.traps.length) this.trapUpdate();
  }
  // ---- forged projectiles, orbiting pieces and mines
  forgeOk(a, o) { return o !== a && (o.state === 'stand' || o.state === 'rag') && !o.heldBy && !o.out && !(o.hideT > 0); }
  // who a homing shot goes after: whoever is close and most in front of you (bots: their target)
  forgeSeek(a, x, z, dx, dz) {
    if (a.bot && a.ai?.target && this.forgeOk(a, a.ai.target)) return a.ai.target;
    let best = null, bs = 1e9;
    for (const o of this.actors) {
      if (!this.forgeOk(a, o)) continue;
      const p = this.chestPos(o), ex = p.x - x, ez = p.z - z, d = Math.hypot(ex, ez); if (d > 28 || d < 0.4) continue;
      const dot = (ex * dx + ez * dz) / d; if (dot < -0.1) continue;
      const sc = d * (1.7 - dot); if (sc < bs) { bs = sc; best = o; }
    }
    return best;
  }
  // a projectile: an orb of the element, or the weapon itself (spinning). Homing ones turn toward their target,
  // a boomerang turns back toward you halfway and flies through people both ways
  forgeLaunch(a, f, cast, o) {
    if (this.projs.length >= 40) return;
    const W = f.thrown ? f.weapon : '', sp = 17 * (W && WEAPONS[W] ? WEAPONS[W].m[3] : 1) * (f.homing ? 0.9 : 1);
    const x = o.x + o.fx * 0.55, y = o.y + 0.2, z = o.z + o.fz * 0.55;
    let dx = o.dx, dy = o.dy, dz = o.dz;
    // bots throw straight at their target (a person aims with the camera)
    if (a.bot && a.ai?.target && this.forgeOk(a, a.ai.target) && !o.spread) { const q = this.chestPos(a.ai.target); dx = q.x - x; dy = q.y - y; dz = q.z - z; }
    if (f.ret) dy = 0; // a boomerang flies level, so it doesn't dig into the floor before it turns
    const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
    const tgt = f.homing ? this.forgeSeek(a, x, z, o.fx, o.fz) : null;
    const life = f.ret ? 2 * f.range / sp + 1.6 : f.range / sp + (f.homing ? 1.1 : 0.15);
    const pr = { id: (++this.fid) & 0xffff, a, f, cast, x, y, z, vx: dx * sp, vy: dy * sp, vz: dz * sp, sp, tgt, t: 0, life, back: false, hitSet: null };
    this.projs.push(pr);
    this.fx('fproj', pr.id, a.id, x, y, z, pr.vx, pr.vy, pr.vz, tgt ? tgt.id : -1, f.homing ? 3.2 : 0, life, W || '', f.color, fe(f), f.ret ? 1 : 0, f.boom ? 1 : 0);
  }
  projUpdate(dt) {
    for (let i = this.projs.length - 1; i >= 0; i--) {
      const pr = this.projs[i], { a, f } = pr; pr.t += dt;
      if (f.ret && !pr.back && pr.t > (pr.life - 1.6) / 2) pr.back = true; // out to its range, then back
      const tg = pr.back ? (a.state === 'stand' || a.state === 'rag' ? a : null) : f.homing && pr.tgt && this.forgeOk(a, pr.tgt) ? pr.tgt : null;
      if (tg) {
        const q = this.chestPos(tg), ex = q.x - pr.x, ey = q.y - pr.y, ez = q.z - pr.z, d = Math.hypot(ex, ey, ez) || 1;
        if (pr.back && d < 1.3) { this.projs.splice(i, 1); this.fx('fprojend', pr.id, pr.x, pr.y, pr.z, 2); continue; } // caught it
        [pr.vx, pr.vy, pr.vz] = steerVec(pr.vx, pr.vy, pr.vz, ex, ey, ez, (pr.back ? 5 : 3.2) * dt * (pr.t < 0.12 ? 0.3 : 1));
      }
      const nx = pr.x + pr.vx * dt, ny = pr.y + pr.vy * dt, nz = pr.z + pr.vz * dt;
      // into a wall or the floor
      rf.set(pr.x, pr.y, pr.z); rt.set(nx, ny, nz); ray.reset();
      this.world.raycastClosest(rf, rt, { collisionFilterMask: G.STATIC, skipBackfaces: true }, ray);
      if (ray.hasHit) {
        const h = ray.hitPointWorld, sp = pr.sp; this.projs.splice(i, 1);
        this.forgeImpact(pr, h.x - pr.vx / sp * 0.25, h.y + 0.1, h.z - pr.vz / sp * 0.25, null); continue;
      }
      pr.x = nx; pr.y = ny; pr.z = nz;
      let hit = null;
      for (const o of this.actors) {
        if (o === a || !(o.state === 'stand' || o.state === 'rag') || o.heldBy || pr.hitSet?.has(o)) continue;
        const q = this.chestPos(o); if (Math.hypot(q.x - nx, q.z - nz) < 0.85 && Math.abs(q.y - ny) < 1.1) { hit = o; break; }
      }
      if (hit) {
        if (f.ret) { (pr.hitSet ||= new Set()).add(hit); this.forgeImpact(pr, nx, ny, nz, hit, true); continue; } // a boomerang keeps going
        this.projs.splice(i, 1); this.forgeImpact(pr, nx, ny, nz, hit); continue;
      }
      if (pr.t > pr.life || ny < -60) { this.projs.splice(i, 1); this.forgeImpact(pr, nx, ny, nz, null, false, true); }
    }
  }
  // where a projectile lands: the direct hit, then a splash (a big one if it's explosive), and lightning from the sky
  forgeImpact(pr, x, y, z, hit, through = false, fizzle = false) {
    const { a, f, cast } = pr, dx = pr.vx / pr.sp, dz = pr.vz / pr.sp;
    if (hit) this.forgeHit(a, hit, f, x - dx, z - dz, dx, dz, cast);
    if (through) return;
    this.fx('fprojend', pr.id, x, y, z, hit ? 1 : 0);
    if (fizzle && !f.boom) return;
    const g = this.groundAt(x, y + 0.5, z, 3.5), gy = g ?? y - 1.1;
    this.forgeBlast(a, f, cast, x, gy, z, f.boom ? Math.max(3, f.radius * 2.2) : f.radius, f.boom ? 'boom' : 'pop', hit);
    if (f.elem === 'lightning' || f.elems?.includes('lightning')) this.fx('fbolt', x, gy, z, '#fff3a0');
  }
  // pieces (weapons or orbs) circling you: anyone they brush gets hit, at most every half second
  forgeOrbit(a, f, cast, o) {
    if (this.orbits.filter(x => x.a === a).length >= 3) return;
    const n = f.count || 3, dur = o.self ? 3.5 : 2, ang = this.rng() * 6.28, off = o.off || null;
    this.orbits.push({ a, f, cast, n, r: f.radius, t0: this.t, end: this.t + dur, ang, off, hitT: new Map() });
    this.fx('forbit', a.id, n, f.radius, dur, ang, f.weapon || '', f.color, fe(f), off ? off[0] : 0, off ? off[1] : 0);
  }
  orbitUpdate() {
    for (let i = this.orbits.length - 1; i >= 0; i--) {
      const ob = this.orbits[i], { a, f, n } = ob, c = a.ctrl.position;
      const cx = c.x + (ob.off ? ob.off[0] : 0), cz = c.z + (ob.off ? ob.off[1] : 0), cy = c.y + 0.3, th = ob.ang + (this.t - ob.t0) * ORBIT_W;
      if (a.state !== 'stand' || this.t >= ob.end) {
        this.orbits.splice(i, 1);
        if (a.state !== 'stand') this.fx('forbitend', a.id);
        // explosive ones go off where each piece is
        else if (f.boom) for (let k = 0; k < Math.min(n, 4); k++) { const pa = th + k * 6.2832 / Math.min(n, 4), x = cx + Math.cos(pa) * ob.r, z = cz + Math.sin(pa) * ob.r, g = this.groundAt(x, cy + 1, z, 5); this.forgeBlast(a, f, ob.cast, x, g ?? cy - 1, z, 2, 'boom'); }
        continue;
      }
      for (const o of this.actors) {
        if (o === a || !(o.state === 'stand' || o.state === 'rag') || o.heldBy || (ob.hitT.get(o) || 0) > this.t) continue;
        const q = this.chestPos(o); if (Math.abs(q.y - cy) > 1.4) continue;
        const ex = q.x - cx, ez = q.z - cz, d = Math.hypot(ex, ez); if (d > ob.r + 1 || d < ob.r - 1) continue;
        const an = Math.atan2(ez, ex);
        for (let k = 0; k < n; k++) {
          const pa = th + k * 6.2832 / n, diff = Math.abs((((an - pa) % 6.2832) + 9.4248) % 6.2832 - 3.1416);
          if (diff * ob.r < 0.95) { ob.hitT.set(o, this.t + 0.5); this.forgeHit(a, o, f, cx, cz, -Math.sin(pa), Math.cos(pa), ob.cast); break; }
        }
      }
    }
  }
  // mines: dropped where you aim (several in a row across), armed after a moment, they go off when someone steps close
  forgeTraps(a, f, cast, o) {
    const n = f.count || 1, T = this.forgeTarget(a, f, o);
    for (let k = 0; k < n; k++) {
      const sd = (k - (n - 1) / 2) * 2.4, x = T[0] + o.fz * sd, z = T[2] - o.fx * sd, g = this.groundAt(x, T[1] + 2.5, z, 8); if (g == null) continue;
      const mine = this.traps.filter(m => m.a === a); if (mine.length >= 8) this.trapEnd(mine[0], false);
      if (this.traps.length >= 32) this.trapEnd(this.traps[0], false);
      const m = { id: (++this.fid) & 0xffff, a, f, cast, x, y: g, z, r: f.radius, arm: this.t + 0.7 + k * 0.08, end: this.t + 10 };
      this.traps.push(m); this.fx('ftrap', m.id, a.id, x, g, z, m.r, f.color, fe(f), f.weapon || '');
    }
  }
  trapEnd(m, boom) {
    const i = this.traps.indexOf(m); if (i < 0) return; this.traps.splice(i, 1);
    this.fx('ftrapend', m.id, boom ? 1 : 0);
    if (boom) this.forgeBlast(m.a, m.f, m.cast, m.x, m.y, m.z, m.r * (m.f.boom ? 1.3 : 1), 'ring');
  }
  trapUpdate() {
    for (const m of [...this.traps]) {
      if (this.t >= m.end) { this.trapEnd(m, false); continue; }
      if (this.t < m.arm) continue;
      for (const o of this.actors) {
        if (o === m.a || !(o.state === 'stand' || o.state === 'rag')) continue;
        const q = this.chestPos(o); if (Math.hypot(q.x - m.x, q.z - m.z) < Math.max(1.3, m.r * 0.55) && q.y > m.y - 1 && q.y < m.y + 3) { this.trapEnd(m, true); break; }
      }
    }
  }
  // one custom hit on one person: direction from the effect, extras from the element
  forgeHit(a, o, f, ox, oz, dx, dz, cast) {
    // one use can hit the same person at most 3 times, each hit weaker (so clones, combos and patterns don't stack up)
    let km = 1;
    if (cast) { const n = cast.hits.get(o) || 0; if (n >= 3) return; cast.hits.set(o, n + 1); km = 0.6 ** n; }
    const P = km * f.power * (1 + 0.1 * this.up(a, 'str')) * (a.rageT > 0 ? 1.15 : 1) * (a.bot ? (BOT_LEVELS[this.host.botLevel] || BOT_LEVELS.normal).power : 1);
    const p = this.chestPos(o);
    let hx = p.x - ox, hz = p.z - oz; const hl = Math.hypot(hx, hz);
    if (hl < 0.3) { hx = dx; hz = dz; } else { hx /= hl; hz /= hl; }
    let vx, vy, vz;
    if (f.eff === 'pull') { const sp = Math.min(P * 0.8, 3 + hl * 2.2); vx = -hx * sp; vy = 6.5; vz = -hz * sp; }
    else if (f.eff === 'launch') { vx = hx * P * 0.3; vy = P * 1.02; vz = hz * P * 0.3; }
    else if (f.eff === 'spin') { vx = (-hz * 0.8 + hx * 0.35) * P; vy = 7.5; vz = (hx * 0.8 + hz * 0.35) * P; }
    else { vx = hx * P; vy = 5 + P * 0.22; vz = hz * P; }
    this.knock(o, vx, vy, vz, a.id, f.stun, true);
    const els = f.elems || [], hasEl = (e) => f.elem === e || els.includes(e);
    if (o.state === 'rag' && !(o.shieldT > 0)) {
      if (hasEl('fire')) o.fire = 2.5;
      if (hasEl('ice')) o.frozen = Math.max(o.frozen, f.elem === 'ice' ? 1.1 : 0.8);
      if (f.eff === 'spin') for (const q of o.parts) q.angularVelocity.set(0, 14, 0);
      if (hasEl('silly') && this.objs.length < 56 && this.rng() < 0.6) { const b = this.spawnObj(this.rng() < 0.5 ? 'banana' : 'duck', p.x, p.y + 1.5, p.z, 0, 3, 0, { life: 12 }); b.thrower = a.id; b.thrownT = this.t; }
    }
    this.fx('forgehit', p.x, p.y, p.z, f.color, fe(f));
    // lightning that comes along with a weapon, an orbit, a mine or as an extra: a bolt from the sky on whoever got hit
    if (hasEl('lightning') && f.shape !== 'projectile' && (els.includes('lightning') || f.weapon || f.shape === 'orbit' || f.shape === 'trap')) { const g = this.groundAt(p.x, p.y, p.z, 4); this.fx('fbolt', p.x, g ?? p.y - 1, p.z, '#fff3a0'); }
  }
  forgeObjs(a, f, x, y, z, r, fx, fz, cone) {
    for (const ob of this.objs) {
      if (ob.heldBy || ob.dead) continue;
      const p = ob.body.position, ex = p.x - x, ez = p.z - z, d = Math.hypot(ex, ez);
      if (d > r || Math.abs(p.y - y) > 3 || (cone != null && d > 0.6 && (ex * fx + ez * fz) / d < cone)) continue;
      const mf = clamp(Math.sqrt(12 / OBJ[ob.type].mass), 0.3, 1.5), nx = d > 0.1 ? ex / d : fx, nz = d > 0.1 ? ez / d : fz, s = f.eff === 'pull' ? -0.6 : 1;
      ob.body.velocity.set(ob.body.velocity.x + nx * f.power * mf * s, ob.body.velocity.y + (f.eff === 'launch' ? 14 : 6) * mf, ob.body.velocity.z + nz * f.power * mf * s);
      ob.body.wakeUp(); ob.thrower = a.id; ob.thrownT = this.t; ob.armed = true;
    }
  }
  // freeze ray: whoever you aim at turns to ice for a moment
  freezeRay(a) {
    a.cd.freeze = 7;
    const [dx, dy, dz] = this.aimDir(a), c = a.ctrl.position, ox = c.x, oy = c.y + 0.5, oz = c.z, R = 22;
    let best = null, bd = R;
    for (const o of this.actors) {
      if (o === a || (o.state !== 'stand' && o.state !== 'rag') || o.heldBy || o.prot > 0) continue;
      const p = this.chestPos(o), vx = p.x - ox, vy = p.y - oy, vz = p.z - oz, t = vx * dx + vy * dy + vz * dz;
      if (t < 0.5 || t > bd) continue;
      if (Math.hypot(vx - dx * t, vy - dy * t, vz - dz * t) < 1.0 + t * 0.05) { bd = t; best = o; }
    }
    rf.set(ox, oy, oz); rt.set(ox + dx * R, oy + dy * R, oz + dz * R); ray.reset();
    this.world.raycastClosest(rf, rt, { collisionFilterMask: G.STATIC, skipBackfaces: true }, ray);
    if (best && (!ray.hasHit || bd < ray.distance)) {
      const p = this.chestPos(best);
      if (best.shieldT > 0) { this.fx('freeze', ox, oy, oz, p.x, p.y, p.z, 0); this.fx('shieldhit', p.x, p.y, p.z); return; }
      if (best.state === 'stand') this.ragdollify(best, dx * 3, 1.5, dz * 3, 2.4);
      else best.stun = Math.max(best.stun, 2.4);
      best.frozen = 2.4; best.lastHit = { by: a.id, t: this.t };
      this.fx('freeze', ox, oy, oz, p.x, p.y, p.z, 1);
    } else {
      const d = ray.hasHit ? ray.distance : 16;
      this.fx('freeze', ox, oy, oz, ox + dx * d, oy + dy * d, oz + dz * d, 2);
    }
  }
  // leaf blower: a cone of wind that shoves people and things away
  blowAt(a, dt) {
    const yaw = a.bot ? a.yaw : a.input.yaw, fx = Math.sin(yaw), fz = Math.cos(yaw), c = a.ctrl.position, R = 8.5;
    for (const o of this.actors) {
      if (o === a || (o.state !== 'stand' && o.state !== 'rag') || o.heldBy) continue;
      const p = this.chestPos(o), dx = p.x - c.x, dz = p.z - c.z, hd = Math.hypot(dx, dz);
      if (hd > R || hd < 0.01 || Math.abs(p.y - c.y) > 2.5 || (dx * fx + dz * fz) / hd < 0.72) continue;
      const k = (1 - hd / R * 0.6) * (o.shieldT > 0 ? 0.3 : 1) * (1 - 0.06 * this.up(o, 'wt')), sp = 12 * k;
      if (o.state === 'stand') { o.blowX += fx * sp; o.blowZ += fz * sp; }
      else for (const q of o.parts) { q.velocity.x += fx * sp * 2.2 * dt; q.velocity.z += fz * sp * 2.2 * dt; q.velocity.y += sp * 0.4 * dt; }
      if (o.prot <= 0) o.lastHit = { by: a.id, t: this.t };
      if (o.fire > 0) o.fire = 0; // blows the flames out
    }
    for (const ob of this.objs) {
      if (ob.heldBy || ob.dead) continue;
      const p = ob.body.position, dx = p.x - c.x, dz = p.z - c.z, hd = Math.hypot(dx, dz);
      if (hd > R || hd < 0.01 || Math.abs(p.y - c.y) > 2.5 || (dx * fx + dz * fz) / hd < 0.72) continue;
      const mf = clamp(Math.sqrt(12 / OBJ[ob.type].mass), 0.2, 1.6), sp = 30 * (1 - hd / R * 0.6) * mf * dt;
      ob.body.velocity.x += fx * sp; ob.body.velocity.z += fz * sp; ob.body.velocity.y += sp * 0.25; ob.body.wakeUp();
      ob.thrower = a.id; ob.thrownT = this.t;
    }
  }
  clap(a, c) {
    a.cd.clap = 4.5; a.clapT = 0.3;
    const p = a.ctrl.position, r = 3 + 3.2 * c, pw = (10 + 11 * c) * (1 + 0.15 * this.up(a, 'str'));
    this.shockwave(a, p.x, p.y, p.z, r, pw);
    this.fx('clap', p.x, p.y + 0.4, p.z, r);
  }
  shockwave(a, x, y, z, r, pw, skip = null, byId = a ? a.id : null) {
    this.blastBreak(x, y, z, r * 1.2, pw * 2.3, byId, 0.4);
    for (const o of this.actors) {
      if (o === a || o === skip || o.state === 'dead' || o.state === 'fin' || o.heldBy) continue;
      const p = this.chestPos(o), dx = p.x - x, dz = p.z - z, d = Math.hypot(dx, p.y - y, dz);
      if (d > r) continue;
      const f = 1 - (d / r) * 0.5, hd = Math.max(0.01, Math.hypot(dx, dz));
      this.knock(o, dx / hd * pw * f, 6 + 4 * f, dz / hd * pw * f, byId, 1.6, true);
    }
    for (const ob of this.objs) {
      if (ob.heldBy || ob.dead) continue;
      const p = ob.body.position, dx = p.x - x, dz = p.z - z, d = Math.hypot(dx, p.y - y, dz);
      if (d > r) continue;
      const hd = Math.max(0.01, Math.hypot(dx, dz)), mf = clamp(Math.sqrt(12 / OBJ[ob.type].mass), 0.3, 1.5);
      ob.body.velocity.set(ob.body.velocity.x + dx / hd * pw * mf, ob.body.velocity.y + 7 * mf, ob.body.velocity.z + dz / hd * pw * mf);
      ob.body.wakeUp(); ob.thrower = byId; ob.thrownT = this.t; ob.armed = true;
    }
  }

  // knock a player: either a stagger or a full ragdoll
  knock(o, vx, vy, vz, by, stun, force = false) {
    if (o.state === 'dead' || o.state === 'fin' || o.heldBy) return;
    if (o.prot > 0 && by != null) return;
    if (o.prot > 1.4) return; // the first moment after (re)spawning nothing can knock you, not even the map
    if (o.shieldT > 0) {
      // the bubble soaks up most of it and bounces part of the hit back at whoever threw it
      const p = this.chestPos(o);
      if (!this._refl && by != null && by !== o.id) {
        const at = this.actorById(by);
        if (at && at.state === 'stand' && this.dist(at.ctrl.position, p) < 4) { this._refl = true; this.knock(at, -vx * 0.45, 4, -vz * 0.45, o.id, 1.0); this._refl = false; }
      }
      vx *= 0.15; vy *= 0.3; vz *= 0.15; force = false;
      if ((this.tick & 3) === 0) this.fx('shieldhit', p.x, p.y, p.z);
    }
    if (o.frozen > 0 && o.state === 'rag' && Math.hypot(vx, vy, vz) > 8) { o.frozen = 0; o.stun = Math.min(o.stun, 1); const p = o.parts[1].position; this.fx('crack', p.x, p.y, p.z); }
    if (by != null && by !== o.id) o.lastHit = { by, t: this.t };
    const wt = this.up(o, 'wt');
    if (wt) { const f = 1 - 0.06 * wt; vx *= f; vy *= f; vz *= f; }
    const mag = Math.hypot(vx, vy, vz);
    if (o.state === 'stand') {
      const thr = 9 + 2.4 * this.up(o, 'bal');
      if (!force && mag < thr && !o.hang) {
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
    o.chg = null; o.kickT = 0; o.dashT = 0; o.fdash = null; o.poundT = 0; o.slideT = 0; o.hang = null; o.climbT = 0;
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
    o.state = 'rag'; o.stun = stun; o.ragT = 0; o.escape = 0; o.blend = 0; o.lastSp = null;
  }
  updateRag(o, dt) {
    o.ragT += dt;
    if (o.heldBy) {
      if ((o.input.pressed & B.BLINK) && this.has(o, 'blink') && o.cd.blink <= 0) this.blinkFree(o);
      return;
    }
    if (o.cannon) this.cannonCheck(o);
    {
      const v = o.parts[1].velocity, sp = v.length();
      if (o.lastSp != null && o.lastSp - sp > 13 && o.ragT > 0.15) {
        const p = o.parts[1].position, drop = o.lastSp - sp;
        if (this.has(o, 'rubber')) {
          // rubber body: boing off it instead of going splat
          const up = Math.min(13, drop * 0.6);
          for (const q of o.parts) q.velocity.y += up;
          this.fx('boing', p.x, p.y, p.z);
        } else {
          o.stun = Math.max(o.stun, 0.5 + drop * 0.05);
          this.fx('slam', p.x, p.y, p.z, Math.min(2, drop / 12));
        }
      }
      o.lastSp = sp;
    }
    const kip = this.has(o, 'kipup');
    if (o.frozen > 0) { for (const q of o.parts) q.angularVelocity.scale(0.8, q.angularVelocity); }
    else if (o.input.pressed & B.JUMP) o.stun -= kip ? 0.4 : 0.22;
    o.stun -= dt * (1 + 0.1 * this.up(o, 'bal')) * (kip ? 1.7 : 1);
    const w = this.wind;
    if (w && (w.x || w.z)) for (const p of o.parts) { p.velocity.x += w.x * 3 * dt; p.velocity.z += w.z * 3 * dt; }
    // clutch save: hold grab while flying past a ledge to catch it
    if ((o.input.b & B.GRAB) && o.ragT > 0.3 && o.cd.hang <= 0 && (this.tick & 1) && this.tryHangRag(o)) return;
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
    o.state = 'stand'; o.prot = 0.6; o.knockT = 0; o.fire = 0; o.grounded = true; o.fallV = 0; o.hang = null; o.slideT = 0; o.cannon = null; o.frozen = 0;
    if (this.has(o, 'revenge') && o.lastHit && o.lastHit.by !== o.id && this.t - o.lastHit.t < 6 && this.t - (o.rageAt ?? -99) > 10) { o.rageT = 4; o.rageAt = this.t; this.fx('rage', h.x, gy, h.z, o.id); }
  }
  // Human Cannonball: a thrown player blasts everyone nearby when they slam into something
  cannonCheck(o) {
    const c = o.cannon, b = o.parts[1], sp = b.velocity.length();
    if (this.t - c.t > 3) { o.cannon = null; return; }
    if (this.t - c.t > 0.12 && ((c.v > 6 && sp < c.v * 0.5) || (this.t - c.t > 0.3 && sp < 2.5))) {
      o.cannon = null;
      const p = b.position, by = this.actors.find(x => x.id === c.by);
      this.shockwave(by || null, p.x, p.y, p.z, 3.4, 13, o, c.by);
      this.fx('boom', p.x, p.y, p.z, 2.2, 0);
      return;
    }
    c.v = sp;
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
        if (h.imp > d.knockV && b.velocity.length() > d.knockV * 0.85) {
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
        const cb = o.cannon ? 1 : 0; // human cannonballs bowl people over far more easily
        if (h.imp > 6.5 - 3 * cb && b.velocity.length() > 7 - 3 * cb) {
          const v = b.velocity;
          const by = o.thrownBy != null && this.t - o.thrownT < 4 ? o.thrownBy : (o.lastHit && this.t - o.lastHit.t < 4 ? o.lastHit.by : null);
          this.knock(a, v.x * 0.65, 4, v.z * 0.65, by === a.id ? null : by, 1.6, true);
          this.fx('bonk', b.position.x, b.position.y, b.position.z);
        }
      } else if (ud.kind === 'ctrl') {
        // running into someone: the faster player bowls the slower one over
        // (equal speeds head-on just bounce; a sprint into someone slower staggers them; much faster floors them)
        const o = ud.actor; if (a.id > o.id || o.state !== 'stand' || h.imp < 6) continue;
        const va = a.ctrl.velocity, vo = o.ctrl.velocity, sa = Math.hypot(va.x, va.z), so = Math.hypot(vo.x, vo.z);
        if (Math.abs(sa - so) < 4) continue;
        const [hit, by] = sa >= so ? [o, a] : [a, o];
        const hp = hit.ctrl.position, bp = by.ctrl.position, dx = hp.x - bp.x, dz = hp.z - bp.z, l = Math.max(0.01, Math.hypot(dx, dz));
        const pw = Math.abs(sa - so) * 0.85 + 1;
        this.knock(hit, dx / l * pw, 3, dz / l * pw, by.id, 1.2);
        by.ctrl.velocity.x *= 0.7; by.ctrl.velocity.z *= 0.7;
      } else if (ud.hazard) {
        const p = a.ctrl.position, dx = p.x - b.position.x, dz = p.z - b.position.z, hd = Math.max(0.01, Math.hypot(dx, dz));
        this.knock(a, dx / hd * ud.hazard + b.velocity.x * 0.5, 7, dz / hd * ud.hazard + b.velocity.z * 0.5, null, 2, true);
      }
    }
    const bq = this.boomQ; this.boomQ = [];
    for (const ob of bq) this.explodeObj(ob);
    const dq = this.brkQ; this.brkQ = [];
    for (const [e, dmg, by] of dq) this.damagePiece(e, dmg, by);
    for (let i = this.collapseQ.length - 1; i >= 0; i--) {
      const [e, t] = this.collapseQ[i];
      if (this.t >= t) { this.collapseQ.splice(i, 1); if (!e.dead) this.breakPiece(e); }
    }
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
    // TNT tears up everything; map hazards (meteors, lava bombs) mostly chip the floor so it wears down slowly
    this.blastBreak(x, y, z, r * 1.45, kind === 'tnt' ? 100 : 55, by, kind === 'tnt' ? 1 : 0.45);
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
      const p = ob.body.position, w = this.wind, om = OBJ[ob.type].mass;
      if (w && (w.x || w.z) && om < 10 && !ob.heldBy) { const k = 1.6 / Math.sqrt(om) * dt; ob.body.velocity.x += w.x * k; ob.body.velocity.z += w.z * k; if (Math.abs(w.x) + Math.abs(w.z) > 0.5) ob.body.wakeUp(); }
      if (p.y < ky - 2 || Math.hypot(p.x - c[0], p.z - c[1]) > bound) {
        if (ob.type === 'lavabomb' || ob.type === 'meteor') { this.removeObj(ob); continue; }
        if (p.y < ky + 1 && this.map.cause !== 'fall' && this.map.cause !== 'space') this.fx(this.map.cause === 'lava' ? 'sizzle' : 'splash', p.x, ky, p.z, 0.6);
        if (ob.type === 'bomb') { this.bombLost(ob); continue; }
        this.removeObj(ob); continue;
      }
      if (ob.type === 'banana' && !ob.heldBy) {
        for (const a of this.actors) {
          if (a.state !== 'stand' || this.has(a, 'sticky')) continue;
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
    a.hang = null; a.slideT = 0; a.cannon = null; a.gliding = false;
    if (a.heldBy) { const h = a.heldBy; h.holding = null; a.heldBy = null; }
    const p = a.state === 'stand' ? a.ctrl.position : a.parts[0].position;
    // Second Wind: once per round, a fall just sends you back to a spawn point
    if (!this.lobby && this.phase === 'play' && !a.rebounded && cause !== 'bomb' && this.has(a, 'rebound')) {
      a.rebounded = true;
      this.fx('rebound', p.x, Math.max(p.y, this.map.killY(this.playT)), p.z, a.id);
      this.setCtrl(a, false); this.setRag(a, false);
      a.state = 'dead'; a.respawnT = 0.8; a.lastHit = null;
      return;
    }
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
      case 'bounty': {
        a.respawnT = 2.5;
        const k = kb != null ? this.actorById(kb) : null;
        if (k) {
          const worth = a.id === this.bountyId ? 3 : 1;
          k.score += worth;
          if (worth > 1) { this.announce(`🎯 ${k.info.name} CLAIMED THE BOUNTY!`, '+3 points'); this.bountyId = -1; }
        } else a.score = Math.max(0, a.score - 1);
        break;
      }
      case 'infect': a.respawnT = 2.5; if (!a.zom && this.infStarted) this.infect(a, kb != null ? this.actorById(kb) : null); break;
      default: a.respawnT = 2.5;
    }
  }
  modeUpdate(dt) {
    const pt = this.playT, m = this.modeId;
    const alive = this.alive;
    if (m === 'ffa') {
      if (this.actors.length > 1 && this.actors.filter(a => !a.out && a.state !== 'fin').length <= 1) return this.end(true);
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
    } else if (m === 'bounty') {
      // the unique leader (with at least 2 points) wears the bounty
      let best = null, n = 0;
      for (const a of this.actors) { if (!best || a.score > best.score) { best = a; n = 1; } else if (a.score === best.score) n++; }
      const id = best && n === 1 && best.score >= 2 ? best.id : -1;
      if (id !== this.bountyId) { this.bountyId = id; if (id >= 0) this.announce(`🎯 BOUNTY ON ${best.info.name}!`, 'Knock them off for 3 points'); }
      if (best && best.score >= 15) return this.end();
    } else if (m === 'infect') {
      if (!this.infStarted && pt > 2.5) {
        this.infStarted = true;
        const pool = this.actors.filter(a => !a.out).slice();
        const n = pool.length >= 6 ? 2 : 1;
        for (let i = 0; i < n && pool.length > 1; i++) { const a = pool.splice(Math.floor(this.rng() * pool.length), 1)[0]; this.infect(a, null, true); }
        this.announce('🧟 THE INFECTION HAS STARTED!', 'Zombies: grab people. Humans: survive!');
      }
      if (this.infStarted) {
        const hum = this.actors.filter(a => !a.zom && !a.out), zs = this.actors.filter(a => a.zom);
        for (const a of hum) a.score += dt;
        if (!hum.length) return this.end(true);
        // every zombie left the game: someone else turns
        if (!zs.length && hum.length > 1) this.infect(hum[Math.floor(this.rng() * hum.length)], null, true);
        if (pt > this.timeLimit) { for (const a of hum) a.score += 30; return this.end(); }
      }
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
  infect(o, by, first = false) {
    if (o.zom) return;
    o.zom = true;
    if (o.holding && o.holding.kind === 'p' && o.holding.a.zom) this.release(o, 0, true);
    if (by && by !== o && by.zom) by.score += 8;
    const p = this.chestPos(o), left = this.actors.filter(a => !a.zom && !a.out).length;
    this.fx('infect', p.x, p.y, p.z, o.id, by ? by.id : -1);
    if (!first) this.announce(`🧟 ${o.info.name} WAS INFECTED!`, left === 1 ? 'Only ONE human left!' : left + ' humans left');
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
    const hs = Math.hypot(v.x - a.gVel.x, v.z - a.gVel.z), w = clamp(hs / 8.5, 0, 1);
    if (a.grounded) a.phase += dt * (hs * 1.35 + (hs > 0.5 ? 2 : 0));
    const s = Math.sin(a.phase), c = Math.cos(a.phase);
    T.lean = 0.2 * w; T.roll = 0; T.crouch = 0; T.head = 0; T.twist = 0;
    T.bob = Math.abs(s) * 0.07 * w + (w < 0.1 ? Math.sin(t * 2.2) * 0.012 : 0);
    T.lLx = s * 0.85 * w; T.lRx = -s * 0.85 * w; T.lLz = 0.02; T.lRz = 0.02;
    T.lLk = Math.max(0, c) * 1.1 * w + 0.05; T.lRk = Math.max(0, -c) * 1.1 * w + 0.05;
    T.aLx = -s * 0.75 * w; T.aRx = s * 0.75 * w; T.aLz = T.aRz = 0.12 + Math.sin(t * 2.2) * 0.03; T.aLe = T.aRe = 0.3 + 0.5 * w;
    if (!a.grounded && a.airT > 0.08) {
      T.lLx = -0.7; T.lRx = 0.3; T.lLk = 1.1; T.lRk = 0.5;
      T.aLx = -2.3 + Math.sin(t * 17) * 0.5; T.aRx = -2.3 + Math.cos(t * 15) * 0.5; T.aLz = T.aRz = 0.7; T.aLe = T.aRe = 0.3;
    }
    if (a.gliding) { const fl = Math.sin(t * 9) * 0.12; T.lean = 0.45; T.aLx = T.aRx = -0.2; T.aLz = T.aRz = 1.45 + fl; T.aLe = T.aRe = 0.05; T.lLx = 0.35; T.lRx = 0.25; T.lLk = T.lRk = 0.2; }
    if (a.holding) { T.aLx = T.aRx = a.holding.kind === 'p' ? -2.5 : -1.9; T.aLz = T.aRz = 0.2; T.aLe = T.aRe = 0.2; }
    else if (a.blowOn) { T.aLx = T.aRx = -1.45; T.aLz = T.aRz = 0.05; T.aLe = T.aRe = 0.1; T.lean = -0.15; T.twist = Math.sin(t * 50) * 0.03; }
    else if (a.zom) { T.aLx = -1.55 + Math.sin(t * 3) * 0.12; T.aRx = -1.55 + Math.cos(t * 3) * 0.12; T.aLz = T.aRz = 0.08; T.aLe = T.aRe = 0.15; T.head = 0.25; T.roll = Math.sin(t * 2) * 0.08; }
    if (a.jetOn) { T.lLx = T.lRx = 0.15; T.lLk = T.lRk = 0.1; T.aLz = T.aRz = 0.5; }
    const k = a.chg ? Math.min(1, a.chgT / (a.chg === 'throw' ? 1.1 : a.chg === 'push' ? 0.9 : a.chg === 'kick' ? 0.8 : 1)) : 0;
    if (a.chg === 'throw') {
      const sw = this.has(a, 'swing') && a.holding?.kind === 'p';
      T.aLx = T.aRx = sw ? -1.6 : -2.2 - 1.2 * k; T.lean = sw ? -0.2 : -0.35 * k; T.twist = Math.sin(t * 40) * 0.06 * k;
      if (sw) T.twist = 0;
    } else if (a.chg === 'push') { T.aLx = T.aRx = 0.6 * k; T.aLe = T.aRe = 1.7; T.lean = -0.12 * k; T.crouch = 0.12 * k; T.twist = Math.sin(t * 40) * 0.04 * k; }
    else if (a.chg === 'kick') { T.crouch = 0.28 * k; T.lean = 0.25; T.lLk = T.lRk = 0.9 * k; T.lLx = T.lRx = -0.4 * k; T.aLx = T.aRx = 0.5; }
    else if (a.chg === 'clap') { T.aLz = T.aRz = 1.5; T.aLx = T.aRx = -0.7; T.aLe = T.aRe = 0.4; T.crouch = 0.15 * k; T.twist = Math.sin(t * 45) * 0.05 * k; }
    if (a.pushT > 0) { T.aLx = T.aRx = -1.55; T.aLe = T.aRe = 0; T.lean = 0.35; T.aLz = T.aRz = 0.04; }
    if (a.upT > 0) { const k = a.upT / 0.3; T.aRx = -3.1 * (1 - k) - 0.4 * k; T.aRe = 0.1; T.aRz = 0.1; T.lean = -0.25; T.crouch = 0.25 * k; T.twist = -0.3 * k; }
    if (a.clapT > 0) { T.aLz = T.aRz = 0.0; T.aLx = T.aRx = -1.5; T.aLe = T.aRe = 0; }
    if (a.kickT > 0) { T.lean = -1.15; T.lLx = -1.5; T.lRx = -1.3; T.lLk = 0; T.lRk = 0.2; T.aLx = T.aRx = 0.9; T.aLz = T.aRz = 0.9; }
    if (a.poundT > 0) { T.lean = 0.5; T.lLx = T.lRx = -1.5; T.lLk = T.lRk = 2.0; T.aLx = T.aRx = -1.0; T.aLe = T.aRe = 1.6; T.crouch = 0.3; }
    if (a.dashT > 0) { T.lean = 0.8; T.aLx = T.aRx = 1.4; T.aLz = T.aRz = 0.25; T.aLe = T.aRe = 0.1; }
    if (a.slideT > 0) { T.lean = -0.75; T.crouch = 0.45; T.lLx = T.lRx = -1.35; T.lLk = 0.1; T.lRk = 0.6; T.aLx = T.aRx = -0.4; T.aLz = T.aRz = 0.9; T.aLe = T.aRe = 0.2; T.bob = 0; }
    if (a.hang) {
      const sw = Math.sin(t * 3 + a.id) * 0.12;
      T.lean = 0.05; T.crouch = 0; T.bob = 0; T.head = -0.35; T.aLx = T.aRx = -3.0; T.aLz = T.aRz = 0.18; T.aLe = T.aRe = 0.15;
      T.lLx = 0.15 + sw; T.lRx = 0.1 - sw; T.lLk = 0.35; T.lRk = 0.25;
    }
    // forged-attack moves
    a.fspin = 0; a.fflip = 0;
    const fa = a.fanim;
    if (fa) {
      const e = t - fa.t0, u = e / fa.dur, sd = fa.alt ? -1 : 1;
      if (u >= 1) a.fanim = null;
      else if (fa.k === 'spin') { a.fspin = u * Math.PI * 4; T.aLz = T.aRz = 1.5; T.aLx = T.aRx = 0; T.aLe = T.aRe = 0.05; T.lean = 0.1; }
      else if (fa.k === 'flip') { a.fflip = -Math.min(1, u * 1.15) * Math.PI * 2; T.crouch = 0.2; T.lLx = T.lRx = -1.3; T.lLk = T.lRk = 1.9; T.aLx = T.aRx = -0.6; T.aLe = T.aRe = 1.2; }
      else if (fa.k === 'leap') {
        if (a.ctrl.velocity.y > 0) { T.aLx = T.aRx = -3.0; T.aLz = T.aRz = 0.3; T.aLe = T.aRe = 0.1; T.lLk = T.lRk = 0.8; T.lLx = T.lRx = -0.5; }
        else { T.lean = 0.5; T.lLx = T.lRx = -1.5; T.lLk = T.lRk = 2.0; T.aLx = T.aRx = -1.0; T.aLe = T.aRe = 1.6; }
      } else if (fa.k === 'punch') {
        const p = Math.sin(Math.min(1, u * 2.2) * Math.PI), F = sd > 0 ? 'R' : 'L', O = sd > 0 ? 'L' : 'R';
        T['a' + F + 'x'] = -1.55; T['a' + F + 'e'] = 0.05 + (1 - p) * 1.4; T['a' + F + 'z'] = 0.05; T['a' + O + 'x'] = 0.4; T['a' + O + 'e'] = 1.6;
        T.twist = -0.45 * p * sd; T.lean = 0.3 * p; T.lLx = -0.5; T.lRx = 0.4;
      } else if (fa.k === 'cast') { T.aLx = T.aRx = -2.9 + Math.sin(e * 20) * 0.1; T.aLz = T.aRz = 0.45; T.aLe = T.aRe = 0.15; T.head = -0.3; T.lean = -0.15; T.bob = 0.08 * Math.sin(u * Math.PI); }
      else if (fa.k === 'dance') {
        const w = e * 13; T.aLx = -2.6 + Math.sin(w) * 0.8; T.aRx = -2.6 - Math.sin(w) * 0.8; T.aLz = T.aRz = 0.5; T.roll = Math.sin(w) * 0.18; T.twist = Math.sin(w * 0.5) * 0.5;
        T.crouch = Math.abs(Math.sin(w)) * 0.14; T.lLx = Math.sin(w) * 0.5; T.lRx = -Math.sin(w) * 0.5; a.fspin = u > 0.6 ? (u - 0.6) / 0.4 * Math.PI * 2 : 0;
      } else if (fa.k === 'stomp') {
        if (u < 0.35) { T.lLx = -1.5; T.lLk = 1.5; T.aLz = T.aRz = 1.0; T.lean = -0.1; }
        else { T.crouch = 0.3; T.lLx = T.lRx = -0.3; T.lLk = T.lRk = 0.6; T.aLz = T.aRz = 1.3; T.lean = 0.25; }
      } else if (fa.k === 'point') { T.aRx = -1.57; T.aRe = 0; T.aRz = 0.04; T.aLx = 0.2; T.aLz = 0.5; T.aLe = 1.8; T.twist = -0.25; }
      else if (fa.k === 'throw') {
        // wind up over the shoulder, then whip it forward
        if (u < 0.45) { const k = u / 0.45; T.aRx = -2.9 * k; T.aRz = 0.25; T.aRe = 1.2 * k; T.aLx = -1.0 * k; T.lean = -0.25 * k; T.twist = 0.45 * k; T.lLx = -0.45; T.lRx = 0.35; }
        else { const k = Math.min(1, (u - 0.45) / 0.25); T.aRx = -2.9 + 2.0 * k; T.aRe = 0.1; T.aRz = 0.1; T.aLx = 0.3; T.lean = 0.35 * k; T.twist = -0.4 * k; T.lLx = -0.5; T.lRx = 0.45; }
      } else if (fa.k === 'swing') {
        // arm out to the side, then a sweep across the front (alternating arms in a combo)
        const F = sd > 0 ? 'R' : 'L';
        if (u < 0.28) { T['a' + F + 'z'] = 1.4; T['a' + F + 'x'] = -1.2; T['a' + F + 'e'] = 0.3; T.twist = 0.55 * sd; T.crouch = 0.1; }
        else { const k = Math.min(1, (u - 0.28) / 0.2); T['a' + F + 'x'] = -1.5; T['a' + F + 'z'] = 1.4 - 1.5 * k; T['a' + F + 'e'] = 0.05; T.twist = (0.55 - 1.2 * k) * sd; T.lean = 0.3 * k; T.lLx = -0.5; T.lRx = 0.4; }
      } else if (fa.k === 'kick') {
        const p = Math.sin(Math.min(1, u * 1.6) * Math.PI), L = sd > 0 ? 'R' : 'L', O = sd > 0 ? 'L' : 'R';
        T.lean = -0.55 * p; T['l' + L + 'x'] = -1.6 * p; T['l' + L + 'k'] = 0.15; T['l' + O + 'k'] = 0.3 * p; T.aLz = T.aRz = 0.9 * p + 0.12; T.aLx = T.aRx = 0.3;
      } else if (fa.k === 'roar') {
        const p = Math.sin(Math.min(1, u * 1.4) * Math.PI); T.aLz = T.aRz = 1.2 * p + 0.15; T.aLx = T.aRx = -1.2 * p; T.aLe = T.aRe = 0.9 * p; T.lean = -0.35 * p; T.head = -0.5 * p; T.crouch = 0.15 * p; T.twist = Math.sin(e * 60) * 0.03 * p;
      } else if (fa.k === 'float') {
        T.bob = 0.3 * Math.sin(Math.min(1, u) * Math.PI); T.lLx = T.lRx = 0.25; T.lLk = T.lRk = 0.5; T.aLz = T.aRz = 0.9; T.aLx = T.aRx = -0.4 + Math.sin(e * 6) * 0.15; T.aLe = T.aRe = 0.4; T.head = -0.15;
      } else if (fa.k === 'charge') {
        // crouch and gather it in (shaking), then both hands thrust forward
        if (u < 0.68) { const k = u / 0.68; T.crouch = 0.3 * k; T.aLx = T.aRx = 0.7 * k; T.aLe = T.aRe = 1.4 * k; T.aLz = T.aRz = 0.3; T.lean = 0.15; T.twist = Math.sin(e * 55) * 0.07 * k; T.lLx = -0.35; T.lRx = 0.35; }
        else { T.aLx = T.aRx = -1.55; T.aLe = T.aRe = 0; T.aLz = T.aRz = 0.08; T.lean = 0.35; T.lLx = -0.45; T.lRx = 0.45; }
      }
    }
    if (this.phase === 'end' && this.winner === a.id) { T.aLx = -3.0 + Math.sin(t * 10) * 0.3; T.aRx = -3.0 + Math.cos(t * 10) * 0.3; T.aLz = T.aRz = 0.4; T.head = -0.3; }
  }
  updatePose(a, dt) {
    if (a.state === 'stand') {
      this.animTarget(a, dt);
      const f = dt ? 1 - Math.exp(-22 * dt) : 1;
      for (const k of ANIM_KEYS) a.anim[k] += (a.tgt[k] - a.anim[k]) * f;
      const c = a.ctrl.position;
      computePose(a.P, a.Q, c.x, c.y - CTRL_FOOT, c.z, a.yaw + a.fspin, a.anim);
      if (a.fflip) {
        // backflip: turn the whole pose head over heels around the hips
        const px = c.x, py = c.y - CTRL_FOOT + 0.95, pz = c.z;
        _fq.setFromAxisAngle(_fa.set(Math.cos(a.yaw), 0, -Math.sin(a.yaw)), a.fflip);
        for (let i = 0; i < NP; i++) {
          _fv.set(a.P[i * 3] - px, a.P[i * 3 + 1] - py, a.P[i * 3 + 2] - pz).applyQuaternion(_fq);
          a.P[i * 3] = px + _fv.x; a.P[i * 3 + 1] = py + _fv.y; a.P[i * 3 + 2] = pz + _fv.z;
          _fq2.fromArray(a.Q, i * 4).premultiply(_fq).toArray(a.Q, i * 4);
        }
      }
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

  // ---------------------------------------------------------------- ledges & walls
  // horizontal probe for a climbable wall. returns the hit (body, point, outward normal) or null
  wallProbe(x, y, z, dx, dz, reach) {
    rf.set(x, y, z); rt.set(x + dx * reach, y, z + dz * reach); ray.reset();
    this.world.raycastClosest(rf, rt, { collisionFilterMask: G.STATIC, skipBackfaces: true }, ray);
    if (!ray.hasHit) return null;
    const n = ray.hitNormalWorld; if (Math.abs(n.y) > 0.6) return null;
    const l = Math.hypot(n.x, n.z) || 1;
    return { body: ray.body, x: ray.hitPointWorld.x, z: ray.hitPointWorld.z, nx: n.x / l, nz: n.z / l };
  }
  // find a ledge top in front of a body whose grab-center is at (x,y,z): hands reach roughly y-0.3 .. y+1.3
  ledgeProbe(x, y, z, dx, dz) {
    let w = null;
    for (const hy of [y + 0.55, y - 0.2]) if ((w = this.wallProbe(x, hy, z, dx, dz, 1.0))) break;
    if (!w) return null;
    const px = w.x - w.nx * 0.22, pz = w.z - w.nz * 0.22;
    rf.set(px, y + 1.45, pz); rt.set(px, y - 0.45, pz); ray.reset();
    this.world.raycastClosest(rf, rt, { collisionFilterMask: G.STATIC, skipBackfaces: true }, ray);
    if (!ray.hasHit || ray.hitNormalWorld.y < 0.7) return null;
    const ly = ray.hitPointWorld.y;
    if (ly < y - 0.35 || ly > y + 1.35) return null;
    // need some headroom above the ledge so we can climb onto it
    rf.set(px, ly + 0.15, pz); rt.set(px, ly + 1.6, pz); ray.reset();
    this.world.raycastClosest(rf, rt, { collisionFilterMask: G.STATIC }, ray);
    if (ray.hasHit) return null;
    const b = w.body;
    _w.set(w.x, ly, w.z); _n.set(w.nx, 0, w.nz);
    const lp = new V3(), ln = new V3();
    b.pointToLocalFrame(_w, lp); b.vectorToLocalFrame(_n, ln);
    return { body: b, lp, ln };
  }
  wallNear(a, mx, mz) {
    const p = a.ctrl.position, dirs = [[Math.sin(a.yaw), Math.cos(a.yaw)]];
    if (mx * mx + mz * mz > 0.04) dirs.unshift([mx, mz]);
    for (const [dx, dz] of dirs) { const l = Math.hypot(dx, dz); const w = this.wallProbe(p.x, p.y, p.z, dx / l, dz / l, 0.75); if (w) return { x: w.nx, z: w.nz }; }
    return null;
  }
  startHang(a, h) {
    a.hang = h; a.hangT = 0; a.chg = null; a.slideT = 0; a.dashT = 0; a.poundT = 0; a.kickT = 0;
    const b = h.body; b.pointToWorldFrame(h.lp, _w);
    this.fx('ledge', _w.x, _w.y, _w.z, a.id);
    return true;
  }
  tryHang(a) {
    const p = a.ctrl.position, v = a.ctrl.velocity, inp = a.input;
    const dirs = [[Math.sin(a.yaw), Math.cos(a.yaw)]];
    if (inp.mx * inp.mx + inp.mz * inp.mz > 0.04) dirs.unshift([inp.mx, inp.mz]);
    const hs = Math.hypot(v.x, v.z); if (hs > 1) dirs.push([v.x / hs, v.z / hs]);
    for (const [dx, dz] of dirs) {
      const l = Math.hypot(dx, dz), h = this.ledgeProbe(p.x, p.y, p.z, dx / l, dz / l);
      if (h) return this.startHang(a, h);
    }
    return false;
  }
  tryHangRag(o) {
    const ch = o.parts[1], v = ch.velocity, sp = v.length();
    if (sp > 17) return false; // way too fast to catch anything
    const hs = Math.hypot(v.x, v.z), base = hs > 0.8 ? Math.atan2(v.x, v.z) : this.t * 3;
    for (const da of [0, 1.2, -1.2, Math.PI]) {
      const an = base + da, h = this.ledgeProbe(ch.position.x, ch.position.y - 0.3, ch.position.z, Math.sin(an), Math.cos(an));
      if (!h) continue;
      // back to the controller, hanging from the ledge
      o.bP.set(o.P); o.bQ.set(o.Q); o.blend = 1;
      this.setRag(o, false); this.setCtrl(o, true);
      o.ctrl.position.set(ch.position.x, ch.position.y - 0.35, ch.position.z); o.ctrl.velocity.set(v.x * 0.3, Math.max(-2, v.y * 0.3), v.z * 0.3);
      o.state = 'stand'; o.stun = 0; o.prot = 0; o.knockT = 0; o.fire = 0; o.grounded = false;
      const n = h.body.vectorToWorldFrame(h.ln, _n); o.yaw = Math.atan2(-n.x, -n.z);
      this.startHang(o, h);
      this.fx('clutch', ch.position.x, ch.position.y, ch.position.z, o.id);
      return true;
    }
    return false;
  }
  updateHang(a, dt, frozen) {
    const h = a.hang, b = h.body, c = a.ctrl, inp = a.input;
    if (!b.world) { a.hang = null; a.cd.hang = 0.3; return; }
    b.pointToWorldFrame(h.lp, _w); b.vectorToWorldFrame(h.ln, _n);
    const nl = Math.hypot(_n.x, _n.z) || 1, nx = _n.x / nl, nz = _n.z / nl;
    let bvx = 0, bvy = 0, bvz = 0;
    if (b.type !== CANNON.Body.STATIC) { b.getVelocityAtWorldPoint(_w, _bv); bvx = _bv.x; bvy = _bv.y; bvz = _bv.z; }
    const tx = _w.x + nx * 0.45, ty = _w.y - 1.2, tz = _w.z + nz * 0.45, p = c.position;
    c.velocity.set((tx - p.x) * 14 + bvx, (ty - p.y) * 14 + bvy, (tz - p.z) * 14 + bvz);
    a.yaw = lerpAngle(a.yaw, Math.atan2(-nx, -nz), 1 - Math.exp(-16 * dt));
    a.grounded = false; a.airT = 0.3; a.jumps = 1; a.hangT += dt; a.fallV = 0;
    if (frozen) return;
    const grip = this.up(a, 'grip');
    const away = inp.mx * nx + inp.mz * nz;
    if (inp.pressed & B.JUMP) {
      a.hang = null; a.cd.hang = 0.45;
      if (away > 0.55) { c.velocity.set(nx * 8 + bvx, JUMP * 0.95 + bvy, nz * 8 + bvz); a.yaw = Math.atan2(nx, nz); this.fx('walljump', _w.x, _w.y - 0.6, _w.z); }
      else { a.climbT = 0.6; a.climbD = [-nx * 3 + bvx, -nz * 3 + bvz]; c.velocity.set(-nx * 3.0 + bvx, Math.sqrt(2 * Math.abs(this.world.gravity.y) * 2.6) + Math.max(0, bvy), -nz * 3.6 + bvz); this.fx('climb', _w.x, _w.y, _w.z, a.id); }
      return;
    }
    if (!(inp.b & B.GRAB) || a.hangT > 5 + 0.8 * grip || (inp.pressed & B.POUND)) {
      a.hang = null; a.cd.hang = 0.4; c.velocity.set(nx * 1.5 + bvx, bvy, nz * 1.5 + bvz);
      if (a.hangT > 5 + 0.8 * grip) this.fx('slipoff', _w.x, _w.y, _w.z);
    }
  }

  // ---------------------------------------------------------------- launch pads & sky drops
  envUpdate(dt) {
    const pads = this.map.pads;
    if (pads && pads.length) for (const a of this.actors) {
      if (a.state !== 'stand' || a.hang || (this.padCd[a.id] || 0) > this.t) continue;
      const p = a.ctrl.position;
      for (const pd of pads) {
        const w = this.map.xform ? this.map.xform(pd) : pd;
        if (Math.hypot(p.x - w[0], p.z - w[2]) < 1.35 && Math.abs(p.y - CTRL_FOOT - w[1]) < 0.7) {
          const v = a.ctrl.velocity, f = pd[4] || 0;
          if (pd.length > 6) {
            // aimed pad: a fixed arc that lands on its target whatever you hold (gliding, a jetpack or a double jump take back control)
            const tg = this.map.xform ? this.map.xform([pd[5], pd[7] ?? pd[1], pd[6]]) : [pd[5], pd[7] ?? pd[1], pd[6]];
            const g = Math.abs(this.world.gravity.y) || 22, vy = pd[3], T = (vy + Math.sqrt(Math.max(0, vy * vy - 2 * g * (tg[1] - (p.y - CTRL_FOOT))))) / g;
            v.set((tg[0] - p.x) / T, vy, (tg[2] - p.z) / T); a.zipT = T + 0.1; a.padFly = true; a.padFlyT = this.t; a.padTo = tg; a.padEnd = this.t + T;
          } else { v.y = pd[3]; v.x += Math.sin(a.yaw) * f; v.z += Math.cos(a.yaw) * f; }
          a.grounded = false; a.slideT = 0; this.padCd[a.id] = this.t + 0.6;
          this.fx('pad', w[0], w[1] + 0.2, w[2]); break;
        }
      }
    }
    if (this.modeId === 'gold') return;
    this.dropT -= dt;
    if (this.dropT > 0) return;
    this.dropT = (this.lobby ? 5 : 8) + this.rng() * 6;
    if (this.objs.filter(o => o.home === null && !OBJ[o.type].explode).length > 14 || this.objs.length > 50) return;
    const pts = [...this.map.spawns, ...this.map.hills], s = pts[Math.floor(this.rng() * pts.length)];
    const loc = [s[0] + (this.rng() - 0.5) * 6, s[1], s[2] + (this.rng() - 0.5) * 6];
    const w = this.map.xform ? this.map.xform(loc) : loc;
    let type = THROWABLE[Math.floor(this.rng() * THROWABLE.length)];
    if (type === 'tnt' && this.rng() < 0.5) type = 'crate';
    const n = type === 'banana' || type === 'duck' || type === 'fish' ? 3 : 1;
    for (let i = 0; i < n; i++) this.spawnObj(type, w[0] + (i - 1) * 0.8, w[1] + 24 + i, w[2], 0, -10, 0, { life: 40 });
    this.fx('drop', w[0], w[1], w[2]);
  }

  // ---------------------------------------------------------------- destruction
  initBreakables() {
    for (const e of this.brk) {
      for (const b of e.bodies) { b.ud.brkE = e; this.listenBrk(b); }
      for (const s of e.shapes) { this.brkShape.set(s.shape, e); this.listenBrk(s.body); }
    }
    // what rests on what: break the bottom brick and the ones above come down
    for (const e of this.brk) for (const j of this.brk) {
      if (e === j || e.comp !== j.comp) continue;
      if (Math.abs((j.y - j.he[1]) - (e.y + e.he[1])) < 0.15 && Math.abs(j.x - e.x) < e.he[0] + j.he[0] - 0.05 && Math.abs(j.z - e.z) < e.he[2] + j.he[2] - 0.05) { e.above.push(j); j.below.push(e); }
    }
  }
  listenBrk(body) {
    if (body._brkL) return; body._brkL = true;
    body.addEventListener('collide', (ev) => {
      const c = ev.contact, e = body.ud.brkE || this.brkShape.get(c.bi === body ? c.si : c.sj);
      if (!e || e.dead) return;
      const ud = ev.body.ud; if (!ud) return;
      const imp = Math.abs(c.getImpactVelocityAlongNormal());
      if (imp < 5.5) return;
      let m = 0, by = null;
      if (ud.kind === 'part') { const o = ud.actor; m = o.cannon ? 1.5 : 0.8; by = this.t - o.thrownT < 4 ? o.thrownBy : null; }
      else if (ud.kind === 'obj') { m = clamp(OBJ[ud.obj.type].mass / 9, 0.4, 4); by = ud.obj.thrower; }
      else if (ud.kind === 'ctrl') { const a = ud.actor; if (a.dashT <= 0 && a.kickT <= 0 && a.slideT <= 0) return; m = 1.4; by = a.id; }
      else return;
      // floors shrug off people landing on them; walls, crates and rocks take the full hit
      this.brkQ.push([e, (imp - 4.5) * m * (e.floor ? 0.35 : 1), by]);
    });
  }
  brkPos(e) {
    if (e.comp && e.comp.body) { _w.set(e.x, e.y, e.z); const p = e.comp.body.pointToWorldFrame(_w, _n); return [p.x, p.y, p.z]; }
    return [e.x, e.y, e.z];
  }
  blastBreak(x, y, z, r, dmg, by, floorMul = 1) {
    for (const e of this.brk) {
      if (e.dead) continue;
      const p = this.brkPos(e);
      // floor tiles are wide and flat: measure to the slab's top, not its middle
      const d = e.floor ? Math.max(0, Math.hypot(p[0] - x, p[2] - z) - Math.min(e.he[0], e.he[2]) * 0.9, Math.abs(p[1] + e.he[1] - y) - 0.4)
        : Math.max(0, Math.hypot(p[0] - x, p[1] - y, p[2] - z) - e.r * 0.6);
      if (d < r) this.damagePiece(e, dmg * (1 - (d / r) * 0.8) * (e.floor ? floorMul : 1), by);
    }
    this.map.blast?.(x, y, z, r, dmg * floorMul, this);
  }
  damagePiece(e, dmg, by) {
    // a map's core floor (the middle that never crumbles) cannot be blown up either, so hills and spawns there stay solid
    if (e.dead || !(dmg > 0) || e.core || e.hillSafe) return;
    if (by != null) { const a = this.actorById(by); if (a && this.has(a, 'demo')) dmg *= 2.5; }
    e.hp -= dmg;
    if (e.hp <= 0) return this.breakPiece(e);
    if (dmg > 3 && this.t - (e.chipT || -9) > 0.15) { e.chipT = this.t; const p = this.brkPos(e); this.fx('chip', p[0], p[1], p[2], e.color, Math.max(0, e.hp / e.hp0)); }
  }
  breakPiece(e) {
    if (e.dead) return;
    const p = this.brkPos(e);
    e.dead = true; e.hp = 0;
    for (const b of e.bodies) if (b.world) this.world.removeBody(b);
    for (const s of e.shapes) if (s.shape.body) s.body.removeShape(s.shape);
    this.broken.push(e.i);
    this.fx('break', e.i, p[0], p[1], p[2], e.r, e.color);
    // chunks of rubble you can pick up and throw
    const n = e.floor ? 0 : clamp(Math.round(e.vol / 1.1), 1, 4);
    for (let k = 0; k < n && this.objs.length < 56; k++) {
      const an = this.rng() * Math.PI * 2;
      this.spawnObj('rubble', p[0] + Math.sin(an) * e.r * 0.35, p[1] + 0.25 * k, p[2] + Math.cos(an) * e.r * 0.35, Math.sin(an) * 3, 2.5 + this.rng() * 2, Math.cos(an) * 3, { life: 20 });
    }
    for (const o of this.objs) o.body.wakeUp();
    for (const a of this.actors) {
      for (const q of a.parts) q.wakeUp();
      if (a.hang && a.state === 'stand' && Math.hypot(a.ctrl.position.x - p[0], a.ctrl.position.z - p[2]) < e.r + 1.4) { a.hang = null; a.cd.hang = 0.4; }
    }
    for (const j of e.above) { j.below = j.below.filter(x => x !== e); if (!j.below.length && !j.dead) this.collapseQ.push([j, this.t + 0.12 + this.rng() * 0.1]); }
    if (!e.floor) for (const a of this.actors) {
      if (a.state !== 'stand' || a.prot > 0) continue;
      const q = a.ctrl.position, dx = q.x - p[0], dz = q.z - p[2], d = Math.hypot(dx, dz), reach = Math.max(e.he[0], e.he[2]) + 0.9;
      if (d > reach || q.y > p[1] + e.he[1] + 1) continue;
      const under = q.y < p[1] - e.he[1] + 0.3 && d < reach - 0.4, big = e.vol > 2.5;
      const f = (1 - d / reach) * (big ? 9 : 5) + 2;
      this.knock(a, dx / (d || 1) * f, under ? 2 : 3, dz / (d || 1) * f, null, 1.2, under && big);
    }
  }

  // ---------------------------------------------------------------- the map falls apart
  // Floor tiles (breakables flagged `floor`) crumble away over the round, outermost first. Tiles under
  // spawns, hills and checkpoints stay (except in FFA, where nobody respawns), so every mode stays playable.
  initDecay() {
    this.crumbling = [];
    const tiles = this.brk.filter(e => e.floor);
    // races need their route intact: there the floor only breaks where something blows it up
    if (this.lobby || this.modeId === 'race' || !tiles.length) { this.decay = null; return; }
    const m = this.map, ffa = this.modeId === 'ffa', c = m.center;
    const keep = [...(ffa ? [] : m.spawns), ...(this.modeId === 'koth' ? m.hills : []), ...(this.modeId === 'race' ? m.cps : [])];
    for (const e of tiles) {
      e.ord = Math.hypot(e.x - c[0], e.z - c[1]);
      const reach = Math.max(e.he[0], e.he[2]) + 1;
      e.keep = !!e.core || keep.some(p => Math.hypot(p[0] - e.x, p[2] - e.z) < reach + (p[3] || 0) * 0.6);
      // King of the Hill: the floor right under a hill can't be blown up either, or the hill hangs over a hole
      e.hillSafe = this.modeId === 'koth' && m.hills.some(h => Math.abs(h[0] - e.x) < e.he[0] + h[3] * 0.8 && Math.abs(h[2] - e.z) < e.he[2] + h[3] * 0.8);
    }
    const list = tiles.filter(e => !e.keep);
    this.decay = list.length ? { list, total: list.length, next: m.decayStart ?? (ffa ? 20 : 32), started: false } : null;
  }
  decayUpdate() {
    for (let i = this.crumbling.length - 1; i >= 0; i--) {
      const e = this.crumbling[i];
      if (e.dead) this.crumbling.splice(i, 1);
      else if (this.t >= e.fallT) { this.crumbling.splice(i, 1); this.breakPiece(e); }
    }
    const D = this.decay; if (!D || this.playT < D.next) return;
    const ffa = this.modeId === 'ffa';
    const left = D.list.filter(e => !e.dead && !e.fallT);
    if (!left.length || (!ffa && left.length <= D.total * 0.5)) { this.decay = null; return; }
    if (!D.started) { D.started = true; this.announce('🧱 THE MAP IS CRUMBLING', 'Stay away from the edges!'); }
    const el = this.playT - (D.t0 ??= this.playT);
    D.next = this.playT + (ffa ? Math.max(0.55, 2.3 - el * 0.02) : 3.4);
    const n = ffa && el > 45 && left.length > 6 ? 2 : 1;
    for (let k = 0; k < n && left.length; k++) {
      let best = 0, bs = -1e9;
      for (let j = 0; j < left.length; j++) { const s = left[j].ord + this.rng() * 7 * this.B.s; if (s > bs) { bs = s; best = j; } }
      const e = left.splice(best, 1)[0];
      e.fallT = this.t + 2.6; this.crumbling.push(e);
      const p = this.brkPos(e); this.fx('crumble', e.i, p[0], p[1] + e.he[1], p[2], Math.max(e.he[0], e.he[2]));
    }
  }
  // is this spot on a tile that's about to drop? (bots use it to get off)
  crumbleAt(x, z) {
    for (const e of this.crumbling) { const p = this.brkPos(e); if (Math.hypot(p[0] - x, p[2] - z) < Math.max(e.he[0], e.he[2]) + 0.8) return e; }
    return null;
  }

  // ---------------------------------------------------------------- chaos events
  chaosUpdate(dt) {
    if (this.lobby) return;
    if (this.ev) { this.ev.left -= dt; this.ev.t += dt; this.evTick(dt); if (this.ev.left <= 0) this.evEnd(); return; }
    if (!this.host.chaos) return;
    this.evT -= dt; if (this.evT > 0) return;
    this.evT = 30 + this.rng() * 16;
    const opts = Object.keys(EVENTS).filter(k => !(k === 'lowgrav' && this.mapId === 'moon') && !(k === 'slippery' && this.mapId === 'ice'));
    this.evStart(opts[Math.floor(this.rng() * opts.length)]);
  }
  evStart(k) {
    const d = EVENTS[k];
    this.ev = { k, left: d[3], t: 0, next: 0 };
    this.announce(d[0] + ' ' + d[1] + '!', d[2]);
    if (k === 'lowgrav') this.world.gravity.y = this.baseGravity * 0.4;
    if (k === 'gust') { const an = this.rng() * Math.PI * 2; this.evWind.x = Math.sin(an) * 5.5; this.evWind.z = Math.cos(an) * 5.5; }
    if (k === 'slippery') this.tracMul = 0.22;
    if (k === 'hyper') this.spdMul = 1.35;
    for (const o of this.objs) o.body.wakeUp();
  }
  evTick(dt) {
    const ev = this.ev;
    if (ev.k === 'airstrike' && ev.t >= ev.next) {
      ev.next = ev.t + 0.65;
      const st = this.actors.filter(a => a.state === 'stand');
      let to;
      if (st.length && this.rng() < 0.6) { const a = st[Math.floor(this.rng() * st.length)], p = a.ctrl.position; to = [p.x + (this.rng() - 0.5) * 3, p.y - CTRL_FOOT, p.z + (this.rng() - 0.5) * 3]; }
      else { const s = this.spawnPoint(Math.floor(this.rng() * 8)); to = [s[0] + (this.rng() - 0.5) * 5, s[1], s[2] + (this.rng() - 0.5) * 5]; }
      if (this.objs.length < 58) { const ob = this.spawnObj('tnt', to[0], to[1] + 22, to[2], 0, -14, 0, { life: 10 }); ob.armed = true; }
      this.fx('drop', to[0], to[1], to[2]);
    }
    if (ev.k === 'quake' && ev.t >= ev.next) {
      ev.next = ev.t + 0.45;
      this.fx('shake', 0.5); this.fx('quake');
      for (const a of this.actors) {
        if (a.state !== 'stand' || !a.grounded || a.hang) continue;
        if (this.rng() < 0.3) this.knock(a, (this.rng() - 0.5) * 7, 3.5, (this.rng() - 0.5) * 7, null, 0.8);
      }
      for (const o of this.objs) { if (o.heldBy) continue; o.body.velocity.y += 2 + this.rng() * 2; o.body.velocity.x += (this.rng() - 0.5) * 2; o.body.velocity.z += (this.rng() - 0.5) * 2; o.body.wakeUp(); }
      const alive = this.brk.filter(e => !e.dead);
      for (let i = 0; i < 2 && alive.length; i++) this.damagePiece(alive[Math.floor(this.rng() * alive.length)], 14, null);
    }
  }
  evEnd() {
    this.world.gravity.y = this.baseGravity; this.evWind.x = this.evWind.z = 0; this.tracMul = 1; this.spdMul = 1;
    this.ev = null;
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
    const size = 4 + 1 + this.actors.length * (6 + NP * 14) + 2 + objs.length * 17 + 1 + ms.length * 4;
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
      dv.setUint8(o, (a.fire > 0 ? 1 : 0) | (a.inHill ? 2 : 0) | (a.slideT > 0 ? 4 : 0) | (a.hang ? 8 : 0) | (a.shieldT > 0 ? 16 : 0) | (a.jetOn ? 32 : 0) | (a.frozen > 0 ? 64 : 0) | (a.blowOn ? 128 : 0)); o += 1;
      dv.setUint8(o, (a.rageT > 0 ? 1 : 0) | (a.zom ? 2 : 0) | (a.id === this.bountyId ? 4 : 0) | (a.hideT > 0 ? 8 : 0)); o += 1;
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
    if (this.modeId === 'bounty') h.bty = this.bountyId;
    if (this.modeId === 'infect') { h.zom = this.actors.filter(a => a.zom).map(a => a.id); h.hum = this.actors.filter(a => !a.zom && !a.out).length; h.inf = this.infStarted; }
    if (this.broken.length) h.brk = this.broken;
    if (this.ev) { const d = EVENTS[this.ev.k]; h.ev = d[0] + ' ' + d[1]; h.evL = this.ev.left; }
    return h;
  }
}
