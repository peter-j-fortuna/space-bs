// Rounded toy ships built from capsules, spheres and cones. Every class keeps its own silhouette.
// A hull is baked into one geometry per class and owner colour, so a ship is one draw call and a fleet on the map is
// one instanced draw call per class.
import * as THREE from 'three';
import { toy, bake, bakedMaterial } from './materials.js';

const G = {};
const geo = (k, f) => G[k] ?? (G[k] = f());
const part = (g, m, x = 0, y = 0, z = 0, sx = 1, sy = sx, sz = sx, rx = 0, ry = 0, rz = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.scale.set(sx, sy, sz); o.rotation.set(rx, ry, rz); return o; };
const sph = () => geo('s', () => new THREE.SphereGeometry(1, 8, 6));
const dot = () => geo('o', () => new THREE.SphereGeometry(1, 6, 4));
const cap = () => geo('c', () => new THREE.CapsuleGeometry(0.5, 1, 2, 8));
const cone = () => geo('k', () => new THREE.ConeGeometry(0.5, 1, 8));
const box = () => geo('b', () => new THREE.BoxGeometry(1, 1, 1));
const cyl = () => geo('y', () => new THREE.CylinderGeometry(0.5, 0.5, 1, 5));
const ring = () => geo('r', () => new THREE.TorusGeometry(1, 0.12, 4, 10));
const H = Math.PI / 2;
const WHITE = '#f4f7ff', PALE = '#c9d4f2', STEEL = '#8fa3d9', DARK = '#5b6ea6';
const jet = (z, s = 0.28, c = '#9be7ff') => part(dot(), toy(c, { emissive: c, glow: 3 }), 0, 0, z, s, s, s * 1.5);

