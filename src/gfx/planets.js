// Little round worlds: a smooth globe per planet with toy buildings standing straight out of it.
import * as THREE from 'three';
import { mergeVertices, mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { toy, own, bake, flatten, bakedMaterial, Batch, planetMaterial, haloMaterial, textures, sprite, RAMP } from './materials.js';
import { fbm, hash, rng } from './noise.js';

export const PLANET_R = 9;
export const CORECOL = { forge: '#ff8a3c', tide: '#5fd3f0', bloom: '#9be564' };
export const CORE_OF = { ember: '#ff8a3c', brine: '#5fd3f0', spore: '#9be564' };

const G = new Map();
const geo = (k, f) => { if (!G.has(k)) G.set(k, f()); return G.get(k); };
const mesh = (g, m, x = 0, y = 0, z = 0, sx = 1, sy = sx, sz = sx) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.scale.set(sx, sy, sz); return o; };
const tag = (o, data) => { Object.assign(o.userData, data); return o; };
const rot = (o, x = 0, y = 0, z = 0) => { o.rotation.set(x, y, z); return o; };
const group = (...kids) => { const g = new THREE.Group(); kids.forEach(k => g.add(k)); return g; };
const at = (o, x, y, z) => { o.position.set(x, y, z); return o; };
const sph = () => geo('sph', () => new THREE.SphereGeometry(1, 14, 10));
const bead = () => geo('bead', () => new THREE.SphereGeometry(1, 6, 4));          // small lamps and berries
const gem = () => geo('gem', () => new THREE.OctahedronGeometry(1, 0));            // crystals keep their facets
const ball = () => geo('ball', () => new THREE.SphereGeometry(1, 10, 7));         // scenery by the dozen
const knob = () => geo('knob', () => new THREE.SphereGeometry(1, 8, 5));          // the same, seen from the map
const cyl = () => geo('cyl', () => new THREE.CylinderGeometry(1, 1, 1, 12));
const stick = () => geo('stick', () => new THREE.CylinderGeometry(1, 1, 1, 6));   // masts, trunks and legs
const taper = () => geo('taper', () => new THREE.CylinderGeometry(0.55, 1, 1, 12));
const cone = () => geo('cone', () => new THREE.ConeGeometry(1, 1, 12));
const box = () => geo('box', () => new RoundedBoxGeometry(1, 1, 1, 1, 0.16));
const dome = () => geo('dome', () => new THREE.SphereGeometry(1, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2));
const torus = () => geo('torus', () => new THREE.TorusGeometry(1, 0.09, 6, 22));
const fat = () => geo('fat', () => new THREE.TorusGeometry(1, 0.2, 8, 24));
const rock = () => geo('rock', () => new THREE.DodecahedronGeometry(1, 1));
const drum = () => geo('drum', () => new THREE.CylinderGeometry(1, 0.7, 1, 8));
const chip = () => geo('chip', () => { const g = mergeVertices(new THREE.IcosahedronGeometry(1, 0).deleteAttribute('uv').deleteAttribute('normal')); g.computeVertexNormals(); return g; });   // 20 triangles: a boulder seen from far away
const pebble = () => geo('pebble', () => { const g = mergeVertices(new THREE.IcosahedronGeometry(1, 1).deleteAttribute('uv').deleteAttribute('normal')); g.computeVertexNormals(); return g; });   // 80 triangles, round
const geoPlane = () => geo('plane', () => new THREE.PlaneGeometry(1, 1));
// a cone whose sides alternate between two colours: awnings and parasols
function striped(a, b, segs = 8) {
  return geo('stripe' + a + b + segs, () => {
    const g = new THREE.ConeGeometry(1, 1, segs).toNonIndexed(), n = g.attributes.position.count, col = new Float32Array(n * 3), ca = new THREE.Color(a), cb = new THREE.Color(b);
    for (let i = 0; i < n; i++) { const seg = Math.floor(i / 6), c = i < segs * 6 ? (seg % 2 ? ca : cb) : cb; col.set([c.r, c.g, c.b], i * 3); }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); return g;
  });
}
const VCOL = () => toy('#ffffff', { vertex: true, rim: '#f4f7ff', strength: 0.5 });

const geoCache = new Map();
function globe(type, seed, detail) {
  const key = type + '|' + seed + '|' + detail;
  if (geoCache.has(key)) return geoCache.get(key);
  let g = new THREE.IcosahedronGeometry(1, detail); g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = mergeVertices(g);
  const p = g.attributes.position, hs = new Float32Array(p.count), v = new THREE.Vector3(), s = hash(seed) % 9973, amp = { forge: 0.09, tide: 0, bloom: 0.11, vacant: 0.2 }[type];
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    const n = fbm(v.x * 1.5 + 5, v.y * 1.5 + 5, v.z * 1.5 + 5, s, 3);
    hs[i] = n; v.multiplyScalar(1 + (n - 0.5) * amp); p.setXYZ(i, v.x, v.y, v.z);
  }
  g.setAttribute('aH', new THREE.BufferAttribute(hs, 1)); g.computeVertexNormals();
  if (geoCache.size > 60) geoCache.delete(geoCache.keys().next().value);
  geoCache.set(key, g); return g;
}

