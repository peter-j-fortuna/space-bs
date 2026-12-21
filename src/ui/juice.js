// The interface's flourishes, all plain DOM: stamps, banners, pixel sparkles, confetti, chips that fly into the
// counters, the catalog flip and the Exile crack. Nothing here knows about the game's rules.
import { iconUrl } from './pix.js';

const reduced = () => localStorage.getItem('sbs.reduced') === '1';
function layer() { let l = document.getElementById('juice'); if (!l) { l = document.createElement('div'); l.id = 'juice'; document.body.appendChild(l); } return l; }
const el = (cls, text) => { const e = document.createElement('div'); e.className = cls; if (text !== undefined) e.textContent = text; layer().appendChild(e); return e; };
const rnd = (a, b) => a + Math.random() * (b - a);
export const pointer = { x: innerWidth / 2, y: innerHeight / 2 };
addEventListener('pointerdown', (e) => { pointer.x = e.clientX; pointer.y = e.clientY; }, true);

// The rubber stamp: EMBARGO, FILLED.
let stampEl = null;
export function stamp(text, gold) {
  stampEl?.remove();
  const e = stampEl = el('stamp' + (gold ? ' gold' : ''), text);
  setTimeout(() => e.remove(), 1100);
}
// A pixel banner that slams in under the top bar: battle results, countdowns, wonders.
export function banner(title, sub = '', cls = '', ms = 2600) {
  document.querySelectorAll('#juice .slam').forEach(x => x.remove());
  const e = el('slam ' + cls); const h = document.createElement('b'); h.textContent = title; e.appendChild(h);
  if (sub) { const s = document.createElement('span'); s.textContent = sub; e.appendChild(s); }
  setTimeout(() => { e.classList.add('out'); setTimeout(() => e.remove(), 350); }, ms);
  return e;
}
// COMBO DISCOVERED, with its icon and multiplier.
export function comboBanner(key, name, mult) {
  const e = banner('COMBO DISCOVERED', name + (mult ? '  ' + mult : ''), 'combo', 3000);
  const i = document.createElement('img'); i.src = iconUrl(key, 'combo'); i.className = 'ico big'; e.prepend(i);
  const r = e.getBoundingClientRect(); sparkles(r.left + r.width / 2, r.top + r.height / 2, 14, 90);
}
// A burst of pixel four-point sparkles: the answer to every successful action.
export function sparkles(x = pointer.x, y = pointer.y, n = 7, spread = 46) {
  if (reduced()) return;
  for (let i = 0; i < n; i++) {
    const s = el('pxs'), a = Math.random() * Math.PI * 2, d = rnd(spread * 0.35, spread), sz = [8, 8, 12, 16][Math.floor(Math.random() * 4)];
    s.style.cssText = `left:${x - sz / 2}px;top:${y - sz / 2}px;width:${sz}px;height:${sz}px;background-image:url(${iconUrl('spark')})`;
    s.animate([{ transform: 'translate(0,0) scale(0.2)', opacity: 1 }, { transform: `translate(${Math.cos(a) * d * 0.7}px,${Math.sin(a) * d * 0.7}px) scale(1.2)`, opacity: 1, offset: 0.5 }, { transform: `translate(${Math.cos(a) * d}px,${Math.sin(a) * d}px) scale(0.1)`, opacity: 0 }], { duration: rnd(380, 620), easing: 'steps(8)', delay: i * 18 }).onfinish = () => s.remove();
  }
}
// Pixel confetti that pops up and falls.
export function confetti(x, y, n = 30, colors = ['#ff5a5f', '#ffd23f', '#3ddc97', '#3a86ff', '#c77dff', '#ff70a6', '#f4f7ff']) {
  if (reduced()) return;
  for (let i = 0; i < n; i++) {
    const c = el('cft'), vx = rnd(-150, 150), up = rnd(60, 190), sz = Math.random() < 0.5 ? 4 : 6;
    c.style.cssText = `left:${x}px;top:${y}px;width:${sz}px;height:${sz}px;background:${colors[i % colors.length]}`;
    c.animate([{ transform: 'translate(0,0) rotate(0)', opacity: 1 }, { transform: `translate(${vx * 0.5}px,${-up}px) rotate(${rnd(90, 360)}deg)`, opacity: 1, offset: 0.35, easing: 'ease-in' }, { transform: `translate(${vx}px,${rnd(120, 320)}px) rotate(${rnd(360, 900)}deg)`, opacity: 0 }], { duration: rnd(900, 1500), easing: 'ease-out' }).onfinish = () => c.remove();
  }
}
// Resource chips fountain out of `from` and arc into their counters in the top bar.
export function chipFountain(from, totals, onLand) {
  if (reduced()) return 0;
  let i = 0;
  for (const [k, v] of Object.entries(totals)) {
    const target = document.querySelector(`.stock [data-k="${k}"]`); if (!target || !(Number(v) > 0)) continue;
    const tr = target.getBoundingClientRect(), tx = Math.max(8, Math.min(innerWidth - 24, tr.left + 4)), ty = tr.top + tr.height / 2 - 8, n = Math.max(2, Math.min(6, Math.round(Math.log10(Number(v) + 1) * 2)));
    for (let j = 0; j < n; j++, i++) {
      const c = document.createElement('img'); c.className = 'chipfly'; c.src = iconUrl(k); c.style.left = from.x - 8 + 'px'; c.style.top = from.y - 8 + 'px'; layer().appendChild(c);
      const dx = tx - (from.x - 8), dy = ty - (from.y - 8), mx = dx * 0.45 + rnd(-50, 50), my = Math.min(dy, 0) - rnd(50, 130), last = j === n - 1;
      c.animate([{ transform: 'translate(0,0) scale(0.4)', easing: 'ease-out' }, { transform: `translate(${mx}px,${my}px) scale(1.6)`, offset: 0.45, easing: 'ease-in' }, { transform: `translate(${dx}px,${dy}px) scale(1)` }], { duration: rnd(560, 760), delay: i * 34, fill: 'backwards' }).onfinish = () => {
        c.remove(); target.classList.add('land'); setTimeout(() => target.classList.remove('land'), 220); if (last) onLand?.(k);
      };
    }
  }
  return 700 + i * 34;
}
// The catalog tile flips over from "???" to the new item.
export function unlockToast(key, cat, name) {
  const e = el('unlock'); const card = document.createElement('div'); card.className = 'flipcard';
  const img = document.createElement('img'); img.className = 'ico big'; img.src = iconUrl('lock'); card.appendChild(img);
  const cap = document.createElement('span'); cap.textContent = '???'; card.appendChild(cap); e.appendChild(card);
  const lab = document.createElement('small'); lab.textContent = 'NEW IN THE CATALOG'; e.prepend(lab);
  setTimeout(() => { img.src = iconUrl(key, cat); cap.textContent = name; const r = card.getBoundingClientRect(); sparkles(r.left + r.width / 2, r.top + 20, 9, 50); }, 420);
  setTimeout(() => { e.classList.add('out'); setTimeout(() => e.remove(), 350); }, 2600);
}
// What was in the box: the item pops out of the card it was opened from, in confetti or in its own mischief.
export function giftReveal(rect, key, trap, name) {
  const x = rect.left + rect.width / 2, y = rect.top + Math.min(rect.height / 2, 40);
  const pop = document.createElement('img'); pop.className = 'giftpop'; pop.src = iconUrl(key, trap ? 'trap' : 'gift'); pop.style.left = x - 16 + 'px'; pop.style.top = y - 16 + 'px'; layer().appendChild(pop);
  pop.animate([{ transform: 'translateY(0) scale(0.2)', opacity: 0 }, { transform: 'translateY(-46px) scale(3.4)', opacity: 1, offset: 0.25, easing: 'cubic-bezier(.3,1.6,.6,1)' }, { transform: 'translateY(-40px) scale(3)', opacity: 1, offset: 0.8 }, { transform: 'translateY(-70px) scale(2)', opacity: 0 }], { duration: 1900 }).onfinish = () => pop.remove();
  if (trap) { confetti(x, y, 26, ['#c2267a', '#ff5fa8', '#5a1040', '#17134a']); flash('#ff5fa8'); shake(); }
  else { confetti(x, y, 34); sparkles(x, y - 40, 10, 70); }
  if (key === 'emp_cake') flash('#c8f6ff');
  if (key === 'mimic') { pop.classList.add('chomp'); const bux = document.querySelector('.stock [data-k="bux"]'); if (bux) { const b = bux.getBoundingClientRect(); for (let i = 0; i < 6; i++) { const c = document.createElement('img'); c.className = 'chipfly'; c.src = iconUrl('bux'); c.style.left = b.left + 'px'; c.style.top = b.top + 'px'; layer().appendChild(c); c.animate([{ transform: 'translate(0,0)' }, { transform: `translate(${x - b.left - 8}px,${y - 50 - b.top}px) scale(0.4)` }], { duration: 520, delay: 300 + i * 70, easing: 'ease-in', fill: 'backwards' }).onfinish = () => c.remove(); } } }
  if (key === 'weevils' || key === 'trojan_crate') for (let i = 0; i < 7; i++) { const b = document.createElement('img'); b.className = 'chipfly'; b.src = iconUrl(key === 'weevils' ? 'weevil' : 'soldier'); b.style.left = x - 8 + 'px'; b.style.top = y - 30 + 'px'; layer().appendChild(b); b.animate([{ transform: 'translate(0,0)' }, { transform: `translate(${rnd(-160, 160)}px,${rnd(-260, -80)}px)` }], { duration: rnd(900, 1500), delay: 250 + i * 60, easing: 'steps(12)', fill: 'backwards' }).onfinish = () => b.remove(); }
}
export function flash(color = '#fffbe0', ms = 380) { if (reduced()) return; const f = el('scrflash'); f.style.background = color; f.animate([{ opacity: 0.55 }, { opacity: 0 }], { duration: ms, easing: 'steps(6)' }).onfinish = () => f.remove(); }
export function shake(ms = 360) { if (reduced()) return; const u = document.getElementById('ui'); u?.animate([{ transform: 'translate(0,0)' }, { transform: 'translate(-5px,3px)' }, { transform: 'translate(4px,-3px)' }, { transform: 'translate(-3px,-2px)' }, { transform: 'translate(2px,2px)' }, { transform: 'translate(0,0)' }], { duration: ms, easing: 'steps(6)' }); }

