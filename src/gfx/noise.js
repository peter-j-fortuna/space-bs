// Seeded value noise and a small PRNG. Everything procedural in the world draws from these.
export function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
export function rng(seed) { let a = (typeof seed === 'string' ? hash(seed) : seed) >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const lat = (x, y, z, s) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ s; h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; };
const sm = (t) => t * t * (3 - 2 * t);
export function noise3(x, y, z, seed = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), u = sm(x - xi), v = sm(y - yi), w = sm(z - zi);
  const l = (a, b, t) => a + (b - a) * t;
  return l(l(l(lat(xi, yi, zi, seed), lat(xi + 1, yi, zi, seed), u), l(lat(xi, yi + 1, zi, seed), lat(xi + 1, yi + 1, zi, seed), u), v),
           l(l(lat(xi, yi, zi + 1, seed), lat(xi + 1, yi, zi + 1, seed), u), l(lat(xi, yi + 1, zi + 1, seed), lat(xi + 1, yi + 1, zi + 1, seed), u), v), w);
}
export function fbm(x, y, z, seed = 0, oct = 3) { let s = 0, a = 0.5, f = 1; for (let i = 0; i < oct; i++) { s += a * noise3(x * f, y * f, z * f, seed + i * 101); a *= 0.5; f *= 2; } return s / (1 - Math.pow(0.5, oct)); }
