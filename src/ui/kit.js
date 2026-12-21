// Small building blocks for the pixel interface.
import { h } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import htm from 'htm';
import { store, fmt, title, until, now } from '../state/store.js';
import { iconUrl } from './pix.js';
import { sfx } from '../audio/sfx.js';

export const html = htm.bind(h);
export const ui = { tab: 'map', sel: null, planet: null, compose: null, sub: {}, overlay: null, away: null };
let rerender = () => {};
export const bindUi = (fn) => { rerender = fn; };
export const setUi = (patch) => { Object.assign(ui, patch); rerender(); };
export const setSub = (k, v) => { ui.sub[k] = v; rerender(); };

export const Icon = ({ k, cat, big }) => html`<img class=${'ico' + (big ? ' big' : '')} src=${iconUrl(k, cat)} alt="" />`;
export const Chip = ({ k, v, cat }) => html`<span class="chip" title=${title(k)}><${Icon} k=${k} cat=${cat} />${typeof v === 'number' || /^\d/.test(String(v)) ? fmt(v) : v}</span>`;
// A counter that ticks to its new value over 400 ms while its chip flashes. While chips are flying towards the
// counters (store.holdUntil), it waits for them to land.
export function Count({ k, v }) {
  const [shown, setShown] = useState(v), ref = useRef(v);
  useEffect(() => {
    const from = ref.current; if (from === v) return;
    let raf, timer, t0 = 0;
    const step = (t) => { t0 ||= t; const x = Math.min(1, (t - t0) / 400), cur = Math.round(from + (v - from) * x); ref.current = cur; setShown(cur); if (x < 1) raf = requestAnimationFrame(step); };
    const start = () => { const wait = (store.holdUntil ?? 0) - performance.now(); if (wait > 0) timer = setTimeout(start, Math.min(wait, 80)); else raf = requestAnimationFrame(step); };
    start();
    return () => { cancelAnimationFrame(raf); clearTimeout(timer); };
  }, [v]);
  return html`<span class=${'chip' + (shown !== v ? ' busy' : '')} data-k=${k} title=${title(k)}><${Icon} k=${k} />${fmt(shown)}</span>`;
}
// The Drop countdown as a flip clock: a digit flips over when it changes.
export function FlipClock({ t }) {
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(i); }, []);
  const sec = Math.max(0, Math.floor((new Date(t).getTime() - now()) / 1000)), d = Math.floor(sec / 86400), pad = (n) => String(n).padStart(2, '0');
  const parts = [pad(Math.floor(sec % 86400 / 3600)), pad(Math.floor(sec % 3600 / 60)), pad(sec % 60)];
  return html`<span class="flipc">${d > 0 ? html`<span class="d">${d}</span><span class="u">d</span>` : null}${parts.map((p, i) => html`${i ? html`<span class="sep">:</span>` : null}${[...p].map((ch, j) => html`<span class="d tick" key=${i + '.' + j + '.' + ch}>${ch}</span>`)}`)}</span>`;
}
// A basket or a cost as chips. Ships and pacts inside baskets are spelled out.
export function Cost({ c }) {
  const out = [];
  for (const [k, v] of Object.entries(c ?? {})) {
    if (k === 'ships') for (const [cls, n] of Object.entries(v)) out.push(html`<${Chip} k=${cls} cat="ship" v=${n + ' ' + title(cls)} />`);
    else if (k === 'pact_days') out.push(html`<span class="chip">${v}-day pact</span>`);
    else if (k === 'token') out.push(html`<${Chip} k="tokens" v=${v} />`);
    else out.push(html`<${Chip} k=${k} v=${v} />`);
  }
  return out.length ? html`<span class="row" style="gap:4px;display:inline-flex">${out}</span>` : html`<span class="dim">nothing</span>`;
}
export function lacking(cost) {
  const st = store.s.me.stock, inv = store.s.me.inventory;
  for (const [k, v] of Object.entries(cost ?? {})) {
    if (k === 'ships' || k === 'pact_days') continue;
    const have = k === 'kits' || k === 'tokens' ? Number(inv[k] ?? 0) : Number(st[k] ?? 0);
    if (have < Number(v)) return k;
  }
  return null;
}
const WHY = { CAPPED: 'Raise the Capitol first', LOCKED: 'Locked', BAD_TARGET: 'Not possible', BAD_INPUT: 'Not possible' };
// Every action button shows its full price. When the action would fail, it is disabled and says why.
export function Act({ label, cost, why, onClick, cls, sound }) {
  const short = cost ? lacking(cost) : null;
  const reason = why ? (WHY[why] ?? why) : short ? 'Need more ' + title(short) : null;
  return html`<button class=${cls ?? 'go'} disabled=${!!reason} onClick=${() => { sfx(sound ?? 'confirm'); onClick(); }}>
    ${label} ${cost ? html`<${Cost} c=${cost} />` : null}${reason ? html`<small>${reason}</small>` : null}</button>`;
}
export function Timer({ t, prefix }) {
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(i); }, []);
  return html`<span class="num">${prefix ?? ''}${until(t)}</span>`;
}
export function Bar({ t0, t1 }) {
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(i); }, []);
  const a = new Date(t0).getTime(), b = new Date(t1).getTime(), k = Math.max(0, Math.min(1, (now() - a) / Math.max(1, b - a)));
  return html`<div class="bar"><i style=${'width:' + (k * 100).toFixed(1) + '%'}></i></div>`;
}
export const Seg = ({ id, opts, def }) => html`<div class="seg">${opts.map(([k, label, n]) => html`<button class=${(ui.sub[id] ?? def) === k ? 'on' : 'ghost'} onClick=${() => { sfx('tap'); setSub(id, k); }}>${label}${n ? ' (' + n + ')' : ''}</button>`)}</div>`;
export const Who = ({ id }) => { const p = store.s.players.find(x => x.id === id); return id == null ? html`<b>???</b>` : html`<b style=${'color:' + PCOL(p)}>${p?.handle ?? '???'}</b>`; };
import { COLORS } from '../state/store.js';
export const PCOL = (p) => COLORS[p?.color ?? 10];
export function Field({ label, children }) { return html`<label class="col" style="gap:2px"><small>${label}</small>${children}</label>`; }
export const playersBut = (me) => store.s.players.filter(p => p.id !== me && p.status !== 'lobby');
