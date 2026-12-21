// The galaxy: planets, vacant seats, nodes, outposts, the Exchange, fleets on their arcs, couriers, chains and DOM labels.
// sync() rebuilds what changed and starts the animation that explains the change; update() keeps everything alive.
import * as THREE from 'three';
import { toy, bake, bakedMaterial, dispose, textures, sprite } from './materials.js';
import { buildPlanet, buildCrate, crateGeometry, buildFounderRing, PLANET_R, SPOTS, tier, planetParts as P } from './planets.js';
import { formation, Armada, buildCourier } from './ships.js';
import { rng } from './noise.js';
import { tween, E } from './tween.js';
import { now as clock } from './clock.js';
import * as shows from './shows.js';
import { COLORS, now as gameNow, span, title } from '../state/store.js';

const V = (x, y, h = 0) => new THREE.Vector3(Number(x), h, Number(y));
const colorOf = (s, pid) => COLORS[s.players.find(p => p.id === pid)?.color ?? 10] ?? '#f4f7ff';
const rand = (a = 1) => (Math.random() - 0.5) * 2 * a;
const CORES = ['#ff8a3c', '#5fd3f0', '#9be564', '#ffcc33'];
export const NODE_COLOR = { belt: '#c9d4f2', frontier_ore: '#ffe066', frontier_gas: '#c77dff', derelict: '#ffcc33' };

function buildNode(n, s) {
  const g = new THREE.Group(), r = rng(n.id), tx = textures();
  if (n.kind === 'belt') {   // round boulders, a few with glowing crystals
    const im = new THREE.InstancedMesh(P.pebble(), toy('#8fa3d9', { strength: 0.8, rim: '#c9d4f2' }), 24), d = new THREE.Object3D();
    for (let i = 0; i < 24; i++) { const a = r() * 6.28, q = 3 + r() * 6.5; d.position.set(Math.cos(a) * q, (r() - 0.5) * 3, Math.sin(a) * q); d.scale.setScalar(0.5 + r() * 0.9); d.rotation.set(r() * 6, r() * 6, 0); d.updateMatrix(); im.setMatrixAt(i, d.matrix); }
    im.computeBoundingSphere(); const far = new THREE.InstancedMesh(P.chip(), im.material, 24); far.instanceMatrix = im.instanceMatrix; far.boundingSphere = im.boundingSphere; g.add(im, far); g.userData.lod = [im, far];   // the same boulders with a fifth of the triangles, for the wide map
    g.add(...bake(Array.from({ length: 4 }, () => P.mesh(P.gem(), toy('#9be7ff', { emissive: '#9be7ff', glow: 2, rough: 0.15 }), (r() - 0.5) * 10, 0.8, (r() - 0.5) * 10, 0.5, 0.8, 0.5))));
  } else if (n.kind === 'frontier_ore') {   // one big boulder studded with gems
    const parts = [P.mesh(P.rock(), toy('#6a7fc0', { rim: '#c9d4f2' }), 0, 0, 0, 4.6)];
    for (let i = 0; i < 8; i++) { const a = r() * 6.28, b = r() * 3.1, c = ['#ffe066', '#ff7ac8', '#35c9d9'][i % 3]; const gm = P.mesh(P.gem(), toy(c, { emissive: c, glow: 1.6, rough: 0.15 }), Math.sin(b) * Math.cos(a) * 4.3, Math.cos(b) * 4.3, Math.sin(b) * Math.sin(a) * 4.3, 0.95); gm.rotation.set(r() * 3, r() * 3, 0); parts.push(gm); }
    g.add(...bake(parts));
  } else if (n.kind === 'frontier_gas') {   // soft glowing puffs that slowly churn
    for (let i = 0; i < 3; i++) { const sp = sprite(tx.puff, ['#c77dff', '#ff7ac8', '#35c9d9'][i], 0.62); sp.position.set((r() - 0.5) * 8, (r() - 0.5) * 4, (r() - 0.5) * 8); sp.scale.setScalar(13 + r() * 7); sp.userData.churn = (r() - 0.5) * 0.5; g.add(sp); }
  } else {   // a broken toy hull in three pieces around a blinking light
    const bits = [P.mesh(P.box(), toy('#8fa3d9', { rough: 0.4 }), -3.2, 0.3, 0.4, 2.6, 1.3, 1.6), P.mesh(P.ball(), toy('#c9d4f2', { rough: 0.3 }), 0.4, -0.5, -1.2, 1.5, 1.0, 1.1), P.mesh(P.box(), toy('#5b6ea6', { rough: 0.4 }), 3.4, 0.5, 0.8, 2.0, 0.9, 1.4)];
    bits.forEach(b => b.rotation.set(r(), r(), r())); bits.push(P.mesh(P.bead(), toy('#ffd166', { emissive: '#ffd166', glow: 1.6 }), 0, 0, 0, 0.42));   // the beacon sits at the middle, so the wreck tumbles round it
    const wreck = new THREE.Group(); wreck.add(...bake(bits)); wreck.userData.tumble = (r() - 0.5) * 0.3; g.add(wreck);
  }
  if (n.outpost_owner) {   // a little station in its owner's colour; each level adds a module
    const c = colorOf(s, n.outpost_owner), o = new THREE.Group();
    const parts = [P.mesh(P.cyl(), toy('#f4f7ff'), 0, 0, 0, 1.1, 0.8, 1.1), P.mesh(P.dome(), toy(c, { emissive: c, glow: 1.0 }), 0, 0.4, 0, 1.0), P.mesh(P.stick(), toy('#c9d4f2'), 0, 1.7, 0, 0.05, 1.0, 0.05), P.mesh(P.bead(), toy(c, { emissive: c, glow: 2.4 }), 0, 2.2, 0, 0.16)];
    for (let i = 1; i < n.outpost_level; i++) parts.push(P.mesh(P.box(), toy('#c9d4f2'), i % 2 ? 1.7 : -1.7, 0, 0, 1.3, 0.6, 0.9));
    o.add(...bake(parts, `outpost|${c}|${n.outpost_level}`));
    o.position.set(0, 7.5, 0); o.scale.setScalar(1.4); g.add(o); g.userData.outpost = o;
  }
  g.position.copy(V(n.x, n.y));
  return g;
}

