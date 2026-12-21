// The Exchange: the public board, a two-basket composer, your offers, and the diplomacy that surrounds trade.
import { useState } from 'preact/hooks';
import { html, ui, setUi, Icon, Cost, Act, Timer, Seg, Who, Field, playersBut } from './kit.js';
import { store, act, title, fmt, CORE, sel } from '../state/store.js';
import { sfx } from '../audio/sfx.js';

const RES = ['ore', 'fuel', 'bux', 'ember', 'brine', 'spore', 'relic'];
const has = (b, k) => k in (b ?? {}) || (k === 'ships' && b?.ships);
const myCore = () => new Set(sel.myPlanets().map(p => CORE[p.type]));

function Basket({ b, set, label, mine }) {
  const [extra, setExtra] = useState('kits'), ships = Object.keys(store.rules.ships);
  const put = (k, v) => { const n = { ...b }; if (v > 0) n[k] = v; else delete n[k]; set(n); };
  const putShip = (k, v) => { const sh = { ...(b.ships ?? {}) }; if (v > 0) sh[k] = v; else delete sh[k]; const n = { ...b }; if (Object.keys(sh).length) n.ships = sh; else delete n.ships; set(n); };
  return html`<div class="card"><b>${label}</b>
    <div class="row">${RES.map(k => html`<label class="row" style="gap:2px"><${Icon} k=${k} /><input type="number" min="0" style="width:64px" placeholder="0" title=${title(k)} aria-label=${title(k)} value=${b[k] ?? ''} onInput=${e => put(k, Math.floor(Number(e.target.value) || 0))} /></label>`)}</div>
    <div class="row" style="margin-top:4px"><select value=${extra} onChange=${e => setExtra(e.target.value)}>
        <option value="kits">Outpost kits</option><option value="tokens">Rush tokens</option><option value="pact_days">Non-aggression pact (days)</option>${ships.map(k => html`<option value=${'ship:' + k}>${title(k)}s</option>`)}</select>
      <input type="number" min="0" style="width:64px" value=${extra.startsWith('ship:') ? (b.ships?.[extra.slice(5)] ?? '') : (b[extra] ?? '')}
        onInput=${e => { const v = Math.floor(Number(e.target.value) || 0); extra.startsWith('ship:') ? putShip(extra.slice(5), v) : put(extra, v); }} />
      <small>${mine ? 'Leaves your warehouse now and waits in escrow.' : ''}</small></div>
    <div><${Cost} c=${b} /></div></div>`;
}

function Composer({ s }) {
  const [give, setGive] = useState({}), [want, setWant] = useState({}), [lots, setLots] = useState(1), [note, setNote] = useState(''), [to, setTo] = useState(''), [hours, setHours] = useState(72);
  const m = store.rules.market, cores = myCore(), bonded = Object.keys(give).find(k => ['ember', 'brine', 'spore'].includes(k) && !cores.has(k));
  const empty = !Object.keys(give).length || !Object.keys(want).length;
  const post = () => act('post_offer', { g: s.galaxy.id, give, want, lots, note: note || null, private_to: to || null, hours }, () => { sfx('coins'); setGive({}); setWant({}); setNote(''); });
  const mine = s.offers.filter(o => o.maker === s.me.id && !o.steward).length;
  return html`<p class="dim">Anything for anything. Each lot is one whole trade; anyone can take one. ${mine}/${s.me.offer_slots} slots in use.</p>
    <${Basket} b=${give} set=${setGive} label="YOU GIVE (per lot)" mine />
    <${Basket} b=${want} set=${setWant} label="YOU WANT (per lot)" />
    <div class="row"><${Field} label="Lots"><input type="number" min="1" max=${m.max_lots} style="width:64px" value=${lots} onInput=${e => setLots(Math.max(1, Math.min(m.max_lots, Number(e.target.value) || 1)))} /><//>
      <${Field} label="Open for"><select value=${hours} onChange=${e => setHours(Number(e.target.value))}>${[12, 24, 72, 168].map(h => html`<option value=${h}>${h < 48 ? h + ' hours' : h / 24 + ' days'}</option>`)}</select><//>
      <${Field} label="Only for"><select value=${to} onChange=${e => setTo(e.target.value)}><option value="">Everyone</option>${playersBut(s.me.id).map(p => html`<option value=${p.id}>${p.handle}</option>`)}</select><//></div>
    <${Field} label="Note (140 characters, lies allowed)"><input maxlength="140" value=${note} onInput=${e => setNote(e.target.value)} /><//>
    <${Act} label="Post offer" cost=${{ bux: m.listing_fee }} why=${empty ? 'Fill both baskets' : bonded ? 'Only its producers may give ' + title(bonded) : mine >= s.me.offer_slots ? 'No free offer slot' : null} onClick=${post} />`;
}

