// One-shot animations in the world: pods, pops, arcs, launches, battles, landings, foundings, fireworks.
// Every one runs on the shared clock through tweens, takes the World as its first argument and cleans up after itself.
import * as THREE from 'three';
import { toy, textures, bubbleMaterial } from './materials.js';
import { buildPlanet, buildCrate, PLANET_R, planetParts as P } from './planets.js';
import { buildFleet, buildShip } from './ships.js';
import { tween, after, squash, cancel, E } from './tween.js';
import { now } from './clock.js';

const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V3(0, 1, 0);
const rand = (a = 1) => (Math.random() - 0.5) * 2 * a;
const sum = (o) => Object.values(o ?? {}).reduce((a, b) => a + Number(b), 0);
const GOLD = '#ffcc33', CREAM = '#fffbe0';

// A bright head with a sparkle trail that flies from a to b on a shallow arc. `head` may be a mesh to carry along.
export function comet(world, a, b, { color = GOLD, dur = 900, delay = 0, lift = 0.15, size = 1.6, ease = E.inOut, head = null, done = null, trail = 1, spin = 0 } = {}) {
  const d = a.distanceTo(b), pos = V3();
  if (head) { head.visible = false; world.root.add(head); }
  return tween(dur, (k, raw) => {
    pos.lerpVectors(a, b, k); pos.y += Math.sin(Math.PI * k) * d * lift;
    if (head) { head.visible = true; head.position.copy(pos); if (spin) { head.rotation.x += spin; head.rotation.z += spin * 0.7; } }
    world.fx.emit(pos, { x: 0, y: 0, z: 0 }, color, size * 1.15, 0.1);
    if (Math.random() < trail) world.fx.emit(pos, { x: rand(1.6), y: rand(1.6), z: rand(1.6) }, color, size * (0.5 + Math.random() * 0.5), 0.55);
  }, { delay, ease, done: () => { if (head) world.root.remove(head); done?.(pos); } });
}

// ---------------------------------------------------------------- the Daily Drop and its crates
// One pod per new crate arcs down trailing star dust, bounces once on the surface and settles in a puff of sparkles.
export function dropPods(world, e, n) {
  const C = e.obj.position, count = Math.min(n, 8), toCam = world.cam ? world.cam.position.clone().sub(C).setY(0).normalize() : V3(0, 0, 1);
  for (let i = 0; i < count; i++) {
    const d = toCam.clone().multiplyScalar(0.75).add(V3(rand(0.7), 0.55 + Math.random() * 0.25, rand(0.7))).normalize(), land = C.clone().addScaledVector(d, PLANET_R + 0.9), from = land.clone().add(V3(rand(34), 64 + Math.random() * 22, rand(34)));
    const pod = buildCrate(1.5); pod.quaternion.setFromUnitVectors(UP, d);
    comet(world, from, land, { color: '#ffe066', dur: 760, delay: i * 200, lift: 0, ease: E.in, head: pod, size: 1.5, done: () => {
      world.root.add(pod); pod.position.copy(land); world.note('thud');
      world.fx.ring(land, d, '#ffe066', 14, 7, 1.3, 0.6); squash(pod, 0.5, 320);
      tween(440, (h) => pod.position.copy(land).addScaledVector(d, h * 3.4), { ease: E.hill, done: () => {
        world.fx.burst(pod.position.clone(), CREAM, 14, 5, 1.2);
        tween(200, (k) => pod.scale.setScalar(1.5 * (1 - k) + 1e-3), { ease: E.in, done: () => world.root.remove(pod) });
      } });
    } });
  }
  return count * 200 + 1200;   // when the last pod has settled
}
// Lids pop and the crates burst into a fountain of what they held.
export function openCrates(world, crates, C) {
  crates.forEach((c, i) => {
    const lid = c.children.find(k => k.userData.lid), up = c.position.clone().sub(C).normalize();
    after(i * 70, () => {
      world.note('lid');
      if (lid) tween(380, (k) => { lid.position.y = 0.56 + k * 3.2; lid.rotation.z = k * 2.4; }, { ease: E.out });
      squash(c, 0.4, 300);
      world.fx.fountain(c.position, up, ['#ffe066', '#c9d4f2', '#c77dff', GOLD][i % 4], 20, 11, 0.8, 1.5, 9); world.fx.ring(c.position, up, CREAM, 12, 6, 1.2, 0.5);
      tween(260, (k) => c.scale.multiplyScalar(1 - k * 0.25), { delay: 240, ease: E.in, done: () => { world.root.remove(c); world.fx.burst(c.position.clone(), CREAM, 8, 4, 1.1); } });
    });
  });
}

