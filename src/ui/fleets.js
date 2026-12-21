// Fleets: what is docked where, a composer with honest forecasts, and everything in flight.
import { useState } from 'preact/hooks';
import { html, ui, setUi, Icon, Cost, Act, Timer, Bar, Who } from './kit.js';
import { store, act, title, fmt, sel, span } from '../state/store.js';
import { travel, battle, strength, cargo } from '../state/forecast.js';
import { sfx } from '../audio/sfx.js';

const MISSIONS = { gather: 'Gather', scout: 'Scout', deploy: 'Plant outpost', defend: 'Defend', raid: 'Raid', invade: 'Invade' };
export const placeName = (s, k, id) => k === 'planet' ? (s.planets.find(p => p.id === id)?.name ?? 'a planet') : k === 'node' ? title(s.nodes.find(n => n.id === id)?.kind ?? 'node') : 'the Exchange';
const xy = (s, k, id) => k === 'planet' ? s.planets.find(p => p.id === id) : s.nodes.find(n => n.id === id);

// Which missions make sense for a target, used by the map's pick card too.
export function missionsFor(s, kind, id) {
  const me = s.me.id;
  if (kind === 'planet') { const p = s.planets.find(x => x.id === id); if (!p) return []; return p.owner === me ? ['defend'] : ['scout', 'raid', 'invade', 'defend']; }
  const n = s.nodes.find(x => x.id === id); if (!n) return [];
  const out = ['gather']; if (n.kind !== 'belt' && !n.outpost_owner) out.push('deploy'); if (n.outpost_owner === me) out.push('defend'); else if (n.outpost_owner) out.push('raid');
  return out;
}

function Composer({ s }) {
  const c = ui.compose, docked = s.fleets.filter(f => f.mine && f.status === 'docked');
  const src = docked.find(f => f.id === c.from) ?? docked[0];
  const [ships, setShips] = useState({}), [loop, setLoop] = useState(true), [objective, setObjective] = useState('loot'), [sab, setSab] = useState('shield'), [liberate, setLiberate] = useState(false), [stance, setStance] = useState('peaceful');
  if (!src) return html`<div class="card bad">No docked ships. Build some at a Shipyard.</div>`;
  const tp = xy(s, c.kind, c.id), sp = xy(s, src.loc_kind, src.loc_id), options = missionsFor(s, c.kind, c.id), mission = options.includes(c.mission) ? c.mission : options[0];
  const picked = Object.fromEntries(Object.entries(ships).filter(([k, n]) => n > 0 && src.ships[k]));
  const tv = travel(picked, sp, tp, mission, src.loc_kind === 'planet' ? sp : null), hostile = mission === 'raid' || mission === 'invade';
  const fc = hostile && c.kind === 'planet' && tv ? battle(picked, tp) : null;
  const why = !tv ? 'Pick ships' : s.me.fleets_out >= s.me.fleet_slots ? 'All fleet slots are out' : mission === 'scout' && Object.keys(picked).some(k => k !== 'probe') ? 'Probes only' : mission === 'gather' && cargo(picked) <= 0 ? 'Needs cargo space'
    : mission === 'deploy' && !picked.hauler ? 'Needs a Hauler' : mission === 'deploy' && Number(s.me.inventory.kits ?? 0) < 1 ? 'Needs an Outpost kit' : mission === 'invade' && !picked.dropship ? 'Needs a Dropship'
    : hostile && strength(picked) <= 0 ? 'Needs warships' : hostile && c.kind === 'planet' && (mission === 'raid' ? tp.no_raid : tp.no_invade) ? 'Sheltered newcomer' : null;
  const opts = mission === 'gather' ? { loop } : mission === 'raid' ? { objective, ...(objective === 'sabotage' ? { sabotage_target: sab } : {}) } : mission === 'invade' ? (liberate ? { intent: 'liberate' } : {}) : mission === 'defend' ? { stance } : {};
  const go = () => act('launch_fleet', { g: s.galaxy.id, from_: { kind: src.loc_kind, id: src.loc_id }, ships: picked, mission, target: { kind: c.kind, id: c.id }, options: opts }, () => { sfx('launch'); setUi({ compose: null, tab: 'map' }); });
  return html`<div class="card hot"><div class="row"><b class="grow">To ${placeName(s, c.kind, c.id)}</b><button class="ghost" onClick=${() => setUi({ compose: null })}>Cancel</button></div>
    ${docked.length > 1 ? html`<label>From <select value=${src.id} onChange=${e => { setShips({}); setUi({ compose: { ...c, from: e.target.value } }); }}>${docked.map(f => html`<option value=${f.id}>${placeName(s, f.loc_kind, f.loc_id)}</option>`)}</select></label>` : html`<small>From ${placeName(s, src.loc_kind, src.loc_id)}</small>`}
    <div class="seg">${options.map(m => html`<button class=${m === mission ? 'on' : 'ghost'} onClick=${() => setUi({ compose: { ...c, mission: m } })}>${MISSIONS[m]}</button>`)}</div>
    ${Object.entries(src.ships).map(([k, n]) => html`<div class="row"><${Icon} k=${k} cat="ship" /><span class="grow">${title(k)} <small>x${n}</small></span>
      <input type="range" min="0" max=${n} value=${ships[k] ?? 0} onInput=${e => setShips({ ...ships, [k]: Number(e.target.value) })} /><span class="num" style="width:28px">${ships[k] ?? 0}</span>
      <button class="ghost" onClick=${() => setShips({ ...ships, [k]: Number(n) })}>All</button></div>`)}
    ${mission === 'gather' ? html`<label class="row"><input type="checkbox" checked=${loop} onChange=${e => setLoop(e.target.checked)} /> Keep looping until recalled</label>` : null}
    ${mission === 'raid' && c.kind === 'planet' ? html`<div class="row"><div class="seg"><button class=${objective === 'loot' ? 'on' : 'ghost'} onClick=${() => setObjective('loot')}>Loot</button><button class=${objective === 'sabotage' ? 'on' : 'ghost'} onClick=${() => setObjective('sabotage')}>Sabotage</button></div>
      ${objective === 'sabotage' ? html`<select value=${sab} onChange=${e => setSab(e.target.value)}>${['shield', 'shipyard', 'sensor', 'vault', 'hub', 'wonder'].map(k => html`<option value=${k}>${k === 'wonder' ? 'Newest Wonder' : title(k)}</option>`)}</select>` : null}</div>` : null}
    ${mission === 'invade' && tp.occupied && tp.founder !== s.me.id ? html`<label class="row"><input type="checkbox" checked=${liberate} onChange=${e => setLiberate(e.target.checked)} /> Liberate: hand it back to <${Who} id=${tp.founder} /></label>` : null}
    ${mission === 'defend' ? html`<div class="seg"><button class=${stance === 'peaceful' ? 'on' : 'ghost'} onClick=${() => setStance('peaceful')}>Hold fire</button><button class=${stance === 'hostile' ? 'on' : 'ghost'} onClick=${() => setStance('hostile')}>Shoot strangers</button></div>` : null}
    ${tv ? html`<p>${tv.dist} units · arrives in <b>${span(tv.hours * 3600000)}</b>${['gather', 'raid', 'scout'].includes(mission) ? ' · back in ' + span(tv.hours * 7200000) : ''} · strength ${fmt(strength(picked))} · cargo ${fmt(cargo(picked))}</p>` : null}
    ${fc ? html`<p class=${fc.verdict === 'Win' ? '' : 'dim'}>Forecast: <b>${fc.verdict}</b> · you ${fmt(fc.attack)} vs ${fc.lo === fc.hi ? fmt(fc.lo) : fmt(fc.lo) + ' to ' + fmt(fc.hi)}${fc.known ? '' : ' (unscouted)'}${fc.keep ? ' · about ' + Math.round(fc.keep * 100) + '% of your ships survive' : ''}</p>` : null}
    <${Act} label="Launch" cost=${tv ? { fuel: tv.fuel } : null} why=${why} sound="tap" onClick=${go} /></div>`;
}