function Offer({ o, s }) {
  const [n, setN] = useState(1), mine = o.maker === s.me.id;
  return html`<div class=${'card' + (o.blocked ? ' off' : '')}>
    <div class="row"><span class="grow"><${Who} id=${o.maker} />${o.steward ? html` <small>(Steward)</small>` : null}${o.private_to ? html` <small>private</small>` : null}</span><small>${o.lots + (o.more ?? 0)} lot${o.lots + (o.more ?? 0) > 1 ? 's' : ''} · <${Timer} t=${o.expires_at} /></small></div>
    <div class="row"><span>gives <${Cost} c=${o.give} /></span><span>for <${Cost} c=${o.want} /></span></div>
    ${o.note ? html`<p class="msg">"${o.note}"</p>` : null}
    ${mine ? html`<button class="ghost" onClick=${() => act('cancel_offer', { offer: o.id })}>Withdraw</button>`
      : html`<div class="row">${o.lots > 1 ? html`<input type="number" min="1" max=${o.lots} style="width:56px" value=${n} onInput=${e => setN(Math.max(1, Math.min(o.lots, Number(e.target.value) || 1)))} />` : null}
        <${Act} label=${'Take ' + (n > 1 ? n + ' lots' : 'it')} cost=${Object.fromEntries(Object.entries(o.want).filter(([k]) => k !== 'ships' && k !== 'pact_days').map(([k, v]) => [k, Number(v) * n]))}
          why=${o.blocked ? 'Embargo' : null} onClick=${() => act('take_offer', { offer: o.id, lots: n }, () => { sfx('coins'); })} /></div>`}</div>`;
}

function Diplomacy({ s }) {
  const g = s.galaxy.id, r = store.rules, me = s.me.id, [bx, setBx] = useState({});
  const others = playersBut(me).filter(p => p.status !== 'exile' || true), live = s.players.filter(p => p.status === 'active').length;
  const mineE = s.me.embargoes.filter(e => e.from === me), cap = Math.ceil((live - 1) / 2);
  return html`<p class="dim">Embargoes: ${mineE.length}/${cap}. Each costs ${r.embargo.upkeep_bux_per_tier * s.me.tier} Bux a Drop and ${-r.embargo.harmony} Harmony, and lasts at least ${r.embargo.min_hours} hours.</p>
    ${others.map(p => { const e = mineE.find(x => x.to === p.id), on = s.me.embargoes.find(x => x.from === p.id && x.to === me), pact = s.me.pacts.find(x => (x.from === me && x.to === p.id) || (x.to === me && x.from === p.id)), friend = s.me.friends?.includes?.(p.id) ?? !!s.me.friends?.[p.id], b = s.bounties.find(x => x.target === p.id);
      return html`<div class="card"><div class="row"><span class="grow"><${Who} id=${p.id} /> <small>${p.status === 'exile' ? 'Exile' : title(sel.planet(p.home_planet)?.type ?? '')}</small></span>
          ${on ? html`<span class="chip">embargoes you</span>` : null}${pact ? html`<span class="chip">pact <${Timer} t=${pact.until} /></span>` : null}${b ? html`<span class="chip">bounty ${fmt(b.pot)}</span>` : null}</div>
        <div class="row">${e ? html`<button class="ghost" onClick=${() => act('lift_embargo', { g, target: p.id })}>Lift embargo</button>` : html`<button class="warn" disabled=${mineE.length >= cap || p.status === 'exile'} onClick=${() => act('declare_embargo', { g, target: p.id })}>Embargo</button>`}
          <button class=${friend ? 'go' : 'ghost'} onClick=${() => act('set_friend', { g, target: p.id, on_: !friend })}>${friend ? 'Friend: may defend you' : 'Mark as friend'}</button>
          <input type="number" min=${r.bounty.min} step="50" style="width:72px" placeholder="Bux" value=${bx[p.id] ?? ''} onInput=${e => setBx({ ...bx, [p.id]: Number(e.target.value) || 0 })} />
          <button disabled=${(bx[p.id] ?? 0) < r.bounty.min || Number(s.me.stock.bux) < (bx[p.id] ?? 0)} onClick=${() => act('post_bounty', { g, target: p.id, bux: bx[p.id] })}>Post bounty</button></div></div>`; })}
    <p class="dim">Pacts are traded like goods: put pact days in a basket.</p>`;
}

