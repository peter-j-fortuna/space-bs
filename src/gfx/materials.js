// The shared look: rim-lit toy materials, per-pixel planet surfaces, canvas-drawn textures and the pooled sparkle system.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Uniforms every animated material reads: the clock, and a detail switch for the lowest quality step.
export const shared = { time: { value: 0 }, detail: { value: 1 } };

const cache = new Map();
const RIM = 'totalEmissiveRadiance += rimColor * rimStrength * pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), rimPower);';
// MeshStandardMaterial with a fresnel rim added to the emissive term, so every object glows at its edge.
export function toy(color, opts = {}) {
  const key = [color, opts.rim ?? '', opts.rough ?? 0.55, opts.emissive ?? '', opts.glow ?? '', opts.vertex ? 1 : 0, opts.opacity ?? 1, opts.strength ?? 0.9, opts.side ?? 0].join('|');
  if (cache.has(key)) return cache.get(key);
  const m = new THREE.MeshStandardMaterial({
    color: opts.vertex ? 0xffffff : color, vertexColors: !!opts.vertex, roughness: opts.rough ?? 0.55, metalness: 0,
    emissive: opts.emissive ?? 0x000000, emissiveIntensity: opts.emissive ? (opts.glow ?? 1.6) : 1,
    transparent: (opts.opacity ?? 1) < 1, opacity: opts.opacity ?? 1, depthWrite: (opts.opacity ?? 1) >= 1, side: opts.side ? THREE.DoubleSide : THREE.FrontSide,
  });
  const rim = new THREE.Color(opts.rim ?? color).lerp(new THREE.Color(0xffffff), opts.rim ? 0 : 0.45);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.rimColor = { value: rim }; sh.uniforms.rimPower = { value: opts.power ?? 2.5 }; sh.uniforms.rimStrength = { value: opts.strength ?? 0.9 };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 rimColor; uniform float rimPower; uniform float rimStrength;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + RIM);
  };
  m.customProgramCacheKey = () => 'toy';
  m.userData.toy = { color, emissive: opts.emissive ?? null, glow: opts.emissive ? (opts.glow ?? 1.6) : 0, rough: opts.rough ?? 0.55, rim: rim.clone().multiplyScalar(opts.strength ?? 0.9), plain: (opts.opacity ?? 1) >= 1 && !opts.side };
  cache.set(key, m);
  return m;
}
// ---------------------------------------------------------------- baking
// A toy is a handful of primitives. Drawn one by one they cost a draw call each, so the still, opaque parts of a toy
// are merged into one mesh whose colour, glow, gloss and rim light travel with each vertex. Every baked mesh shares
// one material, and looks exactly as its parts did.
let bakedMat = null;
export function bakedMaterial() {
  if (bakedMat) return bakedMat;
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.55, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aEmis; attribute vec3 aRim; attribute float aRough; varying vec3 vEmis; varying vec3 vRim; varying float vRough;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEmis = aEmis; vRim = aRim; vRough = aRough;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vEmis; varying vec3 vRim; varying float vRough;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = vRough;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vEmis + vRim * pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 2.5);');
  };
  m.customProgramCacheKey = () => 'baked';
  return (bakedMat = m);
}
// Parts that move, puff, blink or come off stay objects of their own.
const LIVE = ['spin', 'spinZ', 'roll', 'bob', 'sway', 'wave', 'nod', 'pulse', 'rise', 'puff', 'lid', 'rotor', 'blink', 'churn', 'tumble', 'keep'];
const isLive = (o) => LIVE.some(k => o.userData[k] !== undefined);
const bakeCache = new Map();
const _col = new THREE.Color();
// One part ready for merging: moved into place, with its colour, glow and gloss written into every vertex.
function prep(geometry, t, matrix) {
  const g = (geometry.index ? geometry.toNonIndexed() : geometry.clone()).applyMatrix4(matrix), n = g.attributes.position.count;
  for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(name)) g.deleteAttribute(name);
  if (!g.attributes.color) { const c = _col.set(t.color), col = new Float32Array(n * 3); for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); }
  const e = t.emissive ? _col.set(t.emissive).multiplyScalar(t.glow) : _col.set(0x000000), em = new Float32Array(n * 3), ro = new Float32Array(n).fill(t.rough);
  const rm = new Float32Array(n * 3), rc = t.rim;
  for (let i = 0; i < n; i++) { em.set([e.r, e.g, e.b], i * 3); rm.set([rc.r, rc.g, rc.b], i * 3); }
  g.setAttribute('aEmis', new THREE.BufferAttribute(em, 3)); g.setAttribute('aRim', new THREE.BufferAttribute(rm, 3)); g.setAttribute('aRough', new THREE.BufferAttribute(ro, 1));
  return g;
}
// The same triangles facing the other way, for parts that are seen from both sides.
function inside(g) {
  const f = g.clone();
  for (const a of Object.values(f.attributes)) { const n = a.itemSize, arr = a.array; for (let i = 0; i < a.count; i += 3) for (let k = 0; k < n; k++) { const x = arr[(i + 1) * n + k]; arr[(i + 1) * n + k] = arr[(i + 2) * n + k]; arr[(i + 2) * n + k] = x; } }
  const nm = f.attributes.normal.array; for (let i = 0; i < nm.length; i++) nm[i] = -nm[i];
  return f;
}
// Merges the still, opaque meshes among `parts` into one. With a `key` the merged geometry is built once and shared.
export function bake(parts, key = null) {
  const still = [], out = [];
  parts.forEach((p, i) => {
    const t = p.isMesh ? p.material.userData.toy : null;
    if (p.isMesh && t && t.plain && !isLive(p)) still.push(p);
    else { if (p.isGroup && p.children.length > 1) { const kids = bake(p.children.slice(), key ? key + '/' + i : null); p.clear(); kids.forEach(k => p.add(k)); } out.push(p); }
  });
  if (still.length === 1 && !key) return [still[0], ...out];
  if (still.length) {
    let geo = key ? bakeCache.get(key) : null;
    if (!geo) {
      const geos = still.map(p => { p.updateMatrix(); return prep(p.geometry, p.material.userData.toy, p.matrix); });
      geo = mergeGeometries(geos, false); geos.forEach(g => g.dispose());
      if (key) bakeCache.set(key, geo); else geo.userData.own = true;
    }
    out.unshift(new THREE.Mesh(geo, bakedMaterial()));
  }
  return out;
}
// A whole toy as one still mesh, frozen as make() poses it: for toys seen from so far that their little motions
// would be lost anyway. Glass is left out; parts seen from both sides are merged twice, once facing each way.
export function flatten(key, make) {
  let geo = bakeCache.get(key);
  if (!geo) {
    const root = make(), inv = new THREE.Matrix4(), m = new THREE.Matrix4(), geos = [];
    root.updateMatrixWorld(true); inv.copy(root.matrixWorld).invert();
    root.traverse(o => {
      const mat = o.isMesh ? o.material : null, t = mat?.userData.toy; if (!t || (!t.plain && !mat.userData.own && mat.side !== THREE.DoubleSide) || (mat.side === THREE.DoubleSide && mat.opacity < 0.9)) return;
      const g = prep(o.geometry, t, m.multiplyMatrices(inv, o.matrixWorld)); geos.push(g); if (mat.side === THREE.DoubleSide) geos.push(inside(g));
    });
    geo = mergeGeometries(geos, false); geos.forEach(g => g.dispose()); bakeCache.set(key, geo);
  }
  return new THREE.Mesh(geo, bakedMaterial());
}
// Scenery by the dozen (trees, rocks, clouds): every part is collected with its place and merged into one geometry.
export class Batch {
  constructor() { this.geos = []; }
  add(mesh, base) { mesh.updateMatrix(); this.geos.push(prep(mesh.geometry, mesh.material.userData.toy, _mx.multiplyMatrices(base, mesh.matrix))); }
  build() { if (!this.geos.length) return null; const g = mergeGeometries(this.geos, false); this.geos.forEach(x => x.dispose()); this.geos = []; return g; }
}
const _mx = new THREE.Matrix4();
// Frees what a discarded object owned: instance buffers and geometry that was built just for it.
export function dispose(obj) { obj.traverse(o => { if (o.isInstancedMesh) o.dispose(); if (o.geometry?.userData.own) o.geometry.dispose(); const m = o.material; if (m?.userData?.own) { if (m.map?.userData.own) m.map.dispose(); m.dispose(); } }); }

