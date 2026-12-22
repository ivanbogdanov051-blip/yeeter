// Bot brains. They produce the same input a human would, and are deliberately imperfect:
// reaction delays, sloppy aim, hesitation, idle moments, personalities and difficulty levels.
import * as CANNON from 'cannon-es';
import { B, G } from './config.js';
import { CTRL_FOOT } from './physics.js';

export const BOT_LEVELS = {
  easy:   { power: 0.72, react: [0.8, 1.5], aim: 0.65, aggro: 0.35, mash: 0.08, edge: 0.75, charge: 0.5, idle: 0.35, turn: 5, clutch: 0.2, climb: [0.6, 1.6] },
  normal: { power: 0.88, react: [0.5, 1.0], aim: 0.4, aggro: 0.45, mash: 0.12, edge: 0.92, charge: 0.8, idle: 0.2, turn: 8, clutch: 0.45, climb: [0.3, 1.0] },
  hard:   { power: 1, react: [0.25, 0.5], aim: 0.18, aggro: 0.75, mash: 0.17, edge: 0.99, charge: 1.0, idle: 0.08, turn: 12, clutch: 0.75, climb: [0.15, 0.5] },
};
const PERSONAS = ['brawler', 'collector', 'sneaky', 'chaos'];

const ray = new CANNON.RaycastResult(), from = new CANNON.Vec3(), to = new CANNON.Vec3();
function groundAt(sim, x, y, z) {
  ray.reset(); from.set(x, y + 1.2, z); to.set(x, y - 7, z);
  sim.world.raycastClosest(from, to, { collisionFilterMask: G.STATIC, skipBackfaces: true }, ray);
  return ray.hasHit ? ray.hitPointWorld.y : null;
}
function safeAhead(sim, a, dx, dz, dist) {
  const p = a.ctrl.position, feet = p.y - CTRL_FOOT;
  const g = groundAt(sim, p.x + dx * dist, feet + 1, p.z + dz * dist);
  return g !== null && g > feet - 1.6;
}
// a hole or edge ahead: find a way around it (sideways first, then back off) instead of always heading for
// the middle of the map, which may be on the far side of the very hole you're looking at
function detour(sim, a, dx, dz, c) {
  const p = a.ctrl.position, cx = c[0] - p.x, cz = c[1] - p.z;
  const side = dx * cz - dz * cx >= 0 ? 1 : -1; // try the side that also leans toward the middle first
  for (const ang of [0.8 * side, -0.8 * side, 1.6 * side, -1.6 * side, 2.4 * side, -2.4 * side, Math.PI]) {
    const cs = Math.cos(ang), sn = Math.sin(ang), x = dx * cs - dz * sn, z = dz * cs + dx * sn;
    if (safeAhead(sim, a, x, z, 2.1) && safeAhead(sim, a, x, z, 1.0)) return [x, z];
  }
  const l = Math.max(0.1, Math.hypot(cx, cz)); return [cx / l, cz / l];
}
// can I just walk there? Sample the ground along the way; a gap wider than a jump means no
function walkable(sim, a, gx, gz) {
  const p = a.ctrl.position, feet = p.y - CTRL_FOOT, dx = gx - p.x, dz = gz - p.z, L = Math.hypot(dx, dz);
  const n = Math.min(24, Math.ceil(L / 1.6)); let miss = 0;
  for (let i = 1; i <= n; i++) {
    const t = i / n, g = groundAt(sim, p.x + dx * t, feet + 1.5, p.z + dz * t);
    if (g === null || g < feet - 2.5) { if (++miss * L / n > 4.2) return false; } else miss = 0;
  }
  return true;
}
// aimed launch pads are shortcuts over gaps: when the goal can't be walked to, find a pad I can walk to
// whose landing spot is still there and brings me closer (several hops chain up over later re-plans)
const xf = (sim, q) => sim.map.xform ? sim.map.xform(q) : q;
function padPlan(sim, a, goal, fun) {
  const pads = sim.map.pads; if (!pads || !pads.some(pd => pd.length > 6)) return null;
  const p = a.ctrl.position, feet = p.y - CTRL_FOOT, far = Math.hypot(goal[0] - p.x, goal[1] - p.z);
  if (!fun && (far < 5 || walkable(sim, a, goal[0], goal[1]))) return null;
  const opts = [];
  for (const pd of pads) {
    if (pd.length <= 6) continue;
    const w = xf(sim, pd), dp = Math.hypot(w[0] - p.x, w[2] - p.z);
    if (dp > (fun ? 16 : 30) || Math.abs(w[1] - feet) > 2.5) continue;
    const land = xf(sim, [pd[5], pd[7] ?? pd[1], pd[6]]), rest = Math.hypot(goal[0] - land[0], goal[1] - land[2]);
    if (!fun && rest > far - 3) continue;
    if (fun && Math.hypot(land[0] - p.x, land[2] - p.z) < 8) continue;
    opts.push({ pd, w, land, dp, c: dp + (fun ? Math.random() * 10 : rest) });
  }
  opts.sort((x, y) => x.c - y.c);
  for (const o of opts.slice(0, 3)) {
    // the landing spot has crumbled away? (look around it a little: it may sit right on a seam between tiles)
    const okAt = (dx, dz) => { const g = groundAt(sim, o.land[0] + dx, o.land[1] + 1, o.land[2] + dz); return g !== null && g > o.land[1] - 1.5; };
    if (!okAt(0, 0) && !(okAt(0.6, 0.6) && okAt(-0.6, -0.6))) continue;
    if (o.dp > 2 && !walkable(sim, a, o.w[0], o.w[2])) continue;
    return { w: o.w, land: o.land, until: 0 };
  }
  return null;
}
// how close a bot wants to be before using its forged attack
function forgeReach(f) {
  if (f.trick === 'decoy') return 3; // drop the decoy right next to them
  if (f.shape === 'projectile') return f.homing ? Math.min(f.range, 18) : Math.min(f.range * 0.7, 13);
  if (f.shape === 'orbit') return f.radius + 0.8; // switch it on right next to them
  if (f.shape === 'trap') return 6;
  if (f.pattern === 'rain' || f.pattern === 'surround') return 13;
  if (f.pattern === 'line') return 1.8 + 3 * Math.max(2, f.radius * 0.8);
  return f.shape === 'ring' ? f.radius * 0.8 : f.shape === 'cone' ? f.radius * 0.8 : f.shape === 'dash' ? f.range * 0.7 : Math.min(f.range, 14); }