// ---------------------------------------------------------------- building
// The building pops out of the ground, overshoots, squashes and settles inside a ring of sparkles.
export function built(world, e, key, fresh) {
  const u = e.obj.userData, g = u.byKey[key];
  if (!g) {   // too far to see that building: the Capitol hops and the planet sparkles instead
    world.fx.burst(e.obj.position.clone().add(V3(0, PLANET_R + 2, 0)), '#ffe066', 20, 6, 1.3);
    if (u.byKey.capitol) squash(u.byKey.capitol, 0.3, 460);
    return;
  }
  const s0 = g.scale.clone();
  if (fresh) { g.scale.setScalar(1e-4); tween(620, (k) => g.scale.copy(s0).multiplyScalar(Math.max(1e-4, k)), { ease: E.back, delay: 100, done: () => squash(g, 0.2, 360) }); }
  else squash(g, 0.38, 560);
  after(fresh ? 360 : 140, () => {
    const wp = g.getWorldPosition(V3()), dir = key === 'dock' || key === 'platform' || key === 'bazaar' ? UP.clone() : wp.clone().sub(e.obj.position).normalize();
    world.fx.ring(wp, dir, '#ffe066', 22, 6.5, 1.3, 0.7); world.fx.fountain(wp, dir, CREAM, 10, 7, 0.6, 1.2, 0);
  });
}
// Every building of a planet pops in, one after another, when the camera flies in.
export function reveal(world, e, skip = ['capitol']) {
  let i = 0;
  for (const [k, g] of Object.entries(e.obj.userData.byKey)) {
    if (skip.includes(k) || /^w\d|dock|platform|bazaar/.test(k)) continue;
    const s0 = g.scale.clone(); g.scale.setScalar(1e-4);
    tween(480, (q) => g.scale.copy(s0).multiplyScalar(Math.max(1e-4, q)), { ease: E.back, delay: 520 + i++ * 70 });
  }
}
// A bright arc links the two buildings of a combo and a starburst goes off over it.
export function comboArc(world, e, keys) {
  const u = e.obj.userData, props = u.props; if (!props) return;
  const have = keys.filter(k => u.byKey[k] && u.byKey[k].parent === props), a = u.byKey[have[0] ?? 'capitol'], b = u.byKey[have[1]] ?? null;
  if (!a) { world.fx.burst(e.obj.position.clone().add(V3(0, PLANET_R + 4, 0)), GOLD, 70, 12, 1.8); return; }
  // the arc lives in the planet's own space, so it turns with the buildings
  const pa = a.position.clone().multiplyScalar(1.12), pb = b ? b.position.clone().multiplyScalar(1.12) : a.position.clone().applyAxisAngle(UP, 1.2).multiplyScalar(1.12);
  const mid = pa.clone().add(pb).normalize().multiplyScalar(PLANET_R * (1.55 + pa.distanceTo(pb) / 40));
  const curve = new THREE.QuadraticBezierCurve3(pa, mid, pb), geo = new THREE.TubeGeometry(curve, 28, 0.16, 6), n = geo.index.count;
  const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffe066').multiplyScalar(2), transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false });
  const tube = new THREE.Mesh(geo, mat); geo.setDrawRange(0, 0); tube.userData.guest = now() + 2500; props.add(tube);   // a guest: it moves along if the planet is rebuilt
  const tip = V3();
  tween(480, (k) => { geo.setDrawRange(0, Math.floor(n * k / 6) * 6); curve.getPoint(k, tip); world.fx.emit(tube.parent.localToWorld(tip.clone()), { x: rand(3), y: rand(3), z: rand(3) }, CREAM, 1.5, 0.5); }, { ease: E.inOut, done: () => {
    const wm = tube.parent.localToWorld(curve.getPoint(0.5)); world.fx.burst(wm, GOLD, 60, 12, 1.8); world.fx.burst(wm, CREAM, 20, 6, 1.4); world.fx.ring(wm, wm.clone().sub(e.obj.position).normalize(), '#ffe066', 26, 10, 1.4);
    for (const g of [a, b]) if (g) squash(g, 0.3, 480);
    tween(520, (k) => { mat.opacity = 1 - k; }, { delay: 520, ease: E.in, done: () => { tube.removeFromParent(); geo.dispose(); mat.dispose(); } });
  } });
}