// Ships point along +z. Each carries one stripe in its owner's colour and a glowing engine.
const HULLS = {
  // a ball with a dish
  probe: (c) => [part(sph(), toy(WHITE, { rough: 0.3 }), 0, 0, 0, 0.5), part(ring(), toy(c, { emissive: c, glow: 0.6 }), 0, 0, 0, 0.56, 0.56, 0.56, H), part(dot(), toy(PALE, { rough: 0.3 }), 0, 0.56, 0.16, 0.46, 0.1, 0.46, -0.5),
    part(cyl(), toy(DARK), 0, 0.2, -0.5, 0.05, 0.7, 0.05, 0.9), jet(-0.55, 0.16)],
  // a tubby barge with crates on its back
  hauler: (c) => [part(cap(), toy('#c98a5a'), 0, 0, 0, 1.3, 1.6, 0.9, H), part(sph(), toy(WHITE, { rough: 0.25 }), 0, 0.18, 1.0, 0.44, 0.38, 0.4), part(box(), toy(c), 0, 0.02, 0.1, 1.36, 0.16, 0.5),
    part(box(), toy('#ffcc33', { rough: 0.3 }), -0.28, 0.6, -0.1, 0.5), part(box(), toy(c, { emissive: c, glow: 0.4 }), 0.3, 0.58, 0.05, 0.46), part(box(), toy('#ff70a6'), 0, 0.56, -0.62, 0.42), jet(-1.2, 0.3)],
  // a dart
  corvette: (c) => [part(cone(), toy(WHITE, { rough: 0.25 }), 0, 0, 0.25, 0.72, 2.1, 0.6, H), part(cone(), toy(c, { emissive: c, glow: 0.35 }), 0, -0.02, -0.35, 2.0, 1.3, 0.14, H),
    part(cone(), toy(c), 0, 0.3, -0.6, 0.12, 0.7, 0.5, H * 0.6), jet(-0.85, 0.2)],
  // a wedge with side pods
  frigate: (c) => [part(cone(), toy(PALE, { rough: 0.3 }), 0, 0, 0.2, 1.7, 2.9, 0.75, H), part(sph(), toy(WHITE, { rough: 0.2 }), 0, 0.3, -0.25, 0.4, 0.3, 0.55),
    part(dot(), toy(c, { emissive: c, glow: 0.3 }), 0.95, 0, -0.5, 0.24, 0.24, 0.78), part(dot(), toy(c, { emissive: c, glow: 0.3 }), -0.95, 0, -0.5, 0.24, 0.24, 0.78),
    part(dot(), toy('#9be7ff', { emissive: '#9be7ff', glow: 3 }), 0.95, 0, -1.3, 0.18), part(dot(), toy('#9be7ff', { emissive: '#9be7ff', glow: 3 }), -0.95, 0, -1.3, 0.18), jet(-1.3, 0.24)],
  // a fat capsule with legs
  dropship: (c) => [part(cap(), toy(STEEL, { rough: 0.35 }), 0, 0.15, 0, 1.5, 1.0, 1.4, H), part(ring(), toy(c, { emissive: c, glow: 0.4 }), 0, 0.15, 0, 0.78, 0.78, 0.7), part(dot(), toy('#c8f6ff', { rough: 0.1, emissive: '#5fd3f0', glow: 0.5 }), 0, 0.42, 0.75, 0.34, 0.26, 0.3),
    ...[[-0.6, -0.55], [0.6, -0.55], [-0.6, 0.55], [0.6, 0.55]].map(([x, z]) => part(cyl(), toy(DARK), x * 1.05, -0.55, z, 0.16, 0.7, 0.16, 0, 0, x > 0 ? 0.3 : -0.3)),
    ...[[-0.6, -0.55], [0.6, -0.55], [-0.6, 0.55], [0.6, 0.55]].map(([x, z]) => part(box(), toy(PALE), x * 1.25, -0.92, z, 0.34, 0.1, 0.34)), jet(-1.15, 0.26, '#ffcc33')],
  // a long whale of a ship with a bridge tower
  dreadnought: (c) => [part(cap(), toy(DARK, { rough: 0.35 }), 0, 0, 0, 1.6, 3.4, 1.4, H), part(sph(), toy(STEEL, { rough: 0.35 }), 0, -0.25, 0.3, 0.95, 0.6, 2.0), part(box(), toy(PALE), 0, 0.95, -0.7, 0.62, 0.9, 0.9), part(dot(), toy('#c8f6ff', { emissive: '#5fd3f0', glow: 1.2 }), 0, 1.25, -0.4, 0.2, 0.14, 0.3),
    part(box(), toy(c, { emissive: c, glow: 0.4 }), 0, 0.05, 0.4, 1.72, 0.22, 1.1), part(cone(), toy(c), 0, 0.5, -2.2, 0.16, 1.2, 1.3, H * 0.5), part(cone(), toy(DARK), 1.0, 0, -2.0, 0.9, 1.2, 0.12, H, 0, -0.5), part(cone(), toy(DARK), -1.0, 0, -2.0, 0.9, 1.2, 0.12, H, 0, 0.5),
    part(dot(), toy(WHITE, { emissive: '#fffbe0', glow: 1.4 }), 0.45, 0.25, 2.0, 0.16), part(dot(), toy(WHITE, { emissive: '#fffbe0', glow: 1.4 }), -0.45, 0.25, 2.0, 0.16), jet(-2.45, 0.42), jet(-2.3, 0.26, '#ff8a3c')],
  // a dart with a ragged fin, in Exile magenta
  corsair: () => [part(cone(), toy('#c2267a', { rough: 0.3 }), 0, 0, 0.25, 0.72, 2.1, 0.6, H), part(cone(), toy('#5a1040'), 0, -0.02, -0.35, 1.8, 1.2, 0.14, H),
    ...[0, 1, 2].map(i => part(cone(), toy('#ff5fa8', { emissive: '#ff5fa8', glow: 0.9 }), 0, 0.3 + (i % 2) * 0.12, -0.15 - i * 0.36, 0.1, 0.55 + (i % 2) * 0.25, 0.3, -0.2)), jet(-0.85, 0.2, '#ff5fa8')],
};
const RANK = ['dreadnought', 'frigate', 'dropship', 'hauler', 'corvette', 'corsair', 'probe'];
const hull = (cls, color) => { const k = HULLS[cls] ? cls : 'corvette'; return bake(HULLS[k](color), `ship|${k}|${k === 'corsair' ? '' : color}`)[0].geometry; };
export const hullTriangles = (cls) => hull(cls, '#ffffff').attributes.position.count / 3;

