// The Planet screen: structures, stations, burners, Wonders, combos, queues and the crate tray. Exiles get their own panel.
import { useState } from 'preact/hooks';
import { html, ui, setUi, Icon, Chip, Cost, Act, Timer, Bar, Seg, Who, Field, playersBut } from './kit.js';
import { store, act, sel, title, fmt, CORE, NAMES } from '../state/store.js';
import * as juice from './juice.js';
import { sfx } from '../audio/sfx.js';
import { iconUrl } from './pix.js';

const yieldOf = (r, k, L) => { const y = r.structures[k].yield; return y && L > 0 ? y.a * L + y.b * L * L : 0; };
const EFFECT = (r, k, L, p) => ({
  capitol: 'Nothing else may pass level ' + L, mine: yieldOf(r, k, L) + ' Ore a day', refinery: yieldOf(r, k, L) + ' Fuel a day',
  extractor: yieldOf(r, k, L) + ' ' + title(CORE[p.type]) + ' a day', hub: yieldOf(r, k, L) + ' Bux a day', shipyard: 'Builds ships', barracks: 'Garrison +' + 40 * L,
  shield: 'Defense +' + Math.round((r.defense.shield_per_level + (p.type === 'tide' ? 0.02 : 0)) * L * 100) + '%', sensor: 'Sees ' + (20 + 6 * L) + ' units', vault: L ? 'Shields ' + (20 + 6 * L) + '% from raids' : 'Shields the stockpile', biodome: 'Harmony +' + 4 * L,
}[k]);

// Crates stack in the tray with a bounce. Opened, their lids pop and what they held arcs into the counters.
function Crates({ s }) {
  const c = s.me.crates, [opening, setOpening] = useState(false);
  if (!c.length) return html`<p class="dim">No crates waiting. The next Drop lands in <${Timer} t=${s.galaxy.next_drop} />.</p>`;
  const totals = c.reduce((a, x) => { for (const [k, v] of Object.entries(x.contents)) a[k] = (a[k] ?? 0) + Number(v); return a; }, {});
  const open = (ev) => {
    const tray = ev.currentTarget.closest('.card').querySelector('.tray').getBoundingClientRect(), from = { x: tray.left + Math.min(tray.width, 120) / 2, y: tray.top + 12 };
    sfx('crate'); setOpening(true); store.holdUntil = performance.now() + 2500;
    let ok = false;
    act('open_crates', { g: s.galaxy.id }, () => { ok = true; store.holdUntil = performance.now() + Math.max(0, juice.chipFountain(from, totals, () => sfx('blip')) - 250); sfx('coins'); }).then(() => { setOpening(false); if (!ok) store.holdUntil = 0; });
  };
  return html`<div class="card hot"><div class="row"><div class="grow"><b>${c.length} crate${c.length > 1 ? 's' : ''} in orbit</b>
      <div class=${'tray' + (opening ? ' opening' : '')}>${c.slice(0, 15).map((x, i) => html`<img class="ico big" key=${x.id} style=${'--i:' + i} src=${iconUrl('crate')} alt="" />`)}</div>
      <div><${Cost} c=${totals} /></div></div>
    <button class="go" disabled=${opening} onClick=${open}>Open all</button></div>
    ${c.at(-1).breakdown?.planets?.map(b => html`<div><small>${b.name}: Harmony ${b.harmony}${b.combos?.length ? ' · ' + b.combos.map(title).join(', ') : ''}</small></div>`)}</div>`;
}

function Queue({ p }) {
  if (!p.queue?.length) return null;
  return html`<h3>IN PROGRESS</h3>${p.queue.map(b => { const hrs = Math.max(1, Math.ceil((new Date(b.done_at) - new Date(store.s.now)) / 3600000)); return html`<div class="card">
    <div class="row"><b class="grow">${b.kind === 'ship' ? b.qty + ' x ' : ''}${title(b.key)}</b><${Timer} t=${b.done_at} /></div><${Bar} t0=${b.start_at} t1=${b.done_at} />
    <div class="row" style="margin-top:6px"><${Act} label="Rush" cost=${{ bux: hrs * store.rules.rush.bux_per_hour_per_tier * store.s.me.tier }} onClick=${() => act('rush_build', { build: b.id, use_token: false })} />
      ${b.kind !== 'wonder' && hrs <= 12 ? html`<${Act} label="Rush" cost=${{ tokens: 1 }} cls="" onClick=${() => act('rush_build', { build: b.id, use_token: true })} />` : null}
      <button class="ghost" onClick=${() => act('cancel_build', { build: b.id })}>Cancel (80% back)</button></div></div>`; })}`;
}

