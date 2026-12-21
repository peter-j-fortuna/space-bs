// The frame around the galaxy: top bar, banners, the card for whatever is selected, the checklist, the tabs.
import { html, ui, setUi, Icon, Chip, Count, FlipClock, Cost, Act, Timer, Who, PCOL } from './kit.js';
import { iconUrl } from './pix.js';
import { store, act, title, fmt, sel, markSeen, CORE } from '../state/store.js';
import { missionsFor, placeName } from './fleets.js';
import { play } from '../gfx/fx.js';
import { sfx } from '../audio/sfx.js';

const RES = ['ore', 'fuel', 'bux', 'ember', 'brine', 'spore', 'relic'];
const MISSION = { gather: 'Gather', scout: 'Scout', deploy: 'Plant outpost', defend: 'Defend', raid: 'Raid', invade: 'Invade' };

export function TopBar({ s }) {
  const g = s.galaxy;
  const weevils = s.me.effects.some(e => e.key === 'weevils');
  return html`<div class="top"><div class="row" style="flex-wrap:nowrap"><span class="clock">DAY ${g.day}</span><span class="clock grow">DROP <${FlipClock} t=${g.next_drop} /></span>
      <button class="ghost mini" onClick=${() => setUi({ overlay: 'catalog' })}>CATALOG</button><button class="ghost mini" onClick=${() => setUi({ overlay: 'standings' })}>RANKS</button><button class="ghost mini" onClick=${() => setUi({ overlay: 'settings' })}>SET</button></div>
    <div class="stock">${RES.map(k => html`<${Count} key=${k} k=${k} v=${Math.floor(Number(s.me.stock[k] ?? 0))} />`)}</div>
    ${weevils ? [0, 1, 2].map(i => html`<img class="weevil" src=${iconUrl('weevil')} style=${'animation-delay:-' + i * 3.7 + 's'} alt="" />`) : null}</div>`;
}

export function Banners({ s }) {
  const g = s.galaxy, out = [], r = store.rules.season;
  const ua = s.players.filter(p => p.utopia > 0), ha = s.players.filter(p => p.hegemony > 0);
  if (ua.length) out.push(html`<div class="banner">GOLDEN AGE: ${ua.map(p => `${p.handle} ${p.utopia}/${r.utopia_countdown_days}`).join(' · ')}. Break their Harmony or lose.</div>`);
  if (ha.length) out.push(html`<div class="banner heg"><${Icon} k="crown" />HEGEMONY: ${ha.map(p => `${p.handle} ${p.hegemony}/${r.hegemony_countdown_days}`).join(' · ')}. Free a planet or kneel.</div>`);
  if (g.edict?.active) out.push(html`<div class="banner sandbox">EDICT: ${title(g.edict.active).toUpperCase()}</div>`);
  if (s.me.status === 'exile') out.push(html`<div class="banner exile">YOU ARE IN EXILE. MAKE IT EVERYONE'S PROBLEM.</div>`);
  if (g.sandbox) out.push(html`<div class="banner sandbox">SANDBOX: nothing here counts</div>`);
  if (store.err) out.push(html`<div class="banner heg">${store.err}</div>`);
  return out;
}

function Go({ s, kind, id }) {
  const ms = missionsFor(s, kind, id).filter(m => s.me.status !== 'exile' || m === 'gather' || m === 'raid');
  return html`<div class="row">${ms.map(m => html`<button class=${m === 'raid' || m === 'invade' ? 'warn' : ''} onClick=${() => { sfx('tap'); setUi({ tab: 'fleets', compose: { kind, id, mission: m } }); }}>${MISSION[m]}</button>`)}</div>`;
}

