// Boot, identity, routing, and the glue between the state document, the screens and the 3D world.
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { html, ui, setUi, bindUi } from './ui/kit.js';
import { init, rpc, isLocal } from './net/api.js';
import { store, subscribe, sel, markSeen } from './state/store.js';
import { initStage, stage } from './gfx/stage.js';
import { onState } from './gfx/fx.js';
import * as juice from './ui/juice.js';
import { sfx } from './audio/sfx.js';
import { Home, Lobby } from './ui/home.js';
import { TopBar, Banners, PickCard, Checklist, Away, Tabs } from './ui/hud.js';
import { PlanetSheet, ExileSheet } from './ui/planet.js';
import { ExchangeSheet } from './ui/exchange.js';
import { FleetsSheet } from './ui/fleets.js';
import { CommsSheet } from './ui/comms.js';
import { CatalogSheet, StandingsSheet, SettingsSheet, EndScreen } from './ui/more.js';

let toastTimer = null;
function Toast({ t }) { return t ? html`<div class=${'toast' + (t.err ? ' err' : '')}>${t.text}</div>` : null; }

function Game({ s }) {
  const exile = s.me.status === 'exile', themed = exile && ui.exiled === true;
  if (s.galaxy.status === 'ended' && ui.overlay !== 'peek') {
    // the last show plays first: the camera circles the winner under fireworks, and a tap or ten seconds brings the results
    if (ui.endShow) { const w = s.players.find(p => p.id === s.galaxy.winner); return html`<div class="game"><div class="banner">SEASON OVER${w ? ': ' + w.handle.toUpperCase() + ' WINS' : ''}</div><div class="mid"></div><div class="tabs"><button class="on" onClick=${() => setUi({ endShow: false })}>SHOW THE RESULTS</button></div></div>`; }
    return html`<${EndScreen} s=${s} />`;
  }
  const sheet = ui.overlay === 'catalog' ? html`<${CatalogSheet} s=${s} />` : ui.overlay === 'standings' ? html`<${StandingsSheet} s=${s} />` : ui.overlay === 'settings' ? html`<${SettingsSheet} s=${s} />`
    : ui.tab === 'planet' ? (exile ? html`<${ExileSheet} s=${s} />` : html`<${PlanetSheet} s=${s} />`) : ui.tab === 'exchange' ? html`<${ExchangeSheet} s=${s} />` : ui.tab === 'fleets' ? html`<${FleetsSheet} s=${s} />`
    : ui.tab === 'comms' ? html`<${CommsSheet} s=${s} />` : html`<${PickCard} s=${s} />`;
  const glitter = s.me.effects.some(e => e.key === 'glitter');
  return html`<div class=${'game' + (themed ? ' exiled' : '') + (glitter ? ' glitter' : '')}><${TopBar} s=${s} /><${Banners} s=${s} />
    <div class="mid">${ui.tab === 'map' && !ui.overlay ? html`<${Checklist} s=${s} />` : null}${sheet}<${Away} s=${s} /></div><${Tabs} s=${s} /></div>`;
}

function App() {
  const [, bump] = useState(0), [who, setWho] = useState(null), [fatal, setFatal] = useState(null), [toast, setToast] = useState(null), [open, setOpen] = useState(null);
  const loadWho = () => rpc('whoami').then(w => { store.who = w; setWho(w); });
  useEffect(() => {
    bindUi(() => { sync(); bump(x => x + 1); });
    store.onAct = () => juice.sparkles();
    store.toast = (text, err) => { setToast({ text, err }); if (err) sfx('deny'); clearTimeout(toastTimer); toastTimer = setTimeout(() => setToast(null), 3200); };
    const off = subscribe(() => { sync(); bump(x => x + 1); });
    init().then(loadWho).catch(e => setFatal(e.message));
    return off;
  }, []);
  const s = store.s;
  const body = fatal ? html`<div class="center"><div class="panel"><h2>NO SIGNAL</h2><p>${fatal}</p><p class="dim">${isLocal ? 'Practice mode needs a browser with IndexedDB and WebAssembly.' : 'Check config.js and that anonymous sign-ins are enabled in Supabase.'}</p></div></div>`
    : !who ? html`<div class="center"><div class="panel"><h1>SPACE BS</h1><p>${isLocal ? 'Building a pocket galaxy in your browser...' : 'Hailing the galaxy...'}</p></div></div>`
    : store.g ? (s ? html`<${Game} s=${s} />` : html`<div class="center"><div class="panel">${store.err ?? 'Catching up on what you missed...'}</div></div>`)
    : open ? html`<${Lobby} code=${open.code.trim().toUpperCase()} back=${() => setOpen(null)} />`
    : html`<${Home} who=${who} onWho=${loadWho} open=${setOpen} />`;
  return html`${body}<${Toast} t=${toast} />`;
}

