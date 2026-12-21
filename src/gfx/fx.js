// Turns what changed between two state documents into shows, stamps, sounds and camera moves.
// The World animates its own objects; this layer decides which story a change belongs to.
import { stage } from './stage.js';
import * as shows from './shows.js';
import { after } from './tween.js';
import { store, COLORS, NAMES, title } from '../state/store.js';
import { sfx } from '../audio/sfx.js';
import * as juice from '../ui/juice.js';

const colorOf = (s, pid) => COLORS[s.players.find(p => p.id === pid)?.color ?? 10] ?? '#f4f7ff';
const handle = (s, pid) => s.players.find(p => p.id === pid)?.handle ?? 'Someone';
const RES = { ore: '#c9d4f2', fuel: '#c77dff', bux: '#ffcc33', ember: '#ff8a3c', brine: '#5fd3f0', spore: '#9be564', relic: '#ffe066' };
export const catOf = (k) => { const r = store.rules; return !r ? 'misc' : r.structures[k] ? 'structure' : r.stations[k] ? 'station' : r.ships[k] ? 'ship' : r.gifts.genuine[k] ? 'gift' : r.gifts.traps[k] ? 'trap' : /^w\d/.test(k) ? 'wonder' : r.combos[k] ? 'combo' : 'misc'; };

let bound = false; const lastNote = {};
function bind() {
  const w = stage.world; if (bound || !w) return; bound = true;
  w.note = (n) => { const t = performance.now(); if (t - (lastNote[n] ?? 0) < 70) return; lastNote[n] = t; sfx(n === 'lid' ? 'pop' : n); };
  w.shake = (a) => stage.shake(a);
  w.banner = (rep) => {   // the result of a battle, in the voice of whoever is watching
    const s = store.s; if (!s) return;
    const me = s.me.id, att = rep.attacker.player === me, def = rep.defender.player === me, place = rep.place?.name ?? 'the frontier';
    if (att) juice.banner(rep.win ? 'VICTORY' : 'DEFEAT', (rep.win ? 'Your fleet won at ' : 'Your fleet was lost at ') + place, rep.win ? 'gold' : 'bad', 3000);
    else if (def) juice.banner(rep.win ? 'DEFEAT' : 'THEY HELD', handle(s, rep.attacker.player) + (rep.win ? ' broke through at ' : ' was beaten off at ') + place, rep.win ? 'bad' : 'gold', 3000);
    else juice.banner(rep.win ? 'BREAKTHROUGH' : 'BEATEN OFF', handle(s, rep.attacker.player) + ' at ' + place, '', 3000);
    sfx(rep.win === att || (def && !rep.win) ? 'unlock' : 'deny');
  };
}

// The battle replay: the camera flies to the place, the fight plays, a tap skips to the result.
export function watchBattle(rep, s) {
  const w = stage.world; if (!w || !rep?.place) return; bind();
  if (stage.reduced) { w.banner(rep); return; }
  w.replaying?.skip();
  const where = w.posOf(rep.place.kind, rep.place.id);
  if (where) { const left = where.clone(); if (stage.cam) left.add(stage.cam.position.clone().sub(stage.rig.target).cross({ x: 0, y: 1, z: 0 }).setY(0).normalize().multiplyScalar(innerWidth < 900 ? 14 : 22)); stage.flyTo(left, innerWidth < 900 ? 170 : 96, 1.02); }   // close enough to see every hull
  sfx('whoosh');
  shows.replay(w, rep, (pid) => colorOf(s, pid), () => { stage.onTap = null; });
  stage.onTap = () => { if (w.replaying) { w.replaying.skip(); return true; } return false; };
}
// Plays one private report again, on request.
export function play(item, s) { if (item.kind === 'battle') watchBattle(item.data, s); }

// The season is over: the camera orbits the winner's planet under fireworks in every player colour.
export function endShow(s, orbit) {
  const w = stage.world; if (!w) return;
  const home = s.players.find(x => x.id === s.galaxy.winner)?.home_planet, wp = s.planets.find(x => x.owner === s.galaxy.winner && x.id === home) ?? s.planets.find(x => x.owner === s.galaxy.winner), pos = wp && w.posOf('planet', wp.id);
  if (!pos) return;
  if (orbit) { stage.orbit(pos, innerWidth < 900 ? 140 : 96, 1.05, 10, 1); sfx('combo'); } else stage.flyTo(pos, 130, 1.0);
}