export function ExchangeSheet({ s }) {
  const tab = ui.sub.ex ?? 'board', f1 = ui.sub.exGive ?? '', f2 = ui.sub.exWant ?? '';
  const seen = new Map(), offers = [];
  for (const o of s.offers.filter(o => (!f1 || has(o.give, f1)) && (!f2 || has(o.want, f2)))) {   // identical Steward lots share a row
    const key = o.steward ? o.maker + JSON.stringify([o.give, o.want]) : null, first = key && seen.get(key);
    if (first) first.more = (first.more ?? 0) + o.lots; else { const row = { ...o }; if (key) seen.set(key, row); offers.push(row); }
  }
  const mult = s.galaxy.core_mult;
  return html`<div class="sheet"><h2>THE EXCHANGE</h2>
    <div class="row">${Object.entries(mult).map(([k, v]) => html`<span class="chip"><${Icon} k=${k} />foreign x${Number(v).toFixed(2)}</span>`)}</div>
    <${Seg} id="ex" def="board" opts=${[['board', 'Board', s.offers.length], ['new', 'New offer'], ['dip', 'Diplomacy'], ['tape', 'Ticker']]} />
    ${tab === 'board' ? html`<div class="row"><${Field} label="They give"><select value=${f1} onChange=${e => setUi({ sub: { ...ui.sub, exGive: e.target.value } })}><option value="">Anything</option>${RES.map(k => html`<option value=${k}>${title(k)}</option>`)}<option value="ships">Ships</option></select><//>
        <${Field} label="They want"><select value=${f2} onChange=${e => setUi({ sub: { ...ui.sub, exWant: e.target.value } })}><option value="">Anything</option>${RES.map(k => html`<option value=${k}>${title(k)}</option>`)}<option value="ships">Ships</option></select><//></div>
      ${offers.length ? offers.map(o => html`<${Offer} key=${o.id} o=${o} s=${s} />`) : html`<p class="dim">The board is empty. Somebody has to go first.</p>`}`
    : tab === 'new' ? html`<${Composer} s=${s} />` : tab === 'dip' ? html`<${Diplomacy} s=${s} />`
    : s.fills.length ? s.fills.map(f => html`<div class="news"><${Who} id=${f.taker} /> took ${f.lots} lot${f.lots > 1 ? 's' : ''} from <${Who} id=${f.maker} />${f.give ? html`: <${Cost} c=${f.give} /> for <${Cost} c=${f.want} />` : ' (private terms)'}</div>`) : html`<p class="dim">No trades yet.</p>`}
  </div>`;
}
