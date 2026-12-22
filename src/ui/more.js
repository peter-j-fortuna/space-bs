// The Catalog, the Standings, Settings and the end of the season.
import { useState } from 'preact/hooks';
import { html, ui, setUi, Icon, Cost, Act, Timer, Seg, Who, PCOL } from './kit.js';
import { store, act, title, fmt, sel, leave, refresh } from '../state/store.js';
import { isLocal, localTools, rpc } from '../net/api.js';
import { stage } from '../gfx/stage.js';
import { isMuted, setMuted, sfx } from '../audio/sfx.js';
import { iconUrl } from './pix.js';

const catOf = (r, k) => r.structures[k] ? 'structure' : r.stations[k] ? 'station' : r.ships[k] ? 'ship' : r.gifts.genuine[k] ? 'gift' : r.gifts.traps[k] ? 'trap' : /^w\d/.test(k) ? 'wonder' : 'misc';

export function CatalogSheet({ s }) {
  const r = store.rules, all = [...r.unlocks.starter, ...Object.keys(r.unlocks.hidden)], have = new Set(s.me.unlocked);
  const fresh = new Set(s.reports.filter(n => n.kind === 'unlock' && n.id > store.seenReport).map(n => n.data?.item));
  return html`<div class="sheet"><button class="close ghost" onClick=${() => setUi({ overlay: null })}>X</button><h2>CATALOG <small>${have.size} of ${all.length}</small></h2>
    <p class="dim">Most of the galaxy's toys are hidden until you earn them. The hints are honest. Mostly.</p>
    <div>${all.map(k => have.has(k) ? html`<span class=${'tile' + (fresh.has(k) ? ' new' : '')}>${fresh.has(k) ? html`<img class="ico twinkle" src=${iconUrl('spark')} alt="" />` : null}<${Icon} k=${k} cat=${catOf(r, k)} big />${title(k)}</span>`
      : html`<span class="tile locked"><${Icon} k="lock" big />???<small>${r.unlocks.hidden[k].hint}</small></span>`)}</div>
    <h3>COMBO BOARD <small>${s.me.combos_seen.length} of ${Object.keys(r.combos).length}</small></h3>
    <div>${Object.entries(r.combos).map(([k, c]) => s.me.combos_seen.includes(k) ? html`<span class="tile new"><${Icon} k=${k} cat="combo" big />${title(k)}<small>${Object.entries(c.effect).map(([a, b]) => a === 'harmony' ? '+' + b + ' Harmony' : title(a) + ' x' + b).join(', ')}</small></span>`
      : html`<span class="tile locked"><${Icon} k="lock" big />???<small>${c.hint}</small></span>`)}</div></div>`;
}