function Structures({ p }) {
  const r = store.rules, q = p.quotes.structures;
  return html`${ORDER.filter(k => r.structures[k]).map(k => { const L = Number(p.structures[k] ?? 0), c = q[k], busy = p.queue.some(b => b.kind === 'structure' && b.key === k), off = p.offline?.[k] && new Date(p.offline[k]) > new Date(store.s.now);
    if (!c.unlocked) return html`<div class="card off row"><${Icon} k="lock" big /><div class="grow"><b>???</b><div><small>${store.s.me.hints[k] ?? 'Keep playing.'}</small></div></div></div>`;
    return html`<div class=${'card row' + (off ? ' bad' : '')}><${Icon} k=${k} cat="structure" big /><div class="grow"><b>${title(k)}</b> <span class="num">L${L}</span>
      <div><small>${off ? 'OFFLINE (sabotaged)' : EFFECT(r, k, L, p)}${L < 10 ? ' → ' + EFFECT(r, k, L + 1, p) : ''}</small></div></div>
      ${L >= 10 ? html`<span class="chip">MAX</span>` : busy ? html`<span class="chip">building</span>` : html`<${Act} label=${(L ? 'Upgrade' : 'Build') + ' · ' + fmtH(c.hours)} cost=${c.cost} why=${c.why} onClick=${() => act('build', { planet: p.id, kind: 'structure', key: k, qty: 1 })} />`}</div>`; })}`;
}
const ORDER = ['capitol', 'mine', 'refinery', 'extractor', 'hub', 'shipyard', 'barracks', 'shield', 'sensor', 'vault', 'biodome'];
const SHIPS = ['probe', 'hauler', 'corvette', 'frigate', 'dropship', 'dreadnought'];
const fmtH = (h) => h >= 24 ? (h / 24).toFixed(1) + 'd' : Number(h).toFixed(1) + 'h';

function Stations({ p }) {
  const q = p.quotes.stations, D = { dock: '+1 fleet slot per level', platform: 'Strength 50, 150, 300, 500, 750', bazaar: '+2 offer slots and +4% Bux per level' };
  return html`${['dock', 'platform', 'bazaar'].map(k => { const L = Number(p.stations[k] ?? 0), c = q[k];
    if (!c.unlocked) return html`<div class="card off row"><${Icon} k="lock" big /><div class="grow"><b>???</b><div><small>${store.s.me.hints[k]}</small></div></div></div>`;
    return html`<div class="card row"><${Icon} k=${k} cat="station" big /><div class="grow"><b>${title(k)}</b> <span class="num">L${L}/5</span><div><small>${D[k]}</small></div></div>
      ${L >= 5 ? html`<span class="chip">MAX</span>` : p.queue.some(b => b.kind === 'station') ? html`<span class="chip">one at a time</span>` : html`<${Act} label=${'Build · ' + fmtH(c.hours)} cost=${c.cost} why=${c.why} onClick=${() => act('build', { planet: p.id, kind: 'station', key: k, qty: 1 })} />`}</div>`; })}
    <h3>SHIPYARD</h3>${SHIPS.filter(k => p.quotes.ships[k]).map(k => html`<${ShipRow} p=${p} k=${k} c=${p.quotes.ships[k]} />`)}
    <${ShipRow} p=${p} k="kit" c=${p.quotes.kit} />`;
}
function ShipRow({ p, k, c }) {
  const [n, setN] = useState(1), r = store.rules.ships[k], kit = k === 'kit';
  if (!c.unlocked) return html`<div class="card off row"><${Icon} k="lock" /><small class="grow">??? ${store.s.me.hints[kit ? 'outpost_kit' : k] ?? ''}</small></div>`;
  const cost = Object.fromEntries(Object.entries(c.cost).map(([x, v]) => [x, Number(v) * n]));
  return html`<div class="card row"><${Icon} k=${kit ? 'kits' : k} cat="ship" /><div class="grow"><b>${kit ? 'Outpost kit' : title(k)}</b>
    <div><small>${kit ? 'A Hauler plants it on a node' : `Str ${r.str} · speed ${r.speed} · cargo ${r.cargo}${r.troops ? ' · troops ' + r.troops : ''}`}</small></div></div>
    <input type="number" min="1" max="99" value=${n} onInput=${e => setN(Math.max(1, Math.min(99, Number(e.target.value) || 1)))} />
    <${Act} label=${'Build · ' + fmtH(Number(c.hours) * n)} cost=${cost} why=${c.why === 'LOCKED' ? 'Shipyard too small' : c.why} onClick=${() => act('build', { planet: p.id, kind: kit ? 'kit' : 'ship', key: k, qty: n })} /></div>`;
}