// Pushes each new state document into the 3D world and decides what the camera looks at.
let lastG = null, lastFocus = null, lastS = null;
// The fall into Exile is shown once per fall, whether or not the commander was watching when it happened.
const exileKey = (s) => 'sbs.fell.' + s.galaxy.id + '.' + s.me.id;
function fall() { const s = store.s; if (!s) return; localStorage.setItem(exileKey(s), '1'); sfx('crack'); juice.exileCrack(() => setUi({ exiled: true })); }
function sync() {
  const s = store.s, w = stage.world; if (!w) return;
  if (!s) { lastG = null; lastS = null; return; }
  const focus = ui.tab === 'planet' && s.me.status !== 'exile' ? (sel.myPlanets().find(p => p.id === ui.planet) ?? sel.myPlanets().find(p => p.id === s.me.home_planet) ?? sel.myPlanets()[0])?.id ?? null : null;
  const changed = s !== lastS, prev = store.prev, sameGalaxy = prev && prev.galaxy.id === s.galaxy.id;
  w.sync(s, focus);
  if (lastG !== s.galaxy.id) {
    lastG = s.galaxy.id; ui.tab = 'map'; ui.sel = null; ui.compose = null; ui.overlay = null; ui.exiled = s.me.status === 'exile'; ui.endShow = false;
    // conquered while away: the crack plays once, the first time they look
    if (ui.exiled && !localStorage.getItem(exileKey(s))) { ui.exiled = 'cracking'; setTimeout(() => { if (store.s?.galaxy.id === s.galaxy.id) fall(); }, 900); }
    const home = w.posOf('planet', s.me.home_planet ?? sel.myPlanets()[0]?.id);
    if (home) stage.flyTo(home, innerWidth < innerHeight ? 240 : 170, 0.95);
    const fresh = s.reports.filter(n => n.id > store.seenReport && n.kind !== 'unlock');
    ui.away = fresh.length && store.seenReport > 0 ? fresh : null;
    if (store.seenReport === 0 && s.reports[0]) markSeen(s.reports[0].id);
  }
  if (changed && sameGalaxy) {
    // conquered just now: the interface cracks and re-forms in magenta
    if (s.me.status === 'exile' && prev.me.status !== 'exile') { ui.exiled = 'cracking'; fall(); }
    if (s.me.status !== 'exile') { ui.exiled = false; localStorage.removeItem(exileKey(s)); }
    if (s.galaxy.status === 'ended' && prev.galaxy.status !== 'ended' && !stage.reduced) { ui.endShow = true; ui.overlay = null; setTimeout(() => { if (ui.endShow) setUi({ endShow: false }); }, 10500); }
  }
  if (focus !== lastFocus) {
    const pos = focus && w.posOf('planet', focus);
    if (pos) { if (!lastFocus) stage.saveView(); stage.flyTo(pos, innerWidth < 900 ? 100 : 52, 1.05); } else stage.restoreView();
    lastFocus = focus;
  }
  // a sheet covers the bottom on phones and the right on wide screens: nudge the view into what is left
  const sheetOpen = !!document.querySelector('.sheet') || ui.tab !== 'map' || !!ui.overlay || !!ui.sel, wide = innerWidth >= 900;
  stage.setInset?.(sheetOpen && wide ? 420 : 0, sheetOpen && !wide ? Math.round(innerHeight * (ui.tab === 'map' && !ui.overlay ? 0.3 : 0.5)) : 0);
  if (changed) { lastS = s; onState(s, sameGalaxy ? prev : null); }
}

try {
  initStage(document.getElementById('world'), document.getElementById('labels'));
  stage.onPick = (kind, id, dbl) => {
    if (!store.s || ui.overlay) return;
    if (kind === 'exchange') return setUi({ tab: 'exchange', sel: null });
    if (kind && ui.tab !== 'map' && ui.tab !== 'fleets') ui.tab = 'map';
    if (ui.tab === 'fleets' && kind && kind !== 'fleet' && kind !== 'seat') return setUi({ compose: { kind, id, mission: ui.compose?.mission } });
    sfx('tap'); setUi({ sel: kind ? { kind, id } : null });
    if (dbl && kind) { const pos = stage.world.posOf(kind, id); if (pos) stage.flyTo(pos, kind === 'planet' ? 60 : 90); }
  };
} catch (e) { console.error(e); document.getElementById('world').style.display = 'none'; }
render(html`<${App} />`, document.getElementById('ui'));