// ---------------------------------------------------------------- fleets
// Ships pull back, then shoot off along their arc with a flash and a trail of star dust.
export function launch(world, fe, surface, color) {
  const t0 = now(), back = V3();
  fe.intro = (pos, dir) => {
    const k = (now() - t0) / 1200; if (k >= 1) { fe.intro = null; return 1; }
    if (k < 0.38) { const q = E.out(k / 0.38); back.copy(surface).addScaledVector(dir, -1.2 * q); pos.copy(back); return 0.15 + 0.85 * q; }
    const q = E.back((k - 0.38) / 0.62); pos.copy(back.clone().lerp(pos, q));
    for (let i = 0; i < 2; i++) world.fx.emit(pos, { x: rand(2) - dir.x * 6, y: rand(2), z: rand(2) - dir.z * 6 }, i ? CREAM : color, 1.5, 0.6);
    return 1;
  };
  after(456, () => { world.fx.burst(surface.clone(), CREAM, 18, 9, 1.6); world.fx.ring(surface, UP, color, 14, 8, 1.3, 0.5); world.note('whoosh'); });
}
// Haulers circle the node while glowing nuggets hop aboard one by one.
export function gather(world, fe, C, color) {
  const t0 = now(), a0 = Math.atan2(fe.obj.position.z - C.z, fe.obj.position.x - C.x), r = 7.5;
  fe.intro = (pos, dir) => {
    const k = (now() - t0) / 2000; if (k >= 1) { fe.intro = null; return 1; }
    const a = a0 + E.inOut(k) * Math.PI * 2; pos.set(C.x + Math.cos(a) * r, 2.5 + Math.sin(k * Math.PI) * 1.5, C.z + Math.sin(a) * r); dir.set(-Math.sin(a), 0, Math.cos(a)); return 1;
  };
  for (let i = 0; i < 6; i++) after(220 + i * 260, () => {
    const nug = P.mesh(P.rock(), toy(color, { emissive: color, glow: 1.3, rough: 0.2 }), 0, 0, 0, 0.42), from = C.clone().add(V3(rand(3), 0, rand(3)));
    world.root.add(nug);
    tween(380, (k, raw) => { nug.position.lerpVectors(from, fe.obj.position, k); nug.position.y += Math.sin(raw * Math.PI) * 4.5; }, { done: () => { world.root.remove(nug); world.fx.burst(fe.obj.position.clone(), color, 5, 3, 1); world.note('blip'); } });
  });
}

