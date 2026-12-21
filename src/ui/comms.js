// Comms: channels, the gift shop, the inbox, the BS Times and your private reports.
import { useState } from 'preact/hooks';
import { html, ui, setUi, Icon, Cost, Act, Timer, Seg, Who, Field, playersBut } from './kit.js';
import { store, act, title, fmt, CORE, sel, markSeen } from '../state/store.js';
import { play, catOf } from '../gfx/fx.js';
import * as juice from './juice.js';
import { sfx } from '../audio/sfx.js';
import { iconUrl } from './pix.js';

const WRAP = ['Plain brown box', 'Gold ribbon', 'Polka dots', 'Suspiciously heavy', 'Wrapped in a hurry'];
const RES = ['ore', 'fuel', 'bux', 'ember', 'brine', 'spore', 'relic'];
const GIFT_TEXT = { care_package: 'Resources you choose.', muffins: 'Harmony +10 for 3 days.', warp_coupon: 'Their next fleet flies 25% faster.', daisies: 'Defense +15% for 48 hours.', fireworks: 'Harmony +3 and a show.', gnome: 'A trophy. It watches.', pizza: 'One Rush token.',
  glitter_bomb: 'Harmony -2 and glitter everywhere.', weevils: 'Eat 8% of Ore and Fuel for 3 Drops.', bug: 'You see everything they do for 3 days.', emp_cake: 'Shield and platforms off for 12 hours.', trojan_crate: 'Queues frozen 24 hours, garrison -15%.', mimic: 'Steals 10% of their Bux.', cursed_idol: 'Costs 4% of Bux every Drop until passed on.' };

function Chat({ s }) {
  const me = s.me, [body, setBody] = useState(''), cores = [...new Set(sel.myPlanets().map(p => CORE[p.type]))];
  const chans = [['open', 'Open'], ...cores.map(c => ['cartel:' + c, title(c) + ' cartel']), ...(me.status === 'exile' ? [['fallen', 'The Fallen']] : []), ...playersBut(me.id).map(p => ['dm:' + p.id, p.handle])];
  const ch = ui.sub.chan ?? 'open', dm = ch.startsWith('dm:') ? ch.slice(3) : null;
  const list = s.messages.filter(m => dm ? m.channel === 'direct' && (m.from === dm || m.to === dm) : m.channel === ch).slice().reverse();
  const send = () => { if (!body.trim()) return; act('send_message', { g: s.galaxy.id, channel: dm ? 'direct' : ch, to_: dm, body }, () => sfx('tap')); setBody(''); };
  return html`<div class="row"><select value=${ch} onChange=${e => setUi({ sub: { ...ui.sub, chan: e.target.value } })}>${chans.map(([k, l]) => html`<option value=${k}>${l}</option>`)}</select><small>${ch.startsWith('cartel') ? 'Only producers can read this.' : dm ? 'Private.' : ''}</small></div>
    <div class="card" style="min-height:120px">${list.length ? list.map(m => html`<div class="msg"><${Who} id=${m.from} />: ${m.body}</div>`) : html`<span class="dim">Quiet. Say something regrettable.</span>`}</div>
    <div class="row"><input class="grow" maxlength="280" value=${body} placeholder="Message" onInput=${e => setBody(e.target.value)} onKeyDown=${e => e.key === 'Enter' && send()} /><button class="go" onClick=${send}>Send</button></div>
    <h3>BILLBOARD</h3><${Billboard} s=${s} />`;
}
function Billboard({ s }) {
  const [t, setT] = useState(s.me.billboard ?? '');
  return html`<div class="row"><input class="grow" maxlength="60" value=${t} placeholder="Shown over your planets" onInput=${e => setT(e.target.value)} /><button onClick=${() => act('set_billboard', { g: s.galaxy.id, text_: t })}>Set</button></div>`;
}