function Burners({ p }) {
  const r = store.rules.burners;
  return html`<p class="dim">A lit burner eats that core at every Drop and multiplies one output. All three lit multiplies core too.</p>
    ${['ember', 'brine', 'spore'].map(k => { const b = p.burners[k], q = p.quotes.burners[k], lv = Number(b.level), cur = lv ? r.levels[lv - 1] : null;
      return html`<div class=${'card' + (b.lit ? ' hot' : '')}><div class="row"><${Icon} k=${k} big /><div class="grow"><b>${title(k)} burner</b> <span class="num">L${lv}</span>
        <div><small>${cur ? `Burns ${cur.burn} ${title(k)} a Drop · ${title(r.boosts[k])} x${cur.mult} · lit for ${b.drops} Drops` : 'Multiplies ' + title(r.boosts[k])}</small></div></div>
        ${lv ? html`<button class=${b.lit ? 'warn' : 'go'} onClick=${() => act('set_burner', { planet: p.id, core: k, lit: !b.lit })}>${b.lit ? 'Douse' : 'Light'}</button>` : null}</div>
        ${q.cost ? (q.unlocked ? html`<${Act} label=${'Level ' + q.level} cost=${q.cost}
            why=${Number(p.structures.capitol) < q.needs_capitol ? 'Needs Capitol ' + q.needs_capitol : lv && Number(b.drops) < q.needs_drops ? `Keep it lit ${q.needs_drops - b.drops} more Drops` : null}
            onClick=${() => act('buy_burner', { planet: p.id, core: k })} />` : html`<small>??? ${store.s.me.hints['burner_' + q.level] ?? ''}</small>`) : html`<span class="chip">MAX</span>`}</div>`; })}`;
}

function Wonders({ p }) {
  const w = p.quotes.wonder, perks = ['Planet output +5%', 'Build times -15% here', '+1 fleet slot', 'Raid Harmony penalty halved', 'Starts the Golden Age'];
  return html`<p class="dim">Five Wonders on one planet, then Harmony 85 for seven Drops, wins the season. Harmony here: <b>${p.harmony}</b>.</p>
    ${[1, 2, 3, 4, 5].map(i => { const built = p.wonders >= i, next = p.wonders + 1 === i, off = p.offline?.['w' + i] && new Date(p.offline['w' + i]) > new Date(store.s.now), known = built || store.s.me.unlocked.includes('w' + i);   // a Wonder nobody has earned yet keeps its name and its looks to itself
      return html`<div class=${'card' + (built ? (off ? ' bad' : ' hot') : next ? '' : ' off')}><div class="row"><${Icon} k=${known ? 'w' + i : 'lock'} cat="wonder" big /><div class="grow"><b>${i}. ${known ? NAMES['w' + i] : '???'}</b>
        <div><small>${built ? (off ? 'OFFLINE' : 'Online') + ' · ' + perks[i - 1] : known ? perks[i - 1] : store.s.me.hints['w' + i] ?? 'Keep building.'}</small></div></div></div>
        ${next && w && w.unlocked ? (p.wonder_build ? html`<span class="chip">under construction</span>` : html`<${Act} label=${'Build · ' + fmtH(w.hours)} cost=${w.cost} why=${w.why === 'LOCKED' ? 'Needs Biodome ' + w.needs_biodome : w.why} onClick=${() => act('build', { planet: p.id, kind: 'wonder', key: '', qty: 1 })} />`) : null}</div>`; })}`;
}

