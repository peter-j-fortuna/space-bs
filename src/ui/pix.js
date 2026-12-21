// Pixel icons. The art lives in art.js as 14 x 14 string art; here each sprite is centred in a 16 x 16 cell, given a
// dark outline and drawn once to a canvas. Sprites are shown at whole-number scales only.
import { ART, PALETTE, BARE, ALIAS } from './art.js';
import { hash, rng } from '../gfx/noise.js';

const CAT = { structure: ['#8fa3d9', '#c9d4f2'], station: ['#5fd3f0', '#c8f6ff'], ship: ['#f4f7ff', '#8fa3d9'], gift: ['#ff70a6', '#ffd23f'], trap: ['#c2267a', '#ff5fa8'], combo: ['#ffcc33', '#ffe066'], wonder: ['#ffcc33', '#f4f7ff'], misc: ['#9a5bd6', '#c77dff'] };
const cache = new Map();

function draw(rows, bare) {
  const c = document.createElement('canvas'); c.width = c.height = 16; const g = c.getContext('2d');
  const at = (x, y) => { const ch = rows[y]?.[x]; return ch && ch !== '.' ? ch : null; };
  if (!bare) {   // one pixel of outline wherever empty space touches the shape
    g.fillStyle = PALETTE.k;
    for (let y = -1; y <= 14; y++) for (let x = -1; x <= 14; x++) if (!at(x, y) && (at(x - 1, y) || at(x + 1, y) || at(x, y - 1) || at(x, y + 1))) g.fillRect(x + 1, y + 1, 1, 1);
  }
  for (let y = 0; y < 14; y++) for (let x = 0; x < 14; x++) { const ch = at(x, y); if (ch && PALETTE[ch]) { g.fillStyle = PALETTE[ch]; g.fillRect(x + 1, y + 1, 1, 1); } }
  return c.toDataURL();
}
// Anything without art of its own gets a stable glyph grown from its name, in its category's colours.
function glyph(key, cat) {
  const r = rng(hash(key) + 17), [a, b] = CAT[cat] ?? CAT.misc, rows = [];
  for (let y = 0; y < 7; y++) { let half = ''; for (let x = 0; x < 4; x++) { const edge = y === 0 || y === 6 || x === 0, v = r(); half += v < (edge ? 0.35 : 0.72) ? (v < 0.25 ? '2' : '1') : '.'; } const row = half + [...half].reverse().join(''); rows.push(row, row); }
  const c = document.createElement('canvas'); c.width = c.height = 16; const g = c.getContext('2d');
  rows.forEach((row, y) => [...row].forEach((ch, x) => { if (ch !== '.') { g.fillStyle = ch === '1' ? a : b; g.fillRect(x * 2, y + 1, 2, 1); } }));
  return c.toDataURL();
}
export function iconUrl(key, cat = 'misc') {
  const k = ALIAS[key] ?? key, id = ART[k] ? k : cat + ':' + k;
  if (!cache.has(id)) cache.set(id, ART[k] ? draw(ART[k], BARE.has(k)) : glyph(k, cat));
  return cache.get(id);
}
export const hasArt = (key) => !!ART[ALIAS[key] ?? key];