// One ship: a single mesh.
export function buildShip(cls, color) {
  const m = new THREE.Mesh(hull(cls, color), bakedMaterial());
  m.userData.cls = cls;
  return m;
}
// Which hulls stand for a fleet: at most 12, the mix in proportion with at least one of every class present.
// Without known ships (an unidentified fleet) it is drawn by size class.
function mix(ships, size) {
  let list = [];
  if (ships) {
    const counts = RANK.map(c => [c, Number(ships[c] ?? 0)]).filter(x => x[1] > 0), total = counts.reduce((a, x) => a + x[1], 0), n = Math.min(12, total);
    const slots = counts.map(([c, k]) => [c, Math.max(1, Math.round(n * k / total))]);
    for (let extra = slots.reduce((a, x) => a + x[1], 0) - n; extra > 0; extra--) slots.reduce((a, x) => (x[1] > a[1] ? x : a))[1]--;
    for (const [c, k] of slots) for (let i = 0; i < k; i++) list.push(c);
  } else list = Array.from({ length: { S: 2, M: 4, L: 7, XL: 10 }[size] ?? 2 }, () => 'corvette');
  return list.length ? list : ['probe'];
}
// The place of hull i in a wedge behind the leader.
const slot = (i, out = new THREE.Vector3()) => { const row = Math.floor((Math.sqrt(8 * i + 1) - 1) / 2), col = i - row * (row + 1) / 2; return out.set((col - row / 2) * 3.4, 0, -row * 3.2); };

// A formation of separate ships, for battle replays where each one acts on its own.
export function buildFleet(ships, size, color) {
  const g = new THREE.Group();
  mix(ships, size).forEach((cls, i) => { const s = buildShip(cls, color); slot(i, s.position); g.add(s); });
  return g;
}
// Which hulls a fleet shows on the map, each with its place in the wedge and its own phase on the wave.
export const formation = (ships, size) => mix(ships, size).map((cls, i) => ({ cls, home: slot(i), ph: i * 1.7 }));
// Every ship on the map is drawn from one instanced mesh per class and owner colour, however many fleets there are.
// Each frame: begin(), add() a matrix per hull, end().
export class Armada {
  constructor(parent) { this.parent = parent; this.sets = new Map(); }
  begin() { for (const s of this.sets.values()) s.n = 0; }
  add(cls, color, matrix) {
    const k = (HULLS[cls] ? cls : 'corvette') + '|' + color; let s = this.sets.get(k);
    if (!s || s.n >= s.cap) s = this.grow(k, cls, color, s);
    s.im.setMatrixAt(s.n++, matrix);
  }
  grow(k, cls, color, old) {
    const cap = old ? old.cap * 2 : 16, im = new THREE.InstancedMesh(hull(cls, color), bakedMaterial(), cap); im.frustumCulled = false;
    if (old) { im.instanceMatrix.array.set(old.im.instanceMatrix.array); this.parent.remove(old.im); old.im.dispose(); }
    this.parent.add(im); const s = { im, cap, n: old ? old.n : 0 }; this.sets.set(k, s); return s;
  }
  end() { for (const s of this.sets.values()) { s.im.count = s.n; s.im.visible = s.n > 0; s.im.instanceMatrix.needsUpdate = true; } }
}
// The courier drone: a little round carrier with two rotors, holding a wrapped box with a bow.
const WRAP = ['#c98a5a', '#ffcc33', '#ff70a6', '#7b61ff', '#3ddc97'];
export function buildCourier(wrapper = 0) {
  const g = new THREE.Group(), c = WRAP[wrapper % 5];
  const still = [part(sph(), toy(WHITE, { rough: 0.25 }), 0, 1.5, 0, 0.6, 0.45, 0.6), part(dot(), toy('#9be7ff', { emissive: '#9be7ff', glow: 2 }), 0, 1.5, 0.5, 0.16), part(cyl(), toy(DARK), 0, 0.95, 0, 0.06, 0.7, 0.06),
    ...[-0.75, 0.75].map(x => part(cyl(), toy(DARK), x, 1.62, 0, 0.08, 0.3, 0.08)),
    part(box(), toy(c, { rough: 0.4 }), 0, 0.2, 0, 1.0, 0.9, 1.0), part(box(), toy(WHITE, { emissive: '#f4f7ff', glow: 0.5 }), 0, 0.2, 0, 1.04, 0.94, 0.22), part(box(), toy(WHITE, { emissive: '#f4f7ff', glow: 0.5 }), 0, 0.2, 0, 0.22, 0.94, 1.04),
    part(dot(), toy(WHITE), -0.18, 0.72, 0, 0.2, 0.14, 0.14), part(dot(), toy(WHITE), 0.18, 0.72, 0, 0.2, 0.14, 0.14)];
  g.add(...bake(still, 'courier|' + c));
  for (const x of [-0.75, 0.75]) { const r = part(geo('rotor', () => new THREE.CylinderGeometry(0.5, 0.5, 1, 10)), toy(PALE, { opacity: 0.6 }), x, 1.8, 0, 0.9, 0.03, 0.9); r.userData.rotor = true; g.add(r); }
  return g;
}