export function PickCard({ s }) {
  const p = ui.sel; if (!p) return null;
  const close = html`<button class="close ghost" onClick=${() => setUi({ sel: null })}>X</button>`;
  if (p.kind === 'planet') {
    const pl = sel.planet(p.id); if (!pl) return null;
    const owner = sel.player(pl.owner), snap = s.me.snapshots.find(x => x.planet === pl.id), know = pl.full ? pl : snap;
    return html`<div class="sheet" style="max-height:46%">${close}<h2 style=${'color:' + PCOL(owner)}>${pl.name}</h2>
      <p><${Who} id=${pl.owner} /> · ${title(pl.type)} · Capitol ${pl.capitol} · Harmony ${pl.harmony} · Wonders ${pl.wonders_online}/5${pl.occupied ? html` · occupied (founded by <${Who} id=${pl.founder} />), Unrest ${pl.unrest}` : ''}</p>
      ${pl.billboard ? html`<p class="msg">"${pl.billboard}"</p>` : null}
      ${pl.no_invade ? html`<p class="dim">New arrival: sheltered from ${pl.no_raid ? 'raids and ' : ''}invasion.</p>` : null}
      ${know ? html`<p><small>${pl.full ? 'Live intel' : 'Scouted'}: militia ${fmt(know.militia)} · garrison ${fmt(know.garrison)} · Shield ${know.structures?.shield ?? 0} · Vault ${know.structures?.vault ?? 0}${snap?.stock && !pl.mine ? html` · <${Cost} c=${snap.stock} />` : ''}</small></p>` : html`<p class="dim">Unscouted. A Probe would tell you what is down there.</p>`}
      <div class="row">${pl.mine ? html`<button class="go" onClick=${() => setUi({ tab: 'planet', planet: pl.id, sel: null })}>Manage</button>` : html`
        <button onClick=${() => setUi({ tab: 'comms', sel: null, sub: { ...ui.sub, comms: 'shop', giftTo: pl.owner } })}>Send a gift</button>
        <button onClick=${() => setUi({ tab: 'comms', sel: null, sub: { ...ui.sub, comms: 'chat', chan: 'dm:' + pl.owner } })}>Message</button>`}</div>
      <${Go} s=${s} kind="planet" id=${pl.id} /></div>`;
  }
  if (p.kind === 'node') {
    const n = sel.node(p.id); if (!n) return null;
    const mine = n.outpost_owner === s.me.id, home = sel.myPlanets()[0], share = store.rules.outposts.share;
    return html`<div class="sheet" style="max-height:46%">${close}<h2>${title(n.kind)}</h2>
      <p>${n.kind === 'derelict' ? 'Relics drift here. First come, first served.' : `Yields ${fmt(n.rate)} a day`} · in the pool: <${Cost} c=${n.pool} /></p>
      ${n.outpost_owner ? html`<p>Outpost level ${n.outpost_level} of <${Who} id=${n.outpost_owner} />: takes ${Math.round(share[n.outpost_level - 1] * 100)}% of what grows here.</p>` : n.kind !== 'belt' ? html`<p class="dim">Unclaimed. A Hauler with an Outpost kit could fix that.</p>` : null}
      ${mine && n.outpost_level < 3 && home ? (n.upgrade ? html`<p>Upgrading: <${Timer} t=${n.upgrade.done_at} /></p>` : html`<button onClick=${() => act('build', { planet: home.id, kind: 'outpost', key: n.id, qty: 1 })}>Upgrade outpost</button>`) : null}
      <${Go} s=${s} kind="node" id=${n.id} /></div>`;
  }
  if (p.kind === 'fleet') {
    const f = s.fleets.find(x => x.id === p.id); if (!f) return null;
    return html`<div class="sheet" style="max-height:40%">${close}<h2>Fleet · size ${f.size}</h2>
      <p><${Who} id=${f.owner_player} /> ${f.status === 'docked' ? 'docked at ' + placeName(s, f.loc_kind, f.loc_id) : html`→ ${placeName(s, f.target.kind, f.target.id)} · <${Timer} t=${f.arrive_at} />`}</p>
      ${f.ships ? html`<div class="row">${Object.entries(f.ships).map(([k, n]) => html`<span class="chip"><${Icon} k=${k} cat="ship" />${n} ${title(k)}</span>`)}</div>` : html`<p class="dim">Too far to count. A level 4 Sensor would.</p>`}
      ${f.mine && f.status === 'outbound' ? html`<button class="warn" onClick=${() => act('recall_fleet', { fleet: f.id })}>Recall</button>` : null}</div>`;
  }
  if (p.kind === 'seat') return html`<div class="sheet" style="max-height:30%">${close}<h2>Vacant seat ${p.id + 1}</h2><p>Room for one more. Share code <b>${s.galaxy.code}</b>: newcomers get a catch-up crate and a few days of shelter.</p></div>`;
  return null;
}

