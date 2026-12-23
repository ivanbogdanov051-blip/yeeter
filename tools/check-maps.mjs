// Map structure check (run after adding walls or structures to js/maps.js): builds every battle map the way the host does
// and reports, for each piece marked `wall`, anything it sits on (spawns, hills, checkpoints, pads, item spots, team bases),
// whether something holds it up, and whether it overlaps another piece. Exit code 1 if anything is wrong.
// usage: node tools/check-maps.mjs [mapId...]
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const imp = (f) => import(pathToFileURL(path.join(repo, f)).href);
const { MAPS, VOTE_MAPS, buildMap, teamBases } = await imp('js/maps.js');
const { Builder } = await imp('js/builder.js');
const { createWorld } = await imp('js/physics.js');
const { mulberry, G } = await imp('js/config.js');
const CANNON = await import(pathToFileURL(path.join(repo, 'node_modules/cannon-es/dist/cannon-es.js')).href);

const ids = process.argv.slice(2).length ? process.argv.slice(2) : VOTE_MAPS;
let bad = 0;
for (const id of ids) {
  const world = createWorld(MAPS[id].gravity ?? -22), B = new Builder(world, null);
  const inst = buildMap(id, B, { mode: 'koth', rng: mulberry(1) });
  inst.update?.(1 / 60, 0, { rng: mulberry(2), actors: [], objs: [], brk: B.brk, announce() { }, fx() { }, spawnObj() { return {}; }, world, brkPos: (e) => [e.x, e.y, e.z], breakPiece() { }, groundAt: () => 0 });
  const walls = B.brk.filter(e => e.wall), S = B.s;
  const tb = teamBases(inst);
  const spots = [
    ...inst.spawns.map(p => ['spawn', p, 1.2]),
    ...inst.hills.map(p => ['hill', p, p[3]]),
    ...inst.cps.map(p => ['cp', p, p[3]]),
    ...(inst.pads || []).map(p => ['pad', p, 1.6]),
    ...inst.objects.map(o => ['item:' + o[0], [o[1], o[2], o[3]], 0.7]),
    ...tb.bases.map(p => ['base', p, tb.r]), ['flag', tb.flag, 2],
  ];
  // links like Sim.initBreakables: what rests on what
  for (const e of B.brk) { e.above = []; e.below = []; }
  for (const e of B.brk) for (const j of B.brk) {
    if (e === j || e.comp !== j.comp) continue;
    if (Math.abs((j.y - j.he[1]) - (e.y + e.he[1])) < 0.15 && Math.abs(j.x - e.x) < e.he[0] + j.he[0] - 0.05 && Math.abs(j.z - e.z) < e.he[2] + j.he[2] - 0.05) { e.above.push(j); j.below.push(e); }
  }
  const issues = [];
  const ray = new CANNON.RaycastResult();
  for (const e of walls) {
    const tag = `#${e.i} (${(e.x / S).toFixed(1)}, ${e.y.toFixed(1)}, ${(e.z / S).toFixed(1)})`;
    for (const [k, p, r] of spots) {
      // distance from the spot to the piece's footprint (axis-aligned box)
      const dx = Math.max(0, Math.abs(p[0] - e.x) - e.he[0]), dz = Math.max(0, Math.abs(p[2] - e.z) - e.he[2]);
      const d = Math.hypot(dx, dz), vy = p[1] - (e.y + e.he[1]);
      if (d < r + 0.3 && vy < 0.5 && p[1] > e.y - e.he[1] - 2) issues.push(`${tag} on ${k} at (${(p[0] / S).toFixed(1)}, ${p[1]}, ${(p[2] / S).toFixed(1)}) d=${d.toFixed(2)}`);
    }
    // support: something static under the middle of its bottom (its own body excluded)
    if (!e.comp && !e.below.length) {
      const y0 = e.y - e.he[1];
      const from = new CANNON.Vec3(e.x, y0 + 0.05, e.z), to = new CANNON.Vec3(e.x, y0 - 0.6, e.z);
      ray.reset(); world.raycastClosest(from, to, { collisionFilterMask: G.STATIC, skipBackfaces: true }, ray);
      if (!ray.hasHit) issues.push(`${tag} floats (nothing under it)`);
      else {
        const fl = B.brk.find(f => f.floor && f.bodies.includes(ray.body));
        if (fl) issues.push(`${tag} on floor tile #${fl.i} but not linked to it`);
      }
    }
    // overlapping another (non-floor, non-wall) breakable
    for (const j of B.brk) {
      if (j === e || j.floor || j.dead || j.comp !== e.comp || (j.wall && e.wall && j.run === e.run && j.run != null)) continue;
      if (e.above.includes(j) || e.below.includes(j)) continue;
      if (Math.abs(j.x - e.x) < e.he[0] + j.he[0] - 0.02 && Math.abs(j.z - e.z) < e.he[2] + j.he[2] - 0.02 && Math.abs(j.y - e.y) < e.he[1] + j.he[1] - 0.02) issues.push(`${tag} overlaps piece #${j.i}${j.wall ? ' (wall)' : ''}`);
    }
  }
  bad += issues.length;
  console.log(`${id.padEnd(8)} pieces ${String(B.brk.length).padStart(3)}  new ${String(walls.length).padStart(3)}  on-floor-linked ${walls.filter(e => e.below.some(b => b.floor)).length}${issues.length ? '\n   ' + issues.join('\n   ') : ''}`);
}
console.log(bad ? `${bad} issue(s)` : 'no issues');
process.exitCode = bad ? 1 : 0;