// A round bazaar station: a glass dome on a turning ring, strung with lanterns in every core colour.
function buildExchange() {
  const g = new THREE.Group(), ringG = new THREE.Group(), ring = [P.rot(P.mesh(P.torus(), toy('#c9d4f2', { rough: 0.3 }), 0, 0, 0, 9, 9, 7), Math.PI / 2)];
  for (let i = 0; i < 16; i++) { const a = i / 16 * 6.283, c = CORES[i % 4]; ring.push(P.mesh(P.bead(), toy(c, { emissive: c, glow: 1.8 }), Math.cos(a) * 9, -1.5, Math.sin(a) * 9, 0.7, 0.9, 0.7)); }
  ringG.add(...bake(ring, 'exchange|ring')); g.add(ringG); g.userData.ring = ringG;
  const body = [P.mesh(P.drum(), toy('#5b6ea6'), 0, -0.9, 0, 6, 1.8, 6), P.mesh(P.stick(), toy('#c9d4f2'), 0, 6.2, 0, 0.12, 1.8, 0.12), P.mesh(P.ball(), toy('#ffe066', { emissive: '#ffe066', glow: 2.8 }), 0, 7.3, 0, 0.8)];
  for (let i = 0; i < 5; i++) { const a = i * 1.256; body.push(P.mesh(P.box(), toy(CORES[i % 4], { emissive: CORES[i % 4], glow: 0.7 }), Math.cos(a) * 2.8, 0.6, Math.sin(a) * 2.8, 1.5, 1.2, 1.5)); }
  g.add(...bake(body, 'exchange|body'));
  g.add(P.mesh(P.dome(), toy('#c8f6ff', { opacity: 0.42, rough: 0.08, strength: 1.5 }), 0, 0, 0, 5.4));
  const glow = sprite(textures().glow, '#ffe9a8', 0.32); glow.scale.setScalar(28); g.add(glow);
  return g;
}