function Shop({ s }) {
  const r = store.rules.gifts, [item, setItem] = useState('care_package'), [to, setTo] = useState(ui.sub.giftTo ?? ''), [disguise, setDisguise] = useState('muffins'), [wrapper, setWrapper] = useState(0), [note, setNote] = useState(''), [anon, setAnon] = useState(false), [payload, setPayload] = useState({});
  const all = [...Object.entries(r.genuine).map(([k, d]) => [k, d, false]), ...Object.entries(r.traps).map(([k, d]) => [k, d, true])];
  all.sort((x, y) => (s.me.unlocked.includes(y[0]) - s.me.unlocked.includes(x[0])) || (x[2] - y[2]) || (x[1].cost.bux - y[1].cost.bux));   // what you can send first, cheapest first
  const def = r.genuine[item] ?? r.traps[item], trap = !!r.traps[item], friday = s.galaxy.edict?.active === 'black_friday' ? 0.5 : 1, m = friday * (anon ? r.anonymous_mult : 1);
  const cost = { ...Object.fromEntries(Object.entries(def.cost).map(([k, v]) => [k, k === 'bux' ? Math.ceil(v * s.me.tier * m / 5) * 5 : Math.ceil(v * m)])) };
  if (item === 'care_package') for (const [k, v] of Object.entries(payload)) cost[k] = (cost[k] ?? 0) + v;
  const send = () => act('send_gift', { g: s.galaxy.id, to_: to, item, disguise: trap ? disguise : null, wrapper, note: note || null, anonymous: anon, payload: item === 'care_package' ? payload : null }, () => { sfx('launch'); setNote(''); setPayload({}); });
  return html`<p class="dim">A courier takes at least ${r.courier_hours_min} hours. Unopened gifts open themselves after ${r.auto_open_hours}. Three a day.</p>
    <div>${all.map(([k, d, t]) => s.me.unlocked.includes(k) ? html`<button class=${'tile' + (item === k ? ' sel' : '')} onClick=${() => setItem(k)}><${Icon} k=${k} cat=${t ? 'trap' : 'gift'} big />${title(k)}</button>`
      : html`<span class="tile locked" title=${s.me.hints[k]}><${Icon} k="lock" big />???</span>`)}</div>
    <div class="card hot"><b>${title(item)}</b> ${trap ? html`<span class="chip">TRAP</span>` : null}<p>${GIFT_TEXT[item]}</p>
      <${Field} label="To"><select value=${to} onChange=${e => setTo(e.target.value)}><option value="">Choose</option>${playersBut(s.me.id).map(p => html`<option value=${p.id}>${p.handle}</option>`)}</select><//>
      ${item === 'care_package' ? html`<div class="row">${RES.map(k => html`<label class="row" style="gap:2px"><${Icon} k=${k} /><input type="number" min="0" style="width:60px" value=${payload[k] ?? ''} onInput=${e => { const v = Math.floor(Number(e.target.value) || 0), n = { ...payload }; if (v > 0) n[k] = v; else delete n[k]; setPayload(n); }} /></label>`)}</div>` : null}
      ${trap ? html`<${Field} label="It will claim to be"><select value=${disguise} onChange=${e => setDisguise(e.target.value)}>${Object.keys(r.genuine).map(k => html`<option value=${k}>${title(k)}</option>`)}</select><//>` : null}
      <${Field} label="Wrapping"><select value=${wrapper} onChange=${e => setWrapper(Number(e.target.value))}>${WRAP.map((w, i) => html`<option value=${i}>${w}</option>`)}</select><//>
      <${Field} label="Card (200 characters)"><input maxlength="200" value=${note} onInput=${e => setNote(e.target.value)} /><//>
      <label class="row"><input type="checkbox" checked=${anon} onChange=${e => setAnon(e.target.checked)} /> Send anonymously (x${r.anonymous_mult})</label>
      <${Act} label="Send" cost=${cost} why=${!to ? 'Choose who gets it' : item === 'care_package' && !Object.keys(payload).length ? 'Put something in it' : null} onClick=${send} /></div>`;
}

function Inbox({ s }) {
  const g = s.gifts, r = store.rules.gifts, [re, setRe] = useState({}), [busy, setBusy] = useState(null);
  const doit = (id, action, extra) => act('gift_action', { gift: id, action, ...extra }, () => sfx('tap'));
  // Opening: the lid pops, then whatever was inside jumps out of the card in confetti, or in its own mischief.
  const open = (ev, x) => {
    const rect = ev.currentTarget.closest('.card').getBoundingClientRect();
    setBusy(x.id); sfx('crate');
    act('gift_action', { gift: x.id, action: 'open' }, (res) => {
      const rep = store.s.reports.find(n => n.kind === 'gift' && n.data?.item && n.headline.startsWith('GIFT'));
      if (rep) { juice.giftReveal(rect, rep.data.item, rep.data.trap, title(rep.data.item)); sfx(rep.data.trap ? 'deny' : 'unlock'); }
      if (res?.result) store.toast(res.result, !!rep?.data.trap);
    }).then(() => setBusy(null));
  };
  return html`${g.inbox.length ? g.inbox.map(x => html`<div class=${'card' + (x.status === 'opened' ? ' bad' : ' hot')} key=${x.id}>
      <div class="row"><img class=${'ico big ' + (busy === x.id ? 'opening' : x.status === 'inbox' ? 'wiggle' : '')} src=${iconUrl(x.status === 'opened' ? x.item : 'crate', catOf(x.item ?? ''))} alt="" /><div class="grow"><b>${x.status === 'opened' ? title(x.item) + ' (pass it on!)' : title(x.claims)}</b> <small>from <${Who} id=${x.from} /> · ${WRAP[x.wrapper]}</small>
        ${x.note ? html`<div class="msg">"${x.note}"</div>` : null}${x.scan ? html`<div><small>Scanner says: <b>${x.scan}</b></small></div>` : null}
        ${x.auto_open_at ? html`<div><small>opens itself in <${Timer} t=${x.auto_open_at} /></small></div>` : null}</div></div>
      <div class="row">${x.status === 'inbox' ? html`<button class="go" disabled=${busy === x.id} onClick=${(ev) => open(ev, x)}>Open</button>
        <${Act} label="Scan" cls="" cost=${{ bux: r.scan_bux_per_tier * s.me.tier }} why=${x.scan ? 'Already scanned' : null} onClick=${() => doit(x.id, 'scan')} />
        <${Act} label="Return to sender" cls="ghost" cost=${{ bux: r.return_bux }} why=${x.from ? null : 'No return address'} onClick=${() => doit(x.id, 'return')} />` : null}
        <select value=${re[x.id] ?? ''} onChange=${e => setRe({ ...re, [x.id]: e.target.value })}><option value="">Regift to</option>${playersBut(s.me.id).map(p => html`<option value=${p.id}>${p.handle}</option>`)}</select>
        <${Act} label="Regift" cls="ghost" cost=${{ bux: r.regift_bux }} why=${re[x.id] ? null : 'Choose who'} onClick=${() => doit(x.id, 'regift', { regift_to: re[x.id] })} /></div></div>`)
    : html`<p class="dim">No parcels. Nobody loves you, or nobody hates you.</p>`}
    ${g.flying.length ? html`<h3>COURIERS</h3>${g.flying.map(x => html`<div class="row">${x.mine ? html`<span class="grow">Your ${title(x.item)} → <${Who} id=${x.to} /></span>` : html`<span class="grow">A parcel is on its way to you</span>`}<${Timer} t=${x.arrive_at} /></div>`)}` : null}`;
}

const Report = ({ n, s }) => html`<div class=${'news' + (n.id > store.seenReport ? ' new' : '')}><b>DAY ${n.day}</b>${n.headline}
  ${n.kind === 'battle' ? html` <button class="ghost" onClick=${() => { setUi({ tab: 'map', sel: null }); play(n, s); }}>Replay</button>` : null}
  ${n.kind === 'scout' && n.data?.snapshot ? html`<div><small>Militia ${fmt(n.data.snapshot.militia)} · garrison ${fmt(n.data.snapshot.garrison)} · Shield ${n.data.snapshot.structures?.shield ?? 0} · <${Cost} c=${n.data.snapshot.stock} /></small></div>` : null}</div>`;

export function CommsSheet({ s }) {
  const tab = ui.sub.comms ?? 'chat', unread = s.reports.filter(n => n.id > store.seenReport).length;
  if (tab === 'reports' && unread) setTimeout(() => markSeen(s.reports[0].id), 1500);
  return html`<div class="sheet"><h2>COMMS</h2>
    <${Seg} id="comms" def="chat" opts=${[['chat', 'Channels'], ['shop', 'Gift shop'], ['inbox', 'Inbox', s.gifts.inbox.length], ['times', 'BS Times'], ['reports', 'Reports', unread]]} />
    ${tab === 'chat' ? html`<${Chat} s=${s} />` : tab === 'shop' ? html`<${Shop} s=${s} />` : tab === 'inbox' ? html`<${Inbox} s=${s} />`
    : tab === 'times' ? html`<h3>THE BS TIMES</h3>${s.news.map(n => html`<div class="news"><b>DAY ${n.day}</b>${n.headline}</div>`)}`
    : s.reports.length ? s.reports.map(n => html`<${Report} n=${n} s=${s} />`) : html`<p class="dim">Nothing to report.</p>`}
  </div>`;
}