// The interface cracks and re-forms in magenta. `onFlash` runs at the moment the old colours give way.
export function exileCrack(onFlash) {
  if (reduced()) { onFlash?.(); banner('YOU ARE IN EXILE. GOOD.', '', 'exile', 3000); return; }
  const W = innerWidth, H = innerHeight, cx = W * rnd(0.42, 0.58), cy = H * rnd(0.38, 0.5), ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg'); svg.setAttribute('class', 'crack'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); layer().appendChild(svg);
  // crack lines run from one point to the edges; the shards between them fall away
  const n = 9, ends = [];
  for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2 + rnd(-0.2, 0.2), far = Math.hypot(W, H), ex = cx + Math.cos(a) * far, ey = cy + Math.sin(a) * far, pts = [[cx, cy]]; for (let k = 1; k <= 5; k++) { const t = k / 5; pts.push([cx + (ex - cx) * t + rnd(-22, 22) * (k < 5), cy + (ey - cy) * t + rnd(-22, 22) * (k < 5)]); } ends.push(pts); }
  const shards = [];
  ends.forEach((pts, i) => {
    const next = ends[(i + 1) % n], poly = document.createElementNS(ns, 'polygon');
    poly.setAttribute('points', [...pts, ...next.slice().reverse()].map(p => p.join(',')).join(' ')); poly.setAttribute('class', 'shard'); svg.appendChild(poly); shards.push(poly);
    const line = document.createElementNS(ns, 'polyline'); line.setAttribute('points', pts.map(p => p.join(',')).join(' ')); line.setAttribute('class', 'fissure'); line.setAttribute('pathLength', '1'); svg.appendChild(line);
    line.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 420, delay: i * 45, easing: 'steps(7)', fill: 'both' });
  });
  shake(700);
  setTimeout(() => {
    onFlash?.(); flash('#ff5fa8', 520); shake(420);
    shards.forEach((p, i) => { const a = (i + 0.5) / n * Math.PI * 2; p.style.transformOrigin = `${cx}px ${cy}px`; p.animate([{ transform: 'translate(0,0) rotate(0)', opacity: 0.85 }, { transform: `translate(${Math.cos(a) * 240}px,${Math.sin(a) * 240 + 260}px) rotate(${rnd(-50, 50)}deg)`, opacity: 0 }], { duration: rnd(700, 1100), delay: i * 30, easing: 'cubic-bezier(.5,0,.9,.5)', fill: 'both' }); });
    setTimeout(() => svg.remove(), 1300);
    setTimeout(() => banner('YOU ARE IN EXILE. GOOD.', 'Make it everyone\'s problem.', 'exile', 2400), 500);
  }, 900);
}