// ---------------------------------------------------------------- battles
const boltMat = new Map();
const boltGeo = new THREE.CylinderGeometry(0.26, 0.26, 1, 5);
function bolt(world, grp, from, to, color, done) {
  if (!boltMat.has(color)) boltMat.set(color, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.4).multiplyScalar(2.2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  const m = new THREE.Mesh(boltGeo, boltMat.get(color)), d = to.clone().sub(from), len = d.length();
  m.quaternion.setFromUnitVectors(UP, d.clone().normalize()); m.scale.set(1, Math.min(6, len * 0.45), 1); grp.add(m);
  return tween(170, (k) => m.position.lerpVectors(from, to, k), { ease: E.lin, done: () => { grp.remove(m); world.fx.burst(to, color, 4, 4, 1.0); done?.(); } });
}
// A bubble shield round a planet. flash() lights it up for a moment; pop() bursts it.
export function shieldBubble(world, e, color = '#5fd3f0') {
  const o = e.obj, mat = bubbleMaterial(color), b = new THREE.Mesh(P.sph(), mat); b.scale.setScalar(PLANET_R * 1.32); b.userData.guest = now() + 12000; o.add(b);
  let tw = null; mat.uniforms.o.value = 0;
  const flash = (to = 0.9) => { cancel(tw); tw = tween(420, (k) => { mat.uniforms.o.value = 0.18 + (to - 0.18) * (1 - k); }, { ease: E.out }); };
  tween(240, (k) => { mat.uniforms.o.value = 0.18 * k; }, { ease: E.out });
  return {
    flash, mesh: b,
    remove: () => { cancel(tw); tween(260, (k) => { mat.uniforms.o.value = 0.18 * (1 - k); }, { done: () => b.removeFromParent() }); },
    pop: () => { cancel(tw); const C = o.position.clone(); world.fx.burst(C, '#9be7ff', 50, 16, 1.6); world.fx.ring(C, UP, CREAM, 36, 20, 1.6, 0.7); tween(380, (k) => { b.scale.setScalar(PLANET_R * (1.32 + k * 0.7)); mat.uniforms.o.value = 0.9 * (1 - k); }, { ease: E.out, done: () => b.removeFromParent() }); },
  };
}
// Two formations face off and trade bright bolts in their owners' colours. Each loss pops into a puff of stars, in
// proportion to the report. Returns { skip } so a tap can end it early; `done` runs once, either way.
export function replay(world, rep, colorOf, done) {
  const at = world.posOf(rep.place.kind, rep.place.id) ?? V3(), isPlanet = rep.place.kind === 'planet', e = isPlanet ? world.planets.get(rep.place.id) : null;
  const ca = colorOf(rep.attacker.player), cd = rep.defender.player ? colorOf(rep.defender.player) : '#c9d4f2';
  const grp = new THREE.Group(); world.root.add(grp);
  const tws = [], T = (dur, fn, o) => { const w = tween(dur, fn, { ...o, keep: true }); tws.push(w); return w; }, A_ = (ms, fn) => T(0, null, { delay: ms, done: fn });
  let over = false, bubble = null;
  const finish = () => { if (over) return; over = true; tws.forEach(cancel); world.root.remove(grp); bubble?.remove(); world.replaying = null; done?.(); };
  // the attacker comes in from the rim side; defenders hold between it and the place
  const dir = world.cam ? V3(-1, 0, 0).applyQuaternion(world.cam.quaternion).setY(0).normalize() : V3(-1, 0, 0);
  const base = isPlanet ? PLANET_R : 5, pa = at.clone().addScaledVector(dir, base + 34).setY(7), pd = at.clone().addScaledVector(dir, base + 9).setY(6), BIG = 1.7;
  const A = buildFleet(rep.attacker.before, 'M', ca); grp.add(A); A.scale.setScalar(BIG); A.position.copy(pa).addScaledVector(dir, 80); A.lookAt(pd);
  T(900, (k) => A.position.lerpVectors(pa.clone().addScaledVector(dir, 80), pa, k), { ease: E.out });
  const D = new THREE.Group(); grp.add(D); D.scale.setScalar(BIG); D.position.copy(pd); D.lookAt(pa);
  const docked = {}; for (const f of rep.defender.fleets_before ?? []) for (const [k, n] of Object.entries(f.ships ?? {})) docked[k] = (docked[k] ?? 0) + Number(n);
  if (sum(docked) > 0) D.add(...buildFleet(docked, 'M', cd).children.slice());
  const militia = Number(rep.defender.militia_before ?? 0), guards = militia > 0 ? Math.max(3, Math.min(8, Math.round(militia / 60))) : 0;
  for (let i = 0; i < guards; i++) { const g = buildShip('probe', cd); g.position.set((i - (guards - 1) / 2) * 2.8, 2.2 + (i % 2) * 1.6, 3 + (i % 3)); g.scale.setScalar(1.2); D.add(g); }
  if (!D.children.length) { const g = buildShip('probe', cd); D.add(g); }
  D.children.forEach((c, i) => { const s0 = c.scale.clone(); c.scale.setScalar(1e-4); T(420, (k) => c.scale.copy(s0).multiplyScalar(Math.max(1e-4, k)), { ease: E.back, delay: 250 + i * 50 }); });
  if (e && Number(rep.defender.shield ?? 0) > 0) A_(500, () => { bubble = shieldBubble(world, e); });
  // losses, in proportion to the report
  const aU = A.children.slice(), dU = D.children.slice(), alive = (u) => u.filter(x => x.visible);
  const aLoss = rep.win ? 1 - sum(rep.attacker.after) / Math.max(1, sum(rep.attacker.before)) : 1;
  // a defender that holds loses only its share: docked hulls by the fleets that remain, guards by the militia that remains
  const mb = Number(rep.defender.militia_before ?? 0), ma = Number(rep.defender.militia_after ?? 0), fb = (rep.defender.fleets_before ?? []).reduce((a, f) => a + sum(f.ships), 0), fa = (rep.defender.fleets_after ?? []).reduce((a, f) => a + sum(f.ships), 0);
  const nf = dU.length - guards, left = nf * (fb > 0 ? fa / fb : 1) + guards * (mb > 0 ? ma / mb : 1), dLoss = rep.win ? 1 : 1 - left / Math.max(1, dU.length);
  const kills = (units, loss, color) => { const n = loss >= 0.999 ? units.length : Math.min(units.length - 1, Math.round(units.length * loss)); for (let i = 0; i < n; i++) A_(1300 + (i + 1) / (n + 1) * 3700, () => { const live = alive(units), u = live[live.length - 1]; if (!u) return; u.visible = false; const wp = u.getWorldPosition(V3()); world.fx.burst(wp, color, 24, 8, 1.7); world.fx.burst(wp, CREAM, 8, 4, 1.2); world.note('pop'); }); };
  kills(aU, aLoss, ca); kills(dU, Math.max(0, Math.min(1, dLoss)), cd);
  // bolts back and forth while both sides stand
  for (let ms = 1000, i = 0; ms < 5100; ms += 85, i++) A_(ms, () => {
    const fromA = i % 2 === 0, src = alive(fromA ? aU : dU), dst = alive(fromA ? dU : aU); if (!src.length) return;
    const from = src[Math.floor(Math.random() * src.length)].getWorldPosition(V3());
    if (fromA && bubble && (Math.random() < 0.45 || !dst.length)) { const hit = at.clone().add(from.clone().sub(at).normalize().multiplyScalar(PLANET_R * 1.32)).add(V3(rand(3), rand(3), rand(3))); tws.push(bolt(world, grp, from, hit, ca, () => bubble?.flash())); }
    else if (dst.length) tws.push(bolt(world, grp, from, dst[Math.floor(Math.random() * dst.length)].getWorldPosition(V3()), fromA ? ca : cd));
    if (i % 3 === 0) world.note('zap');
  });
  A_(5300, () => { for (const u of alive(rep.win ? aU : dU)) squash(u, 0.4, 420); if (rep.win) bubble?.pop(), bubble = null; world.banner?.(rep); });
  A_(6100, () => T(400, (k) => grp.scale.setScalar(1 - k * 0.999), { ease: E.in, done: finish }));
  return (world.replaying = { skip: () => { if (!over) world.banner?.(rep); finish(); } });
}

// ---------------------------------------------------------------- conquest, founding, traps
// The ownership ring wipes round to the new colour.
export function ringWipe(world, e, oldColor, dur = 1000, delay = 0) {
  if (!e.obj.userData.ring) return;
  const R = PLANET_R * 1.5, mk = (color, arc) => { const m = new THREE.Mesh(new THREE.TorusGeometry(R, R * 0.013, 5, 64, arc), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.2) })); m.rotation.x = Math.PI / 2; m.userData.guest = now() + delay + dur + 300; return m; };
  const drop = (m) => { if (m) { m.removeFromParent(); m.geometry.dispose(); m.material.dispose(); } };
  // the planet may be rebuilt while this runs, so everything goes through the entry, not through one object
  const oldR = mk(oldColor, Math.PI * 2); e.obj.add(oldR); e.wiping = now() + delay + dur + 300;   // the real ring stays hidden until then, whatever happens
  let arc = null;
  tween(dur, (k) => {
    drop(arc);
    const col = e.obj.userData.ownerColor, a = Math.max(0.02, k * Math.PI * 2); arc = mk(col, a); arc.scale.setScalar(1.015); e.obj.add(arc);
    world.fx.emit(e.obj.position.clone().add(V3(Math.cos(a) * R, 0, -Math.sin(a) * R)), { x: rand(3), y: rand(3), z: rand(3) }, col, 1.7, 0.6);
  }, { delay, ease: E.inOut, done: () => { drop(oldR); drop(arc); e.wiping = 0; } });
}
// A flat ring that spreads from a point and fades: landings, EMPs.
export function shockRing(world, C, color, from = 6, to = 40, dur = 900, delay = 0) {
  const m = new THREE.Mesh(P.geoPlane(), new THREE.MeshBasicMaterial({ map: textures().ring, color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  m.rotation.x = -Math.PI / 2; m.position.copy(C); world.root.add(m);
  tween(dur, (k) => { m.scale.setScalar(from + (to - from) * k); m.material.opacity = (1 - k) * 0.9; }, { delay, ease: E.out, done: () => { world.root.remove(m); m.material.dispose(); } });
}
// Dropships drop and bounce on the surface and a shock ring spreads. The ring wipe that follows is ringWipe().
export function invasion(world, e, colorNew, delay = 0) {
  const C = e.obj.position;
  for (let i = 0; i < 3; i++) {
    const a = i * 2.1 + 0.4, d = V3(Math.cos(a) * 0.55, 0.75, Math.sin(a) * 0.55).normalize(), land = C.clone().addScaledVector(d, PLANET_R + 1.5), from = land.clone().addScaledVector(d, 46).add(V3(0, 22, 0));
    const ds = buildShip('dropship', colorNew); ds.scale.setScalar(1.5); ds.quaternion.setFromUnitVectors(UP, d);
    comet(world, from, land, { color: colorNew, dur: 820, delay: delay + i * 190, lift: 0, ease: E.in, head: ds, done: () => {
      world.root.add(ds); ds.position.copy(land); squash(ds, 0.45, 360); world.fx.ring(land, d, colorNew, 16, 8, 1.5); world.note('thud');
      tween(380, (h) => ds.position.copy(land).addScaledVector(d, h * 2.4), { ease: E.hill });
      tween(520, (k) => { ds.position.copy(land).addScaledVector(d, k * 30); ds.scale.setScalar(1.5 * (1 - k) + 1e-3); }, { delay: 1500 - i * 190, ease: E.in, done: () => world.root.remove(ds) });
    } });
  }
  shockRing(world, C.clone(), colorNew, PLANET_R, PLANET_R * 5, 950, delay + 1000);
  after(delay + 1000, () => { world.fx.burst(C.clone().add(V3(0, PLANET_R, 0)), colorNew, 70, 15, 1.9); world.note('boom'); world.shake?.(1.4); });
}
// A vacant rock swells and bursts into its type in a shower of sparkles, then grows its first buildings.
export function founding(world, e) {
  const C = e.obj.position.clone(), rock = buildPlanet({ seat: e.p.seat }, '#888', false); rock.position.copy(C); world.root.add(rock);
  e.grow = 0;
  tween(1250, (k, raw) => { const w = 1 + Math.sin(raw * 38) * 0.035 * raw; rock.scale.set((0.7 + 0.42 * k) * w, (0.7 + 0.42 * k) / w, (0.7 + 0.42 * k) * w); rock.rotation.y += 0.03; if (Math.random() < raw) world.fx.emit(C.clone().add(V3(rand(8), rand(8), rand(8))), { x: rand(4), y: 4, z: rand(4) }, CREAM, 1.3, 0.6); }, { ease: E.in, done: () => {
    world.root.remove(rock); world.note('boom');
    const tint = e.obj.userData.halo ? '#' + e.obj.userData.halo.material.uniforms.c.value.getHexString() : GOLD;
    world.fx.burst(C, CREAM, 70, 18, 2); world.fx.burst(C, tint, 80, 13, 1.8); world.fx.ring(C, UP, tint, 40, 22, 1.7, 0.9); shockRing(world, C, tint, PLANET_R, PLANET_R * 4.5, 800);
    tween(760, (k) => { e.grow = Math.max(1e-4, k); }, { ease: E.back, done: () => { e.grow = 1; } });
    const cap = e.obj.userData.byKey.capitol; if (cap) { const s0 = cap.scale.clone(); cap.scale.setScalar(1e-4); tween(560, (k) => cap.scale.copy(s0).multiplyScalar(Math.max(1e-4, k)), { delay: 700, ease: E.back }); }
  } });
}
// The EMP ring pops the shield bubble.
export function empPop(world, e) {
  const b = shieldBubble(world, e); b.flash(0.8);
  for (let i = 0; i < 5; i++) after(120 + i * 110, () => { b.flash(0.5 + Math.random() * 0.5); world.fx.burst(e.obj.position.clone().add(V3(rand(10), rand(10), rand(10))), '#9be7ff', 6, 6, 1.3); world.note('zap'); });
  after(760, () => { b.pop(); shockRing(world, e.obj.position.clone(), '#c8f6ff', PLANET_R, PLANET_R * 5, 800); world.note('boom'); world.shake?.(1); });
}

// ---------------------------------------------------------------- trade and fireworks
// Chips fly in an arc from one planet to the Exchange and on to the other.
export function chips(world, a, b, colors) {
  // each chip is a glowing coin in its resource's colour; seen from far away they are drawn bigger
  const mid = V3(0, 9, 0), far = world.cam ? Math.max(1, world.cam.position.distanceTo(mid) / 100) : 1, size = 1.5 * far;
  colors.slice(0, 7).forEach((c, i) => {
    const j = V3(rand(2.5), rand(1.5), rand(2.5)).multiplyScalar(far), coin = P.mesh(P.cyl(), toy(c, { emissive: c, glow: 2.4, rough: 0.3 }), 0, 0, 0, 0.8 * far, 0.22 * far, 0.8 * far);
    coin.rotation.set(rand(3), 0, rand(3));
    const leg = (from, to, delay, done) => comet(world, from, to, { color: c, dur: 640, delay, lift: 0.22, size, head: coin, spin: 0.3, done });
    leg(a.clone().add(j), mid.clone().add(j), i * 90, () => leg(mid.clone().add(j), b.clone().add(j), 0, (p) => world.fx.burst(p, c, 8, 4 * far, 1.2 * far)));
  });
  after(640, () => { world.fx.ring(mid, UP, GOLD, 20, 9 * far, 1.3 * far, 0.6); world.pulseExchange?.(); });
}
// A rocket climbs and bursts into a falling shell of sparkles.
export function rocket(world, from, color, height = 30) {
  const top = from.clone().add(V3(rand(12), height * (0.7 + Math.random() * 0.5), rand(12)));
  comet(world, from, top, { color: CREAM, dur: 640, lift: 0, size: 1.2, ease: E.out, trail: 0.7, done: () => { world.fx.burst(top, color, 80, 15, 3.2, 7); world.fx.burst(top, CREAM, 16, 7, 2.0, 4); world.note('firework'); after(260, () => world.fx.burst(top, color, 34, 22, 1.8, 9)); } });
}