export function StandingsSheet({ s }) {
  const g = s.galaxy, ed = g.edict ?? {}, r = store.rules;
  return html`<div class="sheet"><button class="close ghost" onClick=${() => setUi({ overlay: null })}>X</button><h2>STANDINGS <small>day ${g.day} of ${r.season.days}</small></h2>
    ${s.players.filter(p => p.status !== 'lobby').map((p, i) => html`<div class="card"><div class="row"><span class="num">${i + 1}</span><span class="swatch" style=${'display:inline-block;background:' + PCOL(p)}></span>
      <b class="grow">${p.handle}${p.id === s.me.id ? ' (you)' : ''}${p.is_bot ? ' (bot)' : ''}</b><span class="num">${fmt(p.prestige)}</span></div>
      <small>${p.status === 'exile' ? 'In exile' : s.planets.filter(x => x.owner === p.id).map(x => x.name).join(', ')} · tier ${p.tier} · ${{ now: 'here now', today: 'seen today', days: 'seen this week', away: 'away', never: 'never seen' }[p.seen]}</small>
      ${p.utopia ? html`<div class="bar"><i style=${'width:' + p.utopia / 7 * 100 + '%;background:var(--gold)'}></i></div><small>Golden Age ${p.utopia}/7</small>` : null}
      ${p.hegemony ? html`<div class="bar"><i style=${'width:' + p.hegemony / 10 * 100 + '%;background:var(--danger)'}></i></div><small>Hegemony ${p.hegemony}/10 · holds what it needs (${p.hegemony_need} planets)</small>` : null}
      ${p.stock ? html`<div><small>Warehouse: </small><${Cost} c=${p.stock} /></div>` : null}</div>`)}
    <h3>HOW TO WIN</h3>
    <p><b>Utopia:</b> five Wonders on one planet, then Harmony 85 for 7 Drops in a row.</p>
    <p><b>Hegemony:</b> hold more than half of all planets for 10 Drops in a row.</p>
    <p><b>Day ${r.season.days}:</b> the highest Prestige wins.</p>
    <h3>EDICT</h3>
    ${ed.active ? html`<div class="card hot"><b>${title(ed.active)}</b> is in force.</div>` : html`<p class="dim">No edict in force.</p>`}
    ${ed.options ? html`<div class="card"><b>Next vote</b> <small>${s.me.status === 'exile' ? 'Your vote counts.' : 'Only the Fallen vote.'}</small>
      <div class="seg">${ed.options.map(o => html`<button class=${s.me.vote === o ? 'on' : 'ghost'} disabled=${s.me.status !== 'exile'} onClick=${() => act('vote_edict', { g: g.id, choice: o })}>${title(o)}</button>`)}</div></div>` : null}
    <h3>BOUNTIES</h3>${s.bounties.length ? s.bounties.map(b => html`<div class="row"><span class="grow">On <${Who} id=${b.target} /></span><span class="chip"><${Icon} k="bux" />${fmt(b.pot)}</span></div>`) : html`<p class="dim">Nobody is wanted. Yet.</p>`}
  </div>`;
}

// Changing the commander name mid-season: it updates every galaxy that has not ended.
function Rename() {
  const [h, setH] = useState(store.who?.handle ?? '');
  const go = async () => { try { const r = await rpc('set_handle', { h }); store.who = { ...store.who, handle: r.handle }; setH(r.handle); sfx('confirm'); store.toast?.('You are now ' + r.handle + '.'); refresh(); } catch (e) { store.toast?.(e.message, true); } };
  return html`<div class="row"><input class="grow" value=${h} maxlength="16" placeholder="Commander name" onInput=${e => setH(e.target.value)} onKeyDown=${e => e.key === 'Enter' && go()} />
    <button disabled=${h.trim().length < 2 || h.trim() === store.who?.handle} onClick=${go}>Rename</button></div>`;
}