const STEPS = [['crate', 'Open your first crate', 'planet'], ['capitol', 'Upgrade the Capitol to level 2', 'planet'], ['hauler', 'Send a Hauler to the asteroid belt', 'map'], ['offer', 'Post an offer on the Exchange', 'exchange'], ['gift', 'Send someone a gift', 'comms']];
export function Checklist({ s }) {
  const t = s.me.tutorial ?? {}, left = STEPS.filter(([k]) => !t[k]);
  if (!left.length || s.me.status === 'exile' || localStorage.getItem('sbs.nocheck.' + s.galaxy.id)) return null;
  const open = ui.sub.steps;
  return html`<div class="card hot steps"><div class="row" style="flex-wrap:nowrap"><a class="grow" onClick=${() => setUi({ tab: left[0][2] })}><b>NEXT:</b> ${left[0][1]} <small>+20 Bux</small></a>
      <button class="ghost" onClick=${() => setUi({ sub: { ...ui.sub, steps: !open } })}>${STEPS.length - left.length}/${STEPS.length}</button></div>
    ${open ? html`${STEPS.map(([k, label, tab]) => html`<div class=${t[k] ? 'dim' : ''}>${t[k] ? '✔' : '·'} <a onClick=${() => setUi({ tab })}>${label}</a></div>`)}
      <button class="ghost" onClick=${() => { localStorage.setItem('sbs.nocheck.' + s.galaxy.id, '1'); setUi({}); }}>Hide for good</button>` : null}</div>`;
}

// "While you were away": everything private that happened since the last visit, shown once.
export function Away({ s }) {
  if (!ui.away?.length) return null;
  const done = () => { markSeen(ui.away[0].id); setUi({ away: null }); };
  return html`<div class="center"><div class="panel"><h2>WHILE YOU WERE AWAY</h2>
    ${ui.away.slice(0, 10).map(n => html`<div class="news"><b>DAY ${n.day}</b>${n.headline}${n.kind === 'battle' ? html` <button class="ghost" onClick=${() => { done(); setUi({ tab: 'map' }); play(n, s); }}>Watch</button>` : null}</div>`)}
    ${ui.away.length > 10 ? html`<p class="dim">And ${ui.away.length - 10} more in Comms.</p>` : null}
    ${s.me.crates.length ? html`<p><${Icon} k="crate" /> ${s.me.crates.length} crate${s.me.crates.length > 1 ? 's' : ''} waiting in orbit.</p>` : null}
    <button class="go" onClick=${done}>Carry on</button></div></div>`;
}

export function Tabs({ s }) {
  const unread = s.reports.filter(n => n.id > store.seenReport).length + s.gifts.inbox.filter(x => x.status === 'inbox').length;
  const tabs = [['map', 'MAP', 'tab_map', 0], ['planet', s.me.status === 'exile' ? 'EXILE' : 'PLANET', s.me.status === 'exile' ? 'tab_exile' : 'tab_planet', s.me.crates.length], ['exchange', 'EXCHANGE', 'tab_exchange', s.offers.filter(o => o.private_to === s.me.id).length], ['fleets', 'FLEETS', 'tab_fleets', 0], ['comms', 'COMMS', 'tab_comms', unread]];
  return html`<div class="tabs">${tabs.map(([k, label, icon, n]) => html`<button class=${ui.tab === k ? 'on' : ''} style="position:relative" onClick=${() => { sfx('tap'); setUi({ tab: k, sel: null, overlay: null }); }}>
    <${Icon} k=${icon} />${label}${n ? html`<span class="badge">${n}</span>` : null}</button>`)}</div>`;
}