// ---------------------------------------------------------------- structures
// Each is a chunky toy of a few rounded primitives. y is "up", away from the surface. Parts tagged spin, bob, wave or
// pulse move a little when the camera is close; a part tagged puff lets off sparkles now and then. Everything that
// stands still is baked into one mesh per toy (see bake() in materials.js), so a building costs one or two draw calls.
const STEEL = '#8fa3d9', DARK = '#5b6ea6', PALE = '#c9d4f2', WHITE = '#f4f7ff', GOLD = '#ffcc33';
const PROPS = {
  // a domed hall flying a flag in the owner's colour
  capitol: (c) => [
    mesh(cyl(), toy(PALE), 0, 0.08, 0, 0.78, 0.16, 0.78), mesh(cyl(), toy(WHITE), 0, 0.42, 0, 0.58, 0.56, 0.58),
    mesh(dome(), toy(GOLD, { rough: 0.25 }), 0, 0.7, 0, 0.64, 0.6, 0.64), mesh(bead(), toy(GOLD, { emissive: '#ffe066', glow: 0.9 }), 0, 1.34, 0, 0.1),
    mesh(stick(), toy(PALE), 0.5, 1.1, 0, 0.035, 1.6, 0.035),
    tag(group(mesh(box(), toy(c, { emissive: c, glow: 0.7 }), 0.24, 0, 0, 0.46, 0.3, 0.05)), { wave: 1, base: [0.5, 1.7, 0] }),
  ],
  // a drill tower: a tapered derrick, a spinning wheel and a pile of ore
  mine: () => [
    mesh(taper(), toy(STEEL), 0, 0.62, 0, 0.42, 1.24, 0.42), tag(mesh(cyl(), toy('#ff9f1c'), 0, 1.3, 0, 0.5, 0.12, 0.5), { spin: 2.4 }),
    tag(mesh(cone(), toy(DARK), 0, 1.48, 0, 0.16, 0.3, 0.16), { bob: 0.06 }), mesh(box(), toy(DARK), 0.62, 0.2, 0.1, 0.5, 0.4, 0.44),
    mesh(pebble(), toy(PALE, { rough: 0.4 }), -0.55, 0.14, 0.3, 0.22), mesh(pebble(), toy('#9be7ff', { emissive: '#9be7ff', glow: 1.2 }), -0.4, 0.12, 0.55, 0.14),
  ],
  // fat tanks and a chimney
  refinery: () => [
    mesh(cyl(), toy('#c77dff', { rough: 0.25 }), -0.32, 0.4, 0, 0.38, 0.8, 0.38), mesh(sph(), toy('#c77dff', { rough: 0.25 }), -0.32, 0.8, 0, 0.38),
    mesh(sph(), toy('#9a5bd6', { rough: 0.25 }), 0.36, 0.3, 0.16, 0.36, 0.42, 0.36), mesh(torus(), toy(PALE), -0.32, 0.45, 0, 0.4),
    mesh(stick(), toy(PALE), 0.36, 0.95, -0.22, 0.1, 1.3, 0.1), tag(mesh(stick(), toy('#ff5fa8', { emissive: '#ff5fa8', glow: 0.8 }), 0.36, 1.5, -0.22, 0.13, 0.14, 0.13), { puff: '#c77dff' }),
  ],
  // a pump with a glowing bulb in the core's colour
  extractor: (c, core) => [
    mesh(taper(), toy(DARK), 0, 0.3, 0, 0.46, 0.6, 0.46), tag(mesh(sph(), toy(core, { emissive: core, glow: 1.8, rough: 0.2 }), 0, 0.98, 0, 0.42), { pulse: 0.08 }),
    rot(mesh(torus(), toy(PALE), 0, 0.62, 0, 0.5), Math.PI / 2), tag(mesh(box(), toy(STEEL), 0.5, 0.75, 0, 0.5, 0.12, 0.16), { nod: 0.25 }),
  ],
  // market stalls under striped awnings
  hub: () => [
    mesh(box(), toy('#ff70a6'), -0.36, 0.24, 0, 0.56, 0.48, 0.5), mesh(striped('#ff5a5f', WHITE), VCOL(), -0.36, 0.72, 0, 0.56, 0.44, 0.56),
    mesh(box(), toy('#3ddc97'), 0.38, 0.2, 0.14, 0.5, 0.4, 0.46), mesh(striped('#3a86ff', '#ffd23f'), VCOL(), 0.38, 0.6, 0.14, 0.5, 0.4, 0.5),
    mesh(bead(), toy(GOLD, { emissive: GOLD, glow: 1.2 }), 0, 0.14, 0.5, 0.12), mesh(bead(), toy('#ff8a3c', { emissive: '#ff8a3c', glow: 1.2 }), 0.2, 0.12, 0.62, 0.1),
  ],
  // a gantry with a hull in it
  shipyard: (c) => [
    mesh(box(), toy(STEEL), -0.52, 0.62, 0, 0.16, 1.24, 0.5), mesh(box(), toy(STEEL), 0.52, 0.62, 0, 0.16, 1.24, 0.5), mesh(box(), toy('#ff9f1c'), 0, 1.3, 0, 1.24, 0.16, 0.56),
    tag(group(rot(mesh(ball(), toy(WHITE, { rough: 0.25 }), 0, 0, 0, 0.26, 0.26, 0.56)), mesh(box(), toy(c), 0, 0.05, -0.1, 0.56, 0.08, 0.2)), { bob: 0.05, base: [0, 0.6, 0] }),
    mesh(stick(), toy(DARK), 0, 1.02, 0, 0.03, 0.4, 0.03),
  ],
  // a little fort
  barracks: (c) => [
    mesh(box(), toy('#c98a5a'), 0, 0.34, 0, 0.96, 0.68, 0.76), mesh(box(), toy('#7a4b12'), 0, 0.22, 0.38, 0.3, 0.44, 0.06),
    mesh(cyl(), toy('#a0785a'), -0.5, 0.5, 0.36, 0.2, 1.0, 0.2), mesh(cyl(), toy('#a0785a'), 0.5, 0.5, 0.36, 0.2, 1.0, 0.2),
    mesh(cone(), toy('#d9412b'), -0.5, 1.18, 0.36, 0.27, 0.36, 0.27), mesh(cone(), toy('#d9412b'), 0.5, 1.18, 0.36, 0.27, 0.36, 0.27),
    tag(group(mesh(box(), toy(c, { emissive: c, glow: 0.6 }), 0.14, 0, 0, 0.26, 0.18, 0.04)), { wave: 1, base: [0, 0.98, -0.2] }), mesh(stick(), toy(PALE), 0, 0.84, -0.2, 0.025, 0.4, 0.025),
  ],
  // an emitter dish
  shield: () => [
    mesh(taper(), toy(DARK), 0, 0.26, 0, 0.22, 0.52, 0.22), rot(mesh(dome(), toy('#5fd3f0', { emissive: '#1f9bd1', glow: 1.0, rough: 0.2, side: 1 }), 0, 0.92, 0, 0.56, 0.34, 0.56), Math.PI),
    tag(mesh(bead(), toy('#c8f6ff', { emissive: '#9be7ff', glow: 2.4 }), 0, 1.02, 0, 0.14), { pulse: 0.25 }),
  ],
  // a turning radar ear
  sensor: () => [
    mesh(taper(), toy(DARK), 0, 0.4, 0, 0.14, 0.8, 0.14),
    tag(group(rot(mesh(dome(), toy(WHITE, { rough: 0.3, side: 1 }), 0, 0, 0, 0.46, 0.26, 0.46), -2.2), mesh(bead(), toy('#ff5fa8', { emissive: '#ff5fa8', glow: 2 }), 0, 0.1, 0.2, 0.08)), { spin: 1.1, base: [0, 1.0, 0] }),
  ],
  // a round safe door set in a hill
  vault: () => [
    mesh(sph(), toy(DARK), 0, 0.05, 0, 0.66, 0.5, 0.66), rot(mesh(cyl(), toy(GOLD, { rough: 0.22 }), 0, 0.26, 0.56, 0.3, 0.1, 0.3), Math.PI / 2 - 0.35),
    tag(group(mesh(box(), toy(PALE), 0, 0, 0, 0.36, 0.05, 0.05), mesh(box(), toy(PALE), 0, 0, 0, 0.05, 0.36, 0.05)), { roll: 0.5, base: [0, 0.3, 0.63], tilt: -0.35 }),
  ],
  // a glass dome full of green
  biodome: () => [
    mesh(cyl(), toy(PALE), 0, 0.05, 0, 0.68, 0.1, 0.68), mesh(ball(), toy('#3fb550'), -0.16, 0.2, 0.05, 0.3, 0.26, 0.3), mesh(ball(), toy('#9be564'), 0.2, 0.16, -0.1, 0.24, 0.2, 0.24),
    mesh(bead(), toy('#ff7ac8', { emissive: '#ff7ac8', glow: 0.8 }), 0.05, 0.3, 0.24, 0.07), mesh(dome(), toy('#c8f6ff', { opacity: 0.38, rough: 0.08, strength: 1.5 }), 0, 0.08, 0, 0.64),
  ],
};
// Five giant landmarks that can be told apart from the map.
const RAINBOW = ['#ff5a5f', '#ffd23f', '#3ddc97', '#3a86ff'];
const WONDERS = [
  // 1 Free Lunch Program: a floating picnic table under a striped parasol
  () => [tag(group(
    mesh(cyl(), toy(WHITE), 0, 0.9, 0, 0.95, 0.1, 0.95), mesh(stick(), toy('#a0785a'), 0, 0.5, 0, 0.09, 0.8, 0.09), mesh(stick(), toy(PALE), 0, 1.5, 0, 0.04, 1.2, 0.04),
    mesh(striped('#ff5a5f', WHITE, 10), VCOL(), 0, 2.2, 0, 1.25, 0.5, 1.25), mesh(bead(), toy('#ff5a5f'), 0, 2.48, 0, 0.09),
    mesh(bead(), toy('#ffd23f', { emissive: '#ffd23f', glow: 0.6 }), 0.45, 1.02, 0.2, 0.13), mesh(bead(), toy('#ff70a6'), -0.3, 1.02, 0.4, 0.11), mesh(bead(), toy('#3ddc97'), -0.2, 1.02, -0.45, 0.12)), { bob: 0.12, base: [0, 0.35, 0] }),
    rot(mesh(torus(), toy('#ffe066', { emissive: '#ffe066', glow: 1.4 }), 0, 0.12, 0, 0.6), Math.PI / 2)],
  // 2 Department of Naps: a crescent with a hammock slung between its tips
  () => [tag(group(
    rot(mesh(geo('crescent', () => new THREE.TorusGeometry(1, 0.2, 8, 18, Math.PI * 1.3)), toy('#c77dff', { emissive: '#7b61ff', glow: 0.7, rough: 0.3 }), 0, 0, 0, 0.95), 0, 0, Math.PI * 0.85),
    rot(mesh(geo('hammock', () => new THREE.TorusGeometry(1, 0.07, 5, 12, Math.PI * 0.8)), toy('#ffd23f'), 0, 0.42, 0, 0.72, 0.5, 0.72), 0, 0, Math.PI * 1.1),
    mesh(ball(), toy(WHITE), 0.12, 0.06, 0, 0.2, 0.11, 0.2), mesh(bead(), toy('#ffe066', { emissive: '#ffe066', glow: 1.8 }), 0.55, 1.1, 0, 0.09)), { sway: 0.14, bob: 0.08, base: [0, 1.5, 0] }),
    mesh(taper(), toy(DARK), 0, 0.25, 0, 0.2, 0.5, 0.2)],
  // 3 Infinite Parking: a spiral tower
  () => [mesh(cyl(), toy(DARK), 0, 1.3, 0, 0.16, 2.6, 0.16), ...Array.from({ length: 7 }, (_, i) => mesh(cyl(), toy(i % 2 ? STEEL : PALE), Math.cos(i * 1.1) * 0.2, 0.2 + i * 0.36, Math.sin(i * 1.1) * 0.2, 0.86 - i * 0.07, 0.12, 0.86 - i * 0.07)),
    ...Array.from({ length: 7 }, (_, i) => mesh(bead(), toy(RAINBOW[i % 4], { emissive: RAINBOW[i % 4], glow: 1.3 }), Math.cos(i * 1.1) * 0.2 + Math.cos(i * 2.3) * (0.66 - i * 0.06), 0.33 + i * 0.36, Math.sin(i * 1.1) * 0.2 + Math.sin(i * 2.3) * (0.66 - i * 0.06), 0.08)),
    mesh(bead(), toy(GOLD, { emissive: GOLD, glow: 1.6 }), 0, 2.74, 0, 0.14)],
  // 4 Ministry of Good Vibes: a rainbow beacon dish
  () => [mesh(taper(), toy(DARK), 0, 0.7, 0, 0.2, 1.4, 0.2), rot(mesh(dome(), toy(WHITE, { rough: 0.3, side: 1 }), 0, 2.1, 0, 0.95, 0.5, 0.95), Math.PI),
    ...RAINBOW.map((c, i) => tag(rot(mesh(geo('hoop', () => new THREE.TorusGeometry(1, 0.09, 5, 16)), own(toy(c, { emissive: c, glow: 1.1, opacity: 0.99 })), 0, 2.0, 0, 0.3), Math.PI / 2), { rise: i / 4 }))],
  // 5 The Utopia Engine: a golden halo floating over the pole
  () => [tag(rot(mesh(fat(), toy(GOLD, { emissive: GOLD, glow: 1.0, rough: 0.2 }), 0, 3.0, 0, 1.55, 1.55, 0.6), Math.PI / 2), { bob: 0.12 }),
    tag(rot(mesh(torus(), toy('#ffe066', { emissive: '#ffe066', glow: 1.3 }), 0, 3.0, 0, 1.05), Math.PI / 2), { spinZ: 0.8, bob: 0.12 }), tag(mesh(bead(), toy(WHITE, { emissive: '#ffe066', glow: 1.8 }), 0, 3.0, 0, 0.16), { pulse: 0.3, puff: '#ffcc33', bob: 0.12 })],
];
const STATIONS = {
  // a ring of round berths
  dock: (n) => [rot(mesh(fat(), toy(STEEL), 0, 0, 0, 0.9), Math.PI / 2), mesh(ball(), toy(PALE), 0, 0, 0, 0.3), ...Array.from({ length: n }, (_, i) => mesh(bead(), toy(WHITE, { emissive: '#9be7ff', glow: 0.5 }), Math.cos(i * 1.256) * 0.9, 0, Math.sin(i * 1.256) * 0.9, 0.26))],
  // a hex pad with stubby cannons
  platform: (n) => [mesh(geo('hex', () => new THREE.CylinderGeometry(1, 0.8, 0.3, 6)), toy(DARK), 0, 0, 0, 0.8), ...Array.from({ length: n }, (_, i) => rot(mesh(stick(), toy('#ff5fa8', { emissive: '#c2267a', glow: 1.2 }), Math.cos(i * 1.256) * 0.52, 0.32, Math.sin(i * 1.256) * 0.52, 0.1, 0.5, 0.1), Math.sin(i * 1.256) * 0.4, 0, -Math.cos(i * 1.256) * 0.4))],
  // a string of paper lanterns that bobs as one
  bazaar: (n) => [tag(group(...Array.from({ length: n + 1 }, (_, i) => { const c = ['#ff8a3c', '#5fd3f0', '#9be564', '#ffcc33'][i % 4]; return mesh(bead(), toy(c, { emissive: c, glow: 1.4 }), (i - n / 2) * 0.56, -Math.cos((i - n / 2) * 0.5) * 0.3, 0, 0.24, 0.3, 0.24); })), { bob: 0.06 })],
};
export const SPOTS = ['capitol', 'mine', 'refinery', 'extractor', 'hub', 'shipyard', 'barracks', 'shield', 'sensor', 'vault', 'biodome'];
const UP = new THREE.Vector3(0, 1, 0);
const polar = (theta, az) => new THREE.Vector3(Math.sin(theta) * Math.cos(az), Math.cos(theta), Math.sin(theta) * Math.sin(az));
// The Capitol stands on the pole, where it shows from every side. Five buildings ring it, five more stand further down,
// four Wonders break the outline at the equator, and the fifth floats over the pole.
const TURN = Math.PI * 2 / 5;
const SPOT_DIRS = SPOTS.map((_, i) => (i === 0 ? UP.clone() : i <= 5 ? polar(0.6, (i - 1) * TURN) : polar(1.08, (i - 5.5) * TURN)));
const WONDER_DIRS = [0, 1, 2, 3].map(i => polar(1.55, i * TURN)).concat([UP.clone()]);
const PLUME_DIRS = [0.5, 2.5, 4.5].map(i => polar(0.33, i * TURN));
const TAKEN = [...SPOT_DIRS, ...WONDER_DIRS.slice(0, 4)];
// n seeded directions that keep clear of the building spots and of each other, and mostly where the camera looks
function freeDirs(r, n, clear = 0.9, apart = 0.94, ymin = -0.45) {
  const out = [];
  for (let tries = 0; out.length < n && tries < n * 40; tries++) {
    const d = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
    if (d.y < ymin || TAKEN.some(t => t.dot(d) > clear) || out.some(o => o.dot(d) > apart)) continue;
    out.push(d);
  }
  return out;
}
function stand(parent, parts, dir, radius, scale) {
  const g = new THREE.Group(); parts.forEach(p => { if (p.userData.base) p.position.fromArray(p.userData.base); g.add(p); });
  g.position.copy(dir).multiplyScalar(radius); g.quaternion.setFromUnitVectors(UP, dir); g.scale.setScalar(scale);
  g.userData.dir = dir.clone(); parent.add(g); return g;
}
// Scenery does not move, so it is not stood up as objects: every part is merged into one geometry per planet.
const _g = new THREE.Object3D();
function plant(batch, parts, dir, radius, scale) {
  _g.position.copy(dir).multiplyScalar(radius); _g.quaternion.setFromUnitVectors(UP, dir); _g.scale.setScalar(scale); _g.updateMatrix();
  for (const p of parts) batch.add(p, _g.matrix);
}
// The dressing of a planet type: volcanoes, islands under drifting clouds, giant treetops. Seeded by the planet, built
// once per level of detail and kept, because planets are rebuilt whenever anything on them changes.
const dressCache = new Map();
function dressing(type, seed, detail) {
  const key = type + '|' + seed + '|' + detail; if (dressCache.has(key)) return dressCache.get(key);
  const r = rng(seed), ground = new Batch(), sky = new Batch(), vents = [];
  if (type === 'forge') {
    for (const d of freeDirs(r, 3, 0.95, 0.5, -0.2)) { vents.push(d); plant(ground, [mesh(taper(), toy('#5a1418', { rim: '#ff8a3c' }), 0, 0.55, 0, 1.0, 1.1, 1.0), mesh(cyl(), toy('#ff8a3c', { emissive: '#ffd166', glow: 2.6 }), 0, 1.08, 0, 0.5, 0.06, 0.5)], d, PLANET_R * 0.97, 1.7); }
    for (const d of freeDirs(r, detail ? 12 : 7, 0.97, 0.93)) plant(ground, [mesh(pebble(), toy('#3b0d12', { rim: '#d9412b' }), 0, 0.2, 0, 0.5 + r() * 0.5)], d, PLANET_R * 0.99, 1);
  }
  if (type === 'tide') {
    for (const d of freeDirs(r, detail ? 7 : 5, 0.955, 0.8, -0.3)) {
      const big = r() > 0.4, parts = [mesh(sph(), toy('#ffe9a8', { rim: '#fffbe0', rough: 0.8, emissive: '#c98a1a', glow: 0.25 }), 0, 0, 0, 1.5 + r(), 0.5, 1.3 + r())];
      if (big) parts.push(rot(mesh(stick(), toy('#a0785a'), 0.1, 0.75, 0, 0.09, 1.0, 0.09), 0, 0, -0.2), ...[0, 2.1, 4.2].map(a => rot(mesh(bead(), toy('#3fb550'), 0.2 + Math.cos(a) * 0.3, 1.25, Math.sin(a) * 0.3, 0.42, 0.12, 0.2), 0, -a, 0.3)));
      else parts.push(mesh(pebble(), toy(PALE), 0.3, 0.4, 0.1, 0.3));
      plant(ground, parts, d, PLANET_R * 0.995, 1);
    }
    for (let i = 0; i < 6; i++) {
      const d = new THREE.Vector3(r() - 0.5, (r() - 0.5) * 0.7, r() - 0.5).normalize(); _g.position.copy(d).multiplyScalar(PLANET_R * 1.2); _g.scale.setScalar(1); _g.lookAt(0, 0, 0); _g.updateMatrix();
      for (let k = 0; k < 3; k++) sky.add(mesh(detail ? ball() : knob(), toy(WHITE, { strength: 0.5 }), k * 0.95 - 0.95, k === 1 ? 0.3 : 0, 0, 0.75 + (k === 1 ? 0.35 : 0), 0.6 + (k === 1 ? 0.25 : 0), 0.7), _g.matrix);
    }
  }
  if (type === 'bloom') {
    const greens = ['#3fb550', '#6fd04a', '#1f8a3a'];
    freeDirs(r, detail ? 52 : 30, 0.955, 0.982, -0.6).forEach((d, i) => {   // from the map a treetop is a few pixels wide: no trunk, fewer triangles
      const s = 0.55 + r() * 0.4, top = mesh(detail ? sph() : knob(), toy(greens[i % 3], { strength: 0.45 }), 0, 0.6 + s, 0, s, s * 0.92, s);
      plant(ground, detail ? [mesh(stick(), toy('#a0785a'), 0, 0.3, 0, 0.13, 0.6, 0.13), top, ...(i % 5 === 0 ? [mesh(bead(), toy('#ff7ac8', { emissive: '#ff7ac8', glow: 0.9 }), s * 0.6, 0.7 + s * 1.3, 0.1, 0.13)] : [])] : [top], d, PLANET_R * 0.99, (1.15 + r() * 0.6) * (d.y > 0.55 ? 0.62 : 1));   // smaller round the pole, so the town shows
    });
  }
  const out = { ground: ground.build(), sky: sky.build(), vents };
  if (dressCache.size > 40) { const old = dressCache.keys().next().value, o = dressCache.get(old); o.ground?.dispose(); o.sky?.dispose(); dressCache.delete(old); }
  dressCache.set(key, out); return out;
}
// Collects the little idle motions of a prop's tagged parts into one function of time.
function animate(root, list) {
  root.traverse(o => {
    const u = o.userData, p0 = o.position.clone(), s0 = o.scale.clone(), ph = (o.id % 17) * 0.7;
    if (u.spin) list.push(t => { o.rotation.y = t * u.spin; });
    if (u.spinZ) list.push(t => { o.rotation.z = t * u.spinZ; });
    if (u.roll) list.push(t => { o.rotation.set(u.tilt ?? 0, 0, Math.sin(t * u.roll) * 1.2); });
    if (u.bob) list.push(t => { o.position.y = p0.y + Math.sin(t * 1.6 + ph) * u.bob; });
    if (u.sway) list.push(t => { o.rotation.z = Math.sin(t * 0.9 + ph) * u.sway; });
    if (u.wave) list.push(t => { o.rotation.y = Math.sin(t * 3.1 + ph) * 0.45; });
    if (u.nod) list.push(t => { o.rotation.z = Math.sin(t * 2.2 + ph) * u.nod; });
    if (u.pulse) list.push(t => { o.scale.copy(s0).multiplyScalar(1 + Math.sin(t * 3 + ph) * u.pulse); });
    if (u.rise !== undefined) list.push(t => { const k = (t * 0.35 + u.rise) % 1; o.position.y = p0.y + k * 1.3; o.scale.setScalar(s0.x * (1 + k * 1.5)); o.material.opacity = 1 - k; o.material.transparent = true; });
  });
}

