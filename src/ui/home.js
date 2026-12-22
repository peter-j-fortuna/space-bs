// Identity, the list of galaxies, the lobby, and the live preview for joining a season in progress.
import { useEffect, useState } from 'preact/hooks';
import { html, Field, Cost } from './kit.js';
import { rpc, isLocal, localTools } from '../net/api.js';
import { store, COLORS, CORE, title, enter } from '../state/store.js';
import { sfx } from '../audio/sfx.js';

const TYPES = [['forge', 'Forge', 'Makes Ember. Ships built here take 25% less time.'], ['tide', 'Tide', 'Makes Brine. Shields are stronger here.'], ['bloom', 'Bloom', 'Makes Spore. Bigger garrison, happier people.']];
const say = (e) => store.toast?.(e.message, true);

export function Home({ who, onWho, open }) {
  const [list, setList] = useState(null), [name, setName] = useState(''), [sandbox, setSandbox] = useState(isLocal), [code, setCode] = useState(''), [handle, setHandle] = useState(store.who?.handle ?? who.handle), [key, setKey] = useState('');
  const load = () => rpc('my_galaxies').then(setList).catch(say);
  useEffect(() => { load(); const c = new URLSearchParams(location.search).get('g'); if (c) open({ code: c }); }, []);
  const create = async () => { try { const r = await rpc('create_galaxy', { name, sandbox }); sfx('confirm'); open({ code: r.code }); } catch (e) { say(e); } };
  const leave = async (g) => { if (!confirm('Leave ' + g.name + '?')) return; try { await rpc('leave_lobby', { g: g.id }); load(); } catch (e) { say(e); } };
  const end = async (g) => { if (!confirm(endAsk(g.name, g.status))) return; try { await rpc('end_galaxy', { g: g.id }); sfx('confirm'); load(); } catch (e) { say(e); } };
  const tools = localTools();
  return html`<div class="center"><div class="panel">
    <h1>SPACE BS</h1><p class="dim">Buy. Sell. Deny everything.</p>
    ${isLocal ? html`<div class="card hot"><b>Offline practice mode.</b> No server is configured, so this galaxy lives in your browser.
      Switch seats to play several commanders on one device.
      <div class="row">${[0, 1, 2, 3].map(i => html`<button class=${tools.seat() === i ? 'go' : 'ghost'} onClick=${() => { tools.setSeat(i); location.reload(); }}>Seat ${i + 1}</button>`)}</div></div>` : null}
    <h3>COMMANDER</h3>
    <div class="row"><input value=${handle} maxlength="16" onInput=${e => setHandle(e.target.value)} />
      <button onClick=${async () => { try { await rpc('set_handle', { h: handle }); onWho(); sfx('confirm'); } catch (e) { say(e); } }}>Rename</button></div>
    <h3>YOUR GALAXIES</h3>
    ${list === null ? html`<p class="dim">Looking...</p>` : list.length === 0 ? html`<p class="dim">None yet. Create one, or join with a code.</p>` : list.map(g => html`
      <div class="card row"><div class="grow"><b>${g.name}</b> <small>${g.status === 'lobby' ? 'in the lobby' : g.status === 'ended' ? 'finished' : 'day ' + g.day}${g.sandbox ? ' · sandbox' : ''}</small></div>
        ${g.status === 'lobby' && !g.host ? html`<button class="ghost" onClick=${() => leave(g)}>Leave</button>` : null}
        ${g.host && g.status !== 'ended' ? html`<button class="ghost" onClick=${() => end(g)}>${g.status === 'lobby' ? 'End' : 'End season'}</button>` : null}
        <button class="go" onClick=${() => open({ code: g.code })}>Open</button></div>`)}
    <h3>CREATE</h3>
    <div class="row"><input placeholder="Galaxy name" value=${name} maxlength="24" onInput=${e => setName(e.target.value)} />
      <label class="row"><input type="checkbox" checked=${sandbox} onChange=${e => setSandbox(e.target.checked)} /> sandbox</label>
      <button class="go" disabled=${name.trim().length < 2} onClick=${create}>Create</button></div>
    <h3>JOIN BY CODE</h3>
    <div class="row"><input placeholder="CODE" value=${code} maxlength="6" style="width:110px;text-transform:uppercase" onInput=${e => setCode(e.target.value)} />
      <button disabled=${code.trim().length < 6} onClick=${() => open({ code })}>Look</button></div>
    ${isLocal ? null : html`<h3>I HAVE A COMMANDER KEY</h3>
    <div class="row"><input placeholder="12 characters" value=${key} onInput=${e => setKey(e.target.value)} />
      <button disabled=${key.trim().length < 12} onClick=${async () => { try { const r = await rpc('link_device', { key }); if (r.ok) { sfx('unlock'); onWho(); load(); } else store.toast('No commander has that key.', true); } catch (e) { say(e); } }}>Link this device</button></div>`}
  </div></div>`;
}