function Combos({ p }) {
  const r = store.rules.combos, seen = store.s.me.combos_seen;
  const fx = (e) => Object.entries(e).map(([k, v]) => k === 'harmony' ? 'Harmony +' + v : title(k) + ' x' + v).join(', ');
  return html`<p class="dim">Combos multiply each other. ${seen.length} of ${Object.keys(r).length} discovered.</p>
    ${Object.entries(r).map(([k, c]) => seen.includes(k) ? html`<div class=${'card' + (p.combos.includes(k) ? ' hot' : ' off')}><div class="row"><${Icon} k=${k} cat="combo" big /><div class="grow"><b>${title(k)}</b> ${p.combos.includes(k) ? html`<span class="chip">ACTIVE</span>` : null}
        <div><small>${fx(c.effect)} · needs ${Object.entries(c.req).map(([a, b]) => title(a) + (b === true ? '' : ' ' + b)).join(', ')}</small></div></div></div></div>`
      : html`<div class="card off row"><${Icon} k="lock" big /><div class="grow"><b>???</b><div><small>${c.hint}</small></div></div></div>`)}`;
}

export function PlanetSheet({ s }) {
  const mine = sel.myPlanets(), p = mine.find(x => x.id === ui.planet) ?? mine.find(x => x.id === s.me.home_planet) ?? mine[0];
  if (!p) return html`<div class="sheet"><p>You hold no planet.</p></div>`;
  const tab = ui.sub.planet ?? 'build';
  return html`<div class="sheet">
    <div class="row"><h2 class="grow">${p.name} <small>${title(p.type)}${p.occupied ? ' · occupied, Unrest ' + p.unrest : ''}</small></h2>
      ${mine.length > 1 ? html`<select value=${p.id} onChange=${e => setUi({ planet: e.target.value })}>${mine.map(x => html`<option value=${x.id}>${x.name}</option>`)}</select>` : null}</div>
    <div class="row"><${Chip} k="harmony" v=${'Harmony ' + p.harmony} /><span class="chip">Militia ${fmt(p.militia)}/${fmt(p.militia_cap)}</span><span class="chip">Garrison ${fmt(p.garrison)}/${fmt(p.garrison_cap)}</span>
      ${p.no_invade ? html`<span class="chip">Sheltered</span>` : null}</div>
    <${Crates} s=${s} />
    ${p.occupied ? html`<div class="card bad row"><div class="grow">Occupied planets give half and resent it. Unrest ${p.unrest}.</div>
      <${Act} label="Pacify" cost=${{ spore: 40 * s.me.tier, bux: 100 * s.me.tier }} why=${p.pacified ? 'Once a day' : null} onClick=${() => act('pacify', { planet: p.id })} />
      <button class="ghost" onClick=${() => act('release_planet', { planet: p.id })}>Release</button></div>` : null}
    <${Queue} p=${p} />
    <${Seg} id="planet" def="build" opts=${[['build', 'Structures'], ['yard', 'Stations & ships'], ['burn', 'Burners'], ['wonder', 'Wonders'], ['combo', 'Combos']]} />
    ${tab === 'build' ? html`<${Structures} p=${p} />` : tab === 'yard' ? html`<${Stations} p=${p} />` : tab === 'burn' ? html`<${Burners} p=${p} />` : tab === 'wonder' ? html`<${Wonders} p=${p} />` : html`<${Combos} p=${p} />`}
  </div>`;
}