// A toy's parts put together and frozen in mid-motion, ready to be flattened into one mesh.
function posed(parts) { const g = group(), list = []; parts.forEach(q => { if (q.userData.base) q.position.fromArray(q.userData.base); g.add(q); }); animate(g, list); list.forEach(f => f(1.3)); return g; }

// The level of a structure picks one of three sizes.
export const tier = (lv) => (lv >= 8 ? 2 : lv >= 4 ? 1 : 0);
const SIZE = [1.55, 1.95, 2.35];

// Builds (or rebuilds) one planet from its state. `detail` is true for the planet in focus: then every building shows.
export function buildPlanet(p, ownerColor, detail) {
  const root = new THREE.Group(), type = p.type ?? 'vacant', seed = p.id ?? 'seat' + p.seat, u = root.userData;
  const body = new THREE.Mesh(globe(type, seed, detail ? 15 : 7), planetMaterial(type, hash(seed)));
  body.scale.setScalar(PLANET_R); root.add(body);
  Object.assign(u, { body, anims: [], puffs: [], byKey: {}, wonders: [], type });
  if (type === 'vacant') return root;
  const halo = new THREE.Mesh(sph(), haloMaterial(CORECOL[type])); halo.scale.setScalar(PLANET_R * 1.17); root.add(halo); u.halo = halo;
  const props = new THREE.Group(); body.add(props); props.scale.setScalar(1 / PLANET_R); u.props = props;
  const dress = dressing(type, seed, detail);
  if (dress.ground) props.add(new THREE.Mesh(dress.ground, bakedMaterial()));
  for (const d of dress.vents) stand(props, [tag(new THREE.Object3D(), { puff: '#ff8a3c', base: [0, 1.2, 0] })], d, PLANET_R * 0.97, 1.7);
  if (dress.sky) { const clouds = new THREE.Mesh(dress.sky, bakedMaterial()); root.add(clouds); u.clouds = clouds; }
  u.pollen = type === 'bloom';
  // structures: three sizes, for levels 1 to 3, 4 to 7 and 8 to 10. From the map only the Capitol shows.
  const st = p.structures ?? { capitol: p.capitol };
  SPOTS.forEach((k, i) => {
    const lv = Number(st[k] ?? 0);
    if (lv < 1 || (!detail && k !== 'capitol')) return;
    const parts = detail ? bake(PROPS[k](ownerColor, CORECOL[type]), `st|${k}|${ownerColor}|${type}`) : [flatten('capitol-far|' + ownerColor, () => posed(PROPS.capitol(ownerColor)))];
    const g = stand(props, parts, SPOT_DIRS[i], PLANET_R * 0.985, SIZE[tier(lv)] * (k === 'capitol' ? 1.25 : 1));
    u.byKey[k] = g;
  });
  // Wonders show from the map too. There each one is a single frozen mesh; in focus its parts move.
  for (let i = 0; i < Number(p.wonders ?? 0); i++) {
    const parts = detail ? bake(WONDERS[i](), 'wonder|' + i) : [flatten('wonder-far|' + i, () => posed(WONDERS[i]()))];
    const g = stand(props, parts, WONDER_DIRS[i], PLANET_R * 0.985, i === 4 ? 2.6 : 2.3); u.byKey['w' + (i + 1)] = g; u.wonders.push(g);
  }
  animate(props, u.anims);
  props.traverse(o => { if (o.userData.puff) u.puffs.push(o); });
  // in orbit: stations on a visible orbit, then the ownership ring
  const orbit = new THREE.Group(); root.add(orbit); u.orbit = orbit;
  let any = false;
  ['dock', 'platform', 'bazaar'].forEach((k, i) => {
    const n = Number(p.stations?.[k] ?? 0); if (n < 1) return; any = true;
    const g = group(...bake(STATIONS[k](n), `stn|${k}|${n}`)), a = i * 2.1; g.position.set(Math.cos(a) * 14.5, 0, Math.sin(a) * 14.5); g.rotation.y = -a; g.scale.setScalar(2.1); orbit.add(g); u.byKey[k] = g;
  });
  animate(orbit, u.anims);
  if (any) { const line = rot(mesh(geo('orbit', () => new THREE.TorusGeometry(1, 0.004, 3, 44)), new THREE.MeshBasicMaterial({ color: '#8fa3d9', transparent: true, opacity: 0.5 }), 0, 0, 0, 14.5), Math.PI / 2); root.add(line); }
  const ring = rot(mesh(geo('ring', () => new THREE.TorusGeometry(1, 0.012, 4, 56)), new THREE.MeshBasicMaterial({ color: new THREE.Color(ownerColor).multiplyScalar(1.2) }), 0, 0, 0, PLANET_R * 1.5), Math.PI / 2);
  root.add(ring); u.ring = ring; u.ownerColor = ownerColor;
  // burners: a glow where each plume leaves the planet, between the buildings round the pole, and a white column when all three are lit
  u.plumes = (p.lit ?? []).map(k => { const i = ['ember', 'brine', 'spore'].indexOf(k), o = new THREE.Object3D(), gl = detail ? sprite(textures().glow, CORE_OF[k], 0.85) : null; o.position.copy(PLUME_DIRS[i]).multiplyScalar(PLANET_R * 1.0); if (gl) { gl.scale.setScalar(3.6); o.add(gl); } props.add(o); return { obj: o, color: CORE_OF[k], glow: gl }; });
  if (u.plumes.length === 3) {   // two crossed sheets of light: a column from any side, and only a glint from above
    const mat = new THREE.MeshBasicMaterial({ map: textures().beam, color: '#fffbe0', transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const col = mesh(geo('cross', () => mergeGeometries([new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0).rotateY(Math.PI / 2)])), mat, 0, PLANET_R * 1.02, 0, 5.5, 22, 5.5); root.add(col); u.column = col; u.columnMat = mat;
  }
  return root;
}

// The crate that falls in the Daily Drop and waits in orbit: a gold box tied with a red ribbon. The body is one baked
// mesh; the lid with its bow is a second, so it can pop off.
const crateParts = () => [mesh(box(), toy(GOLD, { rough: 0.3, emissive: '#c98a1a', glow: 0.5 }), 0, 0, 0, 1.2, 1.0, 1.2), mesh(box(), toy('#ff5a5f'), 0, 0, 0, 1.26, 1.04, 0.3), mesh(box(), toy('#ff5a5f'), 0, 0, 0, 0.3, 1.04, 1.26)];
const lidParts = (y = 0) => [mesh(box(), toy(GOLD, { rough: 0.3 }), 0, y, 0, 1.3, 0.16, 1.3), mesh(bead(), toy(WHITE, { emissive: '#fffbe0', glow: 1.2 }), 0, y + 0.16, 0, 0.16)];
export function buildCrate(scale = 1) {
  const g = group(...bake(crateParts(), 'crate'), tag(group(...bake(lidParts(), 'lid')), { lid: 1 }));
  g.children[1].position.y = 0.56; g.scale.setScalar(scale); return g;
}
// The same crate with its lid on, as one geometry: the crates in orbit are drawn instanced from it.
export const crateGeometry = () => bake([...crateParts(), ...lidParts(0.56)], 'crate+lid')[0].geometry;
// A broken ring in a founder's colour, worn by an occupied planet.
export function buildFounderRing(color) {
  return rot(mesh(geo('ring2', () => new THREE.TorusGeometry(1, 0.016, 6, 40, 4.2)), new THREE.MeshBasicMaterial({ color }), 0, 0, 0, PLANET_R * 1.32), Math.PI / 2);
}
export const planetParts = { mesh, group, rot, tag, sph, bead, gem, chip, ball, cyl, stick, cone, box, torus, fat, rock, pebble, drum, taper, dome, geoPlane };
export { RAMP };
