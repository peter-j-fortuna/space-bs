// The sky: a gradient dome, drifting nebula clouds, twinkling four-point stars.
import * as THREE from 'three';
import { textures } from './materials.js';
import { rng } from './noise.js';

export function buildSpace(scene, quality) {
  const dome = new THREE.Mesh(new THREE.SphereGeometry(2600, 24, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { a: { value: new THREE.Color('#0c0a2a') }, b: { value: new THREE.Color('#272070') }, c: { value: new THREE.Color('#5b2a86') } },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform vec3 a; uniform vec3 b; uniform vec3 c; varying vec3 vP; void main(){ float h = vP.y * 0.5 + 0.5; vec3 col = mix(a, b, smoothstep(0.0, 0.6, h)); col = mix(col, c, smoothstep(0.55, 1.0, h) * 0.7); gl_FragColor = vec4(col, 1.0); }',
  }));
  scene.add(dome);
  const r = rng('sky'), tx = textures(), clouds = [];
  const tints = ['#5b2a86', '#9a5bd6', '#ff7ac8', '#35c9d9'];
  for (let i = 0; i < 9; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tx.puff, color: tints[i % 4], transparent: true, opacity: 0.16 + r() * 0.1, blending: THREE.AdditiveBlending, depthWrite: false }));
    const a = r() * Math.PI * 2, d = 900 + r() * 900;
    sp.position.set(Math.cos(a) * d, -260 - r() * 500, Math.sin(a) * d); sp.scale.setScalar(900 + r() * 900);
    sp.userData.spin = (r() - 0.5) * 0.01; scene.add(sp); clouds.push(sp);
  }
  const n = quality < 1 ? 700 : 1500, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), siz = new Float32Array(n), ph = new Float32Array(n);
  const starTints = ['#fffbe0', '#ffe066', '#9be7ff', '#ffb3e6'].map(c => new THREE.Color(c));
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2, b = Math.acos(2 * r() - 1), d = 1500 + r() * 900;
    pos.set([Math.sin(b) * Math.cos(a) * d, Math.cos(b) * d, Math.sin(b) * Math.sin(a) * d], i * 3);
    const c = starTints[Math.floor(r() * 4)]; col.set([c.r, c.g, c.b], i * 3);
    siz[i] = [10, 18, 30][Math.floor(r() * r() * 3)]; ph[i] = r() * 6.28;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('size', new THREE.BufferAttribute(siz, 1)); g.setAttribute('phase', new THREE.BufferAttribute(ph, 1));
  const stars = new THREE.Points(g, new THREE.ShaderMaterial({
    uniforms: { map: { value: tx.sparkle }, time: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
    vertexShader: 'attribute float size; attribute float phase; uniform float time; varying vec3 vC; varying float vT; void main(){ vC = color; vT = 0.55 + 0.45 * sin(time * 1.7 + phase); gl_PointSize = size * (0.7 + 0.3 * vT); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform sampler2D map; varying vec3 vC; varying float vT; void main(){ gl_FragColor = vec4(vC * (0.9 + vT), 1.0) * texture2D(map, gl_PointCoord); }',
  }));
  stars.frustumCulled = false; scene.add(stars);
  return { update(t, cam) { stars.material.uniforms.time.value = t; dome.position.copy(cam.position); stars.position.copy(cam.position).multiplyScalar(0.92); for (const c of clouds) c.material.rotation += c.userData.spin * 0.016; } };
}
