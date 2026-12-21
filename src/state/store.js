// The latest state document, the server clock, and a few selectors. The store is replaced wholesale by each get_state.
import { rpc, listen, poke } from '../net/api.js';

export const store = { s: null, rules: null, g: null, who: null, offset: 0, err: null, prev: null, seenReport: 0 };
const subs = new Set();
export const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };
const emit = () => subs.forEach(fn => fn(store));
export const now = () => Date.now() + store.offset;

let timer = null, last = 0, pending = false;
export async function refresh() {
  if (!store.g) return;
  if (pending) return; pending = true;
  try {
    const s = await rpc('get_state', { g: store.g });
    store.prev = store.s; store.s = s; store.err = null;
    store.offset = new Date(s.now).getTime() - Date.now();
    last = Date.now();
  } catch (e) { store.err = e.message; }
  finally { pending = false; emit(); }
}
export async function enter(g) {
  store.g = g; store.s = null; store.prev = null;
  store.seenReport = Number(localStorage.getItem(seenKey()) || 0);
  if (!store.rules) store.rules = await rpc('get_rules');
  listen(g, () => { if (Date.now() - last > (store.rules?.tick?.poke_min_seconds ?? 2) * 1000) refresh(); else setTimeout(refresh, 2000); });
  clearInterval(timer);
  timer = setInterval(() => { if (!document.hidden) refresh(); }, (store.rules?.tick?.poll_seconds ?? 45) * 1000);
  await refresh();
}
export function leave() { clearInterval(timer); store.g = null; store.s = null; emit(); }
export function markSeen(id) { store.seenReport = Math.max(store.seenReport, id); localStorage.setItem(seenKey(), String(store.seenReport)); }
const seenKey = () => 'sbs.seen.' + store.g + '.' + (store.who?.profile ?? '');

// Every action goes through here: call, refetch, tell the others, report failures in voice.
export async function act(name, args, onDone) {
  try {
    const r = await rpc(name, args);
    await refresh(); poke();
    store.onAct?.(name);   // a short burst of sparkles answers every successful action
    onDone?.(r);
    return r;
  } catch (e) { store.toast?.(e.message, true); return null; }
}

export const sel = {
  player: (id) => store.s?.players.find(p => p.id === id),
  planet: (id) => store.s?.planets.find(p => p.id === id),
  node: (id) => store.s?.nodes.find(n => n.id === id),
  myPlanets: () => store.s?.planets.filter(p => p.mine) ?? [],
  name: (id) => id == null ? '???' : (store.s?.players.find(p => p.id === id)?.handle ?? '???'),
};

export const COLORS = ['#ff5a5f', '#ff9f1c', '#ffd23f', '#b5e61d', '#3ddc97', '#2ec4b6', '#3a86ff', '#7b61ff', '#c77dff', '#ff70a6', '#f4f7ff', '#a0785a'];
export const CORE = { forge: 'ember', tide: 'brine', bloom: 'spore' };
export const NAMES = {
  capitol: 'Capitol', mine: 'Mine', refinery: 'Refinery', extractor: 'Extractor', hub: 'Trade Hub', shipyard: 'Shipyard', barracks: 'Barracks', shield: 'Shield',
  sensor: 'Sensor', vault: 'Vault', biodome: 'Biodome', dock: 'Dock', platform: 'Defense Platform', bazaar: 'Bazaar',
  probe: 'Probe', hauler: 'Hauler', corvette: 'Corvette', frigate: 'Frigate', dropship: 'Dropship', dreadnought: 'Dreadnought', corsair: 'Corsair',
  w1: 'Free Lunch Program', w2: 'Department of Naps', w3: 'Infinite Parking', w4: 'Ministry of Good Vibes', w5: 'The Utopia Engine',
  care_package: 'Care Package', muffins: 'Morale Muffins', fireworks: 'Fireworks', gnome: 'Garden Gnome', warp_coupon: 'Warp Coupon', daisies: 'Deflector Daisies', pizza: 'Overtime Pizza',
  glitter_bomb: 'Glitter Bomb', weevils: 'Space Weevils', bug: 'Listening Lily', trojan_crate: 'Trojan Crate', emp_cake: 'EMP Cake', mimic: 'Mimic', cursed_idol: 'Cursed Idol',
  outpost_kit: 'Outpost kit', burner_1: 'Burner I', burner_2: 'Burner II', burner_3: 'Burner III',
  ore: 'Ore', fuel: 'Fuel', bux: 'Bux', ember: 'Ember', brine: 'Brine', spore: 'Spore', relic: 'Relics', kits: 'Outpost kits', tokens: 'Rush tokens',
  belt: 'Asteroid belt', frontier_ore: 'Rich asteroid', frontier_gas: 'Nebula', derelict: 'Derelict',
  solar_flare: 'Solar Flare', trade_winds: 'Trade Winds', bull_market: 'Bull Market', meteor_shower: 'Meteor Shower', amnesty: 'Amnesty', audit: 'Audit', black_friday: 'Black Friday', jubilee: 'Jubilee',
};
export const title = (k) => NAMES[k] ?? String(k).replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
export const fmt = (n) => Number(n ?? 0).toLocaleString('en-US');
export function span(ms) {
  if (ms <= 0) return 'now';
  const m = Math.floor(ms / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);
  return d > 0 ? `${d}d ${h % 24}h` : h > 0 ? `${h}h ${m % 60}m` : `${m}m`;
}
export const until = (t) => span(new Date(t).getTime() - now());