// Replaces Planet for an Exile: Corsairs, Spite, tricks and the vote.
export function ExileSheet({ s }) {
  const g = s.galaxy.id, r = store.rules.exile.actions, [target, setTarget] = useState(''), [victim, setVictim] = useState(''), [text, setText] = useState(''), [prank, setPrank] = useState('eyes');
  const others = playersBut(s.me.id), lost = s.planets.filter(p => p.founder === s.me.id && p.owner !== s.me.id), flying = s.fleets.filter(f => f.status !== 'docked');
  const trick = (k, t, x) => act('exile_trick', { g, trick: k, target: t || null, text_: x ?? null }, () => sfx('zap'));
  const T = ({ k, children, label }) => html`<div class="card"><div class="row"><b class="grow">${title(k)}</b><span class="chip">${r[k].spite} Spite</span></div>${children}</div>`;
  const ed = s.galaxy.edict;
  return html`<div class="sheet"><h2>YOU ARE IN EXILE. GOOD.</h2>
    <div class="row"><span class="chip">Spite ${s.me.spite}/12</span><span class="chip">Corsairs ${s.fleets.filter(f => f.mine).reduce((a, f) => a + Number(f.ships?.corsair ?? 0), 0)}</span></div>
    <p class="dim">You cannot win as an Exile, but you can decide who does. Take a planet back, or take someone else's.</p>
    <${Crates} s=${s} />
    ${ed?.options ? html`<div class="card hot"><b>The Council of the Fallen votes</b><div class="seg">${ed.options.map(o => html`<button class=${s.me.vote === o ? 'on' : 'ghost'} onClick=${() => act('vote_edict', { g, choice: o })}>${title(o)}</button>`)}</div></div>` : null}
    <${T} k="sabotage"><div class="row">${lost.map(p => html`<button class="warn" disabled=${s.me.spite < 2} onClick=${() => trick('sabotage', p.id)}>+12 Unrest on ${p.name} (${p.unrest})</button>`)}${lost.length ? null : html`<small>Your planets are free.</small>`}</div><//>
    <${T} k="rumor"><div class="row"><input class="grow" maxlength="80" placeholder="A headline, signed an anonymous source" value=${text} onInput=${e => setText(e.target.value)} /><button disabled=${!text.trim() || s.me.spite < 1} onClick=${() => { trick('rumor', null, text); setText(''); }}>Print it</button></div><//>
    <${T} k="leak"><div class="row"><select value=${target} onChange=${e => setTarget(e.target.value)}><option value="">Who sees</option>${others.map(p => html`<option value=${p.id}>${p.handle}</option>`)}</select>
      <select value=${victim} onChange=${e => setVictim(e.target.value)}><option value="">Whose files</option>${others.map(p => html`<option value=${p.id}>${p.handle}</option>`)}</select>
      <button disabled=${!target || !victim || target === victim || s.me.spite < 1} onClick=${() => trick('leak', target, victim)}>Leak</button></div><//>
    <${T} k="hex"><div class="col">${flying.map(f => html`<div class="row"><span class="grow"><${Who} id=${f.owner_player} /> · ${f.size} · <${Timer} t=${f.arrive_at} /></span>
      <button disabled=${s.me.spite < 2} onClick=${() => trick('hex', f.id)}>Hex +15%</button><button disabled=${s.me.spite < 2} onClick=${() => trick('tailwind', f.id)}>Tailwind -15%</button></div>`)}${flying.length ? null : html`<small>Nothing is flying.</small>`}</div><//>
    <${T} k="gremlins"><div class="row">${others.map(p => html`<button disabled=${s.me.spite < 3} onClick=${() => trick('gremlins', p.id)}>${p.handle}: queues +6h</button>`)}</div><//>
    <${T} k="poltergeist"><div class="row"><select value=${prank} onChange=${e => setPrank(e.target.value)}>${[['wobble', 'Jelly wobble'], ['disco', 'Disco lights'], ['eyes', 'Googly eyes'], ['flip', 'Upside down'], ['tiny', 'Tiny']].map(([k, l]) => html`<option value=${k}>${l}</option>`)}</select>
      ${s.planets.map(p => html`<button disabled=${s.me.spite < 1} onClick=${() => trick('poltergeist', p.id, prank)}>${p.name}</button>`)}</div><//>
  </div>`;
}
