// cannon-es world setup, ragdolls & object bodies (host only)
import * as CANNON from 'cannon-es';
import { PARTS, JOINTS, NP } from './character.js';
import { G, OBJ } from './config.js';

export const V3 = CANNON.Vec3;

// cannon-es has a rare crash in convex-convex clipping (closest face not found for degenerate overlaps).
// Skip just that one pair for that one step instead of aborting the whole physics step.
const _cc = CANNON.Narrowphase.prototype.convexConvex;
CANNON.Narrowphase.prototype.convexConvex = function (...args) {
  try { return _cc.apply(this, args); } catch (e) { return false; }
};

export function createWorld(gravity) {
  const world = new CANNON.World({ gravity: new V3(0, gravity, 0) });
  world.broadphase = new CANNON.SAPBroadphase(world);
  world.allowSleep = true;
  world.solver.iterations = 10;
  world.quatNormalizeFast = false;
  world.quatNormalizeSkip = 0;
  const m = {
    ground: new CANNON.Material('ground'),
    ice: new CANNON.Material('ice'),
    ctrl: new CANNON.Material('ctrl'),
    part: new CANNON.Material('part'),
    obj: new CANNON.Material('obj'),
    bouncy: new CANNON.Material('bouncy'),
  };
  const cm = (a, b, friction, restitution) => world.addContactMaterial(new CANNON.ContactMaterial(a, b, {
    friction, restitution, contactEquationStiffness: 1e7, contactEquationRelaxation: 3,
  }));
  cm(m.ctrl, m.ground, 0, 0); cm(m.ctrl, m.ice, 0, 0); cm(m.ctrl, m.ctrl, 0, 0);
  cm(m.ctrl, m.part, 0, 0); cm(m.ctrl, m.obj, 0.05, 0); cm(m.ctrl, m.bouncy, 0, 0.6);
  cm(m.part, m.ground, 0.55, 0.1); cm(m.part, m.ice, 0.04, 0.05); cm(m.part, m.part, 0.3, 0.05);
  cm(m.part, m.obj, 0.3, 0.1); cm(m.part, m.bouncy, 0.3, 0.7);
  cm(m.obj, m.ground, 0.5, 0.15); cm(m.obj, m.ice, 0.05, 0.1); cm(m.obj, m.obj, 0.4, 0.1);
  cm(m.bouncy, m.ground, 0.4, 0.85); cm(m.bouncy, m.ice, 0.1, 0.85); cm(m.bouncy, m.obj, 0.3, 0.7);
  world.defaultContactMaterial.friction = 0.3;
  world.defaultContactMaterial.restitution = 0.1;
  world.mats = m;
  return world;
}

export function makeCtrl(world) {
  const b = new CANNON.Body({
    mass: 70, fixedRotation: true, material: world.mats.ctrl, allowSleep: false,
    collisionFilterGroup: G.CTRL, collisionFilterMask: G.STATIC | G.CTRL | G.PART | G.OBJ,
  });
  b.addShape(new CANNON.Sphere(0.36), new V3(0, -0.52, 0));
  b.addShape(new CANNON.Sphere(0.33), new V3(0, 0.05, 0));
  b.addShape(new CANNON.Sphere(0.3), new V3(0, 0.55, 0));
  b.linearDamping = 0;
  b.updateMassProperties();
  return b;
}
export const CTRL_FOOT = 0.88; // ctrl center height above feet

export function makeRagdoll(world) {
  const parts = [];
  for (let i = 0; i < NP; i++) {
    const h = PARTS[i].h;
    const vol = h[0] * h[1] * h[2] * 8;
    const b = new CANNON.Body({
      mass: Math.max(2, vol * 210), material: world.mats.part,
      collisionFilterGroup: G.PART, collisionFilterMask: G.STATIC | G.CTRL | G.PART | G.OBJ,
      linearDamping: 0.04, angularDamping: 0.35,
    });
    // collide as a capsule of spheres along the longest axis: far cheaper & more stable than box-box
    const ax = h[0] >= h[1] && h[0] >= h[2] ? 0 : h[1] >= h[2] ? 1 : 2;
    const r = Math.min(...h.filter((_, k) => k !== ax)), off = h[ax] - r;
    if (off > 0.02) {
      for (const s of [-1, 1]) { const o = [0, 0, 0]; o[ax] = off * s; b.addShape(new CANNON.Sphere(r), new V3(...o)); }
    } else b.addShape(new CANNON.Sphere(r));
    b.sleepSpeedLimit = 0.25;
    parts.push(b);
  }
  const joints = JOINTS.map(([a, c, pa, pc, ang, tw]) => new CANNON.ConeTwistConstraint(parts[a], parts[c], {
    pivotA: new V3(...pa), pivotB: new V3(...pc), axisA: new V3(0, 1, 0), axisB: new V3(0, 1, 0),
    angle: ang, twistAngle: tw, collideConnected: false, maxForce: 1e6,
  }));
  return { parts, joints };
}

export function setGroup(bodies, group, mask) {
  for (const b of bodies) { b.collisionFilterGroup = group; b.collisionFilterMask = mask; }
}

export function makeObjBody(world, type) {
  const d = OBJ[type];
  const mat = d.bouncy ? world.mats.bouncy : world.mats.obj;
  const b = new CANNON.Body({
    mass: d.mass, material: mat, linearDamping: 0.05, angularDamping: 0.12,
    collisionFilterGroup: type === 'coin' ? G.COIN : G.OBJ,
    collisionFilterMask: type === 'coin' ? G.STATIC : (G.STATIC | G.CTRL | G.PART | G.OBJ),
  });
  // boxes & cylinders collide as clusters of spheres (rounded boxes): sphere contacts are far cheaper
  // than cannon's convex-vs-convex clipping, which got very slow against multi-shape moving maps
  if (d.shape === 'sphere') b.addShape(new CANNON.Sphere(d.r));
  else if (type === 'coin') b.addShape(new CANNON.Sphere(0.18));
  else {
    const h = d.shape === 'box' ? d.size.map(s => s / 2) : [d.r * 0.85, d.h / 2, d.r * 0.85];
    const mn = Math.min(...h), r = mn < 0.15 ? mn : mn * 0.55;
    const offs = h.map(x => x - r > 0.03 ? [-(x - r), x - r] : [0]);
    for (const ox of offs[0]) for (const oy of offs[1]) for (const oz of offs[2]) b.addShape(new CANNON.Sphere(r), new V3(ox, oy, oz));
  }
  b.sleepSpeedLimit = 0.3;
  return b;
}