export class World {
  constructor(scene, sparkles, labelsEl) {
    this.scene = scene; this.fx = sparkles; this.labelsEl = labelsEl;
    this.planets = new Map(); this.nodes = new Map(); this.fleets = new Map(); this.gifts = new Map(); this.chains = new Map(); this.labels = new Map();
    this.root = new THREE.Group(); scene.add(this.root);
    this.exchange = buildExchange(); this.root.add(this.exchange); this.exPulse = 0;
    this.picks = [{ obj: this.exchange, kind: 'exchange', id: null }];
    this.routes = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.6 })); this.routes.frustumCulled = false; this.root.add(this.routes); this.routeSig = '';
    this.armada = new Armada(this.root);
    this.s = null; this.focus = null; this.nearId = null; this.events = []; this.replaying = null; this.cam = null;
  }
  // hooks the effects layer fills in: a sound by name, a camera shake, the result banner of a replay
  note() {}
  takeEvents() { const e = this.events; this.events = []; return e; }
  pulseExchange() { tween(600, (k) => { this.exPulse = k; }, { ease: E.hill }); }
  label(key, html, pos, cls = '') { let l = this.labels.get(key); if (!l) { l = { el: document.createElement('div'), pos: new THREE.Vector3() }; l.el.className = 'lbl'; this.labelsEl.appendChild(l.el); this.labels.set(key, l); } if (l.html !== html) { l.el.innerHTML = html; l.html = html; } l.pos.copy(pos); l.cls = cls; l.live = true; return l; }
  // An entry keeps its identity when its object is rebuilt, so animations that hold on to it stay valid.
  // Whatever a running animation has hung on the old object (a shield bubble, a wiping ring, a combo arc: anything
  // marked userData.guest) moves over to the new one.
  swap(map, key, sig, make) {
    const old = map.get(key); if (old && old.sig === sig) { old.live = true; return old; }
    const obj = make(); this.root.add(obj);
    if (old) {
      const was = old.obj, move = (from, to) => { if (from && to) for (const c of from.children.slice()) if (c.userData.guest > clock()) to.add(c); };   // guest holds the time until which it is wanted
      move(was, obj); move(was.userData.props, obj.userData.props);
      this.root.remove(was); dispose(was);
    }
    const e = old ?? {}; e.obj = obj; e.sig = sig; e.live = true; map.set(key, e); return e;
  }
  sweep(map, gone) { for (const [k, e] of map) { if (!e.live) { this.root.remove(e.obj); dispose(e.obj); map.delete(k); gone?.(e); } else e.live = false; } }
  posOf(kind, id) { if (kind === 'planet') return this.planets.get(id)?.obj.position.clone() ?? null; if (kind === 'node') return this.nodes.get(id)?.obj.position.clone() ?? null; if (kind === 'seat') return this.planets.get('seat' + id)?.obj.position.clone() ?? null; return new THREE.Vector3(); }
  // Dragging on the Planet screen spins the globe under the camera, so buildings come over the horizon.
  spinFocus(d) { const e = this.focus && this.planets.get(this.focus); if (!e) return false; e.spin = (e.spin ?? 0) + d; return true; }
  // What stands at a map position, and how far out a path should start so ships are not drawn inside it.
  clearance(x, y) { for (const e of this.planets.values()) if (e.p && Math.abs(e.p.x - x) < 1 && Math.abs(e.p.y - y) < 1) return PLANET_R * 1.7; if (Math.abs(x) < 1 && Math.abs(y) < 1) return 12; return 6.5; }
  path(o, t) {
    const a = V(o.x, o.y), b = V(t.x, t.y), d = a.distanceTo(b), dir = b.clone().sub(a); if (d > 0.001) dir.divideScalar(d); else dir.set(1, 0, 0);
    const ca = Math.min(this.clearance(Number(o.x), Number(o.y)), d * 0.45), cb = Math.min(this.clearance(Number(t.x), Number(t.y)), d * 0.45);
    return { a: a.clone().addScaledVector(dir, ca), b: b.clone().addScaledVector(dir, -cb), dir, from: a, lift: Math.min(d * 0.12, 30) };
  }
  along(p, k, out) { out.lerpVectors(p.a, p.b, k); out.y = Math.sin(Math.PI * k) * p.lift + 2.5; return out; }
  // Every fleet's route as dashes in its owner's colour: one set of line segments for the whole map.
  drawRoutes() {
    const sig = [...this.fleets].map(([k, e]) => k + e.sig).join(';'); if (sig === this.routeSig) return; this.routeSig = sig;
    const pos = [], col = [], c = new THREE.Color(), v = new THREE.Vector3();
    for (const e of this.fleets.values()) {
      const n = Math.max(6, Math.min(70, Math.round(e.path.a.distanceTo(e.path.b) / 5))); c.set(e.color);
      for (let i = 0; i < n; i++) for (const k of [i / n, (i + 0.42) / n]) { this.along(e.path, k, v); pos.push(v.x, v.y, v.z); col.push(c.r, c.g, c.b); }
    }
    this.routes.geometry.dispose(); const g = this.routes.geometry = new THREE.BufferGeometry();
    if (pos.length) { g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); }
  }

  sync(s, focus) {
    const first = !this.s || this.s.galaxy.id !== s.galaxy.id, T = gameNow();
    this.s = s; this.focus = focus;
    this.picks = [{ obj: this.exchange, kind: 'exchange', id: null }];
    // ---- planets
    s.planets.forEach((p, i) => {
      const detail = focus === p.id || this.nearId === p.id, c = colorOf(s, p.owner), old = this.planets.get(p.id), was = old?.p, wasDetail = old?.detail, oldObj = old?.obj;
      const sig = [p.owner, p.wonders, JSON.stringify(p.structures ?? p.capitol), JSON.stringify(p.stations), (p.lit ?? []).join(), detail, p.occupied, p.founder].join('|');
      const e = this.swap(this.planets, p.id, sig, () => { const o = buildPlanet(p, c, detail); o.position.copy(V(p.x, p.y)); if (p.occupied) o.add(buildFounderRing(colorOf(s, p.founder))); return o; });
      e.p = p; e.detail = detail; e.grow ??= 1; e.spin ??= 0;
      if (e.obj !== oldObj) {
        if (first) { e.grow = 0; tween(700, (k) => { e.grow = Math.max(1e-4, k); }, { delay: 200 + i * 110, ease: E.back, done: () => { e.grow = 1; } }); }
        else if (!was) { shows.founding(this, e); this.events.push({ type: 'founded', planet: p.id }); }
        else {
          if (p.structures && was.structures) for (const k of SPOTS) { const a = Number(was.structures[k] ?? 0), b = Number(p.structures[k] ?? 0); if (b > a) { shows.built(this, e, k, a === 0 || tier(a) !== tier(b)); this.events.push({ type: 'built', planet: p.id, key: k }); } }
          else if (Number(p.capitol) > Number(was.capitol)) shows.built(this, e, 'capitol', tier(Number(was.capitol)) !== tier(Number(p.capitol)));
          for (const k of ['dock', 'platform', 'bazaar']) if (Number(p.stations?.[k] ?? 0) > Number(was.stations?.[k] ?? 0)) { shows.built(this, e, k, true); this.events.push({ type: 'built', planet: p.id, key: k }); }
          if (Number(p.wonders) > Number(was.wonders)) { shows.built(this, e, 'w' + p.wonders, true); this.events.push({ type: 'wonder', planet: p.id, n: Number(p.wonders) }); }
          if (was.owner !== p.owner) this.events.push({ type: 'owner', planet: p.id, from: was.owner, to: p.owner });   // the effects layer picks the show: landing, revolt or hand-over
          if (detail && !wasDetail) shows.reveal(this, e);
        }
      }
      this.picks.push({ obj: e.obj.userData.body, kind: 'planet', id: p.id });
    });
    for (const v of s.vacant ?? []) { const e = this.swap(this.planets, 'seat' + v.seat, 'v', () => { const o = buildPlanet({ seat: v.seat }, '#888', false); o.position.copy(V(v.x, v.y)); return o; }); e.p = null; e.seat = v; e.grow = 0.7; this.picks.push({ obj: e.obj.userData.body, kind: 'seat', id: v.seat }); }
    this.sweep(this.planets);
    // ---- nodes
    for (const n of s.nodes) {
      if (!n.active) continue;   // a dormant site is not drawn until somebody settles near it
      const oldObj = this.nodes.get(n.id)?.obj, e = this.swap(this.nodes, n.id, [n.active, n.outpost_owner, n.outpost_level].join('|'), () => buildNode(n, s));
      if (oldObj && e.obj !== oldObj && e.obj.userData.outpost && !first) { const o = e.obj.userData.outpost, s0 = o.scale.clone(); o.scale.setScalar(1e-4); tween(600, (k) => o.scale.copy(s0).multiplyScalar(Math.max(1e-4, k)), { ease: E.back }); this.fx.ring(e.obj.position.clone().setY(7.5), new THREE.Vector3(0, 1, 0), colorOf(s, n.outpost_owner), 20, 7, 1.4); }
      e.n = n; this.picks.push({ obj: e.obj, kind: 'node', id: n.id });
    }
    this.sweep(this.nodes);
    // ---- fleets
    for (const f of s.fleets) {
      if (f.status === 'docked' || !f.origin || !f.target) continue;
      const old = this.fleets.get(f.id), oldObj = old?.obj, oldStatus = old?.f?.status, c = colorOf(s, f.owner_player);
      const e = this.swap(this.fleets, f.id, [JSON.stringify(f.ships ?? f.size), f.status, f.arrive_at].join('|'), () => new THREE.Object3D());   // only a place and a heading: the hulls are drawn by the armada
      if (e.obj !== oldObj) {
        e.hulls = formation(f.ships, f.size);
        e.path = this.path(f.origin, f.target); e.intro = null; e.color = c;
        const fresh = T - new Date(f.depart_at).getTime() < 20 * 60000;
        if (!first && !oldObj && f.status === 'outbound' && fresh) { shows.launch(this, e, e.path.from.clone().addScaledVector(e.path.dir, PLANET_R + 1.2).setY(2.5), c); this.events.push({ type: 'launch', fleet: f }); }
        else if (!first && oldStatus === 'outbound' && f.status === 'returning' && f.mission === 'gather' && fresh) { const node = this.nodes.get(f.origin.id) ?? [...this.nodes.values()].find(n => Math.abs(n.n.x - f.origin.x) < 1 && Math.abs(n.n.y - f.origin.y) < 1); if (node) { shows.gather(this, e, node.obj.position.clone(), NODE_COLOR[node.n.kind] ?? '#ffe066'); this.events.push({ type: 'gather', fleet: f }); } }
      }
      e.f = f; this.picks.push({ obj: e.obj, kind: 'fleet', id: f.id });
    }
    this.sweep(this.fleets, (e) => { if (!first && e.f?.mine) this.events.push({ type: 'docked', fleet: e.f }); });
    this.drawRoutes();
    // ---- embargoes: a chain between the two home planets for as long as each lasts
    const home = (pid) => s.planets.find(p => p.id === s.players.find(x => x.id === pid)?.home_planet);
    for (const em of s.me.embargoes ?? []) {
      const pa = home(em.from), pb = home(em.to); if (!pa || !pb) continue;
      const key = em.from + em.to, isNew = !this.chains.has(key);
      const e = this.swap(this.chains, key, [pa.x, pa.y, pb.x, pb.y].join('|'), () => {
        const a = V(pa.x, pa.y), b = V(pb.x, pb.y), len = Math.max(1, a.distanceTo(b) - PLANET_R * 3), tex = textures().chain.clone(); tex.needsUpdate = true; tex.repeat.set(len / 7, 1);
        const m = new THREE.Mesh(P.geoPlane(), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
        m.position.copy(a).lerp(b, 0.5).setY(3.5); m.rotation.set(-Math.PI / 2, 0, -Math.atan2(b.z - a.z, b.x - a.x)); m.scale.set(len, 3.4, 1); m.userData.tex = tex; m.userData.len = len; tex.userData.own = m.material.userData.own = true; return m;
      });
      if (isNew && !first) { const m = e.obj; m.scale.x = 0.01; tween(520, (k) => { m.scale.x = Math.max(0.01, m.userData.len * k); }, { ease: E.out }); }
    }
    this.sweep(this.chains);
    // ---- couriers
    for (const gft of s.gifts?.flying ?? []) { if (!gft.origin || !gft.target) continue; const e = this.swap(this.gifts, gft.id, 'g', () => buildCourier(gft.wrapper)); e.g = gft; e.path ??= this.path(gft.origin, gft.target); }
    this.sweep(this.gifts, (e) => { if (!first && e.g && !e.g.mine) this.events.push({ type: 'parcel', gift: e.g }); if (!first) this.fx.burst(e.obj.position.clone(), '#ffb3e6', 14, 5, 1.2); });
    // crates wait in orbit round the home planet until they are opened
    this.crateTarget = Math.min(8, s.me.crates?.length ?? 0); this.crateHome = s.me.home_planet ?? s.planets.find(p => p.mine)?.id ?? null;
    if (first) this.crateShown = this.crateTarget;
  }

  // An extra that hangs on a planet for as long as `on` holds. It is rebuilt with the planet, so it never goes stale.
  att(o, key, on, make) { const a = o.userData.att ?? (o.userData.att = {}); if (on && !a[key]) { a[key] = make(); o.add(a[key]); } else if (!on && a[key]) { o.remove(a[key]); delete a[key]; } return a[key]; }

  update(t, dt, cam, w, h, camDist, target) {
    if (!this.s) return;
    this.cam = cam;
    // the planet the camera has closed in on shows all its detail, selected or not
    let near = null;
    if (target && camDist < (this.nearId ? 190 : 150)) for (const [k, e] of this.planets) if (e.p && e.obj.position.distanceToSquared(target) < (k === this.nearId ? 2500 : 900)) near = k;
    if (near !== this.nearId) { this.nearId = near; this.sync(this.s, this.focus); }
    const s = this.s, T = gameNow(), fx = this.fx, tx = textures(), tmp = _v;
    const chance = (rate) => Math.random() < rate * dt;
    for (const l of this.labels.values()) l.live = false;
    // ---- the Exchange turns, bobs and twinkles
    const ex = this.exchange; ex.rotation.y = t * 0.12; ex.position.y = Math.sin(t * 0.8) * 0.6; ex.scale.setScalar(1 + this.exPulse * 0.16); ex.userData.ring.rotation.y = -t * 0.3;
    if (camDist < 520 && chance(5)) { const a = Math.random() * 6.283; fx.emit(tmp.set(Math.cos(a) * 9, ex.position.y - 1.5, Math.sin(a) * 9), { x: 0, y: 1.6, z: 0 }, CORES[Math.floor(Math.random() * 4)], 1.1, 0.9); }
    if (camDist < 420) this.label('ex', '<span class="tag">THE EXCHANGE</span>', new THREE.Vector3(0, -10, 0));
    // ---- planets
    for (const [k, e] of this.planets) {
      const o = e.obj, u = o.userData, b = u.body, C = o.position;
      b.rotation.y = t * (e.p ? 0.06 : 0.11) + (e.p ? e.p.seat : e.seat.seat) + (e.spin ?? 0);
      C.y = Math.sin(t * 1.05 + (e.p?.seat ?? e.seat.seat)) * PLANET_R * 0.02;
      if (!e.p) { o.scale.setScalar(e.grow); if (camDist < 520) this.label(k, '<span class="tag">VACANT</span>', C.clone().setY(-9)); continue; }
      const p = e.p, own = s.players.find(x => x.id === p.owner), prank = p.fx?.find(x => x.key === 'prank')?.value, near = camDist < 170, mid = camDist < 420;
      const sc = (prank === 'tiny' ? 0.5 : 1) * (e.grow ?? 1), wob = prank === 'wobble' ? Math.sin(t * 9) * 0.07 : 0;
      o.scale.set(sc * (1 + wob), sc * (1 - wob) * (prank === 'flip' ? -1 : 1), sc * (1 + wob));
      if (u.clouds) u.clouds.rotation.y = -t * 0.1;
      if (u.orbit) u.orbit.rotation.y = t * 0.25;
      if (mid) for (const f of u.anims) f(t);
      // little signs of life: chimneys and craters puff, pollen drifts up from the meadows
      if (near && e.grow >= 1) {
        for (const q of u.puffs) if (chance(1.6)) { q.getWorldPosition(tmp); const d = tmp.clone().sub(C).normalize(); fx.emit(tmp, { x: d.x * 2.4 + rand(0.6), y: d.y * 2.4 + rand(0.6), z: d.z * 2.4 + rand(0.6) }, q.userData.puff, 0.9 + Math.random() * 0.6, 1.1); }
        if (u.pollen && chance(3)) { tmp.set(rand(), rand(), rand()).normalize().multiplyScalar(PLANET_R * 1.05).add(C); fx.emit(tmp, { x: rand(0.5), y: 1.2, z: rand(0.5) }, Math.random() < 0.5 ? '#e9ffb0' : '#ffe066', 0.8, 2.2); }
      }
      // burners: a plume of glowing motes per lit core, and a white column when all three burn
      if (mid && u.plumes.length) {
        for (const pl of u.plumes) { pl.glow?.scale.setScalar(3.6 + Math.sin(t * 5 + pl.obj.id) * 0.6); if (chance(near ? 16 : 7)) { pl.obj.getWorldPosition(tmp); fx.emit(tmp.add(_w.set(rand(0.5), 0, rand(0.5))), { x: rand(0.7), y: 5.5 + Math.random() * 3, z: rand(0.7) }, pl.color, 1.1 + Math.random() * 0.7, 1.5); } }
        if (u.column) { const top = tmp.copy(cam.position).sub(C).normalize().y; u.columnMat.opacity = (0.4 + Math.sin(t * 7) * 0.07 + Math.sin(t * 13) * 0.04) * (1 - 0.92 * top * top);   // seen from above it is only a glint
          u.column.rotation.y = t * 0.4; u.column.scale.x = u.column.scale.z = 5.5 * (1 + Math.sin(t * 3) * 0.12); if (chance(14)) fx.emit(tmp.set(rand(1.6), PLANET_R * 1.1, rand(1.6)).add(C), { x: rand(0.4), y: 11 + Math.random() * 6, z: rand(0.4) }, '#fffbe0', 1.3, 1.6); }
      }
      // pranks from the Fallen
      const eyes = this.att(o, 'eyes', prank === 'eyes', () => { const g = new THREE.Group(); for (const sx of [-1, 1]) { const wh = new THREE.Mesh(P.sph(), new THREE.MeshBasicMaterial({ color: '#c9d4f2' })); wh.scale.setScalar(2.6); wh.position.set(sx * 3.1, 1.5, PLANET_R * 0.84); const pu = new THREE.Mesh(P.sph(), new THREE.MeshBasicMaterial({ color: '#17134a' })); pu.scale.setScalar(0.5); pu.position.set(0, 0, 0.73); wh.add(pu); g.add(wh); } return g; });
      if (eyes) { eyes.lookAt(cam.position); for (const wh of eyes.children) wh.children[0].position.set(Math.sin(t * 2.3 + wh.position.x) * 0.27, Math.cos(t * 3.1 + wh.position.x) * 0.23, 0.73); }
      const disco = this.att(o, 'disco', prank === 'disco', () => { const g = new THREE.Group(), ball = P.mesh(P.sph(), toy('#f4f7ff', { rough: 0.1, emissive: '#c9d4f2', glow: 1.2 }), 0, PLANET_R + 7, 0, 1.3); g.add(ball, P.mesh(P.cyl(), toy('#c9d4f2'), 0, PLANET_R + 9.2, 0, 0.06, 3, 0.06)); ['#ff70a6', '#ffd23f', '#3ddc97', '#3a86ff', '#c77dff'].forEach((c, i) => { const bm = sprite(tx.beam, c, 0.55); bm.center.set(0.5, 1); bm.position.set(0, PLANET_R + 7, 0); bm.scale.set(7, 30, 1); bm.userData.i = i; g.add(bm); }); return g; });
      if (disco) { for (const bm of disco.children) if (bm.isSprite) bm.material.rotation = Math.sin(t * (1.1 + bm.userData.i * 0.23) + bm.userData.i * 1.9) * 1.25; disco.children[0].rotation.y = t * 2; if (chance(9)) fx.emit(tmp.set(rand(14), PLANET_R + 4 + rand(6), rand(14)).add(C), { x: 0, y: -1.5, z: 0 }, COLORS[Math.floor(Math.random() * 10)], 1.4, 0.9); }
      // gifts and traps that everyone can see
      if (p.fx?.some(x => x.key === 'fireworks') && chance(1.3)) shows.rocket(this, tmp.set(rand(7), PLANET_R, rand(7)).add(C).clone(), COLORS[Math.floor(Math.random() * 10)], 20);
      if (p.glitter && chance(mid ? 30 : 8)) fx.emit(tmp.set(rand(13), 16, rand(13)).add(C), { x: rand(0.8), y: -6, z: rand(0.8) }, ['#ffe066', '#ffb3e6', '#9be7ff', '#ffffff'][Math.floor(Math.random() * 4)], 1.4 + Math.random() * 1.2, 2.6);
      // a Golden Age: a gold halo and slow rays around the planet
      const golden = !!own && own.utopia > 0 && p.wonders >= 5;
      const rays = this.att(o, 'rays', golden, () => { const g = new THREE.Group(), r1 = sprite(tx.rays, '#ffcc33', 0.36), r2 = sprite(tx.rays, '#ffe066', 0.22), ring = sprite(tx.ring, '#ffe066', 0.45); r1.scale.setScalar(62); r2.scale.setScalar(48); ring.scale.setScalar(36); g.add(r1, r2, ring); return g; });
      if (rays) { rays.children[0].material.rotation = t * 0.12; rays.children[1].material.rotation = -t * 0.2; rays.children[2].scale.setScalar(36 + Math.sin(t * 1.6) * 2); if (chance(8)) fx.emit(tmp.set(rand(4), 11, rand(4)).add(C), { x: rand(7), y: 6, z: rand(7) }, '#ffcc33', 2.0, 1.6); }
      // Hegemony: the hegemon's planets pulse together
      if (u.ring) { u.ring.visible = !(e.wiping > t * 1000); const heg = !!own && own.hegemony > 0, k = heg ? 1 + Math.max(0, Math.sin(t * 2.6)) * 0.07 : 1; u.ring.scale.setScalar(PLANET_R * 1.5 * k); if (u.halo) u.halo.scale.setScalar(PLANET_R * 1.17 * (heg ? 1 + Math.max(0, Math.sin(t * 2.6)) * 0.05 : 1)); }
      // an owner who has been away for days snores, and a cobweb grows on the planet
      const away = own?.seen === 'away' && own.status !== 'exile';
      const web = this.att(o, 'web', away, () => { const g = new THREE.Group(), wb = sprite(tx.web, '#ffffff', 0.9, false); wb.scale.setScalar(10); wb.position.set(-PLANET_R * 0.66, PLANET_R * 0.6, PLANET_R * 0.75); g.add(wb); for (let i = 0; i < 3; i++) { const z = sprite(tx.zzz, '#ffffff', 1, false); z.userData.i = i; g.add(z); } return g; });
      if (web) { web.quaternion.copy(cam.quaternion); for (const z of web.children) if (z.userData.i !== undefined) { const q = (t * 0.33 + z.userData.i / 3) % 1; z.position.set(PLANET_R * 0.55 + q * 5 + Math.sin(q * 7) * 0.8, PLANET_R * 0.75 + q * 9, PLANET_R * 0.6); z.scale.setScalar(1.6 + q * 2.6); z.material.opacity = q < 0.15 ? q / 0.15 : 1 - Math.max(0, (q - 0.6) / 0.4); } }
      // crates wait in orbit until they are opened
      if (p.id === this.crateHome) this.orbitCrates(e, t);
      const cd = golden ? `<small style="color:#ffcc33">GOLDEN AGE ${own.utopia}/7</small>` : '';
      this.label(k, `${esc(p.name)}<small style="color:${COLORS[own?.color ?? 10]}">${esc(own?.handle ?? '')}${p.occupied ? ' (occupied)' : ''}</small>${cd}${p.billboard && camDist < 200 ? `<small>"${esc(p.billboard)}"</small>` : ''}`, C.clone().setY(-PLANET_R * 1.25 * sc));
    }
    // ---- fireworks over the winner once the season is over: thick over the planet the camera circles, lighter over the rest
    if (s.galaxy.status === 'ended' && s.galaxy.winner) {
      const home = s.players.find(x => x.id === s.galaxy.winner)?.home_planet;
      for (const p of s.planets) if (p.owner === s.galaxy.winner && chance(p.id === home ? 4 : 1.5)) shows.rocket(this, V(p.x, p.y).add(tmp.set(rand(30), -6, rand(30))), COLORS[Math.floor(Math.random() * 12)], 30);   // they burst all round the planet, at its own height and above
    }
    // ---- nodes
    for (const [k, e] of this.nodes) {
      const g = e.obj; g.rotation.y = t * 0.05;
      for (const c of g.children) { const cu = c.userData; if (cu.churn) c.material.rotation = t * cu.churn; if (cu.tumble) { c.rotation.x += cu.tumble * dt; c.rotation.z += cu.tumble * 0.7 * dt; } }
      if (camDist < 560) {   // a derelict's beacon blinks; a nebula twinkles
        if (e.n.kind === 'derelict' && Math.sin(t * 5 + g.id) > 0.55 && chance(14)) fx.emit(g.position, { x: 0, y: 0, z: 0 }, '#ffd166', 2.8, 0.22);
        if (e.n.kind === 'frontier_gas' && chance(2.5)) fx.emit(tmp.set(rand(5), rand(2.5), rand(5)).add(g.position), { x: rand(0.4), y: 0.5, z: rand(0.4) }, Math.random() < 0.5 ? '#ffb3e6' : '#c8f6ff', 1.4, 1.2);
      }
      if (g.userData.outpost) g.userData.outpost.rotation.y = t * 0.4;
      if (g.userData.lod) { g.userData.lod[0].visible = camDist < 300; g.userData.lod[1].visible = camDist >= 300; }
      if (e.n.active && camDist < 240 && camDist > 75) this.label(k, `<small>${title(e.n.kind)}${e.n.outpost_owner ? ' · outpost ' + e.n.outpost_level : ''}</small>`, g.position.clone().setY(-7));
    }
    // ---- fleets: position by time along the arc, a trail of star dust, a pixel label
    this.armada.begin(); _fr.setFromProjectionMatrix(_m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    for (const [k, e] of this.fleets) {
      const f = e.f, d0 = new Date(f.depart_at).getTime(), d1 = new Date(f.arrive_at).getTime(), fr = Math.max(0, Math.min(1, (T - d0) / Math.max(1, d1 - d0)));
      const pos = this.along(e.path, fr, _p), dir = _d.copy(this.along(e.path, Math.min(1, fr + 0.02), _w)).sub(pos); if (dir.lengthSq() < 1e-8) dir.copy(e.path.dir); dir.normalize();
      let grow = 1; if (e.intro) grow = e.intro(pos, dir) ?? 1;
      const o = e.obj; o.position.copy(pos); o.lookAt(tmp.copy(pos).add(dir)); o.scale.setScalar(Math.max(0.8, Math.min(2.2, camDist / 160)) * grow); o.updateMatrix();
      // every hull rides its own little wave; from very far away half of them stand for the fleet
      const seen = _fr.intersectsSphere(_sp.set(pos, 16 * o.scale.x)), n = !seen ? 0 : camDist > 540 ? Math.ceil(e.hulls.length / 2) : e.hulls.length;
      for (let i = 0; i < n; i++) { const h = e.hulls[i]; this.armada.add(h.cls, e.color, _m4.makeTranslation(h.home.x, h.home.y + Math.sin(t * 1.9 + h.ph) * 0.28, h.home.z).premultiply(o.matrix)); }
      if (chance(26)) fx.emit(pos, { x: rand(1) - dir.x * 3, y: rand(1), z: rand(1) - dir.z * 3 }, e.color, 1.3, 1.1);
      this.label(k, `<span class="tag">${f.size ?? ''} · ${span(d1 - T)}</span>`, tmp.copy(pos).setY(pos.y - 4).clone());
    }
    this.armada.end();
    // ---- couriers bob along a straight line, rotors spinning
    for (const e of this.gifts.values()) { const g = e.g, d0 = new Date(g.sent_at).getTime(), d1 = new Date(g.arrive_at).getTime(), fr = Math.max(0, Math.min(1, (T - d0) / Math.max(1, d1 - d0))); e.obj.position.lerpVectors(e.path.a, e.path.b, fr).setY(6 + Math.sin(t * 3) * 0.6); e.obj.lookAt(tmp.copy(e.obj.position).add(e.path.dir)); e.obj.rotation.z = Math.sin(t * 2.2) * 0.12; e.obj.scale.setScalar(Math.max(1, Math.min(2.2, camDist / 170))); for (const c of e.obj.children) if (c.userData.rotor) c.rotation.y = t * 30; if (chance(8)) fx.emit(e.obj.position, { x: rand(1), y: -1, z: rand(1) }, '#ffb3e6', 1.0, 0.8); }
    // ---- chains crawl
    for (const e of this.chains.values()) e.obj.userData.tex.offset.x = -t * 0.25;
    // ---- project the labels, thinning them out where they crowd
    const used = [];
    for (const [k, l] of this.labels) {
      if (!l.live) { l.el.remove(); this.labels.delete(k); continue; }
      const v = l.pos.clone().project(cam), x = (v.x * 0.5 + 0.5) * w, y = (-v.y * 0.5 + 0.5) * h;
      const hide = v.z > 1 || x < -50 || x > w + 50 || y < 0 || y > h || used.some(q => Math.abs(q.x - x) < 70 && Math.abs(q.y - y) < 22);
      l.el.style.display = hide ? 'none' : ''; if (!hide) { l.el.style.left = x + 'px'; l.el.style.top = y + 'px'; used.push({ x, y }); }
    }
  }

  // The banked crates circle the home planet as one instanced mesh, eight at most. New ones pop in after their pods
  // have landed; opened ones turn into real crates for a moment, so their lids can fly.
  orbitCrates(e, t) {
    const o = e.obj, im = this.att(o, 'crates', true, () => { const m = new THREE.InstancedMesh(crateGeometry(), bakedMaterial(), 8); m.count = 0; m.frustumCulled = false; m.userData.k = []; return m; });
    const ks = im.userData.k, want = this.crateTarget, size = want > 4 ? 1.15 : 1.35, R = PLANET_R * (Number(e.p.wonders) > 0 ? 1.82 : 1.3);
    while (ks.length < Math.min(this.crateShown ?? 0, want)) ks.push({ k: 1 });   // a rebuilt planet gets its crates back without fuss
    if ((this.crateShown ?? 0) > want) {   // opened: the crates leave orbit as they burst
      const gone = []; im.updateWorldMatrix(true, false);
      for (let i = want; i < ks.length; i++) { const c = buildCrate(1); im.getMatrixAt(i, _m4); _m4.premultiply(im.matrixWorld).decompose(c.position, c.quaternion, c.scale); this.root.add(c); gone.push(c); }
      ks.length = Math.min(ks.length, want);
      shows.openCrates(this, gone, o.position.clone()); this.crateShown = want;
    } else if (ks.length < want && !this.crateWait) {   // banked: they pop into orbit once the pods are down
      const add = want - ks.length, delay = this.crateDelay ?? 0; this.crateDelay = 0; this.crateWait = true;
      for (let i = 0; i < add; i++) { const q = { k: 1e-4 }; ks.push(q); tween(460, (k) => { q.k = Math.max(1e-4, k); }, { delay: delay + i * 90, ease: E.back }); }
      tween(0, null, { delay: delay + add * 90, done: () => { this.crateShown = want; this.crateWait = false; } });
    }
    const n = ks.length; im.count = n; im.rotation.set(0, t * 0.5, 0.32);
    for (let i = 0; i < n; i++) { const a = i / Math.max(1, n) * Math.PI * 2; _o.position.set(Math.cos(a) * R, Math.sin(t * 2 + i) * 0.3, Math.sin(a) * R); _o.rotation.set(0, t + i, 0); _o.scale.setScalar(size * ks[i].k); _o.updateMatrix(); im.setMatrixAt(i, _o.matrix); }
    im.instanceMatrix.needsUpdate = true;
  }
}
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _p = new THREE.Vector3(), _d = new THREE.Vector3(), _m4 = new THREE.Matrix4(), _o = new THREE.Object3D(), _fr = new THREE.Frustum(), _sp = new THREE.Sphere();
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