export function FleetsSheet({ s }) {
  const mine = s.fleets.filter(f => f.mine), docked = mine.filter(f => f.status === 'docked'), out = mine.filter(f => f.status !== 'docked'), seen = s.fleets.filter(f => !f.mine && f.status !== 'docked');
  return html`<div class="sheet"><h2>FLEETS <small>${s.me.fleets_out}/${s.me.fleet_slots} out</small></h2>
    ${ui.compose ? html`<${Composer} s=${s} />` : html`<p class="dim">Tap a planet or a site on the map, then choose a mission.</p>`}
    <h3>DOCKED</h3>
    ${docked.length ? docked.map(f => html`<div class="card"><div class="row"><b class="grow">${placeName(s, f.loc_kind, f.loc_id)}</b><small>strength ${fmt(f.strength)}</small></div>
      <div class="row">${Object.entries(f.ships).map(([k, n]) => html`<span class="chip"><${Icon} k=${k} cat="ship" />${n} ${title(k)}</span>`)}</div>
      ${f.loc_kind !== 'planet' || !sel.planet(f.loc_id)?.mine ? html`<button class="ghost" onClick=${() => act('launch_fleet', { g: s.galaxy.id, from_: { kind: f.loc_kind, id: f.loc_id }, ships: f.ships, mission: 'defend', target: { kind: 'planet', id: s.me.home_planet ?? sel.myPlanets()[0]?.id }, options: {} }, () => sfx('launch'))}>Bring home</button>` : null}</div>`)
      : html`<p class="dim">Nothing docked.</p>`}
    <h3>IN FLIGHT</h3>
    ${out.length ? out.map(f => html`<div class="card"><div class="row"><b class="grow">${f.status === 'returning' ? 'Coming home' : MISSIONS[f.mission] + ' → ' + placeName(s, f.target.kind, f.target.id)}</b><${Timer} t=${f.arrive_at} /></div>
      <${Bar} t0=${f.depart_at} t1=${f.arrive_at} />
      <div class="row">${Object.entries(f.ships).map(([k, n]) => html`<span class="chip"><${Icon} k=${k} cat="ship" />${n}</span>`)}${Object.keys(f.cargo ?? {}).length ? html`<span>carrying <${Cost} c=${f.cargo} /></span>` : null}</div>
      <div class="row">${f.status === 'outbound' ? html`<button class="warn" onClick=${() => act('recall_fleet', { fleet: f.id })}>Recall</button>` : null}
        ${f.mission === 'gather' ? html`<button class="ghost" onClick=${() => act('set_fleet_options', { fleet: f.id, options: { loop: !f.options.loop } })}>${f.options.loop ? 'Looping: stop after this run' : 'Loop again'}</button>` : null}</div></div>`)
      : html`<p class="dim">Nothing in flight.</p>`}
    ${seen.length ? html`<h3>ON YOUR SENSORS</h3>${seen.map(f => html`<div class="card bad row"><span class="grow"><${Who} id=${f.owner_player} /> · size ${f.size} → ${placeName(s, f.target.kind, f.target.id)}</span><${Timer} t=${f.arrive_at} /></div>`)}` : null}
  </div>`;
}
