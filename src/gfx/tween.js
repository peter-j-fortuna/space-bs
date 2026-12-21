// Tiny tweens on the shared clock: everything that pops, bounces, swoops or waits goes through here.
import { now } from './clock.js';

export const E = {
  lin: (k) => k,
  in: (k) => k * k * k,
  out: (k) => 1 - Math.pow(1 - k, 3),
  inOut: (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2),
  back: (k) => { const s = 2.2, x = k - 1; return 1 + (s + 1) * x * x * x + s * x * x; },   // overshoots to about 115%, then settles
  bounce: (k) => { const n = 7.5625, d = 2.75; if (k < 1 / d) return n * k * k; if (k < 2 / d) return n * (k -= 1.5 / d) * k + 0.75; if (k < 2.5 / d) return n * (k -= 2.25 / d) * k + 0.9375; return n * (k -= 2.625 / d) * k + 0.984375; },
  elastic: (k) => (k === 0 || k === 1 ? k : Math.pow(2, -10 * k) * Math.sin((k * 10 - 0.75) * (2 * Math.PI / 3)) + 1),
  hill: (k) => Math.sin(Math.PI * k),   // out and back
};

const list = [];
let fast = false;
export const setReduced = (on) => { fast = on; };

// fn(eased, raw) runs every frame from 0 to 1 over `dur` ms after `delay` ms, then `done` runs once.
export function tween(dur, fn, { delay = 0, ease = E.inOut, done = null, keep = false } = {}) {
  const w = { t0: now() + (fast && !keep ? 0 : delay), dur: fast && !keep ? 0 : dur, fn, ease, done, dead: false };
  list.push(w); return w;
}
export const after = (ms, fn) => tween(0, null, { delay: ms, done: fn });
export const cancel = (w) => { if (w) w.dead = true; };

export function tickTweens() {
  const t = now();
  for (let i = 0; i < list.length; i++) {
    const w = list[i];
    if (w.dead || t < w.t0) continue;
    const k = w.dur > 0 ? Math.min(1, (t - w.t0) / w.dur) : 1;
    try { w.fn?.(w.ease(k), k); if (k >= 1) { w.dead = true; w.done?.(); } }
    catch (err) { w.dead = true; console.warn('animation dropped:', err); }
  }
  for (let i = list.length - 1; i >= 0; i--) if (list[i].dead) list.splice(i, 1);
}

// Scale an object in from nothing with an overshoot. Its resting scale is whatever it has now.
export function popIn(obj, delay = 0, dur = 520) {
  const s = obj.scale.clone(); obj.scale.setScalar(1e-4);
  return tween(dur, (e) => obj.scale.copy(s).multiplyScalar(Math.max(1e-4, e)), { delay, ease: E.back });
}
// A quick squash and stretch along the object's own up axis, for landings and bounces.
export function squash(obj, amount = 0.3, dur = 380, delay = 0) {
  const s = obj.scale.clone();
  return tween(dur, (e, k) => { const q = Math.sin(k * Math.PI * 2) * (1 - k) * amount; obj.scale.set(s.x * (1 + q), s.y * (1 - q), s.z * (1 + q)); }, { delay, ease: E.lin, done: () => obj.scale.copy(s) });
}
