// Forged-attack weapon models (client only): built from a few boxes and cylinders, grip at the origin, the weapon
// pointing along +Y. The attack's colour glows on the blade, so a fire sword glows orange and an ice axe blue.
import * as THREE from 'three';

const geos = new Map(), mats = new Map();
const G = (k, make) => { if (!geos.has(k)) geos.set(k, make()); return geos.get(k); };
const box = (w, h, d) => G(`b${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d));
const cyl = (r0, r1, h, n = 10) => G(`c${r0},${r1},${h},${n}`, () => new THREE.CylinderGeometry(r0, r1, h, n));
const cone = (r, h) => G(`k${r},${h}`, () => new THREE.ConeGeometry(r, h, 8));
const ball = (r) => G(`s${r}`, () => new THREE.SphereGeometry(r, 14, 10));
function M(color, glow = null, k = 0, metal = 0.2, rough = 0.5) {
  const key = color + (glow || '') + k + metal + rough;
  if (!mats.has(key)) mats.set(key, new THREE.MeshStandardMaterial({ color, metalness: metal, roughness: rough, emissive: glow || '#000000', emissiveIntensity: k }));
  return mats.get(key);
}
function part(g, geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.castShadow = true; g.add(m); return m; }

// how each one flies when thrown: 'point' (tip first), 'flip' (end over end) or 'flat' (spinning like a frisbee)
export const WEAPON_FLIGHT = { sword: 'flip', dagger: 'point', axe: 'flip', hammer: 'flip', spear: 'point', trident: 'point', scythe: 'flip', shuriken: 'flat', boomerang: 'flat', pan: 'flip', bat: 'flip', anchor: 'flip', guitar: 'flip' };

export function makeWeapon(kind, col) {
  const g = new THREE.Group(), steel = M('#d9e1ea', col, 0.35, 0.8, 0.25), wood = M('#7a4a2a', null, 0, 0, 0.8), dark = M('#3b3f47', col, 0.2, 0.6, 0.4), grip = M('#2b2b33', null, 0, 0.1, 0.7);
  switch (kind) {
    case 'sword': part(g, cyl(0.03, 0.03, 0.2), grip, 0, -0.04, 0); part(g, box(0.24, 0.045, 0.07), dark, 0, 0.07, 0); part(g, box(0.07, 0.78, 0.022), steel, 0, 0.48, 0); part(g, cone(0.05, 0.12), steel, 0, 0.93, 0); break;
    case 'dagger': part(g, cyl(0.028, 0.028, 0.14), grip, 0, -0.03, 0); part(g, box(0.14, 0.035, 0.05), dark, 0, 0.05, 0); part(g, box(0.055, 0.32, 0.018), steel, 0, 0.23, 0); part(g, cone(0.04, 0.09), steel, 0, 0.43, 0); break;
    case 'axe': part(g, cyl(0.03, 0.035, 0.8), wood, 0, 0.3, 0); part(g, box(0.12, 0.13, 0.05), dark, 0.05, 0.6, 0); part(g, box(0.16, 0.32, 0.03), steel, 0.17, 0.6, 0); part(g, box(0.04, 0.36, 0.025), steel, 0.26, 0.6, 0); break;
    case 'hammer': part(g, cyl(0.03, 0.035, 0.75), wood, 0, 0.28, 0); part(g, box(0.36, 0.2, 0.2), dark, 0, 0.66, 0); break;
    case 'spear': part(g, cyl(0.025, 0.025, 1.5), wood, 0, 0.5, 0); part(g, cone(0.065, 0.26), steel, 0, 1.38, 0); break;
    case 'trident': part(g, cyl(0.025, 0.025, 1.25), wood, 0, 0.4, 0); part(g, box(0.3, 0.04, 0.04), dark, 0, 1.03, 0); for (const x of [-0.13, 0, 0.13]) part(g, cone(0.035, 0.26), steel, x, 1.18, 0); break;
    case 'scythe': part(g, cyl(0.025, 0.025, 1.35), wood, 0, 0.45, 0); part(g, box(0.62, 0.07, 0.02), steel, 0.28, 1.08, 0, 0, 0, -0.35); break;
    case 'shuriken': part(g, box(0.5, 0.08, 0.02), steel, 0, 0, 0, 0, 0, 0.785); part(g, box(0.5, 0.08, 0.02), steel, 0, 0, 0, 0, 0, -0.785); part(g, cyl(0.06, 0.06, 0.03, 8), dark, 0, 0, 0, 1.57, 0, 0); break;
    case 'boomerang': part(g, box(0.46, 0.09, 0.03), wood, 0.16, 0.1, 0, 0, 0, 0.6); part(g, box(0.46, 0.09, 0.03), wood, -0.16, 0.1, 0, 0, 0, -0.6); break;
    case 'pan': part(g, box(0.045, 0.32, 0.03), grip, 0, 0.12, 0); part(g, cyl(0.24, 0.21, 0.05, 16), dark, 0, 0.48, 0, 1.57, 0, 0); break;
    case 'bat': part(g, cyl(0.065, 0.03, 0.85, 10), wood, 0, 0.36, 0); break;
    case 'anchor': part(g, box(0.06, 0.8, 0.06), dark, 0, 0.35, 0); part(g, box(0.3, 0.05, 0.05), dark, 0, 0.68, 0); part(g, box(0.5, 0.06, 0.06), dark, 0, -0.02, 0); for (const s of [-1, 1]) part(g, cone(0.05, 0.16), dark, s * 0.26, 0.06, 0, 0, 0, -s * 0.5); break;
    case 'guitar': part(g, box(0.05, 0.55, 0.04), wood, 0, 0.62, 0); part(g, box(0.36, 0.42, 0.09), M('#d23b3b', col, 0.15, 0.1, 0.4), 0, 0.15, 0); break;
    default: { // an orb of the attack's colour with a bright core
      const own = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.75 }); own.userData.own = true;
      part(g, ball(0.3), own, 0, 0, 0);
      part(g, ball(0.15), M('#ffffff', '#ffffff', 1.5), 0, 0, 0);
    }
  }
  return g;
}
// the orb's own material is made per orb: free that one (the shared, cached ones stay)
export function freeWeapon(g) { g.removeFromParent(); g.traverse(o => { if (o.material?.userData?.own) o.material.dispose(); }); }