// A private copy of a toy material, for parts whose colour or opacity is animated.
export const own = (m) => { const c = m.clone(); c.onBeforeCompile = m.onBeforeCompile; c.customProgramCacheKey = m.customProgramCacheKey; c.userData = { own: true, toy: { ...m.userData.toy, plain: false } }; return c; };

// ---------------------------------------------------------------- planet surfaces
// No textures: colour, glow and gloss are computed per pixel from the direction on the globe, so nothing is faceted.
const NOISE = `
float h31(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vn(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }
float fbm(vec3 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * vn(p); p = p * 2.03 + 11.7; a *= 0.5; } return s / 0.9375; }
`;
const SURFACE = {
  // a warm chocolate-red globe; glowing lava rivers wind across it and pulse
  forge: `
    float n = fbm(pq);
    float r = abs(fbm(pq * 0.95 + 3.1) - 0.5) * 2.0;
    float vein = smoothstep(0.04, 0.008, r);
    float heat = smoothstep(0.15, 0.02, r);
    float pulse = 0.7 + 0.3 * sin(uTime * 1.7 + n * 14.0);
    vec3 rock = mix(uRamp[0], uRamp[1], smoothstep(0.3, 0.75, n + vH * 0.3));
    rock = mix(rock, uRamp[2], smoothstep(0.66, 0.95, n) * 0.35);
    diffuseColor.rgb = mix(rock * 0.85, uRamp[2], heat * 0.45);
    pEmis = mix(uRamp[3], uRamp[4], vein) * vein * 1.05 * pulse + uRamp[2] * heat * 0.06;
    pRough = mix(0.85, 0.4, vein);`,
  // a glossy turquoise water globe with a slow swell and glints; the islands are toys standing in it
  tide: `
    float deep = fbm(pq * 0.8);
    float sw = fbm(pd * 2.6 + uSeed + vec3(uTime * 0.045, uTime * 0.03, -uTime * 0.02));
    vec3 water = mix(uRamp[1], uRamp[2], smoothstep(0.3, 0.72, deep));
    water = mix(water, uRamp[3], smoothstep(0.5, 0.8, sw) * 0.6);
    float gl = smoothstep(0.90, 0.97, vn(pd * 30.0 + vec3(0.0, uTime * 0.5, uTime * 0.3))) * uDetail;
    diffuseColor.rgb = water;
    pEmis = uRamp[4] * gl * 0.3;
    pRough = 0.16;`,
  // a lush green globe: sunny meadows, and flowers that glow on the far side
  bloom: `
    float n = fbm(pq);
    vec3 g = mix(uRamp[1], uRamp[2], smoothstep(0.3, 0.62, n + vH * 0.4));
    g = mix(g, uRamp[3], smoothstep(0.6, 0.88, n) * 0.6);
    g = mix(g, uRamp[0], smoothstep(0.42, 0.2, n) * 0.45);
    vec3 fc = pd * 21.0; vec3 fi = floor(fc), ff = fract(fc) - 0.5;
    float fh = h31(fi + uSeed);
    float fl = smoothstep(0.26, 0.12, length(ff)) * step(0.84, fh) * uDetail;
    vec3 tint = fh > 0.95 ? uA : (fh > 0.9 ? uB : uC);
    diffuseColor.rgb = mix(g, tint, fl);
    pGlow = tint * fl;
    pRough = 0.72;`,
  // a quiet rock with dimples, waiting for somebody
  vacant: `
    float n = fbm(pq * 1.3);
    float cr = vn(pq * 2.6);
    vec3 c = mix(uRamp[0], uRamp[2], smoothstep(0.2, 0.8, n + vH * 0.3));
    diffuseColor.rgb = mix(c, uRamp[0] * 0.75, smoothstep(0.6, 0.7, cr) * 0.65);
    pRough = 0.9;`,
};
export const RAMP = {
  forge: ['#3b0d12', '#8c1c1c', '#d9412b', '#ff8a3c', '#ffd166'],
  tide: ['#0a2a4a', '#125c8c', '#1f9bd1', '#5fd3f0', '#c8f6ff'],
  bloom: ['#0f2e1d', '#1f6b3a', '#3fb550', '#9be564', '#e9ffb0'],
  vacant: ['#4a4f78', '#6a7099', '#8b91b8', '#aab0d0', '#cfd4ea'],
};
export function planetMaterial(type, seed) {
  const s = seed % 1000, rimC = type === 'vacant' ? '#aab0d0' : RAMP[type][3];
  const u = {
    uRamp: { value: RAMP[type].map(c => new THREE.Color(c)) }, uSeed: { value: new THREE.Vector3(s * 0.37 % 31, s * 0.73 % 29, s * 0.11 % 37) }, uTime: shared.time, uDetail: shared.detail,
    uA: { value: new THREE.Color('#ff7ac8') }, uB: { value: new THREE.Color('#ffe066') }, uC: { value: new THREE.Color('#f4f7ff') }, uDusk: { value: new THREE.Color('#9a5bd6') },
    rimColor: { value: new THREE.Color(rimC).lerp(new THREE.Color('#ffffff'), 0.35) }, rimPower: { value: 2.5 }, rimStrength: { value: { vacant: 0.35, forge: 0.6, tide: 0.8, bloom: 0.7 }[type] },
  };
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aH; varying vec3 vDir; varying float vH;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDir = normalize(position); vH = aH;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRamp[5]; uniform vec3 uSeed; uniform vec3 uA; uniform vec3 uB; uniform vec3 uC; uniform vec3 uDusk; uniform float uTime; uniform float uDetail;\nuniform vec3 rimColor; uniform float rimPower; uniform float rimStrength; varying vec3 vDir; varying float vH;\n' + NOISE)
      .replace('#include <color_fragment>', 'vec3 pd = normalize(vDir); vec3 pq = pd * 1.9 + uSeed; vec3 pEmis = vec3(0.0); vec3 pGlow = vec3(0.0); float pRough = 0.6;\n' + SURFACE[type])
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = pRough;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float pNdl = 1.0;
        #if NUM_DIR_LIGHTS > 0
          pNdl = dot(normal, directionalLights[0].direction);
        #endif
        float pNight = smoothstep(0.15, -0.55, pNdl);
        totalEmissiveRadiance += pEmis + pGlow * pNight * 1.6 + uDusk * diffuseColor.rgb * pNight * 0.45;
        ${RIM}`);
  };
  m.customProgramCacheKey = () => 'planet-' + type; m.userData.own = true;
  return m;
}
// The soft halo all the way round a planet: a larger back-faced sphere whose glow peaks at the planet's limb.
export function haloMaterial(color, power = 2.6, gain = 0.7) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { c: { value: new THREE.Color(color) }, p: { value: power }, g: { value: gain } },
    vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform vec3 c; uniform float p; uniform float g; varying vec3 vN; varying vec3 vV; void main(){ float f = pow(smoothstep(0.0, 0.5, dot(-normalize(vN), normalize(vV))), p); gl_FragColor = vec4(c * f * g, f); }',
  });
}

// A bubble shield: bright at its edge, faintly banded, with its strength in the uniform `o`.
export function bubbleMaterial(color) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { c: { value: new THREE.Color(color) }, o: { value: 0.2 }, t: shared.time },
    vertexShader: 'varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vP = position; gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform vec3 c; uniform float o; uniform float t; varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ float f = pow(1.0 - clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0), 2.2); float band = 0.5 + 0.5 * sin(vP.y * 18.0 + t * 3.0) * sin(atan(vP.z, vP.x) * 12.0); float a = (f * 1.2 + 0.12 + band * 0.08) * o; gl_FragColor = vec4(c * a * 1.6, a); }',
  });
}

// ---------------------------------------------------------------- canvas textures
function canvasTex(w, h, draw, pixel = false) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  if (pixel) { t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; }
  return t;
}
const pixels = (g, rows, pal) => rows.forEach((row, y) => [...row].forEach((ch, x) => { if (pal[ch]) { g.fillStyle = pal[ch]; g.fillRect(x, y, 1, 1); } }));
let texes = null;
export function textures() {
  if (texes) return texes;
  const glow = canvasTex(64, 64, (g, s) => { const r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.35, 'rgba(255,255,255,.45)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, s, s); });
  const sparkle = canvasTex(64, 64, (g, s) => {
    const c = s / 2; g.translate(c, c);
    const r = g.createRadialGradient(0, 0, 0, 0, 0, c * 0.5); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(-c, -c, s, s);
    g.fillStyle = '#fff';
    for (let i = 0; i < 4; i++) { g.rotate(Math.PI / 2); g.beginPath(); g.moveTo(0, -c * 0.96); g.quadraticCurveTo(c * 0.09, -c * 0.09, c * 0.2, 0); g.lineTo(-c * 0.2, 0); g.quadraticCurveTo(-c * 0.09, -c * 0.09, 0, -c * 0.96); g.fill(); }
  });
  const puff = canvasTex(128, 128, (g, s) => { for (let i = 0; i < 9; i++) { const x = s * (0.3 + 0.4 * ((i * 37) % 10) / 10), y = s * (0.3 + 0.4 * ((i * 53) % 10) / 10), rr = s * (0.18 + 0.12 * ((i * 17) % 10) / 10); const r = g.createRadialGradient(x, y, 0, x, y, rr); r.addColorStop(0, 'rgba(255,255,255,.5)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, s, s); } });
  // a soft ring, for shock waves and halos
  const ring = canvasTex(128, 128, (g, s) => { const r = g.createRadialGradient(s / 2, s / 2, s * 0.30, s / 2, s / 2, s * 0.5); r.addColorStop(0, 'rgba(255,255,255,0)'); r.addColorStop(0.55, 'rgba(255,255,255,1)'); r.addColorStop(0.75, 'rgba(255,255,255,.5)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, s, s); });
  // a fan of soft rays, for a Golden Age
  const rays = canvasTex(256, 256, (g, s) => {
    const c = s / 2; g.translate(c, c);
    for (let i = 0; i < 14; i++) { g.rotate(Math.PI * 2 / 14); const w = i % 2 ? 0.07 : 0.12, len = c * (i % 2 ? 0.78 : 0.98); const gr = g.createLinearGradient(0, 0, 0, -len); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.35, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.beginPath(); g.moveTo(0, 0); g.lineTo(-len * w, -len); g.lineTo(len * w, -len); g.closePath(); g.fill(); }
  });
  // a vertical beam that fades upward and to its sides, for plumes, the Full Burn column and disco lights
  const beam = canvasTex(32, 128, (g, w, h) => { const img = g.createImageData(w, h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const u = Math.abs(x / (w - 1) - 0.5) * 2, v = y / (h - 1), a = Math.pow(1 - u, 1.6) * Math.pow(v, 0.8) * Math.min(1, (1 - v) * 6 + 0.25); const i = (y * w + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = 255; img.data[i + 3] = Math.round(255 * Math.max(0, Math.min(1, a))); } g.putImageData(img, 0, 0); });
  // pixel art that lives in the world: chain links for an embargo, a snoring Z, a cobweb, a crown
  const chain = canvasTex(16, 8, (g) => pixels(g, ['.kkkkkk..kkkk...', 'kpppppkkkrrrrkk.', 'kp....pkr....rk.', 'kp....pkr....rk.', 'kp....pkr....rk.', 'kpppppkkkrrrrkk.', '.kkkkkk..kkkk...', '................'], { k: '#5a1040', p: '#ff5fa8', r: '#c2267a' }), true);
  chain.wrapS = THREE.RepeatWrapping;
  const zzz = canvasTex(8, 8, (g) => pixels(g, ['kkkkkkk.', 'kwwwwwk.', 'kkkkwwk.', '.kkwwkk.', 'kkwwkk..', 'kwwkkkk.', 'kwwwwwk.', 'kkkkkkk.'], { k: '#17134a', w: '#c9d4f2' }), true);
  // a cobweb: eight spokes and three sagging rings, drawn small so it stays pixel art
  const web = canvasTex(32, 32, (g, w) => {
    const c = w / 2; g.translate(c, c); g.strokeStyle = 'rgba(244,247,255,.95)'; g.lineWidth = 1; g.lineCap = 'square';
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + 0.2; g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(a) * c * 0.97, Math.sin(a) * c * 0.97); g.stroke(); }
    for (const r of [0.32, 0.6, 0.88]) { g.beginPath(); for (let i = 0; i <= 8; i++) { const a = i * Math.PI / 4 + 0.2, a2 = a - Math.PI / 8, x = Math.cos(a) * c * r, y = Math.sin(a) * c * r; if (i === 0) g.moveTo(x, y); else g.quadraticCurveTo(Math.cos(a2) * c * r * 0.8, Math.sin(a2) * c * r * 0.8, x, y); } g.stroke(); }
  }, true);
  return (texes = { glow, sparkle, puff, ring, rays, beam, chain, zzz, web });
}
// A camera-facing sprite from one of the textures above.
export function sprite(map, color, opacity = 1, additive = true) {
  return new THREE.Sprite(new THREE.SpriteMaterial({ map, color, transparent: true, opacity, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending }));
}

// ---------------------------------------------------------------- sparkles
// One pool of additive four-point sparkles for star dust, trails, bursts, plumes and confetti.
export class Sparkles {
  constructor(max) {
    this.max = max; this.i = 0; this.budget = 1;
    this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 3); this.size = new Float32Array(max);
    this.vel = new Float32Array(max * 3); this.life = new Float32Array(max); this.ttl = new Float32Array(max); this.base = new Float32Array(max); this.grav = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(this.col, 3)); g.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: { map: { value: textures().sparkle }, scale: { value: 300 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
      vertexShader: 'attribute float size; varying vec3 vC; uniform float scale; void main(){ vC = color; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = min(size * scale / -mv.z, 72.0); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'uniform sampler2D map; varying vec3 vC; void main(){ vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(vC * 1.6, 1.0) * t; }',
    });
    this.points = new THREE.Points(g, m); this.points.frustumCulled = false;
  }
  // gravity pulls along -y; ttl in seconds
  emit(p, v, color, size = 1.2, ttl = 1, grav = 0) {
    if (this.budget < 1 && Math.random() > this.budget) return;
    const i = this.i; this.i = (i + 1) % this.max;
    this.pos.set([p.x, p.y, p.z], i * 3); this.vel.set([v.x, v.y, v.z], i * 3);
    const c = _c.set(color); this.col.set([c.r, c.g, c.b], i * 3);
    this.base[i] = size; this.life[i] = ttl; this.ttl[i] = ttl; this.grav[i] = grav;
  }
  burst(p, color, n = 24, speed = 6, size = 1.4, grav = 0) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, b = Math.acos(2 * Math.random() - 1), s = speed * (0.4 + Math.random() * 0.8);
      this.emit(p, { x: Math.sin(b) * Math.cos(a) * s, y: Math.cos(b) * s * 0.8 + speed * 0.3, z: Math.sin(b) * Math.sin(a) * s }, color, size * (0.6 + Math.random()), 0.6 + Math.random() * 0.7, grav);
    }
  }
  // a ring that spreads in the plane across `normal`
  ring(p, normal, color, n = 24, speed = 6, size = 1.4, ttl = 0.8) {
    _a.set(0, 1, 0); if (Math.abs(normal.y) > 0.9) _a.set(1, 0, 0);
    _u.crossVectors(normal, _a).normalize(); _w.crossVectors(normal, _u).normalize();
    for (let k = 0; k < n; k++) { const a = k / n * Math.PI * 2 + Math.random() * 0.2, c = Math.cos(a) * speed, s = Math.sin(a) * speed; this.emit(p, { x: _u.x * c + _w.x * s, y: _u.y * c + _w.y * s, z: _u.z * c + _w.z * s }, color, size * (0.7 + Math.random() * 0.6), ttl * (0.8 + Math.random() * 0.4)); }
  }
  // a fountain along `up` that falls back under gravity
  fountain(p, up, color, n = 16, speed = 8, spread = 0.5, size = 1.4, grav = 12) {
    for (let k = 0; k < n; k++) { const s = speed * (0.6 + Math.random() * 0.6); this.emit(p, { x: (up.x + (Math.random() - 0.5) * spread) * s, y: (up.y + (Math.random() - 0.5) * spread) * s, z: (up.z + (Math.random() - 0.5) * spread) * s }, color, size * (0.6 + Math.random() * 0.8), 0.7 + Math.random() * 0.6, grav); }
  }
  update(dt) {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) { this.size[i] = 0; continue; }
      this.life[i] -= dt;
      this.vel[i * 3 + 1] -= this.grav[i] * dt;
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.vel[i * 3] *= 0.97; this.vel[i * 3 + 1] *= 0.97; this.vel[i * 3 + 2] *= 0.97;
      const k = Math.max(0, this.life[i] / this.ttl[i]);
      this.size[i] = this.base[i] * (0.3 + 0.7 * k) * (0.75 + 0.25 * Math.sin(this.life[i] * 30 + i));
    }
    const a = this.points.geometry.attributes; a.position.needsUpdate = a.color.needsUpdate = a.size.needsUpdate = true;
  }
}
const _c = new THREE.Color(), _a = new THREE.Vector3(), _u = new THREE.Vector3(), _w = new THREE.Vector3();
