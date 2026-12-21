// Renderer, camera rig, bloom, quality steps and the frame loop.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Sparkles, shared } from './materials.js';
import { buildSpace } from './space.js';
import { World } from './map.js';
import { now, advance, still } from './clock.js';
import { E, tickTweens, tween, cancel, setReduced } from './tween.js';

export const stage = { world: null, onPick: null, quality: Number(localStorage.getItem('sbs.quality') ?? 2), reduced: localStorage.getItem('sbs.reduced') === '1' };

export function initStage(canvas, labelsEl) {
  const phone = matchMedia('(pointer: coarse)').matches;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = 1.0;
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(46, 1, 1, 6000);
  // one warm key and a fill at about half its strength: sky from the neutrals, ground from the danger ramp, so far sides read as dusk
  const key = new THREE.DirectionalLight('#fff1d6', 2.2); key.position.set(-300, 500, 200); scene.add(key);
  scene.add(new THREE.HemisphereLight('#a9b8ee', '#7a1c5c', 1.15));
  const sparkles = new Sparkles(phone ? 1500 : 4000); scene.add(sparkles.points);
  const space = buildSpace(scene, stage.quality);
  const world = new World(scene, sparkles, labelsEl);
  Object.assign(stage, { world, sparkles, cam, scene, renderer });
  const composer = new EffectComposer(renderer), bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.5, 1.0);
  composer.addPass(new RenderPass(scene, cam)); composer.addPass(bloom); composer.addPass(new OutputPass());
  setReduced(stage.reduced);

  const rig = { target: new THREE.Vector3(), yaw: 0.5, pitch: 0.95, dist: 430, fly: null, kick: 1, shake: null, orbit: null };
  const inset = { x: 0, y: 0 };
  function applyQuality() {
    const pr = Math.min(window.devicePixelRatio || 1, [1, 1.5, 2][stage.quality]);
    const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight;
    renderer.setPixelRatio(pr); renderer.setSize(w, h, false); composer.setPixelRatio(pr); composer.setSize(w, h);
    bloom.resolution.set(w * pr / 2, h * pr / 2); bloom.enabled = stage.quality > 0;
    // smooth edges: the scene is drawn into a multisampled target on Medium and High
    const samples = [0, 2, 4][stage.quality]; for (const rt of [composer.renderTarget1, composer.renderTarget2]) if (rt.samples !== samples) { rt.samples = samples; rt.dispose(); }
    cam.aspect = w / h; sparkles.points.material.uniforms.scale.value = h * pr * 0.9;
    sparkles.budget = stage.quality > 0 ? 1 : 0.5; shared.detail.value = stage.quality > 0 ? 1 : 0;
    // keep the subject in the part of the screen a sheet leaves free
    if (inset.x || inset.y) cam.setViewOffset(w, h, inset.x / 2, inset.y / 2, w, h); else cam.clearViewOffset();
    cam.updateProjectionMatrix();
  }
  stage.setInset = (x, y) => { if (inset.x === x && inset.y === y) return; inset.x = x; inset.y = y; applyQuality(); };
  stage.setQuality = (q) => { stage.quality = q; localStorage.setItem('sbs.quality', String(q)); applyQuality(); };
  stage.setReduced = (on) => { stage.reduced = on; localStorage.setItem('sbs.reduced', on ? '1' : '0'); setReduced(on); };
  addEventListener('resize', applyQuality); applyQuality();

  // camera moves: a swoop on an arc, a nudge in and back, a shake, and a slow orbit for the end of a season
  let saved = null;
  stage.saveView = () => { if (!saved) saved = { target: (rig.fly?.to ?? rig.target).clone(), dist: rig.fly?.d1 ?? rig.dist, pitch: rig.fly?.p1 ?? rig.pitch }; };
  stage.restoreView = () => { if (saved) { stage.flyTo(saved.target, saved.dist, saved.pitch); saved = null; } };
  stage.flyTo = (pos, dist, pitch, dur = 1200) => { rig.orbit = null; rig.fly = { t0: now(), from: rig.target.clone(), to: pos.clone().setY(0), d0: rig.dist, d1: dist ?? rig.dist, p0: rig.pitch, p1: pitch ?? rig.pitch, dur: stage.reduced ? 1 : dur }; };
  let kickTw = null;
  stage.nudge = (k = 0.86, dur = 900) => { if (stage.reduced) return; cancel(kickTw); kickTw = tween(dur, (e) => { rig.kick = 1 + (k - 1) * e; }, { ease: E.hill, done: () => { rig.kick = 1; } }); };
  stage.shake = (amp = 1.2, dur = 450) => { if (!stage.reduced) rig.shake = { t0: now(), dur, amp }; };
  stage.orbit = (pos, dist, pitch, secs = 10, turns = 1) => { stage.flyTo(pos, dist, pitch, 1400); rig.orbit = stage.reduced ? null : { t0: now(), dur: secs * 1000, yaw0: rig.yaw, turns }; };
  stage.rig = rig;

  // pointer: drag to orbit (or to spin the planet in focus), pinch or wheel to zoom, tap to select, double tap to fly to
  const ptrs = new Map(); let moved = 0, pinch = 0, lastTap = 0;
  const ray = new THREE.Raycaster();
  canvas.addEventListener('pointerdown', (e) => { ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved = 0; rig.orbit = null; canvas.setPointerCapture(e.pointerId); if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); } });
  canvas.addEventListener('pointermove', (e) => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; moved += Math.abs(dx) + Math.abs(dy);
    if (ptrs.size === 1) { if (!world.spinFocus(dx * 0.008)) rig.yaw -= dx * 0.006; rig.pitch = Math.max(0.25, Math.min(1.45, rig.pitch + dy * 0.004)); }
    else if (ptrs.size === 2) { const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y); if (pinch) rig.dist = Math.max(26, Math.min(720, rig.dist * pinch / d)); pinch = d; }
  });
  const up = (e) => {
    const had = ptrs.delete(e.pointerId); if (!had || ptrs.size > 0 || moved > 8) return;
    if (stage.onTap?.()) return;   // a tap can skip a replay or a show
    const r = canvas.getBoundingClientRect(), v = new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(v, cam);
    let best = null;
    for (const pk of world.picks) { const hit = ray.intersectObject(pk.obj, true)[0]; if (hit && (!best || hit.distance < best.d)) best = { d: hit.distance, pk }; }
    if (!best) { // generous: the nearest pickable within 36 px
      for (const pk of world.picks) { const sp = pk.obj.getWorldPosition(new THREE.Vector3()).project(cam); const d = Math.hypot((sp.x - v.x) * r.width / 2, (sp.y - v.y) * r.height / 2); if (sp.z < 1 && d < 36 && (!best || d < best.d)) best = { d, pk }; }
    }
    const dbl = performance.now() - lastTap < 320; lastTap = performance.now();
    stage.onPick?.(best?.pk.kind ?? null, best?.pk.id ?? null, dbl);
  };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', (e) => ptrs.delete(e.pointerId));
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); rig.orbit = null; rig.dist = Math.max(26, Math.min(720, rig.dist * (1 + Math.sign(e.deltaY) * 0.1))); }, { passive: false });

  let acc = 0;
  function update(tms, dt) {
    const t = tms / 1000;
    tickTweens();
    if (rig.fly) { const f = rig.fly, k = Math.min(1, (tms - f.t0) / f.dur), e = E.inOut(k); rig.target.lerpVectors(f.from, f.to, e); rig.dist = f.d0 + (f.d1 - f.d0) * e + Math.sin(Math.PI * k) * Math.abs(f.d1 - f.d0) * 0.12; rig.pitch = f.p0 + (f.p1 - f.p0) * e; if (k >= 1) rig.fly = null; }
    if (rig.orbit) { const o = rig.orbit, k = Math.min(1, (tms - o.t0) / o.dur); rig.yaw = o.yaw0 + k * Math.PI * 2 * o.turns; if (k >= 1) rig.orbit = null; }
    const d = rig.dist * rig.kick;
    cam.position.set(rig.target.x + Math.sin(rig.yaw) * Math.sin(rig.pitch) * d, rig.target.y + Math.cos(rig.pitch) * d, rig.target.z + Math.cos(rig.yaw) * Math.sin(rig.pitch) * d);
    cam.lookAt(rig.target);
    if (rig.shake) { const s = rig.shake, k = (tms - s.t0) / s.dur; if (k >= 1) rig.shake = null; else { const a = s.amp * (1 - k) * (1 - k) * d / 120; cam.position.x += Math.sin(tms * 0.09) * a; cam.position.y += Math.cos(tms * 0.13) * a; } }
    cam.updateMatrixWorld();
    shared.time.value = t;
    space.update(t, cam); world.update(t, dt, cam, canvas.clientWidth, canvas.clientHeight, d, rig.target); sparkles.update(dt);
    acc += dt; if (acc > 0.12 && stage.quality > 0) { acc = 0; sparkles.emit({ x: rig.target.x + (Math.random() - 0.5) * d, y: (Math.random() - 0.2) * d * 0.4, z: rig.target.z + (Math.random() - 0.5) * d }, { x: 0.5, y: 0.3, z: 0.2 }, '#fffbe0', Math.max(0.8, d / 160), 3); }
  }
  const draw = () => composer.render();   // always through the composer, so every material gets the same tone and colour treatment; Low only drops the bloom

  let last = now(), slow = 0; const minFrame = 1000 / (phone ? 30 : 60) - 1;
  function frame() {
    requestAnimationFrame(frame);
    const tms = now();
    if (document.hidden) { last = tms; return; }
    const dtm = tms - last; if (dtm < minFrame) return; last = tms;
    if (dtm > 40) { slow += dtm; if (slow > 2000 && stage.quality > 0) { stage.setQuality(stage.quality - 1); slow = 0; } } else slow = Math.max(0, slow - dtm);
    update(tms, Math.min(0.1, dtm / 1000)); draw();
  }
  if (still) stage.step = (ms = 100, render = true) => { for (let left = ms; left > 0; left -= 33) { const d = Math.min(33, left); advance(d); update(now(), d / 1000); } if (render) draw(); };   // tests advance the clock by hand
  else requestAnimationFrame(frame);
  return stage;
}