function press(ai, m, dur, delay = 0) { ai.btn.push({ m, from: ai.clock + delay, until: ai.clock + delay + dur }); }
const rr = (a, b) => a + Math.random() * (b - a);

export function botThink(sim, a, dt) {
  const ai = a.ai, R = Math.random;
  const L = BOT_LEVELS[sim.host?.botLevel] || BOT_LEVELS.normal;
  if (!ai.init) Object.assign(ai, {
    init: 1, clock: 0, t: 0, btn: [], target: null, obj: null, stuck: 0, holdT: 0, wasHolding: false,
    nextAct: rr(1, 2.5), near: 0, react: null, wander: null, idleT: 0, mx: 0, mz: 0, weave: R() * 6,
    persona: PERSONAS[Math.floor(R() * PERSONAS.length)], recover: 0, aimErr: 0,
  });
  ai.clock += dt; ai.t -= dt; ai.idleT -= dt; ai.recover -= dt;
  const inp = { mx: 0, mz: 0, yaw: a.input.yaw, pitch: 0.2, b: 0, fp: 0 };
  ai.btn = ai.btn.filter(x => x.until > ai.clock);
  if (a.state === 'rag') {
    // decide once per tumble whether this bot has the reflexes to grab a passing ledge
    if (!ai.wasRag) { ai.wasRag = true; ai.clutch = R() < L.clutch; }
    // mash to escape / get up, at a human-ish rate
    if ((a.heldBy || a.stun > 0) && R() < L.mash) inp.b = B.JUMP;
    if (a.heldBy && sim.has(a, 'blink') && a.cd.blink <= 0 && R() < 0.02) inp.b |= B.BLINK;
    if (ai.clutch && !a.heldBy) inp.b |= B.GRAB;
    ai.btn.length = 0; ai.recover = rr(0.6, 1.4); ai.near = 0;
    sim.setInput(a.id, inp); return;
  }
  ai.wasRag = false;
  if (a.hang) {
    // hanging on a ledge: hold on, then climb up after a moment (sometimes let go on purpose)
    if (ai.hangT == null) ai.hangT = rr(L.climb[0], L.climb[1]);
    ai.hangT -= dt; inp.b = B.GRAB; inp.yaw = a.yaw;
    if (ai.hangT <= 0) { inp.b |= B.JUMP; ai.hangT = null; }
    ai.btn.length = 0;
    sim.setInput(a.id, inp); return;
  }
  ai.hangT = null;
  if (sim.phase === 'intro') { sim.setInput(a.id, inp); return; }
  const p = a.ctrl.position, c = sim.map.center, m = sim.modeId;
  const inf = m === 'infect' && sim.infStarted;
  const others = sim.actors.filter(o => o !== a && (o.state === 'stand' || o.state === 'rag') && !o.heldBy && !o.out && !(o.hideT > 0) && (!inf || o.zom !== a.zom));
  const pos = (o) => o.state === 'stand' ? o.ctrl.position : o.parts[1].position;
  const d2 = (q) => Math.hypot(q.x - p.x, q.z - p.z);

  // ---- re-plan every so often (like a player glancing around)
  if (ai.t <= 0) {
    ai.t = rr(0.5, 1.1);
    // idle moments: look around, hop, wander. Players aren't 100% focused.
    if (R() < L.idle * (ai.persona === 'sneaky' ? 1.6 : 1) && !a.holding) { ai.idleT = rr(0.6, 1.8); ai.wander = null; }
    // pick a target: closest-ish, but avoid dog-piling whoever the other bots already chase
    const chasers = {};
    for (const o of sim.actors) if (o.bot && o !== a && o.ai.target) chasers[o.ai.target.id] = (chasers[o.ai.target.id] || 0) + 1;
    let best = null, bd = 1e9;
    for (const o of others) {
      let s = d2(pos(o)) + (chasers[o.id] || 0) * 4 + R() * 4;
      if (o.state === 'rag') s *= 0.85;
      if (m === 'gold') s -= o.score * 0.5;
      if (m === 'koth' && o.inHill) s -= 6;
      if (m === 'bounty' && o.id === sim.bountyId) s -= 7;
      if (ai.persona === 'sneaky' && o.state === 'stand' && o.holding) s += 6;
      if (s < bd) { bd = s; best = o; }
    }
    if (!ai.target || !others.includes(ai.target) || R() < 0.35) ai.target = best;
    ai.obj = null;
    const objChance = ai.persona === 'collector' ? 0.7 : 0.25;
    if (!a.holding && R() < objChance) {
      let ob = null, od = ai.persona === 'collector' ? 10 : 6;
      for (const o of sim.objs) { if (o.heldBy || o.dead || o.type === 'coin' || o.type === 'bomb' || o.type === 'lavabomb' || o.type === 'meteor' || (o.type === 'tnt' && R() < 0.7) || (sim.playT < 8 && o.type === 'tnt')) continue; const dd = d2(o.body.position); if (dd < od) { od = dd; ob = o; } }
      ai.obj = ob;
    }
  }
  const tgt = ai.target && others.includes(ai.target) ? ai.target : null;
  const aggro = L.aggro * (ai.persona === 'brawler' ? 1.3 : ai.persona === 'sneaky' ? 0.7 : 1);
  let goal = null, chase = true;
  if (m === 'koth') { const h = sim.hillPos(); goal = [h[0] + Math.sin(ai.weave) * 1.2, h[2] + Math.cos(ai.weave) * 1.2]; if (tgt && !tgt.inHill && d2(pos(tgt)) > 3) chase = false; }
  else if (m === 'race') { const cp = sim.map.cps[a.cp]; const w = sim.map.xform ? sim.map.xform(cp) : cp; goal = [w[0], w[2]]; chase = !!(tgt && d2(pos(tgt)) < 2 && R() < aggro); }
  else if (m === 'gold') {
    let best = null, bd = 1e9;
    for (const o of sim.objs) if (o.type === 'coin') { const dd = d2(o.body.position) + Math.abs(o.body.position.y - p.y) * 2; if (dd < bd) { bd = dd; best = o; } }
    if (best && (!tgt || bd < d2(pos(tgt)) * 1.4 || tgt.score < 2)) { goal = [best.body.position.x, best.body.position.z]; chase = false; }
  } else if (inf && !a.zom) {
    // human: keep away from the nearest zombie unless it's right on top of us (then fight it off)
    let zb = null, zd = 1e9;
    for (const o of others) { const dd = d2(pos(o)); if (dd < zd) { zd = dd; zb = o; } }
    if (zb && zd < 9 && !(zd < 2 && R() < aggro)) { const hp = pos(zb); goal = [p.x + (p.x - hp.x) * 2 + (c[0] - p.x) * 0.6, p.z + (p.z - hp.z) * 2 + (c[1] - p.z) * 0.6]; chase = false; }
  } else if (m === 'potato') {
    const holder = sim.bomb && sim.actorById(sim.bombOwner);
    if (holder && holder !== a && d2(pos(holder)) < 8) { const hp = pos(holder); goal = [p.x + (p.x - hp.x) * 2 + (c[0] - p.x) * 0.7, p.z + (p.z - hp.z) * 2 + (c[1] - p.z) * 0.7]; chase = false; }
  }
  // just got up: back off toward safer ground for a moment, like a player regaining bearings
  if (ai.recover > 0 && !a.holding && m !== 'race') { goal = [c[0], c[1]]; chase = false; }
  if (ai.idleT > 0 && !a.holding && m !== 'race') {
    if (!ai.wander) { const an = R() * Math.PI * 2, r = R() * 5; ai.wander = [p.x + Math.sin(an) * r * 0.5 + (c[0] - p.x) * 0.3, p.z + Math.cos(an) * r * 0.5 + (c[1] - p.z) * 0.3]; }
    goal = ai.wander; chase = false;
    if (R() < 0.01 && a.grounded && safeAhead(sim, a, Math.sin(a.yaw), Math.cos(a.yaw), 2.5)) press(ai, B.JUMP, 0.1);
  }
  if (!goal || (chase && ai.idleT <= 0)) {
    if (ai.obj && !a.holding && !ai.obj.dead && !ai.obj.heldBy) goal = [ai.obj.body.position.x, ai.obj.body.position.z];
    else if (tgt && R() < 0.98) goal = [pos(tgt).x, pos(tgt).z];
  }
  if (!goal) {
    if (!ai.wander || R() < 0.01) { const an = R() * Math.PI * 2, r = R() * 6; ai.wander = [c[0] + Math.sin(an) * r, c[1] + Math.cos(an) * r]; }
    goal = ai.wander;
  }
  // launch pads: hop over gaps to reach the goal, and now and then just for fun
  if (a.padFly || (sim.padCd[a.id] || 0) > sim.t) { ai.pad = null; goal = [ai.flyTo?.[0] ?? goal[0], ai.flyTo?.[1] ?? goal[1]]; chase = false; }
  else if (sim.map.pads?.length && !a.holding && a.grounded) {
    if (ai.pad && (ai.clock > ai.pad.until || (ai.padT ?? 0) <= ai.clock && !ai.pad.fun && R() < 0.3)) ai.pad = null;
    if (!ai.pad && (ai.padT ?? 0) <= ai.clock) {
      ai.padT = ai.clock + rr(0.6, 1.1);
      ai.pad = padPlan(sim, a, goal, false);
      const calm = !tgt || d2(pos(tgt)) > 3 || ai.idleT > 0;
      if (!ai.pad && calm && m !== 'race' && m !== 'koth' && R() < (ai.persona === 'chaos' ? 0.2 : 0.07)) { ai.pad = padPlan(sim, a, goal, true); if (ai.pad) ai.pad.fun = true; }
      if (ai.pad) ai.pad.until = ai.clock + 9;
    }
  }
  if (ai.pad && !a.padFly) { goal = [ai.pad.w[0], ai.pad.w[2]]; chase = false; ai.flyTo = [ai.pad.land[0], ai.pad.land[2]]; }
  const padNear = !!ai.pad && d2({ x: ai.pad.w[0], z: ai.pad.w[2] }) < 4.5;
  // the floor under me is about to drop: get off it (sharper bots notice sooner)
  if (sim.crumbling?.length && R() < L.edge) {
    const cr = sim.crumbleAt(p.x, p.z);
    if (cr) { const q = sim.brkPos(cr), dx = p.x - q[0], dz = p.z - q[2]; goal = [c[0] * 0.7 + (p.x + dx) * 0.3, c[1] * 0.7 + (p.z + dz) * 0.3]; chase = false; }
  }
  // map-specific dangers (a low bridge coming, a hot burner, a rolling pin): the map says where to go, or to jump
  const dg = sim.map.danger && R() < L.edge ? sim.map.danger(p.x, p.y, p.z, sim) : null;
  if (dg && dg.jump) { if (a.grounded && R() < 0.5) press(ai, B.JUMP, 0.12); }
  else if (dg) { goal = dg; chase = false; }

  if (a.holding) {
    // ---- holding: line up a throw, with imperfect aim and charge
    if (!ai.wasHolding) {
      ai.wasHolding = true; ai.holdT = 0;
      ai.throwAt = rr(0.35, 1.0) / (0.6 + L.aggro);
      ai.chargeDur = rr(0.1, 1.1) * L.charge;
      ai.aimErr = (R() - 0.5) * 2 * L.aim;
      ai.walkOut = R() < 0.5;
    }
    ai.holdT += dt;
    let ax, az;
    if (a.holding.kind === 'p' && m !== 'koth') { ax = p.x - c[0]; az = p.z - c[1]; }
    else if (tgt) { const q = pos(tgt); ax = q.x - p.x; az = q.z - p.z; }
    else { ax = p.x - c[0]; az = p.z - c[1]; }
    if (Math.hypot(ax, az) < 0.1) { ax = Math.sin(a.yaw); az = Math.cos(a.yaw); }
    inp.yaw = Math.atan2(ax, az) + ai.aimErr;
    inp.b |= B.GRAB;
    if (inf && a.zom && a.holding.kind === 'p' && !a.holding.a.zom) {
      // zombie: just hang on until they turn
      inp.mx = 0; inp.mz = 0;
    } else if (a.holding.kind === 'o' && a.holding.o.type === 'bomb') {
      if (tgt) {
        const q = pos(tgt), dd = d2(q), l = Math.max(0.1, dd);
        inp.mx = (q.x - p.x) / l; inp.mz = (q.z - p.z) / l;
        if (dd < 1.8 && ai.holdT > 0.4) { if (ai.clock % 0.5 < 0.2) inp.b |= B.ACT; }
        else if (dd < 7 && ai.holdT > ai.throwAt) { if (ai.holdT < ai.throwAt + 0.4) inp.b |= B.ACT; else { ai.holdT = 0; ai.throwAt = rr(0.4, 1.2); } }
      }
    } else {
      // carry a captured player a few steps toward the edge sometimes
      if (a.holding.kind === 'p' && ai.walkOut && ai.holdT < ai.throwAt) { const l = Math.max(0.1, Math.hypot(ax, az)); inp.mx = ax / l * 0.6; inp.mz = az / l * 0.6; }
      if (ai.holdT > ai.throwAt && ai.holdT < ai.throwAt + ai.chargeDur) inp.b |= B.ACT;
      if (ai.holdT > ai.throwAt + ai.chargeDur + 0.8) inp.b &= ~B.GRAB;
    }
    inp.pitch = 0.15 + R() * 0.25;
  } else {
    ai.wasHolding = false;
    let dx = goal[0] - p.x, dz = goal[1] - p.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.4) {
      dx /= dist; dz /= dist;
      // weave a little, like thumbs on a stick
      ai.weave += dt * 1.7;
      const wv = Math.sin(ai.weave) * 0.25;
      const ndx = dx - dz * wv, ndz = dz + dx * wv;
      // limited turn rate (no instant 180s)
      const k = 1 - Math.exp(-L.turn * dt);
      ai.mx += (ndx - ai.mx) * k; ai.mz += (ndz - ai.mz) * k;
      const l = Math.max(0.01, Math.hypot(ai.mx, ai.mz));
      const slow = ai.idleT > 0 ? 0.45 : 1;
      inp.mx = ai.mx / l * slow; inp.mz = ai.mz / l * slow; inp.yaw = Math.atan2(inp.mx, inp.mz);
    } else { ai.mx *= 0.8; ai.mz *= 0.8; }
    // ---- close combat, after a human-like reaction delay
    if (tgt && ai.clock > ai.nextAct && ai.idleT <= 0 && ai.recover <= 0) {
      const q = pos(tgt), dd = d2(q);
      if (dd < 1.5 && Math.abs(q.y - p.y) < 1.5) ai.near += dt; else ai.near = Math.max(0, ai.near - dt);
      if (ai.react == null) ai.react = rr(L.react[0], L.react[1]);
      if (ai.near > ai.react) {
        ai.react = null; ai.near = 0;
        ai.nextAct = ai.clock + rr(0.8, 2.0) / (0.5 + aggro);
        const r = R();
        if (r > aggro + 0.15) { /* hesitated / whiffed */ if (R() < 0.5) press(ai, B.ACT, 0.05); }
        else if (r < aggro * 0.55 || (a.zom && r < 0.85)) press(ai, B.GRAB, 0.4);
        else if (sim.has(a, 'blower') && a.blowFuel > 0.8 && R() < 0.3) press(ai, B.BLOW, rr(0.5, 1.2));
        else if (sim.has(a, 'upper') && a.cd.upper <= 0 && R() < 0.35) press(ai, B.UPPER, 0.05);
        else if (sim.has(a, 'clap') && R() < 0.3) press(ai, B.CLAP, rr(0.2, 0.8));
        else press(ai, B.ACT, rr(0.05, 0.7) * L.charge);
      } else if (dd < 7 && dd > 2.5 && R() < 0.012 * aggro) {
        if (sim.has(a, 'kick') && dd < 5.5) { ai.nextAct = ai.clock + 1.5; press(ai, B.KICK, rr(0.2, 0.8)); }
        else if (sim.has(a, 'dash')) { ai.nextAct = ai.clock + 0.8; press(ai, B.DASH, 0.05); }
      } else if (dd > 5 && dd < 16 && R() < 0.01 * aggro && ((sim.has(a, 'hook') && a.cd.hook <= 0) || (sim.has(a, 'pockettnt') && a.cd.tnt <= 0))) {
        ai.nextAct = ai.clock + 1.5;
        if (sim.has(a, 'hook') && a.cd.hook <= 0 && (!sim.has(a, 'pockettnt') || R() < 0.5)) { inp.yaw = Math.atan2(q.x - p.x, q.z - p.z); a.yaw = inp.yaw; press(ai, B.HOOK, 0.05); }
        else press(ai, B.TNT, 0.05);
      } else if (sim.has(a, 'forge') && a.info.forge && a.cd.forge <= 0 && R() < 0.03 * aggro && dd < forgeReach(a.info.forge)) {
        ai.nextAct = ai.clock + 1.2; inp.yaw = Math.atan2(q.x - p.x, q.z - p.z); a.yaw = inp.yaw; press(ai, B.FORGE, 0.05);
      } else if (dd > 4 && dd < 15 && R() < 0.01 * aggro && sim.has(a, 'freeze') && a.cd.freeze <= 0) {
        ai.nextAct = ai.clock + 1.2; inp.yaw = Math.atan2(q.x - p.x, q.z - p.z); a.yaw = inp.yaw; press(ai, B.FREEZE, 0.05);
      } else if (dd > 2 && dd < 6.5 && R() < 0.008 * aggro && sim.has(a, 'blower') && a.blowFuel > 1) {
        ai.nextAct = ai.clock + 2; press(ai, B.BLOW, rr(0.6, 1.5));
      } else if (dd < 4.5 && dd > 2 && a.grounded && R() < 0.02 * aggro && Math.hypot(a.ctrl.velocity.x, a.ctrl.velocity.z) > 6) {
        ai.nextAct = ai.clock + 1.2; press(ai, B.POUND, 0.05); // slide tackle
      }
      if (sim.has(a, 'pound') && !a.grounded && a.ctrl.velocity.y < 0 && dd < 2.5 && R() < 0.05) press(ai, B.POUND, 0.05);
    }
    if (ai.obj && !ai.obj.dead && !ai.obj.heldBy && d2(ai.obj.body.position) < 1.5 && R() < 0.1) press(ai, B.GRAB, 0.25);
    if (sim.has(a, 'shield') && a.cd.shield <= 0 && R() < 0.06 * L.edge) {
      for (const o of others) if (o.state === 'stand' && d2(pos(o)) < 3 && (o.chg || o.dashT > 0 || o.kickT > 0 || (inf && o.zom))) { press(ai, B.SHIELD, 0.05); break; }
    }
    // ---- edge awareness (easy bots sometimes don't look)
    if (dist > 0.4 && a.grounded && R() < L.edge && !padNear) {
      const feet = p.y - CTRL_FOOT;
      const ahead = groundAt(sim, p.x + inp.mx * 2.1, feet, p.z + inp.mz * 2.1);
      const high = groundAt(sim, p.x + inp.mx * 1.2, feet + 3.6, p.z + inp.mz * 1.2);
      if (high !== null && high > feet + 1.9 && high < feet + 3.4 && dist > 2 && R() < 0.05) { press(ai, B.JUMP, 0.1); press(ai, B.GRAB, 0.9, 0.12); }
      if (ahead === null || ahead < feet - 1.6) {
        // only jump a gap you can actually clear: find where the ground starts again along the way
        let land = null;
        for (let d = 2.6; d <= 6.6; d += 0.8) { const g = groundAt(sim, p.x + inp.mx * d, feet + 1.5, p.z + inp.mz * d); if (g !== null && g > feet - 1.5) { land = d; break; } }
        const jumpable = land !== null && land <= (sim.has(a, 'djump') ? 6.6 : 5.0) && dist > land - 0.5;
        if (jumpable) { press(ai, B.JUMP, 0.12); if (sim.has(a, 'djump') && dist > 4) press(ai, B.JUMP, 0.1, 0.35); }
        else { const [x, z] = detour(sim, a, inp.mx, inp.mz, c); inp.mx = x; inp.mz = z; inp.yaw = Math.atan2(inp.mx, inp.mz); ai.mx = inp.mx; ai.mz = inp.mz; ai.wander = null; }
      } else if (ahead > feet + 0.4 && ahead < feet + 2.4 && safeAhead(sim, a, inp.mx, inp.mz, 3)) press(ai, B.JUMP, 0.1);
    }
    const hs = Math.hypot(a.ctrl.velocity.x, a.ctrl.velocity.z);
    // momentum check: about to slide/run off an edge? steer back toward the middle
    if (hs > 2.2 && R() < L.edge && !padNear && !safeAhead(sim, a, a.ctrl.velocity.x / hs, a.ctrl.velocity.z / hs, 1.0 + hs * 0.25)) {
      const [x, z] = detour(sim, a, a.ctrl.velocity.x / hs, a.ctrl.velocity.z / hs, c); inp.mx = x; inp.mz = z; ai.mx = inp.mx; ai.mz = inp.mz;
      ai.btn = ai.btn.filter(x => x.m !== B.JUMP);
    }
    // in the air and about to come down on nothing: pull back toward the ground we left
    if (!a.grounded && !a.padFly && hs > 1.5 && R() < L.edge && !safeAhead(sim, a, a.ctrl.velocity.x / hs, a.ctrl.velocity.z / hs, Math.min(3, hs * 0.3))) {
      const [x, z] = detour(sim, a, a.ctrl.velocity.x / hs, a.ctrl.velocity.z / hs, c); inp.mx = x; inp.mz = z; ai.mx = x; ai.mz = z;
    }
    if (dist > 1 && hs < 0.6) ai.stuck += dt; else ai.stuck = 0;
    // never hop forward off an edge just because we got stuck against it
    const safeJump = () => hs < 1 ? (Math.hypot(inp.mx, inp.mz) < 0.1 || safeAhead(sim, a, inp.mx, inp.mz, 2.5)) : safeAhead(sim, a, a.ctrl.velocity.x / hs, a.ctrl.velocity.z / hs, 2.5);
    if (ai.stuck > 0.6) { if (safeJump()) press(ai, B.JUMP, 0.1); ai.stuck = 0; ai.wander = null; }
    if (R() < (ai.persona === 'chaos' ? 0.01 : 0.002) && safeJump()) press(ai, B.JUMP, 0.1);
  }
  if (sim.has(a, 'jet') && !a.grounded && !a.padFly && a.airT > 0.2 && a.jetFuel > 0.05 && R() < L.edge + 0.05 && groundAt(sim, p.x, p.y - CTRL_FOOT, p.z) === null) {
    inp.b |= B.JET;
    const cx = c[0] - p.x, cz = c[1] - p.z, l = Math.max(0.1, Math.hypot(cx, cz)); inp.mx = cx / l; inp.mz = cz / l; inp.yaw = Math.atan2(inp.mx, inp.mz);
  }
  for (const x of ai.btn) if (x.from <= ai.clock) inp.b |= x.m;
  // glider owners hold jump on long falls
  if (!a.grounded && a.airT > 0.35 && a.ctrl.velocity.y < -3 && sim.has(a, 'glide')) inp.b |= B.JUMP;
  if (a.padFly) inp.b &= ~(B.JUMP | B.JET); // riding a pad's arc: don't spoil it
  sim.setInput(a.id, inp);
}