const endAsk = (name, status) => status === 'lobby' ? 'End ' + name + '? The lobby is removed for everyone.' : 'End the season in ' + name + ' now? Whoever leads on Prestige wins. This cannot be undone.';

// One screen for both the lobby and the mid-season join preview.
export function Lobby({ code, back }) {
  const [handle, setHandle] = useState(store.who?.handle ?? ''), [pk, setPk] = useState(null), [type, setType] = useState('forge'), [pname, setPname] = useState(''), [color, setColor] = useState(null), [seat, setSeat] = useState(null), [bot, setBot] = useState('');
  const load = async () => { try { let p = await rpc('peek_galaxy', { code }); if (p.status === 'lobby' && !p.member) { await rpc('join_galaxy', { code }); p = await rpc('peek_galaxy', { code }); } if (p.member && p.status !== 'lobby') return enter(p.galaxy); setPk(p); } catch (e) { say(e); back(); } };
  useEffect(() => { load(); const i = setInterval(load, 5000); return () => clearInterval(i); }, [code]);
  if (!pk) return html`<div class="center"><div class="panel">Hailing the galaxy...</div></div>`;
  const live = pk.status === 'active', free = pk.free_colors, col = color ?? free[0];
  const mult = pk.core_mult_if?.[type] ?? pk.core_mult;
  const pick = async () => { try { await rpc('pick_planet', { g: pk.galaxy, seat: live ? seat : null, ptype: type, pname_: pname, color: col }); sfx('unlock'); if (live) enter(pk.galaxy); else load(); } catch (e) { say(e); } };
  const rename = async () => { try { const r = await rpc('set_handle', { h: handle }); store.who = { ...store.who, handle: r.handle }; setHandle(r.handle); sfx('confirm'); load(); } catch (e) { say(e); } };
  const ready = pk.players.filter(p => p.pick).length, kinds = new Set(pk.players.filter(p => p.pick).map(p => p.pick.type)).size;
  const link = location.origin + location.pathname + '?g=' + code;
  return html`<div class="center"><div class="panel">
    <div class="row"><h2 class="grow">${pk.name}</h2>
      ${pk.status === 'lobby' && pk.member && !pk.host ? html`<button class="ghost" onClick=${async () => { if (!confirm('Leave ' + pk.name + '?')) return; try { await rpc('leave_lobby', { g: pk.galaxy }); back(); } catch (e) { say(e); } }}>Leave</button>` : null}
      ${pk.host && pk.status !== 'ended' ? html`<button class="ghost" onClick=${async () => { if (!confirm(endAsk(pk.name, pk.status))) return; try { await rpc('end_galaxy', { g: pk.galaxy }); sfx('confirm'); back(); } catch (e) { say(e); } }}>${pk.status === 'lobby' ? 'End' : 'End season'}</button>` : null}
      <button class="ghost" onClick=${back}>Back</button></div>
    ${pk.status === 'ended' ? html`<p>This season is over.</p>` : html`
    <p class="dim">${live ? `Season in progress: day ${pk.day} of 90. You can still join.` : 'In the lobby. Commanders appear on the roster once they lock in.'}</p>
    <div class="card"><small>Invite link</small><div class="row"><input class="grow" readonly value=${link} onFocus=${e => e.target.select()} /><span class="chip">${code}</span></div></div>
    ${pk.member ? html`<${Field} label="Your commander name (2 to 16 characters)"><div class="row"><input class="grow" value=${handle} maxlength="16" onInput=${e => setHandle(e.target.value)} onKeyDown=${e => e.key === 'Enter' && rename()} />
      <button disabled=${handle.trim().length < 2 || handle.trim() === store.who?.handle} onClick=${rename}>Rename</button></div><//>` : null}
    <h3>${live ? 'STANDINGS' : 'ROSTER'}</h3>
    ${pk.players.map(p => html`<div class="row"><span class="swatch" style=${'background:' + (COLORS[p.color] ?? '#444') + ';display:inline-block'}></span>
      <b class="grow">${p.handle}</b><small>${p.status === 'exile' ? 'Exile' : title(p.type ?? p.pick?.type ?? 'choosing')}${p.pick ? ' · ' + p.pick.name : ''}${live ? ' · ' + p.prestige + ' Prestige' : ''}${p.utopia ? ' · Golden Age ' + p.utopia + '/7' : ''}${p.hegemony ? ' · Hegemony ' + p.hegemony + '/10' : ''}</small></div>`)}
    ${live ? html`<h3>LATEST</h3>${pk.headlines.slice(0, 4).map(n => html`<div class="news"><b>DAY ${n.day}</b>${n.headline}</div>`)}` : null}
    ${pk.member && live ? null : html`
    <h3>YOUR PLANET</h3>
    <div class="seg">${TYPES.map(([k, label]) => html`<button class=${type === k ? 'on' : 'ghost'} onClick=${() => setType(k)}>${label}</button>`)}</div>
    <p>${TYPES.find(t => t[0] === type)[2]}</p>
    ${live ? html`<p class="dim">Core multipliers if you join as this: ${Object.entries(mult).map(([k, v]) => `${title(k)} x${Number(v).toFixed(2)}`).join(', ')}</p>` : null}
    <${Field} label="Planet name (3 to 16 characters, yours forever)"><input value=${pname} maxlength="16" onInput=${e => setPname(e.target.value)} /><//>
    <${Field} label="Colour"><div class="row" style="gap:4px">${COLORS.map((c, i) => html`<button class=${'swatch' + (col === i ? ' on' : '')} style=${'background:' + c} disabled=${!free.includes(i) && color !== i} onClick=${() => setColor(i)}></button>`)}</div><//>
    ${live ? html`<${Field} label=${'Seat (' + pk.vacant.length + ' vacant)'}><div class="seg">${pk.vacant.map(v => html`<button class=${seat === v.seat ? 'on' : 'ghost'} onClick=${() => setSeat(v.seat)}>Seat ${v.seat + 1}</button>`)}</div><//>
      <div class="card hot">You arrive with the starting kit, a catch-up crate (<${Cost} c=${pk.catchup.crate} />) and ${pk.catchup.tokens} Rush tokens.
      Your planet is safe from raids for 4 days and from invasion for 9.</div>` : null}
    <button class="go" disabled=${pname.trim().length < 3 || (live && seat === null)} onClick=${pick}>${live ? 'Found this planet' : 'Lock in'}</button>`}
    ${!live && pk.host ? html`<h3>HOST</h3>
      ${pk.sandbox ? html`<div class="row"><input placeholder="Bot planet name" value=${bot} maxlength="16" onInput=${e => setBot(e.target.value)} />
        ${TYPES.map(([k, label]) => html`<button disabled=${bot.trim().length < 3} onClick=${async () => { try { await rpc('dev_add_bot', { g: pk.galaxy, ptype: k, pname_: bot }); setBot(''); load(); } catch (e) { say(e); } }}>+ ${label} bot</button>`)}</div>` : null}
      <button class="go" disabled=${ready < 3 || kinds < 3 || ready < pk.players.length} onClick=${async () => { try { await rpc('start_galaxy', { g: pk.galaxy }); sfx('combo'); enter(pk.galaxy); } catch (e) { say(e); } }}>
        Start the season<small>${ready < 3 || kinds < 3 ? 'Needs 3 players and all three planet types' : 'The daily Drop will land at this hour'}</small></button>` : null}
    ${pk.member && live ? html`<button class="go" onClick=${() => enter(pk.galaxy)}>Enter</button>` : null}`}
  </div></div>`;
}