function ownerChanged(ev, s, news, replayMs) {
  const w = stage.world, e = w.planets.get(ev.planet); if (!e) return;
  const oldC = colorOf(s, ev.from), newC = colorOf(s, ev.to), n = news.find(x => x.data?.planet === ev.planet && ['war', 'revolt', 'release'].includes(x.kind));
  if (n?.kind === 'war') { shows.invasion(w, e, newC, replayMs); shows.ringWipe(w, e, oldC, 1100, replayMs + 1250); }   // conquest or liberation: Dropships, a shock ring, then the wipe
  else if (n?.kind === 'revolt') { for (let i = 0; i < 7; i++) after(i * 170, () => shows.rocket(w, e.obj.position.clone().setY(8), COLORS[Math.floor(Math.random() * 10)], 26)); shows.ringWipe(w, e, oldC, 1000, 400); }
  else shows.ringWipe(w, e, oldC, 1000, 0);
}

let lastNews = 0, lastReport = 0, lastCrates = 0, lastFill = null, galaxy = null;
// Called after every refresh, right after the World has synced.
export function onState(s, prev) {
  const w = stage.world; if (!s || !w) return; bind();
  const events = w.takeEvents();
  if (galaxy !== s.galaxy.id || !prev) {   // first look at this galaxy: nothing to celebrate yet
    galaxy = s.galaxy.id; lastNews = s.news[0]?.id ?? 0; lastReport = s.reports[0]?.id ?? 0; lastCrates = s.me.crates.length; lastFill = s.fills[0]?.at ?? null;
    if (s.galaxy.status === 'ended') endShow(s, false);
    return;
  }
  const news = s.news.filter(n => n.id > lastNews).reverse(), reports = s.reports.filter(n => n.id > lastReport).reverse();
  lastNews = Math.max(lastNews, s.news[0]?.id ?? 0); lastReport = Math.max(lastReport, s.reports[0]?.id ?? 0);
  const backlog = news.length + reports.length > 14;   // back after a long absence: the recap tells the story, not a storm of effects
  const fought = reports.filter(n => n.kind === 'battle').pop() ?? null, replayMs = fought && !backlog && !stage.reduced ? 6400 : 0;

  // ---- what the World saw change
  let pops = 0;
  for (const ev of events) {
    if (ev.type === 'built') { if (pops++ < 1) sfx('pop'); }
    else if (ev.type === 'wonder') { sfx('unlock'); const p = s.planets.find(x => x.id === ev.planet); if (!backlog) juice.banner('WONDER ' + ev.n + ' OF 5', (p?.name ?? '') + ': ' + NAMES['w' + ev.n], 'gold', 2800); }
    else if (ev.type === 'launch') sfx('launch');
    else if (ev.type === 'gather') sfx('coins');
    else if (ev.type === 'docked') sfx('arrival');
    else if (ev.type === 'founded') { sfx('arrival'); const pos = w.posOf('planet', ev.planet); if (pos && !backlog) stage.flyTo(pos, 130, 1.0); }   // every map pans to watch
    else if (ev.type === 'parcel') { sfx('arrival'); if (!backlog) juice.banner('A PARCEL HAS ARRIVED', 'Comms > Inbox', '', 2200); }
    else if (ev.type === 'owner') ownerChanged(ev, s, news, replayMs);
  }
  // ---- the public record
  for (const n of news) {
    const d = n.data ?? {};
    if (n.kind === 'embargo' && d.from) { juice.stamp('EMBARGO'); sfx('stamp'); }
    else if (n.kind === 'countdown') { const heg = n.headline.startsWith('HEGEMONY'); juice.banner(heg ? 'HEGEMONY' : 'GOLDEN AGE', handle(s, d.player) + (heg ? ': ten Drops to change that' : ': seven Drops to stop it'), heg ? 'bad crown' : 'gold', 3400); sfx('combo'); }
    else if (n.kind === 'gift' && d.player && d.item === 'emp_cake') { const e = w.planets.get(s.players.find(p => p.id === d.player)?.home_planet); if (e && !backlog) shows.empPop(w, e); }
    else if (n.kind === 'exile' && d.player && d.player !== s.me.id && !backlog) juice.banner('EXILE', handle(s, d.player) + ' has no planet left', 'exile', 2600);
    else if (n.kind === 'edict' && d.edict && !backlog) juice.banner('EDICT: ' + title(d.edict).toUpperCase(), 'In force for three days', '', 2400);
    else if (n.kind === 'raid' && d.planet && !fought && !backlog) { const e = w.planets.get(d.planet); if (e) { w.fx.burst(e.obj.position.clone().setY(10), '#ff5fa8', 40, 11, 1.7); shows.shockRing(w, e.obj.position.clone(), '#ff5fa8', 9, 30, 700); } }
  }
  // ---- chips for the newest fill: maker to the Exchange and on to the taker
  const newest = s.fills[0]?.at ?? null;
  if (newest && newest !== lastFill && !backlog) {
    const f = s.fills[0], a = w.posOf('planet', s.players.find(x => x.id === f.maker)?.home_planet), b = w.posOf('planet', s.players.find(x => x.id === f.taker)?.home_planet);
    const cols = [...Object.keys(f.give ?? {}), ...Object.keys(f.want ?? {})].map(k => RES[k]).filter(Boolean);
    // a Steward lot has no planet behind it: then the chips go to the Exchange and come back changed
    if (a || b) shows.chips(w, (a ?? b).clone().setY(9), (b ?? a).clone().setY(9), cols.length ? [...cols, ...cols, ...cols].slice(0, 6) : ['#ffcc33', '#ffe066', '#ffcc33', '#ffe066', '#ffcc33']);
    w.note('blip');
  }
  lastFill = newest;
  // ---- private reports
  let unlocks = 0;
  for (const n of reports) {
    const d = n.data ?? {};
    if (n.kind === 'combo') {
      const e = w.planets.get(d.planet), c = store.rules?.combos?.[d.combo], v = Object.entries(c?.effect ?? {})[0];
      if (e && !backlog) { shows.comboArc(w, e, Object.keys(c?.req ?? {})); stage.nudge(0.86, 1300); }
      juice.comboBanner(d.combo, title(d.combo), v ? (v[0] === 'harmony' ? '+' + v[1] + ' Harmony' : 'x' + v[1]) : ''); sfx('combo');
    } else if (n.kind === 'unlock' && d.item) { if (!backlog && unlocks < 3) setTimeout(() => juice.unlockToast(d.item, catOf(d.item), title(d.item)), 300 + unlocks * 1100); if (unlocks++ === 0) sfx('unlock'); }
    else if (n.kind === 'trade') { juice.stamp('FILLED', true); sfx('coins'); }
    else if (n.kind === 'gift' && d.item && n.headline.startsWith('GIFT')) { const e = w.planets.get(s.me.home_planet); if (e) { w.fx.burst(e.obj.position.clone().setY(12), d.trap ? '#ff5fa8' : '#3ddc97', 60, 12, 1.7, 5); if (d.item === 'emp_cake') shows.empPop(w, e); } }
    else if (n.kind === 'burner') { juice.banner('BLACKOUT', 'A burner ran dry and went out', 'bad', 2600); sfx('deny'); }
    else if (n.kind === 'raid' && !backlog) { juice.banner('RAIDED', n.headline.replace(/^RAIDED: /, ''), 'bad', 3200); sfx('deny'); }
    else if (n.kind === 'warning' && !backlog) { juice.banner('INCOMING', n.headline.replace(/^WAR: /, ''), 'bad', 3200); sfx('deny'); }
    else if (n.kind === 'gremlins' && !backlog) { juice.banner('GREMLINS', 'Something chewed through your build queues', 'bad', 2600); sfx('deny'); }
  }
  if (fought && !backlog) watchBattle(fought.data, s);
  // ---- the Daily Drop: one pod per new crate, then the crates pop into orbit
  const crates = s.me.crates.length;
  if (crates > lastCrates) {
    const e = w.planets.get(w.crateHome);
    if (e && !stage.reduced) w.crateDelay = Math.max(0, shows.dropPods(w, e, crates - lastCrates) - 500);
    sfx('crate');
    if (s.galaxy.day !== prev.galaxy.day && !backlog) juice.banner('DAILY DROP', 'Day ' + s.galaxy.day + ': ' + crates + (crates > 1 ? ' crates' : ' crate') + ' in orbit', 'gold', 2200);
  }
  lastCrates = crates;
  if (s.galaxy.status === 'ended' && prev.galaxy.status !== 'ended') endShow(s, true);
}