export function SettingsSheet({ s }) {
  const g = s.galaxy, [hours, setHours] = useState(24), [, bump] = useState(0), tools = localTools();
  const [grant, setGrant] = useState('{"ore":5000,"fuel":2000,"bux":3000,"ember":300,"brine":300,"spore":300,"relic":5}');
  const q = (n) => { stage.setQuality?.(n); localStorage.setItem('sbs.quality', n); bump(x => x + 1); };
  return html`<div class="sheet"><button class="close ghost" onClick=${() => setUi({ overlay: null })}>X</button><h2>SETTINGS</h2>
    <div class="card"><${Rename} />
      ${isLocal ? html`<p class="dim">Offline practice mode. Everything lives in this browser.</p>` : html`<p>Commander Key: <b class="num" style="user-select:all">${store.who?.commander_key}</b></p><p class="dim">This key is your whole account. Type it on another device to carry on there. Anyone who has it is you.</p>`}</div>
    <div class="card"><label class="row"><input type="checkbox" checked=${s.me.steward_on} onChange=${e => act('set_steward', { g: g.id, on_: e.target.checked })} /> Steward: after 48 hours away, sell half of my new core at fair prices</label></div>
    <div class="card"><label class="row"><input type="checkbox" checked=${!isMuted()} onChange=${e => { setMuted(!e.target.checked); bump(x => x + 1); sfx('tap'); }} /> Sound</label>
      <label class="row"><input type="checkbox" checked=${stage.reduced} onChange=${e => { stage.setReduced?.(e.target.checked); bump(x => x + 1); }} /> Reduced motion</label>
      <div class="row">Graphics <div class="seg">${[['Low', 0], ['Medium', 1], ['High', 2]].map(([l, n]) => html`<button class=${stage.quality === n ? 'on' : 'ghost'} onClick=${() => q(n)}>${l}</button>`)}</div></div></div>
    ${g.sandbox ? html`<div class="card hot"><b>SANDBOX TOOLS</b><p class="dim">Sandbox galaxies never count. The clock and the warehouse are yours to abuse.</p>
      <div class="row"><input type="number" min="1" max="720" style="width:72px" value=${hours} onInput=${e => setHours(Number(e.target.value) || 1)} /> hours
        <button class="go" onClick=${() => act('dev_warp', { g: g.id, hours })}>Warp</button><button onClick=${() => act('dev_warp', { g: g.id, hours: 24 })}>+1 day</button><button onClick=${() => act('dev_warp', { g: g.id, hours: 168 })}>+1 week</button></div>
      <div class="row"><input class="grow" value=${grant} onInput=${e => setGrant(e.target.value)} /><button onClick=${() => { try { act('dev_grant', { g: g.id, stock: JSON.parse(grant) }); } catch { store.toast('That is not JSON.', true); } }}>Grant</button></div></div>` : null}
    ${tools ? html`<div class="card"><b>PRACTICE SEATS</b><div class="row">${[0, 1, 2, 3].map(i => html`<button class=${tools.seat() === i ? 'go' : 'ghost'} onClick=${() => { tools.setSeat(i); location.reload(); }}>Seat ${i + 1}</button>`)}
      <button class="warn" onClick=${() => { if (confirm('Erase the practice galaxy?')) tools.reset().then(() => location.reload()); }}>Erase practice data</button></div></div>` : null}
    <button class="ghost" onClick=${() => { leave(); history.replaceState(null, '', location.pathname + (isLocal && new URLSearchParams(location.search).has('local') ? '?local' : '')); }}>Leave to the galaxy list</button>
  </div>`;
}

const AWARDS = [['lots_traded', 'Merchant Prince', 'most lots traded'], ['strength_destroyed', 'Warmonger', 'most strength destroyed'], ['genuine_sent', 'Santa', 'most honest gifts'], ['traps_sprung', 'Grinch', 'most traps sprung'],
  ['spite_spent', 'Best Ghost', 'most Spite spent'], ['relics_found', 'Archaeologist', 'most Relics found'], ['liberations', 'Liberator', 'planets freed for others'], ['rushes', 'Impatient', 'most rushes'], ['raids_suffered', 'Punching Bag', 'most raids suffered']];
export function EndScreen({ s }) {
  const g = s.galaxy, w = s.players.find(p => p.id === g.winner), why = { utopia: 'built a Utopia', hegemony: 'rules by Hegemony', cap: 'has the most Prestige on the last day', host: 'was ahead when the host ended the season' }[g.ended_reason] ?? 'wins';
  const best = (k) => s.players.filter(p => Number(p.stats?.[k] ?? 0) > 0).sort((a, b) => Number(b.stats[k]) - Number(a.stats[k]))[0];
  return html`<div class="center"><div class="panel"><h1>SEASON OVER</h1>
    ${w ? html`<h2 style=${'color:' + PCOL(w)}>${w.handle} ${why}</h2>` : html`<h2>Nobody wins. Fitting.</h2>`}
    <p class="dim">${g.name} · decided on day ${g.day}</p>
    ${s.players.filter(p => p.status !== 'lobby').map((p, i) => html`<div class="row"><span class="num">${i + 1}</span><b class="grow" style=${'color:' + PCOL(p)}>${p.handle}</b><span class="num">${fmt(p.prestige)}</span></div>`)}
    <h3>AWARDS</h3>
    ${AWARDS.map(([k, name, what]) => { const p = best(k); return p ? html`<div class="award"><${Icon} k=${k} cat="combo" /><b>${name}</b><span></span><span><${Who} id=${p.id} /> <small>${what}: ${fmt(Math.round(p.stats[k]))}</small></span></div>` : null; })}
    <div class="row" style="margin-top:10px"><button class="ghost" onClick=${() => setUi({ overlay: 'peek' })}>Look at the galaxy</button><button class="go" onClick=${() => leave()}>Back to the galaxy list</button></div></div></div>`;
}
